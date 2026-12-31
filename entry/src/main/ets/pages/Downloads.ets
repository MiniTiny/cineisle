import { AppRoutes, SearchRoute, MainTab, PersonalRoute, PersonalReturn, personalRoute, ListAnchor, PersonalStep, DetailNavigation } from '../utils/Navigation';
import { MainNavigation } from '../components/MainNavigation';
import { LengthMetrics } from '@ohos.arkui.node';
import { UiPalette } from '../utils/UiPalette';
import { MediaIdentity } from '../utils/MediaIdentity';
import { canRetryDownload, canStopDownload, downloadRemovalGuard, downloadVersion } from '../utils/DownloadIdentity';
import { episodeTitle, playbackPercent } from '../utils/MediaPresentation';
import { downloadFailureMessage } from '../utils/DownloadFailureText';
import { DownloadActivity } from '../utils/DownloadActivity';
import { downloadActivityText } from '../utils/DownloadActivityText';
import { downloadRefreshIntervalMs } from '../utils/DownloadRefresh';
import { DownloadCategory, DownloadRow, downloadCategoryCounts, downloadRows, downloadedSeasons, downloadedEpisodes, downloadRowName, seasonIndex, savedDownloadParent } from '../utils/DownloadOverview';
import { captureSessionIdentity } from '../utils/Accounts';
import { BrandDialogOwner, showBrandDialog } from '../components/CompactDialog';
import { ListDataSource } from '../components/MediaGridDataSource';
import { BrandState } from '../components/BrandState';
import { BrandHeader } from '../components/BrandHeader';
import { BrandHeading } from '../components/BrandHeading';
import { BrandButton } from '../components/BrandButton';
import { UiLayout } from '../utils/UiLayout';
import { PinGate } from '../components/PinGate';
import router from '@ohos.router';
import { DownloadRecord, MediaItem } from '../model/Models';
import { AppService } from '../service/AppService';
import { DownloadedMedia } from '../service/DownloadedMedia';
import { mediaFileSize } from '../utils/DetailPresentation';
import { DetailRoute, downloadDetailRoute, localDetailRoute } from '../service/DetailData';
import { CachedImage } from '../components/CachedImage';
import { DownloadArtwork, DownloadViewing, offlineDetailItems } from '../utils/OfflineDetails';
import { AppLock } from '../service/AppLock';
import { ExperienceState } from '../utils/Experience';
import { connectionFailure } from '../utils/Failures';
import { ClientRead, JellyfinClient } from '../service/JellyfinClient';
import { errorText, text } from '../utils/Strings';

interface DownloadBrowserRoute {
  seriesId?: string;
  seasonId?: string;
  serverId?: string;
  userId?: string;
  navigation?: PersonalRoute;
}

interface DownloadDetailRoute extends DetailRoute { navigation?: DetailNavigation }

@Entry
@Component
struct Downloads {
  @StorageLink('cineIslePalette') palette: UiPalette = new UiPalette();
  @StorageLink('cineIsleAmoled') amoled: boolean = false;
  @StorageLink('cineIsleLandscape') landscape: boolean = false;
  @StorageLink('cineIsleFontScale') fontScale: number = 1;
  @State viewportWidth: number = 360;
  @State viewportHeight: number = 800;
  @StorageLink('cineIsleLocked') @Watch('lockChanged') locked: boolean = true;
  @StorageLink('cineIsleCatalogRevision') @Watch('catalogUpdated') catalogRevision: number = 0;
  @State records: DownloadRecord[] = [];
  private readonly scroller: Scroller = new Scroller();
  private readonly rowSource: ListDataSource<DownloadRow> = new ListDataSource<DownloadRow>();
  @State private emptyRows: boolean = true;
  @State private overview: string = '';
  @State private categoryCounts: Map<string, number> = new Map<string, number>();
  @State category: DownloadCategory = 'active';
  @State message: string = '';
  @State busy: boolean = false;
  @State refreshFailed: boolean = false;
  @State refreshBusy: boolean = false;
  @State private offerOffline: boolean = false;
  @State private switchedOffline: boolean = false;
  @State private connectionMessage: string = '';
  private listVisible: boolean = false;
  private connection?: ClientRead;
  @State changing: string[] = [];
  private client: JellyfinClient | undefined = undefined;
  private visible: boolean = false;
  @State private searchOpening: boolean = false;
  @State searchRevision: number = 0;
  private personal?: PersonalRoute;
  private pendingRoute?: PersonalRoute;
  @State private offlineTab: boolean = false;
  private categoryChosen: boolean = false;
  @State recordsRevision: number = 0;
  private actionRevision: number = 0;
  @State listRevision: number = 0;
  private readonly removalDialog: BrandDialogOwner = {};
  private removalCurrent?: () => boolean;
  private invalidateRemoval(): void {
    this.removalCurrent = undefined;
    this.removalDialog.dismiss?.();
  }
  private invalidateTaskActions(): void { ++this.listRevision; this.invalidateRemoval(); }
  private viewing: DownloadViewing = new DownloadViewing();
  private recordOwners: Map<string, DownloadRecord> = new Map<string, DownloadRecord>();
  private recordVersions: Map<string, number> = new Map<string, number>();
  private generation: number = 0;
  private seriesId: string = '';
  private seasonId: string = '';
  private invalidBrowser: boolean = false;
  private changed: () => void = () => {
    if (this.visible) { this.updateRecords(); }
  };
  private timer: number = -1;
  private pollVersion: number = 0;
  aboutToAppear(): void {
    this.client = AppService.client;
    const route = router.getParams() as DownloadBrowserRoute | undefined;
    if (route?.seriesId !== undefined || route?.seasonId !== undefined) {
      this.invalidBrowser = !this.client || typeof route.seriesId !== 'string' || !/^[a-zA-Z0-9-]+$/.test(route.seriesId) ||
        (route.seasonId !== undefined && (typeof route.seasonId !== 'string' || !/^[a-zA-Z0-9-]+$/.test(route.seasonId))) ||
        route.serverId !== this.client?.session.serverId || route.userId !== this.client?.session.userId;
      if (!this.invalidBrowser) { this.seriesId = route.seriesId!; this.seasonId = route.seasonId ?? ''; }
    }
    if (!this.invalidBrowser) {
      this.prepareRoute(personalRoute(this.seriesId ? route?.navigation : route));
      const saved = this.personal?.anchor?.filter;
      if (saved === 'active' || saved === 'complete' || saved === 'failed') {
        this.category = saved;
        this.categoryChosen = true;
      }
    }
    this.updateRecords();
    if (this.seriesId) { this.category = 'complete'; this.categoryChosen = true; }
  }
  onPageShow(): void {
    if (this.personal) { this.offlineTab = AppService.experience?.snapshot().offline ?? false; }
    this.searchOpening = false;
    if (this.client && this.client !== AppService.client) {
      this.onPageHide();
      this.records = [];
      this.categoryCounts.clear();
      this.publishRows([]);
      router.back();
      return;
    }
    this.visible = true;
    AppService.subscribeDownloads(this.changed); this.changed();
    if (!this.resumeRoute()) { this.restoreTab(); }
    this.startPolling();
    this.checkConnection();
  }
  onPageHide(): void {
    this.pendingRoute = undefined;
    this.visible = false;
    this.endConnectionCheck();
    this.invalidateTaskActions();
    this.viewing = new DownloadViewing();
    this.invalidateNavigation();
    AppService.unsubscribeDownloads(this.changed);
    this.stopPolling();
  }
  private stopPolling(): void {
    ++this.pollVersion;
    if (this.timer >= 0) { clearInterval(this.timer); this.timer = -1; }
  }
  private startPolling(): void {
    this.stopPolling();
    if (!this.client || !this.currentPage()) { return; }
    const version = this.pollVersion;
    const local = AppService.local;
    this.timer = setInterval(() => {
      // A queued tick can outlive clearInterval and the next visit can reuse its timer ID.
      if (version !== this.pollVersion || local !== AppService.local || !this.currentPage()) { return; }
      AppService.pollDownloads();
    }, downloadRefreshIntervalMs);
  }
  aboutToDisappear(): void { this.onPageHide(); }
  private invalidateNavigation(): void {
    this.cancelTabRestore?.();
    ++this.searchRevision;
    ++this.generation;
    this.searchOpening = false;
    this.busy = false;
  }
  private lockChanged(): void {
    this.invalidateTaskActions();
    if (this.locked) {
      this.pendingRoute = undefined;
      this.stopPolling();
      this.invalidateNavigation();
      this.listVisible = false;
      this.endConnectionCheck();
    } else if (this.visible) {
      this.startPolling();
    }
  }

  private endConnectionCheck(): void {
    const read = this.connection;
    this.connection = undefined;
    read?.cancel?.();
    this.offerOffline = false;
    this.switchedOffline = false;
    this.connectionMessage = '';
  }

  // The list and the page can become visible in either order. Task polling never starts a probe.
  private async checkConnection(): Promise<void> {
    const client = this.client;
    const store = AppService.experience;
    if (!client || !store || !this.listVisible || this.seriesId || this.connection || !this.currentPage()) { return; }
    const matches = captureSessionIdentity(client.session);
    const read: ClientRead = {
      current: (): boolean => this.connection === read && this.currentPage() && client === this.client &&
        matches(client.session) && store === AppService.experience
    };
    this.connection = read;
    try {
      if (!read.current() || store.snapshot().offline) { return; }
      try {
        await client.checkServerConnection(read);
      } catch (e) {
        if (read.current() && connectionFailure(e as Error) && !store.snapshot().offline) {
          this.offerOffline = true;
        }
      }
    } catch (e) {
      if (read.current()) { this.connectionMessage = errorText(e as Error); }
    }
  }

  private offlineAction(): () => void {
    const read = this.connection;
    const store = AppService.experience;
    return () => {
      if (!store || !read?.current() || !this.offerOffline) { return; }
      try {
        const saved = store.update((next: ExperienceState) => {
          next.offline = true;
        }, (latest: ExperienceState) => read.current() && !latest.offline);
        if (!read.current()) { return; }
        this.switchedOffline = saved.offline;
        this.offlineTab = saved.offline;
        this.offerOffline = !saved.offline;
        this.connectionMessage = '';
      } catch (e) {
        if (!read.current()) { return; }
        // A close error can follow an atomic rename. Show only the mode confirmed on disk.
        try { this.switchedOffline = store.snapshot().offline; } catch (_) { /* Keep the last confirmed mode. */ }
        this.offerOffline = !this.switchedOffline;
        this.connectionMessage = errorText(e as Error);
      }
    };
  }

  private categoryCount(category: DownloadCategory): number { return this.categoryCounts.get(category) ?? 0; }
  private catalogUpdated(): void {
    if (this.visible && AppService.snapshot?.items !== this.viewing.items) { this.updateRecords(); }
  }
  private updateRecords(): void {
    if (this.client !== AppService.client) { return; }
    const items = AppService.snapshot?.items;
    if (items && items !== this.viewing.items) { this.viewing = new DownloadViewing(items); }
    if (this.removalCurrent && !this.removalCurrent()) { this.invalidateRemoval(); }
    this.refreshFailed = AppService.downloadRefreshFailed === true;
    this.refreshBusy = AppService.downloadRefreshBusy === true;
    // Restored records can have identical fields and new identity; renew their action callbacks.
    const owners = new Map<string, DownloadRecord>();
    const versions = new Map<string, number>();
    AppService.downloads.forEach((record: DownloadRecord) => {
      const version = this.recordOwners.get(record.path) === record ? this.recordVersions.get(record.path) : undefined;
      owners.set(record.path, record);
      versions.set(record.path, version ?? ++this.actionRevision);
    });
    this.recordOwners = owners;
    this.recordVersions = versions;
    this.recordsRevision++;
    this.records = [...AppService.downloads];
    if (!this.seriesId && !this.invalidBrowser) { this.categoryCounts = downloadCategoryCounts(this.records, this.viewing); }
    if (!this.categoryChosen) {
      this.category = this.categoryCount('active') > 0 ? 'active' : this.categoryCount('failed') > 0 ? 'failed' : 'complete';
      this.categoryChosen = true;
    }
    this.publishRows(!this.seriesId && !this.categoryCount(this.category) ? [] : this.visibleRows());
  }
  private publishRows(rows: DownloadRow[]): void {
    this.emptyRows = rows.length === 0;
    const first = rows[0]?.records[0];
    const parent = first && this.seriesId ? this.viewing.parent(this.seriesId, this.seasonId) ??
      savedDownloadParent(first, this.seriesId, this.seasonId) : undefined;
    this.overview = parent?.Overview ?? '';
    this.rowSource.replace(rows);
  }
  private firstRow: number = 0;
  private cancelTabRestore?: () => void;

  private filterRows(): number {
    if (this.seriesId) { return 1; }
    return UiLayout.separateFilters(this.viewportHeight, this.landscape) ? 0 : 1;
  }

  private positionKey(row: DownloadRow): string {
    if (row.seasonId) { return 'season:' + MediaIdentity.key(row.seasonId); }
    if (row.seriesId) { return 'series:' + MediaIdentity.key(row.seriesId); }
    const record = row.records[0];
    return this.category === 'complete' ? 'item:' + MediaIdentity.key(record.id) : this.recordKey(record);
  }

  private downloadAnchor(): ListAnchor {
    const anchor: ListAnchor = { ids: [], filter: this.category };
    const index = this.firstRow - this.filterRows();
    if (index < 0 || index >= this.rowSource.totalCount()) { return anchor; }
    for (const i of [index, index + 1, index - 1]) {
      if (i >= 0 && i < this.rowSource.totalCount()) { anchor.ids.push(this.positionKey(this.rowSource.getData(i))); }
    }
    try {
      const rect = this.scroller.getItemRect(this.firstRow);
      if (rect.height > 0 && Number.isFinite(rect.y)) { anchor.offset = -rect.y; }
    } catch (_) {
      // The list may have detached. Its media identities are sufficient to find the row.
    }
    return anchor;
  }

  private restoreTab(): void {
    const anchor = this.personal?.anchor;
    if (!this.personal || !anchor) { return; }
    this.personal.anchor = undefined;
    if (!anchor.ids.length || !this.currentPage() || anchor.filter !== this.category) { return; }
    const observer = this.getUIContext().getUIObserver();
    const visit = this.searchRevision;
    const matches = captureSessionIdentity(this.client?.session, true);
    const restore = (): void => {
      if (this.cancelTabRestore !== cancel) { return; }
      cancel();
      if (!this.currentPage() || visit !== this.searchRevision || !matches(this.client?.session) ||
        anchor.filter !== this.category) { return; }
      for (const id of anchor.ids) {
        for (let i = 0; i < this.rowSource.totalCount(); i++) {
          if (this.positionKey(this.rowSource.getData(i)) !== id) { continue; }
          this.firstRow = i + this.filterRows();
          if (anchor.offset === undefined) { this.scroller.scrollToIndex(this.firstRow, false, ScrollAlign.START); }
          else {
            this.scroller.scrollToIndex(this.firstRow, false, ScrollAlign.START, { extraOffset: LengthMetrics.vp(anchor.offset) });
          }
          return;
        }
      }
    };
    const cancel = (): void => {
      this.cancelTabRestore = undefined;
      observer.off('didLayout', restore);
    };
    this.cancelTabRestore = cancel;
    observer.on('didLayout', restore);
  }

  private selectCategory(category: DownloadCategory): void {
    if (!this.visible || this.locked || !AppLock.permit() || this.client !== AppService.client) { return; }
    this.categoryChosen = true;
    if (category === this.category) { this.invalidateRemoval(); return; }
    this.invalidateTaskActions();
    this.cancelTabRestore?.();
    this.firstRow = 0;
    this.category = category;
    this.publishRows(this.visibleRows());
    // Only a new category resets the viewport. Transfer progress keeps the current position.
    this.scroller.scrollTo({ xOffset: 0, yOffset: 0 });
  }
  private refreshRetry(): () => Promise<void> {
    const generation = this.generation; const client = this.client;
    return async () => {
      if (!client || generation !== this.generation || client !== this.client || !this.currentPage() || this.busy ||
        AppService.downloadRefreshBusy || !this.refreshFailed) { return; }
      try { await AppService.pollDownloads(); }
      catch (_) {
        if (generation === this.generation && client === this.client && this.currentPage()) { this.refreshFailed = true; }
      }
    };
  }
  private categoryLabel(category: DownloadCategory): string {
    const key = category === 'active' ? 'download_active' : category === 'complete' ? 'download_completed' : 'download_failed';
    return text('download_tab_count', text(key), this.categoryCount(category));
  }
  private visibleRows(): DownloadRow[] {
    if (this.invalidBrowser) { return []; }
    return this.seasonId ? downloadedEpisodes(this.records, this.seriesId, this.seasonId, this.viewing) :
      this.seriesId ? downloadedSeasons(this.records, this.seriesId, this.viewing) : downloadRows(this.records, this.category, this.viewing);
  }
  private rowTitle(row: DownloadRow): string {
    const name = downloadRowName(row);
    if (this.seasonId && !row.seriesId) { return episodeTitle(row.episode ?? row.records[0].item, text); }
    if (name || !row.seriesId) { return name; }
    return row.seasonId ? seasonIndex(row) === Number.MAX_SAFE_INTEGER ? text('media_season') : text('season_number', seasonIndex(row)) : text('media_series');
  }
  private browserTitle(): string {
    if (!this.seriesId) { return text('downloads'); }
    const rows = this.seasonId ? downloadedSeasons(this.records, this.seriesId, this.viewing).filter((row: DownloadRow) => MediaIdentity.same(row.seasonId, this.seasonId)) :
      downloadRows(this.records, 'complete', this.viewing).filter((row: DownloadRow) => MediaIdentity.same(row.seriesId, this.seriesId));
    return rows.length ? this.rowTitle(rows[0]) : text(this.seasonId ? 'media_season' : 'media_series');
  }
  private browserOverview(): string {
    return this.overview;
  }
  private async navigate(push: () => Promise<void>): Promise<void> {
    if (this.searchOpening || this.busy || !this.currentPage()) { return; }
    const generation = this.generation;
    const visit = this.listRevision;
    this.busy = true;
    this.message = '';
    try { await push(); }
    catch (e) {
      if (generation === this.generation && visit === this.listRevision && this.currentPage()) {
        this.message = errorText(e as Error);
        this.restoreTab();
      }
    } finally {
      if (generation === this.generation) { this.busy = false; }
    }
  }
  private prepareRoute(route?: PersonalRoute): void {
    if (!route) { return; }
    const steps = route.steps ?? [];
    const depth = this.seasonId ? 2 : this.seriesId ? 1 : 0;
    if (this.seriesId && (!steps[0]?.folder || steps[0].key !== 'series:' + MediaIdentity.key(this.seriesId))) { return; }
    if (this.seasonId && (!steps[1]?.folder || steps[1].key !== 'season:' + MediaIdentity.key(this.seasonId))) { return; }
    // Each page owns only its ancestors. Its child may be opened once, after refreshing the rows.
    this.personal = { origin: route.origin, visit: route.visit, steps: steps.slice(0, depth),
      anchor: steps[depth]?.anchor ?? route.anchor };
    if (steps.length > depth) { this.pendingRoute = route; }
  }

  private fileKey(record: DownloadRecord): string {
    return record.item.Type + ':' + this.recordKey(record);
  }

  private resumeRoute(): boolean {
    const route = this.pendingRoute;
    this.pendingRoute = undefined;
    const step = route?.steps?.[this.personal?.steps?.length ?? 0];
    if (!route || !step || !this.currentPage() || this.category !== 'complete' || step.anchor.filter !== this.category) {
      return false;
    }
    for (const row of this.visibleRows()) {
      if (row.seriesId && this.positionKey(row) === step.key) {
        if (step.folder) { this.openGroup(row, route); }
        else if (this.parentItem(row)) { this.parentDetails(row, route); }
        else { return false; }
        return true;
      }
      if (!row.seriesId && !step.folder) {
        const record = row.records.find((value: DownloadRecord) => this.fileKey(value) === step.key);
        if (!record || !this.currentRecord(record)) { continue; }
        this.details(record, route);
        return true;
      }
    }
    return false;
  }

  private childRoute(key: string, folder: boolean): PersonalRoute | undefined {
    const page = this.personal;
    if (!page) { return undefined; }
    const step: PersonalStep = { key: key, folder: folder, anchor: this.downloadAnchor() };
    return { origin: page.origin, visit: page.visit, steps: (page.steps ?? []).concat([step]) };
  }

  private pushDetail(params: DetailRoute, route?: PersonalRoute): Promise<void> {
    if (route) {
      const navigation: DetailNavigation = { origin: route.origin, visit: route.visit, steps: route.steps, offset: route.offset };
      const child: DownloadDetailRoute = { item: params.item, downloadGroup: params.downloadGroup,
        downloadPath: params.downloadPath, navigation: navigation };
      return router.pushUrl({ url: AppRoutes.detail, params: child });
    }
    return router.pushUrl({ url: AppRoutes.detail, params: params });
  }

  private async openGroup(row: DownloadRow, resume?: PersonalRoute): Promise<void> {
    if (!this.currentRow(row) || this.seasonId || !row.seriesId) { return; }
    const params: DownloadBrowserRoute = { seriesId: row.seriesId, serverId: this.client!.session.serverId, userId: this.client!.session.userId };
    if (this.seriesId) { params.seasonId = row.seasonId; }
    if (this.personal) { params.navigation = resume ?? this.childRoute(this.positionKey(row), true); }
    await this.navigate(() => router.pushUrl({ url: AppRoutes.downloads, params: params }));
  }
  private currentRow(row: DownloadRow): boolean {
    if (this.busy || !this.currentPage() || this.category !== 'complete') { return false; }
    const current = this.visibleRows().find((value: DownloadRow) => value.key === row.key);
    return !!current && current.records.length === row.records.length && current.records.every((value: DownloadRecord, index: number) =>
      value === row.records[index] && AppService.downloads.includes(value));
  }
  private parentItem(row: DownloadRow): MediaItem | undefined {
    if (!row.seriesId) { return undefined; }
    const parent = this.viewing.parent(row.seriesId, row.seasonId);
    if (parent) { return parent; }
    return offlineDetailItems([], row.records).find((item: MediaItem) => row.seasonId ?
      item.Type === 'Season' && MediaIdentity.same(item.Id, row.seasonId) && MediaIdentity.same(item.SeriesId, row.seriesId) :
      item.Type === 'Series' && MediaIdentity.same(item.Id, row.seriesId));
  }
  private async parentDetails(row: DownloadRow, resume?: PersonalRoute): Promise<void> {
    if (!this.currentRow(row)) { return; }
    const item = this.parentItem(row);
    if (!item) { return; }
    await this.navigate(() => this.pushDetail(localDetailRoute(item, true), resume ?? this.childRoute(this.positionKey(row), false)));
  }
  private parentPlayed(row: DownloadRow): boolean {
    return !!row.seriesId && this.viewing.parentPlayed(row.seriesId, row.seasonId, this.parentItem(row));
  }
  private viewingKey(record: DownloadRecord): string {
    if (record.state !== 'complete') { return ''; }
    const item = this.viewing.resolve(record.item);
    return `${item.UserData?.Played}:${item.UserData?.PlaybackPositionTicks}:${item.RunTimeTicks}`;
  }
  private fileBytes(record: DownloadRecord): number | undefined {
    return record.state === 'complete' && this.client === AppService.client ?
      DownloadedMedia.measuredBytes(record, AppService.local?.directory ?? '') : undefined;
  }
  private rowKey(row: DownloadRow): string {
    // A button belongs to one list visit and one transfer. Progress alone keeps it mounted.
    const revision = this.listRevision;
    const artwork = this.viewing.artwork(row);
    return JSON.stringify([row.key, String(revision), artwork, artwork ? this.rowTitle(row) : '', !!row.parent, String(this.parentPlayed(row)), ...row.records.map((record: DownloadRecord) => JSON.stringify([
      String(this.recordVersions.get(record.path) ?? 0), this.recordIdentity(record),
      record.failure ?? '', record.failureKind ?? '', record.activity ?? '', record.subtitleState ?? '',
      record.item.Name, downloadVersion(record), String(record.expectedSize), row.seriesId ? '' : this.viewingKey(record),
      !row.seriesId && this.fileBytes(record) === 0
    ]))]);
  }
  private rowAction(row: DownloadRow, details: boolean = false): () => Promise<void> {
    const visit = this.listRevision;
    const client = this.client;
    const version = row.seriesId ? undefined : this.recordIdentity(row.records[0]);
    return async () => {
      if (!client || this.client !== client || visit !== this.listRevision || this.searchOpening ||
        this.category !== 'complete' || !this.currentPage()) { return; }
      if (row.seriesId) {
        if (details) { await this.parentDetails(row); }
        else { await this.openGroup(row); }
        return;
      }
      if (version === this.recordIdentity(row.records[0]) && this.currentRow(row)) {
        await this.details(row.records[0]);
      }
    };
  }
  private tabAction(): (target: number) => void {
    const page = this.personal;
    const client = this.client;
    const store = AppService.experience;
    const matches = captureSessionIdentity(client?.session, true);
    const visit = this.searchRevision;
    return (target: number): void => {
      if (!page || page !== this.personal || !client || client !== this.client || !matches(client.session) ||
        store !== AppService.experience || visit !== this.searchRevision || this.searchOpening ||
        !(this.currentPage() && !this.busy) || (target === MainTab.Discover && store?.snapshot().offline)) { return; }
      if (this.seriesId && target === page.origin) {
        this.searchOpening = true;
        try { router.back(); }
        catch (e) { this.searchOpening = false; this.message = errorText(e as Error); }
        return;
      }
      const anchor = this.downloadAnchor();
      const result: PersonalReturn = { visit: page.visit, target: target, anchor: anchor, steps: page.steps };
      this.searchOpening = true;
      try { router.back({ url: AppRoutes.index, params: result }); }
      catch (e) { this.searchOpening = false; this.message = errorText(e as Error); }
    };
  }

  private searchAction(): () => Promise<void> {
    const revision = this.searchRevision; const client = this.client;
    const allowed = (): boolean => client !== undefined && revision === this.searchRevision && client === this.client && this.currentPage();
    return async () => {
      if (this.searchOpening || this.busy || !allowed()) { return; }
      this.searchOpening = true;
      const params: SearchRoute = { searchOnly: true };
      try { await router.pushUrl({ url: AppRoutes.index, params: params }); }
      catch (e) { if (allowed()) { this.message = errorText(e as Error); } }
      finally { if (revision === this.searchRevision && client === this.client) { this.searchOpening = false; } }
    };
  }
  private currentPage(): boolean { return !this.invalidBrowser && this.visible && !this.locked && AppLock.permit() && this.client === AppService.client; }
  // The page client fixes the account; item/source identity survives retry file replacement.
  private recordKey(record: DownloadRecord): string { return JSON.stringify([MediaIdentity.key(record.id), record.mediaSourceId ?? '']); }
  private recordBusy(record: DownloadRecord): boolean { return this.busy || this.searchOpening || this.changing.includes(this.recordKey(record)); }
  private beginRecord(record: DownloadRecord): string {
    const key = this.recordKey(record);
    this.changing = [...this.changing, key];
    this.message = '';
    return key;
  }
  private finishRecord(key: string): void { this.changing = this.changing.filter((value: string) => value !== key); }
  private currentRecord(record: DownloadRecord): boolean {
    if (this.recordBusy(record) || !this.currentPage() || !AppService.downloads.includes(record)) { return false; }
    if (!this.seasonId) { return true; }
    const item = this.viewing.episode(record.item);
    return MediaIdentity.same(item.SeriesId, this.seriesId) && MediaIdentity.same(item.SeasonId, this.seasonId);
  }
  private async details(record: DownloadRecord, resume?: PersonalRoute): Promise<void> {
    if (!this.currentRecord(record) || record.state !== 'complete' || !['Movie', 'Episode'].includes(record.item.Type)) { return; }
    await this.navigate(() => this.pushDetail(downloadDetailRoute(record), resume ?? this.childRoute(this.fileKey(record), false)));
  }
  private async play(record: DownloadRecord): Promise<void> {
    if (!this.currentRecord(record) || record.state !== 'complete') { return; }
    await this.navigate(() => router.pushUrl({ url: AppRoutes.player, params: AppService.downloadPlayback(record) }));
  }
  private recordIdentity(record: DownloadRecord, includeState: boolean = true): string {
    return JSON.stringify([record.id, record.mediaSourceId ?? '', record.fileId ?? '', record.agentId ?? '',
      String(record.taskId), record.path, includeState ? record.state : '']);
  }
  private recordAction(record: DownloadRecord, action: () => Promise<void>): () => Promise<void> {
    const visit = this.listRevision;
    const category = this.category;
    const identity = this.recordIdentity(record);
    return () => {
      if (visit !== this.listRevision || category !== this.category || identity !== this.recordIdentity(record)) {
        return Promise.resolve();
      }
      return action();
    };
  }
  private async retry(record: DownloadRecord): Promise<void> {
    if (!this.currentRecord(record) || !canRetryDownload(record)) { return; }
    const revision = this.listRevision;
    // A real preparation failure may change interrupted or missing to failed.
    const target = this.recordIdentity(record, false);
    const key = this.beginRecord(record);
    try { await AppService.retryDownload(record); }
    catch (e) {
      if (revision === this.listRevision && this.currentPage() && AppService.downloads.includes(record) &&
        target === this.recordIdentity(record, false) && canRetryDownload(record)) {
        this.message = errorText(e as Error);
      }
    }
    finally { this.finishRecord(key); this.changed(); }
  }
  private async retrySubtitles(record: DownloadRecord): Promise<void> {
    if (!this.currentRecord(record) || record.state !== 'complete') { return; }
    const revision = this.listRevision;
    const target = this.recordIdentity(record);
    const key = this.beginRecord(record);
    try { await AppService.retrySubtitles(record); }
    catch (e) {
      if (revision === this.listRevision && this.currentPage() && AppService.downloads.includes(record) &&
        target === this.recordIdentity(record)) { this.message = errorText(e as Error); }
    }
    finally { this.finishRecord(key); this.changed(); }
  }
  private remove(record: DownloadRecord, cancel: boolean): void {
    if (!this.currentRecord(record) || canStopDownload(record) !== cancel) { return; }
    const client = this.client;
    const unchanged = downloadRemovalGuard(record);
    const generation = this.generation;
    const matches = captureSessionIdentity(client?.session);
    const valid = (): boolean => generation === this.generation && client === this.client &&
      matches(client?.session) && unchanged() && this.currentRecord(record);
    if (!valid()) { return; }
    this.invalidateRemoval();
    this.removalCurrent = valid;
    const dismiss = (): void => {
      if (this.removalCurrent === valid) { this.invalidateRemoval(); }
    };
    showBrandDialog(() => this.getUIContext(), { width: UiLayout.compactDialog(this.viewportHeight) ? UiLayout.dialogWidth(this.viewportWidth) : undefined, height: UiLayout.compactDialog(this.viewportHeight) ? UiLayout.dialogHeightPercent() : undefined, backgroundColor: (this.amoled ? this.palette.amoledBackground : this.palette.raised), backgroundBlurStyle: BlurStyle.NONE, cornerRadius: 20, title: cancel ? $r('app.string.stop_download') : $r('app.string.remove_download'), message: $r('app.string.remove_download_confirm'),
      buttonDirection: UiLayout.compactDialog(this.viewportHeight) && UiLayout.wideDialog(this.viewportWidth) ? DialogButtonDirection.HORIZONTAL : DialogButtonDirection.VERTICAL, buttons: [{ defaultFocus: true, value: $r('app.string.cancel'), fontColor: this.palette.accent, action: dismiss }, { value: cancel ? $r('app.string.stop_download') : $r('app.string.remove'), fontColor: this.palette.danger, action: async () => {
          if (this.removalCurrent !== valid) { return; }
          dismiss();
          if (!valid()) { return; }
          const key = this.beginRecord(record);
          try { await AppService.removeDownload(record); this.changed(); }
          catch (e) { if (generation === this.generation && this.currentPage()) { this.message = errorText(e as Error); } }
          finally { this.finishRecord(key); }
      } }], cancel: dismiss }, this.viewportWidth, this.viewportHeight, this.removalDialog);
  }
  @Builder
  private rowHeading(row: DownloadRow, artwork: DownloadArtwork | undefined) {
    if (artwork) {
      Row({ space: 12 }) {
        CachedImage({ imageId: artwork.id, tag: artwork.tag })
          .width(artwork.episode ? 112 : 72).aspectRatio(artwork.episode ? 16 / 9 : 2 / 3)
        Text(this.rowTitle(row)).fontColor(this.palette.foreground).fontSize(18).layoutWeight(1)
      }.width('100%').alignItems(VerticalAlign.Center)
        .accessibilityGroup(true).accessibilityText(this.rowTitle(row))
        .enabled(!this.busy && !this.searchOpening && (!!row.seriesId || !this.recordBusy(row.records[0])))
        .onClick(this.rowAction(row))
    } else {
      Text(this.rowTitle(row)).fontColor(this.palette.foreground).fontSize(18).width('100%')
    }
  }
  @Builder
  private watched() {
    Text($r('app.string.watched_indicator')).fontColor(this.palette.accent).fontSize(14).width('100%')
  }
  @Builder
  private versionPanel(record: DownloadRecord, item: MediaItem) {
    Column({ space: 10 }) {
      // Progress refreshes its own subtree so a live transfer cannot replace a pressed action.
      ForEach([this.recordsRevision], (_revision: number) => {
      Column({ space: 10 }) {
      Text(downloadVersion(record) || $r('app.string.download_legacy_version')).fontColor(this.palette.muted).fontSize(13).width('100%')
      if (record.state === 'complete') {
        if (this.fileBytes(record) === 0) {
          Text($r('app.string.next_not_downloaded')).fontColor(this.palette.warm).width('100%')
        } else {
          if (this.fileBytes(record)) {
            Text(mediaFileSize(this.fileBytes(record))).fontColor(this.palette.muted).fontSize(13).width('100%')
          }
          Text($r('app.string.download_complete')).fontColor(this.palette.muted).width('100%')
        }
      } else {
        if (record.expectedSize === undefined) { Text($r('app.string.download_size_unknown')).fontColor(this.palette.warm).fontSize(12).width('100%') }
        Text(record.state === 'queued' ? $r('app.string.download_queued') : record.state === 'downloading' ?
          downloadActivityText(record.activity, record.progress) : record.state === 'failed' ?
            downloadFailureMessage(record.failureKind, record.failure) || record.failure || $r('app.string.download_interrupted') :
            $r('app.string.download_interrupted')).fontColor(this.palette.muted).width('100%')
      }
      if (record.state === 'downloading' && record.activity === DownloadActivity.Waiting) {
        LoadingProgress().color(this.palette.accent).width(24).height(24).accessibilityText($r('app.string.download_waiting'))
      } else if (record.state === 'downloading') { Progress({ value: record.progress * 100, total: 100 }).color(this.palette.accent).width('100%') }
      }.width('100%')
      }, (revision: number) => String(revision))
      Column({ space: 8 }) {
        if (record.state === 'complete') {
          if (item.UserData?.Played) { this.watched() }
          if (playbackPercent(item) > 0) {
            Progress({ value: playbackPercent(item), total: 100, type: ProgressType.Linear })
              .color(this.palette.accent).backgroundColor(this.palette.selected).height(4).width('100%')
              .accessibilityText($r('app.string.player_seek'))
          }
          if (record.item.Type === 'Movie' || record.item.Type === 'Episode') {
            BrandButton({ label: $r('app.string.media_detail'), icon: $r('app.media.detail_film'), available: !this.recordBusy(record), onSelect: this.recordAction(record, () => this.details(record)) })
          }
          BrandButton({ label: (item.UserData?.PlaybackPositionTicks ?? 0) > 0 ? $r('app.string.continue_play') : $r('app.string.play'), icon: $r('app.media.detail_play'), primary: true, available: this.fileBytes(record) !== 0 && !this.recordBusy(record), onSelect: this.recordAction(record, () => this.play(record)) })
          if (record.subtitleState !== 'ready') {
            Text(record.subtitleState === 'pending' ? $r('app.string.offline_subtitles_pending') : $r('app.string.offline_subtitles_incomplete')).fontColor(this.palette.warm).fontSize(12).width('100%')
            BrandButton({ label: $r('app.string.retry_subtitles'), icon: $r('app.media.menu_sync'), available: !this.recordBusy(record), onSelect: this.recordAction(record, () => this.retrySubtitles(record)) })
          }
        } else if (canRetryDownload(record)) {
          BrandButton({ label: $r('app.string.retry'), icon: $r('app.media.menu_sync'), primary: true, available: !this.recordBusy(record), onSelect: this.recordAction(record, () => this.retry(record)) })
        }
        if (canStopDownload(record)) {
          BrandButton({ label: $r('app.string.stop_download'), icon: $r('app.media.menu_cancel'), available: !this.recordBusy(record), onSelect: this.recordAction(record, async () => this.remove(record, true)) })
        } else {
          BrandButton({ label: $r('app.string.remove_download'), icon: $r('app.media.detail_remove'), destructive: true, available: !this.recordBusy(record), onSelect: this.recordAction(record, async () => this.remove(record, false)) })
        }
      }.width('100%')
    }.width('100%')
  }
  @Builder
  private refreshError() {
    Column({ space: 10 }) {
      Text($r('app.string.download_status_refresh_failed')).fontColor(this.palette.danger).fontSize(13).width('100%')
      BrandButton({ label: $r('app.string.retry'), icon: $r('app.media.menu_sync'), available: !this.refreshBusy && !this.busy, onSelect: this.refreshRetry() })
    }.width('100%')
  }
  @Builder
  private filtersPanel() {
      Column({ space: 12 }) {
        if (this.offerOffline) {
          Text($r('app.string.network_failed')).fontSize(14).fontColor(this.palette.warm).width('100%')
          BrandButton({ label: $r('app.string.offline_mode'), icon: $r('app.media.menu_offline'), onSelect: this.offlineAction() })
        } else if (this.switchedOffline) {
          BrandHeading({ label: $r('app.string.offline_mode'), icon: $r('app.media.menu_offline') })
        }
        if (this.connectionMessage) {
          Text(this.connectionMessage).fontColor(this.palette.danger).fontSize(13).width('100%')
        }
        BrandHeading({ label: $r('app.string.download_status'), icon: $r('app.media.detail_download') })
        Flex({ wrap: FlexWrap.Wrap }) {
          Column() { BrandButton({ label: this.categoryLabel('active'), icon: $r('app.media.detail_download'), compact: true, primary: this.category === 'active', onSelect: () => this.selectCategory('active') }) }.width(this.fontScale > 1 || this.viewportWidth < 360 ? '100%' : '31%').margin({ right: '2%', bottom: 8 })
          Column() { BrandButton({ label: this.categoryLabel('complete'), icon: $r('app.media.nav_check_active'), compact: true, primary: this.category === 'complete', onSelect: () => this.selectCategory('complete') }) }.width(this.fontScale > 1 || this.viewportWidth < 360 ? '100%' : '31%').margin({ right: '2%', bottom: 8 })
          Column() { BrandButton({ label: this.categoryLabel('failed'), icon: $r('app.media.menu_reset'), compact: true, primary: this.category === 'failed', onSelect: () => this.selectCategory('failed') }) }.width(this.fontScale > 1 || this.viewportWidth < 360 ? '100%' : '32%').margin({ bottom: 8 })
        }.width('100%')
        if (this.busy || this.changing.length > 0) { BrandState({ label: $r('app.string.loading'), loading: true }) }
        if (this.message || this.refreshFailed) {
          if (this.message) { Text(this.message).fontColor(this.palette.danger) }
          if (this.refreshFailed) { this.refreshError() }
        }
      }.padding(16).borderRadius(20).backgroundColor((this.amoled ? this.palette.amoledBackground : this.palette.raised)).width('100%')
  }
  build() {
    Column() {
      if (this.locked) { PinGate() }
      else {
    Column({ space: 12 }) {
      // Renew constructor-bound callbacks after this page is hidden or its account changes.
      ForEach([this.searchRevision], (_revision: number) => {
        BrandHeader({ label: this.seriesId ? this.browserTitle() : $r('app.string.downloads'), searchable: !this.invalidBrowser, onSearch: this.searchAction(), onBack: () => router.back() })
      }, (revision: number) => String(revision))
      if (!this.seriesId && !this.invalidBrowser && UiLayout.separateFilters(this.viewportHeight, this.landscape)) {
        Scroll() { this.filtersPanel() }.width('100%').height(UiLayout.filters(this.viewportHeight, this.fontScale)).align(Alignment.TopStart)
      }
      List({ space: 12, scroller: this.scroller }) {
      if (!this.seriesId && !this.invalidBrowser && !UiLayout.separateFilters(this.viewportHeight, this.landscape)) { ListItem() { this.filtersPanel() } }
      if (this.seriesId) { ListItem() {
        Column({ space: 10 }) {
          if (this.browserOverview()) { Text(this.browserOverview()).fontColor(this.palette.muted).width('100%') }
          if (this.busy || this.changing.length > 0) { BrandState({ label: $r('app.string.loading'), loading: true }) }
          if (this.message || this.refreshFailed) {
            if (this.message) { Text(this.message).fontColor(this.palette.danger).width('100%') }
            if (this.refreshFailed) { this.refreshError() }
          }
        }.width('100%')
      } }

        LazyForEach(this.rowSource, (row: DownloadRow) => {
          ListItem() {
            Column({ space: 10 }) {
              this.rowHeading(row, this.viewing.artwork(row))
              if (row.seriesId) {
                  if (this.parentPlayed(row)) { this.watched() }
                  if (this.parentItem(row)) {
                    BrandButton({ label: $r('app.string.media_detail'), icon: $r('app.media.detail_film'), available: !this.busy, onSelect: this.rowAction(row, true) })
                  }
                BrandButton({ label: row.seasonId ? $r('app.string.episodes') : $r('app.string.seasons'), icon: $r('app.media.detail_film'), available: !this.busy, onSelect: this.rowAction(row) })
              } else {
                ForEach(row.records, (record: DownloadRecord) => {
                  this.versionPanel(record, this.viewing.resolve(record.item))
                }, (record: DownloadRecord) => record.path)
              }
            }.padding(16).backgroundColor((this.amoled ? this.palette.amoledBackground : this.palette.raised)).borderRadius(20).width('100%')
          }
        }, (row: DownloadRow) => this.rowKey(row))
          if (this.emptyRows) { ListItem() {
            BrandState({ label: this.seriesId || this.invalidBrowser ? $r('app.string.offline_detail_missing') : $r('app.string.no_downloads'), icon: $r('app.media.menu_offline') })
        } }
      }.layoutWeight(1).width('100%')
        .onScrollIndex((first: number) => { if (this.visible && first >= 0) { this.firstRow = first; } })
        .onScrollStart(() => { this.cancelTabRestore?.(); })
        .onVisibleAreaChange([0], (visible: boolean) => {
          this.listVisible = visible;
          if (visible) { this.checkConnection(); }
        })

    }.padding(16).backgroundColor((this.amoled ? this.palette.amoledBackground : this.palette.background)).width('100%').layoutWeight(1)
      }
      if (!this.locked && this.personal) {
        ForEach([this.searchRevision], (_revision: number) => {
          MainNavigation({ tab: this.personal!.origin, offline: this.offlineTab, onSelect: this.tabAction() })
        }, (revision: number) => 'tabs-' + revision)
      }
    }.width('100%').height('100%').onAreaChange((_old: Area, area: Area) => { this.viewportWidth = Number.parseFloat(String(area.width)); this.viewportHeight = Number.parseFloat(String(area.height)); })
  }
}
