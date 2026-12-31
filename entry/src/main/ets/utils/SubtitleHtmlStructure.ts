// Body content categories follow Android's TagSoup HTMLSchema.
// Copyright 2002-2008 John Cowan; Apache-2.0, see rawfile/third_party/srt/notice.txt.
// These legacy elements have structural effects even when Html draws no span.
// This does not turn unrecognized HTML5 names into legacy block elements.
enum HtmlContent {
  Text = 1, Inline = 2, Block = 4, Table = 8, Paragraph = 16, ListItem = 32,
  Definition = 64, Tabular = 128, Form = 256, Row = 512, Cell = 1024,
  Column = 2048, Legend = 4096, NonLink = 8192, Root = 16384, Html = 32768,
  Head = 65536, Body = 131072, Frame = 262144, Options = 524288, Option = 1048576,
  Parameter = 2097152, Area = 4194304
}
export class SubtitleHtmlStructure {
  constructor(public model: number, public member: number, public parent: string = '',
    public empty: boolean = false, public noForce: boolean = false) {}
}
const textInline = HtmlContent.Text | HtmlContent.Inline;
const flow = textInline | HtmlContent.Block;
const inlineMember = HtmlContent.Inline | HtmlContent.NonLink;
// The virtual document already admits ordinary body content. Explicit document
// containers must still escape inline styles and paragraphs.
const body = new SubtitleHtmlStructure(flow | HtmlContent.Root | HtmlContent.Html, 0);
const inline = new SubtitleHtmlStructure(textInline, inlineMember);
const unknown = new SubtitleHtmlStructure(-1, -1);
const phrasing = new Set<string>(('abbr acronym b bdo big blink br canvas cite code comment dfn em font i iframe img input kbd label marquee nobr object q rb rbc rp rt rtc ruby s samp small span strike strong sub sup tt u var wbr basefont').split(' '));
const structures: Map<string, SubtitleHtmlStructure> = new Map<string, SubtitleHtmlStructure>();
function structural(names: string, model: number, member: number, parent: string = '',
  empty: boolean = false, noForce: boolean = false): void {
  for (const name of names.split(' ')) { structures.set(name, new SubtitleHtmlStructure(model, member, parent, empty, noForce)); }
}
structural('address', textInline | HtmlContent.Paragraph, HtmlContent.Block);
structural('center noscript', flow, HtmlContent.Block);
structural('pre listing xmp', textInline, HtmlContent.Block);
structural('dl', HtmlContent.Definition, HtmlContent.Block);
structural('dt', textInline, HtmlContent.Definition, 'dl');
structural('dd', flow, HtmlContent.Definition, 'dl');
structural('dir menu ol', HtmlContent.ListItem, HtmlContent.Block);
structural('fieldset', flow | HtmlContent.Legend, HtmlContent.Block, 'form');
structural('legend', textInline, HtmlContent.Legend, 'fieldset');
structural('form', flow | HtmlContent.NonLink | HtmlContent.Row | HtmlContent.Cell,
  HtmlContent.Block | HtmlContent.Form, '', false, true);
structural('hr', 0, HtmlContent.Block, '', true);
structural('table', HtmlContent.Form | HtmlContent.Tabular, HtmlContent.Block | HtmlContent.Table, '', false, true);
structural('tbody', HtmlContent.Row, HtmlContent.Tabular, 'table');
structural('thead tfoot', HtmlContent.Row | HtmlContent.Form | HtmlContent.Cell, HtmlContent.Tabular, 'table');
structural('tr', HtmlContent.Form | HtmlContent.Cell, HtmlContent.Row | HtmlContent.Tabular, 'tbody');
structural('td th', flow, HtmlContent.Cell, 'tr');
structural('caption', textInline, HtmlContent.Tabular, 'table');
structural('colgroup', HtmlContent.Column, HtmlContent.Tabular, 'table');
structural('col', 0, HtmlContent.Column | HtmlContent.Tabular, 'table', true);
structural('html', HtmlContent.Html, HtmlContent.Root);
structural('head', HtmlContent.Head, HtmlContent.Html, 'html');
structural('body', flow, HtmlContent.Html | HtmlContent.Body, 'html');
structural('title', HtmlContent.Text, HtmlContent.Head, 'head');
structural('base bgsound meta isindex', 0, HtmlContent.Head, 'head', true);
structural('link', 0, HtmlContent.Head | HtmlContent.Inline, 'head', true);
structural('frameset', HtmlContent.Frame, HtmlContent.Frame | HtmlContent.Html, 'html');
structural('frame', 0, HtmlContent.Frame, 'frameset', true);
structural('noframes', HtmlContent.Body | HtmlContent.Block | HtmlContent.Inline,
  HtmlContent.Block | HtmlContent.Html | HtmlContent.Frame, 'html');
structural('button', flow, inlineMember, 'form');
structural('iframe', flow, inlineMember, 'body');
structural('select', HtmlContent.Options, HtmlContent.Inline, 'form');
structural('optgroup', HtmlContent.Options, HtmlContent.Options, 'select');
structural('option', HtmlContent.Text, HtmlContent.Option | HtmlContent.Options, 'select');
structural('textarea', HtmlContent.Text, HtmlContent.Inline, 'form');
structural('applet', flow | HtmlContent.Parameter, inlineMember);
structural('object', flow | HtmlContent.Parameter, HtmlContent.Head | inlineMember);
structural('param', 0, HtmlContent.Parameter, 'object', true);
structural('map', HtmlContent.Block | HtmlContent.Area, HtmlContent.Inline);
structural('area', 0, HtmlContent.Area, 'map', true);
structural('input basefont wbr', 0, inlineMember, '', true);
export function subtitleHtmlStructure(name: string): SubtitleHtmlStructure | undefined { return structures.get(name); }
export function subtitleHtmlUnknown(name: string): boolean { return contentType(name) === unknown; }
export function subtitleHtmlCanContainRoot(name: string): boolean { return (HtmlContent.Root & contentType(name).member) !== 0; }
export function subtitleHtmlParent(name: string): string {
  if (!name || name === 'html') { return ''; }
  if (name === 'script') { return 'html'; }
  if (name === 'style') { return 'head'; }
  return contentType(name).parent || 'body';
}
function contentType(name: string): SubtitleHtmlStructure {
  const structure = structures.get(name); if (structure) { return structure; }
  if (!name) { return body; }
  if (name === '#text') { return new SubtitleHtmlStructure(0, HtmlContent.Text); }
  if (name === 'p') { return new SubtitleHtmlStructure(textInline | HtmlContent.Table, HtmlContent.Block | HtmlContent.Paragraph); }
  if (/^h[1-6]$/.test(name)) { return new SubtitleHtmlStructure(textInline, HtmlContent.Block); }
  if (name === 'div' || name === 'blockquote') { return new SubtitleHtmlStructure(flow, HtmlContent.Block); }
  if (name === 'ul') { return new SubtitleHtmlStructure(HtmlContent.ListItem, HtmlContent.Block); }
  if (name === 'li') { return new SubtitleHtmlStructure(flow, HtmlContent.ListItem, 'ul'); }
  if (name === 'a') { return new SubtitleHtmlStructure(HtmlContent.Text | HtmlContent.NonLink, HtmlContent.Inline); }
  // Edit elements accept blocks, but do not belong to the NonLink category.
  // An anchor can contain them only through an intervening container.
  if (name === 'del' || name === 'ins') { return new SubtitleHtmlStructure(flow, HtmlContent.Inline | HtmlContent.Block); }
  if (name === 'style') { return new SubtitleHtmlStructure(HtmlContent.Text, HtmlContent.Head | HtmlContent.Inline); }
  if (name === 'script') { return new SubtitleHtmlStructure(HtmlContent.Text, ~HtmlContent.Root); }
  // TagSoup bogons admit every content category. A new HTML5 name must not
  // accidentally close a legacy list or become a legacy block itself.
  return phrasing.has(name) ? inline : unknown;
}
export function subtitleHtmlCanContain(parent: string, child: string): boolean {
  return (contentType(parent).model & contentType(child).member) !== 0;
}
