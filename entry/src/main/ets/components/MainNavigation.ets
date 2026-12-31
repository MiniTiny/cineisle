import { MainTab, tabSelected } from '../utils/Navigation';
import { UiPalette } from '../utils/UiPalette';
import { UiLayout } from '../utils/UiLayout';

@Component
export struct MainNavigation {
  @StorageLink('cineIslePalette') palette: UiPalette = new UiPalette();
  @StorageLink('cineIsleAmoled') amoled: boolean = false;
  @StorageLink('cineIsleFontScale') fontScale: number = 1;
  @Prop tab: number;
  @Prop offline: boolean;
  onSelect: (index: number) => void = () => {};

  private navSelected(index: number): boolean {
    return tabSelected(this.tab, index);
  }

  @Builder
  navItem(index: number, label: Resource, active: Resource, muted: Resource) {
    Button({ type: ButtonType.Normal }) {
      Column({ space: 4 }) {
        Stack() {
          Image(this.navSelected(index) ? active : muted).colorFilter(this.palette.filter(this.palette.dynamic ? (this.navSelected(index) ? this.palette.accent : this.palette.muted) : undefined)).width(24).height(24)
        }.width(56).height(30).borderRadius(15).backgroundColor(this.navSelected(index) ? this.palette.selected : Color.Transparent)
        Text(label).fontSize(12).fontWeight(this.navSelected(index) ? FontWeight.Medium : FontWeight.Regular)
          .fontColor(this.navSelected(index) ? this.palette.accent : this.palette.muted).maxLines(1)
      }.width('100%')
    }.layoutWeight(1).height(34 + 16 * this.fontScale).padding(0).backgroundColor(Color.Transparent)
      .accessibilityText(label).onClick(() => this.onSelect(index))
  }

  build() {
    Row() {
      this.navItem(MainTab.Home, $r('app.string.tab_home'), $r('app.media.nav_home_active'), $r('app.media.nav_home_muted'))
      if (!this.offline) { this.navItem(MainTab.Discover, $r('app.string.tab_recommend'), $r('app.media.nav_star_active'), $r('app.media.nav_star_muted')) }
      this.navItem(MainTab.Actors, $r('app.string.tab_actors'), $r('app.media.nav_user_active'), $r('app.media.nav_user_muted'))
      this.navItem(MainTab.More, $r('app.string.tab_more'), $r('app.media.nav_more_active'), $r('app.media.nav_more_muted'))
    }.width('100%').height(UiLayout.navHeight(this.fontScale)).padding({ left: 4, right: 4 }).backgroundColor((this.amoled ? this.palette.amoledBackground : this.palette.raised))
  }
}
