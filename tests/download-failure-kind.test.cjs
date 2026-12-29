// Independent Android categories and local SDK contracts, actual services/files and SDK UI builders.
const f = require('./download-contract-fixture.cjs');
const { assert, fs, h, A, P, backend, record, settle } = f;
const spec = require('./fixtures/download-failure-android.json');
const { DownloadFailureAdapter: adapter } = h.load('service/DownloadFailureAdapter.ets');
const { validDownloadFailureKind } = h.load('utils/DownloadFailure.ts');
const { validDownloads } = h.load('utils/Cache.ts');
const ui = require('./brand-forms.test.cjs');
const tests = [], test = (name, action) => tests.push({ name, action });
function exportsFixture() {
  Object.assign(f.api, spec.legacyExportFixture);
  f.api.agent = { ...f.api.agent, Faults: { ...spec.agentExports } };
}
const info = (faults = 32, state = 65) => ({ progress: { state, processed: 0, sizes: [100] }, faults, reason: 'untrusted reason: insufficient space' });
async function binding(hooks = {}) {
  const b = backend(true, hooks), r = record(); exportsFixture(); A.downloads = [r]; let active = true;
  const owned = () => active && A.client === b.client && A.local === b.local && A.downloads.includes(r);
  const save = () => b.local.saveDownloads([r]);
  await P.create(h.context, r, 'https://example.invalid/synthetic-video', owned, save);
  return { ...b, r, save, owned, loseOwner() { active = false; } };
}
const preparation = [
  'network_failed', 'no_download_source', 'download_not_allowed', 'api_response_invalid', 'api_numeric_range',
  'download_create_failed', 'download_exists', 'permission_denied', 'login_required', 'account_switching',
  'download_network_restricted', 'download_space_check_failed', 'cancel_download_failed', 'no_media_source'
];
for (const [locale, failure, expected] of [
  ['base', 'no_download_source', '没有可下载的媒体源'],
  ['sv_SE', 'network_failed', 'Nätverksanslutningen misslyckades. Försök igen senare.'],
  ['base', 'cache_write_failed', '下载失败：无法访问存储或文件，请检查存储后重试。']
]) test('saved preparation failure renders in ' + locale + ' for ' + failure, check => {
  const b = backend(false), r = record({ ...uiRecord(undefined, { failure }), path: b.local.directory + '/movie.mp4' });
  b.local.saveDownloads([r]);
  const cold = b.local.downloads()[0];
  const resources = require('../entry/src/main/resources/' + locale + '/element/string.json').string;
  const strings = { text: key => resources.find(value => value.name === key)?.value ?? key };
  const d = ui.render('Downloads', { visible: true, category: 'failed', records: [cold], strings });
  const p = ui.render('Detail', { item: cold.item, downloadSources: cold.item.MediaSources, records: [cold], loaded: true, strings });
  p.view.updateDownload();
  const index = ui.render('Index', { signedIn: true, ready: true, mode: 'downloads', downloads: [cold], strings });
  check(() => {
    for (const page of [d, index]) {
      const labels = ui.flat(page.roots).filter(n => n.type === 'Text').map(n => n.args[0]);
      assert.ok(labels.includes(expected), failure); assert.ok(!labels.includes(failure));
    }
    assert.equal(p.view.downloadState, expected);
    assert.equal(b.local.downloads()[0].failure, failure);
  });
});
test('only known unformatted preparation keys resolve and native causes retain priority', check => {
  const { downloadFailureMessage } = h.load('utils/DownloadFailureText.ets');
  const seen = [];
  check(() => {
    f.strings.initializeStrings({ getStringByNameSync(name) { seen.push(name); return 'localized ' + name; } });
    try {
      for (const key of preparation) assert.equal(downloadFailureMessage(undefined, key), 'localized ' + key);
      assert.equal(downloadFailureMessage(undefined, 'download_space_insufficient'), 'localized download_failure_space');
      assert.equal(downloadFailureMessage('server', 'cache_write_failed'), 'localized download_failure_server');
      for (const opaque of [undefined, '', 'Old failure', 'download_progress', 'delete_media', ' network_failed', 'NETWORK_FAILED']) {
        assert.equal(downloadFailureMessage(undefined, opaque), undefined);
      }
      assert.deepEqual(seen, [...preparation, 'download_failure_space', 'download_failure_server']);
    } finally { f.strings.initializeStrings(h.context.resourceManager); }
  });
});
for (const [value, expected] of spec.legacyCases) test('legacy declared code ' + value + ' becomes ' + expected, check => {
  exportsFixture(); const actual = adapter.legacy(value); check(() => assert.equal(actual, expected));
});
for (const [value, expected] of spec.agentCases) test('agent fault ' + value + ' becomes ' + expected, check => {
  exportsFixture(); const actual = adapter.persistent(value); check(() => assert.equal(actual, expected));
});
test('missing and invalid platform values fail closed without parsing reason text', check => {
  exportsFixture(); const invalid = [undefined, null, NaN, Infinity, -Infinity, '32', {}, false];
  const values = invalid.flatMap(v => [adapter.persistent(v), adapter.legacy(v)]);
  delete f.api.agent.Faults; values.push(adapter.persistent(32));
  delete f.api.ERROR_INSUFFICIENT_SPACE; values.push(adapter.legacy(undefined));
  check(() => assert.ok(values.every(v => v === 'unknown')));
});
test('stable cause boundary accepts only four named string values', check => {
  const actual = spec.kinds.map(validDownloadFailureKind);
  const invalid = [undefined, null, 0, 32, 64, 'network', 'SERVER', ' server ', {}, ['server']].map(validDownloadFailureKind);
  check(() => { assert.deepEqual(actual, [true, true, true, true]); assert.ok(invalid.every(v => !v)); });
});
for (const kind of spec.kinds) test('real cached download roundtrip preserves ' + kind, check => {
  const b = backend(true), r = record({ state: 'failed', failure: 'old localized failure 65', failureKind: kind });
  b.local.saveDownloads([r]); const raw = fs.readFileSync(b.local.directory + '/downloads.json', 'utf8');
  const cold = new f.LocalStore(h.context, b.client.session).downloads()[0];
  check(() => { assert.equal(cold.failureKind, kind); assert.equal(cold.failure, r.failure); assert.equal(fs.readFileSync(b.local.directory + '/downloads.json', 'utf8'), raw); });
});
test('legacy cached failure reads byte-identically without adding a cause', check => {
  const b = backend(true), r = record({ state: 'failed', failure: '旧的失败提示（65）' }); b.local.saveDownloads([r]);
  const path = b.local.directory + '/downloads.json', raw = fs.readFileSync(path, 'utf8'), cold = new f.LocalStore(h.context, b.client.session).downloads()[0];
  check(() => { assert.equal(cold.failure, '旧的失败提示（65）'); assert.equal(cold.failureKind, undefined); assert.equal(fs.readFileSync(path, 'utf8'), raw); });
});
test('invalid cached machine cause is rejected and recovery preserves the owned video', check => {
  const b = backend(true), r = record({ state: 'failed', failureKind: 64 }); fs.writeFileSync(r.path, 'owned-video');
  const valid = validDownloads([r], b.local.directory); b.local.saveDownloads([r]); const read = b.local.downloads();
  const backups = fs.readdirSync(b.local.directory).filter(n => n.startsWith('downloads.json.corrupt-'));
  check(() => { assert.equal(valid, false); assert.deepEqual(read, []); assert.equal(backups.length, 1); assert.equal(fs.readFileSync(r.path, 'utf8'), 'owned-video'); });
});
for (const faults of [32, 64, 255]) for (const entry of ['poll', 'restore']) test(entry + ' uses detailed fault ' + faults + ' rather than terminal state', async check => {
  const b = await binding({ show: async () => info(faults) }); await P[entry](...(entry === 'restore' ? [h.context, b.r, b.owned, b.save] : [b.r, b.owned, b.save]));
  const expected = faults === 32 ? 'server' : faults === 64 ? 'storage' : 'unknown', durable = b.local.downloads()[0];
  check(() => { assert.equal(b.r.state, 'failed'); assert.equal(b.r.failureKind, expected); assert.equal(durable.failureKind, expected); assert.equal(durable.failure, 'download_failure_reason:65'); assert.ok(!JSON.stringify(durable).includes('untrusted reason')); });
});
test('failed event saves generic failure before one optional detailed lookup', async check => {
  const gate = h.deferred(), b = await binding({ show: () => gate.promise });
  await b.emit(b.made[0], 'failed', 0, 65); const initial = b.local.downloads()[0], saves = b.saves.length;
  gate.resolve(info(32)); await settle(); const final = b.local.downloads()[0];
  check(() => { assert.equal(initial.state, 'failed'); assert.equal(initial.failureKind, 'unknown'); assert.equal(saves, 2); assert.equal(final.failureKind, 'server'); assert.equal(final.failure, initial.failure); assert.equal(b.saves.length, 3); assert.equal(P.failureReads.size, 0); });
});
test('optional native query failure retains the durable unknown cause', async check => {
  f.expectFailure('agent-show'); const b = await binding({ show: async () => { throw Error('query unavailable'); } });
  await b.emit(b.made[0], 'failed', 0, 65);
  check(() => { assert.equal(b.r.state, 'failed'); assert.equal(b.r.failureKind, 'unknown'); assert.equal(b.local.downloads()[0].failureKind, 'unknown'); assert.equal(b.saves.length, 2); assert.equal(P.failureReads.size, 0); });
});
for (const state of [32, 49, 64, 80]) test('optional result state ' + state + ' cannot change the recorded transfer state', async check => {
  const b = await binding({ show: async () => info(32, state) }); await b.emit(b.made[0], 'failed', 0, 65);
  check(() => { assert.equal(b.r.state, 'failed'); assert.equal(b.r.failureKind, 'unknown'); assert.equal(b.saves.length, 2); });
});
for (const [name, change] of [
  ['owner lost', b => b.loseOwner()], ['account replaced', () => h.activate('new-account')],
  ['record replaced', b => { A.downloads = [{ ...b.r }]; }], ['agent ID replaced', b => { b.r.agentId = '2'; }]
]) test('late cause cannot publish after ' + name, async check => {
  const gate = h.deferred(), b = await binding({ show: () => gate.promise }); await b.emit(b.made[0], 'failed', 0, 65);
  change(b); gate.resolve(info(32)); await settle();
  check(() => { assert.equal(b.r.failureKind, 'unknown'); assert.equal(b.saves.length, 2); assert.equal(P.failureReads.size, 0); });
});
test('explicit task removal invalidates an optional read before owner removal finishes', async check => {
  const gate = h.deferred(), b = await binding({ show: () => gate.promise }); await b.emit(b.made[0], 'failed', 0, 65);
  await P.remove(b.r); gate.resolve(info(32)); await settle();
  check(() => { assert.deepEqual(b.removed, ['1']); assert.equal(b.r.failureKind, 'unknown'); assert.equal(b.saves.length, 2); assert.equal(P.failureReads.size, 0); });
});
for (const laterFault of [64, 255]) test('newer poll cause ' + laterFault + ' wins over an older pending event lookup', async check => {
  const gate = h.deferred(); let queries = 0;
  const b = await binding({ show: () => ++queries === 1 ? gate.promise : Promise.resolve(info(laterFault)) });
  await b.emit(b.made[0], 'failed', 0, 65); await P.poll(b.r, b.owned, b.save); const latest = b.local.downloads()[0];
  gate.resolve(info(32)); await settle();
  check(() => { assert.equal(queries, 2); assert.equal(latest.failureKind, laterFault === 64 ? 'storage' : 'unknown'); assert.equal(b.r.failureKind, latest.failureKind); assert.equal(b.saves.length, 3); assert.equal(P.failureReads.size, 0); });
});
test('optional detail write failure restores the old in-memory and durable cause', async check => {
  const gate = h.deferred(), b = await binding({ show: () => gate.promise }); await b.emit(b.made[0], 'failed', 0, 65);
  const rename = f.io.renameSync; f.io.renameSync = (src, dest) => { if (dest.endsWith('/downloads.json')) throw Error('optional detail rename failed'); return rename(src, dest); };
  try { gate.resolve(info(32)); await settle(); } finally { f.io.renameSync = rename; }
  check(() => { assert.equal(b.r.failureKind, 'unknown'); assert.equal(b.local.downloads()[0].failureKind, 'unknown'); assert.equal(b.saves.length, 2); assert.equal(P.failureReads.size, 0); });
});
test('optional query has its own finite deadline and ignores a late successful response', async check => {
  const gate = h.deferred(), b = await binding({ show: () => gate.promise }), timers = [];
  const nativeSet = global.setTimeout, nativeClear = global.clearTimeout;
  global.setTimeout = (fn, ms) => { timers.push({ fn, ms, cleared: false }); return timers.length; };
  global.clearTimeout = id => { if (timers[id - 1]) timers[id - 1].cleared = true; };
  let before, after;
  try {
    await b.emit(b.made[0], 'failed', 0, 65); assert.equal(timers.length, 1); assert.equal(timers[0].ms, spec.optionalReadBudgetMs);
    timers[0].fn(); await settle(); before = { kind: b.r.failureKind, pending: P.failureReads.size, saves: b.saves.length };
    gate.resolve(info(32)); await settle(); after = { kind: b.r.failureKind, pending: P.failureReads.size, saves: b.saves.length };
  } finally { gate.resolve(info(32)); await settle(); global.setTimeout = nativeSet; global.clearTimeout = nativeClear; }
  check(() => { assert.deepEqual(before, { kind: 'unknown', pending: 0, saves: 2 }); assert.deepEqual(after, before); assert.equal(timers[0].cleared, true); });
});
for (const viaPoll of [false, true]) test('legacy ' + (viaPoll ? 'poll' : 'event') + ' stores named cause without changing legacy text', async check => {
  const b = backend(false, { info: async () => ({ downloadId: 1, downloadedBytes: 0, downloadTotalBytes: 100, status: 9, failedReason: 7101 }) }); exportsFixture();
  await A.download(f.item(), 'source'); const r = A.downloads[0];
  if (viaPoll) await A.pollDownloads(); else await b.emit(b.made[0], 'fail', 7101);
  const durable = b.local.downloads()[0];
  check(() => { assert.equal(r.state, 'failed'); assert.equal(r.failureKind, 'space'); assert.equal(durable.failureKind, 'space'); assert.equal(durable.failure, 'download_failure_reason:7101'); });
});
test('a different retry validation failure clears the previous native cause before saving', async check => {
  const b = backend(true, { playbackInfo: async () => ({ MediaSources: [] }) });
  const r = record({ state: 'failed', mediaSourceId: 'source', failure: 'native failure', failureKind: 'storage' }); A.downloads = [r]; b.local.saveDownloads([r]);
  const outcome = await f.observe(A.retryDownload(r)), durable = b.local.downloads()[0];
  check(() => { assert.equal(outcome.error?.message, 'no_download_source'); assert.equal(r.failureKind, undefined); assert.equal(durable.failureKind, undefined); assert.equal(durable.failure, 'no_download_source'); assert.equal(b.made.length, 0); });
});
test('a different queued metadata failure clears stale cause before persistence', async check => {
  const b = backend(true, { detail: async () => { throw Error('network_failed'); } });
  const r = record({ state: 'queued', failure: 'old native failure', failureKind: 'storage' }); A.downloads = [r]; b.local.saveDownloads([r]);
  await A.pumpDownloads(); const durable = b.local.downloads()[0];
  check(() => { assert.equal(durable.state, 'failed'); assert.equal(durable.failureKind, undefined); assert.equal(durable.failure, 'network_failed'); assert.equal(b.made.length, 0); });
});
function uiRecord(kind, extra = {}) {
  return { id: 'movie', item: { Id: 'movie', Name: 'Movie', Type: 'Movie', CanDownload: true, MediaSources: [{ Id: 'source', Name: 'HD' }] }, mediaSourceId: 'source', sourceName: 'HD', state: 'failed', progress: 0, path: '/fixture/movie.mp4', failure: 'old localized failure65', ...(kind === undefined ? {} : { failureKind: kind }), ...extra };
}
for (const kind of spec.kinds) test('actual SDK Downloads and Detail show resource identity for ' + kind, check => {
  const r = uiRecord(kind), d = ui.render('Downloads', { visible: true, category: 'failed', records: [r] });
  const p = ui.render('Detail', { item: r.item, downloadSources: r.item.MediaSources, records: [r], loaded: true, busy: false }); p.view.updateDownload();
  const nodes = ui.flat(d.roots), key = spec.uiKeys[kind];
  check(() => { assert.ok(nodes.some(n => n.type === 'Text' && n.args[0] === key)); assert.ok(!nodes.some(n => n.type === 'Text' && n.args[0] === r.failure)); assert.equal(p.view.downloadState, key); assert.ok(ui.button(d, 'retry')); assert.ok(ui.button(d, 'remove_download')); });
});
test('actual SDK legacy failure and absent failure keep original text/resource fallback', check => {
  const old = uiRecord(undefined), d = ui.render('Downloads', { visible: true, category: 'failed', records: [old] });
  const blank = ui.render('Downloads', { visible: true, category: 'failed', records: [uiRecord(undefined, { failure: undefined })] });
  const p = ui.render('Detail', { item: old.item, downloadSources: old.item.MediaSources, records: [old], loaded: true }); p.view.updateDownload();
  check(() => { assert.ok(ui.flat(d.roots).some(n => n.type === 'Text' && n.args[0] === old.failure)); assert.ok(ui.flat(blank.roots).some(n => n.type === 'Text' && n.args[0] === 'app.string.download_interrupted')); assert.equal(p.view.downloadState, 'download_interrupted'); });
});
test('actual SDK retry and confirmed removal keep exact failed version identity', async check => {
  const r = uiRecord('server'), other = uiRecord('storage', { mediaSourceId: 'other', path: '/fixture/other.mp4' }), calls = [];
  const service = { client: { session: require('./feature-regression.test.cjs').session('a') }, downloads: [r, other], async retryDownload(value) { calls.push(['retry', value]); }, async removeDownload(value) { calls.push(['remove', value]); } };
  const d = ui.render('Downloads', { visible: true, locked: false, client: service.client, appService: service, category: 'failed', records: service.downloads });
  ui.button(d, 'retry').attrs.onClick[0](); await settle();
  ui.button(d, 'remove_download').attrs.onClick[0]();
  const dialog = d.events.filter(e => e[0] === 'customDialog').at(-1)?.[1];
  assert.ok(dialog, 'Product removal confirmation must exist'); assert.equal(calls.length, 1);
  await dialog.data.actions[1].action();
  check(() => { assert.deepEqual(calls.map(c => c[0]), ['retry', 'remove']); assert.ok(calls.every(c => c[1] === r)); assert.equal(d.view.busy, false); });
});
for (const state of ['complete', 'downloading', 'queued', 'interrupted', 'missing']) test('stale machine cause is not shown for ' + state, check => {
  const r = uiRecord('server', { state }), category = ['downloading', 'queued'].includes(state) ? 'active' : state === 'complete' ? 'complete' : 'failed';
  const d = ui.render('Downloads', { visible: true, category, records: [r] });
  const p = ui.render('Detail', { item: r.item, downloadSources: r.item.MediaSources, records: [r], loaded: true }); p.view.updateDownload();
  check(() => { assert.ok(!ui.flat(d.roots).some(n => n.type === 'Text' && n.args[0] === spec.uiKeys.server)); assert.notEqual(p.view.downloadState, spec.uiKeys.server); });
});
test('refined cause changes row identity even when progress and legacy text stay identical', check => {
  const r = uiRecord('unknown'), d = ui.render('Downloads', { visible: true, category: 'failed', records: [r] }), row = d.view.visibleRows()[0];
  const before = d.view.rowKey(row); r.failureKind = 'server'; const after = d.view.rowKey(row);
  check(() => { assert.notEqual(before, after); assert.equal(r.failure, 'old localized failure65'); });
});
for (const [width, height, scale] of [[320, 640, 1], [360, 740, 2], [760, 280, 1], [760, 280, 2]]) test(`actual SDK failure text wraps in scroll ${width}/${height}/${scale}`, check => {
  const r = uiRecord('server'), key = spec.uiKeys.server, long = 'A long localized cause '.repeat(30);
  const d = ui.render('Downloads', { visible: true, category: 'failed', records: [r], viewportWidth: width, viewportHeight: height, strings: { text: k => k === key ? long : k, errorText: e => e.message } }, scale);
  const nodes = ui.flat(d.roots), label = nodes.find(n => n.type === 'Text' && n.args[0] === long);
  check(() => { assert.ok(label); assert.equal(label.attrs.maxLines, undefined); assert.equal(label.attrs.width[0], '100%'); assert.ok(nodes.filter(n => ['Scroll', 'List'].includes(n.type)).some(n => ui.flat(n.children).includes(label))); });
});
if (require.main === module) f.run(tests, 'download failure cause').catch(error => { console.error(error); process.exitCode = 1; });
module.exports = tests;
