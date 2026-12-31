import { JellyfinTime } from '../utils/JellyfinTime';
import { isPlaybackRate } from '../utils/PlaybackRate';
import { PlayerOptions, playerOptions } from '../utils/PlayerOptions';
import { BackgroundLease } from './BackgroundLease';
import { AppLock } from './AppLock';
import common from '@ohos.app.ability.common';
import deviceInfo from '@ohos.deviceInfo';
import { BusinessError } from '@ohos.base';
import avSession from '@ohos.multimedia.avsession';
import backgroundTaskManager from '@ohos.resourceschedule.backgroundTaskManager';
import wantAgent, { WantAgent } from '@ohos.app.ability.wantAgent';
import PiPWindow from '@ohos.PiPWindow';
import { PlaybackRoute } from '../model/Models';
import { text } from '../utils/Strings';
import { ProductIdentity } from '../utils/ProductIdentity';
import { PlaybackController, PlaybackStatus } from './PlaybackController';
import { EMPTY_SUBTITLE_RUNS, SubtitleRun, EMPTY_POSITIONED_SUBTITLES, PositionedSubtitle } from '../utils/InlineSubtitle';
import { EMPTY_SUBTITLE_PARAGRAPHS, SubtitleParagraphSpan } from '../utils/SubtitleParagraph';
import { PiPSubtitleController } from '../components/PiPSubtitle';
import { StyledSubtitleFrame } from '../utils/StyledSubtitle';

interface SessionWatch {
  controller: avSession.AVSessionController;
  stop: () => void;
}

interface PiPContentSize { width: number; height: number }

export interface SystemPlayerState { ready: boolean; backgroundEnabled: boolean; pipSupported: boolean; pipActive: boolean }
export interface SystemQueueRequest {
  readonly paused: boolean;
  readonly revision: number;
  readonly seekRevision: number;
  readonly fromSession: boolean;
  readonly restartCurrent: boolean;
}
export interface SystemPlayerView {
  changed: (state: SystemPlayerState) => void;
  error: (message: string) => void;
  speedRejected?: () => void;
  speedChanged?: (speed: number) => void;
  next: (request?: SystemQueueRequest) => Promise<void>;
  previous?: (request?: SystemQueueRequest) => Promise<void>;
  canControl?: () => boolean;
  canNavigate?: (fromSession?: boolean) => boolean;
  dismissPlayer?: () => boolean;
  stopped: () => void;
}

// One owner per UIAbility. Page exit and ability destruction tear down the same resources.
export class SystemPlayback {
  // AVSession Core reports this specific error when the session no longer exists.
  private static readonly missingSessionCode: number = 6600102;
  private static readonly sessionLookupApi: number = 22;
  private static readonly publicationIntervalMs: number = 1000;
  private static readonly autoPiPWaitMs: number = 1200;
  private static readonly autoPiPRetryMs: number = 30000;
  private static readonly pipStopConfirmationMs: number = 3000;
  private static readonly pipAspectLimit: number = Math.fround(2.39);
  private readonly skipBackMs: number;
  private readonly skipForwardMs: number;
  // Fixed Media3 1.2.1 generic previous command restarts after three seconds.
  private static readonly previousRestartThresholdMs: number = 3000;
  static current: SystemPlayback | undefined = undefined;
  private static sessionHandoff: Promise<void> = Promise.resolve();
  private autoPiP: () => boolean;
  private autoQueued: boolean = false;
  private autoRefreshPending: boolean = false;
  private autoArmed: boolean = false;
  private autoRetryAt: number = 0;
  private autoWait: (() => void) | undefined = undefined;
  private context: common.UIAbilityContext;
  private controller: PlaybackController;
  private surface: XComponentController;
  private view: SystemPlayerView;
  private session: avSession.AVSession | undefined = undefined;
  private agent: WantAgent | undefined = undefined;
  private pip: PiPWindow.PiPController | undefined = undefined;
  private captions: PiPSubtitleController | undefined = undefined;
  private subtitleText: string = '';
  private subtitleRevision: string = '';
  private subtitleRuns: SubtitleRun[] = EMPTY_SUBTITLE_RUNS;
  private subtitleParagraphs: SubtitleParagraphSpan[] = EMPTY_SUBTITLE_PARAGRAPHS;
  private positionedSubtitles: PositionedSubtitle[] = EMPTY_POSITIONED_SUBTITLES;
  private styledFrame: StyledSubtitleFrame | undefined;
  private ready: boolean = false;
  private sessionWatch?: SessionWatch;
  private publicationLost?: () => void;
  private checkingSession?: avSession.AVSession;
  private sessionRecoveryUsed: boolean = false;
  private disposed: boolean = false;
  // Page and UIAbility notifications can arrive in either order.
  private pageHidden: boolean = false;
  private abilityHidden: boolean = false;
  private visibilityRevision: number = 0;
  private hiding: Promise<boolean> | undefined;
  private get hidden(): boolean { return this.pageHidden || this.abilityHidden; }
  private backgroundEnabled: boolean = false;
  private taskActive: boolean = false;
  private taskWanted: boolean = false;
  private pipSupported: boolean = false;
  private pipActive: boolean = false;
  private pipControl?: PiPWindow.PiPControlStatus;
  private pipSizeApplied?: PiPContentSize;
  private pipStarting: boolean = false;
  private pipStartObserved: boolean = false;
  private pipRevision: number = 0;
  private pendingDismissal?: (reason: string) => boolean;
  private movingPiP?: () => boolean;
  private pendingPiP: (() => boolean) | undefined = undefined;
  private restoring: boolean = false;
  private playerReturnPending: boolean = false;
  private preferenceRevision: number = 0;
  private commandRevision: number = 0;
  private sessionRevision: number = 0;
  private queueRequest: SystemQueueRequest | undefined = undefined;
  private playIntent: boolean = true;
  private initialization: Promise<void> | undefined = undefined;
  private closing: Promise<void> | undefined = undefined;
  private tasks: Promise<void> = Promise.resolve();
  private pipWork: Promise<void> = Promise.resolve();
  private pipStopRequest: Promise<void> | undefined = undefined;
  private pipStopSignal: (() => void) | undefined = undefined;
  private latest: PlaybackStatus;
  private pending: PlaybackStatus | undefined = undefined;
  private publication: Promise<void> | undefined = undefined;
  private lastPublication: number = 0;

  constructor(context: common.UIAbilityContext, controller: PlaybackController, surface: XComponentController, route: PlaybackRoute, view: SystemPlayerView,
    autoPiP: () => boolean = () => false, ui?: PlayerOptions) {
    // Bind both intervals to this account's playback session, independently of touch gestures.
    const options = playerOptions(ui);
    this.skipBackMs = options.back;
    this.skipForwardMs = options.forward;
    this.autoPiP = autoPiP;
    this.context = context; this.controller = controller; this.surface = surface; this.view = view;
    this.latest = { route: route, state: 'loading', position: 0, duration: (route.item.RunTimeTicks ?? 0) / JellyfinTime.ticksPerMillisecond, speed: 1, width: 0, height: 0 };
    try { this.pipSupported = canIUse('SystemCapability.Window.SessionManager') && PiPWindow.isPiPEnabled(); } catch (e) { this.pipSupported = false; }
    this.emit();
  }

  get canContinue(): boolean { return !this.disposed && this.ready && this.taskWanted && this.taskActive && (this.backgroundEnabled || this.pipActive || this.pipStarting); }
  get canAutoAdvance(): boolean { return !this.disposed && this.playIntent; }
  get isClosed(): boolean { return this.disposed; }

  private emit(): void { this.view.changed({ ready: this.ready, backgroundEnabled: this.backgroundEnabled, pipSupported: this.pipSupported, pipActive: this.pipActive }); }

  updateSubtitle(value: string, runs: SubtitleRun[] = EMPTY_SUBTITLE_RUNS, positioned: PositionedSubtitle[] = EMPTY_POSITIONED_SUBTITLES, revision: string = '',
    paragraphs: SubtitleParagraphSpan[] = EMPTY_SUBTITLE_PARAGRAPHS): void {
    if (this.disposed) { return; }
    this.subtitleText = value; this.subtitleRevision = revision; this.subtitleRuns = runs; this.subtitleParagraphs = paragraphs; this.positionedSubtitles = positioned;
    this.captions?.setText(value, runs, positioned, revision, paragraphs);
  }

  updateStyledSubtitle(frame: StyledSubtitleFrame | undefined): void {
    if (this.disposed) { return; }
    this.styledFrame = frame; this.captions?.setFrame(frame);
  }

  initialize(): Promise<void> {
    if (!this.initialization) {
      // Multiple new pages can capture the same predecessor while its disposal is pending.
      // Serialize the complete ownership handoff, including native creation and activation.
      const operation = SystemPlayback.sessionHandoff.then(() => this.createSession());
      this.initialization = operation;
      SystemPlayback.sessionHandoff = operation.then(() => {}, () => {});
    }
    return this.initialization;
  }

  private async createSession(): Promise<void> {
    if (this.disposed) { return; }
    try {
      const previous = SystemPlayback.current;
      if (previous && previous !== this) { await previous.dispose(); if (previous.taskActive || previous.pip || previous.session || (previous.captions && !previous.captions.isReleased)) { throw new Error('system_playback_cleanup_failed'); } }
      if (this.disposed) { return; }
      SystemPlayback.current = this;
      if (!canIUse('SystemCapability.Multimedia.AVSession.Core')) { throw new Error('session_unavailable'); }
      // API 12 audio sessions provide lock-screen controls for background listening to the movie.
      const session = await avSession.createAVSession(this.context, ProductIdentity.CLIENT_NAME, 'audio');
      this.session = session;
      if (!this.canFinishSession()) { return; }
      this.agent = await wantAgent.getWantAgent({ wants: [{ bundleName: this.context.abilityInfo.bundleName, abilityName: this.context.abilityInfo.name }],
        operationType: wantAgent.OperationType.START_ABILITY, requestCode: 0, wantAgentFlags: [wantAgent.WantAgentFlags.UPDATE_PRESENT_FLAG] });
      if (!this.canFinishSession()) { return; }
      this.bindCommands(session);
      await session.setLaunchAbility(this.agent);
      if (!this.canFinishSession()) { return; }
      await session.setAVMetadata(this.metadata(this.latest));
      if (!this.canFinishSession()) { return; }
      await session.setAVPlaybackState(this.playbackState(this.latest));
      if (!this.canFinishSession()) { return; }
      await session.activate();
      if (!this.canFinishSession()) { return; }
      this.ready = true; this.emit(); this.sync(true);
      // Activation completes ownership. An optional controller read must not
      // hold up playback, shutdown or the next page's session.
      this.watchSession(session);
    } catch (e) {
      if (!this.disposed) {
        this.ready = false; this.view.error(text('session_unavailable')); this.emit();
        const session = this.session; this.session = undefined;
        if (session) {
          try { await session.destroy(); }
          catch (error) {
            if ((error as BusinessError)?.code !== SystemPlayback.missingSessionCode) {
              this.session = session; this.view.error(text('system_playback_cleanup_failed'));
            }
          }
        }
      }
    }
  }

  private canFinishSession(): boolean {
    if (this.disposed) { return false; }
    // Recovery runs over multiple platform calls. A lock or account change
    // must dispose the partial replacement before it can become ready.
    if (this.sessionRecoveryUsed && !this.controlAllowed()) { throw new Error('session_unavailable'); }
    return true;
  }

  private async watchSession(session: avSession.AVSession): Promise<void> {
    try {
      const controller = await session.getController();
      if (this.disposed || this.session !== session) { return; }
      const ended = (): void => this.sessionLost(session);
      controller.on('sessionDestroy', ended);
      const stop = (): void => {
        try { controller.off('sessionDestroy', ended); }
        catch (e) { /* A destroyed session also invalidates its controller. */ }
      };
      if (this.disposed || this.session !== session) { stop(); return; }
      this.sessionWatch = { controller: controller, stop: stop };
    } catch (e) {
      // Publication can still detect loss if the controller cannot be observed.
      if ((e as BusinessError)?.code === SystemPlayback.missingSessionCode) { this.sessionLost(session); }
    }
  }

  // A destroy notification can be missed even when writes to the old object
  // still succeed. Only inspect our own ability, without acquiring a controller.
  private async checkSession(): Promise<void> {
    const session = this.session;
    if (!session || this.checkingSession === session || SystemPlayback.current !== this ||
      deviceInfo.sdkApiVersion < SystemPlayback.sessionLookupApi || typeof avSession.getAVSession !== 'function') { return; }
    // Reacquiring a live AVSession on every return can disrupt background
    // playback on the next hide. Only a positive observer check is sufficient.
    // Shutdown still needs the ability lookup to unblock a pending publication.
    if (!this.disposed && this.sessionWatch) {
      try {
        if (this.sessionWatch.controller.isActiveSync() === true) { return; }
      } catch (e) { /* Confirm absence through the ability lookup below. */ }
    }
    this.checkingSession = session;
    try {
      await avSession.getAVSession(this.context);
    } catch (e) {
      if ((e as BusinessError)?.code === SystemPlayback.missingSessionCode) { this.sessionLost(session); }
    } finally {
      if (this.checkingSession === session) { this.checkingSession = undefined; }
    }
  }

  private sessionLost(session: avSession.AVSession): void {
    if (this.session !== session || SystemPlayback.current !== this || (!this.disposed && !this.ready)) { return; }
    this.ready = false;
    this.session = undefined;
    this.sessionWatch?.stop();
    this.sessionWatch = undefined;
    this.pending = undefined;
    this.publication = undefined;
    if (this.disposed) {
      // The system has already destroyed this session. No update can still
      // reach it, and the platform may never settle the in-flight request.
      this.publicationLost?.();
      return;
    }
    // Invalidate lookups and grants, but keep the completion checks of play
    // and pause commands already submitted to the native player.
    ++this.sessionRevision;
    this.queueRequest = undefined;
    // A paused lookup or pending play may have borrowed the audio task.
    // Withdraw it now, even if the grant or session creation is still pending.
    if (!this.playIntent && this.taskWanted && this.controller.snapshot().state !== 'playing') {
      this.setTask(false);
    }
    // A successor waits for our disposal. Enqueuing behind that successor would
    // deadlock, so keep recovery inside the current owner's initialization.
    this.initialization = Promise.resolve().then(async () => {
      if (this.disposed || SystemPlayback.current !== this) { return; }
      if (!this.sessionRecoveryUsed && this.controlAllowed()) {
        this.sessionRecoveryUsed = true;
        await this.createSession();
      } else {
        this.view.error(text('session_unavailable'));
      }
      if (this.disposed || this.ready || SystemPlayback.current !== this) { return; }
      this.backgroundEnabled = false;
      this.setAutoStart(false);
      this.emit();
      if (this.hidden && !await this.controller.hide(false)) { this.stop(); return; }
      await this.setTask(false);
    });
    this.emit();
  }

  private bindCommands(session: avSession.AVSession): void {
    // A failed activation can leave an object awaiting destruction. Callbacks
    // already queued by the platform can also outlive a successful destroy.
    const active = (): boolean => this.ready && !this.disposed && this.session === session && SystemPlayback.current === this;
    session.on('play', () => { if (active()) { this.play(); } });
    session.on('pause', () => { if (active()) { this.pause(); } });
    session.on('stop', () => { if (active()) { this.stop(); } });
    session.on('seek', (position: number) => {
      if (active() && this.controlAllowed()) { this.controller.seek(position); this.sync(true); }
    });
    session.on('fastForward', (amount?: number) => {
      if (active()) { this.skip(amount ?? this.skipForwardMs); }
    });
    session.on('rewind', (amount?: number) => {
      if (active()) { this.skip(-(amount ?? this.skipBackMs)); }
    });
    session.on('setSpeed', (speed: number) => {
      if (!active() || !this.controlAllowed()) { return; }
      if (!isPlaybackRate(speed)) {
        if (this.view.speedRejected) { this.view.speedRejected(); }
        else { this.view.error(text('speed_failed')); }
        return;
      }
      if (this.controller.setSpeed(speed)) { this.view.speedChanged?.(speed); }
      this.sync(true);
    });
    if (this.latest.route.item.Type === 'Episode') {
      session.on('playNext', () => { if (active()) { this.navigate(false, true); } });
      if (this.view.previous) {
        session.on('playPrevious', () => { if (active()) { this.navigate(true, true); } });
      }
    }
  }

  private metadata(status: PlaybackStatus): avSession.AVMetadata {
    // Do not send authenticated artwork URLs, credentials, or stream URLs to system metadata.
    return { assetId: status.route.item.Id, title: status.route.item.Name, artist: status.route.item.SeriesName ?? '', duration: Math.max(0, status.duration) };
  }

  private playbackState(status: PlaybackStatus): avSession.AVPlaybackState {
    let state = avSession.PlaybackState.PLAYBACK_STATE_BUFFERING;
    if (status.state === 'playing') { state = avSession.PlaybackState.PLAYBACK_STATE_PLAY; }
    else if (status.state === 'paused') { state = avSession.PlaybackState.PLAYBACK_STATE_PAUSE; }
    else if (status.state === 'prepared') { state = this.playIntent ? avSession.PlaybackState.PLAYBACK_STATE_PREPARE : avSession.PlaybackState.PLAYBACK_STATE_PAUSE; }
    else if (status.state === 'completed') { state = avSession.PlaybackState.PLAYBACK_STATE_COMPLETED; }
    else if (status.state === 'released' || status.state === 'stopped') { state = avSession.PlaybackState.PLAYBACK_STATE_STOP; }
    else if (status.state === 'error') { state = avSession.PlaybackState.PLAYBACK_STATE_ERROR; }
    return { state: state, speed: status.speed, position: { elapsedTime: Math.max(0, status.position), updateTime: Date.now() } };
  }

  sync(force: boolean = false): void {
    if (this.disposed) { return; }
    const status = this.controller.snapshot();
    // Until the surface opens, the controller still has its empty default route.
    // Keep the requested media identity used to initialize this system session.
    if (!status.route.item.Id) { return; }
    const changed = status.state !== this.latest.state || status.route.item.Id !== this.latest.route.item.Id || status.route.mediaSourceId !== this.latest.route.mediaSourceId;
    const paused = this.latest.state === 'playing' && status.state === 'paused';
    // Paused/completed playback may have no later tick to publish a confirmed seek.
    const positionChangedWithoutPlayback = status.state !== 'playing' && status.position !== this.latest.position;
    this.latest = status;
    if (changed && status.state === 'playing') { this.playIntent = true; }
    if (changed && (status.state === 'paused' || status.state === 'error' || status.state === 'released')) {
      this.playIntent = false;
      // A paused observation can acknowledge an older shared PAUSE while a
      // newer explicit play is waiting. Only commands revoke command ownership.
      if (status.state !== 'paused') { ++this.commandRevision; }
      this.setTask(false);
    }
    // An audio interruption can pause the engine without a pause command.
    // A temporary suspension is checked on return, after playback is restored.
    if (paused && this.ready && !this.controller.resumeOnReturn && this.controlAllowed()) {
      this.checkSession();
    }
    this.syncPiP(status);
    this.refreshAutoPiP();
    if (!this.ready || (!force && !changed && !positionChangedWithoutPlayback && Date.now() - this.lastPublication < SystemPlayback.publicationIntervalMs)) { return; }
    this.lastPublication = Date.now(); this.pending = status;
    if (!this.publication) {
      const publication: Promise<void> = this.publish().finally(() => {
        if (this.publication !== publication) { return; }
        this.publication = undefined;
        if (this.pending && !this.disposed) { this.sync(true); }
      });
      this.publication = publication;
    }
  }

  private async publish(): Promise<void> {
    const session = this.session;
    while (this.pending && session && session === this.session && !this.disposed) {
      const status = this.pending; this.pending = undefined;
      try {
        await session.setAVMetadata(this.metadata(status));
        if (this.disposed || session !== this.session) { return; }
        await session.setAVPlaybackState(this.playbackState(status));
      } catch (e) {
        if ((e as BusinessError)?.code === SystemPlayback.missingSessionCode) { this.sessionLost(session); return; }
        if (this.disposed || session !== this.session) { return; }
        this.view.error(text('session_update_failed'));
      }
    }
  }

  private setTask(wanted: boolean, stillNeeded?: () => boolean): Promise<boolean> {
    this.taskWanted = wanted;
    const operation = this.tasks.then(async (): Promise<boolean> => {
      try {
        if (this.taskWanted && !this.disposed && this.ready && this.agent && !this.taskActive) {
          if (!canIUse('SystemCapability.ResourceSchedule.BackgroundTaskManager.ContinuousTask')) { throw new Error('background_unavailable'); }
          await BackgroundLease.set(this.context, backgroundTaskManager.BackgroundMode.AUDIO_PLAYBACK, true);
          this.taskActive = true;
        }
        if (this.taskActive && (!this.taskWanted || this.disposed)) {
          await BackgroundLease.set(this.context, backgroundTaskManager.BackgroundMode.AUDIO_PLAYBACK, false); this.taskActive = false;
        }
      } catch (e) {
        if (this.taskActive) { this.view.error(text('background_stop_failed')); }
        else if (!this.disposed && this.taskWanted && (!stillNeeded || stillNeeded() ||
          this.backgroundEnabled || this.pipActive)) { this.view.error(text('background_unavailable')); }
      }
      return this.taskActive && this.taskWanted && !this.disposed;
    });
    this.tasks = operation.then(() => {}); return operation;
  }

  async setBackground(enabled: boolean): Promise<void> {
    const revision = ++this.preferenceRevision;
    if (this.disposed) { return; }
    if (enabled) {
      await this.initialize();
      if (this.disposed || revision !== this.preferenceRevision) { return; }
      this.backgroundEnabled = true;
      const playing = this.controller.snapshot().state === 'playing';
      const granted = !playing || await this.setTask(true);
      if (this.disposed || revision !== this.preferenceRevision) { return; }
      if (!granted) { this.backgroundEnabled = false; }
      if (!this.ready) { this.backgroundEnabled = false; }
    } else {
      this.backgroundEnabled = false;
      ++this.commandRevision;
      if (this.hidden && !this.pipActive && !this.pipStarting && !await this.controller.hide(false)) { await this.stop(); return; }
      if (this.disposed || revision !== this.preferenceRevision) { return; }
      const preparing = this.canPrepareAutoPiP() && (this.autoArmed || (this.autoQueued && this.taskWanted));
      await this.setTask((this.pipActive || this.pipStarting || preparing) && this.controller.snapshot().state === 'playing');
    }
    if (this.disposed || revision !== this.preferenceRevision) { return; }
    if (this.hidden && !await this.controller.hide(this.canContinue)) { await this.stop(); return; }
    this.emit();
  }

  // System and PiP actions do not require a visible, touch-unlocked page.
  // Pause, stop and cleanup must stay available even when access has ended.
  private controlAllowed(): boolean {
    return !this.disposed && this.view.canControl?.() !== false && AppLock.permit();
  }

  private async cancelDeniedPlay(revision: number): Promise<void> {
    // The late grant belongs to this command only until another command takes over.
    if (!this.disposed && revision === this.commandRevision) { await this.pause(); }
  }

  async permitPlay(): Promise<boolean> {
    if (!this.controlAllowed()) { return false; }
    const revision = this.commandRevision;
    const session = this.sessionRevision;
    const current = (): boolean => revision === this.commandRevision && session === this.sessionRevision;
    await this.initialize();
    if (!current() || !this.controlAllowed()) { return false; }
    if (this.backgroundEnabled || this.pipActive || this.pipStarting) {
      if (!await this.setTask(true)) {
        if (this.hidden && current() && !this.disposed) { await this.controller.hide(false); }
        return false;
      }
    } else if (this.hidden) { this.view.error(text('background_unavailable')); return false; }
    if (!current()) { return false; }
    if (!this.controlAllowed()) { await this.cancelDeniedPlay(revision); return false; }
    if (this.hidden) {
      await this.controller.hide(this.canContinue);
      if (!current()) { return false; }
      if (!this.controlAllowed()) { await this.cancelDeniedPlay(revision); return false; }
    } else { this.controller.show(); }
    return true;
  }

  async play(): Promise<void> { await this.requestPlay(false); }

  private async requestPlay(restoring: boolean): Promise<void> {
    const request = this.commandRevision;
    const session = this.sessionRevision;
    const visibility = this.visibilityRevision;
    if (restoring) {
      const hiding = this.hiding;
      if (hiding && !await hiding) { return; }
      if (session !== this.sessionRevision || request !== this.commandRevision || !this.canRestore(visibility)) { return; }
    }
    if (!await this.permitPlay() || session !== this.sessionRevision || request !== this.commandRevision) { return; }
    if (restoring && !this.canRestore(visibility)) { return; }
    if (!this.controlAllowed()) { await this.cancelDeniedPlay(request); return; }
    const revision = ++this.commandRevision;
    this.playIntent = true;
    const playing = await this.controller.play(restoring);
    if (this.disposed || revision !== this.commandRevision) { return; }
    if (!this.controlAllowed()) { await this.cancelDeniedPlay(revision); return; }
    if (!playing) { await this.setTask(false); }
    if (!this.disposed && revision === this.commandRevision) { this.sync(true); }
  }

  interrupted(): void {
    if (this.disposed) { return; }
    // The real BEGIN notification revokes older commands awaiting permission.
    // A later paused-state acknowledgement alone cannot revoke a newer play.
    ++this.commandRevision;
    this.sync(true); this.playIntent = false;
    this.setAutoStart(false); this.autoWait?.();
    if (this.controller.snapshot().state !== 'playing' && this.taskWanted) { this.setTask(false); }
  }

  async pause(): Promise<void> {
    if (this.disposed) { return; }
    const revision = ++this.commandRevision; this.playIntent = false;
    this.setAutoStart(false);
    this.autoWait?.();
    const paused = await this.controller.pausePlayback();
    // A newer approved play owns its background lease. An old pause finishing
    // later must neither stop that player nor revoke the newly acquired task.
    if (this.disposed || revision !== this.commandRevision) { return; }
    if (!paused) { await this.stop(); return; }
    await this.setTask(false);
    if (!this.disposed && revision === this.commandRevision) { this.sync(true); }
  }

  private skip(amount: number): void {
    if (!Number.isFinite(amount) || !this.controlAllowed()) { return; }
    this.controller.seek(this.controller.relativeSeekPosition + amount);
    this.sync(true);
  }

  async next(): Promise<void> { await this.navigate(false); }
  async previous(): Promise<void> { await this.navigate(true); }
  ownsQueueRequest(request: SystemQueueRequest): boolean {
    return this.ownsQueueIntent(request) && request.seekRevision === this.controller.seekRevision;
  }
  private ownsQueueIntent(request: SystemQueueRequest): boolean {
    return !this.disposed && this.queueRequest === request && request.revision === this.commandRevision && request.paused === !this.playIntent;
  }
  restartPrevious(request: SystemQueueRequest): void {
    // The page has checked its route ownership and still owns the busy transition.
    if (!this.ownsQueueRequest(request) || !this.controlAllowed()) { return; }
    this.controller.seek(0);
    this.sync(true);
  }
  private async navigate(previous: boolean, fromSession: boolean = false): Promise<void> {
    if (!this.controlAllowed() || this.view.canNavigate?.(fromSession) === false || (previous && !this.view.previous)) { return; }
    const revision = this.commandRevision;
    // Explicit navigation keeps its dispatch intent and is revoked by newer commands.
    const request: SystemQueueRequest = {
      paused: !this.playIntent, revision: revision, fromSession: fromSession,
      seekRevision: this.controller.seekRevision,
      restartCurrent: previous && this.controller.relativeSeekPosition > SystemPlayback.previousRestartThresholdMs
    };
    this.queueRequest = request;
    const current = (): boolean => this.ownsQueueRequest(request) && this.controlAllowed() &&
      this.view.canNavigate?.(fromSession) !== false;
    try {
      await this.initialize();
      if (!current()) { return; }
      if (this.hidden && !this.canContinue) {
        if ((!this.backgroundEnabled && !this.pipActive) || !await this.setTask(true) || !current()) { return; }
      }
      if (this.hidden && !await this.controller.hide(this.canContinue)) { return; }
      if (current()) {
        if (previous) { await this.view.previous?.(request); } else { await this.view.next(request); }
      }
    } finally {
      if (this.queueRequest === request) {
        // A seek revokes the episode change, but leaves the temporary task
        // with the paused request. A newer play owns its own task.
        if (request.paused && this.ownsQueueIntent(request)) { await this.setTask(false); }
        if (this.queueRequest === request) { this.queueRequest = undefined; }
      }
    }
  }

  private wantsAutoPiP(): boolean {
    return this.pipSupported && this.controlAllowed() && this.autoPiP() && this.playIntent && this.controller.snapshot().state === 'playing';
  }
  private setAutoStart(enabled: boolean): boolean {
    if (!this.pip) { return false; }
    if (this.autoArmed === enabled) { return true; }
    try { this.pip.setAutoStartEnabled(enabled); this.autoArmed = enabled; return true; }
    catch (e) { this.view.error(text('auto_pip_failed')); return false; }
  }
  private canPrepareAutoPiP(): boolean {
    return !this.hidden && !this.pipActive && !this.pipStarting && this.wantsAutoPiP();
  }

  refreshAutoPiP(): void {
    if (this.disposed) { return; }
    const wanted = this.wantsAutoPiP() && !this.pipActive;
    if (!wanted) {
      this.setAutoStart(false);
      if (this.autoWait && !this.pipActive) { this.pipStarting = false; this.autoWait(); }
    }
    if (!this.ready || !this.pipSupported) { return; }
    if (this.autoQueued) { this.autoRefreshPending = true; return; }
    if (wanted && (this.hidden || this.pipStarting || (this.autoArmed && this.taskActive && this.taskWanted) ||
      Date.now() < this.autoRetryAt)) { return; }
    if (!wanted && (!this.taskActive || this.backgroundEnabled || this.pipActive || this.pipStarting)) { return; }
    this.autoQueued = true;
    const work = this.pipWork.then(async () => {
      try {
        if (!this.canPrepareAutoPiP()) { return; }
        await this.ensurePiP();
        if (!this.canPrepareAutoPiP()) { return; }
        const granted = await this.setTask(true, () => this.canPrepareAutoPiP());
        // A pause or lock may have cancelled this request while the OS was deciding.
        if (!this.canPrepareAutoPiP() || (!granted && !this.taskWanted)) { return; }
        if (!granted) { throw new Error('background_unavailable'); }
        if (!this.setAutoStart(true)) { this.autoRetryAt = Date.now() + SystemPlayback.autoPiPRetryMs; }
      } catch (e) {
        if (this.canPrepareAutoPiP()) {
          this.autoRetryAt = Date.now() + SystemPlayback.autoPiPRetryMs;
          this.setAutoStart(false); this.view.error(text('auto_pip_failed'));
        }
      } finally {
        // Reconcile a late grant without stopping an independent audio or PiP owner.
        if (!this.disposed && (!this.autoArmed || !this.wantsAutoPiP()) && !this.backgroundEnabled &&
          !this.pipActive && !this.pipStarting && (this.taskActive || this.taskWanted)) { await this.setTask(false); }
        this.autoQueued = false;
        if (this.autoRefreshPending) { this.autoRefreshPending = false; this.refreshAutoPiP(); }
      }
    });
    this.pipWork = work;
  }
  private canRestore(visibility: number): boolean {
    return visibility === this.visibilityRevision && !this.hidden && !this.pipActive && !this.pipStarting &&
      SystemPlayback.current === this && this.controller.resumeOnReturn && this.controlAllowed();
  }

  async background(fromAbility: boolean = false): Promise<void> {
    if (this.disposed) { return; }
    this.playerReturnPending = false;
    const alreadyHidden = this.hidden;
    if (fromAbility) { this.abilityHidden = true; } else { this.pageHidden = true; }
    if (alreadyHidden) { return; }
    const visibility = ++this.visibilityRevision;
    // Native auto entry is armed while the main window is visible. Starting a new PiP from
    // onBackground is too late on devices that require a foreground main window.
    if (this.wantsAutoPiP() && this.autoArmed && !this.pipActive && !this.pipStarting) {
      this.pipStarting = true;
      let timer: number = -1;
      await new Promise<void>((resolve) => { this.autoWait = resolve; timer = setTimeout(resolve, SystemPlayback.autoPiPWaitMs); });
      if (timer >= 0) { clearTimeout(timer); }
      if (this.disposed || visibility !== this.visibilityRevision) { return; }
      this.autoWait = undefined;
      if (!this.pipActive) {
        const timedOut = this.pipStarting && this.wantsAutoPiP();
        this.pipStarting = false;
        if (this.hidden) { this.setAutoStart(false); if (timedOut) { this.view.error(text('auto_pip_failed')); } }
      }
    }
    const remember = !this.pipActive && !this.pipStarting && this.controlAllowed();
    const hiding = this.controller.hide(this.canContinue, remember);
    this.hiding = hiding;
    const paused = await hiding;
    if (this.hiding === hiding) { this.hiding = undefined; }
    if (this.disposed) { return; }
    if (!paused) { await this.stop(); return; }
    if (visibility === this.visibilityRevision) {
      this.controller.setStyledSubtitleVisible(this.controlAllowed() && this.pipActive);
    }
  }

  foreground(fromAbility: boolean = false): void {
    if (this.disposed) { return; }
    // Even a partial foreground transition ends this dismissal attempt.
    this.pendingDismissal = undefined;
    const wasHidden = this.hidden;
    if (fromAbility) { this.abilityHidden = false; } else { this.pageHidden = false; }
    if (this.hidden || !wasHidden) { return; }
    ++this.visibilityRevision;
    if (this.autoWait) {
      this.autoWait();
      this.autoWait = undefined;
      this.pipStarting = false;
    }
    this.controller.show();
    this.restorePlayerSurface();
    this.controller.setStyledSubtitleVisible(this.controlAllowed());
    this.refreshAutoPiP();
    // A missing session invalidates pending play commands. Finish the permitted
    // foreground resume first so a late observation cannot cancel it.
    if (this.controller.resumeOnReturn) { this.restorePlayback(this.visibilityRevision); }
    else if (this.ready) { this.checkSession(); }
  }

  // A new launch of the singleton can precede either foreground callback.
  // A plain page show must leave a manually opened PiP alone.
  requestPlayerReturn(): void {
    if (this.disposed || !this.pipActive || this.restoring || this.playerReturnPending) { return; }
    this.playerReturnPending = true;
    this.restorePlayerSurface();
  }

  private restorePlayerSurface(): void {
    if (!this.playerReturnPending || this.hidden) { return; }
    const visibility = this.visibilityRevision;
    this.pipWork = this.pipWork.then(async () => {
      if (visibility !== this.visibilityRevision || !this.playerReturnPending) { return; }
      if (this.restoring || !this.pipActive || SystemPlayback.current !== this || !this.controlAllowed()) {
        this.playerReturnPending = false;
        return;
      }
      try { await this.stopPiPWindow(); }
      catch (e) {
        if (this.playerReturnPending && !this.disposed) { this.view.error(text('pip_failed')); }
        this.playerReturnPending = false;
      }
    });
  }

  private async restorePlayback(visibility: number): Promise<void> {
    // A denied return (including a PIN expiring in the background) must
    // never turn a later, unrelated visit into a request to play.
    try {
      if (this.canRestore(visibility)) { await this.requestPlay(true); }
    } finally {
      if (visibility === this.visibilityRevision) { this.controller.cancelForegroundResume(); }
    }
    if (!this.disposed && this.ready && visibility === this.visibilityRevision) { this.checkSession(); }
  }

  async queueEnded(): Promise<void> { this.playIntent = false; this.setAutoStart(false); await this.setTask(false); this.sync(true); }

  private pipSize(width: number, height: number): PiPContentSize | undefined {
    if (!Number.isSafeInteger(width) || !Number.isSafeInteger(height) || width <= 0 || height <= 0) { return undefined; }
    if (!this.controller.preservesSurfaceAspect) { return { width: width, height: height }; }
    // Android phone PlayerActivity.pipParams uses Float multiplication and truncates to pixels.
    const limit = SystemPlayback.pipAspectLimit;
    return {
      width: Math.min(width, Math.trunc(Math.fround(height * limit))),
      height: Math.min(height, Math.trunc(Math.fround(width * limit)))
    };
  }

  private syncPiP(status: PlaybackStatus): void {
    const pip = this.pip;
    if (!pip || this.disposed || !this.pipActive) { return; }
    const control = status.state === 'playing' ? PiPWindow.PiPControlStatus.PLAY : PiPWindow.PiPControlStatus.PAUSE;
    let failed = false;
    if (control !== this.pipControl) {
      try {
        pip.updatePiPControlStatus(PiPWindow.PiPControlType.VIDEO_PLAY_PAUSE, control);
        this.pipControl = control;
      } catch (e) { failed = true; }
    }
    const size = this.pipSize(status.width, status.height);
    if (size && (size.width !== this.pipSizeApplied?.width || size.height !== this.pipSizeApplied?.height)) {
      try {
        pip.updateContentSize(size.width, size.height);
        this.pipSizeApplied = size;
      } catch (e) { failed = true; }
    }
    if (failed) { this.view.error(text('pip_failed')); }
  }

  private async ensurePiP(): Promise<void> {
    if (this.pip || this.disposed) { return; }
    const status = this.controller.snapshot();
    this.captions?.dispose();
    this.captions = new PiPSubtitleController(() => { this.view.error(text('pip_subtitle_failed')); });
    this.captions.setText(this.subtitleText, this.subtitleRuns, this.positionedSubtitles, this.subtitleRevision, this.subtitleParagraphs);
    this.captions.setFrame(this.styledFrame);
    const size = this.pipSize(status.width, status.height);
    const config: PiPWindow.PiPConfiguration = { context: this.context, componentController: this.surface,
      templateType: PiPWindow.PiPTemplateType.VIDEO_PLAY,
      customUIController: this.captions,
      controlGroups: [status.route.item.Type === 'Episode' ? PiPWindow.VideoPlayControlGroup.VIDEO_PREVIOUS_NEXT : PiPWindow.VideoPlayControlGroup.FAST_FORWARD_BACKWARD] };
    if (size) { config.contentWidth = size.width; config.contentHeight = size.height; }
    const pip = await PiPWindow.create(config);
    this.pip = pip; pip.setAutoStartEnabled(false);
    if (this.disposed) { return; }
    pip.on('stateChange', (state: PiPWindow.PiPState, reason: string) => {
      if (this.pip !== pip) { return; }
      if (state === PiPWindow.PiPState.ABOUT_TO_STOP) {
        this.trackPiPStop(reason);
        return;
      }
      const dismissed = state === PiPWindow.PiPState.STOPPED && this.pendingDismissal?.(reason) === true;
      this.pendingDismissal = undefined;
      // Entry can overlap disposal. Record native ownership even after controls are revoked.
      if (state === PiPWindow.PiPState.ABOUT_TO_START || state === PiPWindow.PiPState.STARTED) {
        this.pipStartObserved = true;
      } else if (state === PiPWindow.PiPState.STOPPED || state === PiPWindow.PiPState.ERROR) {
        this.pipStartObserved = false;
      }
      if (state === PiPWindow.PiPState.STOPPED) {
        // Native stop completion and STOPPED delivery can arrive in either order.
        // Cleanup must keep listening even after this owner is marked disposed.
        if (this.disposed) { this.pipActive = false; this.pipStarting = false; }
        else if (this.pipActive || this.pipStarting) { this.pipStopped(false, dismissed); }
        this.pipStopSignal?.();
        return;
      }
      if (this.disposed) { return; }
      if (state === PiPWindow.PiPState.STARTED) {
        // A cancelled native start still needs STOPPED confirmation, but owns no controls.
        if (this.pendingPiP && !this.pendingPiP()) { return; }
        // Automatic STARTED can precede both page and ability background notifications.
        if (!this.pipActive && !this.pendingPiP && (!this.autoArmed || !this.wantsAutoPiP())) {
          this.refreshAutoPiP();
          pip.stopPiP().catch(() => { if (!this.disposed) { this.view.error(text('pip_failed')); } });
          return;
        }
        this.pipActive = true; this.pipStarting = false;
        // Automatic entry may use a controller prepared for a previous video.
        this.syncPiP(this.controller.snapshot());
        this.emit();
        this.autoWait?.();
        if (!this.controlAllowed()) { this.pause().then(() => this.stopPiP()); }
        else if (this.controller.snapshot().state === 'playing') {
          this.setTask(true).then(async (granted: boolean) => { if (!granted && !this.disposed) { await this.pause(); await this.stopPiP(); } });
        }
      } else if (state === PiPWindow.PiPState.ABOUT_TO_RESTORE && this.pipActive) { this.restoring = true; this.foreground(); }
      else if (state === PiPWindow.PiPState.ERROR && (this.pipActive || this.pipStarting)) { this.pipStopped(true); }
    });
    pip.on('controlPanelActionEvent', (event: PiPWindow.PiPActionEventType, status?: number) => {
      if (this.disposed || this.pip !== pip || !this.pipActive || (this.pendingPiP && !this.pendingPiP())) { return; }
      if (event === 'playbackStateChanged') {
        // The system button can change optimistically even when playback is denied.
        this.pipControl = undefined;
        const command = status === PiPWindow.PiPControlStatus.PLAY ? this.play() : this.pause();
        command.then(() => {
          if (!this.disposed && this.pip === pip && this.pipActive) { this.syncPiP(this.controller.snapshot()); }
        });
      }
      else if (event === 'nextVideo') { this.next(); }
      else if (event === 'previousVideo') { this.previous(); }
      else if (event === 'fastForward') { this.skip(this.skipForwardMs); }
      else if (event === 'fastBackward') { this.skip(-this.skipBackMs); }
    });
    if (status.route.item.Type === 'Episode') {
      pip.setPiPControlEnabled(PiPWindow.PiPControlType.VIDEO_NEXT, true);
      pip.setPiPControlEnabled(PiPWindow.PiPControlType.VIDEO_PREVIOUS, !!this.view.previous);
    }
  }
  private async abandonPiPStart(failed: boolean): Promise<void> {
    this.pendingPiP = undefined; this.pipStarting = false;
    if (this.disposed || this.pipActive) { return; }
    if (failed) { this.view.error(text('pip_failed')); }
    this.captions?.aboutToDisappear();
    if (this.hidden && !this.backgroundEnabled) { await this.pause(); }
    const retain = this.backgroundEnabled || (this.autoArmed && this.canPrepareAutoPiP());
    await this.setTask(retain && this.controller.snapshot().state === 'playing');
    if (!this.disposed) { this.emit(); }
  }

  // Keep stop and disposal independent of an outstanding ability transition.
  private async backgroundForPiP(current: () => boolean): Promise<void> {
    this.movingPiP = current;
    try {
      await this.context.moveAbilityToBackground();
    } catch (e) {
      // If Home already won, the user still owns the floating window.
      if (this.movingPiP === current && current()) {
        this.view.error(text('pip_failed'));
        this.stopPiP();
      }
    } finally {
      if (this.movingPiP === current) { this.movingPiP = undefined; }
    }
  }

  startPiP(automatic: boolean = false, canLeave?: () => boolean): Promise<void> {
    const visibility = this.visibilityRevision;
    const revision = this.pipRevision;
    const current = (): boolean => revision === this.pipRevision && this.controlAllowed() &&
      (!automatic || this.wantsAutoPiP());
    const operation = this.pipWork.then(async () => {
      if (!current() || this.pipActive || this.pipStarting) { return; }
      if (!this.pipSupported || !['playing', 'paused', 'prepared'].includes(this.controller.snapshot().state)) { this.view.error(text('pip_unavailable')); return; }
      await this.initialize(); if (!current() || !this.ready) { return; }
      if (this.pipStopRequest) {
        try { await this.stopPiPWindow(); }
        catch (e) { this.view.error(text('pip_failed')); return; }
      }
      if (!current() || this.pipActive || this.pipStarting) { return; }
      this.pipStarting = true;
      try {
        if (this.controller.snapshot().state === 'playing' && !await this.setTask(true, current)) {
          await this.abandonPiPStart(current()); return;
        }
        if (!current()) { await this.abandonPiPStart(false); return; }
        await this.ensurePiP();
        if (!current()) { await this.abandonPiPStart(false); return; }
        this.pendingPiP = current;
        await this.pip?.startPiP();
      } catch (e) {
        await this.abandonPiPStart(current()); return;
      }
      if (this.disposed || this.pendingPiP !== current) { return; }
      if (!current()) {
        // Explicit stop is already serialized behind this operation. A lost permission
        // without a stop command needs the same native close independently.
        if (revision === this.pipRevision) {
          try { await this.stopPiPWindow(); }
          catch (e) { this.view.error(text('pip_failed')); }
        }
        return;
      }
      this.pendingPiP = undefined;
      this.pipActive = true; this.pipStarting = false; this.sync(true); this.emit();
      if (automatic || !canLeave || this.hidden || this.restoring || this.playerReturnPending) { return; }
      const ownsWindow = (): boolean => current() && SystemPlayback.current === this && this.pipActive &&
        !this.hidden && !this.restoring && !this.playerReturnPending && visibility === this.visibilityRevision && canLeave();
      if (ownsWindow()) { this.backgroundForPiP(ownsWindow); }
      else { this.stopPiP(); }
    });
    this.pipWork = operation; return operation;
  }

  private trackPiPStop(reason: string): void {
    this.pendingDismissal = undefined;
    // Older systems only send "0". Require a matching external stop pair while
    // backgrounded, without an application stop, restore or intervening visit.
    if (reason !== 'panelActionDelete' && reason !== 'dragDelete' && reason !== '0') { return; }
    const revision = this.pipRevision;
    const visibility = this.visibilityRevision;
    const current = (): boolean => this.pipActive && this.abilityHidden && !this.restoring &&
      !this.playerReturnPending && !this.pipStopSignal && !this.pipStopRequest &&
      revision === this.pipRevision && visibility === this.visibilityRevision &&
      SystemPlayback.current === this && this.controlAllowed();
    if (current()) { this.pendingDismissal = (end: string): boolean => end === reason && current(); }
  }

  private async pipStopped(failed: boolean, dismissed: boolean = false): Promise<void> {
    this.movingPiP = undefined;
    if (!this.pipActive && this.autoWait) {
      // No window was opened. Let the pending background transition retain
      // independent audio or remember the current play intent for foreground.
      const report = failed && this.wantsAutoPiP();
      this.pipStarting = false;
      this.setAutoStart(false);
      this.captions?.aboutToDisappear();
      this.autoWait();
      if (report) { this.view.error(text('auto_pip_failed')); }
      return;
    }
    if (!this.pipActive && this.pendingPiP && !this.pendingPiP()) {
      await this.abandonPiPStart(false); return;
    }
    this.pendingPiP = undefined;
    this.pipActive = false; this.pipStarting = false;
    this.pipControl = undefined; this.pipSizeApplied = undefined;
    this.autoWait?.();
    this.captions?.aboutToDisappear();
    const restoring = this.restoring;
    const rearm = restoring || this.playerReturnPending;
    this.restoring = false;
    this.playerReturnPending = false;
    this.emit();
    if (failed) { this.view.error(text('pip_failed')); }
    // A hidden page may not disappear until the next foreground visit. Release
    // the session immediately once that page accepts the confirmed dismissal.
    if (dismissed && this.view.dismissPlayer?.()) { await this.dispose(); return; }
    if (this.hidden && !restoring) { await this.pause(); }
    else if (rearm && !failed && this.canPrepareAutoPiP() && Date.now() >= this.autoRetryAt) { this.refreshAutoPiP(); }
    else { await this.setTask(this.backgroundEnabled && this.controller.snapshot().state === 'playing'); }
  }

  stopPiP(): Promise<void> {
    this.playerReturnPending = false;
    ++this.pipRevision;
    this.setAutoStart(false);
    const operation = this.pipWork.then(async () => {
      if (this.disposed) { return; }
      try { await this.stopPiPWindow(); }
      catch (e) { this.view.error(text('pip_failed')); }
    });
    this.pipWork = operation; return operation;
  }

  private async stopPiPWindow(): Promise<void> {
    const pip = this.pip;
    // Page hide can be followed by disposal instead of Home. Waiting for automatic
    // entry alone does not create a window. A submitted manual start still needs a stop.
    const needsStop = this.pipActive || this.pipStartObserved || (this.pipStarting && this.pendingPiP !== undefined);
    if (!pip || (!needsStop && !this.pipStopRequest)) { return; }
    let signal: () => void = () => {};
    const stopped = new Promise<void>((resolve) => {
      signal = resolve; this.pipStopSignal = signal;
      if (!needsStop) { resolve(); }
    });
    let timer: number | undefined = undefined;
    try {
      if (!this.pipStopRequest) {
        const request = pip.stopPiP(); this.pipStopRequest = request;
        request.catch(() => { if (this.pipStopRequest === request) { this.pipStopRequest = undefined; } });
      }
      const request = this.pipStopRequest;
      const deadline = new Promise<void>((resolve, reject) => {
        timer = setTimeout(() => { reject(new Error('pip_stop_unconfirmed')); }, SystemPlayback.pipStopConfirmationMs);
      });
      await Promise.race([Promise.all([request, stopped]).then(() => {}), deadline]);
      if (this.pipStopRequest === request) { this.pipStopRequest = undefined; }
    } finally {
      if (timer !== undefined) { clearTimeout(timer); }
      if (this.pipStopSignal === signal) { this.pipStopSignal = undefined; }
    }
  }

  async stop(): Promise<void> { await this.dispose(); this.view.stopped(); }

  dispose(): Promise<void> {
    if (this.closing) { this.closing = this.closing.then(async () => {
      await this.releasePiP(); await this.releaseSession();
      this.captions?.dispose();
      if (this.taskActive) { await this.setTask(false); }
      this.clearOwner();
    }); return this.closing; }
    this.disposed = true; this.ready = false; this.backgroundEnabled = false; this.taskWanted = false; ++this.preferenceRevision; ++this.commandRevision;
    if (this.autoWait) {
      this.autoWait();
      this.autoWait = undefined;
      this.pipStarting = false;
    }
    this.controller.pausePlayback();
    this.subtitleText = ''; this.subtitleRevision = ''; this.subtitleRuns = EMPTY_SUBTITLE_RUNS; this.subtitleParagraphs = EMPTY_SUBTITLE_PARAGRAPHS; this.positionedSubtitles = EMPTY_POSITIONED_SUBTITLES; this.styledFrame = undefined; this.captions?.dispose();
    this.emit(); this.closing = this.cleanup(); return this.closing;
  }

  private async cleanup(): Promise<void> {
    await this.initialization; await this.pipWork;
    await this.releasePiP();
    this.captions?.dispose();
    await this.controller.close(); await this.setTask(false);
    // Keep the normal publication barrier while the old session is live.
    const publication = this.publication;
    if (publication) {
      const lost = new Promise<void>((resolve) => { this.publicationLost = resolve; });
      this.checkSession();
      try { await Promise.race([publication, lost]); }
      finally { this.publicationLost = undefined; }
    }
    await this.releaseSession(); this.clearOwner();
  }

  private async releasePiP(): Promise<void> {
    if (this.pip) {
      try { this.pip.setAutoStartEnabled(false);
        await this.stopPiPWindow();
        this.pip.off('stateChange'); this.pip.off('controlPanelActionEvent');
        this.pip = undefined; this.pendingPiP = undefined; this.autoArmed = false; this.pipActive = false; this.pipStarting = false; this.emit();
      } catch (e) { this.view.error(text('system_playback_cleanup_failed')); }
    }
  }

  private async releaseSession(): Promise<void> {
    this.sessionWatch?.stop();
    this.sessionWatch = undefined;
    const session = this.session;
    if (session) {
      try { await session.deactivate(); } catch (e) { /* It may never have reached activate. */ }
      if (session !== this.session) { return; }
      try { await session.destroy(); this.session = undefined; }
      catch (e) {
        if (session !== this.session) { return; }
        if ((e as BusinessError)?.code === SystemPlayback.missingSessionCode) { this.session = undefined; }
        else { this.view.error(text('system_playback_cleanup_failed')); }
      }
    }
  }

  private clearOwner(): void {
    if (SystemPlayback.current === this && !this.taskActive && !this.pip && !this.session && (!this.captions || this.captions.isReleased)) { SystemPlayback.current = undefined; }
  }
}
