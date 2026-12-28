const assert = require('node:assert/strict');
const { load } = require('./player-regression.test.cjs');
const reference = require('./fixtures/srt-localized-color.json');
const { inlineSubtitle } = load('utils/InlineSubtitle.ts');
const { parseSubtitles } = load('utils/Playback.ts');

const argb = value => '#' + (value >>> 0).toString(16).padStart(8, '0').toUpperCase();
function units(caption) {
  const output = [];
  const runs = caption.runs?.length ? caption.runs : [{ text: caption.text }];
  for (const run of runs) {
    for (let i = 0; i < run.text.length; i++) {
      output.push([run.color || '#FFFFFFFF', run.background || '#00000000', !!run.color, !!run.background]);
    }
  }
  return output;
}

function verify(row, expected) {
  const inline = inlineSubtitle(row.html);
  const cue = parseSubtitles('1\n00:00 --> 00:10\n' + row.html + '\n')[0];
  for (const caption of [inline, cue]) {
    assert.equal(caption.text, row.text, row.id);
    assert.deepEqual(units(caption), expected, row.id);
  }
  console.log('PASS ' + row.id);
}

let passed = 0;
for (const observation of reference.observations) {
  for (const row of observation.cases) {
    verify(row, row.units.map(([color, background, authoredColor, authoredBackground]) =>
      [argb(color), argb(background), authoredColor, authoredBackground]));
    passed++;
  }
}
for (const row of reference.harmonyMalformedInputPolicy) {
  assert.ok(row.expectUnstyled);
  verify(row, Array.from(row.text, () => ['#FFFFFFFF', '#00000000', false, false]));
  passed++;
}
console.log(passed + ' SRT localized color cases passed.');
