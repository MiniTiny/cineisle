import { PlaybackLanguageFields } from '../components/PlaybackLanguageFields';
import { PlaybackRate, playbackRates } from '../utils/PlaybackRate';
import { UiPalette } from '../utils/UiPalette';
import image from '@ohos.multimedia.image';
import { AssSubtitle } from '../service/AssSubtitle';
import { StyledSubtitleFrame, StyledSubtitleBounds, styledSubtitleBounds } from '../utils/StyledSubtitle';
import { BifData, BifTicket } from '../utils/Bif';
import { TrickplayPreview } from '../service/TrickplayPreview';
import { IntroSegment, IntroTicket, introTarget } from '../utils/Intro';
import { BrandState } from '../components/BrandState';
import { BrandButton } from '../components/BrandButton';
import { BrandHeading } from '../components/BrandHeading';
import { PlayerChoice } from '../components/PlayerChoice';
import { ScrubRect, UiLayout } from '../utils/UiLayout';
import { AppLock } from '../service/AppLock';
import { PinGate } from '../components/PinGate';
import router from '@ohos.router';
import { AppRoutes } from '../utils/Navigation';
import common from '@ohos.app.ability.common';
import { DownloadRecord, DownloadSubtitle, PlaybackRoute, MediaSource } from '../model/Models';
import { downloadVersion } from '../utils/DownloadIdentity';
import { DownloadedMedia } from '../service/DownloadedMedia';
import { TrackChoice } from '../utils/Playback';
import { text } from '../utils/Strings';
import { episodeTitle } from '../utils/MediaPresentation';
import { AppService } from '../service/AppService';
import { PlayerOptionRules, PlayerOptions, playerOptions } from '../utils/PlayerOptions';
import { PlaybackController, PlaybackStatus } from '../service/PlaybackController';
import { PlaybackSurface } from '../service/PlaybackSurface';
import { SystemCaptions } from '../service/SystemCaptions';
import { CaptionRenderStyle, captionRenderStyle, needsCaptionRaster } from '../utils/CaptionStyle';
import { captionShadows } from '../utils/CaptionUI';
import { EMPTY_SUBTITLE_RUNS, SubtitleContent, SubtitleRun, EMPTY_POSITIONED_SUBTITLES, PositionedSubtitle } from '../utils/InlineSubtitle';
import { EMPTY_SUBTITLE_PARAGRAPHS, SubtitleParagraphSpan } from '../utils/SubtitleParagraph';
import { PositionedCaption } from '../components/PositionedCaption';
import { RichCaption } from '../components/RichCaption';
import { PlaybackPreferences } from '../utils/PlaybackPreferences';
import { SystemPlayback, SystemPlayerState, SystemQueueRequest } from '../service/SystemPlayback';
import { PlaybackCutout, PlaybackWindow } from '../service/PlaybackWindow';
import { ClientRead, JellyfinClient } from '../service/JellyfinClient';
import { ExperienceState } from '../utils/Experience';
import { EnginePreferences } from '../service/EnginePreferences';
import { PlaybackEngines } from '../service/PlaybackEngines';
import { AVVolumePanel } from '@ohos.multimedia.avVolumePanel';
import { PlaybackVolume } from '../service/PlaybackVolume';
import { SystemVolumeState, systemVolumeFraction } from '../utils/SystemVolume';
import { VerticalDisplayGesture } from '../utils/VerticalDisplayGesture';
import { playerDoubleTapAction, PlayerDoubleTapAction, PlayerPanDisplay, playerPanAxis, playerPanDisplay, playerPanSeekEligible, playerPanSeekDifference,
  playerPanSeekHint, playerPanTimestamp } from '../utils/PlayerPan';
import { PlayerPinchSeek } from '../utils/PlayerPinchSeek';
import { PlayerPinchScale } from '../utils/PlayerPinchScale';
import systemDateTime from '@ohos.systemDateTime';

// Persistence, control visibility and interaction parameters remain independent.
const offlineProgressSaveIntervalMs: number = 5000;
const controlsHideDelayMs: number = 3000;
const panFeedbackDurationMs: number = 1000;
const speedHoldTriggerMs: number = 500;
const seekSliderStepMs: number = 1000;

// Match the phone's 50dp circle and quadratic expansion / fade on the video surface.
const rippleDiameterVp: number = 50;
const rippleExpandMs: number = 180;
const rippleFadeMs: number = 150;
const rippleDecelerate: string = 'cubic-bezier(0.333333, 0.666667, 0.666667, 1)';
const rippleAccelerate: string = 'cubic-bezier(0.333333, 0, 0.666667, 0.333333)';

type TransportAction = 'previous' | 'back' | 'toggle' | 'forward' | 'next' | 'options';

type QuickSetting = 'speed' | 'audio' | 'subtitle';
type QuickAction = QuickSetting | 'night' | 'pip';

interface PlaybackPicker {
  kind: QuickSetting;
  values: string[];
  selected: number; // Initial scroll position only.
  checked: (index: number) => boolean;
  select: (index: number) => void;
  close: () => void;
}

class TapRipple {
  attempt: number = 0;
  scale: number = 1;
  opacity: number = 0;

  clear(): void {
    this.attempt = 0;
    this.scale = 1;
    this.opacity = 0;
  }
}

@Entry
@Component
struct Player {
  @StorageLink('cineIslePalette') palette: UiPalette = new UiPalette();
  @StorageLink('cineIsleAmoled') amoled: boolean = false;
  @StorageLink('cineIsleFontScale') fontScale: number = 1;
  @State viewportWidth: number = 360;
  @State viewportHeight: number = 800;
  @State controlWidth: number = 360;
  @State private cutout: PlaybackCutout = { left: 0, top: 0, right: 0, bottom: 0 };
  @State surfaceWidth: number = 360;
  @State surfaceHeight: number = 200;
  @State webVttTop: number = 0;
  @State webVttHeight: number = 0;
  @State videoAspect: number = 16 / 9;
  @StorageLink('cineIsleLocked') @Watch('windowStateChanged') locked: boolean = true;
  @State route: PlaybackRoute = new PlaybackRoute();
  @State message: string = '';
  @State private selectionIssue: QuickSetting | undefined = undefined;
  @State reportMessage: string = '';
  @State speed: number = PlaybackRate.Normal;
  @State state: string = 'loading';
  @State frameReady: boolean = false;
  @State playbackPosition: number = 0;
  @State duration: number = 0;
  @State subtitle: string = '';
  @State subtitleRuns: SubtitleRun[] = EMPTY_SUBTITLE_RUNS;
  @State subtitleParagraphs: SubtitleParagraphSpan[] = EMPTY_SUBTITLE_PARAGRAPHS;
  @State subtitleRevision: string = '';
  @State positionedSubtitles: PositionedSubtitle[] = EMPTY_POSITIONED_SUBTITLES;
  @State styledFrame: StyledSubtitleFrame | undefined = undefined;
  @State audio: TrackChoice[] = [];
  @State subtitles: TrackChoice[] = [];
  @State audioKey: string = '';
  @State subtitleKey: string = '';
  @State loadingSubtitle: string = '';
  @State applyingSubtitle: boolean = false;
  @State options: boolean = false;
  @State private picker: PlaybackPicker | undefined = undefined;
  @State thumbnail: image.PixelMap | undefined = undefined;
  @State thumbnailTime: number = 0;
  @State sliderPreview: number = -1;
  @State private sliderGeneration: number = 0;
  @State private seekBar: ScrubRect = { x: 0, y: 0, width: 0, height: 0 };
  @State private pageLeft: number = 0;
  @State private pageTop: number = 0;
  private sliderSeekRevision?: number;
  private sliderCancelled: boolean = false;
  @State trickplayEnabled: boolean = true;
  private trickplayRevision: number = 0;
  private trickplayTicket: BifTicket | undefined;
  private preview: TrickplayPreview = new TrickplayPreview((bitmap?: image.PixelMap, time?: number) => { this.thumbnail = bitmap; this.thumbnailTime = time ?? 0; });
  @State intro: IntroSegment | undefined = undefined;
  @State introEnabled: boolean = true;
  @State private seekPending: boolean = false;
  private introRevision: number = 0;
  private introTicket: IntroTicket | undefined;
  @State autoNext: boolean = false;
  @State autoNextReady: boolean = false;
  @State autoNextMode: string = 'server';
  private autoNextRevision: number = 0;
  private autoNextLoadFailed: boolean = false;
  @State busy: boolean = false;
  @State systemReady: boolean = false;
  @State backgroundEnabled: boolean = false;
  @State pipSupported: boolean = false;
  @State pipActive: boolean = false;
  @State private pipRequested: boolean = false;
  @State controlsLocked: boolean = false;
  @State zoomed: boolean = false;
  @State immersive: boolean = false;
  @State controlsVisible: boolean = true;
  @State night: boolean = false;
  @State dimOpacity: number = PlayerOptionRules.defaultDimOpacity;
  @State windowBrightness: number = 0.5;
  @State volume: number = 1;
  @State systemVolumeSupported: boolean = PlaybackVolume.supported();
  @State systemVolumeState: SystemVolumeState | undefined = undefined;
  @State systemVolumeRequest: number | undefined = undefined;
  @State systemVolumePanelLevel: number | undefined = undefined;
  @State systemVolumeIssue: boolean = false;
  private mediaVolume: PlaybackVolume | undefined;
  private window: PlaybackWindow | undefined;
  private ownerClient: JellyfinClient | undefined;
  private reportCurrent: () => boolean = (): boolean => false;
  private hideTimer: number = -1;
  private hideRevision: number = 0;
  private panMode: string = '';
  private panX: number = -1;
  private panY: number = -1;
  private displayAnchor: number = 0;
  private displayGesture: VerticalDisplayGesture = new VerticalDisplayGesture();
  private panWidth: number = 0;
  private panHeight: number = 0;
  private panPixelScale: number = 1;
  private panPreviousX: number = 0;
  private panPreviousY: number = 0;
  private displayOffset: number = 0;
  private seekPixelScale: number = 1;
  private pinchSeek: PlayerPinchSeek = new PlayerPinchSeek();
  private pinchScale: PlayerPinchScale = new PlayerPinchScale();
  private brightnessTarget: number = 0.5;
  private brightnessRevision: number = 0;
  private ui: PlayerOptions = new PlayerOptions();
  @State seekPreview: number = -1;
  @State gestureHint: string = '';
  @State private displayIndicator: PlayerPanDisplay | '' = '';
  private panHintRevision: number = 0;
  private panHintTimer: number | undefined = undefined;
  @State private backRipple: TapRipple = new TapRipple();
  @State private centerRipple: TapRipple = new TapRipple();
  @State private forwardRipple: TapRipple = new TapRipple();
  private rippleSequence: number = 0;
  private seekAnchor: number = -1;
  @State private heldSpeed: number = 0;
  @State private immersiveHeaderHeight: number = 0;
  private holdBlocked: boolean = false;
  private savedCompletion: boolean = false;
  private lastOfflineSave: number = 0;
  private lastOfflinePosition: number | undefined = undefined;
  private savedLanguages: PlaybackPreferences = new PlaybackPreferences();
  @State audioLanguage: string = '';
  @State subtitleLanguage: string = '';
  @State subtitlesOff: boolean = false;
  @State settingsBusy: boolean = false;
  @State settingsMessage: string = '';
  private surface: PlaybackSurface = new PlaybackSurface((identity: string, width: number, height: number) => {
    if (this.alive && (!this.surfaceId || this.surfaceId === identity)) { this.controller?.setSurfaceSize(width, height); }
  });
  private surfaceId: string = '';
  private controller: PlaybackController | undefined = undefined;
  private system: SystemPlayback | undefined = undefined;
  private alive: boolean = false;
  @State captionStyle: CaptionRenderStyle = new CaptionRenderStyle();
  private stopOfflineSubtitles?: () => void;
  private stopCaptions: (() => void) | undefined = undefined;
  @State visible: boolean = true;
  @State private menuRevision: number = 0;
  private finishTrack: (() => void) | undefined;
  private loadRevision: number = 0;
  private sourceLookup: number = 0;
  private sourceRead?: ClientRead;
  private queueRead?: ClientRead;
  private autoNextRead?: ClientRead;
  private finished: boolean = false;
  private completionRevision: number = 0;
  private playbackVisit: number = 0;
  private returning: boolean = false;
  @State backendKnown: boolean = false;
  @State backendHardware: string = '';
  @State backendVideo: string = '';
  @State backendAudio: string = '';
  private syncBackend(status?: PlaybackStatus): void {
    const backend = status && !['error', 'released', 'loading', 'initialized'].includes(status.state) ? status.backend : undefined;
    this.backendKnown = !!backend; this.backendHardware = backend?.hardwareDecoder ?? '';
    this.backendVideo = backend?.videoOutput ?? ''; this.backendAudio = backend?.audioOutput ?? '';
  }

  aboutToAppear(): void {
    this.route = router.getParams() as PlaybackRoute;
    if (!this.route?.url || !this.route.item?.Id) { router.back(); return; }
    this.alive = true;
    this.watchCaptions();
    this.ownerClient = AppService.client; this.immersive = true;
    this.ui = playerOptions(AppService.experience?.snapshot().playerUi); this.introEnabled = this.ui.introSkipper ?? true; this.trickplayEnabled = this.ui.trickplay ?? true; this.zoomed = this.ui.startMaximized;
    this.dimOpacity = this.ui.dimOpacity ?? PlayerOptionRules.defaultDimOpacity;
    this.window = new PlaybackWindow(getContext(this) as common.UIAbilityContext,
      (code: string) => { if (this.alive) { this.setMessage(text(code)); this.showControls(); } },
      (insets: PlaybackCutout) => { if (this.alive) { this.cutout = insets; } },
      (value: number) => { if (this.ownsVisiblePlayer()) { this.windowBrightness = value; } });
    if (this.ui.rememberBrightness && (this.ui.brightness ?? PlayerOptionRules.systemBrightness) >= 0) { this.windowBrightness = this.ui.brightness!; this.window.setBrightness(this.windowBrightness); }
    this.syncWindow();
    this.showPreferences(AppService.playbackPreferences.snapshot());
    this.settingsMessage = AppService.playbackPreferences.issue ? text(AppService.playbackPreferences.issue) : '';
    const playbackClient = this.ownerClient;
    const reports = AppService.capturePlaybackOwner(playbackClient);
    this.reportCurrent = reports.active;
    if (this.route.item.Type === 'Episode') { this.restoreAutoNext(); }
    this.controller = new PlaybackController(playbackClient, {
      state: (state: string) => {
        if (!this.alive) { return; }
        if (state === 'loading' || state === 'error' || state === 'released') {
          this.invalidateMenus();
          this.finishTrack?.();
        }
        if (state === 'playing') {
          this.returning = false;
          // System controls can replay a completed item without using the page's toggle.
          if (this.finished) { this.finished = false; ++this.completionRevision; }
        }
        this.state = state;
        if (state === 'loading') { this.lastOfflineSave = 0; this.lastOfflinePosition = undefined; this.savedCompletion = false; }
        if (state === 'paused') { this.saveOffline(); }
        this.syncBackend(this.controller?.snapshot());
        if (state === 'error') {
          this.options = false; this.clearIntro(); this.clearTrickplay(); this.system?.stopPiP();
        }
        if (!['playing', 'prepared'].includes(state)) { this.cancelGesture(state !== 'paused'); }
        this.system?.sync(true); this.syncWindow(); this.showControls();
      },
      seekPending: (pending: boolean) => { if (this.alive) { this.seekPending = pending; } },
      seekAccepted: () => {
        if (!this.alive) { return; }
        const releasedSeek = this.panHintTimer !== undefined && this.gestureHint !== '';
        if (this.seekAnchor >= 0 || this.sliderPreview >= 0 || releasedSeek) {
          // ArkUI keeps the thumb under the finger even after its bound value changes.
          if (this.sliderPreview >= 0) { ++this.sliderGeneration; }
          this.cancelSingleFingerGesture();
          this.showControls();
        }
      },
      frame: (ready: boolean) => { if (this.alive) { this.frameReady = ready; } },
      closed: (status: PlaybackStatus) => { this.finishOffline(status); },
      progressAllowed: reports.active,
      stopAllowed: reports.sameSession,
      saveProgress: (route: PlaybackRoute, position: number): number | undefined => {
        if (!this.alive || !playbackClient || !reports.active() || route.offline) { return undefined; }
        return AppService.recordOnlineProgress(playbackClient, route.item, position);
      },
      reportDownload: async (route: PlaybackRoute, current: () => boolean, transmit: (admit: () => Promise<void>) => Promise<void>, progressMs?: number): Promise<void> => {
        if (!playbackClient) { return; }
        await AppService.reportDownload(playbackClient, route, (): boolean => this.alive && reports.active() && current(), transmit, progressMs);
      },
      reportProgress: (route: PlaybackRoute, revision: number, transmit: () => Promise<void>): Promise<void> => {
        if (!playbackClient || !reports.active() || route.offline) { return Promise.resolve(); }
        return AppService.reportPlaybackProgress(playbackClient, route.item.Id, revision, transmit);
      },
      reportStop: (status: PlaybackStatus, transmit: () => Promise<void>, previous: Promise<void>): Promise<void> => {
        if (!playbackClient || !reports.active() || status.route.offline) { return previous.then(transmit); }
        return AppService.reportPlaybackStop(playbackClient, status.route.item, status.checkpoint, status.duration,
          transmit, status.progressRevision, previous);
      },
      time: (position: number, duration: number) => { if (this.alive) { this.playbackPosition = position; this.duration = duration; const status = this.controller?.snapshot(); this.syncBackend(status); this.speed = status?.speed ?? 1; if (status && status.width > 0 && status.height > 0) { this.videoAspect = status.width / status.height; } this.system?.sync(); if (this.route.offline && (this.state === 'paused' || Date.now() - this.lastOfflineSave >= offlineProgressSaveIntervalMs)) { this.saveOffline(); } } },
      localSubtitles: (route: PlaybackRoute): DownloadSubtitle[] => AppService.playbackSubtitles(playbackClient, route),
      subtitleAllowed: (): boolean => this.ownsPlayback() && !this.locked && AppLock.permit() && !this.system?.isClosed,
      trackResult: (audio: boolean, message: string) => this.selectionResult(audio ? 'audio' : 'subtitle', message),
      speedRejected: () => this.selectionResult('speed', text('speed_failed')),
      subtitleLoading: (key: string, applying: boolean) => {
        if (this.alive) { this.loadingSubtitle = key; this.applyingSubtitle = applying; }
      },
      tracks: (audio: TrackChoice[], subtitles: TrackChoice[], audioKey: string, subtitleKey: string) => {
        if (!this.alive) { return; }
        const kind = this.picker?.kind;
        // Track callbacks copy the arrays. Keep trackMenu's captured array only for the same ordered objects.
        const keepAudio = kind === 'audio' && this.samePickerTracks(this.audio, audio);
        const keepSubtitles = kind === 'subtitle' && this.samePickerTracks(this.subtitles, subtitles);
        if (kind && kind !== 'speed' && !keepAudio && !keepSubtitles) { this.picker?.close(); }
        if (!keepAudio) { this.audio = audio; }
        if (!keepSubtitles) { this.subtitles = subtitles; }
        this.audioKey = audioKey; this.subtitleKey = subtitleKey;
      },
        subtitle: (value: string) => { if (this.alive) { this.subtitle = value; this.subtitleRevision = ''; this.subtitleRuns = EMPTY_SUBTITLE_RUNS; this.subtitleParagraphs = EMPTY_SUBTITLE_PARAGRAPHS; this.positionedSubtitles = EMPTY_POSITIONED_SUBTITLES; this.system?.updateSubtitle(value); } },
      caption: (value: SubtitleContent) => {
          if (this.alive) { this.subtitle = value.flowText; this.subtitleRevision = value.revision; this.subtitleRuns = value.flowRuns; this.subtitleParagraphs = value.flowParagraphs; this.positionedSubtitles = value.positioned; this.system?.updateSubtitle(value.flowText, value.flowRuns, value.positioned, value.revision, value.flowParagraphs); }
      },
      styledSubtitle: (frame: StyledSubtitleFrame | undefined) => {
        if (this.alive) { this.styledFrame = frame; this.system?.updateStyledSubtitle(frame); }
      },
      createStyledSubtitle: (document: string, publish: (frame: StyledSubtitleFrame | undefined) => void, failure: () => void) =>
        AssSubtitle.create(document, (getContext(this) as common.UIAbilityContext).cacheDir, publish, failure),
      error: (message: string) => { if (this.alive) { this.setMessage(message); this.showControls(); } },
      reportError: (failed: boolean) => { if (this.alive && reports.active()) { this.setProgressError(failed); } },
      complete: () => { this.completed(); },
      beforePlay: async () => { if (!this.alive || this.ownerClient !== AppService.client || !AppLock.permit()) { return false; } return this.system ? this.system.permitPlay() : this.visible; },
        beforeFrame: () => this.alive && !this.locked && this.ownerClient === AppService.client && AppLock.permit(),
          interrupted: () => { this.cancelGesture(); this.system?.interrupted(); }
    }, () => AppService.playbackPreferences.snapshot(), () => PlaybackEngines.create(EnginePreferences.requireChoice(), getContext(this) as common.UIAbilityContext));
    this.stopOfflineSubtitles?.();
    this.stopOfflineSubtitles = AppService.observeOfflineSubtitles(() => {
      if (this.alive) { this.controller?.refreshLocalSubtitles(); }
    });
    this.connectSystem(); this.restoreIntro(); this.restoreTrickplay();
  }

  private clearTrickplay(): void { ++this.trickplayRevision; this.trickplayTicket?.cancel(); this.trickplayTicket = undefined; this.preview.clear(); }
  private restoreTrickplay(): void {
    this.clearTrickplay();
    if (!this.alive || !this.visible || this.state === 'error' || this.locked || !AppLock.permit() || this.pipActive || !this.trickplayEnabled || !['Episode', 'Movie'].includes(this.route.item.Type) || this.ownerClient !== AppService.client) { return; }
    const revision = this.trickplayRevision; const route = this.route; const client = this.ownerClient;
    const allowed = (): boolean => this.alive && this.visible && !this.locked && AppLock.permit() && !this.pipActive && this.trickplayEnabled && route === this.route && client === AppService.client && revision === this.trickplayRevision;
    this.trickplayTicket = AppService.trickplay(route.item.Id, route.offline || (AppService.experience?.snapshot().offline ?? false), allowed);
    this.trickplayTicket?.result.then((data: BifData | undefined) => { if (data && allowed()) { this.preview.set(data); } }).finally(() => { if (revision === this.trickplayRevision) { this.trickplayTicket = undefined; } });
  }
  private ownsPlayback(): boolean {
    return this.alive && this.ownerClient !== undefined && this.ownerClient === AppService.client;
  }

  private canControlPlayback(): boolean {
    return this.ownsPlayback() && this.visible && !this.locked && AppLock.permit() &&
      !this.controlsLocked && !this.system?.isClosed;
  }

  private canScrub(): boolean {
    return this.canControlPlayback() && !this.busy && !this.settingsBusy && !this.pipActive &&
      ['playing', 'paused', 'prepared', 'completed'].includes(this.state) && Number.isFinite(this.duration) && this.duration > 0;
  }
  private showThumbnail(position: number): void { if (this.trickplayEnabled && this.canScrub()) { this.preview.request(position, this.duration); } else { this.preview.hide(); } }
  private scrubBounds(): ScrubRect {
    // The measured slider already moved with the controls. Clamp in safe-area coordinates.
    const insets = this.controlInsets();
    const track: ScrubRect = { x: this.seekBar.x - this.pageLeft - insets.left, y: this.seekBar.y - this.pageTop - insets.top,
      width: this.seekBar.width, height: this.seekBar.height };
    const frame = UiLayout.scrubPreview(this.controlAreaWidth(), this.viewportHeight - insets.top - insets.bottom,
      track, this.sliderPreview / this.duration);
    return { x: frame.x + insets.left, y: frame.y + insets.top, width: frame.width, height: frame.height };
  }

  private measureSeekBar(area: Area): void {
    this.seekBar = { x: Number.parseFloat(String(area.globalPosition.x)), y: Number.parseFloat(String(area.globalPosition.y)),
      width: Number.parseFloat(String(area.width)), height: Number.parseFloat(String(area.height)) };
  }

  private sliderOwner(revision: number, expanded: boolean): () => boolean {
    const current = this.menuOwner(revision, expanded);
    const generation = this.sliderGeneration;
    return (): boolean => generation === this.sliderGeneration && current();
  }

  private sliderAction(revision: number, expanded: boolean): (value: number, mode: SliderChangeMode) => void {
    const current = this.sliderOwner(revision, expanded);
    return (value: number, mode: SliderChangeMode): void => {
      if (!current() || this.picker || (this.immersive && !this.controlsVisible)) { return; }
      this.sliderSeek(value, mode);
    };
  }

  private sliderTouch(revision: number, expanded: boolean): (event: TouchEvent) => void {
    const current = this.sliderOwner(revision, expanded);
    return (event: TouchEvent): void => {
      if (!current() || this.picker || !this.canControlPlayback() || this.pipActive) { return; }
      if (event.type === TouchType.Down) { this.sliderCancelled = false; }
      if (event.type === TouchType.Cancel && this.sliderPreview >= 0) {
        this.cancelGesture();
        this.showControls();
      }
    };
  }

  private sliderSeek(value: number, mode: SliderChangeMode): void {
    const start = mode === SliderChangeMode.Begin;
    const continuing = mode === SliderChangeMode.Moving || mode === SliderChangeMode.End;
    if (continuing && this.sliderCancelled) { return; }
    if (!this.canScrub() || !Number.isFinite(value) || value < 0 || value > this.duration) { this.cancelGesture(); return; }
    // A newer accepted system seek supersedes the drag, even before the engine confirms it.
    if (continuing && this.sliderPreview >= 0 && this.sliderSeekRevision !== this.controller?.seekRevision) {
      this.cancelGesture();
      this.showControls();
      return;
    }
    if (start) { this.sliderCancelled = false; }
    if (start || (mode === SliderChangeMode.Moving && this.sliderPreview < 0)) {
      this.sliderSeekRevision = this.controller?.seekRevision;
    }
    if (start || mode === SliderChangeMode.Moving) {
      this.sliderPreview = value;
      this.clearHide();
      this.showThumbnail(value);
    } else if (mode === SliderChangeMode.End || mode === SliderChangeMode.Click) {
      this.cancelGesture();
      this.controller?.seek(value);
      this.showControls();
    }
  }
  private changeTrickplay(enabled: boolean): void {
    if (!this.canControlPlayback() || this.busy || this.settingsBusy || !AppService.experience) { return; }
    try {
      const options = playerOptions(AppService.experience.snapshot().playerUi); options.trickplay = enabled;
      AppService.experience.update((state: ExperienceState) => { state.playerUi = options; }); this.ui = options; this.trickplayEnabled = enabled; this.settingsMessage = '';
      if (enabled) { this.restoreTrickplay(); } else { this.clearTrickplay(); }
    } catch (e) { this.settingsMessage = text('player_trickplay_save_failed'); }
  }

  private clearIntro(): void { ++this.introRevision; this.introTicket?.cancel(); this.introTicket = undefined; this.intro = undefined; }
  private restoreIntro(): void {
    this.clearIntro();
    if (!this.alive || !this.visible || this.state === 'error' || this.locked || !AppLock.permit() || this.pipActive || !this.introEnabled || !['Episode', 'Movie'].includes(this.route.item.Type) || !AppService.intros || !this.ownerClient || this.ownerClient !== AppService.client) { return; }
    const revision = this.introRevision; const route = this.route; const client = this.ownerClient;
    const allowed = (): boolean => this.alive && this.visible && !this.locked && !this.pipActive && AppLock.permit() && this.introEnabled && this.route === route && client === AppService.client && revision === this.introRevision;
    this.introTicket = AppService.intros.load(client, AppService.local, route.item.Id, route.offline || (AppService.experience?.snapshot().offline ?? false), allowed);
    this.introTicket.result.then((segment: IntroSegment | undefined) => { if (allowed()) { this.intro = segment; } }).finally(() => { if (revision === this.introRevision) { this.introTicket = undefined; } });
  }
  private canSkipIntro(): boolean {
    return this.introEnabled && this.alive && this.visible && !this.locked && AppLock.permit() && !this.controlsLocked && !this.busy && !this.settingsBusy && !this.options && !this.pipActive &&
      this.ownerClient === AppService.client && !!this.controller && ['playing', 'paused', 'prepared'].includes(this.state) &&
      this.seekAnchor < 0 && this.sliderPreview < 0 && this.heldSpeed === 0 && !this.seekPending &&
      introTarget(this.intro, this.playbackPosition, this.duration) !== undefined && this.controller.pendingSeekTarget === undefined;
  }
  private introAction(): () => void {
    const revision = this.introRevision;
    const route = this.route;
    return (): void => {
      if (revision === this.introRevision && route === this.route) { this.skipIntro(); }
    };
  }
  private skipIntro(): void {
    if (!this.canSkipIntro()) { return; }
    // The clock can advance past the prompt between rendering the button and tapping it.
    const position = this.controller?.relativeSeekPosition ?? this.playbackPosition;
    const target = introTarget(this.intro, position, this.duration);
    if (target === undefined) { return; }
    this.cancelGesture(); this.controller?.seek(target); this.playbackPosition = this.controller?.snapshot().position ?? this.playbackPosition; this.showControls();
  }
  private changeIntro(enabled: boolean): void {
    if (!this.alive || !this.visible || this.locked || !AppLock.permit() || this.controlsLocked || this.busy || this.settingsBusy || this.ownerClient !== AppService.client || !AppService.experience) { return; }
    try {
      const options = playerOptions(AppService.experience.snapshot().playerUi); options.introSkipper = enabled;
      AppService.experience.update((state: ExperienceState) => { state.playerUi = options; }); this.ui = options; this.introEnabled = enabled; this.settingsMessage = '';
      if (enabled) { this.restoreIntro(); } else { this.clearIntro(); }
    } catch (e) { this.settingsMessage = text('player_intro_save_failed'); }
  }

  private setMessage(message: string, selection?: QuickSetting): void {
    this.selectionIssue = message ? selection : undefined;
    this.message = message;
  }

  private selectionResult(kind: QuickSetting, message: string): void {
    // A successful retry can only dismiss the same operation's failure.
    if (!this.ownsPlayback() || (!message && this.selectionIssue !== kind)) { return; }
    this.setMessage(message, kind);
    if (this.ownsVisiblePlayer()) { this.showControls(); }
  }

  private showPreferences(value: PlaybackPreferences): void {
    this.savedLanguages = value;
    this.audioLanguage = value.audioLanguage; this.subtitleLanguage = value.subtitleLanguage; this.subtitlesOff = value.subtitlesOff;
  }

  private async restoreAutoNext(): Promise<void> {
    if (!this.ownsPlayback()) { return; }
    const revision = ++this.autoNextRevision;
    this.autoNextRead?.cancel?.();
    const read: ClientRead = { current: (): boolean => this.alive && this.reportCurrent() && revision === this.autoNextRevision };
    this.autoNextRead = read;
    this.autoNextLoadFailed = false;
    this.autoNextReady = false; this.autoNextMode = AppService.experience?.snapshot().autoNextMode ?? 'server';
    try {
      const enabled = await AppService.loadAutoNext(AppService.localPlaybackQueue(this.route), read);
      if (read.current()) { this.autoNext = enabled; this.autoNextReady = true; }
    } catch (e) {
      if (read.current()) { this.autoNextLoadFailed = true; this.autoNext = false; this.autoNextReady = true; this.settingsMessage = text('auto_next_load_failed'); }
    } finally {
      if (this.autoNextRead === read) { this.autoNextRead = undefined; }
    }
  }

  private changeAutoNext(mode: string): void {
    if (!this.canControlPlayback() || this.busy || this.settingsBusy) { return; }
    try {
      AppService.saveAutoNext(mode); this.autoNextLoadFailed = false; this.settingsMessage = ''; ++this.autoNextRevision; this.autoNextMode = mode;
      if (mode === 'server') { this.restoreAutoNext(); }
      else { this.autoNext = mode === 'on'; this.autoNextReady = true; }
    } catch (e) { this.settingsMessage = text('auto_next_save_failed'); }
  }

  private async savePreferences(reset: boolean = false): Promise<void> {
    if (!this.canControlPlayback() || this.settingsBusy || this.busy || this.applyingSubtitle) { return; }
    this.settingsBusy = true; this.stopMediaVolume(); this.settingsMessage = '';
    const value: PlaybackPreferences = reset ? new PlaybackPreferences() : {
      version: 1, audioLanguage: this.audioLanguage, subtitleLanguage: this.subtitleLanguage, subtitlesOff: this.subtitlesOff
    };
    try {
      await AppService.playbackPreferences.load(getContext(this) as common.UIAbilityContext);
      if (!this.canControlPlayback()) { return; }
      const saved = await AppService.playbackPreferences.save(value);
      if (!this.canControlPlayback()) { return; }
      const previous = reset ? undefined : this.savedLanguages;
      this.showPreferences(saved); this.settingsMessage = text('playback_preferences_saved');
      await this.controller?.applyPreferences(saved, false, previous);
    } catch (e) {
      if (this.canControlPlayback()) {
        const code = (e as Error).message;
        this.settingsMessage = text(['playback_language_invalid', 'playback_preferences_load_failed', 'playback_preferences_save_failed',
          'playback_preferences_restore_failed'].includes(code) ? code : 'playback_preferences_save_failed');
      }
    } finally { if (this.alive) { this.settingsBusy = false; this.syncMediaVolume(); } }
  }

  private systemStateChanged(state: SystemPlayerState): void {
    if (!this.alive) { return; }
    this.systemReady = state.ready;
    this.backgroundEnabled = state.backgroundEnabled;
    this.pipSupported = state.pipSupported;
    if (this.pipActive !== state.pipActive) {
      this.pipActive = state.pipActive;
      this.invalidateMenus();
      if (this.pipActive) {
        ++this.playbackVisit;
        this.clearHide();
        this.cancelGesture();
        this.clearIntro();
        this.clearTrickplay();
      } else if (this.visible) {
        // The page can appear before STOPPED, while the timer is still ineligible.
        if (this.controlsVisible && this.ownsVisiblePlayer()) { this.showControls(); }
        this.restoreIntro();
        this.restoreTrickplay();
      }
    }
    this.syncWindow();
  }

  private connectSystem(): void {
    if (!this.controller) { return; }
    this.system = new SystemPlayback(getContext(this) as common.UIAbilityContext, this.controller, this.surface, this.route, {
      changed: (state: SystemPlayerState) => this.systemStateChanged(state),
      dismissPlayer: () => this.dismissPlayerFromPiP(),
      error: (message: string) => { if (this.alive) { this.setMessage(message); } },
      speedRejected: () => this.selectionResult('speed', text('speed_failed')),
      speedChanged: (speed: number) => {
        if (!this.ownsPlayback()) { return; }
        // A newer session selection owns the rate even when it also selects 2x.
        if (this.heldSpeed > 0) {
          this.heldSpeed = 0;
          this.gestureHint = '';
        }
        this.speed = speed;
        this.selectionResult('speed', '');
      },
      next: async (request?: SystemQueueRequest) => { await this.next(false, false, request); },
      previous: async (request?: SystemQueueRequest) => { await this.next(false, true, request); },
      canControl: () => this.ownsPlayback() && !this.locked,
      canNavigate: (fromSession: boolean = false) => (fromSession || !this.controlsLocked) && !this.busy,
      stopped: () => { if (this.alive) { this.invalidateMenus(); this.finishTrack?.(); this.clearRipples(); ++this.loadRevision; this.cancelPlaybackReads(); this.busy = false; if (this.state !== 'error') { this.state = 'released'; } this.system = undefined; } }
    }, () => this.alive && !this.locked && !this.controlsLocked && !this.busy && this.ui.autoPiP, this.ui);
    this.system.initialize();
  }

  private canRetry(): boolean {
    return this.alive && this.visible && this.state === 'error' && !this.locked && AppLock.permit() &&
      !this.controlsLocked && !this.busy && !this.settingsBusy && !this.pipActive &&
      this.ownerClient === AppService.client && !!this.surfaceId && !!this.controller;
  }
  private async retry(): Promise<void> {
    if (!this.canRetry()) { return; }
    this.saveOffline(); this.finished = false;
    const revision = ++this.loadRevision; this.busy = true; this.setMessage(''); this.reportMessage = '';
    this.stopMediaVolume();
    this.clearIntro(); this.clearTrickplay(); this.cancelGesture();
    if (!this.system || this.system.isClosed) { this.connectSystem(); }
    try { await this.controller?.retry(this.surfaceId); }
    finally { if (this.alive && revision === this.loadRevision) { this.busy = false; this.syncMediaVolume(); this.showControls(); this.restoreIntro(); this.restoreTrickplay(); } }
  }

  private async toggle(): Promise<void> {
    if (this.state === 'error') { await this.retry(); return; }
    if (!this.canControlPlayback() || this.busy) { return; }
    this.finished = false;
    if (this.state === 'released') {
      if (this.route.offline) { this.route.item = AppService.snapshot.items.find((item) => item.Id === this.route.item.Id) ?? this.route.item; }
      this.connectSystem(); await this.controller?.open(this.route, this.surfaceId);
    }
    else if (this.state === 'playing') { await this.system?.pause(); }
    else { await this.system?.play(); }
  }

  private saveOffline(completed: boolean = false): void {
    if (!this.route.offline || !this.alive || !this.reportCurrent()) { return; }
    const status = this.controller?.snapshot();
    // Loading clocks and pending seeks are presentation, not a new durable playback position.
    if (!status || status.state === 'released' || !status.route.offline || status.route.item.Id !== this.route.item.Id ||
      status.route.mediaSourceId !== this.route.mediaSourceId || status.route.filePath !== this.route.filePath || status.checkpoint === undefined) { return; }
    const finished = completed || (status.checkpointCompleted ?? false);
    const position = finished ? 0 : status.checkpoint;
    // Pause, hide and native seek callbacks may confirm the same position. Only a durable write can suppress a retry.
    const confirmedEnd = finished && status.checkpointCompleted === true && status.duration > 0;
    if (this.lastOfflinePosition === position && this.savedCompletion === confirmedEnd) { return; }
    try {
      if (confirmedEnd) {
        // Natural completion may be acknowledged before the page disappears.
        this.commitDownloadStop(status, status.checkpoint);
      } else {
        AppService.recordOfflinePosition(this.route.item, status.checkpoint, finished, !finished);
      }
      this.savedCompletion = confirmedEnd;
      this.lastOfflinePosition = position; this.lastOfflineSave = Date.now();
      this.reportMessage = '';
    } catch (e) { this.setProgressError(true); }
  }
  private commitDownloadStop(status: PlaybackStatus, position: number): void {
    const owner = this.ownerClient;
    const revision = this.loadRevision;
    const result = AppService.recordOfflineStop(status.route.item, position, status.duration, status.route);
    result?.catch(() => {
      if (this.alive && this.reportCurrent() && owner === AppService.client && revision === this.loadRevision && !this.returning &&
        this.route.filePath === status.route.filePath) { this.setProgressError(true); }
    });
  }
  private finishOffline(status: PlaybackStatus): void {
    if (!this.reportCurrent() || !status.route.offline || status.checkpoint === undefined) { return; }
    if (this.savedCompletion && status.checkpointCompleted) { return; }
    try { this.commitDownloadStop(status, status.checkpoint); }
    catch (e) { this.setProgressError(true); }
  }
  onBackPress(): boolean {
    return this.handleBack(false);
  }

  private handleBack(fromHeader: boolean): boolean {
    if (this.picker) { this.picker.close(); return true; }
    if (this.returning) { return true; }
    if (this.controlsLocked) {
      if (this.ownsVisiblePlayer()) { this.showControls(); }
      return true;
    }
    // System Back leaves full-screen first. The title arrow exits the player directly.
    if (!fromHeader && this.immersive) { ++this.playbackVisit; this.toggleImmersive(); return true; }
    this.prepareExit();
    return false;
  }

  private dismissPlayerFromPiP(): boolean {
    if (!this.ownsPlayback() || this.returning || this.locked || !this.reportCurrent() ||
      !this.system || this.system !== SystemPlayback.current) { return false; }
    // The ability can be hidden with a different page on top of this player.
    const top = router.getState();
    if (!top || top.index <= 1 || !AppRoutes.player.endsWith('/' + top.name)) { return false; }
    this.prepareExit();
    router.back();
    return true;
  }

  private prepareExit(): void {
    ++this.playbackVisit;
    this.returning = true;
    this.invalidateMenus();
    this.cancelPlaybackReads();
    ++this.loadRevision;
    this.controller?.settlePageExit();
  }

  private watchCaptions(): void { this.stopCaptions?.(); this.stopCaptions = undefined; if (!this.alive || !this.visible) { return; } this.stopCaptions = SystemCaptions.observe((state) => { if (this.alive && this.visible) { this.captionStyle = captionRenderStyle(state.config); } }); }
  aboutToDisappear(): void {
    this.stopOfflineSubtitles?.(); this.stopOfflineSubtitles = undefined;
    this.cancelPlaybackReads();
    this.stopCaptions?.(); this.stopCaptions = undefined;
    this.clearIntro(); this.clearTrickplay(); this.cancelGesture(); this.clearHide();
    if (this.loadingSubtitle) { this.controller?.cancelSubtitleRead(); }
    this.controller?.settlePageExit();
    this.alive = false;
    ++this.loadRevision;
    this.stopMediaVolume(); this.styledFrame = undefined;
    this.controller?.setStyledSubtitleVisible(false);
    this.window?.dispose();
    if (this.system) { this.system.dispose(); } else { this.controller?.close(); }
  }
  onPageHide(): void { ++this.playbackVisit; this.invalidateMenus(); this.cancelSourceLookup(); this.stopCaptions?.(); this.stopCaptions = undefined; this.clearIntro(); this.clearTrickplay(); this.cancelGesture(); this.clearHide(); this.saveOffline(); this.visible = false; this.syncWindow(); if (this.system) { this.system.background(); } else { this.controller?.pause(); } }
  onPageShow(): void { this.returning = false; this.visible = true; if (!this.ownsPlayback()) { return; } this.watchCaptions(); this.introEnabled = playerOptions(AppService.experience?.snapshot().playerUi).introSkipper ?? true; this.trickplayEnabled = playerOptions(AppService.experience?.snapshot().playerUi).trickplay ?? true; if (!this.intro && !this.introTicket) { this.restoreIntro(); this.restoreTrickplay(); } this.syncWindow(); this.showControls(); if (this.system) { this.system.foreground(); } else { this.controller?.show(); } }

  private atPlaybackEnd(): boolean {
    if (this.state !== 'completed') { return false; }
    const status = this.controller?.snapshot();
    if (!status || status.state !== 'completed' || !status.checkpointCompleted || status.position < status.duration) { return false; }
    const current = status.route;
    return current.item.Id === this.route.item.Id && current.mediaSourceId === this.route.mediaSourceId &&
      current.playSessionId === this.route.playSessionId && current.offline === this.route.offline &&
      current.filePath === this.route.filePath;
  }

  private async completed(): Promise<void> {
    if (this.finished || !this.ownsPlayback() || this.system?.isClosed) { return; }
    const ended = this.atPlaybackEnd();
    // Playback remains interactive while a subtitle loads. A stale completion must
    // not retire the picker, commit a watched flag or advance the live episode.
    if ((this.loadingSubtitle || this.finishTrack) && !ended) { return; }
    this.cancelGesture(); this.finished = true; this.saveOffline(true);
    const route = this.route;
    const system = this.system;
    const completion = ++this.completionRevision;
    const visit = this.playbackVisit;
    const preference = this.autoNextRevision;
    const episode = route.item.Type === 'Episode';
    const knownQueue = !episode || (this.autoNextReady && !this.autoNextLoadFailed);
    const visibleAtEnd = this.visible;
    const pipAtEnd = this.pipActive;
    if (this.loadingSubtitle || this.finishTrack) {
      // Only the outgoing track pickers yield to completion. Other operations still own their wait.
      this.invalidateMenus();
      if (this.loadingSubtitle) { this.controller?.cancelSubtitleRead(); }
      this.finishTrack?.();
    }
    const canFinish = knownQueue && ended && !this.busy && !this.settingsBusy && !this.locked && AppLock.permit();
    const current = (): boolean => this.ownsPlayback() && this.finished && this.route === route &&
      completion === this.completionRevision && system === this.system && !system?.isClosed;
    // A confirmed stop already committed played and position together. Only legacy or unknown-duration
    // completion needs the separate edit. Never clear a permission block or mask an atomic write failure.
    if (route.offline && !this.savedCompletion && !this.reportMessage) {
      try { await AppService.edit(route.item, false, true, true); }
      catch (_) { if (current()) { this.setProgressError(true); } }
      if (!current()) { return; }
    }
    if (episode && this.autoNextReady && this.autoNext && (this.visible || system?.canContinue)) {
      if (!await this.next(true)) { return; }
    } else {
      await system?.queueEnded();
      if (episode && this.autoNext) { return; }
    }
    // A completed item is not necessarily the end of the queue. Only a confirmed
    // terminal result can dismiss the window that actually received completion.
    const terminal = (): boolean => current() && this.atPlaybackEnd() && preference === this.autoNextRevision &&
      !this.busy && !this.settingsBusy && !this.locked && AppLock.permit();
    if (!canFinish || visit !== this.playbackVisit || !terminal()) { return; }
    if (pipAtEnd && this.pipActive) { await system?.stopPiP(); }
    if (!visibleAtEnd || !this.visible || this.pipActive || visit !== this.playbackVisit ||
      this.returning || this.reportMessage || !terminal()) { return; }
    // Completion already published the offline checkpoint. Finalize only when
    // the page actually exits, so a pending navigation cannot disable replay.
    this.returning = true;
    router.back();
  }

  // True only for the natural end of an automatically advancing queue.
  private async next(automatic: boolean = false, previous: boolean = false, request?: SystemQueueRequest): Promise<boolean> {
    const system = this.system;
    const completedRoute = this.route;
    const completion = this.completionRevision;
    if (!this.ownsPlayback() || system?.isClosed || (request && (!system || !system.ownsQueueRequest(request)))) { return false; }
    // Touch lock does not block automation or an owned media-session request.
    if (this.busy || (this.controlsLocked && !automatic && !request?.fromSession) || this.locked || !AppLock.permit()) { return false; }
    this.clearIntro(); this.clearTrickplay(); this.cancelGesture(); this.saveOffline(); this.busy = true; this.setMessage(''); this.showControls(); const transition = ++this.loadRevision; const client = AppService.client;
    this.stopMediaVolume();
    const current = (): boolean => this.ownsPlayback() && !this.returning && this.reportCurrent() && client === AppService.client &&
      transition === this.loadRevision && system === this.system && !system?.isClosed &&
      (!automatic || completion === this.completionRevision);
    const permitted = (): boolean => {
      const owned = request ? system?.ownsQueueRequest(request) === true : system?.canAutoAdvance === true;
      return current() && !this.locked && AppLock.permit() && (!this.controlsLocked || automatic || request?.fromSession === true) &&
        owned && (this.visible || system?.canContinue === true) &&
        (!automatic || (this.autoNextReady && this.autoNext));
    };
    const read: ClientRead = { current: (): boolean => this.queueRead === read && this.route === completedRoute && permitted() };
    this.queueRead = read;
    try {
      if (previous && request?.restartCurrent) {
        if (permitted()) {
          system?.restartPrevious(request);
        }
        return false;
      }
      const route = previous ? await AppService.previousPlayback(this.route, read) : await AppService.nextPlayback(this.route, read);
      if (!current()) { return false; }
      if (!read.current()) {
        if (automatic) { await system?.queueEnded(); } return false;
      }
      if (!route) {
        if (previous && request) {
          system?.restartPrevious(request);
        } else {
          this.setMessage(text(previous ? 'queue_first_episode' : 'queue_finished'));
        }
        if (automatic) {
          await system?.queueEnded();
          return current() && this.autoNextReady && this.autoNext;
        }
        return false;
      }
      // A track on the outgoing episode may have failed while the queue was resolving.
      this.route = route; this.finished = false; this.setMessage(''); this.reportMessage = '';
      await this.controller?.open(this.route, this.surfaceId, 0, request?.paused ?? false);
    } catch (e) {
      if (current()) {
        // A concealed or superseded lookup can still reject after its controls are available again.
        if (this.queueRead === read && permitted()) {
          this.setMessage(text(previous ? 'previous_episode_failed' : 'next_episode_failed'));
        }
        if (automatic) { await system?.queueEnded(); }
      }
    }
    finally {
      if (this.queueRead === read) { this.queueRead = undefined; }
      // A revoked lookup must still release its completed item's background task.
      // Replay, a replaced route or a different media session owns its own task.
      if (automatic && !current() && system === this.system && system?.canContinue &&
        this.route === completedRoute && this.finished && this.completionRevision === completion && this.atPlaybackEnd()) {
        await system.queueEnded();
      }
      if (this.alive && transition === this.loadRevision) {
        this.busy = false;
        if (current()) { this.syncMediaVolume(); this.showControls(); this.restoreIntro(); this.restoreTrickplay(); }
      }
    }
    return false;
  }

  private cancelPlaybackReads(): void {
    this.cancelSourceLookup();
    this.queueRead?.cancel?.();
    this.queueRead = undefined;
    this.autoNextRead?.cancel?.();
    this.autoNextRead = undefined;
  }

  // Retire the lookup only before the new route is handed to the controller.
  // A late response must not unlock a newer lookup or replace its media.
  private cancelSourceLookup(): void {
    if (this.sourceLookup && this.sourceLookup === this.loadRevision) {
      ++this.loadRevision;
      this.busy = false;
    }
    this.sourceLookup = 0;
    this.sourceRead?.cancel?.();
    this.sourceRead = undefined;
  }

  private hasSourceChoices(): boolean {
    // Old download routes can retain source metadata but never opted into an online queue.
    return this.route.sources.length > 0 && (!this.route.offline || this.route.item.Type !== 'Episode' ||
      this.route.onlineEpisodeQueue === true);
  }

  private async source(index: number, copy?: DownloadRecord): Promise<void> {
    const original = this.route;
    const source = original.sources[index];
    if (!this.canControlPlayback() || this.busy || this.settingsBusy || !this.hasSourceChoices()) { return; }
    if (copy ? original.offline && original.filePath === copy.path :
      !source?.Id || (!original.offline && source.Id === original.mediaSourceId)) { return; }
    const system = this.system;
    const transition = ++this.loadRevision;
    this.sourceLookup = transition;
    const current = (): boolean => transition === this.loadRevision && system === this.system &&
      !this.returning && this.reportCurrent() && this.canControlPlayback();
    const read: ClientRead = { current: (): boolean => current() && this.route === original && this.hasSourceChoices() };
    this.sourceRead = read;
    this.clearIntro(); this.clearTrickplay(); this.cancelGesture();
    this.busy = true; this.setMessage('');
    this.stopMediaVolume();
    try {
      const route = copy ? AppService.selectedFilePlayback(original.item, copy, original.sources) :
        await AppService.playback(original.item, source.Id, false, original.sources, read);
      if (!current() || this.route !== original || !this.hasSourceChoices()) { return; }
      this.sourceLookup = 0;
      const handoff = this.controller?.captureSourceState();
      const position = handoff?.position ?? this.playbackPosition;
      const paused = handoff?.paused ?? (this.state !== 'playing');
      this.route = route; this.finished = false; this.setMessage(''); this.reportMessage = '';
      await this.controller?.open(this.route, this.surfaceId, position, paused);
    } catch (_) {
      if (current()) { this.setMessage(text('source_switch_failed')); }
    } finally {
      if (this.sourceRead === read) { this.sourceRead = undefined; }
      if (this.sourceLookup === transition) { this.sourceLookup = 0; }
      if (this.alive && transition === this.loadRevision) {
        this.busy = false;
        if (current()) { this.syncMediaVolume(); this.restoreIntro(); this.restoreTrickplay(); }
      }
    }
  }

  private menuOwner(revision: number, expanded: boolean = true): () => boolean {
    const route = this.route;
    const itemId = route.item?.Id;
    const session = route.playSessionId;
    const source = route.mediaSourceId;
    const offline = route.offline;
    const file = route.filePath;
    return (): boolean => this.options === expanded && this.menuRevision === revision && this.route === route &&
      this.route.offline === offline && this.route.filePath === file &&
      this.route.item?.Id === itemId && this.route.playSessionId === session && this.route.mediaSourceId === source;
  }

  private sourceCopies(): DownloadRecord[] {
    const item = this.route.item;
    if (!this.ownsPlayback() || !item?.Id || item.PlayAccess === 'None') { return []; }
    return AppService.downloads.filter((record: DownloadRecord) =>
      DownloadedMedia.playbackCandidate(record, item, AppService.local?.directory ?? ''));
  }

  private serverSourceLabel(source: MediaSource, index: number): string {
    return source.Name || `${source.Container || text('media_source')} ${index + 1}`;
  }

  private sourceOptions(): SelectOption[] {
    const options = this.route.sources.map((source: MediaSource, index: number): SelectOption =>
      ({ value: this.serverSourceLabel(source, index) }));
    for (const record of this.sourceCopies()) {
      const label = downloadVersion(record) || text('download_legacy_version');
      options.push({ value: text('downloads') + ' · ' + label });
    }
    return options;
  }

  private sourceIndex(): number {
    if (!this.route.offline) {
      return this.route.sources.findIndex((source: MediaSource) => source.Id === this.route.mediaSourceId);
    }
    const index = this.sourceCopies().findIndex((record: DownloadRecord) => record.path === this.route.filePath);
    return index < 0 ? -1 : this.route.sources.length + index;
  }

  private sourceMenu(revision: number): (index: number) => void {
    const current = this.menuOwner(revision);
    const ids = this.route.sources.map((source: MediaSource) => source.Id);
    const labels = this.route.sources.map((source: MediaSource, index: number) => this.serverSourceLabel(source, index));
    const copies = this.sourceCopies();
    const paths = copies.map((record: DownloadRecord) => record.path);
    const sources = copies.map((record: DownloadRecord) => record.mediaSourceId);
    const versions = copies.map((record: DownloadRecord) => downloadVersion(record));
    return (index: number): void => {
      if (!current() || !this.hasSourceChoices() || this.route.sources.length !== ids.length) { return; }
      if (index < ids.length) {
        const source = this.route.sources[index];
        if (ids[index] && source?.Id === ids[index] && this.serverSourceLabel(source, index) === labels[index]) {
          this.source(index);
        }
        return;
      }
      const row = index - ids.length;
      const copy = copies[row];
      if (copy && copy === this.sourceCopies()[row] && copy.path === paths[row] &&
        copy.mediaSourceId === sources[row] && downloadVersion(copy) === versions[row]) {
        this.source(index, copy);
      }
    };
  }

  private trackMenu(revision: number, audio: boolean, expanded: boolean = true): (index: number) => void {
    const current = this.menuOwner(revision, expanded);
    const tracks = audio ? this.audio : this.subtitles;
    const keys = tracks.map((track: TrackChoice) => track.key);
    return (index: number): void => {
      if (!current() || tracks !== (audio ? this.audio : this.subtitles) || keys.length !== tracks.length ||
        keys.some((key: string, row: number) => tracks[row]?.key !== key)) { return; }
      if (index === 0) { this.track('', audio); return; }
      const key = keys[index - 1];
      if (key) { this.track(key, audio); }
    };
  }

  private async track(key: string, audio: boolean): Promise<void> {
    if (!this.canControlPlayback() || this.busy || this.settingsBusy) { return; }
    if (!audio) {
      if (this.applyingSubtitle || (key !== '' && key === this.loadingSubtitle)) { return; }
      // Network extraction belongs to the subtitle picker. The confirmed track stays visible.
      if (this.subtitles.some((track: TrackChoice) => track.remote && track.key === key)) {
        await this.controller?.selectSubtitle(key);
        return;
      }
    }
    // Local and native selections still own the exclusive player operation until confirmed.
    const finish = (): void => {
      if (this.finishTrack !== finish) { return; }
      this.finishTrack = undefined;
      if (this.alive) { this.busy = false; }
    };
    this.finishTrack = finish;
    this.busy = true;
    try { if (audio) { await this.controller?.selectAudio(key); } else { await this.controller?.selectSubtitle(key); } }
    finally { finish(); }
  }

  private clock(ms: number): string {
    // Fixed Media3 1.2.1 rounds the displayed second; playback/seek values stay in milliseconds.
    const seconds = Math.round(Math.max(0, ms) / 1000);
    if (!Number.isSafeInteger(seconds)) { return '00:00'; }
    const hours = Math.floor(seconds / 3600);
    const minutes = Math.floor(seconds / 60) % 60;
    const minuteSecond = `${minutes.toString().padStart(2, '0')}:${(seconds % 60).toString().padStart(2, '0')}`;
    return hours > 0 ? `${hours}:${minuteSecond}` : minuteSecond;
  }

  private canGesture(): boolean {
    return !this.picker && this.ui.gestures && this.canControlPlayback() && !this.busy && !this.settingsBusy && !this.pipActive &&
      ['prepared', 'playing', 'paused', 'completed'].includes(this.state);
  }
  private insideGesture(x: number, y: number): boolean {
    return Number.isFinite(x) && Number.isFinite(y) && x >= 24 && x <= this.surfaceWidth - 24 && y >= 24 && y <= this.surfaceHeight - 24;
  }
  private rippleFor(action: PlayerDoubleTapAction): TapRipple {
    if (action === 'back') { return this.backRipple; }
    return action === 'forward' ? this.forwardRipple : this.centerRipple;
  }

  private clearRipples(): void {
    this.backRipple.clear();
    this.centerRipple.clear();
    this.forwardRipple.clear();
  }

  private showTapRipple(action: PlayerDoubleTapAction): void {
    if (!this.canGesture()) { return; }
    if (action === 'toggle' ? !this.system : !this.controller) { return; }
    const ripple = this.rippleFor(action);
    const attempt = ++this.rippleSequence;
    const scale = this.surfaceWidth / rippleDiameterVp;
    ripple.clear();
    ripple.attempt = attempt;
    const clear = (): void => {
      if (ripple.attempt === attempt) { ripple.clear(); }
    };
    try {
      this.getUIContext().keyframeAnimateTo({ onFinish: clear }, [
        { duration: rippleExpandMs, curve: rippleDecelerate, event: () => {
          if (ripple.attempt !== attempt) { return; }
          if (!this.canGesture()) { clear(); return; }
          ripple.scale = scale;
          ripple.opacity = 1;
        } },
        { duration: rippleFadeMs, curve: rippleAccelerate, event: () => {
          if (ripple.attempt === attempt) { ripple.opacity = 0; }
        } }
      ]);
    } catch (_) {
      // Losing the window must not replay the already issued command.
      clear();
    }
  }

  private cancelGesture(clearFeedback: boolean = true): void {
    if (clearFeedback) { this.clearRipples(); }
    this.pinchScale.reset();
    this.cancelSingleFingerGesture();
  }
  private cancelSingleFingerGesture(): void {
    if (this.panHintTimer !== undefined) {
      ++this.panHintRevision;
      clearTimeout(this.panHintTimer);
      this.panHintTimer = undefined;
    }
    if (this.sliderPreview >= 0) { this.sliderCancelled = true; }
    this.sliderSeekRevision = undefined;
    this.sliderPreview = -1; this.preview.hide();
    this.displayGesture.clear();
    this.displayIndicator = '';
    this.panPreviousX = 0; this.panPreviousY = 0; this.displayOffset = 0;
    const previous = this.heldSpeed; this.heldSpeed = 0; this.seekAnchor = -1; this.seekPreview = -1; this.gestureHint = ''; this.panMode = ''; this.panX = -1; this.panY = -1; ++this.brightnessRevision;
    if (previous > 0) { this.applySpeed(previous); }
  }
  private applySpeed(speed: number, temporary: boolean = false): boolean {
    if (!this.controller?.setSpeed(speed, temporary)) { return false; }
    this.speed = speed;
    this.selectionResult('speed', '');
    this.system?.sync(true);
    return true;
  }
  private changeSpeed(speed: number): void {
    if (!this.canControlPlayback() || this.busy || this.settingsBusy) { return; }
    if (!this.applySpeed(speed)) { return; }
    this.heldSpeed = 0;
    this.cancelGesture();
  }
  private invalidateMenus(): void {
    ++this.menuRevision;
    this.picker = undefined;
  }

  private pipActionAvailable(): boolean {
    return this.systemReady && this.pipSupported && !this.busy && ['prepared', 'playing', 'paused'].includes(this.state) &&
      (this.pipActive || (!this.pipRequested && !this.settingsBusy && this.canControlPlayback()));
  }

  private async enterPiP(): Promise<void> {
    const system = this.system;
    if (!system || this.pipActive || this.picker || !this.pipActionAvailable()) { return; }
    const current = this.menuOwner(this.menuRevision, this.options);
    this.cancelGesture();
    this.showControls();
    this.pipRequested = true;
    const load = this.loadRevision;
    const route = this.route;
    // Activation invalidates the menu itself. Bind the handoff to the media and page instead.
    const canLeave = (): boolean => this.system === system && this.canControlPlayback() && !this.returning &&
      !this.busy && !this.settingsBusy && this.loadRevision === load && this.route === route &&
      ['prepared', 'playing', 'paused'].includes(this.state);
    try { await system.startPiP(false, canLeave); }
    catch (error) {
      if (current() && this.system === system && this.canControlPlayback() && !this.pipActive) {
        this.setMessage(text('pip_failed'));
        this.showControls();
      }
    } finally {
      if (this.alive && this.system === system) { this.pipRequested = false; }
    }
  }

  private setNight(value: boolean): void {
    if (!this.canControlPlayback() || this.pipActive) { return; }
    this.night = value;
    this.showControls();
  }

  private controlInsets(): PlaybackCutout {
    return this.immersive ? this.cutout : { left: 0, top: 0, right: 0, bottom: 0 };
  }

  private controlAreaWidth(): number {
    const insets = this.controlInsets();
    return this.viewportWidth - insets.left - insets.right;
  }

  private inlineQuickButtons(): boolean {
    // Keep at least 96vp for the title beside the actions, back, lock and full-screen buttons.
    return this.controlAreaWidth() >= (this.pipSupported ? 552 : 500);
  }

  private quickAvailable(kind: QuickAction): boolean {
    if (!this.transportReady() || this.pipActive || (this.immersive && !this.controlsVisible)) { return false; }
    if (kind === 'pip') { return this.pipActionAvailable(); }
    return this.canControlPlayback() && !this.busy && !this.settingsBusy &&
      (kind !== 'subtitle' || !this.applyingSubtitle);
  }

  private samePickerTracks(previous: TrackChoice[], next: TrackChoice[]): boolean {
    return previous.length === next.length && previous.every((track: TrackChoice, index: number) => track === next[index]);
  }

  private trackLabels(audio: boolean): string[] {
    const tracks = audio ? this.audio : this.subtitles;
    return [audio ? text('audio_off') : text('subtitles_off'), ...tracks.map((track: TrackChoice) => track.label)];
  }

  private trackIndex(audio: boolean): number {
    const tracks = audio ? this.audio : this.subtitles;
    const key = audio ? this.audioKey : this.subtitleKey;
    return tracks.findIndex((track: TrackChoice) => track.key === key) + 1;
  }

  private quickClick(kind: QuickAction, revision: number): () => void {
    const current = this.menuOwner(revision, false);
    return (): void => {
      if (!current() || this.picker || !this.quickAvailable(kind)) { return; }
      if (kind === 'night') {
        this.cancelGesture();
        this.setNight(!this.night);
      } else if (kind === 'pip') {
        this.enterPiP();
      } else {
        this.openPicker(kind);
      }
    };
  }

  private openPicker(kind: QuickSetting): void {
    this.cancelGesture();
    this.invalidateMenus();
    const current = this.menuOwner(this.menuRevision, false);
    const close = (): void => {
      if (!this.alive || !current()) { return; }
      this.invalidateMenus();
      this.showControls();
    };
    const audio = kind === 'audio';
    const rates = playbackRates();
    const values = kind === 'speed' ? rates.map((rate: number) => `${rate}×`) : this.trackLabels(audio);
    const selected = kind === 'speed' ? rates.indexOf(this.speed) : this.trackIndex(audio);
    const checked = (index: number): boolean => {
      if (kind === 'speed') { return rates[index] === this.speed; }
      if (index === 0) { return this.trackIndex(audio) === 0; }
      const track = (audio ? this.audio : this.subtitles)[index - 1];
      return track !== undefined && track.key === (audio ? this.audioKey : this.subtitleKey);
    };
    // Keep the exact track keys shown at open, including duplicate display names and the off row.
    const chooseTrack = this.trackMenu(this.menuRevision, audio, false);
    const select = (index: number): void => {
      if (!current() || !this.quickAvailable(kind) || !Number.isInteger(index) || index < 0 || index >= values.length) { return; }
      if (kind === 'speed') { this.changeSpeed(rates[index]); }
      else { chooseTrack(index); }
      close();
    };
    this.picker = { kind: kind, values: values, selected: selected, checked: checked, select: select, close: close };
    this.showControls();
  }

  private playbackReady(): boolean {
    return ['prepared', 'playing', 'paused', 'completed'].includes(this.state);
  }

  private transportReady(): boolean {
    return !this.options && this.playbackReady();
  }

  private queueActionEnabled(action: number | 'previous' | 'next'): boolean {
    if (!this.options || this.busy || this.settingsBusy || this.pipActive || !this.canControlPlayback()) { return false; }
    if (typeof action === 'number') { return this.playbackReady(); }
    // A failed episode can still be skipped from the expanded controls.
    return this.route.item.Type === 'Episode' && (this.playbackReady() || this.state === 'error');
  }

  private queueAction(action: number | 'previous' | 'next', revision: number): () => void {
    const current = this.menuOwner(revision);
    return (): void => {
      if (!current() || !this.queueActionEnabled(action)) { return; }
      if (typeof action === 'number') { this.changeSpeed(action); }
      else if (action === 'previous') { this.system?.previous(); }
      else { this.system?.next(); }
    };
  }

  private transportEnabled(action: TransportAction): boolean {
    if (this.picker || !this.transportReady() || !this.canControlPlayback() || this.pipActive || this.busy || this.settingsBusy) { return false; }
    if (action === 'back' || action === 'forward') {
      return this.canScrub() && (action !== 'forward' || this.state !== 'completed');
    }
    if (action === 'previous' || action === 'next') { return this.route.item.Type === 'Episode'; }
    return true;
  }

  private toggleOptions(): void {
    this.invalidateMenus();
    this.options = !this.options;
    if (this.options) { this.windowBrightness = this.window?.brightness ?? this.windowBrightness; }
    this.showControls();
  }

  private transportClick(action: TransportAction, revision: number): () => void {
    const current = this.menuOwner(revision, false);
    return (): void => {
      if (!current() || (this.immersive && !this.controlsVisible) || !this.transportEnabled(action)) { return; }
      this.cancelGesture();
      if (action === 'options') { this.toggleOptions(); return; }
      if (action === 'previous') { this.system?.previous(); }
      else if (action === 'next') { this.system?.next(); }
      else if (action === 'toggle') { this.toggle(); }
      else { this.seekStep(action); }
      this.showControls();
    };
  }

  private seekStep(action: 'back' | 'forward'): void {
    const position = this.controller?.relativeSeekPosition ?? this.playbackPosition;
    const difference = action === 'back' ? -this.ui.back : this.ui.forward;
    this.controller?.seek(Math.max(0, Math.min(this.duration, position + difference)));
  }

  private stepSeconds(action: TransportAction): number {
    return (action === 'back' ? this.ui.back : this.ui.forward) / 1000;
  }

  private doubleTap(x: number, y: number): void {
    if (!this.canGesture() || !this.insideGesture(x, y)) { return; }
    const scale = this.pixelsPerVp();
    const action = playerDoubleTapAction(x * scale, Math.round(this.surfaceWidth * scale));
    if (!action) { return; }
    this.cancelGesture(false);
    if (action === 'toggle') {
      this.toggle();
      this.showTapRipple(action);
      return;
    }
    if (!Number.isFinite(this.duration) || this.duration <= 0) { return; }
    this.seekStep(action);
    this.showTapRipple(action);
  }
  private beginSeek(x: number, y: number): void {
    if (!this.ui.seek || !this.canGesture() || !this.insideGesture(x, y) || !Number.isFinite(this.duration) || this.duration <= 0) { return; }
    // Leave an ineligible contact unclaimed; a later sample or vertical action may qualify.
    if (!this.pinchSeek.canSeek(this.gestureUptime())) { return; }
    const scale = this.pixelsPerVp();
    if (scale <= 0) { this.cancelGesture(); return; }
    this.cancelGesture(); this.seekPixelScale = scale; this.seekAnchor = this.playbackPosition; this.seekPreview = this.playbackPosition;
  }
  private previewSeek(offset: number): void {
    if (!this.canGesture() || !this.pinchSeek.canSeek(this.gestureUptime())) { this.cancelGesture(); return; }
    if (this.seekAnchor < 0 || !Number.isFinite(offset)) { return; }
    if (this.seekPixelScale !== this.pixelsPerVp()) { this.cancelGesture(); return; }
    const difference = playerPanSeekDifference(offset * this.seekPixelScale);
    const origin = this.controller?.relativeSeekPosition ?? this.playbackPosition;
    if (difference === undefined || !Number.isFinite(origin) || !Number.isFinite(this.duration) || this.duration <= 0) {
      this.cancelGesture();
      return;
    }
    this.seekPreview = Math.max(0, Math.min(this.duration, origin + difference));
    this.gestureHint = playerPanSeekHint(difference, this.seekPreview);
    this.clearHide();
    this.showThumbnail(this.seekPreview);
  }
  private endSeek(): void {
    const position = this.seekPreview;
    const hint = this.gestureHint;
    const allowed = this.canGesture() && this.pinchSeek.canSeek(this.gestureUptime()) && this.seekPixelScale === this.pixelsPerVp();
    this.cancelGesture();
    const controller = this.controller;
    if (allowed && position >= 0) {
      const before = controller?.seekRevision;
      controller?.seek(position);
      if (hint && controller && controller === this.controller && before !== controller.seekRevision && this.canGesture()) {
        this.gestureHint = hint;
        this.schedulePanDismissal();
      }
    }
    this.showControls();
  }

  // All three pan overlays expire one second after release, independent of SDK readback.
  private schedulePanDismissal(): void {
    const revision = ++this.panHintRevision;
    const hint = this.gestureHint;
    this.panHintTimer = setTimeout(() => {
      if (revision !== this.panHintRevision) { return; }
      this.panHintTimer = undefined;
      this.displayIndicator = '';
      if (this.gestureHint === hint) { this.gestureHint = ''; }
    }, panFeedbackDurationMs);
  }
  private releaseSpeedHold(): void {
    // A failed long press can be cancelled after a pan or pinch has taken over.
    if (this.heldSpeed > 0) { this.cancelGesture(); }
  }

  private speedHoldTouch(event: TouchEvent): void {
    // On API 12 a one-finger recognizer can still accept a multi-touch sequence.
    if (event.type === TouchType.Down && event.touches.length === 1) {
      this.holdBlocked = false;
    } else if (event.touches.length > 1 || event.type === TouchType.Up || event.type === TouchType.Cancel) {
      this.holdBlocked = true;
      this.releaseSpeedHold();
    }
  }

  private holdSpeed(x: number, y: number): void {
    if (!this.canGesture() || !this.insideGesture(x, y) || this.state !== 'playing' || this.heldSpeed > 0) { return; }
    this.cancelGesture();
    const previous = this.speed;
    if (!this.applySpeed(PlaybackRate.Double, true)) { return; }
    this.heldSpeed = previous;
    this.gestureHint = text('gesture_speed_hold');
  }
  private beginPinch(scale: number): void {
    this.cancelGesture();
    if (this.ui.zoom && this.canGesture()) { this.pinchScale.reset(scale); }
  }
  private pinch(scale: number): void {
    if (!this.ui.zoom) { return; }
    if (!this.canGesture() || !Number.isFinite(scale) || scale <= 0) { return; }
    const zoomed = this.pinchScale.update(scale);
    this.pinchSeek.scaled(this.gestureUptime());
    // An accepted scale sample ends single-finger work without losing its own reference.
    this.cancelSingleFingerGesture();
    if (zoomed !== undefined) { this.zoomed = zoomed; }
  }
  private gestureUptime(): number {
    try { return systemDateTime.getUptime(systemDateTime.TimeType.STARTUP); }
    catch (_) { return Number.NaN; }
  }

  private syncWindow(): void {
    this.syncMediaVolume();
    this.controller?.setStyledSubtitleVisible(this.alive && !this.locked && AppLock.permit() && this.ownerClient === AppService.client && (this.visible || this.pipActive));
    this.window?.update({ visible: this.visible && this.alive, playing: this.state === 'playing', immersive: this.immersive, locked: this.locked || !AppLock.permit(), pip: this.pipActive,
      controlsLocked: this.controlsLocked, rememberedBrightness: this.ui.rememberBrightness ? this.ui.brightness : undefined });
  }
  private volumeScene(): boolean {
    return this.alive && this.visible && !this.locked && AppLock.permit() && !this.controlsLocked &&
      !this.pipActive && !this.busy && !this.settingsBusy && this.ownerClient === AppService.client;
  }
  private stopMediaVolume(): void {
    if (this.displayIndicator === 'volume') { this.displayIndicator = ''; }
    this.mediaVolume?.dispose(); this.mediaVolume = undefined;
    this.systemVolumeState = undefined; this.systemVolumeRequest = undefined; this.systemVolumePanelLevel = undefined; this.systemVolumeIssue = false;
  }
  private syncMediaVolume(): void {
    if (!this.systemVolumeSupported) { return; }
    if (!this.volumeScene()) { this.stopMediaVolume(); return; }
    if (this.mediaVolume?.active || this.systemVolumeIssue) { return; }
    this.stopMediaVolume();
    const revision = this.loadRevision; const route = this.route; const client = this.ownerClient;
    const current = (): boolean => this.volumeScene() && revision === this.loadRevision && route === this.route && client === this.ownerClient;
    const volume = new PlaybackVolume(current, {
      state: (value: SystemVolumeState | undefined) => {
        if (volume !== this.mediaVolume || (value && !current())) { return; }
        this.systemVolumeState = value;
        if (value) {
          this.systemVolumeIssue = false; this.volume = systemVolumeFraction(value);
        }
      },
      request: (level: number | undefined) => {
        if (volume === this.mediaVolume && (level === undefined || current())) {
          this.systemVolumeRequest = level;
          // Clearing this native component prop writes zero on API26. Keep its last intent
          // until unmount; hardware observations must not become new write requests either.
          if (level !== undefined) { this.systemVolumePanelLevel = level; }
        }
      },
      error: () => { if (volume === this.mediaVolume && current()) { this.systemVolumeIssue = true; this.showControls(); } }
    });
    this.mediaVolume = volume; volume.initialize();
  }
  private retrySystemVolume(): void {
    if (this.systemVolumeSupported && this.volumeScene()) { this.stopMediaVolume(); this.syncMediaVolume(); }
  }
  private systemVolumeChange(): (value: number, mode: SliderChangeMode) => void {
    const revision = this.loadRevision; const volume = this.mediaVolume;
    return (value: number, mode: SliderChangeMode): void => {
      if (mode !== SliderChangeMode.Begin && this.volumeScene() && revision === this.loadRevision && volume === this.mediaVolume && volume?.changeLevel(value)) { this.systemVolumeIssue = false; }
    };
  }
  // Keep the page's pinch choice while the PiP window shows the full frame.
  private cropVideo(): boolean { return this.zoomed && !this.pipActive; }

  private styledBounds(): StyledSubtitleBounds {
    return this.styledFrame ? styledSubtitleBounds(this.styledFrame, this.surfaceWidth, this.surfaceHeight, this.cropVideo()) ??
      { left: 0, top: 0, width: 0, height: 0 } : { left: 0, top: 0, width: 0, height: 0 };
  }
  private webVttWithControls(): boolean {
    return this.immersive && this.controlsVisible && !this.controlsLocked && this.canShowMainSubtitle() &&
      this.positionedSubtitles.length > 0 && this.positionedSubtitles[0].webvtt !== undefined;
  }
  private webVttMinimumHeight(): number {
    // Leave room for two typical lines without pushing controls out of a short viewport.
    const scale = this.captionStyle.system ? this.captionStyle.scale : this.fontScale;
    return Math.min(this.surfaceHeight * 0.4, 20 * scale * 3);
  }
  private measureWebVttSpace(area: Area): void {
    if (!this.webVttWithControls()) { return; }
    const top = Number.parseFloat(String(area.position.y));
    const height = Number.parseFloat(String(area.height));
    if (!Number.isFinite(top) || top < 0 || !Number.isFinite(height) || height < 0) { return; }
    this.webVttTop = top;
    this.webVttHeight = height;
  }
  private canShowMainSubtitle(): boolean {
    return this.alive && this.visible && this.frameReady && this.state !== 'error' && !this.pipActive &&
      !this.locked && AppLock.permit() && this.ownerClient === AppService.client;
  }
  private windowStateChanged(): void {
    if (this.locked) {
      ++this.playbackVisit; this.invalidateMenus();
      if (this.loadingSubtitle) { this.controller?.revokeSubtitleRead(); }
      this.cancelSourceLookup();
      this.queueRead?.cancel?.();
      this.queueRead = undefined;
      this.clearIntro(); this.clearTrickplay();
      this.cancelGesture(); this.clearHide(); this.controlsVisible = true;
    } else if (this.visible) {
      this.restoreIntro(); this.restoreTrickplay();
      if (this.controlsLocked) { this.showControls(); }
    }
    this.syncWindow();
  }
  private ownsVisiblePlayer(): boolean {
    return this.ownsPlayback() && this.visible && !this.locked && AppLock.permit() && !this.pipActive;
  }
  private setProgressError(failed: boolean): void {
    this.reportMessage = failed ? text('progress_not_saved') : '';
    if (failed && this.state === 'paused' && !this.controlsVisible && this.ownsVisiblePlayer()) {
      this.showControls();
    }
  }
  private hasPlaybackNotice(): boolean {
    return this.busy || !!this.message || this.systemVolumeIssue || this.state === 'error' || !!this.reportMessage;
  }
  private canHideControls(manual: boolean = false): boolean {
    if (!this.ownsVisiblePlayer() || this.options || this.picker || this.sliderPreview >= 0) { return false; }
    // Pause keeps the controls up indefinitely, but a tap can reveal the still frame.
    if (this.state === 'paused') {
      return manual && (this.immersive || this.controlsLocked) && !this.settingsBusy && !this.hasPlaybackNotice();
    }
    if (this.state !== 'playing') { return false; }
    if (this.controlsLocked) { return !this.hasPlaybackNotice(); }
    return this.immersive && (manual || (!this.busy && !this.message && !this.systemVolumeIssue));
  }
  private clearHide(): void {
    ++this.hideRevision;
    if (this.hideTimer >= 0) { clearTimeout(this.hideTimer); this.hideTimer = -1; }
  }
  private showControls(): void {
    this.clearHide();
    this.controlsVisible = true;
    if (!this.canHideControls()) { return; }
    // A queued timeout from the previous overlay must not consume a newer tap.
    const revision = this.hideRevision;
    this.hideTimer = setTimeout(() => {
      if (revision !== this.hideRevision) { return; }
      this.hideTimer = -1;
      if (this.canHideControls()) { this.controlsVisible = false; }
    }, controlsHideDelayMs);
  }
  private singleTap(): void {
    if (!this.ownsVisiblePlayer() || (!this.immersive && !this.controlsLocked) || this.sliderPreview >= 0) { return; }
    if (this.controlsVisible && this.canHideControls(true)) {
      this.clearHide();
      this.controlsVisible = false;
    } else {
      this.showControls();
    }
  }
  private lockClick(unlock: boolean, revision: number): () => void {
    const current = this.menuOwner(revision, this.options);
    return (): void => {
      if (!current() || this.controlsLocked !== unlock || this.picker) { return; }
      if (!this.controlsVisible && (unlock ? !this.hasPlaybackNotice() : this.immersive)) { return; }
      this.lockControls();
    };
  }
  private toggleImmersive(): void { if (this.controlsLocked || this.locked) { return; } this.invalidateMenus(); this.cancelGesture(); this.immersive = !this.immersive; this.options = false; this.syncWindow(); this.showControls(); }
  private lockControls(): void {
    if (!this.ownsVisiblePlayer()) { return; }
    const waitingForSource = this.sourceLookup !== 0 && this.sourceLookup === this.loadRevision;
    this.invalidateMenus();
    this.cancelSourceLookup(); this.cancelGesture(); this.controlsLocked = !this.controlsLocked; this.options = false;
    if (waitingForSource) { this.restoreIntro(); this.restoreTrickplay(); }
    this.syncWindow(); this.system?.refreshAutoPiP(); this.showControls();
  }
  private headerBackClick(revision: number): () => void {
    const current = this.menuOwner(revision, this.options);
    return (): void => {
      if (!current() || this.picker || this.controlsLocked || !this.ownsVisiblePlayer()) { return; }
      if (this.immersive && !this.controlsVisible) { return; }
      this.goBack();
    };
  }
  private goBack(): void { if (!this.handleBack(true)) { router.back(); } }
  private pixelsPerVp(): number {
    try {
      const scale = this.getUIContext().vp2px(1);
      return Number.isFinite(scale) && scale > 0 ? scale : 0;
    } catch (_) { return 0; }
  }
  private panGeometryCurrent(): boolean {
    return this.panWidth === this.surfaceWidth && this.panHeight === this.surfaceHeight && this.panPixelScale === this.pixelsPerVp();
  }
  private measureSurface(width: number, height: number): void {
    if (width !== this.surfaceWidth || height !== this.surfaceHeight) {
      if (this.panX >= 0) { this.cancelGesture(); }
      else { this.clearRipples(); }
    }
    this.surfaceWidth = width; this.surfaceHeight = height;
  }
  private beginPan(x: number, y: number): void {
    this.cancelGesture();
    if (this.canGesture() && this.insideGesture(x, y)) {
      const scale = this.pixelsPerVp(); if (scale <= 0) { return; }
      this.panX = x; this.panY = y; this.panWidth = this.surfaceWidth; this.panHeight = this.surfaceHeight; this.panPixelScale = scale; this.clearHide();
    }
  }
  private updatePan(dx: number, dy: number): void {
    if (!this.canGesture()) { this.cancelGesture(); return; }
    if (this.panX < 0 || !Number.isFinite(dx) || !Number.isFinite(dy)) { return; }
    if (!this.panGeometryCurrent() || !Number.isFinite(this.surfaceHeight) || this.surfaceHeight <= 0) { this.cancelGesture(); return; }
    if (!this.panMode && Math.max(Math.abs(dx), Math.abs(dy)) < 12) { return; }
    const changeX = dx - this.panPreviousX; const changeY = dy - this.panPreviousY;
    const axis = playerPanAxis(changeX * this.panPixelScale, changeY * this.panPixelScale);
    this.panPreviousX = dx; this.panPreviousY = dy;
    if (!axis) { return; }
    if (!this.panMode) {
      const x = this.panX; const y = this.panY;
      if (axis === 'vertical' && this.ui.vertical !== false) {
        const display = playerPanDisplay(x * this.panPixelScale, Math.round(this.surfaceWidth * this.panPixelScale));
        if (!display) { this.cancelGesture(); return; }
        this.panMode = display;
        if (this.panMode === 'volume' && this.systemVolumeSupported && !this.systemVolumeState) { this.cancelGesture(); return; }
        this.displayAnchor = this.panMode === 'brightness' ? this.window?.brightness ?? this.windowBrightness :
          this.systemVolumeState ? systemVolumeFraction(this.systemVolumeState) : this.volume;
        if (!this.displayGesture.begin(this.displayAnchor, this.surfaceHeight,
          this.panMode === 'brightness' ? PlayerOptionRules.minBrightness : 0,
          this.panMode === 'brightness' ? PlayerOptionRules.maxBrightness : 1)) { this.cancelGesture(); return; }
      } else if (axis === 'horizontal' && this.ui.seek && playerPanSeekEligible(dx * this.panPixelScale)) {
        this.beginSeek(x, y);
        if (this.seekAnchor < 0) { return; }
        this.panMode = 'seek'; this.panX = x; this.panY = y; this.panPreviousX = dx; this.panPreviousY = dy;
      }
    }
    if (this.panMode === 'seek' && axis === 'horizontal') { this.previewSeek(dx); }
    else if ((this.panMode === 'brightness' || this.panMode === 'volume') && axis === 'vertical') {
      this.displayOffset += changeY;
      const value = this.displayGesture.update(this.displayOffset);
      if (value !== undefined) {
        if (this.panMode === 'brightness') { this.changeBrightness(value); }
        else { this.changeVolume(value); }
      }
    }
  }
  private endPan(): void {
    if (this.panX >= 0 && !this.panGeometryCurrent()) { this.cancelGesture(); this.showControls(); return; }
    const mode = this.panMode; const value = this.brightnessTarget;
    if (mode === 'seek') { this.endSeek(); return; }
    const indicator = this.displayIndicator;
    this.cancelGesture();
    if (this.canGesture() && (mode === 'brightness' || (mode === 'volume' && indicator === 'volume'))) {
      this.displayIndicator = indicator;
      this.schedulePanDismissal();
      if (mode === 'brightness') { this.changeBrightness(value, true, true); }
    }
    this.showControls();
  }
  private saveDisplay(brightness: boolean, value: number): void {
    if (!this.alive || this.locked || !AppLock.permit() || this.ownerClient !== AppService.client || !AppService.experience) { return; }
    try {
      const options = playerOptions(AppService.experience.snapshot().playerUi);
      if (brightness) { if (!options.rememberBrightness) { return; } options.brightness = value; }
      else { options.dimOpacity = value; }
      AppService.experience.update((state: ExperienceState) => { state.playerUi = options; }); this.ui = options;
    } catch (e) { this.setMessage(text('player_display_save_failed')); this.showControls(); }
  }
  private async changeBrightness(value: number, remember: boolean = false, released: boolean = false): Promise<void> {
    if (!this.alive || !this.visible || this.locked || !AppLock.permit() || this.controlsLocked || this.pipActive || !Number.isFinite(value)) { return; }
    value = Math.max(PlayerOptionRules.minBrightness, Math.min(PlayerOptionRules.maxBrightness, value)); this.brightnessTarget = value; const revision = ++this.brightnessRevision;
    if (!await this.window?.setBrightness(value) || !this.alive || this.locked || this.ownerClient !== AppService.client || revision !== this.brightnessRevision) { return; }
    this.windowBrightness = value;
    if ((this.panMode === 'brightness' || (released && this.panHintTimer !== undefined)) && this.canGesture()) {
      this.displayIndicator = 'brightness';
    }
    if (remember) { this.saveDisplay(true, value); }
  }
  private changeVolume(value: number): void {
    if (!this.alive || !this.visible || this.locked || !AppLock.permit() || this.controlsLocked || this.pipActive || !Number.isFinite(value)) { return; }
    value = Math.max(0, Math.min(1, value));
    if (this.systemVolumeSupported) {
      this.syncMediaVolume();
      if (!this.volumeScene() || !this.mediaVolume?.change(value)) { return; }
      this.systemVolumeIssue = false;
    } else {
      if (!this.controller?.setVolume(value)) { return; }
      this.volume = value;
    }
    // Only state observations update system volume, including late confirmations.
    if (this.panMode === 'volume') { this.displayIndicator = 'volume'; }
  }
  private changeDim(value: number): void { if (!this.locked && !this.controlsLocked && Number.isFinite(value)) { this.dimOpacity = Math.max(PlayerOptionRules.minDimOpacity, Math.min(PlayerOptionRules.maxDimOpacity, value)); this.saveDisplay(false, this.dimOpacity); } }

  // Gestures still use the full video surface. Only the feedback needs to clear the cutout.
  private feedbackWidth(): number {
    const insets = this.controlInsets();
    return this.surfaceWidth - insets.left - insets.right;
  }

  private feedbackHeight(): number {
    const insets = this.controlInsets();
    return this.surfaceHeight - insets.top - insets.bottom;
  }

  private panHintHeight(): number {
    return Math.max(0, Math.min(48, this.feedbackHeight()));
  }

  private panPreviewHeight(): number {
    const room = this.feedbackHeight() - this.panHintHeight() - UiLayout.scrubClockHeightVp -
      2 * UiLayout.scrubClockGapVp - 16;
    return Math.max(0, Math.min(90, this.feedbackWidth() * 9 / 16, room));
  }

  private panHasFrame(): boolean {
    return this.thumbnail !== undefined && this.seekPreview >= 0 && this.panPreviewHeight() > 0;
  }

  private panPreviewTop(): number {
    // Center the target unless the frame and its own timestamp need more room above it.
    const above = this.panHasFrame() ?
      this.panPreviewHeight() + UiLayout.scrubClockHeightVp + 2 * UiLayout.scrubClockGapVp : 0;
    return Math.max(0, (this.feedbackHeight() - this.panHintHeight()) / 2 - above);
  }

  // Match the phone's integer percentage without rounding a near-maximum level up.
  private displayPercent(): number {
    const fraction = this.displayIndicator === 'brightness' ? this.windowBrightness : this.volume;
    return Math.trunc(Math.fround(Math.fround(fraction) * 100));
  }

  private displayLabel(): string {
    if (this.displayIndicator === 'brightness') { return text('player_brightness_value', this.displayPercent()); }
    if (this.systemVolumeSupported) { return text('player_system_volume') + ' ' + this.displayPercent() + '%'; }
    return text('player_volume_value', this.displayPercent());
  }

  build() {
    Column() {
      if (this.systemVolumeSupported && this.systemVolumeState && this.mediaVolume?.active && this.volumeScene()) {
        AVVolumePanel({ volumeLevel: this.systemVolumePanelLevel })
          .width(1).height(1).position({ x: 0, y: 0 }).hitTestBehavior(HitTestMode.None)
      }
      if (this.locked) { PinGate() }
      else {
        Column({ space: 8 }) {
          if (!this.immersive && !this.controlsLocked) { this.playerHeader() }
          Flex({ direction: this.viewportWidth > this.viewportHeight ? FlexDirection.Row : FlexDirection.Column,
            alignItems: ItemAlign.Stretch }) {
          Stack({ alignContent: Alignment.Center }) {
            XComponent({ id: 'playbackSurface', type: XComponentType.SURFACE, controller: this.surface })
              .width(UiLayout.videoFrame(this.surfaceWidth, this.surfaceHeight, this.videoAspect, this.cropVideo()).width)
              .height(UiLayout.videoFrame(this.surfaceWidth, this.surfaceHeight, this.videoAspect, this.cropVideo()).height)
              .onLoad(() => {
                if (!this.alive || this.ownerClient !== AppService.client) { return; }
                this.surfaceId = this.surface.getXComponentSurfaceId(); this.surface.publish();
                if (this.state !== 'error') { this.controller?.openSurface(this.route, this.surfaceId); }
              })
            if (!this.frameReady) { Column() {}.id('playbackFrameCover').width('100%').height('100%').backgroundColor('#000000').hitTestBehavior(HitTestMode.None) }
            this.tapRippleView('back', 0)
            this.tapRippleView('toggle', (this.surfaceWidth - rippleDiameterVp) / 2)
            this.tapRippleView('forward', this.surfaceWidth - rippleDiameterVp)
            if (this.styledFrame && this.canShowMainSubtitle()) {
              Stack({ alignContent: Alignment.TopStart }) {
                Image(this.styledFrame.bitmap).id('playbackAssSubtitle').objectFit(ImageFit.Fill)
                  .width(this.styledBounds().width).height(this.styledBounds().height)
                  .position({ x: this.styledBounds().left, y: this.styledBounds().top })
              }.width('100%').height('100%').clip(true).hitTestBehavior(HitTestMode.None)
            }
            if (this.night && !this.pipActive) { Column() {}.width('100%').height('100%').backgroundColor('#000000').opacity(this.dimOpacity).hitTestBehavior(HitTestMode.None) }
            if (this.subtitle && this.canShowMainSubtitle() && (!this.immersive || !this.controlsVisible || this.controlsLocked)) {
              Column() {
                this.plainSubtitle()
              }.width('100%').height('100%').justifyContent(FlexAlign.End).alignItems(HorizontalAlign.Center)
                .padding({ bottom: 16 }).hitTestBehavior(HitTestMode.None)
            }
            if (this.positionedSubtitles.length && this.canShowMainSubtitle()) {
              Stack({ alignContent: Alignment.TopStart }) {
                ForEach(this.positionedSubtitles, (cue: PositionedSubtitle) => {
                  PositionedCaption({ cue: cue, captionStyle: this.captionStyle,
                    fontSize: 20 * (this.captionStyle.system ? this.captionStyle.scale : 1),
                    canvasWidth: this.surfaceWidth, canvasHeight: this.webVttWithControls() ? this.webVttHeight : this.surfaceHeight,
                    identifier: `playbackPositionedSubtitle-${cue.id}` })
                }, (cue: PositionedSubtitle): string => JSON.stringify(cue))
              }.width('100%').height(this.webVttWithControls() ? this.webVttHeight : '100%')
                .position({ x: 0, y: this.webVttWithControls() ? this.webVttTop : 0 })
                .clip(true).hitTestBehavior(HitTestMode.None)
            }
            Column() {}.id('playerGestureSurface').width('100%').height('100%')
            .onTouch((event: TouchEvent) => this.speedHoldTouch(event))
            .gesture(GestureGroup(GestureMode.Exclusive,
              PinchGesture({ fingers: 2 }).onActionStart((event: GestureEvent) => this.beginPinch(event.scale))
                  .onActionUpdate((event: GestureEvent) => this.pinch(event.scale))
                  .onActionEnd(() => this.cancelGesture()).onActionCancel(() => this.cancelGesture()),
              LongPressGesture({ fingers: 1, duration: speedHoldTriggerMs })
                .onAction((event: GestureEvent) => {
                  const finger = event.fingerList[0];
                  if (!this.holdBlocked && event.fingerList.length === 1 && finger) {
                    this.holdSpeed(finger.localX, finger.localY);
                  }
                })
                .onActionEnd(() => this.releaseSpeedHold()).onActionCancel(() => this.releaseSpeedHold()),
              PanGesture({ fingers: 1, direction: PanDirection.All, distance: 12 })
                .onActionStart((event: GestureEvent) => { const finger = event.fingerList[0]; if (finger) { this.beginPan(finger.localX - event.offsetX, finger.localY - event.offsetY); this.updatePan(event.offsetX, event.offsetY); } })
                .onActionUpdate((event: GestureEvent) => this.updatePan(event.offsetX, event.offsetY)).onActionEnd(() => this.endPan()).onActionCancel(() => this.cancelGesture()),
              TapGesture({ count: 2, fingers: 1 }).onAction((event: GestureEvent) => { const finger = event.fingerList[0]; if (finger) { this.doubleTap(finger.localX, finger.localY); } }),
              TapGesture({ count: 1, fingers: 1 }).onAction(() => this.singleTap())
            ))
            if (this.immersive && !this.controlsVisible && this.canSkipIntro()) {
              Column() { Blank().layoutWeight(1).hitTestBehavior(HitTestMode.None)
                Row() { Blank().layoutWeight(1).hitTestBehavior(HitTestMode.None)
                  BrandButton({ label: $r('app.string.player_skip_intro'), icon: $r('app.media.player_next'), compact: true, onSelect: this.introAction() })
                    .width(this.fontScale > 1.2 || this.controlAreaWidth() < 400 ? '100%' : 220)
                }.width('100%')
              }.width('100%').height('100%')
                .padding({ left: 16 + this.cutout.left, right: 16 + this.cutout.right, bottom: 16 + this.cutout.bottom, top: 16 + this.cutout.top })
                .hitTestBehavior(HitTestMode.Transparent)
            }
            if (this.controlsLocked) {
              if (this.ownsVisiblePlayer() && (this.controlsVisible || this.hasPlaybackNotice())) { this.lockedOverlay() }
            } else if (this.immersive && this.controlsVisible && !this.pipActive) {
              Flex({ direction: FlexDirection.Column, alignItems: ItemAlign.Center }) {
                Column() { this.playerHeader() }.width('100%').flexShrink(0)
                  .onAreaChange((_old: Area, area: Area) => {
                    const height = Number.parseFloat(String(area.height));
                    if (Number.isFinite(height) && height >= 0) { this.immersiveHeaderHeight = height; }
                  })
                if (this.webVttWithControls()) {
                  // Measure the actual gap. Keep the subtitle layer below gestures and outside the scroll view.
                  Column() {}.id('playerWebVttSpace').width('100%').height(this.webVttMinimumHeight())
                    .flexGrow(1).flexShrink(0).hitTestBehavior(HitTestMode.None)
                    .onAreaChange((_old: Area, area: Area) => this.measureWebVttSpace(area))
                } else {
                  Blank().flexGrow(1).flexShrink(1).hitTestBehavior(HitTestMode.None)
                }
                if (this.subtitle && this.canShowMainSubtitle()) {
                  Column() { this.plainSubtitle() }.width('100%').alignItems(HorizontalAlign.Center)
                    .padding({ bottom: 8 }).flexShrink(0).hitTestBehavior(HitTestMode.None)
                }
                this.playbackControls()
              }.width('100%').height('100%').padding(this.cutout).hitTestBehavior(HitTestMode.Transparent)
            }
            if (this.heldSpeed > 0 && this.canGesture() && this.feedbackHeight() >= 40 && this.feedbackWidth() >= 96) {
              this.speedHoldIndicator()
            }
            if (this.displayIndicator && this.canGesture() && this.feedbackHeight() >= 80 && this.feedbackWidth() >= 96) {
              this.displayMeter()
            }
            if (this.gestureHint && this.canGesture() && this.heldSpeed === 0 && this.sliderPreview < 0) {
              Column({ space: UiLayout.scrubClockGapVp }) {
                if (this.panHasFrame()) { this.previewContent(false) }
                Text(this.gestureHint).id('playerPanTarget').width('100%').height(this.panHintHeight())
                  .fontSize(20).minFontSize(12).maxFontSize(22).maxLines(2).textAlign(TextAlign.Center)
                  .fontColor('#FFFFFF').hitTestBehavior(HitTestMode.None)
                  .accessibilityText(this.seekPreview >= 0 ? text('gesture_seek_preview', playerPanTimestamp(this.seekPreview)) : this.gestureHint)
              }.id('playerPanOverlay').width('100%').height('100%')
                .justifyContent(FlexAlign.Start).alignItems(HorizontalAlign.Center)
                .padding({ left: this.controlInsets().left, right: this.controlInsets().right,
                  top: this.controlInsets().top + this.panPreviewTop(), bottom: this.controlInsets().bottom })
                .backgroundColor('#CC000000').borderRadius(10).hitTestBehavior(HitTestMode.None)
            }
          }.layoutWeight(1).backgroundColor('#000000')
            .clip(true)
            .margin({ right: !this.controlsLocked && !this.immersive && this.viewportWidth > this.viewportHeight ? 12 : 0,
              bottom: this.controlsLocked || this.immersive || this.viewportWidth > this.viewportHeight ? 0 : 8 })
            .onAreaChange((_old: Area, area: Area) => this.measureSurface(Number.parseFloat(String(area.width)), Number.parseFloat(String(area.height))))
          if (!this.immersive && !this.controlsLocked) { this.playbackControls() }
          }.width('100%').layoutWeight(1)
        }.width('100%').height('100%').backgroundColor((this.amoled ? this.palette.amoledBackground : this.palette.background))
          .hitTestBehavior(this.picker ? HitTestMode.None : HitTestMode.Default)
          .accessibilityLevel(this.picker ? 'no-hide-descendants' : 'auto')
        if (this.thumbnail && this.sliderPreview >= 0 && this.canScrub() && !this.picker) {
          Column({ space: UiLayout.scrubClockGapVp }) {
            this.previewContent(true)
          }.id('playerScrubFrame').width(this.scrubBounds().width)
            .position({ x: this.scrubBounds().x, y: this.scrubBounds().y }).hitTestBehavior(HitTestMode.None)
        }
        if (this.picker && !this.controlsLocked && !this.pipActive) { this.playbackPicker(this.picker) }
      }
    }.width('100%').height('100%').onAreaChange((_old: Area, area: Area) => {
      this.viewportWidth = Number.parseFloat(String(area.width)); this.viewportHeight = Number.parseFloat(String(area.height));
      this.pageLeft = Number.parseFloat(String(area.globalPosition.x));
      this.pageTop = Number.parseFloat(String(area.globalPosition.y));
      this.window?.refreshCutout();
    })
  }

  @Builder
  private previewContent(followSlider: boolean) {
    if (this.thumbnail) {
      Image(this.thumbnail)
        .width(followSlider ? this.scrubBounds().width : this.panPreviewHeight() * 16 / 9)
        .height(followSlider ? this.scrubBounds().height : this.panPreviewHeight())
        .objectFit(ImageFit.Contain).borderRadius(8).accessibilityText($r('app.string.player_trickplay_frame'))
        .onComplete(() => this.preview.rendered()).onError(() => this.preview.hide())
      Text(this.clock(this.thumbnailTime)).fontSize(12).maxFontScale(1.5).maxLines(1)
        .fontColor('#FFFFFF').backgroundColor('#BB0D1924').padding({ left: 4, right: 4 })
        .height(UiLayout.scrubClockHeightVp)
    }
  }

  private speedHoldTop(): number {
    const header = this.immersive && this.controlsVisible ? this.immersiveHeaderHeight : 0;
    return this.controlInsets().top + Math.min(header + 16, Math.max(0, this.feedbackHeight() - 64));
  }

  @Builder
  private speedHoldIndicator() {
    Column() {
      Row({ space: 12 }) {
        Text(`${this.speed}×`).fontColor('#FFFFFF').fontSize(20).maxFontScale(1.5).maxLines(1)
        Image($r('app.media.player_speed')).width(24).height(24).accessibilityLevel('no')
      }.id('playerSpeedHold').height(Math.min(64, this.feedbackHeight()))
        .padding({ left: 16, right: 16 }).backgroundColor('#DD0D1924').borderRadius(12)
        .accessibilityGroup(true).accessibilityText(this.gestureHint)
    }.id('playerSpeedHoldLayer').width('100%').height('100%').alignItems(HorizontalAlign.Center)
      .padding({ left: this.controlInsets().left, top: this.speedHoldTop(),
        right: this.controlInsets().right, bottom: this.controlInsets().bottom })
      .hitTestBehavior(HitTestMode.None)
  }

  @Builder
  private displayMeter() {
    // Keep the indicator opposite the active finger. Short surfaces keep the value and icon.
    Row() {
      if (this.displayIndicator === 'brightness') { Blank().layoutWeight(1) }
      Column() {
        Text(this.displayPercent() + '%').width('100%').height(24).textAlign(TextAlign.Center)
          .fontSize(16).maxFontSize(18).minFontSize(12).maxLines(1).fontColor('#FFFFFF')
        if (this.feedbackHeight() >= 128) {
          Stack({ alignContent: Alignment.Bottom }) {
            Column() {}.id('playerDisplayFill').width('100%').height(this.displayPercent() + '%').backgroundColor('#8DE8D2')
          }.width(8).height(Math.min(125, this.feedbackHeight() - 104)).borderRadius(4).clip(true)
            .backgroundColor('#55FFFFFF').margin({ top: 8, bottom: 8 })
        }
        Image(this.displayIndicator === 'brightness' ? $r('app.media.player_brightness') : $r('app.media.player_audio'))
          .width(24).height(24).objectFit(ImageFit.Contain)
      }.id('playerDisplayIndicator').width(64).padding({ top: 8, bottom: 8, left: 4, right: 4 })
        .backgroundColor('#DD0D1924').borderRadius(12).accessibilityGroup(true).accessibilityText(this.displayLabel())
      if (this.displayIndicator === 'volume') { Blank().layoutWeight(1) }
    }.id('playerDisplayOverlay').width('100%')
      .padding({ left: 16 + this.controlInsets().left, right: 16 + this.controlInsets().right,
        top: this.controlInsets().top, bottom: this.controlInsets().bottom })
      .hitTestBehavior(HitTestMode.None)
  }

  @Builder
  private tapRippleView(action: PlayerDoubleTapAction, left: number) {
    if (this.rippleFor(action).attempt > 0 && !this.pipActive && !this.controlsLocked) {
      Column() {}.id('playbackTapRipple-' + action)
        .width(rippleDiameterVp).height(rippleDiameterVp).borderRadius(rippleDiameterVp / 2)
        .backgroundColor('#22FFFFFF').opacity(this.rippleFor(action).opacity)
        .scale({ x: this.rippleFor(action).scale, y: this.rippleFor(action).scale })
        .position({ x: left, y: (this.surfaceHeight - rippleDiameterVp) / 2 })
        .accessibilityLevel('no').hitTestBehavior(HitTestMode.None)
    }
  }

  @Builder
  private plainSubtitle() {
    Column() {
      if (this.subtitleRuns.length || needsCaptionRaster(this.captionStyle)) {
        RichCaption({ runs: this.subtitleRuns.length ? this.subtitleRuns : [new SubtitleRun(this.subtitle)],
          paragraphs: this.subtitleParagraphs, captionStyle: this.captionStyle, fontSize: 20 * (this.captionStyle.system ? this.captionStyle.scale : 1),
          identifier: 'playbackTextSubtitle', revision: this.subtitleRevision }).width('100%')
      } else {
      Text(this.subtitle).id('playbackTextSubtitle')
        .fontSize(this.captionStyle.system ? `${20 * this.captionStyle.scale}vp` : 20).fontColor(this.captionStyle.foreground).textAlign(TextAlign.Center)
        .fontFamily(this.captionStyle.family).textShadow(captionShadows(this.captionStyle.edge, this.getUIContext()))
        .backgroundColor(this.captionStyle.background).padding(8).width('100%')
      }
    }.width('94%').padding(4).backgroundColor(this.captionStyle.window).hitTestBehavior(HitTestMode.None)
  }

  @Builder
  private quickButton(kind: QuickAction, icon: Resource, label: Resource) {
    Button({ type: ButtonType.Normal }) {
      Image(icon).colorFilter(this.palette.filter(kind === 'night' && this.night ? this.palette.onAction : this.palette.accent))
        .width(24).height(24).accessibilityLevel('no')
    }.id('playerQuick-' + kind).width(44).height(44).padding(0).borderRadius(14)
      .backgroundColor(kind === 'night' && this.night ? this.palette.action :
        (this.amoled ? this.palette.amoledBackground : this.palette.surface))
      .accessibilityText(kind === 'night' && this.night ? $r('app.string.player_selected_choice', text('player_night_mode')) : label)
      .enabled(this.quickAvailable(kind)).onClick(this.quickClick(kind, this.menuRevision))
  }

  @Builder
  private quickButtons() {
    Row({ space: 8 }) {
      this.quickButton('night', $r('app.media.player_brightness'), $r('app.string.player_night_mode'))
      if (this.pipSupported) {
        this.quickButton('pip', $r('app.media.player_pip'), $r('app.string.pip_enter'))
      }
      this.quickButton('speed', $r('app.media.player_speed'), $r('app.string.player_playback_speed'))
      this.quickButton('audio', $r('app.media.player_audio'), $r('app.string.audio_track'))
      this.quickButton('subtitle', $r('app.media.player_subtitle'), $r('app.string.subtitle_track'))
    }
  }

  @Builder
  private playbackPicker(menu: PlaybackPicker) {
    Stack() {
      Column() {}.width('100%').height('100%').backgroundColor('#90000000').id('playerPickerShade')
        .accessibilityLevel('no').onClick(menu.close)
      Column({ space: 8 }) {
        Text(menu.kind === 'speed' ? $r('app.string.player_playback_speed') :
          menu.kind === 'audio' ? $r('app.string.audio_track') : $r('app.string.subtitle_track'))
          .fontSize(18).fontWeight(FontWeight.Medium).fontColor(this.palette.foreground)
          .width('100%').maxLines(2).textOverflow({ overflow: TextOverflow.Ellipsis })
        // Position once on open. Variable-height labels and duplicate names rule out pixel or text lookup.
        List({ space: 4, initialIndex: Math.max(0, menu.selected) }) {
          if (menu.kind === 'audio' && menu.values.length === 1) {
            ListItem() {
              Text($r('app.string.no_audio_tracks')).fontColor(this.palette.muted).fontSize(14).width('100%')
            }
          }
          ForEach(menu.values, (value: string, index: number) => {
            ListItem() {
              Button({ type: ButtonType.Normal }) {
                Row({ space: 8 }) {
                  Text(value).fontSize(16).fontColor(this.palette.foreground).layoutWeight(1).wordBreak(WordBreak.BREAK_ALL)
                  if (menu.checked(index)) {
                    Image($r('app.media.nav_check_active')).width(22).height(22).colorFilter(this.palette.filter(this.palette.accent))
                      .accessibilityLevel('no')
                  }
                }.width('100%')
              }.id('playerChoice-' + index).width('100%').constraintSize({ minHeight: 48 }).padding(12).borderRadius(12)
                .backgroundColor(menu.checked(index) ? this.palette.selected :
                  (this.amoled ? this.palette.amoledBackground : this.palette.surface))
                .accessibilityText(menu.checked(index) ? text('player_selected_choice', value) : value)
                .onClick(() => menu.select(index))
            }.width('100%')
          }, (_value: string, index: number) => index.toString())
        }.width('100%').layoutWeight(1)
        Button($r('app.string.cancel')).id('playerPickerCancel').width('100%').constraintSize({ minHeight: 44 })
          .fontSize(16).fontColor(this.palette.accent).backgroundColor(Color.Transparent)
          .accessibilityText($r('app.string.cancel')).onClick(menu.close)
      }.id('playerPicker').width('92%').constraintSize({ maxWidth: 440 })
        .height(Math.min(this.viewportHeight * 0.92, 120 + Math.max(menu.values.length, 2) * 56 * this.fontScale))
        .padding(16).borderRadius(20).backgroundColor(this.amoled ? this.palette.amoledBackground : this.palette.raised)
    }.width('100%').height('100%').position({ x: 0, y: 0 })
  }

  @Builder
  private playbackNotices() {
    if (this.busy) { BrandState({ label: $r('app.string.playback_loading'), loading: true }) }
    if (this.message) { Text(this.message).fontColor(this.palette.danger).fontSize(12).width('100%') }
    if (this.systemVolumeIssue) { Text($r('app.string.volume_failed')).fontColor(this.palette.danger).fontSize(12).width('100%') }
    if (this.state === 'error') { Text($r('app.string.player_failure_hint')).fontColor(this.palette.muted).fontSize(12).width('100%') }
    if (this.reportMessage) { Text(this.reportMessage).fontColor(this.palette.danger).fontSize(12).width('100%') }
  }

  @Builder
  private lockedOverlay() {
    if (this.hasPlaybackNotice()) {
      Scroll() {
        Column({ space: 8 }) { this.playbackNotices() }.width('100%').padding(12)
      }.width(Math.max(1, this.surfaceWidth - 92 - this.controlInsets().left - this.controlInsets().right))
        .constraintSize({ maxHeight: Math.max(44, this.surfaceHeight - 24 - this.controlInsets().top - this.controlInsets().bottom) })
        .backgroundColor(this.palette.background).borderRadius(14)
        .position({ x: 12 + this.controlInsets().left, y: 12 + this.controlInsets().top })
    }
    Button({ type: ButtonType.Normal }) {
      Image($r('app.media.menu_unlock')).colorFilter(this.palette.filter(this.palette.onAction))
        .width(24).height(24).accessibilityLevel('no')
    }.id('playerUnlock').width(56).height(56).padding(0).borderRadius(16).backgroundColor(this.palette.action)
      .position({ x: Math.max(0, this.surfaceWidth - 68 - this.controlInsets().right), y: 12 + this.controlInsets().top })
      .accessibilityText($r('app.string.controls_unlock')).accessibilityDescription($r('app.string.player_locked_hint'))
      .onClick(this.lockClick(true, this.menuRevision))
  }

  @Builder
  private playerHeader() {
    Column({ space: 6 }) {
      Row({ space: 12 }) {
        Button({ type: ButtonType.Normal }) {
          Image($r('app.media.menu_back')).matchTextDirection(true).colorFilter(this.palette.filter(this.palette.dynamic ? this.palette.accent : undefined)).width(24).height(24).accessibilityLevel('no')
        }.width(44).height(44).padding(0).borderRadius(14).backgroundColor((this.amoled ? this.palette.amoledBackground : this.palette.surface))
          .enabled(!this.controlsLocked && !this.pipActive).accessibilityText($r('app.string.back'))
          .onClick(this.headerBackClick(this.menuRevision))
        Text(episodeTitle(this.route.item, text)).fontColor(this.palette.foreground).fontSize(18).fontWeight(FontWeight.Medium)
          .maxLines(this.route.item.Type === 'Episode' ? 2 : 1).textOverflow({ overflow: TextOverflow.Ellipsis }).layoutWeight(1)
        if (this.inlineQuickButtons() && this.transportReady() && !this.controlsLocked && !this.pipActive) {
          this.quickButtons()
        }
        Button({ type: ButtonType.Normal }) {
          Image($r('app.media.menu_lock')).colorFilter(this.palette.filter(this.palette.dynamic ? this.palette.accent : undefined))
            .width(24).height(24).accessibilityLevel('no')
        }.id('playerLock').width(44).height(44).padding(0).borderRadius(14)
          .backgroundColor(this.amoled ? this.palette.amoledBackground : this.palette.surface)
          .accessibilityText($r('app.string.controls_lock')).onClick(this.lockClick(false, this.menuRevision))
        Button({ type: ButtonType.Normal }) {
          Image(this.immersive ? $r('app.media.player_exit_fullscreen') : $r('app.media.player_fullscreen')).colorFilter(this.palette.filter(this.palette.dynamic ? this.palette.accent : undefined)).width(24).height(24).accessibilityLevel('no')
        }.width(44).height(44).padding(0).borderRadius(14).backgroundColor((this.amoled ? this.palette.amoledBackground : this.palette.surface)).enabled(!this.controlsLocked)
          .accessibilityText(this.immersive ? $r('app.string.player_exit_fullscreen') : $r('app.string.player_fullscreen')).onClick(() => this.toggleImmersive())
      }.width('100%')
      if (!this.inlineQuickButtons() && this.transportReady() && !this.controlsLocked && !this.pipActive) {
        this.quickButtons()
      }
    }.padding(12).width('100%').backgroundColor(this.immersive ? '#B30D1924' : (this.amoled ? this.palette.amoledBackground : this.palette.background))
  }

  @Builder
  private transportButton(action: TransportAction, icon: Resource, label: Resource) {
    Button({ type: ButtonType.Normal }) {
      if (action === 'back' || action === 'forward') {
        Stack({ alignContent: Alignment.Center }) {
          Image(icon).width(36).height(36).colorFilter(this.palette.filter(this.palette.accent)).accessibilityLevel('no')
          Text(this.stepSeconds(action).toString()).width(24).height(18).margin({ top: 4 })
            .fontSize(12).maxFontSize(13).minFontSize(10).maxLines(1).textAlign(TextAlign.Center)
            .fontWeight(FontWeight.Medium).fontColor(this.palette.foreground).accessibilityLevel('no')
        }.width(44).height(44).hitTestBehavior(HitTestMode.None)
      } else {
        Image(icon).width(24).height(24).accessibilityLevel('no')
          .colorFilter(this.palette.filter(action === 'toggle' ? this.palette.onAction : this.palette.accent))
      }
    }.id('playerTransport-' + action).width(action === 'toggle' ? 52 : 44).height(action === 'toggle' ? 52 : 44)
      .padding(0).borderRadius(26)
      .backgroundColor(action === 'toggle' ? this.palette.action : action === 'options' ?
        (this.amoled ? this.palette.amoledBackground : this.palette.surface) : Color.Transparent)
      .accessibilityText(label).enabled(this.transportEnabled(action))
      .onClick(this.transportClick(action, this.menuRevision))
  }

  @Builder
  private transportBar() {
    Flex({ wrap: FlexWrap.Wrap, alignItems: ItemAlign.Center, justifyContent: FlexAlign.SpaceBetween }) {
      // Balance the settings button when there is room for a full row.
      if (this.controlWidth >= (this.route.item.Type === 'Episode' ? 364 : 276)) {
        Blank().width(44).height(1).hitTestBehavior(HitTestMode.None)
      }
      if (this.route.item.Type === 'Episode') {
        this.transportButton('previous', $r('app.media.player_previous'), $r('app.string.previous_episode'))
      }
      this.transportButton('back', $r('app.media.player_rewind'), $r('app.string.player_rewind_step', this.stepSeconds('back')))
      // Recreate the action when playback changes. Builder arguments are captured by value.
      if (this.state === 'playing') {
        this.transportButton('toggle', $r('app.media.player_pause'), $r('app.string.pause'))
      } else {
        this.transportButton('toggle', $r('app.media.detail_play'), $r('app.string.play'))
      }
      this.transportButton('forward', $r('app.media.player_forward'), $r('app.string.player_forward_step', this.stepSeconds('forward')))
      if (this.route.item.Type === 'Episode') {
        this.transportButton('next', $r('app.media.player_next'), $r('app.string.next_episode'))
      }
      this.transportButton('options', $r('app.media.menu_settings'), $r('app.string.playback_options'))
    }.id('playerTransport').direction(Direction.Ltr).width('100%').constraintSize({ maxWidth: 480 })
  }

  private prioritizePlaybackNotice(): boolean {
    return this.immersive && !this.options &&
      (this.selectionIssue !== undefined || (this.state === 'paused' && this.hasPlaybackNotice()));
  }

  @Builder
  private playbackControls() {
    Scroll() {
      Column({ space: 12 }) {
        if (this.prioritizePlaybackNotice()) { this.playbackNotices() }
        if (this.canSkipIntro()) { BrandButton({ label: $r('app.string.player_skip_intro'), icon: $r('app.media.player_next'), onSelect: this.introAction() }) }
        Column({ space: 12 }) {
          if (this.state !== 'error') {
            Row({ space: 8 }) {
              Text(this.clock(this.sliderPreview >= 0 ? this.sliderPreview : this.playbackPosition)).fontColor(this.palette.muted).fontSize(12).flexShrink(0)
              ForEach([this.sliderGeneration], (generation: number) => {
                Slider({ value: this.sliderPreview >= 0 ? this.sliderPreview : this.playbackPosition, min: 0, max: Math.max(1, this.duration), step: seekSliderStepMs })
                  // Fixed Media3 DefaultTimeBar keeps media time increasing left-to-right in RTL too.
                  .direction(Direction.Ltr).layoutWeight(1).selectedColor(this.palette.accent).trackColor((this.amoled ? this.palette.amoledBackground : this.palette.surface))
                  .blockColor(this.palette.accent).enabled(!this.busy && this.duration > 0)
                  .accessibilityText($r('app.string.player_seek'))
                  .onAreaChange((_old: Area, area: Area) => this.measureSeekBar(area))
                  .onTouch(this.sliderTouch(this.menuRevision, this.options))
                  .onChange(this.sliderAction(this.menuRevision, this.options))
              }, (generation: number) => generation.toString())
              Text(this.clock(this.duration)).fontColor(this.palette.muted).fontSize(12).flexShrink(0)
            }.width('100%')
          }
          if (this.transportReady()) {
            this.transportBar()
          } else {
            Flex({ wrap: FlexWrap.Wrap, justifyContent: FlexAlign.SpaceBetween }) {
              Column() {
                BrandButton({ label: this.state === 'error' ? $r('app.string.player_retry') : this.state === 'playing' ? $r('app.string.pause') : $r('app.string.play'),
                  icon: this.state === 'playing' ? $r('app.media.player_pause') : $r('app.media.detail_play'), primary: true,
                  available: this.state === 'error' ? this.canRetry() : !this.busy && ['prepared', 'playing', 'paused', 'completed', 'released'].includes(this.state),
                  onSelect: () => { this.toggle(); } })
              }.width(this.controlWidth >= 360 && this.fontScale < 1.5 ? '48%' : '100%').margin({ bottom: 8 })
              Column() {
                BrandButton({ label: $r('app.string.playback_options'), icon: $r('app.media.menu_settings'), primary: this.options,
                    onSelect: () => this.toggleOptions() })
              }.width(this.controlWidth >= 360 && this.fontScale < 1.5 ? '48%' : '100%').margin({ bottom: 8 })
            }.width('100%')
          }
        }.width('100%').padding(12).borderRadius(20).backgroundColor((this.amoled ? this.palette.amoledBackground : this.palette.raised))
        if (this.options) {
          this.displayOptions()
          this.systemOptions()
          this.mediaOptions()
          this.languageOptions()
          this.queueOptions()
        }
        if (!this.prioritizePlaybackNotice()) { this.playbackNotices() }
        Text(this.route.offline ? $r('app.string.offline_playback') : $r('app.string.direct_play_hint'))
          .fontColor(this.palette.muted).fontSize(12).width('100%')
      }.padding({ left: 12, right: 12, bottom: 12 }).width('100%').alignItems(HorizontalAlign.Start)
    }.width(this.immersive ? '100%' : this.viewportWidth > this.viewportHeight ? Math.min(320, this.viewportWidth * 0.45) : '100%')
      .height(this.immersive ? Math.min(this.viewportHeight * 0.68, this.options ? this.viewportHeight * 0.68 : UiLayout.playerControls(this.viewportHeight, this.fontScale, false)) : this.viewportWidth > this.viewportHeight ? '100%' : UiLayout.playerControls(this.viewportHeight, this.fontScale, this.options && !this.controlsLocked))
      .constraintSize({ minHeight: 44 }).flexShrink(this.immersive ? 1 : 0)
      .align(Alignment.TopStart).onTouch(() => this.showControls()).onAreaChange((_old: Area, area: Area) => { this.controlWidth = Number.parseFloat(String(area.width)); })
  }

  @Builder
  systemOptions() {
    Column({ space: 12 }) {
      BrandHeading({ label: $r('app.string.player_system_group'), icon: $r('app.media.player_background') })
      if (this.backendKnown) {
        Text($r('app.string.mpv_backend_actual', this.backendHardware === 'no' ? text('mpv_hardware_software') : this.backendHardware || text('mpv_backend_unknown'),
          this.backendVideo || text('mpv_backend_unknown'), this.backendAudio || text('mpv_backend_unknown')))
          .id('mpvActualBackend').fontSize(12).fontColor(this.palette.muted).width('100%')
      }
      BrandButton({ label: this.pipActive ? $r('app.string.pip_exit') : $r('app.string.pip_enter'),
        icon: this.pipActive ? $r('app.media.player_pip_exit') : $r('app.media.player_pip'), primary: this.pipActive,
        available: this.pipActionAvailable(),
        onSelect: () => { if (this.pipActive) { this.system?.stopPiP(); } else { this.enterPiP(); } } })
      if (!this.pipSupported) { Text($r('app.string.pip_unavailable')).fontColor(this.palette.muted).fontSize(12) }
      Row({ space: 12 }) {
        Text($r('app.string.background_playback')).fontColor(this.palette.foreground).fontSize(14).layoutWeight(1)
        Toggle({ type: ToggleType.Switch, isOn: this.backgroundEnabled }).enabled(this.systemReady)
          .selectedColor(this.palette.action).switchPointColor(this.palette.accent)
          .accessibilityText($r('app.string.background_playback')).onChange((value: boolean) => { this.system?.setBackground(value); })
      }.width('100%')
      Text($r('app.string.background_playback_hint')).fontColor(this.palette.muted).fontSize(12).width('100%')
    }.padding(16).width('100%').borderRadius(20).backgroundColor((this.amoled ? this.palette.amoledBackground : this.palette.raised)).alignItems(HorizontalAlign.Start)
  }

  @Builder
  mediaOptions() {
    Column({ space: 12 }) {
      BrandHeading({ label: $r('app.string.player_media_group'), icon: $r('app.media.nav_library_active') })
      Row({ space: 12 }) {
        Text($r('app.string.player_intro_skipper')).fontColor(this.palette.foreground).fontSize(14).layoutWeight(1)
        Checkbox().select(this.introEnabled).enabled(!this.busy && !this.settingsBusy).selectedColor(this.palette.action)
          .accessibilityText($r('app.string.player_intro_skipper')).onChange((enabled: boolean) => this.changeIntro(enabled))
      }.width('100%')
      Text($r('app.string.player_intro_hint')).fontColor(this.palette.muted).fontSize(12).width('100%')
      Row({ space: 8 }) {
        Text($r('app.string.player_trickplay')).fontColor(this.palette.foreground).fontSize(14).layoutWeight(1)
        Checkbox().select(this.trickplayEnabled).selectedColor(this.palette.action)
          .accessibilityText($r('app.string.player_trickplay')).onChange((enabled: boolean) => this.changeTrickplay(enabled))
      }.width('100%')
      Text($r('app.string.player_trickplay_hint')).fontColor(this.palette.muted).fontSize(12).width('100%')
      if (this.hasSourceChoices()) {
        PlayerChoice({ label: $r('app.string.media_source'), icon: $r('app.media.nav_library_active'),
          choices: this.sourceOptions(), selected: this.sourceIndex(),
          available: !this.busy && !this.settingsBusy, revision: this.menuRevision,
          bindSelection: (revision: number) => this.sourceMenu(revision) })
      }
      if (this.audio.length) {
        PlayerChoice({ label: $r('app.string.audio_track'), icon: $r('app.media.player_audio'),
            choices: this.trackLabels(true).map((label: string): SelectOption => ({ value: label })),
            selected: this.trackIndex(true),
            detail: this.audio.find((track: TrackChoice) => track.key === this.audioKey)?.label ?? '',
            available: !this.busy && !this.settingsBusy, revision: this.menuRevision,
            bindSelection: (revision: number) => this.trackMenu(revision, true) })
      } else {
        BrandHeading({ label: $r('app.string.audio_track'), icon: $r('app.media.player_audio') })
        BrandState({ label: $r('app.string.no_audio_tracks'), icon: $r('app.media.player_audio') })
      }
      PlayerChoice({ label: $r('app.string.subtitle_track'), icon: $r('app.media.player_subtitle'),
        choices: this.trackLabels(false).map((label: string): SelectOption => ({ value: label })),
        selected: this.trackIndex(false),
        detail: this.subtitles.find((track: TrackChoice) => track.key === this.subtitleKey)?.label ?? '',
        available: !this.busy && !this.settingsBusy && !this.applyingSubtitle, revision: this.menuRevision,
        bindSelection: (revision: number) => this.trackMenu(revision, false) })
      if (this.loadingSubtitle) { BrandState({ label: $r('app.string.loading'), loading: true }) }
      Text($r('app.string.subtitle_format_hint')).fontColor(this.palette.muted).fontSize(12).width('100%')
    }.padding(16).width('100%').borderRadius(20).backgroundColor((this.amoled ? this.palette.amoledBackground : this.palette.raised)).alignItems(HorizontalAlign.Start)
  }

  @Builder
  languageOptions() {
    Column({ space: 12 }) {
      BrandHeading({ label: $r('app.string.playback_language_preferences'), icon: $r('app.media.menu_settings') })
      PlaybackLanguageFields({ audio: this.audioLanguage, subtitle: this.subtitleLanguage, subtitlesOff: this.subtitlesOff,
        available: !this.settingsBusy && !this.busy,
        onAudio: (value: string) => { this.audioLanguage = value; },
        onSubtitle: (value: string) => { this.subtitleLanguage = value; },
        onOff: (value: boolean) => { this.subtitlesOff = value; } })
      Flex({ wrap: FlexWrap.Wrap, justifyContent: FlexAlign.SpaceBetween }) {
        Column() {
          BrandButton({ label: $r('app.string.save_playback_preferences'), icon: $r('app.media.menu_save'), primary: true,
            available: !this.settingsBusy && !this.busy && !this.applyingSubtitle, onSelect: () => { this.savePreferences(); } })
        }.width(this.controlWidth >= 480 && this.fontScale < 1.5 ? '48%' : '100%').margin({ bottom: 8 })
        Column() {
          BrandButton({ label: $r('app.string.reset_playback_preferences'), icon: $r('app.media.menu_reset'),
            available: !this.settingsBusy && !this.busy && !this.applyingSubtitle, onSelect: () => { this.savePreferences(true); } })
        }.width(this.controlWidth >= 480 && this.fontScale < 1.5 ? '48%' : '100%').margin({ bottom: 8 })
      }.width('100%')
      Text($r('app.string.playback_preferences_hint')).fontColor(this.palette.muted).fontSize(12).width('100%')
      if (this.settingsBusy) { BrandState({ label: $r('app.string.loading'), loading: true }) }
      if (this.settingsMessage) { Text(this.settingsMessage).fontColor(this.palette.warm).fontSize(12).width('100%') }
    }.padding(16).width('100%').borderRadius(20).backgroundColor((this.amoled ? this.palette.amoledBackground : this.palette.raised)).alignItems(HorizontalAlign.Start)
  }

  @Builder
  private displayOptions() {
    Column({ space: 12 }) {
      BrandHeading({ label: $r('app.string.player_display_group'), icon: $r('app.media.menu_settings') })
      Text($r('app.string.player_brightness_value', Math.round(this.windowBrightness * 100))).fontColor(this.palette.foreground).fontSize(14).width('100%')
      Slider({ value: this.windowBrightness * 100, min: PlayerOptionRules.minBrightness * 100, max: PlayerOptionRules.maxBrightness * 100, step: 1 }).width('100%').selectedColor(this.palette.accent)
        .accessibilityText($r('app.string.player_window_brightness')).onChange((value: number, mode: SliderChangeMode) => { this.changeBrightness(value / 100, mode === SliderChangeMode.End || mode === SliderChangeMode.Click); })
      if (this.systemVolumeSupported) {
        Text($r('app.string.player_system_volume')).fontColor(this.palette.foreground).fontSize(14).width('100%')
        if (this.systemVolumeState) {
          Text($r('app.string.player_volume_value', Math.round(this.volume * 100))).fontColor(this.palette.foreground).fontSize(14).width('100%')
          Slider({ value: this.systemVolumeState.level, min: this.systemVolumeState.minimum, max: this.systemVolumeState.maximum, step: 1 })
            .width('100%').selectedColor(this.palette.accent).enabled(this.volumeScene() && this.mediaVolume?.ready === true)
            .accessibilityText($r('app.string.player_system_volume')).onChange(this.systemVolumeChange())
        } else if (this.systemVolumeIssue) {
          BrandButton({ label: $r('app.string.player_retry'), icon: $r('app.media.detail_play'), available: this.volumeScene(), onSelect: () => this.retrySystemVolume() })
        } else { Text($r('app.string.loading')).fontColor(this.palette.muted).fontSize(12).width('100%') }
        Text($r('app.string.player_system_volume_hint')).fontColor(this.palette.muted).fontSize(12).width('100%')
      } else {
        Text($r('app.string.player_volume_value', Math.round(this.volume * 100))).fontColor(this.palette.foreground).fontSize(14).width('100%')
        Slider({ value: this.volume * 100, min: 0, max: 100, step: 1 }).width('100%').selectedColor(this.palette.accent)
          .accessibilityText($r('app.string.player_relative_volume')).onChange((value: number) => this.changeVolume(value / 100))
        Text($r('app.string.player_relative_volume_hint')).fontColor(this.palette.muted).fontSize(12).width('100%')
      }
      Row({ space: 12 }) {
        Text($r('app.string.player_night_mode')).fontColor(this.palette.foreground).fontSize(14).layoutWeight(1)
        Toggle({ type: ToggleType.Switch, isOn: this.night }).selectedColor(this.palette.action).accessibilityText($r('app.string.player_night_mode'))
          .onChange((value: boolean) => this.setNight(value))
      }.width('100%')
      Text($r('app.string.player_dim_value', Math.round(this.dimOpacity * 100))).fontColor(this.palette.muted).fontSize(12).width('100%')
      Slider({ value: this.dimOpacity * 100, min: PlayerOptionRules.minDimOpacity * 100, max: PlayerOptionRules.maxDimOpacity * 100, step: 1 }).width('100%').selectedColor(this.palette.accent)
        .accessibilityText($r('app.string.player_dim_opacity')).onChange((value: number, mode: SliderChangeMode) => { if (mode === SliderChangeMode.End || mode === SliderChangeMode.Click) { this.changeDim(value / 100); } })
    }.padding(16).width('100%').borderRadius(20).backgroundColor((this.amoled ? this.palette.amoledBackground : this.palette.raised)).alignItems(HorizontalAlign.Start)
  }

  @Builder
  queueOptions() {
    Column({ space: 12 }) {
      BrandHeading({ label: $r('app.string.player_queue_group'), icon: $r('app.media.player_speed') })
      Text($r('app.string.gesture_hint')).fontColor(this.palette.muted).fontSize(12).width('100%')
      Flex({ wrap: FlexWrap.Wrap, justifyContent: FlexAlign.SpaceBetween }) {
        ForEach(playbackRates(), (speed: number) => {
          Column() {
            Button(`${speed}×`).labelStyle({ maxLines: 1, overflow: TextOverflow.Ellipsis }).fontSize(14).fontColor(this.palette.foreground)
              .width('100%').constraintSize({ minHeight: UiLayout.buttonHeight(this.fontScale) }).borderRadius(14)
              .backgroundColor(this.speed === speed ? this.palette.action : (this.amoled ? this.palette.amoledBackground : this.palette.surface))
              .enabled(this.queueActionEnabled(speed)).opacity(this.queueActionEnabled(speed) ? 1 : 0.5)
              .accessibilityText(`${speed}×`).onClick(this.queueAction(speed, this.menuRevision))
          }.width(this.controlWidth >= 360 && this.fontScale < 1.5 ? '31%' : '48%').margin({ bottom: 8 })
        })
      }.width('100%')
      if (this.route.item.Type === 'Episode') {
        Row({ space: 12 }) {
          Text($r('app.string.auto_next')).fontColor(this.palette.foreground).fontSize(14).layoutWeight(1)
          Toggle({ type: ToggleType.Switch, isOn: this.autoNext }).selectedColor(this.palette.action)
            .switchPointColor(this.palette.accent).accessibilityText($r('app.string.auto_next'))
            .enabled(this.autoNextReady).onChange((value: boolean) => { this.changeAutoNext(value ? 'on' : 'off'); })
        }.width('100%')
        Text(this.autoNextMode === 'server' ? $r('app.string.auto_next_server') : $r('app.string.auto_next_local')).fontColor(this.palette.muted).fontSize(12).width('100%')
        BrandButton({ label: $r('app.string.auto_next_follow'), icon: $r('app.media.menu_sync'), available: !this.busy,
          onSelect: () => this.changeAutoNext('server') })
        // BrandButton keeps its initial callback. Bind a fresh pair when the menu owner changes.
        ForEach([this.menuRevision], (revision: number) => {
          BrandButton({ label: $r('app.string.previous_episode'), icon: $r('app.media.player_previous'),
            available: this.queueActionEnabled('previous'), onSelect: this.queueAction('previous', revision) })
          BrandButton({ label: $r('app.string.next_episode'), icon: $r('app.media.player_next'),
            available: this.queueActionEnabled('next'), onSelect: this.queueAction('next', revision) })
        }, (revision: number) => revision.toString())
      }
    }.padding(16).width('100%').borderRadius(20).backgroundColor((this.amoled ? this.palette.amoledBackground : this.palette.raised)).alignItems(HorizontalAlign.Start)
  }
}
