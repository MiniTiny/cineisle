// Independent Android captures cover malformed nesting as well as ordinary controls.
const assert = require('node:assert/strict'), fs = require('node:fs'), path = require('node:path');
const p = require('./player-regression.test.cjs');
const h = require('./feature-regression.test.cjs');
const { inlineSubtitle } = p.load('utils/InlineSubtitle.ts');
const { parseSubtitles, subtitleContentAt } = p.load('utils/Playback.ts');
const reference = JSON.parse(fs.readFileSync('tests/fixtures/srt-format-recovery-android.json'));
const tests = [], test = (name, run) => tests.push([name, run]);
const doc = (body, start = '00:00', end = '00:10') => `1\n${start} --> ${end}\n${body}\n\n`;
function units(content) {
  const result = [];
  for (const r of content.runs?.length ? content.runs : [{ text: content.text }]) {
    for (let i = 0; i < r.text.length; i++) result.push({
      codeUnit: r.text.charCodeAt(i), color: parseInt((r.color || '#FFFFFFFF').slice(1), 16) >>> 0,
      background: parseInt((r.background || '#00000000').slice(1), 16) >>> 0,
      underline: !!r.underline, bold: !!r.bold, italic: !!r.italic, strike: !!r.strike,
      family: r.family || '', sizeScale: Math.round((r.sizeScale ?? 1) * 10000) / 10000,
      baselines: Array.from(r.baselines || [], b => ({ direction: b.direction,
        sizeScale: b.sizeScale, family: b.family, bold: b.bold, italic: b.italic }))
    });
  }
  return result;
}
for (const fixture of reference.cases) test(`Android formatting recovery ${fixture.mode}/${fixture.id}`, () => {
  const actual = fixture.mode === 'html' ? inlineSubtitle(fixture.source) : parseSubtitles(doc(fixture.source))[0];
  assert.equal(actual.text, fixture.text);
  assert.deepEqual(units(actual), fixture.units);
});
// Android 34 Media3 1.2.1 SubripParser spans, one marker per UTF-16 code unit.
// B is bold, I is italic, X is both, and R is red.
for (const [source, text, styles] of [
  ['前<b>粗体</>尾', '前粗体尾', '-BB-'], ['<b>字</>😀', '字😀', 'B--'],
  ['<b><i>B</>C</>D', 'BCD', 'XB-'], ['A<font color=red>B</>C', 'ABC', '-R-'],
  ['<font color=red>A</ >B', 'AB', 'R-'], ['A<b>BC</\t>D</b>Z', 'ABCDZ', '-BB--'],
  ['<p>A</>B', 'A\n\nB', '----'], ['<p><i>A</>B</>C', 'AB\n\nC', 'I----'],
  ['<b>B</b/other>C', 'BC', 'BB'], ['<strong>A</str/ong>B', 'AB', 'B-'],
  ['<b>B<//b>C', 'BC', 'B-'], ['<i>B<//>C', 'BC', 'II'],
  ['A<b>B<</>CZ', 'ABCZ', '-BBB'], ['A<b>B<</>C</>D</b>Z', 'ABCDZ', '-BB--'],
  ['A<b>B<<</b>C</>D</b>Z', 'ABCDZ', '-B---'],
  ['<script>A</>B</script>Z', 'A</>BZ', '------'], ['</>ZZ', 'ZZ', '--']
]) test('SRT end tag recovery ' + source, () => {
  const cue = parseSubtitles(doc(source))[0];
  assert.equal(cue.text, text);
  assert.deepEqual(units(cue).map(u => [u.bold, u.italic, u.color]), Array.from(styles, key => [
    key === 'B' || key === 'X', key === 'I' || key === 'X', key === 'R' ? 0xFFFF0000 : 0xFFFFFFFF
  ]));
});
test('restored emphasis does not retain parent color or link attributes', () => {
  const value = inlineSubtitle('<font color="red"><b>A<i>B</font>C</i>D</b>E');
  assert.deepEqual(units(value).map(u => [u.bold, u.italic, u.color]), [
    [true, false, 0xFFFF0000], [true, true, 0xFFFF0000], [true, true, 0xFFFFFFFF],
    [true, false, 0xFFFFFFFF], [false, false, 0xFFFFFFFF]
  ]);
});
test('recovery remains cue-local through overlapping positioned captions and seek boundaries', () => {
  const cues = parseSubtitles(doc('{\\an7}<b>A<i>B</b>C</i>D', '00:00', '00:03') +
    doc('ABCD', '00:01', '00:04'));
  const value = subtitleContentAt(cues, 1500);
  assert.equal(value.positioned.length, 1);
  assert.equal(units(value.positioned[0])[2].italic, true);
  assert.equal(value.flowRuns.length, 0);
  assert.equal(subtitleContentAt(cues, 3000).positioned.length, 0);
  assert.equal(subtitleContentAt(cues, 4000).text, '');
});
test('restart does not grow the64-frame stack or bypass the4096-run budget', () => {
  const nested = '<b>'.repeat(63) + '<i>X</b>Y</i>';
  assert.equal(inlineSubtitle(nested).text, 'XY');
  assert.equal(units(inlineSubtitle(nested))[1].italic, true);
  assert.throws(() => inlineSubtitle('<b>'.repeat(64) + '<i>X</b>Y</i>'), /subtitle_failed/);
  const boundary = '<b>A<i>B</b>C</i>D'.repeat(1024);
  assert.equal(inlineSubtitle(boundary).runs.length, 4096);
  assert.throws(() => inlineSubtitle(boundary + '<b>A<i>B</b>C</i>D'), /subtitle_failed/);
});
test('online same-text changes publish restored emphasis and subtitle off clears it', async () => {
  p.reset(); const { c } = p.rig({ subtitle: async () => doc('<b>A<i>B</b>C</i>D', '00:00', '00:02') + doc('ABCD', '00:02', '00:04') });
  const values = []; c.view.caption = value => values.push(value);
  try {
    await c.open(p.route(), 'surface'); await p.settle(); await c.selectSubtitle('server:20');
    p.nativePlayers[0].emit('timeUpdate', 1000);
    assert.equal(values.at(-1).text, 'ABCD'); assert.equal(units(values.at(-1))[2].italic, true);
    p.nativePlayers[0].emit('timeUpdate', 2500);
    assert.equal(values.at(-1).text, 'ABCD'); assert.equal(values.at(-1).runs.length, 0);
    await c.selectSubtitle(''); assert.equal(values.at(-1).text, '');
  } finally { await c.close(); }
});
test('raw offline SRT cold read restores formatting without rewriting the cache or HTTP', async () => {
  h.reset(); const { OfflineSubtitles } = h.load('service/OfflineSubtitles.ets');
  const client = h.activate(), record = { id: 'movie', item: h.film('movie'), mediaSourceId: 'source',
    state: 'complete', progress: 1, path: path.join(h.directory, 'recovery.mp4'), subtitles: [] };
  fs.writeFileSync(record.path, 'video');
  const source = { Id: 'source', MediaStreams: [{ Type: 'Subtitle', Index: 8, Codec: 'subrip' }] };
  const raw = doc('<b>A<i>B</b>C</i>D'); client.subtitle = async () => raw;
  await OfflineSubtitles.fetch(record, client, () => true, () => {}, h.context, OfflineSubtitles.plan(record, source, h.directory));
  assert.equal(record.subtitles[0].state, 'ready');
  const file = record.subtitles[0].path; assert.equal(fs.readFileSync(file, 'utf8'), raw);
  client.subtitle = async () => assert.fail('unexpected network');
  const value = OfflineSubtitles.read(JSON.parse(JSON.stringify(record.subtitles[0])))[0];
  assert.equal(units(value)[2].italic, true); assert.equal(fs.readFileSync(file, 'utf8'), raw);
});
(async () => {
  for (const [name, run] of tests) { await run(); console.log('PASS ' + name); }
  console.log(`${tests.length} SRT formatting recovery regressions passed. Native Harmony drawing and Player/PiP remain separate acceptance.`);
})().catch(error => { console.error(error); process.exitCode = 1; });
