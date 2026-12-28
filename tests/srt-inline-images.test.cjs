// Expectations come from independent Android framework and fixed Media3 captures.
const assert = require('node:assert/strict'), fs = require('node:fs'), path = require('node:path');
const p = require('./player-regression.test.cjs'), h = require('./feature-regression.test.cjs');
const { inlineSubtitle } = p.load('utils/InlineSubtitle.ts');
const { parseSubtitles, subtitleContentAt } = p.load('utils/Playback.ts');
const reference = JSON.parse(fs.readFileSync('tests/fixtures/srt-inline-images-android.json'));
const tests = [], test = (name, run) => tests.push([name, run]);
const doc = (body, start = '00:00', end = '00:10') => `1\n${start} --> ${end}\n${body}\n\n`;
function units(content) {
  const result = [];
  for (const r of content.runs?.length ? content.runs : [{ text: content.text }]) {
    if (r.image) assert.match(r.text, /^\ufffc+$/);
    for (let i = 0; i < r.text.length; i++) result.push({
      codeUnit: r.text.charCodeAt(i), image: r.image === true,
      color: parseInt((r.color || '#FFFFFFFF').slice(1), 16) >>> 0,
      background: parseInt((r.background || '#00000000').slice(1), 16) >>> 0,
      underline: !!r.underline, strike: !!r.strike, bold: !!r.bold, italic: !!r.italic,
      family: r.family || '', sizeScale: Math.round((r.sizeScale ?? 1) * 10000) / 10000,
      baselines: Array.from(r.baselines || [], b => ({ direction: b.direction,
        sizeScale: b.sizeScale, family: b.family, bold: b.bold, italic: b.italic }))
    });
  }
  return result;
}
for (const fixture of reference.cases) test(`Android inline image ${fixture.id}`, () => {
  const html = inlineSubtitle(fixture.source);
  assert.equal(html.text, fixture.text); assert.deepEqual(units(html), fixture.units);
  const cues = parseSubtitles(doc(fixture.source)); assert.equal(cues.length, 1);
  assert.equal(cues[0].text, fixture.text); assert.deepEqual(units(cues[0]), fixture.units);
});
test('an authored replacement marker remains distinct beside a real image', () => {
  const result = inlineSubtitle('A\ufffc<img src="offline.png">B');
  assert.equal(result.text, 'A\ufffc\ufffcB');
  assert.deepEqual(units(result).map(r => r.image), [false, false, true, false]);
});
test('void images preserve the64-frame boundary and the4096 alternating-run boundary', () => {
  assert.equal(inlineSubtitle('<b>'.repeat(64) + '<img>' + '</b>'.repeat(64)).text, '\ufffc');
  assert.equal(inlineSubtitle('<img>A'.repeat(2048)).runs.length, 4096);
  assert.throws(() => inlineSubtitle('<img>A'.repeat(2048) + '<img>'), /subtitle_failed/);
  const adjacent = inlineSubtitle('<img>'.repeat(5000));
  assert.equal(adjacent.text.length, 5000); assert.equal(adjacent.runs.length, 1); assert.equal(adjacent.runs[0].image, true);
});
test('positioned and overlapping image cues keep metadata through seek and end boundaries', () => {
  const cues = parseSubtitles(doc('{\\an7}A<img>B', '00:00', '00:03') + doc('\ufffc', '00:01', '00:04'));
  const frame = subtitleContentAt(cues, 1500);
  assert.equal(frame.positioned.length, 1); assert.equal(units(frame.positioned[0])[1].image, true);
  assert.equal(frame.text.includes('\ufffc'), true); assert.equal(subtitleContentAt(cues, 3000).positioned.length, 0);
  assert.equal(subtitleContentAt(cues, 4000).text, '');
});
test('same-text online image-to-literal changes publish fresh metadata and subtitle off clears it', async () => {
  p.reset(); const { c } = p.rig({ subtitle: async () => doc('A<img>B', '00:00', '00:02') + doc('A\ufffcB', '00:02', '00:04') });
  const frames = []; c.view.caption = value => frames.push(value);
  try {
    await c.open(p.route(), 'surface'); await p.settle(); await c.selectSubtitle('server:20');
    p.nativePlayers[0].emit('timeUpdate', 1000); assert.equal(frames.at(-1).text, 'A\ufffcB'); assert.equal(units(frames.at(-1))[1].image, true);
    p.nativePlayers[0].emit('timeUpdate', 2500); assert.equal(frames.at(-1).text, 'A\ufffcB'); assert.equal(frames.at(-1).runs.length, 0);
    await c.selectSubtitle(''); assert.equal(frames.at(-1).text, '');
  } finally { await c.close(); }
});
test('raw offline SRT cold read retains an image-only cue without cache rewrite or HTTP', async () => {
  h.reset(); const { OfflineSubtitles } = h.load('service/OfflineSubtitles.ets');
  const client = h.activate(), record = { id: 'movie', item: h.film('movie'), mediaSourceId: 'source',
    state: 'complete', progress: 1, path: path.join(h.directory, 'image.mp4'), subtitles: [] };
  fs.writeFileSync(record.path, 'video');
  const source = { Id: 'source', MediaStreams: [{ Type: 'Subtitle', Index: 8, Codec: 'subrip' }] };
  const raw = doc('<img src="offline.png" alt="hidden">'); client.subtitle = async () => raw;
  await OfflineSubtitles.fetch(record, client, () => true, () => {}, h.context, OfflineSubtitles.plan(record, source, h.directory));
  assert.equal(record.subtitles[0].state, 'ready'); const file = record.subtitles[0].path; assert.equal(fs.readFileSync(file, 'utf8'), raw);
  client.subtitle = async () => assert.fail('unexpected network');
  const cues = OfflineSubtitles.read(JSON.parse(JSON.stringify(record.subtitles[0])));
  assert.equal(cues.length, 1); assert.equal(cues[0].text, '\ufffc'); assert.equal(units(cues[0])[0].image, true);
  assert.equal(fs.readFileSync(file, 'utf8'), raw);
});
(async () => { for (const [name, run] of tests) { await run(); console.log('PASS ' + name); }
  console.log(`${tests.length} SRT inline image regressions passed. Native drawing,actual geometry and Player/PiP remain separate acceptance.`);
})().catch(error => { console.error(error); process.exitCode = 1; });
