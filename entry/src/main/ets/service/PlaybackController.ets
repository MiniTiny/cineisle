import { SurfaceGeometry } from '../utils/SurfaceGeometry';
import { JellyfinTime } from '../utils/JellyfinTime';
import { PlaybackRate, normalizePlaybackRate } from '../utils/PlaybackRate';
import { nativePlaybackSpeed } from './PlaybackSpeedAdapter';
import media from '@ohos.multimedia.media';
import audio from '@ohos.multimedia.audio';
import fs from '@ohos.file.fs';
import { DownloadSubtitle, PlaybackRoute } from '../model/Models';
import { subtitleFrameAt, SubtitleCue, subtitleFormat, textSubtitle, TrackChoice, validAssDocument } from '../utils/Playback';
import { parseTextSubtitle } from '../utils/TextSubtitle';
import { SubtitleContent, PositionedSubtitle } from '../utils/InlineSubtitle';
import { displaySubtitleContent } from '../utils/SubtitlePresentation';
import { StyledSubtitleFrame, StyledSubtitleSession } from '../utils/StyledSubtitle';
import { text } from '../utils/Strings';
import { externalSubtitleDetails, nativeTrackLabel } from './MediaTrackLabels';
import { JellyfinClient, PlaybackSubtitleRead } from './JellyfinClient';
import { OfflineSubtitles } from './OfflineSubtitles';
import { EmbeddedSubtitleReader } from './EmbeddedSubtitleReader';
import { PlaybackPreferences, preferredTrack } from '../utils/PlaybackPreferences';
import { PlaybackEngine, PlaybackEngineFactory, NativePlaybackEngine, EngineSubtitle, PlaybackBackendInfo, PlaybackInterruption } from './PlaybackEngine';

export interface PlayerView {
  state: (state: string) => void;
  time: (position: number, duration: number) => void;
  seekPending?: (pending: boolean) => void;
  seekAccepted?: () => void;
  tracks: (audio: TrackChoice[], subtitles: TrackChoice[], audioKey: string, subtitleKey: string) => void;
  subtitle: (value: string) => void;
  localSubtitles?: (route: PlaybackRoute) => DownloadSubtitle[];
  subtitleAllowed?: () => boolean;
  subtitleLoading?: (key: string, applying: boolean) => void;
  trackResult?: (audio: boolean, message: string) => void;
  caption?: (value: SubtitleContent) => void;
  error: (message: string) => void;
  speedRejected?: () => void;
  reportError: (failed: boolean) => void;
  complete: () => void;
  beforePlay?: () => Promise<boolean>;
  beforeFrame?: () => boolean;
  interrupted?: () => void;
  frame?: (ready: boolean) => void;
  closed?: (status: PlaybackStatus) => void;
  progressAllowed?: () => boolean;
  stopAllowed?: () => boolean;
  saveProgress?: (route: PlaybackRoute, position: number) => number | undefined;
  reportDownload?: (route: PlaybackRoute, current: () => boolean, transmit: (admit: () => Promise<void>) => Promise<void>, progressMs?: number) => Promise<void>;
  reportProgress?: (route: PlaybackRoute, revision: number, transmit: () => Promise<void>) => Promise<void>;
  reportStop?: (status: PlaybackStatus, transmit: () => Promise<void>, previous: Promise<void>) => Promise<void>;
  styledSubtitle?: (frame: StyledSubtitleFrame | undefined) => void;
  createStyledSubtitle?: (document: string, publish: (frame: StyledSubtitleFrame | undefined) => void, failure: () => void) => Promise<StyledSubtitleSession>;
}
// Native indices are scoped to one media load. Compare source metadata, never translated labels.
interface PlaybackTrack extends TrackChoice {
  sourceTitle?: string;
  sourceCodec?: string;
  nativeEngine?: boolean;
  repeatedKey?: boolean;
}

// Selection resolves a key to its first eligible track. Rank and display that same
// track, but never let a repeated key qualify for manual recovery across loads.
function distinctPreparedTracks(tracks: PlaybackTrack[]): PlaybackTrack[] {
  const first = new Map<string, PlaybackTrack>();
  for (const track of tracks) {
    const prior = first.get(track.key);
    if (prior) {
      prior.repeatedKey = true;
    } else {
      first.set(track.key, track);
    }
  }
  return Array.from(first.values());
}

enum SubtitleWait { None, Local, All }
enum FocusResume { None, AwaitGain, AwaitPause }

interface ActiveSubtitleRead extends PlaybackSubtitleRead {
  revokedAt?: number;
}

interface TextCaptionWindow {
  cues: SubtitleCue[];
  selection: number;
  start: number;
  end: number;
}

interface NativeSubtitleCue {
  explicitStart: boolean;
  start: number;
  end: number;
  content: SubtitleContent;
}

interface NativeCaptionRequest {
  // Seek recovery belongs to the paused frame. Only a switch can follow a state change.
  switchState?: string;
  track: PlaybackTrack;
  cue?: NativeSubtitleCue;
}

interface NativeSubtitleWindow {
  key: string;
  cue?: NativeSubtitleCue;
  next?: NativeSubtitleCue;
}

interface ManualTrack {
  itemId: string;
  sourceId: string;
  sessionId: string;
  offline: boolean;
  filePath: string;
  track: PlaybackTrack;
  preferredLanguage: string;
  subtitlesOff: boolean;
}

interface PendingReport { route: PlaybackRoute; position: number; paused: boolean; saveFailed?: boolean; revision?: number }
interface PlaybackStart { position: number; paused: boolean }
interface PlaybackLoadState extends PlaybackStart { completed: boolean }
export interface PlaybackStatus {
  route: PlaybackRoute; state: string; position: number; duration: number; speed: number; width: number; height: number;
  checkpoint?: number;
  progressRevision?: number;
  checkpointCompleted?: boolean;
  backend?: PlaybackBackendInfo;
}

// Owns the native player and its FD. Every asynchronous callback is tied to one load.
export class PlaybackController {
  private static readonly progressReportIntervalMs: number = 5000;
  private static readonly styledRenderIntervalMs: number = 50;
  // Media3 1.2.1 AudioFocusManager for USAGE_MEDIA with movie content.
  private static readonly movieDuckGain: number = 0.2;
  private player: PlaybackEngine | undefined = undefined;
  private nativeWindow: NativeSubtitleWindow = { key: '' };
  private incomingWindow: NativeSubtitleWindow | undefined;
  private nativeCaptionRequest?: NativeCaptionRequest;
  private embeddedReader: EmbeddedSubtitleReader = new EmbeddedSubtitleReader();
  private nativeSelections: Promise<void> = Promise.resolve();
  private surfacePixelWidth: number = 0;
  private surfacePixelHeight: number = 0;
  private file: fs.File | undefined = undefined;
  private generation: number = 0;
  private failed: boolean = false;
  private closed: boolean = true;
  private retryPosition: number = 0;
  private openingPosition: number | undefined;
  private deferredSeek: boolean = false;
  private checkpoint: number | undefined = undefined;
  private seeking: boolean = false;
  private progressAfterSeek: boolean = false;
  private reportedStartPosition: number = 0;
  private acceptedSeeks: number = 0;
  private duration: number = 0;
  private checkpointCompleted: boolean = false;
  private finalCheckpoint: number | undefined = undefined;
  private finalDuration: number = 0;
  private finalized: boolean = true;
  private releasing: Promise<void> = Promise.resolve();
  private selection: number = 0;
  private subtitleRead: ActiveSubtitleRead | undefined = undefined;
  private audioSelection: number = 0;
  private preferenceRevision: number = 0;
  private audioOperations: Promise<void> = Promise.resolve();
  private pendingAudio: number = 0;
  private route: PlaybackRoute = new PlaybackRoute();
  private audio: PlaybackTrack[] = [];
  private subtitles: PlaybackTrack[] = [];
  private localTracksReady: boolean = false;
  private manualAudio: ManualTrack | undefined;
  private manualSubtitle: ManualTrack | undefined;
  private audioKey: string = '';
  private audioDisabled: boolean = false;
  private audioOffRequested: boolean = false;
  private audioOutputMayBeOff: boolean = false;
  private subtitleKey: string = '';
  private subtitleOffRequested: boolean = false;
  private subtitleOffConfirmed: boolean = false;
  private initialSubtitlesHidden: boolean = false;
  private automaticSubtitleRestoreKey: string = '';
  private cues: SubtitleCue[] = [];
  private textWindow?: TextCaptionWindow;
  private publishedCue?: NativeSubtitleCue;
  private publishedSelection: number = -1;
  private styled: StyledSubtitleSession | undefined;
  private styledTimer: number = -1;
  private styledVisible: boolean = true;
  private subtitleEnded: boolean = false;
  private position: number = 0;
  private started: boolean = false;
  private paused: boolean = false;
  private playRequested: boolean = false;
  private suspended: boolean = false;
  private configured: boolean = false;
  private starting: Promise<void> | undefined;
  private intentRevision: number = 0;
  private focusResume: FocusResume = FocusResume.None;
  private pendingPause: Promise<void> | undefined;
  private preparation: Promise<void> | undefined;
  private hidden: boolean = false;
  private lastReport: number = 0;
  private lastClockEvent: number = 0;
  private clockTimer: number = -1;
  private clockRevision: number = 0;
  private downloadStarted: boolean = false;
  private progressRevision: number | undefined = undefined;
  private savedPosition: number | undefined = undefined;
  // Only an explicit selection carries across loads, even if releasing a hold fails.
  private selectedRate: number = PlaybackRate.Normal;
  private rate: number = PlaybackRate.Normal;
  private volume: number = 1;
  private ducked: boolean = false;
  private volumePending: boolean = false;
  private reports: Promise<void> = Promise.resolve();
  private pendingProgress: Map<number, PendingReport> = new Map();
  private client: JellyfinClient | undefined;
  private view: PlayerView;
  private preferences: () => PlaybackPreferences;
  private engineFactory: PlaybackEngineFactory;
  constructor(client: JellyfinClient | undefined, view: PlayerView, preferences: () => PlaybackPreferences = () => new PlaybackPreferences(), engineFactory: PlaybackEngineFactory = () => NativePlaybackEngine.create()) {
    this.client = client; this.view = view; this.preferences = preferences; this.engineFactory = engineFactory;
  }

  private active(player: PlaybackEngine, generation: number): boolean {
    return !this.closed && !this.failed && this.player === player && this.generation === generation;
  }

  private send(event: string): void {
    const download = this.route.offline;
    if (event === 'Progress' && !download) {
      if (this.view.progressAllowed?.() === false) { return; }
      // Pause/resume can arrive before the seek settles. Neither the requested
      // position nor a late sample of the previous frame is a confirmed result.
      if (this.seeking) { this.progressAfterSeek = true; return; }
    }
    // Wait for a confirmed sample. Opening a file and immediately leaving must not orphan a server session.
    // The page commits download stops synchronously for the account outbox.
    if (!this.client || (download && (!this.view.reportDownload || event !== 'Progress' ||
      this.seeking || this.checkpoint === undefined || this.checkpointCompleted))) { return; }
    const generation = this.generation; const client = this.client;
    const report: PendingReport = { route: this.route, position: this.position, paused: this.paused };
    const status = event === 'Stopped' ? this.snapshot() : undefined;
    if (status && status.checkpoint === undefined && this.finalCheckpoint !== undefined) {
      status.checkpoint = this.finalCheckpoint; status.duration = this.finalDuration;
    }
    if (event === '') { this.reportedStartPosition = report.position; }
    if (status) {
      status.progressRevision = this.progressRevision;
      // End the server session at the same checkpoint as local history. Without
      // a sample, retain its start rather than committing an unconfirmed jump.
      if (this.seeking) { report.position = status.checkpoint ?? this.reportedStartPosition; }
    }
    if (event === 'Progress') {
      // A stalled start or progress request may coalesce HTTP reports, never confirmed local positions.
      if (!download && this.started && !this.seeking && this.checkpoint !== undefined && !this.checkpointCompleted &&
        this.checkpoint !== this.savedPosition && this.view.saveProgress) {
        try {
          const revision = this.view.saveProgress(this.route, this.checkpoint);
          if (revision !== undefined) { this.progressRevision = revision; this.savedPosition = this.checkpoint; }
        } catch (e) { report.saveFailed = true; }
      }
      if (!this.seeking && !report.saveFailed && report.position === this.savedPosition) {
        report.revision = this.progressRevision;
      }
      const pending = this.pendingProgress.get(generation);
      if (pending) {
        pending.position = report.position; pending.paused = report.paused; pending.saveFailed = report.saveFailed;
        pending.revision = report.revision;
        return;
      }
      this.pendingProgress.set(generation, report);
    }
    // Recheck after both the report queue and the client's shared version negotiation.
    const allowed = status ? this.view.stopAllowed : this.view.progressAllowed;
    const transmit = (): Promise<void> => {
      if (allowed && !allowed()) { return Promise.resolve(); }
      return client.report(event, report.route.item.Id, report.route.mediaSourceId,
        report.route.playSessionId, report.position / JellyfinTime.millisecondsPerSecond, report.paused, undefined, allowed);
    };
    if (status && this.view.reportStop) {
      // Register now so a watched edit from the returning detail page cannot pass this stop.
      this.reports = this.view.reportStop(status, transmit, this.reports).then(() => {
        if (generation === this.generation) { this.view.reportError(false); }
      }, () => {
        if (generation === this.generation) { this.view.reportError(true); }
      });
      return;
    }
    this.reports = this.reports.then(async () => {
      if (event === 'Progress') {
        this.pendingProgress.delete(generation);
        // A previous HTTP request may have held this report across an account switch.
        if (!download && this.view.progressAllowed?.() === false) { return; }
      }
      try {
        if (download && this.view.reportDownload) {
          const current = (): boolean => generation === this.generation && !this.closed && this.started;
          const seconds = report.position / JellyfinTime.millisecondsPerSecond;
          if (!this.downloadStarted) {
            await this.view.reportDownload(report.route, current, async (admit: () => Promise<void>): Promise<void> => {
              await client.report('', report.route.item.Id, '', '', seconds, report.paused, admit);
              if (current()) { this.downloadStarted = true; }
            });
          }
          if (this.downloadStarted) {
            await this.view.reportDownload(report.route, current, (admit: () => Promise<void>): Promise<void> =>
              client.report(event, report.route.item.Id, '', '', seconds, report.paused, admit), report.position);
          }
          return;
        }
        if (report.revision !== undefined && this.view.reportProgress) {
          await this.view.reportProgress(report.route, report.revision, transmit);
        } else { await transmit(); }
        if (generation === this.generation) { this.view.reportError(report.saveFailed === true); }
      } catch (e) { if (generation === this.generation) { this.view.reportError(true); } }
    });
  }

  private stopClockWatch(): void {
    ++this.clockRevision;
    if (this.clockTimer >= 0) { clearTimeout(this.clockTimer); this.clockTimer = -1; }
  }

  private watchClock(player: PlaybackEngine, generation: number): void {
    this.stopClockWatch();
    if (!(player instanceof NativePlaybackEngine)) { return; }
    const revision = this.clockRevision;
    const interval = PlaybackController.progressReportIntervalMs;
    this.lastClockEvent = Date.now();
    const check = (): void => {
      if (revision !== this.clockRevision || !this.active(player, generation)) { return; }
      this.clockTimer = -1;
      if (!this.started || this.view.progressAllowed?.() === false) { return; }
      // Avoid restarting a timer on every frame. Only sample after a full interval of silence.
      const elapsed = Date.now() - this.lastClockEvent;
      if (elapsed < 0) { this.lastClockEvent = Date.now(); }
      const remaining = interval - Math.max(0, elapsed);
      this.clockTimer = setTimeout(check, remaining > 0 ? remaining : interval);
      if (remaining > 0) { return; }
      if (this.paused || player.state !== 'playing' || !this.captureProgress(player)) { return; }
      this.publishTime(player.duration);
    };
    this.clockTimer = setTimeout(check, interval);
  }

  private publishTime(duration: number): void {
    this.lastClockEvent = Date.now();
    this.view.time(this.position, duration);
    this.renderSubtitle();
    if (!this.seeking && this.started && !this.paused && Date.now() - this.lastReport >= PlaybackController.progressReportIntervalMs) {
      this.lastReport = Date.now();
      this.send('Progress');
    }
  }

  private stopReport(): void {
    this.stopClockWatch();
    this.progressAfterSeek = false;
    if (this.started) {
      this.paused = true; this.send('Stopped'); this.started = false;
      this.downloadStarted = false;
      this.progressRevision = undefined; this.savedPosition = undefined;
    }
  }

  // The detail page can resume while SystemPlayback is still releasing PiP.
  // Commit the offline stop now, but leave the native player and file to close().
  settleOfflineExit(): void {
    if (!this.route.offline || this.finalized) { return; }
    ++this.generation;
    this.beginClose(true);
  }

  async close(finalize: boolean = true): Promise<void> {
    this.beginClose(finalize);
    await this.releasePlayer();
  }

  // Native playback can advance between time callbacks. Only seek/time events
  // may move the checkpoint backwards or confirm a jump.
  private captureProgress(player: PlaybackEngine): boolean {
    if (!this.started || this.seeking || this.closed || this.failed || this.checkpointCompleted) { return false; }
    const position = this.currentPosition();
    const duration = player.duration;
    if (position <= this.position || (duration > 0 && position > duration)) { return false; }
    this.position = position;
    this.retryPosition = position;
    this.confirmPosition(position, duration);
    return true;
  }

  private captureRunningProgress(): void {
    // Pauses already captured their clock. AVPlayer cannot be queried in error state.
    if (this.player?.state === 'playing') { this.captureProgress(this.player); }
  }

  private beginClose(finalize: boolean): void {
    this.captureRunningProgress();
    if (finalize) {
      this.clearManualTracks();
      this.audioDisabled = false; this.audioOffRequested = false;
      this.subtitleOffRequested = false; this.subtitleOffConfirmed = false;
    }
    this.beginItemClose(finalize);
  }

  private beginItemClose(finalize: boolean): void {
    this.stopClockWatch();
    this.requestPlayback(false);
    this.pendingPause = undefined;
    this.starting = undefined;
    this.configured = false;
    const status = this.snapshot();
    if (status.checkpoint === undefined && this.finalCheckpoint !== undefined) { status.checkpoint = this.finalCheckpoint; status.duration = this.finalDuration; }
    this.closed = true;
    if (finalize && !this.finalized) {
      this.finalized = true;
      try { this.view.closed?.(status); } catch (e) { this.view.reportError(true); }
    }
  }

  private async releasePlayer(): Promise<void> {
    this.openingPosition = undefined;
    this.localTracksReady = false;
    this.stopReport(); ++this.generation; this.advanceSubtitleSelection(); ++this.audioSelection; ++this.preferenceRevision;
    this.audioOperations = Promise.resolve(); this.pendingAudio = 0;
    this.audioOutputMayBeOff = false;
    this.initialSubtitlesHidden = false;
    this.automaticSubtitleRestoreKey = '';
    const player = this.player; const file = this.file;
    this.player = undefined; this.file = undefined; this.preparation = undefined;
    this.ducked = false;
    this.volumePending = false;
    this.closeStyled();
    this.nativeSelections = Promise.resolve();
    this.nativeWindow = { key: '' };
    this.incomingWindow = undefined;
    this.cues = []; this.publishCaption(new SubtitleContent()); this.view.frame?.(false);
    if (!player && !file) { return; }
    // New loads wait for every detached player, including one released after a fatal error.
    this.releasing = this.releasing.then(async () => {
      try { if (player) { await player.release(); } }
      catch (e) { if (!this.failed) { this.view.error(text('player_release_failed')); } }
      finally { if (file) { fs.closeSync(file); } }
    });
    await this.releasing;
  }

  private fail(generation: number, message: string = 'play_error'): void {
    if (generation !== this.generation || this.closed || this.failed) { return; }
    this.captureRunningProgress();
    this.requestPlayback(false);
    this.pendingPause = undefined;
    this.failed = true; this.paused = true; this.subtitleEnded = true; this.position = this.retryPosition;
    this.releasePlayer();
    this.view.state('error'); this.view.error(text(message));
  }

  async retry(surface: string): Promise<void> {
    if (!this.failed || this.hidden) { return; }
    await this.load(this.route, surface, { position: this.retryPosition, paused: false, completed: false }, true);
  }

  open(route: PlaybackRoute, surface: string, position: number = -1, paused: boolean = false): Promise<void> {
    return this.load(route, surface, { position, paused, completed: false });
  }

  // Sample only after the replacement is ready. A pending seek belongs to the
  // next source, while the departing source stops at its confirmed clock.
  captureSourceState(): PlaybackStart | undefined {
    if (this.finalized || this.failed) { return undefined; }
    this.captureRunningProgress();
    return { position: this.pendingSeekTarget ?? this.position, paused: this.pauseOnReload() };
  }

  private pauseOnReload(): boolean {
    // Play can be queued behind a native pause. A focus interruption still
    // requires its own resume, even when playback had previously been requested.
    const queuedPlay = this.pendingPause !== undefined && this.focusResume === FocusResume.None;
    return !this.playRequested || (this.paused && !queuedPlay);
  }

  openSurface(route: PlaybackRoute, surface: string): Promise<void> {
    const sameRoute = route === this.route;
    if (sameRoute && (this.failed || this.finalized)) { return Promise.resolve(); }
    let position = -1;
    let paused = false;
    let completed = false;
    if (sameRoute) {
      this.captureRunningProgress();
      paused = this.pauseOnReload();
      completed = this.checkpointCompleted;
      // Keep a rewind from the end independent of the last confirmed completion.
      position = this.pendingSeekTarget ?? (completed ? 0 : (this.checkpoint ?? this.retryPosition));
    }
    return this.load(route, surface, { position, paused, completed }, sameRoute);
  }

  private clearManualTracks(): void {
    this.manualAudio = undefined;
    this.manualSubtitle = undefined;
  }

  private async load(route: PlaybackRoute, surface: string, state: PlaybackLoadState, recovering: boolean = false): Promise<void> {
    const sameSession = !this.finalized && route.offline === this.route.offline && route.item.Id === this.route.item.Id &&
      route.mediaSourceId === this.route.mediaSourceId && route.filePath === this.route.filePath;
    if (!recovering || !sameSession || route !== this.route) { this.clearManualTracks(); }
    const resume = state.position >= 0 ? state.position : (route.item.UserData?.PlaybackPositionTicks ?? 0) / JellyfinTime.ticksPerMillisecond;
    // A departing file needs its own stop, while manual audio/subtitle off belongs to the whole queue.
    const suspended = recovering && sameSession && route === this.route && this.suspended;
    this.beginItemClose(this.route.offline && !sameSession);
    const closing = this.releasePlayer(); const generation = this.generation;
    this.finalized = false;
    this.route = route;
    this.rate = this.selectedRate;
    this.position = 0;
    this.retryPosition = Number.isFinite(resume) && resume >= 0 ? resume : 0;
    // An explicit seek (including zero) needs a native acknowledgement even
    // after a Surface replacement. A saved resume outside the video still starts at zero.
    if (!recovering) { this.deferredSeek = false; }
    this.openingPosition = this.retryPosition;
    // Publish the pending request before release yields; a newer pause or Surface must own the latest intent.
    this.paused = state.paused;
    this.requestPlayback(!state.paused);
    this.suspended = suspended;
    this.checkpoint = state.completed ? this.finalCheckpoint : undefined;
    this.progressRevision = undefined; this.savedPosition = undefined;
    this.setSeeking(false);
    this.duration = state.completed ? this.finalDuration : 0;
    this.checkpointCompleted = state.completed;
    if (!sameSession) { this.finalCheckpoint = undefined; this.finalDuration = 0; }
    await closing; await this.releasing;
    if (generation !== this.generation) { return; }
    this.closed = false; this.failed = false;
    this.started = false; this.subtitleEnded = false;
    this.audio = []; this.subtitles = []; this.audioKey = ''; this.subtitleKey = ''; this.lastReport = 0;
    this.view.tracks([], [], '', ''); this.view.time(0, 0); this.view.state('loading');
    try {
      const player = await this.engineFactory();
      if (generation !== this.generation) { await player.release(); return; }
      this.player = player;
      const preferences = this.preferences();
      player.setInitialTrackLanguages?.(preferences.audioLanguage, preferences.subtitleLanguage);
      if (this.subtitleOffRequested || preferences.subtitlesOff || this.manualSubtitle) {
        // Hide the engine default until the replacement confirms the requested caption.
        this.initialSubtitlesHidden = true;
        await player.setNativeSubtitleVisible(false);
        if (!this.active(player, generation)) { return; }
      }
      if (this.surfacePixelWidth > 0 && this.surfacePixelHeight > 0) { player.setSurfaceSize(this.surfacePixelWidth, this.surfacePixelHeight); }
      player.bind({ state: (state: string) => {
        if (!this.active(player, generation)) { return; }
        if (state === 'playing') { this.starting = undefined; }
        if (state === 'playing' && this.paused) { this.pausePlayback(this.suspended); return; }
        if (state === 'error') { this.fail(generation); return; }
        if (state === 'paused' && this.captureProgress(player)) {
          this.view.time(this.position, player.duration);
          this.renderSubtitle();
        }
        if (state === 'playing' || state === 'paused') { this.followCaptionSwitch(player, state); }
        this.view.state(state);
        if (state === 'initialized') {
          try {
            player.surfaceId = surface;
            player.audioRendererInfo = { usage: audio.StreamUsage.STREAM_USAGE_MOVIE, rendererFlags: 0 };
            const preparing = Promise.resolve().then(async () => {
              if (this.active(player, generation)) { await player.prepare(this.paused && this.view.beforeFrame?.() === true); }
            });
            this.preparation = preparing;
            preparing.then(() => {
              if (this.preparation === preparing) { this.preparation = undefined; }
            }, () => {
              if (this.preparation === preparing) { this.preparation = undefined; }
              if (this.active(player, generation)) { this.fail(generation); }
            });
          } catch (e) { this.fail(generation); }
        } else if (state === 'prepared') {
          this.prepared(player, generation);
        } else if (state === 'playing') {
          this.paused = false;
          this.watchClock(player, generation);
          if (!this.started) { this.started = true; this.send(''); } else { this.send('Progress'); }
          this.syncStyled();
        } else if (state === 'paused') {
          this.stopClockWatch();
          this.paused = true; if (this.started) { this.send('Progress'); }
          this.syncStyled();
          if (this.focusResume === FocusResume.AwaitPause && this.active(player, generation)) {
            this.focusResume = FocusResume.None;
            this.resumeInterrupted(player, generation, this.intentRevision);
          }
        } else if (state === 'completed') {
          this.setDucking(player, false);
          this.requestPlayback(false);
          this.subtitleEnded = true; this.clearNativeCues(); this.publishCaption(new SubtitleContent());
          this.syncStyled();
          this.confirmPosition(player.duration, player.duration, true); this.setSeeking(false);
          this.position = player.duration; this.view.time(this.position, player.duration); this.stopReport(); this.view.complete();
        }
      }, time: (position: number) => {
        if (!this.active(player, generation) || !Number.isFinite(position) || position < 0) { return; }
        // The engine may tick while discovering tracks, before the opening seek.
        if (!this.configured && !this.seeking) { return; }
        this.position = position;
        if (this.started && !this.seeking) {
          this.confirmPosition(position, player.duration);
          this.retryPosition = position;
        }
        this.publishTime(player.duration);
      }, seek: (position: number) => {
        if (!this.active(player, generation) || !Number.isFinite(position) || position < 0) { return; }
        const publish = this.seeking && this.started && !this.route.offline && (this.paused || this.progressAfterSeek);
        this.progressAfterSeek = false;
        this.lastClockEvent = Date.now();
        this.setSeeking(false); this.position = position; this.retryPosition = position; this.confirmPosition(position, player.duration);
        this.restoreNativeCue(player, position);
        if (publish) { this.send('Progress'); }
        this.view.time(position, player.duration); this.renderSubtitle();
      }, subtitle: (info: EngineSubtitle) => {
        if (!this.active(player, generation)) { return; }
        // SubtitleInfo carries no track index. Hold early cues until the command
        // and visibility change succeed, without replacing the confirmed cue.
        const target = this.incomingWindow ?? this.nativeWindow;
        const start = info.startTime ?? this.position;
        this.receiveNativeCue(target, { explicitStart: info.startTime !== undefined && start >= 0,
          start: start, end: start + (info.duration ?? 0),
          content: info.content ?? new SubtitleContent(info.text ?? '') });
        if (!this.incomingWindow) { this.renderSubtitle(); }
        }, frame: () => { if (this.active(player, generation) && this.view.beforeFrame?.() !== false) { this.view.frame?.(true); } }, error: () => { if (this.active(player, generation)) { this.fail(generation); } },
        interrupt: (event: PlaybackInterruption) => { this.interrupted(player, generation, event); }});
      if (route.offline && route.filePath) {
        this.file = fs.openSync(route.filePath, fs.OpenMode.READ_ONLY);
        player.fdSrc = { fd: this.file.fd, offset: 0, length: fs.statSync(route.filePath).size };
      } else { player.url = route.url; }
    } catch (e) {
      const code = (e as Error).message;
        this.fail(generation, ['engine_load_failed', 'engine_invalid', 'engine_restore_failed', 'engine_mpv_unavailable',
          'mpv_options_load_failed', 'mpv_options_invalid', 'mpv_options_restore_failed', 'mpv_audio_output_unsupported'].includes(code) ? code : 'play_error');
    }
  }

  get resumeOnReturn(): boolean { return this.suspended; }
  cancelForegroundResume(): void { this.suspended = false; }

  private requestPlayback(playing: boolean): number {
    this.playRequested = playing; this.focusResume = FocusResume.None; this.suspended = false;
    return ++this.intentRevision;
  }

  private playWithVolume(player: PlaybackEngine): Promise<void> {
    if (this.volumePending) { this.setDucking(player, this.ducked); }
    const operation = player.play();
    this.starting = player.state === 'playing' ? undefined : operation;
    const settled = (): void => { if (this.starting === operation) { this.starting = undefined; } };
    operation.then(settled, settled);
    return operation;
  }

  private writeVolume(player: PlaybackEngine, value: number): void {
    player.setVolume(this.ducked ? value * PlaybackController.movieDuckGain : value);
    this.volumePending = false;
  }

  private setDucking(player: PlaybackEngine, ducked: boolean): void {
    if (this.ducked === ducked && !this.volumePending) { return; }
    if (!['prepared', 'playing', 'paused', 'completed'].includes(player.state)) { return; }
    if (ducked && player.state === 'completed') { return; }
    // Remember the requested gain even on rejection. A repeated signal or the next
    // volume change must retry it without compounding or retaining the old gain.
    this.ducked = ducked;
    try { this.writeVolume(player, this.volume); }
    catch (e) { this.volumePending = true; this.view.error(text('volume_failed')); }
  }

  private interrupted(player: PlaybackEngine, generation: number, event: PlaybackInterruption): void {
    if (!this.active(player, generation)) { return; }
    if (event.forceType !== audio.InterruptForceType.INTERRUPT_FORCE && event.forceType !== audio.InterruptForceType.INTERRUPT_SHARE) { return; }
    // Only AVPlayer's shared hints ask the app to change gain. System-forced
    // ducking and MPV renderer/session notifications already have an owner.
    if (player instanceof NativePlaybackEngine && !event.handled &&
      event.forceType === audio.InterruptForceType.INTERRUPT_SHARE) {
      if (event.eventType === audio.InterruptType.INTERRUPT_TYPE_BEGIN && event.hintType === audio.InterruptHint.INTERRUPT_HINT_DUCK) {
        this.setDucking(player, true);
        return;
      }
      if (event.eventType === audio.InterruptType.INTERRUPT_TYPE_END && event.hintType === audio.InterruptHint.INTERRUPT_HINT_UNDUCK) {
        this.setDucking(player, false);
        return;
      }
    }
    if (event.eventType === audio.InterruptType.INTERRUPT_TYPE_BEGIN &&
      (event.hintType === audio.InterruptHint.INTERRUPT_HINT_PAUSE || event.hintType === audio.InterruptHint.INTERRUPT_HINT_STOP)) {
      this.setDucking(player, false);
      this.suspended = false;
      if (event.hintType === audio.InterruptHint.INTERRUPT_HINT_STOP) { this.requestPlayback(false); }
      else {
        // Native stateChange('paused') can precede audioInterrupt. Keep the
        // requested play intent separately from that observed platform state.
        this.focusResume = this.playRequested && this.started ? FocusResume.AwaitGain : FocusResume.None;
        ++this.intentRevision;
      }
      this.paused = true; this.syncStyled();
      if (!event.handled && event.forceType !== audio.InterruptForceType.INTERRUPT_FORCE && player.state === 'playing' && !this.pendingPause) {
        // Shared hints ask the application to apply pause. A very short
        // interruption can end before that asynchronous operation completes.
        const operation = Promise.resolve().then((): Promise<void> => player.pause());
        this.pendingPause = operation;
        operation.then(() => {
          if (this.pendingPause === operation) { this.pendingPause = undefined; }
        }, () => {
          if (this.pendingPause === operation) { this.pendingPause = undefined; }
          if (this.active(player, generation)) { this.fail(generation); }
        });
      }
      this.view.interrupted?.();
    } else if (event.eventType === audio.InterruptType.INTERRUPT_TYPE_END &&
      event.forceType === audio.InterruptForceType.INTERRUPT_SHARE && event.hintType === audio.InterruptHint.INTERRUPT_HINT_RESUME &&
      this.focusResume === FocusResume.AwaitGain && this.playRequested) {
      // The native pause and the audio focus notifications arrive independently.
      // A shared pause already has its own acknowledgement in pendingPause.
      if (!this.pendingPause && player.state === 'playing') {
        this.focusResume = FocusResume.AwaitPause;
        return;
      }
      this.focusResume = FocusResume.None;
      this.resumeInterrupted(player, generation, this.intentRevision);
    }
  }

  private async resumeInterrupted(player: PlaybackEngine, generation: number, revision: number): Promise<void> {
    try {
      const pausing = this.pendingPause;
      if (pausing) { await pausing; }
      if (!this.active(player, generation) || revision !== this.intentRevision || !this.playRequested) { return; }
      const permitted = this.view.beforePlay ? await this.view.beforePlay() : true;
      if (!this.active(player, generation) || revision !== this.intentRevision || !this.playRequested) { return; }
      if (!permitted || this.hidden || player.state !== 'paused') { this.requestPlayback(false); return; }
      this.paused = false; this.subtitleEnded = false;
      await this.playWithVolume(player);
    } catch (e) {
      if (this.active(player, generation) && revision === this.intentRevision) {
        this.requestPlayback(false); this.paused = true; this.syncStyled(); this.view.error(text('play_error'));
      }
    }
  }

  private async prepared(player: PlaybackEngine, generation: number): Promise<void> {
    try {
      const preparing = this.preparation;
      if (preparing) { await preparing; }
      if (!this.active(player, generation)) { return; }
      this.duration = Number.isFinite(player.duration) && player.duration > 0 ? player.duration : 0;
      const descriptions = await player.getTrackDescription();
      if (!this.active(player, generation)) { return; }
      const selected = await player.getSelectedTracks();
      if (!this.active(player, generation)) { return; }
      for (const info of descriptions) {
        const index = info[media.MediaDescriptionKey.MD_KEY_TRACK_INDEX] as number;
        const type = info[media.MediaDescriptionKey.MD_KEY_TRACK_TYPE] as number;
        if (!Number.isSafeInteger(index) || index < 0 || (type !== media.MediaType.MEDIA_TYPE_AUD && type !== media.MediaType.MEDIA_TYPE_SUBTITLE)) { continue; }
        const codec = player.getTrackCodecName?.(index) ?? '';
        const label = nativeTrackLabel(info, type, index, codec);
        const language = info[media.MediaDescriptionKey.MD_KEY_LANGUAGE];
        const name = info[media.MediaDescriptionKey.MD_KEY_TRACK_NAME];
        const mime = info[media.MediaDescriptionKey.MD_KEY_CODEC_MIME];
        const track: PlaybackTrack = { key: `native:${index}`, index: index, type: type, label: label, remote: false,
          language: typeof language === 'string' ? language : '', nativeEngine: player instanceof NativePlaybackEngine,
          sourceTitle: typeof name === 'string' ? name : '', sourceCodec: codec || (typeof mime === 'string' ? mime : '') };
        if (type === media.MediaType.MEDIA_TYPE_AUD) { this.audio.push(track); if (selected.includes(index)) { this.audioKey = track.key; } }
        else { this.subtitles.push(track); if (selected.includes(index)) { this.subtitleKey = track.key; } }
      }
      this.nativeWindow.key = this.subtitleKey;
      if (this.route.offline) {
        this.localTracksReady = true;
        this.refreshLocalSubtitles(false);
      } else {
        const source = this.route.sources.find((source) => source.Id === this.route.mediaSourceId);
        for (const stream of source?.MediaStreams ?? []) {
          if (textSubtitle(stream)) {
            this.subtitles.push({ key: `server:${stream.Index}`, index: stream.Index, type: media.MediaType.MEDIA_TYPE_SUBTITLE,
              label: text('server_subtitle', externalSubtitleDetails(stream.DisplayTitle, stream.Language,
                stream.Codec, stream.Index)), remote: true,
              language: stream.Language ?? '', format: subtitleFormat(stream), sourceTitle: stream.DisplayTitle, sourceCodec: stream.Codec });
          }
        }
      }
      this.audio = distinctPreparedTracks(this.audio);
      this.subtitles = distinctPreparedTracks(this.subtitles);
      if (this.audioOffRequested && this.audio.length > 0) {
        // A replacement engine confirms the latest session intent itself; an
        // obsolete engine's pending result is never its confirmation.
        // In particular, first-frame preparation may have restored native mute.
        this.audioOutputMayBeOff = true;
        await player.selectAudioTrack(undefined);
        if (!this.active(player, generation)) { return; }
        this.audioDisabled = true; this.audioKey = '';
      } else if (!this.audioOffRequested) {
        this.audioDisabled = false;
      }
      if (this.subtitleOffRequested) {
        // Track keys belong to one media source. A manual off choice belongs
        // to the session and must be confirmed by the replacement engine.
        const confirmed = await this.selectSubtitleCandidate('', false);
        if (!this.active(player, generation)) { return; }
        if (!confirmed && this.subtitleOffRequested) { this.fail(generation, 'subtitle_failed'); return; }
      } else {
        this.subtitleOffConfirmed = false;
      }
      const preferences = this.preferences();
      this.manualAudio = this.audioOffRequested ? undefined :
        this.recoverTrack(this.manualAudio, this.audio, preferences.audioLanguage, false);
      this.manualSubtitle = this.subtitleOffRequested ? undefined :
        this.recoverTrack(this.manualSubtitle, this.subtitles, preferences.subtitleLanguage, preferences.subtitlesOff);
      if (this.manualSubtitle) { this.subtitleKey = ''; }
      this.emitTracks(); this.view.time(this.position, player.duration);
      await this.applyTrackPreferences(preferences, SubtitleWait.None, undefined, this.manualAudio?.track.key, this.manualSubtitle);
      if (!this.active(player, generation)) { return; }
      // A seek already sent during track discovery clears the opening target.
      const resume = this.openingPosition;
      this.openingPosition = undefined;
      if (resume !== undefined && this.deferredSeek) {
        this.submitSeek(player, this.seekTarget(player, resume));
        this.deferredSeek = false;
      } else if (resume !== undefined && resume > 0 && resume < player.duration) {
        this.submitSeek(player, resume);
      }
      player.setSpeed(nativePlaybackSpeed(this.rate)!);
      if (this.volume !== 1 && !this.volumePending) { this.writeVolume(player, this.volume); }
      this.configured = true;
      if (!this.paused && !this.hidden) {
        const revision = this.intentRevision;
        const permitted = this.view.beforePlay ? await this.view.beforePlay() : true;
        if (permitted && revision === this.intentRevision && this.active(player, generation) && !this.paused && !this.hidden) {
          await this.playWithVolume(player);
        }
      }
    } catch (e) { if (this.active(player, generation)) { this.fail(generation); } }
  }

  private confirmPosition(position: number, duration: number, completed: boolean = false): void {
    this.checkpoint = position; this.checkpointCompleted = completed;
    this.finalCheckpoint = position; this.finalDuration = duration;
  }

  get relativeVolume(): number { return this.volume; }
  setSurfaceSize(width: number, height: number): void {
    if (!SurfaceGeometry.valid(width, height)) { return; }
    this.surfacePixelWidth = width; this.surfacePixelHeight = height;
    if (this.player && !this.closed && !this.failed) { this.player.setSurfaceSize(width, height); }
  }
  setVolume(value: number): boolean {
    if (!Number.isFinite(value) || value < 0 || value > 1) { return false; }
    try {
      if (this.player && ['prepared', 'playing', 'paused'].includes(this.player.state)) { this.writeVolume(this.player, value); }
      this.volume = value; return true;
    } catch (e) { this.view.error(text('volume_failed')); return false; }
  }
  private localSubtitles(): DownloadSubtitle[] {
    return this.view.localSubtitles ? this.view.localSubtitles(this.route) : (this.route.subtitles ?? []);
  }

  // A retry can reuse a path and stream number. Retain the track object only for the same choice.
  refreshLocalSubtitles(publish: boolean = true): void {
    if (!this.localTracksReady || !this.route.offline || this.closed || this.failed) { return; }
    const previous = this.subtitles;
    const next = previous.filter((track: PlaybackTrack) => !track.key.startsWith('local:'));
    const local = new Map<number, PlaybackTrack>();
    for (const track of previous) {
      if (track.key.startsWith('local:')) { local.set(track.index, track); }
    }
    for (const subtitle of this.localSubtitles()) {
      if (subtitle.state !== 'ready') { continue; }
      const old = local.get(subtitle.index);
      if (old && old.path === subtitle.path && old.format === (subtitle.format ?? 'srt') &&
        old.language === subtitle.language && old.sourceTitle === subtitle.title) {
        next.push(old);
      } else {
        next.push({ key: `local:${subtitle.index}`, index: subtitle.index, type: media.MediaType.MEDIA_TYPE_SUBTITLE,
          label: text('offline_subtitle', externalSubtitleDetails(subtitle.title, subtitle.language,
            subtitle.format, subtitle.index)), remote: false,
          language: subtitle.language, path: subtitle.path, format: subtitle.format ?? 'srt', sourceTitle: subtitle.title });
      }
    }
    if (next.length === previous.length && next.every((track: PlaybackTrack, i: number) => track === previous[i])) { return; }
    this.subtitles = next;
    if (!publish) { return; }
    const lost = (key: string): boolean => key.startsWith('local:') &&
      !next.some((track: PlaybackTrack) => track.key === key && previous.includes(track));
    if (lost(this.automaticSubtitleRestoreKey)) { this.automaticSubtitleRestoreKey = ''; }
    if (this.manualSubtitle && lost(this.manualSubtitle.track.key)) { this.manualSubtitle = undefined; }
    if (lost(this.subtitleKey)) {
      this.subtitleKey = ''; this.cues = [];
      this.closeStyled(); this.renderSubtitle();
    }
    this.emitTracks();
  }

  private emitTracks(): void { this.view.tracks(this.audio.slice(), this.subtitles.slice(), this.audioKey, this.subtitleKey); }
  private publishNativeCaption(cue?: NativeSubtitleCue): void {
    // Each engine event creates a new cue, even when only styling or position changed.
    if (!this.textWindow && this.publishedSelection === this.selection && this.publishedCue === cue) { return; }
    this.publishCaption(cue?.content ?? new SubtitleContent(), undefined, cue);
  }

  private publishCaption(value: SubtitleContent, interval?: TextCaptionWindow, cue?: NativeSubtitleCue): void {
    this.publishedCue = cue;
    this.publishedSelection = this.selection;
    this.textWindow = interval;
    value = displaySubtitleContent(value);
    value.revision = `${this.generation}:${this.selection}`;
    value.positioned.forEach((cue: PositionedSubtitle) => { cue.revision = value.revision; });
    if (this.view.caption) { this.view.caption(value); } else { this.view.subtitle(value.text); }
  }
  private receiveNativeCue(target: NativeSubtitleWindow, cue: NativeSubtitleCue): void {
    if (!Number.isFinite(cue.start) || !Number.isFinite(cue.end) || cue.end <= cue.start ||
      (!cue.content.text && !cue.content.positioned.length)) {
      this.nativeCaptionRequest = undefined;
      target.cue = undefined;
      target.next = undefined;
      return;
    }
    // A future decoder update cannot fill the current frame. Keep the lookup
    // until the successor becomes due, or a current cue or clear supersedes it.
    if (target !== this.nativeWindow || this.seeking || !this.nativeCaptionRequest?.switchState ||
      !cue.explicitStart || cue.start <= this.position) {
      this.nativeCaptionRequest = undefined;
    }
    // Only a confirmed track can associate two updates with the same selection.
    if (target === this.nativeWindow) {
      if (!this.seeking && target.cue && this.position >= target.cue.end) {
        target.cue = target.next;
        target.next = undefined;
      }
      if (target.cue && cue.start === target.cue.start) {
        target.cue = cue;
        return;
      }
      if (target.cue && cue.start > target.cue.start && (this.seeking || cue.start > this.position)) {
        if (!target.next || cue.start <= target.next.start) { target.next = cue; }
        return;
      }
    }
    target.cue = cue;
    target.next = undefined;
  }

  // A paused AVPlayer can defer subtitle delivery until playback resumes.
  private pausedCaptionForSeek(player: PlaybackEngine): NativeCaptionRequest | undefined {
    if (!(player instanceof NativePlaybackEngine) || player.state !== 'paused' || this.incomingWindow ||
      !this.subtitleKey.startsWith('native:') || this.subtitleKey !== this.nativeWindow.key) { return undefined; }
    const track = this.subtitles.find((value: PlaybackTrack) => value.key === this.subtitleKey);
    if (!track) { return undefined; }
    const request: NativeCaptionRequest = { track: track };
    if (this.seeking) {
      request.cue = this.nativeCaptionRequest?.cue;
    } else {
      const cue = this.publishedCue;
      if (cue?.explicitStart && cue === this.nativeWindow.cue && this.publishedSelection === this.selection) {
        const end = Math.min(cue.end, this.nativeWindow.next?.start ?? cue.end);
        request.cue = { start: cue.start, end: end, explicitStart: true, content: cue.content };
      }
    }
    return request;
  }

  private followCaptionSwitch(player: PlaybackEngine, state: string): void {
    const request = this.nativeCaptionRequest;
    if (!request || request.switchState === state) { return; }
    if (!request.switchState) {
      if (state === 'playing') { this.nativeCaptionRequest = undefined; }
      return;
    }
    // Retire the old read even when a rapid toggle returns to the same state.
    this.nativeCaptionRequest = undefined;
    this.restoreSelectedTrack(player, request.track);
  }

  // AVPlayer can acknowledge a track switch without sending any text.
  // A concurrent seek owns the clock until its actual landing is known.
  private restoreSelectedTrack(player: PlaybackEngine, track: PlaybackTrack): void {
    if (!(player instanceof NativePlaybackEngine) || (player.state !== 'paused' && player.state !== 'playing') || !this.route.offline ||
      !this.file || this.subtitleEnded || this.incomingWindow || track.repeatedKey ||
      track.key !== this.nativeWindow.key || !track.key.startsWith('native:')) { return; }
    this.nativeCaptionRequest = { track: track, switchState: player.state };
    if (!this.seeking) { this.restoreNativeCue(player, this.position); }
  }

  private restoreNativeCue(player: PlaybackEngine, position: number): void {
    const request = this.nativeCaptionRequest;
    if (!request || this.incomingWindow || this.subtitleKey !== request.track.key ||
      this.nativeWindow.key !== request.track.key) { return; }
    const expectedState = request.switchState ?? 'paused';
    if (player.state !== expectedState) { return; }
    const current = this.nativeWindow.cue;
    if (current && position >= current.start && position < current.end) {
      this.nativeCaptionRequest = undefined;
      return;
    }
    const cue = request.cue;
    if (cue && position >= cue.start && position < cue.end) {
      this.nativeWindow.cue = cue;
      this.nativeCaptionRequest = undefined;
      return;
    }
    const file = this.file;
    if (!this.route.offline || !file || request.track.repeatedKey || !Number.isSafeInteger(position)) { return; }
    const generation = this.generation;
    // A native track index only refers to this exact open file, never a Jellyfin stream index.
    this.embeddedReader.read({
      fd: file.fd, index: request.track.index, position: position,
      current: (): boolean => this.active(player, generation) && this.file === file && !this.seeking &&
        (expectedState === 'playing' || this.position === position) && player.state === expectedState && !this.subtitleEnded && !this.incomingWindow &&
        this.subtitleKey === request.track.key && this.view.subtitleAllowed?.() !== false && this.nativeCaptionRequest === request,
      finished: () => {
        if (this.nativeCaptionRequest === request) { this.nativeCaptionRequest = undefined; }
      },
      publish: (start: number, end: number, content: SubtitleContent) => {
        this.nativeCaptionRequest = undefined;
        // The clock can advance during a playing switch. Never publish an expired sample.
        if (this.position < start || this.position >= end) { return; }
        const successor = this.nativeWindow.cue;
        if (successor && successor.start > position) {
          if (successor.start <= this.position) { return; }
          this.nativeWindow.next = successor;
        }
        this.nativeWindow.cue = { start: start, end: end, explicitStart: true, content: content };
        this.renderSubtitle();
      }
    });
  }

  private clearNativeCues(): void {
    this.nativeCaptionRequest = undefined;
    this.nativeWindow.cue = undefined;
    this.nativeWindow.next = undefined;
    if (this.incomingWindow) { this.incomingWindow.cue = undefined; }
  }

  private renderSubtitle(): void {
    const next = this.nativeWindow.next;
    if (!this.seeking && next && this.position >= next.start) {
      this.nativeWindow.cue = next;
      this.nativeWindow.next = undefined;
    }
    if (this.styled) { this.publishNativeCaption(); this.syncStyled(); return; }
    if (this.seeking || this.subtitleEnded || !this.player) { this.publishNativeCaption(); return; }
    if (this.subtitleKey.startsWith('server:') || this.subtitleKey.startsWith('local:')) {
      const previous = this.textWindow;
      if (previous && previous.cues === this.cues && previous.selection === this.selection &&
        this.position >= previous.start && this.position < previous.end) { return; }
      const frame = subtitleFrameAt(this.cues, this.position);
      this.publishCaption(frame.content, { cues: this.cues, selection: this.selection, start: this.position, end: frame.until });
      return;
    }
    const cue = this.nativeWindow.cue;
    this.publishNativeCaption(!this.player.nativeSubtitles && this.subtitleKey.startsWith('native:') && this.nativeWindow.key === this.subtitleKey &&
      cue && this.position >= cue.start && this.position < cue.end ? cue : undefined);
  }

  private stopStyledTimer(): void {
    if (this.styledTimer === -1) { return; }
    clearInterval(this.styledTimer); this.styledTimer = -1;
  }

  private closeStyled(): void {
    this.stopStyledTimer();
    const old = this.styled; this.styled = undefined; old?.close(); this.view.styledSubtitle?.(undefined);
  }

  private syncStyled(): void {
    if (!this.styled || !this.styledVisible || this.closed || this.failed || this.subtitleEnded || this.seeking || !this.player) {
      this.stopStyledTimer();
      this.styled?.clear();
      return;
    }
    this.renderStyled();
    if (this.player.state !== 'playing' || this.paused) {
      this.stopStyledTimer();
    } else if (this.styledTimer === -1) {
      this.styledTimer = setInterval(() => { this.renderStyled(); }, PlaybackController.styledRenderIntervalMs);
    }
  }

  private renderStyled(): void {
    const player = this.player;
    if (!player || !this.styled || !this.styledVisible || this.closed || this.failed || this.subtitleEnded || this.seeking) { return; }
    this.styled.render(this.currentPosition(), player.width, player.height);
  }

  setStyledSubtitleVisible(visible: boolean): void { this.styledVisible = visible; this.syncStyled(); }

  private manualChoice(track: PlaybackTrack | undefined): ManualTrack | undefined {
    if (!track || track.repeatedKey) { return undefined; }
    const audio = track.type === media.MediaType.MEDIA_TYPE_AUD;
    const tracks = audio ? this.audio : this.subtitles;
    if (tracks.filter((candidate: PlaybackTrack) => candidate.key === track.key).length !== 1) { return undefined; }
    const preferences = this.preferences();
    // Capture values before yielding. PlaybackRoute itself may be reused or updated.
    return {
      itemId: this.route.item.Id, sourceId: this.route.mediaSourceId, sessionId: this.route.playSessionId,
      offline: this.route.offline, filePath: this.route.filePath, track: track,
      preferredLanguage: audio ? preferences.audioLanguage : preferences.subtitleLanguage,
      subtitlesOff: !audio && preferences.subtitlesOff
    };
  }

  private recoverTrack(saved: ManualTrack | undefined, tracks: PlaybackTrack[], language: string, off: boolean): ManualTrack | undefined {
    if (!saved || saved.preferredLanguage !== language || saved.subtitlesOff !== off ||
      saved.itemId !== this.route.item.Id || saved.sourceId !== this.route.mediaSourceId ||
      saved.sessionId !== this.route.playSessionId || saved.offline !== this.route.offline ||
      saved.filePath !== this.route.filePath) { return undefined; }
    const old = saved.track;
    const matches = tracks.filter((track: PlaybackTrack) => track.key === old.key);
    if (matches.length !== 1) { return undefined; }
    const next = matches[0];
    if (next.repeatedKey || next.type !== old.type || next.language !== old.language || next.nativeEngine !== old.nativeEngine ||
      next.sourceTitle !== old.sourceTitle || next.sourceCodec !== old.sourceCodec ||
      next.path !== old.path || next.format !== old.format) { return undefined; }
    return saved;
  }

  private reportTrackResult(audio: boolean, message: string = ''): void {
    if (this.view.trackResult) { this.view.trackResult(audio, message); }
    else if (message) { this.view.error(message); }
  }

  selectAudio(key: string): Promise<void> {
    return this.selectAudioCandidate(key, true);
  }

  private async selectAudioCandidate(key: string, explicit: boolean): Promise<void> {
    const player = this.player; const generation = this.generation;
    const track = this.audio.find((track: TrackChoice) => track.key === key);
    if (!player || (key !== '' && !track) || (key === '' && this.audio.length === 0)) { return; }
    const manual = explicit ? this.manualChoice(track) : undefined;
    const revision = ++this.audioSelection;
    this.audioOffRequested = key === '';
    ++this.pendingAudio;
    const selecting = this.audioOperations.then(async () => {
      if (!this.active(player, generation) || revision !== this.audioSelection) { return; }
      try {
        if (!track) { this.audioOutputMayBeOff = true; }
        await player.selectAudioTrack(track?.index);
        if (!this.active(player, generation)) { return; }
        this.audioOutputMayBeOff = key === '';
        if (revision === this.audioSelection) {
          if (explicit || this.manualAudio?.track.key !== key) { this.manualAudio = manual; }
          this.audioDisabled = key === ''; this.audioKey = key; this.emitTracks();
          this.reportTrackResult(true);
        }
      } catch (e) {
        if (!this.active(player, generation) || revision !== this.audioSelection) { return; }
        // Preserve ordinary track-switch failure behavior. Compensation is
        // required when an off operation could have changed output ownership.
        if (this.audioOutputMayBeOff || this.audioDisabled) {
          try {
            const previous = this.audio.find((choice: TrackChoice) => choice.key === this.audioKey);
            if (!this.audioDisabled && !previous) { throw new Error('audio_track_invalid'); }
            await player.selectAudioTrack(this.audioDisabled ? undefined : previous?.index);
            if (this.active(player, generation)) { this.audioOutputMayBeOff = this.audioDisabled; }
          } catch (restore) {
            if (this.active(player, generation) && revision === this.audioSelection) { this.fail(generation, 'track_switch_failed'); }
            return;
          }
        }
        if (this.active(player, generation) && revision === this.audioSelection) {
          this.audioOffRequested = this.audioDisabled;
          this.reportTrackResult(true, text('track_switch_failed'));
        }
      }
    });
    this.audioOperations = selecting;
    try { await selecting; } finally { if (generation === this.generation) { --this.pendingAudio; } }
  }

  applyPreferences(preferences: PlaybackPreferences, waitForOnlineSubtitle: boolean = true, previous?: PlaybackPreferences): Promise<void> {
    const wait = waitForOnlineSubtitle ? SubtitleWait.All : SubtitleWait.Local;
    return this.applyTrackPreferences(preferences, wait, previous);
  }

  private async applyTrackPreferences(preferences: PlaybackPreferences, wait: SubtitleWait,
    previous?: PlaybackPreferences, recoveredAudio?: string, recoveredSubtitle?: ManualTrack): Promise<void> {
    const player = this.player; const generation = this.generation;
    if (!player) { return; }
    // Compare canonical, persisted fields. A one-sided edit must not cancel the other
    // track's pending selection. An unchanged save remains an explicit retry.
    const audioChanged = !previous || previous.audioLanguage !== preferences.audioLanguage;
    const subtitleChanged = !previous || previous.subtitleLanguage !== preferences.subtitleLanguage ||
      previous.subtitlesOff !== preferences.subtitlesOff;
    const updateSubtitle = subtitleChanged || !audioChanged;
    const revision = updateSubtitle ? ++this.preferenceRevision : this.preferenceRevision;
    const subtitleRevision = updateSubtitle ? this.replaceSubtitleSelection() : this.selection;
    if (audioChanged || !subtitleChanged) {
      const audioKey = recoveredAudio ?? preferredTrack(this.audio, preferences.audioLanguage, this.audioKey);
      if (!this.audioDisabled && !this.audioOffRequested && ((audioKey && audioKey !== this.audioKey) || this.pendingAudio > 0)) {
        await this.selectAudioCandidate(audioKey ?? this.audioKey, false);
      }
    }
    const current = (): boolean => this.active(player, generation) &&
      revision === this.preferenceRevision && subtitleRevision === this.selection;
    if (!updateSubtitle || !current()) { return; }
    if (recoveredSubtitle && !this.subtitleOffRequested) {
      // A download can retire a sidecar and reuse its index while audio restoration waits.
      if (recoveredSubtitle.track.key.startsWith('local:')) {
        this.refreshLocalSubtitles();
        if (!current()) { return; }
      }
      if (this.manualSubtitle === recoveredSubtitle) {
        // A confirmed choice overrides unchanged default-off without delaying playback.
        this.selectSubtitleCandidate(recoveredSubtitle.track.key, false);
        return;
      }
      // Preparation hid the native selection while the manual choice was pending.
      this.subtitleKey = this.nativeWindow.key;
    }
    if (preferences.subtitlesOff && !this.subtitleOffRequested && this.subtitleKey) {
      // Automatic off masks the current source's choice; it is not a manual session off.
      this.automaticSubtitleRestoreKey = this.subtitleKey;
    }
    // Native track readback still names its selected track while initial visibility is off.
    // If the preference changed during prepare, confirm visibility even for that same/default track.
    const restoreNative = this.initialSubtitlesHidden && !this.subtitleOffRequested && !preferences.subtitlesOff && this.subtitleKey.startsWith('native:');
    const restoreAutomatic = !this.subtitleOffRequested && !preferences.subtitlesOff && this.automaticSubtitleRestoreKey !== '' &&
      this.subtitles.some((track: TrackChoice) => track.key === this.automaticSubtitleRestoreKey);
    // Automatic masking must not discard the selected-track tie break in language matching.
    const selectedSubtitle = this.subtitleKey || (restoreAutomatic ? this.automaticSubtitleRestoreKey : '');
    const subtitleKey = this.subtitleOffRequested || preferences.subtitlesOff ? '' :
      (preferredTrack(this.subtitles, preferences.subtitleLanguage, selectedSubtitle) ??
        (restoreAutomatic ? this.automaticSubtitleRestoreKey : (restoreNative ? this.subtitleKey : undefined)));
    if (subtitleKey !== undefined && (subtitleKey !== this.subtitleKey || (this.subtitleOffRequested && !this.subtitleOffConfirmed) || restoreNative || restoreAutomatic)) {
      // Preparation never waits. A page save still waits for local/native changes,
      // but the subtitle picker owns online extraction and its eventual result.
      const online = this.subtitles.some((track: TrackChoice) => track.key === subtitleKey && track.remote);
      const selecting = this.selectSubtitleCandidate(subtitleKey, false);
      if (wait === SubtitleWait.All || (wait === SubtitleWait.Local && !online)) { await selecting; }
    }
  }

  private advanceSubtitleSelection(): number {
    this.nativeCaptionRequest = undefined;
    const revision = ++this.selection;
    const previous = this.subtitleRead;
    this.subtitleRead = undefined;
    if (previous) {
      previous.cancel?.();
      this.view.subtitleLoading?.('', false);
    }
    return revision;
  }

  private replaceSubtitleSelection(): number {
    // A replacement on this player starts from the last confirmed choice.
    // Media transitions instead carry the pending enable to the next player.
    if (this.subtitleRead) { this.subtitleOffRequested = this.subtitleOffConfirmed; }
    return this.advanceSubtitleSelection();
  }

  cancelSubtitleRead(): void {
    if (this.subtitleRead) { this.advanceSubtitleSelection(); }
  }

  revokeSubtitleRead(): void {
    this.nativeCaptionRequest = undefined;
    const read = this.subtitleRead;
    if (!read) { return; }
    read.revokedAt = this.replaceSubtitleSelection();
  }

  async selectSubtitle(key: string): Promise<void> {
    await this.selectSubtitleCandidate(key, true);
  }

  private async selectNativeSubtitle(player: PlaybackEngine, track: TrackChoice, current: () => boolean): Promise<void> {
    // Read the selected index only after the preceding native command settles.
    // Network reads, hiding captions and a replacement player never wait on this queue.
    const selecting = this.nativeSelections.then(async () => {
      if (!current()) { return; }
      const selected = await player.getSelectedTracks();
      if (!current()) { return; }
      const switchTrack = !selected.includes(track.index);
      const incoming: NativeSubtitleWindow = { key: track.key };
      if (switchTrack || this.nativeWindow.key !== track.key) { this.incomingWindow = incoming; }
      try {
        if (switchTrack) { await player.selectTrack(track.index); }
        if (!current()) { return; }
        await player.setNativeSubtitleVisible(true);
        if (current() && this.incomingWindow === incoming) { this.nativeWindow = incoming; }
      } finally {
        if (this.incomingWindow === incoming) { this.incomingWindow = undefined; }
      }
    });
    // The requester observes its rejection. A failed request cannot poison later selections.
    this.nativeSelections = selecting.catch(() => {});
    await selecting;
  }

  private async selectSubtitleCandidate(key: string, explicit: boolean): Promise<boolean> {
    const player = this.player; const generation = this.generation;
    const track = this.subtitles.find((track: TrackChoice) => track.key === key);
    if (!player || typeof key !== 'string' || (key !== '' && !track)) { return false; }
    const manual = explicit ? this.manualChoice(track) : undefined;
    const revision = this.replaceSubtitleSelection();
    const local = key.startsWith('local:');
    let retired = false;
    const current = (): boolean => {
      if (!this.active(player, generation) || revision !== this.selection) { return false; }
      if (local && track) {
        this.refreshLocalSubtitles();
        if (!this.active(player, generation) || revision !== this.selection) { return false; }
        if (!this.subtitles.includes(track)) {
          retired = true;
          if (explicit) { this.subtitleOffRequested = this.subtitleOffConfirmed; }
          return false;
        }
      }
      if (track?.remote && this.view.subtitleAllowed?.() === false) {
        // The permission check can itself publish the lock and cancel this read.
        if (revision === this.selection) { this.revokeSubtitleRead(); }
        return false;
      }
      return true;
    };
    if (!current()) { return false; }
    if (explicit) { this.subtitleOffRequested = key === ''; }
    let read: ActiveSubtitleRead | undefined;
    let restoreNative = false;
    let candidate: StyledSubtitleSession | undefined;
    try {
      let cues: SubtitleCue[] = [];
      let document = '';
      if (track?.key.startsWith('local:')) {
        const subtitle = this.localSubtitles().find((s: DownloadSubtitle) => s.index === track.index &&
          s.path === track.path && s.state === 'ready');
        if (!this.route.offline || !subtitle) { throw new Error('offline_subtitle_failed'); }
        if (track.format === 'ass') { document = OfflineSubtitles.document(subtitle); }
        else { cues = OfflineSubtitles.read(subtitle); }
      } else if (track?.remote) {
        if (!this.client) { throw new Error('login_required'); }
        read = { current: current };
        this.subtitleRead = read;
        this.view.subtitleLoading?.(key, false);
        const content = await this.client.subtitle(this.route.item.Id, this.route.mediaSourceId, track.index, undefined, track.format ?? 'srt', read);
        if (!current()) { return false; }
        this.view.subtitleLoading?.(key, true);
        if (track.format === 'ass') { if (!validAssDocument(content)) { throw new Error('subtitle_failed'); } document = content; }
        else { cues = parseTextSubtitle(content, track.format ?? 'srt'); }
      }
      if (!current()) { return false; }
      if (document) {
        if (!this.view.createStyledSubtitle) { throw new Error('subtitle_failed'); }
        candidate = await this.view.createStyledSubtitle(document, (frame: StyledSubtitleFrame | undefined) => {
          if (candidate && candidate === this.styled && this.active(player, generation)) { this.view.styledSubtitle?.(this.styledVisible && !this.seeking && !this.subtitleEnded ? frame : undefined); }
        }, () => {
          if (candidate && candidate === this.styled && this.active(player, generation)) {
            this.closeStyled(); this.subtitleKey = ''; this.cues = []; this.emitTracks();
            this.reportTrackResult(false, text('subtitle_failed'));
          }
        });
      }
      if (!current()) { return false; }
      if (track?.key.startsWith('native:')) {
        await this.selectNativeSubtitle(player, track, current);
      } else {
        restoreNative = (local || !!read) && this.subtitleKey.startsWith('native:') && !this.initialSubtitlesHidden;
        await player.setNativeSubtitleVisible(false);
      }
      if (!current()) { return false; }
      this.initialSubtitlesHidden = false;
      if (key) { this.automaticSubtitleRestoreKey = ''; }
      // External captions use the shared view. The engine chooses shared text or native authoring for embedded tracks.
      this.stopStyledTimer();
      const old = this.styled; this.styled = candidate; old?.close(); this.view.styledSubtitle?.(undefined);
      if (explicit || this.manualSubtitle?.track.key !== key) { this.manualSubtitle = manual; }
      this.cues = cues; this.subtitleKey = key;
      this.subtitleOffConfirmed = this.subtitleOffRequested && key === '';
      if (track) { this.restoreSelectedTrack(player, track); }
      this.emitTracks(); this.reportTrackResult(false); this.renderSubtitle(); return true;
    } catch (e) {
      if (current()) {
        if (explicit) { this.subtitleOffRequested = this.subtitleOffConfirmed; }
        this.reportTrackResult(false, text('subtitle_failed'));
      }
      return false;
    }
    finally {
      if (candidate && candidate !== this.styled) { candidate.close(); }
      if (this.subtitleRead && revision === this.selection) {
        this.subtitleRead = undefined;
        this.view.subtitleLoading?.('', false);
      }
      // Revocation may arrive after the engine has started hiding a confirmed
      // native track. A newer request or another player owns its own visibility.
      const restoreRevision = retired ? revision : read?.revokedAt;
      if (restoreNative && restoreRevision === this.selection && this.active(player, generation)) {
        try { await player.setNativeSubtitleVisible(true); }
        catch (e) {
          if (restoreRevision === this.selection && this.active(player, generation)) {
            this.reportTrackResult(false, text('subtitle_failed'));
          }
        }
      }
    }
  }

  async toggle(): Promise<void> {
    if (this.player?.state === 'playing') { await this.pausePlayback(); } else { await this.play(); }
  }

  async play(restoring: boolean = false): Promise<boolean> {
    const player = this.player;
    if (this.hidden || (restoring && !this.suspended)) { return false; }
    const ready = player && ['playing', 'prepared', 'paused', 'completed'].includes(player.state);
    if (!restoring && !ready) { return false; }
    // A prepared engine can still be restoring audio, tracks or position.
    // Let that operation (or the in-flight native play) own the first start.
    if (!this.configured || this.starting) {
      this.requestPlayback(true);
      this.paused = false;
      return true;
    }
    if (!player || !ready) { return false; }
    const revision = this.requestPlayback(true);
    try {
      const pausing = this.pendingPause;
      if (pausing) {
        await pausing;
        if (this.player !== player || revision !== this.intentRevision || this.hidden || this.closed || this.failed) { return false; }
        // Publishing the pause acknowledgement can release the old background
        // lease. Recheck permission before the new request unpauses native media.
        const permitted = this.view.beforePlay ? await this.view.beforePlay() : true;
        if (this.player !== player || revision !== this.intentRevision || this.hidden || this.closed || this.failed) { return false; }
        if (!permitted) { this.requestPlayback(false); return false; }
      }
      if (player.state === 'playing') { this.paused = false; return true; }
      if (!['prepared', 'paused', 'completed'].includes(player.state)) { return false; }
      if (player.state === 'completed') { this.checkpoint = undefined; this.setSeeking(false); this.checkpointCompleted = false; }
      this.paused = false; this.subtitleEnded = false;
      await this.playWithVolume(player); return this.player === player && !this.paused && this.snapshot().state === 'playing';
    }
    catch (e) { if (this.player === player && revision === this.intentRevision) { this.requestPlayback(false); this.paused = true; this.view.error(text('play_error')); } return false; }
  }

  async pausePlayback(remember: boolean = false): Promise<boolean> {
    const resume = remember && (this.suspended || (this.playRequested && !this.paused));
    this.requestPlayback(false);
    this.suspended = resume;
    this.paused = true;
    this.syncStyled();
    const player = this.player;
    const pausing = this.pendingPause;
    if (pausing) {
      try { await pausing; return true; } catch (e) { return this.player !== player; }
    }
    if (!player || player.state !== 'playing') { return true; }
    let operation: Promise<void> | undefined;
    try {
      operation = player.pause();
      this.pendingPause = operation;
      await operation;
      return true;
    } catch (e) {
      // A released engine no longer owns the active route or its UI.
      if (player !== this.player) { return true; }
      this.view.error(text('play_error'));
      return false;
    } finally {
      if (this.pendingPause === operation) { this.pendingPause = undefined; }
    }
  }

  get preservesSurfaceAspect(): boolean { return this.player?.preservesSurfaceAspect === true; }

  snapshot(): PlaybackStatus {
    return { route: this.route, state: this.closed ? 'released' : this.failed ? 'error' : this.player?.state ?? 'loading', position: this.position,
        duration: this.player?.duration ?? this.duration, speed: this.rate, width: this.player?.width ?? 0, height: this.player?.height ?? 0, checkpoint: this.checkpoint, checkpointCompleted: this.checkpointCompleted, backend: this.player?.backend };
  }

  async hide(continuePlayback: boolean = false, remember: boolean = false): Promise<boolean> {
    this.hidden = !continuePlayback;
    this.setStyledSubtitleVisible(false);
    return continuePlayback ? true : this.pausePlayback(remember);
  }

  pause(): void {
    this.hide(false);
  }
  show(): void { this.hidden = false; this.syncStyled(); }

  // Use only to carry live intent, never as a confirmed progress checkpoint.
  get pendingSeekTarget(): number | undefined {
    // Before seekDone, a time update may still describe the outgoing frame.
    // Zero is a valid target even when the previous checkpoint was nonzero.
    return this.seeking ? this.retryPosition : this.openingPosition;
  }

  currentPosition(): number {
    if (!this.player) { return this.position; }
    try {
      const position = this.player.currentTime;
      return Number.isFinite(position) && position >= 0 ? position : this.position;
    } catch (e) { return this.position; }
  }

  get relativeSeekPosition(): number {
    return this.pendingSeekTarget ?? this.currentPosition();
  }

  // Only an accepted user seek supersedes an episode lookup. Clock events,
  // restored progress and native seek acknowledgements do not express intent.
  get seekRevision(): number { return this.acceptedSeeks; }

  seek(position: number): void {
    if (!Number.isFinite(position) || this.finalized) { return; }
    const player = this.player;
    const state = player?.state;
    if (!player || state === 'idle' || state === 'initialized') {
      // AVPlayer cannot seek or report duration yet. The latest command replaces
      // the opening target without publishing an unconfirmed history checkpoint.
      if (this.openingPosition === undefined) { return; }
      this.openingPosition = Math.max(0, position);
      this.retryPosition = this.openingPosition;
      this.deferredSeek = true;
    } else {
      if (!state || !['prepared', 'playing', 'paused', 'completed'].includes(state)) { return; }
      try {
        this.submitSeek(player, this.seekTarget(player, position));
        this.deferredSeek = false;
        this.openingPosition = undefined;
      } catch (e) { this.view.error(text('play_error')); return; }
    }
    ++this.acceptedSeeks;
    this.view.seekAccepted?.();
  }

  private seekTarget(player: PlaybackEngine, position: number): number {
    return Math.max(0, Math.min(position, player.duration));
  }

  private setSeeking(pending: boolean): void {
    if (pending === this.seeking) { return; }
    this.seeking = pending;
    this.view.seekPending?.(pending);
  }

  private submitSeek(player: PlaybackEngine, target: number): void {
    const priorSeeking = this.seeking;
    const priorPausedSeek = this.nativeCaptionRequest;
    const pausedSeek = this.pausedCaptionForSeek(player);
    const priorCue = this.nativeWindow.cue;
    const priorNext = this.nativeWindow.next;
    const incomingCue = this.incomingWindow?.cue;
    // Reset before dispatch. The engine may deliver a new cue or even confirm
    // the landing position inside seek(), before control returns here.
    this.setSeeking(true);
    this.clearNativeCues();
    this.nativeCaptionRequest = pausedSeek;
    this.renderSubtitle();
    try {
      player.seek(target, media.SeekMode.SEEK_CLOSEST);
    } catch (e) {
      this.setSeeking(priorSeeking);
      this.nativeCaptionRequest = priorPausedSeek;
      this.nativeWindow.cue = priorCue;
      this.nativeWindow.next = priorNext;
      if (this.incomingWindow) { this.incomingWindow.cue = incomingCue; }
      this.renderSubtitle();
      throw e as Error;
    }
    if (this.seeking) {
      this.position = target;
      this.retryPosition = target;
    }
  }

  setSpeed(speed: number, temporary: boolean = false): boolean {
    const rate = normalizePlaybackRate(speed);
    try {
      if (this.player && ['prepared', 'playing', 'paused', 'completed'].includes(this.player.state)) {
        this.player.setSpeed(nativePlaybackSpeed(rate)!);
      }
    } catch (e) {
      if (this.view.speedRejected) { this.view.speedRejected(); }
      else { this.view.error(text('speed_failed')); }
      return false;
    }
    this.rate = rate;
    if (!temporary) { this.selectedRate = rate; }
    return true;
  }
}
