import media from '@ohos.multimedia.media';
import audio from '@ohos.multimedia.audio';
import deviceInfo from '@ohos.deviceInfo';
import { SubtitleContent } from '../utils/InlineSubtitle';

export interface EngineSubtitle extends media.SubtitleInfo { content?: SubtitleContent }
export interface PlaybackBackendInfo { hardwareDecoder: string; videoOutput: string; audioOutput: string }
// The adapter can own applying a native pause. Treating that notification as a
// new user pause would discard the temporary interruption's resume ownership.
export interface PlaybackInterruption extends audio.InterruptEvent { handled?: boolean }

export interface PlaybackEvents {
  state: (state: string) => void;
  time: (position: number) => void;
  seek: (position: number) => void;
  subtitle: (info: EngineSubtitle) => void;
  frame: () => void;
  error: () => void;
  interrupt: (event: PlaybackInterruption) => void;
}

// The controller retains queue, reports, subtitle caches and progress ownership across engines.
export interface PlaybackEngine {
  readonly nativeSubtitles: boolean;
  readonly preservesSurfaceAspect?: boolean;
  readonly backend: PlaybackBackendInfo | undefined;
  readonly state: string;
  readonly duration: number;
  readonly currentTime: number;
  readonly width: number;
  readonly height: number;
  url: string | undefined;
  fdSrc: media.AVFileDescriptor | undefined;
  surfaceId: string | undefined;
  audioRendererInfo: audio.AudioRendererInfo | undefined;
  bind(events: PlaybackEvents): void;
  // MPV loads its first paused frame during prepare; seed language hints before the source.
  setInitialTrackLanguages?(audioLanguage: string, subtitleLanguage: string): void;
  prepare(showFirstFrame?: boolean): Promise<void>;
  play(): Promise<void>;
  pause(): Promise<void>;
  release(): Promise<void>;
  seek(position: number, mode: media.SeekMode): void;
  setSpeed(speed: media.PlaybackSpeed): void;
  setVolume(volume: number): void;
  setSurfaceSize(width: number, height: number): void;
  getTrackDescription(): Promise<media.MediaDescription[]>;
  // Optional codec names supplement the last track snapshot,not SDK MIME types.
  getTrackCodecName?(index: number): string;
  getSelectedTracks(): Promise<number[]>;
  selectTrack(index: number): Promise<void>;
  // Undefined closes audio output; selected-track readback remains backend data.
  selectAudioTrack(index: number | undefined): Promise<void>;
  // May seed the choice before prepare,including the first paused bitmap frame.
  setNativeSubtitleVisible(visible: boolean): Promise<void>;
}
export type PlaybackEngineFactory = () => Promise<PlaybackEngine>;

export class NativePlaybackEngine implements PlaybackEngine {
  // PlaybackStrategy.showFirstFrameOnPrepare was added in API 17.
  private static readonly pausedFirstFrameMinApi: number = 17;
  private static readonly aspectFitMinApi: number = 20;
  private aspectFit: boolean = false;
  get preservesSurfaceAspect(): boolean { return this.aspectFit; }
  readonly nativeSubtitles: boolean = false;
  get backend(): PlaybackBackendInfo | undefined { return undefined; }
  private player: media.AVPlayer;
  private released: boolean = false;
  private seekRequestMs: number | undefined;
  private awaitingSeekClock: boolean = false;
  private preparedFrame: (() => void) | undefined;
  private constructor(player: media.AVPlayer) { this.player = player; }
  static async create(): Promise<PlaybackEngine> { return new NativePlaybackEngine(await media.createAVPlayer()); }
  get state(): string { return this.player.state; }
  get duration(): number { return this.player.duration; }
  get currentTime(): number {
    const position = this.player.currentTime;
    return this.validTime(position) ? position : -1;
  }
  private validTime(position: number): boolean {
    if (!Number.isFinite(position) || position < 0) { return false; }
    // An unknown duration cannot bound the clock. Never turn an overshoot into completion.
    const duration = this.player.duration;
    return !(duration > 0 && position > duration);
  }
  get width(): number { return this.player.width; }
  get height(): number { return this.player.height; }
  get url(): string | undefined { return this.player.url; }
  set url(value: string | undefined) { this.player.url = value; }
  get fdSrc(): media.AVFileDescriptor | undefined { return this.player.fdSrc; }
  set fdSrc(value: media.AVFileDescriptor | undefined) { this.player.fdSrc = value; }
  get surfaceId(): string | undefined { return this.player.surfaceId; }
  set surfaceId(value: string | undefined) { this.player.surfaceId = value; }
  get audioRendererInfo(): audio.AudioRendererInfo | undefined { return this.player.audioRendererInfo; }
  set audioRendererInfo(value: audio.AudioRendererInfo | undefined) { this.player.audioRendererInfo = value; }
  bind(events: PlaybackEvents): void {
    this.preparedFrame = events.frame;
    this.player.on('stateChange', (state: string) => {
      if (!this.released && state === 'prepared' && deviceInfo.sdkApiVersion >= NativePlaybackEngine.aspectFitMinApi) {
        // PiP can resize the surface independently of the page. Default FIT stretches the video.
        try {
          this.player.videoScaleType = media.VideoScaleType.VIDEO_SCALE_TYPE_SCALED_ASPECT;
          this.aspectFit = true;
        } catch (e) { this.aspectFit = false; }
      }
      events.state(state);
    });
    this.player.on('timeUpdate', (position: number) => this.updateTime(position, events));
    this.player.on('seekDone', (request: number) => this.confirmSeek(request, events));
    this.player.on('subtitleUpdate', events.subtitle);
    this.player.on('startRenderFrame', events.frame); this.player.on('error', events.error);
    this.player.on('audioInterrupt', events.interrupt);
  }
  private readFrameTime(): number | undefined {
    try {
      const position = this.currentTime;
      return position >= 0 ? position : undefined;
    } catch (e) {
      // AVPlayer can be between states. Fall back to a valid timeUpdate.
      return undefined;
    }
  }

  private confirmSeek(request: number, events: PlaybackEvents): void {
    // AVPlayer echoes the requested time. The current clock can land on a different frame.
    if (this.released || this.seekRequestMs === undefined || request !== this.seekRequestMs) { return; }
    this.seekRequestMs = undefined;
    const position = this.readFrameTime();
    if (position !== undefined) {
      events.seek(position);
    } else {
      this.awaitingSeekClock = true;
    }
  }

  private updateTime(position: number, events: PlaybackEvents): void {
    // Until the matching seekDone, timeUpdate can still describe the outgoing frame.
    if (this.released || this.seekRequestMs !== undefined || !this.validTime(position)) { return; }
    // Buffering may finish while paused. A queued timestamp can differ from the held frame.
    if (this.player.state === 'paused') { position = this.readFrameTime() ?? position; }
    if (this.awaitingSeekClock) {
      this.awaitingSeekClock = false;
      events.seek(position);
      return;
    }
    events.time(position);
  }

  async prepare(showFirstFrame: boolean = false): Promise<void> {
    if (this.released) { return; }
    const firstFrame = showFirstFrame && deviceInfo.sdkApiVersion >= NativePlaybackEngine.pausedFirstFrameMinApi;
    if (firstFrame) {
      // API12-target compatibility requires an audio media type. Restore audio
      // before preparation resolves so a later play cannot retain that mute.
      await this.player.setPlaybackStrategy({ showFirstFrameOnPrepare: true, mutedMediaType: media.MediaType.MEDIA_TYPE_AUD });
    }
    if (this.released) { return; }
    await this.player.prepare();
    if (firstFrame && !this.released) {
      await this.player.setMediaMuted(media.MediaType.MEDIA_TYPE_AUD, false);
      // Prepared first frames do not emit the playback startRenderFrame event.
      if (!this.released) { this.preparedFrame?.(); }
    }
  }
  play(): Promise<void> { return this.player.play(); }
  pause(): Promise<void> { return this.player.pause(); }
  release(): Promise<void> {
    this.released = true;
    this.preparedFrame = undefined;
    this.seekRequestMs = undefined;
    this.awaitingSeekClock = false;
    return this.player.release();
  }

  seek(position: number, mode: media.SeekMode): void {
    const previous = this.seekRequestMs;
    const waiting = this.awaitingSeekClock;
    const request = Math.trunc(position);
    this.seekRequestMs = request;
    this.awaitingSeekClock = false;
    try {
      this.player.seek(request, mode);
    } catch (e) {
      this.seekRequestMs = previous;
      this.awaitingSeekClock = waiting;
      throw e as Error;
    }
  }
  setSpeed(speed: media.PlaybackSpeed): void { this.player.setSpeed(speed); }
  setVolume(volume: number): void { this.player.setVolume(volume); }
  setSurfaceSize(_width: number, _height: number): void { /* AVPlayer follows its platform surface. */ }
  getTrackDescription(): Promise<media.MediaDescription[]> { return this.player.getTrackDescription(); }
  getSelectedTracks(): Promise<number[]> { return this.player.getSelectedTracks(); }
  selectTrack(index: number): Promise<void> { return this.player.selectTrack(index); }
  async selectAudioTrack(index: number | undefined): Promise<void> {
    if (this.released) { throw new Error('player_closed'); }
    if (index !== undefined) {
      if (!Number.isSafeInteger(index) || index < 0) { throw new Error('audio_track_invalid'); }
      const tracks = await this.player.getTrackDescription();
      if (this.released) { throw new Error('player_closed'); }
      if (!tracks.some((track: media.MediaDescription): boolean =>
        track[media.MediaDescriptionKey.MD_KEY_TRACK_INDEX] === index &&
        track[media.MediaDescriptionKey.MD_KEY_TRACK_TYPE] === media.MediaType.MEDIA_TYPE_AUD)) {
        throw new Error('audio_track_invalid');
      }
      await this.player.selectTrack(index);
      if (this.released) { throw new Error('player_closed'); }
    }
    // AVPlayer deselectTrack restores the default audio. Media mute suppresses
    // output without changing volume or claiming that the decoder was disabled.
    await this.player.setMediaMuted(media.MediaType.MEDIA_TYPE_AUD, index === undefined);
  }
  async setNativeSubtitleVisible(_visible: boolean): Promise<void> { /* Native subtitle cues are drawn by the view. */ }
}
