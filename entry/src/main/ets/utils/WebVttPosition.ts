/* WebVTT Canvas positioning adapted from AndroidX Media3 1.2.1 (Apache-2.0).
 * See rawfile/third_party/webvtt/notice.txt. All dimensions here are window pixels. */
import { WebVttLayout } from './WebVttLayout';
import { SubtitleRun } from './InlineSubtitle';
import { CaptionRenderLimits } from './SubtitleLimits';

export interface WebVttBox { left: number; top: number; width: number }
export function webVttAlignment(layout: WebVttLayout): 'start' | 'center' | 'end' {
  return layout.verticalType === WebVttLayout.unset ? layout.alignment : 'center';
}
function horizontalPadding(fontPx: number): number {
  return Math.trunc(Math.fround(Math.fround(fontPx * 0.125) + 0.5));
}
export function webVttAvailableWidth(layout: WebVttLayout, canvasWidthPx: number, fontPx: number): number {
  if (!Number.isFinite(canvasWidthPx) || canvasWidthPx <= 0 || !Number.isFinite(fontPx) || fontPx <= 0) {
    throw new Error('subtitle_failed');
  }
  return Math.trunc(Math.fround((Math.trunc(canvasWidthPx) - horizontalPadding(fontPx) * 2) * layout.size));
}
// StaticLayout first measures at availableWidth, then paints at the padded/clamped width.
// Its measured height and first line remain the inputs for vertical placement.
export function webVttBox(layout: WebVttLayout, canvasWidthPx: number, canvasHeightPx: number, fontPx: number,
  measuredHeightPx: number, firstLineHeightPx: number, longestLineWidthPx: number): WebVttBox | undefined {
  if (![canvasHeightPx, measuredHeightPx, firstLineHeightPx, longestLineWidthPx].every((n: number): boolean => Number.isFinite(n)) ||
    canvasHeightPx <= 0 || measuredHeightPx <= 0 || firstLineHeightPx < 0 || longestLineWidthPx < 0) { throw new Error('subtitle_failed'); }
  const available = webVttAvailableWidth(layout, canvasWidthPx, fontPx);
  if (available <= 0) { return undefined; }
  const canvasWidth = Math.trunc(canvasWidthPx); const canvasHeight = Math.trunc(canvasHeightPx);
  const height = Math.ceil(measuredHeightPx); const firstLine = Math.ceil(firstLineHeightPx);
  let width = Math.max(available, Math.ceil(longestLineWidthPx)) + horizontalPadding(fontPx) * 2;
  const vertical = layout.verticalType !== WebVttLayout.unset;
  let left: number;
  if (vertical) { left = Math.trunc((canvasWidth - width) / 2); }
  else {
    const anchor = Math.round(Math.fround(canvasWidth * layout.position));
    left = layout.positionAnchor === 2 ? anchor - width : layout.positionAnchor === 1 ? Math.trunc((anchor * 2 - width) / 2) : anchor;
    left = Math.max(left, 0); width = Math.min(left + width, canvasWidth) - left;
  }
  if (width <= 0) { return undefined; }
  let line = layout.line;
  let lineAnchor = layout.lineAnchor;
  if (vertical && line !== undefined) {
    line = Math.fround(layout.lineType === 0 ? 1 - line : -line - 1);
    lineAnchor = lineAnchor === 0 ? 2 : lineAnchor === 2 ? 0 : lineAnchor;
  }
  let top: number;
  if (line === undefined) { top = canvasHeight - height - Math.trunc(Math.fround(canvasHeight * 0.08)); }
  else {
    if (layout.lineType === 0) {
      const anchor = Math.round(Math.fround(canvasHeight * line));
      top = lineAnchor === 2 ? anchor - height : lineAnchor === 1 ? Math.trunc((anchor * 2 - height) / 2) : anchor;
    } else {
      top = line >= 0 ? Math.round(Math.fround(line * firstLine)) :
        Math.round(Math.fround(Math.fround(line + 1) * firstLine)) + canvasHeight - height;
    }
    if (top + height > canvasHeight) { top = canvasHeight - height; }
    else if (top < 0) { top = 0; }
  }
  return { left: left, top: top, width: width };
}
// Media3 SubtitlePainter draws the window beyond both edges of the final layout.
// Clip to this window's caption canvas without changing the text or raster width.
export function webVttWindowBox(box: WebVttBox, canvasWidthPx: number, fontPx: number): WebVttBox {
  const padding = horizontalPadding(fontPx);
  const left = Math.max(0, box.left - padding);
  const right = Math.min(canvasWidthPx, box.left + box.width + padding);
  return { left: left, top: box.top, width: right - left };
}
// Keep authored zero sizes in the parser; only the Drawing boundary needs a positive minimum.
export function webVttRenderRuns(runs: SubtitleRun[], baseFontPx: number): SubtitleRun[] {
  if (!Number.isFinite(baseFontPx) || baseFontPx <= 0) { throw new Error('subtitle_failed'); }
  return runs.map((run: SubtitleRun): SubtitleRun => {
    const size = run.sizePx ?? Math.fround(baseFontPx * (run.sizeScale ?? 1));
    if (!Number.isFinite(size) || size < 0 || size > CaptionRenderLimits.maximumFontSizePx) { throw new Error('subtitle_failed'); }
    const result = new SubtitleRun(run.text, run);
    result.sizePx = Math.max(CaptionRenderLimits.minimumFontSizePx, size);
    if (size === 0) {
      result.color = '#00000000';
      result.background = '#00000000';
      result.underline = false;
    }
    return result;
  });
}
