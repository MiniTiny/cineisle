/*
 * WebVTT CSS token/selector/color semantics adapted from AndroidX Media3 1.2.1,
 * WebvttCssParser.java, WebvttCssStyle.java and ColorParser.java.
 * Copyright (C) 2016 The Android Open Source Project.
 * Licensed under the Apache License, Version 2.0.
 * http://www.apache.org/licenses/LICENSE-2.0
 * See rawfile/third_party/webvtt/notice.txt for the full attribution/license.
 */

// CSS and cue matching share a bounded work account for one WebVTT document.
// Exhaustion rejects the document; it never silently drops author styling.
export class WebVttWorkBudget {
  private remaining: number = 8 * 1024 * 1024;
  spend(amount: number = 1): void {
    this.remaining -= amount;
    if (this.remaining < 0) { throw new Error('subtitle_failed'); }
  }
}
export class WebVttCssLimits {
  static readonly maximumRules: number = 512;
  static readonly maximumFamilyCodeUnits: number = 128;
}
export interface WebVttElement { name: string; classes: string[]; voice: string }
export class WebVttCssRule {
  id: string = '';
  tag: string = '';
  classes: string[] = [];
  voice: string = '';
  color: string = '';
  background: string = '';
  family: string = '';
  bold: boolean = false;
  italic: boolean = false;
  underline: boolean = false;
  fontStyleSet: boolean = false;
  size: number | undefined = undefined;
  sizeUnit: string = '';
  rubyPosition: number = 0;
  combineUpright: boolean = false;
}

const CSS_COLORS: Map<string, string> = new Map<string, string>();
for (const entry of (
  'aliceblue=FFF0F8FF antiquewhite=FFFAEBD7 aqua=FF00FFFF aquamarine=FF7FFFD4 azure=FFF0FFFF beige=FFF5F5DC bisque=FFFFE4C4 black=FF000000 ' +
  'blanchedalmond=FFFFEBCD blue=FF0000FF blueviolet=FF8A2BE2 brown=FFA52A2A burlywood=FFDEB887 cadetblue=FF5F9EA0 chartreuse=FF7FFF00 chocolate=FFD2691E ' +
  'coral=FFFF7F50 cornflowerblue=FF6495ED cornsilk=FFFFF8DC crimson=FFDC143C cyan=FF00FFFF darkblue=FF00008B darkcyan=FF008B8B darkgoldenrod=FFB8860B ' +
  'darkgray=FFA9A9A9 darkgreen=FF006400 darkgrey=FFA9A9A9 darkkhaki=FFBDB76B darkmagenta=FF8B008B darkolivegreen=FF556B2F darkorange=FFFF8C00 darkorchid=FF9932CC ' +
  'darkred=FF8B0000 darksalmon=FFE9967A darkseagreen=FF8FBC8F darkslateblue=FF483D8B darkslategray=FF2F4F4F darkslategrey=FF2F4F4F darkturquoise=FF00CED1 darkviolet=FF9400D3 ' +
  'deeppink=FFFF1493 deepskyblue=FF00BFFF dimgray=FF696969 dimgrey=FF696969 dodgerblue=FF1E90FF firebrick=FFB22222 floralwhite=FFFFFAF0 forestgreen=FF228B22 ' +
  'fuchsia=FFFF00FF gainsboro=FFDCDCDC ghostwhite=FFF8F8FF gold=FFFFD700 goldenrod=FFDAA520 gray=FF808080 green=FF008000 greenyellow=FFADFF2F ' +
  'grey=FF808080 honeydew=FFF0FFF0 hotpink=FFFF69B4 indianred=FFCD5C5C indigo=FF4B0082 ivory=FFFFFFF0 khaki=FFF0E68C lavender=FFE6E6FA ' +
  'lavenderblush=FFFFF0F5 lawngreen=FF7CFC00 lemonchiffon=FFFFFACD lightblue=FFADD8E6 lightcoral=FFF08080 lightcyan=FFE0FFFF lightgoldenrodyellow=FFFAFAD2 lightgray=FFD3D3D3 ' +
  'lightgreen=FF90EE90 lightgrey=FFD3D3D3 lightpink=FFFFB6C1 lightsalmon=FFFFA07A lightseagreen=FF20B2AA lightskyblue=FF87CEFA lightslategray=FF778899 lightslategrey=FF778899 ' +
  'lightsteelblue=FFB0C4DE lightyellow=FFFFFFE0 lime=FF00FF00 limegreen=FF32CD32 linen=FFFAF0E6 magenta=FFFF00FF maroon=FF800000 mediumaquamarine=FF66CDAA ' +
  'mediumblue=FF0000CD mediumorchid=FFBA55D3 mediumpurple=FF9370DB mediumseagreen=FF3CB371 mediumslateblue=FF7B68EE mediumspringgreen=FF00FA9A mediumturquoise=FF48D1CC mediumvioletred=FFC71585 ' +
  'midnightblue=FF191970 mintcream=FFF5FFFA mistyrose=FFFFE4E1 moccasin=FFFFE4B5 navajowhite=FFFFDEAD navy=FF000080 oldlace=FFFDF5E6 olive=FF808000 ' +
  'olivedrab=FF6B8E23 orange=FFFFA500 orangered=FFFF4500 orchid=FFDA70D6 palegoldenrod=FFEEE8AA palegreen=FF98FB98 paleturquoise=FFAFEEEE palevioletred=FFDB7093 ' +
  'papayawhip=FFFFEFD5 peachpuff=FFFFDAB9 peru=FFCD853F pink=FFFFC0CB plum=FFDDA0DD powderblue=FFB0E0E6 purple=FF800080 rebeccapurple=FF663399 ' +
  'red=FFFF0000 rosybrown=FFBC8F8F royalblue=FF4169E1 saddlebrown=FF8B4513 salmon=FFFA8072 sandybrown=FFF4A460 seagreen=FF2E8B57 seashell=FFFFF5EE ' +
  'sienna=FFA0522D silver=FFC0C0C0 skyblue=FF87CEEB slateblue=FF6A5ACD slategray=FF708090 slategrey=FF708090 snow=FFFFFAFA springgreen=FF00FF7F ' +
  'steelblue=FF4682B4 tan=FFD2B48C teal=FF008080 thistle=FFD8BFD8 tomato=FFFF6347 transparent=00000000 turquoise=FF40E0D0 violet=FFEE82EE ' +
  'wheat=FFF5DEB3 white=FFFFFFFF whitesmoke=FFF5F5F5 yellow=FFFFFF00 yellowgreen=FF9ACD32'
).split(' ')) {
  const pair = entry.split('='); CSS_COLORS.set(pair[0], '#' + pair[1]);
}
function argb(value: number): string { return '#' + (value >>> 0).toString(16).padStart(8, '0').toUpperCase(); }
function asciiLower(value: string): string {
  return value.replace(/[A-Z]/g, (character: string): string => String.fromCharCode(character.charCodeAt(0) + 32));
}
export function webVttCssColor(source: string): string {
  const value = source.replace(/ /g, '');
  if (/^#[0-9a-f]{6}$/i.test(value)) { return '#FF' + value.slice(1).toUpperCase(); }
  if (/^#[0-9a-f]{8}$/i.test(value)) { return '#' + value.slice(7, 9).toUpperCase() + value.slice(1, 7).toUpperCase(); }
  const rgba = /^rgba\((\d{1,3}),(\d{1,3}),(\d{1,3}),(\d*\.?\d*)\)$/.exec(value);
  if (rgba && rgba[4]) {
    const fraction = Math.fround(Number(rgba[4]));
    if (Number.isNaN(fraction)) { throw new Error('subtitle_failed'); }
    // Java float-to-int casts saturate; JavaScript bitwise conversion wraps.
    const scaled = Math.fround(255 * fraction);
    const alpha = scaled >= 2147483647 ? 2147483647 : Math.trunc(scaled);
    return argb((alpha << 24) | (Number(rgba[1]) << 16) | (Number(rgba[2]) << 8) | Number(rgba[3]));
  }
  const rgb = /^rgb\((\d{1,3}),(\d{1,3}),(\d{1,3})\)$/.exec(value);
  if (rgb) { return argb(0xFF000000 | (Number(rgb[1]) << 16) | (Number(rgb[2]) << 8) | Number(rgb[3])); }
  const color = CSS_COLORS.get(asciiLower(value));
  if (color) { return color; }
  throw new Error('subtitle_failed');
}

// Empty selectors apply only to the whole-cue virtual tag, not each child tag.
function specificity(rule: WebVttCssRule, cueId: string, element: WebVttElement, classes: Set<string>): number {
  if (!rule.id && !rule.tag && !rule.classes.length && !rule.voice) { return element.name ? 0 : 1; }
  if ((rule.id && rule.id !== cueId) || (rule.tag && rule.tag !== element.name) ||
    (rule.voice && rule.voice !== element.voice) || rule.classes.some((name: string): boolean => !classes.has(name))) { return 0; }
  return (rule.id ? 0x40000000 : 0) + (rule.tag ? 2 : 0) + (rule.voice ? 4 : 0) + rule.classes.length * 4;
}
export function webVttSpecificity(rule: WebVttCssRule, cueId: string, element: WebVttElement): number {
  return specificity(rule, cueId, element, new Set<string>(element.classes));
}
interface ScoredRule { score: number; order: number; rule: WebVttCssRule }
export function webVttMatchingStyles(rules: WebVttCssRule[], cueId: string, element: WebVttElement,
  budget: WebVttWorkBudget): WebVttCssRule[] {
  budget.spend(element.classes.length);
  const classes = new Set<string>(element.classes);
  const result: ScoredRule[] = [];
  rules.forEach((rule: WebVttCssRule, index: number): void => {
    budget.spend(1 + rule.classes.length);
    const score = specificity(rule, cueId, element, classes);
    if (score > 0) { result.push({ score: score, order: index, rule: rule }); }
  });
  return result.sort((a: ScoredRule, b: ScoredRule): number => a.score - b.score || a.order - b.order)
    .map((item: ScoredRule): WebVttCssRule => item.rule);
}

function asciiTrim(value: string): string {
  let first = 0; let last = value.length;
  while (first < last && value.charCodeAt(first) <= 0x20) { ++first; }
  while (last > first && value.charCodeAt(last - 1) <= 0x20) { --last; }
  return value.slice(first, last);
}

class CssReader {
  position: number = 0;
  private source: string;
  constructor(source: string) { this.source = source; }
  skip(): void {
    while (this.position < this.source.length) {
      if (/[\t\r\n\f ]/.test(this.source[this.position])) { ++this.position; continue; }
      if (this.source.startsWith('/*', this.position)) {
        const end = this.source.indexOf('*/', this.position + 2);
        this.position = end < 0 ? this.source.length : end + 2; continue;
      }
      return;
    }
  }
  identifier(): string {
    const start = this.position;
    while (this.position < this.source.length && /[a-zA-Z0-9#._-]/.test(this.source[this.position])) { ++this.position; }
    return this.source.slice(start, this.position);
  }
  token(): string {
    this.skip();
    if (this.position >= this.source.length) { return ''; }
    const identifier = this.identifier(); if (identifier) { return identifier; }
    let code = this.source.codePointAt(this.position)!;
    this.position += code > 0xFFFF ? 2 : 1;
    // Media3 reads non-identifier delimiters as unsigned UTF-8 bytes cast to chars.
    // Selectors use the decoded substring; declaration values preserve this byte behavior.
    if (code < 0x80) { return String.fromCharCode(code); }
    if (code >= 0xD800 && code <= 0xDFFF) { code = 0x3F; }
    if (code < 0x80) { return String.fromCharCode(code); }
    if (code < 0x800) { return String.fromCharCode(0xC0 | (code >> 6), 0x80 | (code & 0x3F)); }
    if (code < 0x10000) { return String.fromCharCode(0xE0 | (code >> 12), 0x80 | ((code >> 6) & 0x3F), 0x80 | (code & 0x3F)); }
    return String.fromCharCode(0xF0 | (code >> 18), 0x80 | ((code >> 12) & 0x3F), 0x80 | ((code >> 6) & 0x3F), 0x80 | (code & 0x3F));
  }
  selector(): string | undefined {
    this.skip();
    if (!this.source.startsWith('::cue', this.position)) { return undefined; }
    this.position += 5;
    const start = this.position; const token = this.token();
    if (token === '{') { this.position = start; return ''; }
    if (token !== '(') { return undefined; }
    const end = this.source.indexOf(')', this.position);
    if (end < 0) { this.position = this.source.length; return undefined; }
    const target = asciiTrim(this.source.slice(this.position, end));
    this.position = end + 1; return target;
  }
  declaration(rule: WebVttCssRule): void {
    this.skip(); const before = this.position; const property = this.identifier();
    // A malformed delimiter must make progress instead of repeating the same byte.
    if (!property) { this.position = Math.min(this.source.length, before + 1); return; }
    if (this.token() !== ':') { return; }
    const parts: string[] = [];
    while (this.position < this.source.length) {
      const before = this.position; const token = this.token();
      if (!token) { return; }
      if (token === ';' || token === '}') {
        if (token === '}') { this.position = before; }
        const value = parts.join(''); if (value) { applyDeclaration(rule, property, value); } return;
      }
      parts.push(token);
    }
  }
}
function applySelector(rule: WebVttCssRule, source: string): void {
  const bracket = source.indexOf('[');
  if (bracket >= 0) {
    const match = /^\[voice="([^"]*)"\]$/.exec(source.slice(bracket));
    if (match) { rule.voice = match[1]; }
    source = source.slice(0, bracket);
  }
  const parts = source.split('.');
  // A trailing dot requires the empty class; it does not turn into a whole-cue selector.
  const tag = parts[0]; const hash = tag.indexOf('#');
  if (hash >= 0) { rule.tag = tag.slice(0, hash); rule.id = tag.slice(hash + 1); }
  else { rule.tag = tag; }
  rule.classes = Array.from(new Set<string>(parts.slice(1)));
}
function applyDeclaration(rule: WebVttCssRule, property: string, value: string): void {
  if (property === 'color') { rule.color = webVttCssColor(value); }
  else if (property === 'background-color') { rule.background = webVttCssColor(value); }
  else if (property === 'font-weight' && value === 'bold') { rule.bold = true; rule.fontStyleSet = true; }
  else if (property === 'font-style' && value === 'italic') { rule.italic = true; rule.fontStyleSet = true; }
  else if (property === 'text-decoration' && value === 'underline') { rule.underline = true; }
  else if (property === 'ruby-position' && ['over', 'under'].includes(value)) { rule.rubyPosition = value === 'over' ? 1 : 2; }
  else if (property === 'text-combine-upright') { rule.combineUpright = value === 'all' || value.startsWith('digits'); }
  else if (property === 'font-family') {
    if (value.length > WebVttCssLimits.maximumFamilyCodeUnits) { throw new Error('subtitle_failed'); }
    rule.family = asciiLower(value);
  } else if (property === 'font-size') {
    const match = /^((?:[0-9]*\.)?[0-9]+)(px|em|%)$/.exec(asciiLower(value));
    if (match) {
      const size = Math.fround(Number(match[1])); if (!Number.isFinite(size)) { throw new Error('subtitle_failed'); }
      rule.size = size; rule.sizeUnit = match[2];
    }
  }
}
export function parseWebVttCss(source: string, budget: WebVttWorkBudget = new WebVttWorkBudget()): WebVttCssRule[] {
  budget.spend(source.length);
  const reader = new CssReader(source); const result: WebVttCssRule[] = [];
  while (true) {
    const selector = reader.selector(); if (selector === undefined || reader.token() !== '{') { return result; }
    const rule = new WebVttCssRule(); applySelector(rule, selector);
    let token = '';
    while (true) {
      const position = reader.position; token = reader.token();
      if (!token || token === '}') { break; }
      reader.position = position; reader.declaration(rule);
    }
    if (token !== '}') { return result; }
    if (result.length >= WebVttCssLimits.maximumRules) { throw new Error('subtitle_failed'); }
    result.push(rule);
  }
}
