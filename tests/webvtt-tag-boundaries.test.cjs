// Independent native Media3 expectations; platform/controller adapters remain explicit fixtures.
const assert = require('node:assert/strict'), fs = require('node:fs'), path = require('node:path');
const h = require('./feature-regression.test.cjs'), p = require('./player-regression.test.cjs');
const { parseWebVtt } = h.load('utils/WebVtt.ts');
const { parseSubtitles } = h.load('utils/Playback.ts');
const fixture = JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures/webvtt-tag-boundaries.json')));
const tests = [], test = (name, run) => tests.push([name, run]);
for (const row of fixture.cases) test('native WebVTT tag boundary: ' + row.id, () => {
  if (row.outcome === 'rejected') assert.throws(() => parseWebVtt(row.document), /subtitle_failed/);
  else assert.deepEqual(Array.from(parseWebVtt(row.document), cue => cue.text), row.text);
});
const good = 'WEBVTT\n\nSTYLE\n::cue {color:red;}\n\n00:00.000 --> 00:10.000\nOriginal\n';
const bad = 'WEBVTT\n\n00:00.000 --> 00:10.000\nPartial\n\n00:10.000 --> 00:20.000\nBroken</b\n';
function route() {
  const value = p.route(); value.sources = structuredClone(value.sources);
  value.sources[0].MediaStreams.find(stream => stream.Index === 20).Codec = 'webvtt'; return value;
}
test('an invalid later cue rejects the whole VTT candidate and keeps SubRip recovery independent', () => {
  assert.throws(() => parseWebVtt(bad), /subtitle_failed/);
  assert.equal(parseSubtitles('1\n00:00:00,000 --> 00:00:10,000\nOriginal\n')[0].text, 'Original');
  assert.equal(parseWebVtt('WEBVTT\n\n').length, 0);
});
for (const offline of [false, true]) test('malformed ' + (offline ? 'offline' : 'online') + ' VTT preserves confirmed captions and video playback', async () => {
  p.reset(); let invalid = false;
  const { c, values } = p.rig({ subtitle: async () => invalid ? bad : good }), captions = [];
  c.view.caption = value => captions.push(value);
  const value = route(); let goodFile, badFile;
  if (offline) {
    const video = path.join(p.directory, 'boundary.mp4'); goodFile = path.join(p.directory, 'boundary.subtitle-8.vtt'); badFile = path.join(p.directory, 'boundary.subtitle-9.vtt');
    fs.writeFileSync(video, 'video fixture'); fs.writeFileSync(goodFile, good); fs.writeFileSync(badFile, bad);
    Object.assign(value, { offline: true, filePath: video, subtitles: [
      { index: 8, title: 'Confirmed', language: 'swe', format: 'vtt', path: goodFile, state: 'ready' },
      { index: 9, title: 'Malformed', language: 'eng', format: 'vtt', path: badFile, state: 'ready' }
    ] });
  }
  try {
    await c.open(value, 'surface'); await p.settle(); await c.selectSubtitle(offline ? 'local:8' : 'server:20');
    p.nativePlayers[0].emit('timeUpdate', 1000);
    assert.equal(captions.at(-1).text, 'Original'); const before = JSON.stringify(captions.at(-1)); const errors = values.errors.length;
    invalid = true; await c.selectSubtitle(offline ? 'local:9' : 'server:20');
    assert.equal(values.subtitleKey, offline ? 'local:8' : 'server:20'); assert.equal(values.errors.length, errors + 1);
    assert.equal(JSON.stringify(captions.at(-1)), before); assert.equal(p.nativePlayers[0].state, 'playing');
    p.nativePlayers[0].emit('timeUpdate', 1500); assert.equal(captions.at(-1).text, 'Original');
    assert.equal(captions.at(-1).positioned[0].runs[0].color, '#FFFF0000');
    if (offline) { assert.equal(fs.readFileSync(goodFile, 'utf8'), good); assert.equal(fs.readFileSync(badFile, 'utf8'), bad); }
  } finally { await c.close(); }
});
(async () => { for (const [name, run] of tests) { await run(); console.log('PASS ' + name); }
  console.log(`${tests.length} WebVTT boundary regressions passed. Actual platform drawing and real Jellyfin remain separate.`);
})().catch(error => { console.error(error); process.exitCode = 1; });
