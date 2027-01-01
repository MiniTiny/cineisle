import { LengthMetrics } from '@ohos.arkui.node';
import { UIContext } from '@ohos.arkui.UIContext';
import { PosterImagePolicy } from '../utils/PosterOptions';
import { AccountHomeRoute, AppRoutes, MainTab, SearchRoute, SyncRoute, storedTab, PersonalRoute, FavoriteTabVisit, FavoriteSelection, personalReturn, DetailNavigation } from '../utils/Navigation';
import { MainNavigation } from '../components/MainNavigation';
import { BrowseChoice, librarySortChoices, searchTypeChoices } from '../utils/Browse';
import { actorOrders, ActorOrderChoice, defaultActorOrder } from '../utils/ActorOrder';
import { actorTagTitle, actorTagEvidence } from '../utils/ActorTagEvidence';
import { DiscoveryRules } from '../utils/DiscoveryRules';
import { MediaIdentity } from '../utils/MediaIdentity';
import { canQuickPlay } from '../utils/MediaPresentation';
import { CachedRecommendations } from '../utils/CachedRecommendations';
import { UiPalette } from '../utils/UiPalette';
import { canStopDownload, downloadRemovalGuard, downloadVersion } from '../utils/DownloadIdentity';
import { downloadFailureMessage } from '../utils/DownloadFailureText';
import { unfinishedDownloadCount } from '../utils/DownloadOverview';
import { SearchErrorReport } from '../utils/SearchErrorReport';
import { searchSuggestions } from '../utils/SearchHistory';
import { PlaybackPreparationReport, ReadArea, ReadErrorReport } from '../utils/ReadErrorReport';
import { ReadErrorActions } from '../components/ReadErrorActions';
import { BrandDialogOwner, showBrandDialog } from '../components/CompactDialog';
import { captureSessionIdentity } from '../utils/Accounts';
import { BrandState } from '../components/BrandState';
import { CachedImage } from '../components/CachedImage';
import { BrandChoice } from '../components/BrandChoice';
import { BrandHeader } from '../components/BrandHeader';
import { BrandHeading } from '../components/BrandHeading';
import { BrandButton } from '../components/BrandButton';
import { UiLayout } from '../utils/UiLayout';
import { PinGate } from '../components/PinGate';
import { PublicUserPicker } from '../components/PublicUserPicker';
import { needsServerLookup } from '../utils/ManualServerAddress';
import { ManualServerConnect, ManualServerSubmit } from '../components/ManualServerConnect';
import { ServerDiscoveryPicker } from '../components/ServerDiscoveryPicker';
import { DiscoveredServer } from '../utils/ServerDiscovery';
import { NetworkPolicy } from '../utils/NetworkOptions';
import { CatalogSyncState } from '../utils/CatalogSync';
import { CatalogMenuAction, CatalogTaskView, catalogTaskView } from '../utils/CatalogPresentation';
import { ReadFailure, authorizationFailure, failureCode, mediaReadConnectionFailure } from '../utils/Failures';
import { CatalogWork } from '../service/CatalogWork';
import common from '@ohos.app.ability.common';
import router from '@ohos.router';
import { errorText, text } from '../utils/Strings';
import { ActorSummary, DownloadRecord, HomeSection, ItemsResult, MediaItem, QueryParam } from '../model/Models';
import { AppService } from '../service/AppService';
import { AppLock } from '../service/AppLock';
import { MediaCard } from '../components/MediaCard';
import { MediaGridDataSource, ListDataSource } from '../components/MediaGridDataSource';
import { HomeShelf } from '../components/HomeShelf';
import { cachedHome, savedHomePreview, supportsHomeLibrary } from '../service/HomeFeed';
import { ClientRead, JellyfinClient } from '../service/JellyfinClient';
import { BrowseRequestLimits, browseParams, cachedItems, librarySortFields, searchTypes, searchAppendPosition, BrowsePagination } from '../utils/Browse';

import { ProgressiveHome, HomeFailure, HomeUpdate } from '../service/ProgressiveHome';
import { ActorProfile, ActorTag, Discovery, ExperienceState, PendingWork, actorProfiles, actorProfileInputs, sortActors, discovery, projectAccountItems } from '../utils/Experience';

interface ActorFilterSource {
  profiles: ActorProfile[];
  inputs: string;
  revision: number;
  current: () => boolean;
}

interface HomeReturn {
  shelf: string;
  offset?: number;
  current: () => boolean;
  hidden: boolean;
}

interface BrowseAnchor {
  width: number;
  height: number;
  fontScale: number;
  offset?: number;
}

interface ActorReturn {
  navigation?: DetailNavigation;
  personId: string;
  anchor: BrowseAnchor;
  hidden: boolean;
  current: () => boolean;
}

interface TabPosition {
  current: () => boolean;
  restore: () => void;
}

interface DetailPage {
  route: DetailNavigation;
  item: MediaItem;
  current: () => boolean;
  stop?: () => void;
  feed?: BrowseReturn;
}

interface PersonalPage {
  route: PersonalRoute;
  favorites?: FavoriteTabVisit;
  url: string;
  current: () => boolean;
}

interface BrowseTab extends TabPosition {
  page?: BrowseReturn;
}

interface BrowseReturn {
  current: () => boolean;
  items: MediaItem[];
  total: number;
  index: number;
  first: number;
  gridAnchor?: BrowseAnchor;
  cachedGrid?: boolean;
  verifiedPage?: boolean;
  removed: Set<string>;
  stop?: () => void;
}

interface PersonRoute { personId?: string; personName?: string }

const actorSummaryTagLimit: number = 3;
const searchGridTopPadding: number = 8;
const homeListTopPadding: number = 8;

@Entry
@Component
struct Index {
  @StorageLink('cineIslePalette') palette: UiPalette = new UiPalette();
  @StorageLink('cineIsleAmoled') amoled: boolean = false;
  @StorageLink('cineIsleLandscape') landscape: boolean = false;
  @StorageLink('cineIsleFontScale') fontScale: number = 1;
  @State viewportWidth: number = 360;
  @State viewportHeight: number = 800;
  @StorageLink('cineIsleLocked') @Watch('catalogUpdated') locked: boolean = true;
  @StorageLink('cineIsleCatalogRevision') @Watch('catalogUpdated') catalogRevision: number = 0;
  @State ready: boolean = false;
  @State signedIn: boolean = false;
  @State server: string = '';
  @State username: string = '';
  @State password: string = '';
  @State private loginRejected: boolean = false;
  @State discoveryVisible: boolean = false;
  @State private discoveredId: string = '';
  // A manual address can open pairing directly before any server lookup.
  @State private quickAvailable: boolean | undefined = undefined;
  private offerQuickConnect(): boolean {
    return this.quickAvailable ?? !this.discoveredId;
  }
  private readonly manualSubmit: ManualServerSubmit = {};
  private loginRevision: number = 0;
  private loginPending: boolean = false;
  @State private pulling: boolean = false;
  @State busy: boolean = false;
  @State message: string = '';
  @State tab: number = MainTab.Home;
  @State search: string = '';
  @State searchQuery: string = '';
  @State searchType: string = '';
  @State mode: string = '';
  @State parentId: string = '';
  @State collectionType: string = '';
  @State personId: string = '';
  @State sectionTitle: string = '';
  @State @Watch('mediaItemsChanged') items: MediaItem[] = [];
  private mediaSource: MediaGridDataSource = new MediaGridDataSource();
  private searchSources: Map<string, MediaGridDataSource> = new Map<string, MediaGridDataSource>();
  private browsePagination: BrowsePagination = new BrowsePagination();
  @State resume: MediaItem[] = [];
  @State @Watch('homeSectionsChanged') homeSections: HomeSection[] = [];
  private readonly homeSource: ListDataSource<HomeSection> = new ListDataSource<HomeSection>();
  @State private settingsOpeningPage: number | undefined = undefined;
  @State private preparingPlayback: boolean = false;
  @State private quickReport: PlaybackPreparationReport | undefined = undefined;
  @State private quickVisit: number = 0;
  private quickRead?: ClientRead;
  private quickCurrent: () => boolean = () => false;
  private quickRetry: (() => void) | undefined = undefined;
  @State searchExpanded: boolean = false;
  @State syncOnly: boolean = false;
  @State searchOnly: boolean = false;
  @State searchHistoryError: string = '';
  @State searchRevision: number = 0;
  private searchRead: ClientRead | undefined = undefined;
  private recommendationRead: ClientRead | undefined = undefined;
  private libraryRead: ClientRead | undefined = undefined;
  private resumeBrowse: (() => boolean) | undefined = undefined;
  private libraryScroller: Scroller = new Scroller();
  private searchScroller: Scroller = new Scroller();
  private browseFirst: number = 0;
  private readonly tabPositions: Map<number, TabPosition> = new Map<number, TabPosition>();
  private stopBrowseRestore?: () => void;
  private browseReturn: BrowseReturn | undefined = undefined;
  @State private browseAppendFailed: boolean = false;
  @State private historyRevision: number = 0;
  @State searchRetryGeneration: number = 0;
  @State private searchShareFailed: boolean = false;
  private searchErrorReport: SearchErrorReport | undefined = undefined;
  @State private libraryReport: ReadErrorReport | undefined = undefined;
  @State searchFocused: boolean = false;
  private openingSearch: boolean = false;
  private searchFocusVisit?: number;
  @State @Watch('librariesChanged') libraries: MediaItem[] = [];
  private directorySource: MediaGridDataSource = new MediaGridDataSource();
  private directoryScroller: Scroller = new Scroller();
  private directoryTarget: string = '';
  @State actors: ActorSummary[] = [];
  @State offline: boolean = false;
  @State @Watch('actorProfilesChanged') profiles: ActorProfile[] = [];
  private actorScroller: Scroller = new Scroller();
  private actorReturn?: ActorReturn;
  private actorTab?: ActorReturn;
  private actorSource: ListDataSource<ActorProfile> = new ListDataSource<ActorProfile>();
  private actorFilterSource: ActorFilterSource | undefined = undefined;
  @State actorQuery: string = '';
  @State actorTag: string = '';
  @State actorOrder: string = defaultActorOrder;
  @State followedOnly: boolean = false;
  @State actorRemoving: boolean = false;
  @State actorIndexPresent: boolean = false;
  @State private hasActorProfiles: boolean = false;
  private readonly catalogDialog: BrandDialogOwner = {};
  private actorRemovalRevision: number = 0;
  private actorTagRevision: number = 0;
  @State showTags: boolean = true;
  @State homeFailures: HomeFailure[] = [];
  @State homeError: string = '';
  @State browseError: string = '';
  // The fixed phone starts in rewatch; explicit mode switches remain page-local.
  @State discover: boolean = false;
  @State discoveries: Discovery[] = [];
  @State recentSearches: string[] = [];
  private homeLoader: ProgressiveHome | undefined = undefined;
  private homeScroller: Scroller = new Scroller();
  private readonly homeWindows: Map<string, string> = new Map<string, string>();
  private homeReturn?: HomeReturn;
  private homeTabReturn?: HomeReturn;
  private homeFirst: number = 0;
  private restoringHome?: HomeReturn;
  private stopHomeRestore?: () => void;
  @State downloads: DownloadRecord[] = [];
  @State homeDownloadCount: number = 0;
  @State homeDownloadRevision: number = 0;
  @State total: number = 0;
  @State lastSyncedAt: number = 0;
  @State pendingCount: number = -1;
  @State replaying: boolean = false;
  @State syncMessage: string = '';
  @State syncProgress: string = '';
  @State manualSyncError: string = '';
  @State dataActionRevision: number = 0;
  private readonly removalDialog: BrandDialogOwner = {};
  private removalCurrent?: () => boolean;
  private invalidateRemoval(): void {
    this.removalCurrent = undefined;
    this.removalDialog.dismiss?.();
  }
  private manualSyncRevision: number = 0;
  private readonly logoutDialog: BrandDialogOwner = {};
  private logoutRevision: number = 0;
  private logoutPending: boolean = false;
  @StorageLink('cineIsleSyncIssue') syncIssue: string = '';
  @State syncing: boolean = false;
  @State catalogTask: CatalogSyncState | undefined = undefined;
  @State catalogReadError: string = '';
  @State catalogIssue: string = '';
  @State catalogCleanupFailed: boolean = false;
  @State catalogRepairing: boolean = false;
  @State cacheMessage: string = '';
  @State usingCache: boolean = false;
  @State private dismissedCacheVisit: number = -1;
  @State librarySort: string = 'SortName';
  @State libraryDescending: boolean = false;
  @State @Watch('homeSectionsChanged') private generation: number = 0;
  @State private browseVisit: number = 0;
  private librarySearchVisit?: number;
  @State private libraryFromHome: boolean = false;
  private readonly browseTabs: Map<number, BrowseTab> = new Map<number, BrowseTab>();
  private restoringPage?: BrowseReturn;
  private sessionClient: JellyfinClient | undefined = undefined;
  private accountChanged: () => void = () => { if (this.discoveryVisible && this.ready) { this.resetAccountState(); if (this.signedIn) { this.load(); } } };
  private downloadChanged: () => void = () => {};

  private homeSectionsChanged(): void {
    // A new load owns new card actions even when the cached sections have identical contents.
    if (this.homeSections.length || this.homeSource.totalCount()) {
      this.homeSource.replace(this.homeSections);
    }
  }

  private librariesChanged(): void {
    this.directorySource.replace(this.libraries);
  }

  private mediaItemsChanged(): void {
    this.mediaSource.replace(this.items);
    for (const type of searchTypes.slice(1)) {
      const source = this.searchSources.get(type);
      if (source) { source.replace(this.items.filter((item: MediaItem) => item.Type === type)); }
    }
  }

  // Give each 16:9 still at least two poster columns when available. Split odd rows without gaps.
  private episodeColumn(index: number, end: boolean): number {
    const columns = UiLayout.columns(this.viewportWidth, this.fontScale).split(' ').length;
    const perRow = Math.max(1, Math.floor(columns / 2));
    const slot = index % perRow;
    return end ? Math.floor((slot + 1) * columns / perRow) - 1 : Math.floor(slot * columns / perRow);
  }

  private searchSource(type: string): MediaGridDataSource {
    let source = this.searchSources.get(type);
    if (!source) {
      source = new MediaGridDataSource();
      source.replace(this.items.filter((item: MediaItem) => item.Type === type));
      this.searchSources.set(type, source);
    }
    return source;
  }

  private observeDownloads(): void {
    AppService.unsubscribeDownloads(this.downloadChanged);
    const client = this.sessionClient;
    const listener = (): void => {
      if (this.downloadChanged === listener && this.removalCurrent && !this.removalCurrent()) { this.invalidateRemoval(); }
      if (!this.discoveryVisible || this.downloadChanged !== listener || client !== this.sessionClient || client !== AppService.client) { return; }
      this.downloads = client ? [...AppService.downloads] : [];
      this.homeDownloadCount = unfinishedDownloadCount(this.downloads);
    };
    this.downloadChanged = listener;
    AppService.subscribeDownloads(listener);
    listener();
  }

  private homeDownloadLabel(): ResourceStr {
    return this.homeDownloadCount > 0 ? text('download_tab_count', text('downloads'), this.homeDownloadCount) : $r('app.string.downloads');
  }

  private detailPage?: DetailPage;
  private readonly detailTabs: Map<number, DetailPage> = new Map<number, DetailPage>();
  private personalVisit: number = 0;
  private personalPage?: PersonalPage;
  private readonly personalTabs: Map<number, PersonalPage> = new Map<number, PersonalPage>();

  private async openPersonal(url: string, previous?: PersonalRoute, selection?: FavoriteSelection): Promise<void> {
    const client = this.sessionClient;
    if (!client || client !== AppService.client || !this.discoveryVisible || this.locked || !AppLock.permit() ||
      (this.tab !== MainTab.Home && this.tab !== MainTab.More) || this.mode || this.searchExpanded ||
      this.personalPage?.current()) { return; }
    const store = AppService.experience;
    const matches = captureSessionIdentity(client.session, true);
    const route: PersonalRoute = { origin: this.tab, visit: ++this.personalVisit,
      anchor: previous?.anchor, steps: previous?.steps, offset: previous?.offset, series: previous?.series, cast: previous?.cast };
    const page: PersonalPage = { url: url, route: route, current: () => client === this.sessionClient &&
      client === AppService.client && matches(client.session) && store === AppService.experience };
    if (url === AppRoutes.favorites) {
      page.favorites = new FavoriteTabVisit(client, route, page.current, selection);
    }
    this.personalPage = page;
    try { await router.pushUrl({ url: url, params: route }); }
    catch (e) {
      page.favorites?.release();
      if (this.personalPage !== page) { return; }
      this.personalPage = undefined;
      if (page.current() && this.discoveryVisible && !this.locked && AppLock.permit()) { this.message = errorText(e as Error); }
    }
  }

  private returnFromPersonal(): boolean {
    const page = this.personalPage;
    page?.favorites?.release();
    this.personalPage = undefined;
    if (!page || !page.current() || this.locked || !AppLock.permit() || !this.ready || !this.signedIn ||
      page.route.origin !== this.tab) { return false; }
    const result = personalReturn(router.getParams(), page.route.visit, AppService.experience?.snapshot().offline ?? this.offline);
    // System Back, the header and reselecting the current tab all pop the list.
    if (!result || result.target === this.tab) { return false; }
    page.route.anchor = result.anchor;
    page.route.steps = result.steps;
    page.route.offset = result.offset;
    page.route.series = result.series;
    page.route.cast = result.cast;
    this.personalTabs.set(this.tab, page);
    this.switchTab(result.target);
    return true;
  }

  private homeDownloadAction(): () => void {
    const client = this.sessionClient;
    const revision = this.homeDownloadRevision;
    return (): void => {
      if (revision !== this.homeDownloadRevision || !this.discoveryVisible || this.locked || !AppLock.permit() || !client || client !== this.sessionClient || client !== AppService.client) { return; }
      this.openPersonal(AppRoutes.downloads);
    };
  }

  async aboutToAppear(): Promise<void> {
    const params = router.getParams();
    this.searchOnly = (params as SearchRoute | undefined)?.searchOnly === true;
    const entryClient = AppService.client;
    this.openingSearch = this.searchOnly;
    this.syncOnly = !this.searchOnly && (params as SyncRoute | undefined)?.syncOnly === true;
    try {
      await AppService.initialize(getContext(this) as common.UIAbilityContext);
      this.resetAccountState();
      this.ready = true;
      if (this.openingSearch && this.signedIn && entryClient === this.sessionClient && !this.locked) {
        this.searchFocusVisit = this.searchRevision;
      }
      this.openingSearch = false;
      if (this.signedIn) {
        const route = params as PersonRoute;
        if (!this.syncOnly && route?.personId) { router.replaceUrl({ url: AppRoutes.actor, params: route }); return; }
        if (!this.searchOnly && !this.syncOnly && (params as AccountHomeRoute | undefined)?.openHome === true) {
          this.tab = MainTab.Home;
        }
        await this.load();
      }
    } catch (e) { this.message = errorText(e as Error); this.ready = true; }
  }

  onPageHide(): void {
    this.cancelSearchFocus();
    this.cancelHomeRestore();
    if (this.homeReturn) { this.homeReturn.hidden = true; }
    if (this.actorReturn) { this.actorReturn.hidden = true; }
    this.actorFilterSource = undefined;
    this.invalidateRemoval();
    this.catalogDialog.dismiss?.();
    this.logoutDialog.dismiss?.();
    this.pulling = false;
    this.cancelBrowseRead();
    this.clearQuickPlay();
    ++this.browseVisit;
    ++this.dataActionRevision; ++this.searchRevision; this.discoveryVisible = false;
    ++this.actorTagRevision; ++this.actorRemovalRevision; this.actorRemoving = false; this.cancelLogin();
    if (this.mode === 'search' || this.tab === MainTab.Library || this.recommendationFeed()) {
      ++this.generation;
      this.clearSearchFailure();
      this.libraryReport = undefined;
      this.busy = false;
    }
    this.cancelHomeRead();
    AppService.unsubscribeDownloads(this.downloadChanged);
    AppService.unsubscribeAccount(this.accountChanged);
    const saved = this.browseReturn;
    if (saved && !saved.stop && saved.current()) {
      saved.stop = AppService.observeMediaRemovals((id: string) => { saved.removed.add(MediaIdentity.key(id)); });
    }
  }

  private recommendationFeed(): boolean {
    return this.tab === MainTab.Discover && !this.mode && !this.parentId && !this.personId;
  }

  private showRecommendations(items: MediaItem[], reasons: Discovery[]): void {
    const ids = new Set<string>(items.map((item: MediaItem) => item.Id));
    this.items = items;
    this.total = items.length;
    this.discoveries = reasons.filter((reason: Discovery) => ids.has(reason.item.Id));
  }

  private pagedBrowse(): boolean {
    return this.mode === 'search' || this.mode === 'library' || this.mode === 'offline-library';
  }

  private takeBrowseReturn(): BrowseReturn | undefined {
    this.stopBrowseRestore?.();
    const saved = this.browseReturn;
    this.browseReturn = undefined;
    saved?.stop?.();
    return saved;
  }

  private cancelHomeRead(): void {
    if (!this.homeLoader) { return; }
    this.homeLoader.cancel();
    this.homeLoader = undefined;
    this.busy = false;
  }

  aboutToDisappear(): void {
    this.cancelSearchFocus();
    ++this.browseVisit;
    this.cancelHomeRead();
    this.cancelBrowseRead();
    this.actorReturn = undefined;
    this.clearTabPositions();
    this.clearHomePosition();
    this.takeBrowseReturn();
  }

  onPageShow(): void {
    const home = this.homeReturn;
    this.homeReturn = undefined;
    const saved = this.takeBrowseReturn();
    this.discoveryVisible = true;
    AppService.subscribeAccount(this.accountChanged, (id: string) => {
      if (!this.discoveryVisible || this.sessionClient !== AppService.client) { return; }
      this.homeLoader?.removeItem(id);
      if (this.recommendationFeed()) {
        this.showRecommendations(this.browsePagination.remove(this.items, id), this.discoveries);
      } else if (this.pagedBrowse()) {
        const remaining = this.browsePagination.remove(this.items, id);
        this.total -= this.items.length - remaining.length;
        this.items = remaining;
      }
    }, (state?: ExperienceState) => {
      if (state && this.browseSourceChanged(state.offline) && this.ready && this.signedIn &&
        this.discoveryVisible && this.sessionClient && this.sessionClient === AppService.client) {
        if (this.locked || !AppLock.permit()) {
          // A completed list has no active request for the PIN observer to resume.
          if (!this.resumeBrowse) { this.resumeBrowse = this.browseRouteOwner(this.generation, this.sessionClient); }
        } else { this.load(); }
        return;
      }
      if (!this.dataActionCurrent(this.dataActionRevision, this.sessionClient)) { return; }
      this.replaying = AppService.replaying;
      if (!state) { return; }
      const count = this.pendingTotal(state);
      if (this.pendingCount > 0 && count === 0) { this.manualSyncError = ''; }
      this.pendingCount = count;
    });
    this.replaying = AppService.replaying;
    if (this.sessionClient !== AppService.client) { this.resetAccountState(); }
    else {
      this.observeDownloads();
      if (this.searchExpanded || this.mode === 'search') { this.refreshSearchHistory(); }
    }
    this.refreshCatalog();
    if (this.returnFromPersonal() || this.returnFromDetail(home, saved) || this.returnFromActor()) { return; }
    if (this.ready && this.signedIn && !this.busy) {
      this.load(false, false, saved?.stop && saved.current() ? saved : undefined,
        home?.hidden && home.current() ? home : undefined);
    } else {
      this.actorReturn = undefined;
    }
  }

  private cancelLogin(): void {
    this.quickAvailable = undefined;
    ++this.loginRevision;
    this.loginRejected = false;
    this.password = '';
    if (this.loginPending) { this.loginPending = false; this.busy = false; }
  }

  private async login(): Promise<void> {
    const revision = this.loginRevision;
    const owner = this.sessionClient;
    const visible = (): boolean => revision === this.loginRevision && this.discoveryVisible && !this.locked && AppLock.permit();
    const allowed = (): boolean => visible() && owner === AppService.client && owner === this.sessionClient;
    if (this.busy || !this.ready || !this.server.trim() || !this.username.trim() || !allowed()) { return; }
    this.busy = true;
    this.loginPending = true;
    this.loginRejected = false;
    this.message = '';
    try {
      const selected = await AppService.login(this.server, this.username, this.password, allowed, this.discoveredId);
      // The account listener may have already reset the page and started the home load.
      if (!visible() || selected !== AppService.client) { return; }
      this.resetAccountState();
      await this.load();
    } catch (e) {
      if (allowed()) {
        if (failureCode(e as Error) === 'login_rejected') {
          this.password = '';
          this.loginRejected = true;
        } else {
          this.message = errorText(e as Error);
        }
      }
    } finally {
      if (revision === this.loginRevision && this.loginPending) { this.loginPending = false; this.busy = false; }
    }
  }

  private selectDiscovered(server: DiscoveredServer): void {
    if (!this.discoveryVisible || !this.ready || this.busy || this.locked || this.signedIn) { return; }
    const previous = this.server === server.address && this.discoveredId === server.id ? this.quickAvailable : undefined;
    this.cancelLogin(); this.server = server.address; this.discoveredId = server.id;
    this.quickAvailable = previous;
    this.username = ''; this.password = ''; this.message = '';
  }
  private changeServer(value: string): void {
    if (value !== this.server) { this.cancelLogin(); this.discoveredId = ''; this.username = ''; this.password = ''; }
    this.server = value;
  }
  private openQuick(): void {
    if (!this.offerQuickConnect() || !this.discoveryVisible || !this.ready || this.signedIn ||
      this.busy || this.locked || !AppLock.permit() || this.sessionClient !== AppService.client) { return; }
    if (this.discoveredId) { router.pushUrl({ url: AppRoutes.accounts, params: { server: this.server, quick: true, expectedServerId: this.discoveredId } }); }
    else { router.pushUrl({ url: AppRoutes.accounts, params: { server: this.server, quick: true } }); }
  }

  private params(): QueryParam[] {
    return browseParams(this.mode, this.searchQuery || this.search, this.parentId, this.personId, this.librarySort, this.libraryDescending, this.collectionType, this.searchType);
  }

  private async changeSearchType(index: number): Promise<void> {
    if (!this.searchOptionsAvailable() || this.locked || !this.signedIn || !Number.isInteger(index) || index < 0 || index >= searchTypes.length || this.searchType === searchTypes[index]) { return; }
    this.searchType = searchTypes[index];
    if (this.mode === 'search') { await this.load(); }
  }

  private browseSourceChanged(offline: boolean): boolean {
    if (offline === this.offline) { return false; }
    if (this.mode === 'search') { return !!this.searchQuery; }
    if (this.searchOnly) { return false; }
    // The home action already reloads after its own committed return to online mode.
    if (this.tab === MainTab.Home && !this.mode) { return offline; }
    return this.recommendationFeed() || (this.tab === MainTab.Library &&
      (!this.mode || this.mode === 'library' || this.mode === 'offline-library'));
  }

  private browsePageOwner(version: number, client: JellyfinClient): () => boolean {
    const visit = this.browseVisit;
    const route = this.browseRouteOwner(version, client);
    return () => AppLock.permit() && visit === this.browseVisit && route();
  }

  private browseRouteOwner(version: number, client: JellyfinClient): () => boolean {
    const context = this.browseContext();
    const standalone = this.searchOnly;
    const store = AppService.experience;
    const matches = captureSessionIdentity(client.session, true);
    // An unsubmitted search draft does not replace the underlying recommendation feed.
    const feed = this.recommendationFeed();
    const discover = this.discover;
    return () => this.current(version, client) && standalone === this.searchOnly &&
      (feed ? this.recommendationFeed() && discover === this.discover : context === this.browseContext()) &&
      store === AppService.experience && matches(client.session);
  }

  private libraryNextAction(version: number): () => void {
    const client = this.sessionClient;
    const owned = client ? this.browsePageOwner(version, client) : () => false;
    return () => {
      if (!client || !this.ready || !this.signedIn || this.busy || this.searchExpanded || this.searchOnly ||
        this.offline || this.usingCache || this.browseError || this.libraryReport || this.tab !== MainTab.Library ||
        this.mode !== 'library' || this.items.length >= this.total || !owned() || !this.pageActionCurrent(version, client) ||
        AppService.experience?.snapshot().offline) { return; }
      this.load(true);
    };
  }

  private browseScroll(version: number): (first: number, last: number) => void {
    const search = this.mode === 'search';
    const next = this.mode === 'library' ? this.libraryNextAction(version) : undefined;
    const client = this.sessionClient;
    const visit = this.browseVisit;
    return (first: number, last: number): void => {
      const actors = this.tab === MainTab.Actors && !this.mode;
      const count = actors ? this.profiles.length : this.items.length;
      if (!client || !count || visit !== this.browseVisit || !this.pageActionCurrent(version, client) ||
        !Number.isInteger(first) || !Number.isInteger(last) || first < 0 || last < first) { return; }
      if (search) {
        // The user can scroll back while an append is pending. Track the latest row, excluding history.
        if (this.mode === 'search') {
          this.browseFirst = Math.max(0, first - (this.showSearchHistory() ? 1 : 0));
        }
        return;
      }
      if (!this.searchExpanded && (actors || this.recommendationFeed())) {
        this.browseFirst = first;
        return;
      }
      if (this.tab !== MainTab.Library || this.searchExpanded || last > count + 1 ||
        (this.mode !== 'library' && this.mode !== 'offline-library')) { return; }
      // Cached grids also need the first visible cell when opening global search.
      this.browseFirst = first;
      if (this.busy || !next || this.browseAppendFailed || count >= this.total) { return; }
      // Sort controls occupy index zero. The last card is at count and the manual footer at count + 1.
      const columns = UiLayout.columns(this.viewportWidth, this.fontScale).split(' ').length;
      if (last >= count - columns) { next(); }
    };
  }

  private libraryHeaderAccess(visit: number): () => boolean {
    const client = this.sessionClient;
    const context = this.browseContext();
    const store = AppService.experience;
    const matches = captureSessionIdentity(client?.session, true);
    return (): boolean => !!client && this.ready && this.signedIn && this.tab === MainTab.Library &&
      !this.searchOnly && !this.searchExpanded && (this.mode === 'library' || this.mode === 'offline-library') &&
      visit === this.browseVisit && this.pageActionCurrent(this.generation, client) && context === this.browseContext() &&
      store === AppService.experience && matches(client.session);
  }

  private libraryBackAction(visit: number): () => void {
    const current = this.libraryHeaderAccess(visit);
    return () => { if (current()) { this.leaveLibrary(); } };
  }

  private librarySearchAction(visit: number): () => void {
    const client = this.sessionClient;
    const current = this.libraryHeaderAccess(visit);
    return async () => {
      if (!client || !current() || this.librarySearchVisit === visit) { return; }
      this.takeBrowseReturn();
      // A search has no selected card. Revalidate the first visible work just as on a detail return.
      const saved = this.visibleLibraryPage(client);
      this.browseReturn = saved;
      this.librarySearchVisit = visit;
      const params: SearchRoute = { searchOnly: true };
      try {
        await router.pushUrl({ url: AppRoutes.index, params: params });
      } catch (e) {
        if (this.librarySearchVisit !== visit) { return; }
        this.librarySearchVisit = undefined;
        if (!current() || this.browseReturn !== saved) { return; }
        this.takeBrowseReturn();
        this.message = errorText(e as Error);
      }
    };
  }

  private librarySortAvailable(): boolean {
    if (this.searchExpanded || this.browseError || this.libraryReport) { return false; }
    // Only a read belonging to this library visit can be superseded by a sort change.
    return !this.busy || (this.tab === MainTab.Library && this.mode === 'library' && !!this.parentId &&
      this.libraryRead?.current() === true);
  }

  private librarySortMenu(visit: number): MenuElement[] {
    const field = this.librarySortAction(visit, false);
    const order = this.librarySortAction(visit, true);
    const entries = librarySortChoices.map((choice: BrowseChoice, index: number): MenuElement => ({
      value: text(choice.caption),
      icon: this.librarySort === choice.value ? $r('app.media.nav_check_active') : undefined,
      action: () => field(index)
    }));
    entries.push({ value: text('sort_ascending'),
      icon: !this.libraryDescending ? $r('app.media.nav_check_active') : undefined, action: () => order(0) });
    entries.push({ value: text('sort_descending'),
      icon: this.libraryDescending ? $r('app.media.nav_check_active') : undefined, action: () => order(1) });
    return entries;
  }

  private librarySortAction(visit: number, order: boolean): (index: number) => void {
    const client = this.sessionClient;
    const store = AppService.experience;
    const mode = this.mode;
    const parent = this.parentId;
    const type = this.collectionType;
    const matches = captureSessionIdentity(client?.session, true);
    return (index: number): void => {
      if (!client || !matches(client.session) || !this.signedIn || visit !== this.browseVisit || !this.pageActionCurrent(this.generation, client) ||
        store !== AppService.experience || this.tab !== MainTab.Library ||
        this.mode !== mode || this.parentId !== parent || this.collectionType !== type ||
        (mode !== 'library' && mode !== 'offline-library')) { return; }
      this.changeLibrarySort(index, order);
    };
  }

  private async changeLibrarySort(index: number, order: boolean = false): Promise<void> {
    if (!this.librarySortAvailable() || !Number.isInteger(index) || index < 0 || index >= (order ? 2 : librarySortFields.length)) { return; }
    const sort = order ? this.librarySort : librarySortFields[index]; const descending = order ? index === 1 : this.libraryDescending;
    if (this.busy && sort === this.librarySort && descending === this.libraryDescending) { return; }
    try {
      if (!AppService.experience) { throw new Error('cache_write_failed'); }
      AppService.experience.update((state: ExperienceState) => { state.librarySort = sort; state.libraryDescending = descending; });
    } catch (e) {
      this.message = errorText(e as Error);
      return;
    }
    this.librarySort = sort;
    this.libraryDescending = descending;
    if (this.browseFirst > 0) {
      // Jump before replacing the rows, including when the cache reloads synchronously.
      try { this.libraryScroller.scrollToIndex(0, false, ScrollAlign.START); } catch (e) {
        // A detached grid must not prevent the new first page from loading.
      }
    }
    try { await this.load(); } catch (e) { this.message = errorText(e as Error); }
  }

  private resetAccountState(): void {
    this.libraryFromHome = false;
    this.actorReturn = undefined;
    this.clearTabPositions();
    this.clearHomePosition();
    this.takeBrowseReturn();
    this.actorFilterSource = undefined;
    this.invalidateRemoval();
    this.catalogDialog.dismiss?.();
    this.logoutDialog.dismiss?.();
    this.pulling = false;
    this.cancelBrowseRead();
    this.clearQuickPlay();
    this.browsePagination = new BrowsePagination();
    ++this.browseVisit;
    ++this.dataActionRevision;
    ++this.searchRevision;
    this.clearSearchFailure();
    this.libraryReport = undefined;
    ++this.homeDownloadRevision;
    ++this.actorTagRevision;
    ++this.actorRemovalRevision; this.actorRemoving = false; this.actorIndexPresent = false; this.hasActorProfiles = false;
    this.discoveredId = ''; this.cancelLogin();
    this.cancelHomeRead();
    this.profiles = []; this.discoveries = []; this.homeFailures = []; this.homeError = ''; this.browseError = ''; this.actorQuery = ''; this.actorTag = ''; this.password = '';
    this.generation++; this.sessionClient = AppService.client; this.signedIn = this.sessionClient !== undefined;
    const state = AppService.experience?.snapshot();
    this.librarySort = state?.librarySort ?? 'SortName'; this.libraryDescending = state?.libraryDescending ?? false;
    this.tab = this.syncOnly ? MainTab.More : (state?.tab ?? MainTab.Home);
    this.offline = state?.offline ?? false; if (this.offline && this.tab === MainTab.Discover) { this.tab = MainTab.Home; } this.actorOrder = state?.actorOrder ?? defaultActorOrder; this.followedOnly = state?.followedOnly ?? false; this.showTags = state?.showTags ?? true; this.recentSearches = state?.searches ?? [];
    this.mode = ''; this.search = ''; this.searchQuery = ''; this.searchType = ''; this.searchHistoryError = ''; this.searchExpanded = this.searchOnly; this.searchFocused = false; this.parentId = ''; this.personId = ''; this.sectionTitle = '';
    this.collectionType = '';
    this.items = []; this.resume = []; this.homeSections = []; this.libraries = []; this.actors = []; this.downloads = []; this.homeDownloadCount = 0; this.total = 0;
    this.message = ''; this.syncMessage = ''; this.syncing = false; this.busy = false; this.usingCache = false;
    this.syncProgress = '';
    this.manualSyncError = '';
    this.pendingCount = this.pendingTotal(state);
    this.replaying = AppService.replaying;
    this.catalogTask = undefined; this.catalogReadError = ''; this.catalogIssue = ''; this.catalogCleanupFailed = false; this.catalogRepairing = false;
    this.lastSyncedAt = AppService.snapshot.syncedAt;
    this.refreshCatalog();
    this.cacheMessage = AppService.cacheRecovered ? getContext(this).resourceManager.getStringSync($r('app.string.cache_recovered').id) : '';
    if (this.discoveryVisible) { this.observeDownloads(); }
  }

  private logoutAction(): () => void {
    const revision = this.dataActionRevision;
    const client = this.sessionClient;
    const matches = captureSessionIdentity(client?.session);
    const current = (): boolean => !this.syncing && this.dataActionCurrent(revision, client) && matches(client?.session);
    return (): void => {
      if (this.logoutPending || !current()) { return; }
      const generation = this.generation;
      const prompt = ++this.logoutRevision;
      const cancel = (): void => {
        if (this.logoutRevision === prompt) { ++this.logoutRevision; }
      };
      const confirm = async (): Promise<void> => {
        if (this.logoutRevision !== prompt) { return; }
        const request = ++this.logoutRevision;
        const allowed = (): boolean => request === this.logoutRevision && generation === this.generation && current();
        if (!allowed()) { return; }
        this.logoutPending = true;
        try { await this.logout(allowed); }
        finally { this.logoutPending = false; }
      };
      showBrandDialog(() => this.getUIContext(), { width: UiLayout.compactDialog(this.viewportHeight) ? UiLayout.dialogWidth(this.viewportWidth) : undefined, height: UiLayout.compactDialog(this.viewportHeight) ? UiLayout.dialogHeightPercent() : undefined, backgroundColor: (this.amoled ? this.palette.amoledBackground : this.palette.raised), backgroundBlurStyle: BlurStyle.NONE, cornerRadius: 20, title: $r('app.string.change_account'), message: $r('app.string.logout_confirm'),
        cancel: cancel,
        buttonDirection: UiLayout.compactDialog(this.viewportHeight) && UiLayout.wideDialog(this.viewportWidth) ?
          DialogButtonDirection.HORIZONTAL : DialogButtonDirection.VERTICAL,
        buttons: [
          { defaultFocus: true, value: $r('app.string.cancel'), fontColor: this.palette.accent, action: cancel },
          { value: $r('app.string.logout'), fontColor: this.palette.danger, action: confirm }
        ]
      }, this.viewportWidth, this.viewportHeight, this.logoutDialog);
    };
  }

  private async logout(allowed: () => boolean): Promise<void> {
    const revision = this.dataActionRevision;
    const client = this.sessionClient;
    try {
      await AppService.logout(allowed);
      // The account listener may already have reset a visible page.
      if (this.discoveryVisible && revision === this.dataActionRevision && this.sessionClient === client && !AppService.client) {
        this.resetAccountState();
      }
    } catch (e) {
      if (allowed()) { this.message = errorText(e as Error); }
    }
  }

  private current(version: number, client: JellyfinClient): boolean {
    return version === this.generation && AppService.client === client && this.sessionClient === client;
  }
  private pageActionCurrent(version: number, client: JellyfinClient): boolean {
    return this.current(version, client) && this.discoveryVisible && !this.locked && AppLock.permit();
  }
  private homeSettingsAction(): () => void {
    const client = this.sessionClient;
    const matches = captureSessionIdentity(client?.session);
    const page = this.dataActionRevision;
    const visit = this.browseVisit;
    const search = this.searchRevision;
    const current = (): boolean => !!client && this.ready && this.signedIn && !this.searchOnly &&
      !this.preparingPlayback && page === this.dataActionRevision && visit === this.browseVisit &&
      search === this.searchRevision && matches(client.session) && this.homeActionCurrent(this.generation, client);
    return async (): Promise<void> => {
      if (!current() || this.settingsOpeningPage === page) { return; }
      this.settingsOpeningPage = page;
      try {
        await router.pushUrl({ url: AppRoutes.settings });
      } catch (e) {
        if (current()) { this.message = text('read_error_unknown'); }
      } finally {
        if (this.settingsOpeningPage === page) { this.settingsOpeningPage = undefined; }
      }
    };
  }
  private homeOnlineAction(): () => void {
    const client = this.sessionClient;
    const matches = captureSessionIdentity(client?.session);
    const store = AppService.experience;
    const version = this.generation;
    const page = this.dataActionRevision;
    const current = (): boolean => !!client && this.ready && this.signedIn && this.offline &&
      !this.busy && !this.preparingPlayback && !this.searchOnly && page === this.dataActionRevision &&
      store === AppService.experience && matches(client.session) && this.homeActionCurrent(version, client);
    return async (): Promise<void> => {
      if (!store || !current()) { return; }
      try {
        let changed = false;
        store.update((state: ExperienceState) => {
          state.offline = false;
          changed = true;
        }, (state: ExperienceState) => state.offline && current());
        if (changed && current()) { await this.load(); }
      } catch (e) {
        if (current()) { this.message = errorText(e as Error); }
      }
    };
  }
  private homeActionCurrent(version: number, client: JellyfinClient): boolean {
    return this.pageActionCurrent(version, client) && this.tab === MainTab.Home && !this.mode && !this.searchExpanded;
  }
  private browseContext(): string {
    // An unsubmitted term and type are independent of the directory behind the editor.
    const directory = this.tab === MainTab.Library && !this.mode;
    return JSON.stringify([this.tab, this.mode, this.parentId, this.collectionType, this.personId,
      directory ? '' : this.searchQuery || this.search, directory ? '' : this.searchType, this.librarySort, this.libraryDescending]);
  }
  private browseAction(version: number, client: JellyfinClient): () => boolean {
    if (this.recommendationFeed()) {
      const current = this.browsePageOwner(version, client);
      return () => current() && this.pageActionCurrent(version, client) && !this.searchExpanded;
    }
    const context = this.browseContext();
    const supported = this.mode === 'search' || (this.tab === MainTab.Library && (this.mode === 'library' ||
      ((!this.mode || this.mode === 'offline-library') && !this.parentId && !this.personId)));
    return () => supported && this.pageActionCurrent(version, client) && context === this.browseContext() &&
      (!this.searchExpanded || this.mode === 'search');
  }
  private browseCard(item: MediaItem): () => void {
    const client = this.sessionClient;
    const visit = this.browseVisit;
    const context = this.browseContext();
    const id = item.Id;
    const type = item.Type;
    return (): void => {
      // Appending advances the request generation while the existing cards remain live.
      if (!client || !this.signedIn || visit !== this.browseVisit || !this.pageActionCurrent(this.generation, client) ||
        this.browseError || this.libraryReport || this.searchRetryGeneration || context !== this.browseContext() ||
        (this.searchExpanded && this.mode !== 'search')) { return; }
      const current = this.items.find((row: MediaItem) => row.Id === id && row.Type === type);
      if (current) { this.open(current); }
    };
  }
  // A directory read survives draft edits, but a captured recovery button belongs to the form that rendered it.
  private recoveryContext(): string {
    return this.tab === MainTab.Library && !this.mode ? JSON.stringify([this.searchQuery, this.searchType]) : '';
  }
  private recoveryAction(version: number, client: JellyfinClient | undefined): () => boolean {
    const allowed = client ? this.browseAction(version, client) : () => false;
    const context = this.recoveryContext();
    return () => allowed() && context === this.recoveryContext();
  }
  private browseRetry(): () => void {
    const allowed = this.recoveryAction(this.generation, AppService.client);
    return () => { if (allowed() && this.browseError && !this.busy) { this.load(); } };
  }
  private cancelSearchFocus(): void {
    this.openingSearch = false;
    this.searchFocusVisit = undefined;
    this.searchFocused = false;
  }

  private focusSearchInput(visit: number): void {
    // Consume once before requesting focus. Showing or dismissing the keyboard triggers another layout.
    if (visit !== this.searchFocusVisit) { return; }
    this.searchFocusVisit = undefined;
    if (!this.searchExpanded || this.searchFocused || !this.searchFormCurrent(visit)) { return; }
    try {
      this.getUIContext().getFocusController().requestFocus('index-search-' + visit);
    } catch (_) {
      // A detached or unfocusable field can still be focused manually once it is visible.
    }
  }

  private searchAllowed(): boolean {
    return this.discoveryVisible && this.signedIn && !this.locked && AppLock.permit() &&
      this.sessionClient !== undefined && this.sessionClient === AppService.client;
  }
  private searchFormCurrent(visit: number): boolean {
    return visit === this.searchRevision && this.searchAllowed() && (this.searchExpanded || this.mode === 'search') &&
      !(this.mode === 'search' && (this.browseError || this.libraryReport));
  }
  private searchMoreAction(version: number, automatic: boolean = false): () => void {
    const client = this.sessionClient;
    const owned = client ? this.browsePageOwner(version, client) : () => false;
    const visit = this.searchRevision;
    const standalone = this.searchOnly;
    return () => {
      if (!owned() || !this.ready || !this.searchFormCurrent(visit) || this.searchOnly !== standalone ||
        this.mode !== 'search' || !this.searchQuery || this.busy || this.searchRetryGeneration ||
        this.offline || this.usingCache || this.items.length >= this.total) { return; }
      // A tap can still switch an older online view to the current account's offline results.
      if (automatic && (this.browseAppendFailed || AppService.experience?.snapshot().offline)) { return; }
      this.load(true);
    };
  }
  private searchFooterVisibility(version: number): (visible: boolean, ratio: number) => void {
    const next = this.searchMoreAction(version, true);
    return (visible: boolean, ratio: number): void => {
      if (visible && ratio > 0 && ratio <= 1) { next(); }
    };
  }
  private searchHistoryAccess(): () => boolean {
    const history = this.historyRevision;
    const client = this.sessionClient;
    const store = AppService.experience;
    const revision = this.searchRevision;
    return (): boolean => history === this.historyRevision && revision === this.searchRevision && client === this.sessionClient &&
      store !== undefined && store === AppService.experience && this.searchAllowed() &&
      (this.searchExpanded || this.mode === 'search');
  }
  private refreshSearchHistory(): void {
    // A standalone search can change the same account's history while the main page is hidden.
    const store = AppService.experience;
    const current = this.searchHistoryAccess();
    if (!store || !current()) { return; }
    try {
      const searches = store.snapshot().searches;
      if (!current()) { return; }
      this.recentSearches = searches;
      this.searchHistoryError = '';
    } catch (e) {
      if (!current()) { return; }
      this.recentSearches = [];
      this.searchHistoryError = errorText(e as Error);
    }
  }
  private clearSearchFailure(): void {
    this.searchRetryGeneration = 0;
    this.searchErrorReport = undefined;
    this.searchShareFailed = false;
  }
  private searchReloadAccess(version: number): () => boolean {
    const client = this.sessionClient;
    const revision = this.searchRevision;
    const standalone = this.searchOnly;
    const allowed = client ? this.browseAction(version, client) : () => false;
    return (): boolean => this.searchOnly === standalone && this.signedIn && this.mode === 'search' && !!this.searchQuery &&
      !this.busy && this.searchRevision === revision && allowed();
  }
  private searchRefreshAction(version: number): () => void {
    const current = this.searchReloadAccess(version);
    return () => { if (current()) { this.load(); } };
  }
  private searchFailureAccess(version: number): () => boolean {
    const current = this.searchReloadAccess(version);
    return (): boolean => this.searchRetryGeneration === version && current();
  }
  private searchRetryAction(version: number): () => void {
    const current = this.searchFailureAccess(version);
    return () => {
      if (!current()) { return; }
      // Reuse the submitted query and type. The editable draft and history belong to performSearch.
      this.getUIContext().getFocusController().clearFocus(); this.searchFocused = false;
      this.load();
    };
  }
  private prepareSearchReport(): UIContext {
    const ui = this.getUIContext();
    ui.getFocusController().clearFocus();
    this.searchFocused = false;
    return ui;
  }

  private libraryFailureAccess(version: number): () => boolean {
    const allowed = this.recoveryAction(version, this.sessionClient);
    const page = this.dataActionRevision;
    const report = this.libraryReport;
    return () => !!report && report === this.libraryReport && page === this.dataActionRevision &&
      !this.busy && !this.offline && !this.browseError && allowed();
  }

  private homeFailureAccess(failure: HomeFailure): () => boolean {
    const version = this.generation;
    const client = this.sessionClient;
    const loader = this.homeLoader;
    const page = this.dataActionRevision;
    return () => !!client && page === this.dataActionRevision && loader === this.homeLoader &&
      this.homeActionCurrent(version, client) && this.homeFailures.includes(failure);
  }

  private homeRetry(failure?: HomeFailure): () => void {
    const version = this.generation;
    const client = AppService.client;
    const loader = this.homeLoader;
    return () => {
      if (!client || !this.homeActionCurrent(version, client) || loader !== this.homeLoader) { return; }
      if (failure) {
        if (this.homeFailures.includes(failure)) { loader?.retry(failure.id); }
      } else if (this.homeError && !this.busy) { this.load(); }
    };
  }
  private reauthenticateHome(version: number, client: JellyfinClient): void {
    this.reauthenticateCurrent(client, () => this.homeActionCurrent(version, client));
  }
  private reauthenticateCurrent(client: JellyfinClient, allowed: () => boolean): void {
    if (!allowed()) { return; }
    router.pushUrl({ url: AppRoutes.accounts, params: { expectedServerId: client.session.serverId, reauthenticateUserId: client.session.userId } })
      .catch((error: Error) => { if (allowed()) { this.message = errorText(error); } });
  }

  private clearQuickPlay(): void {
    ++this.quickVisit;
    this.quickRead?.cancel?.();
    this.quickRead = undefined;
    this.preparingPlayback = false;
    if (this.quickReport?.summary === this.message) { this.message = ''; }
    this.quickReport = undefined;
    this.quickCurrent = () => false;
    this.quickRetry = undefined;
  }

  private showHome(sections: HomeSection[]): void {
    this.homeSections = sections;
    if ((this.preparingPlayback || this.quickReport) && !this.quickCurrent()) { this.clearQuickPlay(); }
    this.resume = sections.find((section: HomeSection) => section.kind === 'resume')?.items ?? [];
    this.items = sections.filter((section: HomeSection) => section.kind === 'latest' || section.kind === 'cached')
      .flatMap((section: HomeSection) => section.items);
    this.total = this.items.length;
  }

  private useCache(state: ExperienceState | undefined = AppService.experience?.snapshot('playback')): void {
    const recommendation = this.recommendationFeed();
    if (this.pagedBrowse()) { this.browsePagination.discardServerPositions(); }
    const project = (rows: MediaItem[]): MediaItem[] => projectAccountItems(rows, state);
    if (!AppService.snapshot.syncedAt) {
      if (this.tab === MainTab.Library && !this.parentId) { this.libraries = []; }
      this.items = []; this.resume = []; this.homeSections = []; this.total = 0;
      if (recommendation) { this.discoveries = []; }
      return;
    }
    if (this.tab === MainTab.Home && !this.mode) {
      this.showHome(cachedHome(AppService.snapshot, state));
    } else if (recommendation) {
      const feed = CachedRecommendations.select(AppService.snapshot, state, this.discover);
      this.showRecommendations(this.browsePagination.visible(feed.items), feed.discoveries);
    } else if (this.tab === MainTab.Library && (!this.mode || this.mode === 'offline-library') && !this.parentId) {
      const libraries = AppService.snapshot.libraries;
      this.libraries = libraries.filter(supportsHomeLibrary);
      // Only a legacy snapshot without a directory can fall back to the flat list.
      if (libraries.length > 0) { this.mode = ''; this.items = []; this.total = 0; }
      else {
        this.mode = 'offline-library';
        this.sectionTitle = getContext(this).resourceManager.getStringSync($r('app.string.cached_media').id);
        const items = cachedItems(AppService.snapshot, this.mode, '', '', '', this.librarySort, this.libraryDescending, '', '', project);
        this.items = this.browsePagination.visible(items);
        this.total = this.items.length;
      }
    } else {
      const items = cachedItems(AppService.snapshot, this.mode, this.searchQuery || this.search, this.parentId, this.personId,
        this.librarySort, this.libraryDescending, this.searchType, this.collectionType, project);
      this.items = this.pagedBrowse() ? this.browsePagination.visible(items) : items;
      this.total = this.items.length;
    }
    if (this.tab !== MainTab.Home || this.mode) { this.resume = []; }
    this.usingCache = true;
  }

  private cancelRecommendationRead(): void {
    const read = this.recommendationRead;
    this.recommendationRead = undefined;
    read?.cancel?.();
  }

  private cancelLibraryRead(): void {
    const read = this.libraryRead;
    this.libraryRead = undefined;
    read?.cancel?.();
  }

  private cancelBrowseRead(): void {
    this.resumeBrowse = undefined;
    this.directoryTarget = '';
    this.restoringPage = undefined;
    this.stopBrowseRestore?.();
    this.cancelLibraryRead();
    this.cancelRecommendationRead();
    const read = this.searchRead;
    this.searchRead = undefined;
    read?.cancel?.();
  }

  private browseScrollStart(visit: number): () => void {
    return (): void => {
      if (visit !== this.browseVisit) { return; }
      if (!this.mode && !this.searchExpanded) { this.tabPositions.delete(this.tab); }
      this.restoringPage = undefined;
      this.stopBrowseRestore?.();
    };
  }

  private restoreSearchAfterLayout(first: number, owner: ClientRead, anchor: BrowseAnchor): void {
    if (first <= 0) { return; }
    // When the form fills the viewport, adding results below it need not fire onScrollIndex.
    this.afterBrowseLayout(() => {
      this.restoringPage = undefined;
      if (!owner.current() || !this.searchAllowed() || this.mode !== 'search' || !this.items.length) { return; }
      this.browseFirst = first;
      this.restoreAnchor(this.searchScroller, this.searchCell(first), anchor);
    });
  }

  private afterBrowseLayout(action: () => void): void {
    const observer = this.getUIContext().getUIObserver();
    const restore = (): void => {
      if (this.stopBrowseRestore !== stop) { return; }
      stop();
      action();
    };
    const stop = (): void => {
      this.stopBrowseRestore = undefined;
      observer.off('didLayout', restore);
    };
    this.stopBrowseRestore = stop;
    observer.on('didLayout', restore);
  }

  private async loadBrowsePage(client: JellyfinClient, version: number, more: boolean, owner?: ClientRead,
    saved?: BrowseReturn): Promise<void> {
    const paged = this.pagedBrowse();
    const paging = this.browsePagination;
    const params = this.params();
    const read = (start: number): Promise<ItemsResult> => client.items([...params,
      { key: 'StartIndex', value: String(start) }, { key: 'Limit', value: String(BrowseRequestLimits.pageItems) }], owner);
    const loaded = more ? this.items.length : 0;
    const start = paged ? paging.offset(loaded) : loaded;
    // A cached grid has no server offset or verified prefix, even when its size happens to match.
    const returning = saved && !saved.cachedGrid && !saved.removed.size ? saved : undefined;
    const offset = returning ? Math.floor(returning.index / BrowseRequestLimits.pageItems) * BrowseRequestLimits.pageItems : start;
    let result = await read(offset);
    if (!this.current(version, client) || (owner && !owner.current())) { return; }
    if (returning) {
      const resumed = paging.resumePage(returning.items, returning.total, offset, result.Items,
        result.TotalRecordCount, this.searchType);
      if (resumed) {
        this.items = projectAccountItems(resumed, AppService.experience?.snapshot());
        this.total = paging.visibleTotal(result.TotalRecordCount);
        returning.verifiedPage = true;
        return;
      }
      if (offset !== 0) {
        if (!this.pageActionCurrent(version, client)) { return; }
        result = await read(0);
        if (!this.pageActionCurrent(version, client) || (owner && !owner.current())) { return; }
      }
    }
    if (!paged) {
      const rows = more ? [...this.items, ...(result.Items ?? [])] : result.Items ?? [];
      this.items = projectAccountItems(rows, AppService.experience?.snapshot());
      this.total = result.TotalRecordCount;
      return;
    }
    const shifted = more && paging.shifted(this.items, this.total, result.Items ?? [], result.TotalRecordCount, this.searchType);
    if (shifted) {
      // Re-read once from the shortened prefix instead of silently skipping the next card.
      if (!this.pageActionCurrent(version, client)) { return; }
      const offset = paging.prefixSize(this.items.length);
      result = await read(offset);
      if (!this.pageActionCurrent(version, client) || (owner && !owner.current())) { return; }
      if (offset !== paging.prefixSize(this.items.length) || result.TotalRecordCount !== paging.prefixSize(this.total)) {
        throw new Error('api_response_invalid');
      }
    }
    // A seek or local edit can change the loaded prefix while the next page is in flight.
    const state = AppService.experience?.snapshot();
    const rows = paging.append(this.items, result.Items ?? [], result.TotalRecordCount, this.searchType, shifted);
    const target = more && this.mode === 'search' ?
      searchAppendPosition(this.browseFirst, this.items, rows.slice(this.items.length)) : this.browseFirst;
    const moved = target !== this.browseFirst;
    const anchor = moved ? this.browseAnchor(this.searchScroller, this.searchCell(this.browseFirst), searchGridTopPadding) : undefined;
    this.items = projectAccountItems(rows, state);
    this.total = paging.visibleTotal(result.TotalRecordCount);
    if (anchor && owner) { this.restoreSearchAfterLayout(target, owner, anchor); }
  }

  private pullAction(tab: number, visit: number): () => Promise<void> {
    const client = this.sessionClient;
    const search = this.searchRevision;
    return async () => {
      if (!client || client !== this.sessionClient || client !== AppService.client ||
        visit !== this.browseVisit || search !== this.searchRevision || this.tab !== tab ||
        !this.ready || !this.signedIn || !this.discoveryVisible || this.locked || !AppLock.permit() ||
        this.searchExpanded || this.searchOnly || this.mode || this.parentId || this.personId ||
        this.busy || this.preparingPlayback || this.actorRemoving) { return; }
      await this.load(false, true);
    };
  }

  private async load(more: boolean = false, pulled: boolean = false, saved?: BrowseReturn, home?: HomeReturn,
    resumeTab: boolean = false): Promise<void> {
    if (!resumeTab && !this.mode && !this.searchExpanded) { this.tabPositions.delete(this.tab); }
    const actor = this.actorReturn;
    this.actorReturn = undefined;
    if (home && home.current()) {
      this.cancelHomeRestore();
      this.restoringHome = home;
    } else if (this.homeTabReturn && (this.tab !== MainTab.Home || this.mode || this.searchExpanded)) {
      // Reads in another tab must not discard the horizontal windows of the suspended home list.
      this.cancelHomeRestore();
    } else {
      this.clearHomePosition();
    }
    this.homeFirst = 0;
    this.takeBrowseReturn();
    this.invalidateRemoval();
    this.catalogDialog.dismiss?.();
    this.cancelBrowseRead();
    this.clearQuickPlay();
    if (this.sessionClient !== AppService.client) { this.resetAccountState(); }
    if (!more) {
      this.actorFilterSource = undefined;
      ++this.browseVisit;
      this.browsePagination = new BrowsePagination(this.mode === 'library' ? this.collectionType : undefined);
      this.browseFirst = 0;
      saved?.removed.forEach((id: string) => { this.browsePagination.remove([], id); });
      this.discoveries = [];
    }
    // A fresh standalone entry shows the existing form/history without a blank server query or home load.
    if (this.searchOnly && !this.searchQuery) { return; }
    this.cancelHomeRead();
    this.homeFailures = [];
    const version = ++this.generation;
    this.clearSearchFailure();
    this.libraryReport = undefined;
    const client = AppService.client;
    const browseAllowed = client ? this.browseAction(version, client) : () => false;
    let returning = saved?.gridAnchor ? saved : undefined;
    if (returning) {
      // A second departure during revalidation or before layout must keep the original target.
      returning.verifiedPage = false;
      if (this.mode === 'library' || this.mode === 'search') { this.restoringPage = returning; }
      // A gesture on the loading grid also takes precedence over a late result.
      this.stopBrowseRestore = (): void => {
        returning = undefined;
        this.stopBrowseRestore = undefined;
      };
    }
    let recommendation: ClientRead | undefined = undefined;
    let pageRead: ClientRead | undefined = undefined;
    this.browseAppendFailed = false;
    this.pulling = pulled;
    this.busy = true; this.message = '';
    this.lastSyncedAt = AppService.snapshot.syncedAt;
    if (!more) { this.items = []; this.resume = []; this.homeSections = []; this.homeError = ''; this.browseError = ''; this.total = 0; this.usingCache = false; }
    try {
      if (!client) { throw new Error('login_required'); }
      if (this.pendingCount === 0) { this.pendingCount = -1; }
      const state = AppService.experience?.snapshot();
      this.pendingCount = this.pendingTotal(state);
      this.replaying = AppService.replaying;
      if (this.tab === MainTab.Actors && !this.mode) {
        this.refreshActors(false, state);
        if (actor?.hidden && actor.current()) { this.restoreActorAfterLayout(actor); }
        else if (resumeTab) { this.resumeActorTab(); }
        return;
      }
      this.offline = state?.offline ?? false;
      if (this.offline && (this.tab === MainTab.Home || this.tab === MainTab.Library || this.mode || this.recommendationFeed())) { this.useCache(); return; }
      if (this.mode === 'downloads') { this.downloads = [...AppService.downloads]; return; }
      if (this.tab === MainTab.More && !this.mode) { return; }
      const directory = this.tab === MainTab.Library && (!this.mode || this.mode === 'offline-library') && !this.parentId;
      const home = this.tab === MainTab.Home && !this.mode;
      const catalogBrowse = home || directory || this.recommendationFeed() || this.mode === 'library' || this.mode === 'search';
      if (catalogBrowse && !AppLock.permit()) {
        if (!more) { this.resumeBrowse = this.browseRouteOwner(version, client); }
        return;
      }
      // A confirmed disconnection can start from the catalog, but cannot replace an online page being extended.
      if (catalogBrowse && !more && AppService.snapshot.syncedAt && NetworkPolicy.cacheRequired()) {
        this.useCache();
        return;
      }
      if (directory) {
        this.libraries = [];
        pageRead = { current: this.browsePageOwner(version, client) };
        this.libraryRead = pageRead;
        const libraries = await client.rootLibraries(pageRead);
        if (pageRead.current()) { this.libraries = libraries; this.mode = ''; }
        return;
      }
      if (this.mode || this.parentId || this.personId) {
        if (this.mode === 'search' || this.mode === 'library') {
          const owner = this.browsePageOwner(version, client);
          pageRead = { current: (): boolean => owner() && (!saved || saved.current()) };
          if (this.mode === 'search') { this.searchRead = pageRead; }
          else { this.libraryRead = pageRead; }
        }
        await this.loadBrowsePage(client, version, more, pageRead, saved);
      } else if (this.tab === MainTab.Discover) {
        recommendation = { current: this.browsePageOwner(version, client) };
        this.recommendationRead = recommendation;
        const candidates = this.discover ? await client.discoveryCandidates(DiscoveryRules.candidateLimit, recommendation) :
          await client.recommend(recommendation);
        if (!recommendation.current()) { return; }
        const visible = this.browsePagination.visible(candidates);
        const state = AppService.experience?.snapshot();
        const currentItems = projectAccountItems(visible, state);
        if (!this.discover) { this.showRecommendations(currentItems, []); return; }
        const reasons = discovery(
          currentItems,
          projectAccountItems(AppService.snapshot.items, state),
          state?.follows ?? [], AppService.snapshot.actors.map((actor: ActorSummary) => actor.person), AppService.snapshot.personCache);
        this.showRecommendations(reasons.map((d: Discovery) => d.item), reasons);
      } else {
        // A completed catalog, including an empty one, supersedes an older saved online feed.
        const preview = NetworkPolicy.cacheAllowed() ? (AppService.snapshot.syncedAt ?
          cachedHome(AppService.snapshot, AppService.experience?.snapshot('playback')) :
          savedHomePreview(AppService.local?.home() ?? [], AppService.experience?.snapshot('playback'))) : [];
        const store = AppService.experience;
        const matches = captureSessionIdentity(client.session, true);
        const ownsHome = (): boolean => this.current(version, client) && AppLock.permit() &&
          store === AppService.experience && matches(client.session);
        this.homeLoader = new ProgressiveHome(client, (value: HomeUpdate) => {
          this.showHome(value.sections);
          this.homeFailures = value.failures; this.busy = value.busy; this.usingCache = value.cached;
          if (value.error) {
            this.homeError = value.error.message;
            this.message = errorText(value.error);
            if (this.homeActionCurrent(version, client)) { this.homeScroller.scrollTo({ xOffset: 0, yOffset: 0 }); }
            if (this.homeError === 'login_expired') { this.reauthenticateHome(version, client); }
          } else if (!value.localChange && !value.busy && !value.cached && !value.failures.length) {
            try { AppService.local?.saveHome(this.homeSections); } catch (e) { this.cacheMessage = errorText(e as Error); }
            const state = store?.snapshot();
            if (ownsHome() && state && !state.offline) { client.registerVideoPlayback(); }
          }
        }, ownsHome, store);
        await this.homeLoader.start(preview);
      }
    } catch (e) {
      if (version !== this.generation || AppService.client !== client || (recommendation && !recommendation.current())) { return; }
      if (pageRead && !pageRead.current()) { return; }
      this.message = errorText(e as Error);
      // Keep the loaded rows and offset. Returning to the footer must not retry a failed page.
      if (more) {
        this.browseAppendFailed = this.mode === 'library' || this.mode === 'search';
        return;
      }
      if (client && authorizationFailure(e as Error) && browseAllowed()) {
        this.browseError = (e as Error).message;
        if (this.browseError === 'login_expired') { this.reauthenticateCurrent(client, browseAllowed); }
        return;
      }
      if (NetworkPolicy.cacheAllowed(this.offline) && mediaReadConnectionFailure(e as Error)) {
        try { this.useCache(); }
        catch (cacheError) { this.message += ' · ' + errorText(cacheError as Error); this.items = []; this.total = 0; }
      } else {
        this.homeSections = [];
      }
      if (this.tab === MainTab.Library && (!this.mode || this.mode === 'library') &&
        !this.offline && !this.usingCache && !authorizationFailure(e as Error) && browseAllowed()) {
        this.libraryReport = new ReadErrorReport(new ReadFailure(e as Error),
          this.mode === 'library' ? ReadArea.Library : ReadArea.Libraries);
      }
      if (this.mode === 'search' && this.searchQuery && !this.offline && !this.usingCache &&
        !authorizationFailure(e as Error) && browseAllowed()) {
        const report = new SearchErrorReport(e as Error, this.searchType);
        this.searchErrorReport = report;
        this.message = report.summary;
        this.searchRetryGeneration = version;
      }
    } finally {
      if (pageRead && this.libraryRead === pageRead) { this.libraryRead = undefined; }
      if (recommendation && this.recommendationRead === recommendation) { this.recommendationRead = undefined; }
      if (version === this.generation && AppService.client === client) {
        this.searchRead = undefined;
        this.pulling = false;
        this.busy = false;
        if (returning) {
          const target = returning;
          this.restoringPage = undefined;
          this.stopBrowseRestore?.();
          // Only reuse an online grid position after the selected page passed revalidation.
          if (target.verifiedPage && this.mode === 'search' && pageRead && target.gridAnchor) {
            if (target.first > 0) { this.restoringPage = target; }
            this.restoreSearchAfterLayout(target.first, pageRead, target.gridAnchor);
          } else if ((target.verifiedPage || this.recommendationFeed() || this.usingCache) && this.items.length &&
            (this.mode !== 'search' || target.cachedGrid) && browseAllowed() && target.current()) {
            if (this.mode === 'library' || this.mode === 'search') { this.restoringPage = target; }
            this.afterBrowseLayout(() => {
              this.restoringPage = undefined;
              if (browseAllowed() && target.current()) { this.restoreGridCard(target); }
            });
          }
        }
        if (resumeTab) { this.restoreTabAfterLayout(); }
        if (home && client && this.restoringHome === home) { this.restoreHomeAfterLayout(home, version, client); }
      }
    }
  }

  private saveTabPosition(): void {
    this.saveHomeTab();
    const client = this.sessionClient;
    const tab = this.tab;
    // Keep an outstanding target when another tab is selected before data or layout arrives.
    if (!client || this.mode || this.searchOnly || this.searchExpanded || this.tabPositions.has(tab) ||
      !this.pageActionCurrent(this.generation, client)) { return; }
    if (tab === MainTab.Actors) {
      const actor = this.profiles[this.browseFirst - this.actorRow(0)];
      if (!actor) { return; }
      const saved = this.actorPosition(actor.person.Id, this.browseFirst, client);
      this.tabPositions.set(tab, { current: saved.current, restore: () => this.restoreActorRow(saved) });
      return;
    }
    const matches = captureSessionIdentity(client.session, true);
    const store = AppService.experience;
    const current = (): boolean => this.signedIn && store === AppService.experience &&
      this.pageActionCurrent(this.generation, client) && matches(client.session);
    if (tab === MainTab.Library) {
      const index = this.browseFirst - (this.browseStatusVisible() ? 1 : 0);
      const id = this.directoryTarget || this.libraries[index]?.Id;
      const anchor = id && !this.directoryTarget ? this.browseAnchor(this.directoryScroller, this.browseFirst) : undefined;
      this.tabPositions.set(tab, { current: current, restore: () => {
        if (!id || this.browseError || this.libraryReport) { return; }
        const row = this.libraries.findIndex((item: MediaItem) => MediaIdentity.same(item.Id, id));
        if (row < 0) { return; }
        const cell = row + (this.browseStatusVisible() ? 1 : 0);
        this.browseFirst = cell;
        if (anchor) { this.restoreAnchor(this.directoryScroller, cell, anchor); }
        else { this.directoryScroller.scrollToIndex(cell, false, ScrollAlign.START); }
      } });
    } else if (this.recommendationFeed()) {
      const index = this.browseFirst - this.gridCardCell(0);
      if (!this.items[index]) { return; }
      const anchor = this.browseAnchor(this.libraryScroller, this.browseFirst);
      const order = this.mediaReturnOrder(this.items, index);
      const discover = this.discover;
      this.tabPositions.set(tab, {
        current: () => current() && this.recommendationFeed() && this.discover === discover,
        restore: () => this.restoreMediaPosition(order, anchor)
      });
    }
  }

  private restoreTabAfterLayout(): void {
    const tab = this.tab;
    const position = this.tabPositions.get(tab);
    if (!position || this.mode || this.searchExpanded) { return; }
    const visit = this.browseVisit;
    this.afterBrowseLayout(() => {
      if (visit !== this.browseVisit || tab !== this.tab || this.mode || this.searchExpanded ||
        this.tabPositions.get(tab) !== position) { return; }
      this.tabPositions.delete(tab);
      if (position.current()) { position.restore(); }
    });
  }

  private clearTabPositions(): void {
    this.tabPositions.clear();
    this.actorTab = undefined;
    this.browseTabs.forEach((tab: BrowseTab) => { tab.page?.stop?.(); });
    this.browseTabs.clear();
    this.personalPage?.favorites?.release();
    this.personalPage = undefined;
    this.personalTabs.clear();
    this.detailPage = undefined;
    this.detailTabs.forEach((page: DetailPage) => { page.stop?.(); });
    this.detailTabs.clear();
    this.restoringPage = undefined;
  }

  private libraryDestination(): () => void {
    const id = this.parentId;
    const title = this.sectionTitle;
    const type = this.collectionType;
    const fromHome = this.libraryFromHome;
    return () => {
      this.tab = MainTab.Library;
      this.libraryFromHome = fromHome;
      this.mode = 'library';
      this.parentId = id;
      this.sectionTitle = title;
      this.collectionType = type;
    };
  }

  private searchDestination(): () => void {
    const tab = this.tab;
    const query = this.searchQuery;
    const draft = this.search;
    const type = this.searchType;
    const expanded = this.searchExpanded;
    return () => {
      this.tab = tab;
      this.mode = 'search';
      ++this.searchRevision;
      this.cancelSearchFocus();
      this.searchQuery = query;
      this.search = draft;
      this.searchType = type;
      this.searchExpanded = expanded;
      this.refreshSearchHistory();
    };
  }

  private saveBrowseTab(requested: number): void {
    const client = this.sessionClient;
    const search = this.mode === 'search' && !!this.searchQuery && !this.browseError;
    const library = this.tab === MainTab.Library && this.mode === 'library' && !!this.parentId && !this.searchExpanded;
    const origin = this.libraryFromHome ? MainTab.Home : storedTab(this.tab);
    // Going back or reselecting the active tab pops the current destination.
    if (!client || (!library && !search) || requested === MainTab.Library || requested === origin ||
      this.searchOnly || !this.ready || !this.signedIn || !this.pageActionCurrent(this.generation, client)) { return; }
    const store = AppService.experience;
    const matches = captureSessionIdentity(client.session, true);
    const page = this.restoringPage ?? (search ? this.visibleSearchPage(client) : this.visibleLibraryPage(client));
    this.browseTabs.get(origin)?.page?.stop?.();
    if (page) {
      page.stop = AppService.observeMediaRemovals((id: string) => { page.removed.add(MediaIdentity.key(id)); });
    }
    this.browseTabs.set(origin, {
      restore: search ? this.searchDestination() : this.libraryDestination(), page: page,
      current: () => this.ready && this.signedIn && store === AppService.experience &&
        this.pageActionCurrent(this.generation, client) && matches(client.session)
    });
  }

  private takeBrowseTab(requested: number): BrowseTab | undefined {
    const saved = this.browseTabs.get(requested);
    if (!saved) { return undefined; }
    this.browseTabs.delete(requested);
    saved.page?.stop?.();
    return saved.current() ? saved : undefined;
  }

  private visibleSearchPage(client: JellyfinClient): BrowseReturn | undefined {
    // The form and summary precede one heading per nonempty group. A heading targets its first card.
    let cell = this.browseFirst - 2;
    if (cell < 0) { return undefined; }
    for (const type of searchTypes.slice(1)) {
      const rows = this.items.filter((item: MediaItem) => item.Type === type);
      if (!rows.length) { continue; }
      if (cell <= rows.length) { return this.rememberBrowse(rows[Math.max(0, cell - 1)], client); }
      cell -= rows.length + 1;
    }
    return undefined;
  }

  private visibleLibraryPage(client: JellyfinClient): BrowseReturn | undefined {
    const item = this.items[this.browseFirst - this.gridCardCell(0)];
    return item ? this.rememberBrowse(item, client) : undefined;
  }

  private switchTab(requested: number): void {
    this.saveBrowseTab(requested);
    const destination = this.takeBrowseTab(requested);
    // Back from the directory pops it. Returning to More from another tab resumes it.
    const leaveDirectory = this.tab === MainTab.Library && !this.libraryFromHome && requested === MainTab.More;
    const resumeDirectory = !destination && requested === MainTab.More && !leaveDirectory &&
      this.tabPositions.get(MainTab.Library)?.current() === true;
    const index = resumeDirectory ? MainTab.Library : requested;
    const resumeTab = resumeDirectory || index !== this.tab || this.searchExpanded || this.mode === 'search';
    const returning = !resumeDirectory && index === MainTab.Library && this.tab === MainTab.Library && this.mode === 'library' &&
      !this.searchExpanded && this.sessionClient === AppService.client && !this.locked && !this.libraryFromHome;
    const directoryId = returning ? this.parentId : '';
    if (index !== this.tab) {
      if (!leaveDirectory) { this.saveTabPosition(); }
      if (!destination && index === MainTab.More) { this.tabPositions.delete(MainTab.Library); }
      this.logoutDialog.dismiss?.();
      ++this.logoutRevision;
    }
    if (this.searchExpanded || this.mode === 'search') { ++this.searchRevision; }
    try { AppService.experience?.update((state: ExperienceState) => { state.tab = storedTab(index); }); } catch (e) { this.message = errorText(e as Error); }
    this.libraryFromHome = false;
    this.tab = index; this.mode = ''; this.parentId = ''; this.personId = ''; this.search = ''; this.searchQuery = ''; this.searchType = ''; this.searchExpanded = false; this.searchFocused = false;
    this.collectionType = '';
    this.items = []; this.resume = []; this.homeSections = []; this.libraries = []; this.actors = []; this.downloads = [];
    this.sectionTitle = ''; this.total = 0; this.usingCache = false;
    const detail = this.detailTabs.get(requested);
    this.detailTabs.delete(requested);
    detail?.stop?.();
    if (destination && destination.current()) { destination.restore(); }
    const home = index === MainTab.Home && !destination ? this.takeHomeTab() : undefined;
    const saved = destination?.page ?? detail?.feed;
    if (detail?.current() && (!destination || destination.current()) && (!saved || saved.current())) {
      // The detail is still on top. Defer refreshing its parent until the user actually returns.
      this.cancelHomeRead();
      this.cancelBrowseRead();
      this.clearQuickPlay();
      ++this.generation;
      ++this.browseVisit;
      this.busy = false;
      this.browseError = '';
      this.homeError = '';
      this.tabPositions.delete(index);
      if (saved) { saved.stop = undefined; }
      this.pushMedia(detail.item, saved, home, detail.route);
      return;
    }
    if (destination && destination.current()) {
      // Restore the route before checking its page context. Never submit the draft or rewrite history.
      this.load(false, false, destination.page?.current() ? destination.page : undefined);
      return;
    }
    this.load(false, false, undefined, home, resumeTab);
    // A new read cancels prior scroll requests. Bind this return to the new directory visit.
    this.directoryTarget = directoryId;
    const personal = this.personalTabs.get(index);
    this.personalTabs.delete(index);
    if (personal?.current()) { this.openPersonal(personal.url, personal.route, personal.favorites?.selection); }
  }

  private leaveLibrary(): void {
    // A legacy flat cache is the directory itself. Reopening the directory would show it again.
    if (this.mode !== 'library') {
      this.switchTab(MainTab.More);
      return;
    }
    this.switchTab(this.libraryFromHome ? MainTab.Home : MainTab.Library);
  }

  onBackPress(): boolean {
    if (!this.locked && this.signedIn && this.searchFocused && (this.searchExpanded || this.mode === 'search')) {
      this.getUIContext().getFocusController().clearFocus();
      this.searchFocused = false;
      return true;
    }
    if (!this.locked && this.signedIn && (this.searchExpanded || this.mode === 'search')) {
      if (this.searchOnly) { return false; }
      this.switchTab(this.tab);
      return true;
    }
    if (!this.locked && this.signedIn && this.tab === MainTab.Library) {
      this.leaveLibrary();
      return true;
    }
    return false;
  }

  private rememberBrowse(item: MediaItem, client: JellyfinClient): BrowseReturn | undefined {
    const search = this.mode === 'search' && !!this.searchQuery;
    const library = this.tab === MainTab.Library && this.mode === 'library' && !!this.parentId;
    const cachedGrid = this.usingCache && (search || library || (this.tab === MainTab.Library && this.mode === 'offline-library'));
    const recommendation = this.recommendationFeed();
    const discover = this.discover;
    if (!recommendation && !cachedGrid && ((!search && !library) || this.usingCache || this.offline ||
      this.browsePagination.hasDeletedRows())) { return undefined; }
    // The server index includes skipped episodes, even when the grid contains only later cards.
    const rows = search && cachedGrid ? this.groupedSearchCards() : this.browsePagination.prefix(this.items);
    const index = rows.findIndex((row: MediaItem) => row.Id === item.Id && row.Type === item.Type);
    if (index < 0) { return undefined; }
    const context = this.browseContext();
    const standalone = this.searchOnly;
    const matches = captureSessionIdentity(client.session, true);
    const store = AppService.experience;
    const current = (): boolean => this.sessionClient === client && AppService.client === client &&
      store === AppService.experience && matches(client.session) && context === this.browseContext() &&
      !this.locked && AppLock.permit() && (search ? this.searchOnly === standalone : !this.searchExpanded) &&
      (!recommendation || (this.recommendationFeed() && discover === this.discover));
    const saved: BrowseReturn = { current: current, items: rows, total: this.browsePagination.prefixSize(this.total), index: index,
      first: search ? this.browseFirst : Math.min(this.browseFirst, index + 1), removed: new Set<string>() };
    saved.cachedGrid = cachedGrid;
    if (search) {
      // A stable server page can keep the first visible row. Cache refreshes can reorder every group.
      const cell = cachedGrid ? this.searchCardCell(rows, index) : this.searchCell(this.browseFirst);
      saved.gridAnchor = this.browseAnchor(this.searchScroller, cell, searchGridTopPadding);
    } else {
      saved.gridAnchor = this.browseAnchor(this.libraryScroller, this.gridCardCell(index));
    }
    return saved;
  }

  private groupedSearchCards(): MediaItem[] {
    return searchTypes.slice(1).flatMap((type: string) => this.items.filter((item: MediaItem) => item.Type === type));
  }

  private showSearchHistory(): boolean {
    return this.searchExpanded && this.recentSearches.length > 0;
  }

  private searchCell(first: number): number {
    return first + (this.showSearchHistory() ? 1 : 0);
  }

  private searchCardCell(rows: MediaItem[], index: number): number {
    // The form and summary precede one heading per nonempty group, including the selected group.
    let cell = this.searchCell(2 + index);
    for (let i = 0; i <= index; i++) {
      if (i === 0 || rows[i].Type !== rows[i - 1].Type) { cell++; }
    }
    return cell;
  }

  private browseAnchor(scroller: Scroller, index: number, topPadding: number = 0): BrowseAnchor {
    const anchor: BrowseAnchor = {
      width: this.viewportWidth, height: this.viewportHeight, fontScale: this.fontScale
    };
    try {
      const rect = scroller.getItemRect(index);
      // getItemRect includes padding, while START aligns inside the padded content.
      if (rect.height > 0 && Number.isFinite(rect.y)) { anchor.offset = topPadding - rect.y; }
    } catch (_) {
      // Detached lists can still restore by identity without an offset.
    }
    return anchor;
  }

  private restoreAnchor(scroller: Scroller, index: number, anchor: BrowseAnchor): void {
    const sameLayout = anchor.width === this.viewportWidth && anchor.height === this.viewportHeight &&
      anchor.fontScale === this.fontScale;
    if (!sameLayout || anchor.offset === undefined) {
      scroller.scrollToIndex(index, false, ScrollAlign.START);
    } else {
      scroller.scrollToIndex(index, false, ScrollAlign.START, { extraOffset: LengthMetrics.vp(anchor.offset) });
    }
  }

  private gridStatusVisible(): boolean {
    return this.browseStatusVisible() &&
      !(this.mode === 'library' && this.items.length < this.total);
  }

  private gridCardCell(index: number): number {
    // Both grids have one controls row. A paged library shows its loading status in the footer.
    return index + 1 + (this.gridStatusVisible() ? 1 : 0);
  }

  private restoreGridCard(saved: BrowseReturn): void {
    const anchor = saved.gridAnchor;
    if (!anchor) { return; }
    if (saved.verifiedPage && this.mode === 'library') {
      // The same card can move if a removal lands between revalidation and layout.
      const current = this.items[saved.index];
      if (current && this.mediaPositionKey(current) === this.mediaPositionKey(saved.items[saved.index])) {
        if (anchor.offset === undefined && saved.first > 0) {
          this.libraryScroller.scrollToIndex(saved.first, false, ScrollAlign.START);
        } else {
          this.restoreAnchor(this.libraryScroller, this.gridCardCell(saved.index), anchor);
        }
        return;
      }
    }
    this.restoreMediaPosition(this.mediaReturnOrder(saved.items, saved.index), anchor);
  }

  private mediaReturnOrder(items: MediaItem[], index: number): string[] {
    // Retain identities only, preferring the next surviving neighbour after a removal.
    return items.slice(index).concat(items.slice(0, index).reverse()).map((item: MediaItem) => this.mediaPositionKey(item));
  }

  private restoreMediaPosition(order: string[], anchor: BrowseAnchor): void {
    const positions = new Map<string, number>();
    const rows = this.mode === 'search' ? this.groupedSearchCards() : this.items;
    rows.forEach((item: MediaItem, index: number) => positions.set(this.mediaPositionKey(item), index));
    for (const key of order) {
      const index = positions.get(key);
      if (index === undefined) { continue; }
      if (this.mode === 'search') {
        this.restoreAnchor(this.searchScroller, this.searchCardCell(rows, index), anchor);
      } else {
        this.restoreAnchor(this.libraryScroller, this.gridCardCell(index), anchor);
      }
      return;
    }
  }

  private homeShelfKey(section: HomeSection): string {
    return section.libraryId ? 'library-' + MediaIdentity.key(section.libraryId) : section.id;
  }

  private mediaPositionKey(item: MediaItem): string { return item.Type + ':' + MediaIdentity.key(item.Id); }

  private homeStart(section: HomeSection): number {
    const saved = this.homeWindows.get(this.homeShelfKey(section));
    if (!saved) { return 0; }
    const index = section.items.findIndex((row: MediaItem) => this.mediaPositionKey(row) === saved);
    return Math.max(0, index);
  }

  private homeScroll(id: string): (item: MediaItem) => void {
    const shelf = this.currentShelf(id);
    return (item: MediaItem): void => {
      const section = shelf();
      if (!section || !section.items.some((row: MediaItem) => row.Id === item.Id && row.Type === item.Type)) { return; }
      this.cancelHomeRestore();
      this.homeWindows.set(this.homeShelfKey(section), this.mediaPositionKey(item));
    };
  }

  private homeRow(index: number): number {
    // The menu is a single row even when it also contains retry actions.
    const status = this.browseStatusVisible();
    return index + 1 + (status ? 1 : 0) + (this.offline ? 1 : 0) + (this.quickReport ? 1 : 0);
  }

  private rememberHome(section: HomeSection, item: MediaItem, client: JellyfinClient): HomeReturn {
    this.homeWindows.set(this.homeShelfKey(section), this.mediaPositionKey(item));
    return this.homePosition(this.homeSections.indexOf(section), client);
  }

  private homeIndex(version: number): (first: number) => void {
    return (first: number): void => {
      if (version === this.generation && this.tab === MainTab.Home && !this.mode && !this.searchExpanded) {
        this.homeFirst = first;
      }
    };
  }

  private saveHomeTab(): void {
    const client = this.sessionClient;
    if (!client || !this.homeActionCurrent(this.generation, client) || this.searchOnly || this.homeError ||
      (!this.homeSections.length && !this.restoringHome)) { return; }
    // Switching away before layout should retain the pending target, not the loading placeholder.
    this.homeTabReturn = this.restoringHome ?? this.homePosition(this.homeFirst - this.homeRow(0), client);
    this.cancelHomeRestore();
  }

  private takeHomeTab(): HomeReturn | undefined {
    const saved = this.homeTabReturn;
    this.homeTabReturn = undefined;
    return saved;
  }

  private homePosition(index: number, client: JellyfinClient): HomeReturn {
    const section = this.homeSections[index];
    const shelf = section ? this.homeShelfKey(section) : '';
    const store = AppService.experience;
    const matches = captureSessionIdentity(client.session);
    const current = (): boolean => this.homeActionCurrent(this.generation, client) && store === AppService.experience &&
      matches(client.session) && !this.searchOnly;
    const saved: HomeReturn = { shelf: shelf, current: current, hidden: false };
    // No shelf at the top. Keep shortcuts, status and offline controls in view.
    if (!section) { return saved; }
    try {
      const rect = this.homeScroller.getItemRect(this.homeRow(index));
      if (rect.height > 0 && Number.isFinite(rect.y)) { saved.offset = homeListTopPadding - rect.y; }
    } catch (_) {
      // Detached lists still have a section identity.
    }
    return saved;
  }

  private cancelHomeRestore(): void {
    this.restoringHome = undefined;
    this.stopHomeRestore?.();
  }

  private clearHomePosition(): void {
    this.cancelHomeRestore();
    this.homeReturn = undefined;
    this.homeTabReturn = undefined;
    this.homeFirst = 0;
    this.homeWindows.clear();
  }

  private restoreHomeAfterLayout(saved: HomeReturn, version: number, client: JellyfinClient): void {
    if (!saved.current() || this.homeError || !this.homeSections.length) { this.clearHomePosition(); return; }
    if (!saved.shelf) { this.cancelHomeRestore(); return; }
    this.restoringHome = saved;
    // Wait for the last request and the removal of the loading row before counting visible rows.
    const observer = this.getUIContext().getUIObserver();
    const restore = (): void => {
      if (this.stopHomeRestore !== stop) { return; }
      this.cancelHomeRestore();
      if (!this.homeActionCurrent(version, client) || !saved.current() || this.homeError) { return; }
      const index = this.homeSections.findIndex((section: HomeSection) => this.homeShelfKey(section) === saved.shelf);
      if (index < 0) { return; }
      const row = this.homeRow(index);
      if (saved.offset !== undefined) {
        this.homeScroller.scrollToIndex(row, false, ScrollAlign.START, { extraOffset: LengthMetrics.vp(saved.offset) });
      } else {
        this.homeScroller.scrollToIndex(row, false, ScrollAlign.START);
      }
    };
    const stop = (): void => {
      this.stopHomeRestore = undefined;
      observer.off('didLayout', restore);
    };
    this.stopHomeRestore = stop;
    observer.on('didLayout', restore);
  }

  private detailOrigin(): number {
    return this.libraryFromHome ? MainTab.Home : storedTab(this.tab);
  }

  private returnFromDetail(home?: HomeReturn, saved?: BrowseReturn): boolean {
    const page = this.detailPage;
    this.detailPage = undefined;
    if (!page || !page.current() || page.route.origin !== this.detailOrigin()) { return false; }
    const result = personalReturn(router.getParams?.(), page.route.visit, AppService.experience?.snapshot().offline ?? this.offline);
    if (!result || result.target === page.route.origin) { return false; }
    if (home?.hidden && home.current()) { this.restoringHome = home; }
    if (saved?.current()) {
      if (this.recommendationFeed()) { page.feed = saved; }
      else { this.restoringPage = saved; }
    }
    page.route.offset = result.offset;
    page.route.series = result.series;
    page.route.cast = result.cast;
    if (page.item.Type === 'BoxSet') { page.route.collection = result.collection; }
    const origin = page.route.origin;
    page.stop = AppService.observeMediaRemovals((id: string) => {
      page.feed?.removed.add(MediaIdentity.key(id));
      if (page.route.collection && MediaIdentity.same(id, page.route.collection.id)) { page.route.collection = undefined; }
      if (MediaIdentity.same(id, page.item.Id) && this.detailTabs.get(origin) === page) {
        this.detailTabs.delete(origin);
        page.stop?.();
      }
    });
    this.detailTabs.set(origin, page);
    this.switchTab(result.target);
    return true;
  }

  private open(item: MediaItem, section?: HomeSection): Promise<void> {
    const client = this.sessionClient;
    const saved = client ? this.rememberBrowse(item, client) : undefined;
    const home = client && section ? this.rememberHome(section, item, client) : undefined;
    return this.pushMedia(item, saved, home);
  }

  private async pushMedia(item: MediaItem, saved?: BrowseReturn, home?: HomeReturn,
    previous?: DetailNavigation): Promise<void> {
    const client = this.sessionClient;
    const visit = this.browseVisit;
    if (this.detailPage?.current()) { return; }
    this.takeBrowseReturn();
    this.browseReturn = saved;
    this.homeReturn = home;
    let page: DetailPage | undefined = undefined;
    if (client && !this.searchOnly && !this.syncOnly && this.mode !== 'offline-library' &&
      ['Movie', 'Series', 'Season', 'Episode', 'BoxSet'].includes(item.Type)) {
      const matches = captureSessionIdentity(client.session, true);
      const store = AppService.experience;
      const route: DetailNavigation = { origin: this.detailOrigin(), visit: ++this.personalVisit, offset: previous?.offset,
        collection: previous?.collection, series: previous?.series, cast: previous?.cast };
      page = { item: { Id: item.Id, Type: item.Type, Name: item.Name }, route: route,
        current: () => this.ready && this.signedIn && store === AppService.experience &&
          client === this.sessionClient && matches(client.session) && this.pageActionCurrent(this.generation, client) };
    }
    this.detailPage = page;
    try {
      if (page) {
        await router.pushUrl({ url: item.Type === 'BoxSet' ? AppRoutes.collection : AppRoutes.detail,
          params: { item: item, navigation: page.route } });
      } else {
        await router.pushUrl({ url: item.Type === 'BoxSet' ? AppRoutes.collection : AppRoutes.detail, params: { item: item } });
      }
    } catch (e) {
      if (this.detailPage !== page || this.browseReturn !== saved || this.homeReturn !== home) { return; }
      this.detailPage = undefined;
      this.homeReturn = undefined;
      this.takeBrowseReturn();
      if (client && visit === this.browseVisit && this.pageActionCurrent(this.generation, client)) {
        if (previous && page?.current()) { this.load(false, false, saved, home); }
        this.message = errorText(e as Error);
      }
    }
  }

  private dataActionCurrent(revision: number, client: JellyfinClient | undefined): boolean {
    return this.ready && this.signedIn && client !== undefined && revision === this.dataActionRevision &&
      this.pageActionCurrent(this.generation, client) && this.tab === MainTab.More && !this.mode && !this.searchExpanded;
  }
  private pendingTotal(state: ExperienceState | undefined): number {
    return state ? PendingWork.countItems(state) : -1;
  }
  private refreshPendingCount(current: () => boolean): string {
    // A failed batch can still have acknowledged earlier items.
    try {
      const count = this.pendingTotal(AppService.experience?.snapshot());
      if (current()) { this.pendingCount = count; }
      return '';
    } catch (e) {
      return errorText(e as Error);
    }
  }
  private manualSyncAction(): () => Promise<void> {
    const revision = this.dataActionRevision; const client = this.sessionClient; const store = AppService.experience;
    const owned = (): boolean => this.dataActionCurrent(revision, client) && store === AppService.experience;
    return async () => {
      if (!owned()) { return; }
      // Query refreshes must not invalidate a constructor-bound entry; bind request versions at the actual click.
      const generation = this.generation; const operation = ++this.manualSyncRevision;
      const allowed = (): boolean => owned() && generation === this.generation && operation === this.manualSyncRevision;
      let failure = '';
      try {
        await AppService.flushPending();
      } catch (e) {
        if (!allowed()) { return; }
        failure = errorText(e as Error);
      }
      if (!allowed()) { return; }
      const readError = this.refreshPendingCount(allowed);
      if (allowed()) { this.manualSyncError = failure || readError; }
    };
  }
  private catalogSummaryAction(): () => void {
    const revision = this.dataActionRevision; const client = this.sessionClient; const store = AppService.experience;
    const allowed = (): boolean => this.dataActionCurrent(revision, client) && store === AppService.experience;
    return () => {
      if (!allowed()) { return; }
      try {
        this.refreshCatalog();
        if (!allowed()) { return; }
        const completion = this.catalogTask?.completion;
        const message = this.catalogReadError ? text(this.catalogReadError) : completion ?
          text('sync_summary_detail', new Date(completion.completedAt).toLocaleString(), String(completion.movies),
            String(completion.shows), String(completion.episodes), String(completion.actors)) :
          this.lastSyncedAt ? text('sync_summary_legacy', new Date(this.lastSyncedAt).toLocaleString()) : text('not_synced');
        showBrandDialog(() => this.getUIContext(), {
          width: UiLayout.compactDialog(this.viewportHeight) ? UiLayout.dialogWidth(this.viewportWidth) : undefined,
          height: UiLayout.compactDialog(this.viewportHeight) ? UiLayout.dialogHeightPercent() : undefined,
          backgroundColor: this.amoled ? this.palette.amoledBackground : this.palette.raised,
          backgroundBlurStyle: BlurStyle.NONE, cornerRadius: 20,
          title: $r('app.string.sync_summary'), message: message,
          buttonDirection: UiLayout.compactDialog(this.viewportHeight) && UiLayout.wideDialog(this.viewportWidth) ? DialogButtonDirection.HORIZONTAL : DialogButtonDirection.VERTICAL,
          buttons: [{ defaultFocus: true, value: $r('app.string.ok'), fontColor: this.palette.accent, action: () => {} }]
        }, this.viewportWidth, this.viewportHeight, this.syncOnly ? this.catalogDialog : undefined);
      } catch (e) { if (allowed()) { this.syncMessage = errorText(e as Error); } }
    };
  }

  private async sync(): Promise<void> {
    const version = this.generation; const client = this.sessionClient;
    if (!client || !this.pageActionCurrent(version, client) || this.offline || this.syncing || !this.catalogView().canStart) { return; }
    const store = AppService.experience;
    const manualRevision = this.manualSyncRevision;
    const fromSettings = this.syncOnly;
    const current = (): boolean => this.pageActionCurrent(version, client) && store === AppService.experience;
    this.syncing = true;
    this.syncMessage = '';
    try {
      await AppService.sync((message: string) => {
        // Settings may close while its confirmed task runs. The coordinator owns cancellation.
        if (current()) { this.syncProgress = message; }
        else if (!fromSettings) { throw new Error('sync_cancelled'); }
      });
      if (current()) { this.refreshActors(); }
    } catch (e) {
      if (current()) { this.syncMessage = errorText(e as Error); }
    } finally {
      if (this.sessionClient === client) {
        this.syncProgress = '';
        this.syncing = false;
      }
      if (current()) {
        this.lastSyncedAt = AppService.snapshot.syncedAt;
        this.refreshCatalog();
        const readError = current() ? this.refreshPendingCount(current) : '';
        if (current() && !this.syncMessage) {
          if (readError) { this.syncMessage = readError; }
          else if (this.pendingCount === 0 && manualRevision === this.manualSyncRevision) { this.manualSyncError = ''; }
        }
      }
    }
  }

  private catalogView(): CatalogTaskView {
    return catalogTaskView(this.catalogTask, this.catalogReadError, this.offline, this.catalogCleanupFailed);
  }
  private catalogText(): string {
    const view = this.catalogView();
    return !view.key ? '' : view.retryAt ? text(view.key, view.values[0], new Date(view.retryAt).toLocaleString(), view.values[1]) : text(view.key, ...view.values);
  }
  private refreshCatalog(): void {
    const client = this.sessionClient;
    if (!client || client !== AppService.client || this.locked || !AppLock.permit()) { return; }
    this.catalogIssue = CatalogWork.issue; this.catalogCleanupFailed = CatalogWork.cleanupFailed(client.session);
    try { this.catalogTask = AppService.catalogState(); this.catalogReadError = ''; }
    catch (e) {
      this.catalogTask = undefined;
      this.catalogReadError = failureCode(e as Error) === 'catalog_sync_state_invalid' ? 'catalog_sync_state_invalid' : 'catalog_sync_storage_failed';
    }
  }
  private catalogUpdated(): void {
    if (this.locked) {
      this.actorReturn = undefined;
      this.clearTabPositions();
      this.clearHomePosition();
      this.directoryTarget = '';
      this.actorFilterSource = undefined;
      this.logoutDialog.dismiss?.();
      this.catalogDialog.dismiss?.();
      this.takeBrowseReturn();
      // Only interrupted first pages need a new read. Keep loaded rows on a cancelled append.
      const client = this.sessionClient;
      const homeBusy = !!this.homeLoader && this.busy;
      const interrupted = homeBusy || !!this.recommendationRead ||
        ((this.libraryRead || this.searchRead) && !this.items.length);
      if (homeBusy) { this.cancelHomeRead(); }
      const resume = this.resumeBrowse;
      ++this.browseVisit;
      this.cancelBrowseRead();
      this.resumeBrowse = interrupted && client ? this.browseRouteOwner(this.generation, client) : resume;
      this.pulling = false; this.clearQuickPlay();
      this.invalidateRemoval(); ++this.logoutRevision; this.cancelLogin();
    }
    if (this.locked && (this.searchOnly || this.searchExpanded || this.mode === 'search')) {
      this.cancelSearchFocus();
      ++this.searchRevision;
    }
    if (!this.discoveryVisible || !this.ready || this.locked || !AppLock.permit() || this.sessionClient !== AppService.client) { return; }
    const resume = this.resumeBrowse;
    this.resumeBrowse = undefined;
    if (resume?.()) { this.load(); }
    this.refreshCatalog();
    if (this.lastSyncedAt !== AppService.snapshot.syncedAt) { this.lastSyncedAt = AppService.snapshot.syncedAt; this.refreshActors(); }
  }
  private catalogActionAccess(client: JellyfinClient): () => boolean {
    const version = this.generation;
    const visit = this.browseVisit;
    const tab = this.tab;
    const matches = captureSessionIdentity(client.session);
    const local = AppService.local;
    const store = AppService.experience;
    return (): boolean => this.pageActionCurrent(version, client) && visit === this.browseVisit &&
      this.tab === tab && !this.mode && !this.searchExpanded && matches(client.session) &&
      local === AppService.local && store === AppService.experience;
  }

  private catalogStartAction(): () => void {
    const version = this.generation;
    const client = this.sessionClient;
    if (!this.syncOnly || !client) {
      return (): void => { if (client && this.pageActionCurrent(version, client)) { this.sync(); } };
    }
    const access = this.catalogActionAccess(client);
    const revision = this.dataActionRevision;
    const request = this.catalogTask?.requestId;
    return (): void => {
      const available = (): boolean => {
        if (!this.syncOnly || !access() || !this.dataActionCurrent(revision, client) ||
          this.offline || this.syncing || this.catalogRepairing) { return false; }
        this.refreshCatalog();
        return this.catalogView().canStart && request === this.catalogTask?.requestId;
      };
      if (!available()) { return; }
      let pending = true;
      const cancel = (): void => { pending = false; };
      showBrandDialog(() => this.getUIContext(), {
        title: $r('app.string.sync_library'), message: $r('app.string.sync_background_summary'),
        backgroundColor: this.amoled ? this.palette.amoledBackground : this.palette.raised,
        backgroundBlurStyle: BlurStyle.NONE, cornerRadius: 20,
        buttonDirection: UiLayout.compactDialog(this.viewportHeight) && UiLayout.wideDialog(this.viewportWidth) ?
          DialogButtonDirection.HORIZONTAL : DialogButtonDirection.VERTICAL,
        cancel: cancel,
        buttons: [{ defaultFocus: true, value: $r('app.string.cancel'), fontColor: this.palette.accent, action: cancel },
          { value: $r('app.string.sync_library'), fontColor: this.palette.accent, action: async () => {
            if (!pending) { return; }
            pending = false;
            if (!available()) { return; }
            try {
              if (AppService.experience?.snapshot().offline !== false || !access()) { return; }
              await this.sync();
            } catch (e) {
              if (access()) { this.syncMessage = errorText(e as Error); }
            }
          } }]
      }, this.viewportWidth, this.viewportHeight, this.catalogDialog);
    };
  }
  private catalogRepairAction(): () => void {
    const version = this.generation; const client = this.sessionClient;
    return (): void => { if (client && this.pageActionCurrent(version, client)) { this.openCatalogRepair(); } };
  }
  private catalogCancelAction(): () => void {
    const version = this.generation; const client = this.sessionClient;
    const requestId = this.catalogTask?.requestId;
    return (): void => {
      if (!client || !requestId || !this.pageActionCurrent(version, client)) { return; }
      try { AppService.cancelSync(requestId); this.refreshCatalog(); }
      catch (e) { this.syncMessage = errorText(e as Error); }
    };
  }
  private openCatalogRepair(): void {
    const client = this.sessionClient;
    if (!client || this.tab !== MainTab.More || this.catalogRepairing) { return; }
    const current = this.catalogActionAccess(client);
    if (!current()) { return; }
    this.refreshCatalog(); if (!this.catalogView().canRepair) { return; }
    let token: string;
    try { token = AppService.catalogRepairToken(this.catalogReadError ? '' : this.catalogTask?.requestId ?? ''); }
    catch (e) { this.syncMessage = errorText(e as Error); this.refreshCatalog(); return; }
    let pending = true;
    const cancel = (): void => { pending = false; };
    showBrandDialog(() => this.getUIContext(), {
      width: UiLayout.compactDialog(this.viewportHeight) ? UiLayout.dialogWidth(this.viewportWidth) : undefined,
      height: UiLayout.compactDialog(this.viewportHeight) ? UiLayout.dialogHeightPercent() : undefined,
      backgroundColor: this.amoled ? this.palette.amoledBackground : this.palette.raised, backgroundBlurStyle: BlurStyle.NONE, cornerRadius: 20,
      title: $r('app.string.catalog_sync_reset'), message: $r('app.string.catalog_sync_reset_confirm'),
      buttonDirection: UiLayout.compactDialog(this.viewportHeight) && UiLayout.wideDialog(this.viewportWidth) ? DialogButtonDirection.HORIZONTAL : DialogButtonDirection.VERTICAL,
      cancel: cancel,
      buttons: [{ defaultFocus: true, value: $r('app.string.cancel'), fontColor: this.palette.accent, action: cancel },
        { value: $r('app.string.catalog_sync_reset'), fontColor: this.palette.warm, action: async () => {
          if (!pending) { return; }
          pending = false;
          if (!current() || this.catalogRepairing) { return; }
          this.catalogRepairing = true;
          // The dialog has already closed. Keep watching until the coordinator finishes its guarded write.
          let concealed = false;
          const release = AppLock.onConceal(() => { concealed = true; });
          const allowed = (): boolean => !concealed && current();
          try {
            await AppService.repairCatalog(token, allowed);
            if (allowed()) { this.syncMessage = text('catalog_sync_reset_done'); this.refreshCatalog(); }
          } catch (e) {
            if (allowed()) { this.syncMessage = errorText(e as Error); this.refreshCatalog(); }
          } finally {
            release();
            if (this.sessionClient === client) { this.catalogRepairing = false; }
          }
        } }]
    }, this.viewportWidth, this.viewportHeight, this.catalogDialog);
  }

  private openLibrary(section: HomeSection): void {
    this.saveHomeTab();
    const type = section.collectionType ?? this.libraries.find((library: MediaItem) => library.Id === section.libraryId)?.CollectionType ?? '';
    this.enterLibrary(section.libraryId, section.name, type, true);
  }

  private libraryAction(id: string): () => void {
    const client = this.sessionClient;
    const visit = this.browseVisit;
    return (): void => {
      if (!client || !this.signedIn || visit !== this.browseVisit || !this.pageActionCurrent(this.generation, client) ||
        this.tab !== MainTab.Library || this.mode || this.busy || this.searchExpanded || this.browseError || this.libraryReport) { return; }
      const library = this.libraries.find((row: MediaItem) => row.Id === id);
      if (library) { this.enterLibrary(library.Id, library.Name, library.CollectionType ?? ''); }
    };
  }

  private enterLibrary(id: string, name: string, type: string, fromHome: boolean = false): void {
    if (!fromHome) { this.tabPositions.delete(MainTab.Library); }
    this.libraryFromHome = fromHome;
    this.collectionType = type;
    this.tab = MainTab.Library; this.mode = 'library'; this.parentId = id; this.personId = '';
    this.sectionTitle = name; this.search = ''; this.searchExpanded = false; this.searchFocused = false; this.load();
  }

  private tabTitle(): Resource {
    switch (this.tab) {
      case 0: return $r('app.string.tab_recommend');
      case 2: return $r('app.string.tab_library');
      case 3: return $r('app.string.tab_actors');
      case 4: return $r('app.string.tab_more');
      default: return $r('app.string.tab_home');
    }
  }

  @Builder
  loginPanel() {
    Scroll() {
      Column({ space: 18 }) {
        Column({ space: 12 }) {
          Image($r('app.media.app_icon')).width(76).height(76).borderRadius(20).accessibilityLevel('no')
          Text($r('app.string.app_name')).fontSize(28).fontWeight(FontWeight.Bold).fontColor(this.palette.foreground).width('100%')
          Text($r('app.string.login_intro')).fontSize(14).fontColor(this.palette.muted).width('100%')
        }.width('100%').alignItems(HorizontalAlign.Start)
        Column({ space: 12 }) {
          BrandHeading({ label: $r('app.string.login_credentials'), icon: $r('app.media.menu_login') })
          Text($r('app.string.server_address_label')).fontSize(12).fontColor(this.palette.muted).width('100%')
          TextInput({ text: this.server, placeholder: $r('app.string.server_placeholder') }).height(UiLayout.buttonHeight(this.fontScale)).fontSize(14).onChange((value: string) => this.changeServer(value))
            .enterKeyType(EnterKeyType.Go)
            .onSubmit((key: EnterKeyType) => { if (key === EnterKeyType.Go) { this.manualSubmit.connect?.(); } })
            .fontColor(this.palette.foreground).placeholderColor(this.palette.muted).backgroundColor((this.amoled ? this.palette.amoledBackground : this.palette.surface)).borderRadius(12).enabled(!this.busy)
          if (needsServerLookup(this.server)) {
            ManualServerConnect({ address: this.server, submit: this.manualSubmit,
              active: this.discoveryVisible && this.ready && !this.signedIn && !this.busy && !this.locked,
              current: (input: string) => this.discoveryVisible && this.ready && !this.signedIn && !this.busy &&
                this.sessionClient === AppService.client && this.server === input && !this.discoveredId,
              onSelect: (server: DiscoveredServer) => this.selectDiscovered(server) })
          } else {
            ServerDiscoveryPicker({ address: this.server, active: this.discoveryVisible && !this.signedIn,
              available: this.ready && !this.busy && !this.locked, onSelect: (server: DiscoveredServer) => this.selectDiscovered(server) })
            Text($r('app.string.username')).fontSize(12).fontColor(this.palette.muted).width('100%')
            PublicUserPicker({ server: this.server, expectedServerId: this.discoveredId, submit: this.manualSubmit, active: this.discoveryVisible && !this.signedIn,
              available: this.ready && !this.busy && !this.locked,
              current: (address: string, id: string) => this.discoveryVisible && this.ready && !this.signedIn && !this.busy &&
                !this.locked && AppLock.permit() && this.sessionClient === AppService.client &&
                this.server === address && this.discoveredId === id,
              onQuickConnect: (enabled: boolean) => { this.quickAvailable = enabled; },
              onSelect: (name: string) => {
                this.loginRejected = false;
                this.username = name;
                this.password = '';
                focusControl.requestFocus('index-login-password');
              } })
            TextInput({ text: this.username, placeholder: $r('app.string.username') }).height(UiLayout.buttonHeight(this.fontScale)).fontSize(14)
              .onChange((value: string) => {
                if (value !== this.username) { this.loginRejected = false; this.username = value; }
              })
              .fontColor(this.palette.foreground).placeholderColor(this.palette.muted).backgroundColor((this.amoled ? this.palette.amoledBackground : this.palette.surface)).borderRadius(12).enabled(!this.busy)
            if (this.loginRejected) {
              Text($r('app.string.login_rejected')).fontColor(this.palette.danger).fontSize(13).width('100%')
            }
            Text($r('app.string.password')).fontSize(12).fontColor(this.palette.muted).width('100%')
            TextInput({ text: this.password, placeholder: $r('app.string.password') }).id('index-login-password').height(UiLayout.buttonHeight(this.fontScale)).fontSize(14).type(InputType.Password)
              .onChange((value: string) => {
                // Clearing the field can echo the same empty value through onChange.
                if (value !== this.password) { this.loginRejected = false; this.password = value; }
              }).fontColor(this.palette.foreground).placeholderColor(this.palette.muted).backgroundColor((this.amoled ? this.palette.amoledBackground : this.palette.surface)).borderRadius(12).enabled(!this.busy)
              .enterKeyType(EnterKeyType.Go).onSubmit((key: EnterKeyType) => { if (key === EnterKeyType.Go && !this.signedIn) { this.login(); } })
            Text($r('app.string.https_hint')).fontSize(12).fontColor(this.palette.muted).width('100%')
            if (this.message) { Text(this.message).fontColor(this.palette.danger).fontSize(13).width('100%') }
            if (this.busy || !this.ready) { BrandState({ label: $r('app.string.loading'), loading: true }) }
            BrandButton({ label: this.busy ? $r('app.string.connecting') : $r('app.string.login'), icon: $r('app.media.menu_login'), primary: true,
              available: this.ready && !this.busy && !!this.server.trim() && !!this.username.trim(), onSelect: () => this.login() })
          }
        }.width('100%').padding(16).borderRadius(20).backgroundColor((this.amoled ? this.palette.amoledBackground : this.palette.raised))
        Column({ space: 12 }) {
          BrandHeading({ label: $r('app.string.login_connections'), icon: $r('app.media.menu_accounts') })
          if (!needsServerLookup(this.server) && this.offerQuickConnect()) {
            BrandButton({ label: $r('app.string.quick_connect_login'), icon: $r('app.media.menu_quick'), available: this.ready && !this.busy,
              onSelect: () => this.openQuick() })
          }
          BrandButton({ label: $r('app.string.accounts_servers'), icon: $r('app.media.menu_accounts'), available: this.ready && !this.busy,
            onSelect: () => router.pushUrl({ url: AppRoutes.accounts }) })
        }.width('100%').padding(16).borderRadius(20).backgroundColor((this.amoled ? this.palette.amoledBackground : this.palette.raised))
      }.padding(20).width('100%').alignItems(HorizontalAlign.Start)
    }.width('100%').height('100%').align(Alignment.TopStart)
  }

  private showEmptyBrowseResult(count: number): boolean {
    return count === 0 && !this.busy && (!this.message || this.usingCache);
  }

  private cacheNoticeVisible(): boolean {
    return this.usingCache && this.dismissedCacheVisit !== this.browseVisit;
  }

  private dismissCacheAction(visit: number): () => void {
    const client = this.sessionClient;
    return () => {
      if (client && visit === this.browseVisit && this.cacheNoticeVisible() &&
        this.pageActionCurrent(this.generation, client)) {
        this.dismissedCacheVisit = visit;
      }
    };
  }

  @Builder
  private cacheNotice() {
    ForEach([this.browseVisit], (visit: number) => {
      BrandState({ label: $r('app.string.offline_cache'), onDismiss: this.dismissCacheAction(visit) })
    }, (visit: number) => String(visit))
  }

  @Builder
  private statusPanel() {
    Column({ space: 8 }) {
      if (this.busy) { BrandState({ label: $r('app.string.loading'), loading: true }) }
      if (this.message) { Text(this.message).fontSize(13).fontColor(this.palette.danger).width('100%') }
      if (this.cacheNoticeVisible()) { this.cacheNotice() }
      if (this.cacheMessage) { Text(this.cacheMessage).fontSize(13).fontColor(this.palette.warm).width('100%') }
    }.width('100%')
  }

  @Builder
  private searchPanel() {
    Grid(this.searchScroller) {
      GridItem() {
        Column({ space: 12 }) {
          if (this.mode !== 'search') {
            BrandHeading({ label: $r('app.string.search_group'), icon: $r('app.media.nav_search_active') })
            Text($r('app.string.search_hint')).fontSize(12).fontColor(this.palette.muted).width('100%')
          }
          ForEach([this.searchRevision], (visit: number) => {
            Row({ space: 8 }) {
              TextInput({ text: this.search, placeholder: $r('app.string.search_hint') }).layoutWeight(1).height(UiLayout.buttonHeight(this.fontScale)).fontSize(14).fontColor(this.palette.foreground)
                .placeholderColor(this.palette.muted).backgroundColor((this.amoled ? this.palette.amoledBackground : this.palette.surface)).borderRadius(12)
                .id('index-search-' + visit).enableKeyboardOnFocus(true).enterKeyType(EnterKeyType.Search)
                .defaultFocus(this.searchOnly && this.searchFocusVisit === visit && this.searchFormCurrent(visit))
                .onAreaChange(() => { this.focusSearchInput(visit); })
                .onFocus(() => {
                  if (!this.searchFormCurrent(visit)) { return; }
                  this.searchFocusVisit = undefined;
                  this.editSearch(visit);
                  this.searchFocused = true;
                })
                .onBlur(() => { if (this.searchFormCurrent(visit)) { this.searchFocused = false; } })
                .onChange((value: string) => { if (this.searchFormCurrent(visit)) { this.search = value; } })
                .onSubmit(() => { if (this.searchFormCurrent(visit)) { this.performSearch(); } })
              if (!this.searchExpanded) {
                Button({ type: ButtonType.Normal }) {
                  Image($r('app.media.nav_search_active')).width(22).height(22).accessibilityLevel('no')
                    .colorFilter(this.palette.filter(this.palette.accent))
                }.width(44).height(44).padding(0).borderRadius(12).backgroundColor(this.palette.selected)
                  .enabled(this.canSubmitSearch()).opacity(this.canSubmitSearch() ? 1 : 0.5)
                  .accessibilityText($r('app.string.search_action'))
                  .onClick(() => { if (this.searchFormCurrent(visit)) { this.performSearch(); } })
              }
            }.width('100%')
            if (this.searchFocused && searchSuggestions(this.recentSearches, this.search).length > 0) {
              Scroll() {
                Row({ space: 8 }) {
                  ForEach(searchSuggestions(this.recentSearches, this.search), (value: string, index: number) => {
                    Button({ type: ButtonType.Normal }) {
                      Row({ space: 6 }) {
                        Image($r('app.media.menu_sync')).width(16).height(16).accessibilityLevel('no')
                          .colorFilter(this.palette.filter(this.palette.accent))
                        Text(value).fontSize(14).fontColor(this.palette.foreground).maxLines(1)
                          .constraintSize({ maxWidth: Math.max(110, this.viewportWidth - 128) })
                          .textOverflow({ overflow: TextOverflow.Ellipsis })
                      }
                    }.id('searchCompletion-' + index).height(UiLayout.buttonHeight(this.fontScale))
                      .padding({ left: 12, right: 12 }).borderRadius(12).backgroundColor(this.palette.selected)
                      .focusOnTouch(false).accessibilityText(value).accessibilityDescription($r('app.string.search_history'))
                      .onClick(this.searchCompletionAction(value))
                  }, (value: string) => JSON.stringify([this.searchRevision, this.historyRevision, this.search, value]))
                }
              }.scrollable(ScrollDirection.Horizontal).scrollBar(BarState.Off).width('100%')
            }
            if (this.searchExpanded) {
              BrandButton({ label: $r('app.string.search_action'), icon: $r('app.media.nav_search_active'), primary: true,
                available: this.canSubmitSearch(), onSelect: () => { if (this.searchFormCurrent(visit)) { this.performSearch(); } } })
              BrandButton({ label: $r('app.string.close_search'), icon: $r('app.media.menu_cancel'),
                onSelect: () => { if (this.searchFormCurrent(visit)) { this.closeSearch(); } } })
              // Clearing history renews only history callbacks, so the draft keeps its input and focus.
              ForEach([this.historyRevision], (_revision: number) => {
                BrandButton({ label: $r('app.string.search_clear_history'), icon: $r('app.media.menu_cancel'),
                  available: !this.busy && this.recentSearches.length > 0, onSelect: this.searchHistoryAction() })
              }, (revision: number) => String(revision))
            }
            if (this.searchHistoryError) { Text(this.searchHistoryError).fontSize(12).fontColor(this.palette.danger).width('100%') }
            BrandChoice({ label: $r('app.string.search_type'), icon: $r('app.media.nav_library_active'), available: this.searchOptionsAvailable(),
              choices: searchTypeChoices.map((choice: BrowseChoice): SelectOption => ({ value: text(choice.caption) })),
              selected: Math.max(0, searchTypes.indexOf(this.searchType)),
              onSelect: (index: number) => { if (this.searchFormCurrent(visit)) { this.changeSearchType(index); } } })
          }, (visit: number) => 'search-input-' + String(visit))
          if (this.busy) { BrandState({ label: $r('app.string.loading'), loading: true }) }
          if (this.message) { Text(this.message).fontSize(12).fontColor(this.palette.danger).width('100%') }
          if (this.searchRetryGeneration > 0) {
            Text($r('app.string.search_results_for', this.searchQuery)).fontSize(14).fontColor(this.palette.foreground).width('100%')
            ForEach([this.searchRetryGeneration], (version: number) => {
              ReadErrorActions({ viewportWidth: this.viewportWidth, viewportHeight: this.viewportHeight,
                report: this.searchErrorReport, current: this.searchFailureAccess(version),
                retry: this.searchRetryAction(version), retryDescription: text('search_results_for', this.searchQuery),
                prepare: () => this.prepareSearchReport(),
                feedback: (failed: boolean) => { this.searchShareFailed = failed; } })
            }, (version: number) => String(version) + '-' + String(this.searchRevision))
            if (this.searchShareFailed) { Text($r('app.string.share_open_failed')).fontSize(12).fontColor(this.palette.danger).width('100%') }
          }
          if (this.cacheNoticeVisible()) { this.cacheNotice() }
          if (this.cacheMessage) { Text(this.cacheMessage).fontSize(12).fontColor(this.palette.warm).width('100%') }
        }.width('100%').padding(16).borderRadius(20).backgroundColor((this.amoled ? this.palette.amoledBackground : this.palette.raised))
      }.columnStart(0).columnEnd(UiLayout.columns(this.viewportWidth, this.fontScale).split(' ').length - 1)
      if (this.showSearchHistory()) {
        GridItem() {
          Column({ space: 12 }) {
            BrandHeading({ label: $r('app.string.search_history'), icon: $r('app.media.menu_sync') })
            Flex({ wrap: FlexWrap.Wrap, justifyContent: FlexAlign.SpaceBetween }) {
              ForEach(this.recentSearches, (value: string) => {
                Column() { BrandButton({ label: value, icon: $r('app.media.nav_search_muted'), compact: true, available: this.searchOptionsAvailable(), onSelect: this.searchHistoryAction(value) }) }
                  .width(this.viewportWidth < 400 || this.fontScale > 1 ? '100%' : '48%').margin({ bottom: 8 })
              }, (value: string) => String(this.searchRevision) + '-' + String(this.historyRevision) + '-' + value)
            }.width('100%')
          }.width('100%').padding(16).borderRadius(20).backgroundColor((this.amoled ? this.palette.amoledBackground : this.palette.raised))
        }.columnStart(0).columnEnd(UiLayout.columns(this.viewportWidth, this.fontScale).split(' ').length - 1)
      }
      if (this.mode === 'search' && !this.searchRetryGeneration) {
        GridItem() {
          Column({ space: 8 }) {
            BrandHeading({ label: $r('app.string.search_results'), icon: $r('app.media.detail_film') })
            Text($r('app.string.search_results_for', this.searchQuery || this.search)).fontSize(14).fontColor(this.palette.foreground).width('100%')
            if (this.items.length > 0 || this.usingCache || (!this.busy && !this.message)) {
              Text(this.usingCache ? $r('app.string.search_cached_count', this.items.length) : $r('app.string.search_loaded_count', this.items.length, this.total))
                .fontSize(12).fontColor(this.palette.muted).width('100%')
              if (!this.usingCache && this.items.length < this.total) { Text($r('app.string.search_group_partial')).fontSize(12).fontColor(this.palette.warm).width('100%') }
            }
          }.width('100%')
        }
          .columnStart(0).columnEnd(UiLayout.columns(this.viewportWidth, this.fontScale).split(' ').length - 1)
        if (this.total === 0 && this.showEmptyBrowseResult(this.items.length)) {
          GridItem() { BrandState({ label: $r('app.string.no_items'), icon: $r('app.media.nav_search_active') }) }
            .columnStart(0).columnEnd(UiLayout.columns(this.viewportWidth, this.fontScale).split(' ').length - 1)
        }
        ForEach(searchTypes.slice(1), (type: string) => {
          if (this.items.some((item: MediaItem) => item.Type === type)) {
            GridItem() { Text($r('app.string.search_group_count', text(type === 'Movie' ? 'media_movie' : type === 'Series' ? 'media_series' : 'media_episode'), this.items.filter((item: MediaItem) => item.Type === type).length))
              .fontSize(16).fontColor(this.palette.foreground).fontWeight(FontWeight.Medium).width('100%') }
              .columnStart(0).columnEnd(UiLayout.columns(this.viewportWidth, this.fontScale).split(' ').length - 1)
            if (type === 'Episode') {
              LazyForEach(this.searchSource(type), (item: MediaItem, index: number) => {
                GridItem() {
                  MediaCard({ item: item, wide: true, onSelect: this.browseCard(item) })
                }.columnStart(this.episodeColumn(index, false)).columnEnd(this.episodeColumn(index, true))
              }, (item: MediaItem, index: number) => `${item.Id}|${index}|${this.browseVisit}|${JSON.stringify(item)}`)
            } else {
              LazyForEach(this.searchSource(type), (item: MediaItem) => {
                GridItem() { MediaCard({ item: item, onSelect: this.browseCard(item) }) }
              }, (item: MediaItem) => `${item.Id}|${this.browseVisit}|${JSON.stringify(item)}`)
            }
          }
        }, (type: string) => type)
        if (this.items.length < this.total) {
          ForEach([this.generation], (version: number) => {
            GridItem() {
              Column({ space: 8 }) {
                if (this.busy || this.browseAppendFailed) { this.statusPanel() }
                BrandButton({ label: $r('app.string.load_more'), icon: $r('app.media.menu_add'),
                  available: !this.busy, onSelect: this.searchMoreAction(version) })
              }.width('100%')
            }.columnStart(0).columnEnd(UiLayout.columns(this.viewportWidth, this.fontScale).split(' ').length - 1)
              .onVisibleAreaChange([0.0], this.searchFooterVisibility(version))
          }, (version: number) => `${version}-${this.browseVisit}-${this.searchRevision}`)
        }
      }
    }.columnsTemplate(UiLayout.columns(this.viewportWidth, this.fontScale)).columnsGap(12).rowsGap(16).width('100%').layoutWeight(1)
      .padding({ left: 16, right: 16, top: searchGridTopPadding, bottom: 16 })
      .onScrollIndex(this.browseScroll(this.generation))
      .onScrollStart(this.browseScrollStart(this.browseVisit))
  }

  @Builder
  private browseFailurePanel() {
    Scroll() {
      Column({ space: 16 }) {
        if (this.recommendationFeed()) { this.recommendFilters() }
        this.statusPanel()
        if (this.libraryReport && !this.busy) {
          ForEach([this.generation], (version: number) => {
            ReadErrorActions({ viewportWidth: this.viewportWidth, viewportHeight: this.viewportHeight,
              report: this.libraryReport, current: this.libraryFailureAccess(version), retry: () => { this.load(); } })
          }, (version: number) => String(version) + '-' + String(this.dataActionRevision) + '-' + this.recoveryContext())
        } else if (this.browseError) {
          ForEach([this.generation], (version: number) => {
            BrandButton({ label: $r('app.string.retry'), icon: $r('app.media.menu_sync'), available: !this.busy, onSelect: this.browseRetry() })
          }, (version: number) => String(version) + '-' + String(this.browseVisit) + '-' + this.recoveryContext())
        }
      }.width('100%').padding(20)
    }.width('100%').layoutWeight(1)
  }

  @Builder
  private recommendFilters() {
    Column({ space: 12 }) {
      BrandHeading({ label: $r('app.string.recommend_group'), icon: $r('app.media.nav_star_active') })
      Flex({ wrap: FlexWrap.Wrap, justifyContent: FlexAlign.SpaceBetween }) {
        Column() { BrandButton({ label: $r('app.string.discover'), icon: $r('app.media.nav_star_active'), primary: this.discover, onSelect: () => { this.discover = true; this.load(); } }) }
          .width(this.viewportWidth < 360 || this.fontScale > 1 ? '100%' : '48%').margin({ bottom: 8 })
        Column() { BrandButton({ label: $r('app.string.rewatch'), icon: $r('app.media.menu_sync'), primary: !this.discover, onSelect: () => { this.discover = false; this.load(); } }) }
          .width(this.viewportWidth < 360 || this.fontScale > 1 ? '100%' : '48%').margin({ bottom: 8 })
      }.width('100%')
      Text(this.discover ? $r('app.string.discovery_hint') : $r('app.string.recommend_hint')).fontSize(12).fontColor(this.palette.muted).width('100%')
    }.width('100%').padding(16).borderRadius(20).backgroundColor((this.amoled ? this.palette.amoledBackground : this.palette.raised))
  }

  @Builder
  private libraryFilters() {
    Column({ space: 12 }) {
      // BrandChoice owns its callback for the lifetime of the child. Recreate both on a new visit.
      ForEach([this.browseVisit], (visit: number) => {
        BrandChoice({ label: $r('app.string.library_sort'), icon: $r('app.media.menu_sort'), available: this.librarySortAvailable(),
          choices: librarySortChoices.map((choice: BrowseChoice): SelectOption => ({ value: text(choice.caption) })),
          selected: Math.max(0, librarySortFields.indexOf(this.librarySort)), onSelect: this.librarySortAction(visit, false) })
        BrandChoice({ label: $r('app.string.library_order'), icon: $r('app.media.menu_sort'), available: this.librarySortAvailable(),
          choices: [{ value: text('sort_ascending') }, { value: text('sort_descending') }], selected: this.libraryDescending ? 1 : 0,
          onSelect: this.librarySortAction(visit, true) })
      }, (visit: number) => 'library-sort-' + visit.toString())
    }.width('100%').padding(16).borderRadius(20).backgroundColor((this.amoled ? this.palette.amoledBackground : this.palette.raised))
  }

  @Builder
    mediaGrid() {
    Grid(this.libraryScroller) {
      if (this.mode === 'library' || this.mode === 'offline-library') {
        GridItem() { this.libraryFilters() }.columnStart(0).columnEnd(UiLayout.columns(this.viewportWidth, this.fontScale).split(' ').length - 1)
      }
      if (this.gridStatusVisible()) {
        GridItem() { this.statusPanel() }.columnStart(0).columnEnd(UiLayout.columns(this.viewportWidth, this.fontScale).split(' ').length - 1)
      }
      if (!this.mode && this.tab === MainTab.Discover) {
        GridItem() { this.recommendFilters() }.columnStart(0).columnEnd(UiLayout.columns(this.viewportWidth, this.fontScale).split(' ').length - 1)
      }

      if (this.total === 0 && this.showEmptyBrowseResult(this.items.length)) {
        GridItem() { BrandState({ label: $r('app.string.no_items'), icon: this.tab === MainTab.Discover ? $r('app.media.nav_star_active') : $r('app.media.nav_library_active') }) }
          .columnStart(0).columnEnd(UiLayout.columns(this.viewportWidth, this.fontScale).split(' ').length - 1)
      }

        LazyForEach(this.mediaSource, (item: MediaItem) => {
        GridItem() {
          MediaCard({ item: item,
            onReason: this.tab === MainTab.Discover && !this.mode ? this.reasonAction(item) : undefined,
            onSelect: this.tab === MainTab.Discover && !this.mode ? () => this.openRecommendation(item) : this.browseCard(item) })
        }
      }, (item: MediaItem) => this.tab === MainTab.Discover && !this.mode ?
        `${this.generation}|${item.Id}|${JSON.stringify(item)}` : `${item.Id}|${this.browseVisit}|${JSON.stringify(item)}`)
      if (this.mode && this.items.length < this.total) {
        GridItem() {
          Column({ space: 8 }) {
            if (this.mode === 'library' && this.browseStatusVisible()) {
              this.statusPanel()
            }
            ForEach([this.generation], (version: number) => {
              BrandButton({ label: $r('app.string.load_more'), icon: $r('app.media.menu_add'), available: !this.busy,
                onSelect: this.mode === 'library' ? this.libraryNextAction(version) : () => this.load(true) })
            }, (version: number) => String(version) + '-' + String(this.browseVisit))
          }.width('100%')
        }.columnStart(0).columnEnd(UiLayout.columns(this.viewportWidth, this.fontScale).split(' ').length - 1)
      }
    }.columnsTemplate(UiLayout.columns(this.viewportWidth, this.fontScale)).columnsGap(12).rowsGap(20).width('100%').layoutWeight(1)
      .onScrollIndex(this.browseScroll(this.generation))
      .onScrollStart(this.browseScrollStart(this.browseVisit))
  }

  @Builder
  private libraryArtwork(library: MediaItem, compact: boolean) {
    CachedImage({ imageId: library.Id, tag: library.ImageTags?.Primary ?? '', backdrop: false,
      pixelWidth: PosterImagePolicy.mediumWidthPx, radius: 12,
      placeholder: library.CollectionType === 'movies' ? $r('app.media.detail_film') : $r('app.media.nav_library_active') })
      .width(compact ? '30%' : '100%').aspectRatio(16 / 9).flexShrink(0)
  }

  @Builder
  private libraryCaption(library: MediaItem) {
    Column({ space: 4 }) {
      Text(library.Name).fontSize(16).fontWeight(FontWeight.Medium).fontColor(this.palette.foreground).width('100%')
        .maxLines(2).textOverflow({ overflow: TextOverflow.Ellipsis })
      Text(library.CollectionType === 'movies' ? $r('app.string.media_movie') :
        library.CollectionType === 'tvshows' ? $r('app.string.media_series') :
        library.CollectionType === 'boxsets' ? $r('app.string.media_collection') : $r('app.string.tab_library'))
        .fontSize(12).fontColor(this.palette.muted).width('100%')
    }.layoutWeight(1).alignItems(HorizontalAlign.Start)
    Image($r('app.media.menu_chevron')).matchTextDirection(true)
      .colorFilter(this.palette.filter(this.palette.dynamic ? this.palette.accent : undefined))
      .width(16).height(16).flexShrink(0).accessibilityLevel('no')
  }

  private browseStatusVisible(): boolean {
    return this.busy || !!this.message || !!this.cacheMessage || this.cacheNoticeVisible();
  }

  private directoryScroll(visit: number): (first: number, last: number) => void {
    const client = this.sessionClient;
    return (first: number, last: number): void => {
      if (!client || visit !== this.browseVisit || !this.signedIn ||
        !this.pageActionCurrent(this.generation, client) || this.tab !== MainTab.Library || this.mode ||
        this.searchExpanded || this.busy || this.browseError || this.libraryReport ||
        !Number.isInteger(first) || !Number.isInteger(last) || first < 0 || last < first) { return; }
      this.browseFirst = first;
      if (!this.directoryTarget) { return; }
      const index = this.libraries.findIndex((library: MediaItem) => library.Id === this.directoryTarget);
      this.directoryTarget = '';
      if (index < 0) { return; }
      // A full-width status row occupies one grid item, independent of the column count.
      const cell = index + (this.browseStatusVisible() ? 1 : 0);
      if (cell < first || cell > last) { this.directoryScroller.scrollToIndex(cell, false, ScrollAlign.START); }
    };
  }

  @Builder
  libraryPanel() {
    Grid(this.directoryScroller) {
      if (this.browseStatusVisible()) {
        GridItem() { this.statusPanel() }
          .columnStart(0).columnEnd(UiLayout.libraryColumns(this.viewportWidth, this.viewportHeight, this.fontScale).split(' ').length - 1)
      }
      LazyForEach(this.directorySource, (library: MediaItem) => {
        GridItem() {
          Button({ type: ButtonType.Normal }) {
            if (this.landscape && this.viewportHeight < 440) {
              Row({ space: 10 }) {
                this.libraryArtwork(library, true)
                this.libraryCaption(library)
              }.width('100%').padding({ left: 16, right: 16, top: 8, bottom: 8 }).hitTestBehavior(HitTestMode.None)
            } else {
              Column() {
                this.libraryArtwork(library, false)
                Row({ space: 6 }) {
                  this.libraryCaption(library)
                }.width('100%').padding(12)
              }.width('100%').hitTestBehavior(HitTestMode.None)
            }
          }.padding(0).width('100%').backgroundColor(this.amoled ? this.palette.amoledBackground : this.palette.raised)
            .borderRadius(20).accessibilityText(library.Name).onClick(this.libraryAction(library.Id))
        }
      }, (library: MediaItem) => `${library.Id}|${this.browseVisit}|${library.Name}|${library.CollectionType}|${library.ImageTags?.Primary}`)
      if (this.showEmptyBrowseResult(this.libraries.length)) {
        GridItem() { BrandState({ label: $r('app.string.no_items'), icon: $r('app.media.nav_library_active') }) }
          .columnStart(0).columnEnd(UiLayout.libraryColumns(this.viewportWidth, this.viewportHeight, this.fontScale).split(' ').length - 1)
      }
    }.columnsTemplate(UiLayout.libraryColumns(this.viewportWidth, this.viewportHeight, this.fontScale))
      .onScrollIndex(this.directoryScroll(this.browseVisit))
      .onScrollStart(this.browseScrollStart(this.browseVisit))
      .columnsGap(12).rowsGap(16).layoutWeight(1).width('100%')
  }

  private actorRow(index: number): number {
    // The filter panel always occupies a row. A status banner precedes it when present.
    return index + 1 + (this.busy || this.message || this.cacheMessage ? 1 : 0);
  }

  private actorFilterKey(): string {
    return JSON.stringify([this.actorOrder, this.actorQuery, this.actorTag, this.followedOnly, this.showTags]);
  }

  private returnFromActor(): boolean {
    const saved = this.actorReturn;
    if (!saved?.hidden || !saved.navigation || !saved.current() || !this.ready || !this.signedIn) { return false; }
    const result = personalReturn(router.getParams?.(), saved.navigation.visit, AppService.experience?.snapshot().offline ?? this.offline);
    if (!result?.actor || result.target === MainTab.Actors) { return false; }
    saved.navigation.actor = result.actor;
    saved.navigation.offset = result.offset;
    saved.navigation.series = result.series;
    saved.navigation.cast = result.cast;
    this.actorReturn = undefined;
    this.actorTab = saved;
    this.switchTab(result.target);
    return true;
  }

  private resumeActorTab(): void {
    const saved = this.actorTab;
    this.actorTab = undefined;
    if (!saved?.current() || !this.ready || !this.signedIn) { return; }
    const actor = this.profiles.find((row: ActorProfile) => MediaIdentity.same(row.person.Id, saved.personId));
    if (!actor) { return; }
    // The selected person's row, not the first visible list row, owns the eventual Back.
    this.tabPositions.delete(MainTab.Actors);
    this.openActor(actor, saved);
  }

  private async openActor(actor: ActorProfile, previous?: ActorReturn): Promise<void> {
    const client = this.sessionClient;
    if (!client) { return; }
    const id = actor.person.Id;
    const index = this.profiles.findIndex((row: ActorProfile) => row.person.Id === id);
    if (index < 0) { return; }
    this.stopBrowseRestore?.();
    const saved = previous ?? this.actorPosition(id, this.actorRow(index), client);
    const navigation: DetailNavigation = { origin: MainTab.Actors, visit: ++this.personalVisit,
      actor: previous?.navigation?.actor, offset: previous?.navigation?.offset, series: previous?.navigation?.series,
      cast: previous?.navigation?.cast };
    saved.hidden = false;
    saved.navigation = navigation;
    this.actorReturn = saved;
    try {
      await router.pushUrl({ url: AppRoutes.actor, params: { personId: id, personName: actor.person.Name, navigation: navigation } });
    } catch (e) {
      if (this.actorReturn !== saved || saved.navigation !== navigation) { return; }
      this.actorReturn = undefined;
      if (saved.current()) {
        this.message = errorText(e as Error);
        if (previous) { this.restoreActorAfterLayout(saved); }
      }
    }
  }

  private actorPosition(id: string, row: number, client: JellyfinClient): ActorReturn {
    const matches = captureSessionIdentity(client.session);
    const store = AppService.experience;
    const filters = this.actorFilterKey();
    return {
      personId: id, anchor: this.browseAnchor(this.actorScroller, row), hidden: false,
      current: () => this.pageActionCurrent(this.generation, client) && matches(client.session) &&
        store === AppService.experience && this.tab === MainTab.Actors && !this.mode && !this.searchExpanded &&
        filters === this.actorFilterKey()
    };
  }

  private restoreActorRow(saved: ActorReturn): void {
    if (!saved.current()) { return; }
    const index = this.profiles.findIndex((row: ActorProfile) => MediaIdentity.same(row.person.Id, saved.personId));
    if (index >= 0) { this.restoreAnchor(this.actorScroller, this.actorRow(index), saved.anchor); }
  }

  private restoreActorAfterLayout(saved: ActorReturn): void {
    const visit = this.browseVisit;
    this.afterBrowseLayout(() => {
      if (visit === this.browseVisit) { this.restoreActorRow(saved); }
    });
  }

  private actorAction(action: () => void, actor?: ActorProfile): () => void {
    const client = this.sessionClient;
    const visit = this.browseVisit;
    return () => {
      if (!client || visit !== this.browseVisit || !this.pageActionCurrent(this.generation, client) ||
        this.tab !== MainTab.Actors || this.mode || this.busy || this.actorRemoving) { return; }
      // Rows with unchanged display data can survive a local filter or sort.
      if (actor && (!actor.person.Id?.trim() || !this.profiles.some((row: ActorProfile) =>
        row.person.Id === actor.person.Id && row.person.Name === actor.person.Name))) { return; }
      action();
    };
  }

  private actorRemovalAction(actor?: ActorProfile): () => void {
    return this.actorAction(() => {
      if (actor) { this.confirmActorRemoval(actor.person.Id, actor.person.Name); }
      else if (this.actorIndexPresent) { this.confirmActorRemoval(); }
    }, actor);
  }

  private actorDescription(actor: ActorProfile): string {
    const lines = [text('actor_counts', actor.works.length, actor.watched, actor.unplayed)];
    if (actor.followed) {
      lines.push(actor.newCount > 0 ? text('actor_new_count', actor.newCount) : text('actor_followed'));
    }
    return lines.join('\n');
  }

  private confirmActorRemoval(personId?: string, name: string = ''): void {
    const client = this.sessionClient;
    if (!client || this.tab !== MainTab.Actors || this.syncing || AppService.syncing || this.actorRemoving) { return; }
    const access = this.catalogActionAccess(client);
    if (!access()) { return; }
    const revision = ++this.actorRemovalRevision;
    const snapshot = AppService.snapshot;
    const syncedAt = snapshot.syncedAt;
    const items = snapshot.items;
    const people = snapshot.personCache;
    let concealed = false;
    const current = (): boolean => !concealed && revision === this.actorRemovalRevision && access();
    // Publishing a successful removal replaces the snapshot. Only gate the write on the original index.
    const allowed = (): boolean => current() && snapshot === AppService.snapshot && syncedAt === snapshot.syncedAt &&
      items === snapshot.items && people === snapshot.personCache &&
      (personId === undefined ? this.actorIndexPresent :
        this.profiles.some((row: ActorProfile) => row.person.Id === personId && row.person.Name === name));
    let answered = false;
    showBrandDialog(() => this.getUIContext(), {
      width: UiLayout.compactDialog(this.viewportHeight) ? UiLayout.dialogWidth(this.viewportWidth) : undefined,
      height: UiLayout.compactDialog(this.viewportHeight) ? UiLayout.dialogHeightPercent() : undefined,
      backgroundColor: this.amoled ? this.palette.amoledBackground : this.palette.raised,
      backgroundBlurStyle: BlurStyle.NONE, cornerRadius: 20,
      title: personId === undefined ? $r('app.string.actor_clear_cache') : $r('app.string.remove'),
      message: personId === undefined ? $r('app.string.actor_clear_confirm') : $r('app.string.actor_remove_confirm', name),
      cancel: () => { answered = true; },
      buttons: [
        { defaultFocus: true, value: $r('app.string.cancel'), fontColor: this.palette.accent, action: () => { answered = true; } },
        { value: $r('app.string.remove'), fontColor: this.palette.danger, action: async () => {
          if (answered) { return; }
          answered = true;
          if (!allowed() || this.actorRemoving || this.busy || this.syncing || AppService.syncing) { return; }
          this.actorRemoving = true; this.message = '';
          const release = AppLock.onConceal(() => { concealed = true; });
          try {
            await AppService.removeActorCache(personId, allowed, syncedAt);
            if (current()) { this.refreshActors(); }
          } catch (e) {
            if (current()) { this.message = errorText(e as Error); }
          } finally {
            release();
            if (revision === this.actorRemovalRevision) { this.actorRemoving = false; }
          }
        } }
      ]
    }, this.viewportWidth, this.viewportHeight, this.catalogDialog);
  }

  private explainActorTag(owner: ActorProfile, selected: ActorTag): void {
    const client = AppService.client;
    const actor = this.profiles.find((p: ActorProfile) => p.person.Id === owner.person.Id);
    const tag = actor?.tags.find((t: ActorTag) => t.key === selected.key);
    if (!actor || !tag || !client || !this.discoveryVisible || this.locked || this.tab !== MainTab.Actors || this.mode || !this.current(this.generation, client)) { return; }
    const revision = ++this.actorTagRevision; const version = this.generation;
    const snapshot = AppService.snapshot; const items = snapshot.items;
    showBrandDialog(() => this.getUIContext(), {
      width: UiLayout.compactDialog(this.viewportHeight) ? UiLayout.dialogWidth(this.viewportWidth) : undefined,
      height: UiLayout.compactDialog(this.viewportHeight) ? UiLayout.dialogHeightPercent() : undefined,
      backgroundColor: this.amoled ? this.palette.amoledBackground : this.palette.raised,
      backgroundBlurStyle: BlurStyle.NONE, cornerRadius: 20,
      title: actorTagTitle(tag), message: actorTagEvidence(actor, tag),
      buttons: [
        { value: $r('app.string.cancel'), fontColor: this.palette.muted, action: () => {} },
        { value: $r('app.string.actor_filter_tag'), fontColor: this.palette.accent, action: () => {
          if (!this.discoveryVisible || this.locked || this.tab !== MainTab.Actors || this.mode || revision !== this.actorTagRevision ||
            !this.current(version, client) || snapshot !== AppService.snapshot || items !== snapshot.items ||
            !this.profiles.some((p: ActorProfile) => p.person.Id === actor.person.Id && p.tags.some((t: ActorTag) => t.key === tag.key))) { return; }
          this.actorTag = tag.key; this.refreshActors(true);
        } }
      ]
    }, this.viewportWidth, this.viewportHeight);
  }

  private actorProfilesChanged(): void {
    this.actorSource.replace(this.profiles);
  }

  private loadActorProfiles(loaded?: ExperienceState): ActorProfile[] {
    this.actorFilterSource = undefined;
    const local = AppService.local;
    const store = AppService.experience;
    const state = loaded ?? store?.snapshot();
    const snapshot = AppService.snapshot;
    const items = snapshot.items;
    const people = snapshot.personCache;
    const syncedAt = snapshot.syncedAt;
    const profiles = actorProfiles(projectAccountItems(items, state), state?.follows ?? [], people);
    this.hasActorProfiles = profiles.length > 0;
    // The user can still clear retained metadata after the last visible credit disappears.
    this.actorIndexPresent = this.hasActorProfiles || (people?.people.length ?? 0) > 0;
    const visit = this.browseVisit;
    const client = this.sessionClient;
    if (local && client && client === AppService.client && this.discoveryVisible && this.tab === MainTab.Actors && !this.mode) {
      // A cache removal can replace the catalog without changing the sync time.
      this.actorFilterSource = {
        profiles: profiles, inputs: actorProfileInputs(state), revision: local.experienceRevision,
        current: (): boolean => visit === this.browseVisit && client === this.sessionClient &&
          client === AppService.client && local === AppService.local && store === AppService.experience &&
          snapshot === AppService.snapshot &&
          syncedAt === snapshot.syncedAt && items === snapshot.items && people === snapshot.personCache
      };
    }
    return profiles;
  }

  private refreshActors(filterOnly: boolean = false, loaded?: ExperienceState): void {
    if (this.tab === MainTab.Actors) {
      this.catalogDialog.dismiss?.();
      if (!this.mode) {
        if (filterOnly) { this.tabPositions.delete(MainTab.Actors); }
        this.stopBrowseRestore?.();
      }
    }
    const source = filterOnly ? this.actorFilterSource : undefined;
    const local = AppService.local;
    let profiles: ActorProfile[];
    if (!source || !local || !source.current()) {
      profiles = this.loadActorProfiles(loaded);
    } else if (source.revision === local.experienceRevision) {
      profiles = source.profiles;
    } else {
      // A preference save alone does not change the projected works or their follow status.
      const state = loaded ?? AppService.experience?.snapshot();
      if (source.inputs === actorProfileInputs(state)) {
        source.revision = local.experienceRevision;
        profiles = source.profiles;
      } else {
        profiles = this.loadActorProfiles(state);
      }
    }
    this.profiles = sortActors(profiles, this.actorOrder, this.actorQuery, this.actorTag, this.followedOnly);
  }

  private actorSettings(): void {
    let saved: ExperienceState | undefined = undefined;
    try {
      saved = AppService.experience?.update((state: ExperienceState) => {
        state.actorOrder = this.actorOrder;
        state.followedOnly = this.followedOnly;
        state.showTags = this.showTags;
      });
    } catch (e) { this.message = errorText(e as Error); }
    this.refreshActors(true, saved);
  }
  private currentShelf(id: string): () => HomeSection | undefined {
    const version = this.generation;
    const client = this.sessionClient;
    return (): HomeSection | undefined => {
      if (!client || !this.homeActionCurrent(version, client) || this.homeError) { return undefined; }
      return this.homeSections.find((section: HomeSection) => section.id === id);
    };
  }
  private homeCard(id: string, play: boolean): (item: MediaItem) => void {
    const shelf = this.currentShelf(id);
    return (item: MediaItem): void => {
      const section = shelf();
      const current = section?.items.find((row: MediaItem) => row.Id === item.Id && row.Type === item.Type);
      if (!current) { return; }
      if (play) { this.quickPlay(current, id); } else { this.open(current, section); }
    };
  }
  private homeLibrary(id: string): () => void {
    const shelf = this.currentShelf(id);
    return (): void => {
      const current = shelf();
      if (current?.libraryId) { this.openLibrary(current); }
    };
  }
  private quickOffline(sectionId: string): boolean {
    return this.offline || (this.homeLoader?.isCached(sectionId) ?? this.usingCache);
  }

  private async quickPlay(item: MediaItem, sectionId: string = ''): Promise<void> {
    const client = this.sessionClient;
    const version = this.generation;
    if (!client || !this.homeActionCurrent(version, client) || this.homeError || this.preparingPlayback) { return; }
    const owner = AppService.experience;
    const loader = this.homeLoader;
    const offline = this.quickOffline(sectionId);
    const shelf = this.currentShelf(sectionId);
    const target = (): MediaItem | undefined => {
      const row = sectionId ? shelf()?.items.find((value: MediaItem) => value.Id === item.Id && value.Type === item.Type) : item;
      return row && canQuickPlay(row) ? row : undefined;
    };
    if (!target()) { return; }
    this.clearQuickPlay();
    const visit = this.quickVisit;
    const matches = captureSessionIdentity(client.session, true);
    const local = AppService.local;
    // Other shelves can finish while this request is in flight. Only this card owns the result.
    const current = (): boolean => visit === this.quickVisit && matches(client.session) && local === AppService.local &&
      owner === AppService.experience &&
      this.homeActionCurrent(version, client) && !this.homeError && loader === this.homeLoader &&
      offline === this.quickOffline(sectionId) && !!target();
    this.quickCurrent = current;
    const read: ClientRead = { current: current };
    this.quickRead = read;
    this.preparingPlayback = true;
    this.message = '';
    let prepared = false;
    try {
      const route = await AppService.detailPlayback(item, '', offline, false, '', read);
      if (!current()) { return; }
      prepared = true;
      await router.pushUrl({ url: AppRoutes.player, params: route });
    } catch (e) {
      if (!current()) { return; }
      if (prepared) {
        this.message = text('read_error_unknown');
      } else {
        const report = new PlaybackPreparationReport(e as Error, AppService.experience?.snapshot().offline);
        this.message = report.summary;
        if (!offline && report.shareable) {
          this.quickRetry = () => {
            const row = target();
            if (row && current()) { this.quickPlay(row, sectionId); }
          };
          this.quickReport = report;
        }
      }
      this.homeScroller.scrollTo({ xOffset: 0, yOffset: 0 });
    } finally {
      if (this.quickRead === read) { this.quickRead = undefined; }
      if (visit === this.quickVisit) {
        this.preparingPlayback = false;
        if (!this.quickReport) { this.quickCurrent = () => false; }
      }
    }
  }
  private toggleSearch(): void {
    if (!this.searchAllowed()) { return; }
    if (!this.searchExpanded) {
      this.saveTabPosition();
      this.stopBrowseRestore?.();
    }
    this.clearQuickPlay();
    this.pulling = false;
    this.searchExpanded = !this.searchExpanded;
    if (this.searchExpanded) {
      this.searchFocusVisit = this.searchRevision;
      this.refreshSearchHistory();
    } else {
      this.cancelSearchFocus();
      ++this.searchRevision;
      this.restoreTabAfterLayout();
      if (this.tab === MainTab.Home && this.sessionClient) {
        const saved = this.takeHomeTab();
        if (saved) { this.restoreHomeAfterLayout(saved, this.generation, this.sessionClient); }
      }
    }
  }
  private editSearch(visit: number): void {
    if (!this.searchFormCurrent(visit) || this.mode !== 'search') { return; }
    this.restoringPage = undefined;
    this.stopBrowseRestore?.();
    this.searchExpanded = true;
    // A lazy grid with mixed row heights can estimate offset zero below the recycled editor.
    if (this.browseFirst > 0) { this.searchScroller.scrollToIndex(0, false, ScrollAlign.START); }
    else { this.searchScroller.scrollTo({ xOffset: 0, yOffset: 0 }); }
  }
  private searchEditorAction(): () => void {
    const visit = this.searchRevision;
    return () => {
      if (!this.searchFormCurrent(visit) || this.mode !== 'search' || this.searchFocused) { return; }
      this.editSearch(visit);
      // The results grid may have recycled the input. Request focus when the new field is laid out.
      this.searchFocusVisit = ++this.searchRevision;
    };
  }
  private closeSearch(): void {
    if (!this.searchAllowed()) { return; }
    this.getUIContext().getFocusController().clearFocus(); this.searchFocused = false;
    if (this.searchOnly) { ++this.searchRevision; router.back(); }
    else { this.switchTab(this.tab); }
  }
  private searchCompletionAction(value: string): () => void {
    const current = this.searchHistoryAccess();
    const visit = this.searchRevision;
    const draft = this.search;
    return () => {
      if (!current() || !this.searchFocused || !this.searchFormCurrent(visit) || this.search !== draft ||
        !searchSuggestions(this.recentSearches, draft).includes(value)) { return; }
      this.search = value;
    };
  }
  private searchHistoryAction(value?: string): () => void {
    const current = this.searchHistoryAccess();
    return () => {
      if (!this.searchOptionsAvailable() || !current()) { return; }
      if (this.mode === 'search' && (this.browseError || this.libraryReport)) { return; }
      if (value === undefined) { this.clearSearchHistory(); return; }
      if (!this.recentSearches.includes(value)) { return; }
      this.search = value;
      this.performSearch();
    };
  }
  private clearSearchHistory(): void {
    if (this.busy || !this.searchAllowed()) { return; }
    const store = AppService.experience; const generation = this.generation;
    if (!store) { return; }
    const allowed = (): boolean => generation === this.generation && this.searchAllowed() && store === AppService.experience;
    try {
      store.clearSearches(allowed);
      if (allowed()) {
        ++this.historyRevision;
        this.refreshSearchHistory();
      }
    } catch (e) { if (allowed()) { this.searchHistoryError = errorText(e as Error); } }
  }
  private searchOptionsAvailable(): boolean {
    if (!this.busy) { return true; }
    if (this.searchOnly || !this.searchExpanded || this.mode || this.parentId || this.personId) { return false; }
    // Only the underlying read may be interrupted. An explicit submit lets load() cancel it.
    if (this.tab === MainTab.Home) { return this.homeLoader?.hasPendingReads() === true; }
    if (this.tab === MainTab.Library) { return this.libraryRead?.current() === true; }
    return this.recommendationFeed() && this.recommendationRead?.current() === true;
  }
  private canSubmitSearch(): boolean {
    const term = this.search.trim();
    return !!term && (this.searchOptionsAvailable() || (this.searchRead !== undefined && term !== this.searchQuery));
  }
  private performSearch(): void {
    if (!this.canSubmitSearch() || !this.searchAllowed()) { return; }
    const store = AppService.experience; const generation = this.generation;
    const allowed = (): boolean => generation === this.generation && this.searchAllowed() && store === AppService.experience;
    this.getUIContext().getFocusController().clearFocus(); this.searchFocused = false;
    this.searchExpanded = true;
    try {
      store?.search(this.search, allowed);
      if (allowed()) { this.refreshSearchHistory(); }
    } catch (e) {
      if (allowed()) { this.searchHistoryError = errorText(e as Error); }
    }
    if (!allowed()) { return; }
    // The result grid starts with a compact editor. Retire actions from the previous history list.
    ++this.historyRevision;
    this.searchExpanded = false;
    this.searchScroller.scrollTo({ xOffset: 0, yOffset: 0 });
    this.searchQuery = this.search.trim();
    this.mode = 'search'; this.sectionTitle = ''; this.parentId = ''; this.personId = '';
    this.load();
  }
  private currentRecommendation(item: MediaItem): boolean {
    const client = this.sessionClient;
    return !!client && this.pageActionCurrent(this.generation, client) && this.recommendationFeed() && this.items.includes(item);
  }

  private openRecommendation(item: MediaItem): void {
    if (this.currentRecommendation(item)) { this.open(item); }
  }

  private reasonAction(item: MediaItem): () => void {
    const client = AppService.client;
    const discover = this.discover;
    const id = item.Id, type = item.Type;
    return (): void => {
      if (!client || client !== this.sessionClient || discover !== this.discover) { return; }
      // Rewatch titles can change while a card is retained. Discovery evidence belongs to its original card.
      const current = discover ? item : this.items.find((row: MediaItem) => row.Type === type && MediaIdentity.same(row.Id, id));
      if (current) { this.reason(current); }
    };
  }

  private reason(selected: MediaItem): void {
    if (!this.currentRecommendation(selected)) { return; }
    const title = selected.Name;
    let message: ResourceStr = $r('app.string.rewatch');
    if (this.discover) {
      const value = this.discoveries.find((d: Discovery) => d.item.Id === selected.Id);
      if (!value) { return; }
      const lines = [text('discovery_unwatched')];
      if (value.actors.length) { lines.push(text('discovery_followed_actors', value.actors.join(', '))); }
      if (value.genres.length) { lines.push(value.genres.join(', ')); }
      message = lines.join('\n');
    }
    showBrandDialog(() => this.getUIContext(), { width: UiLayout.compactDialog(this.viewportHeight) ? UiLayout.dialogWidth(this.viewportWidth) : undefined, height: UiLayout.compactDialog(this.viewportHeight) ? UiLayout.dialogHeightPercent() : undefined, backgroundColor: (this.amoled ? this.palette.amoledBackground : this.palette.raised), backgroundBlurStyle: BlurStyle.NONE, cornerRadius: 20, title: title, message: message, confirm: { value: $r('app.string.ok'), fontColor: this.palette.accent, action: () => {} } }, this.viewportWidth, this.viewportHeight);
  }

  @Builder
  private actorFilters() {
    Column({ space: 12 }) {
      BrandHeading({ label: $r('app.string.actor_filters'), icon: $r('app.media.menu_settings') })
      Text($r('app.string.actor_search')).fontSize(14).fontColor(this.palette.muted).width('100%')
      TextInput({ text: this.actorQuery, placeholder: $r('app.string.actor_search') }).height(UiLayout.buttonHeight(this.fontScale)).fontColor(this.palette.foreground).placeholderColor(this.palette.muted).backgroundColor((this.amoled ? this.palette.amoledBackground : this.palette.surface)).borderRadius(14).width('100%')
        .onChange((value: string) => {
          // Remounting the filter can echo the current query before the list has finished layout.
          const source = this.actorFilterSource;
          if (value === this.actorQuery && source?.current() && source.revision === AppService.local?.experienceRevision) {
            return;
          }
          this.actorQuery = value;
          this.refreshActors(true);
        })
      BrandChoice({ label: $r('app.string.actor_sort'), icon: $r('app.media.menu_settings'),
        choices: actorOrders.map((choice: ActorOrderChoice): SelectOption => ({ value: text(choice.caption) })),
        selected: Math.max(0, actorOrders.findIndex((choice: ActorOrderChoice) => choice.value === this.actorOrder)),
        onSelect: (index: number) => { this.actorOrder = actorOrders[index]?.value; this.actorSettings(); } })
      Row({ space: 8 }) {
        Checkbox().select(this.followedOnly).selectedColor(this.palette.action).onChange((value: boolean) => { this.followedOnly = value; this.actorSettings(); })
        Text($r('app.string.followed_only')).fontColor(this.palette.foreground).fontSize(14).layoutWeight(1)
      }.width('100%')
      Row({ space: 8 }) {
        Checkbox().select(this.showTags).selectedColor(this.palette.action).onChange((value: boolean) => { this.showTags = value; this.actorSettings(); })
        Text($r('app.string.show_actor_tags')).fontColor(this.palette.foreground).fontSize(14).layoutWeight(1)
      }.width('100%')
      if (this.actorTag) {
        // BrandButton retains its initial action. Bind it to this tag and the current visit.
        ForEach([this.actorTag], (tag: string) => {
          BrandButton({ label: $r('app.string.actor_clear_filter'), icon: $r('app.media.menu_cancel'),
            available: !this.busy && !this.actorRemoving, onSelect: this.actorAction(() => {
              if (this.actorTag !== tag) { return; }
              ++this.actorTagRevision;
              this.actorTag = '';
              this.refreshActors(true);
            }) })
        }, (tag: string) => JSON.stringify([this.browseVisit, tag]))
      }
      if (this.actorQuery || this.followedOnly) {
        BrandButton({ label: $r('app.string.clear_filters'), icon: $r('app.media.menu_cancel'), onSelect: () => {
          ++this.actorTagRevision;
          this.actorTag = '';
          this.actorQuery = '';
          this.followedOnly = false;
          this.actorSettings();
        } })
      }
      if (this.actorIndexPresent) {
        // BrandButton keeps its constructor callback. Renew it with the visit even if the index stays nonempty.
        ForEach([this.browseVisit], (visit: number) => {
          BrandButton({ label: $r('app.string.actor_clear_cache'), icon: $r('app.media.detail_remove'), destructive: true,
            available: !this.syncing && !this.actorRemoving, onSelect: this.actorRemovalAction() })
        }, (visit: number) => String(visit))
      }
      if (!this.lastSyncedAt || !this.hasActorProfiles) {
        if (this.lastSyncedAt) {
          BrandState({ label: $r('app.string.actors_sync_hint'), icon: $r('app.media.nav_user_active') })
        } else {
          Text($r('app.string.actors_sync_hint')).fontColor(this.palette.muted).fontSize(12).width('100%')
        }
        BrandButton({ label: $r('app.string.sync_library'), icon: $r('app.media.menu_sync'), primary: true, available: !this.syncing && !this.actorRemoving, onSelect: () => this.sync() })
      }
    }.width('100%').padding(16).borderRadius(20).backgroundColor((this.amoled ? this.palette.amoledBackground : this.palette.raised))
  }

  @Builder
  actorPanel() {
    List({ space: 12, scroller: this.actorScroller }) {
      if (this.busy || this.message || this.cacheMessage) { ListItem() { this.statusPanel() } }
      ListItem() { this.actorFilters() }

      LazyForEach(this.actorSource, (actor: ActorProfile) => {
        ListItem() {
          Column({ space: 8 }) {
            Button({ type: ButtonType.Normal }) {
              Row({ space: 14 }) {
                CachedImage({ imageId: actor.person.Id, tag: actor.person.PrimaryImageTag ?? '', pixelWidth: PosterImagePolicy.smallWidthPx,
                  radius: 28, allowImageDrag: false, placeholder: $r('app.media.nav_user_active') }).width(56).height(56).flexShrink(0)
                Column({ space: 6 }) {
                  Text(actor.person.Name).fontColor(this.palette.foreground).fontSize(16).width('100%')
                  Text($r('app.string.actor_counts', actor.works.length, actor.watched, actor.unplayed))
                    .fontColor(this.palette.muted).fontSize(12).width('100%')
                  if (actor.followed) {
                    Text(actor.newCount > 0 ? $r('app.string.actor_new_count', actor.newCount) : $r('app.string.actor_followed'))
                        .fontColor(this.palette.accent).fontSize(12).width('100%')
                  }
                }.alignItems(HorizontalAlign.Start).layoutWeight(1)
                Image($r('app.media.menu_chevron')).matchTextDirection(true).draggable(false)
                  .colorFilter(this.palette.filter(this.palette.dynamic ? this.palette.accent : undefined))
                  .width(16).height(16).flexShrink(0).accessibilityLevel('no')
              }.width('100%').hitTestBehavior(HitTestMode.None)
            }.width('100%').padding(0).backgroundColor(Color.Transparent).borderRadius(14)
              .accessibilityText(actor.person.Name).accessibilityDescription(this.actorDescription(actor))
              .onClick(this.actorAction(() => this.openActor(actor), actor))
              .gesture(LongPressGesture({ repeat: false }).onAction(this.actorRemovalAction(actor)))
            BrandButton({ label: $r('app.string.remove'), icon: $r('app.media.detail_remove'), destructive: true, compact: true,
              available: !this.syncing && !this.actorRemoving, onSelect: this.actorRemovalAction(actor) })
            if (this.showTags) {
              Flex({ wrap: FlexWrap.Wrap }) {
                ForEach(actor.tags.slice(0, actorSummaryTagLimit), (tag: ActorTag) => {
                    Column() { BrandButton({ label: actorTagTitle(tag), icon: $r('app.media.nav_star_active'), compact: true, primary: this.actorTag === tag.key, onSelect: this.actorAction(() => this.explainActorTag(actor, tag), actor) }) }
                    .width(this.fontScale > 1 || this.viewportWidth < 360 ? '100%' : '48%').margin({ right: 4, bottom: 8 })
                }, (tag: ActorTag) => tag.key)
              }
            }
          }.padding(16).width('100%').backgroundColor((this.amoled ? this.palette.amoledBackground : this.palette.raised)).borderRadius(20)
        }
      }, (actor: ActorProfile) => `${this.browseVisit}|${JSON.stringify(actor.person)}|${actor.watched}:${actor.unplayed}:${actor.playCount}:${actor.followed}:${actor.newCount}:${JSON.stringify(actor.tags)}`)
      if (this.hasActorProfiles && this.profiles.length === 0 && !this.busy) { ListItem() { BrandState({ label: $r('app.string.no_filter_matches'), icon: $r('app.media.nav_user_active') }) } }
    }.height('100%').width('100%')
      .onScrollIndex(this.browseScroll(this.generation))
      .onScrollStart(this.browseScrollStart(this.browseVisit))
  }

  private removalAction(record: DownloadRecord): () => void {
    const stopping = canStopDownload(record);
    return () => { if (stopping === canStopDownload(record)) { this.confirmDownloadRemoval(record); } };
  }
  private confirmDownloadRemoval(record: DownloadRecord): void {
    const client = this.sessionClient; const version = this.generation; const page = this.dataActionRevision;
    const matches = captureSessionIdentity(client?.session);
    const current = (): boolean => client !== undefined && matches(client.session) && this.pageActionCurrent(version, client) &&
      page === this.dataActionRevision && this.mode === 'downloads';
    if (!current() || this.busy || !AppService.downloads.includes(record)) { return; }
    const stopping = canStopDownload(record);
    const unchanged = downloadRemovalGuard(record);
    const valid = (): boolean => current() && !this.busy && unchanged() && AppService.downloads.includes(record);
    this.invalidateRemoval();
    this.removalCurrent = valid;
    const dismiss = (): void => {
      if (this.removalCurrent === valid) { this.invalidateRemoval(); }
    };
    showBrandDialog(() => this.getUIContext(), { width: UiLayout.compactDialog(this.viewportHeight) ? UiLayout.dialogWidth(this.viewportWidth) : undefined, height: UiLayout.compactDialog(this.viewportHeight) ? UiLayout.dialogHeightPercent() : undefined, backgroundColor: (this.amoled ? this.palette.amoledBackground : this.palette.raised), backgroundBlurStyle: BlurStyle.NONE, cornerRadius: 20, title: stopping ? $r('app.string.stop_download') : $r('app.string.remove_download'), message: $r('app.string.remove_download_confirm'),
      buttonDirection: UiLayout.compactDialog(this.viewportHeight) && UiLayout.wideDialog(this.viewportWidth) ? DialogButtonDirection.HORIZONTAL : DialogButtonDirection.VERTICAL, buttons: [{ defaultFocus: true, value: $r('app.string.cancel'), fontColor: this.palette.accent, action: dismiss }, { value: stopping ? $r('app.string.stop_download') : $r('app.string.remove'), fontColor: this.palette.danger, action: async () => {
        if (this.removalCurrent !== valid) { return; }
        dismiss();
        if (!valid()) { return; }
        try { await AppService.removeDownload(record); if (current()) { this.downloads = [...AppService.downloads]; } }
        catch (e) { if (current()) { this.message = errorText(e as Error); } }
      } }], cancel: dismiss
    }, this.viewportWidth, this.viewportHeight, this.removalDialog);
  }

  @Builder
  downloadsPanel() {
    List({ space: 12 }) {
      if (this.browseStatusVisible()) { ListItem() { this.statusPanel() } }
      ForEach(this.downloads, (record: DownloadRecord) => {
        ListItem() {
          Column({ space: 10 }) {
            Text(record.item.Name).fontColor(this.palette.foreground).fontSize(16).width('100%')
            Text(downloadVersion(record) || $r('app.string.download_legacy_version')).fontColor(this.palette.muted).fontSize(13).width('100%')
            Text(record.state === 'complete' ? $r('app.string.download_complete') : record.state === 'downloading' ?
              text('download_progress', Math.floor(record.progress * 100)) : record.state === 'failed' ?
                downloadFailureMessage(record.failureKind, record.failure) ?? $r('app.string.download_interrupted') : $r('app.string.download_interrupted'))
              .fontSize(12).fontColor(this.palette.muted)
            Flex({ wrap: FlexWrap.Wrap }) {
              Column() { BrandButton({ label: $r('app.string.play'), icon: $r('app.media.detail_play'), primary: true, available: record.state === 'complete' && !this.busy, onSelect: async () => {
                try { router.pushUrl({ url: AppRoutes.player, params: AppService.downloadPlayback(record) }); } catch (e) { this.message = errorText(e as Error); }
              } }) }.width(this.viewportWidth < 360 || this.fontScale > 1 ? '100%' : '48%').margin({ bottom: 8, right: '2%' })
              Column() { BrandButton({ label: canStopDownload(record) ? $r('app.string.stop_download') : $r('app.string.remove_download'), icon: $r('app.media.detail_remove'), destructive: true, available: !this.busy, onSelect: this.removalAction(record) }) }.width(this.viewportWidth < 360 || this.fontScale > 1 ? '100%' : '48%').margin({ bottom: 8 })
            }
          }.padding(16).width('100%').backgroundColor((this.amoled ? this.palette.amoledBackground : this.palette.raised)).borderRadius(14)
        }
      }, (record: DownloadRecord) => JSON.stringify([record.path, record.state, record.failureKind, record.failure]))
      if (this.downloads.length === 0) { ListItem() { BrandState({ label: $r('app.string.no_downloads'), icon: $r('app.media.menu_offline') }) } }
    }.layoutWeight(1).width('100%')
  }

  @Builder
  private menuAction(label: Resource, icon: Resource, activate: () => void, enabled: boolean = true, departure: boolean = false, compact: boolean = false, homeDownload: boolean = false, catalogAction: CatalogMenuAction = CatalogMenuAction.None) {
    Button({ type: ButtonType.Normal }) {
      Row({ space: 10 }) {
        Row() {
          Image(icon).colorFilter(this.palette.filter(this.palette.dynamic ? this.palette.accent : undefined)).width(22).height(22).accessibilityLevel('no')
        }.width(compact ? 32 : 36).height(compact ? 32 : 36).justifyContent(FlexAlign.Center).borderRadius(12)
          .backgroundColor(this.palette.selected).flexShrink(0)
        // Resolve Home state inside native observers; @Builder value arguments are captured once.
        Text(homeDownload ? this.homeDownloadLabel() : label).fontSize(16).fontWeight(FontWeight.Medium)
          .fontColor(departure ? this.palette.warm : this.palette.foreground)
          .layoutWeight(1).textAlign(TextAlign.Start).maxLines(2).textOverflow({ overflow: TextOverflow.Ellipsis })
        if (!compact) { Image($r('app.media.menu_chevron')).matchTextDirection(true).colorFilter(this.palette.filter(this.palette.dynamic ? this.palette.accent : undefined)).width(16).height(16).flexShrink(0).accessibilityLevel('no') }
      }.width('100%').constraintSize({ minHeight: Math.max(36, 32 * this.fontScale) })
        .padding({ left: compact ? 12 : 16, right: compact ? 12 : 16, top: 8, bottom: 8 }).hitTestBehavior(HitTestMode.None)
    }.width('100%').constraintSize({ minHeight: Math.max(36, 32 * this.fontScale) + 16 }).padding(0).borderRadius(18)
      .backgroundColor((this.amoled ? this.palette.amoledBackground : this.palette.surface)).enabled(enabled && (!departure || !this.syncing) &&
        (catalogAction === CatalogMenuAction.Start ? this.catalogView().canStart && !this.catalogRepairing && !this.offline :
          catalogAction === CatalogMenuAction.Repair ? this.catalogView().canRepair && !this.catalogRepairing : true))
      // Builder value arguments are captured once. Resolve owned actions in this
      // native observer so the current page generation and task ID are dependencies.
      .accessibilityText((homeDownload ? this.homeDownloadLabel() : label) as Resource).onClick(homeDownload ? this.homeDownloadAction() :
        catalogAction === CatalogMenuAction.Start ? this.catalogStartAction() :
          catalogAction === CatalogMenuAction.Cancel ? this.catalogCancelAction() :
            catalogAction === CatalogMenuAction.Repair ? this.catalogRepairAction() : activate)
  }

  @Builder
  private menuHeading(label: Resource) {
    Text(label).fontSize(12).fontWeight(FontWeight.Medium).fontColor(this.palette.muted)
      .width('100%').padding({ left: 4, top: 4, bottom: 2 })
  }

  @Builder
  private syncPanel() {
    Column({ space: 8 }) {
      if (!this.syncOnly) { this.menuHeading($r('app.string.menu_data')) }
      if (this.syncOnly && this.offline) {
        Text($r('app.string.offline_mode_enabled')).fontSize(13).fontColor(this.palette.muted).width('100%')
      }
      if (this.syncing || this.catalogView().active) {
        this.menuAction($r('app.string.syncing'), $r('app.media.menu_sync'), () => {}, false)
      } else {
        this.menuAction($r('app.string.sync_library'), $r('app.media.menu_sync'), () => {}, true, false, false, false, CatalogMenuAction.Start)
      }
      if (this.syncing || this.catalogView().active) { this.menuAction($r('app.string.cancel_sync'), $r('app.media.menu_cancel'), () => {}, true, false, false, false, CatalogMenuAction.Cancel) }
      if (this.catalogView().canRepair) { this.menuAction($r('app.string.catalog_sync_reset'), $r('app.media.menu_sync'), () => {}, true, false, false, false, CatalogMenuAction.Repair) }
      if (this.syncProgress) {
        Text(this.syncProgress).fontSize(13).fontColor(this.palette.muted).width('100%')
      } else if (this.catalogText()) {
        Text(this.catalogText()).fontSize(13).fontColor(this.palette.muted).width('100%')
      }
      if (this.catalogIssue && this.catalogTask?.requestId) { Text(text(this.catalogIssue)).fontSize(12).fontColor(this.palette.warm).width('100%') }
      // Renew builder-captured actions after page/account ownership changes.
      ForEach([this.dataActionRevision], (_revision: number) => {
        this.menuAction($r('app.string.sync_summary'), $r('app.media.menu_sync'), this.catalogSummaryAction())
        this.menuAction($r('app.string.flush_changes'), $r('app.media.menu_upload'), this.manualSyncAction())
      }, (revision: number) => String(revision))
      if (this.syncIssue) { Text(text(this.syncIssue)).fontSize(12).fontColor(this.palette.warm).width('100%') }
      if (this.manualSyncError) { Text(this.manualSyncError).fontSize(12).fontColor(this.palette.warm).width('100%') }
      if (this.replaying) {
        Text($r('app.string.sync_changes_active')).fontSize(12).fontColor(this.palette.muted).width('100%').padding({ left: 4 })
      }
      if (this.pendingCount > 0) {
        Text($r('app.string.pending_changes', this.pendingCount)).fontSize(12).fontColor(this.palette.muted).width('100%').padding({ left: 4 })
      } else if (this.pendingCount === 0 && !this.replaying && !this.syncIssue && !this.manualSyncError) {
        Text($r('app.string.sync_changes_done')).fontSize(12).fontColor(this.palette.muted).width('100%').padding({ left: 4 })
      }
      Text(this.lastSyncedAt ? $r('app.string.last_sync', new Date(this.lastSyncedAt).toLocaleString()) : $r('app.string.not_synced'))
        .fontSize(12).fontColor(this.palette.muted).width('100%').padding({ left: 4 })
      if (this.syncMessage && (this.syncProgress.length > 0 || this.syncMessage !== this.catalogText())) {
        Text(this.syncMessage).fontSize(13).fontColor(this.palette.muted).width('100%')
      }
    }.width('100%')
  }

  @Builder
  private syncSettings() {
    Column({ space: 14 }) {
      ForEach([this.dataActionRevision], (revision: number) => {
        BrandHeader({ label: $r('app.string.menu_data'), onBack: () => {
          if (this.syncOnly && this.dataActionCurrent(revision, this.sessionClient)) { router.back(); }
        } })
      }, (revision: number) => String(revision))
      Scroll() {
        Column({ space: 12 }) {
          if (this.busy || this.message || this.cacheMessage) { this.statusPanel() }
          this.syncPanel()
        }.width('100%').padding({ bottom: 12 })
      }.layoutWeight(1).width('100%').align(Alignment.TopStart)
    }.padding(20).width('100%').height('100%')
  }

  @Builder
  morePanel() {
    Scroll() {
      Column({ space: 18 }) {
        if (this.busy || this.message || this.cacheMessage) { this.statusPanel() }
        Row({ space: 14 }) {
          Image($r('app.media.app_icon')).width(48).height(48).borderRadius(14).flexShrink(0).accessibilityLevel('no')
          Column({ space: 4 }) {
            Text(AppService.client?.session.userName ?? '').fontSize(22).fontWeight(FontWeight.Medium)
              .fontColor(this.palette.foreground).width('100%').maxLines(2).textOverflow({ overflow: TextOverflow.Ellipsis })
            Text(AppService.client?.session.server ?? '').fontSize(12).fontColor(this.palette.muted)
              .width('100%').maxLines(2).textOverflow({ overflow: TextOverflow.Ellipsis })
          }.layoutWeight(1).alignItems(HorizontalAlign.Start)
        }.width('100%').padding(16).backgroundColor((this.amoled ? this.palette.amoledBackground : this.palette.raised)).borderRadius(20)
        Column({ space: 8 }) {
          this.menuHeading($r('app.string.menu_collection'))
          this.menuAction($r('app.string.favorites'), $r('app.media.detail_heart'), () => this.openPersonal(AppRoutes.favorites))
          this.menuAction($r('app.string.downloads'), $r('app.media.detail_download'), () => this.openPersonal(AppRoutes.downloads))
          this.menuAction($r('app.string.tab_library'), $r('app.media.nav_library_active'), () => { this.tab = MainTab.Library; this.mode = ''; this.load(); })
        }.width('100%')
        Column({ space: 8 }) {
          this.menuHeading($r('app.string.menu_preferences'))
          this.menuAction($r('app.string.accounts_servers'), $r('app.media.menu_accounts'), () => router.pushUrl({ url: AppRoutes.accounts }))
          this.menuAction($r('app.string.settings'), $r('app.media.menu_settings'), () => router.pushUrl({ url: AppRoutes.settings }))
        }.width('100%')
        this.syncPanel()
        ForEach([this.dataActionRevision], (_revision: number) => {
          this.menuAction($r('app.string.change_account'), $r('app.media.menu_logout'), this.logoutAction(), true, true)
        }, (revision: number) => String(revision))
        Text($r('app.string.version')).fontSize(12).fontColor(this.palette.muted).width('100%').textAlign(TextAlign.Center)
      }.width('100%').padding({ top: 8, bottom: 18 })
    }.width('100%').layoutWeight(1).align(Alignment.TopStart)
  }

  @Builder
  homePanel() {
    List({ space: 24, scroller: this.homeScroller }) {
      if (this.browseStatusVisible()) {
        ListItem() { this.statusPanel() }.padding({ left: 20, right: 20 })
      }
      if (this.offline) {
        ForEach([this.generation], (_version: number) => {
          ListItem() {
            Column({ space: 8 }) {
              Text($r('app.string.offline_mode')).fontSize(14).fontColor(this.palette.foreground).width('100%')
              BrandButton({ label: $r('app.string.home_go_online'), icon: $r('app.media.menu_sync'), primary: true,
                available: !this.busy && !this.preparingPlayback, onSelect: this.homeOnlineAction() })
            }.width('100%')
          }.padding({ left: 20, right: 20 })
        }, (version: number) => String(version) + '-' + String(this.dataActionRevision))
      }
      if (this.quickReport) {
        ForEach([this.quickVisit], (_visit: number) => {
          ListItem() {
            ReadErrorActions({ viewportWidth: this.viewportWidth, viewportHeight: this.viewportHeight,
              report: this.quickReport, current: this.quickCurrent, retry: this.quickRetry })
          }.padding({ left: 20, right: 20 })
        }, (visit: number) => String(visit))
      }
      ListItem() { Column({ space: 8 }) {
    Flex({ wrap: FlexWrap.Wrap, justifyContent: FlexAlign.SpaceBetween }) {
      Column() { this.menuAction($r('app.string.favorites'), $r('app.media.detail_heart'), () => this.openPersonal(AppRoutes.favorites), true, false, true) }
        .width(this.viewportWidth < 360 || this.fontScale > 1 ? '100%' : '48%').margin({ bottom: 8 })
      Column() { this.menuAction($r('app.string.downloads'), $r('app.media.detail_download'), () => this.openPersonal(AppRoutes.downloads), true, false, true, true) }
        .width(this.viewportWidth < 360 || this.fontScale > 1 ? '100%' : '48%').margin({ bottom: 8 })
    }.width('100%').padding({ left: 20, right: 20 })
      if (this.homeError) {
        BrandButton({ label: $r('app.string.retry'), icon: $r('app.media.menu_sync'), available: !this.busy, onSelect: this.homeRetry() })
      }
    ForEach(this.homeFailures, (failure: HomeFailure) => {
      Column({ space: 8 }) {
        Text(failure.name || $r('app.string.home_section_failed')).width('100%').fontSize(12).fontColor(this.palette.danger)
        ReadErrorActions({ viewportWidth: this.viewportWidth, viewportHeight: this.viewportHeight,
          report: ReadErrorReport.home(failure.reason, failure.id), current: this.homeFailureAccess(failure),
          retry: this.homeRetry(failure) })
      }.width('100%').padding({ left: 20, right: 20 })
    }, (failure: HomeFailure) => JSON.stringify([this.generation, this.dataActionRevision, failure.id, failure.attempt]))
      }.width('100%') }

      LazyForEach(this.homeSource, (section: HomeSection) => {
        ListItem() {
          HomeShelf({ section: section, initialCard: this.homeStart(section), onBrowse: this.homeScroll(section.id),
            onPlay: this.homeCard(section.id, true), onSelect: this.homeCard(section.id, false),
            onLibrary: this.homeLibrary(section.id) })
        }
      }, (section: HomeSection) => `${section.id}|${this.generation}|${JSON.stringify(section)}`)
        if (!this.busy && !this.homeError && !this.homeFailures.length && this.homeSections.length === 0) { ListItem() {
        BrandState({ label: $r('app.string.no_items'), icon: $r('app.media.nav_home_active') })
      } }
    }.width('100%').height('100%').padding({ top: homeListTopPadding, bottom: 16 }).scrollBar(BarState.Off)
      .onScrollIndex(this.homeIndex(this.generation))
      .onScrollStart(() => this.cancelHomeRestore())
  }

  build() {
    Column() {
      if (this.locked) { PinGate() }
      else {
    Column() {
      if (!this.signedIn) { this.loginPanel() }
      else if (this.syncOnly) { this.syncSettings() }
      else {
        if (this.searchOnly) {
          Column() {
            ForEach([this.searchRevision], (visit: number) => {
              BrandHeader({ label: $r('app.string.search_group'), searchable: this.mode === 'search' && !this.browseError && !this.libraryReport,
                onSearch: this.searchEditorAction(),
                onBack: () => { if (visit === this.searchRevision) { this.closeSearch(); } } })
            }, (visit: number) => String(visit))
          }.width('100%').padding({ left: 16, right: 16, top: 8, bottom: 8 })
        }
        if (!this.searchOnly && !this.mode) {
          if (this.tab === MainTab.Library) {
            Column() {
              BrandHeader({ label: $r('app.string.tab_library'), searchable: true, onSearch: () => { this.toggleSearch(); }, refreshable: true, available: !this.busy, onRefresh: () => this.load(), onBack: () => this.switchTab(MainTab.More) })
            }.width('100%').padding({ left: 16, right: 16, top: 8, bottom: 8 })
          } else {
        Row({ space: 8 }) {
          Text(this.tabTitle()).maxLines(1).textOverflow({ overflow: TextOverflow.Ellipsis }).fontSize(22).fontWeight(FontWeight.Medium).fontColor(this.palette.foreground).layoutWeight(1)
          if (this.mode !== 'downloads') {
            Button({ type: ButtonType.Normal }) {
              Image(this.searchExpanded ? $r('app.media.nav_search_active') : $r('app.media.nav_search_muted')).colorFilter(this.palette.filter(this.palette.dynamic ? (this.searchExpanded ? this.palette.accent : this.palette.muted) : undefined)).width(24).height(24).accessibilityLevel('no')
            }.width(44).height(44).padding(0).borderRadius(14).backgroundColor((this.amoled ? this.palette.amoledBackground : this.palette.surface)).accessibilityText($r('app.string.search_hint'))
              .onClick(() => { this.toggleSearch(); })
          }
          Button({ type: ButtonType.Normal }) { Image($r('app.media.menu_sync')).colorFilter(this.palette.filter(this.palette.dynamic ? this.palette.accent : undefined)).width(24).height(24).accessibilityLevel('no') }
            .width(44).height(44).padding(0).borderRadius(14).backgroundColor((this.amoled ? this.palette.amoledBackground : this.palette.surface)).enabled(!this.busy).accessibilityText($r('app.string.refresh')).onClick(() => this.load())
          if (this.tab === MainTab.Home && !this.searchExpanded) {
            ForEach([this.browseVisit], (_visit: number) => {
              Button({ type: ButtonType.Normal }) {
                Image($r('app.media.menu_settings'))
                  .colorFilter(this.palette.filter(this.palette.dynamic ? this.palette.accent : undefined))
                  .width(24).height(24).accessibilityLevel('no')
              }.width(44).height(44).padding(0).borderRadius(14)
                .backgroundColor(this.amoled ? this.palette.amoledBackground : this.palette.surface)
                .enabled(this.ready && !this.preparingPlayback && this.settingsOpeningPage !== this.dataActionRevision)
                .accessibilityText($r('app.string.settings')).onClick(this.homeSettingsAction())
            }, (visit: number) => String(visit) + '-' + String(this.searchRevision))
          }
        }.height(UiLayout.primaryHeaderHeight(this.viewportHeight, this.fontScale, this.landscape)).width('100%').padding({ left: 20, right: 12 })
          }
        }
        if (this.mode && !this.searchOnly) {
          Column() {
            if (this.mode === 'search') {
              // Header refresh and inline retry share the submitted query and the same request lifetime.
              ForEach([this.generation], (version: number) => {
                BrandHeader({ label: $r('app.string.search_results'), refreshable: true, available: !this.busy,
                  searchable: !this.browseError && !this.libraryReport, onSearch: this.searchEditorAction(),
                  onRefresh: this.searchRefreshAction(version), onBack: () => this.switchTab(this.tab) })
              }, (version: number) => String(version) + '-' + String(this.searchRevision))
            } else if (this.mode === 'library' || this.mode === 'offline-library') {
              ForEach([this.browseVisit], (visit: number) => {
                BrandHeader({ label: this.sectionTitle, searchable: true, onSearch: this.librarySearchAction(visit),
                  sortMenu: this.librarySortMenu(visit), sortAvailable: this.librarySortAvailable(),
                  refreshable: true, available: !this.busy, onRefresh: () => this.load(), onBack: this.libraryBackAction(visit) })
              }, (visit: number) => 'library-header-' + visit.toString())
            } else {
              BrandHeader({ label: this.sectionTitle || (this.mode === 'favorites' ? $r('app.string.favorites') : this.mode === 'downloads' ? $r('app.string.downloads') : $r('app.string.search_results')),
                searchable: this.mode !== 'downloads', onSearch: () => { this.toggleSearch(); },
                refreshable: true, available: !this.busy, onRefresh: () => this.load(), onBack: () => this.switchTab(this.tab) })
            }
          }.width('100%').padding({ left: 16, right: 16, bottom: 8 })
        }
        if ((this.browseError || this.libraryReport) && (!this.searchExpanded || this.mode === 'search')) { this.browseFailurePanel() }
        else if (this.searchExpanded || this.mode === 'search') {
          // A direct switch between two searches must not reuse the other tab's scroll offset.
          ForEach([this.tab], (_tab: number) => {
            this.searchPanel()
          }, (tab: number) => 'search-tab-' + String(tab))
        }
        else {
        if (this.tab === MainTab.Home && !this.mode) {
          if (this.preparingPlayback) {
            BrandState({ label: $r('app.string.playback_loading'), loading: true }).padding({ left: 20, right: 20 })
          }
          Refresh({ refreshing: this.pulling }) {
            this.homePanel()
          }.width('100%').layoutWeight(1)
            .pullToRefresh(!this.busy && !this.preparingPlayback)
            .onRefreshing(this.pullAction(MainTab.Home, this.browseVisit))
        }
        else {
          Column({ space: 12 }) {
            if (this.mode === 'downloads') { this.downloadsPanel() }
            else if (this.tab === MainTab.More && !this.mode) { this.morePanel() }
            else if (this.tab === MainTab.Actors && !this.mode) {
              Refresh({ refreshing: this.pulling }) {
                this.actorPanel()
              }.width('100%').layoutWeight(1)
                .pullToRefresh(!this.busy && !this.actorRemoving)
                .onRefreshing(this.pullAction(MainTab.Actors, this.browseVisit))
            }
            else if (this.tab === MainTab.Library && !this.mode) { this.libraryPanel() }
            else if (this.recommendationFeed()) {
              Refresh({ refreshing: this.pulling }) {
                this.mediaGrid()
              }.width('100%').layoutWeight(1)
                .pullToRefresh(!this.busy)
                .onRefreshing(this.pullAction(MainTab.Discover, this.browseVisit))
            }
            else { this.mediaGrid() }
          }.width('100%').layoutWeight(1).padding({ left: 16, right: 16, top: 8, bottom: 8 })
        }
        }
        if (!this.searchOnly) {
          MainNavigation({ tab: this.tab === MainTab.Library && this.libraryFromHome ? MainTab.Home : this.tab,
            offline: this.offline, onSelect: (index: number) => this.switchTab(index) })
        }
      }
    }.width('100%').height('100%').backgroundColor((this.amoled ? this.palette.amoledBackground : this.palette.background))
      }
    }.width('100%').height('100%').onAreaChange((_old: Area, area: Area) => { this.viewportWidth = Number.parseFloat(String(area.width)); this.viewportHeight = Number.parseFloat(String(area.height)); })
  }
}
