import * as native from 'libcineisle_ass.so';
import { PositionedSubtitle, SubtitleRun } from '../utils/InlineSubtitle';
import { WebVttLayout } from '../utils/WebVttLayout';
import { WebVttBox, webVttAvailableWidth, webVttAlignment, webVttBox, webVttWindowBox, webVttRenderRuns } from '../utils/WebVttPosition';
import { CaptionRenderStyle } from '../utils/CaptionStyle';
import { CaptionRasterizer, CaptionPicture, captionRequest, captionArgb } from '../utils/CaptionRasterizer';
import { SubtitleMetrics } from '../utils/SubtitleMetrics';
import { CaptionRenderLimits } from '../utils/SubtitleLimits';
import { text } from '../utils/Strings';

interface WebVttRenderJob {
  layout: WebVttLayout;
  width: number;
  height: number;
  fontPx: number;
  request: native.NativeCaptionRequest;
  box?: WebVttBox;
}
// Main and PiP own separate jobs, native pictures and window pixel conversions.
@Component
export struct WebVttCaption {
  @Prop @Watch('schedule') cue: PositionedSubtitle = new PositionedSubtitle(0, '', [], 5);
  @Prop @Watch('schedule') captionStyle: CaptionRenderStyle = new CaptionRenderStyle();
  @Prop @Watch('schedule') fontSize: number = 20;
  @Prop @Watch('schedule') canvasWidth: number = 0;
  @Prop @Watch('schedule') canvasHeight: number = 0;
  @Prop identifier: string = '';
  @StorageLink('cineIsleFontScale') @Watch('schedule') fontScale: number = 1;
  @State picture: CaptionPicture | undefined = undefined;
  @State box: WebVttBox | undefined = undefined;
  @State windowBox: WebVttBox | undefined = undefined;
  @State issue: boolean = false;
  private visible: boolean = false;
  private desiredKey: string = '';
  private job: WebVttRenderJob | undefined;
  private metrics: SubtitleMetrics = new SubtitleMetrics();
  private raster: CaptionRasterizer | undefined;

  aboutToAppear(): void {
    this.visible = true; this.desiredKey = '';
    this.raster = new CaptionRasterizer((picture: CaptionPicture | undefined) => { this.accept(picture); },
      () => { this.issue = true; });
    this.schedule();
  }
  aboutToDisappear(): void {
    this.visible = false; this.job = undefined; this.raster?.close(); this.raster = undefined;
  }
  private schedule(): void {
    if (!this.visible || !this.raster) { return; }
    if (!this.cue.webvtt || !this.cue.text || this.canvasWidth <= 0 || this.canvasHeight <= 0) {
      this.job = undefined; this.desiredKey = ''; this.issue = false; this.raster.clear(); return;
    }
    try {
      const context = this.getUIContext();
      const fontPx = this.captionStyle.system ? context.vp2px(this.fontSize) : context.vp2px(this.fontSize * this.fontScale);
      const width = Math.round(context.vp2px(this.canvasWidth)); const height = Math.round(context.vp2px(this.canvasHeight));
      const layout = this.cue.webvtt.copy();
      const available = webVttAvailableWidth(layout, width, fontPx);
      if (available <= 0) { this.job = undefined; this.desiredKey = ''; this.issue = false; this.raster.clear(); return; }
      const runs = webVttRenderRuns(this.cue.runs.length ? this.cue.runs : [new SubtitleRun(this.cue.text)], fontPx);
      const request = captionRequest(runs, this.captionStyle, this.fontSize, context.px2vp(available), CaptionRenderLimits.maxLines,
        false, context, this.metrics, this.fontScale, this.cue.revision, [], webVttAlignment(layout));
      // Reflow and resize can leave glyphs and raster width unchanged. Even with
      // fixed CSS glyph sizes, the base font determines the cue window padding.
      request.revision = JSON.stringify([this.cue.revision, layout, width, height, fontPx]);
      request.runs.forEach((run: native.NativeCaptionRun, index: number): void => {
        if (!runs[index].background) { run.background = captionArgb(this.captionStyle.background); }
      });
      const job: WebVttRenderJob = { layout: layout, width: width, height: height, fontPx: fontPx, request: request };
      const key = JSON.stringify(job);
      if (key === this.desiredKey) { return; }
      this.desiredKey = key; this.job = job; this.issue = false; this.raster.request(request);
    } catch (e) { this.job = undefined; this.desiredKey = ''; this.raster.clear(); this.issue = true; }
  }
  private accept(picture: CaptionPicture | undefined): void {
    this.picture = undefined; this.box = undefined; this.windowBox = undefined;
    if (!picture) { return; }
    const job = this.job;
    if (!job || !this.visible) { this.discard(picture); return; }
    try {
      if (!job.box) {
        if (picture.firstLineHeight === undefined || picture.longestLineWidth === undefined) { throw new Error('subtitle_failed'); }
        job.box = webVttBox(job.layout, job.width, job.height, job.fontPx,
          picture.layoutHeight, picture.firstLineHeight, picture.longestLineWidth);
        if (!job.box) { this.discard(picture); return; }
        if (job.box.width !== picture.layoutWidth) {
          this.discard(picture);
          const request: native.NativeCaptionRequest = { revision: job.request.revision, alignment: job.request.alignment,
            outlineWidthPx: job.request.outlineWidthPx,
            width: job.box.width, maxLines: job.request.maxLines, intrinsic: false,
            runs: job.request.runs, shadows: job.request.shadows };
          this.raster?.request(request); return;
        }
      }
      this.windowBox = webVttWindowBox(job.box, job.width, job.fontPx);
      this.box = job.box; this.picture = picture;
    } catch (e) { this.discard(picture); this.issue = true; }
  }
  private discard(picture: CaptionPicture): void {
    // Measurement maps never enter ArkUI. Published maps keep ArkUI's existing ownership contract.
    picture.bitmap.release().catch(() => {});
  }
  build() {
    Stack({ alignContent: Alignment.TopStart }) {
      if (this.issue) {
        Text(text('subtitle_failed')).fontColor(this.captionStyle.foreground).fontSize(this.fontSize)
      } else if (this.picture && this.box) {
        if (this.windowBox && (captionArgb(this.captionStyle.window) >>> 24) !== 0) {
          Column() {}
            .width(`${this.windowBox.width}px`).height(`${this.picture.layoutHeight}px`)
            .position({ x: this.getUIContext().px2vp(this.windowBox.left), y: this.getUIContext().px2vp(this.windowBox.top) })
            .backgroundColor(this.captionStyle.window)
        }
        Stack({ alignContent: Alignment.TopStart }) {
          Image(this.picture?.bitmap).id(`${this.identifier}-image`).objectFit(ImageFit.Fill)
            .width(`${this.picture?.width ?? 0}px`).height(`${this.picture?.height ?? 0}px`)
            .position({ x: this.getUIContext().px2vp(-(this.picture?.halo ?? 0)), y: this.getUIContext().px2vp(-(this.picture?.halo ?? 0)) })
            .accessibilityLevel('no').hitTestBehavior(HitTestMode.None)
        }.width(`${this.picture?.layoutWidth ?? 0}px`).height(`${this.picture?.layoutHeight ?? 0}px`)
          .position({ x: this.getUIContext().px2vp(this.box?.left ?? 0), y: this.getUIContext().px2vp(this.box?.top ?? 0) })
      }
    }.id(this.identifier).width(this.canvasWidth).height(this.canvasHeight)
      .accessibilityText(this.issue ? text('subtitle_failed') : this.cue.text)
      .hitTestBehavior(HitTestMode.None)
  }
}
