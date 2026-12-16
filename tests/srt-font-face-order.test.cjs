const assert = require('node:assert/strict');
const { load } = require('./player-regression.test.cjs');
const reference = require('./fixtures/srt-font-face-order.json');
const { inlineSubtitle } = load('utils/InlineSubtitle.ts');

for (const row of reference.cases) {
  const caption = inlineSubtitle(row.html);
  assert.equal(caption.text, row.text, row.id);
  const runs = caption.runs.length ? caption.runs : [{ text: caption.text }];
  const actual = runs.flatMap(run => run.text.split('').map(() => ({
    family: run.family || '',
    baselineFamilies: (run.baselines || []).map(step => step.family),
  })));
  const expected = row.android.map((unit, index) => ({
    ...unit,
    family: index === 1 ? row.harmonyFamilyAtIndex1 ?? unit.family : unit.family,
  }));
  assert.deepEqual(actual, expected, row.id);
  console.log('PASS ' + row.id);
}
console.log(reference.cases.length + ' SRT typeface order cases passed.');
