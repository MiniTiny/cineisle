// Independent fixed Media3 output; native output and real-service acceptance are separate.
const assert = require('node:assert/strict'), fs = require('node:fs'), path = require('node:path'), crypto = require('node:crypto');
const h = require('./feature-regression.test.cjs'), p = require('./player-regression.test.cjs');
const { parseWebVtt } = h.load('utils/WebVtt.ts');
const { subtitleContentAt } = h.load('utils/Playback.ts');
const fixture = JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures/webvtt-line-bom-android.json')));
const tests = [], test = (name, run) => tests.push([name, run]);
const digest = value => crypto.createHash('sha256').update(value).digest('hex');
const color = (value, fallback) => value ? Number.parseInt(value.slice(1), 16) : fallback;
function verify(document, row) {
  if (row.outcome === 'rejected') { assert.throws(() => parseWebVtt(document), /subtitle_failed/); return; }
  const parsed = parseWebVtt(document);
  for (const at of [-1, 0, 5000, 10000, 12000, 13000, 14000]) {
    const group = row.groups.find(group => group.startTimeUs / 1000 <= at && at < (group.startTimeUs + group.durationUs) / 1000);
    const expected = group?.cues ?? [], actual = Array.from(subtitleContentAt(parsed, at).positioned);
    assert.equal(actual.length, expected.length, row.id + '@' + at);
    expected.forEach((cue, index) => {
      const value = actual[index], layout = value.webvtt;
      assert.equal(value.text, cue.text, row.id + '@' + at);
      assert.deepEqual(Array.from({ length: value.text.length }, (_, i) => value.text.charCodeAt(i)), cue.textUnits);
      for (const key of ['line', 'position', 'size']) assert.equal(Math.fround(layout[key]), Math.fround(cue[key]), key);
      for (const key of ['lineType', 'lineAnchor', 'positionAnchor', 'verticalType']) assert.equal(layout[key], cue[key], key);
      assert.equal(layout.alignment, { ALIGN_NORMAL: 'start', ALIGN_CENTER: 'center', ALIGN_OPPOSITE: 'end' }[cue.textAlignment]);
      const units = Array.from(value.runs).flatMap(run => Array.from({ length: run.text.length }, () => ({
        color: color(run.color, 0xFFFFFFFF), background: color(run.background, 0), family: run.family,
        sizePx: run.sizePx ?? Math.fround(40 * run.sizeScale), underline: run.underline, strike: run.strike,
        typefaceStyle: (run.bold ? 1 : 0) | (run.italic ? 2 : 0),
      })));
      assert.deepEqual(units, cue.units.map(unit => ({ ...unit, color: unit.color >>> 0, background: unit.background >>> 0 })));
    });
  }
}
test('line BOM reference binds actual input, fixed binary and explicit CR runtime boundary', () => {
  assert.equal(fixture.schema, 'cineisle.webvtt-line-bom-reference.v1');
  assert.equal(fixture.androidBaseline, '225fba7cb5ad68865986a96e4b62d883c1d987a0');
  assert.equal(fixture.media3Version, '1.2.1'); assert.equal(fixture.androidApi, 34);
  assert.equal(fixture.rawReferenceCases, 96); assert.equal(fixture.cases.length, 64);
  assert.equal(fixture.knownCrRuntimeBoundary.samples, 32); assert.equal(fixture.knownCrRuntimeBoundary.referenceRejected, 26);
  assert.equal(fixture.knownCrRuntimeBoundary.retainedAcceptanceDifferences, 24);
  for (const value of Object.values(fixture.references)) assert.match(value, /^[0-9a-f]{64}$/);
  assert.equal(new Set(fixture.cases.map(row => row.id)).size, 64);
  for (const row of fixture.cases) assert.equal(digest(row.document), row.documentSha256);
});
for (const row of fixture.cases) test('native WebVTT physical line: ' + row.id, () => verify(row.document, row));
// Existing CR line support is retained. The fixed library rejects some CR/BOM
// combinations; these are format guards, not claims of Android CR equality.
for (const row of fixture.cases.filter(row => row.id.endsWith('-lf'))) {
  test('retained CR newline rule: ' + row.id, () => verify(row.document.replace(/\n/g, '\r'), row));
}
function route() {
  const value = p.route(); value.sources = structuredClone(value.sources);
  value.sources[0].MediaStreams.find(stream => stream.Index === 20).Codec = 'webvtt';
  return value;
}
for (const offline of [false, true]) test((offline ? 'offline' : 'online') + ' BOM cues retain style changes, failure ownership and off/restore', async () => {
  p.reset();
  const red = fixture.cases.find(row => row.id === 'style-prefix-lf').document;
  const white = fixture.cases.find(row => row.id === 'style-rule-prefix-raw-lf').document;
  const bad = fixture.cases.find(row => row.id === 'document-two-lf').document;
  let current = red, requests = 0;
  const captions = [], value = route(), originalFiles = [];
  if (offline) {
    const video = path.join(p.directory, 'bom-lines.mp4'); fs.writeFileSync(video, 'isolated video fixture');
    Object.assign(value, { offline: true, filePath: video, subtitles: [red, white, bad].map((document, i) => {
      const file = path.join(p.directory, `bom-lines.subtitle-${i + 8}.vtt`);
      fs.writeFileSync(file, document); originalFiles.push([file, digest(fs.readFileSync(file))]);
      return { index: i + 8, title: ['Red', 'White', 'Rejected'][i], language: 'eng', format: 'vtt', path: file, state: 'ready' };
    }) });
  }
  const { c, values } = p.rig({ subtitle: async (...args) => {
    requests++; assert.equal(offline, false); assert.equal(args[4], 'vtt'); return current;
  } });
  c.view.caption = content => captions.push(content);
  const redKey = offline ? 'local:8' : 'server:20';
  const check = expected => {
    p.nativePlayers.at(-1).emit('timeUpdate', 1000);
    assert.equal(captions.at(-1).text, 'Alpha');
    assert.equal(captions.at(-1).positioned[0].runs[0].color || '#FFFFFFFF', expected);
    assert.equal(p.nativePlayers.at(-1).state, 'playing');
  };
  try {
    await c.open(value, 'surface'); await p.settle(); await c.selectSubtitle(redKey); check('#FFFF0000');
    current = white; await c.selectSubtitle(offline ? 'local:9' : 'server:20'); check('#FFFFFFFF');
    current = red; await c.selectSubtitle(redKey); check('#FFFF0000');
    const errors = values.errors.length, confirmed = JSON.stringify(captions.at(-1));
    current = bad; await c.selectSubtitle(offline ? 'local:10' : 'server:20');
    assert.equal(values.subtitleKey, redKey); assert.equal(values.errors.length, errors + 1);
    assert.equal(JSON.stringify(captions.at(-1)), confirmed); check('#FFFF0000');
    await c.selectSubtitle(''); assert.equal(captions.at(-1).text, '');
    current = red; await c.selectSubtitle(redKey); check('#FFFF0000');
  } finally { await c.close(); }
  for (const [file, before] of originalFiles) assert.equal(digest(fs.readFileSync(file)), before);
  if (offline) {
    assert.equal(requests, 0);
    const cold = p.rig({ subtitle: async () => { throw Error('offline HTTP is forbidden'); } }), coldCaptions = [];
    cold.c.view.caption = content => coldCaptions.push(content);
    try {
      await cold.c.open(structuredClone(value), 'surface'); await p.settle(); await cold.c.selectSubtitle(redKey);
      p.nativePlayers.at(-1).emit('timeUpdate', 1000);
      assert.equal(coldCaptions.at(-1).text, 'Alpha');
      assert.equal(coldCaptions.at(-1).positioned[0].runs[0].color, '#FFFF0000');
    } finally { await cold.c.close(); }
  }
});
(async () => {
  for (const [name, run] of tests) { await run(); console.log('PASS ' + name); }
  console.log(`${tests.length} WebVTT line BOM regressions passed. Fixed Android LF/CRLF expectations, retained CR format guards and SDK fixtures; native rendering and real Jellyfin remain separate.`);
})().catch(error => { console.error(error); process.exitCode = 1; });
