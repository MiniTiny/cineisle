import { UiPalette } from '../utils/UiPalette';
@Component
export struct BrandButton {
  @StorageLink('cineIslePalette') palette: UiPalette = new UiPalette();
  @StorageLink('cineIsleAmoled') amoled: boolean = false;
  @StorageLink('cineIsleFontScale') fontScale: number = 1;
  @Prop label: ResourceStr;
  @Prop actionDescription: string = '';
  @Prop icon: Resource;
  @Prop available: boolean = true;
  @Prop focus: boolean = false;
  @Prop compact: boolean = false;
  @Prop primary: boolean = false;
  @Prop destructive: boolean = false;
  onSelect: () => void = () => {};
  private iconTint(): ResourceColor | undefined {
    if (!this.palette.dynamic) { return undefined; }
    if (this.destructive) { return this.palette.danger; }
    if (this.primary) { return this.palette.onAction; }
    if (this.icon?.id === $r('app.media.detail_heart').id || this.icon?.id === $r('app.media.detail_heart_filled').id) { return this.palette.warm; }
    return this.palette.accent;
  }
  build() {
    Column() {
    Button({ type: ButtonType.Normal }) {
      Row({ space: this.compact ? 8 : 10 }) {
        Image(this.icon).matchTextDirection(this.icon?.id === $r('app.media.menu_back').id || this.icon?.id === $r('app.media.menu_chevron').id)
            .colorFilter(this.palette.filter(this.iconTint())).width(this.compact ? 20 : 22).height(this.compact ? 20 : 22).flexShrink(0).accessibilityLevel('no')
        Text(this.label).fontSize(14).fontWeight(FontWeight.Medium).layoutWeight(1).maxLines(2)
          .textAlign(TextAlign.Start).textOverflow({ overflow: TextOverflow.Ellipsis })
          .fontColor(this.destructive ? this.palette.danger : this.primary ? this.palette.onAction : this.palette.foreground)
      }.width('100%').constraintSize({ minHeight: Math.max(36, 32 * this.fontScale) + 16 })
        .padding({ left: this.compact ? 10 : 14, right: this.compact ? 10 : 14, top: 8, bottom: 8 }).hitTestBehavior(HitTestMode.None)
    }.width('100%').constraintSize({ minHeight: Math.max(36, 32 * this.fontScale) + 16 }).padding(0).borderRadius(16)
      .backgroundColor(this.primary ? this.palette.action : (this.amoled ? this.palette.amoledBackground : this.palette.surface))
      // API 12 declares separate string/Resource overloads; both are native accepted captions.
      .defaultFocus(this.focus).enabled(this.available).opacity(this.available ? 1 : 0.5).accessibilityText(this.label as Resource)
      .accessibilityDescription(this.actionDescription).onClick(this.onSelect)
    }.width('100%').constraintSize({ minHeight: Math.max(36, 32 * this.fontScale) + 16 })
  }
}
