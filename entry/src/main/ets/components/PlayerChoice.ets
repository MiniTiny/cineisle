import { UiPalette } from '../utils/UiPalette';
import { text } from '../utils/Strings';
@Component
export struct PlayerChoice {
  @StorageLink('cineIslePalette') palette: UiPalette = new UiPalette();
  @StorageLink('cineIsleAmoled') amoled: boolean = false;
  @StorageLink('cineIsleFontScale') fontScale: number = 1;
  @Prop label: Resource;
  @Prop icon: Resource;
  @Prop choices: SelectOption[] = [];
  @Prop selected: number = -1;
  @Prop available: boolean = true;
  @Prop detail: string = '';
  @Prop revision: number = 0;
  bindSelection?: (revision: number) => (index: number) => void;

  // Bind each rendered Select, not just the first creation of the child component.
  private selectionHandler(): (index: number, value: string) => void {
    const revision = this.revision;
    const options = this.choices;
    const enabled = this.available;
    const select = this.bindSelection?.(revision);
    return (index: number, value: string): void => {
      if (!enabled || !this.available || revision !== this.revision || options !== this.choices ||
        !Number.isInteger(index) || index < 0 || index >= options.length) { return; }
      const label = options[index].value;
      if (typeof label === 'string' && typeof value === 'string' && value !== label) { return; }
      select?.(index);
    };
  }

  build() {
    Column({ space: 8 }) {
      Row({ space: 8 }) {
        Image(this.icon).colorFilter(this.palette.filter(this.palette.dynamic ? this.palette.accent : undefined)).width(20).height(20).flexShrink(0).accessibilityLevel('no')
        Text(this.label).fontSize(14).fontColor(this.palette.muted).layoutWeight(1)
      }.width('100%')
      Select(this.choices).selected(this.selected).value(this.choices[this.selected]?.value ?? text('player_no_selection'))
        .width('100%').constraintSize({ minHeight: 40 * this.fontScale }).font({ size: 14 })
        .fontColor(this.palette.foreground).backgroundColor((this.amoled ? this.palette.amoledBackground : this.palette.surface)).borderRadius(14)
        .optionBgColor((this.amoled ? this.palette.amoledBackground : this.palette.surface)).optionFontColor(this.palette.foreground)
        .selectedOptionBgColor(this.palette.selected).selectedOptionFontColor(this.palette.accent)
        .enabled(this.available).accessibilityText(this.label).onSelect(this.selectionHandler())
      if (this.detail) {
        Text(this.detail).fontSize(12).fontColor(this.palette.muted).width('100%').wordBreak(WordBreak.BREAK_ALL)
      }
    }.width('100%').alignItems(HorizontalAlign.Start)
  }
}
