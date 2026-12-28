const assert = require('node:assert/strict');
const fs = require('node:fs');
const h = require('./feature-regression.test.cjs');
const { parseWebVtt } = h.load('utils/WebVtt.ts');
const { parseSubtitles, subtitleContentAt } = h.load('utils/Playback.ts');
const { SubtitleRun, PositionedSubtitle, SubtitleContent } = h.load('utils/InlineSubtitle.ts');
const { WebVttLayout } = h.load('utils/WebVttLayout.ts');
const { displaySubtitleContent } = h.load('utils/SubtitlePresentation.ts');
const fixture = JSON.parse(fs.readFileSync('tests/fixtures/webvtt-media3-reference.json'));
const tests = [], test = (name, run) => tests.push([name, run]);
const number = (actual, expected, label) => assert.ok(Math.abs(actual - expected) < 0.000001, `${label}: ${actual} vs ${expected}`);
const color = (value, fallback) => value ? Number.parseInt(value.slice(1), 16) : fallback;
function units(runs) {
  return Array.from(runs).flatMap(run => Array.from({ length: run.text.length }, () => ({ family: run.family, color: color(run.color, 0xFFFFFFFF),
    background: color(run.background, 0), sizePx: run.sizePx ?? Math.fround(40 * run.sizeScale), underline: run.underline,
    strike: run.strike, typefaceStyle: (run.bold ? 1 : 0) | (run.italic ? 2 : 0) })));
}
for (const row of fixture.cases) test(`independent native WebVTT cue and paint metadata: ${row.id}`, () => {
  if (row.outcome === 'rejected') { assert.throws(() => parseWebVtt(row.document), /subtitle_failed/); return; }
  const cues = parseWebVtt(row.document);
  if (!row.groups.length) { assert.equal(cues.length, 0); return; }
  for (const group of row.groups) {
    if (group.durationUs <= 0) continue; // Retained raw legacy duplicate-event observations have no visible interval.
    const position = (group.startTimeUs + group.durationUs / 2) / 1000;
    const actual = subtitleContentAt(cues, position).positioned;
    assert.equal(actual.length, group.cues.length, `${row.id}@${position}`);
    group.cues.forEach((expected, index) => {
      const cue = actual[index], layout = cue.webvtt;
      assert.equal(cue.text, expected.text, row.id); assert.ok(layout, row.id);
      for (const key of ['line', 'position', 'size']) number(layout[key], expected[key], `${row.id}.${key}`);
      for (const key of ['lineType', 'lineAnchor', 'positionAnchor', 'verticalType']) assert.equal(layout[key], expected[key], `${row.id}.${key}`);
      assert.equal(layout.alignment, { ALIGN_NORMAL: 'start', ALIGN_CENTER: 'center', ALIGN_OPPOSITE: 'end' }[expected.textAlignment], row.id);
      const painted = group.paint[index];
      if (!painted.present) return; // Invalid geometry clears drawing; it is not an oracle for glyph styling.
      assert.equal(cue.text, painted.text, row.id);
      const actualUnits = units(cue.runs); const expectedUnits = painted.runs.flatMap(run => Array.from({ length: run.end - run.start }, () => run));
      assert.equal(actualUnits.length, expectedUnits.length, row.id);
      actualUnits.forEach((unit, offset) => {
        for (const key of ['family', 'color', 'background', 'underline', 'strike', 'typefaceStyle']) assert.equal(unit[key], expectedUnits[offset][key], `${row.id}.${offset}.${key}`);
        number(unit.sizePx, expectedUnits[offset].sizePx, `${row.id}.${offset}.sizePx`);
      });
    });
  }
  const end = Math.max(...cues.map(cue => cue.end)); assert.equal(subtitleContentAt(cues, end).positioned.length, 0, row.id);
});
test('automatic line numbering is recomputed without changing parsed cue metadata', () => {
  const row = fixture.cases.find(row => row.id === 'auto-reorder-on-end'); const cues = parseWebVtt(row.document);
  assert.deepEqual(Array.from(subtitleContentAt(cues, 3000).positioned, cue => cue.webvtt.line), [-1, -2]);
  assert.deepEqual(Array.from(subtitleContentAt(cues, 6000).positioned, cue => cue.webvtt.line), [-1]);
  assert.equal(cues[1].placement.webvtt.line, undefined); assert.equal(cues[0].placement.webvtt.line, undefined);
});
test('surrogate presentation repair and run cloning keep VTT geometry and absolute pixels', () => {
  const run = new SubtitleRun('A\uD800'); run.sizePx = 24;
  const cloned = new SubtitleRun(run.text, run); assert.equal(cloned.sizePx, 24);
  const cue = new PositionedSubtitle(9, run.text, [run], 5); cue.webvtt = new WebVttLayout(); cue.webvtt.line = 0.2; cue.webvtt.lineType = 0;
  const content = new SubtitleContent(run.text, [run]); content.positioned = [cue];
  const displayed = displaySubtitleContent(content);
  assert.equal(displayed.positioned[0].text, 'A\uFFFD'); assert.equal(displayed.positioned[0].runs[0].sizePx, 24);
  assert.equal(displayed.positioned[0].webvtt, cue.webvtt); assert.equal(cue.text, 'A\uD800');
});
test('existing SubRip timing, HTML entity and ASS-anchor behavior remains format-specific', () => {
  const cues = parseSubtitles('1\n00:00:00,1 --> 00:00:02,2\n{\\an7}<b>A&#65;</b>\n\n');
  assert.equal(cues[0].start, 1); assert.equal(cues[0].end, 2002); assert.equal(cues[0].text, 'AA'); assert.equal(cues[0].placement.alignment, 7);
  assert.equal(cues[0].placement.webvtt, undefined); assert.equal(cues[0].runs[0].sizePx, undefined);
});
test('many non-overlapping positioned VTT cues are allowed while excessive simultaneous cues fail', () => {
  const clock = n => `00:${String(Math.floor(n / 60)).padStart(2, '0')}:${String(n % 60).padStart(2, '0')}.000`;
  const long = 'WEBVTT\n\n' + Array.from({ length: 300 }, (_, i) => `${clock(i)} --> ${clock(i + 1)}\nLine ${i}\n\n`).join('');
  assert.equal(parseWebVtt(long).length, 300);
  const parallel = 'WEBVTT\n\n' + '00:00:00.000 --> 00:00:10.000\nLine\n\n'.repeat(257);
  assert.throws(() => parseWebVtt(parallel), /subtitle_failed/);
});
test('hostile entity suffixes scan forward and excessive nesting fails explicitly', () => {
  const begun = performance.now();
  const cues = parseWebVtt('WEBVTT\n\n00:00:00.000 --> 00:00:10.000\n' + '&'.repeat(200000) + '\n\n');
  assert.equal(cues[0].text.length, 200000); assert.ok(performance.now() - begun < 1500);
  assert.throws(() => parseWebVtt('WEBVTT\n\n00:00:00.000 --> 00:00:10.000\n' + '<b>'.repeat(65) + 'X\n\n'), /subtitle_failed/);
});
for (const [name, run] of tests) { run(); console.log('PASS ' + name); }
console.log(`${tests.length} WebVTT cue/timeline regressions passed. Format delivery, cache migration and actual Harmony rendering remain separate.`);
