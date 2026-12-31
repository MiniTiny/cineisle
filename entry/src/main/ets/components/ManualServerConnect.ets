import { UiPalette } from '../utils/UiPalette';
import { DiscoveredServer } from '../utils/ServerDiscovery';
import { ManualServerLookup } from '../service/ManualServerLookup';
import { AppLock } from '../service/AppLock';
import { AppService } from '../service/AppService';
import { JellyfinClient } from '../service/JellyfinClient';
import { errorText } from '../utils/Strings';
import { BrandButton } from './BrandButton';
import { BrandState } from './BrandState';

// The address field can submit the same cancellable lookup as the visible button.
export interface ManualServerSubmit {
  connect?: () => void;
}

@Component
export struct ManualServerConnect {
  @StorageLink('cineIslePalette') palette: UiPalette = new UiPalette();
  @StorageLink('cineIsleLocked') @Watch('reset') locked: boolean = true;
  @Prop @Watch('reset') address: string = '';
  @Prop @Watch('reset') expectedId: string = '';
  @Prop @Watch('reset') active: boolean = false;
  @State probing: boolean = false;
  @State message: string = '';
  current: (address: string, expectedId: string) => boolean = () => false;
  onSelect: (server: DiscoveredServer) => void = () => {};
  private lookup: ManualServerLookup = new ManualServerLookup();
  private owner: JellyfinClient | undefined;
  private alive: boolean = false;
  private revision: number = 0;

  submit?: ManualServerSubmit;
  private readonly submitLookup: () => void = () => { this.connect(); };

  aboutToAppear(): void {
    this.owner = AppService.client;
    this.alive = true;
    if (this.submit) { this.submit.connect = this.submitLookup; }
  }
  aboutToDisappear(): void {
    if (this.submit && this.submit.connect === this.submitLookup) { this.submit.connect = undefined; }
    this.alive = false;
    this.reset();
  }
  private reset(): void {
    ++this.revision;
    this.lookup.cancel();
    this.probing = false;
    this.message = '';
  }

  private async connect(): Promise<void> {
    if (this.probing) { return; }
    const input = this.address;
    const id = this.expectedId;
    const revision = ++this.revision;
    const current = (): boolean => this.alive && this.active && !this.locked && AppLock.permit() &&
      revision === this.revision && this.owner === AppService.client && this.current(input, id);
    if (!current()) { return; }
    this.message = '';
    this.probing = true;
    try {
      const server = await this.lookup.resolve(input, id, current);
      if (current()) { this.onSelect(server); }
    } catch (e) {
      if (current() && (e as Error).message !== 'discovery_cancelled') { this.message = errorText(e as Error); }
    } finally {
      if (revision === this.revision) { this.probing = false; }
    }
  }

  build() {
    Column({ space: 8 }) {
      if (this.probing) {
        BrandState({ label: $r('app.string.discovery_verifying'), loading: true })
        BrandButton({ label: $r('app.string.discovery_stop'), icon: $r('app.media.menu_cancel'), onSelect: () => this.reset() })
      } else {
        BrandButton({ label: $r('app.string.connect_server'), icon: $r('app.media.menu_server'), primary: true,
          available: this.active && !this.locked, onSelect: () => this.connect() })
      }
      if (this.message) { Text(this.message).fontSize(13).fontColor(this.palette.danger).width('100%') }
    }.width('100%')
  }
}
