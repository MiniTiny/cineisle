const assert = require('node:assert/strict');
const fixture = require('./fixtures/webvtt-empty-classes-android.json');
const { load } = require('./feature-regression.test.cjs');
const { parseWebVtt } = load('utils/WebVtt.ts');
const { subtitleContentAt } = load('utils/Playback.ts');
for (const sample of fixture.cases) {
  const active = subtitleContentAt(parseWebVtt(sample.document), 1000).positioned;
  assert.equal(active.length, 1, sample.id); assert.equal(active[0].text, sample.text, sample.id);
  const units = [];
  for (const run of active[0].runs) for (let index = 0; index < run.text.length; index++) units.push({
    codeUnit: run.text.charCodeAt(index), color: run.color ? Number.parseInt(run.color.slice(1), 16) : 0xffffffff,
    background: run.background ? Number.parseInt(run.background.slice(1), 16) : 0,
    typefaceStyle: (run.bold ? 1 : 0) | (run.italic ? 2 : 0), underline: !!run.underline,
    sizePx: run.sizePx ?? Math.fround(sample.fontSizePx * (run.sizeScale ?? 1)), family: run.family ?? ''
  });
  assert.deepEqual(units, sample.units, sample.id); console.log('PASS ' + sample.id);
}
console.log(`${fixture.cases.length} WebVTT empty class regressions passed. Android paint reference is separate from Harmony native rendering and lifecycle acceptance.`);
