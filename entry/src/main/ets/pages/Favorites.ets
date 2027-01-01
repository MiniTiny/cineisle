import { LengthMetrics } from '@ohos.arkui.node';
import { ReadErrorActions } from '../components/ReadErrorActions';
import { ReadArea, ReadErrorReport } from '../utils/ReadErrorReport';
import { MediaIdentity } from '../utils/MediaIdentity';
import { AppRoutes, SearchRoute, MainTab, PersonalRoute, PersonalReturn, FavoriteTabVisit, personalRoute, ListAnchor, DetailNavigation, PersonalStep } from '../utils/Navigation';
import { MainNavigation } from '../components/MainNavigation';
import { favoriteCategories, favoriteOrders, FavoriteChoice, defaultFavoriteCategory, defaultFavoriteOrder } from '../utils/FavoriteOptions';
import { UiPalette } from '../utils/UiPalette';
import { captureSessionIdentity } from '../utils/Accounts';
import { BrandDialogOwner, showBrandDialog } from '../components/CompactDialog';
import { BrandChoice } from '../components/BrandChoice';
import { BrandState } from '../components/BrandState';
import { BrandHeader } from '../components/BrandHeader';
import { BrandHeading } from '../components/BrandHeading';
import { BrandButton } from '../components/BrandButton';
import { UiLayout } from '../utils/UiLayout';
import { PinGate } from '../components/PinGate';
import router from '@ohos.router';
import { LibrarySnapshot, MediaItem } from '../model/Models';
import { AppService } from '../service/AppService';
import { AppLock } from '../service/AppLock';
import { NetworkPolicy } from '../utils/NetworkOptions';
import { ClientRead, JellyfinClient } from '../service/JellyfinClient';
import { ExperienceState, uniqueWorks } from '../utils/Experience';
import { FavoriteFilter, FavoriteIndex } from '../utils/FavoriteIndex';
import { ReadFailure, authorizationFailure, mediaReadConnectionFailure } from '../utils/Failures';
import { errorText, text } from '../utils/Strings';
import { MediaCard } from '../components/MediaCard';
import { MediaGridDataSource } from '../components/MediaGridDataSource';

// FavoriteViewModel.render waits for non-empty text before filtering.
const favoriteQueryDelayMs: number = 120;

interface FavoriteRead extends ClientRead {
  ownsSession: () => boolean;
}

interface FavoriteQuery {
  timer: number;
  current: () => boolean;
}

interface FavoritePosition {
  detailKey?: string;
  readingOffset?: number;
  ids: string[];
  offset?: number;
  current: () => boolean;
}

interface ConfirmedFavorites {
  catalog: LibrarySnapshot;
  items: MediaItem[];
}

@Entry
@Component
struct Favorites {
  @StorageLink('cineIslePalette') palette: UiPalette = new UiPalette();
  @StorageLink('cineIsleAmoled') amoled: boolean = false;
  @StorageLink('cineIsleLandscape') landscape: boolean = false;
  @StorageLink('cineIsleFontScale') fontScale: number = 1;
  @State viewportWidth: number = 360;
  @State viewportHeight: number = 800;
  @StorageLink('cineIsleLocked') @Watch('lockChanged') locked: boolean = true;
  @State all: MediaItem[] = [];
  @State @Watch('gridDataChanged') visibleItems: MediaItem[] = [];
  @State genres: string[] = [];
  @State private genreRevision: number = 0;
  @State category: string = defaultFavoriteCategory;
  @State genre: string = '';
  @State query: string = '';
  @State unwatched: boolean = false;
  @State order: string = defaultFavoriteOrder;
  @State private pulling: boolean = false;
  @State busy: boolean = false;
  @State private editing: boolean = false;
  @State @Watch('gridDataChanged') selection: boolean = false;
  @State private selectionRevision: number = 0;
  @State selected: string[] = [];
  @State undoItems: MediaItem[] = [];
  @State private editRevision: number = 0;
  @State message: string = '';
  @State private readReport: ReadErrorReport | undefined = undefined;
  @State private readVisit: number = 0;
  @State preview: boolean = true;
  @State authorizationFailed: boolean = false;
  private client: JellyfinClient | undefined = undefined;
  private revision: number = 0;
  private visible: boolean = false;
  private searchOpening: boolean = false;
  @State searchRevision: number = 0;
  private personal?: PersonalRoute;
  private tabVisit?: FavoriteTabVisit;
  @State private offlineTab: boolean = false;
  private appliedFilter: string = '';
  @State private appliedQuery: string = '';
  private pendingQuery?: FavoriteQuery;
  private favoriteIndex: FavoriteIndex | undefined = undefined;
  private indexedItems?: MediaItem[];
  @State private categoryCounts: Map<string, number> = new Map<string, number>();
  @State private usingCache: boolean = false;
  @State private cacheRetryRevision: number = 0;
  private hasFavoriteIndex: boolean = false;
  private favoriteRead?: FavoriteRead;
  private reloadOnUnlock?: () => boolean;
  private confirmed: ConfirmedFavorites | undefined = undefined;
  private scroller: Scroller = new Scroller();
  private firstCell: number = 0;
  private gridPosition?: FavoritePosition;
  private stopGridRestore?: () => void;
  private mediaSource: MediaGridDataSource = new MediaGridDataSource();
  private gridDataChanged(): void { this.mediaSource.replace(this.visibleItems); }
  aboutToAppear(): void {
    this.client = AppService.client;
    const prefs = AppService.experience?.snapshot() ?? new ExperienceState();
    this.category = prefs.favoriteCategory; this.genre = prefs.favoriteGenre; this.query = prefs.favoriteQuery;
    this.unwatched = prefs.favoriteUnwatched; this.order = prefs.favoriteOrder;
    this.personal = personalRoute(router.getParams());
    if (this.client && this.personal) {
      this.tabVisit = FavoriteTabVisit.claim(this.client, this.personal);
      const saved = this.tabVisit?.selection;
      if (this.tabVisit) { this.tabVisit.selection = undefined; }
      if (saved && AppLock.permit() && !this.locked && saved.filter === JSON.stringify(this.favoriteFilter(this.query))) {
        // filter() reconciles these IDs against each preview and prunes missing rows on completion.
        this.setSelection(true);
        this.selected = saved.ids;
      }
    }
    const steps = this.personal?.steps;
    const detail = steps?.length === 1 && !steps[0].folder ? steps[0] : undefined;
    const anchor = detail?.anchor ?? this.personal?.anchor;
    const client = this.client;
    const store = AppService.experience;
    const matches = captureSessionIdentity(client?.session, true);
    const saved: FavoritePosition | undefined = anchor && client ? {
      ids: anchor.ids, offset: anchor.offset, detailKey: detail?.key, readingOffset: this.personal?.offset,
      current: () => client === this.client && matches(client.session) &&
        store === AppService.experience && this.appliedFilter === anchor.filter
    } : undefined;
    // A synchronous offline refresh must wait for onPageShow before restoring a returned grid.
    if (saved) { this.gridPosition = saved; }
    else { this.refresh(); }
  }
  private readonly removalDialog: BrandDialogOwner = {};
  private stopRemovals: (() => void) | undefined = undefined;
  private removedDuringAction: Set<string> = new Set<string>();
  onPageShow(): void {
    if (this.personal) { this.offlineTab = AppService.experience?.snapshot().offline ?? false; }
    const saved = this.gridPosition;
    if (!this.busy) { this.forgetGrid(); }
    this.searchOpening = false; this.visible = true;
    if (this.client && this.client !== AppService.client) {
      this.favoriteIndex = undefined;
      this.indexedItems = undefined;
      this.categoryCounts.clear();
      this.confirmed = undefined;
      this.all = []; this.visibleItems = [];
      router.back();
      return;
    }
    // Keep observing behind details so a deletion there also invalidates undo.
    if (!this.stopRemovals) {
      this.stopRemovals = AppService.observeMediaRemovals((id: string) => this.removeMovie(id));
    }
    if (!this.busy) { this.refresh(false, saved); }
  }
  aboutToDisappear(): void {
    ++this.readVisit;
    this.reloadOnUnlock = undefined;
    this.cancelFavoriteRead();
    this.cancelQuery();
    this.forgetGrid();
    this.removalDialog.dismiss?.();
    this.stopRemovals?.();
    this.stopRemovals = undefined;
  }
  private removeMovie(id: string): void {
    if (!this.client || this.client !== AppService.client) { return; }
    if (this.busy) { this.removedDuringAction.add(MediaIdentity.key(id)); }
    this.selected = this.selected.filter((value: string) => !MediaIdentity.same(value, id));
    this.undoItems = this.undoItems.filter((item: MediaItem) => !MediaIdentity.same(item.Id, id));
    if (this.confirmed) {
      this.confirmed.items = this.confirmed.items.filter((item: MediaItem) => !MediaIdentity.same(item.Id, id));
    }
    if (!this.selected.length) { this.removalDialog.dismiss?.(); }
    const remaining = this.all.filter((item: MediaItem) => !MediaIdentity.same(item.Id, id));
    if (remaining.length !== this.all.length) {
      this.all = remaining;
      this.filter(false);
    }
  }
  private retained(item: MediaItem): boolean {
    return this.removedDuringAction.size === 0 || !this.removedDuringAction.has(MediaIdentity.key(item.Id));
  }
  onPageHide(): void {
    // Preserve a final edit before leaving while this page still owns the preference.
    if (this.pendingQuery) { this.filter(); }
    const pending = this.gridPosition;
    this.forgetGrid();
    this.gridPosition = pending?.current() ? pending : this.rememberGrid();
    this.firstCell = 0;
    this.removalDialog.dismiss?.();
    this.pulling = false;
    this.confirmed = undefined;
    ++this.readVisit;
    this.reloadOnUnlock = undefined;
    this.cancelFavoriteRead();
    ++this.searchRevision;
    this.visible = false;
    ++this.revision;
    this.busy = false;
    this.editing = false;
  }
  private filterCells(): number {
    return UiLayout.separateFilters(this.viewportHeight, this.landscape) ? 0 : 1;
  }

  private rememberGrid(): FavoritePosition | undefined {
    const client = this.client;
    const index = this.firstCell - this.filterCells();
    if (!client || this.pendingQuery || !this.canAct() || index < 0 || index >= this.visibleItems.length) { return undefined; }
    let offset: number | undefined = undefined;
    try {
      const rect = this.scroller.getItemRect(this.firstCell);
      if (rect.height > 0 && Number.isFinite(rect.y)) { offset = -rect.y; }
    } catch (_) {
      // The grid can detach before the page is hidden. Keep the row without its partial offset.
    }
    if (this.firstCell === 0 && !offset) { return undefined; }
    // A detail action may remove the first title. Prefer its successor, then its predecessor.
    const ids = [this.visibleItems[index].Id];
    if (index + 1 < this.visibleItems.length) { ids.push(this.visibleItems[index + 1].Id); }
    if (index > 0) { ids.push(this.visibleItems[index - 1].Id); }
    const filter = this.appliedFilter;
    const store = AppService.experience;
    const matches = captureSessionIdentity(client.session, true);
    return { ids: ids, offset: offset, current: (): boolean => client === this.client &&
      store === AppService.experience && matches(client.session) && filter === this.appliedFilter };
  }

  private forgetGrid(): void {
    this.gridPosition = undefined;
    this.stopGridRestore?.();
  }

  private restoreGrid(revision: number): void {
    const saved = this.gridPosition;
    if (!saved) { return; }
    if (this.preview || !this.canAct() || !saved.current() || !this.visibleItems.length) {
      this.forgetGrid();
      return;
    }
    // A shorter preview can clamp the grid to its last row. Wait until it owns the final data.
    const observer = this.getUIContext().getUIObserver();
    const restore = (): void => {
      if (this.stopGridRestore !== stop) { return; }
      this.forgetGrid();
      if (!this.current(revision) || !this.canAct() || !saved.current()) { return; }
      for (const id of saved.ids) {
        const index = this.visibleItems.findIndex((item: MediaItem) => MediaIdentity.same(item.Id, id));
        if (index < 0) { continue; }
        const cell = index + this.filterCells();
        if (saved.offset === undefined) {
          this.scroller.scrollToIndex(cell, false, ScrollAlign.START);
        } else {
          this.scroller.scrollToIndex(cell, false, ScrollAlign.START, { extraOffset: LengthMetrics.vp(saved.offset) });
        }
        return;
      }
    };
    const stop = (): void => {
      this.stopGridRestore = undefined;
      observer.off('didLayout', restore);
    };
    this.stopGridRestore = stop;
    observer.on('didLayout', restore);
  }
  private current(revision: number): boolean { return revision === this.revision && this.client === AppService.client; }
  private canAct(): boolean { return this.visible && !this.authorizationFailed && !this.readReport && !this.locked && this.client !== undefined && this.client === AppService.client && AppLock.permit(); }
  private canRecover(revision: number, client: JellyfinClient): boolean {
    return this.visible && !this.locked && AppLock.permit() && this.current(revision) && this.client === client;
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
        !(this.canRecover(this.revision, client)) || (target === MainTab.Discover && store?.snapshot().offline)) { return; }
      if (this.pendingQuery) { this.filter(); }
      const position = this.gridPosition ?? this.rememberGrid();
      const anchor: ListAnchor | undefined = position?.current() ?
        { ids: position.ids, filter: this.appliedFilter, offset: position.offset } : undefined;
      const result: PersonalReturn = { visit: page.visit, target: target, anchor: anchor };
      if (this.tabVisit) {
        this.tabVisit.selection = target !== page.origin && this.selection && !this.editing && this.canAct() ?
          { filter: this.appliedFilter, ids: this.selected.slice() } : undefined;
      }
      this.searchOpening = true;
      try { router.back({ url: AppRoutes.index, params: result }); }
      catch (e) {
        if (this.tabVisit) { this.tabVisit.selection = undefined; }
        this.searchOpening = false; this.message = errorText(e as Error);
      }
    };
  }

  private searchAction(): () => Promise<void> {
    const revision = this.searchRevision; const client = this.client;
    const allowed = (): boolean => client !== undefined && revision === this.searchRevision && client === this.client && this.canRecover(this.revision, client);
    return async () => {
      if (this.searchOpening || !allowed()) { return; }
      this.searchOpening = true;
      const params: SearchRoute = { searchOnly: true };
      try { await router.pushUrl({ url: AppRoutes.index, params: params }); }
      catch (e) { if (allowed()) { this.message = errorText(e as Error); } }
      finally { if (revision === this.searchRevision && client === this.client) { this.searchOpening = false; } }
    };
  }
  private authorizationRetry(): () => void {
    const revision = this.revision; const client = this.client;
    return () => {
      if (client && this.canRecover(revision, client) && this.authorizationFailed && !this.busy) { this.refresh(); }
    };
  }
  private reauthenticate(revision: number): void {
    const client = this.client;
    if (!client || !this.canRecover(revision, client)) { return; }
    router.pushUrl({ url: AppRoutes.accounts, params: { expectedServerId: client.session.serverId, reauthenticateUserId: client.session.userId } })
      .catch((error: Error) => { if (this.canRecover(revision, client)) { this.message = errorText(error); } });
  }
  private categoryLabel(choice: FavoriteChoice | undefined): string {
    if (!choice) { return ''; }
    const label = text(choice.caption);
    const count = this.categoryCounts.get(choice.value);
    return count === undefined ? label : text('download_tab_count', label, count);
  }

  private genreAction(): (index: number) => void {
    const visit = this.readVisit;
    const category = this.category;
    const labels = this.genres.slice();
    return (index: number) => {
      if (!this.canAct() || visit !== this.readVisit || category !== this.category || !this.genres.length) { return; }
      // A later page can insert an option before the one the user tapped.
      const genre = index === 0 ? '' : labels[index - 1];
      if (genre === undefined || genre === this.genre || (genre && !this.genres.includes(genre))) { return; }
      this.genre = genre;
      this.filter();
    };
  }

  private invalidateSelection(): void {
    this.removalDialog.dismiss?.();
    ++this.selectionRevision;
    this.selected = [];
  }

  private cancelQuery(revert: boolean = true): void {
    if (!this.pendingQuery) { return; }
    clearTimeout(this.pendingQuery.timer);
    this.pendingQuery = undefined;
    if (revert) { this.query = this.appliedQuery; }
  }

  private submitQuery(visit: number): () => void {
    return () => {
      if (visit === this.readVisit && this.pendingQuery) { this.filter(); }
    };
  }

  private changeQuery(visit: number): (value: string) => void {
    return (value: string) => {
      if (visit !== this.readVisit || !this.canAct() || value === this.query) { return; }
      this.cancelQuery(false);
      this.query = value;
      if (value === this.appliedQuery) {
        this.invalidateSelection();
        return;
      }
      if (!value) {
        this.filter();
        return;
      }
      // Keep typing responsive, but stop actions on the previous grid immediately.
      this.forgetGrid();
      this.invalidateSelection();
      const owner = AppService.experience;
      const matches = captureSessionIdentity(this.client?.session);
      const current = (): boolean => visit === this.readVisit && this.canAct() &&
        owner === AppService.experience && matches(this.client?.session);
      const timer = setTimeout(() => {
        // A cancelled callback can still arrive after another edit, even with the same text.
        if (this.pendingQuery?.current === current) { this.filter(); }
      }, favoriteQueryDelayMs);
      this.pendingQuery = { timer: timer, current: current };
    };
  }

  private favoriteFilter(query: string): FavoriteFilter {
    return { category: this.category, genre: this.genre, query: query, unwatched: this.unwatched, order: this.order };
  }

  private filter(save: boolean = true, categoryChanged: boolean = false, prepared?: FavoriteIndex): void {
    const pending = save ? this.pendingQuery : undefined;
    if (pending) {
      const allowed = pending.current();
      this.cancelQuery(!allowed);
      if (!allowed) { return; }
    }
    if (save && !this.canAct()) { return; }
    // Every data update replaces all. Text and option changes reuse that exact snapshot.
    if (!this.favoriteIndex || this.indexedItems !== this.all) {
      // ArkUI wraps the assigned array. Keep its observed identity separately from the raw prepared snapshot.
      const index = prepared ?? new FavoriteIndex(this.all);
      this.indexedItems = this.all;
      const counts = new Map<string, number>();
      favoriteCategories.forEach((choice: FavoriteChoice) => { counts.set(choice.value, index.count(choice.value)); });
      this.favoriteIndex = index;
      this.categoryCounts = counts;
    }
    const previousGenres = this.genres;
    // Only a deliberate category change checks the genre against the new category's own labels.
    this.genres = this.favoriteIndex.genres(this.category, categoryChanged ? '' : this.genre);
    if (categoryChanged && this.genre && !this.genres.includes(this.genre)) { this.genre = ''; }
    // BrandChoice binds its callback on construction. Keep it while the same labels are displayed.
    if (categoryChanged || previousGenres.length !== this.genres.length ||
      previousGenres.some((value: string, index: number) => value !== this.genres[index])) {
      ++this.genreRevision;
    }
    // A preview, removal or completed refresh can replace the index between keystrokes.
    if (!this.pendingQuery) { this.appliedQuery = this.query; }
    const filter = this.favoriteFilter(this.appliedQuery);
    const key = JSON.stringify(filter); const changed = key !== this.appliedFilter;
    if (save && changed) { this.invalidateSelection(); }
    this.appliedFilter = key;
    this.visibleItems = this.favoriteIndex.filter(filter);
    // Match visible UUID spellings even in previews so the poster and checkbox agree with the count.
    if (this.selected.length) {
      const visible = new Map<string, string>();
      this.visibleItems.forEach((item: MediaItem) => visible.set(MediaIdentity.key(item.Id), item.Id));
      const retained: string[] = [];
      let missing = false;
      this.selected.forEach((id: string) => {
        const key = MediaIdentity.key(id);
        const active = visible.get(key);
        if (active) {
          retained.push(active);
          visible.delete(key);
        } else if (this.preview) {
          // Only the complete result can rule out a selection on a later page.
          missing = true;
          retained.push(id);
        }
      });
      if (retained.length !== this.selected.length || missing) {
        this.removalDialog.dismiss?.();
      }
      this.selected = retained;
    }
    // A new page applies its initial filter before the final server page arrives.
    if (changed && (save || !this.gridPosition?.current())) {
      this.forgetGrid();
      this.firstCell = 0;
      this.scroller.scrollTo({ xOffset: 0, yOffset: 0 });
    }
    if (save) {
      const store = AppService.experience; const revision = this.revision;
      try { store?.update((next: ExperienceState) => {
        next.favoriteCategory = filter.category; next.favoriteGenre = filter.genre; next.favoriteQuery = filter.query;
        next.favoriteUnwatched = filter.unwatched; next.favoriteOrder = filter.order;
      }, (): boolean => this.current(revision) && this.canAct() && store === AppService.experience &&
        this.appliedFilter === key && (!pending || pending.current())); }
      catch (e) { if (this.current(revision) && this.canAct()) { this.message = errorText(e as Error); } }
    }
  }
  private cancelFavoriteRead(): void {
    const read = this.favoriteRead;
    this.favoriteRead = undefined;
    read?.cancel?.();
  }

  private lockChanged(): void {
    if (this.locked) {
      ++this.searchRevision;
      this.cancelQuery();
      this.forgetGrid();
      this.firstCell = 0;
      this.removalDialog.dismiss?.();
      this.pulling = false;
      ++this.readVisit;
      if (this.favoriteRead) {
        this.reloadOnUnlock = this.favoriteRead.ownsSession;
        this.cancelFavoriteRead();
      }
    } else if (this.reloadOnUnlock && this.visible) {
      const resume = this.reloadOnUnlock;
      this.reloadOnUnlock = undefined;
      if (resume()) { this.refresh(); }
    }
  }

  private cacheRetry(version: number): () => void {
    const client = this.client;
    const visit = this.readVisit;
    return () => {
      if (!client || !this.canAct() || !this.canRecover(version, client) || this.busy ||
        visit !== this.readVisit || !this.usingCache || version !== this.cacheRetryRevision) { return; }
      this.refresh();
    };
  }

  private failureRefresh(): () => void {
    if (this.authorizationFailed) { return this.authorizationRetry(); }
    const allowed = this.readFailureAccess();
    return () => { if (allowed()) { this.refresh(); } };
  }

  private readFailureAccess(): () => boolean {
    const client = this.client;
    const revision = this.revision;
    const visit = this.readVisit;
    const report = this.readReport;
    return () => !!client && !!report && report === this.readReport && visit === this.readVisit &&
      this.canRecover(revision, client) && !this.busy && !this.authorizationFailed;
  }

  private localFavorites(state: ExperienceState | undefined): MediaItem[] {
    if (state?.offline || this.confirmed?.catalog !== AppService.snapshot) { this.confirmed = undefined; }
    return AppService.cachedFavorites(state, this.confirmed?.items);
  }

  private pullAction(visit: number): () => Promise<void> {
    const client = this.client;
    return async () => {
      if (visit !== this.readVisit || !client || client !== this.client ||
        this.busy || this.searchOpening || !this.canAct()) { return; }
      await this.refresh(true);
    };
  }

  private nextIndexTurn(): Promise<void> {
    return new Promise<void>((resolve) => { setTimeout(() => resolve(), 0); });
  }

  private async prepareIndex(items: MediaItem[], active: () => boolean): Promise<FavoriteIndex | undefined> {
    // A deletion can arrive between slices. Discard any draft built before the notification.
    let rows = items;
    while (active()) {
      const removed = this.removedDuringAction.size;
      const prepared = await FavoriteIndex.prepare(rows, async (): Promise<boolean> => {
        await this.nextIndexTurn();
        return active() && removed === this.removedDuringAction.size;
      });
      if (!active()) { return undefined; }
      if (prepared && removed === this.removedDuringAction.size) { return prepared; }
      rows = rows.filter((item: MediaItem) => this.retained(item));
    }
    return undefined;
  }

  private canKeepGrid(local: MediaItem[]): boolean {
    if (!this.hasFavoriteIndex || this.preview || this.all.length <= FavoriteIndex.previewItems) { return false; }
    // Pending edits or a replaced catalog can already have excluded some previously visible titles.
    const available = new Set<string>(local.map((item: MediaItem) => MediaIdentity.key(item.Id)));
    return this.all.every((item: MediaItem) => available.has(MediaIdentity.key(item.Id)));
  }

  private async expandCache(items: MediaItem[], active: () => boolean): Promise<void> {
    try {
      const index = await this.prepareIndex(items, active);
      if (!index || !active()) { return; }
      if (this.removedDuringAction.size && index.source.some((item: MediaItem) => !this.retained(item))) { return; }
      this.all = index.source;
      this.filter(false, false, index);
    } catch (e) {
      // Cache preparation is optional. The independent server read still owns the final outcome.
      if (active()) { this.message = errorText(e as Error); }
    }
  }

  private async refresh(pulled: boolean = false, saved?: FavoritePosition): Promise<void> {
    if (this.editing || this.client !== AppService.client) { return; }
    const client = this.client;
    const owner = AppService.experience;
    const matches = captureSessionIdentity(client?.session, true);
    const ownsSession = (): boolean => client === this.client && client === AppService.client &&
      owner === AppService.experience && matches(client?.session);
    if (!AppLock.permit()) { this.reloadOnUnlock = ownsSession; return; }
    this.reloadOnUnlock = undefined;
    this.cancelFavoriteRead();
    this.forgetGrid();
    if (!pulled && !this.busy) { this.gridPosition = saved ?? this.rememberGrid(); }
    this.removalDialog.dismiss?.();
    this.pulling = pulled;
    const revision = ++this.revision;
    const visit = this.readVisit;
    const active = (): boolean => this.current(revision) && visit === this.readVisit && ownsSession() && AppLock.permit();
    const read: FavoriteRead = { current: active, ownsSession: ownsSession };
    this.favoriteRead = read;
    let nextReport: ReadErrorReport | undefined = undefined;
    let requested = false;
    let expanding = false;
    this.removedDuringAction.clear();
    this.cacheRetryRevision = 0;
    this.busy = true;
    if (!this.authorizationFailed) { this.message = ''; }
    try {
      const state = AppService.experience?.snapshot();
      const offline = state?.offline ?? false;
      const local = (!this.authorizationFailed || offline) && NetworkPolicy.cacheAllowed(offline) ?
        this.localFavorites(state) : [];
      // A synchronized catalog can legitimately have no favorites. An uninitialized one cannot confirm that.
      const hasLocalResult = !!AppService.snapshot.syncedAt || local.length > 0 || this.hasFavoriteIndex;
      if (offline || (!this.authorizationFailed && hasLocalResult && NetworkPolicy.cacheRequired())) {
        let cachedIndex: FavoriteIndex | undefined;
        if (local.length > FavoriteIndex.sliceItems) {
          cachedIndex = await this.prepareIndex(local, active);
          if (!cachedIndex || !active()) { return; }
        }
        this.preview = false;
        this.all = cachedIndex?.source ?? local;
        this.usingCache = true;
        this.filter(false, false, cachedIndex);
        this.authorizationFailed = false;
        this.message = '';
        return;
      }
      const largeCache = local.length > FavoriteIndex.previewItems;
      const keepGrid = largeCache && this.canKeepGrid(local);
      this.preview = true;
      this.usingCache = local.length > 0;
      if (!keepGrid) {
        this.all = largeCache ? FavoriteIndex.cachePreview(local) : local;
        this.filter(false);
      }

      const catalog = AppService.snapshot;
      const completed: ConfirmedFavorites = { catalog: catalog, items: [] };
      requested = true;
      const request = AppService.refreshFavorites(read, (items: MediaItem[]) => {
        // A partial remote page must not replace a larger cache or discard its later selections.
        if (!this.authorizationFailed && !largeCache) {
          this.usingCache = false;
          this.all = items;
          this.filter(false);
        }
      }, true, (snapshot: LibrarySnapshot, extras: MediaItem[]) => {
        completed.catalog = snapshot;
        completed.items = extras;
      });
      if (largeCache) {
        expanding = true;
        this.expandCache(local, (): boolean => expanding && active() && catalog === AppService.snapshot &&
          !this.authorizationFailed && NetworkPolicy.cacheAllowed());
      }
      const favorites = await request;
      expanding = false;
      if (!active()) { return; }
      const result = favorites.filter((item: MediaItem) => this.retained(item));
      let prepared: FavoriteIndex | undefined;
      if (result.length > FavoriteIndex.sliceItems) {
        prepared = await this.prepareIndex(result, active);
        if (!prepared || !active()) { return; }
      }
      this.all = prepared?.source ?? result;
      // The catalog may have changed or titles may have been removed between index slices.
      completed.items = completed.items.filter((item: MediaItem) => this.retained(item));
      this.confirmed = completed.catalog === AppService.snapshot && completed.items.length ? completed : undefined;
      this.preview = false;
      this.usingCache = false;
      this.filter(false, false, prepared);
      this.hasFavoriteIndex = true;
      this.authorizationFailed = false;
      this.message = '';
    } catch (e) {
      expanding = false;
      if (!active()) { return; }
      const error = e as Error;
      this.message = errorText(error);
      // Discard the remote preview. A retry after an authorization failure must stay hidden.
      if (!this.authorizationFailed && NetworkPolicy.cacheAllowed() && mediaReadConnectionFailure(error)) {
        try {
          // Never treat an empty local subset as a successful first server response.
          const cached = this.localFavorites(AppService.experience?.snapshot())
            .filter((item: MediaItem) => this.retained(item));
          if (cached.length > 0 || this.hasFavoriteIndex) {
            let restored: FavoriteIndex | undefined;
            if (cached.length > FavoriteIndex.sliceItems) {
              restored = await this.prepareIndex(cached, active);
              if (!restored || !active()) { return; }
            }
            this.all = restored?.source ?? cached;
            this.preview = false;
            this.usingCache = true;
            this.filter(false, false, restored);
            this.hasFavoriteIndex = true;
            this.cacheRetryRevision = revision;
            return;
          }
        } catch (cacheError) {
          this.message = errorText(cacheError as Error);
        }
      }
      this.removalDialog.dismiss?.();
      this.cancelQuery();
      this.hasFavoriteIndex = false;
      this.confirmed = undefined;
      this.favoriteIndex = undefined;
      this.indexedItems = undefined;
      this.categoryCounts.clear();
      this.usingCache = false;
      this.all = [];
      this.visibleItems = [];
      this.genres = [];
      this.selected = [];
      if (requested && this.client && !this.authorizationFailed && !authorizationFailure(error)) {
        nextReport = new ReadErrorReport(new ReadFailure(error), ReadArea.Favorites);
      }
      if (authorizationFailure(error)) {
        this.authorizationFailed = true;
        this.setSelection(false);
        if (error.message === 'login_expired') { this.reauthenticate(revision); }
      }
    } finally {
      if (this.favoriteRead === read) { this.favoriteRead = undefined; }
      if (this.current(revision)) {
        this.pulling = false;
        this.busy = false;
        if (active()) {
          this.readReport = nextReport;
          if (!this.resumeFavorite(saved)) { this.restoreGrid(revision); }
        }
      }
    }
  }
  private choose(item: MediaItem): void {
    if (this.pendingQuery || !this.canAct()) { return; }
    const current = this.visibleItems.find((value: MediaItem) => value.Id === item.Id);
    if (!current) { return; }
    if (!this.selection) { this.open(current); return; }
    if (this.editing) { return; }
    this.removalDialog.dismiss?.();
    this.selected = this.selected.includes(current.Id) ? this.selected.filter((id: string) => id !== current.Id) : [...this.selected, current.Id];
  }
  private favoriteKey(item: MediaItem): string {
    return item.Type + ':' + MediaIdentity.key(item.Id);
  }

  private resumeFavorite(saved?: FavoritePosition): boolean {
    if (!saved?.detailKey) { return false; }
    const key = saved.detailKey;
    // A later Back must show the refreshed list, never reopen the same detail.
    saved.detailKey = undefined;
    if (!this.personal || this.preview || !this.canAct() || this.selection || this.searchOpening ||
      this.pendingQuery || this.gridPosition !== saved || !saved.current()) { return false; }
    const item = this.visibleItems.find((value: MediaItem) => this.favoriteKey(value) === key);
    if (!item) { return false; }
    this.open(item, saved.readingOffset, true);
    return true;
  }

  private async open(item: MediaItem, offset?: number, restoring: boolean = false): Promise<void> {
    if (this.searchOpening) { return; }
    const revision = this.revision;
    const visit = this.searchRevision;
    const page = this.personal;
    this.searchOpening = true;
    try {
      if (page && ['Movie', 'Series', 'Episode'].includes(item.Type)) {
        const position = this.gridPosition ?? this.rememberGrid();
        const anchor: ListAnchor = { ids: position?.ids ?? [], filter: this.appliedFilter, offset: position?.offset };
        const step: PersonalStep = { key: this.favoriteKey(item), folder: false, anchor: anchor };
        const navigation: DetailNavigation = { origin: page.origin, visit: page.visit, steps: [step], offset: offset,
          cast: restoring ? page.cast : undefined, series: restoring ? page.series : undefined };
        await router.pushUrl({ url: AppRoutes.detail, params: { item: item, navigation: navigation } });
      } else {
        await router.pushUrl({ url: AppRoutes.detail, params: { item: item } });
      }
    } catch (e) {
      if (this.current(revision) && this.canAct()) {
        this.message = errorText(e as Error);
        this.restoreGrid(revision);
      }
    } finally {
      if (visit === this.searchRevision) { this.searchOpening = false; }
    }
  }
  private hold(item: MediaItem): void {
    if (this.pendingQuery || !this.canAct() || this.editing || !this.visibleItems.some((value: MediaItem) => value.Id === item.Id)) { return; }
    this.setSelection(true);
    this.choose(item);
  }
  private setSelection(enabled: boolean): void {
    if (this.selection === enabled) { return; }
    this.invalidateSelection();
    this.selection = enabled;
  }
  private hasFilters(): boolean {
    return this.category !== defaultFavoriteCategory || this.genre.length > 0 || this.query.length > 0 ||
      this.unwatched || this.order !== defaultFavoriteOrder;
  }
  private clearFilters(): void {
    if (!this.hasFilters()) { return; }
    this.category = defaultFavoriteCategory;
    this.genre = '';
    this.query = '';
    this.unwatched = false;
    this.order = defaultFavoriteOrder;
    this.filter();
  }
  private selectionAction(revision: number, action: () => void): () => void {
    const visit = this.readVisit;
    return () => {
      if (visit === this.readVisit && revision === this.selectionRevision && this.canAct()) { action(); }
    };
  }
  private checkboxAction(id: string): (value: boolean) => void {
    const revision = this.selectionRevision;
    const visit = this.readVisit;
    return (value: boolean): void => {
      if (visit === this.readVisit && revision === this.selectionRevision) { this.select(id, value); }
    };
  }
  private selectVisible(): void {
    if (this.pendingQuery || !this.canAct() || this.editing || !this.selection) { return; }
    this.removalDialog.dismiss?.();
    const ids = this.visibleItems.map((item: MediaItem) => item.Id);
    const selected = new Set(this.selected);
    const allSelected = ids.every((id: string) => selected.has(id));
    // Only toggle the displayed rows. Later pages may still contain earlier selections.
    if (this.preview) {
      ids.forEach((id: string) => selected.delete(id));
      this.selected = allSelected ? Array.from(selected) : [...Array.from(selected), ...ids];
    } else {
      this.selected = allSelected ? [] : ids;
    }
  }
  private select(id: string, value: boolean): void {
    if (this.pendingQuery || !this.selection || !this.canAct() || this.editing || !this.visibleItems.some((item: MediaItem) => item.Id === id)) { return; }
    if (value !== this.selected.includes(id)) { this.removalDialog.dismiss?.(); }
    if (value && !this.selected.includes(id)) { this.selected = [...this.selected, id]; }
    else if (!value && this.selected.includes(id)) { this.selected = this.selected.filter((selected: string) => selected !== id); }
  }
  private editAccess(): () => boolean {
    const edit = this.editRevision;
    const visit = this.readVisit;
    const client = this.client;
    return (): boolean => edit === this.editRevision && visit === this.readVisit && client === this.client &&
      this.canAct() && !this.editing;
  }

  private undoAction(): () => void {
    const allowed = this.editAccess();
    return () => {
      // A detail deletion can shrink this same batch while the button is visible.
      if (allowed()) { this.batch(this.undoItems, true); }
    };
  }

  private canRemove(): boolean {
    if (this.editing || !this.selected.length) { return false; }
    if (!this.preview) { return true; }
    // The preview retains IDs that may return on later pages. Never confirm just the loaded subset.
    const visible = new Set<string>(this.visibleItems.map((item: MediaItem) => item.Id));
    return this.selected.every((id: string) => visible.has(id));
  }

  private remove(): void {
    if (!this.canAct() || !this.canRemove()) { return; }
    const selectedIds = new Set(this.selected.map((id: string) => MediaIdentity.key(id)));
    const chosen = uniqueWorks(this.all.filter((item: MediaItem) => selectedIds.has(MediaIdentity.key(item.Id))));
    const revision = this.revision;
    if (!chosen.length) { return; }
    const allowed = this.editAccess();
    const matches = captureSessionIdentity(this.client?.session);
    const owner = AppService.experience;
    if (!matches(this.client?.session)) { return; }
    let pending = true;
    const dismiss = (): void => { pending = false; };
    showBrandDialog(() => this.getUIContext(), { width: UiLayout.compactDialog(this.viewportHeight) ? UiLayout.dialogWidth(this.viewportWidth) : undefined, height: UiLayout.compactDialog(this.viewportHeight) ? UiLayout.dialogHeightPercent() : undefined, backgroundColor: (this.amoled ? this.palette.amoledBackground : this.palette.raised), backgroundBlurStyle: BlurStyle.NONE, cornerRadius: 20, title: $r('app.string.batch_unfavorite'), message: text('batch_unfavorite_confirm', chosen.length),
      buttonDirection: UiLayout.compactDialog(this.viewportHeight) && UiLayout.wideDialog(this.viewportWidth) ? DialogButtonDirection.HORIZONTAL : DialogButtonDirection.VERTICAL, buttons: [{ defaultFocus: true, value: text('cancel'), fontColor: this.palette.accent, action: dismiss }, { value: text('confirm'), fontColor: this.palette.danger, action: () => {
        if (!pending) { return; }
        dismiss();
        if (this.current(revision) && allowed() && this.canRemove() && owner === AppService.experience && matches(this.client?.session)) {
          const currentSelectedIds = new Set(this.selected.map((id: string) => MediaIdentity.key(id)));
          const chosenIds = new Set(chosen.map((item: MediaItem) => MediaIdentity.key(item.Id)));
          this.batch(this.all.filter((item: MediaItem) => {
            const key = MediaIdentity.key(item.Id);
            return currentSelectedIds.has(key) && chosenIds.has(key);
          }), false);
        }
      } }], cancel: dismiss }, this.viewportWidth, this.viewportHeight, this.removalDialog);
  }
  private async batch(items: MediaItem[], restore: boolean): Promise<void> {
    if (!this.canAct() || this.editing || !items.length) { return; }
    this.removalDialog.dismiss?.();
    // Retire the refresh before the first write so a cancelled page cannot commit or resume on unlock.
    if (this.busy) {
      ++this.revision;
      this.cancelFavoriteRead();
    }
    const revision = this.revision;
    const visit = this.readVisit;
    const owner = AppService.experience;
    const matches = captureSessionIdentity(this.client?.session);
    const active = (): boolean => this.current(revision) && this.canAct() && visit === this.readVisit &&
      owner === AppService.experience && matches(this.client?.session);
    this.forgetGrid();
    this.pulling = false;
    this.busy = true;
    this.editing = true;
    this.removedDuringAction.clear();
    this.message = '';
    const success: MediaItem[] = [];
    let failed = 0;
    let queued = 0;
    let failure = '';
    const targets = uniqueWorks(items);
    try {
      for (const item of targets) {
        if (!active()) { return; }
        if (!this.retained(item)) { continue; }
        try {
          const deferred = await AppService.edit(item, true, restore);
          if (!active()) { return; }
          if (deferred) { ++queued; }
          success.push(item);
        } catch (e) {
          if (!active()) { return; }
          ++failed;
          if (!failure) { failure = errorText(e as Error); }
        }
      }
    } finally {
      if (this.current(revision)) {
        this.editing = false;
        this.busy = false;
      }
    }
    if (!active()) { return; }
    // Renew the action even after a partial undo. Only failed targets may be retried.
    ++this.editRevision;
    const successIds = new Set(success.map((item: MediaItem) => MediaIdentity.key(item.Id)));
    const accepted = success.filter((item: MediaItem) => this.retained(item));
    if (restore) {
      // A refresh may already have restored a movie under a different UUID spelling.
      this.all = uniqueWorks([...this.all, ...accepted]);
      this.undoItems = targets.filter((item: MediaItem) => this.retained(item) && !successIds.has(MediaIdentity.key(item.Id)));
    } else {
      this.all = this.all.filter((item: MediaItem) => !successIds.has(MediaIdentity.key(item.Id)));
      if (this.confirmed) {
        this.confirmed.items = this.confirmed.items.filter((item: MediaItem) => !successIds.has(MediaIdentity.key(item.Id)));
      }
      this.undoItems = accepted;
    }
    this.setSelection(false);
    this.message = text('batch_result', success.length, failed) + (queued ? ` · ${text('batch_queued', queued)}` : '') + (queued && AppService.experience?.snapshot().syncBlocked ? ` · ${text('change_queued_blocked')}` : '') + (failure ? ` · ${failure}` : '');
    this.filter(false);
  }
  @Builder
  private filtersPanel() {
      Column({ space: 12 }) {
      if (this.usingCache) {
        Text($r('app.string.favorites_cached_count', this.visibleItems.length, this.all.length))
          .fontSize(14).fontColor(this.palette.warm).width('100%')
        if (this.cacheRetryRevision > 0) {
          ForEach([this.cacheRetryRevision], (version: number) => {
            BrandButton({ label: $r('app.string.favorites_refresh_retry'), icon: $r('app.media.menu_sync'),
              available: !this.busy, onSelect: this.cacheRetry(version) })
          }, (version: number) => String(version) + '-' + String(this.readVisit))
        }
      }
      BrandHeading({ label: $r('app.string.favorite_filters'), icon: $r('app.media.menu_settings') })
      BrandChoice({ label: $r('app.string.favorite_type'), icon: $r('app.media.detail_film'),
        selectionDescription: this.categoryLabel(favoriteCategories.find((choice: FavoriteChoice) => choice.value === this.category)),
        choices: favoriteCategories.map((choice: FavoriteChoice): SelectOption => ({ value: this.categoryLabel(choice) })),
        selected: favoriteCategories.findIndex((choice: FavoriteChoice) => choice.value === this.category),
        onSelect: (i: number) => {
          const category = favoriteCategories[i]?.value;
          if (!this.canAct() || category === undefined || category === this.category) { return; }
          this.category = category; this.filter(true, true);
        } })
      ForEach([this.genreRevision], (_version: number) => {
        BrandChoice({ label: $r('app.string.favorite_genre'), icon: $r('app.media.nav_star_active'),
          choices: [{ value: text('all_genres') }, ...this.genres.map((g: string): SelectOption => ({ value: g }))],
          selected: this.genres.indexOf(this.genre) + 1, available: this.genres.length > 0,
          onSelect: this.genreAction() })
      }, (version: number) => 'favorite-genre-' + String(version) + '-' + this.category + '-' + String(this.readVisit))
      Text($r('app.string.favorite_search')).fontSize(12).fontColor(this.palette.muted)
      TextInput({ text: this.query, placeholder: text('favorite_search') }).height(UiLayout.buttonHeight(this.fontScale)).fontColor(this.palette.foreground).placeholderColor(this.palette.muted).backgroundColor((this.amoled ? this.palette.amoledBackground : this.palette.surface)).borderRadius(12)
        .onChange(this.changeQuery(this.readVisit)).onSubmit(this.submitQuery(this.readVisit))
      Flex({ wrap: FlexWrap.Wrap }) {
        Row({ space: 12 }) {
          Text($r('app.string.unwatched_only')).fontSize(14).fontColor(this.palette.foreground).layoutWeight(1)
          Checkbox().select(this.unwatched).selectedColor(this.palette.action).onChange((v: boolean) => { if (!this.canAct()) { return; } this.unwatched = v; this.filter(); })
        }.width('100%').margin({ bottom: 8 })
        BrandChoice({ label: $r('app.string.favorite_order'), icon: $r('app.media.menu_settings'),
          choices: favoriteOrders.map((choice: FavoriteChoice): SelectOption => ({ value: text(choice.caption) })),
          selected: favoriteOrders.findIndex((choice: FavoriteChoice) => choice.value === this.order),
          onSelect: (i: number) => { const order = favoriteOrders[i]?.value; if (!this.canAct() || order === undefined) { return; } this.order = order; this.filter(); } })
      }
      // Bind the buttons to this selection even if the next filter shows the same titles.
      ForEach([this.selectionRevision], (revision: number) => {
        Flex({ wrap: FlexWrap.Wrap }) {
          if (!this.usingCache) {
            Text(this.preview ? $r('app.string.favorites_loaded', this.visibleItems.length, this.all.length) :
              $r('app.string.favorites_count', this.visibleItems.length, this.all.length)).fontColor(this.palette.muted).width('100%')
          }
          if (this.hasFilters()) {
            Column() {
              BrandButton({ label: $r('app.string.clear_filters'), icon: $r('app.media.menu_reset'),
                onSelect: this.selectionAction(revision, () => this.clearFilters()) })
            }.width(this.viewportWidth < 360 || this.fontScale > 1 ? '100%' : '48%').margin({ bottom: 8, right: '2%' })
          }
          Column() {
            if (this.selection) {
              BrandButton({ label: $r('app.string.cancel'), icon: $r('app.media.menu_cancel'), available: !this.editing,
                onSelect: this.selectionAction(revision, () => { if (!this.editing) { this.setSelection(false); } }) })
            } else {
              BrandButton({ label: $r('app.string.select_items'), icon: $r('app.media.nav_check_active'), available: !this.editing,
                onSelect: this.selectionAction(revision, () => { if (!this.editing) { this.setSelection(true); } }) })
            }
          }.width(!this.hasFilters() || this.viewportWidth < 360 || this.fontScale > 1 ? '100%' : '48%').margin({ bottom: 8 })
        }.width('100%')
        if (this.selection) {
          BrandButton({ label: $r('app.string.select_all'), icon: $r('app.media.nav_check_active'),
            available: !this.editing && this.query === this.appliedQuery,
            onSelect: this.selectionAction(revision, () => this.selectVisible()) })
          Text($r('app.string.selected_count', this.selected.length)).fontSize(12).fontColor(this.palette.muted)
          BrandButton({ label: $r('app.string.batch_unfavorite'), icon: $r('app.media.detail_remove'),
            available: this.canRemove(), destructive: true,
            onSelect: this.selectionAction(revision, () => this.remove()) })
        }
      }, (revision: number) => 'favorite-selection-' + String(revision) + '-' + String(this.readVisit))
      if (this.undoItems.length) {
        ForEach([this.editRevision], (_edit: number) => {
          BrandButton({ label: $r('app.string.undo'), icon: $r('app.media.menu_back'),
            available: !this.editing, onSelect: this.undoAction() })
        }, (edit: number) => 'favorite-undo-' + String(edit) + '-' + String(this.readVisit))
      }
      if (this.busy) { BrandState({ label: $r('app.string.loading'), loading: true }) }
      if (this.message) { Text(this.message).fontColor(this.palette.danger).fontSize(12) }
      }.padding(16).borderRadius(20).backgroundColor((this.amoled ? this.palette.amoledBackground : this.palette.raised)).width('100%').alignItems(HorizontalAlign.Start)
  }
  @Builder
  private readFailurePanel() {
    Scroll() {
      Column({ space: 16 }) {
        if (this.busy) { BrandState({ label: $r('app.string.loading'), loading: true }) }
        Text(this.message).fontColor(this.palette.danger).fontSize(14).width('100%')
        if (this.readReport && !this.busy) {
          ForEach([this.readReport], (report: ReadErrorReport) => {
            ReadErrorActions({ viewportWidth: this.viewportWidth, viewportHeight: this.viewportHeight,
              report: report, current: this.readFailureAccess(), retry: () => { this.refresh(); } })
          }, () => String(this.revision) + '-' + String(this.readVisit))
        } else if (this.authorizationFailed) {
          BrandButton({ label: $r('app.string.retry'), icon: $r('app.media.menu_sync'), available: !this.busy, onSelect: this.authorizationRetry() })
        }
      }.width('100%').padding(20)
    }.width('100%').layoutWeight(1)
  }
  @Builder
  private emptyResults() {
    if (!this.visibleItems.length && !this.busy && (this.all.length > 0 || this.cacheRetryRevision === 0)) {
      GridItem() {
        BrandState({ label: this.all.length ? $r('app.string.no_matches') : $r('app.string.no_favorites'),
          icon: $r('app.media.detail_heart') })
      }.columnStart(0).columnEnd(UiLayout.columns(this.viewportWidth, this.fontScale).split(' ').length - 1)
    }
  }
  @Builder
  grid() {
    Grid(this.scroller) {
      if (!UiLayout.separateFilters(this.viewportHeight, this.landscape)) { GridItem() { this.filtersPanel() }.columnStart(0).columnEnd(UiLayout.columns(this.viewportWidth, this.fontScale).split(' ').length - 1) }

      this.emptyResults()
      LazyForEach(this.mediaSource, (item: MediaItem) => {
        GridItem() {
          Column() {
            if (this.selection) { Checkbox().select(this.selected.includes(item.Id)).selectedColor(this.palette.action).enabled(!this.editing && this.query === this.appliedQuery).onChange(this.checkboxAction(item.Id)) }
            MediaCard({ item: item, highlighted: this.selection && this.selected.includes(item.Id),
              onSelect: (selected: MediaItem) => this.choose(selected), onLongPress: (selected: MediaItem) => this.hold(selected) })
          }
        }
      }, (item: MediaItem) => `${item.Id}|${JSON.stringify(item)}:${this.selection ? String(this.selectionRevision) + '-' + String(this.readVisit) : 'view'}`)
    }.columnsTemplate(UiLayout.columns(this.viewportWidth, this.fontScale)).columnsGap(12).rowsGap(16).height('100%').width('100%')
      .onScrollIndex((first: number) => {
        if (this.visible && !this.locked && Number.isInteger(first) && first >= 0) { this.firstCell = first; }
      })
      .onScrollStart(() => { if (this.visible) { this.forgetGrid(); } })
  }
  build() {
    Column() {
      if (this.locked) { PinGate() }
      else if (this.authorizationFailed || this.readReport) {
        Column({ space: 10 }) {
          // Renew constructor-bound callbacks after this page is hidden or its account changes.
          ForEach([this.searchRevision], (_revision: number) => {
            BrandHeader({ label: $r('app.string.favorites'), searchable: true, onSearch: this.searchAction(), refreshable: true, available: !this.busy, onBack: () => router.back(), onRefresh: this.failureRefresh() })
          }, (revision: number) => String(revision) + '-' + String(this.revision))
          this.readFailurePanel()
        }.padding(16).width('100%').layoutWeight(1).backgroundColor((this.amoled ? this.palette.amoledBackground : this.palette.background))
      }
      else {
    Column({ space: 10 }) {
      // Renew constructor-bound callbacks after this page is hidden or its account changes.
      ForEach([this.searchRevision], (_revision: number) => {
        BrandHeader({ label: $r('app.string.favorites'), searchable: true, onSearch: this.searchAction(), refreshable: true, available: !this.busy, onBack: () => router.back(), onRefresh: () => { if (!this.busy && this.canAct()) { this.refresh(); } } })
      }, (revision: number) => String(revision))
      if (UiLayout.separateFilters(this.viewportHeight, this.landscape)) {
        Scroll() { this.filtersPanel() }.width('100%').height(UiLayout.filters(this.viewportHeight, this.fontScale)).align(Alignment.TopStart)
      }
      Refresh({ refreshing: this.pulling }) {
        this.grid()
      }.width('100%').layoutWeight(1)
        .pullToRefresh(!this.busy && !this.searchOpening)
        .onRefreshing(this.pullAction(this.readVisit))
    }.padding(16).width('100%').layoutWeight(1).backgroundColor((this.amoled ? this.palette.amoledBackground : this.palette.background))
      }
      if (!this.locked && this.personal) {
        ForEach([this.searchRevision], (_revision: number) => {
          MainNavigation({ tab: this.personal!.origin, offline: this.offlineTab, onSelect: this.tabAction() })
        }, (revision: number) => 'tabs-' + revision)
      }
    }.width('100%').height('100%').onAreaChange((_old: Area, area: Area) => { this.viewportWidth = Number.parseFloat(String(area.width)); this.viewportHeight = Number.parseFloat(String(area.height)); })
  }
}
