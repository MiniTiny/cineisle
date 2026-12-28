const assert = require('node:assert/strict');
const fs = require('node:fs');
const crypto = require('node:crypto');
const h = require('./feature-regression.test.cjs');
const { parseWebVttCss, webVttCssColor, webVttMatchingStyles, WebVttWorkBudget } = h.load('utils/WebVttCss.ts');
const fixture = JSON.parse(fs.readFileSync('tests/fixtures/webvtt-media3-reference.json'));
const tests = [], test = (name, run) => tests.push([name, run]);
const css = row => row.document.split('STYLE\n')[1].split('\n\n')[0];
const row = id => fixture.cases.find(value => value.id === id);
const hex = color => '#' + color.toString(16).padStart(8, '0').toUpperCase();
for (const id of ['css-global', 'css-color-green', 'css-color-rebecca', 'css-color-rgba', 'css-color-hex-alpha', 'css-color-rgb', 'css-color-transparent', 'css-duplicate-property']) {
  test(`independent Android native CSS foreground: ${id}`, () => {
    const reference = row(id); const expected = reference.groups[0].cues[0].spans.find(span => span.class.endsWith('.ForegroundColorSpan')).color;
    assert.equal(parseWebVttCss(css(reference))[0].color, hex(expected));
  });
}
test('portable oracle retains authored documents and independent native identities', () => {
  assert.equal(fixture.schema, 'cineisle.webvtt-media3-reference.v2'); assert.equal(fixture.cases.length, 98);
  assert.equal(fixture.androidBaseline, '225fba7cb5ad68865986a96e4b62d883c1d987a0'); assert.equal(fixture.media3Version, '1.2.1');
  assert.equal(fixture.androidApi, 34); assert.equal(fixture.cases.reduce((n, row) => n + row.groups.length, 0), 102);
  for (const row of fixture.cases) assert.equal(crypto.createHash('sha256').update(row.document).digest('hex'), row.documentSha256, row.id);
});
test('CSS short hex rejection matches the independently rejected native document', () => {
  const reference = row('css-color-short-invalid'); assert.equal(reference.outcome, 'rejected');
  assert.throws(() => parseWebVttCss(css(reference)), /subtitle_failed/);
});
test('actual native combined emphasis and underline keep unsupported resets absent', () => {
  const global = parseWebVttCss(css(row('css-global')))[0];
  const expected = row('css-global').groups[0].cues[0].spans;
  assert.equal(Number(global.bold) | Number(global.italic) << 1, expected.find(s => s.class.endsWith('.StyleSpan')).style);
  assert.equal(global.underline, expected.some(s => s.class.endsWith('.UnderlineSpan')));
  const normal = parseWebVttCss(css(row('css-normal-does-not-reset')))[0]; assert.equal(normal.fontStyleSet, false);
  const unsupported = parseWebVttCss(css(row('css-line-through-unsupported')))[0]; assert.equal(unsupported.underline, false);
});
test('font-family token normalization matches the native TypefaceSpan including quotes', () => {
  const reference = row('css-quoted-family'); const expected = reference.groups[0].cues[0].spans.find(s => s.class.endsWith('.TypefaceSpan')).family;
  assert.equal(parseWebVttCss(css(reference))[0].family, expected);
});
test('pixel, relative and zero font sizes remain distinct for the renderer', () => {
  for (const [id, unit, size] of [['css-absolute-size', 'px', 24], ['css-zero-absolute', 'px', 0], ['css-zero-relative', 'em', 0]]) {
    const rule = parseWebVttCss(css(row(id)))[0]; assert.equal(rule.sizeUnit, unit); assert.equal(rule.size, size);
  }
  const fractional = parseWebVttCss(css(row('css-fractional-absolute')))[0];
  const nativeSize = row('css-fractional-absolute').groups[0].cues[0].spans.find(s => s.class.endsWith('.AbsoluteSizeSpan')).size;
  assert.equal(Math.trunc(fractional.size), nativeSize);
  const comment = parseWebVttCss(css(row('css-comment-tokens')))[0]; assert.equal(comment.sizeUnit, 'em'); assert.equal(comment.size, 1.5);
});
test('specificity preserves class/tag/voice/id order and whole-cue matching', () => {
  const rules = parseWebVttCss('::cue{color:blue;}::cue(.hot){color:red;}::cue(c.hot){color:lime;}::cue(c.hot[voice="Alice"]){color:yellow;}::cue(#cue1){color:white;}');
  const matches = webVttMatchingStyles(rules, 'cue1', { name: 'c', classes: ['hot'], voice: 'Alice' }, new WebVttWorkBudget());
  assert.deepEqual(Array.from(matches, rule => rule.color), ['#FFFF0000', '#FF00FF00', '#FFFFFF00', '#FFFFFFFF']);
  const root = webVttMatchingStyles(rules, 'cue1', { name: '', classes: [], voice: '' }, new WebVttWorkBudget());
  assert.deepEqual(Array.from(root, rule => rule.color), ['#FF0000FF', '#FFFFFFFF']);
});
test('malformed trailing CSS retains only complete preceding rules', () => {
  assert.equal(parseWebVttCss('::cue{color:red;} not-a-cue {color:lime;}').length, 1);
  assert.equal(parseWebVttCss('::cue{color:red;}::cue{color:lime;').length, 1);
  assert.equal(parseWebVttCss('::cue{!;color:red;}')[0].color, '#FFFF0000');
});
test('rule and work budgets reject exhaustion rather than discard styling', () => {
  assert.equal(parseWebVttCss('::cue{color:red;}'.repeat(512)).length, 512);
  assert.throws(() => parseWebVttCss('::cue{color:red;}'.repeat(513)), /subtitle_failed/);
  const budget = new WebVttWorkBudget(); budget.spend(8 * 1024 * 1024);
  assert.throws(() => parseWebVttCss('::cue{color:red;}', budget), /subtitle_failed/);
});
test('long internal selector whitespace and comments use bounded forward scanning', () => {
  const started = performance.now();
  const result = parseWebVttCss('::cue(x' + ' '.repeat(500000) + 'y) { color:red; } /*' + '*'.repeat(500000) + '/');
  assert.equal(result.length, 1); assert.equal(result[0].color, '#FFFF0000'); assert.ok(performance.now() - started < 1500);
});
test('CSS float alpha follows Java cast boundaries and rejects malformed decimal text', () => {
  assert.equal(webVttCssColor('rgba(12,34,56,99999999999999999999999)'), '#FF0C2238');
  assert.throws(() => webVttCssColor('rgba(12,34,56,.)'), /subtitle_failed/);
});
test('Media3 byte delimiters and ASCII-only family folding preserve non-ASCII declaration behavior', () => {
  const rules = parseWebVttCss('::cue(v[voice="Å"]) {font-family:MÜNCHEN;}');
  assert.equal(rules[0].voice, 'Å'); assert.equal(rules[0].family, 'm\u00C3\u009Cnchen');
  assert.equal(parseWebVttCss('::cue {font-family:"😀 SERIF";}')[0].family, '"\u00F0\u009F\u0098\u0080serif"');
});
for (const [name, run] of tests) { run(); console.log('PASS ' + name); }
console.log(`${tests.length} WebVTT CSS regressions passed. Full cue/timing/rendering and Harmony native acceptance remain separate.`);
