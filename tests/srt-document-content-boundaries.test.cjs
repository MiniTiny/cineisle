// Expectations come from actual fixed Media3 1.2.1 parser/painter binaries on API34.
const assert = require('node:assert/strict');
const fs = require('node:fs'), path = require('node:path');
const p = require('./player-regression.test.cjs'), h = require('./feature-regression.test.cjs');
const { inlineSubtitle } = p.load('utils/InlineSubtitle.ts');
const { parseSubtitles, subtitleContentAt } = p.load('utils/Playback.ts');
const reference = JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures/srt-document-content-boundaries.json')));
const tests = [], test = (name, run) => tests.push([name, run]);
const doc = (body, start = '00:00', end = '00:10') => `1\n${start} --> ${end}\n${body}\n\n`;
function units(content) {
  return (content.runs?.length ? content.runs : [{ text: content.text }]).flatMap(r =>
    Array.from({ length: r.text.length }, (_, i) => ({ codeUnit: r.text.charCodeAt(i),
      bold: !!r.bold, italic: !!r.italic, color: r.color || '#FFFFFFFF',
      background: r.background || '#00000000', underline: !!r.underline,
      strike: !!r.strike, sizeScale: r.sizeScale ?? 1 })));
}
for (const mode of ['html', 'srt']) for (const f of reference.cases) {
  test('Android document boundary ' + mode + '/' + f.id, () => {
    const value = mode === 'html' ? inlineSubtitle(f.source) : parseSubtitles(doc(f.source))[0];
    assert.equal(value.text, f.text);
    assert.deepEqual(units(value), f.units);
    assert.deepEqual(JSON.parse(JSON.stringify(value.paragraphs || [])), f.paragraphs);
  });
}
// Real API 34 Media3 1.2.1 text and spans. An explicit closing body may
// apply to an implied body. Reopened emphasis waits for new document content.
for (const [source, text, styles] of [
  ['<p>A</body>BZ', 'A\n\nBZ', '-----'], ['<p>A</html>BZ', 'ABZ\n\n', '-----'],
  ['<font color=red>A</body>B</font>Z', 'ABZ', 'R--'],
  ['<p><i>A</body></i>Z', 'A\n\nZ', 'I--I'],
  ['<i>A</body></i>Z', 'AZ', 'II'], ['P<i>A</html></i>Z', 'PAZ', '-I-'],
  ['<body><i>A</body></i>Z', 'AZ', 'II'], ['<i><body>B</body></i>Z', 'BZ', 'II'],
  ['P<i><html>B</html></i>Z', 'PBZ', '-II'],
  ['<html><i><body>B</body></i>Z', 'BZ', 'II'],
  ['<center><i>A</body></i>Z', 'AZ', 'II'], ['<p><x:body>B</body>C</p>Z', 'B\n\nCZ', '-----']
]) test('SRT implicit document body ' + source, () => {
  const cue = parseSubtitles(doc(source))[0];
  assert.equal(cue.text, text);
  assert.deepEqual(units(cue).map(u => [u.italic, u.color]), Array.from(styles, s =>
    [s === 'I', s === 'R' ? '#FFFF0000' : '#FFFFFFFF']));
});
test('emphasis waiting across a body boundary shares the 64-frame limit', () => {
  const prefix = '<b>'.repeat(64) + 'X</body>';
  const value = inlineSubtitle(prefix + 'Y');
  assert.equal(value.text, 'XY'); assert.deepEqual(units(value).map(u => u.bold), [true, true]);
  assert.throws(() => inlineSubtitle(prefix + '<i>Y'), /subtitle_failed/);
  assert.equal(inlineSubtitle('Z').runs.length, 0);
});
test('plain unknown wrappers preserve acceptance and cannot bypass the64-style budget', () => {
  assert.equal(inlineSubtitle('<widget>'.repeat(65) + 'X' + '</widget>'.repeat(65)).text, 'X');
  assert.equal(inlineSubtitle('<widget>'.repeat(65) + '<b>'.repeat(64) + 'X').text, 'X');
  assert.throws(() => inlineSubtitle('<widget>'.repeat(65) + '<b>'.repeat(65) + 'X'), /subtitle_failed/);
});
test('deep transparent ancestry and unmatched ends retain inherited styles', () => {
  const value = inlineSubtitle('<widget>'.repeat(4096) + '<font color=red>X' + '</missing>'.repeat(4096));
  assert.equal(value.text, 'X'); assert.equal(units(value)[0].color, '#FFFF0000');
});
test('plain transparent siblings do not create artificial rendered runs', () => {
  const value = inlineSubtitle('<widget>X</widget>'.repeat(4097));
  assert.equal(value.text, 'X'.repeat(4097)); assert.equal(value.runs.length, 0);
});
test('explicit document containers share the existing64-frame budget', () => {
  assert.equal(inlineSubtitle('<html><body>' + '<b>'.repeat(62) + 'X').text, 'X');
  assert.throws(() => inlineSubtitle('<html><body>' + '<b>'.repeat(63) + 'X'), /subtitle_failed/);
});
test('pending emphasis and document containers share the same allocation budget', () => {
  assert.equal(inlineSubtitle('<b>'.repeat(62) + '<head><title>X').text, 'X');
  assert.throws(() => inlineSubtitle('<b>'.repeat(63) + '<head><title>X'), /subtitle_failed/);
});
const structured = '<font color="red">A<head>B</head>C</font>D';
const ordinary = '<font color="red">ABC</font>D';
test('document structure is cue-local through overlaps and seeks', () => {
  const cues = parseSubtitles(doc('{\\an7}' + structured, '00:00', '00:03') + doc(ordinary, '00:01', '00:04'));
  assert.equal(units(cues[0])[1].color, '#FFFFFFFF');
  assert.equal(units(cues[1])[1].color, '#FFFF0000');
  const both = subtitleContentAt(cues, 1500);
  assert.equal(both.positioned.length, 1);
  assert.equal(units(both.positioned[0])[1].color, '#FFFFFFFF');
  assert.equal(units(subtitleContentAt(cues, 3500))[1].color, '#FFFF0000');
  assert.equal(subtitleContentAt(cues, 4000).text, '');
});
test('online same-text changes publish the new style and subtitle-off clears it', async () => {
  p.reset(); const { c } = p.rig({ subtitle: async () => doc(structured, '00:00', '00:02') + doc(ordinary, '00:02', '00:04') });
  const values = []; c.view.caption = value => values.push(value);
  try {
    await c.open(p.route(), 'surface'); await p.settle(); await c.selectSubtitle('server:20');
    p.nativePlayers[0].emit('timeUpdate', 1000); const first = values.at(-1);
    assert.equal(units(first)[1].color, '#FFFFFFFF');
    p.nativePlayers[0].emit('timeUpdate', 2500);
    assert.equal(values.at(-1).text, first.text);
    assert.equal(units(values.at(-1))[1].color, '#FFFF0000');
    await c.selectSubtitle(''); assert.equal(values.at(-1).text, '');
  } finally { await c.close(); }
});
test('raw offline documents survive a cold read without rewriting bytes or using HTTP', async () => {
  h.reset(); const { OfflineSubtitles } = h.load('service/OfflineSubtitles.ets');
  const client = h.activate(), record = { id: 'movie', item: h.film('movie'), mediaSourceId: 'source',
    state: 'complete', progress: 1, path: path.join(h.directory, 'document.mp4'), subtitles: [] };
  fs.writeFileSync(record.path, 'video'); const raw = doc(structured);
  const source = { Id: 'source', MediaStreams: [{ Type: 'Subtitle', Index: 8, Codec: 'subrip' }] };
  client.subtitle = async () => raw;
  await OfflineSubtitles.fetch(record, client, () => true, () => {}, h.context,
    OfflineSubtitles.plan(record, source, h.directory));
  assert.equal(record.subtitles[0].state, 'ready'); const file = record.subtitles[0].path;
  assert.equal(fs.readFileSync(file, 'utf8'), raw);
  client.subtitle = async () => assert.fail('unexpected network');
  const cues = OfflineSubtitles.read(JSON.parse(JSON.stringify(record.subtitles[0])));
  assert.equal(units(cues[0])[1].color, '#FFFFFFFF');
  assert.equal(fs.readFileSync(file, 'utf8'), raw);
});
(async () => {
  for (const [name, run] of tests) { await run(); console.log('PASS ' + name); }
  console.log(tests.length + ' SRT document content boundary regressions passed. Native Player/PiP is separate acceptance.');
})().catch(error => { console.error(error); process.exitCode = 1; });
