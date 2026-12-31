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
const invalidHeader = '3\n00:00:68 --> invalid\n';
const recovered = invalidHeader + '４\n01:09 --> 01:10\n<b>Recovered</b>\n\n';
const deliveredDoc = doc + translated + recovered;
const after = '00:01 --> 00:03\nFirst\n3\n00:04 --> 00:05\nStill here';
for (const index of ['0', '+3', '-1', '٠٠৪২', '2147483647', '-2147483648', '０'.repeat(35) + '1']) {
  test('recover numbered cue without splitting valid body at index ' + index, () => {
    const cues = parseSubtitles(invalidHeader + index + '\n' + after);
    assert.deepEqual(cues.map(c => [c.start, c.end, c.text]), [[1000, 3000, 'First\n3\n00:04 --> 00:05\nStill here']]);
  });
}
for (const index of ['2 ', ' 2', '+', '-', '2.0', '2x', '①', '2147483648', '-2147483649', '𝟙', '2\n3']) {
  test('bad or consumed sequence line cannot start recovery ' + JSON.stringify(index), () => {
    const cues = parseSubtitles(invalidHeader + index + '\n' + after);
    assert.deepEqual(cues.map(c => [c.start, c.end, c.text]), [[4000, 5000, 'Still here']]);
  });
}
test('after damage require a complete timing line and never promote plain arrows or text', () => {
  for (const text of ['00:01 --> 00:03', '2\n00:01 --> 00:03 extra', '2\n00:01 --> 00:03 --> 00:04', '2\n00:01.000 --> 00:02.000']) {
    assert.deepEqual(parseSubtitles(invalidHeader + text + '\nUnnumbered'), []);
  }
  assert.equal(subtitleAt(parseSubtitles('00:01.000 --> 00:03.000 extra\nFirst'), 1000), 'First');
});
test('many malformed lines recover once, then keep following real blocks and backward seeks', () => {
  const cues = parseSubtitles(invalidHeader.repeat(20000) + recovered + '5\n01:11 --> 01:12\nLast');
  assert.equal(cues.length, 2);
  for (const [ms, label] of [[68999, ''], [69000, 'Recovered'], [70000, ''], [71000, 'Last'], [69999, 'Recovered']]) {
    assert.equal(subtitleAt(cues, ms), label);
  }
});
// A physical line containing just a BOM ends the cue before HTML cleanup.
const bom = '\uFEFF';
const firstTime = '00:00:01,000 --> 00:00:02,000';
const secondTime = '00:00:03,000 --> 00:00:05,000';
const marked = ['1', firstTime, '<b>ONE</b>', '光', '', '2', secondTime, '第二', 'LINE'].map(line => bom + line);
const timeline = [[1000, 2000, 'ONE\n光'], [3000, 5000, '第二\nLINE']];
const intervals = cues => cues.map(cue => [cue.start, cue.end, cue.text]);
for (const eol of ['\n', '\r\n', '\r']) {
  test('marked physical lines separate styled cues ' + JSON.stringify(eol), () => {
    const cues = parseSubtitles(marked.join(eol));
    assert.deepEqual(intervals(cues), timeline);
    assert.equal(cues[0].runs[0].bold, true);
    assert.equal(cues[0].runs[0].text, 'ONE');
    assert.equal(subtitleAt(cues, 2000), '');
    assert.equal(subtitleAt(cues, 3000), '第二\nLINE');
    assert.equal(subtitleAt(cues, 1999), 'ONE\n光');
  });
}
for (const [line, text] of [
  [bom, 'A'], [bom + bom + 'B', 'A\n' + bom + 'B'], [' ' + bom + 'B', 'A\n' + bom + 'B'],
  ['B' + bom + 'C', 'A\nB' + bom + 'C'], [bom + '  ', 'A\n'], [bom + '<i>B</i>', 'A\nB']
]) {
  test('SRT physical and HTML boundaries ' + JSON.stringify(line), () => {
    assert.equal(subtitleAt(parseSubtitles(['1', firstTime, 'A', line].join('\n')), 1000), text);
  });
}
test('marked separator ends even an empty cue, with no stray header on screen', () => {
  assert.deepEqual(intervals(parseSubtitles(['1', firstTime, bom, '2', secondTime, 'Two'].join('\n'))), [[3000, 5000, 'Two']]);
});
test('one leading mark on a recovery index or time is consumed before validation', () => {
  const tail = ['1', '00:00:00 --> broken', bom + '2', bom + secondTime, bom + 'Recovered'];
  assert.deepEqual(intervals(parseSubtitles(tail.join('\n'))), [[3000, 5000, 'Recovered']]);
  tail[2] = bom + bom + '2';
  assert.deepEqual(parseSubtitles(tail.join('\n')), []);
});
for (const prefix of [bom + bom, ' ' + bom]) {
  test('a residual mark is not timing whitespace ' + JSON.stringify(prefix), () => {
    const lines = ['1', prefix + firstTime, 'One', '', '2', secondTime, 'Two'];
    assert.deepEqual(intervals(parseSubtitles(lines.join('\n'))), [[3000, 5000, 'Two']]);
  });
}
for (const encoding of ['utf8', 'utf16le', 'utf16be']) {
  test('marked SRT from byte response ' + encoding, async () => {
    h.reset();
    const client = h.activate();
    const text = marked.join('\r\n');
    const bytes = encoding === 'utf8' ? Buffer.from(text) : Buffer.from(bom + text, 'utf16le');
    if (encoding === 'utf16be') bytes.swap16();
    h.queue.push({ responseCode: 200, result: bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.length) });
    const source = await client.subtitle('movie', 'source', 2, undefined, 'srt');
    assert.equal(source, text);
    assert.deepEqual(intervals(parseSubtitles(source)), timeline);
  });
}
test('marked cue gaps and backward seeks reach the player without leaking sequence numbers', async () => {
  p.reset();
  const native = new p.NativePlayer(); native.duration = 120000; p.nativeQueue.push(native);
  const { c, values } = p.rig({ subtitle: async () => marked.join('\n') });
  try {
    await c.open(p.route(), 'surface'); await p.settle(); await c.selectSubtitle('server:20');
    for (const [ms, text] of [[1000, 'ONE\n光'], [2000, ''], [3000, '第二\nLINE'], [5000, '']]) {
      native.emit('timeUpdate', ms);
      assert.equal(values.subtitle, text);
    }
    c.seek(1000); assert.equal(values.subtitle, 'ONE\n光');
  } finally { await c.close(); }
});
test('marked SRT cached verbatim and read without a network request', async () => {
  h.reset();
  const client = h.activate();
  const { OfflineSubtitles } = h.load('service/OfflineSubtitles.ets');
  const record = { id: 'marked', item: h.film('marked'), state: 'complete', path: path.join(h.directory, 'marked.mp4'),
    progress: 1, mediaSourceId: 'source', subtitles: [] };
  fs.writeFileSync(record.path, 'video');
  const doc = marked.join('\r\n');
  client.subtitle = async () => doc;
  const source = { Id: 'source', MediaStreams: [{ Type: 'Subtitle', Index: 8, Codec: 'subrip' }] };
  await OfflineSubtitles.fetch(record, client, () => true, () => {}, h.context, OfflineSubtitles.plan(record, source, h.directory));
  const saved = JSON.parse(JSON.stringify(record.subtitles[0]));
  assert.equal(saved.state, 'ready');
  assert.deepEqual(fs.readFileSync(saved.path), Buffer.from(doc));
  client.subtitle = async () => { throw Error('unexpected HTTP'); };
  assert.deepEqual(intervals(OfflineSubtitles.read(saved)), timeline);
});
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
    native.emit('timeUpdate', 69000); assert.equal(values.subtitle, 'Recovered');
    native.emit('timeUpdate', 70000); assert.equal(values.subtitle, '');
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
  assert.equal(subtitleAt(cues, 69000), 'Recovered'); assert.equal(subtitleAt(cues, 70000), '');
});
if (require.main === module) (async () => {
  for (const [name, action] of tests) { await action(); console.log('PASS ' + name); }
  console.log(`${tests.length} SRT timecode regressions passed. Independent Android parser capture and Harmony native playback remain separate evidence.`);
})().catch(error => { console.error(error); process.exitCode = 1; });
module.exports = tests;
