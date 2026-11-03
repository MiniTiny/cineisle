const assert = require('node:assert/strict'), fs = require('node:fs');
const h = require('./feature-regression.test.cjs');
const { parseWebVtt } = h.load('utils/WebVtt.ts');
const { subtitleContentAt } = h.load('utils/Playback.ts');
const { WebVttLayout } = h.load('utils/WebVttLayout.ts');
const { SubtitleRun } = h.load('utils/InlineSubtitle.ts');
const { webVttAvailableWidth, webVttAlignment, webVttBox, webVttRenderRuns } = h.load('utils/WebVttPosition.ts');
const fixture = JSON.parse(fs.readFileSync('tests/fixtures/webvtt-media3-reference.json'));
const tests = [], test = (n, f) => tests.push([n, f]);
for (const row of fixture.cases.filter(row => row.outcome === 'parsed' && row.groups.length)) test('native measured Canvas placement: ' + row.id, () => {
  const parsed = parseWebVtt(row.document);
  for (const group of row.groups.filter(group => group.durationUs > 0)) {
    const cues = subtitleContentAt(parsed, (group.startTimeUs + group.durationUs / 2) / 1000).positioned;
    group.paint.forEach((paint, index) => {
      const layout = cues[index].webvtt;
      if (!paint.present) {
        assert.ok(webVttAvailableWidth(layout, 1280, 40) <= 0 || !webVttBox(layout, 1280, 720, 40, 54, 54, 0), row.id);
        return;
      }
      const g = paint.geometry, measured = g.measurement;
      assert.equal(webVttAvailableWidth(layout, 1280, 40), measured.width);
      const actual = webVttBox(layout, 1280, 720, 40, measured.height, measured.firstLineHeight, measured.longestLineWidth);
      assert.deepEqual(JSON.parse(JSON.stringify(actual)), { left: g.left, top: g.top, width: g.width }, row.id);
      const alignment = layout.verticalType === -2147483648 ? layout.alignment : 'center';
      assert.equal(webVttAlignment(layout), alignment);
    });
  }
});
test('authored zero and tiny sizes are normalized only at Drawing submission without mutating parsed runs', () => {
  const zero = new SubtitleRun('Zero'); zero.sizePx = 0; zero.color = '#FFFF0000'; zero.underline = true;
  const relative = new SubtitleRun('Relative'); relative.sizeScale = 0.00001;
  const absolute = new SubtitleRun('Absolute'); absolute.sizePx = 24;
  const runs = webVttRenderRuns([zero, relative, absolute], 80);
  assert.deepEqual(Array.from(runs, run => run.sizePx), [0.01, 0.01, 24]);
  assert.equal(runs[0].color, '#00000000'); assert.equal(runs[0].background, '#00000000');
  assert.equal(runs[0].underline, false); assert.equal(zero.color, '#FFFF0000'); assert.equal(zero.underline, true);
  assert.equal(zero.sizePx, 0); assert.equal(relative.sizePx, undefined); assert.equal(absolute.sizePx, 24);
  assert.equal(webVttRenderRuns([absolute], 160)[0].sizePx, 24);
  for (const bad of [-1, Infinity, NaN, 8192.01]) { zero.sizePx = bad; assert.throws(() => webVttRenderRuns([zero], 40), /subtitle_failed/); }
});
test('automatic line placement uses actual first-line metrics and the owning viewport', () => {
  const layout = new WebVttLayout(); layout.line = -2;
  assert.equal(webVttBox(layout, 1280, 720, 40, 110, 30, 100).top, 580);
  assert.equal(webVttBox(layout, 320, 180, 20, 60, 20, 100).top, 100);
  layout.line = -1; assert.equal(webVttBox(layout, 320, 180, 20, 60, 20, 100).top, 120);
});
test('invalid geometry clears rather than preserving the preceding cue', () => {
  const layout = new WebVttLayout(); layout.size = 0;
  assert.equal(webVttBox(layout, 1280, 720, 40, 54, 54, 0), undefined);
  layout.size = 1;
  for (const values of [[NaN, 54, 54, 0], [720, Infinity, 54, 0], [720, 54, -1, 0]]) {
    assert.throws(() => webVttBox(layout, 1280, values[0], 40, ...values.slice(1)), /subtitle_failed/);
  }
});
test('numbered line settings keep the Java signed-int boundary before float conversion', () => {
  const cue = value => parseWebVtt(`WEBVTT\n\n00:00.000 --> 00:10.000 line:${value}\nA\n\n`)[0].placement.webvtt;
  assert.equal(cue('2147483647').line, 2147483648);
  assert.equal(cue('-2147483648').line, -2147483648);
  assert.equal(cue('2147483648').line, undefined); assert.equal(cue('-2147483649').line, undefined);
});
for (const [name, run] of tests) { run(); console.log('PASS ' + name); }
console.log(`${tests.length} WebVTT placement regressions passed. Android line metrics are measured oracle inputs; Harmony glyphs require separate native acceptance.`);
