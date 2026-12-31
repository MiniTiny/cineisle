import { CaptionRenderLimits } from './SubtitleLimits';
import * as native from 'libcineisle_ass.so';
import image from '@ohos.multimedia.image';
import { UIContext } from '@ohos.arkui.UIContext';
import { InlineSubtitleImage, SubtitleRun } from './InlineSubtitle';
import { EMPTY_SUBTITLE_PARAGRAPHS, SubtitleParagraphSpan, SubtitleParagraphLimits } from './SubtitleParagraph';
import { SubtitleMetrics } from './SubtitleMetrics';
import { CaptionColor, CaptionRenderStyle, captionColor } from './CaptionStyle';
import { captionEdgeWidthPx, captionShadows } from './CaptionUI';
import { subtitlePixelMapInput } from './SubtitleBitmapPixels';

export interface CaptionPicture {
  bitmap: image.PixelMap;
  width: number; height: number; layoutWidth: number; layoutHeight: number; halo: number;
  firstLineHeight?: number; longestLineWidth?: number;
}
export function captionArgb(value: CaptionColor): number {
  let hex = (captionColor(value) ?? '#FFFFFFFF').slice(1);
  if (hex.length === 3 || hex.length === 4) { hex = hex.split('').map((v: string): string => v + v).join(''); }
  if (hex.length === 6) { hex = 'FF' + hex; }
  return Number.parseInt(hex, 16);
}
export function captionRequest(runs: SubtitleRun[], style: CaptionRenderStyle, size: number, width: number,
  maxLines: number, intrinsic: boolean, context: UIContext, metrics: SubtitleMetrics, fontScale?: number, revision: string = '',
    paragraphs: SubtitleParagraphSpan[] = EMPTY_SUBTITLE_PARAGRAPHS,
    alignment?: 'start' | 'center' | 'end'): native.NativeCaptionRequest {
  if (!Number.isFinite(width) || width <= 0 || !Number.isFinite(size) || size <= 0 ||
    !Number.isInteger(maxLines) || maxLines < 1 || maxLines > CaptionRenderLimits.maxLines || (fontScale !== undefined && (!Number.isFinite(fontScale) || fontScale <= 0 || fontScale > CaptionRenderLimits.maximumExplicitFontScale))) { throw new Error('subtitle_failed'); }
  const content = runs.map((run: SubtitleRun): string => run.text).join('');
  let images = 0;
  for (const run of runs) {
      if (run.sizePx !== undefined && (!Number.isFinite(run.sizePx) || run.sizePx < CaptionRenderLimits.minimumFontSizePx ||
        run.sizePx > CaptionRenderLimits.maximumFontSizePx)) { throw new Error('subtitle_failed'); }
    if (run.image !== undefined && typeof run.image !== 'boolean') { throw new Error('subtitle_failed'); }
    if (run.image) {
      images += run.text.length;
      if (!run.text.length || images > CaptionRenderLimits.maxImageSpans) { throw new Error('subtitle_failed'); }
      for (let i = 0; i < run.text.length; i++) {
        if (run.text[i] !== InlineSubtitleImage.marker) { throw new Error('subtitle_failed'); }
      }
    }
  }
  if (paragraphs.length > SubtitleParagraphLimits.maximumActiveSpans || paragraphs.some((span: SubtitleParagraphSpan): boolean =>
    !span || !Number.isInteger(span.start) || !Number.isInteger(span.end) || span.start < 0 || span.end <= span.start || span.end > content.length ||
    !['start', 'center', 'end', 'bullet', 'quote'].includes(span.kind) ||
    (span.start > 0 && content[span.start - 1] !== '\n') || (span.end < content.length && content[span.end - 1] !== '\n'))) { throw new Error('subtitle_failed'); }
  const request: native.NativeCaptionRequest = { revision: revision, width: context.vp2px(width), maxLines: maxLines, intrinsic: intrinsic,
    runs: runs.map((run: SubtitleRun): native.NativeCaptionRun => ({ text: run.text,
        family: run.family || style.family, size: run.sizePx ?? (style.system ? context.vp2px(size * (run.sizeScale ?? 1)) : fontScale === undefined ? context.fp2px(size * (run.sizeScale ?? 1)) : context.vp2px(size * (run.sizeScale ?? 1) * fontScale)),
      baseline: metrics.offset(run, style, size, context, fontScale), color: captionArgb(run.color || style.foreground), background: run.background ? captionArgb(run.background) : 0,
      bold: !!run.bold, italic: !!run.italic, underline: !!run.underline, strike: !!run.strike, image: run.image })),
    shadows: captionShadows(style.edge, context).map((shadow: ShadowOptions): native.NativeCaptionShadow => ({ color: captionArgb(shadow.color as CaptionColor),
      x: Number(shadow.offsetX ?? 0), y: Number(shadow.offsetY ?? 0),
      radius: Number(shadow.radius ?? 0) })).filter((shadow: native.NativeCaptionShadow): boolean => (shadow.color >>> 24) !== 0) };
  if (style.edge === 'uniform') {
    const outline = captionEdgeWidthPx(context);
    if (!Number.isInteger(outline) || outline < 1 || outline > CaptionRenderLimits.maxOutlineWidthPx) {
      throw new Error('subtitle_failed');
    }
    request.outlineWidthPx = outline;
  }
  if (images) { request.imageSizePx = context.vp2px(InlineSubtitleImage.sizeVp); }
    if (alignment !== undefined) {
      if (!['start', 'center', 'end'].includes(alignment)) { throw new Error('subtitle_failed'); }
      request.alignment = alignment;
    }
  if (paragraphs.length) {
    request.paragraphs = paragraphs.map((span: SubtitleParagraphSpan): native.NativeCaptionParagraphSpan => ({ start: span.start, end: span.end, kind: span.kind }));
    // Paragraph padding/markers use the caption defaults, independent of authored font/color spans.
    request.paragraphStyle = { size: style.system ? context.vp2px(size) : fontScale === undefined ? context.fp2px(size) : context.vp2px(size * fontScale),
      color: captionArgb(style.foreground) };
  }
  return request;
}
interface Job { request: native.NativeCaptionRequest; revision: number }
// One job at a time per window. Newer requests replace the queued request; late pictures never reach ArkUI.
export class CaptionRasterizer {
  private pending: Job | undefined;
  private running: boolean = false;
  private closed: boolean = false;
  private revision: number = 0;
  private key: string = '';
  private publish: (picture: CaptionPicture | undefined) => void;
  private failure: () => void;
  constructor(publish: (picture: CaptionPicture | undefined) => void, failure: () => void) { this.publish = publish; this.failure = failure; }

  request(value: native.NativeCaptionRequest): void {
    if (this.closed) { return; }
    const key = JSON.stringify(value); if (key === this.key) { return; }
    this.key = key; this.pending = { request: value, revision: ++this.revision }; this.publish(undefined);
    if (!this.running) { this.drain(); }
  }
  private current(job: Job): boolean { return !this.closed && job.revision === this.revision; }
  private async drain(): Promise<void> {
    this.running = true;
    try {
      while (!this.closed && this.pending) {
        const job = this.pending; this.pending = undefined;
        try {
          const frame = await native.renderCaption(job.request);
          if (!this.current(job)) { continue; }
          if (![frame.width, frame.height, frame.layoutWidth, frame.layoutHeight, frame.halo].every((n: number): boolean => Number.isInteger(n) && n >= 0) ||
            !frame.layoutWidth || !frame.layoutHeight || frame.width !== frame.layoutWidth + frame.halo * 2 ||
            frame.height !== frame.layoutHeight + frame.halo * 2 || frame.width * frame.height > CaptionRenderLimits.maxRasterPixels || frame.rgba.byteLength !== frame.width * frame.height * 4) { throw new Error('subtitle_failed'); }
            if ((frame.firstLineHeight !== undefined && (!Number.isFinite(frame.firstLineHeight) || frame.firstLineHeight < 0)) ||
              (frame.longestLineWidth !== undefined && (!Number.isFinite(frame.longestLineWidth) || frame.longestLineWidth < 0))) { throw new Error('subtitle_failed'); }
          const bitmap = await image.createPixelMap(subtitlePixelMapInput(frame.rgba), { size: { width: frame.width, height: frame.height },
            srcPixelFormat: image.PixelMapFormat.RGBA_8888, pixelFormat: image.PixelMapFormat.RGBA_8888,
            alphaType: image.AlphaType.PREMUL, editable: false });
          if (!this.current(job)) { await bitmap.release(); continue; }
          this.publish({ bitmap: bitmap, width: frame.width, height: frame.height,
              layoutWidth: frame.layoutWidth, layoutHeight: frame.layoutHeight, halo: frame.halo,
              firstLineHeight: frame.firstLineHeight, longestLineWidth: frame.longestLineWidth });
        } catch (e) {
          if (this.current(job)) { this.publish(undefined); this.failure(); }
        }
      }
    } finally { this.running = false; if (!this.closed && this.pending) { this.drain(); } }
  }
  clear(): void { ++this.revision; this.pending = undefined; this.key = ''; this.publish(undefined); }
  close(): void { this.closed = true; this.clear(); }
}
