// Real account files and subtitle parser. Platform transfers and Jellyfin responses are fixtures.
const fs = require('node:fs'), path = require('node:path'), assert = require('node:assert/strict');
const h = require('./feature-regression.test.cjs');
const { AppService: A } = h.load('service/AppService.ets');
const { LocalStore } = h.load('service/LocalStore.ets');
const { OfflineSubtitles: O } = h.load('service/OfflineSubtitles.ets');
const { DownloadSpace: D } = h.load('service/DownloadSpace.ets');
const { NetworkPolicy } = h.load('utils/NetworkOptions.ts');
const { AppLock } = h.load('service/AppLock.ets');
const forms = require('./brand-forms.test.cjs');
const detailData = h.load('service/DetailData.ets');
const tests = [], test = (name, run) => tests.push([name, run]);
const srt = text => '1\n00:00:00,000 --> 00:00:02,000\n' + text + '\n\n';
const vtt = text => 'WEBVTT\n\n00:00:00.000 --> 00:00:02.000\n' + text + '\n\n';
const stream = (Index, Language, DisplayTitle, Codec = 'srt') => ({Type: 'Subtitle', Index, Language, DisplayTitle, Codec, IsExternal: true});
function setup({language = 'eng', title = 'English', format = 'srt', partial = false} = {}) {
  h.reset(); require('./download-platform.cjs').install(h.platform);
  const client = h.activate(), directory = A.local.directory;
  const doc = format === 'vtt' ? vtt : srt;
  const old = {index: 8, title: 'Swedish', language: 'swe', state: 'ready',
    path: path.join(directory, 'movie.subtitle-8.' + format)};
  if (format !== 'srt') old.format = format;
  const record = { id: 'movie', item: h.film('movie'), state: 'complete', progress: 1, path: path.join(directory, 'movie.mp4'),
    mediaSourceId: 'chosen', subtitles: [old], subtitleState: 'failed' };
  const tracks = [stream(8, language, title, format)];
  if (partial) {
    record.subtitles.push({index: 9, title: 'Other', language: 'deu', state: 'failed', path: path.join(directory, 'movie.subtitle-9.srt')});
    tracks.push(stream(9, 'deu', 'Other'));
  }
  fs.writeFileSync(record.path, 'video');
  fs.writeFileSync(old.path, doc('Original'));
  A.downloads = [record]; A.local.saveDownloads(A.downloads);
  const reads = [], cold = () => new LocalStore(h.context, client.session).downloads()[0];
  client.playbackInfo = async () => ({MediaSources: [
    {Id: 'another', MediaStreams: [stream(8, 'fra', 'French')]}, {Id: 'chosen', MediaStreams: tracks}
  ]});
  client.subtitle = async (id, source, index) => {
    reads.push([id, source, index]);
    return index === 8 ? doc('New line') : srt('Other track');
  };
  return {client, record, old, reads, cold, doc};
}
function verify(f, title, language, text) {
  const saved = f.cold();
  const sub = saved.subtitles.find(r => r.index === 8);
  assert.equal(sub.path, f.old.path); assert.equal(sub.title, title); assert.equal(sub.language, language);
  assert.equal(sub.state, 'ready'); assert.equal(O.document(sub), f.doc(text));
  assert.equal(fs.readFileSync(f.record.path, 'utf8'), 'video');
  for (const suffix of ['.tmp', '.previous', '.fetch']) assert.equal(fs.existsSync(f.old.path + suffix), false);
}
for (const format of ['srt', 'vtt']) for (const [kind, title, language] of [
  ['language', 'Swedish', 'eng'], ['title', 'Swedish SDH', 'swe'], ['both', 'English', 'eng']
]) test(format + ' reassigns a ready index on ' + kind + ' change and reloads offline', async () => {
  const f = setup({format, language, title});
  await A.retrySubtitles(f.record); await A.retrySubtitles(f.record);
  assert.deepEqual(f.reads, [['movie', 'chosen', 8]]);
  verify(f, title, language, 'New line');
  const route = A.downloadPlayback(f.record);
  assert.equal(route.subtitles[0].language, language); assert.equal(route.subtitles[0].title, title);
});
for (const change of [true, false]) test('real retry button after partial failure, reassigned=' + change, async () => {
  const f = setup({partial: true, ...(change ? {} : {title: 'Swedish', language: 'swe'})});
  const ui = forms.render('Downloads', { appService: A, appLock: AppLock, detailData, records: A.downloads, category: 'complete',
    visible: true, locked: false, categoryChosen: true, strings: {text: key => key, errorText: e => e.message} });
  ui.view.client = A.client; ui.view.onPageShow();
  try {
    const retry = forms.button(ui, 'retry_subtitles');
    assert.ok(retry); await retry.attrs.onClick[0]();
    assert.deepEqual(f.reads.map(row => row[2]), change ? [8, 9] : [9]);
    assert.equal(f.cold().subtitleState, 'ready');
    assert.equal(O.document(f.cold().subtitles.find(s => s.index === 9)), srt('Other track'));
    if (change) verify(f, 'English', 'eng', 'New line');
    else verify(f, 'Swedish', 'swe', 'Original');
  } finally { ui.view.onPageHide(); }
});
for (const cause of ['missing', 'corrupt']) test(cause + ' file is repaired with the latest labels', async () => {
  const f = setup();
  if (cause === 'missing') fs.unlinkSync(f.old.path);
  else fs.writeFileSync(f.old.path, 'damaged');
  await A.retrySubtitles(f.record);
  assert.equal(f.reads.length, 1); verify(f, 'English', 'eng', 'New line');
});
async function shortWrite(content, bytes, action) {
  const io = h.platform.get('@ohos.file.fs'), write = io.writeSync;
  const encoded = Buffer.from(content, 'utf8');
  assert.ok(bytes < encoded.length);
  let hits = 0;
  io.writeSync = (fd, data, ...args) => {
    if (data !== content) return write(fd, data, ...args);
    ++hits;
    return write(fd, encoded.subarray(0, bytes));
  };
  try { await action(); } finally { io.writeSync = write; }
  assert.equal(hits, 1);
}
for (const format of ['srt', 'vtt']) test(format + ' short replacement retains the old version and retries only incomplete tracks', async () => {
  const f = setup({format, partial: true}), source = f.client.subtitle;
  const text = '潮汐 🌊', body = f.doc(text);
  f.client.subtitle = async (...args) => {
    const value = await source(...args);
    return args[2] === 8 ? body : value;
  };
  // Even a byte count equal to the JS string length leaves a multibyte document incomplete.
  await shortWrite(body, body.length, () => A.retrySubtitles(f.record));
  const cold = f.cold();
  assert.equal(cold.subtitleState, 'failed'); assert.equal(cold.state, 'complete');
  verify(f, 'Swedish', 'swe', 'Original');
  assert.equal(O.document(cold.subtitles[1]), srt('Other track'));
  assert.equal(D.subtitleReservations.size, 0);
  A.downloads = [cold]; await A.retrySubtitles(cold);
  assert.deepEqual(f.reads.map(r => r[2]), [8, 9, 8]);
  assert.equal(f.cold().subtitleState, 'ready'); verify(f, 'English', 'eng', text);
});
test('incomplete ASS replacement cannot retire a legacy sidecar even if the prefix parses', async () => {
  const f = setup();
  const body = '[Script Info]\n[Events]\nFormat: Start, End, Text\nDialogue: 0:00:00.00,0:00:02.00,字幕 🌊\n';
  const target = f.old.path.replace(/srt$/, 'ass');
  f.client.playbackInfo = async () => ({ MediaSources: [
    { Id: 'chosen', MediaStreams: [stream(8, 'zho', '中文', 'ass')] }
  ] });
  f.client.subtitle = async () => body;
  await shortWrite(body, Buffer.byteLength(body) - 1, () => A.retrySubtitles(f.record));
  assert.equal(f.cold().subtitleState, 'failed'); verify(f, 'Swedish', 'swe', 'Original');
  assert.ok(!fs.existsSync(target) && !fs.existsSync(target + '.tmp'));
  await A.retrySubtitles(f.record);
  assert.equal(f.cold().subtitleState, 'ready');
  assert.equal(O.document(f.cold().subtitles[0]), body); assert.ok(!fs.existsSync(f.old.path));
});
test('zero-byte first write cannot publish an empty subtitle or remove the completed video', async () => {
  const f = setup({partial: true, language: 'swe', title: 'Swedish'});
  const track = f.record.subtitles[1]; track.state = 'pending';
  await shortWrite(srt('Other track'), 0, () => O.fetch(f.record, f.client, () => true,
    () => A.local.saveDownloads(A.downloads), h.context));
  const cold = f.cold();
  assert.equal(cold.state, 'complete'); assert.equal(cold.subtitleState, 'failed');
  assert.equal(cold.subtitles[1].state, 'failed');
  assert.ok(!fs.existsSync(track.path) && !fs.existsSync(track.path + '.tmp'));
  verify(f, 'Swedish', 'swe', 'Original');
});
// Restart from actual on-disk cuts of a successful refresh, without giving its catch block a chance to roll back.
for (const stage of ['published', 'backed up', 'committed']) test('cold same-path replacement after ' + stage, async () => {
  const f = setup(), io = h.platform.get('@ohos.file.fs'), {renameSync, unlinkSync} = io;
  const dir = A.local.directory, backup = f.old.path + '.previous';
  let image;
  const capture = () => {
    if (!image) image = fs.readdirSync(dir).filter(n => fs.statSync(path.join(dir, n)).isFile())
      .map(n => [n, fs.readFileSync(path.join(dir, n))]);
  };
  try {
    io.renameSync = (from, to) => {
      renameSync(from, to);
      if ((stage === 'backed up' && to === backup) || (stage === 'published' && to === f.old.path)) capture();
    };
    io.unlinkSync = file => {
      if (stage === 'committed' && file === backup) capture();
      unlinkSync(file);
    };
    await A.retrySubtitles(f.record);
  } finally { Object.assign(io, {renameSync, unlinkSync}); }
  assert.ok(image);
  for (const file of [f.old.path, backup, f.old.path + '.tmp']) fs.rmSync(file, {force:true});
  for (const [name, bytes] of image) fs.writeFileSync(path.join(dir, name), bytes);
  h.activate('other');
  assert.ok(fs.existsSync(backup));
  h.activate();
  const committed = stage === 'committed';
  assert.equal(O.document(A.downloads[0].subtitles[0]), f.doc(committed ? 'New line' : 'Original'));
  verify(f, committed ? 'English' : 'Swedish', committed ? 'eng' : 'swe', committed ? 'New line' : 'Original');
  assert.equal(f.cold().subtitleRollback, undefined);
  assert.equal(f.reads.length, 1);
});
test('a failed recovery rename cannot serve the new bytes under the old label', async () => {
  const f = setup(), io = h.platform.get('@ohos.file.fs'), {renameSync} = io;
  const backup = f.old.path + '.previous';
  fs.renameSync(f.old.path, backup);
  fs.writeFileSync(f.old.path, f.doc('Uncommitted'));
  f.record.subtitleRollback = 8;
  A.local.saveDownloads([f.record]);
  try {
    io.renameSync = (from, to) => { if (from === backup) throw Error('busy'); renameSync(from, to); };
    h.activate();
    assert.equal(A.downloads[0].state, 'complete');
    assert.equal(A.downloads[0].subtitleState, 'failed');
    assert.equal(A.downloads[0].subtitles[0].state, 'failed');
    assert.equal(f.cold().subtitleRollback, 8);
    assert.ok(fs.existsSync(backup));
  } finally { io.renameSync = renameSync; }
  h.activate();
  verify(f, 'Swedish', 'swe', 'Original');
});
for (const failure of ['network', 'body', 'write', 'backup', 'publish', 'index']) test('preserve original bytes and labels on ' + failure + ' failure', async () => {
  const f = setup();
  const io = h.platform.get('@ohos.file.fs'), open = io.openSync, rename = io.renameSync;
  const save = A.local.saveDownloads.bind(A.local);
  if (failure === 'network') f.client.subtitle = async () => { throw Error('offline'); };
  if (failure === 'body') f.client.subtitle = async () => 'bad subtitle';
  if (failure === 'write') io.openSync = (name, ...args) => {
    if (name === f.old.path + '.tmp') throw Error('write failed');
    return open(name, ...args);
  };
  io.renameSync = (from, to) => {
    if ((failure === 'backup' && from === f.old.path) || (failure === 'publish' && from === f.old.path + '.tmp')) throw Error('rename failed');
    return rename(from, to);
  };
  if (failure === 'index') A.local.saveDownloads = rows => {
    if (rows[0].subtitles[0].language === 'eng') throw Error('index failed');
    save(rows);
  };
  try {
    if (failure === 'index') await assert.rejects(A.retrySubtitles(f.record), /index failed/);
    else await A.retrySubtitles(f.record);
  } finally { io.openSync = open; io.renameSync = rename; A.local.saveDownloads = save; }
  assert.equal(f.record.subtitles[0], f.old);
  assert.equal(f.cold().subtitleState, 'failed'); verify(f, 'Swedish', 'swe', 'Original');
});
for (const available of [12582911, 12582912]) test('changed track requires free bytes ' + available, async () => {
  const f = setup(), api = h.platform.get('@ohos.file.statvfs'), free = api.getFreeSize;
  api.getFreeSize = async () => available;
  try {
    if (available < 12582912) {
      await assert.rejects(A.retrySubtitles(f.record)); assert.equal(f.reads.length, 0);
      verify(f, 'Swedish', 'swe', 'Original');
    } else {
      await A.retrySubtitles(f.record); verify(f, 'English', 'eng', 'New line');
    }
  } finally { api.getFreeSize = free; }
});
for (const [phase, before, after, expected] of [
  ['metadata', [false, false], [true, true], [false, false]],
  ['space', [true, false], [true, true], [true, false]],
  ['space', [true, true], [false, false], [false, false]]
]) test('subtitle retry bounds network at ' + phase + ' from ' + before, async () => {
  const f = setup(), entered = h.deferred(), release = h.deferred();
  const metadata = f.client.playbackInfo, space = D.check, read = f.client.subtitle;
  const wait = async () => { entered.resolve(); await release.promise; };
  const update = ([mobile, roaming]) => A.experience.update(s => { s.downloadMobile = mobile; s.downloadRoaming = roaming; });
  const policies = [];
  if (phase === 'metadata') f.client.playbackInfo = async id => { await wait(); return metadata(id); };
  else D.check = async (...args) => { await space.apply(D, args); await wait(); };
  f.client.subtitle = async (...args) => {
    const policy = args[3].policy;
    policies.push([policy.mobile, policy.roaming]);
    return read(...args);
  };
  try {
    update(before);
    const first = A.retrySubtitles(f.record);
    await Promise.race([entered.promise, first.then(() => { throw Error('did not reach ' + phase); })]);
    update(after);
    const duplicate = A.retrySubtitles(f.record);
    release.resolve();
    await Promise.all([first, duplicate]);
    assert.deepEqual(policies, [expected]);
    assert.deepEqual(f.cold().network, { mobile: expected[0], roaming: expected[1] });
    verify(f, 'English', 'eng', 'New line');
  } finally { release.resolve(); D.check = space; }
});
test('two views share one subtitle retry through publication while a sibling source stays available', async () => {
  const f = setup(), entered = h.deferred(), release = h.deferred();
  const fileId = 'b'.repeat(32);
  const sibling = { ...f.record, fileId, mediaSourceId: 'another', subtitles: [],
    path: path.join(A.local.directory, 'download-' + fileId + '.mp4') };
  fs.writeFileSync(sibling.path, 'second');
  A.downloads.push(sibling); A.local.saveDownloads(A.downloads);
  const metadata = f.client.playbackInfo, download = f.client.subtitle;
  let calls = 0;
  f.client.playbackInfo = async id => { ++calls; return metadata(id); };
  f.client.subtitle = async (id, source, index) => {
    if (source === 'chosen') { entered.resolve(); await release.promise; }
    return download(id, source, index);
  };
  const first = A.retrySubtitles(f.record), second = A.retrySubtitles(f.record);
  await entered.promise;
  const third = A.retrySubtitles(f.record);
  try {
    await A.retrySubtitles(sibling);
    assert.equal(sibling.subtitleState, 'ready');
    assert.equal(D.subtitleReservations.get(f.record)?.length, 1);
  } finally { release.resolve(); await Promise.all([first, second, third]); }
  assert.equal(calls, 2);
  assert.deepEqual(f.reads, [['movie', 'another', 8], ['movie', 'chosen', 8]]);
  assert.equal(D.subtitleReservations.size, 0); verify(f, 'English', 'eng', 'New line');
});
test('concurrent metadata failures release the retry for a later attempt', async () => {
  const f = setup(), metadata = f.client.playbackInfo;
  let calls = 0;
  f.client.playbackInfo = async () => { ++calls; throw Error('failed metadata'); };
  const results = await Promise.allSettled([A.retrySubtitles(f.record), A.retrySubtitles(f.record)]);
  assert.equal(calls, 1);
  for (const result of results) {
    assert.equal(result.status, 'rejected'); assert.equal(result.reason.message, 'failed metadata');
  }
  f.client.playbackInfo = metadata;
  await A.retrySubtitles(f.record); verify(f, 'English', 'eng', 'New line');
});
test('subtitle retry waits for the initial sidecar operation before querying the server', async () => {
  const f = setup(), release = h.deferred(), metadata = f.client.playbackInfo;
  let calls = 0;
  f.client.playbackInfo = async id => { ++calls; return metadata(id); };
  const previous = A.mutation('subtitles:' + f.record.path, () => release.promise);
  const retry = A.retrySubtitles(f.record);
  await new Promise(setImmediate);
  const early = calls;
  release.resolve(); await previous; await retry;
  assert.equal(early, 0); assert.equal(calls, 1); verify(f, 'English', 'eng', 'New line');
});
for (const phase of ['offline', 'space', 'missing', 'source']) test('subtitle preparation stops on ' + phase, async () => {
  const f = setup(), entered = h.deferred(), reply = h.deferred();
  const read = f.client.playbackInfo, api = h.platform.get('@ohos.file.statvfs'), free = api.getFreeSize;
  const hold = async value => { entered.resolve(); await reply.promise; return value; };
  if (phase === 'space') api.getFreeSize = async () => hold(1024 ** 4);
  else f.client.playbackInfo = async id => hold(await read(id));
  try {
    const prior = f.cold(), run = A.retrySubtitles(f.record);
    await entered.promise;
    if (phase === 'missing') f.record.state = 'missing';
    else if (phase === 'source') f.record.mediaSourceId = 'another';
    else A.experience.update(s => { s.offline = true; });
    reply.resolve();
    await assert.rejects(run, ['missing', 'source'].includes(phase) ? /offline_subtitle_failed/ : /offline_mode_enabled/);
    assert.deepEqual(f.cold(), prior); assert.equal(D.subtitleReservations.size, 0);
    assert.equal(f.reads.length, 0); verify(f, 'Swedish', 'swe', 'Original');
  } finally { reply.resolve(); api.getFreeSize = free; }
});
test('automatic cache with confirmed disconnection avoids subtitle metadata requests', async () => {
  const f = setup(), network = NetworkPolicy.networkAvailable;
  let calls = 0;
  try {
    NetworkPolicy.networkAvailable = () => false;
    f.client.playbackInfo = async () => { ++calls; return { MediaSources: [] }; };
    await assert.rejects(A.retrySubtitles(f.record), /network_failed/);
    assert.equal(calls, 0); verify(f, 'Swedish', 'swe', 'Original');
  } finally { NetworkPolicy.networkAvailable = network; }
});
for (const mode of ['remove', 'switch']) test('late subtitle ignored after ' + mode, async () => {
  const f = setup(), entered = h.deferred(), reply = h.deferred();
  f.client.subtitle = async () => { entered.resolve(); return reply.promise; };
  const run = A.retrySubtitles(f.record); await entered.promise;
  verify(f, 'Swedish', 'swe', 'Original');
  if (mode === 'remove') await A.removeDownload(f.record);
  else h.activate('other');
  reply.resolve(srt('late')); await run;
  assert.equal(A.local.downloads().length, 0);
  if (mode === 'remove') assert.equal(fs.existsSync(f.old.path), false);
  else verify(f, 'Swedish', 'swe', 'Original');
});
function partialCache() {
  const f = setup({title: 'Swedish', language: 'swe', partial: true});
  f.pending = f.record.subtitles[1];
  f.fragment = f.pending.path + '.fetch';
  fs.writeFileSync(f.fragment, 'partial');
  delete f.client.playbackInfo;
  return f;
}
const current = stream(8, 'swe', 'Swedish');
const chosen = MediaStreams => ({Id: 'chosen', MediaStreams});
const playback = (...sources) => h.queue.push(h.response({MediaSources: sources}));
for (const [label, tracks] of [
  ['remaining text', [current]], ['empty', []], ['only video', [{Index: 0, Type: 'Video'}]],
  ['bitmap replacement', [current, stream(9, 'deu', 'Other', 'pgssub')]]
]) test('confirmed removal with ' + label + ' preserves local text and retires the failed track', async () => {
  const f = partialCache();
  playback({Id: 'other', MediaStreams: [stream(9, 'deu', 'Other')]}, chosen(tracks));
  await A.retrySubtitles(f.record);
  const saved = f.cold();
  assert.equal(saved.subtitleState, 'ready'); assert.deepEqual(Array.from(saved.subtitles, s => s.index), [8]);
  assert.equal(f.reads.length, 0); verify(f, 'Swedish', 'swe', 'Original');
  assert.equal(fs.existsSync(f.fragment), false);
  assert.equal(A.downloadPlayback(f.record).subtitles.length, 1);
});
for (const [label, sources] of [
  ['missing', [chosen()]], ['null', [chosen(null)]], ['duplicate versions', [chosen([]), chosen([current])]],
  ['wrong version', [{Id: 'other', MediaStreams: []}]], ['invalid index', [chosen([stream(-1, 'swe', 'Bad')])]]
]) test('uncertain stream list keeps the prior retry state, ' + label, async () => {
  const f = partialCache();
  playback(...sources);
  await assert.rejects(A.retrySubtitles(f.record), label === 'wrong version' ? /no_media_source/ : /api_response_invalid/);
  assert.equal(f.reads.length, 0); assert.equal(f.cold().subtitleState, 'failed');
  assert.equal(f.cold().subtitles[1].state, 'failed'); assert.equal(fs.readFileSync(f.fragment, 'utf8'), 'partial');
  verify(f, 'Swedish', 'swe', 'Original');
});
test('withdrawn pending label does not hide a new failure and the next retry downloads only the new track', async () => {
  const f = partialCache(), fetch = f.client.subtitle;
  f.pending.state = 'pending'; f.record.subtitleState = 'pending'; A.local.saveDownloads(A.downloads);
  const source = chosen([current, stream(11, 'deu', 'Other')]);
  f.client.subtitle = async () => { throw Error('network failed'); };
  playback(source); await A.retrySubtitles(f.record);
  assert.equal(f.cold().subtitleState, 'failed');
  assert.deepEqual(Array.from(f.cold().subtitles, s => [s.index, s.state]), [[8, 'ready'], [11, 'failed']]);
  assert.equal(fs.existsSync(f.fragment), false);
  f.client.subtitle = fetch; playback(source); await A.retrySubtitles(f.record);
  assert.deepEqual(f.reads, [['movie', 'chosen', 11]]); assert.equal(f.cold().subtitleState, 'ready');
  verify(f, 'Swedish', 'swe', 'Original');
});
for (const next of ['cold', 'remove', 'retry video', 'return']) test('withdrawn subtitle with busy files followed by ' + next, async () => {
  const f = partialCache(), io = h.platform.get('@ohos.file.fs'), {unlinkSync} = io;
  const other = path.join(A.local.directory, 'movie2.subtitle-9.srt.fetch');
  fs.writeFileSync(other, 'other');
  try {
    io.unlinkSync = p => { if (p === f.fragment) throw Error('busy'); unlinkSync(p); };
    playback(chosen([current]));
    await A.retrySubtitles(f.record);
    assert.equal(f.cold().subtitleState, 'ready');
    assert.equal(f.cold().subtitles.length, 1);
    assert.ok(fs.existsSync(f.fragment));
  } finally { io.unlinkSync = unlinkSync; }
  if (next === 'cold') {
    h.activate('other');
    assert.ok(fs.existsSync(f.fragment));
    h.activate();
    verify(f, 'Swedish', 'swe', 'Original');
  } else if (next === 'remove') {
    await A.removeDownload(f.record);
    assert.equal(f.cold(), undefined);
  } else if (next === 'retry video') {
    f.record.state = 'failed';
    A.local.saveDownloads([f.record]);
    f.client.detail = async () => ({...f.record.item, CanDownload:true});
    playback(chosen([]));
    const api = h.platform.get('@ohos.request'), download = api.downloadFile;
    api.downloadFile = async () => ({on() {}, async delete() { return true; }});
    try { await A.retryDownload(f.record); } finally { api.downloadFile = download; }
    assert.notEqual(f.cold().path, f.record.path);
  } else {
    playback(chosen([current, stream(9, 'deu', 'Other')]));
    await A.retrySubtitles(f.record);
    h.activate();
    assert.equal(O.document(f.cold().subtitles.find(s => s.index === 9)), srt('Other track'));
  }
  assert.equal(fs.existsSync(f.fragment), false);
  assert.equal(fs.readFileSync(other, 'utf8'), 'other');
});
test('malformed cleanup indices do not discard media, active subtitles or unrelated files', async () => {
  const f = partialCache();
  f.record.subtitleCleanup = [8, 9, -1, '../movie', null];
  f.record.subtitleRollback = '8';
  A.local.saveDownloads([f.record]);
  h.activate();
  verify(f, 'Swedish', 'swe', 'Original');
  assert.equal(A.local.recovered, false);
  assert.equal(f.cold().subtitleCleanup, undefined);
  assert.equal(f.cold().subtitleRollback, undefined);
  assert.equal(fs.readFileSync(f.fragment, 'utf8'), 'partial');
});
test('a busy obsolete format is removed on restart without retiring the published format', async () => {
  const f = setup(), io = h.platform.get('@ohos.file.fs'), {unlinkSync} = io;
  f.client.playbackInfo = async () => ({ MediaSources: [chosen([stream(8, 'eng', 'English', 'vtt')])] });
  f.client.subtitle = async () => vtt('English line');
  try {
    io.unlinkSync = file => { if (file === f.old.path) throw Error('busy'); unlinkSync(file); };
    await A.retrySubtitles(f.record);
  } finally { io.unlinkSync = unlinkSync; }
  assert.ok(fs.existsSync(f.old.path));
  h.activate();
  const track = f.cold().subtitles[0];
  assert.equal(track.format, 'vtt');
  assert.equal(track.language, 'eng');
  assert.equal(O.document(track), vtt('English line'));
  assert.equal(fs.existsSync(f.old.path), false);
});
test('a failed rollback checkpoint never moves the previous file', async () => {
  const f = setup(), save = A.local.saveDownloads.bind(A.local);
  let rejected = 0;
  A.local.saveDownloads = rows => {
    if (rows[0].subtitleRollback === 8) { rejected++; throw Error('storage'); }
    save(rows);
  };
  try { await A.retrySubtitles(f.record); } finally { A.local.saveDownloads = save; }
  assert.equal(rejected, 1);
  assert.equal(f.cold().subtitleState, 'failed');
  verify(f, 'Swedish', 'swe', 'Original');
});
test('failed retirement commit restores metadata and leaves the fragment until successful retry', async () => {
  const f = partialCache(), save = A.local.saveDownloads.bind(A.local), original = f.record.subtitles;
  A.local.saveDownloads = rows => {
    if (rows[0].subtitles.length === 1) throw Error('save failed');
    save(rows);
  };
  playback(chosen([current]));
  try { await assert.rejects(A.retrySubtitles(f.record), /save failed/); }
  finally { A.local.saveDownloads = save; }
  assert.equal(f.record.subtitles, original); assert.equal(f.record.subtitleState, 'failed');
  assert.equal(f.cold().subtitles.length, 2); assert.equal(fs.existsSync(f.fragment), true);
  playback(chosen([current])); await A.retrySubtitles(f.record);
  assert.equal(f.cold().subtitleState, 'ready'); assert.equal(fs.existsSync(f.fragment), false);
  verify(f, 'Swedish', 'swe', 'Original');
});
test('switch while fetching replacement leaves withdrawn entries with the previous account', async () => {
  const f = partialCache(), entered = h.deferred(), reply = h.deferred();
  playback(chosen([current, stream(11, 'deu', 'Other')]));
  f.client.subtitle = async () => { entered.resolve(); return reply.promise; };
  const running = A.retrySubtitles(f.record); await entered.promise;
  h.activate('other'); reply.resolve(srt('late')); await running;
  assert.equal(A.local.downloads().length, 0); assert.equal(f.cold().subtitleState, 'failed');
  assert.equal(f.cold().subtitles[1].index, 9); assert.equal(fs.existsSync(f.fragment), true);
  verify(f, 'Swedish', 'swe', 'Original');
});
for (const confirmed of [true, false]) test('retry button after reloading, removal confirmed=' + confirmed, async () => {
  const f = partialCache();
  playback(chosen(confirmed ? [current] : undefined));
  const render = () => forms.render('Downloads', {appService: A, appLock: AppLock, detailData, records: A.downloads, category: 'complete',
    visible: true, locked: false, categoryChosen: true, strings: {text: key => key, errorText: e => e.message}});
  const ui = render(); ui.view.client = A.client; ui.view.onPageShow();
  try { await forms.button(ui, 'retry_subtitles').attrs.onClick[0](); }
  finally { ui.view.onPageHide(); }
  A.downloads = [f.cold()];
  assert.equal(Boolean(forms.button(render(), 'retry_subtitles')), !confirmed);
  assert.equal(f.reads.length, 0); verify(f, 'Swedish', 'swe', 'Original');
});
let finished = 0;
process.on('beforeExit', () => { if (finished !== tests.length) process.exitCode = 1; });
(async () => {
  for (const [name, run] of tests) { await run(); ++finished; console.log('PASS ' + name); }
  console.log(finished + ' offline track refresh checks passed. SDK and network fixtures with isolated files.');
})().catch(error => { console.error(error); process.exitCode = 1; });
