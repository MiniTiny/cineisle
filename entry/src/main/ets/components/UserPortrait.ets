import image from '@ohos.multimedia.image';
import { UiPalette } from '../utils/UiPalette';
import { PosterImagePolicy, PosterTransfer } from '../utils/PosterOptions';
import { AppService } from '../service/AppService';
import { AppLock } from '../service/AppLock';
import { decodePoster } from '../service/PosterBitmap';
import { JellyfinClient } from '../service/JellyfinClient';
import { UserPortraits } from '../service/UserPortraits';

@Component
export struct UserPortrait {
  @StorageLink('cineIslePalette') palette: UiPalette = new UiPalette();
  @StorageLink('cineIsleLocked') @Watch('refresh') locked: boolean = true;
  @State private bitmap: image.PixelMap | undefined = undefined;
  // Both parents key rows by the list visit and user identity.
  @Prop allowImageDrag: boolean = true;
  userId: string = '';
  portraits?: UserPortraits;
  private owner: JellyfinClient | undefined;
  private transfer: PosterTransfer | undefined;
  private revision: number = 0;
  private alive: boolean = false;
  private visible: boolean = false;

  aboutToAppear(): void {
    this.owner = AppService.client;
    this.alive = true;
  }

  aboutToDisappear(): void {
    this.alive = false;
    this.visible = false;
    this.reset();
  }

  private reset(): void {
    ++this.revision;
    this.transfer?.cancel();
    this.transfer = undefined;
    const old = this.bitmap;
    this.bitmap = undefined;
    old?.release().catch(() => {});
  }

  private visibleArea(visible: boolean): void {
    if (this.visible === visible) { return; }
    this.visible = visible;
    this.refresh();
  }

  private async refresh(): Promise<void> {
    this.reset();
    const revision = this.revision;
    const source = this.portraits;
    if (!source) { return; }
    const allowed = (): boolean => revision === this.revision && this.alive && this.visible &&
      !this.locked && AppLock.permit() && this.owner === AppService.client &&
      !AppService.experience?.snapshot().offline && source.current();
    if (!allowed()) { return; }
    try {
      const transfer = source.request(this.userId, allowed);
      this.transfer = transfer;
      const bytes = await transfer.result;
      if (!allowed()) { return; }
      const map = await decodePoster(bytes, PosterImagePolicy.smallWidthPx, allowed);
      if (allowed()) { this.bitmap = map; }
      else { await map.release(); }
    } catch {
      // The icon stays visible for denied, missing or invalid optional images.
    } finally {
      if (revision === this.revision) { this.transfer = undefined; }
    }
  }

  build() {
    Row() {
      if (this.bitmap) {
        Image(this.bitmap).draggable(this.allowImageDrag).width(36).height(36).objectFit(ImageFit.Cover).accessibilityLevel('no')
          .onError(() => this.reset())
      } else {
        Image($r('app.media.nav_user_active')).colorFilter(this.palette.filter(this.palette.dynamic ? this.palette.accent : undefined))
          .width(22).height(22).draggable(this.allowImageDrag).accessibilityLevel('no')
      }
    }.width(36).height(36).justifyContent(FlexAlign.Center).flexShrink(0)
      .backgroundColor(this.palette.selected).borderRadius(12).clip(true).accessibilityLevel('no')
      .onVisibleAreaChange([0], (visible: boolean) => this.visibleArea(visible))
  }
}
