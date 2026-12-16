/*
 * WebVTT cue/text semantics adapted from AndroidX Media3 1.2.1.
 * Copyright (C) 2016 The Android Open Source Project.
 * Licensed under the Apache License, Version 2.0.
 * http://www.apache.org/licenses/LICENSE-2.0
 * Full attribution/license: rawfile/third_party/webvtt/notice.txt.
 */
import { SubtitleCue, prepareSubtitleCues } from './Playback';
import { SubtitleContent, SubtitleRun, PositionedSubtitle } from './InlineSubtitle';
import { SubtitleDocumentLimits, CaptionRenderLimits } from './SubtitleLimits';
import { WebVttLayout } from './WebVttLayout';
import { subtitleDecimalDigit } from './SubtitleDecimalDigit';
import { parseWebVttCss, webVttMatchingStyles, WebVttCssLimits, WebVttCssRule, WebVttElement, WebVttWorkBudget } from './WebVttCss';

export class WebVttParseLimits {
  static readonly maximumMarkupDepth: number = 64;
  static readonly maximumSpansPerCue: number = 8192;
}
interface VttTag extends WebVttElement { start: number }
interface ClosedVttTag { tag: VttTag; end: number }
type SpanKind = 'style' | 'underline' | 'color' | 'background' | 'family' | 'relative' | 'absolute';
class VttSpan {
  constructor(public kind: SpanKind, public start: number, public end: number,
    public textValue: string = '', public numberValue: number = 0) {}
}
const CLASS_COLORS: Map<string, string> = new Map<string, string>();
for (const pair of 'white=FFFFFFFF lime=FF00FF00 cyan=FF00FFFF red=FFFF0000 yellow=FFFFFF00 magenta=FFFF00FF blue=FF0000FF black=FF000000'.split(' ')) {
  const value = pair.split('='); CLASS_COLORS.set(value[0], '#' + value[1]);
}
function trimLine(value: string): string {
  let start = 0; let end = value.length;
  while (start < end && value.charCodeAt(start) <= 0x20) { ++start; }
  while (end > start && value.charCodeAt(end - 1) <= 0x20) { --end; }
  return value.slice(start, end);
}
function supportedTag(name: string): boolean { return ['b', 'i', 'u', 'c', 'v', 'lang', 'ruby', 'rt'].includes(name); }
function startTag(expression: string, start: number): VttTag {
  expression = trimLine(expression); const space = expression.indexOf(' ');
  const voice = space < 0 ? '' : trimLine(expression.slice(space));
  const parts = (space < 0 ? expression : expression.slice(0, space)).split('.');
  // Media3's Util.split retains trailing fields; the empty class participates in matching and hash order.
  return { name: parts[0], classes: Array.from(new Set<string>(parts.slice(1))), voice: voice, start: start };
}
// Android's default HashSet iterates the hash buckets, not source class order.
interface VttClassEntry { name: string; hash: number; index: number }
function classOrder(classes: string[]): string[] {
  // Android's default HashSet grows for collisions as well as its load factor.
  // Unknown classes must participate: their collisions can change the winning color.
  const initialCapacity: number = 16;
  const loadFactor: number = 0.75;
  const collisionResizeEntries: number = 9;
  const treeCapacity: number = 64;
  const stringHashMultiplier: number = 31;
  const hashSpreadBits: number = 16;
  const entries = classes.map((name: string, index: number): VttClassEntry => {
    let hash = 0;
    for (let i = 0; i < name.length; ++i) { hash = (Math.imul(hash, stringHashMultiplier) + name.charCodeAt(i)) | 0; }
    return { name: name, hash: hash ^ (hash >>> hashSpreadBits), index: index };
  });
  let capacity = initialCapacity;
  let buckets = new Map<number, number>();
  for (let index = 0; index < entries.length; ++index) {
    const bucket = entries[index].hash & (capacity - 1);
    const count = (buckets.get(bucket) ?? 0) + 1;
    buckets.set(bucket, count);
    if ((capacity < treeCapacity && count >= collisionResizeEntries) || index + 1 > capacity * loadFactor) {
      capacity *= 2;
      buckets = new Map<number, number>();
      for (let previous = 0; previous <= index; ++previous) {
        const target = entries[previous].hash & (capacity - 1);
        buckets.set(target, (buckets.get(target) ?? 0) + 1);
      }
    }
  }
  // At64+ buckets, each supported foreground color has a distinct bucket, as
  // does each background color. Tree-bin order cannot change either paint field.
  // Below64, HashSet keeps insertion order within a bucket, including after resize.
  return entries.sort((a: VttClassEntry, b: VttClassEntry): number =>
    (a.hash & (capacity - 1)) - (b.hash & (capacity - 1)) || a.index - b.index)
    .map((entry: VttClassEntry): string => entry.name);
}
function sameRun(a: SubtitleRun, b: SubtitleRun): boolean {
  return a.bold === b.bold && a.italic === b.italic && a.underline === b.underline && a.color === b.color &&
    a.background === b.background && a.family === b.family && a.sizeScale === b.sizeScale && a.sizePx === b.sizePx;
}
class VttTextParser {
  private text: string = '';
  private spans: VttSpan[] = [];
  private stack: VttTag[] = [];
  private nested: ClosedVttTag[] = [];
  constructor(private cueId: string, private styles: WebVttCssRule[], private budget: WebVttWorkBudget) {}

  parse(markup: string): SubtitleContent {
    this.budget.spend(markup.length);
    let nextSemi = markup.indexOf(';'); let nextSpace = markup.indexOf(' ');
    for (let position = 0; position < markup.length;) {
      const character = markup[position];
      if (character === '&') {
        if (nextSemi >= 0 && nextSemi <= position) { nextSemi = markup.indexOf(';', position + 1); }
        if (nextSpace >= 0 && nextSpace <= position) { nextSpace = markup.indexOf(' ', position + 1); }
        const end = nextSemi < 0 ? nextSpace : nextSpace < 0 ? nextSemi : Math.min(nextSemi, nextSpace);
        if (end < 0) { this.text += '&'; ++position; continue; }
        const entity = markup.slice(position + 1, end);
        if (entity === 'amp') { this.text += '&'; }
        else if (entity === 'lt') { this.text += '<'; }
        else if (entity === 'gt') { this.text += '>'; }
        else if (entity === 'nbsp') { this.text += ' '; }
        if (end === nextSpace) { this.text += ' '; }
        position = end + 1; continue;
      }
      if (character !== '<') { this.text += character; ++position; continue; }
      if (position + 1 >= markup.length) { ++position; continue; }
      const begin = position; const closing = markup[begin + 1] === '/';
      const close = markup.indexOf('>', begin + 1); position = close < 0 ? markup.length : close + 1;
      const empty = markup[position - 2] === '/';
      const expressionStart = begin + (closing ? 2 : 1);
      const expressionEnd = empty ? position - 2 : position - 1;
      // Media3 rejects inverted tag bounds; slice would silently accept them as empty markup.
      if (expressionEnd < expressionStart) { throw new Error('subtitle_failed'); }
      const expression = markup.slice(expressionStart, expressionEnd);
      const clean = trimLine(expression); if (!clean) { continue; }
      const name = clean.split(/[ .]/)[0]; if (!supportedTag(name)) { continue; }
      if (closing) {
        while (this.stack.length) {
          const tag = this.stack.pop()!; this.applyTag(tag);
          if (this.stack.length) { this.nested.push({ tag: tag, end: this.text.length }); }
          else { this.nested = []; }
          if (tag.name === name) { break; }
        }
      } else if (!empty) {
        if (this.stack.length >= WebVttParseLimits.maximumMarkupDepth) { throw new Error('subtitle_failed'); }
        this.stack.push(startTag(expression, this.text.length));
      }
    }
    // Like Media3, unclosed tags are applied without adding new closed rt elements.
    while (this.stack.length) { this.applyTag(this.stack.pop()!); }
    this.applyTag({ name: '', classes: [], voice: '', start: 0 });
    return new SubtitleContent(this.text, this.runs());
  }
  private add(kind: SpanKind, start: number, end: number, text: string = '', number: number = 0, replace: boolean = false): void {
    if (start < 0 || end < start || end > this.text.length) { throw new Error('subtitle_failed'); }
    if (start === end) { return; }
    if (replace) {
      this.budget.spend(this.spans.length);
      this.spans = this.spans.filter((span: VttSpan): boolean => span.kind !== kind || span.start !== start || span.end !== end);
    }
    if (this.spans.length >= WebVttParseLimits.maximumSpansPerCue) { throw new Error('subtitle_failed'); }
    this.spans.push(new VttSpan(kind, start, end, text, number));
  }
  private applyTag(tag: VttTag): void {
    if (tag.name === 'rt') { return; }
    let end = this.text.length;
    if (tag.name === 'b' || tag.name === 'i') { this.add('style', tag.start, end, '', tag.name === 'b' ? 1 : 2); }
    else if (tag.name === 'u') { this.add('underline', tag.start, end); }
    else if (tag.name === 'c') {
      for (const name of classOrder(tag.classes)) {
        const background = name.startsWith('bg_'); const color = CLASS_COLORS.get(background ? name.slice(3) : name);
        if (color) { this.add(background ? 'background' : 'color', tag.start, end, color); }
      }
    } else if (tag.name === 'ruby') { this.removeRubyText(tag); end = this.text.length; }
    for (const style of webVttMatchingStyles(this.styles, this.cueId, tag, this.budget)) {
      if (style.fontStyleSet) { this.add('style', tag.start, end, '', (style.bold ? 1 : 0) | (style.italic ? 2 : 0), true); }
      if (style.underline) { this.add('underline', tag.start, end); }
      if (style.color) { this.add('color', tag.start, end, style.color, 0, true); }
      if (style.background) { this.add('background', tag.start, end, style.background, 0, true); }
      if (style.family) { this.add('family', tag.start, end, style.family, 0, true); }
      if (style.size !== undefined) {
        if (style.sizeUnit === 'px') { this.add('absolute', tag.start, end, '', Math.min(2147483647, Math.trunc(style.size)), true); }
        else { this.add('relative', tag.start, end, '', style.sizeUnit === '%' ? Math.fround(style.size / 100) : style.size, true); }
      }
      // Ruby/text-combine annotations have no drawing effect in default CanvasSubtitleOutput.
    }
  }
  private removeRubyText(tag: VttTag): void {
    const annotations = this.nested.filter((element: ClosedVttTag): boolean => element.tag.name === 'rt')
      .sort((a: ClosedVttTag, b: ClosedVttTag): number => a.tag.start - b.tag.start);
    let deleted = 0;
    for (const element of annotations) {
      const start = element.tag.start - deleted; const end = element.end - deleted;
      if (start < tag.start || end < start || end > this.text.length) { throw new Error('subtitle_failed'); }
      this.budget.spend(this.text.length + this.spans.length);
      this.text = this.text.slice(0, start) + this.text.slice(end);
      const shift = (position: number): number => position <= start ? position : position >= end ? position - (end - start) : start;
      for (const span of this.spans) { span.start = shift(span.start); span.end = shift(span.end); }
      this.spans = this.spans.filter((span: VttSpan): boolean => span.start < span.end);
      deleted += end - start;
    }
  }
  private runs(): SubtitleRun[] {
    if (!this.text.length) { return []; }
    const edges = new Set<number>([0, this.text.length]);
    for (const span of this.spans) { edges.add(span.start); edges.add(span.end); }
    const boundaries = Array.from(edges).sort((a: number, b: number): number => a - b); const result: SubtitleRun[] = [];
    for (let i = 1; i < boundaries.length; ++i) {
      const begin = boundaries[i - 1]; const end = boundaries[i]; if (begin === end) { continue; }
      const run = new SubtitleRun(this.text.slice(begin, end)); this.budget.spend(this.spans.length);
      for (const span of this.spans) {
        if (span.start > begin || span.end < end) { continue; }
        if (span.kind === 'style') { run.bold = run.bold || (span.numberValue & 1) !== 0; run.italic = run.italic || (span.numberValue & 2) !== 0; }
        else if (span.kind === 'underline') { run.underline = true; }
        else if (span.kind === 'color') { run.color = span.textValue; }
        else if (span.kind === 'background') { run.background = span.textValue; }
        else if (span.kind === 'family') { run.family = span.textValue; }
        else if (span.kind === 'absolute') { run.sizePx = span.numberValue; run.sizeScale = 1; }
        else if (span.kind === 'relative') {
          if (run.sizePx !== undefined) { run.sizePx = Math.fround(run.sizePx * span.numberValue); }
          else { run.sizeScale = Math.fround(run.sizeScale * span.numberValue); }
        }
      }
      if (!Number.isFinite(run.sizeScale) || (run.sizePx !== undefined && !Number.isFinite(run.sizePx))) { throw new Error('subtitle_failed'); }
      const previous = result[result.length - 1];
      if (previous && sameRun(previous, run)) { previous.text += run.text; }
      else {
        if (result.length >= CaptionRenderLimits.maxRunsPerCue) { throw new Error('subtitle_failed'); }
        result.push(run);
      }
    }
    return result;
  }
}

// Android's ICU Pattern whitespace differs from JavaScript \s (notably NEL/BOM).
const VTT_WHITESPACE: string = '\\x09-\\x0D \\x85\\xA0\\u1680\\u2000-\\u200A\\u2028\\u2029\\u202F\\u205F\\u3000';
// IEEE754 binary32: 24 significant bits, lowest subnormal bit at 2^-149.
const FLOAT_SIGNIFICAND_BITS: number = 24;
const FLOAT_MINIMUM_BIT_EXPONENT: number = -149;
const FLOAT_MAXIMUM_EXPONENT: number = 127;

function hexadecimalFloat(sign: string, coefficient: string, exponent: string): number | undefined {
  const dot = coefficient.indexOf('.');
  const fractionDigits = dot < 0 ? 0 : coefficient.length - dot - 1;
  const digits = coefficient.replace('.', '').replace(/^0+/, '');
  if (!digits) { return sign === '-' ? -0 : 0; }
  const first = Number.parseInt(digits[0], 16);
  const firstBit = first >= 8 ? 3 : first >= 4 ? 2 : first >= 2 ? 1 : 0;
  const highest = Number(exponent) - fractionDigits * 4 + (digits.length - 1) * 4 + firstBit;
  if (highest > FLOAT_MAXIMUM_EXPONENT) { return undefined; }
  if (highest < FLOAT_MINIMUM_BIT_EXPONENT - 1) { return sign === '-' ? -0 : 0; }
  const keep = Math.min(FLOAT_SIGNIFICAND_BITS, highest - FLOAT_MINIMUM_BIT_EXPONENT + 1);
  let significant = 0; let count = 0; let begun = false; let guard = 0; let sticky = false;
  // Guard/sticky bits avoid double rounding through a binary64 intermediate.
  for (const character of digits) {
    const nibble = Number.parseInt(character, 16);
    for (let shift = 3; shift >= 0; --shift) {
      const bit = (nibble >> shift) & 1;
      if (!begun && bit === 0) { continue; }
      begun = true;
      if (count < keep) { significant = significant * 2 + bit; }
      else if (count === keep) { guard = bit; }
      else if (bit !== 0) { sticky = true; }
      ++count;
    }
  }
  if (count < keep) { significant *= Math.pow(2, keep - count); }
  if (guard !== 0 && (sticky || significant % 2 !== 0)) { ++significant; }
  const parsed = Math.fround(significant * Math.pow(2, highest - keep + 1));
  return Number.isFinite(parsed) ? (sign === '-' ? -parsed : parsed) : undefined;
}
function percentageNumber(source: string): number | undefined {
  const value = trimLine(source);
  if (/^[+-]?(?:[0-9]+(?:\.[0-9]*)?|\.[0-9]+)(?:[eE][+-]?[0-9]+)?[fFdD]?$/.test(value)) {
    const parsed = Math.fround(Number(value.replace(/[fFdD]$/, '')));
    return Number.isFinite(parsed) ? parsed : undefined;
  }
  const hex = /^([+-]?)0[xX]([0-9a-fA-F]+(?:\.[0-9a-fA-F]*)?|\.[0-9a-fA-F]+)[pP]([+-]?[0-9]+)[fFdD]?$/.exec(value);
  return hex ? hexadecimalFloat(hex[1], hex[2], hex[3]) : undefined;
}
function percentage(value: string): number | undefined {
  if (!value.endsWith('%')) { return undefined; }
  const number = percentageNumber(value.slice(0, -1));
  if (number === undefined) { return undefined; }
  const parsed = Math.fround(number / 100);
  return Number.isFinite(parsed) ? parsed : undefined;
}
function integer(value: string): number | undefined {
  const signed = value[0] === '+' || value[0] === '-';
  const start = signed ? 1 : 0;
  if (start === value.length) { return undefined; }
  let number = 0;
  for (let i = start; i < value.length; ++i) {
    const digit = subtitleDecimalDigit(value.charCodeAt(i));
    if (digit < 0) { return undefined; }
    number = number * 10 + digit;
    if (!Number.isSafeInteger(number)) { return undefined; }
  }
  return value[0] === '-' ? -number : number;
}
function anchor(value: string, position: boolean): number {
  if (value === 'start' || (position && value === 'line-left')) { return 0; }
  if (value === 'center' || value === 'middle') { return 1; }
  if (value === 'end' || (position && value === 'line-right')) { return 2; }
  return WebVttLayout.unset;
}
function parseSettings(source: string): WebVttLayout {
  const result = new WebVttLayout(); let alignment = 'center'; let position: number | undefined;
  let positionAnchor = WebVttLayout.unset; let size = 1;
  const settings = new RegExp('([^' + VTT_WHITESPACE + ']+?):([^' + VTT_WHITESPACE + ']+)', 'g'); let match: RegExpExecArray | null;
  while ((match = settings.exec(source)) !== null) {
    const key = match[1]; const value = match[2]; const parts = value.split(',');
    if (key === 'line') {
      if (parts.length > 1) { result.lineAnchor = anchor(parts.slice(1).join(','), false); }
      const line = parts[0].endsWith('%') ? percentage(parts[0]) : integer(parts[0]);
      if (line !== undefined && (parts[0].endsWith('%') || (line >= -2147483648 && line <= 2147483647))) {
        result.line = Math.fround(line); result.lineType = parts[0].endsWith('%') ? 0 : 1;
      }
    } else if (key === 'position') {
      if (parts.length > 1) { positionAnchor = anchor(parts.slice(1).join(','), true); }
      const parsed = percentage(parts[0]); if (parsed !== undefined) { position = parsed; }
    } else if (key === 'size') {
      const parsed = percentage(value); if (parsed !== undefined) { size = parsed; }
    } else if (key === 'align') {
      alignment = ['start', 'left', 'center', 'middle', 'end', 'right'].includes(value) ? value : 'center';
    } else if (key === 'vertical') {
      result.verticalType = value === 'rl' ? 1 : value === 'lr' ? 2 : WebVttLayout.unset;
    }
  }
  result.position = position ?? (alignment === 'left' ? 0 : alignment === 'right' ? 1 : 0.5);
  result.positionAnchor = positionAnchor !== WebVttLayout.unset ? positionAnchor : ['start', 'left'].includes(alignment) ? 0 : ['end', 'right'].includes(alignment) ? 2 : 1;
  result.alignment = ['start', 'left'].includes(alignment) ? 'start' : ['end', 'right'].includes(alignment) ? 'end' : 'center';
  const available = result.positionAnchor === 0 ? Math.fround(1 - result.position) : result.positionAnchor === 2 ? result.position :
    Math.fround((result.position <= 0.5 ? result.position : Math.fround(1 - result.position)) * 2);
  result.size = Math.min(size, available);
  if (result.line !== undefined && result.lineType === 0 && (result.line < 0 || result.line > 1)) { result.line = 1; }
  return result;
}
function timestamp(source: string): number | undefined {
  const dot = source.indexOf('.'); const clock = (dot < 0 ? source : source.slice(0, dot)).split(':'); let time = 0;
  for (const part of clock) {
    const number = integer(part); if (number === undefined) { return undefined; }
    time = time * 60 + number; if (!Number.isSafeInteger(time)) { return undefined; }
  }
  time *= 1000;
  if (dot >= 0) { const fraction = integer(source.slice(dot + 1)); if (fraction === undefined) { return undefined; } time += fraction; }
  return Number.isSafeInteger(time) ? time : undefined;
}
const CUE_HEADER: RegExp = new RegExp('^([^' + VTT_WHITESPACE + ']+)[' + VTT_WHITESPACE + ']+-->[' +
  VTT_WHITESPACE + ']+([^' + VTT_WHITESPACE + ']+)([^\\r\\n\\x0B\\f\\u0085\\u2028\\u2029]*)$');
// Line reading strips one BOM; CSS below still consumes its original body.
function readPhysicalLine(value: string): string {
  return value.startsWith('\uFEFF') ? value.slice(1) : value;
}
export function parseWebVtt(source: string): SubtitleCue[] {
  if (source.length > SubtitleDocumentLimits.maxCodeUnits) { throw new Error('subtitle_failed'); }
  const budget = new WebVttWorkBudget(); budget.spend(source.length);
  const lines = source.replace(/\r\n?/g, '\n').split('\n');
  if (!readPhysicalLine(lines[0]).startsWith('WEBVTT')) { throw new Error('subtitle_failed'); }
  let position = 1;
  while (position < lines.length && readPhysicalLine(lines[position++]) !== '') { /* Header metadata ends on an empty physical line. */ }
  const styles: WebVttCssRule[] = []; const cues: SubtitleCue[] = []; let seenCue = false; let identifier = 0;
  while (position < lines.length) {
    const first = readPhysicalLine(lines[position++]);
    if (first.startsWith('NOTE')) { while (position < lines.length && readPhysicalLine(lines[position++]) !== '') {} continue; }
    if (first === 'STYLE') {
      if (seenCue) { throw new Error('subtitle_failed'); }
      const css: string[] = [];
      while (position < lines.length && readPhysicalLine(lines[position]) !== '') { css.push(lines[position++]); }
      if (position < lines.length) { ++position; }
      const rules = parseWebVttCss(css.join('\n'), budget);
      if (styles.length + rules.length > WebVttCssLimits.maximumRules) { throw new Error('subtitle_failed'); }
      styles.push(...rules); continue;
    }
    let id = ''; let header = CUE_HEADER.exec(first);
    if (!header) { id = trimLine(first); if (position >= lines.length) { break; } header = CUE_HEADER.exec(readPhysicalLine(lines[position++])); }
    if (!header) { continue; }
    const start = timestamp(header[1]); const end = timestamp(header[2]); if (start === undefined || end === undefined) { continue; }
    const body: string[] = []; let length = 0;
    while (position < lines.length && readPhysicalLine(lines[position]) !== '') {
      const line = trimLine(readPhysicalLine(lines[position++])); if (length > 0) { body.push('\n'); ++length; } body.push(line); length += line.length;
    }
    if (position < lines.length) { ++position; }
    const content = new VttTextParser(id, styles, budget).parse(body.join('')); seenCue = true;
    if (end <= start) { continue; }
    const placement = new PositionedSubtitle(identifier++, content.text, content.runs, 5);
    placement.webvtt = parseSettings(header[3]);
    cues.push({ start: start, end: end, text: content.text, maxEnd: end, runs: content.runs, placement: placement });
  }
  return prepareSubtitleCues(cues);
}
