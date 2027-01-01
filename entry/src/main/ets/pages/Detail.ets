import { LengthMetrics } from '@ohos.arkui.node';
import { MediaGridDataSource } from '../components/MediaGridDataSource';
import { ReadErrorActions } from '../components/ReadErrorActions';
import { PlaybackPreparationReport, ReadErrorReport } from '../utils/ReadErrorReport';
import { MediaIdentity } from '../utils/MediaIdentity';
import { PosterImagePolicy } from '../utils/PosterOptions';
import { AppRoutes, MainTab, PersonalReturn, DetailNavigation, detailNavigation, SeriesStep, CastStep, CastRoute, maxCastSteps } from '../utils/Navigation';
import { MainNavigation } from '../components/MainNavigation';
import { UiPalette } from '../utils/UiPalette';
import { downloadNetwork, DownloadNetwork } from '../utils/Downloads';
import { canRetryDownload, canStopDownload, downloadRemovalGuard, downloadVersion } from '../utils/DownloadIdentity';
import { downloadFailureMessage } from '../utils/DownloadFailureText';
import { detailDownloadPercent } from '../utils/DownloadActivity';
import { downloadActivityText } from '../utils/DownloadActivityText';
import { downloadRefreshIntervalMs } from '../utils/DownloadRefresh';
import { SeasonBatchStatus, SeasonDownloadBatch } from '../utils/SeasonDownloadBatch';
import { chooseDownloadSource, needsDownloadVersionChoice } from '../utils/DownloadSource';
import { captureSessionIdentity } from '../utils/Accounts';
import { BrandDialogOwner, showBrandDialog } from '../components/CompactDialog';
import { DownloadVersionChoice, showDownloadVersionDialog } from '../components/DownloadVersionDialog';
import { BrandState } from '../components/BrandState';
import { CachedImage } from '../components/CachedImage';
import { BrandHeader } from '../components/BrandHeader';
import { BrandHeading } from '../components/BrandHeading';
import { BrandButton } from '../components/BrandButton';
import { UiLayout } from '../utils/UiLayout';
import { PinGate } from '../components/PinGate';
import router from '@ohos.router';
import common from '@ohos.app.ability.common';
import { errorText, text } from '../utils/Strings';
import { episodeTitle, playbackPercent } from '../utils/MediaPresentation';
import { DownloadRecord, MediaItem, MediaSource, Person } from '../model/Models';
import { AppService, MoviePlaybackVersion } from '../service/AppService';
import { AppLock } from '../service/AppLock';
import { detailAfterFlag, authorizationFailure, projectAccountItems } from '../utils/Experience';
import { failureCode, missingResourceFailure } from '../utils/Failures';
import { ClientRead, JellyfinClient } from '../service/JellyfinClient';
import { DetailRoute, downloadedDetailChildren, loadDetail, loadDownloadSources, localDetailRoute } from '../service/DetailData';
import { DownloadedMedia } from '../service/DownloadedMedia';
import { detailMetadata, offlineMetadataItem, trailerUrl, episodeSeriesTarget, seasonSeriesTarget } from '../utils/DetailPresentation';
import { MediaCard } from '../components/MediaCard';
import { DetailAction } from '../components/DetailAction';
import { DetailMetadataPanel } from '../components/DetailMetadata';
import { episodePremiereDate } from '../service/MediaDates';

interface DetailRead extends ClientRead {
  owns: () => boolean;
}

interface RootDetailRoute extends DetailRoute {
  seriesDepth?: number;
  navigation?: DetailNavigation;
}

interface ChildReturn {
  rows: MediaItem[];
  index: number;
  cancelled?: boolean;
  owns: () => boolean;
  season: boolean;
  width: number;
  height: number;
  scale: number;
  offset?: number;
}

interface DetailFile { path: string; bytes?: number }

@Entry
@Component
struct Detail {
  @StorageLink('cineIslePalette') palette: UiPalette = new UiPalette();
  @StorageLink('cineIsleAmoled') amoled: boolean = false;
  @StorageLink('cineIsleFontScale') fontScale: number = 1;
  @State viewportWidth: number = 360;
  @State viewportHeight: number = 800;
  @StorageLink('cineIsleLocked') @Watch('actionLockChanged') locked: boolean = true;
  @State item: MediaItem = { Id: '', Name: '', Type: '' };
  @State children: MediaItem[] = [];
  private readonly childSource: MediaGridDataSource = new MediaGridDataSource();
  @State childrenRevision: number = 0;
  @State nextUp: MediaItem | undefined = undefined;
  @State message: string = '';
  @State private readReport: ReadErrorReport | undefined = undefined;
  @State private readVisit: number = 0;
  @State private navigation: DetailNavigation | undefined = undefined;
  @State private offlineTab: boolean = false;
  private leavingTab: boolean = false;
  private detailScroller: Scroller = new Scroller();
  private stopDetailRestore?: () => void;
  private offlinePlaybackMessage?: string;
  @State private playReport: PlaybackPreparationReport | undefined = undefined;
  @State private playVisit: number = 0;
  private restartOnRetry: boolean = false;
  private retryVersion: MoviePlaybackVersion | undefined = undefined;
  private moviePrompt: number | undefined = undefined;
  @State busy: boolean = true;
  @State loaded: boolean = false;
  @State authorizationFailed: boolean = false;
  @State usingCache: boolean = false;
  @State private dismissedCacheVisit: number = -1;
  @State deleted: boolean = false;
  @State private deletePermissionStale: boolean = false;
  @State selectedEpisodes: string[] = [];
  @State selectingEpisodes: boolean = false;
  @State private selectionVisit: number = 0;
  @State sourceId: string = '';
  @State offlinePath: string = '';
  @State private defaultOfflinePath: string = '';
  @State private offlineFile: DetailFile | undefined = undefined;
  @State downloadState: string = '';
  @State batchStatus: SeasonBatchStatus | undefined = undefined;
  @State batchRefreshFailed: boolean = false;
  @State batchError: string = '';
  @State private downloadActive: boolean = false;
  @State private playbackDownloadAvailable: boolean = false;
  @State private playbackFileUnavailable: boolean = false;
  @State private transferPercent: number | undefined = undefined;
  @State preferredDownloadName: string = '';
  @State useDownloadDefaults: boolean = true;
  @State downloadChoiceId: string = '';
  @State downloadSources: MediaSource[] | undefined = undefined;
  @State private downloadRevision: number = 0;
  private downloadTarget?: () => boolean;
  @State private offlineVersionRevision: number = 0;
  private offlineVersionTargets: ((candidate: DownloadRecord) => boolean)[] = [];
  private readonly downloadDialog: BrandDialogOwner = {};
  private readonly playbackDialog: BrandDialogOwner = {};
  private readonly batchDialog: BrandDialogOwner = {};
  private batchStopTargets?: Set<DownloadRecord>;
  private readonly deleteDialog: BrandDialogOwner = {};
  private actionPresentation: number = 0;
  private batchPresentation: number = 0;
  private visible: boolean = true;
  private generation: number = 0;
  private childScroller: Scroller = new Scroller();
  private childReturn?: ChildReturn;
  private firstSeason: number = 0;
  private seriesDepth: number = 0;
  private pendingCast?: DetailNavigation;
  private navigationOwner?: () => boolean;
  private parentScroll?: number;
  private stopChildRestore?: () => void;
  private scrolledVisit: number = -1;
  private detailRead?: DetailRead;
  private playRead?: ClientRead;
  private resumeDetail?: () => boolean;
  private pageClient: JellyfinClient | undefined = undefined;
  private downloadPath: string = '';
  private fromDownloads: boolean = false;
  private completedEpisodes: DownloadRecord[] = [];
  private downloadChanged: () => void = () => {
    this.updateDownload();
    if (!this.fromDownloads || !this.loaded || this.deleted || !this.canAct()) { return; }
    const records = this.completedRecords();
    if (records.length === this.completedEpisodes.length &&
      records.every((record: DownloadRecord, index: number) => record === this.completedEpisodes[index])) { return; }
    this.completedEpisodes = records;
    this.replaceChildren(downloadedDetailChildren(this.item));
  };
  private downloadRefreshVisible: boolean = false;
  private downloadTimer: number = -1;
  private downloadTimerVersion: number = 0;

  onPageShow(): void {
    this.visible = true;
    this.leavingTab = false;
    if (this.navigation) { this.offlineTab = AppService.experience?.snapshot().offline ?? false; }
    if (this.pageClient && this.pageClient !== AppService.client) { this.clearPage(); router.back(); return; }
    this.downloadRefreshVisible = true;
    AppService.subscribeDownloads(this.downloadChanged); this.updateDownload();
    const saved = this.childReturn;
    const scroll = this.parentScroll;
    this.parentScroll = undefined;
    this.childReturn = undefined;
    if (this.resumeDetail) { this.resumeInterruptedRead(); }
    else if (this.loaded && !this.busy && !this.deleted) { this.refresh(saved, scroll); }
  }
  onPageHide(): void {
    this.cancelDetailPosition();
    this.stopChildRestore?.();
    this.cancelDetailRead(true); this.retireActionPrompts(); ++this.readVisit; ++this.selectionVisit;
    this.visible = false; this.batchStatus = undefined; this.downloadRefreshVisible = false;
    this.stopDownloadRefresh(); this.generation++; this.busy = false; AppService.unsubscribeDownloads(this.downloadChanged);
  }
  aboutToDisappear(): void { this.onPageHide(); this.resumeDetail = undefined; this.childReturn = undefined; }

  async aboutToAppear(): Promise<void> {
    const params = router.getParams() as RootDetailRoute;
    if (!params?.item?.Id || (params.downloadPath !== undefined && typeof params.downloadPath !== 'string')) { router.back(); return; }
    const group = params.downloadGroup;
    if (group !== undefined) {
      const session = AppService.client?.session;
      if (!session || !group || group.serverId !== session.serverId || group.userId !== session.userId ||
        params.downloadPath !== undefined || (params.item.Type !== 'Series' && params.item.Type !== 'Season')) {
        router.back(); return;
      }
    }
    this.fromDownloads = group !== undefined;
    let navigation = detailNavigation(params.navigation);
    // While rebuilding a cast trail, resolve only this work's season/episode path.
    // Keep the final credit's position separate until the profile confirms it.
    const castDepth = navigation?.castDepth ?? 0;
    const step = navigation?.cast?.[castDepth];
    if (navigation && step) {
      this.pendingCast = navigation;
      navigation = { origin: navigation.origin, visit: navigation.visit, actor: navigation.actor,
        steps: navigation.steps, collection: navigation.collection, series: step.series, offset: step.offset,
        castDepth: navigation.castDepth, cast: castDepth ? navigation.cast?.slice(0, castDepth) : undefined };
    }
    const depth = params.seriesDepth ?? 0;
    const previous = navigation?.series?.[depth - 1];
    if ((navigation?.steps || (!group && params.downloadPath === undefined)) &&
      ['Movie', 'Series', 'Season', 'Episode'].includes(params.item.Type) &&
      (depth === 0 || (Number.isInteger(depth) && previous && MediaIdentity.same(previous.id, params.item.Id) &&
        previous.kind !== 'Shelf' && params.item.Type === (previous.kind === 'ParentSeries' ? 'Series' :
          previous.kind === 'Season' ? 'Season' : 'Episode')))) {
      this.seriesDepth = depth;
      this.navigation = navigation;
      if (this.navigation) { this.offlineTab = AppService.experience?.snapshot().offline ?? false; }
    }
    this.item = params.item; this.pageClient = AppService.client; this.visible = true;
    this.downloadPath = params.downloadPath ?? '';
    if (this.downloadPath) {
      this.offlinePath = this.downloadPath;
      this.sourceId = AppService.downloads.find((record: DownloadRecord) => MediaIdentity.same(record.id, this.item.Id) && record.path === this.downloadPath)?.mediaSourceId ?? '';
    }
    if (this.navigation && this.pageClient) { this.navigationOwner = this.detailOwner(this.pageClient); }
    await this.refresh();
  }
  private tabAction(): (target: number) => void {
    const route = this.navigation;
    const client = this.pageClient;
    const matches = captureSessionIdentity(client?.session, true);
    const store = AppService.experience;
    const visit = this.readVisit;
    return (target: number): void => {
      if (!route || route !== this.navigation || visit !== this.readVisit || this.leavingTab ||
        !client || !this.canRecover(this.generation, client) || !matches(client.session) ||
        store !== AppService.experience || (target === MainTab.Discover && store?.snapshot().offline)) { return; }
      if ((this.seriesDepth > 0 || route.cast || route.steps || route.actor || route.collection) && target === route.origin) {
        this.leavingTab = true;
        try { router.back(); }
        catch (e) { this.leavingTab = false; this.message = errorText(e as Error); }
        return;
      }
      const offset = this.readingOffset();
      const result: PersonalReturn = { visit: route.visit, target: target, offset: offset, steps: route.steps,
        actor: route.actor, collection: route.collection, cast: route.cast, series: this.tabSeries(route) };
      this.leavingTab = true;
      try { router.back({ url: AppRoutes.index, params: result }); }
      catch (e) { this.leavingTab = false; this.message = errorText(e as Error); }
    };
  }

  private readingOffset(): number | undefined {
    if (this.navigation?.offset) { return this.navigation.offset; }
    if (this.loaded && this.canAct()) {
      try { return this.readingScroller().currentOffset().yOffset; } catch (_) { /* Scroll is detached. */ }
    }
    return undefined;
  }

  private seasonAnchor(step?: SeriesStep): ChildReturn | undefined {
    const client = this.pageClient;
    if (!client || !this.loaded || !this.canAct() || this.usingCache || this.fromDownloads ||
      !this.navigation || this.item.Type !== 'Series') { return undefined; }
    const id = step?.kind === 'Shelf' ? step.id : step?.shelf;
    const index = step ? this.children.findIndex((item: MediaItem) => !!id && MediaIdentity.same(id, item.Id)) :
      this.firstSeason;
    const season = this.children[index];
    if (season?.Type !== 'Season' || !MediaIdentity.same(season.SeriesId ?? '', this.item.Id)) { return undefined; }
    const saved = this.rememberChild(client, index);
    if (step) { this.applyCardPosition(saved, step); }
    return saved;
  }

  private applyCardPosition(saved: ChildReturn, step: SeriesStep): void {
    saved.offset = step.card;
    saved.width = step.width;
    saved.height = step.height;
    saved.scale = step.scale;
  }

  private tabSeries(route: DetailNavigation): SeriesStep[] | undefined {
    if (route.series?.[this.seriesDepth] || this.busy) { return route.series; }
    const saved = this.seasonAnchor();
    if (!saved) { return route.series; }
    const step = this.seriesStep(saved.rows[saved.index], saved);
    if (!step) { return route.series; }
    step.kind = 'Shelf';
    return (route.series ?? []).concat([step]);
  }

  private seriesStep(item: MediaItem, saved?: ChildReturn): SeriesStep | undefined {
    if (this.usingCache || this.fromDownloads || !this.navigation) { return undefined; }
    const parent = this.item;
    let kind = item.Type;
    if (parent.Type === 'Series') {
      if (kind === 'Episode' && MediaIdentity.same(this.nextUp?.Id ?? '', item.Id)) { kind = 'NextUp'; }
      else if (kind !== 'Season') { return undefined; }
      if (!MediaIdentity.same(item.SeriesId ?? '', parent.Id)) { return undefined; }
    } else if (parent.Type !== 'Season' || kind !== 'Episode' ||
      !MediaIdentity.same(item.SeasonId ?? '', parent.Id) ||
      (parent.SeriesId && !MediaIdentity.same(item.SeriesId ?? '', parent.SeriesId))) { return undefined; }
    return { parent: MediaIdentity.key(parent.Id), id: MediaIdentity.key(item.Id), kind: kind,
      shelf: kind === 'NextUp' && saved ? MediaIdentity.key(saved.rows[saved.index].Id) : undefined,
      scroll: parent.Type === 'Series' ? this.readingOffset() : undefined, card: saved?.offset,
      width: this.viewportWidth, height: this.viewportHeight, scale: this.fontScale };
  }

  private resumeSeries(): boolean {
    const route = this.navigation;
    const step = route?.series?.[this.seriesDepth];
    if (!route || !step) { return false; }
    // Consume this step even if the new response no longer contains it. Back must never replay it.
    const pending = this.pendingCast;
    const path = route.series;
    const offset = route.offset;
    this.cancelDetailPosition();
    if (!this.canAct() || this.leavingTab || this.usingCache || this.fromDownloads ||
      !MediaIdentity.same(this.item.Id, step.parent)) { return false; }
    const resume: DetailNavigation = { origin: route.origin, visit: route.visit, actor: route.actor,
      collection: route.collection, steps: route.steps, series: path, offset: offset, cast: route.cast, castDepth: route.castDepth };
    if (step.kind === 'ParentSeries') {
      const target = episodeSeriesTarget(this.item);
      if (!target || !MediaIdentity.same(target.Id, step.id) || (this.navigationOwner && !this.navigationOwner())) {
        route.offset = step.scroll;
        return false;
      }
      this.openSeries(resume, pending);
      return true;
    }
    const next = step.kind === 'NextUp';
    const index = next ? -1 : this.children.findIndex((row: MediaItem) =>
      row.Type === step.kind && MediaIdentity.same(row.Id, step.id));
    const child = next ? this.nextUp : this.children[index];
    if (!child || !MediaIdentity.same(child.Id, step.id) || this.seriesStep(child)?.kind !== step.kind) {
      route.offset = step.scroll;
      if (next || step.kind === 'Shelf') {
        const saved = this.seasonAnchor(step);
        if (saved) { this.restoreChild(saved, this.generation); }
      }
      return false;
    }
    this.openChild(child, this.childrenRevision, next ? undefined : index, resume, pending);
    return true;
  }

  private readingScroller(): Scroller {
    return this.item.Type === 'Season' ? this.childScroller : this.detailScroller;
  }

  private cancelDetailPosition(): void {
    this.pendingCast = undefined;
    this.stopDetailRestore?.();
    const route = this.navigation;
    if (route) {
      route.offset = undefined;
      if (route.series && route.series.length > this.seriesDepth) {
        route.series = this.seriesDepth ? route.series.slice(0, this.seriesDepth) : undefined;
      }
    }
  }

  private detailScrollStart(visit: number): () => void {
    return () => { if (this.visible && visit === this.readVisit) { this.cancelDetailPosition(); } };
  }

  private restoreDetailPosition(token: number): void {
    const offset = this.navigation?.offset;
    const client = this.pageClient;
    if (!offset || !client || this.leavingTab) { return; }
    const matches = captureSessionIdentity(client.session, true);
    const observer = this.getUIContext().getUIObserver();
    const restore = (): void => {
      if (this.stopDetailRestore !== stop) { return; }
      this.cancelDetailPosition();
      if (this.current(token, client) && matches(client.session) && this.canAct() && !this.leavingTab &&
        !this.busy && !this.deleted) { this.readingScroller().scrollTo({ xOffset: 0, yOffset: offset }); }
    };
    const stop = (): void => {
      this.stopDetailRestore = undefined;
      observer.off('didLayout', restore);
    };
    this.stopDetailRestore = stop;
    observer.on('didLayout', restore);
  }

  private replaceChildren(items: MediaItem[]): void {
    this.childrenRevision++;
    this.children = items;
    // Selection and routing always use the full list, even for rows outside the viewport.
    this.childSource.replace(this.item.Type === 'Series' || this.item.Type === 'Season' ? items : []);
  }
  private completedRecords(): DownloadRecord[] {
    return AppService.downloads.filter((record: DownloadRecord) => record.state === 'complete' && record.item.Type === 'Episode');
  }
  private clearPage(): void {
    this.cancelDetailPosition();
    this.navigation = undefined;
    this.navigationOwner = undefined;
    this.parentScroll = undefined;
    this.childReturn = undefined;
    this.stopChildRestore?.();
    this.cancelDetailRead();
    this.fromDownloads = false;
    this.completedEpisodes = [];
    this.retireActionPrompts();
    this.downloadTarget = undefined;
    this.selectionVisit++;
    this.batchStatus = undefined;
    this.batchError = '';
    this.downloadRefreshVisible = false; this.stopDownloadRefresh();
    this.selectingEpisodes = false; this.selectedEpisodes = [];
    this.readReport = undefined;
    this.generation++; this.loaded = false; this.authorizationFailed = false; this.busy = false;
    this.item = { Id: '', Name: '', Type: '' }; this.replaceChildren([]); this.nextUp = undefined; this.clearDownloadStatus(); this.preferredDownloadName = ''; this.useDownloadDefaults = true; this.downloadChoiceId = ''; this.downloadSources = undefined; this.sourceId = ''; this.offlinePath = ''; this.defaultOfflinePath = ''; this.downloadPath = '';
  }
  private current(token: number, client: JellyfinClient): boolean {
    return this.visible && token === this.generation && client === this.pageClient && client === AppService.client;
  }
  private canAct(): boolean {
    return this.visible && !this.authorizationFailed && !this.readReport && !this.locked && AppLock.permit() && this.pageClient !== undefined && this.pageClient === AppService.client;
  }
  private canRecover(token: number, client: JellyfinClient): boolean {
    return this.current(token, client) && !this.deleted && !this.locked && AppLock.permit();
  }
  private retryAuthorization(): () => void {
    const token = this.generation; const client = this.pageClient; const id = this.item.Id;
    return () => {
      if (client && this.canRecover(token, client) && this.item.Id === id && this.authorizationFailed && !this.busy) { this.refresh(); }
    };
  }
  private reauthenticate(token: number, client: JellyfinClient): void {
    if (!this.canRecover(token, client)) { return; }
    router.pushUrl({ url: AppRoutes.accounts, params: { expectedServerId: client.session.serverId, reauthenticateUserId: client.session.userId } })
      .catch((error: Error) => { if (this.canRecover(token, client)) { this.message = errorText(error); } });
  }
  private canReportReadFailure(): boolean {
    if (this.downloadPath) { return false; }
    // A broken local store must not turn a handled read error into a rejected refresh.
    try { return !AppService.experience?.snapshot().offline; }
    catch (_) { return false; }
  }

  private readFailureAccess(): () => boolean {
    const client = this.pageClient;
    const revision = this.generation;
    const visit = this.readVisit;
    const report = this.readReport;
    const id = this.item.Id;
    return () => !!client && !!report && report === this.readReport && visit === this.readVisit &&
      this.canRecover(revision, client) && !this.busy && !this.authorizationFailed && this.item.Id === id;
  }

  private cancelDetailRead(resume: boolean = false): void {
    const read = this.detailRead;
    if (!resume) { this.resumeDetail = undefined; }
    if (!read) { return; }
    if (resume) { this.resumeDetail = read.owns; }
    this.detailRead = undefined;
    this.busy = false;
    read.cancel?.();
  }

  private resumeInterruptedRead(): void {
    if (!this.visible || !this.resumeDetail || !AppLock.permit()) { return; }
    const owns = this.resumeDetail;
    this.resumeDetail = undefined;
    if (!this.busy && owns()) { this.refresh(); }
  }

  private detailOwner(client: JellyfinClient): () => boolean {
    const matches = captureSessionIdentity(client.session, true);
    const owner = AppService.experience;
    const id = this.item.Id;
    const path = this.downloadPath;
    const group = this.fromDownloads;
    return (): boolean => client === this.pageClient && client === AppService.client &&
      matches(client.session) && owner === AppService.experience && !this.deleted &&
      MediaIdentity.same(id, this.item.Id) && path === this.downloadPath && group === this.fromDownloads;
  }

  private beginDetailRead(client: JellyfinClient, token: number): DetailRead {
    const owns = this.detailOwner(client);
    const read: DetailRead = {
      owns: owns,
      current: (): boolean => this.detailRead?.owns === owns && this.visible && token === this.generation &&
        owns() && AppLock.permit()
    };
    this.detailRead = read;
    return read;
  }

  private async refresh(saved?: ChildReturn, scroll?: number): Promise<void> {
    if (!this.visible || this.deleted || !this.item.Id) { return; }
    this.stopChildRestore?.();
    this.childReturn = undefined;
    if (this.readVisit > 0) { this.cancelDetailPosition(); }
    if (scroll && this.navigation) { this.navigation.offset = scroll; }
    this.readVisit++;
    let refreshed = false;
    this.retireActionPrompts();
    this.cancelDetailRead();
    let read: DetailRead | undefined = undefined;
    const token = ++this.generation; this.busy = true;
    let nextReport: ReadErrorReport | undefined = undefined;
    // Keep the private content hidden until a new read succeeds.
    if (!this.authorizationFailed) { this.message = ''; }
    this.batchError = '';
    try {
      const client = AppService.requireClient();
      if (this.pageClient && this.pageClient !== client) { this.clearPage(); router.back(); return; }
      this.pageClient = client;
      read = this.beginDetailRead(client, token);
      if (!AppLock.permit()) { this.cancelDetailRead(true); return; }
      // Only a successful server read may restore access automatically after a denial.
      const result = await loadDetail(client, this.item.Id, this.downloadPath, this.fromDownloads, read, !this.authorizationFailed);
      if (!read.current()) { return; }
      if (this.fromDownloads && result.item.Type !== this.item.Type) { throw new Error('api_response_invalid'); }
      let sources: MediaSource[] | undefined = undefined;
      if (!result.offline && result.item.CanDownload === true && (result.item.Type === 'Movie' || result.item.Type === 'Episode')) {
        try { sources = await loadDownloadSources(client, result.item.Id, read); }
        catch (e) {
          if (authorizationFailure(e as Error)) { throw e as Error; }
          sources = [];
          result.warning = [result.warning, errorText(e as Error)].filter((value: string) => !!value).join(' · ');
        }
        if (!read.current()) { return; }
      }
      if (this.fromDownloads) { this.completedEpisodes = this.completedRecords(); }
      this.item = result.item; this.replaceChildren(result.children); this.nextUp = result.nextUp;
      if (this.selectingEpisodes) {
        const eligible = result.offline ? [] : this.downloadableEpisodes();
        this.selectingEpisodes = eligible.length > 0;
        this.selectedEpisodes = this.chosenEpisodes(eligible).map((episode: MediaItem) => episode.Id);
      }
      this.downloadSources = sources;
      this.defaultOfflinePath = result.defaultDownloadPath ?? '';
      this.usingCache = result.offline; this.loaded = true; this.message = result.warning;
      this.authorizationFailed = false;
      // Only a fresh online detail can renew a delete grant.
      this.deletePermissionStale = result.offline || result.item.CanDelete !== true;
      // A download entry carries its own selection even if fresh online metadata omits that version.
      if (!this.downloadPath && this.sourceId && !this.item.MediaSources?.some((source: MediaSource) => source.Id === this.sourceId)) {
        this.sourceId = '';
      }
      if (this.downloadChoiceId && !chooseDownloadSource(sources ?? this.item.MediaSources, this.downloadChoiceId)) { this.downloadChoiceId = ''; }
      if (this.item.Type !== 'Season') { this.updateDownload(true); }
      refreshed = true;
    } catch (e) {
      const client = this.pageClient;
      if (this.visible && token === this.generation && client === AppService.client && (!read || read.current())) {
        this.message = errorText(e as Error);
        if (client && !this.authorizationFailed && !authorizationFailure(e as Error) &&
          this.canReportReadFailure()) {
          nextReport = ReadErrorReport.detail(e as Error, this.item.Type);
        }
        if (authorizationFailure(e as Error)) {
          this.authorizationFailed = true;
          this.loaded = false;
          this.usingCache = false;
          this.replaceChildren([]);
          this.nextUp = undefined;
          this.selectedEpisodes = [];
          this.selectingEpisodes = false;
          this.downloadSources = undefined;
          this.clearDownloadStatus();
          this.stopDownloadRefresh();
          if (client && (e as Error).message === 'login_expired') { this.reauthenticate(token, client); }
        } else if (read && this.loaded && this.downloadPath && !this.authorizationFailed) {
          // Download detail stays visible on read failure. Keep its version and permissions.
          try {
            const state = AppService.experience?.snapshot('playback');
            this.item = projectAccountItems([this.item], state)[0];
          } catch (_) { /* Keep the original read error if local progress is unavailable. */ }
        }
      }
    }
    finally {
      if (this.visible && token === this.generation && (!read || read === this.detailRead)) {
        this.busy = false;
        if (!read || read.current()) {
          this.readReport = nextReport;
          if (this.item.Type === 'Season') { this.updateSeasonBatch(); }
        }
      }
      if (this.detailRead === read) { this.detailRead = undefined; }
    }
    if (!refreshed && this.visible && token === this.generation && (this.pendingCast || this.navigation?.series?.[this.seriesDepth])) {
      this.cancelDetailPosition();
    }
    if (refreshed && this.visible && token === this.generation) {
      if (this.resumeSeries() || this.resumePerson()) { return; }
      if (saved) { this.restoreChild(saved, token); }
      this.restoreDetailPosition(token);
    }
  }
  private matchingRecords(): DownloadRecord[] {
    const cachedVideo = this.usingCache && (this.item.Type === 'Movie' || this.item.Type === 'Episode');
    return AppService.downloads.filter((record: DownloadRecord) => MediaIdentity.same(record.id, this.item.Id) &&
      (!cachedVideo || (record.item.Type === this.item.Type && MediaIdentity.same(record.item.Id, this.item.Id))));
  }
  private localRecords(): DownloadRecord[] {
    return this.matchingRecords().filter((record: DownloadRecord) => record.state === 'complete');
  }
  private recordForSource(records: DownloadRecord[], selected: string): DownloadRecord | undefined {
    // Old indexes can contain two spellings of one item and source. Keep the file the user opened.
    if (this.downloadPath) {
      const routed = records.find((record: DownloadRecord) => record.path === this.downloadPath);
      if (!routed || routed.mediaSourceId === selected) { return routed; }
    }
    return records.find((record: DownloadRecord) => record.mediaSourceId === selected);
  }
  private selectOfflineVersion(record: DownloadRecord): void {
    if (this.busy || this.deleted || !this.usingCache || !this.visible || this.locked || !AppLock.permit() || this.pageClient !== AppService.client ||
      !this.localRecords().includes(record)) { return; }
    this.retireActionPrompts();
    this.offlinePath = record.path;
    if (this.downloadPath) {
      this.downloadPath = record.path;
      this.sourceId = record.mediaSourceId ?? '';
    }
    this.updateDownload();
  }
  private version(record: DownloadRecord): string { return downloadVersion(record) || text('download_legacy_version'); }
  private metadataItem(): MediaItem {
    if (!this.usingCache || (this.item.Type !== 'Movie' && this.item.Type !== 'Episode')) { return this.item; }
    const file = this.offlineFile;
    const record = this.record();
    if (!record && !this.offlinePath && !this.defaultOfflinePath) { return this.item; }
    return offlineMetadataItem(this.item, record, file && file.path === record?.path ? file.bytes : undefined);
  }
  private usesFileSelection(): boolean {
    // Older downloads have no source ID. Their path distinguishes them from a remembered sibling.
    return this.usingCache || (!!this.downloadPath && !this.sourceId);
  }
  private record(): DownloadRecord | undefined {
    const byFile = this.usesFileSelection();
    const records = this.matchingRecords();
    if (byFile) {
      if (this.offlinePath) { return records.find((record: DownloadRecord) => record.path === this.offlinePath); }
      const preferred = records.find((record: DownloadRecord) =>
        record.path === this.defaultOfflinePath && record.state === 'complete');
      return preferred ?? records.find((record: DownloadRecord) => record.state === 'complete') ?? records[0];
    }
    const selected = this.sourceId || this.item.MediaSources?.[0]?.Id || '';
    return this.recordForSource(records, selected) ?? (!this.sourceId ?
      records.find((record: DownloadRecord) => !record.mediaSourceId) ?? (!this.item.MediaSources?.length ? records[0] : undefined) : undefined);
  }
  private updateSeasonBatch(): void {
    if (this.pageClient !== AppService.client) { this.batchError = ''; }
    const next = this.loaded && !this.deleted && this.canAct() ?
      SeasonDownloadBatch.status(AppService.downloads, this.item.Id) : undefined;
    // A newly queued episode cannot keep a stop prompt for an earlier set alive.
    const targets = this.batchStopTargets;
    if (targets && (!next?.canStop || !AppService.downloads.some((record: DownloadRecord) =>
      targets.has(record) && SeasonDownloadBatch.preparing(record, this.item.Id)))) {
      this.retireBatchPrompt();
    }
    const previous = this.batchStatus;
    if (previous?.active !== next?.active || previous?.waiting !== next?.waiting || previous?.canStop !== next?.canStop ||
      previous?.completed !== next?.completed || previous?.failed !== next?.failed || previous?.refresh !== next?.refresh) {
      this.batchStatus = next;
    }
    this.batchRefreshFailed = next?.refresh === true && AppService.downloadRefreshFailed;
    this.updateDownloadRefresh(undefined);
  }
  private offlineVersionGuard(record: DownloadRecord): (candidate: DownloadRecord) => boolean {
    const unchanged = downloadRemovalGuard(record);
    const label = this.version(record);
    return (candidate: DownloadRecord): boolean => candidate === record && unchanged() && this.version(candidate) === label;
  }
  private updateOfflineVersions(records: DownloadRecord[]): void {
    // AppService mutates records in place. A sibling can finish without changing the selected download.
    if (records.length === this.offlineVersionTargets.length &&
      records.every((record: DownloadRecord, index: number) => this.offlineVersionTargets[index](record))) { return; }
    this.offlineVersionTargets = records.map((record: DownloadRecord) => this.offlineVersionGuard(record));
    this.offlineVersionRevision++;
  }
  private clearDownloadStatus(): void {
    this.offlineFile = undefined;
    this.updateOfflineVersions([]);
    this.downloadState = '';
    this.downloadActive = false;
    this.playbackDownloadAvailable = false;
    this.playbackFileUnavailable = false;
    this.transferPercent = undefined;
  }
  private updateDownload(refreshFile: boolean = false): void {
    if (this.item.Type === 'Season') { this.clearDownloadStatus(); this.updateSeasonBatch(); return; }
    this.batchStatus = undefined;
    if (this.pageClient !== AppService.client || this.authorizationFailed) {
      this.stopDownloadRefresh(); this.clearDownloadStatus(); this.preferredDownloadName = ''; return;
    }
    const preference = AppService.experience?.snapshot();
    this.preferredDownloadName = preference?.sourcePreference ?? '';
    this.useDownloadDefaults = preference?.rememberDownloadSource ?? true;
    const record = this.downloadRecord();
    this.updateOfflineVersions(this.usingCache && (this.item.Type === 'Movie' || this.item.Type === 'Episode') ?
      this.localRecords() : []);
    const changed = !this.downloadTarget?.();
    const directory = AppService.local?.directory ?? '';
    const measured = record ? DownloadedMedia.measuredBytes(record, directory) : undefined;
    // Refresh the selected version even if a sibling kept the item's download badge visible.
    if (!this.usingCache || record?.state !== 'complete') {
      this.offlineFile = undefined;
    } else if (measured !== undefined) {
      const bytes = measured || undefined;
      if (this.offlineFile?.path !== record.path || this.offlineFile?.bytes !== bytes) {
        this.offlineFile = { path: record.path, bytes: bytes };
      }
    } else if (refreshFile || changed || !this.offlineFile) {
      this.offlineFile = { path: record.path, bytes: DownloadedMedia.fileBytes(record, directory) };
    }
    // Keep the same control across progress ticks, but never reuse Stop for a completed file.
    if (changed) {
      this.downloadDialog.dismiss?.();
      this.downloadTarget = this.downloadAccess();
      this.downloadRevision++;
    }
    this.downloadActive = canStopDownload(record);
    // A different version can finish while the displayed transfer stays unchanged.
    this.playbackDownloadAvailable = this.hasPlaybackDownload();
    // A remembered download target need not be the file bound to the play button.
    const path = this.playbackFilePath();
    this.playbackFileUnavailable = !!path && !this.localRecords().some((copy: DownloadRecord) =>
      copy.path === path && DownloadedMedia.playbackCandidate(copy, this.item, directory));
    this.transferPercent = record?.state === 'downloading' ? detailDownloadPercent(record.activity, record.progress) : undefined;
    this.updateDownloadRefresh(record);
    this.downloadState = measured === 0 || (!record && this.playbackFileUnavailable) ? text('next_not_downloaded') :
      !record ? '' : record.state === 'complete' ? text('download_complete') :
      record.state === 'queued' ? text('download_queued') :
      record.state === 'downloading' ? downloadActivityText(record.activity, record.progress) :
      record.state === 'failed' ? downloadFailureMessage(record.failureKind, record.failure) ?? text('download_interrupted') :
      text('download_interrupted');
  }
  private stopDownloadRefresh(): void {
    this.downloadTimerVersion++;
    if (this.downloadTimer >= 0) { clearInterval(this.downloadTimer); this.downloadTimer = -1; }
  }
  private updateDownloadRefresh(record: DownloadRecord | undefined): void {
    const needed = this.item.Type === 'Season' ? this.batchStatus?.refresh : record?.state === 'downloading';
    if (!this.downloadRefreshVisible || !this.visible || !needed) { this.stopDownloadRefresh(); return; }
    if (this.downloadTimer >= 0) { return; }
    const version = ++this.downloadTimerVersion;
    this.downloadTimer = setInterval(() => {
      if (version !== this.downloadTimerVersion || !this.visible || !this.downloadRefreshVisible || this.locked ||
        !AppLock.permit() || this.pageClient !== AppService.client) { return; }
      if (this.item.Type === 'Season' ? !this.batchStatus?.refresh : this.downloadRecord()?.state !== 'downloading') { return; }
      AppService.pollDownloads();
    }, downloadRefreshIntervalMs);
  }
  private downloadSource(): MediaSource | undefined {
    return chooseDownloadSource(this.downloadSources ?? this.item.MediaSources, this.sourceId || this.downloadChoiceId, this.preferredDownloadName);
  }
  private downloadRecord(): DownloadRecord | undefined {
    if (this.usesFileSelection()) { return this.record(); }
    const records = this.matchingRecords();
    const source = this.downloadSource();
    const explicitId = this.sourceId || this.downloadChoiceId;
    if (!explicitId && (!source || this.downloadSources === undefined) && this.preferredDownloadName) {
      const remembered = records.find((record: DownloadRecord) => record.sourceName === this.preferredDownloadName);
      if (remembered) { return remembered; }
    }
    const selected = source?.Id || explicitId;
    const exact = this.recordForSource(records, selected);
    if (exact || explicitId) { return exact; }
    const legacy = records.find((record: DownloadRecord) => !record.mediaSourceId);
    // PlaybackInfo can identify a download even when the detail response omits playback sources.
    return legacy ?? (!selected && !this.item.MediaSources?.length ? records[0] : undefined);
  }
  private downloadLabel(): string {
    const record = this.downloadRecord();
    if (record) { return this.version(record); }
    const source = this.downloadSource();
    if (!source) { return text('no_download_source'); }
    return source.Name || source.Container || text('source_number', ((this.downloadSources ?? this.item.MediaSources)?.indexOf(source) ?? 0) + 1);
  }
  private downloadNeedsChoice(): boolean {
    const explicitId = this.sourceId || (this.useDownloadDefaults ? this.downloadChoiceId : '');
    return !this.usingCache && !this.downloadRecord() && needsDownloadVersionChoice(
      this.downloadSources ?? this.item.MediaSources, explicitId, this.useDownloadDefaults, this.preferredDownloadName);
  }
  private hasPlaybackDownload(): boolean {
    if (this.item.MediaSources?.length || (this.item.Type !== 'Movie' && this.item.Type !== 'Episode')) { return false; }
    const directory = AppService.local?.directory ?? '';
    if (this.usesFileSelection() || this.downloadPath || this.sourceId) {
      const selected = this.record();
      return !!selected && DownloadedMedia.playbackCandidate(selected, this.item, directory);
    }
    // Automatic playback considers every completed copy, independently of the download action.
    return this.localRecords().some((record: DownloadRecord) =>
      DownloadedMedia.playbackCandidate(record, this.item, directory));
  }
  private canPlay(downloaded: boolean = this.hasPlaybackDownload()): boolean {
    return this.loaded && !this.busy && !this.deleted && !this.playbackFileUnavailable && this.item.PlayAccess !== 'None' &&
      (this.item.Type === 'Series' || this.item.Type === 'Season' ||
      ((this.item.Type === 'Movie' || this.item.Type === 'Episode') && (!!this.item.MediaSources?.length || downloaded)));
  }
  private canDownload(): boolean {
    return (this.item.Type === 'Movie' || this.item.Type === 'Episode') &&
      (!!this.downloadRecord() || (this.loaded && !this.usingCache && this.item.CanDownload === true && !!(this.downloadSources ?? this.item.MediaSources)?.length));
  }
  private canRetryTransfer(): boolean {
    const record = this.downloadRecord();
    return this.loaded && !this.deleted && !this.usingCache && !this.authorizationFailed && this.item.CanDownload === true &&
      (this.item.Type === 'Movie' || this.item.Type === 'Episode') && record?.item.Type === this.item.Type && canRetryDownload(record);
  }
  private retireActionPrompts(): void {
    this.deleteDialog.dismiss?.();
    this.playbackDialog.dismiss?.();
    this.downloadDialog.dismiss?.();
    this.retireBatchPrompt();
    ++this.playVisit;
    this.playRead?.cancel?.();
    this.playRead = undefined;
    this.moviePrompt = undefined;
    this.retryVersion = undefined;
    if (this.playReport || this.offlinePlaybackMessage === this.message) {
      this.playReport = undefined;
      this.message = '';
    }
    this.offlinePlaybackMessage = undefined;
  }

  private beginAction(): void {
    this.retireActionPrompts();
    this.busy = true;
    this.message = '';
  }

  private versionAccess(allowFailover: boolean = false): () => boolean {
    const client = this.pageClient;
    const matches = captureSessionIdentity(client?.session, allowFailover);
    const owner = AppService.experience; const local = AppService.local;
    const visit = this.selectionVisit; const revision = this.childrenRevision;
    const id = this.item.Id; const type = this.item.Type;
    return (): boolean => visit === this.selectionVisit && revision === this.childrenRevision &&
      this.loaded && !this.deleted && this.canAct() && client === this.pageClient && matches(client?.session) &&
      owner === AppService.experience && local === AppService.local && this.item.Id === id && this.item.Type === type;
  }
  private serverVersionAction(source: MediaSource): () => void {
    const current = this.versionAccess();
    const id = source.Id; const name = source.Name;
    return (): void => {
      if (!current() || this.busy || this.usingCache ||
        !this.item.MediaSources?.some((row: MediaSource) => row.Id === id && row.Name === name)) { return; }
      this.retireActionPrompts();
      this.sourceId = id;
      this.downloadChoiceId = '';
      this.updateDownload();
    };
  }
  private offlineVersionAction(record: DownloadRecord): () => void {
    const current = this.versionAccess();
    const unchanged = this.offlineVersionGuard(record);
    return (): void => {
      if (current() && unchanged(record)) { this.selectOfflineVersion(record); }
    };
  }
  private detailActionKey(): string {
    const data = this.item.UserData;
    return `${this.selectionVisit}:${this.childrenRevision}:${this.playVisit}:${this.downloadRevision}:${this.offlineVersionRevision}:${this.busy}:` +
      `${data?.IsFavorite ?? false}:${data?.Played ?? false}:${data?.PlaybackPositionTicks ?? 0}`;
  }

  private detailAction(key: string, action: () => Promise<void>): () => Promise<void> {
    const current = this.playbackAccess(false);
    const uri = trailerUrl(this.item);
    return async (): Promise<void> => {
      if (!this.busy && current() && key === this.detailActionKey() && uri === trailerUrl(this.item)) { await action(); }
    };
  }

  private playbackAccess(allowFailover: boolean = true): () => boolean {
    const current = this.versionAccess(allowFailover);
    const generation = this.generation; const visit = this.playVisit;
    const source = this.sourceId; const path = this.offlinePath;
    const file = this.downloadPath; const cached = this.usingCache;
    return (): boolean => generation === this.generation && visit === this.playVisit && current() &&
      this.sourceId === source && this.offlinePath === path && this.downloadPath === file && this.usingCache === cached;
  }

  private async requestPlayback(restart: boolean = false): Promise<void> {
    if (!this.canPlay() || !this.canAct() || this.moviePrompt === this.actionPresentation) { return; }
    const sources = this.item.MediaSources ?? [];
    if (this.usingCache || this.item.Type !== 'Movie' || this.downloadPath || this.sourceId || sources.length < 2) {
      return this.play(restart);
    }
    this.retireActionPrompts();
    const current = this.playbackAccess();
    const prompt = ++this.actionPresentation;
    this.moviePrompt = prompt;
    const choices: DownloadVersionChoice[] = [];
    const targets = new Map<string, MoviePlaybackVersion>();
    const add = (label: string, version: MoviePlaybackVersion): void => {
      const id = String(choices.length);
      const number = text('source_number', choices.length + 1);
      const description = version.download ? number + ' · ' + text('download_complete') : number;
      choices.push({ id: id, label: label || text('media_source'), ordinal: description });
      targets.set(id, version);
    };
    for (const source of sources) {
      add(source.Name || source.Container || '', { sourceId: source.Id });
    }
    for (const record of this.localRecords()) {
      if (DownloadedMedia.playbackCandidate(record, this.item, AppService.local?.directory ?? '')) {
        add(this.version(record), { sourceId: record.mediaSourceId ?? '', download: record, downloadPath: record.path });
      }
    }
    const cancel = (): void => {
      if (this.moviePrompt === prompt) { this.moviePrompt = undefined; }
    };
    try {
      showDownloadVersionDialog(() => this.getUIContext(), {
        owner: this.playbackDialog, choices: choices, notice: $r('app.string.media_source'),
        playbackTitle: restart ? $r('app.string.start_over') :
          (this.item.UserData?.PlaybackPositionTicks ?? 0) > 0 ? $r('app.string.continue_play') : $r('app.string.play'),
        onCancel: cancel,
        onSelect: async (id: string) => {
          if (this.moviePrompt !== prompt) { return; }
          cancel();
          const target = targets.get(id);
          if (!target || this.actionPresentation !== prompt || !current() || this.usingCache || this.downloadPath ||
            !this.canPlay()) { return; }
          await this.play(restart, target);
        }
      }, this.viewportWidth, this.viewportHeight);
    } catch (e) {
      cancel();
      if (current()) { this.message = errorText(e as Error); }
    }
  }

  private playbackFilePath(): string {
    if (this.usesFileSelection()) { return this.offlinePath || this.record()?.path || ''; }
    if (!this.downloadPath) { return ''; }
    // An online refresh must keep the selected file until the user chooses another source.
    const selected = this.localRecords().find((record: DownloadRecord) => record.path === this.downloadPath);
    return selected && selected.mediaSourceId !== this.sourceId ? '' : this.downloadPath;
  }

  private async play(restart: boolean = false, version?: MoviePlaybackVersion): Promise<void> {
    if (!this.canPlay() || !this.canAct()) { return; }
    const client = AppService.requireClient(); const token = this.generation;
    this.beginAction();
    const owns = this.playbackAccess();
    // The version dialog is already closed while PlaybackInfo is pending.
    let concealed = false;
    const current = (): boolean => !concealed && owns();
    const read: ClientRead = { current: current };
    this.playRead = read;
    const detach = AppLock.onConceal(() => { concealed = true; read.cancel?.(); });
    let prepared = false;
    try {
      if (this.usingCache && (this.item.Type === 'Series' || this.item.Type === 'Season')) { localDetailRoute(this.item); }
      const selectedPath = this.playbackFilePath();
      const route = version ? await AppService.movieVersionPlayback(this.item, version, restart, read) :
        await AppService.detailPlayback(this.item, this.usingCache ? '' : this.sourceId, this.usingCache, restart, selectedPath, read);
      if (!current() || this.item.PlayAccess === 'None') { return; }
      prepared = true;
      await router.pushUrl({ url: AppRoutes.player, params: route });
    } catch (e) {
      if (!current()) { return; }
      // Navigation failures do not describe the server request.
      if (prepared) { this.message = text('read_error_unknown'); return; }
      const report = new PlaybackPreparationReport(e as Error, AppService.experience?.snapshot().offline);
      this.message = report.summary;
      if (this.usingCache) { this.offlinePlaybackMessage = report.summary; }
      if (report.shareable && !this.usingCache && this.canReportReadFailure()) {
        this.restartOnRetry = restart;
        this.retryVersion = version;
        this.playReport = report;
      }
    } finally {
      detach();
      if (this.playRead === read) { this.playRead = undefined; }
      if (this.current(token, client)) { this.busy = false; }
    }
  }
  private async setFlag(favorite: boolean): Promise<void> {
    if (this.busy || !this.loaded || this.deleted || !this.canAct() ||
      (this.usingCache && !!this.offlinePath && this.record()?.state !== 'complete')) { return; }
    const client = AppService.requireClient(); const token = this.generation; const original = this.item;
    const enabled = favorite ? !original.UserData?.IsFavorite : !original.UserData?.Played;
    this.beginAction();
    const owner = this.detailOwner(client);
    const current = this.playbackAccess();
    try {
      if (this.usingCache && (original.Type === 'Series' || original.Type === 'Season')) { localDetailRoute(original); }
      const queued = await AppService.edit(original, favorite, enabled, this.usingCache);
      if (!this.current(token, client) || !owner() || this.item !== original) { return; }
      const state = AppService.experience?.snapshot('playback');
      if (queued && current()) { this.message = text(state?.syncBlocked ? 'change_queued_blocked' : 'change_queued'); }
      this.item = detailAfterFlag(original, favorite, enabled, state);
    } catch (e) { if (current()) { this.message = errorText(e as Error); } }
    finally { if (this.current(token, client)) { this.busy = false; } }
  }
  private async trailer(): Promise<void> {
    const uri = trailerUrl(this.item);
    if (!uri || this.busy || !this.loaded || this.deleted || !this.canAct()) { return; }
    const client = AppService.requireClient(); const token = this.generation; this.beginAction();
    const current = this.playbackAccess();
    try { await (getContext(this) as common.UIAbilityContext).startAbility({ action: 'ohos.want.action.viewData', uri: uri }); }
    catch (e) { if (current() && uri === trailerUrl(this.item)) { this.message = text('trailer_failed'); } }
    finally { if (this.current(token, client)) { this.busy = false; } }
  }
  private actionLockChanged(): void {
    if (this.locked) {
      this.cancelDetailPosition();
      this.stopChildRestore?.();
      this.childReturn = undefined;
      this.parentScroll = undefined;
      this.cancelDetailRead(true);
      this.readVisit++;
      this.retireActionPrompts();
      this.actionPresentation++;
      this.selectionVisit++;
    } else if (this.resumeDetail) {
      this.resumeInterruptedRead();
      return;
    } else if (this.fromDownloads) {
      this.downloadChanged();
      return;
    }
    if (this.item.Type === 'Season') { this.updateSeasonBatch(); }
  }
  private currentDownloadNetwork(): DownloadNetwork {
    const preference = AppService.experience?.snapshot();
    return downloadNetwork(preference?.downloadMobile, preference?.downloadRoaming);
  }
  private matchesDownloadNetwork(network: DownloadNetwork): boolean {
    const current = this.currentDownloadNetwork();
    return current.mobile === network.mobile && current.roaming === network.roaming;
  }
  private downloadNotice(network: DownloadNetwork): Resource {
    if (network.roaming) { return $r('app.string.download_roaming_confirm'); }
    return network.mobile ? $r('app.string.download_mobile_confirm') : $r('app.string.download_confirm');
  }
  private downloadAccess(): () => boolean {
    const client = this.pageClient;
    const matches = captureSessionIdentity(client?.session);
    const owner = AppService.experience;
    const local = AppService.local;
    const id = this.item.Id;
    const type = this.item.Type;
    const source = this.downloadSource()?.Id;
    const choice = this.downloadNeedsChoice();
    const record = this.downloadRecord();
    const unchanged = record ? downloadRemovalGuard(record) : undefined;
    return (): boolean => client === this.pageClient && matches(client?.session) &&
      owner === AppService.experience && local === AppService.local && id === this.item.Id && type === this.item.Type &&
      source === this.downloadSource()?.Id && record === this.downloadRecord() &&
      (unchanged ? unchanged() : choice === this.downloadNeedsChoice());
  }
  private downloadAction(retry: boolean = false): () => void {
    const visit = this.selectionVisit;
    const revision = this.childrenRevision;
    const target = this.downloadRevision;
    const current = this.downloadAccess();
    return (): void => {
      if (visit === this.selectionVisit && revision === this.childrenRevision &&
        target === this.downloadRevision && current()) { this.download(retry); }
    };
  }
  private download(retry: boolean = false): void {
    if (!this.canAct() || this.busy || this.deleted || !this.canDownload() || (retry && !this.canRetryTransfer())) { return; }
    const token = this.generation;
    const client = AppService.requireClient();
    const current = this.downloadAccess();
    if (!current()) { return; }
    const record = this.downloadRecord();
    const sourceId = this.downloadSource()?.Id ?? '';
    this.retireActionPrompts();
    const removing = !!record && !retry;
    const stopping = canStopDownload(record);
    const network = this.currentDownloadNetwork();
    const presentation = ++this.actionPresentation;
    const cancel = (): void => {
      if (presentation === this.actionPresentation) { this.actionPresentation++; }
    };
    // A closed dialog can authorize one action, only for the item and network it showed.
    const accept = (): boolean => {
      if (presentation !== this.actionPresentation) { return false; }
      this.actionPresentation++;
      if (!this.current(token, client) || !current() || !this.canAct() || this.busy || this.deleted) { return false; }
      return removing || (this.loaded && !this.usingCache && this.item.CanDownload === true && this.matchesDownloadNetwork(network));
    };
    const sources = this.downloadSources ?? this.item.MediaSources;
    if (this.downloadNeedsChoice()) {
      const requestedSource = this.sourceId; const requestedChoice = this.downloadChoiceId;
      const choices: DownloadVersionChoice[] = (sources ?? []).map((source: MediaSource, index: number) => {
        const choice: DownloadVersionChoice = { id: source.Id, label: source.Name || source.Container || text('source_number', index + 1),
          ordinal: text('source_number', index + 1) };
        return choice;
      });
      showDownloadVersionDialog(() => this.getUIContext(), {
        owner: this.downloadDialog, choices: choices, notice: this.downloadNotice(network), onCancel: cancel,
        onSelect: async (id: string) => {
          if (!accept() || this.sourceId !== requestedSource || this.downloadChoiceId !== requestedChoice ||
            !choices.some((choice: DownloadVersionChoice) => choice.id === id) ||
            !chooseDownloadSource(this.downloadSources ?? this.item.MediaSources, id)) { return; }
          this.downloadChoiceId = id; this.updateDownload();
          if (this.downloadRecord()) { this.message = text('download_exists'); return; }
          await this.performDownload(undefined, id, token, client, network);
        } }, this.viewportWidth, this.viewportHeight);
      return;
    }
    if (!record && !sourceId) { this.message = text('no_download_source'); return; }
    showBrandDialog(() => this.getUIContext(), { width: UiLayout.compactDialog(this.viewportHeight) ? UiLayout.dialogWidth(this.viewportWidth) : undefined, height: UiLayout.compactDialog(this.viewportHeight) ? UiLayout.dialogHeightPercent() : undefined, backgroundColor: (this.amoled ? this.palette.amoledBackground : this.palette.raised), backgroundBlurStyle: BlurStyle.NONE, cornerRadius: 20, title: stopping ? $r('app.string.stop_download') : removing ? $r('app.string.remove_download') : network.mobile ? $r('app.string.download') : $r('app.string.download_wifi'),
      cancel: cancel, message: removing ? $r('app.string.remove_download_confirm') : this.downloadNotice(network),
      buttonDirection: UiLayout.compactDialog(this.viewportHeight) && UiLayout.wideDialog(this.viewportWidth) ? DialogButtonDirection.HORIZONTAL : DialogButtonDirection.VERTICAL, buttons: [{ defaultFocus: true, value: $r('app.string.cancel'), fontColor: this.palette.accent, action: cancel }, { value: stopping ? $r('app.string.stop_download') : removing ? $r('app.string.remove') : retry ? $r('app.string.retry') : $r('app.string.download'), fontColor: removing ? this.palette.danger : this.palette.accent, action: async () => {
        if (accept()) { await this.performDownload(record, sourceId, token, client, network, retry); }
      } }]
    }, this.viewportWidth, this.viewportHeight, this.downloadDialog);
  }
  private async performDownload(record: DownloadRecord | undefined, sourceId: string,
    token: number, client: JellyfinClient, network: DownloadNetwork, retry: boolean = false): Promise<void> {
    if (!this.current(token, client) || !this.canAct() || this.busy || this.deleted || !this.canDownload() ||
      (retry && !this.canRetryTransfer()) || this.downloadRecord() !== record || (this.downloadSource()?.Id ?? '') !== sourceId) { return; }
    this.beginAction();
    try {
      if (record && !retry) { await AppService.removeDownload(record); }
      else {
        // Admission may wait for another transfer or a PlaybackInfo request.
        const previous = this.downloadPath;
        const id = this.item.Id;
        const matches = captureSessionIdentity(client.session);
        const expectedSource = record ? record.mediaSourceId : sourceId;
        const outcome = record ? await AppService.retryDownload(record) : await AppService.download(this.item, sourceId, network);
        // A re-download gets a new file. Only follow this admission when the original route has lost its file.
        if (previous && (!record || previous === record.path) && previous === this.downloadPath && outcome?.admittedPath && this.canRecover(token, client) &&
          matches(client.session) && id === this.item.Id && this.downloadSource()?.Id === sourceId &&
          !AppService.downloads.some((row: DownloadRecord) => row.path === previous) &&
          AppService.downloads.some((row: DownloadRecord) => row.path === outcome.admittedPath &&
            MediaIdentity.same(row.id, id) && (!expectedSource || row.mediaSourceId === expectedSource))) {
          this.downloadPath = outcome.admittedPath;
          this.offlinePath = outcome.admittedPath;
        }
        if (outcome && !outcome.preferenceSaved && this.canRecover(token, client)) { this.message = text('download_choice_save_failed'); }
      }
    } catch (e) { if (this.canRecover(token, client)) { this.message = errorText(e as Error); } }
    finally { if (this.current(token, client)) { this.busy = false; this.updateDownload(); } }
  }
  private canDeleteMovie(): boolean {
    return this.loaded && !this.usingCache && !this.deletePermissionStale && this.item.Type === 'Movie' && this.item.CanDelete === true &&
      typeof this.item.Id === 'string' && this.item.Id.trim().length > 0;
  }
  private deleteAction(): () => void {
    const client = this.pageClient;
    const matches = captureSessionIdentity(client?.session);
    const local = AppService.local;
    const id = this.item.Id;
    const visit = this.selectionVisit;
    const revision = this.childrenRevision;
    return (): void => {
      if (visit === this.selectionVisit && revision === this.childrenRevision && id === this.item.Id &&
        client === this.pageClient && local === AppService.local && matches(client?.session)) {
        this.deleteMedia();
      }
    };
  }
  private deleteMedia(): void {
    const client = this.pageClient;
    if (!client || !this.canAct() || this.busy || this.deleted || !this.canDeleteMovie()) { return; }
    const token = this.generation;
    const matches = captureSessionIdentity(client.session);
    if (!matches(client.session)) { return; }
    const local = AppService.local;
    this.downloadDialog.dismiss?.();
    const item = this.item;
    const id = item.Id;
    const presentation = ++this.actionPresentation;
    const ownsMovie = (): boolean => this.current(token, client) && local === AppService.local &&
      matches(client.session) && this.item.Id === id && this.item.Type === 'Movie';
    const cancel = (): void => {
      if (this.actionPresentation === presentation) { this.actionPresentation++; }
    };
    const confirm = async (): Promise<void> => {
      if (this.actionPresentation !== presentation) { return; }
      // Consume this prompt once. A lock or another prompt also invalidates a pending permission check.
      const request = ++this.actionPresentation;
      const allowed = (): boolean => this.actionPresentation === request && ownsMovie() &&
        !this.deleted && this.canDeleteMovie() && this.canAct();
      if (this.busy || !allowed()) { return; }
      this.beginAction();
      // The dialog has closed, but permission and client readiness may still be pending.
      const detach = AppLock.onConceal(() => {
        if (this.actionPresentation === request) { this.actionPresentation++; }
      });
      try {
        await AppService.deleteMedia(item, allowed);
        if (ownsMovie()) {
          const navigate = allowed();
          this.deleted = true;
          if (navigate) { router.back(); }
        }
      } catch (e) {
        const error = e as Error;
        const code = failureCode(error);
        if (allowed()) {
          this.message = errorText(error);
          // A missing target invalidates the displayed grant, but does not confirm this deletion.
          if (code === 'delete_not_allowed' || code === 'api_response_invalid' ||
            authorizationFailure(error) || missingResourceFailure(error)) {
            this.deletePermissionStale = true;
          }
        }
        if (ownsMovie() && code === 'media_deleted_cache_failed') { this.deleted = true; }
      } finally {
        detach();
        if (this.current(token, client)) { this.busy = false; }
      }
    };
    showBrandDialog(() => this.getUIContext(), {
      width: UiLayout.compactDialog(this.viewportHeight) ? UiLayout.dialogWidth(this.viewportWidth) : undefined,
      height: UiLayout.compactDialog(this.viewportHeight) ? UiLayout.dialogHeightPercent() : undefined,
      backgroundColor: this.amoled ? this.palette.amoledBackground : this.palette.raised,
      backgroundBlurStyle: BlurStyle.NONE, cornerRadius: 20,
      title: $r('app.string.server_delete'), message: $r('app.string.server_delete_confirm'), cancel: cancel,
      buttonDirection: UiLayout.compactDialog(this.viewportHeight) && UiLayout.wideDialog(this.viewportWidth) ?
        DialogButtonDirection.HORIZONTAL : DialogButtonDirection.VERTICAL,
      buttons: [
        { defaultFocus: true, value: $r('app.string.cancel'), fontColor: this.palette.accent, action: cancel },
        { value: $r('app.string.server_delete'), fontColor: this.palette.danger, action: confirm }
      ]
    }, this.viewportWidth, this.viewportHeight, this.deleteDialog);
  }
  private rememberChild(client: JellyfinClient, index: number): ChildReturn {
    const season = this.item.Type === 'Season';
    const saved: ChildReturn = {
      rows: this.children, index, owns: this.detailOwner(client), season,
      width: this.viewportWidth, height: this.viewportHeight, scale: this.fontScale
    };
    try {
      // The season header occupies the first vertical row. The horizontal shelf has no header.
      const rect = this.childScroller.getItemRect(index + (season ? 1 : 0));
      const start = season ? rect.y : rect.x;
      if ((season ? rect.height : rect.width) > 0 && Number.isFinite(start)) { saved.offset = -start; }
    } catch (_) {
      // The list may already be detached. Its member identity still applies.
    }
    return saved;
  }

  private childReturnIndex(saved: ChildReturn): number {
    const selected = saved.rows[saved.index];
    const index = this.children.findIndex((row: MediaItem) => MediaIdentity.same(row.Id, selected.Id));
    if (index >= 0) { return index; }
    // Keep the old display order for fallback, even when the refreshed rows were reordered.
    const positions = new Map<string, number>();
    this.children.forEach((row: MediaItem, i: number) => { positions.set(MediaIdentity.key(row.Id), i); });
    for (let i = saved.index + 1; i < saved.rows.length; i++) {
      const next = positions.get(MediaIdentity.key(saved.rows[i].Id));
      if (next !== undefined) { return next; }
    }
    for (let i = saved.index - 1; i >= 0; i--) {
      const previous = positions.get(MediaIdentity.key(saved.rows[i].Id));
      if (previous !== undefined) { return previous; }
    }
    return -1;
  }

  private childScrollStart(visit: number): () => void {
    return (): void => {
      if (visit !== this.readVisit || !this.visible) { return; }
      if (this.item.Type === 'Season' || this.navigation?.series?.[this.seriesDepth]) { this.cancelDetailPosition(); }
      this.scrolledVisit = visit;
      this.stopChildRestore?.();
    };
  }

  private restoreChild(saved: ChildReturn, token: number): void {
    if (saved.cancelled || this.scrolledVisit === this.readVisit || !this.children.length || !saved.owns()) { return; }
    const observer = this.getUIContext().getUIObserver();
    const restore = (): void => {
      if (this.stopChildRestore !== stop) { return; }
      stop();
      if (saved.cancelled || token !== this.generation || !this.canAct() || this.busy || !saved.owns() ||
        this.item.Type !== (saved.season ? 'Season' : 'Series')) { return; }
      const index = this.childReturnIndex(saved);
      if (index < 0) { return; }
      const cell = index + (saved.season ? 1 : 0);
      if (saved.offset !== undefined && saved.width === this.viewportWidth &&
        saved.height === this.viewportHeight && saved.scale === this.fontScale) {
        this.childScroller.scrollToIndex(cell, false, ScrollAlign.START, { extraOffset: LengthMetrics.vp(saved.offset) });
      } else {
        this.childScroller.scrollToIndex(cell, false, ScrollAlign.START);
      }
    };
    const stop = (): void => {
      this.stopChildRestore = undefined;
      observer.off('didLayout', restore);
    };
    this.stopChildRestore = stop;
    observer.on('didLayout', restore);
  }

  private childNavigation(child: MediaItem, index?: number): (item: MediaItem) => void {
    const revision = this.childrenRevision; const id = child.Id; const type = child.Type;
    return (item: MediaItem): void => {
      if (item.Id === id && item.Type === type) { this.openChild(item, revision, index); }
    };
  }
  private async openChild(item: MediaItem, revision?: number, index?: number, resume?: DetailNavigation,
    pending?: DetailNavigation): Promise<void> {
    if (this.leavingTab || !this.canAct() || !this.loaded || this.busy || this.deleted ||
      (revision !== undefined && revision !== this.childrenRevision) ||
      (!(this.nextUp?.Id === item.Id && this.nextUp.Type === item.Type) &&
      !this.children.some((child: MediaItem) => child.Id === item.Id && child.Type === item.Type))) { return; }
    const client = AppService.requireClient(); const token = this.generation;
    this.stopChildRestore?.();
    const route = this.navigation;
    const restored = resume?.series?.[this.seriesDepth];
    const saved = index !== undefined && this.children[index]?.Id === item.Id ?
      this.rememberChild(client, index) : this.seasonAnchor(restored);
    const step = restored ?? this.seriesStep(item, saved);
    if (restored && saved && index !== undefined) { this.applyCardPosition(saved, restored); }
    this.parentScroll = step?.scroll;
    this.childReturn = saved;
    this.beginAction();
    try {
      const downloadedChild = this.fromDownloads && this.children.some((child: MediaItem) => child.Id === item.Id && child.Type === item.Type);
      let params: DetailRoute = this.usingCache || downloadedChild ? localDetailRoute(item, downloadedChild) : { item: item };
      if (route && step) {
        const navigation: DetailNavigation = pending ?? resume ?? { origin: route.origin, visit: route.visit, actor: route.actor,
          steps: route.steps, collection: route.collection, cast: route.cast, castDepth: route.castDepth,
          series: (route.series ?? []).concat([step]) };
        const nested: RootDetailRoute = { item: item, seriesDepth: this.seriesDepth + 1, navigation: navigation };
        params = nested;
      }
      await router.pushUrl({ url: AppRoutes.detail, params: params });
    } catch (e) {
      // Page show may already have handed this intent to a pending refresh.
      if (saved) { saved.cancelled = true; }
      if (this.childReturn === saved) { this.childReturn = undefined; this.parentScroll = undefined; }
      if (this.current(token, client)) { this.message = errorText(e as Error); }
    }
    finally { if (this.current(token, client)) { this.busy = false; } }
  }
  private returnToSeries(route: DetailNavigation, target: MediaItem): boolean {
    // Only Season and NextUp depart from a series. Never jump by URL: every detail shares it.
    const path = route.series;
    if (!path) { return false; }
    for (let depth = this.seriesDepth - 1; depth >= 0; --depth) {
      const step = path[depth];
      if (step.kind !== 'Season' && step.kind !== 'NextUp') { continue; }
      if (!MediaIdentity.same(step.parent, target.Id)) { return true; }
      const stack = this.getUIContext().getRouter();
      const index = stack.getState().index - (this.seriesDepth - depth);
      if (index < 1) { return true; }
      const state = stack.getStateByIndex(index);
      const params = state?.params as RootDetailRoute;
      if (state?.index !== index || params?.item?.Type !== 'Series' || !MediaIdentity.same(params.item.Id, target.Id) ||
        (params.seriesDepth ?? 0) !== depth || params.navigation?.visit !== route.visit ||
        params.navigation.origin !== route.origin) { return true; }
      this.leavingTab = true;
      stack.back(index);
      return true;
    }
    return false;
  }

  private async openSeries(resume?: DetailNavigation, pending?: DetailNavigation): Promise<void> {
    const target = episodeSeriesTarget(this.item);
    const client = this.pageClient;
    if (!target || !client || !this.canAct() || !this.loaded || this.leavingTab ||
      this.busy || this.deleted || (this.navigationOwner && !this.navigationOwner())) { return; }
    if (!target.Name) { target.Name = text('media_series'); }
    const token = this.generation;
    const route = this.navigation;
    const params: RootDetailRoute = { item: target };
    if (route && !this.usingCache && !this.fromDownloads && !this.downloadPath) {
      if (!resume) {
        try { if (this.returnToSeries(route, target)) { return; } }
        catch (e) { this.leavingTab = false; this.message = errorText(e as Error); return; }
      }
      const step: SeriesStep = { parent: MediaIdentity.key(this.item.Id), id: MediaIdentity.key(target.Id),
        kind: 'ParentSeries', scroll: this.readingOffset(), width: this.viewportWidth,
        height: this.viewportHeight, scale: this.fontScale };
      params.seriesDepth = this.seriesDepth + 1;
      params.navigation = pending ?? resume ?? { origin: route.origin, visit: route.visit, steps: route.steps, actor: route.actor,
        collection: route.collection, cast: route.cast, castDepth: route.castDepth,
        series: (route.series ?? []).concat([step]) };
      this.parentScroll = resume ? resume.series?.[this.seriesDepth]?.scroll : step.scroll;
    }
    this.beginAction();
    try {
      await router.pushUrl({ url: AppRoutes.detail, params: params });
    } catch (e) {
      if (this.current(token, client)) {
        this.parentScroll = undefined;
        if (this.canAct() && (!this.navigationOwner || this.navigationOwner())) { this.message = errorText(e as Error); }
      }
    } finally { if (this.current(token, client)) { this.busy = false; } }
  }
  private resumePerson(): boolean {
    const pending = this.pendingCast;
    this.pendingCast = undefined;
    const step = pending?.cast?.[pending.castDepth ?? 0];
    if (!pending || !step || this.usingCache || this.fromDownloads || this.downloadPath ||
      this.item.Type !== step.type || !MediaIdentity.same(this.item.Id, step.parent)) { return false; }
    const person = detailMetadata(this.item).actors.find((p: Person) => MediaIdentity.same(p.Id, step.id));
    if (!person) { return false; }
    this.openPerson(person, pending);
    return true;
  }

  private returnToPerson(route: DetailNavigation, id: string): boolean {
    if (!route.actor && !route.cast) { return false; }
    const stack = this.getUIContext().getRouter();
    for (let index = stack.getState().index - 1; index > 0; --index) {
      const state = stack.getStateByIndex(index);
      const params = state?.params as CastRoute;
      if (state?.index !== index || params?.navigation?.visit !== route.visit ||
        params.navigation.origin !== route.origin) { break; }
      if (params.personId && MediaIdentity.same(params.personId, id)) {
        this.leavingTab = true;
        stack.back(index);
        return true;
      }
    }
    return false;
  }

  private async openPerson(person: Person, resume?: DetailNavigation): Promise<void> {
    if (!this.canAct() || this.deleted || this.leavingTab || (this.navigationOwner && !this.navigationOwner())) { return; }
    const route = this.navigation;
    const token = this.generation;
    const params: CastRoute = { personId: person.Id, personName: person.Name };
    try {
      if (route && !this.usingCache && !this.fromDownloads && !this.downloadPath) {
        if (!this.loaded || this.busy) { return; }
        const current = detailMetadata(this.item).actors.find((p: Person) => MediaIdentity.same(p.Id, person.Id));
        if (!current) { return; }
        params.personId = current.Id;
        params.personName = current.Name;
        if (!resume && this.returnToPerson(route, current.Id)) { return; }
        const depth = route.cast?.length ?? 0;
        this.parentScroll = this.readingOffset();
        if (depth < maxCastSteps) {
          const step: CastStep = { parent: this.item.Id, type: this.item.Type, id: current.Id,
            series: route.series, offset: this.parentScroll };
          params.navigation = { origin: route.origin, visit: route.visit, actor: route.actor, steps: route.steps,
            collection: route.collection, castDepth: depth, cast: resume?.cast ?? (route.cast ?? []).concat([step]),
            offset: resume?.offset, series: resume?.series };
        }
        this.leavingTab = true;
      }
      await router.pushUrl({ url: AppRoutes.actor, params: params });
    } catch (e) {
      if (token === this.generation && this.canAct() && (!this.navigationOwner || this.navigationOwner())) {
        this.leavingTab = false;
        this.parentScroll = undefined;
        this.message = errorText(e as Error);
        if (resume) { this.restoreDetailPosition(token); }
      }
    }
  }

  private canSelectEpisodes(): boolean {
    return this.loaded && !this.busy && !this.usingCache && !this.fromDownloads && !this.deleted && this.item.Type === 'Season' && this.canAct();
  }
  private downloadableEpisode(child: MediaItem): boolean {
    return child.Type === 'Episode' && child.CanDownload === true && !!child.Id &&
      (!child.SeasonId || MediaIdentity.same(child.SeasonId, this.item.Id));
  }
  private downloadableEpisodes(): MediaItem[] {
    if (this.item.Type !== 'Season') { return []; }
    const seen = new Set<string>();
    return this.children.filter((child: MediaItem) => {
      if (!this.downloadableEpisode(child)) { return false; }
      const id = MediaIdentity.key(child.Id);
      if (seen.has(id)) { return false; }
      seen.add(id);
      return true;
    });
  }
  private chosenEpisodes(eligible: MediaItem[]): MediaItem[] {
    const selected = new Set<string>(this.selectedEpisodes);
    return eligible.filter((child: MediaItem) => selected.has(child.Id));
  }
  private selectionAccess(): () => boolean {
    const visit = this.selectionVisit;
    const revision = this.childrenRevision;
    const season = this.item.Id;
    const client = this.pageClient;
    const owner = AppService.experience;
    return (): boolean => visit === this.selectionVisit && revision === this.childrenRevision &&
      season === this.item.Id && client === this.pageClient && owner === AppService.experience && this.canSelectEpisodes();
  }
  private selectionAction(action: () => void): () => void {
    const current = this.selectionAccess();
    return (): void => { if (current()) { action(); } };
  }
  private retireBatchPrompt(): void {
    this.batchPresentation++;
    this.batchStopTargets = undefined;
    this.batchDialog.dismiss?.();
  }
  private toggleEpisodeSelection(): void {
    if (!this.canSelectEpisodes() || !this.downloadableEpisodes().length) { return; }
    this.retireBatchPrompt();
    this.selectionVisit++;
    this.selectingEpisodes = !this.selectingEpisodes;
    this.selectedEpisodes = [];
  }
  private allEpisodesSelected(eligible: MediaItem[]): boolean {
    return eligible.length > 0 && eligible.length === this.selectedEpisodes.length &&
      this.chosenEpisodes(eligible).length === eligible.length;
  }
  private selectAllEpisodes(): void {
    if (!this.selectingEpisodes || !this.canSelectEpisodes()) { return; }
    const eligible = this.downloadableEpisodes();
    this.retireBatchPrompt();
    this.selectedEpisodes = this.allEpisodesSelected(eligible) ? [] : eligible.map((child: MediaItem) => child.Id);
  }
  private episodeSelection(child: MediaItem): (value: boolean) => void {
    const active = this.selectionAccess();
    const id = child.Id;
    return (value: boolean): void => {
      if (!active() || !this.selectingEpisodes ||
        this.selectedEpisodes.includes(id) === value ||
        !this.downloadableEpisodes().some((episode: MediaItem) => episode.Id === id)) { return; }
      this.retireBatchPrompt();
      this.selectedEpisodes = value ? [...this.selectedEpisodes, id] : this.selectedEpisodes.filter((current: string) => current !== id);
    };
  }
  private batchOwner(client: JellyfinClient): () => boolean {
    const matches = captureSessionIdentity(client.session);
    const local = AppService.local;
    const owner = AppService.experience;
    const season = this.item.Id;
    const revision = this.childrenRevision;
    return (): boolean => matches(client.session) && local === AppService.local && owner === AppService.experience &&
      this.item.Type === 'Season' && this.item.Id === season && this.childrenRevision === revision;
  }
  private stopSeasonPreparation(): void {
    const client = this.pageClient;
    if (!client || !this.canAct() || !this.loaded || this.deleted || this.item.Type !== 'Season') { return; }
    const season = this.item.Id;
    const records = AppService.downloads.filter((record: DownloadRecord) => SeasonDownloadBatch.preparing(record, season));
    if (!records.length) { return; }
    const visit = this.generation;
    const ownsBatch = this.batchOwner(client);
    this.retireBatchPrompt();
    const presentation = this.batchPresentation;
    this.batchStopTargets = new Set<DownloadRecord>(records);
    const dismiss = (): void => {
      if (presentation !== this.batchPresentation) { return; }
      this.batchStopTargets = undefined;
      this.batchPresentation++;
    };
    const stop = (): void => {
      if (presentation !== this.batchPresentation) { return; }
      dismiss();
      if (!this.current(visit, client) || !ownsBatch() || !this.canAct() || !this.loaded || this.deleted) { return; }
      try {
        AppService.stopSeasonPreparation(season, records);
        this.batchError = '';
        this.updateSeasonBatch();
      } catch (e) { this.batchError = errorText(e as Error); }
    };
    const compact = UiLayout.compactDialog(this.viewportHeight);
    showBrandDialog(() => this.getUIContext(), {
      width: compact ? UiLayout.dialogWidth(this.viewportWidth) : undefined,
      height: compact ? UiLayout.dialogHeightPercent() : undefined,
      buttonDirection: compact && UiLayout.wideDialog(this.viewportWidth) ? DialogButtonDirection.HORIZONTAL : DialogButtonDirection.VERTICAL,
      backgroundColor: this.amoled ? this.palette.amoledBackground : this.palette.raised,
      backgroundBlurStyle: BlurStyle.NONE, cornerRadius: 20, title: text('stop_download'), cancel: dismiss,
      message: text('download_tab_count', text('download_waiting'), records.length),
      buttons: [{ defaultFocus: true, value: text('cancel'), fontColor: this.palette.accent, action: dismiss },
        { value: text('stop_download'), fontColor: this.palette.danger, action: stop }]
    }, this.viewportWidth, this.viewportHeight, this.batchDialog);
  }

  private batchEpisodes(): void {
    const client = this.pageClient;
    if (!client || !this.selectingEpisodes || !this.canSelectEpisodes()) { return; }
    const ids = this.chosenEpisodes(this.downloadableEpisodes()).map((child: MediaItem) => child.Id);
    if (!ids.length || ids.length !== this.selectedEpisodes.length) { return; }
    const token = this.generation;
    const season = this.item.Id;
    const ownsBatch = this.batchOwner(client);
    const network = this.currentDownloadNetwork();
    const message = network.roaming ? text('batch_download_roaming_confirm', ids.length) :
      network.mobile ? text('batch_download_mobile_confirm', ids.length) : text('batch_download_confirm', ids.length);
    this.retireBatchPrompt();
    const presentation = this.batchPresentation;
    const dismiss = (): void => { if (presentation === this.batchPresentation) { this.batchPresentation++; } };
    showBrandDialog(() => this.getUIContext(), { width: UiLayout.compactDialog(this.viewportHeight) ? UiLayout.dialogWidth(this.viewportWidth) : undefined, height: UiLayout.compactDialog(this.viewportHeight) ? UiLayout.dialogHeightPercent() : undefined, backgroundColor: (this.amoled ? this.palette.amoledBackground : this.palette.raised), backgroundBlurStyle: BlurStyle.NONE, cornerRadius: 20, title: $r('app.string.batch_download'), message: message, cancel: dismiss,
      buttonDirection: UiLayout.compactDialog(this.viewportHeight) && UiLayout.wideDialog(this.viewportWidth) ? DialogButtonDirection.HORIZONTAL : DialogButtonDirection.VERTICAL, buttons: [{ defaultFocus: true, value: text('cancel'), fontColor: this.palette.accent, action: dismiss }, { value: text('download'), fontColor: this.palette.accent, action: async () => {
        if (presentation !== this.batchPresentation) { return; }
        this.batchPresentation++;
        if (!this.current(token, client) || !ownsBatch() || !this.selectingEpisodes || !this.canSelectEpisodes()) { return; }
        if (!this.matchesDownloadNetwork(network)) { return; }
        const chosen = this.chosenEpisodes(this.downloadableEpisodes());
        if (this.selectedEpisodes.length !== ids.length || chosen.length !== ids.length ||
          chosen.some((child: MediaItem, index: number) => child.Id !== ids[index])) { return; }
        this.retireActionPrompts();
        this.busy = true;
        this.batchError = '';
        try {
          const failures = await AppService.batchDownload(chosen, '', season, network);
          if (this.canRecover(token, client) && ownsBatch()) {
            this.updateSeasonBatch();
            // A stopped preparation can leave no status. Do not report removed episodes as processed.
            if (failures.length > (this.batchStatus?.failed ?? 0)) {
              this.batchError = text('batch_result', chosen.length - failures.length, failures.length);
            }
            this.selectedEpisodes = failures;
          }
        } catch (e) {
          if (this.canRecover(token, client) && ownsBatch()) {
            this.batchError = errorText(e as Error);
          }
        } finally { if (this.current(token, client)) { this.busy = false; } }
      } }] }, this.viewportWidth, this.viewportHeight, this.batchDialog);
  }
  private actionWidth(): string { return this.viewportWidth < 400 || this.fontScale > 1.2 ? '100%' : '48%'; }
  @Builder
  private readFailurePanel() {
    Scroll() {
      Column({ space: 16 }) {
        if (this.busy) { BrandState({ label: $r('app.string.loading'), loading: true }) }
        Text(this.message).fontColor(this.palette.danger).fontSize(13).width('100%')
        if (this.readReport && !this.busy) {
          ForEach([this.readReport], (report: ReadErrorReport) => {
            ReadErrorActions({ viewportWidth: this.viewportWidth, viewportHeight: this.viewportHeight,
              report: report, current: this.readFailureAccess(), retry: () => { this.refresh(); } })
          }, () => String(this.generation) + '-' + String(this.readVisit))
        } else if (this.authorizationFailed) {
          BrandButton({ label: $r('app.string.retry'), icon: $r('app.media.menu_sync'), available: !this.busy, onSelect: this.retryAuthorization() })
        }
      }.width('100%').padding(20)
    }.layoutWeight(1).width('100%')
  }

  // Each mounted Text and visibility check must observe the current batch, not a captured count.
  @Builder
  private batchCount(label: string, count: () => number, attention: boolean) {
    if (count() > 0) {
      Text(text('download_tab_count', text(label), count())).fontSize(14)
        .fontColor(attention ? this.palette.danger : this.palette.foreground).margin({ right: 14, bottom: 8 })
    }
  }

  @Builder
  private batchPanel() {
    if (this.batchStatus && this.item.Type === 'Season' && !this.deleted) {
      Column({ space: 8 }) {
        BrandHeading({ label: $r('app.string.download_status'), icon: $r('app.media.detail_download') })
        Flex({ wrap: FlexWrap.Wrap }) {
          this.batchCount('download_waiting', () => this.batchStatus?.waiting ?? 0, false)
          this.batchCount('download_active', () => this.batchStatus?.active ?? 0, false)
          this.batchCount('download_completed', () => this.batchStatus?.completed ?? 0, false)
          this.batchCount('download_failed', () => this.batchStatus?.failed ?? 0, true)
        }.width('100%')
        if (this.batchStatus?.canStop) {
          BrandButton({ label: $r('app.string.stop_download'), icon: $r('app.media.menu_cancel'),
            destructive: true, onSelect: () => this.stopSeasonPreparation() }).width(this.actionWidth())
        }
        if (this.batchRefreshFailed) {
          Text($r('app.string.download_status_refresh_failed')).fontSize(13).fontColor(this.palette.danger).width('100%')
        }
      }.width('100%').padding(16).borderRadius(20).backgroundColor(this.amoled ? this.palette.amoledBackground : this.palette.raised)
        .alignItems(HorizontalAlign.Start)
    }
  }

  private childKey(child: MediaItem): string {
    return `${child.Id}:${child.Name}:${child.UserData?.Played}:${child.ImageTags?.Primary}:${child.ProductionYear}:${child.CommunityRating}:${child.SeriesName}:${child.ParentIndexNumber}:${child.IndexNumber}:${child.IndexNumberEnd}:${child.UserData?.UnplayedItemCount}:${this.childrenRevision}`;
  }
  @Builder
  private childrenPanel() {
    if (this.children.length > 0) {
      Column({ space: 14 }) {
        BrandHeading({ label: this.item.Type === 'Series' ? $r('app.string.seasons') : $r('app.string.episodes'), icon: $r('app.media.nav_library_active') })
        if (this.item.Type === 'Series') {
          List({ space: 12, scroller: this.childScroller }) {
            LazyForEach(this.childSource, (child: MediaItem, index: number) => {
              ListItem() { MediaCard({ item: child, onSelect: this.childNavigation(child, index) }).width(UiLayout.shelfWidth(this.viewportWidth - 32, false, this.fontScale)) }
            }, (child: MediaItem, index: number) => `${this.childKey(child)}:${index}`)
          }.onScrollStart(this.childScrollStart(this.readVisit))
            .onScrollIndex((first: number) => { if (this.visible) { this.firstSeason = first; } })
            .listDirection(Axis.Horizontal).height(UiLayout.shelfHeight(this.viewportWidth - 32, this.fontScale, false)).width('100%')
        } else {
          if (!this.usingCache && !this.fromDownloads && this.downloadableEpisodes().length > 0) {
            // DetailAction stores its callback at creation. Rebind it when the selection or list is replaced.
            ForEach([`${this.selectionVisit}:${this.childrenRevision}`], (_key: string) => {
              Flex({ wrap: FlexWrap.Wrap, justifyContent: FlexAlign.SpaceBetween }) {
                DetailAction({ label: this.selectingEpisodes ? $r('app.string.cancel') : $r('app.string.batch_download'), icon: this.selectingEpisodes ? $r('app.media.menu_cancel') : $r('app.media.detail_download'), available: !this.busy && !this.deleted, onSelect: this.selectionAction(() => this.toggleEpisodeSelection()) }).width(this.actionWidth()).margin({ bottom: 8 })
                if (this.selectingEpisodes) {
                  DetailAction({ label: this.allEpisodesSelected(this.downloadableEpisodes()) ? $r('app.string.select_none') : $r('app.string.select_all'), icon: $r('app.media.nav_check_active'), available: !this.busy && !this.deleted, onSelect: this.selectionAction(() => this.selectAllEpisodes()) }).width(this.actionWidth()).margin({ bottom: 8 })
                  DetailAction({ label: $r('app.string.download'), icon: $r('app.media.detail_download'), primary: true, available: !this.busy && !this.deleted && this.selectedEpisodes.length > 0, onSelect: this.selectionAction(() => this.batchEpisodes()) }).width(this.actionWidth()).margin({ bottom: 8 })
                }
              }.width('100%')
            }, (key: string) => key)
          }
        }
      }.width('100%').padding(16)
        .borderRadius({ topLeft: 20, topRight: 20, bottomLeft: this.item.Type === 'Season' ? 0 : 20, bottomRight: this.item.Type === 'Season' ? 0 : 20 })
        .backgroundColor(this.amoled ? this.palette.amoledBackground : this.palette.raised).alignItems(HorizontalAlign.Start)
    } else if (this.loaded && !this.busy && ['Series', 'Season'].includes(this.item.Type)) {
      BrandState({ label: this.item.Type === 'Series' ? $r('app.string.no_seasons') : $r('app.string.no_episodes'), icon: $r('app.media.nav_library_active') })
    }
  }
  private artworkHeight(): number {
    return Math.min(260, Math.max(140, (this.viewportWidth - 32) * 9 / 16));
  }

  @Builder
  private detailArtwork(series: MediaItem | undefined) {
    Stack({ alignContent: this.item.Type === 'Season' ? Alignment.BottomStart : Alignment.Bottom }) {
      CachedImage({ imageId: series?.Id ?? this.item.Id,
        tag: series ? '' : this.item.Type === 'Episode' ? this.item.ImageTags?.Primary ?? '' : this.item.BackdropImageTags?.[0] ?? '',
        backdrop: this.item.Type !== 'Episode', pixelWidth: PosterImagePolicy.largeWidthPx, radius: 16,
        label: series ? series.Name : this.item.Name,
        artworkDescription: this.item.Type === 'Episode' ? text('artwork_still') : text('artwork_backdrop') })
        .width('100%').height('100%')
      if (this.item.Type === 'Season') {
        Column() {
          CachedImage({ imageId: this.item.Id, tag: this.item.ImageTags?.Primary ?? '', backdrop: false,
            pixelWidth: PosterImagePolicy.mediumWidthPx, radius: 8, label: this.item.Name,
            artworkDescription: text('artwork_poster') })
            .width((this.artworkHeight() - 32) * 2 / 3).height(this.artworkHeight() - 32)
        }.padding(2).backgroundColor(this.palette.surface).borderRadius(10).margin(12)
      }
      if (this.item.Type === 'Episode' && playbackPercent(this.item) > 0) {
        Progress({ value: playbackPercent(this.item), total: 100, type: ProgressType.Linear })
          .color(this.palette.accent).backgroundColor(this.palette.selected).height(4).width('92%').margin({ bottom: 8 })
      }
    }.width('100%').height(this.artworkHeight())
  }

  private dismissCacheAction(visit: number): () => void {
    const client = this.pageClient;
    const id = this.item.Id;
    return () => {
      if (visit === this.readVisit && client === this.pageClient && this.item.Id === id &&
        this.usingCache && !this.deleted && this.canAct()) {
        this.dismissedCacheVisit = visit;
      }
    };
  }

  @Builder
  private detailContent() {
        Column({ space: 18 }) {
          Column({ space: 12 }) {
            this.detailArtwork(seasonSeriesTarget(this.item))
            if (seasonSeriesTarget(this.item)?.Name) {
              Text(seasonSeriesTarget(this.item)?.Name ?? '').fontSize(15).fontColor(this.palette.muted).width('100%')
            }
            Text(episodeTitle(this.item, text)).fontSize(26).fontWeight(FontWeight.Bold).fontColor(this.palette.foreground).width('100%')
            if (episodeSeriesTarget(this.item)) {
              BrandButton({ label: episodeSeriesTarget(this.item)?.Name || $r('app.string.media_series'), icon: $r('app.media.nav_library_active'),
                available: this.loaded && !this.busy && !this.deleted, onSelect: () => this.openSeries() }).id('episodeSeries')
            }
            if (detailMetadata(this.item, this.sourceId).original) {
              Text(detailMetadata(this.item, this.sourceId).original).fontSize(14).fontColor(this.palette.muted).width('100%')
            }
            if (detailMetadata(this.item, this.sourceId, episodePremiereDate(this.item)).summary) {
              Text(detailMetadata(this.item, this.sourceId, episodePremiereDate(this.item)).summary).fontColor(this.palette.muted).fontSize(14).width('100%')
            }
          }.width('100%').alignItems(HorizontalAlign.Start)
          if (this.usingCache && this.dismissedCacheVisit !== this.readVisit) {
            ForEach([this.readVisit], (visit: number) => {
              BrandState({ label: $r('app.string.offline_cache'), onDismiss: this.dismissCacheAction(visit) })
            }, (visit: number) => String(visit))
          }
          if (this.message) { Text(this.message).fontColor(this.palette.danger).fontSize(13).width('100%') }
          if (this.playReport && !this.busy) {
            ForEach([this.playReport], (report: PlaybackPreparationReport) => {
              ReadErrorActions({ viewportWidth: this.viewportWidth, viewportHeight: this.viewportHeight,
                report: report, current: this.playbackAccess(), retry: () => { this.play(this.restartOnRetry, this.retryVersion); } })
            }, () => String(this.playVisit))
          }
          if (this.busy) { BrandState({ label: $r('app.string.loading'), loading: true }) }
          Column({ space: 12 }) {
            BrandHeading({ label: $r('app.string.detail_actions'), icon: $r('app.media.detail_play') })
            ForEach([this.detailActionKey()], (actionKey: string) => {
              BrandButton({ label: this.nextUp && this.item.Type === 'Series' ? $r('app.string.play_next_episode') :
                (this.item.UserData?.PlaybackPositionTicks ?? 0) > 0 ? $r('app.string.continue_play') : $r('app.string.play'), icon: $r('app.media.detail_play'), primary: true, available: this.canPlay(this.playbackDownloadAvailable), onSelect: this.detailAction(actionKey, () => this.requestPlayback()) })
            }, (key: string) => key)
            Flex({ wrap: FlexWrap.Wrap, justifyContent: FlexAlign.SpaceBetween }) {
              ForEach([this.detailActionKey()], (actionKey: string) => {
                if ((this.item.Type === 'Movie' || this.item.Type === 'Episode') && (this.item.UserData?.PlaybackPositionTicks ?? 0) > 0) {
                  DetailAction({ label: $r('app.string.start_over'), icon: $r('app.media.menu_sync'), available: this.canPlay(this.playbackDownloadAvailable), onSelect: this.detailAction(actionKey, () => this.requestPlayback(true)) }).width(this.actionWidth()).margin({ bottom: 8 })
                }
                if (trailerUrl(this.item)) {
                  DetailAction({ label: $r('app.string.trailer'), icon: $r('app.media.detail_film'), available: this.loaded && !this.busy && !this.deleted, onSelect: this.detailAction(actionKey, () => this.trailer()) }).width(this.actionWidth()).margin({ bottom: 8 })
                }
                DetailAction({ label: this.item.UserData?.Played ? $r('app.string.mark_unplayed') : $r('app.string.mark_played'),
                  icon: this.item.UserData?.Played ? $r('app.media.nav_check_active') : $r('app.media.nav_check_muted'), primary: this.item.UserData?.Played ?? false,
                  available: this.loaded && !this.busy && !this.deleted, onSelect: this.detailAction(actionKey, () => this.setFlag(false)) }).width(this.actionWidth()).margin({ bottom: 8 })
                DetailAction({ label: this.item.UserData?.IsFavorite ? $r('app.string.unfavorite') : $r('app.string.favorite'),
                  icon: this.item.UserData?.IsFavorite ? $r('app.media.detail_heart_filled') : $r('app.media.detail_heart'), primary: this.item.UserData?.IsFavorite ?? false,
                  available: this.loaded && !this.busy && !this.deleted, onSelect: this.detailAction(actionKey, () => this.setFlag(true)) }).width(this.actionWidth()).margin({ bottom: 8 })
              }, (key: string) => key)
              ForEach([`${this.selectionVisit}:${this.childrenRevision}:${this.downloadRevision}`], (_key: string) => {
                if (this.canDownload()) {
                  DetailAction({ label: this.downloadRecord() ? (this.downloadActive || canStopDownload(this.downloadRecord()) ?
                    $r('app.string.stop_download') : $r('app.string.remove_download')) : $r('app.string.download'),
                    icon: this.downloadRecord() ? $r('app.media.detail_remove') : $r('app.media.detail_download'), destructive: !!this.downloadRecord(), available: !this.busy && !this.deleted, onSelect: this.downloadAction() }).width(this.actionWidth()).margin({ bottom: 8 })
                }
              }, (key: string) => key)
              if (this.canDeleteMovie()) {
                ForEach([`${this.selectionVisit}:${this.childrenRevision}:${this.item.Id}`], (_key: string) => {
                  DetailAction({ label: $r('app.string.server_delete'), icon: $r('app.media.detail_trash'), destructive: true,
                    available: !this.busy && !this.deleted, onSelect: this.deleteAction() }).width(this.actionWidth()).margin({ bottom: 8 })
                }, (key: string) => key)
              }
            }.width('100%')
          }.width('100%').alignItems(HorizontalAlign.Start).padding(16).borderRadius(20).backgroundColor((this.amoled ? this.palette.amoledBackground : this.palette.raised))
          if (this.downloadState) {
            Column({ space: 6 }) {
              Row({ space: 8 }) {
                if (this.downloadActive && this.transferPercent === undefined) {
                  LoadingProgress().id('detailTransferProgress').color(this.palette.accent)
                    .width(24).height(24).flexShrink(0).accessibilityLevel('no')
                }
                Text(this.downloadState).fontSize(13).fontColor(this.palette.muted).layoutWeight(1)
              }.width('100%')
              // Records change in place. Re-evaluate visibility with each new transfer target.
              ForEach([`${this.selectionVisit}:${this.childrenRevision}:${this.downloadRevision}`], (_key: string) => {
                if (this.canRetryTransfer()) {
                  BrandButton({ label: $r('app.string.retry'), icon: $r('app.media.menu_sync'), primary: true,
                    available: !this.busy, onSelect: this.downloadAction(true) })
                }
              }, (key: string) => key)
              if (this.downloadActive && this.transferPercent !== undefined) {
                Progress({ value: this.transferPercent ?? 0, total: 100, type: ProgressType.Linear })
                  .id('detailTransferProgress').color(this.palette.accent).width('100%')
              }
            }.width('100%')
          }
          ForEach([`${this.downloadRevision}:${this.offlineVersionRevision}`], (_key: string) => {
            if (this.canDownload()) { Text(this.downloadNeedsChoice() ? $r('app.string.download_choose_version') : $r('app.string.download_target_version', this.downloadLabel())).fontSize(13).fontColor(this.palette.muted).width('100%') }
          }, (key: string) => key)
          if (!this.usingCache && (this.item.Type === 'Movie' || this.item.Type === 'Episode') && (this.item.MediaSources?.length ?? 0) > 1) {
            Column({ space: 12 }) {
              BrandHeading({ label: $r('app.string.media_versions'), icon: $r('app.media.nav_library_active') })
              Flex({ wrap: FlexWrap.Wrap, justifyContent: FlexAlign.SpaceBetween }) {
                ForEach(this.item.MediaSources ?? [], (source: MediaSource, index: number) => {
                  BrandButton({ label: source.Name || $r('app.string.source_number', index + 1), icon: $r('app.media.nav_library_active'),
                    primary: (this.sourceId || (this.item.Type === 'Movie' ? '' : this.item.MediaSources?.[0]?.Id)) === source.Id,
                    available: !this.busy && !this.deleted,
                    onSelect: this.serverVersionAction(source) }).width(this.actionWidth()).margin({ bottom: 8 })
                }, (source: MediaSource) => `${this.selectionVisit}:${this.childrenRevision}:${source.Id}:${source.Name}`)
              }.width('100%')
            }.width('100%').alignItems(HorizontalAlign.Start).padding(16).borderRadius(20).backgroundColor((this.amoled ? this.palette.amoledBackground : this.palette.raised))
          }
          ForEach([this.offlineVersionRevision], (revision: number) => {
            if (this.usingCache && this.localRecords().length && (this.item.Type === 'Movie' || this.item.Type === 'Episode')) {
              Column({ space: 12 }) {
                BrandHeading({ label: $r('app.string.offline_versions'), icon: $r('app.media.menu_offline') })
                Flex({ wrap: FlexWrap.Wrap, justifyContent: FlexAlign.SpaceBetween }) {
                  ForEach(this.localRecords(), (record: DownloadRecord) => {
                    BrandButton({ label: this.version(record), icon: $r('app.media.menu_offline'), primary: this.record()?.path === record.path,
                      available: !this.busy && !this.deleted, onSelect: this.offlineVersionAction(record) }).width(this.actionWidth()).margin({ bottom: 8 })
                  }, (record: DownloadRecord) => `${this.selectionVisit}:${this.childrenRevision}:${record.path}:${record.mediaSourceId}`)
                }.width('100%')
              }.width('100%').padding(16).borderRadius(20).backgroundColor((this.amoled ? this.palette.amoledBackground : this.palette.raised))
            }
          }, (revision: number) => revision.toString())
          DetailMetadataPanel({ item: this.metadataItem(), viewportWidth: this.viewportWidth, viewportHeight: this.viewportHeight, sourceId: this.usingCache ? this.record()?.mediaSourceId ?? '' : this.sourceId, stacked: this.viewportWidth < 400 || this.fontScale > 1.2,
            onPerson: (person: Person) => this.openPerson(person) })
          if (this.nextUp) {
            Column({ space: 12 }) {
              BrandHeading({ label: $r('app.string.next_up'), icon: $r('app.media.player_next') })
              ForEach([this.nextUp], (episode: MediaItem) => {
                MediaCard({ item: episode, wide: true, onSelect: this.childNavigation(episode) }).width('100%')
              }, (episode: MediaItem) => `${episode.Id}:${this.childrenRevision}`)
            }.width('100%').padding(16).borderRadius(20).backgroundColor((this.amoled ? this.palette.amoledBackground : this.palette.raised)).alignItems(HorizontalAlign.Start)
          }
          if (this.batchError && this.item.Type === 'Season' && !this.deleted) {
            Text(this.batchError).fontColor(this.palette.danger).fontSize(13).width('100%')
          }
          this.batchPanel()
          this.childrenPanel()
        }.padding({ top: 16, left: 16, right: 16, bottom: this.item.Type === 'Season' && this.children.length ? 0 : 16 }).width('100%')
  }

  @Builder
  private seasonList() {
    // A single vertical List keeps the header scrollable and gives episodes a bounded viewport.
    List({ scroller: this.childScroller }) {
      ListItem() { this.detailContent() }
      LazyForEach(this.childSource, (child: MediaItem, index: number) => {
        ListItem() {
          Column({ space: 8 }) {
            if (this.selectingEpisodes) {
              Row({ space: 8 }) {
                Checkbox().select(this.selectedEpisodes.includes(child.Id)).selectedColor(this.palette.action).enabled(!this.busy && !this.deleted && this.downloadableEpisode(child)).onChange(this.episodeSelection(child))
                Text(episodeTitle(child, text)).fontSize(14).fontColor(this.palette.foreground).layoutWeight(1)
              }.width('100%')
            }
            MediaCard({ item: child, wide: true, seasonEpisode: true, onSelect: this.childNavigation(child, index) }).width('100%')
          }.width('100%')
            .padding({ left: 16, right: 16, bottom: index === this.children.length - 1 ? 16 : 14 })
            .borderRadius({ bottomLeft: index === this.children.length - 1 ? 20 : 0, bottomRight: index === this.children.length - 1 ? 20 : 0 })
            .backgroundColor(this.amoled ? this.palette.amoledBackground : this.palette.raised)
        }.padding({ left: 16, right: 16, bottom: index === this.children.length - 1 ? 16 : 0 })
      }, (child: MediaItem, index: number) => `${this.childKey(child)}:${index}`)
    }.layoutWeight(1).width('100%').onScrollStart(this.childScrollStart(this.readVisit))
  }

  build() {
    Column() {
      if (this.locked) { PinGate() }
        else if (this.authorizationFailed || this.readReport) {
          Column() {
            BrandHeader({ label: $r('app.string.media_detail'), refreshable: true, available: !this.busy && !this.deleted, onRefresh: () => this.refresh(), onBack: () => router.back() }).padding({ left: 16, right: 16, top: 8, bottom: 8 })
            this.readFailurePanel()
          }.width('100%').layoutWeight(1).backgroundColor((this.amoled ? this.palette.amoledBackground : this.palette.background))
        }
      else {
    Column() {
      BrandHeader({ label: $r('app.string.media_detail'), refreshable: true, available: !this.busy && !this.deleted, onRefresh: () => this.refresh(), onBack: () => router.back() }).padding({ left: 16, right: 16, top: 8, bottom: 8 })
      if (this.item.Type === 'Season') {
        this.seasonList()
      } else {
        Scroll(this.detailScroller) { this.detailContent() }.layoutWeight(1).width('100%').align(Alignment.TopStart)
          .onScrollStart(this.detailScrollStart(this.readVisit))
      }
    }.width('100%').layoutWeight(1).backgroundColor((this.amoled ? this.palette.amoledBackground : this.palette.background))
      }
      if (!this.locked && this.navigation) {
        ForEach([this.readVisit], (_visit: number) => {
          MainNavigation({ tab: this.navigation!.origin, offline: this.offlineTab, onSelect: this.tabAction() })
        }, (visit: number) => 'tabs-' + visit)
      }
    }.width('100%').height('100%').onAreaChange((_old: Area, area: Area) => { this.viewportWidth = Number.parseFloat(String(area.width)); this.viewportHeight = Number.parseFloat(String(area.height)); })
  }
}
