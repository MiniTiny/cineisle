import { UiPalette } from '../utils/UiPalette';
import { BrandButton } from './BrandButton';
import { BrandState } from './BrandState';
import { AppService } from '../service/AppService';
import { LoginUser, loadPublicUsers } from '../service/PublicUsers';
import { errorText } from '../utils/Strings';

@Component
export struct PublicUserPicker {
  @StorageLink('cineIslePalette') palette: UiPalette = new UiPalette();
  @Prop @Watch('serverChanged') server: string = '';
  @Prop @Watch('serverChanged') expectedServerId: string = '';
  @Prop @Watch('serverChanged') active: boolean = true;
  @Prop @Watch('availabilityChanged') available: boolean = true;
  @State users: LoginUser[] = [];
  @State busy: boolean = false;
  @State loaded: boolean = false;
  @State message: string = '';
  current: (address: string, id: string) => boolean = () => true;
  onSelect: (name: string) => void = () => {};
  onQuickConnect: (enabled: boolean) => void = () => {};
  private revision: number = 0;
  private alive: boolean = false;
  private attempted: boolean = false;

  aboutToAppear(): void { this.alive = true; this.serverChanged(); }
  aboutToDisappear(): void { this.alive = false; this.reset(); }

  private permitted(): boolean {
    return this.alive && this.active && this.available && this.current(this.server, this.expectedServerId);
  }

  private reset(): void {
    ++this.revision;
    this.users = [];
    this.busy = false;
    this.loaded = false;
    this.message = '';
  }

  serverChanged(): void {
    this.reset();
    this.attempted = false;
    this.autoLoad();
  }

  private availabilityChanged(): void {
    if (!this.available) { this.attempted = false; this.reset(); }
    else { this.autoLoad(); }
  }

  private async autoLoad(): Promise<void> {
    const revision = this.revision;
    // Address and verified ID can change together in a single parent update.
    await Promise.resolve();
    if (revision !== this.revision || this.attempted || !this.expectedServerId || !this.permitted() ||
      AppService.experience?.snapshot().offline) { return; }
    await this.load();
  }

  private async load(): Promise<void> {
    if (!this.permitted() || this.busy || !this.server.trim()) { return; }
    this.attempted = true;
    this.reset();
    const revision = this.revision;
    const address = this.server;
    const id = this.expectedServerId;
    const allowed = (): boolean => revision === this.revision && address === this.server &&
      id === this.expectedServerId && this.permitted();
    this.busy = true;
    try {
      this.onQuickConnect(false);
      const users = await loadPublicUsers(address, id, allowed, (enabled: boolean) => {
        if (allowed()) { this.onQuickConnect(enabled); }
      });
      if (allowed()) {
        this.users = users;
        this.loaded = true;
      }
    } catch (e) {
      if (allowed()) { this.message = errorText(e as Error); }
    } finally {
      if (revision === this.revision) { this.busy = false; }
    }
  }

  private select(user: LoginUser, revision: number): void {
    if (revision !== this.revision || !this.permitted() || this.busy || !this.loaded) { return; }
    if (this.users.some((value: LoginUser) => value.id === user.id && value.name === user.name)) {
      this.onSelect(user.name);
    }
  }

  private selection(user: LoginUser): () => void {
    const revision = this.revision;
    return () => this.select(user, revision);
  }

  @Builder
  private userButtons(saved: boolean) {
    ForEach(this.users.filter((user: LoginUser) => !!user.saved === saved), (user: LoginUser) => {
      BrandButton({ label: user.name, icon: $r('app.media.nav_user_active'), available: this.active && this.available && !this.busy,
        onSelect: this.selection(user) })
    }, (user: LoginUser) => this.revision + '|' + user.id)
  }

  build() {
    Column({ space: 8 }) {
      if (this.users.length && this.users[0].saved) {
        Text($r('app.string.saved_accounts')).fontSize(12).fontColor(this.palette.muted).width('100%')
        this.userButtons(true)
      }
      BrandButton({ label: $r('app.string.public_users_load'), icon: $r('app.media.nav_user_active'),
        available: this.active && this.available && !this.busy && !!this.server.trim(), onSelect: () => this.load() })
      if (this.busy) { BrandState({ label: $r('app.string.loading'), loading: true }) }
      if (this.message) { Text(this.message).fontSize(12).fontColor(this.palette.warm).width('100%') }
      if (this.loaded && !this.users.length) { Text($r('app.string.public_users_empty')).fontSize(12).fontColor(this.palette.muted).width('100%') }
      this.userButtons(false)
    }.width('100%')
  }
}
