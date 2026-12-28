const f = require('./download-contract-fixture.cjs');
const { assert, fs, path, h, A, D, strings, observe, backend, item, record } = f;
const { AppFailure } = h.load('utils/Failures.ts');
const tests = [], test = (name, action) => tests.push({ name, action });
const M = 1048576;
for (const entry of ['check', 'optional']) for (const delta of [-1, 0, 1]) test(`space ${entry} margin ${delta}`, async check => {
  f.env().free = 8388608 + delta;
  const r = await observe(entry === 'check' ? D.check(h.directory, record(), []) : D.checkOptional(h.directory, 0, []));
  check(() => { assert.equal(!!r.error, delta < 0); assert.deepEqual(f.env().spaceCalls, [h.directory]); });
});
for (const entry of ['check', 'optional']) for (const axis of ['video', 'pending', 'claim', 'combined']) for (const delta of [-1, 0, 1]) test(`space ${entry} ${axis} ${delta}`, async check => {
  const active = record({ expectedSize: 100, subtitleState: 'pending', subtitles: [{ path: path.join(h.directory, 'pending.srt'), state: 'pending' }] });
  fs.writeFileSync(active.path, Buffer.alloc(40)); fs.writeFileSync(active.subtitles[0].path, Buffer.alloc(10));
  if (axis !== 'video' && axis !== 'combined') active.state = 'complete';
  if (axis !== 'pending' && axis !== 'combined') active.subtitleState = 'ready';
  const release = axis === 'claim' || axis === 'combined' ? D.reserveSubtitles(active, 2) : () => {};
  const reserved = axis === 'video' ? 60 : axis === 'pending' ? 4194294 : axis === 'claim' ? 8388608 : 8388668;
  f.env().free = 8388608 + reserved + delta;
  try {
    const r = await observe(entry === 'check' ? D.check(h.directory, record(), [active]) : D.checkOptional(h.directory, 0, [active]));
    check(() => assert.equal(!!r.error, delta < 0));
  } finally { release(); }
});
for (const subtitleOnly of [false, true]) for (const delta of [-1, 0, 1]) test(`space new subtitleOnly=${subtitleOnly} ${delta}`, async check => {
  const r = record({ expectedSize: 71, subtitles: [{ path: path.join(h.directory, 'absent.srt'), state: 'ready' }] });
  f.env().free = 12582912 + (subtitleOnly ? 0 : 71) + delta;
  const result = await observe(D.check(h.directory, r, [], subtitleOnly));
  check(() => assert.equal(!!result.error, delta < 0));
});
test('space ready files and excess received bytes do not reserve again', async check => {
  const r = record({ expectedSize: 3, subtitleState: 'pending', subtitles: [{ path: path.join(h.directory, 'ready.srt'), state: 'ready' }] });
  fs.writeFileSync(r.path, 'oversized'); fs.writeFileSync(r.subtitles[0].path, Buffer.alloc(4194305)); f.env().free = 8388608;
  const optional = await observe(D.checkOptional(h.directory, 0, [r]));
  const ready = await observe(D.check(h.directory, r, [], true));
  check(() => { assert.equal(optional.error, undefined); assert.equal(ready.error, undefined); });
});
test('space claims use max per record and sum between records with idempotent release', async check => {
  const a = record({ state: 'complete' }), b = record({ state: 'complete' });
  const first = D.reserveSubtitles(a, 1), second = D.reserveSubtitles(a, 2), duplicate = D.reserveSubtitles(a, 1), other = D.reserveSubtitles(b, 1);
  try {
    f.env().free = 20971520; const initial = await observe(D.checkOptional(h.directory, 0, [a, b]));
    first(); first(); second(); f.env().free = 16777216; const reduced = await observe(D.checkOptional(h.directory, 0, [a, b]));
    duplicate(); other(); f.env().free = 8388608; const released = await observe(D.checkOptional(h.directory, 0, [a, b]));
    check(() => { assert.equal(initial.error, undefined); assert.equal(reduced.error, undefined); assert.equal(released.error, undefined); });
  } finally { first(); second(); duplicate(); other(); }
});
// Fixed budgets, not values read from the implementation: exercise each entry independently.
for (const entry of ['check', 'optional']) for (const delta of [-1, 0, 1]) {
  test(`space multiple videos ${entry} ${delta}`, async check => {
    const a = record({ expectedSize: 100, path: path.join(h.directory, 'a.mp4') });
    const b = record({ expectedSize: 200, path: path.join(h.directory, 'b.mp4') });
    fs.writeFileSync(a.path, Buffer.alloc(40)); fs.writeFileSync(b.path, Buffer.alloc(150));
    f.env().free = 8388718 + delta; // 8MiB + (100-40) + (200-150).
    const r = await observe(entry === 'check' ? D.check(h.directory, record(), [a, b]) : D.checkOptional(h.directory, 0, [a, b]));
    check(() => { assert.equal(!!r.error, delta < 0); if (r.error) assert.equal(r.error.message.startsWith(entry === 'check' ? 'download_space_insufficient:' : 'download_space_check_failed'), true); });
  });
  test(`space multiple claims ${entry} ${delta}`, async check => {
    const r = record({ state: 'complete' }), first = D.reserveSubtitles(r, 1), maximum = D.reserveSubtitles(r, 2), duplicate = D.reserveSubtitles(r, 1);
    try {
      f.env().free = 16777216 + delta; // 8MiB + max(4MiB, 8MiB, 4MiB).
      const result = await observe(entry === 'check' ? D.check(h.directory, record(), [r]) : D.checkOptional(h.directory, 0, [r]));
      check(() => assert.equal(!!result.error, delta < 0));
    } finally { first(); maximum(); duplicate(); }
  });
}
for (const entry of ['check', 'optional']) for (const [phase, required] of [
  ['initial', 20971520], ['release-first', 20971520], ['release-max', 16777216], ['release-other-first', 16777216], ['released', 8388608]
]) for (const delta of [-1, 0, 1]) test(`space composite ${entry} ${phase} ${delta}`, async check => {
  const a = record({ state: 'complete' }), b = record({ state: 'complete' });
  const first = D.reserveSubtitles(a, 1), maximum = D.reserveSubtitles(a, 2), duplicate = D.reserveSubtitles(a, 1), other = D.reserveSubtitles(b, 1);
  try {
    if (['release-first', 'release-max', 'released'].includes(phase)) { first(); first(); }
    if (['release-max', 'released'].includes(phase)) maximum();
    if (phase === 'release-other-first') other();
    if (phase === 'released') { duplicate(); other(); }
    f.env().free = required + delta;
    const r = await observe(entry === 'check' ? D.check(h.directory, record(), [a, b]) : D.checkOptional(h.directory, 0, [a, b]));
    check(() => { assert.equal(!!r.error, delta < 0); assert.deepEqual(f.env().spaceCalls, [h.directory]); });
  } finally { first(); maximum(); duplicate(); other(); }
});
for (const free of [-1, NaN, Infinity, 8388608.5, Number.MAX_SAFE_INTEGER + 1]) for (const entry of ['check', 'optional']) test(`space invalid free ${entry} ${free}`, async check => {
  f.env().free = free;
  const r = await observe(entry === 'check' ? D.check(h.directory, record(), []) : D.checkOptional(h.directory, 0, []));
  check(() => assert.equal(r.error?.message, 'download_space_check_failed'));
});
for (const bytes of [-1, .5, NaN, Infinity, Number.MAX_SAFE_INTEGER]) test(`space invalid optional bytes ${bytes}`, async check => {
  const r = await observe(D.checkOptional(h.directory, bytes, [])); check(() => assert.equal(r.error?.message, 'download_space_check_failed'));
});
test('space invalid new total retains insufficient identity', async check => {
  const result = await observe(D.check(h.directory, record({ expectedSize: NaN }), []));
  check(() => { assert.ok(result.error instanceof AppFailure); assert.equal(result.error.failureCode, 'download_space_insufficient'); });
});
test('space statvfs errors retain distinct entry identities', async check => {
  const error = Object.assign(Error('native statvfs unavailable'), { code: 123 });
  h.platform.get('@ohos.file.statvfs').getFreeSize = async () => { throw error; };
  const normal = await observe(D.check(h.directory, record(), [])), optional = await observe(D.checkOptional(h.directory, 0, []));
  check(() => { assert.equal(normal.error.message, 'download_space_check_failed'); assert.strictEqual(optional.error, error); });
});
test('space display keeps ceil floor and captured language through the real Downloads retry', async check => {
  const b = backend(false), r = record({ state: 'complete', mediaSourceId: 'source', subtitleState: 'failed' });
  A.downloads = [r]; b.local.saveDownloads([r]);
  b.client.playbackInfo = async () => ({ MediaSources: [{ Id: 'source', MediaStreams: [{ Type: 'Subtitle', Index: 1, Codec: 'srt' }] }] });
  let language = 'zh'; strings.initializeStrings({ getStringByNameSync: (key, ...args) => language + ':' + key + ':' + args.join(',') });
  f.env().free = 12582911;
  const { Downloads } = h.load('pages/Downloads.ets'), page = new Downloads(); page.client = b.client; page.visible = true; page.locked = false;
  await page.retrySubtitles(r);
  const direct = await observe(D.check(h.directory, record({ expectedSize: 1 }), []));
  // Separately force the required-MiB ceil at 8MiB+1, with available below one MiB.
  f.env().free = M - 1; const rounded = await observe(D.check(h.directory, record({ expectedSize: 1 }), []));
  language = 'en'; const captured = strings.errorText(rounded.error);
  strings.initializeStrings({ getStringByNameSync() { throw Error('resource unavailable'); } });
  check(() => {
    assert.equal(page.message, 'zh:download_space_insufficient:12,11'); assert.equal(page.busy, false);
    assert.equal(direct.error, undefined); assert.ok(rounded.error instanceof AppFailure);
    assert.equal(rounded.error.failureCode, 'download_space_insufficient'); assert.equal(rounded.error.category, 'storage');
    assert.deepEqual(rounded.error.params, [9, 0]); assert.equal(captured, 'zh:download_space_insufficient:9,0'); assert.equal(strings.errorText(rounded.error), captured);
  });
});
for (const agent of [false, true]) {
  const label = agent ? 'agent' : 'legacy';
  test(`space ${label} cold retry rechecks permission and exact version without reserving failed work`, async check => {
    const source = { Id: 'chosen', Name: 'HD', Container: 'mp4', Size: 100,
      MediaStreams: [{ Type: 'Subtitle', Index: 1, IsExternal: true, Codec: 'srt' }] };
    const b = backend(agent, { playbackInfo: () => ({ MediaSources: [source] }) });
    const before = A.experience.snapshot().sourcePreference;
    strings.initializeStrings({ getStringByNameSync: (key, ...args) => 'zh:' + key + ':' + args.join(',') });
    f.env().free = 8 * M;
    const first = await observe(A.download(item(), 'chosen')), duplicate = await observe(A.download(item(), 'chosen'));
    const rows = b.local.downloads(), row = rows[0];
    assert.equal(rows.length, 1); assert.equal(b.made.length, 0); assert.equal(A.tasks.size, 0);
    assert.equal(A.experience.snapshot().sourcePreference, before);
    assert.equal((await observe(D.checkOptional(b.local.directory, 0, A.downloads))).error, undefined);
    const client = h.activate(), restored = A.downloads[0];
    assert.equal(restored.state, 'failed');
    let allowed = false, sourcePresent = false, reads = 0;
    client.detail = async () => item('movie', { CanDownload: allowed });
    client.playbackInfo = async () => {
      reads++;
      return { MediaSources: [{ Id: 'other', Container: 'mp4' }, ...(sourcePresent ? [{ ...source, MediaStreams: [] }] : [])] };
    };
    client.stream = b.client.stream;
    const denied = await observe(A.retryDownload(restored)); assert.equal(reads, 0);
    allowed = true;
    const missing = await observe(A.retryDownload(restored)); sourcePresent = true;
    const low = await observe(A.retryDownload(restored)), repeated = A.local.downloads();
    assert.equal(b.made.length, 0); assert.strictEqual(A.downloads[0], restored);
    f.env().free += 100;
    const result = await observe(A.retryDownload(restored)), admitted = A.local.downloads();
    check(() => {
      assert.equal(first.error.message, 'zh:download_space_insufficient:13,8');
      assert.equal(duplicate.error.message, 'download_exists');
      assert.equal(row.state, 'failed'); assert.equal(row.failure, 'download_space_insufficient');
      assert.equal(row.mediaSourceId, 'chosen'); assert.equal(row.sourceName, 'HD');
      assert.equal(row.expectedSize, 100); assert.equal(row.taskId, undefined); assert.equal(row.agentId, undefined);
      assert.equal(row.subtitles, undefined); assert.equal(row.subtitleState, undefined); assert.equal(fs.existsSync(row.path), false);
      assert.equal(denied.error.message, 'download_not_allowed'); assert.equal(missing.error.message, 'no_download_source');
      assert.equal(low.error.message, 'zh:download_space_insufficient:9,8');
      assert.equal(repeated.length, 1); assert.equal(repeated[0].path, row.path);
      assert.equal(repeated[0].failure, 'download_space_insufficient');
      assert.equal(result.error, undefined); assert.equal(b.made.length, 1); assert.equal(admitted.length, 1);
      assert.equal(admitted[0].mediaSourceId, 'chosen'); assert.equal(admitted[0].state, 'downloading');
      assert.notEqual(admitted[0].path, row.path); assert.equal(admitted[0].failure, undefined);
    });
  });
}
for (const change of ['account', 'offline', 'write']) test('space no stale failed row after ' + change, async check => {
  const b = backend(false);
  const gate = h.deferred(), entered = h.deferred();
  h.platform.get('@ohos.file.statvfs').getFreeSize = () => { entered.resolve(); return gate.promise; };
  const pending = observe(A.download(item())); await entered.promise;
  if (change === 'account') h.activate('other');
  if (change === 'offline') A.experience.update(s => { s.offline = true; });
  if (change === 'write') b.local.saveDownloads = () => { throw Error('cache_write_failed'); };
  gate.resolve(0);
  const { error } = await pending;
  check(() => {
    assert.equal(error.message, { account: 'login_required', offline: 'offline_mode', write: 'cache_write_failed' }[change]);
    assert.equal(b.made.length, 0); assert.equal(A.downloads.length, 0);
    assert.equal(b.local.downloads().length, 0); assert.equal(A.local.downloads().length, 0);
  });
});
for (const agent of [false, true]) for (const delta of [-1, 0, 1]) test(`space video production ${agent ? 'agent' : 'legacy'} ${delta}`, async check => {
  const b = backend(agent); f.env().free = 8388708 + delta;
  const r = await observe(A.download(item()));
  check(() => { assert.equal(!!r.error, delta < 0); assert.equal(b.made.length, delta < 0 ? 0 : 1); assert.equal(A.downloads.length, 1);
    assert.equal(A.downloads[0].state, delta < 0 ? 'failed' : 'downloading'); });
});
for (const delta of [-1, 0, 1]) test(`space BIF production ${delta}`, async check => {
  backend(false); let work = 0, admitted;
  // The resource repository invokes its callback; the real AppService admission closure and DownloadSpace execute.
  A.trickplays = { load(client, local, id, offline, owned, admit) { admitted = observe(admit(async () => { work++; })); return { result: Promise.resolve(undefined), cancel() {} }; } };
  f.env().free = 25165824 + delta; A.trickplay('movie', false, () => true); const result = await admitted;
  check(() => { assert.equal(work, delta < 0 ? 0 : 1); assert.equal(!!result.error, delta < 0); assert.deepEqual(f.env().spaceCalls, [A.local.directory]); });
});
for (const delta of [-1, 0, 1]) test(`space BIF actual cache ${delta}`, async check => {
  require('./poster-platform.cjs').install(h);
  const b = backend(false), { TrickplayRepository } = h.load('service/TrickplayRepository.ets');
  const { bif } = require('./bif-fixture.cjs'); let transfers = 0;
  b.client.trickplay = () => ({ result: Promise.resolve(bif()), cancel() {} });
  const transfer = b.client.trickplay; b.client.trickplay = (...args) => { transfers++; return transfer(...args); };
  A.trickplays = new TrickplayRepository(); f.env().free = 25165824 + delta;
  const result = await A.trickplay('movie', false, () => true).result;
  check(() => { assert.ok(result); assert.equal(transfers, 1); assert.equal(fs.existsSync(path.join(b.local.directory, 'trickplay-v1/movie.bif')), delta >= 0); assert.deepEqual(f.env().spaceCalls, [b.local.directory]); });
});
test('space retry reserves overlapping replacement and releases after failure', async check => {
  const b = backend(false), r = record({ state: 'complete', mediaSourceId: 'source', subtitleState: 'ready', subtitles: [{ index: 8, title: 'old', language: '', state: 'ready', path: path.join(b.local.directory, 'movie.subtitle-8.srt') }] });
  fs.writeFileSync(r.path, 'video'); fs.writeFileSync(r.subtitles[0].path, '1\n00:00:01,000 --> 00:00:02,000\nold\n');
  A.downloads = [r]; b.local.saveDownloads([r]);
  b.client.playbackInfo = async () => ({ MediaSources: [{ Id: 'source', MediaStreams: [{ Type: 'Subtitle', Index: 8, Codec: 'ass' }] }] });
  const gate = h.deferred(); b.client.subtitle = () => gate.promise;
  const pending = observe(A.retrySubtitles(r)); await f.settle();
  f.env().free = 12582911; const during = await observe(D.checkOptional(b.local.directory, 0, A.downloads));
  const oldPath = r.subtitles[0].path; gate.reject(Error('network_failed')); await pending;
  f.env().free = 8388608; const after = await observe(D.checkOptional(b.local.directory, 0, A.downloads));
  check(() => { assert.equal(during.error?.message, 'download_space_check_failed'); assert.equal(after.error, undefined); assert.equal(oldPath.endsWith('.srt'), true); assert.equal(fs.existsSync(oldPath), true); });
});
if (require.main === module) f.run(tests, 'download space boundary').catch(error => { console.error(error); process.exitCode = 1; });
module.exports = tests;
