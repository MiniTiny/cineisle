const assert = require('node:assert/strict');
const fixture = require('./fixtures/webvtt-class-colors-android.json');
const { load } = require('./feature-regression.test.cjs');
const { parseWebVtt } = load('utils/WebVtt.ts');
const { subtitleContentAt } = load('utils/Playback.ts');
for (const sample of fixture.cases) {
  const parsed = parseWebVtt(sample.document), active = subtitleContentAt(parsed, 1000).positioned;
  assert.equal(active.length, 1, sample.id);
  assert.equal(active[0].text, sample.text, sample.id);
  const units = [];
  for (const run of active[0].runs) for (let i = 0; i < run.text.length; i++) units.push({
    codeUnit: run.text.charCodeAt(i), color: run.color ? Number.parseInt(run.color.slice(1), 16) : 0xffffffff,
    background: run.background ? Number.parseInt(run.background.slice(1), 16) : 0,
    typefaceStyle: (run.bold ? 1 : 0) | (run.italic ? 2 : 0), underline: !!run.underline
  });
  assert.deepEqual(units, sample.units, sample.id);
  console.log('PASS ' + sample.id);
}
console.log(`${fixture.cases.length} WebVTT class color regressions passed. Actual Android reference covers paint semantics; Harmony native rendering and lifecycle require separate acceptance.`);
