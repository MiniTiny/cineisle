const assert = require('node:assert/strict');
const { load } = require('./player-regression.test.cjs');
const reference = require('./fixtures/srt-css-token-boundaries.json');
const { inlineSubtitle } = load('utils/InlineSubtitle.ts');
const { parseSubtitles } = load('utils/Playback.ts');

const argb = value => '#' + (value >>> 0).toString(16).padStart(8, '0').toUpperCase();
const alignment = { ALIGN_NORMAL: 'start', ALIGN_CENTER: 'center', ALIGN_OPPOSITE: 'end' };
function verify(actual, expected) {
  assert.equal(actual.text, expected.text);
  const units = [];
  const runs = actual.runs?.length ? actual.runs : [{ text: actual.text }];
  for (const run of runs) {
    for (let i = 0; i < run.text.length; i++) {
      units.push([run.color || '#FFFFFFFF', run.background || '#00000000', !!run.strike]);
    }
  }
  assert.deepEqual(units, expected.units.map(([foreground, background, strike]) => [
    argb(foreground), argb(background), strike,
  ]));
  const paragraphs = (actual.paragraphs ?? []).filter(span => ['start', 'center', 'end'].includes(span.kind));
  assert.deepEqual(paragraphs.map(span => [span.start, span.end, span.kind]),
    expected.alignment.map(span => [span.start, span.end, alignment[span.alignment]]));
}

let cases = 0;
const failures = [];
for (const observation of reference.observations) {
  for (const row of observation.cases) {
    try {
      verify(inlineSubtitle(row.html), row);
      if (!/[\r\n]/.test(row.html)) {
        verify(parseSubtitles('1\n00:00 --> 00:10\n' + row.html + '\n')[0], row);
      }
      console.log('PASS ' + observation.source + ' ' + row.id);
      cases++;
    } catch (error) {
      failures.push({ source: observation.source, id: row.id, error: error.message });
    }
  }
}
assert.deepEqual(failures, []);
console.log(cases + ' SRT CSS token boundary cases passed.');
