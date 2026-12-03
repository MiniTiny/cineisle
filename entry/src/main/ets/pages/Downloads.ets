import { AppRoutes } from '../utils/Navigation';
import { UiPalette } from '../utils/UiPalette';
import { downloadVersion } from '../utils/DownloadIdentity';
import { showBrandDialog } from '../components/CompactDialog';
import { BrandState } from '../components/BrandState';
import { BrandHeader } from '../components/BrandHeader';
import { BrandHeading } from '../components/BrandHeading';
import { BrandButton } from '../components/BrandButton';
import { UiLayout } from '../utils/UiLayout';
import { PinGate } from '../components/PinGate';
import router from '@ohos.router';
import { DownloadRecord } from '../model/Models';
import { AppService } from '../service/AppService';
import { downloadDetailRoute } from '../service/DetailData';
import { AppLock } from '../service/AppLock';
import { JellyfinClient } from '../service/JellyfinClient';
import { errorText, text } from '../utils/Strings';

type DownloadCategory = 'active' | 'complete' | 'failed';

const pagePollIntervalMs: number = 1000;

@Entry
@Component
struct Downloads {
  @StorageLink('cineIslePalette') palette: UiPalette = new UiPalette();
  @StorageLink('cineIsleAmoled') amoled: boolean = false;
  @StorageLink('cineIsleLandscape') landscape: boolean = false;
  @StorageLink('cineIsleFontScale') fontScale: number = 1;
  @State viewportWidth: number = 360;
  @State viewportHeight: number = 800;
  @StorageLink('cineIsleLocked') locked: boolean = true;
  @State records: DownloadRecord[] = [];
  @State category: DownloadCategory = 'active';
  @State message: string = '';
  @State busy: boolean = false;
  private client: JellyfinClient | undefined = undefined;
  private visible: boolean = false;
  private categoryChosen: boolean = false;
  private changed: () => void = () => {
    if (this.visible) { this.updateRecords(); }
  };
  private timer: number = -1;
  aboutToAppear(): void { this.client = AppService.client; this.updateRecords(); }
  onPageShow(): void {
    if (this.client && this.client !== AppService.client) { this.visible = false; this.records = []; router.back(); return; }
    this.visible = true;
    AppService.subscribeDownloads(this.changed); this.changed();
    if (this.timer >= 0) { clearInterval(this.timer); }
    this.timer = setInterval(() => { AppService.pollDownloads(); }, pagePollIntervalMs);
  }
  onPageHide(): void { this.visible = false; AppService.unsubscribeDownloads(this.changed); if (this.timer >= 0) { clearInterval(this.timer); this.timer = -1; } }
  aboutToDisappear(): void { this.onPageHide(); }
  private inCategory(record: DownloadRecord, category: DownloadCategory): boolean {
    return category === 'active' ? ['queued', 'downloading'].includes(record.state) :
      category === 'complete' ? record.state === 'complete' : ['failed', 'interrupted', 'missing'].includes(record.state);
  }
  private categoryCount(category: DownloadCategory): number { return this.records.filter((record: DownloadRecord) => this.inCategory(record, category)).length; }
  private updateRecords(): void {
    if (this.client !== AppService.client) { return; }
    this.records = [...AppService.downloads];
    if (!this.categoryChosen) {
      this.category = this.categoryCount('active') > 0 ? 'active' : this.categoryCount('failed') > 0 ? 'failed' : 'complete';
      this.categoryChosen = true;
    }
  }
  private selectCategory(category: DownloadCategory): void {
    if (!this.visible || this.locked || !AppLock.permit() || this.client !== AppService.client) { return; }
    this.category = category;
    this.categoryChosen = true;
  }
  private categoryLabel(category: DownloadCategory): string {
    const key = category === 'active' ? 'download_active' : category === 'complete' ? 'download_completed' : 'download_failed';
    return text('download_tab_count', text(key), this.categoryCount(category));
  }
  private visibleRecords(): DownloadRecord[] { return this.records.filter((record: DownloadRecord) => this.inCategory(record, this.category)); }
  private async details(record: DownloadRecord): Promise<void> {
    if (this.busy || !this.visible || this.locked || !AppLock.permit() || this.client !== AppService.client) { return; }
    this.busy = true; this.message = '';
    try { await router.pushUrl({ url: AppRoutes.detail, params: downloadDetailRoute(record) }); }
    catch (e) {
      if (this.visible && !this.locked && AppLock.permit() && this.client === AppService.client) { this.message = errorText(e as Error); }
    }
    finally { this.busy = false; }
  }
  private async retry(record: DownloadRecord): Promise<void> {
    this.busy = true; this.message = '';
    try { await AppService.retryDownload(record); this.category = 'active'; }
    catch (e) { if (this.client === AppService.client) { this.message = errorText(e as Error); } }
    finally { this.busy = false; this.changed(); }
  }
  private async retrySubtitles(record: DownloadRecord): Promise<void> {
    if (this.busy || this.client !== AppService.client) { return; }
    this.busy = true; this.message = '';
    try { await AppService.retrySubtitles(record); }
    catch (e) { if (this.client === AppService.client) { this.message = errorText(e as Error); } }
    finally { this.busy = false; this.changed(); }
  }
  private remove(record: DownloadRecord): void {
    showBrandDialog(() => this.getUIContext(), { width: UiLayout.compactDialog(this.viewportHeight) ? UiLayout.dialogWidth(this.viewportWidth) : undefined, height: UiLayout.compactDialog(this.viewportHeight) ? UiLayout.dialogHeightPercent() : undefined, backgroundColor: (this.amoled ? this.palette.amoledBackground : this.palette.raised), backgroundBlurStyle: BlurStyle.NONE, cornerRadius: 20, title: $r('app.string.remove_download'), message: $r('app.string.remove_download_confirm'),
      buttonDirection: UiLayout.compactDialog(this.viewportHeight) && UiLayout.wideDialog(this.viewportWidth) ? DialogButtonDirection.HORIZONTAL : DialogButtonDirection.VERTICAL, buttons: [{ defaultFocus: true, value: $r('app.string.cancel'), fontColor: this.palette.accent, action: () => {} }, { value: $r('app.string.remove'), fontColor: this.palette.danger, action: async () => {
        if (this.client !== AppService.client) { return; }
        try { await AppService.removeDownload(record); this.changed(); } catch (e) { this.message = errorText(e as Error); }
      } }] }, this.viewportWidth, this.viewportHeight);
  }
  @Builder
  private filtersPanel() {
      Column({ space: 12 }) {
        BrandHeading({ label: $r('app.string.download_status'), icon: $r('app.media.detail_download') })
        Flex({ wrap: FlexWrap.Wrap }) {
          Column() { BrandButton({ label: this.categoryLabel('active'), icon: $r('app.media.detail_download'), compact: true, primary: this.category === 'active', onSelect: () => this.selectCategory('active') }) }.width(this.fontScale > 1 || this.viewportWidth < 360 ? '100%' : '31%').margin({ right: '2%', bottom: 8 })
          Column() { BrandButton({ label: this.categoryLabel('complete'), icon: $r('app.media.nav_check_active'), compact: true, primary: this.category === 'complete', onSelect: () => this.selectCategory('complete') }) }.width(this.fontScale > 1 || this.viewportWidth < 360 ? '100%' : '31%').margin({ right: '2%', bottom: 8 })
          Column() { BrandButton({ label: this.categoryLabel('failed'), icon: $r('app.media.menu_reset'), compact: true, primary: this.category === 'failed', onSelect: () => this.selectCategory('failed') }) }.width(this.fontScale > 1 || this.viewportWidth < 360 ? '100%' : '32%').margin({ bottom: 8 })
        }.width('100%')
        if (this.busy) { BrandState({ label: $r('app.string.loading'), loading: true }) }
        if (this.message) { Text(this.message).fontColor(this.palette.danger) }
      }.padding(16).borderRadius(20).backgroundColor((this.amoled ? this.palette.amoledBackground : this.palette.raised)).width('100%')
  }
  build() {
    Column() {
      if (this.locked) { PinGate() }
      else {
    Column({ space: 12 }) {
      BrandHeader({ label: $r('app.string.downloads'), onBack: () => router.back() })
      if (UiLayout.separateFilters(this.viewportHeight, this.landscape)) {
        Scroll() { this.filtersPanel() }.width('100%').height(UiLayout.filters(this.viewportHeight, this.fontScale)).align(Alignment.TopStart)
      }
      List({ space: 12 }) {
      if (!UiLayout.separateFilters(this.viewportHeight, this.landscape)) { ListItem() { this.filtersPanel() } }

        ForEach(this.visibleRecords(), (record: DownloadRecord) => {
          ListItem() {
            Column({ space: 10 }) {
              Text(record.item.Name).fontColor(this.palette.foreground).fontSize(18).width('100%')
                Text(downloadVersion(record) || $r('app.string.download_legacy_version')).fontColor(this.palette.muted).fontSize(13).width('100%')
              if (record.expectedSize === undefined) { Text($r('app.string.download_size_unknown')).fontColor(this.palette.warm).fontSize(12).width('100%') }
              Text(record.state === 'queued' ? $r('app.string.download_queued') : record.state === 'complete' ? $r('app.string.download_complete') : record.state === 'downloading' ?
                text('download_progress', Math.floor(record.progress * 100)) : record.failure || $r('app.string.download_interrupted')).fontColor(this.palette.muted).width('100%')
              if (record.state === 'downloading') { Progress({ value: record.progress * 100, total: 100 }).color(this.palette.accent).width('100%') }
                Column({ space: 8 }) {
                  if (record.state === 'complete') {
                    if (record.item.Type === 'Movie') {
                      BrandButton({ label: $r('app.string.media_detail'), icon: $r('app.media.detail_film'), available: !this.busy, onSelect: () => this.details(record) })
                    }
                    BrandButton({ label: $r('app.string.play'), icon: $r('app.media.detail_play'), primary: true, available: !this.busy, onSelect: async () => {
                      try { await router.pushUrl({ url: AppRoutes.player, params: AppService.downloadPlayback(record) }); } catch (e) { this.message = errorText(e as Error); }
                    } })
                    if (record.subtitleState !== 'ready') {
                      Text(record.subtitleState === 'pending' ? $r('app.string.offline_subtitles_pending') : $r('app.string.offline_subtitles_incomplete')).fontColor(this.palette.warm).fontSize(12).width('100%')
                      BrandButton({ label: $r('app.string.retry_subtitles'), icon: $r('app.media.menu_sync'), available: !this.busy, onSelect: () => this.retrySubtitles(record) })
                    }
                  } else if (!['downloading', 'queued'].includes(record.state)) {
                    BrandButton({ label: $r('app.string.retry'), icon: $r('app.media.menu_sync'), primary: true, available: !this.busy, onSelect: () => this.retry(record) })
                  }
                  if (['downloading', 'queued'].includes(record.state)) {
                    BrandButton({ label: $r('app.string.stop_download'), icon: $r('app.media.menu_cancel'), available: !this.busy, onSelect: () => this.remove(record) })
                  } else {
                    BrandButton({ label: $r('app.string.remove_download'), icon: $r('app.media.detail_remove'), destructive: true, available: !this.busy, onSelect: () => this.remove(record) })
                  }
                }.width('100%')
            }.padding(16).backgroundColor((this.amoled ? this.palette.amoledBackground : this.palette.raised)).borderRadius(20).width('100%')
          }
        }, (r: DownloadRecord) => `${r.path}:${r.state}:${r.progress}:${r.failure}:${r.subtitleState}`)
        if (!this.visibleRecords().length) { ListItem() {
          BrandState({ label: $r('app.string.no_downloads'), icon: $r('app.media.menu_offline') })
        } }
      }.layoutWeight(1).width('100%')

    }.padding(16).backgroundColor((this.amoled ? this.palette.amoledBackground : this.palette.background)).width('100%').height('100%')
      }
    }.width('100%').height('100%').onAreaChange((_old: Area, area: Area) => { this.viewportWidth = Number.parseFloat(String(area.width)); this.viewportHeight = Number.parseFloat(String(area.height)); })
  }
}
