import { UiPalette } from '../utils/UiPalette';
@Component
export struct BrandState {
  @StorageLink('cineIslePalette') palette: UiPalette = new UiPalette();
  @StorageLink('cineIsleAmoled') amoled: boolean = false;
  @Prop label: ResourceStr;
  @Prop icon: Resource = $r('app.media.nav_library_active');
  @Prop loading: boolean = false;
  onDismiss?: () => void;
  private dismissDescription(): string {
    const label = this.label;
    return typeof label === 'string' ? label : getContext(this).resourceManager.getStringSync(label.id);
  }

  build() {
    if (this.loading) {
      Row({ space: 10 }) {
        LoadingProgress().width(24).height(24).color(this.palette.accent).flexShrink(0).accessibilityLevel('no')
        Text(this.label).fontSize(13).fontColor(this.palette.muted).layoutWeight(1)
      }.width('100%').padding(12).borderRadius(16).backgroundColor((this.amoled ? this.palette.amoledBackground : this.palette.raised))
    } else if (this.onDismiss) {
      Row({ space: 8 }) {
        Text(this.label).fontSize(13).fontColor(this.palette.muted).layoutWeight(1)
        Button({ type: ButtonType.Normal }) {
          Text($r('app.string.ok')).fontSize(14).fontColor(this.palette.accent)
        }.constraintSize({ minWidth: 44, minHeight: 44, maxWidth: '45%' })
          .padding({ left: 8, right: 8 }).borderRadius(12).backgroundColor(this.palette.selected)
          .accessibilityText($r('app.string.ok')).accessibilityDescription(this.dismissDescription())
          .onClick(() => this.onDismiss?.())
      }.width('100%')
    } else {
      Column({ space: 12 }) {
        Row() { Image(this.icon).colorFilter(this.palette.filter(this.palette.dynamic ? this.palette.accent : undefined)).width(28).height(28).accessibilityLevel('no') }
          .width(52).height(52).borderRadius(16).backgroundColor(this.palette.selected).justifyContent(FlexAlign.Center)
        Text(this.label).fontSize(14).fontColor(this.palette.muted).width('100%').textAlign(TextAlign.Center)
      }.width('100%').padding(20).borderRadius(20).backgroundColor((this.amoled ? this.palette.amoledBackground : this.palette.raised))
    }
  }
}
