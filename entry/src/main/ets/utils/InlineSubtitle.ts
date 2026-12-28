import { CaptionRenderLimits } from './SubtitleLimits';
import { subtitleDecimalDigit } from './SubtitleDecimalDigit';
import { subtitleEntities, subtitlePhysicalText, subtitleTextEntities } from './SubtitleEntities';
import { EMPTY_SUBTITLE_PARAGRAPHS, SubtitleParagraphKind, SubtitleParagraphLimits, SubtitleParagraphSpan } from './SubtitleParagraph';
import { WebVttLayout } from './WebVttLayout';
import {
  subtitleHtmlStructure, subtitleHtmlCanContain,
  subtitleHtmlParent, subtitleHtmlUnknown, subtitleHtmlCanContainRoot
} from './SubtitleHtmlStructure';

// Html's default missing-image drawable is 20dp, independent of text size.
export class InlineSubtitleImage {
  static readonly marker: string = '\uFFFC';
  static readonly sizeVp: number = 20;
}

// Both plain-track converters produce the same relative size in SubtitleRun.
// Format-specific callers retain their own error or native-renderer fallback.
export class SubtitleRunScale {
  static readonly minimum: number = 0.125;
  static readonly maximum: number = 8;
  static valid(value: number): boolean {
    return Number.isFinite(value) && value >= SubtitleRunScale.minimum && value <= SubtitleRunScale.maximum;
  }
}

class InlineSubtitleLimits {
  static readonly maximumFamilyCodeUnits: number = 128;
  // The root is not authored; inferred containers and deferred styles share
  // the same64-frame budget as explicit markup.
  static readonly maximumMarkupDepth: number = 64;
  static readonly bigMultiplier: number = 1.25;
  static readonly smallMultiplier: number = 0.8;
  // Fixed Media3 SubtitlePainter leaves TextPaint.linkColor transparent.
  static readonly linkColor: string = '#00000000';
}

// Android Html's legacy h1..h6 spans, independently captured with TextPaint.
const HEADING_SIZE_SCALES: number[] = [1.5, 1.4, 1.3, 1.2, 1.1, 1];
function headingScale(tag: string): number {
  const match = /^h([1-6])$/.exec(tag);
  return match ? HEADING_SIZE_SCALES[Number(match[1]) - 1] : 0;
}
function isSubtitleBlock(tag: string): boolean {
  return ['p', 'div', 'ul', 'li', 'blockquote'].includes(tag) || headingScale(tag) > 0;
}
function markupWhitespace(value: string): boolean {
  return /^[\u0009-\u000D\u001C-\u0020\u1680\u2000-\u2006\u2008-\u200A\u2028\u2029\u205F\u3000]*$/.test(value);
}

// The legacy scanner publishes pending character data at each '&'. Until
// the first visible chunk, discard only complete Java-whitespace chunks.
// Decode disjoint slices so long sequences of references stay linear.
function initialSubtitleText(value: string): string {
  let start = 0;
  for (let end = value.indexOf('&', 1); end >= 0; end = value.indexOf('&', start + 1)) {
    const chunk = subtitleTextEntities(value.slice(start, end));
    if (!markupWhitespace(chunk)) { return chunk + subtitleTextEntities(value.slice(end)); }
    start = end;
  }
  return subtitleTextEntities(value.slice(start));
}

export class SubtitleBaseline {
  constructor(public direction: number, public sizeScale: number, public family: string,
    public bold: boolean, public italic: boolean) {}
}
export class SubtitleRun {
  text: string = '';
  bold: boolean = false;
  italic: boolean = false;
  underline: boolean = false;
  color: string = '';
  background: string = '';
  paragraph: boolean = false;
  family: string = '';
  sizeScale: number = 1;
  // Absolute authored CSS pixels remain independent of system/caption font scaling.
  sizePx: number | undefined = undefined;
  strike: boolean = false;
  image: boolean | undefined = undefined;
  baselines: SubtitleBaseline[] = [];
  constructor(text: string = '', style?: SubtitleRun) {
    this.text = text;
    if (style) { this.bold = style.bold; this.italic = style.italic; this.underline = style.underline; this.color = style.color; this.background = style.background ?? ''; this.paragraph = style.paragraph ?? false; this.family = style.family; this.sizeScale = style.sizeScale ?? 1; this.sizePx = style.sizePx; this.strike = style.strike ?? false; this.baselines = style.baselines ?? []; this.image = style.image === true ? true : undefined; }
  }
}
export const EMPTY_SUBTITLE_RUNS: SubtitleRun[] = [];
export class PositionedSubtitle {
  revision: string = '';
  webvtt: WebVttLayout | undefined = undefined;
  id: number;
  text: string;
  runs: SubtitleRun[];
  alignment: number;
  paragraphs: SubtitleParagraphSpan[];
  constructor(id: number, text: string, runs: SubtitleRun[], alignment: number,
    paragraphs: SubtitleParagraphSpan[] = EMPTY_SUBTITLE_PARAGRAPHS) {
    this.id = id; this.text = text; this.runs = runs; this.alignment = alignment; this.paragraphs = paragraphs;
  }
}
export const EMPTY_POSITIONED_SUBTITLES: PositionedSubtitle[] = [];
export class SubtitleContent {
  revision: string = '';
  text: string;
  runs: SubtitleRun[];
  flowText: string;
  flowRuns: SubtitleRun[];
  paragraphs: SubtitleParagraphSpan[];
  flowParagraphs: SubtitleParagraphSpan[];
  positioned: PositionedSubtitle[] = EMPTY_POSITIONED_SUBTITLES;
  constructor(text: string = '', runs: SubtitleRun[] = EMPTY_SUBTITLE_RUNS,
    paragraphs: SubtitleParagraphSpan[] = EMPTY_SUBTITLE_PARAGRAPHS) {
    this.text = text; this.runs = runs; this.flowText = text; this.flowRuns = runs;
    this.paragraphs = paragraphs; this.flowParagraphs = paragraphs;
  }
}
interface FormatFrame {
  tag: string; style: SubtitleRun; paragraphStart?: number; linkStart?: number;
  qualifiedTag?: string; preclosed?: boolean;
  container?: boolean; documentRoot?: boolean;
  transparent?: boolean; level?: number; noForceDepth?: number;
}
interface FontAttributes { color?: string; face?: string; style?: string; hasHref?: boolean; selfClosing?: boolean }
interface StyleMark { start: number; property: string; value: string }
interface StyleSpan extends StyleMark { end: number }
// Html.fromHtml's default (legacy) named-color values, including green = 00FF00.
const colors: Map<string, string> = new Map<string, string>();
for (const item of ('black=000000 darkgray=444444 gray=888888 lightgray=CCCCCC white=FFFFFF red=FF0000 green=00FF00 blue=0000FF yellow=FFFF00 cyan=00FFFF magenta=FF00FF aqua=00FFFF fuchsia=FF00FF darkgrey=444444 grey=888888 lightgrey=CCCCCC lime=00FF00 maroon=800000 navy=000080 olive=808000 purple=800080 silver=C0C0C0 teal=008080').split(' ')) {
  const pair = item.split('='); colors.set(pair[0], '#FF' + pair[1]);
}
function fontColor(value: string): string { return htmlColor(subtitleEntities(value)); }
function fontFamily(value: string): string {
  const family = subtitleEntities(value).trim();
  return family && family.length <= InlineSubtitleLimits.maximumFamilyCodeUnits && !/["'<>\\/\u0000-\u001f]/.test(family) ? family : '';
}
function htmlColorDigit(code: number): number {
  if (code >= 0x30 && code <= 0x39) { return code - 0x30; }
  if (code >= 0x41 && code <= 0x46) { return code - 0x41 + 10; }
  if (code >= 0x61 && code <= 0x66) { return code - 0x61 + 10; }
  if (code >= 0xFF21 && code <= 0xFF26) { return code - 0xFF21 + 10; }
  if (code >= 0xFF41 && code <= 0xFF46) { return code - 0xFF41 + 10; }
  return subtitleDecimalDigit(code);
}

// Html uses XmlUtils' ASCII radix prefix and signed Java Integer.parseInt.
function htmlColor(value: string): string {
  if (/^[a-z]/i.test(value)) { return colors.get(value.toLowerCase()) ?? ''; }
  let index = 0;
  let outerSign = 1;
  let radix = 10;
  if (value[index] === '-') { outerSign = -1; index++; }
  if (value[index] === '#') { radix = 16; index++; }
  else if (value[index] === '0' && index + 1 < value.length) {
    const next = value[index + 1];
    if (next === 'x' || next === 'X') { radix = 16; index += 2; }
    else { radix = 8; index++; }
  }
  let sign = 1;
  if (value[index] === '+' || value[index] === '-') {
    sign = value[index] === '-' ? -1 : 1;
    index++;
  }
  if (index === value.length) { return ''; }
  const maximum = sign < 0 ? 2147483648 : 2147483647;
  let number = 0;
  for (; index < value.length; index++) {
    const digit = htmlColorDigit(value.charCodeAt(index));
    if (digit < 0 || digit >= radix) { return ''; }
    number = number * radix + digit;
    if (number > maximum) { return ''; }
  }
  // XmlUtils applies the outer sign after parsing, using 32-bit Java multiplication.
  const signed = (number * sign * outerSign) | 0;
  return signed === -1 ? '' : '#FF' + (signed & 0xFFFFFF).toString(16).padStart(6, '0').toUpperCase();
}
// Android's HTML style regexes use Unicode whitespace and word boundaries.
const htmlCssWord: string = '[\\p{L}\\p{Nl}\\p{Nd}\\p{Pc}]';
const htmlCssWordContinuation: string = '[\\p{L}\\p{Nl}\\p{Nd}\\p{Pc}\\p{M}\\p{Cf}]';
function htmlCssProperty(property: string): RegExp {
  // A single leading whitespace is enough. Searching long whitespace runs remains linear.
  return new RegExp('(?:^|\\p{White_Space})' + property +
    '\\p{White_Space}*:\\p{White_Space}*(\\P{White_Space}*' + htmlCssWord +
    '[\\p{M}\\p{Cf}]*)(?!' + htmlCssWordContinuation + ')', 'u');
}
const htmlCssForeground: RegExp = htmlCssProperty('color');
const htmlCssBackground: RegExp = htmlCssProperty('background(?:-color)?');
const htmlCssDecoration: RegExp = htmlCssProperty('text-decoration');
const htmlCssAlignment: RegExp = htmlCssProperty('text-align');
// A bounded one-pass attribute reader; untrusted tags never become HTML, links or font registrations.
// Return the delimiter offset, or the document length at EOF. Only the start
// of an assigned value can open quotes. An '=' inside an unquoted value is data.
function scanAttributes(tag: string, start: number, result: FontAttributes): number {
  let i = start; let afterBareName = false;
  while (i < tag.length) {
    while (i < tag.length && /[ \t\n]/.test(tag[i])) { i++; }
    if (i >= tag.length || tag[i] === '>') { break; }
    // After whitespace following a bare attribute, '/' starts another name.
    if (!afterBareName && tag[i] === '/') {
      i++;
      if (tag[i] === '>') { result.selfClosing = true; break; }
      if (i >= tag.length || /[ \t\n]/.test(tag[i])) { continue; }
      // EMPTYTAG saves any other character as the start of an attribute name.
    }
    // The legacy scanner consumes the whole name before XML-name recovery.
    // Unicode spaces are name/value characters, rather than HTML separators.
    afterBareName = false;
    const begin = i++;
    while (i < tag.length && !/[ \t\n=/>]/.test(tag[i])) { i++; }
    const name = subtitleMarkupName(tag.slice(begin, i)).toLowerCase();
    // Only the attribute's presence matters to drawing; never retain or open its URL.
    if (name === 'href') { result.hasHref = true; }
    const nameEnd = i;
    while (i < tag.length && /[ \t\n]/.test(tag[i])) { i++; }
    let value = name;
    if (tag[i] === '=') {
      i++; while (i < tag.length && /[ \t\n]/.test(tag[i])) { i++; }
      const quote = tag[i] === '"' || tag[i] === "'" ? tag[i++] : '';
      const valueStart = i;
      while (i < tag.length && (quote ? tag[i] !== quote : !/[ \t\n>]/.test(tag[i]))) { i++; }
      value = tag.slice(valueStart, i); if (quote && i < tag.length) { i++; }
    } else { afterBareName = i !== nameEnd; }
    if (name === 'color') { result.color = value; }
    if (name === 'face') { result.face = value; }
    if (name === 'style') { result.style = value; }
  }
  return i;
}
function sameStyle(a: SubtitleRun, b: SubtitleRun): boolean {
  return a.bold === b.bold && a.italic === b.italic && a.underline === b.underline && a.color === b.color && (a.background ?? '') === (b.background ?? '') && !!a.paragraph === !!b.paragraph && a.family === b.family && (a.sizeScale ?? 1) === (b.sizeScale ?? 1) && !!a.strike === !!b.strike && !!a.image === !!b.image && JSON.stringify(a.baselines ?? []) === JSON.stringify(b.baselines ?? []);
}
function hasStyle(run: SubtitleRun): boolean { return run.bold || run.italic || run.underline || !!run.color || !!run.background || !!run.paragraph || !!run.family || (run.sizeScale ?? 1) !== 1 || !!run.strike || !!run.image || !!run.baselines?.length; }

// Html inserts metric spans on closing tags: inner spans affect the paint before outer spans.
// Keep the font state at each script operation, rather than using the final glyph size for every shift.
function scriptBaselines(stack: FormatFrame[]): SubtitleBaseline[] {
  const result: SubtitleBaseline[] = [];
  let scale = 1; let bold = false; let italic = false;
  for (let i = stack.length - 1; i > 0; i--) {
    const frame = stack[i]; const heading = headingScale(frame.tag);
    if (heading > 0) { scale *= heading; bold = true; }
    else if (frame.tag === 'big') { scale *= InlineSubtitleLimits.bigMultiplier; }
    else if (frame.tag === 'small') { scale *= InlineSubtitleLimits.smallMultiplier; }
    else if (frame.tag === 'b' || frame.tag === 'strong') { bold = true; }
    else if (['i', 'em', 'cite', 'dfn'].includes(frame.tag)) { italic = true; }
    else if (frame.tag === 'sup' || frame.tag === 'sub') {
      result.push(new SubtitleBaseline(frame.tag === 'sup' ? 1 : -1, scale, '', bold, italic));
    }
  }
  return result;
}

// Keep the existing plain-text result while retaining common SubRip emphasis/font spans.
// Parser.makeName ignores punctuation but preserves Java BMP letters/digits,
// hyphens, dots and the first colon. Raw end-tag comparison happens before it.
function subtitleMarkupName(value: string): string {
  const parts: string[] = []; let start = true; let colon = false;
  for (let i = 0; i < value.length; i++) {
    const character = value[i];
    if (/[\p{L}_]/u.test(character)) { parts.push(character); start = false; }
    else if (/[\p{Nd}.\-]/u.test(character)) {
      if (start) { parts.push('_'); } parts.push(character); start = false;
    } else if (character === ':' && !colon) {
      if (start) { parts.push('_'); } parts.push(':'); start = true; colon = true;
    }
  }
  if (start) { parts.push('_'); }
  return parts.join('');
}

// The fixed legacy scanner consumes a failed CDATA-prefix character before
// returning to declaration state. Scan only this bounded markup region; ordinary
// tags, raw script/style content and entity expansion keep their own readers.
class MarkupDeclaration {
  constructor(public end: number, public contentStart: number = -1, public contentEnd: number = -1) {}
}
function scanMarkupDeclaration(value: string, start: number): MarkupDeclaration {
  let cursor = start;
  while (cursor < value.length) {
    const character = value[cursor++];
    if (character === '>') { return new MarkupDeclaration(cursor - 1); }
    if (character === '-') {
      // The first character after this dash is consumed by the comment-start state.
      const end = value.indexOf('-->', cursor + 1);
      return new MarkupDeclaration(end < 0 ? value.length : end + 2);
    }
    if (character !== '[') {
      const end = value.indexOf('>', cursor);
      return new MarkupDeclaration(end < 0 ? value.length : end);
    }
    const marker = 'CDATA[';
    let matched = 0;
    while (matched < marker.length && cursor < value.length) {
      if (value[cursor++] !== marker[matched]) { break; }
      matched++;
    }
    if (matched < marker.length) { continue; }
    const contentStart = cursor;
    let brackets = 0;
    for (; cursor < value.length; cursor++) {
      if (value[cursor] === '>' && brackets === 2) {
        return new MarkupDeclaration(cursor, contentStart, cursor - 2);
      }
      // A third bracket returns to content state in the fixed legacy scanner.
      brackets = value[cursor] === ']' && brackets < 2 ? brackets + 1 : 0;
    }
  }
  return new MarkupDeclaration(value.length);
}

export function inlineSubtitle(value: string): SubtitleContent {
  // The HTML scanner consumes one document-leading BOM and normalizes line ends.
  value = subtitlePhysicalText(value.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n'));
  const pieces: SubtitleRun[] = []; const root = new SubtitleRun();
  const stack: FormatFrame[] = [{ tag: '', style: root }];
  // Plain unknown wrappers did not consume the existing formatting budget.
  // Keep their nesting metadata, sharing the inherited immutable style, while
  // indexing end tags so deep transparent input cannot force repeated scans.
  const styleFrames: FormatFrame[] = [stack[0]];
  const framesByName: Map<string, FormatFrame[]> = new Map<string, FormatFrame[]>();
  let knownStructures = 0; let genericContainers = 0; let noForceContainers = 0;
  const structuralRestarts: string[] = [];
  // Between bodies the virtual html root cannot contain phrasing elements.
  // Keep pending emphasis in the normal depth budget until content resumes.
  let betweenBodies = false;
  const colorMarks: StyleMark[] = []; const backgroundMarks: StyleMark[] = []; const strikeMarks: StyleMark[] = [];
  const familyMarks: StyleMark[] = []; const monospaceMarks: StyleMark[] = [];
  const baselineMarks: StyleMark[] = [];
  const spans: StyleSpan[] = []; let styleRevision = 0; let appendedRevision = -1;
  const endMark = (marks: StyleMark[]): void => {
    const mark = marks.pop();
    if (mark && mark.start < pieces.length) { spans.push({ start: mark.start, end: pieces.length, property: mark.property, value: mark.value }); }
  };
  const endStyle = (name: string): void => {
    // Html closes the last property mark, even when a nested span did not open it.
    if (name === 'span' || name === 'p' || name === 'li') { endMark(strikeMarks); endMark(backgroundMarks); endMark(colorMarks); }
    else if (name === 'font') { endMark(colorMarks); endMark(familyMarks); }
    else if (name === 'tt') { endMark(monospaceMarks); }
    else if (name === 'sup' || name === 'sub') { endMark(baselineMarks); }
    else if (['s', 'del', 'strike'].includes(name)) { endMark(strikeMarks); }
  };
  const paragraphs: SubtitleParagraphSpan[] = [];
  const paragraphAlignments: SubtitleParagraphSpan[] = [];
  let textUnits = 0;
  const endParagraph = (start: number, kind: SubtitleParagraphKind): void => {
    if (start >= textUnits) { return; }
    if (paragraphs.length >= SubtitleParagraphLimits.maximumSpansPerCue) { throw new Error('subtitle_failed'); }
    paragraphs.push(new SubtitleParagraphSpan(start, textUnits, kind));
  };
  let plainStart = 0;
  let rawElement = ''; let rawSelfClosing = false; let rawLess = false; let trailingBreaks = 0; let paragraph = false; let contentStarted = false;
  const append = (raw: string, image: boolean = false): void => {
    if (!raw) { return; }
    textUnits += raw.length;
    const current = stack[stack.length - 1].style;
    const style = image ? new SubtitleRun('', current) : current;
    if (image) { style.image = true; }
    const previous = pieces[pieces.length - 1];
    if (previous && appendedRevision === styleRevision && sameStyle(previous, style)) { previous.text += raw; }
    else { if (pieces.length >= CaptionRenderLimits.maxRunsPerCue) { throw new Error('subtitle_failed'); } pieces.push(new SubtitleRun(raw, style)); appendedRevision = styleRevision; }
    trailingBreaks = raw === '\n' || raw === '\n\n' ? Math.min(2, trailingBreaks + raw.length) : 0;
  };
  const appendText = (raw: string, decodeReferences: boolean = true): void => {
    // Physical scanner normalization precedes markup. Only PCDATA decodes
    // optional references; CDATA/script/style keep their spelling.
    let text = raw;
    if (decodeReferences) { text = contentStarted ? subtitleTextEntities(raw) : initialSubtitleText(raw); }
    text = text.replace(/[ \n]+/g, ' ');
    if (!contentStarted && markupWhitespace(text)) { return; }
    if (text) { contentStarted = true; }
    // TagSoup closes an ul before direct non-whitespace character content;
    // only list items belong to that container's content model.
    if (structuralContext() && !rawElement) {
      if (markupWhitespace(text) && !containsStructural(stack[stack.length - 1], '#text')) { return; }
      rectifyStructure('#text'); restoreStructural();
    }
    const previous = pieces[pieces.length - 1]?.text;
    const last = previous ? previous[previous.length - 1] : '\n';
    if ((last === ' ' || last === '\n') && text.startsWith(' ')) { text = text.slice(1); }
    append(text);
  };
  const blockBreak = (): void => {
    if (pieces.length && trailingBreaks < 2) { append('\n'.repeat(2 - trailingBreaks)); }
  };
  const closeTo = (index: number): void => {
    while (stack.length > index) {
      const frame = stack.pop()!;
      if (!frame.transparent) { styleFrames.pop(); ++styleRevision; }
      const key = frame.qualifiedTag ?? frame.tag;
      const names = framesByName.get(key)!; names.pop();
      if (!names.length) { framesByName.delete(key); }
      const structure = !frame.qualifiedTag ? subtitleHtmlStructure(frame.tag) : undefined;
      if (structure) { --knownStructures; if (structure.noForce) { --noForceContainers; } }
      else if (frame.container) { --genericContainers; }
      endStyle(frame.tag);
      // A qualified br is not empty by definition. Its line break is an end effect.
      if (frame.qualifiedTag && frame.tag === 'br') { append('\n'); }
      if (frame.linkStart !== undefined && frame.linkStart < pieces.length) {
        spans.push({ start: frame.linkStart, end: pieces.length, property: 'link', value: InlineSubtitleLimits.linkColor });
      }
      if (isSubtitleBlock(frame.tag)) {
        blockBreak();
        // Html ends the last open alignment mark at any block boundary,
        // including a child li without its own text-align declaration.
        const alignment = paragraphAlignments.pop();
        if (alignment) { endParagraph(alignment.start, alignment.kind); }
        if (frame.tag === 'li') { endParagraph(frame.paragraphStart!, 'bullet'); }
        if (frame.tag === 'blockquote') { endParagraph(frame.paragraphStart!, 'quote'); }
      }
    }
  };
  const openFrame = (name: string, attributes: FontAttributes = {}, qualifiedTag?: string,
    container: boolean = false, documentRoot: boolean = false): void => {
    const structure = !qualifiedTag ? subtitleHtmlStructure(name) : undefined;
    const transparent = container && !qualifiedTag && !structure && knownStructures === 0;
    if (!transparent) {
      ++styleRevision;
      if (styleFrames.length + structuralRestarts.length > InlineSubtitleLimits.maximumMarkupDepth) { throw new Error('subtitle_failed'); }
    }
    const inherited = stack[stack.length - 1].style;
    const style = transparent ? inherited : new SubtitleRun('', inherited);
    const heading = headingScale(name);
    if (name === 'b' || name === 'strong') { style.bold = true; }
    else if (['i', 'em', 'cite', 'dfn'].includes(name)) { style.italic = true; }
    else if (name === 'tt') {
      monospaceMarks.push({ start: pieces.length, property: 'family', value: 'monospace' });
    }
    else if (name === 'sup' || name === 'sub') { baselineMarks.push({ start: pieces.length, property: 'baseline', value: '' }); }
    else if (name === 'u') { style.underline = true; }
    else if (name === 's' || name === 'del' || name === 'strike') { strikeMarks.push({ start: pieces.length, property: 'strike', value: 'true' }); }
    else if (name === 'big' || name === 'small' || heading > 0) {
      style.sizeScale *= heading > 0 ? heading : name === 'big' ? InlineSubtitleLimits.bigMultiplier : InlineSubtitleLimits.smallMultiplier;
      if (heading > 0) { style.bold = true; }
      // Reject an excessive candidate instead of silently changing its authored size.
      if (!SubtitleRunScale.valid(style.sizeScale)) { throw new Error('subtitle_failed'); }
    }
    else if (name === 'font') {
      const color = fontColor(attributes.color ?? '');
      if (color) { colorMarks.push({ start: pieces.length, property: 'color', value: color }); }
      const family = fontFamily(attributes.face ?? '');
      // A nonempty authored face consumes its own mark even if the renderer rejects the name.
      if (attributes.face) { familyMarks.push({ start: pieces.length, property: 'family', value: family }); }
    }
    else if (name === 'span' || name === 'p' || name === 'li') {
      const css = subtitleEntities(attributes.style ?? '');
      const foreground = htmlCssForeground.exec(css);
      const background = htmlCssBackground.exec(css);
      const decoration = htmlCssDecoration.exec(css);
      const foregroundColor = foreground ? htmlColor(foreground[1]) : '';
      const backgroundColor = background ? htmlColor(background[1]) : '';
      if (foregroundColor) { colorMarks.push({ start: pieces.length, property: 'color', value: foregroundColor }); }
      if (backgroundColor) { backgroundMarks.push({ start: pieces.length, property: 'background', value: backgroundColor }); }
      if (decoration?.[1].toLowerCase() === 'line-through') { strikeMarks.push({ start: pieces.length, property: 'strike', value: 'true' }); }
    }
    let alignment: SubtitleParagraphKind | undefined = undefined;
    if (isSubtitleBlock(name)) {
      const css = subtitleEntities(attributes.style ?? '');
      const match = htmlCssAlignment.exec(css);
      const value = match?.[1].toLowerCase();
      if (value === 'start' || value === 'center' || value === 'end') { alignment = value; }
    }
    if (alignment) { paragraphAlignments.push(new SubtitleParagraphSpan(textUnits, textUnits, alignment)); }
    const linkStart = name === 'a' && attributes.hasHref ? pieces.length : undefined;
    if (structure) { ++knownStructures; if (structure.noForce) { ++noForceContainers; } }
    else if (container) { ++genericContainers; }
    const frame: FormatFrame = { tag: name, style: style, paragraphStart: textUnits, linkStart: linkStart,
      qualifiedTag: qualifiedTag, container: container,
      documentRoot: documentRoot,
      transparent: transparent, level: stack.length, noForceDepth: noForceContainers };
    stack.push(frame);
    const key = qualifiedTag ?? name;
    const names: FormatFrame[] = framesByName.get(key) ?? [];
    names.push(frame); framesByName.set(key, names);
    if (!transparent) { styleFrames.push(frame); style.baselines = scriptBaselines(styleFrames); }
  };
  // Restart phrasing styles around blocks; span/font attributes end at that boundary.
  const restartable = ['b', 'strong', 'i', 'em', 'cite', 'dfn', 'tt', 'u', 'big', 'small', 's', 'del', 'strike', 'sup', 'sub'];
  // These legacy containers have no direct visual style but can be reopened
  // around nested blocks. Their presence determines which element </> closes.
  const restartableContainers = ['abbr', 'acronym', 'bdo', 'blink', 'code', 'ins', 'kbd', 'q',
    'rb', 'rbc', 'rp', 'rt', 'rtc', 'ruby', 'samp'];
  const suspendInline = (floor: number = 1): string[] => {
    const restart: string[] = [];
    while (stack.length > floor && !isSubtitleBlock(stack[stack.length - 1].tag) &&
      !stack[stack.length - 1].container && !subtitleHtmlStructure(stack[stack.length - 1].tag)) {
      const name = stack[stack.length - 1].tag;
      if (!stack[stack.length - 1].qualifiedTag && restartable.includes(name)) { restart.unshift(name); }
      closeTo(stack.length - 1);
    }
    return restart;
  };
  const restartInline = (names: string[]): void => { names.forEach((name: string): void => openFrame(name)); };
  // A list admits list items, not direct character data or inline elements.
  // Keep emphasis suspended until there is a container that can own it.
  const structuralContext = (): boolean => betweenBodies || knownStructures > 0 || genericContainers > 0 ||
    framesByName.has('ul') || framesByName.has('del');
  const containsStructural = (frame: FormatFrame, name: string): boolean => {
    if (!frame.tag && betweenBodies) { return name === 'html' || subtitleHtmlCanContain('html', name); }
    // Even a nested html element needs its own body before it can admit
    // ordinary text. Only the actual root is protected against explicit ends.
    if (!frame.tag && (stack[1]?.documentRoot || stack[1]?.tag === 'html')) {
      return subtitleHtmlCanContainRoot(name);
    }
    return !!frame.qualifiedTag || subtitleHtmlCanContain(frame.tag, name);
  };
  const popStructural = (floor: number): void => {
    const saved: string[] = [];
    if (stack[1]?.documentRoot) { floor = Math.max(2, floor); }
    while (stack.length > floor) {
      const frame = stack[stack.length - 1];
      if (!frame.qualifiedTag && (restartable.includes(frame.tag) || restartableContainers.includes(frame.tag))) {
        if (saved.length + structuralRestarts.length >= InlineSubtitleLimits.maximumMarkupDepth) {
          throw new Error('subtitle_failed');
        }
        saved.unshift(frame.tag);
      }
      closeTo(stack.length - 1);
    }
    structuralRestarts.unshift(...saved);
  };
  const restoreStructural = (next: string = ''): void => {
    while (structuralRestarts.length && containsStructural(stack[stack.length - 1], structuralRestarts[0]) &&
      (!next || subtitleHtmlCanContain(structuralRestarts[0], next))) {
      const tag = structuralRestarts.shift()!;
      openFrame(tag, {}, undefined, restartableContainers.includes(tag));
    }
  };
  const rectifyStructure = (name: string): void => {
    if (betweenBodies && stack.length === 1) {
      betweenBodies = false;
      restoreStructural(name);
    }
    const chain: string[] = [name]; let ancestor = name; let owner = -1;
    while (owner < 0) {
      for (let i = stack.length - 1; i >= 0; --i) { if (containsStructural(stack[i], ancestor)) { owner = i; break; } }
      if (owner >= 0) { break; }
      const parent = subtitleHtmlParent(ancestor);
      if (!parent || chain.length > InlineSubtitleLimits.maximumMarkupDepth) { return; }
      ancestor = parent; chain.unshift(parent);
    }
    popStructural(owner + 1);
    for (let i = 0; i < chain.length - 1; ++i) { openFrame(chain[i]); restoreStructural(chain[i + 1]); }
  };
  const closeStructural = (name: string, qualifiedTag?: string): void => {
    const names = framesByName.get(qualifiedTag ?? name);
    const frame = names?.[names.length - 1];
    // Ordinary SRT starts in an implied body. An explicit body end can
    // terminate it, but cannot pop an actual root or force a table/form.
    if (!frame && !qualifiedTag && name === 'body' && stack.length > 1 &&
      !stack[1].documentRoot && noForceContainers === 0) {
      popStructural(1);
      betweenBodies = true;
      return;
    }
    if (!frame || frame.documentRoot) { return; }
    if (noForceContainers > frame.noForceDepth!) {
      frame.preclosed = true; return;
    }
    popStructural(frame.level! + 1); closeTo(frame.level!);
    while (stack.length > 1 && stack[stack.length - 1].preclosed) { closeTo(stack.length - 1); }
    if (!qualifiedTag && stack.length === 1 && (name === 'body' || name === 'html')) { betweenBodies = true; }
    restoreStructural();
  };
  const closeTop = (): void => {
    const top = stack[stack.length - 1];
    closeStructural(top.tag, top.qualifiedTag);
  };
  // Lexical behavior follows Android API34 TagSoup HTMLScanner and independent runtime captures.
  // Copyright 2002-2008 John Cowan; Apache-2.0, see rawfile/third_party/srt/notice.txt.
  // States are reimplemented separately from the existing style/paragraph stack; input is consumed once.
  const consumeTag = (tag: string, attributes: FontAttributes = {}): void => {
    // ETAG keeps the whole name up to '>', even embedded slashes. A truly
    // empty name closes the current element. A nonempty name that normalizes
    // to '_' (such as '/') must still target that specific name.
    if (tag === '</>') { closeTop(); return; }
    const match = tag.startsWith('</') ? /^<(\/)([^>]+)>$/.exec(tag) : /^<(\/?)(>?[^ \t\n/>]+)/.exec(tag);
      if (match) {
        const tail = tag.slice(match[0].length);
        // A slash before the name is emitted can discard the pending start tag.
        if (!match[1] && tail.startsWith('/') && !/^\/(?:[ \t\n]+\/)*>$/.test(tail)) { return; }
        match[2] = subtitleMarkupName(match[2]);
      }
      if (match) {
        const rawName = match[2].toLowerCase(); const closing = !!match[1];
      const selfClosing = !closing && !!attributes.selfClosing;
      const first = !contentStarted;
      contentStarted = true;
      if (rawName.includes(':')) {
        // TagSoup treats a qualified element as a container with its own
        // name. Android Html applies the drawing effects of the local name.
        const local = rawName.slice(rawName.lastIndexOf(':') + 1);
        if (closing) { closeStructural(local, rawName); return; }
        if (isSubtitleBlock(local)) { paragraph = true; blockBreak(); }
        openFrame(local, attributes, rawName, true, first);
        if (local === 'img') { append(InlineSubtitleImage.marker, true); }
        restoreStructural();
        if (selfClosing) { closeTop(); }
        return;
      }
      const name = rawName;
      const heading = headingScale(name) > 0;
      const anchor = name === 'a';
      const unknownRoot = first && subtitleHtmlUnknown(name);
      if (!closing && (name === 'script' || name === 'style')) {
          if (name === 'style') {
            // Unlike script, style is outside an anchor's legacy content model.
            for (let j = stack.length - 1; j > 0; j--) {
              if (stack[j].tag === 'a' && !stack[j].qualifiedTag) {
                const restart = suspendInline(j + 1);
                closeTo(j); restartInline(restart); break;
              }
            }
          }
          rawElement = name;
          // Empty raw elements leave the legacy scanner in raw mode until its first end tag.
          rawSelfClosing = selfClosing && tag.endsWith('/>');
          rawLess = false;
        }
      const structural = subtitleHtmlStructure(name);
      if (structural) {
        if (closing) { closeStructural(name); }
        else {
          rectifyStructure(name);
          if (!structural.empty) { openFrame(name, {}, undefined, false, first && name === 'html'); }
          restoreStructural();
          if (!structural.empty && selfClosing) {
            // stage() closes the current top, which can be a restored style.
            closeTop();
          }
        }
        return;
      }
      const inStructure = structuralContext() || name === 'ul' || name === 'li';
      if (inStructure && closing) { closeStructural(name); return; }
      if (inStructure) { rectifyStructure(name); }
      const formatting = heading || anchor || ['b', 'strong', 'i', 'em', 'cite', 'dfn', 'tt', 'u', 'font', 'span', 'p', 'div', 'ul', 'li', 'blockquote', 'big', 'small', 's', 'del', 'strike', 'sup', 'sub'].includes(name);
      if (!closing && !formatting && name !== 'img' && name !== 'br' && !rawElement) {
        openFrame(name, attributes, undefined, true, unknownRoot && stack.length === 1); restoreStructural();
        if (selfClosing) { closeTop(); }
        return;
      }
      if (name === 'img' && !closing) { append(InlineSubtitleImage.marker, true); }
      else if (name === 'br' && !closing) { append('\n'); }
        else if (formatting) {
        const block = isSubtitleBlock(name);
        if (closing) {
          for (let j = stack.length - 1; j > 0; j--) {
              if (stack[j].tag === name && !stack[j].qualifiedTag) {
                  // TagSoup restartably pops descendants at every matched end tag.
                  // Reopen supported phrasing elements; span/font/link attributes end here.
                  const restart = suspendInline(block ? 1 : j + 1);
              closeTo(j); restartInline(restart); break;
            }
          }
        } else {
            if (anchor && stack[stack.length - 1].tag === 'a' && !stack[stack.length - 1].qualifiedTag) {
              // A direct child anchor closes its parent; intervening phrasing elements admit nesting.
              closeTo(stack.length - 1);
            }
          // Structured input already chose its owner in rectifyStructure.
          // A second ancestor scan would close even a containing heading or
          // list item across an intervening element that accepts this block.
          const restart = block && !inStructure ? suspendInline() : [];
          if (block) {
            paragraph = true;
            if (!inStructure) {
              const top = stack[stack.length - 1];
              if (top.tag === 'p' || headingScale(top.tag) > 0) { closeTo(stack.length - 1); }
            }
            blockBreak();
          }
            openFrame(name, attributes);
          restartInline(restart);
          restoreStructural();
          if (selfClosing) {
            closeTop();
          }
        }
      }
      if (name === 'img' || name === 'br') { restoreStructural(); }
    }
  };
  for (let i = 0; i < value.length; i++) {
    const character = value[i];
    if (rawElement) {
      if (rawLess) {
        rawLess = false;
        if (character === '/') {
          appendText(value.slice(plainStart, i - 1), false);
          let end = value.indexOf('>', i + 1);
          if (end < 0) { end = value.length; }
          const name = value.slice(i + 1, end).replace(/[ \t\n]/g, '');
          if (rawSelfClosing) {
            rawElement = ''; rawSelfClosing = false;
            consumeTag('</' + name + '>');
          } else if (name.toLowerCase() === rawElement) { rawElement = ''; }
          else { appendText('</' + name + '>', false); }
          i = end; plainStart = Math.min(end + 1, value.length);
        }
      } else if (character === '<') { rawLess = true; }
      continue;
    }
    if (character !== '<') { continue; }
    let next = i + 1;
    while (value[next] === '<') { next++; }
    // Whitespace after '<' is visible character data, not the start of an element.
    if (next === value.length || /[ \t\n]/.test(value[next])) { i = next - 1; continue; }
    const markup = next - 1;
    if (value[markup + 1] === '!') {
      appendText(value.slice(plainStart, i));
      const declaration = scanMarkupDeclaration(value, markup + 2);
      if (declaration.contentStart >= 0) {
        appendText(value.slice(declaration.contentStart, declaration.contentEnd), false);
      }
      i = declaration.end;
      plainStart = Math.min(i + 1, value.length); continue;
    }
    if (value[markup + 1] === '?') {
      appendText(value.slice(plainStart, i));
      const end = value.indexOf('>', markup + 2);
      i = end < 0 ? value.length : end;
      plainStart = Math.min(i + 1, value.length); continue;
    }
    appendText(value.slice(plainStart, i));
    if (value[next] === '/') {
      const end = value.indexOf('>', next + 1);
      if (end < 0) { plainStart = value.length; break; }
      // Repeated '<' characters remain part of the pending name. They
      // normalize away later, but '<</>' is not an anonymous close.
      const pending = value.slice(i, markup) + value.slice(next + 1, end).replace(/[ \t\n]/g, '');
      consumeTag('</' + pending + '>');
      i = end; plainStart = end + 1; continue;
    }
    // The first character (even '>') belongs to the pending tag name.
    let nameEnd = next + 1;
    while (nameEnd < value.length && !/[ \t\n/>]/.test(value[nameEnd])) { nameEnd++; }
    const attributes: FontAttributes = {};
    const end = scanAttributes(value, nameEnd, attributes);
    // At EOF only a name already emitted by whitespace can reach the formatter.
    if (end < value.length || (nameEnd < value.length && /[ \t\n]/.test(value[nameEnd]))) {
      consumeTag(value.slice(markup, end + 1), attributes);
    }
    i = end; plainStart = Math.min(end + 1, value.length);
  }
  const end = rawElement && rawLess ? value.length - 1 : value.length;
  appendText(value.slice(plainStart, end), !rawElement);
  suspendInline(); closeTo(1);
  while (strikeMarks.length) { endMark(strikeMarks); }
  while (backgroundMarks.length) { endMark(backgroundMarks); }
  while (colorMarks.length) { endMark(colorMarks); }
  // Replay typeface and script spans in closing order. Each script operation uses
  // the font already applied at that point, even if a nested font ended it early.
  const baselineIndices: number[] = pieces.map((): number => 0);
  for (const span of spans) {
    for (let i = span.start; i < span.end; i++) {
      if (span.property === 'color') { pieces[i].color = span.value; }
        else if (span.property === 'link') { pieces[i].color = span.value; pieces[i].underline = true; }
      else if (span.property === 'background') { pieces[i].background = span.value; }
      else if (span.property === 'family') { if (span.value) { pieces[i].family = span.value; } }
      else if (span.property === 'baseline') {
        const run = pieces[i];
        const index = baselineIndices[i]++;
        const step = run.baselines[index];
        if (index === 0) { run.baselines = run.baselines.slice(); }
        run.baselines[index] = new SubtitleBaseline(step.direction, step.sizeScale, run.family, step.bold, step.italic);
      }
      else { pieces[i].strike = true; }
    }
  }
  if (paragraph) { pieces.forEach((run: SubtitleRun): void => { run.paragraph = true; }); }
  const text = pieces.map((run: SubtitleRun) => run.text).join('');
  // Html's legacy ParagraphStyle finalization excludes one trailing blank line.
  for (const span of paragraphs) {
    if (span.end >= 2 && text.slice(span.end - 2, span.end) === '\n\n') { span.end--; }
  }
  const paragraphSpans = paragraphs.filter((span: SubtitleParagraphSpan): boolean => span.start < span.end);
  if (!pieces.some((run: SubtitleRun) => hasStyle(run))) { return new SubtitleContent(text); }
  const runs: SubtitleRun[] = [];
  for (const run of pieces) {
    if (run.text) {
      const previous = runs[runs.length - 1];
      if (previous && sameStyle(previous, run)) { previous.text += run.text; }
      else { runs.push(new SubtitleRun(run.text, run)); }
    }
  }
  return new SubtitleContent(text, runs.some((run: SubtitleRun) => hasStyle(run)) ? runs : EMPTY_SUBTITLE_RUNS, paragraphSpans);
}
