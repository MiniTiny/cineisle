import common from '@ohos.app.ability.common';
import { UIContext } from '@ohos.arkui.UIContext';
import { ReadErrorShare } from '../service/ReadErrorShare';
import { ErrorReport } from '../utils/ReadErrorReport';
import { UiLayout } from '../utils/UiLayout';
import { UiPalette } from '../utils/UiPalette';
import { BrandButton } from './BrandButton';
import { showBrandDialog } from './CompactDialog';

// The page keys this component by read attempt. A retry or replacement invalidates its actions.
@Component
export struct ReadErrorActions {
  @StorageLink('cineIslePalette') palette: UiPalette = new UiPalette();
  @StorageLink('cineIsleAmoled') amoled: boolean = false;
  @StorageLink('cineIsleLocked') @Watch('lockChanged') locked: boolean = true;
  @Prop viewportWidth: number = 360;
  @Prop viewportHeight: number = 800;
  @Prop retryDescription: string = '';
  @State private failed: boolean = false;
  report?: ErrorReport;
  current: () => boolean = () => false;
  retry?: () => void;
  prepare?: () => UIContext;
  feedback?: (failed: boolean) => void;
  private revision: number = 0;
  private disposed: boolean = false;

  private lockChanged(): void {
    if (this.locked) { ++this.revision; }
  }

  aboutToDisappear(): void {
    this.disposed = true;
    ++this.revision;
  }

  private allowed(): boolean {
    return !this.disposed && !this.locked && this.current();
  }

  private notifyFailure(value: boolean): void {
    if (this.feedback) { this.feedback(value); }
    else { this.failed = value; }
  }

  private retryRead(): void {
    if (!this.allowed() || !this.retry) { return; }
    ++this.revision;
    this.retry();
  }

  private preview(): void {
    const report = this.report;
    if (!report || !this.allowed()) { return; }
    const ui = this.prepare ? this.prepare() : this.getUIContext();
    this.notifyFailure(false);
    const dialog = ++this.revision;
    const dismiss = (): void => {
      if (dialog === this.revision) { ++this.revision; }
    };
    const share = async (): Promise<void> => {
      if (dialog !== this.revision || !this.allowed()) { return; }
      const attempt = ++this.revision;
      try {
        const context = ui.getHostContext();
        if (!context) { this.notifyFailure(true); return; }
        await ReadErrorShare.show(context as common.UIAbilityContext, report);
      } catch (_) {
        if (attempt === this.revision && this.allowed()) { this.notifyFailure(true); }
      }
    };
    const compact = UiLayout.compactDialog(this.viewportHeight);
    showBrandDialog(() => ui, {
      width: compact ? UiLayout.dialogWidth(this.viewportWidth) : undefined,
      height: compact ? UiLayout.dialogHeightPercent() : undefined,
      backgroundColor: this.amoled ? this.palette.amoledBackground : this.palette.raised,
      backgroundBlurStyle: BlurStyle.NONE, cornerRadius: 20,
      title: $r('app.string.error_details'), message: report.content,
      buttonDirection: compact && UiLayout.wideDialog(this.viewportWidth) ?
        DialogButtonDirection.HORIZONTAL : DialogButtonDirection.VERTICAL,
      buttons: [
        { defaultFocus: true, value: $r('app.string.ok'), fontColor: this.palette.accent, action: dismiss },
        { value: $r('app.string.share_error_details'), fontColor: this.palette.accent, action: share }
      ]
    }, this.viewportWidth, this.viewportHeight);
  }

  build() {
    Column({ space: 10 }) {
      if (this.retry) {
        BrandButton({ label: $r('app.string.retry'), icon: $r('app.media.menu_sync'),
          actionDescription: this.retryDescription, onSelect: () => this.retryRead() })
      }
      if (this.report) {
        BrandButton({ label: $r('app.string.error_details'), icon: $r('app.media.nav_more_muted'), onSelect: () => this.preview() })
      }
      if (this.failed) {
        Text($r('app.string.share_open_failed')).fontSize(12).fontColor(this.palette.danger).width('100%')
      }
    }.width('100%')
  }
}
