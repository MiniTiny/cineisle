import { PosterImagePolicy } from '../utils/PosterOptions';
import { UiPalette } from '../utils/UiPalette';
import { UiLayout } from '../utils/UiLayout';
import { MediaIdentity } from '../utils/MediaIdentity';
import { MediaItem } from '../model/Models';
import { CachedImage } from './CachedImage';
import { canQuickPlay, episodeTitle, playbackPercent, posterTarget, unplayedCount } from '../utils/MediaPresentation';
import { text } from '../utils/Strings';

@Component
export struct MediaCard {
  @StorageLink('cineIslePalette') palette: UiPalette = new UiPalette();
  @StorageLink('cineIsleFontScale') fontScale: number = 1;
  @StorageLink('cineIsleDownloadedIds') downloadedIds: string[] = [];
  @Prop item: MediaItem;
  @Prop wide: boolean = false;
  @Prop seasonEpisode: boolean = false;
  @Prop highlighted: boolean = false;
  onSelect: (item: MediaItem) => void = () => {};
  onPlay: ((item: MediaItem) => void) | undefined = undefined;
  onReason: ((item: MediaItem) => void) | undefined = undefined;
  onLongPress: ((item: MediaItem) => void) | undefined = undefined;

  private hold(): void {
    if (this.onLongPress) { this.onLongPress(this.item); }
    else { this.onReason?.(this.item); }
  }

  private downloaded(): boolean {
    return (this.item.Type === 'Movie' || this.item.Type === 'Episode') &&
      this.downloadedIds.includes(MediaIdentity.key(this.item.Id));
  }

  private cardTitle(): string {
    if (this.item.Type === 'Episode' && this.item.SeriesName?.trim()) {
      return this.item.SeriesName;
    }
    return this.item.Name;
  }

  private artworkDescription(): string {
    if (this.wide && this.item.Type === 'Episode') { return text('artwork_still'); }
    return posterTarget(this.item, this.wide).backdrop ? text('artwork_backdrop') : text('artwork_poster');
  }

  private typeLabel(): Resource {
    switch (this.item.Type) {
      case 'Movie': return $r('app.string.media_movie');
      case 'Series': return $r('app.string.media_series');
      case 'Episode': return $r('app.string.media_episode');
      case 'Season': return $r('app.string.media_season');
      case 'BoxSet': return $r('app.string.media_collection');
      default: return $r('app.string.media_video');
    }
  }

  build() {
    Column({ space: 4 }) {
      Stack() {
        CachedImage({ imageId: posterTarget(this.item, this.wide).id, tag: posterTarget(this.item, this.wide).tag ?? '',
          backdrop: posterTarget(this.item, this.wide).backdrop, pixelWidth: this.wide ? PosterImagePolicy.largeWidthPx : PosterImagePolicy.mediumWidthPx,
          label: this.item.Name, artworkDescription: this.artworkDescription(), allowImageDrag: false })
          .width('100%').aspectRatio(this.wide ? 16 / 9 : 2 / 3)
        if (this.highlighted) {
          Column() {}
            .width('100%').height('100%').position({ x: 0, y: 0 })
            .border({ width: 3, color: this.palette.accent, radius: 8 })
            .hitTestBehavior(HitTestMode.None).accessibilityLevel('no')
        }
        if (this.item.UserData?.Played || unplayedCount(this.item) > 0 || this.downloaded()) {
          Row() {
            if (this.downloaded()) {
              Image($r('app.media.detail_download')).colorFilter(this.palette.filter(this.palette.dynamic ? this.palette.accent : undefined))
                .width(22).height(22).padding(3).backgroundColor(this.palette.selected).borderRadius(11)
                .accessibilityText($r('app.string.download_complete'))
            }
            if (unplayedCount(this.item) > 0) {
              Text(unplayedCount(this.item).toString()).fontSize(12).fontWeight(FontWeight.Medium)
                .fontColor(this.palette.onAction).padding({ left: 6, right: 6, top: 3, bottom: 3 })
                .backgroundColor(this.palette.action).borderRadius(12).maxLines(1)
                .constraintSize({ maxWidth: '70%' }).textOverflow({ overflow: TextOverflow.Ellipsis })
                .accessibilityText($r('app.string.unplayed_episode_count', unplayedCount(this.item)))
            }
            Blank()
            if (this.item.UserData?.Played) {
              Image($r('app.media.nav_check_active')).colorFilter(this.palette.filter(this.palette.dynamic ? this.palette.accent : undefined)).width(22).height(22).padding(3).backgroundColor(this.palette.selected).borderRadius(11)
                .accessibilityText($r('app.string.watched_indicator'))
            }
          }.width('100%').padding(8).position({ x: 0, y: 0 }).hitTestBehavior(HitTestMode.None)
        }
        if (this.wide && playbackPercent(this.item) > 0) {
          Column() {
            Blank()
            Progress({ value: playbackPercent(this.item), total: 100, type: ProgressType.Linear })
              .color(this.palette.accent).backgroundColor(this.palette.selected).height(4).width('92%').margin({ bottom: 8 })
          }.width('100%').height('100%').position({ x: 0, y: 0 }).hitTestBehavior(HitTestMode.None)
        }
        if (this.wide && this.onPlay && canQuickPlay(this.item)) {
          Column() {
            Blank()
            Row() {
              Blank()
              Button({ type: ButtonType.Circle }) {
                Image($r('app.media.detail_play')).colorFilter(this.palette.filter(this.palette.dynamic ? this.palette.onAction : undefined)).width(22).height(22)
              }.width(40).height(UiLayout.buttonHeight(this.fontScale)).padding(8).backgroundColor(this.palette.action)
                .accessibilityText($r('app.string.play')).onClick(() => this.onPlay?.(this.item))
            }.width('100%').padding(12)
          }.width('100%').height('100%').position({ x: 0, y: 0 })
        }
      }.width('100%').aspectRatio(this.wide ? 16 / 9 : 2 / 3)
      if (this.item.Type === 'Episode' && this.cardTitle() !== episodeTitle(this.item, text)) {
        Column({ space: this.wide ? 4 : 0 }) {
          Text(this.cardTitle()).fontSize(14).fontColor(this.palette.foreground).maxLines(this.wide ? 2 : 1)
            .height((this.wide ? 40 : 22) * this.fontScale).textOverflow({ overflow: TextOverflow.Ellipsis }).width('100%')
          Text(episodeTitle(this.item, text)).fontSize(12).fontColor(this.palette.muted).maxLines(this.wide ? 2 : 1)
            .height((this.wide ? 32 : 18) * this.fontScale).textOverflow({ overflow: TextOverflow.Ellipsis }).width('100%')
        }.width('100%')
      } else {
        Text(this.cardTitle()).fontSize(14).fontColor(this.palette.foreground).maxLines(2).height(40 * this.fontScale)
          .textOverflow({ overflow: TextOverflow.Ellipsis }).width('100%')
      }
      if (this.wide && this.item.Type === 'Episode') {
        if (this.seasonEpisode && this.item.MissingEpisode === true) {
          Text($r('app.string.episode_missing')).fontSize(13).fontColor(this.palette.danger).width('100%')
        }
        if (this.seasonEpisode && this.item.Overview?.trim()) {
          Text(this.item.Overview?.trim() ?? '').fontSize(13).fontColor(this.palette.muted)
            .maxLines(3).textOverflow({ overflow: TextOverflow.Ellipsis }).width('100%')
        }
      } else if (!this.wide) {
        Row() {
          Text(this.item.ProductionYear?.toString() ?? this.typeLabel()).fontSize(12).fontColor(this.palette.muted)
          Blank()
          if (this.item.CommunityRating) { Text(this.item.CommunityRating.toFixed(1)).fontSize(12).fontColor(this.palette.warm) }
        }.width('100%')
      }
    }.width('100%').alignItems(HorizontalAlign.Start).onClick(() => this.onSelect(this.item))
      .gesture(LongPressGesture().onAction(() => this.hold()))
  }
}
