import { PosterImagePolicy } from '../utils/PosterOptions';
import { UiPalette } from '../utils/UiPalette';
import { BrandHeading } from './BrandHeading';
import { MediaItem, Person } from '../model/Models';
import { detailMetadata, DetailRow } from '../utils/DetailPresentation';
import { CachedImage } from './CachedImage';
import { ListDataSource } from './MediaGridDataSource';
import { UiLayout } from '../utils/UiLayout';

@Component
export struct DetailMetadataPanel {
  @StorageLink('cineIslePalette') palette: UiPalette = new UiPalette();
  @StorageLink('cineIsleExtraInfo') extraInfo: boolean = false;
  @StorageLink('cineIsleAmoled') amoled: boolean = false;
  @StorageLink('cineIsleFontScale') fontScale: number = 1;
  @Prop @Watch('castChanged') item: MediaItem;
  private readonly castSource: ListDataSource<Person> = new ListDataSource<Person>();
  private castRevision: number = 0;
  @Prop sourceId: string = '';
  @Prop stacked: boolean = false;
  @Prop viewportHeight: number = 800;
  @Prop viewportWidth: number = 360;
  onPerson: (person: Person) => void = () => {};

  aboutToAppear(): void { this.castChanged(); }

  aboutToDisappear(): void { this.castRevision++; }

  private castChanged(): void {
    this.castRevision++;
    this.castSource.replace(detailMetadata(this.item).actors);
  }

  private personAction(person: Person): () => void {
    const revision = this.castRevision;
    return (): void => {
      if (revision === this.castRevision) { this.onPerson(person); }
    };
  }

  // Keep the phone portrait ratio and reserve two lines each for the name and role.
  private portraitScale(): number { return Math.min(1.5, UiLayout.scale(this.fontScale)); }

  private portraitHeight(): number { return 160 * this.portraitScale(); }

  private compactCast(): boolean {
    const available = this.viewportHeight - UiLayout.headerHeight(this.fontScale);
    return this.portraitHeight() + this.castTextHeight() > available;
  }

  private castTextHeight(): number { return 12 + 80 * UiLayout.scale(this.fontScale); }

  private castHeight(): number {
    return this.castTextHeight() + (this.compactCast() ? 0 : this.portraitHeight());
  }

  private castWidth(): number {
    return this.compactCast() ? Math.min(240 * this.portraitScale(), Math.max(160, this.viewportWidth - 80)) :
      110 * this.portraitScale();
  }

  private rows(technical: boolean): DetailRow[] {
    return detailMetadata(this.item, this.sourceId).rows.filter((row: DetailRow) => ['size', 'video', 'audio', 'subtitles'].includes(row.key) === technical);
  }
  @Builder
  private metadataRows(technical: boolean) {
    ForEach(this.rows(technical), (row: DetailRow) => {
      Flex({ direction: this.stacked ? FlexDirection.Column : FlexDirection.Row, alignItems: ItemAlign.Start }) {
        Text(row.label).fontSize(13).fontColor(this.palette.muted).width(this.stacked ? '100%' : 88)
          .margin(this.stacked ? { bottom: 6 } : { right: 14 })
        Text(row.value).fontSize(14).fontColor(this.palette.foreground).lineHeight(22).width(this.stacked ? '100%' : undefined).layoutWeight(this.stacked ? 0 : 1)
      }.width('100%')
    }, (row: DetailRow) => row.key + ':' + row.value)
  }
  build() {
    Column({ space: 18 }) {
      if (this.item.Overview?.trim() || this.rows(false).length) {
        Column({ space: 14 }) {
          BrandHeading({ label: $r('app.string.detail_story'), icon: $r('app.media.detail_film') })
          if (this.item.Overview?.trim()) {
            Text(this.item.Overview).fontColor(this.palette.foreground).fontSize(15).lineHeight(24).width('100%')
          }
          this.metadataRows(false)
        }.width('100%').padding(16).borderRadius(20).backgroundColor((this.amoled ? this.palette.amoledBackground : this.palette.raised)).alignItems(HorizontalAlign.Start)
      }
      if (detailMetadata(this.item, this.sourceId).chips.length || (this.extraInfo && this.rows(true).length)) {
        Column({ space: 14 }) {
          BrandHeading({ label: $r('app.string.detail_technical'), icon: $r('app.media.nav_library_active') })
          Flex({ wrap: FlexWrap.Wrap }) {
            ForEach(detailMetadata(this.item, this.sourceId).chips, (chip: string) => {
              Text(chip).fontSize(12).fontColor(this.palette.accent).padding({ left: 12, right: 12, top: 6, bottom: 6 })
                .backgroundColor(this.palette.selected).borderRadius(12).margin({ right: 8, bottom: 8 })
            }, (chip: string) => chip)
          }.width('100%')
          if (this.extraInfo) { this.metadataRows(true) }
        }.width('100%').padding(16).borderRadius(20).backgroundColor((this.amoled ? this.palette.amoledBackground : this.palette.raised)).alignItems(HorizontalAlign.Start)
      }
      if (detailMetadata(this.item).actors.length) {
        Column({ space: 14 }) {
          BrandHeading({ label: $r('app.string.cast'), icon: $r('app.media.nav_user_active') })
          List({ space: 16 }) {
            LazyForEach(this.castSource, (person: Person) => {
              ListItem() {
                Button({ type: ButtonType.Normal }) {
                  Flex({ direction: this.compactCast() ? FlexDirection.Row : FlexDirection.Column, alignItems: ItemAlign.Center }) {
                    CachedImage({ imageId: person.Id, tag: person.PrimaryImageTag ?? '', pixelWidth: PosterImagePolicy.smallWidthPx,
                      radius: 12, placeholder: $r('app.media.nav_user_muted') })
                      .width(this.compactCast() ? 60 : '100%').height(this.compactCast() ? 86 : this.portraitHeight()).flexShrink(0)
                    Column({ space: 4 }) {
                      Text(person.Name).fontColor(this.palette.foreground).fontSize(14).maxLines(2)
                        .textOverflow({ overflow: TextOverflow.Ellipsis }).width('100%')
                      if (person.Role) {
                        Text(person.Role).fontColor(this.palette.muted).fontSize(12).maxLines(2)
                          .textOverflow({ overflow: TextOverflow.Ellipsis }).width('100%')
                      }
                    }.width(this.compactCast() ? undefined : '100%').layoutWeight(this.compactCast() ? 1 : 0)
                      .padding(this.compactCast() ? { left: 10, right: 6 } : { top: 4 })
                  }.width('100%').height(this.castHeight()).hitTestBehavior(HitTestMode.None)
                }.width('100%').height(this.castHeight()).padding(0).borderRadius(12)
                  .backgroundColor(this.amoled ? this.palette.amoledBackground : this.palette.surface)
                  .accessibilityText(person.Name).accessibilityDescription(person.Role ?? '').onClick(this.personAction(person))
              }.width(this.castWidth())
            }, (person: Person, index: number) => `${this.castRevision}:${index}:${person.Id}`)
          }.listDirection(Axis.Horizontal).height(this.castHeight()).width('100%').scrollBar(BarState.Off)
        }.width('100%').padding(16).borderRadius(20).backgroundColor((this.amoled ? this.palette.amoledBackground : this.palette.raised)).alignItems(HorizontalAlign.Start)
      }
    }.width('100%').alignItems(HorizontalAlign.Start)
  }
}
