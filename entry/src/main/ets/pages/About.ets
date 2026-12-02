import common from '@ohos.app.ability.common';
import router from '@ohos.router';
import { BrandHeader } from '../components/BrandHeader';
import { BrandHeading } from '../components/BrandHeading';
import { BrandButton } from '../components/BrandButton';
import { BrandState } from '../components/BrandState';
import { PinGate } from '../components/PinGate';
import { AppLock } from '../service/AppLock';
import { ThirdPartyNotices } from '../service/ThirdPartyNotices';
import { NoticeRecord, NoticeLimits } from '../utils/ThirdPartyNotices';
import { UiPalette } from '../utils/UiPalette';
import { UiLayout } from '../utils/UiLayout';
import { text } from '../utils/Strings';

@Entry
@Component
struct About {
  @StorageLink('cineIslePalette') palette: UiPalette = new UiPalette();
  @StorageLink('cineIsleAmoled') amoled: boolean = false;
  @StorageLink('cineIsleFontScale') fontScale: number = 1;
  @StorageLink('cineIsleLocked') @Watch('lockChanged') locked: boolean = true;
  @State files: NoticeRecord[] = [];
  @State known: boolean = false;
  @State busy: boolean = false;
  @State message: string = '';
  @State filter: string = '';
  @State listPage: number = 0;
  @State selected: string = '';
  @State pages: string[] = [];
  @State page: number = 0;
  private visible: boolean = false;
  private revision: number = 0;
  private failedEntry: NoticeRecord | undefined;
  private scroll: Scroller = new Scroller();
  onPageShow(): void { this.visible = true; if (!this.known) { this.load(); } }
  onPageHide(): void { this.visible = false; ++this.revision; this.busy = false; }
  aboutToDisappear(): void { this.onPageHide(); }
  private lockChanged(): void {
    ++this.revision; this.busy = false;
    if (this.visible && !this.locked && AppLock.permit() && !this.known) { this.load(); }
  }
  private permit(revision: number): boolean {
    return this.visible && !this.locked && AppLock.permit() && revision === this.revision;
  }
  private async load(): Promise<void> {
    if (this.busy || !this.permit(this.revision)) { return; }
    const revision = ++this.revision; this.busy = true; this.message = ''; this.failedEntry = undefined;
    try {
      const files = await ThirdPartyNotices.catalogue((getContext(this) as common.UIAbilityContext).resourceManager);
      if (this.permit(revision)) { this.files = files; this.known = true; this.listPage = 0; }
    } catch (_) { if (this.permit(revision)) { this.message = text('third_party_unavailable'); } }
    finally { if (revision === this.revision) { this.busy = false; } }
  }
  private async openNotice(file: NoticeRecord): Promise<void> {
    if (this.busy || !this.permit(this.revision) || !this.files.some((entry: NoticeRecord): boolean =>
      entry.path === file.path && entry.bytes === file.bytes && entry.sha256 === file.sha256)) { return; }
    const revision = ++this.revision; this.busy = true; this.message = ''; this.failedEntry = undefined;
    try {
      const pages = await ThirdPartyNotices.read((getContext(this) as common.UIAbilityContext).resourceManager, file);
      if (this.permit(revision)) { this.pages = pages; this.selected = file.path; this.page = 0; this.top(); }
    } catch (_) {
      if (this.permit(revision)) { this.failedEntry = file; this.message = text('third_party_unavailable'); }
    } finally { if (revision === this.revision) { this.busy = false; } }
  }
  private retry(): void { if (this.failedEntry) { this.openNotice(this.failedEntry); } else { this.load(); } }
  private filtered(): NoticeRecord[] {
    const query = this.filter.trim().toLowerCase();
    return this.files.filter((file: NoticeRecord): boolean => file.path.toLowerCase().includes(query));
  }
  private listPages(): number { return Math.max(1, Math.ceil(this.filtered().length / NoticeLimits.listPageItems)); }
  private search(value: string): void {
    if (this.busy || !this.permit(this.revision) || typeof value !== 'string' || value.length > NoticeLimits.filterCodeUnits) { return; }
    this.filter = value; this.listPage = 0; this.top();
  }
  private top(): void { this.scroll.scrollTo({ xOffset: 0, yOffset: 0 }); }
  private turn(delta: number): void {
    if (this.busy || !this.permit(this.revision) || (delta !== -1 && delta !== 1)) { return; }
    const next = (this.selected ? this.page : this.listPage) + delta;
    const count = this.selected ? this.pages.length : this.listPages();
    if (next < 0 || next >= count) { return; }
    if (this.selected) { this.page = next; } else { this.listPage = next; }
    this.top();
  }
  private back(): void {
    if (!this.permit(this.revision)) { return; }
    ++this.revision; this.busy = false; this.message = ''; this.failedEntry = undefined;
    if (this.selected) { this.selected = ''; this.pages = []; this.page = 0; this.top(); }
    else { router.back(); }
  }
  onBackPress(): boolean {
    if (this.locked || !AppLock.permit()) { return true; }
    if (this.selected) { this.back(); return true; }
    return false;
  }
  @Builder
  private paging() {
    Column({ space: 10 }) {
      Text(text('third_party_page', (this.selected ? this.page : this.listPage) + 1,
        this.selected ? this.pages.length : this.listPages())).fontSize(14).fontColor(this.palette.muted).width('100%')
      BrandButton({ label: $r('app.string.previous_page'), icon: $r('app.media.menu_back'),
        available: !this.busy && (this.selected ? this.page : this.listPage) > 0, onSelect: () => this.turn(-1) })
      BrandButton({ label: $r('app.string.next_page'), icon: $r('app.media.menu_chevron'),
        available: !this.busy && (this.selected ? this.page + 1 < this.pages.length : this.listPage + 1 < this.listPages()), onSelect: () => this.turn(1) })
    }.width('100%')
  }
  build() {
    Stack() {
      if (this.locked) { PinGate() }
      else {
        Scroll(this.scroll) {
          Column({ space: 16 }) {
            BrandHeader({ label: $r('app.string.about_title'), onBack: () => this.back() })
            Text($r('app.string.version')).fontSize(16).fontColor(this.palette.foreground).width('100%')
            BrandHeading({ label: $r('app.string.third_party_title'), icon: $r('app.media.app_icon') })
            if (this.busy) { BrandState({ label: $r('app.string.loading'), loading: true }) }
            if (this.selected) {
              Text(this.selected).fontSize(14).fontColor(this.palette.foreground).width('100%').direction(Direction.Ltr)
              BrandButton({ label: $r('app.string.third_party_back'), icon: $r('app.media.menu_back'), onSelect: () => this.back() })
              this.paging()
              Text(this.pages[this.page] ?? '').id('noticeBody').fontSize(14).fontColor(this.palette.foreground)
                .copyOption(CopyOptions.InApp).textAlign(TextAlign.Start).direction(Direction.Ltr).width('100%')
              this.paging()
            } else {
              Text($r('app.string.third_party_hint')).fontSize(14).fontColor(this.palette.muted).width('100%')
              if (this.known) {
                Text(text('third_party_count', this.filtered().length)).fontSize(14).fontColor(this.palette.muted).width('100%')
                TextInput({ text: this.filter, placeholder: $r('app.string.search_action') }).id('noticeSearch')
                  .height(UiLayout.buttonHeight(this.fontScale)).maxLength(NoticeLimits.filterCodeUnits).fontColor(this.palette.foreground)
                  .backgroundColor(this.amoled ? this.palette.amoledBackground : this.palette.surface)
                  .accessibilityText($r('app.string.third_party_title')).enabled(!this.busy).onChange((value: string) => this.search(value))
                this.paging()
                if (this.filtered().length === 0) { BrandState({ label: $r('app.string.third_party_empty') }) }
                ForEach(this.filtered().slice(this.listPage * NoticeLimits.listPageItems, (this.listPage + 1) * NoticeLimits.listPageItems), (file: NoticeRecord) => {
                  BrandButton({ label: file.path, icon: $r('app.media.app_icon'), available: !this.busy, onSelect: () => this.openNotice(file) })
                }, (file: NoticeRecord) => file.path)
                this.paging()
              }
            }
            if (this.message) {
              Text(this.message).fontSize(14).fontColor(this.palette.warm).width('100%')
              BrandButton({ label: $r('app.string.retry'), icon: $r('app.media.menu_sync'), available: !this.busy, onSelect: () => this.retry() })
            }
          }.width('100%').padding(20).constraintSize({ maxWidth: 760 })
        }.width('100%').height('100%').align(Alignment.TopStart)
      }
    }.width('100%').height('100%').backgroundColor(this.amoled ? this.palette.amoledBackground : this.palette.background)
  }
}
