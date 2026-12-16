const assert = require('node:assert/strict');
const reference = require('./fixtures/srt-metric-alias.json');
const { load } = require('./player-regression.test.cjs');
const { parseSubtitles, subtitleContentAt } = load('utils/Playback.ts');

for (const row of reference.cases) {
  const document = '1\n00:00 --> 00:10\n' + row.html + '\n';
  const cues = parseSubtitles(document);
  const content = subtitleContentAt(cues, 1000);
  assert.equal(content.text, row.text, row.id);
  const actual = content.runs[0].baselines.map(step => ({
    direction: step.direction,
    sizeScale: step.sizeScale,
    family: step.family,
    bold: step.bold,
    italic: step.italic,
  }));
  assert.deepEqual(actual, row.baselines, row.id);
  assert.equal(subtitleContentAt(cues, 10000).text, '', row.id);
  console.log('PASS ' + row.id);
}
console.log(reference.cases.length + ' SRT metric alias cases passed.');
