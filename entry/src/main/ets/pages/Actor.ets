import { MediaIdentity } from '../utils/MediaIdentity';
import { CatalogPeople } from '../utils/CatalogPeople';
import { AppRoutes } from '../utils/Navigation';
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
import { ActorProfile, ActorTag, ExperienceState, actorProfiles, applyPending, authorizationFailure } from '../utils/Experience';
import { AppService } from '../service/AppService';
import { AppLock } from '../service/AppLock';
import { JellyfinClient } from '../service/JellyfinClient';
import { errorText, text } from '../utils/Strings';
import { NetworkPolicy } from '../utils/NetworkOptions';
import { MediaCard } from '../components/MediaCard';

interface ActorRoute { personId: string; personName: string }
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
  @State works: MediaItem[] = [];
  @State followed: boolean = false;
  @State profile: ActorProfile | undefined = undefined;
  @State unwatched: boolean = false;
  @State tag: string = '';
  @State busy: boolean = false;
  @State biographyLoading: boolean = false;
  @State authorizationFailed: boolean = false;
  @State message: string = '';
  @State acknowledgementMessage: string = '';
  // Callback ownership must refresh even when returning with unchanged works and follow state.
  @State revision: number = 0;
  private visible: boolean = false;
  private worksReady: boolean = false;
  private usingCachedWorks: boolean = false;
  private peopleSource: CatalogPersonState | undefined = undefined;
  private peopleIndex: CatalogPeople | undefined = undefined;
  private actionRevision: number = 0;
  private tagEvidenceRevision: number = 0;
  private client: JellyfinClient | undefined = undefined;
  aboutToAppear(): void {
    const route = router.getParams() as ActorRoute; if (!route?.personId) { router.back(); return; }
    this.person = { Id: route.personId, Name: route.personName ?? '' }; this.client = AppService.client; this.refresh();
  }
  onPageShow(): void {
    this.visible = true;
    if (this.client && this.client !== AppService.client) { this.clear(); router.back(); return; }
    if (!this.busy) {
      this.works = applyPending(this.works.map((item: MediaItem): MediaItem => {
        const cached = NetworkPolicy.cacheAllowed(AppService.experience?.snapshot().offline ?? false) ? AppService.snapshot.items.find((value: MediaItem) => MediaIdentity.same(value.Id, item.Id)) : undefined;
        if (!cached) { return item; }
        const updated = JSON.parse(JSON.stringify(item)) as MediaItem;
        updated.UserData = cached.UserData; return updated;
      }), AppService.experience?.snapshot().pending ?? [], AppService.experience?.snapshot().positions ?? []);
      this.describe(); this.acknowledgeWorks();
    }
  }
  onPageHide(): void { this.visible = false; ++this.tagEvidenceRevision; ++this.revision; this.busy = false; this.biographyLoading = false; }
  private clear(): void { ++this.revision; this.authorizationFailed = false; this.worksReady = false; this.usingCachedWorks = false; this.peopleSource = undefined; this.peopleIndex = undefined; this.works = []; this.profile = undefined; this.overview = ''; this.acknowledgementMessage = ''; this.biographyLoading = false; this.busy = false; }
  private current(revision: number): boolean { return revision === this.revision && this.client === AppService.client; }
  private canAct(): boolean { return this.visible && !this.authorizationFailed && !this.locked && this.client !== undefined && AppLock.permit() && this.client === AppService.client; }
  private canRecover(revision: number, client: JellyfinClient): boolean {
    return this.visible && !this.locked && AppLock.permit() && this.current(revision) && this.client === client;
  }
  private authorizationRetry(): () => void {
    const revision = this.revision; const client = this.client; const id = this.person.Id;
    return () => {
      if (client && this.canRecover(revision, client) && this.person.Id === id && this.authorizationFailed && !this.busy && !this.biographyLoading) { this.retry(); }
    };
  }
  private authorizationError(error: Error): void {
    this.clear();
    this.authorizationFailed = true;
    this.message = errorText(error);
    const client = this.client; const revision = this.revision;
    if (error.message !== 'login_expired' || !client || !this.canRecover(revision, client)) { return; }
    router.pushUrl({ url: AppRoutes.accounts, params: { expectedServerId: client.session.serverId, reauthenticateUserId: client.session.userId } })
      .catch((failure: Error) => { if (this.canRecover(revision, client)) { this.message = errorText(failure); } });
  }
  private lockChanged(): void {
    if (this.locked) { ++this.actionRevision; ++this.tagEvidenceRevision; }
    else { this.acknowledgeWorks(); }
  }
  private ownedAction(action: () => void): () => void {
    const revision = this.revision; const actionRevision = this.actionRevision;
    return (): void => {
      if (!this.canAct() || !this.current(revision) || actionRevision !== this.actionRevision) { return; }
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
  private cachedWorks(): MediaItem[] {
    this.refreshPeopleIndex();
    const state = AppService.experience?.snapshot();
    return applyPending(AppService.snapshot.items, state?.pending ?? [], state?.positions ?? [])
      .filter((item: MediaItem) => ['Movie', 'Series'].includes(item.Type) && (this.peopleIndex ?
        this.peopleIndex.hasCredit(item, this.person.Id) : (item.People ?? []).some((person: Person) => MediaIdentity.same(person.Id, this.person.Id))));
  }
  private describe(): void {
    if (this.usingCachedWorks) { this.works = this.cachedWorks(); }
    else { this.refreshPeopleIndex(); }
    const state = AppService.experience?.snapshot();
    const canonical = this.peopleIndex?.person(this.person.Id);
    if (canonical && (state?.offline || this.biographyLoading)) { this.person = canonical; }
    this.followed = state?.follows.some((follow) => MediaIdentity.same(follow.id, this.person.Id)) ?? false;
    this.profile = actorProfiles(this.works, state?.follows ?? [], this.usingCachedWorks ? AppService.snapshot.personCache : undefined)
      .find((value: ActorProfile) => MediaIdentity.same(value.person.Id, this.person.Id));
  }
  private async refresh(): Promise<void> {
    const revision = ++this.revision; const client = AppService.requireClient();
    this.busy = true; this.biographyLoading = true; this.acknowledgementMessage = ''; this.worksReady = false;
    const recovering = this.authorizationFailed; let failed = false;
    if (!recovering) { this.message = ''; }
    this.usingCachedWorks = NetworkPolicy.cacheAllowed(AppService.experience?.snapshot().offline ?? false);
    this.works = this.usingCachedWorks ? this.cachedWorks() : []; this.describe();
    if (AppService.experience?.snapshot().offline) { this.authorizationFailed = false; this.message = ''; this.worksReady = true; this.busy = false; this.biographyLoading = false; this.acknowledgeWorks(); return; }
    const biography = async (): Promise<void> => {
      try { const item = await client.detail(this.person.Id); if (this.current(revision)) { this.person = { Id: item.Id, Name: item.Name }; this.overview = item.Overview ?? ''; } }
      catch (e) { if (this.current(revision)) { failed = true; if (authorizationFailure(e as Error)) { this.authorizationError(e as Error); } else { this.message = errorText(e as Error); } } }
      finally { if (this.current(revision)) { this.biographyLoading = false; } }
    };
    const credits = async (): Promise<void> => {
      try {
        if (!this.works.length) {
          const works = await AppService.allItems([{ key: 'PersonIds', value: this.person.Id }, { key: 'IncludeItemTypes', value: 'Movie,Series' }]);
          if (!this.current(revision)) { return; }
          this.usingCachedWorks = false;
          this.works = applyPending(works, AppService.experience?.snapshot().pending ?? [], AppService.experience?.snapshot().positions ?? []); this.describe();
        }
        if (this.current(revision)) {
          this.worksReady = true; this.acknowledgeWorks();
        }
      } catch (e) { if (this.current(revision)) { failed = true; if (authorizationFailure(e as Error)) { this.authorizationError(e as Error); } else { this.message = errorText(e as Error); } } }
      finally { if (this.current(revision)) { this.busy = false; } }
    };
    await Promise.all([biography(), credits()]);
    if (this.current(revision) && !failed) {
      this.authorizationFailed = false; this.message = '';
      if (recovering) { this.acknowledgeWorks(); }
    }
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
  private async openWork(item: MediaItem): Promise<void> {
    if (!this.canAct()) { return; }
    const current = this.shown().find((value: MediaItem) => MediaIdentity.same(value.Id, item.Id));
    if (!current) { return; }
    const revision = this.revision;
    try { await router.pushUrl({ url: AppRoutes.detail, params: { item: current } }); }
    catch (e) { if (this.current(revision) && this.canAct()) { this.message = errorText(e as Error); } }
  }
  private shown(): MediaItem[] {
    const ids = this.tag ? new Set(this.profile?.tags.find((t: ActorTag) => t.key === this.tag)?.works.map((i: MediaItem) => i.Id) ?? []) : undefined;
    return this.works.filter((i: MediaItem) => (!this.unwatched || !i.UserData?.Played) && (!ids || ids.has(i.Id)))
      .sort((a: MediaItem, b: MediaItem) => Number(!!a.UserData?.Played) - Number(!!b.UserData?.Played) || (b.UserData?.PlaybackPositionTicks ?? 0) - (a.UserData?.PlaybackPositionTicks ?? 0) || a.Id.localeCompare(b.Id));
  }
  private currentTagLabel(): string { const tag = this.profile?.tags.find((t: ActorTag) => t.key === this.tag); return tag ? this.tagName(tag) : text('all_tags'); }
  private tagName(tag: ActorTag): string { return actorTagTitle(tag); }
  private clearTag(): void {
    if (!this.visible || this.authorizationFailed || this.locked || !this.client || !this.current(this.revision)) { return; }
    ++this.tagEvidenceRevision; this.tag = '';
  }
  private explainTag(selected: ActorTag): void {
    const profile = this.profile;
    const tag = profile?.tags.find((t: ActorTag) => t.key === selected.key);
    if (!profile || !tag || !this.visible || this.authorizationFailed || this.locked || !this.client || !this.current(this.revision)) { return; }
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
          this.tag = tag.key;
        } }
      ]
    }, this.viewportWidth, this.viewportHeight);
  }
  private role(item: MediaItem): string {
    if (this.usingCachedWorks && this.peopleIndex) { return this.peopleIndex.creditsFor(item).find((credit) => MediaIdentity.same(credit.personId, this.person.Id))?.role ?? ''; }
    const roles = (item.People ?? []).filter((p: Person) => MediaIdentity.same(p.Id, this.person.Id) && p.Role).map((p: Person) => p.Role ?? '');
    return Array.from(new Set(roles)).join('、');
  }
  @Builder
  private filtersPanel() {
      Column({ space: 12 }) {
      BrandHeading({ label: $r('app.string.actor_profile'), icon: $r('app.media.nav_user_active') })
      ForEach([this.revision], (_revision: number) => {
        BrandButton({ label: this.followed ? $r('app.string.unfollow') : $r('app.string.follow'), icon: this.followed ? $r('app.media.detail_heart_filled') : $r('app.media.detail_heart'), primary: this.followed, onSelect: this.ownedAction(() => this.follow()) })
      }, (revision: number) => revision.toString())
      if (this.biographyLoading) { BrandState({ label: $r('app.string.biography_loading'), loading: true }) }
      if (this.overview) { Text(this.overview).fontColor(this.palette.foreground).fontSize(14).width('100%') }
      BrandHeading({ label: $r('app.string.actor_credits'), icon: $r('app.media.nav_library_active') })
      Row({ space: 8 }) {
        Checkbox().select(this.unwatched).selectedColor(this.palette.action).onChange((v: boolean) => { this.unwatched = v; })
        Text($r('app.string.unwatched_only')).fontColor(this.palette.foreground).layoutWeight(1)
      }.width('100%')
        BrandHeading({ label: $r('app.string.actor_tags'), icon: $r('app.media.nav_star_active') })
        Text(this.currentTagLabel()).fontColor(this.palette.accent).fontSize(14).width('100%')
        BrandButton({ label: $r('app.string.all_tags'), icon: $r('app.media.menu_cancel'), primary: !this.tag, onSelect: () => this.clearTag() })
        ForEach(this.profile?.tags ?? [], (evidence: ActorTag) => {
          BrandButton({ label: this.tagName(evidence), icon: $r('app.media.nav_star_active'), compact: true,
            primary: this.tag === evidence.key, onSelect: () => this.explainTag(evidence) })
        }, (evidence: ActorTag) => JSON.stringify([evidence.key, evidence.title]))
      if (this.tag) {
        Text($r('app.string.tag_evidence', this.profile?.tags.find((t: ActorTag) => t.key === this.tag)?.works.length ?? 0)).fontColor(this.palette.muted).fontSize(12)
      }
      Text($r('app.string.actor_tag_boundary')).fontColor(this.palette.muted).fontSize(11)
      if (this.message || this.acknowledgementMessage) {
        Text(this.feedback()).fontColor(this.palette.danger).fontSize(12)
        BrandButton({ label: $r('app.string.retry'), icon: $r('app.media.menu_sync'),
          available: !this.busy && !this.biographyLoading, onSelect: () => this.retry() }).id('actorRetry')
      }
      if (this.busy && !this.biographyLoading) { BrandState({ label: $r('app.string.loading'), loading: true }) }
      }.width('100%').alignItems(HorizontalAlign.Start).padding(16).borderRadius(20).backgroundColor((this.amoled ? this.palette.amoledBackground : this.palette.raised))
  }
  @Builder
  private authorizationPanel() {
    Scroll() {
      Column({ space: 16 }) {
        if (this.busy || this.biographyLoading) { BrandState({ label: $r('app.string.loading'), loading: true }) }
        Text(this.message).fontColor(this.palette.danger).fontSize(14).width('100%')
        BrandButton({ label: $r('app.string.retry'), icon: $r('app.media.menu_sync'), available: !this.busy && !this.biographyLoading, onSelect: this.authorizationRetry() })
      }.width('100%').padding(20)
    }.width('100%').layoutWeight(1)
  }
  @Builder
  credits() {
    List({ space: 14 }) {
      ListItem() { this.filtersPanel() }

      if (!this.busy && !this.shown().length) { ListItem() { BrandState({ label: $r('app.string.no_items'), icon: $r('app.media.nav_library_active') }) } }
      ForEach(this.shown(), (item: MediaItem) => {
        ListItem() {
          Column({ space: 8 }) {
            MediaCard({ item: item, wide: true, onSelect: this.ownedAction(() => this.openWork(item)) })
            if (this.role(item)) { Text($r('app.string.credit_role', this.role(item))).fontColor(this.palette.muted).fontSize(13) }
          }
        }
      }, (item: MediaItem) => `${this.revision}|${item.Id}|${JSON.stringify(item)}`)
    }.layoutWeight(1).width('100%')
  }
  build() {
    Column() {
      if (this.locked) { PinGate() }
      else if (this.authorizationFailed) {
        Column({ space: 10 }) {
          BrandHeader({ label: this.person.Name, onBack: () => router.back() })
          this.authorizationPanel()
        }.padding(16).width('100%').height('100%').backgroundColor((this.amoled ? this.palette.amoledBackground : this.palette.background))
      }
      else {
    Column({ space: 10 }) {
      BrandHeader({ label: this.person.Name, onBack: () => router.back() })
      this.credits()
    }.padding(16).width('100%').height('100%').backgroundColor((this.amoled ? this.palette.amoledBackground : this.palette.background))
      }
    }.width('100%').height('100%').onAreaChange((_old: Area, area: Area) => { this.viewportWidth = Number.parseFloat(String(area.width)); this.viewportHeight = Number.parseFloat(String(area.height)); })
  }
}
