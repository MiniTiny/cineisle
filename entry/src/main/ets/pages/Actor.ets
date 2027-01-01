import { ReadErrorActions } from '../components/ReadErrorActions';
import { ReadArea, ReadErrorReport } from '../utils/ReadErrorReport';
import { MediaIdentity } from '../utils/MediaIdentity';
import { CatalogPeople } from '../utils/CatalogPeople';
import { LengthMetrics } from '@ohos.arkui.node';
import { AppRoutes, MainTab, ActorBookmark, DetailNavigation, PersonalReturn, detailNavigation, CastStep, CastRoute } from '../utils/Navigation';
import { captureSessionIdentity } from '../utils/Accounts';
import { MainNavigation } from '../components/MainNavigation';
import { UiPalette } from '../utils/UiPalette';
import { BrandState } from '../components/BrandState';
import { BrandHeader } from '../components/BrandHeader';
import { BrandHeading } from '../components/BrandHeading';
import { BrandButton } from '../components/BrandButton';
import { showBrandDialog } from '../components/CompactDialog';
import { actorTagTitle, actorTagEvidence } from '../utils/ActorTagEvidence';
import { UiLayout } from '../utils/UiLayout';
import { PinGate } from '../components/PinGate';
import router from '@ohos.router';
import { CatalogPersonState, MediaItem, Person } from '../model/Models';
import { ActorProfile, ActorTag, ExperienceState, actorDetailProfile, refreshActorWorkData, projectAccountItems, authorizationFailure, uniqueWorks } from '../utils/Experience';
import { AppService } from '../service/AppService';
import { AppLock } from '../service/AppLock';
import { ClientRead, JellyfinClient } from '../service/JellyfinClient';
import { errorText, text } from '../utils/Strings';
import { ReadFailure, mediaReadConnectionFailure } from '../utils/Failures';
import { NetworkPolicy } from '../utils/NetworkOptions';
import { CachedImage } from '../components/CachedImage';
import { MediaGridDataSource } from '../components/MediaGridDataSource';
import { MediaCard } from '../components/MediaCard';

interface WorkRoute { item: MediaItem; navigation?: DetailNavigation }
@Entry
@Component
struct Actor {
  @StorageLink('cineIslePalette') palette: UiPalette = new UiPalette();
  @StorageLink('cineIsleAmoled') amoled: boolean = false;
  @StorageLink('cineIsleLandscape') landscape: boolean = false;
  @StorageLink('cineIsleFontScale') fontScale: number = 1;
  @State viewportWidth: number = 360;
  @State viewportHeight: number = 800;
  @StorageLink('cineIsleLocked') @Watch('lockChanged') locked: boolean = true;
  @State person: Person = { Id: '', Name: '' };
  @State overview: string = '';
  @State overviewExpanded: boolean = false;
  @State works: MediaItem[] = [];
  @State followed: boolean = false;
  @State profile: ActorProfile | undefined = undefined;
  @State unwatched: boolean = false;
  @State tag: string = '';
  @State busy: boolean = false;
  @State biographyLoading: boolean = false;
  @State authorizationFailed: boolean = false;
  @State readFailed: boolean = false;
  @State private cacheNotice: boolean = false;
  @State message: string = '';
  @State private readReport: ReadErrorReport | undefined = undefined;
  @State private readVisit: number = 0;
  @State acknowledgementMessage: string = '';
  // Callback ownership must refresh even when returning with unchanged works and follow state.
  @State revision: number = 0;
  @State visible: boolean = false;
  @State detailLoaded: boolean = false;
  @State private worksReady: boolean = false;
  @State private resumePending: boolean = false;
  private usingCachedWorks: boolean = false;
  private peopleSource: CatalogPersonState | undefined = undefined;
  private peopleIndex: CatalogPeople | undefined = undefined;
  private actionRevision: number = 0;
  private tagEvidenceRevision: number = 0;
  private cancelReads?: () => void;
  private client: JellyfinClient | undefined = undefined;
  private stopRemovals: (() => void) | undefined = undefined;
  private creditSource: MediaGridDataSource = new MediaGridDataSource();
  @State private creditCount: number = 0;
  private movieCount: number = 0;
  private creditScroller: Scroller = new Scroller();
  private firstCredit: number = 0;
  private returnCredit: string = '';
  private stopRestore: (() => void) | undefined = undefined;
  private removedWorks: Set<string> = new Set<string>();
  @State private navigation: DetailNavigation | undefined = undefined;
  @State private offlineTab: boolean = false;
  private leaving: boolean = false;
  private pendingPosition?: ActorBookmark;
  private workParent?: ActorBookmark;
  private ownsTab?: () => boolean;
  aboutToAppear(): void {
    const route = router.getParams() as CastRoute; if (!route?.personId) { router.back(); return; }
    this.person = { Id: route.personId, Name: route.personName ?? '' };
    const client = AppService.client;
    this.client = client;
    const navigation = detailNavigation(route.navigation);
    const depth = navigation?.castDepth;
    const cast = depth === undefined ? undefined : navigation?.cast?.[depth];
    if (client && navigation && (depth === undefined ? navigation.origin === MainTab.Actors :
      cast && MediaIdentity.same(cast.id, route.personId))) {
      const store = AppService.experience;
      const matches = captureSessionIdentity(client.session, true);
      this.ownsTab = () => this.client === client && client === AppService.client &&
        store === AppService.experience && matches(client.session);
      this.navigation = navigation;
      this.pendingPosition = cast ? cast.position : navigation.actor;
      this.unwatched = this.pendingPosition?.unwatched ?? false;
      this.tag = this.pendingPosition?.tag ?? '';
    }
    this.refresh();
  }
  onPageShow(): void {
    this.visible = true;
    this.leaving = false;
    if (this.navigation) { this.offlineTab = AppService.experience?.snapshot().offline ?? false; }
    if (this.client && this.client !== AppService.client) { this.release(); router.back(); return; }
    if (this.client && !this.stopRemovals) {
      // Keep listening while a work's detail page is on top of this actor.
      this.stopRemovals = AppService.observeMediaRemovals((id: string) => this.removeWork(id));
    }
    if (this.resumePending) { this.resumeRefresh(); return; }
    if (!this.busy && !this.unavailable()) {
      const state = AppService.experience?.snapshot();
      if (!this.usingCachedWorks && NetworkPolicy.cacheAllowed(state?.offline ?? false)) {
        this.works = refreshActorWorkData(this.works, AppService.snapshot.items);
      }
      this.describe(state); this.acknowledgeWorks();
      this.resumePosition();
    }
  }
  onPageHide(): void {
    this.stopRestore?.();
    this.pendingPosition = this.workParent;
    this.workParent = undefined;
    this.returnCredit = '';
    if (!this.pendingPosition && this.firstCredit > 0 && this.firstCredit <= this.creditCount && this.canAct()) {
      this.returnCredit = this.creditSource.getData(this.firstCredit - 1).Id;
    }
    this.firstCredit = 0;
    ++this.readVisit;
    this.visible = false;
    ++this.tagEvidenceRevision;
    this.invalidateReads();
    // Re-read a completed visit on return, leaving denied and failed requests for manual recovery.
    const completed = this.worksReady && !this.readReport;
    if ((this.busy || this.biographyLoading || completed) && !this.authorizationFailed && !this.readFailed) {
      this.resumePending = true;
    }
    this.busy = false;
    this.biographyLoading = false;
  }
  aboutToDisappear(): void { this.release(); }

  private release(): void {
    this.visible = false;
    this.stopRemovals?.();
    this.stopRemovals = undefined;
    this.removedWorks.clear();
    this.ownsTab = undefined;
    this.client = undefined;
    this.clear();
  }

  private removeWork(id: string): void {
    if (!this.client || this.client !== AppService.client) { return; }
    const listed = this.works.some((item: MediaItem) => MediaIdentity.same(item.Id, id));
    if (!listed && !this.busy && !this.resumePending) { return; }
    if (this.busy || !this.visible || this.usingCachedWorks || this.resumePending) {
      this.removedWorks.add(MediaIdentity.key(id));
    }
    if (listed) {
      ++this.tagEvidenceRevision;
      this.works = this.works.filter((item: MediaItem) => !MediaIdentity.same(item.Id, id));
      this.describe();
      this.acknowledgeWorks();
    }
  }

  private resumeRefresh(): void {
    if (this.client && this.canRecover(this.revision, this.client)) { this.refresh(); }
  }
  private clearBiography(): void {
    this.overview = ''; this.overviewExpanded = false;
    this.detailLoaded = false;
  }
  private clearContent(): void {
    ++this.actionRevision; ++this.tagEvidenceRevision;
    this.cancelPosition();
    this.returnCredit = '';
    this.firstCredit = 0;
    this.clearBiography();
    this.cacheNotice = false;
    this.worksReady = false; this.usingCachedWorks = false;
    this.peopleSource = undefined; this.peopleIndex = undefined;
    this.works = []; this.profile = undefined;
    this.publishCredits();
    this.acknowledgementMessage = '';
  }
  private clear(): void {
    this.resumePending = false;
    this.readReport = undefined;
    this.invalidateReads();
    this.clearContent(); this.authorizationFailed = false; this.readFailed = false;
    this.biographyLoading = false; this.busy = false;
  }
  private hasIndexedProfile(): boolean {
    // An incomplete catalog can identify a person before any works are available.
    return this.profile !== undefined && this.peopleSource !== undefined && this.peopleSource === AppService.snapshot.personCache;
  }
  private hasActorContent(): boolean {
    return this.detailLoaded || this.works.length > 0 || this.hasIndexedProfile();
  }
  private unavailable(): boolean {
    if (this.authorizationFailed || this.readFailed || this.resumePending) { return true; }
    // A route name alone cannot support profile actions while loading or after a failed read.
    return !this.hasActorContent() && (this.busy || this.biographyLoading || !!this.message || this.readReport !== undefined);
  }
  private current(revision: number): boolean { return revision === this.revision && this.client === AppService.client; }
  private canAct(): boolean { return this.visible && !this.unavailable() && !this.locked && this.client !== undefined && AppLock.permit() && this.client === AppService.client; }
  private canRecover(revision: number, client: JellyfinClient): boolean {
    return this.visible && !this.locked && AppLock.permit() && this.current(revision) && this.client === client;
  }
  private retryAction(): () => void {
    const revision = this.revision; const client = this.client; const id = this.person.Id;
    const visit = this.readVisit;
    return () => {
      if (client && visit === this.readVisit && this.canRecover(revision, client) && this.person.Id === id) {
        this.retry();
      }
    };
  }
  private authorizationError(error: Error): void {
    this.clearContent();
    this.authorizationFailed = true; this.readFailed = false;
    this.message = errorText(error);
    const client = this.client; const revision = this.revision;
    if (error.message !== 'login_expired' || !client || !this.canRecover(revision, client)) { return; }
    router.pushUrl({ url: AppRoutes.accounts, params: { expectedServerId: client.session.serverId, reauthenticateUserId: client.session.userId } })
      .catch((failure: Error) => { if (this.canRecover(revision, client)) { this.message = errorText(failure); } });
  }
  private lockChanged(): void {
    // Invalidate controls from before the lock without restarting either in-flight read.
    if (this.locked) {
      this.cancelPosition();
      ++this.readVisit;
      ++this.actionRevision;
      ++this.tagEvidenceRevision;
    } else if (this.resumePending) { this.resumeRefresh(); }
    else { this.acknowledgeWorks(); }
  }
  private ownedAction(action: () => void): () => void {
    const revision = this.revision; const actionRevision = this.actionRevision; const personId = this.person.Id;
    return (): void => {
      if (!this.canAct() || !this.current(revision) || actionRevision !== this.actionRevision ||
        !MediaIdentity.same(personId, this.person.Id)) { return; }
      action();
    };
  }
  private acknowledgeWorks(): void {
    if (!this.worksReady || !this.canAct()) { return; }
    const revision = this.revision; const store = AppService.experience;
    if (!store) { return; }
    try {
      const changed = store.acknowledgeActorWorks(this.person.Id, this.works.map((item: MediaItem) => item.Id),
        () => this.current(revision) && this.canAct() && store === AppService.experience);
      if (!this.current(revision) || !this.canAct()) { return; }
      if (changed || this.acknowledgementMessage) { this.describe(); }
      this.acknowledgementMessage = '';
    } catch (e) { if (this.current(revision) && this.canAct()) { this.acknowledgementMessage = errorText(e as Error); } }
  }
  private feedback(): string { return [this.message, this.acknowledgementMessage].filter((value: string) => !!value).join('\n'); }
  private async retry(): Promise<void> {
    if (!this.visible || this.locked || !this.client || !this.current(this.revision) || !AppLock.permit() ||
      this.busy || this.biographyLoading || (!this.message && !this.acknowledgementMessage)) { return; }
    await this.refresh();
  }
  private refreshPeopleIndex(): void {
    const source = this.usingCachedWorks ? AppService.snapshot.personCache : undefined;
    if (source !== this.peopleSource) { this.peopleSource = source; this.peopleIndex = source === undefined ? undefined : new CatalogPeople(source); }
  }
  private cachedWorks(state?: ExperienceState): MediaItem[] {
    return projectAccountItems(AppService.snapshot.items, state)
      .filter((item: MediaItem) => ['Movie', 'Series'].includes(item.Type) && (this.peopleIndex ?
        this.peopleIndex.hasCredit(item, this.person.Id) : (item.People ?? []).some((person: Person) => MediaIdentity.same(person.Id, this.person.Id))));
  }
  private describe(state: ExperienceState | undefined = AppService.experience?.snapshot()): void {
    this.refreshPeopleIndex();
    this.works = this.usingCachedWorks ? this.cachedWorks(state) : projectAccountItems(this.works, state);
    // Server offsets count all rows. Filter only the published credits, before tags and acknowledgements.
    if (this.removedWorks.size) {
      this.works = this.works.filter((item: MediaItem) => !this.removedWorks.has(MediaIdentity.key(item.Id)));
    }
    this.followed = state?.follows.some((follow) => MediaIdentity.same(follow.id, this.person.Id)) ?? false;
    this.profile = actorDetailProfile(this.person.Id, this.works, state?.follows ?? [], this.peopleIndex);
    if (this.peopleIndex && this.profile && (state?.offline || this.biographyLoading || !this.detailLoaded)) {
      this.person = this.profile.person;
    }
    this.publishCredits();
  }
  private readFailureAccess(): () => boolean {
    const client = this.client;
    const revision = this.revision;
    const visit = this.readVisit;
    const report = this.readReport;
    const id = this.person.Id;
    return () => !!client && !!report && report === this.readReport && visit === this.readVisit &&
      this.canRecover(revision, client) && !this.busy && !this.authorizationFailed && this.person.Id === id && !this.biographyLoading;
  }

  private invalidateReads(): void {
    ++this.revision;
    const cancel = this.cancelReads;
    this.cancelReads = undefined;
    cancel?.();
  }

  private async refresh(): Promise<void> {
    const client = this.client;
    if (!client || client !== AppService.client) { return; }
    this.invalidateReads();
    const revision = this.revision;
    this.resumePending = false;
    this.readReport = undefined;
    this.cacheNotice = false;
    this.busy = true; this.biographyLoading = true; this.acknowledgementMessage = ''; this.worksReady = false;
    // Only denied or invalid reads require both requests to succeed before showing partial content again.
    const recovering = this.authorizationFailed || this.readFailed;
    if (!recovering) { this.message = ''; }
    const state = AppService.experience?.snapshot();
    this.usingCachedWorks = NetworkPolicy.cacheAllowed(state?.offline ?? false);
    this.works = []; this.describe(state);
    // A route label alone cannot establish a cached identity or lift an earlier rejection.
    const localProfile = this.usingCachedWorks && (this.works.length > 0 || this.hasIndexedProfile());
    if (state?.offline && !localProfile) {
      this.clearContent();
      this.message = text('offline_detail_missing');
      this.busy = false; this.biographyLoading = false;
      return;
    }
    if (state?.offline || (!recovering && localProfile && NetworkPolicy.cacheRequired())) {
      this.clearBiography();
      this.cacheNotice = true;
      this.authorizationFailed = false; this.readFailed = false; this.message = ''; this.worksReady = true;
      this.busy = false; this.biographyLoading = false; this.acknowledgeWorks();
      this.resumePosition();
      return;
    }
    // An in-flight response can still report an authorization error after the other read fails.
    let failure: Error | undefined = undefined;
    const rejected = (): boolean => failure !== undefined && !mediaReadConnectionFailure(failure);
    const fail = (error: Error): void => {
      if (!this.current(revision) || (failure && authorizationFailure(failure))) { return; }
      if (authorizationFailure(error)) { failure = error; this.authorizationError(error); return; }
      if (rejected()) { return; }
      failure = error;
      if (rejected()) { this.clearContent(); this.readFailed = true; }
      this.message = errorText(error);
    };
    // Each concurrent request needs its own cancel handle. Keep the other read alive for late authorization errors.
    const current = (): boolean => this.current(revision);
    const biographyRead: ClientRead = { current: current };
    const creditsRead: ClientRead = { current: current };
    const cancel = (): void => {
      biographyRead.cancel?.();
      creditsRead.cancel?.();
    };
    this.cancelReads = cancel;
    const biography = async (): Promise<void> => {
      try {
        const item = await client.detail(this.person.Id, undefined, biographyRead);
        if (this.current(revision) && !rejected()) {
          if (item.Type !== 'Person' || !MediaIdentity.same(item.Id, this.person.Id)) {
            throw new Error('api_response_invalid');
          }
          this.person = { Id: item.Id, Name: item.Name,
            PrimaryImageTag: item.ImageTags ? (item.ImageTags.Primary ?? '') : undefined };
          this.detailLoaded = true;
          const overview = item.Overview ?? '';
          if (this.overview !== overview) { this.overviewExpanded = false; }
          this.overview = overview;
        }
      } catch (e) {
        if (this.current(revision)) { this.clearBiography(); }
        fail(e as Error);
      } finally { if (this.current(revision)) { this.biographyLoading = false; } }
    };
    const credits = async (): Promise<void> => {
      const canLoadWorks = (): boolean => this.current(revision) && !rejected();
      try {
        if (!this.works.length) {
          const works = await AppService.allItems([
            { key: 'PersonIds', value: this.person.Id }, { key: 'IncludeItemTypes', value: 'Movie,Series' }
          ], undefined, canLoadWorks, false, creditsRead);
          if (!canLoadWorks()) { return; }
          // An empty remote result does not invalidate an indexed person. Nonempty pages own their credits.
          this.usingCachedWorks = this.usingCachedWorks && works.length === 0 && this.profile !== undefined;
          this.works = works;
          this.describe();
        }
        if (canLoadWorks()) {
          if (!this.usingCachedWorks) { this.removedWorks.clear(); }
          this.worksReady = true;
          if (!this.creditCount) { this.returnCredit = ''; }
          this.acknowledgeWorks();
        }
      } catch (e) { fail(e as Error); }
      finally { if (this.current(revision)) { this.busy = false; } }
    };
    try {
      await Promise.all([biography(), credits()]);
    } finally {
      if (this.cancelReads === cancel) { this.cancelReads = undefined; }
    }
    if (!this.current(revision)) { return; }
    if (failure) {
      this.cancelPosition();
      if (!this.authorizationFailed && !authorizationFailure(failure)) {
        this.readReport = new ReadErrorReport(new ReadFailure(failure), ReadArea.Actor);
      }
      if (recovering && !rejected()) { this.clearContent(); }
      else if (!rejected() && this.usingCachedWorks) {
        if (this.peopleSource !== AppService.snapshot.personCache) { this.describe(); }
        this.cacheNotice = this.works.length > 0 || (!this.detailLoaded && this.hasIndexedProfile());
      }
      return;
    }
    this.authorizationFailed = false; this.readFailed = false; this.message = '';
    if (recovering) { this.acknowledgeWorks(); }
    this.resumePosition();
  }
  private follow(): void {
    if (!this.canAct()) { return; }
    const store = AppService.experience; const revision = this.revision; const actionRevision = this.actionRevision;
    const personId = this.person.Id; const workIds = this.works.map((item: MediaItem) => item.Id);
    const allowed = (): boolean => this.current(revision) && actionRevision === this.actionRevision && this.canAct() && store === AppService.experience;
    try {
      store?.update((next: ExperienceState) => {
        if (next.follows.some((f) => MediaIdentity.same(f.id, personId))) { next.follows = next.follows.filter((f) => !MediaIdentity.same(f.id, personId)); }
        else { next.follows.push({ id: personId, acknowledged: workIds }); }
      }, allowed);
      if (allowed()) { this.describe(); }
    } catch (e) { if (allowed()) { this.message = errorText(e as Error); } }
  }
  private bookmark(): ActorBookmark {
    const index = this.firstCredit;
    const first = index > 0 && index <= this.creditCount ? this.creditSource.getData(index - 1).Id : '';
    let offset: number | undefined = undefined;
    try {
      const rect = this.creditScroller.getItemRect(index);
      if (rect.height > 0 && Number.isFinite(rect.y)) { offset = -rect.y; }
    } catch (_) { /* A detached list can still restore by identity. */ }
    return { tag: this.tag, unwatched: this.unwatched, expanded: this.overviewExpanded, firstId: first, offset: offset };
  }

  private creditNavigation(route: DetailNavigation, position: ActorBookmark, restoring: boolean): DetailNavigation {
    const depth = route.castDepth;
    const step = depth === undefined ? undefined : route.cast?.[depth];
    let path = restoring ? route.cast : undefined;
    if (depth !== undefined && step && !restoring) {
      const current: CastStep = { parent: step.parent, id: step.id, type: step.type,
        series: step.series, offset: step.offset, position: position };
      path = (route.cast ?? []).slice(0, depth).concat([current]);
    }
    return { origin: route.origin, visit: route.visit, collection: route.collection, steps: route.steps,
      actor: step ? route.actor : position, cast: path, castDepth: depth === undefined ? undefined : depth + 1,
      offset: restoring ? route.offset : undefined, series: restoring ? route.series : undefined };
  }

  private tabAction(): (target: number) => void {
    const route = this.navigation;
    const visit = this.readVisit;
    return (target: number): void => {
      if (!route || this.navigation !== route || !this.ownsTab?.() || visit !== this.readVisit ||
        this.leaving || !this.visible || this.locked || !AppLock.permit() ||
        (target === MainTab.Discover && AppService.experience?.snapshot().offline)) { return; }
      const saved = this.creditNavigation(route, this.pendingPosition ?? this.bookmark(), !!this.pendingPosition?.workId);
      const result: PersonalReturn = { visit: route.visit, target: target, actor: saved.actor, cast: saved.cast,
        collection: saved.collection, steps: saved.steps, series: saved.series, offset: saved.offset };
      this.leaving = true;
      try {
        if (route.castDepth !== undefined && target === route.origin) { router.back(); }
        else { router.back({ url: AppRoutes.index, params: result }); }
      }
      catch (e) { this.leaving = false; this.message = errorText(e as Error); }
    };
  }

  private cancelPosition(): void {
    this.pendingPosition = undefined;
    this.workParent = undefined;
    this.stopRestore?.();
  }

  private resumePosition(): void {
    const saved = this.pendingPosition;
    if (!saved || !this.visible || this.busy || this.biographyLoading || !this.worksReady || this.leaving) { return; }
    this.pendingPosition = undefined;
    if (!this.ownsTab?.() || !this.canAct() || this.readReport ||
      this.tag !== saved.tag || this.unwatched !== saved.unwatched) { return; }
    this.overviewExpanded = saved.expanded && !!this.overview.trim();
    if (saved.workId && (!this.tag || this.selectedTag())) {
      const work = this.shown().find((item: MediaItem) =>
        item.Type === saved.workType && MediaIdentity.same(item.Id, saved.workId));
      if (work) {
        this.openWork(work, saved);
        return;
      }
    }
    this.restoreBookmark(saved);
  }

  private restoreBookmark(saved: ActorBookmark): void {
    if (!saved.firstId) {
      if (saved.offset) { this.restoreCredit(0, '', saved.offset); }
      return;
    }
    for (let i = 0; i < this.creditCount; ++i) {
      const id = this.creditSource.getData(i).Id;
      if (MediaIdentity.same(id, saved.firstId)) { this.restoreCredit(i + 1, id, saved.offset); return; }
    }
  }

  private returnToWork(route: DetailNavigation, work: MediaItem): boolean {
    if (route.castDepth === undefined) { return false; }
    const stack = this.getUIContext().getRouter();
    for (let index = stack.getState().index - 1; index > 0; --index) {
      const state = stack.getStateByIndex(index);
      const params = state?.params as WorkRoute;
      if (state?.index !== index || params?.navigation?.visit !== route.visit ||
        params.navigation.origin !== route.origin) { break; }
      if (params.item?.Type === work.Type && MediaIdentity.same(params.item.Id, work.Id)) {
        this.leaving = true;
        stack.back(index);
        return true;
      }
    }
    return false;
  }

  private async openWork(item: MediaItem, saved?: ActorBookmark): Promise<void> {
    if (!this.canAct() || this.leaving) { return; }
    const current = this.shown().find((value: MediaItem) => MediaIdentity.same(value.Id, item.Id) && value.Type === item.Type);
    if (!current) { return; }
    const revision = this.revision;
    const visit = this.readVisit;
    const route = this.navigation;
    if (route && !this.ownsTab?.()) { return; }
    try {
      if (route) {
        if (!saved && this.returnToWork(route, current)) { return; }
        const parent = saved ?? this.bookmark();
        this.workParent = { tag: parent.tag, unwatched: parent.unwatched, expanded: parent.expanded,
          firstId: parent.firstId, offset: parent.offset };
        const actor: ActorBookmark = { tag: parent.tag, unwatched: parent.unwatched, expanded: parent.expanded,
          firstId: parent.firstId, offset: parent.offset, workId: current.Id, workType: current.Type };
        const navigation = this.creditNavigation(route, actor, saved !== undefined);
        this.leaving = true;
        await router.pushUrl({ url: AppRoutes.detail, params: { item: current, navigation: navigation } });
      } else {
        await router.pushUrl({ url: AppRoutes.detail, params: { item: current } });
      }
    } catch (e) {
      if (this.current(revision) && visit === this.readVisit && this.canAct()) {
        this.leaving = false;
        this.workParent = undefined;
        this.message = errorText(e as Error);
        if (saved) { this.restoreBookmark(saved); }
      }
    }
  }
  private selectedTag(): ActorTag | undefined {
    return this.profile?.tags.find((tag: ActorTag) => tag.key === this.tag);
  }
  private matchingWorks(): MediaItem[] {
    // Retain the selection across catalog refreshes, but only filter on current evidence.
    const tag = this.selectedTag();
    const ids = tag ? new Set(tag.works.map((item: MediaItem) => MediaIdentity.key(item.Id))) : undefined;
    return uniqueWorks(this.works).filter((item: MediaItem) =>
      (item.Type === 'Movie' || item.Type === 'Series') && (!this.unwatched || !item.UserData?.Played) &&
      (!ids || ids.has(MediaIdentity.key(item.Id))));
  }
  private shown(): MediaItem[] {
    // A tie keeps the repository order, including across page boundaries.
    return this.matchingWorks().sort((a: MediaItem, b: MediaItem) =>
      Number(!!a.UserData?.Played) - Number(!!b.UserData?.Played) ||
      (b.UserData?.PlaybackPositionTicks ?? 0) - (a.UserData?.PlaybackPositionTicks ?? 0));
  }
  private publishCredits(): void {
    const items = this.shown();
    const movies = items.filter((item: MediaItem) => item.Type === 'Movie');
    const rows = movies.concat(items.filter((item: MediaItem) => item.Type === 'Series'));
    this.movieCount = movies.length;
    this.creditCount = rows.length;
    this.creditSource.replace(rows);
    if (this.returnCredit && this.visible && (rows.length || !this.busy)) {
      const index = rows.findIndex((item: MediaItem) => MediaIdentity.same(item.Id, this.returnCredit));
      this.returnCredit = '';
      if (index >= 0) { this.restoreCredit(index + 1, rows[index].Id); }
    }
  }
  private restoreCredit(index: number, id: string, offset?: number): void {
    // A fresh online read can remount the list with just the profile before the credits arrive.
    const observer = this.getUIContext().getUIObserver();
    const revision = this.revision;
    const restore = (): void => {
      if (this.stopRestore !== stop) { return; }
      stop();
      if (!this.current(revision) || !this.canAct() || this.leaving || (this.navigation && !this.ownsTab?.()) ||
        index > this.creditCount || (index > 0 && !MediaIdentity.same(this.creditSource.getData(index - 1).Id, id))) { return; }
      if (offset !== undefined) {
        this.creditScroller.scrollToIndex(index, false, ScrollAlign.START, { extraOffset: LengthMetrics.vp(offset) });
      } else { this.creditScroller.scrollToIndex(index, false, ScrollAlign.START); }
    };
    const stop = (): void => {
      this.stopRestore = undefined;
      observer.off('didLayout', restore);
    };
    this.stopRestore?.();
    this.stopRestore = stop;
    observer.on('didLayout', restore);
  }
  private currentTagLabel(): string {
    const tag = this.selectedTag();
    return tag ? this.tagName(tag) : text('all_tags');
  }
  private tagName(tag: ActorTag): string { return actorTagTitle(tag); }
  private clearTag(): void {
    if (!this.visible || this.unavailable() || this.locked || !this.client || !this.current(this.revision)) { return; }
    this.cancelPosition();
    ++this.tagEvidenceRevision; this.tag = '';
    this.publishCredits();
  }
  private explainTag(selected: ActorTag): void {
    const profile = this.profile;
    const tag = profile?.tags.find((t: ActorTag) => t.key === selected.key);
    if (!profile || !tag || !this.visible || this.unavailable() || this.locked || !this.client || !this.current(this.revision)) { return; }
    const revision = this.revision; const evidenceRevision = ++this.tagEvidenceRevision;
    const works = this.works;
    showBrandDialog(() => this.getUIContext(), {
      width: UiLayout.compactDialog(this.viewportHeight) ? UiLayout.dialogWidth(this.viewportWidth) : undefined,
      height: UiLayout.compactDialog(this.viewportHeight) ? UiLayout.dialogHeightPercent() : undefined,
      backgroundColor: this.amoled ? this.palette.amoledBackground : this.palette.raised,
      backgroundBlurStyle: BlurStyle.NONE, cornerRadius: 20,
      title: actorTagTitle(tag), message: actorTagEvidence(profile, tag),
      buttons: [
        { value: $r('app.string.cancel'), fontColor: this.palette.muted, action: () => {} },
        { value: $r('app.string.actor_filter_tag'), fontColor: this.palette.accent, action: () => {
          if (!this.visible || this.locked || !this.current(revision) || evidenceRevision !== this.tagEvidenceRevision ||
            profile !== this.profile || works !== this.works) { return; }
          this.cancelPosition();
          this.tag = tag.key;
          this.publishCredits();
        } }
      ]
    }, this.viewportWidth, this.viewportHeight);
  }
  private role(item: MediaItem): string {
    if (this.usingCachedWorks && this.peopleIndex) {
      return this.peopleIndex.creditsFor(item).find((credit) => MediaIdentity.same(credit.personId, this.person.Id))?.role?.trim() ?? '';
    }
    const roles = (item.People ?? []).filter((p: Person) => p.Type === 'Actor' && MediaIdentity.same(p.Id, this.person.Id))
      .map((p: Person) => p.Role?.trim() ?? '').filter((role: string) => role.length > 0);
    return Array.from(new Set(roles)).join('、');
  }
  private showRoles(): void {
    const profile = this.profile;
    if (!profile || !MediaIdentity.same(profile.person.Id, this.person.Id)) { return; }
    // The role list belongs to the whole profile, independent of the visible credit filters.
    const lines: string[] = [];
    profile.works.forEach((work: MediaItem) => {
      const role = this.role(work);
      if (role) { lines.push(work.Name + ' — ' + role); }
    });
    showBrandDialog(() => this.getUIContext(), {
      backgroundColor: this.amoled ? this.palette.amoledBackground : this.palette.raised,
      backgroundBlurStyle: BlurStyle.NONE, cornerRadius: 20,
      title: $r('app.string.actor_roles'),
      message: lines.length ? text('actor_roles_source') + '\n\n' + lines.join('\n') : text('actor_roles_empty'),
      confirm: { value: $r('app.string.ok'), fontColor: this.palette.accent, action: () => {} }
    }, this.viewportWidth, this.viewportHeight);
  }
  @Builder
  private biographyPanel() {
    if (this.overviewExpanded) {
      Text(this.overview).fontColor(this.palette.foreground).fontSize(14).width('100%')
    } else {
      Stack({ alignContent: Alignment.TopStart }) {
        Text(this.overview).fontColor(this.palette.foreground).fontSize(14).width('100%').maxLines(4)
        Column().width('100%').height('100%').hitTestBehavior(HitTestMode.None)
          .linearGradient({ angle: 180, colors: [[Color.Transparent, 0.65], [this.amoled ? this.palette.amoledBackground : this.palette.raised, 1]] })
      }.width('100%').height(72 * this.fontScale).clip(true)
    }
    BrandButton({ label: this.overviewExpanded ? $r('app.string.actor_overview_collapse') : $r('app.string.actor_overview_expand'),
      icon: $r('app.media.nav_more_active'), compact: true, onSelect: this.ownedAction(() => {
        if (this.overview.trim()) { this.cancelPosition(); this.overviewExpanded = !this.overviewExpanded; }
      }) })
  }
  private hasPortrait(): boolean {
    if (!this.visible || !this.client || this.client !== AppService.client || !this.person.Id) { return false; }
    return this.detailLoaded || (this.profile !== undefined && MediaIdentity.same(this.profile.person.Id, this.person.Id));
  }
  private portraitPerson(): Person {
    const actor = this.profile?.person;
    // A failed biography can still leave a confirmed portrait for the same person.
    const preferDetail = this.detailLoaded || (this.readReport !== undefined && this.person.PrimaryImageTag !== undefined);
    if (actor && MediaIdentity.same(actor.Id, this.person.Id) &&
      (!preferDetail || (this.person.PrimaryImageTag === undefined && actor.PrimaryImageTag !== undefined))) {
      return actor;
    }
    return this.person;
  }
  @Builder
  private portraitImage(wide: boolean) {
    Column() {
      CachedImage({ imageId: this.portraitPerson().Id, tag: this.portraitPerson().PrimaryImageTag ?? '',
        label: this.person.Name, artworkDescription: text('artwork_portrait'),
        placeholder: $r('app.media.nav_user_active'), reuseOfflineThumbnail: true })
        .width('100%').height('100%')
    }.width(wide ? 176 : 220).constraintSize({ maxWidth: '100%' })
      .aspectRatio(wide ? 176 / 274 : 220 / 345).flexShrink(0)
      .alignSelf(wide ? ItemAlign.Start : ItemAlign.Center)
  }
  @Builder
  private profileActions() {
    BrandHeading({ label: $r('app.string.actor_profile'), icon: $r('app.media.nav_user_active') })
    ForEach([this.revision], (_revision: number) => {
      BrandButton({ label: this.followed ? $r('app.string.unfollow') : $r('app.string.follow'), icon: this.followed ? $r('app.media.detail_heart_filled') : $r('app.media.detail_heart'), primary: this.followed, onSelect: this.ownedAction(() => this.follow()) })
      if (this.profile) {
        BrandButton({ label: $r('app.string.actor_roles'), icon: $r('app.media.detail_film'), compact: true,
          onSelect: this.ownedAction(() => this.showRoles()) })
      }
      if (this.biographyLoading) {
        BrandState({ label: this.works.length ? $r('app.string.biography_loading') : $r('app.string.loading'), loading: true })
      }
      if (this.overview.trim()) { this.biographyPanel() }
    }, (revision: number) => revision.toString())
  }
  @Builder
  private tagFilters() {
    BrandHeading({ label: $r('app.string.actor_tags'), icon: $r('app.media.nav_star_active') })
    if (this.profile?.tags.length) {
      Text($r('app.string.actor_tag_summary')).fontColor(this.palette.muted).fontSize(14).width('100%')
      ForEach(this.profile.tags, (evidence: ActorTag) => {
        BrandButton({ label: this.tagName(evidence), icon: $r('app.media.nav_star_active'), compact: true,
          primary: this.tag === evidence.key, onSelect: () => this.explainTag(evidence) })
      }, (evidence: ActorTag) => JSON.stringify([evidence.key, evidence.title]))
      Text($r('app.string.actor_tag_boundary')).fontColor(this.palette.muted).fontSize(12).width('100%')
    } else if (this.worksReady) {
      Text($r('app.string.actor_insufficient')).fontColor(this.palette.muted).fontSize(14).width('100%')
    }
    if (this.selectedTag()) {
      Text(this.currentTagLabel()).fontColor(this.palette.accent).fontSize(14).width('100%')
      Text(text('tag_evidence', this.selectedTag()?.works.length ?? 0, this.creditCount))
        .fontColor(this.palette.muted).fontSize(14).width('100%')
    }
    // A saved filter can outlive its evidence while the catalog is refreshed.
    if (this.tag) {
      BrandButton({ label: $r('app.string.all_tags'), icon: $r('app.media.menu_cancel'), onSelect: () => this.clearTag() })
    }
  }
  @Builder
  private filtersPanel() {
    Column({ space: 12 }) {
      if (this.cacheNotice) {
        ForEach([this.revision], (_revision: number) => {
          BrandState({ label: $r('app.string.offline_cache'),
            onDismiss: this.ownedAction(() => { this.cacheNotice = false; }) })
        }, (revision: number) => String(revision) + '-' + String(this.readVisit))
      }
      if (this.hasPortrait() && this.viewportWidth >= 600) {
        Row({ space: 16 }) {
          this.portraitImage(true)
          Column({ space: 12 }) { this.profileActions() }.layoutWeight(1)
        }.alignItems(VerticalAlign.Top).width('100%')
      } else {
        if (this.hasPortrait()) { this.portraitImage(false) }
        this.profileActions()
      }
      BrandHeading({ label: $r('app.string.actor_credits'), icon: $r('app.media.nav_library_active') })
      Row({ space: 8 }) {
        Checkbox().select(this.unwatched).selectedColor(this.palette.action).onChange((value: boolean) => {
          if (this.unwatched !== value) { this.cancelPosition(); }
          this.unwatched = value;
          this.publishCredits();
        })
        Text($r('app.string.unwatched_only')).fontColor(this.palette.foreground).layoutWeight(1)
      }.width('100%')
      this.tagFilters()
      if (this.message || this.acknowledgementMessage) {
        Text(this.feedback()).fontColor(this.palette.danger).fontSize(12)
        ForEach([this.revision], (_revision: number) => {
          BrandButton({ label: $r('app.string.retry'), icon: $r('app.media.menu_sync'),
            available: !this.busy && !this.biographyLoading, onSelect: this.retryAction() }).id('actorRetry')
        }, (revision: number) => String(revision) + '-' + String(this.readVisit))
        if (this.readReport && !this.busy && !this.biographyLoading) {
          ForEach([this.readReport], (report: ReadErrorReport) => {
            ReadErrorActions({ viewportWidth: this.viewportWidth, viewportHeight: this.viewportHeight,
              report: report, current: this.readFailureAccess() })
          }, () => String(this.revision) + '-' + String(this.readVisit))
        }
      }
      if (this.busy && !this.biographyLoading) { BrandState({ label: $r('app.string.loading'), loading: true }) }
      }.width('100%').alignItems(HorizontalAlign.Start).padding(16).borderRadius(20).backgroundColor((this.amoled ? this.palette.amoledBackground : this.palette.raised))
  }
  @Builder
  private failurePanel() {
    Scroll() {
      Column({ space: 16 }) {
        if (this.busy || this.biographyLoading) { BrandState({ label: $r('app.string.loading'), loading: true }) }
        if (this.message) {
          Text(this.message).fontColor(this.palette.danger).fontSize(14).width('100%')
          ForEach([this.revision], (_revision: number) => {
            BrandButton({ label: $r('app.string.retry'), icon: $r('app.media.menu_sync'),
              available: !this.busy && !this.biographyLoading, onSelect: this.retryAction() }).id('actorFailureRetry')
          }, (revision: number) => String(revision) + '-' + String(this.readVisit))
        }
        if (this.readReport && !this.busy && !this.biographyLoading) {
          ForEach([this.readReport], (report: ReadErrorReport) => {
            ReadErrorActions({ viewportWidth: this.viewportWidth, viewportHeight: this.viewportHeight,
              report: report, current: this.readFailureAccess() })
          }, () => String(this.revision) + '-' + String(this.readVisit))
        }
      }.width('100%').padding(20)
    }.width('100%').layoutWeight(1)
  }
  private creditKey(item: MediaItem, index: number): string {
    const heading = index === 0 || index === this.movieCount;
    return `${this.revision}|${this.actionRevision}|${heading}|${item.Id}|${JSON.stringify(item)}`;
  }
  @Builder
  credits() {
    List({ space: 14, scroller: this.creditScroller }) {
      ListItem() { this.filtersPanel() }
      if (!this.busy && (this.worksReady || this.works.length > 0) && !this.creditCount) {
        ListItem() { BrandState({ label: $r('app.string.no_items'), icon: $r('app.media.nav_library_active') }) }
      }
      LazyForEach(this.creditSource, (item: MediaItem, index: number) => {
        ListItem() {
          Column({ space: 8 }) {
            if (index === 0 || index === this.movieCount) {
              BrandHeading({ label: item.Type === 'Movie' ? $r('app.string.media_movie') : $r('app.string.media_series'),
                icon: $r('app.media.nav_library_active') })
            }
            MediaCard({ item: item, wide: true, onSelect: this.ownedAction(() => this.openWork(item)) })
            if (this.role(item)) { Text($r('app.string.credit_role', this.role(item))).fontColor(this.palette.muted).fontSize(13) }
          }
        }
      }, (item: MediaItem, index: number) => this.creditKey(item, index))
    }.layoutWeight(1).width('100%')
      .onScrollIndex((first: number) => { if (this.visible) { this.firstCredit = first; } })
      .onScrollStart(() => { if (this.visible && !this.leaving) { this.cancelPosition(); } })
  }
  build() {
    Column() {
      if (this.locked) { PinGate() }
      else if (this.unavailable()) {
        Column({ space: 10 }) {
          BrandHeader({ label: this.person.Name, onBack: () => router.back() })
          this.failurePanel()
        }.padding(16).width('100%').layoutWeight(1).backgroundColor((this.amoled ? this.palette.amoledBackground : this.palette.background))
      }
      else {
    Column({ space: 10 }) {
      BrandHeader({ label: this.person.Name, onBack: () => router.back() })
      this.credits()
    }.padding(16).width('100%').layoutWeight(1).backgroundColor((this.amoled ? this.palette.amoledBackground : this.palette.background))
      }
      if (!this.locked && this.navigation) {
        ForEach([this.readVisit], (_visit: number) => {
          MainNavigation({ tab: this.navigation!.origin, offline: this.offlineTab, onSelect: this.tabAction() })
        }, (visit: number) => 'tabs-' + visit)
      }
    }.width('100%').height('100%').onAreaChange((_old: Area, area: Area) => { this.viewportWidth = Number.parseFloat(String(area.width)); this.viewportHeight = Number.parseFloat(String(area.height)); })
  }
}
