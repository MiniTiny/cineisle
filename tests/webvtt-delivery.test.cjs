// Actual client/cache/controller orchestration with explicit transport/AVPlayer fixtures.
const assert = require('node:assert/strict'), fs = require('node:fs'), path = require('node:path');
const h = require('./feature-regression.test.cjs'), p = require('./player-regression.test.cjs');
const { AppService: A } = h.load('service/AppService.ets');
const { OfflineSubtitles: O } = h.load('service/OfflineSubtitles.ets');
const { validDownloads } = h.load('utils/Cache.ts');
const { subtitleFormat, subtitleContentAt } = h.load('utils/Playback.ts');
const { validSubtitleFormat, subtitleFileFormats } = h.load('utils/SubtitleFormat.ts');
const { parseTextSubtitle } = h.load('utils/TextSubtitle.ts');
const tests = [], test = (name, run) => tests.push([name, run]);
const raw = 'WEBVTT\n\nSTYLE\n::cue(.hot){color:red;font-size:24px;}\n\n00:00:00.000 --> 00:00:02.000 line:10%\n<c.hot>same</c>\n\n00:00:02.000 --> 00:00:04.000 line:80%\n<c.blue>same</c>\n\n';
const legacy = '1\n00:00:00,000 --> 00:00:04,000\nlegacy subtitle\n\n';
function fixture(old = true) {
  h.reset(); const client = h.activate(); const directory = A.local.directory;
  const record = { id: 'movie', item: h.film('movie'), mediaSourceId: 'source', path: path.join(directory, 'movie.mp4'), state: 'complete', progress: 1, subtitleState: 'ready' };
  fs.writeFileSync(record.path, 'video fixture');
  if (old) {
    record.subtitles = [{ index: 8, title: 'legacy', language: 'swe', state: 'ready', path: path.join(directory, 'movie.subtitle-8.srt') }];
    fs.writeFileSync(record.subtitles[0].path, legacy);
  }
  A.downloads = [record]; A.local.saveDownloads([record]);
  const source = { Id: 'source', MediaStreams: [{ Type: 'Subtitle', Index: 8, Codec: 'webvtt', Language: 'swe', IsExternal: true }] };
  const requests = []; client.playbackInfo = async () => ({ MediaSources: [source] });
  client.subtitle = async (...args) => { requests.push(args); return raw; };
  return { client, directory, record, source, requests };
}
function route() {
  const value = p.route(); value.sources = structuredClone(value.sources); value.sources[0].MediaStreams.find(stream => stream.Index === 20).Codec = 'webvtt'; return value;
}
test('canonical VTT format and extension policy preserve SRT defaults and ASS aliases', () => {
  for (const Codec of ['webvtt', 'vtt', 'WEBVTT']) assert.equal(subtitleFormat({ Codec }), 'vtt');
  for (const Codec of ['srt', 'subrip', 'text', 'mov_text', undefined]) assert.equal(subtitleFormat({ Codec }), 'srt');
  for (const Codec of ['ass', 'SSA']) assert.equal(subtitleFormat({ Codec }), 'ass');
  const formats = subtitleFileFormats(); assert.deepEqual(Array.from(formats), ['srt', 'ass', 'vtt']); formats.push('../vtt');
  assert.equal(validSubtitleFormat('../vtt'), false); assert.equal(validSubtitleFormat('webvtt'), false); assert.equal(validSubtitleFormat('vtt'), true);
});
test('offline VTT download keeps raw styles/settings and survives real metadata reload without network', async () => {
  const { record, requests } = fixture(false); await A.retrySubtitles(record);
  const sub = record.subtitles[0]; assert.equal(sub.format, 'vtt'); assert.ok(sub.path.endsWith('.subtitle-8.vtt')); assert.equal(requests[0][4], 'vtt');
  assert.equal(fs.readFileSync(sub.path, 'utf8'), raw); assert.equal(fs.readFileSync(record.path, 'utf8'), 'video fixture');
  const reloaded = A.local.downloads()[0]; assert.equal(validDownloads([reloaded], A.local.directory), true); assert.equal(O.document(reloaded.subtitles[0]), raw);
  const content = subtitleContentAt(O.read(reloaded.subtitles[0]), 1000); assert.equal(content.positioned[0].webvtt.line, Math.fround(0.1));
  assert.equal(content.positioned[0].runs[0].color, '#FFFF0000'); assert.equal(content.positioned[0].runs[0].sizePx, 24);
});
test('usable legacy SRT remains until a successful VTT metadata commit, then only the old sidecar is removed', async () => {
  const { client, record } = fixture(), old = record.subtitles[0], wait = h.deferred(); client.subtitle = () => wait.promise;
  const work = A.retrySubtitles(record); await new Promise(setImmediate);
  assert.equal(record.subtitles[0], old); assert.equal(O.read(old)[0].text, 'legacy subtitle'); assert.equal(A.local.downloads()[0].subtitles[0].path, old.path);
  wait.resolve(raw); await work; assert.equal(record.subtitles[0].format, 'vtt'); assert.equal(fs.existsSync(old.path), false); assert.equal(O.document(record.subtitles[0]), raw);
});
for (const failure of ['network', 'invalid', 'truncated-tag', 'write', 'rename', 'metadata']) test('VTT upgrade failure preserves playable legacy SRT: ' + failure, async () => {
  const { client, record } = fixture(), old = record.subtitles[0], api = h.platform.get('@ohos.file.fs'), open = api.openSync, rename = api.renameSync;
  if (failure === 'network') client.subtitle = async () => { throw Error('http_403'); };
  if (failure === 'invalid') client.subtitle = async () => legacy;
  if (failure === 'truncated-tag') client.subtitle = async () => 'WEBVTT\n\n00:00.000 --> 00:10.000\nPartial</b\n';
  if (failure === 'write') api.openSync = (file, ...args) => { if (file.endsWith('.vtt.tmp')) throw Error('disk full'); return open(file, ...args); };
  if (failure === 'rename') api.renameSync = (from, to) => { if (from.endsWith('.vtt.tmp')) throw Error('rename failed'); return rename(from, to); };
  if (failure === 'metadata') { const save = A.local.saveDownloads.bind(A.local); A.local.saveDownloads = values => { if (values[0].subtitles[0].format === 'vtt') throw Error('metadata failed'); save(values); }; }
  try { if (failure === 'metadata') await assert.rejects(A.retrySubtitles(record), /metadata failed/); else await A.retrySubtitles(record); }
  finally { api.openSync = open; api.renameSync = rename; }
  assert.equal(record.subtitles[0], old); assert.equal(O.document(old), legacy); assert.equal(A.local.downloads()[0].subtitles[0].path, old.path);
  assert.equal(fs.existsSync(old.path.replace(/srt$/, 'vtt')), false); assert.equal(fs.existsSync(old.path.replace(/srt$/, 'vtt.tmp')), false);
});
test('VTT cache validates canonical format, exact owned suffix and duplicate track identity', () => {
  const { record, source, directory } = fixture(); record.subtitles = O.plan(record, source, directory);
  assert.equal(validDownloads([record], directory), true);
  for (const modify of [sub => sub.format = 'webvtt', sub => sub.format = 'srt', sub => sub.path += '/../outside.vtt', sub => sub.path = path.join(directory, 'other.subtitle-8.vtt')]) {
    const invalid = structuredClone(record); modify(invalid.subtitles[0]); assert.equal(validDownloads([invalid], directory), false);
  }
  const duplicate = structuredClone(record); duplicate.subtitles.push({ ...duplicate.subtitles[0] }); assert.equal(validDownloads([duplicate], directory), false);
  assert.equal(validDownloads([record], path.join(directory, 'another-account')), false);
});
for (const action of ['remove', 'account']) test('late VTT response cannot write after ' + action, async () => {
  const { client, record } = fixture(), old = record.subtitles[0], wait = h.deferred(); client.subtitle = () => wait.promise;
  const work = A.retrySubtitles(record); await new Promise(setImmediate);
  if (action === 'remove') await A.removeDownload(record); else h.activate('another-account');
  wait.resolve(raw); await work; assert.equal(fs.existsSync(old.path.replace(/srt$/, 'vtt')), false); assert.equal(A.downloads.length, 0);
});
test('empty valid VTT remains a valid document and malformed or oversized VTT does not become ready', async () => {
  const { client, record } = fixture(false); client.subtitle = async () => 'WEBVTT\n\n'; await A.retrySubtitles(record);
  assert.equal(record.subtitles[0].state, 'ready'); assert.equal(O.read(record.subtitles[0]).length, 0);
  assert.throws(() => parseTextSubtitle('not VTT', 'vtt'), /subtitle_failed/);
  assert.throws(() => parseTextSubtitle('WEBVTT\n\n' + 'x'.repeat(1048576), 'vtt'), /subtitle_failed/);
});
test('ready VTT is reused, a missing file is refetched and removal cleans all declared format leftovers', async () => {
  const { record, requests } = fixture(); await A.retrySubtitles(record); const sub = record.subtitles[0]; await A.retrySubtitles(record); assert.equal(requests.length, 1);
  fs.unlinkSync(sub.path); await A.retrySubtitles(record); assert.equal(requests.length, 2);
  const stem = sub.path.slice(0, -3), files = [sub.path, sub.path + '.tmp', sub.path + '.fetch', stem + 'srt', stem + 'ass'];
  for (const file of files) fs.writeFileSync(file, 'owned leftover');
  const other = path.join(A.local.directory, 'other.subtitle-8.vtt'); fs.writeFileSync(other, 'unrelated');
  await A.removeDownload(record); for (const file of files) assert.equal(fs.existsSync(file), false); assert.equal(fs.existsSync(other), true);
});
test('steady VTT updates the clock on every tick but only publishes cue changes, including auto-line reflow', async () => {
  const document = 'WEBVTT\n\n00:00:01.000 --> 00:00:12.000\n甲\n\n00:00:11.000 --> 00:00:13.000\n乙\n\n00:00:14.000 --> 00:00:15.000\n丙\n\n';
  p.reset(); const { c } = p.rig({ subtitle: async () => document }), captions = [], times = [];
  c.view.caption = value => captions.push(value);
  try {
    await c.open(route(), 'surface'); await p.settle(); await c.selectSubtitle('server:20');
    captions.length = 0; c.view.time = ms => times.push(ms);
    const tick = ms => p.nativePlayers[0].emit('timeUpdate', ms);
    for (let i = 0; i < 100; ++i) tick(1000 + i * 100);
    assert.deepEqual(times, Array.from({ length: 100 }, (_, i) => 1000 + i * 100));
    assert.equal(captions.length, 1); assert.equal(captions[0].text, '甲');
    tick(11000); tick(11999); tick(12000); tick(12999); tick(13000); tick(13999); tick(14000); tick(15000); tick(20000);
    assert.deepEqual(captions.map(value => value.text), ['甲', '甲\n乙', '乙', '', '丙', '']);
    assert.deepEqual(Array.from(captions[1].positioned, cue => cue.webvtt.line), [-1, -2]);
    assert.equal(captions[2].positioned[0].webvtt.line, -1);
    tick(11999); assert.equal(captions.at(-1).text, '甲\n乙');
    tick(10999); assert.equal(captions.at(-1).text, '甲');
  } finally { await c.close(); }
});
test('SRT restores the same interval after a rejected or confirmed seek and replaces a pending track', async () => {
  p.reset(); const wait = p.deferred(), captions = [];
  const { c, values } = p.rig({ subtitle: async (_id, _source, index) => index === 20 ? legacy : wait.promise });
  c.view.caption = value => captions.push(value);
  const video = p.route(); video.sources = structuredClone(video.sources);
  video.sources[0].MediaStreams.push({ Type: 'Subtitle', Index: 23, Codec: 'srt', IsExternal: true });
  try {
    await c.open(video, 'surface'); await p.settle(); await c.selectSubtitle('server:20');
    const player = p.nativePlayers[0], seek = player.seek;
    player.emit('timeUpdate', 1000); captions.length = 0;
    player.seek = () => { throw new Error('rejected'); }; c.seek(1500);
    assert.equal(values.errors.length, 1); assert.deepEqual(captions.map(v => v.text), ['', 'legacy subtitle']);
    player.seek = seek; c.seek(2000); assert.equal(captions.at(-1).text, 'legacy subtitle');
    const pending = c.selectSubtitle('server:23'); await p.settle();
    player.emit('timeUpdate', 2100); assert.equal(captions.at(-1).text, 'legacy subtitle');
    wait.resolve(legacy.replace('legacy subtitle', 'new')); await pending;
    assert.equal(captions.at(-1).text, 'new'); const count = captions.length;
    player.emit('timeUpdate', 3999); assert.equal(captions.length, count);
    player.emit('timeUpdate', 4000); assert.equal(captions.at(-1).text, '');
  } finally { await c.close(); }
});
test('actual controller publishes same-text VTT color/position/size changes and clears native/off/seek state', async () => {
  p.reset(); const { c, values } = p.rig({ subtitle: async (...args) => { assert.equal(args[4], 'vtt'); return raw; } }), captions = []; c.view.caption = value => captions.push(value);
  try {
    await c.open(route(), 'surface'); await p.settle(); assert.equal(values.subtitles.find(track => track.key === 'server:20').format, 'vtt'); await c.selectSubtitle('server:20');
    p.nativePlayers[0].emit('timeUpdate', 1000); assert.equal(captions.at(-1).positioned[0].runs[0].sizePx, 24);
    p.nativePlayers[0].emit('timeUpdate', 2500); assert.equal(captions.at(-1).text, 'same'); assert.equal(captions.at(-1).positioned[0].webvtt.line, Math.fround(0.8));
    assert.equal(captions.at(-1).positioned[0].runs[0].color, '#FF0000FF'); c.seek(1000); assert.equal(captions.at(-1).positioned[0].runs[0].color, '#FFFF0000');
    await c.selectSubtitle('native:12'); assert.equal(captions.at(-1).positioned.length, 0); await c.selectSubtitle(''); assert.equal(captions.at(-1).text, '');
  } finally { await c.close(); assert.equal(captions.at(-1).positioned.length, 0); }
});
for (const closed of [false, true]) test('late online VTT cannot restore disabled/closed subtitles: ' + closed, async () => {
  p.reset(); const wait = p.deferred(), { c } = p.rig({ subtitle: () => wait.promise }), captions = []; c.view.caption = value => captions.push(value);
  await c.open(route(), 'surface'); await p.settle(); const work = c.selectSubtitle('server:20');
  if (closed) await c.close(); else await c.selectSubtitle(''); wait.resolve(raw); await work;
  assert.equal(captions.at(-1).positioned.length, 0); assert.equal(captions.at(-1).text, ''); await c.close();
});
test('offline controller reads raw VTT and publishes its authoring with no subtitle HTTP', async () => {
  p.reset(); const video = path.join(p.directory, 'vtt.mp4'), file = path.join(p.directory, 'vtt.subtitle-8.vtt'); fs.writeFileSync(video, 'fixture'); fs.writeFileSync(file, raw);
  const { c } = p.rig({ subtitle: async () => assert.fail('offline subtitle HTTP') }), captions = []; c.view.caption = value => captions.push(value);
  const value = Object.assign(route(), { offline: true, filePath: video, subtitles: [{ index: 8, title: 'VTT', language: 'swe', format: 'vtt', path: file, state: 'ready' }] });
  try { await c.open(value, 'surface'); await p.settle(); await c.selectSubtitle('local:8'); p.nativePlayers[0].emit('timeUpdate', 1000);
    assert.equal(captions.at(-1).positioned[0].runs[0].color, '#FFFF0000'); assert.equal(fs.readFileSync(file, 'utf8'), raw);
    const count = captions.length; p.nativePlayers[0].emit('timeUpdate', 1999); assert.equal(captions.length, count);
    p.nativePlayers[0].emit('timeUpdate', 2000); assert.equal(captions.at(-1).positioned[0].runs[0].color, '#FF0000FF');
  } finally { await c.close(); }
});
(async () => { for (const [name, run] of tests) { await run(); console.log('PASS ' + name); }
  console.log(`${tests.length} WebVTT delivery/cache/controller regressions passed. Native rendering, real Jellyfin and OS durability remain separate.`);
})().catch(error => { console.error(error); process.exitCode = 1; });
