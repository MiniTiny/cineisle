// Expected text and draw styles come from actual fixed Android binaries.
const assert = require('node:assert/strict');
const fs = require('node:fs'), path = require('node:path');
const p = require('./player-regression.test.cjs'), h = require('./feature-regression.test.cjs');
const reference = require('./fixtures/srt-declaration-recovery-android.json');
const { parseSubtitles, subtitleContentAt } = p.load('utils/Playback.ts');
const tests = [], test = (name, action) => tests.push([name, action]);
const doc = (body, start = '00:00', end = '00:10') => `1\n${start} --> ${end}\n${body}\n\n`;
const source = id => reference.cases.find(row => row.id === id).source;
function units(cue) {
  return (cue.runs?.length ? cue.runs : [{ text: cue.text }]).flatMap(run =>
    Array.from({ length: run.text.length }, (_, i) => ({
      codeUnit: run.text.charCodeAt(i),
      color: parseInt((run.color || '#FFFFFFFF').slice(1), 16) >>> 0,
      background: parseInt((run.background || '#00000000').slice(1), 16) >>> 0,
      underline: !!run.underline, bold: !!run.bold, italic: !!run.italic, strike: !!run.strike,
      family: run.family || '', sizeScale: Math.round((run.sizeScale ?? 1) * 10000) / 10000,
      baselines: Array.from(run.baselines || [], b => ({
        direction: b.direction, sizeScale: b.sizeScale, family: b.family, bold: b.bold, italic: b.italic,
      })),
    })));
}
for (const fixture of reference.cases) {
  test('SRT declaration recovery ' + fixture.id, () => {
    const cues = parseSubtitles(doc(fixture.source));
    assert.equal(cues.length, 1); const cue = cues[0];
    assert.equal(cue.start, 0); assert.equal(cue.end, 10000); assert.equal(cue.text, fixture.text);
    assert.deepEqual(units(cue), fixture.units);
    assert.deepEqual(Array.from(cue.paragraphs || [], row => ({ start: row.start, end: row.end, kind: row.kind })), fixture.paragraphs);
  });
}
test('declaration recovery publishes changed style with the same text, then subtitle off', async () => {
  p.reset();
  const { c } = p.rig({ subtitle: async () =>
    doc(source('prefix-none-immediate-close-styled'), '00:00', '00:02') + doc('PZ', '00:02', '00:04') });
  const values = []; c.view.caption = value => values.push(value);
  try {
    await c.open(p.route(), 'surface'); await p.settle(); await c.selectSubtitle('server:20');
    p.nativePlayers[0].emit('timeUpdate', 1000); assert.equal(values.at(-1).text, 'PZ');
    assert.ok(values.at(-1).runs.some(run => run.text === 'P' && run.italic && run.color === '#FFFF0000' && run.family === 'monospace'));
    p.nativePlayers[0].emit('timeUpdate', 2500); assert.equal(values.at(-1).text, 'PZ');
    assert.deepEqual(values.at(-1).runs, []);
    await c.selectSubtitle(''); assert.equal(values.at(-1).text, '');
  } finally { await c.close(); }
});
test('downloaded declaration recovery keeps raw SRT and cold reads with zero HTTP', async () => {
  h.reset(); const { OfflineSubtitles } = h.load('service/OfflineSubtitles.ets'), client = h.activate();
  const record = { id: 'movie', item: h.film('movie'), mediaSourceId: 'source', state: 'complete', progress: 1,
    path: path.join(h.directory, 'declaration-recovery.mp4'), subtitles: [] };
  fs.writeFileSync(record.path, 'video');
  const media = { Id: 'source', MediaStreams: [{ Type: 'Subtitle', Index: 8, Codec: 'subrip' }] };
  const raw = doc(source('prefix-none-recover-cdata-styled')); client.subtitle = async () => raw;
  await OfflineSubtitles.fetch(record, client, () => true, () => {}, h.context,
    OfflineSubtitles.plan(record, media, h.directory));
  assert.equal(record.subtitles[0].state, 'ready'); const file = record.subtitles[0].path;
  assert.equal(fs.readFileSync(file, 'utf8'), raw);
  client.subtitle = async () => assert.fail('Unexpected HTTP during offline cold read');
  const cue = OfflineSubtitles.read(JSON.parse(JSON.stringify(record.subtitles[0])))[0];
  assert.equal(cue.text, 'PXXYZ');
  assert.ok(cue.runs.some(run => run.text === 'PXXY' && run.italic && run.color === '#FFFF0000'));
  assert.equal(fs.readFileSync(file, 'utf8'), raw);
});
test('an incomplete declaration stays within its cue and respects exact end times', () => {
  const cues = parseSubtitles(doc(source('prefix-none-immediate-close-plain'), '00:00', '00:02') +
    doc('NEXT', '00:02', '00:04'));
  assert.equal(cues.length, 2); assert.equal(cues[0].text, 'P'); assert.equal(cues[1].text, 'NEXT');
  assert.equal(subtitleContentAt(cues, 1999).text, 'P');
  assert.equal(subtitleContentAt(cues, 2000).text, 'NEXT');
  assert.equal(subtitleContentAt(cues, 4000).text, '');
});
test('complete CDATA keeps encoded entities and formatting as literal text', () => {
  const cue = parseSubtitles(doc(source('cdata-plain')))[0];
  assert.equal(cue.text, 'P<b>X</b>&amp;XY'); assert.equal(cue.runs?.length ?? 0, 0);
});
(async () => {
  for (const [name, action] of tests) { await action(); console.log('PASS ' + name); }
  console.log(`${tests.length} SRT declaration recovery regressions passed. Native Harmony rendering remains separate acceptance.`);
})().catch(error => { console.error(error); process.exitCode = 1; });
