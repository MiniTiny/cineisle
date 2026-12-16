import { ReadErrorActions } from '../components/ReadErrorActions';
import { ReadArea, ReadErrorReport } from '../utils/ReadErrorReport';
import { ReadFailure } from '../utils/Failures';
import { AppRoutes } from '../utils/Navigation';
import { UiPalette } from '../utils/UiPalette';
import router from '@ohos.router';
import { AppService } from '../service/AppService';
import { AppLock } from '../service/AppLock';
import { JellyfinClient } from '../service/JellyfinClient';
import { MediaItem } from '../model/Models';
import { applyPending, authorizationFailure } from '../utils/Experience';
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
@Entry
@Component
struct Collection {
  @StorageLink('cineIslePalette') palette: UiPalette = new UiPalette();
  @StorageLink('cineIsleAmoled') amoled: boolean = false;
  @StorageLink('cineIsleLocked') locked: boolean = true;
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
  private alive: boolean = false;
  private visible: boolean = true;
  private revision: number = 0;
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
    this.item = route.item; this.owner = AppService.client; this.alive = true; this.visible = true; this.load();
  }
  onPageShow(): void { this.visible = true; if (this.owner !== AppService.client) { this.items = []; this.alive = false; router.back(); } }
  onPageHide(): void { ++this.readVisit; this.visible = false; }
  aboutToDisappear(): void { this.visible = false; this.alive = false; ++this.revision; this.items = []; }
  private canRecover(revision: number, client: JellyfinClient): boolean {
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

  private async load(): Promise<void> {
    const client = this.owner; const revision = ++this.revision;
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
      const values = await AppService.allItems([{ key: 'ParentId', value: this.item.Id }, { key: 'Recursive', value: 'false' },
        { key: 'IncludeItemTypes', value: 'Movie,Series,Episode' }, { key: 'SortBy', value: state?.librarySort ?? 'SortName' },
        { key: 'SortOrder', value: state?.libraryDescending ? 'Descending' : 'Ascending' }], () => {
        if (!this.alive || revision !== this.revision || client !== AppService.client) { throw new Error('collection_cancelled'); }
      });
      if (!this.alive || revision !== this.revision || client !== AppService.client) { return; }
      if (values.some((value: MediaItem) => !this.categories.includes(value.Type))) { throw new Error('api_response_invalid'); }
      this.items = applyPending(values, AppService.experience?.snapshot().pending ?? [], AppService.experience?.snapshot().positions ?? []);
      this.loaded = true;
      this.authorizationFailed = false;
      this.message = '';
    } catch (e) {
      if (this.alive && revision === this.revision && client === AppService.client) {
        this.items = []; this.message = errorText(e as Error);
        if (requested && client && !this.authorizationFailed && !authorizationFailure(e as Error) &&
          (e as Error).message !== 'collection_cancelled') {
          nextReport = new ReadErrorReport(new ReadFailure(e as Error), ReadArea.Collection);
        }
        if (authorizationFailure(e as Error)) {
          this.authorizationFailed = true;
          if (client && (e as Error).message === 'login_expired') { this.reauthenticate(revision, client); }
        }
      }
    } finally { if (this.alive && revision === this.revision) { this.readReport = nextReport; this.busy = false; } }
  }
  private open(item: MediaItem): void { if (!this.authorizationFailed && !this.readReport) { router.pushUrl({ url: AppRoutes.detail, params: { item: item } }); } }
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
                GridItem() { MediaCard({ item: item, onSelect: (selected: MediaItem) => this.open(selected) }) }
              }, (item: MediaItem) => `${item.Id}|${JSON.stringify(item)}`)
            }
          }, (type: string) => type)
          if (this.loaded && !this.items.length) {
            GridItem() { BrandState({ label: $r('app.string.collection_empty'), icon: $r('app.media.nav_library_active') }) }
              .columnStart(0).columnEnd(UiLayout.columns(this.viewportWidth, this.fontScale).split(' ').length - 1)
          }
        }.columnsTemplate(UiLayout.columns(this.viewportWidth, this.fontScale)).columnsGap(12).rowsGap(20).width('100%').layoutWeight(1)
      }
    }.padding(16).width('100%').height('100%').backgroundColor((this.amoled ? this.palette.amoledBackground : this.palette.background))
      .onAreaChange((_old: Area, area: Area) => { this.viewportWidth = Number.parseFloat(String(area.width)); this.viewportHeight = Number.parseFloat(String(area.height)); })
  }
}
