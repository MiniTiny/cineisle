import audio from '@ohos.multimedia.audio';
import { SystemVolumeState, validSystemVolumeRange, validSystemVolumeLevel, systemVolumeLevel } from '../utils/SystemVolume';

export interface PlaybackVolumeView {
  state: (value: SystemVolumeState | undefined) => void;
  request: (level: number | undefined) => void;
  error: () => void;
}

// The public API12 AVVolumePanel is the writer. This adapter only reads and observes MEDIA.
export class PlaybackVolume {
  private static readonly confirmationTimeoutMs: number = 2000;
  private manager: audio.AudioVolumeManager | undefined;
  private group: audio.AudioVolumeGroupManager | undefined;
  private range: SystemVolumeState | undefined;
  private pending: number | undefined;
  private revision: number = 0;
  private observation: number = 0;
  private timer: number = -1;
  private closed: boolean = false;
  private confirmed: boolean = false;
  private listening: boolean = false;
  private opening: Promise<void> | undefined;
  private listener: (event: audio.VolumeEvent) => void = (event: audio.VolumeEvent) => this.receive(event);
  private owned: () => boolean;
  private view: PlaybackVolumeView;

  constructor(owned: () => boolean, view: PlaybackVolumeView) { this.owned = owned; this.view = view; }
  static supported(): boolean { return canIUse('SystemCapability.Multimedia.Audio.Volume'); }
  get active(): boolean { return !this.closed && this.owned(); }
  get ready(): boolean { return this.active && this.confirmed; }

  initialize(): Promise<void> {
    if (!this.opening) { this.opening = this.open(); }
    return this.opening;
  }
  private live(): boolean {
    if (this.closed) { return false; }
    if (!this.owned()) { this.dispose(); return false; }
    return true;
  }
  private snapshot(): SystemVolumeState {
    const state = this.range!;
    return { minimum: state.minimum, maximum: state.maximum, level: state.level };
  }
  private async open(): Promise<void> {
    if (!this.live() || !PlaybackVolume.supported()) { return; }
    try {
      const manager = audio.getAudioManager().getVolumeManager(); this.manager = manager;
      const group = await manager.getVolumeGroupManager(audio.DEFAULT_VOLUME_GROUP_ID);
      if (!this.live()) { return; }
      const values = await Promise.all([group.getMinVolume(audio.AudioVolumeType.MEDIA), group.getMaxVolume(audio.AudioVolumeType.MEDIA)]);
      if (!this.live()) { return; }
      if (!validSystemVolumeRange(values[0], values[1])) { throw new Error('volume_failed'); }
      this.group = group;
      this.range = { minimum: values[0], maximum: values[1], level: values[0] };
      // Bind before the first reading, so a newer hardware event invalidates that reading.
      this.listening = true; manager.on('volumeChange', this.listener);
      const observation = this.observation;
      const level = await group.getVolume(audio.AudioVolumeType.MEDIA);
      if (this.live() && observation === this.observation) { this.accept(level); }
    } catch (_) {
      if (!this.live()) { return; }
      this.dispose();
      if (this.owned()) { this.view.error(); }
    }
  }
  private accept(level: number): void {
    if (!this.live() || !this.range) { return; }
    if (!validSystemVolumeLevel(this.range, level)) { throw new Error('volume_failed'); }
    this.range.level = level; this.confirmed = true;
    this.view.state(this.snapshot());
    if (this.pending === level) { this.clearPending(); }
  }
  private receive(event: audio.VolumeEvent): void {
    if (!event || event.volumeType !== audio.AudioVolumeType.MEDIA ||
      (event.volumeMode !== undefined && event.volumeMode !== audio.AudioVolumeMode?.SYSTEM_GLOBAL) || !this.live() || !this.range) { return; }
    if (!validSystemVolumeLevel(this.range, event.volume)) { return; }
    ++this.observation; this.accept(event.volume);
  }
  change(fraction: number): boolean {
    const state = this.range;
    if (!state || !this.confirmed) { return false; }
    const level = systemVolumeLevel(state, fraction);
    return level !== undefined && this.changeLevel(level);
  }
  changeLevel(level: number): boolean {
    if (!this.live() || !this.confirmed || !this.range || !validSystemVolumeLevel(this.range, level)) { return false; }
    if (this.pending === level || (this.pending === undefined && this.range.level === level)) { return true; }
    this.stopTimer(); this.pending = level; const revision = ++this.revision;
    // Confirm an actual SDK observation; a component property update is not a write acknowledgement.
    this.timer = setTimeout(() => { this.timer = -1; this.confirm(revision); }, PlaybackVolume.confirmationTimeoutMs);
    this.view.request(level);
    return true;
  }
  private async confirm(revision: number): Promise<void> {
    if (!this.live() || revision !== this.revision || this.pending === undefined || !this.group) { return; }
    const observation = this.observation;
    try {
      const level = await this.group.getVolume(audio.AudioVolumeType.MEDIA);
      if (!this.live() || revision !== this.revision) { return; }
      if (observation === this.observation) { this.accept(level); }
      if (this.pending !== undefined) { this.clearPending(); this.view.error(); }
    } catch (_) {
      if (this.live() && revision === this.revision) { this.clearPending(); this.view.error(); }
    }
  }
  private stopTimer(): void { if (this.timer >= 0) { clearTimeout(this.timer); this.timer = -1; } }
  private clearPending(): void {
    this.stopTimer(); ++this.revision; this.pending = undefined; this.view.request(undefined);
  }
  dispose(): void {
    if (this.closed) { return; }
    this.closed = true; this.clearPending(); this.range = undefined; this.confirmed = false; this.view.state(undefined);
    if (this.listening && this.manager) {
      this.listening = false;
      try { this.manager.off('volumeChange', this.listener); }
      catch (_) { console.warn('system_volume_observer_release_failed'); }
    }
  }
}
