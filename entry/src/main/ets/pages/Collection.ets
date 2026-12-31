import { LengthMetrics } from '@ohos.arkui.node';
import { ReadErrorActions } from '../components/ReadErrorActions';
import { ReadArea, ReadErrorReport } from '../utils/ReadErrorReport';
import { ReadFailure } from '../utils/Failures';
import { AppRoutes } from '../utils/Navigation';
import { UiPalette } from '../utils/UiPalette';
import router from '@ohos.router';
import { AppService } from '../service/AppService';
import { AppLock } from '../service/AppLock';
import { ClientRead, JellyfinClient } from '../service/JellyfinClient';
import { captureSessionIdentity } from '../utils/Accounts';
import { MediaItem } from '../model/Models';
import { MediaIdentity } from '../utils/MediaIdentity';
import { projectAccountItems, authorizationFailure } from '../utils/Experience';
import { errorText } from '../utils/Strings';
import { UiLayout } from '../utils/UiLayout';
import { MediaCard } from '../components/MediaCard';
import { MediaGridDataSource } from '../components/MediaGridDataSource';
import { BrandHeader } from '../components/BrandHeader';
import { BrandHeading } from '../components/BrandHeading';
import { BrandState } from '../components/BrandState';
import { BrandButton } from '../components/BrandButton';
import { PinGate } from '../components/PinGate';

interface CollectionRoute { item: MediaItem }
interface MemberReturn {
  cells: string[];
  index: number;
  current: () => boolean;
  width: number;
  height: number;
  scale: number;
  offset?: number;
}

@Entry
@Component
struct Collection {
  @StorageLink('cineIslePalette') palette: UiPalette = new UiPalette();
  @StorageLink('cineIsleAmoled') amoled: boolean = false;
  @StorageLink('cineIsleLocked') @Watch('lockChanged') locked: boolean = true;
  @StorageLink('cineIsleFontScale') fontScale: number = 1;
  @State viewportWidth: number = 360;
  @State viewportHeight: number = 800;
  @State item: MediaItem = { Id: '', Name: '', Type: 'BoxSet' };
  @State @Watch('collectionItemsChanged') items: MediaItem[] = [];
  private memberSources: Map<string, MediaGridDataSource> = new Map<string, MediaGridDataSource>();
  @State busy: boolean = false;
  @State loaded: boolean = false;
  @State authorizationFailed: boolean = false;
  @State message: string = '';
  @State private readReport: ReadErrorReport | undefined = undefined;
  @State private readVisit: number = 0;
  private owner: JellyfinClient | undefined;
  private memberReturn?: MemberReturn;
  private stopRestore?: () => void;
  private scrolledVisit: number = -1;
  private memberRead?: ClientRead;
  private ownsList?: () => boolean;
  private alive: boolean = false;
  private visible: boolean = true;
  private revision: number = 0;
  private stopRemovals: (() => void) | undefined = undefined;
  private removed: Set<string> = new Set<string>();
  private scroller: Scroller = new Scroller();
  private categories: string[] = ['Movie', 'Series', 'Episode'];

  private collectionItemsChanged(): void {
    for (const type of this.categories) {
      const source = this.memberSources.get(type);
      if (source) { source.replace(this.items.filter((item: MediaItem) => item.Type === type)); }
    }
  }

  private memberSource(type: string): MediaGridDataSource {
    let source = this.memberSources.get(type);
    if (!source) {
      source = new MediaGridDataSource();
      source.replace(this.items.filter((item: MediaItem) => item.Type === type));
      this.memberSources.set(type, source);
    }
    return source;
  }

  aboutToAppear(): void {
    const route = router.getParams() as CollectionRoute;
    if (route?.item?.Type !== 'BoxSet' || !route.item.Id) { router.back(); return; }
    this.item = route.item;
    this.owner = AppService.client;
    this.alive = true;
    this.visible = true;
    this.observeRemovals();
    this.load();
  }

  private observeRemovals(): void {
    if (this.stopRemovals || !this.owner) { return; }
    // The detail page can finish deleting before this page becomes visible again.
    this.stopRemovals = AppService.observeMediaRemovals((id: string) => {
      if (!this.alive || this.owner !== AppService.client) { return; }
      if (this.busy || !this.visible || this.locked) { this.removed.add(MediaIdentity.key(id)); }
      const remaining = this.items.filter((item: MediaItem) => !MediaIdentity.same(item.Id, id));
      if (remaining.length !== this.items.length) { this.items = remaining; }
    });
  }

  onPageShow(): void {
    if (!this.alive) { return; }
    if (this.owner !== AppService.client) {
      this.release();
      router.back();
      return;
    }
    const returning = !this.visible;
    this.visible = true;
    this.observeRemovals();
    // Initial appearance already started the read. Returning from login must not reopen it.
    if (returning && !this.authorizationFailed) { this.load(this.memberReturn); }
  }

  private cancelRead(): void {
    this.stopRestore?.();
    ++this.readVisit;
    ++this.revision;
    const read = this.memberRead;
    this.memberRead = undefined;
    read?.cancel?.();
    this.busy = false;
  }

  onPageHide(): void {
    this.visible = false;
    this.cancelRead();
  }

  private lockChanged(): void {
    if (this.locked) {
      this.memberReturn = undefined;
      this.cancelRead();
    } else if (this.visible && this.alive && !this.authorizationFailed && !this.busy && this.ownsList?.()) {
      this.load();
    }
  }

  private release(): void {
    this.visible = false;
    this.alive = false;
    this.memberReturn = undefined;
    this.ownsList = undefined;
    this.cancelRead();
    this.stopRemovals?.();
    this.stopRemovals = undefined;
    this.removed.clear();
    this.items = [];
    this.loaded = false;
  }

  aboutToDisappear(): void { this.release(); }

  private canRecover(revision: number, client: JellyfinClient | undefined): boolean {
    return this.alive && this.visible && revision === this.revision && client === this.owner && client === AppService.client && !this.locked && AppLock.permit();
  }
  private retryAuthorization(): () => void {
    const client = this.owner; const revision = this.revision; const id = this.item.Id;
    return () => {
      if (client && this.canRecover(revision, client) && this.item.Id === id && this.authorizationFailed && !this.busy) { this.load(); }
    };
  }
  private reauthenticate(revision: number, client: JellyfinClient): void {
    if (!this.canRecover(revision, client)) { return; }
    router.pushUrl({ url: AppRoutes.accounts, params: { expectedServerId: client.session.serverId, reauthenticateUserId: client.session.userId } })
      .catch((error: Error) => { if (this.canRecover(revision, client)) { this.message = errorText(error); } });
  }
  private readFailureAccess(): () => boolean {
    const client = this.owner;
    const revision = this.revision;
    const visit = this.readVisit;
    const report = this.readReport;
    const id = this.item.Id;
    return () => !!client && !!report && report === this.readReport && visit === this.readVisit &&
      this.canRecover(revision, client) && !this.busy && !this.authorizationFailed && this.item.Id === id;
  }

  private async load(saved?: MemberReturn): Promise<void> {
    this.memberReturn = undefined;
    const client = this.owner;
    if (!this.alive || !this.visible || client !== AppService.client) { return; }
    const id = this.item.Id;
    const store = AppService.experience;
    const matches = captureSessionIdentity(client?.session, true);
    const ownsList = (): boolean => client === this.owner && client === AppService.client &&
      this.item.Id === id && store === AppService.experience && (!client || matches(client.session));
    // A locked entry can resume only the collection and session that requested it.
    this.ownsList = ownsList;
    if (!this.canRecover(this.revision, client)) { return; }
    this.cancelRead();
    const revision = this.revision;
    const current = (): boolean => ownsList() && this.canRecover(revision, client);
    const read: ClientRead = { current: current };
    this.memberRead = read;
    let nextReport: ReadErrorReport | undefined = undefined;
    let requested = false;
    this.scroller.scrollTo({ xOffset: 0, yOffset: 0 });
    this.busy = true; this.loaded = false; this.items = [];
    // A retry must not reveal a partial collection while authorization is unresolved.
    if (!this.authorizationFailed) { this.message = ''; }
    try {
      if (!client || client !== AppService.client) { throw new Error('login_required'); }
      const state = AppService.experience?.snapshot();
      if (state?.offline) { throw new Error('collection_online_required'); }
      requested = true;
      const values = await AppService.collectionItems(id, state, read);
      if (!current()) { return; }
      if (values.some((value: MediaItem) => !this.categories.includes(value.Type))) { throw new Error('api_response_invalid'); }
      // Filter only after validating all raw pages so omitted rows still count towards the next offset.
      const members = this.removed.size === 0 ? values :
        values.filter((value: MediaItem) => !this.removed.has(MediaIdentity.key(value.Id)));
      const latest = AppService.experience?.snapshot();
      this.items = projectAccountItems(members, latest);
      this.removed.clear();
      this.loaded = true;
      this.authorizationFailed = false;
      this.message = '';
    } catch (e) {
      if (current()) {
        this.items = []; this.message = errorText(e as Error);
        if (requested && client && !this.authorizationFailed && !authorizationFailure(e as Error)) {
          nextReport = new ReadErrorReport(new ReadFailure(e as Error), ReadArea.Collection);
        }
        if (authorizationFailure(e as Error)) {
          this.authorizationFailed = true;
          if (client && (e as Error).message === 'login_expired') { this.reauthenticate(revision, client); }
        }
      }
    } finally {
      if (this.memberRead === read) {
        this.memberRead = undefined;
        this.busy = false;
        if (current()) {
          this.readReport = nextReport;
          if (saved && this.loaded) { this.restoreMember(saved, current); }
        }
      }
    }
  }
  private memberKey(item: MediaItem): string {
    return item.Type + ':' + MediaIdentity.key(item.Id);
  }

  private memberCells(): string[] {
    // Mirror the grid, including one non-selectable heading for each populated group.
    const cells: string[] = [];
    for (const type of this.categories) {
      let heading = true;
      for (const item of this.items) {
        if (item.Type !== type) { continue; }
        if (heading) { cells.push(''); heading = false; }
        cells.push(this.memberKey(item));
      }
    }
    return cells;
  }

  private rememberMember(item: MediaItem): MemberReturn | undefined {
    const owns = this.ownsList;
    if (!owns?.()) { return undefined; }
    const cells = this.memberCells();
    const index = cells.indexOf(this.memberKey(item));
    const state = AppService.experience?.snapshot();
    const sort = state?.librarySort;
    const descending = state?.libraryDescending;
    const current = (): boolean => {
      if (!owns()) { return false; }
      const latest = AppService.experience?.snapshot();
      return !latest?.offline && latest?.librarySort === sort && latest?.libraryDescending === descending;
    };
    const saved: MemberReturn = { cells, index, current, width: this.viewportWidth,
      height: this.viewportHeight, scale: this.fontScale };
    try {
      const rect = this.scroller.getItemRect(index);
      if (rect.height > 0 && Number.isFinite(rect.y)) { saved.offset = -rect.y; }
    } catch (_) {
      // A detached grid has no usable coordinates.
    }
    return saved;
  }

  private memberScrollStart(visit: number): () => void {
    return (): void => {
      if (visit !== this.readVisit || !this.visible) { return; }
      this.scrolledVisit = visit;
      this.stopRestore?.();
    };
  }

  private restoreMember(saved: MemberReturn, current: () => boolean): void {
    if (this.scrolledVisit === this.readVisit || !this.items.length || !saved.current()) { return; }
    const observer = this.getUIContext().getUIObserver();
    const restore = (): void => {
      if (this.stopRestore !== stop) { return; }
      stop();
      if (!current() || !saved.current()) { return; }
      const cells = this.memberCells();
      let index = cells.indexOf(saved.cells[saved.index]);
      if (index < 0) {
        // Deletion may also remove a heading. Prefer the next surviving card, then the preceding one.
        const surviving = new Set<string>(cells);
        surviving.delete('');
        for (let i = saved.index + 1; i < saved.cells.length && index < 0; i++) {
          if (surviving.has(saved.cells[i])) { index = cells.indexOf(saved.cells[i]); }
        }
        for (let i = saved.index - 1; i >= 0 && index < 0; i--) {
          if (surviving.has(saved.cells[i])) { index = cells.indexOf(saved.cells[i]); }
        }
      }
      if (index < 0) { return; }
      if (saved.offset !== undefined && saved.width === this.viewportWidth &&
        saved.height === this.viewportHeight && saved.scale === this.fontScale) {
        this.scroller.scrollToIndex(index, false, ScrollAlign.START, { extraOffset: LengthMetrics.vp(saved.offset) });
      } else {
        this.scroller.scrollToIndex(index, false, ScrollAlign.START);
      }
    };
    const stop = (): void => {
      this.stopRestore = undefined;
      observer.off('didLayout', restore);
    };
    this.stopRestore = stop;
    observer.on('didLayout', restore);
  }

  private open(item: MediaItem): void {
    if (!this.owner || !this.canRecover(this.revision, this.owner) || this.busy || this.authorizationFailed ||
      this.readReport || !this.items.includes(item)) { return; }
    this.stopRestore?.();
    const saved = this.rememberMember(item);
    this.memberReturn = saved;
    router.pushUrl({ url: AppRoutes.detail, params: { item: item } })?.catch(() => {
      if (this.memberReturn === saved) { this.memberReturn = undefined; }
    });
  }
  private label(type: string): Resource { return type === 'Movie' ? $r('app.string.media_movie') : type === 'Series' ? $r('app.string.media_series') : $r('app.string.media_episode'); }
  @Builder
  private readFailurePanel() {
    Scroll() {
      Column({ space: 16 }) {
        if (this.busy) { BrandState({ label: $r('app.string.loading'), loading: true }) }
        Text(this.message).fontColor(this.palette.danger).fontSize(14).width('100%')
        if (this.readReport && !this.busy) {
          ForEach([this.readReport], (report: ReadErrorReport) => {
            ReadErrorActions({ viewportWidth: this.viewportWidth, viewportHeight: this.viewportHeight,
              report: report, current: this.readFailureAccess(), retry: () => { this.load(); } })
          }, () => String(this.revision) + '-' + String(this.readVisit))
        } else if (this.authorizationFailed) {
          BrandButton({ label: $r('app.string.retry'), icon: $r('app.media.menu_sync'), available: !this.busy, onSelect: this.retryAuthorization() })
        }
      }.width('100%').padding(20)
    }.width('100%').layoutWeight(1)
  }
  build() {
    Column({ space: 12 }) {
      if (this.locked) { PinGate() }
      else if (this.authorizationFailed || this.readReport) {
        BrandHeader({ label: this.item.Name, refreshable: true, available: !this.busy, onRefresh: () => this.load(), onBack: () => router.back() })
        this.readFailurePanel()
      }
      else {
        BrandHeader({ label: this.item.Name, refreshable: true, available: !this.busy, onRefresh: () => this.load(), onBack: () => router.back() })
        Grid(this.scroller) {
          if (this.busy || this.message) {
            GridItem() {
              Column({ space: 12 }) {
                if (this.busy) { BrandState({ label: $r('app.string.loading'), loading: true }) }
                if (this.message) { Text(this.message).fontColor(this.palette.danger).fontSize(14).width('100%') }
              }.width('100%')
            }.columnStart(0).columnEnd(UiLayout.columns(this.viewportWidth, this.fontScale).split(' ').length - 1)
          }
          ForEach(this.categories, (type: string) => {
            if (this.items.some((value: MediaItem) => value.Type === type)) {
              GridItem() { BrandHeading({ label: this.label(type), icon: $r('app.media.nav_library_active') }) }
                .columnStart(0).columnEnd(UiLayout.columns(this.viewportWidth, this.fontScale).split(' ').length - 1)
              LazyForEach(this.memberSource(type), (item: MediaItem) => {
                GridItem() { MediaCard({ item: item, onSelect: () => this.open(item) }) }
              }, (item: MediaItem) => `${item.Id}|${JSON.stringify(item)}`)
            }
          }, (type: string) => type)
          if (this.loaded && !this.items.length) {
            GridItem() { BrandState({ label: $r('app.string.collection_empty'), icon: $r('app.media.nav_library_active') }) }
              .columnStart(0).columnEnd(UiLayout.columns(this.viewportWidth, this.fontScale).split(' ').length - 1)
          }
        }.columnsTemplate(UiLayout.columns(this.viewportWidth, this.fontScale)).columnsGap(12).rowsGap(20).width('100%').layoutWeight(1)
          .onScrollStart(this.memberScrollStart(this.readVisit))
      }
    }.padding(16).width('100%').height('100%').backgroundColor((this.amoled ? this.palette.amoledBackground : this.palette.background))
      .onAreaChange((_old: Area, area: Area) => { this.viewportWidth = Number.parseFloat(String(area.width)); this.viewportHeight = Number.parseFloat(String(area.height)); })
  }
}
