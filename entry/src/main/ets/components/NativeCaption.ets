import { SubtitleRun } from '../utils/InlineSubtitle';
import { EMPTY_SUBTITLE_PARAGRAPHS, SubtitleParagraphSpan } from '../utils/SubtitleParagraph';
import { CaptionRenderStyle, captionWindowInsetPx, captionWindowVisible } from '../utils/CaptionStyle';
import { CaptionRasterizer, CaptionPicture, captionRequest } from '../utils/CaptionRasterizer';
import { SubtitleMetrics } from '../utils/SubtitleMetrics';
import { CaptionRenderLimits } from '../utils/SubtitleLimits';
import { text } from '../utils/Strings';

// Each main/PiP instance owns its UIContext, measured width, asynchronous jobs and pixel-map references.
@Component
export struct NativeCaption {
  @Prop @Watch('schedule') runs: SubtitleRun[] = [];
  @Prop @Watch('schedule') paragraphs: SubtitleParagraphSpan[] = EMPTY_SUBTITLE_PARAGRAPHS;
  @Prop @Watch('schedule') captionStyle: CaptionRenderStyle = new CaptionRenderStyle();
  @Prop @Watch('schedule') fontSize: number = 20;
  @Prop @Watch('schedule') limit: number = CaptionRenderLimits.maxLines;
  @Prop @Watch('schedule') availableWidth: number = 0;
  @Prop identifier: string = '';
  @Prop @Watch('schedule') revision: string = '';
  @Prop padX: number = 8;
  @Prop padY: number = 8;
  @Prop radius: number = 0;
  @Prop stretch: boolean = true;
  @StorageLink('cineIsleFontScale') @Watch('schedule') fontScale: number = 1;
  @State picture: CaptionPicture | undefined = undefined;
  @State issue: boolean = false;
  @State measuredWidth: number = 0;
  private visible: boolean = false;
  private desiredKey: string = '';
  private metrics: SubtitleMetrics = new SubtitleMetrics();
  private raster: CaptionRasterizer | undefined;

  aboutToAppear(): void {
    this.visible = true;
    this.desiredKey = '';
    this.raster = new CaptionRasterizer((picture: CaptionPicture | undefined) => { this.picture = picture; }, () => { this.issue = true; });
    this.schedule();
  }
  aboutToDisappear(): void { this.visible = false; this.raster?.close(); this.raster = undefined; }
  private schedule(): void {
    if (!this.visible || !this.raster) { return; }
    const width = (this.stretch ? this.measuredWidth : this.availableWidth) - this.padX * 2;
    if (!this.runs.length || !Number.isFinite(width) || width <= 0) {
      this.issue = false;
      this.desiredKey = '';
      this.raster.clear();
      return;
    }
    try {
      const intrinsic = !this.stretch || captionWindowVisible(this.captionStyle);
      const request = captionRequest(this.runs, this.captionStyle, this.fontSize, width, this.limit, intrinsic,
        this.getUIContext(), this.metrics, this.fontScale, this.revision, this.paragraphs);
      const key = JSON.stringify(request);
      if (key !== this.desiredKey) { this.desiredKey = key; this.issue = false; }
      this.raster.request(request);
    } catch (e) { this.raster.clear(); this.issue = true; }
  }
  private windowInsetPx(): number {
    const context = this.getUIContext();
    const available = this.stretch ? this.measuredWidth : this.availableWidth;
    return captionWindowInsetPx(context.vp2px(this.fontSize), this.picture?.layoutWidth ?? 0, context.vp2px(available));
  }

  // Anchored cues size their container to the picture. Extra window padding
  // affects the anchor but must never feed back into the width used to wrap.
  private sidePaddingVp(): number {
    if (this.stretch || !this.picture || !captionWindowVisible(this.captionStyle)) { return this.padX; }
    return Math.max(this.padX, this.getUIContext().px2vp(this.windowInsetPx()));
  }

  private layoutLeftVp(): number {
    if (!this.stretch || !captionWindowVisible(this.captionStyle)) { return 0; }
    const width = this.getUIContext().px2vp(this.picture?.layoutWidth ?? 0);
    return (this.measuredWidth - width) / 2 - this.padX;
  }

  build() {
    Stack({ alignContent: Alignment.TopStart }) {
      if (this.issue) {
        Text(text('subtitle_failed')).fontColor(this.captionStyle.foreground).fontSize(this.fontSize)
      } else if (this.picture) {
        if (captionWindowVisible(this.captionStyle)) {
          Column() {}
            .width(`${this.picture.layoutWidth + this.windowInsetPx() * 2}px`).height(`${this.picture.layoutHeight}px`)
            .position({ x: this.layoutLeftVp() - this.getUIContext().px2vp(this.windowInsetPx()), y: 0 })
            .backgroundColor(this.captionStyle.window)
            .accessibilityLevel('no').hitTestBehavior(HitTestMode.None)
        }
        Image(this.picture?.bitmap).id(`${this.identifier}-image`).objectFit(ImageFit.Fill)
          .width(`${this.picture?.width ?? 0}px`).height(`${this.picture?.height ?? 0}px`)
          .position({ x: this.layoutLeftVp() - this.getUIContext().px2vp(this.picture?.halo ?? 0),
            y: this.getUIContext().px2vp(-(this.picture?.halo ?? 0)) })
          .accessibilityLevel('no').hitTestBehavior(HitTestMode.None)
      }
    }.id(this.identifier).width(this.stretch ? '100%' : this.getUIContext().px2vp(this.picture?.layoutWidth ?? 0) + this.sidePaddingVp() * 2)
      .height(this.issue ? undefined : this.getUIContext().px2vp(this.picture?.layoutHeight ?? 0) + this.padY * 2)
      .backgroundColor(this.captionStyle.system && !this.issue ? '#00000000' : this.captionStyle.background).borderRadius(this.radius)
      .padding({ left: this.sidePaddingVp(), right: this.sidePaddingVp(), top: this.padY, bottom: this.padY })
      .accessibilityText(this.issue ? text('subtitle_failed') : this.runs.map((run: SubtitleRun): string => run.text).join(''))
      .opacity(this.picture || this.issue ? 1 : 0)
      .constraintSize({ maxWidth: '100%' }).hitTestBehavior(HitTestMode.None)
      .onAreaChange((_old: Area, area: Area) => {
        const width = Number.parseFloat(String(area.width));
        if (Number.isFinite(width) && Math.abs(width - this.measuredWidth) > 0.1) { this.measuredWidth = width; this.schedule(); }
      })
  }
}
