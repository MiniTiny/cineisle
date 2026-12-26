// Fixed Media3 1.2.1 results captured on Android API34; controller/media and HTTP are fixtures.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const p = require('./player-regression.test.cjs');
const h = require('./feature-regression.test.cjs');
const corpus = require('./fixtures/srt-timecodes-android.json');
const { parseSubtitles, subtitleAt } = p.load('utils/Playback.ts');
const tests = [], test = (name, action) => tests.push([name, action]);
for (const row of corpus.cases) test(`timecode ${row.id}: ${row.policy}`, () => {
  const cues = parseSubtitles(row.srt);
  assert.deepEqual(cues.map(c => ({ start: c.start, end: c.end, text: c.text })), row.expected);
  for (const expected of row.expected) {
    assert.equal(subtitleAt(cues, expected.start - 1), '');
    assert.equal(subtitleAt(cues, expected.start), expected.text);
    assert.equal(subtitleAt(cues, expected.end - 1), expected.text);
    assert.equal(subtitleAt(cues, expected.end), '');
  }
});
const doc = '1\n00:00:60,000 --> 00:00:64,000\nCumulative\n\n';
const translated = '2\n０:０١:۰۵,००१ --> 0:01:๐๖,001\n１２٣\n\n';
const deliveredDoc = doc + translated;
const digits = require('./fixtures/webvtt-numeric-android.json').decimalDigits;
for (const [zero] of digits.filter(([, n]) => n === 0)) {
  test(`SubRip time fields accept Android decimal set U+${zero.toString(16)}`, () => {
    const stamp = '00:00:01,234 --> 00:00:02,456'.replace(/\d/g, d => String.fromCharCode(zero + Number(d)));
    for (const sep of ['\n', '\r\n', '\r']) {
      const cues = parseSubtitles(['1', stamp, 'Original ７'].join(sep));
      assert.deepEqual(cues.map(c => [c.start, c.end, c.text]), [[1234, 2456, 'Original ７']]);
    }
  });
}
test('mixed digits preserve cumulative values and raw millisecond units', () => {
  const cues = parseSubtitles('1\n٠:６٠,५ --> ٠:６٠,۱۲۳۴\nMixed');
  assert.deepEqual(cues.map(c => [c.start, c.end, c.text]), [[60005, 61234, 'Mixed']]);
});
test('invalid fields skip only their cue and never coerce, round or interpret signs', () => {
  for (const field of ['＋１', '-１', '+1', '2²', 'Ⅳ', '𝟘', '２ ３', '1\u200e', '１，２', '1e０', '９'.repeat(100000)]) {
    const cues = parseSubtitles(`1\n0:0,${field} --> 00:10\nInvalid\n\n` + translated);
    assert.deepEqual(cues.map(c => [c.start, c.end]), [[65001, 66001]]);
  }
});

test('normalized fields retain overlapping, gap, exact-end and backward-seek selection', () => {
  const cues = parseSubtitles(doc + '2\n01:00,500 --> 01:02,000\nOverlap\n\n3\n000:000:065,000 --> 000:000:066,000\nAfter gap\n');
  for (const [ms, text] of [[59999, ''], [60000, 'Cumulative'], [61000, 'Cumulative\nOverlap'], [62000, 'Cumulative'], [64000, ''], [65000, 'After gap'], [66000, ''], [60000, 'Cumulative']]) assert.equal(subtitleAt(cues, ms), text);
});
test('oversized numeric fields remain bounded and cannot bypass safe integer validation', () => {
  const start = Date.now();
  for (const field of ['9'.repeat(100000), '9007199254740992']) assert.deepEqual(parseSubtitles(`1\n00:00:00,${field} --> 00:00:00,${field}0\nUnsafe\n`), []);
  assert.ok(Date.now() - start < 2000);
});
test('online controller publishes cumulative cue on its real clock, then clears at the normalized end', async () => {
  p.reset();
  const native = new p.NativePlayer(); native.duration = 120000; p.nativeQueue.push(native);
  const { c, values } = p.rig({ subtitle: async () => deliveredDoc });
  try {
    await c.open(p.route(), 'surface'); await p.settle(); await c.selectSubtitle('server:20');
    native.emit('timeUpdate', 61000); assert.equal(values.subtitle, 'Cumulative');
    native.emit('timeUpdate', 64000); assert.equal(values.subtitle, '');
    native.emit('timeUpdate', 65001); assert.equal(values.subtitle, '１２٣');
    native.emit('timeUpdate', 66001); assert.equal(values.subtitle, '');
    c.seek(60000); assert.equal(values.subtitle, 'Cumulative');
    await c.selectSubtitle(''); assert.equal(values.subtitle, '');
  } finally { await c.close(); }
});
test('offline fetch preserves original cumulative timecode bytes and cold read uses their normalized times', async () => {
  h.reset(); const client = h.activate(); const { OfflineSubtitles } = h.load('service/OfflineSubtitles.ets');
  const record = { id: 'timecodes', item: h.film('timecodes'), state: 'complete', path: path.join(h.directory, 'timecodes.mp4'), progress: 1, mediaSourceId: 'source', subtitles: [] };
  fs.writeFileSync(record.path, 'video'); client.subtitle = async () => deliveredDoc;
  const source = { Id: 'source', MediaStreams: [{ Type: 'Subtitle', Index: 8, Codec: 'subrip' }] };
  await OfflineSubtitles.fetch(record, client, () => true, () => {}, h.context, OfflineSubtitles.plan(record, source, h.directory));
  assert.equal(record.subtitles[0].state, 'ready'); assert.equal(fs.readFileSync(record.subtitles[0].path, 'utf8'), deliveredDoc);
  client.subtitle = async () => { throw Error('unexpected HTTP'); };
  const cues = OfflineSubtitles.read(JSON.parse(JSON.stringify(record.subtitles[0])));
  assert.equal(subtitleAt(cues, 61000), 'Cumulative'); assert.equal(subtitleAt(cues, 64000), '');
  assert.equal(subtitleAt(cues, 65001), '１２٣'); assert.equal(subtitleAt(cues, 66001), '');
});
if (require.main === module) (async () => {
  for (const [name, action] of tests) { await action(); console.log('PASS ' + name); }
  console.log(`${tests.length} SRT timecode regressions passed. Independent Android parser capture and Harmony native playback remain separate evidence.`);
})().catch(error => { console.error(error); process.exitCode = 1; });
module.exports = tests;
