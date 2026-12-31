import { NodeController, BuilderNode, FrameNode } from '@ohos.arkui.node';
import { UIContext } from '@ohos.arkui.UIContext';
import { SystemCaptions } from '../service/SystemCaptions';
import { CaptionRenderStyle, captionRenderStyle, needsCaptionRaster } from '../utils/CaptionStyle';
import { captionShadows } from '../utils/CaptionUI';
import { StyledSubtitleFrame, StyledSubtitleBounds, styledSubtitleBounds } from '../utils/StyledSubtitle';
import { EMPTY_SUBTITLE_RUNS, SubtitleRun, EMPTY_POSITIONED_SUBTITLES, PositionedSubtitle } from '../utils/InlineSubtitle';
import { EMPTY_SUBTITLE_PARAGRAPHS, SubtitleParagraphSpan } from '../utils/SubtitleParagraph';
import { PositionedCaption } from './PositionedCaption';
import { RichCaption } from './RichCaption';

// PiP can scale its content independently of the system corner mask. Reserve
// 5% of the short edge on each side so the inset scales with the visible window.
const webVttCornerInsetFraction: number = 0.05;

export class PiPSubtitleParams {
  text: string;
  revision: string = '';
  fontSize: number;
  maxLines: number;
  bottom: number;
  style: CaptionRenderStyle;
  shadows: ShadowOptions[] = [];
  frame: StyledSubtitleFrame | undefined;
  bounds: StyledSubtitleBounds | undefined;
  runs: SubtitleRun[] = EMPTY_SUBTITLE_RUNS;
  paragraphs: SubtitleParagraphSpan[] = EMPTY_SUBTITLE_PARAGRAPHS;
  positioned: PositionedSubtitle[] = EMPTY_POSITIONED_SUBTITLES;
  inset: number = 0;
  width: number = 0;
  height: number = 0;
  constructor(text: string, fontSize: number, maxLines: number, bottom: number, style: CaptionRenderStyle) {
    this.text = text; this.fontSize = fontSize; this.maxLines = maxLines; this.bottom = bottom; this.style = style;
  }
}

@Builder
function pipSubtitleBuilder(params: PiPSubtitleParams) {
  Stack({ alignContent: Alignment.Bottom }) {
    if (params.frame && params.bounds) {
      Stack({ alignContent: Alignment.TopStart }) {
        Image(params.frame.bitmap).id('pipAssSubtitle').objectFit(ImageFit.Fill)
          .width(params.bounds.width).height(params.bounds.height).position({ x: params.bounds.left, y: params.bounds.top })
      }.width('100%').height('100%').clip(true)
    }
    if (params.text) {
      Column() {
        if (params.runs.length) {
          RichCaption({ runs: params.runs, paragraphs: params.paragraphs, captionStyle: params.style, fontSize: params.fontSize,
            limit: params.maxLines, revision: params.revision, identifier: 'pipTextSubtitle', padX: 6, padY: 3, radius: 4 }).width('100%')
        } else {
        Text(params.text).fontColor(params.style.foreground).fontSize(params.style.system ? `${params.fontSize}vp` : params.fontSize).textAlign(TextAlign.Center)
          .fontFamily(params.style.family).textShadow(params.shadows)
          .maxLines(params.maxLines).textOverflow({ overflow: TextOverflow.Ellipsis })
          .backgroundColor(params.style.background).borderRadius(4).padding({ left: 6, right: 6, top: 3, bottom: 3 }).width('100%')
        }
      }.padding(2).backgroundColor(params.style.window).margin({ bottom: params.bottom }).width('94%')
    }
    if (params.positioned.length) {
      Stack({ alignContent: Alignment.TopStart }) {
        ForEach(params.positioned, (cue: PositionedSubtitle) => {
          PositionedCaption({ cue: cue, captionStyle: params.style, fontSize: params.fontSize,
            canvasWidth: params.width, canvasHeight: params.height, identifier: `pipPositionedSubtitle-${cue.id}` })
        }, (cue: PositionedSubtitle): string => JSON.stringify(cue))
      }.width(params.width).height(params.height).position({ x: params.inset, y: params.inset }).clip(true)
    }
  }.width('100%').height('100%').hitTestBehavior(HitTestMode.None)
}

// A PiP window has its own UIContext. Never attach the page's existing subtitle node here.
export class PiPSubtitleController extends NodeController {
  private node: BuilderNode<[PiPSubtitleParams]> | undefined = undefined;
  private context: UIContext | undefined = undefined;
  private value: string = '';
  private revision: string = '';
  private runs: SubtitleRun[] = EMPTY_SUBTITLE_RUNS;
  private paragraphs: SubtitleParagraphSpan[] = EMPTY_SUBTITLE_PARAGRAPHS;
  private positioned: PositionedSubtitle[] = EMPTY_POSITIONED_SUBTITLES;
  private frame: StyledSubtitleFrame | undefined;
  private width: number = 0;
  private fontSize: number = 14;
  private maxLines: number = 4;
  private bottom: number = 8;
  private closed: boolean = false;
  private failed: boolean = false;
  private redrawTimer: number | undefined = undefined;
  private stopCaptions: (() => void) | undefined = undefined;
  private style: CaptionRenderStyle = captionRenderStyle(SystemCaptions.snapshot().config, '#AA000000');
  private height: number = 0;
  private failure: () => void;

  constructor(failure: () => void) { super(); this.failure = failure; }
  get isReleased(): boolean { return this.node === undefined; }

  private params(context: UIContext): PiPSubtitleParams {
    const size = this.fontSize * this.style.scale;
    // Keep the normal line cap, but let enlarged captions use the available height.
    // Applying the original 45% budget again after scaling needlessly drops a line.
    const available = this.height - this.bottom - 10; // Column padding and text padding.
    const lines = this.height > 0 ? Math.max(1, Math.min(this.maxLines, Math.floor(available / (size * 1.4)))) : this.maxLines;
    const params = new PiPSubtitleParams(this.value, size, lines, this.bottom, this.style);
    params.shadows = captionShadows(this.style.edge, context);
    params.revision = this.revision; params.positioned = this.positioned;
    params.runs = needsCaptionRaster(this.style) && this.value && !this.runs.length ?
      [new SubtitleRun(this.value)] : this.runs;
    // All cues of a WebVTT track share one viewport, including numbered and auto lines.
    // Recompute from the window on each update, never from the last inset dimensions.
    if (this.positioned.length && this.positioned.every((cue: PositionedSubtitle): boolean => cue.webvtt !== undefined)) {
      params.inset = Math.min(this.width, this.height) * webVttCornerInsetFraction;
    }
    params.width = this.width - 2 * params.inset;
    params.height = this.height - 2 * params.inset;
    params.paragraphs = this.paragraphs;
    params.frame = this.frame;
    params.bounds = this.frame ? styledSubtitleBounds(this.frame, this.width, this.height, false) : undefined;
    return params;
  }
  private reportFailure(): void { if (!this.failed) { this.failed = true; this.failure(); } }

  makeNode(context: UIContext): FrameNode | null {
    if (this.closed) { return null; }
    if (!context) { this.reportFailure(); return null; }
    // A new container may belong to a different window instance, even when reusing PiPController.
    if (!this.releaseNode()) { return null; }
    try {
      this.context = context; this.node = new BuilderNode<[PiPSubtitleParams]>(context);
      this.node.build(wrapBuilder(pipSubtitleBuilder), this.params(context));
      const frame = this.node.getFrameNode();
      if (!frame) { throw new Error('subtitle_node_unavailable'); }
      this.stopCaptions = SystemCaptions.observe((state) => { if (!this.closed && this.node) { const style = captionRenderStyle(state.config, '#AA000000'); if (JSON.stringify(style) !== JSON.stringify(this.style)) { this.style = style; this.update(); } } });
      this.failed = false; return frame;
    } catch (e) { this.reportFailure(); this.releaseNode(); return null; }
  }

  setText(value: string, runs: SubtitleRun[] = EMPTY_SUBTITLE_RUNS, positioned: PositionedSubtitle[] = EMPTY_POSITIONED_SUBTITLES, revision: string = '',
    paragraphs: SubtitleParagraphSpan[] = EMPTY_SUBTITLE_PARAGRAPHS): void {
    if (this.closed || (value === this.value && runs === this.runs && positioned === this.positioned && revision === this.revision && paragraphs === this.paragraphs)) { return; }
    this.value = value; this.revision = revision; this.runs = runs; this.positioned = positioned; this.paragraphs = paragraphs; this.update();
  }

  setFrame(frame: StyledSubtitleFrame | undefined): void {
    if (this.closed || frame === this.frame) { return; }
    this.frame = frame; this.update();
  }

  aboutToResize(size: Size): void {
    if (this.closed || !Number.isFinite(size.width) || !Number.isFinite(size.height) || size.width <= 0 || size.height <= 0) { return; }
    const previousHeight = this.height; const previousWidth = this.width; this.height = size.height; this.width = size.width;
    const fontSize = Math.max(10, Math.min(18, Math.round(size.width * 0.05)));
    const maxLines = Math.max(1, Math.min(4, Math.floor(size.height * 0.45 / (fontSize * 1.4))));
    const bottom = Math.max(6, Math.min(12, Math.round(size.height * 0.05)));
    if (fontSize === this.fontSize && maxLines === this.maxLines && bottom === this.bottom && previousHeight === size.height && previousWidth === size.width) { return; }
    this.fontSize = fontSize; this.maxLines = maxLines; this.bottom = bottom; this.update();
  }

  private cancelRedraw(): void {
    if (this.redrawTimer !== undefined) {
      clearTimeout(this.redrawTimer);
      this.redrawTimer = undefined;
    }
  }

  private update(allowRetry: boolean = true): void {
    this.cancelRedraw();
    const node = this.node; const context = this.context;
    if (!node || !context || this.closed) { return; }
    try {
      context.runScopedTask(() => { node.update(this.params(context)); });
      this.failed = false;
    } catch (e) {
      // A paused player may never publish another cue. Retry once on the next
      // event turn, reading current parameters without retaining the old bitmap.
      if (allowRetry && !this.closed && this.node === node && this.context === context) {
        const timer: number = setTimeout(() => {
          if (this.redrawTimer !== timer || this.node !== node || this.context !== context || this.closed) { return; }
          this.redrawTimer = undefined;
          this.update(false);
        }, 0);
        this.redrawTimer = timer;
      }
      this.reportFailure();
    }
  }

  aboutToDisappear(): void { this.releaseNode(); }

  private releaseNode(): boolean {
    this.cancelRedraw();
    this.context = undefined;
    this.stopCaptions?.(); this.stopCaptions = undefined;
    try { this.node?.dispose(); this.node = undefined; return true; }
    catch (e) { this.reportFailure(); return false; }
  }

  dispose(): void {
    if (!this.closed) { this.setText(''); this.setFrame(undefined); this.closed = true; }
    this.value = ''; this.revision = ''; this.runs = EMPTY_SUBTITLE_RUNS; this.paragraphs = EMPTY_SUBTITLE_PARAGRAPHS; this.positioned = EMPTY_POSITIONED_SUBTITLES; this.frame = undefined; this.releaseNode();
  }
}
