import audio from '@ohos.multimedia.audio';
import deviceInfo from '@ohos.deviceInfo';
import { MpvBridgeLimits } from '../utils/MpvLimits';

export type MpvFocusHint = 'pause' | 'resume';

// One owned platform session at a time. Renderer focus remains the OHAudio path;
// OpenSL ES uses API20 media-session notifications because it exposes no renderer callback.
export class MpvAudioFocus {
  private static owner: MpvAudioFocus | undefined;
  private static operations: Promise<void> = Promise.resolve();
  private manager: audio.AudioSessionManager | undefined;
  private registered: boolean = false;
  private closed: boolean = false;
  private revoked: boolean = false;
  private sessionRevision: number = 0;
  private sessionCallback: ((event: audio.AudioSessionStateChangedEvent) => void) | undefined;
  private lost: () => void;
  private changed: ((hint: MpvFocusHint) => void) | undefined;
  private callback = (_event: audio.AudioSessionDeactivatedEvent): void => {
    if (this.closed || MpvAudioFocus.owner !== this || this.revoked) { return; }
    this.revoked = true; this.lost();
  };
  constructor(lost: () => void, changed?: (hint: MpvFocusHint) => void) { this.lost = lost; this.changed = changed; }
  private static enqueue(operation: () => Promise<void>): Promise<void> {
    const result = MpvAudioFocus.operations.then(operation);
    MpvAudioFocus.operations = result.catch(() => {}); return result;
  }
  private registerSession(manager: audio.AudioSessionManager): void {
    const revision = ++this.sessionRevision;
    const previous = this.sessionCallback;
    if (previous) {
      manager.off('audioSessionStateChanged', previous);
      this.registered = false; this.sessionCallback = undefined;
    }
    const callback = (event: audio.AudioSessionStateChangedEvent): void => {
      if (!event || revision !== this.sessionRevision || this.closed || MpvAudioFocus.owner !== this || this.revoked) { return; }
      switch (event.stateChangeHint) {
        case audio.AudioSessionStateChangeHint.AUDIO_SESSION_STATE_CHANGE_HINT_PAUSE:
          this.changed?.('pause'); break;
        case audio.AudioSessionStateChangeHint.AUDIO_SESSION_STATE_CHANGE_HINT_RESUME:
          this.changed?.('resume'); break;
        case audio.AudioSessionStateChangeHint.AUDIO_SESSION_STATE_CHANGE_HINT_STOP:
        case audio.AudioSessionStateChangeHint.AUDIO_SESSION_STATE_CHANGE_HINT_TIME_OUT_STOP:
          this.revoked = true; this.lost(); break;
        default: break; // System ducking does not change the requested play intent.
      }
    };
    manager.on('audioSessionStateChanged', callback);
    this.sessionCallback = callback; this.registered = true;
  }
  activate(): Promise<void> {
    return MpvAudioFocus.enqueue(async () => {
      if (this.closed) { throw new Error('mpv_closed'); }
      if (this.changed && !(deviceInfo.sdkApiVersion >= MpvBridgeLimits.minOpenSlesFocusApi)) { throw new Error('mpv_audio_unavailable'); }
      if (MpvAudioFocus.owner && MpvAudioFocus.owner !== this) { throw new Error('mpv_audio_busy'); }
      if (!this.manager) { this.manager = audio.getAudioManager().getSessionManager(); }
      const manager = this.manager;
      MpvAudioFocus.owner = this; this.revoked = false;
      try {
        if (this.changed) {
          this.registerSession(manager);
          manager.setAudioSessionScene(audio.AudioSessionScene.AUDIO_SESSION_SCENE_MEDIA);
        } else if (!this.registered) {
          manager.on('audioSessionDeactivated', this.callback); this.registered = true;
        }
        await manager.activateAudioSession({ concurrencyMode: audio.AudioConcurrencyMode.CONCURRENCY_DEFAULT });
        if (this.closed || this.revoked) { throw new Error('mpv_audio_interrupted'); }
      } catch (e) {
        // Undo a late or failed activation before admitting a different owner.
        this.revoked = true;
        try {
          if (manager.isAudioSessionActivated()) { await manager.deactivateAudioSession(); }
          MpvAudioFocus.owner = undefined;
        } catch (_) { /* Release retries cleanup while ownership remains held. */ }
        throw new Error('mpv_audio_unavailable');
      }
    });
  }
  deactivate(): Promise<void> {
    return MpvAudioFocus.enqueue(async () => {
      if (MpvAudioFocus.owner !== this) { return; }
      this.revoked = true;
      if (this.manager?.isAudioSessionActivated()) { await this.manager.deactivateAudioSession(); }
      MpvAudioFocus.owner = undefined;
    });
  }
  async release(): Promise<void> {
    this.closed = true; ++this.sessionRevision;
    try { await this.deactivate(); }
    finally {
      if (this.registered && this.manager) {
        this.registered = false;
        const callback = this.sessionCallback; this.sessionCallback = undefined;
        if (callback) { this.manager.off('audioSessionStateChanged', callback); }
        else { this.manager.off('audioSessionDeactivated', this.callback); }
      }
    }
  }
}
