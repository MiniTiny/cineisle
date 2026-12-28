// Goldens are actual fixed Android parser/painter output; declared local policies stay explicit.
const assert = require('node:assert/strict');
const fs = require('node:fs'), path = require('node:path');
const p = require('./player-regression.test.cjs'), h = require('./feature-regression.test.cjs');
const reference = require('./fixtures/srt-self-close-android.json');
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
  test('SRT scanner and stage ' + fixture.id + (fixture.harmonyRejection ? ' existing resource policy' : ''), () => {
    if (fixture.harmonyRejection) {
      assert.throws(() => parseSubtitles(doc(fixture.source)), error => error.message === 'subtitle_failed');
      return;
    }
    const cues = parseSubtitles(doc(fixture.source));
    assert.equal(cues.length, 1); const cue = cues[0];
    assert.equal(cue.start, 0); assert.equal(cue.end, 10000); assert.equal(cue.text, fixture.text);
    const expected = fixture.units.map((unit, index) => ({ ...unit,
      family: fixture.existingSafeFamilyOverrides?.[index] ?? unit.family,
    }));
    assert.deepEqual(units(cue), expected);
    assert.deepEqual(Array.from(cue.paragraphs || [], row => ({ start: row.start, end: row.end, kind: row.kind })), fixture.paragraphs);
  });
}
test('same text publishes normal-start versus true-empty style and subtitle off', async () => {
  p.reset();
  const { c } = p.rig({ subtitle: async () =>
    doc(source('core:font-slash-space'), '00:00', '00:02') + doc(source('core:font-empty-direct'), '00:02', '00:04') });
  const values = []; c.view.caption = value => values.push(value);
  try {
    await c.open(p.route(), 'surface'); await p.settle(); await c.selectSubtitle('server:20');
    p.nativePlayers[0].emit('timeUpdate', 1000);
    assert.equal(values.at(-1).text, 'PXY');
    assert.ok(values.at(-1).runs.some(run => run.text === 'X' && run.color === '#FFFF0000' && run.family === 'monospace'));
    p.nativePlayers[0].emit('timeUpdate', 2500);
    assert.equal(values.at(-1).text, 'PXY'); assert.deepEqual(values.at(-1).runs, []);
    await c.selectSubtitle(''); assert.equal(values.at(-1).text, '');
  } finally { await c.close(); }
});
test('downloaded raw double-slash SRT cold read restores styles with zero HTTP', async () => {
  h.reset();
  const { OfflineSubtitles } = h.load('service/OfflineSubtitles.ets'), client = h.activate();
  const record = { id: 'movie', item: h.film('movie'), mediaSourceId: 'source', state: 'complete', progress: 1,
    path: path.join(h.directory, 'self-close.mp4'), subtitles: [] };
  fs.writeFileSync(record.path, 'video');
  const media = { Id: 'source', MediaStreams: [{ Type: 'Subtitle', Index: 8, Codec: 'subrip' }] };
  const raw = doc(source('extra:font-double')); client.subtitle = async () => raw;
  await OfflineSubtitles.fetch(record, client, () => true, () => {}, h.context,
    OfflineSubtitles.plan(record, media, h.directory));
  assert.equal(record.subtitles[0].state, 'ready'); const file = record.subtitles[0].path;
  assert.equal(fs.readFileSync(file, 'utf8'), raw);
  client.subtitle = async () => assert.fail('Unexpected HTTP during offline cold read');
  const cue = OfflineSubtitles.read(JSON.parse(JSON.stringify(record.subtitles[0])))[0];
  assert.equal(cue.text, 'PXY');
  assert.ok(cue.runs.some(run => run.text === 'X' && run.color === '#FFFF0000' && run.family === 'monospace'));
  assert.equal(fs.readFileSync(file, 'utf8'), raw);
});
test('corrected stage styles retain positioned overlap and exact end boundaries', () => {
  const cues = parseSubtitles(doc('{\\an7}' + source('core:font-slash-space'), '00:00', '00:03') +
    doc(source('extra:a-double'), '00:01', '00:04'));
  const value = subtitleContentAt(cues, 1500);
  assert.ok(value.positioned[0].runs.some(run => run.text === 'X' && run.color === '#FFFF0000'));
  const flowUnits = units({ text: '', runs: value.flowRuns });
  assert.deepEqual(flowUnits.map(unit => unit.codeUnit), [80, 88, 89]);
  assert.deepEqual(flowUnits.map(unit => unit.underline), [false, true, false]);
  assert.deepEqual(flowUnits.map(unit => unit.color), [0xFFFFFFFF, 0x00000000, 0xFFFFFFFF]);
  assert.equal(subtitleContentAt(cues, 3000).positioned.length, 0);
  assert.equal(subtitleContentAt(cues, 4000).text, '');
});
test('double-slash href affects drawing without persisting or opening its value', () => {
  for (const value of ['javascript:unused()', 'file:///unused', 'https://example.invalid/private?secret=stage-fixture']) {
    const cue = parseSubtitles(doc(`<a href="${value}"//>XY</a>`))[0];
    assert.equal(cue.runs[0].underline, true); assert.equal(cue.runs[0].color, '#00000000');
    assert.equal(JSON.stringify(cue).includes(value), false);
  }
});
test('rejected65th transient frame retains the selected cue and permits later recovery', async () => {
  p.reset(); let content = doc('OLD');
  const { c } = p.rig({ subtitle: async () => content }), values = [], errors = [];
  c.view.caption = value => values.push(value); c.view.error = value => errors.push(value);
  try {
    await c.open(p.route(), 'surface'); await p.settle(); await c.selectSubtitle('server:20');
    p.nativePlayers[0].emit('timeUpdate', 1000); assert.equal(values.at(-1).text, 'OLD');
    content = doc(source('extra:depth-64-empty')); await c.selectSubtitle('server:20');
    assert.deepEqual(errors, ['subtitle_failed']);
    p.nativePlayers[0].emit('timeUpdate', 1100); assert.equal(values.at(-1).text, 'OLD');
    content = doc(source('core:font-slash-space')); await c.selectSubtitle('server:20');
    p.nativePlayers[0].emit('timeUpdate', 1200); assert.equal(values.at(-1).text, 'PXY');
    assert.ok(values.at(-1).runs.some(run => run.text === 'X' && run.color === '#FFFF0000'));
  } finally { await c.close(); }
});
(async () => {
  for (const [name, action] of tests) { await action(); console.log('PASS ' + name); }
  console.log(`${tests.length} SRT self-close regressions passed. Native Harmony drawing remains separate acceptance.`);
})().catch(error => { console.error(error); process.exitCode = 1; });
