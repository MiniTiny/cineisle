// Real production services/files and actual SDK UI builders; only platform/remote calls are fixtures.
const f = require('./download-contract-fixture.cjs');
const { assert, fs, h, A, P, backend, record, settle } = f;
const spec = require('./fixtures/download-activity-android.json');
const { DownloadActivityAdapter: adapter } = h.load('service/DownloadActivityAdapter.ets');
const { validDownloadActivity } = h.load('utils/DownloadActivity.ts');
const { validDownloads } = h.load('utils/Cache.ts');
const ui = require('./brand-forms.test.cjs');
const tests = [], test = (name, action) => tests.push({ name, action });
function exportsFixture() {
  Object.assign(f.api, spec.legacyExports);
  f.api.agent = { ...f.api.agent, State: { ...f.api.agent?.State, ...spec.agentExports } };
}
const info = (state, processed = 50) => ({ progress: { state, processed, sizes: [100] }, faults: 32 });
async function binding(hooks = {}) {
  const b = backend(true, hooks); exportsFixture(); const r = record(); A.downloads = [r]; let active = true;
  const owned = () => active && A.client === b.client && A.local === b.local && A.downloads.includes(r);
  const save = () => b.local.saveDownloads(A.downloads);
  await P.create(h.context, r, 'https://example.invalid/owned-video', owned, save);
  return { ...b, r, owned, save, loseOwner() { active = false; } };
}
for (const [value, expected] of spec.agentCases) test('agent state ' + value + ' activity is ' + expected, check => {
  exportsFixture(); const actual = adapter.persistent(value); check(() => assert.equal(actual ?? null, expected));
});
for (const [value, expected] of spec.legacyCases) test('legacy session ' + value + ' activity is ' + expected, check => {
  exportsFixture(); const actual = adapter.legacy(value); check(() => assert.equal(actual ?? null, expected));
});
test('state mapping uses declared exports and keeps unknown values generic', check => {
  exportsFixture(); f.api.agent.State.WAITING = 716; f.api.agent.State.PAUSED = 748;
  const actual = [adapter.persistent(716), adapter.persistent(748), adapter.persistent(16), adapter.persistent(48)];
  const invalid = [undefined, null, NaN, Infinity, '48', {}, false].flatMap(v => [adapter.persistent(v), adapter.legacy(v)]);
  delete f.api.agent.State; invalid.push(adapter.persistent(48)); delete f.api.SESSION_PAUSED; invalid.push(adapter.legacy(undefined));
  check(() => { assert.deepEqual(actual, ['waiting', 'paused', undefined, undefined]); assert.ok(invalid.every(x => x === undefined)); });
});
for (const [version, expected] of [[12, false], [19, false], [20, true], [26, true]]) test('native wait event capability follows public API ' + version, async check => {
  const device = h.platform.get('@ohos.deviceInfo'), old = device.sdkApiVersion; let bound;
  try { device.sdkApiVersion = version; const b = await binding(); bound = Object.keys(b.made[0].handlers); } finally { device.sdkApiVersion = old; }
  check(() => { assert.equal(bound.includes('wait'), expected); assert.ok(bound.includes('pause')); assert.ok(bound.includes('resume')); });
});
test('unknown or malformed runtime API cannot enable the newer wait event', check => {
  const device = h.platform.get('@ohos.deviceInfo'), old = device.sdkApiVersion; const values = [];
  try { for (const version of [undefined, null, NaN, Infinity, '26', 20.5]) { device.sdkApiVersion = version; values.push(adapter.canObserveWaiting()); } } finally { device.sdkApiVersion = old; }
  check(() => assert.ok(values.every(v => v === false)));
});
test('native pause and resume notify durably within the unchanged progress throttle', async check => {
  const original = Date.now; let clock = 5000; let paused, resumed, final, writes;
  try {
    Date.now = () => clock; const b = await binding(); await b.emit(b.made[0], 'progress', 50, 32); const baseline = b.saves.length;
    await b.emit(b.made[0], 'pause', 50, 48); paused = { activity: b.local.downloads()[0].activity, saves: b.saves.length };
    await b.emit(b.made[0], 'resume', 50, 32); resumed = { activity: b.local.downloads()[0].activity, saves: b.saves.length };
    await b.emit(b.made[0], 'progress', 51, 32); writes = b.saves.length; clock = 6000; await b.emit(b.made[0], 'progress', 52, 32); final = { saves: b.saves.length, progress: b.local.downloads()[0].progress, baseline };
  } finally { Date.now = original; }
  check(() => { assert.deepEqual(paused, { activity: 'paused', saves: final.baseline + 1 }); assert.deepEqual(resumed, { activity: undefined, saves: final.baseline + 2 }); assert.equal(writes, resumed.saves); assert.equal(final.saves, resumed.saves + 1); assert.equal(final.progress, .52); });
});
test('native wait event retains current bytes and invalidates an older running query', async check => {
  const gate = h.deferred(), b = await binding({ show: () => gate.promise }); await b.emit(b.made[0], 'progress', 50, 32); const pending = P.poll(b.r, b.owned, b.save); await settle(); assert.equal(typeof b.made[0].handlers.wait, 'function'); b.made[0].handlers.wait(255); await settle(); const durable = b.local.downloads()[0], saves = b.saves.length;
  gate.resolve(info(32, 5)); await pending;
  check(() => { assert.equal(durable.activity, 'waiting'); assert.equal(durable.state, 'downloading'); assert.equal(durable.received, 50); assert.equal(b.r.activity, 'waiting'); assert.equal(b.r.progress, .5); assert.equal(b.saves.length, saves); });
});
test('duplicate native wait event is still a newer observation without another write', async check => {
  const gate = h.deferred(), b = await binding({ show: () => gate.promise }); b.made[0].handlers.wait(0); await settle(); const saves = b.saves.length, pending = P.poll(b.r, b.owned, b.save); await settle(); b.made[0].handlers.wait(1); gate.resolve(info(32, 5)); await pending;
  check(() => { assert.equal(b.r.activity, 'waiting'); assert.equal(b.saves.length, saves); });
});
test('legacy pause event is persisted and invalidates an older status query', async check => {
  const gate = h.deferred(), b = backend(false, { info: () => gate.promise }); exportsFixture(); await A.download(f.item(), 'source'); const pending = A.pollDownloads(); await settle(); b.made[0].handlers.pause(); await settle(); const durable = b.local.downloads()[0], saves = b.saves.length; b.made[0].handlers.pause(); gate.resolve({ downloadId: 1, downloadedBytes: 5, downloadTotalBytes: 100, status: 0 }); await pending;
  check(() => { assert.equal(durable.activity, 'paused'); assert.equal(durable.state, 'downloading'); assert.equal(A.downloads[0].activity, 'paused'); assert.equal(A.downloads[0].progress, 0); assert.equal(b.saves.length, saves); });
});
test('activity storage accepts exactly the two optional named values', check => {
  const accepted = spec.kinds.map(validDownloadActivity), rejected = [undefined, null, 16, 48, 'running', 'Paused', ' paused ', {}, ['paused']].map(validDownloadActivity);
  check(() => { assert.deepEqual(accepted, [true, true]); assert.ok(rejected.every(x => !x)); });
});
for (const activity of spec.kinds) test('real cache cold roundtrip preserves ' + activity + ' without rewriting', check => {
  const b = backend(true), r = record({ activity }); b.local.saveDownloads([r]); const path = b.local.directory + '/downloads.json', raw = fs.readFileSync(path, 'utf8');
  const cold = new f.LocalStore(h.context, b.client.session).downloads()[0];
  check(() => { assert.equal(cold.activity, activity); assert.equal(cold.state, 'downloading'); assert.equal(fs.readFileSync(path, 'utf8'), raw); });
});
test('legacy record without activity is read byte-identically with no new default', check => {
  const b = backend(true), r = record(); b.local.saveDownloads([r]); const path = b.local.directory + '/downloads.json', raw = fs.readFileSync(path, 'utf8'), cold = b.local.downloads()[0];
  check(() => { assert.equal(cold.activity, undefined); assert.equal(fs.readFileSync(path, 'utf8'), raw); assert.ok(!raw.includes('activity')); });
});
test('invalid cached numeric activity backs up the index and keeps the owned video', check => {
  const b = backend(true), r = record({ activity: 48 }); fs.writeFileSync(r.path, 'owned-video'); const valid = validDownloads([r], b.local.directory); b.local.saveDownloads([r]); const cold = b.local.downloads();
  check(() => { assert.equal(valid, false); assert.deepEqual(cold, []); assert.ok(fs.readdirSync(b.local.directory).some(n => n.startsWith('downloads.json.corrupt-'))); assert.equal(fs.readFileSync(r.path, 'utf8'), 'owned-video'); });
});
for (const [state, expected] of [[16, 'waiting'], [48, 'paused']]) for (const entry of ['poll', 'restore']) test(entry + ' preserves active task and ' + expected + ' identity', async check => {
  const b = await binding({ show: async () => info(state) });
  await P[entry](...(entry === 'restore' ? [h.context, b.r, b.owned, b.save] : [b.r, b.owned, b.save])); const durable = b.local.downloads()[0];
  check(() => { assert.equal(b.r.state, 'downloading'); assert.equal(durable.state, 'downloading'); assert.equal(durable.activity, expected); assert.equal(durable.progress, .5); assert.equal(b.made.length, 1); assert.deepEqual(b.removed, []); assert.equal(b.events.filter(x => x === 'start').length, 1); });
});
for (const state of [32, 33, 0, 255, 64, 65, 49, 80]) test('fresh state ' + state + ' clears old activity while retaining transfer mapping', async check => {
  const b = await binding({ show: async () => info(state, state === 64 ? 100 : 50) }); b.r.activity = 'paused'; if (state === 64) fs.writeFileSync(b.r.path, 'video'); await P.poll(b.r, b.owned, b.save);
  const expectedState = state === 64 ? 'complete' : [65, 49, 80].includes(state) ? 'failed' : 'downloading';
  check(() => { assert.equal(b.r.state, expectedState); assert.equal(b.r.activity, undefined); assert.equal(b.local.downloads()[0].activity, undefined); });
});
for (const [status, activity] of [[7201, 'waiting'], [7202, 'paused']]) test('legacy polling preserves active ' + activity + ' and stop ownership', async check => {
  const b = backend(false, { info: async () => ({ downloadId: 1, downloadedBytes: 50, downloadTotalBytes: 100, status }) }); exportsFixture(); await A.download(f.item(), 'source'); await A.pollDownloads(); const r = A.downloads[0];
  check(() => { assert.equal(r.state, 'downloading'); assert.equal(r.activity, activity); assert.equal(b.local.downloads()[0].activity, activity); assert.equal(b.made.length, 1); assert.deepEqual(b.removed, []); });
});
test('legacy live progress clears paused activity without adding a metadata write', async check => {
  const b = backend(false, { info: async () => ({ downloadId: 1, downloadedBytes: 50, downloadTotalBytes: 100, status: 7202 }) }); exportsFixture(); await A.download(f.item(), 'source'); await A.pollDownloads(); const before = b.saves.length; await b.emit(b.made[0], 'progress', 75);
  check(() => { assert.equal(A.downloads[0].activity, undefined); assert.equal(A.downloads[0].progress, .75); assert.equal(b.saves.length, before); });
});
for (const event of ['complete', 'fail']) test('legacy ' + event + ' clears activity before persistence', async check => {
  const b = backend(false, { info: async () => ({ downloadId: 1, downloadedBytes: 50, downloadTotalBytes: 100, status: 7202 }) }); exportsFixture(); await A.download(f.item(), 'source'); await A.pollDownloads(); await b.emit(b.made[0], event, 0);
  check(() => { assert.equal(A.downloads[0].activity, undefined); assert.equal(b.local.downloads()[0].activity, undefined); assert.equal(A.downloads[0].state, event === 'complete' ? 'complete' : 'failed'); });
});
for (const agent of [true, false]) test((agent ? 'agent' : 'legacy') + ' older query cannot overwrite a newer progress event', async check => {
  const gate = h.deferred(), b = backend(agent, agent ? { show: () => gate.promise } : { info: () => gate.promise }); exportsFixture(); await A.download(f.item(), 'source'); const r = A.downloads[0];
  const pending = agent ? P.poll(r, () => A.downloads.includes(r), () => b.local.saveDownloads(A.downloads)) : A.pollDownloads(); await settle(); await b.emit(b.made[0], 'progress', 75, 32); const durable = JSON.stringify(b.local.downloads()), saves = b.saves.length;
  gate.resolve(agent ? info(16, 5) : { downloadId: 1, downloadedBytes: 5, downloadTotalBytes: 100, status: 7202 }); await pending;
  check(() => { assert.equal(r.progress, .75); assert.equal(r.received, 75); assert.equal(r.activity, undefined); assert.equal(JSON.stringify(b.local.downloads()), durable); assert.equal(b.saves.length, saves); });
});
test('newer failed event cannot be revived by an older active status query', async check => {
  const gate = h.deferred(), b = await binding({ show: () => gate.promise }); const pending = P.poll(b.r, b.owned, b.save); await settle(); await b.emit(b.made[0], 'failed', 0, 65); const saves = b.saves.length;
  gate.resolve(info(16, 5)); await pending; await settle();
  check(() => { assert.equal(b.r.state, 'failed'); assert.equal(b.r.activity, undefined); assert.equal(b.r.failureKind, 'unknown'); assert.equal(b.saves.length, saves); });
});
test('newer requested status wins when two native queries return out of order', async check => {
  const gate = h.deferred(); let queries = 0; const b = await binding({ show: () => ++queries === 1 ? gate.promise : Promise.resolve(info(48)) });
  const old = P.poll(b.r, b.owned, b.save); await settle(); await P.poll(b.r, b.owned, b.save); const saves = b.saves.length; gate.resolve(info(16, 5)); await old;
  check(() => { assert.equal(b.r.activity, 'paused'); assert.equal(b.r.progress, .5); assert.equal(b.saves.length, saves); assert.equal(queries, 2); });
});
for (const [name, change] of [['owner lost', b => b.loseOwner()], ['account replaced', () => h.activate('other-account')], ['agent ID replaced', b => { b.r.agentId = '2'; }], ['record replaced', b => { A.downloads = [{ ...b.r }]; }]]) test('pending native activity cannot publish after ' + name, async check => {
  const gate = h.deferred(), b = await binding({ show: () => gate.promise }); const pending = P.poll(b.r, b.owned, b.save); await settle(); change(b); gate.resolve(info(48)); await pending;
  check(() => { assert.equal(b.r.activity, undefined); assert.equal(b.r.progress, 0); assert.equal(b.saves.length, 1); });
});
test('removal intent invalidates a native query before platform deletion finishes', async check => {
  const read = h.deferred(), removal = h.deferred(), b = await binding({ show: () => read.promise, remove: () => removal.promise }); const pending = P.poll(b.r, b.owned, b.save); await settle(); const removing = P.remove(b.r);
  read.resolve(info(48)); await pending; const snapshot = { activity: b.r.activity, saves: b.saves.length }; removal.resolve(); await removing;
  check(() => { assert.equal(snapshot.activity, undefined); assert.equal(snapshot.saves, 1); assert.deepEqual(b.removed, ['1']); });
});
test('old task event cannot publish under a replaced agent identity', async check => {
  const b = await binding(); b.r.agentId = '2'; await b.emit(b.made[0], 'progress', 75, 48);
  check(() => { assert.equal(b.r.progress, 0); assert.equal(b.r.activity, undefined); assert.equal(b.saves.length, 1); });
});
for (const agent of [true, false]) test((agent ? 'agent' : 'legacy') + ' replaced record rejects both old event and old query', async check => {
  const gate = h.deferred(), b = backend(agent, agent ? { show: () => gate.promise } : { info: () => gate.promise }); exportsFixture(); await A.download(f.item(), 'source'); const old = A.downloads[0], replacement = { ...old }, initialSaves = b.saves.length;
  const pending = agent ? P.poll(old, () => A.downloads.includes(old), () => b.local.saveDownloads(A.downloads)) : A.pollDownloads(); await settle(); A.downloads = [replacement]; await b.emit(b.made[0], 'progress', 75, 48); gate.resolve(agent ? info(48) : { downloadId: 1, downloadedBytes: 50, downloadTotalBytes: 100, status: 7202 }); await pending;
  check(() => { assert.equal(old.progress, 0); assert.equal(replacement.progress, 0); assert.equal(old.activity, undefined); assert.equal(replacement.activity, undefined); assert.equal(b.saves.length, initialSaves); });
});
test('legacy removal intent rejects the pending query before delete resolves', async check => {
  const read = h.deferred(), deletion = h.deferred(), b = backend(false, { info: () => read.promise }); exportsFixture(); await A.download(f.item(), 'source'); const r = A.downloads[0], saves = b.saves.length;
  b.made[0].delete = async () => { b.removed.push('1'); return deletion.promise; };
  const polling = A.pollDownloads(); await settle(); const removing = A.removeDownload(r); await settle(); read.resolve({ downloadId: 1, downloadedBytes: 50, downloadTotalBytes: 100, status: 7202 }); await polling;
  const beforeDelete = { activity: r.activity, progress: r.progress, saves: b.saves.length }; deletion.resolve(true); await removing;
  check(() => { assert.deepEqual(beforeDelete, { activity: undefined, progress: 0, saves }); assert.equal(A.downloads.length, 0); assert.deepEqual(b.removed, ['1']); });
});
for (const agent of [true, false]) test((agent ? 'agent' : 'legacy') + ' stale first query does not prevent another task from updating', async check => {
  const gate = h.deferred(); let queries = 0; const result = () => ++queries === 1 ? gate.promise : Promise.resolve(agent ? info(48) : { downloadId: 2, downloadedBytes: 50, downloadTotalBytes: 100, status: 7202 });
  const b = backend(agent, agent ? { show: result } : { info: result }); exportsFixture(); await A.download(f.item('first'), 'source'); await A.download(f.item('second'), 'source'); const pending = A.pollDownloads(); await settle(); await b.emit(b.made[0], 'progress', 75, 32);
  gate.resolve(agent ? info(16, 5) : { downloadId: 1, downloadedBytes: 5, downloadTotalBytes: 100, status: 7202 }); await pending;
  check(() => { assert.equal(A.downloads[0].progress, .75); assert.equal(A.downloads[0].activity, undefined); assert.equal(A.downloads[1].activity, 'paused'); assert.equal(queries, 2); });
});
test('native observation order is independent for different records', async check => {
  const first = h.deferred(), second = h.deferred(), b = backend(true, { show: id => id === '1' ? first.promise : second.promise }); exportsFixture(); await A.download(f.item('first'), 'source'); await A.download(f.item('second'), 'source'); const records = A.downloads.slice();
  const a = P.poll(records[0], () => A.downloads.includes(records[0]), () => b.local.saveDownloads(A.downloads)), z = P.poll(records[1], () => A.downloads.includes(records[1]), () => b.local.saveDownloads(A.downloads));
  second.resolve(info(48)); await z; first.resolve(info(16)); await a;
  check(() => { assert.deepEqual(records.map(r => r.activity), ['waiting', 'paused']); assert.ok(records.every(r => r.state === 'downloading')); });
});
test('restore still binds the live task when a newer poll supplied paused status', async check => {
  const gate = h.deferred(), rebound = {}; let queries = 0;
  const b = await binding({ show: () => ++queries === 1 ? gate.promise : Promise.resolve(info(48)), getTask: async () => ({ tid: '1', on: (name, fn) => { rebound[name] = fn; } }) });
  const restore = P.restore(h.context, b.r, b.owned, b.save); await settle(); await P.poll(b.r, b.owned, b.save); gate.resolve(info(16, 5)); await restore;
  assert.equal(typeof rebound.progress, 'function'); const before = { activity: b.r.activity, progress: b.r.progress }; rebound.progress({ state: 32, processed: 75, sizes: [100] }); await settle();
  check(() => { assert.deepEqual(before, { activity: 'paused', progress: .5 }); assert.equal(b.r.activity, undefined); assert.equal(b.r.progress, .75); });
});
for (const change of ['agent', 'terminal']) test('restore cannot bind a stale task after late getTask and ' + change + ' change', async check => {
  const gate = h.deferred(), rebound = {}; let queries = 0; const b = await binding({ show: async () => info(++queries === 1 ? 48 : 65), getTask: () => gate.promise });
  const restoring = P.restore(h.context, b.r, b.owned, b.save); await settle(); if (change === 'agent') b.r.agentId = '2'; else await P.poll(b.r, b.owned, b.save);
  gate.resolve({ tid: '1', on: (name, fn) => { rebound[name] = fn; } }); await restoring;
  check(() => { assert.deepEqual(Object.keys(rebound), []); assert.equal(b.r.state, change === 'terminal' ? 'failed' : 'downloading'); });
});
test('native query error identity remains unchanged', async check => {
  const error = Error('native query failed'); f.expectFailure('agent-show'); const b = await binding({ show: async () => { throw error; } }); const outcome = await f.observe(P.poll(b.r, b.owned, b.save));
  check(() => { assert.equal(outcome.error, error); assert.equal(b.r.activity, undefined); assert.equal(b.saves.length, 1); });
});
test('waiting and paused tasks retain all four active slots and queue the fifth', async check => {
  const b = backend(true, { show: async () => info(48) }); exportsFixture();
  for (let i = 0; i < 4; i++) await A.download(f.item('active-' + i), 'source');
  for (const r of A.downloads) await P.poll(r, () => A.downloads.includes(r), () => b.local.saveDownloads(A.downloads));
  await A.batchDownload([f.item('fifth')], 'source');
  check(() => { assert.equal(b.made.length, 4); assert.equal(A.downloads.filter(r => r.state === 'downloading' && r.activity === 'paused').length, 4); assert.equal(A.downloads.find(r => r.id === 'fifth').state, 'queued'); });
});
test('different retry validation failure clears activity before durable failure', async check => {
  const b = backend(true, { playbackInfo: async () => ({ MediaSources: [] }) }), r = record({ state: 'failed', mediaSourceId: 'source', activity: 'paused' }); A.downloads = [r]; b.local.saveDownloads([r]); const outcome = await f.observe(A.retryDownload(r));
  check(() => { assert.equal(outcome.error?.message, 'no_download_source'); assert.equal(b.local.downloads()[0].activity, undefined); assert.equal(b.local.downloads()[0].failure, 'no_download_source'); assert.equal(b.made.length, 0); });
});
function uiRecord(activity, extra = {}) {
  return { id: 'movie', item: { Id: 'movie', Name: 'Movie', Type: 'Movie', CanDownload: true, MediaSources: [{ Id: 'source', Name: 'HD' }] }, mediaSourceId: 'source', sourceName: 'HD', state: 'downloading', progress: .5, path: '/fixture/movie.mp4', ...(activity === undefined ? {} : { activity }), ...extra };
}
for (const activity of spec.kinds) test('actual SDK Downloads and Detail render ' + activity + ' with correct activity indicator', check => {
  const r = uiRecord(activity), d = ui.render('Downloads', { visible: true, category: 'active', records: [r] }), p = ui.render('Detail', { item: r.item, downloadSources: r.item.MediaSources, records: [r], loaded: true }); p.view.updateDownload(); const ns = ui.flat(d.roots);
  check(() => { assert.ok(ns.some(n => n.type === 'Text' && n.args[0] === spec.uiKeys[activity])); assert.equal(p.view.downloadState, spec.uiKeys[activity]); assert.equal(ns.filter(n => n.type === 'LoadingProgress').length, activity === 'waiting' ? 1 : 0); assert.equal(ns.filter(n => n.type === 'Progress').length, activity === 'paused' ? 1 : 0); assert.ok(ui.button(d, 'stop_download')); assert.equal(ui.button(d, 'retry'), undefined); });
});
for (const activity of spec.kinds) test('actual SDK ' + activity + ' stop confirmation keeps exact version identity', async check => {
  const r = uiRecord(activity), other = uiRecord(activity, { mediaSourceId: 'other', path: '/fixture/other.mp4' }), calls = [];
  const service = { client: { session: require('./feature-regression.test.cjs').session('a') }, downloads: [r, other], async removeDownload(value) { calls.push(value); } };
  const d = ui.render('Downloads', { visible: true, locked: false, client: service.client, appService: service, category: 'active', records: service.downloads }); ui.button(d, 'stop_download').attrs.onClick[0](); const dialog = d.events.filter(e => e[0] === 'customDialog').at(-1)?.[1]; assert.ok(dialog); assert.equal(calls.length, 0); await dialog.data.actions[1].action();
  check(() => { assert.equal(calls.length, 1); assert.equal(calls[0], r); assert.equal(d.view.busy, false); });
});
test('actual SDK old active record keeps progress text and determinate bar', check => {
  const r = uiRecord(undefined), d = ui.render('Downloads', { visible: true, category: 'active', records: [r] }), ns = ui.flat(d.roots);
  check(() => { assert.ok(ns.some(n => n.type === 'Text' && n.args[0] === 'download_progress')); assert.equal(ns.filter(n => n.type === 'LoadingProgress').length, 0); assert.equal(ns.find(n => n.type === 'Progress').args[0].value, 50); });
});
for (const state of ['queued', 'complete', 'failed', 'interrupted', 'missing']) test('old activity is ignored by UI for ' + state, check => {
  const r = uiRecord('paused', { state }), category = state === 'queued' ? 'active' : state === 'complete' ? 'complete' : 'failed', d = ui.render('Downloads', { visible: true, category, records: [r] }), p = ui.render('Detail', { item: r.item, downloadSources: r.item.MediaSources, records: [r], loaded: true }); p.view.updateDownload();
  check(() => { assert.ok(!ui.flat(d.roots).some(n => n.type === 'Text' && n.args[0] === 'download_paused')); assert.notEqual(p.view.downloadState, 'download_paused'); });
});
test('activity-only change renews the row identity', check => {
  const r = uiRecord('waiting'), d = ui.render('Downloads', { visible: true, category: 'active', records: [r] }), row = d.view.visibleRows()[0], before = d.view.rowKey(row); r.activity = 'paused';
  check(() => { assert.notEqual(d.view.rowKey(row), before); assert.equal(r.progress, .5); });
});
for (const [width, height, scale] of [[320, 640, 1], [360, 740, 2], [760, 280, 1], [760, 280, 2]]) for (const activity of spec.kinds) test(`actual SDK ${activity} wraps and keeps scroll at ${width}/${height}/${scale}`, check => {
  const r = uiRecord(activity), long = 'A long localized activity '.repeat(24), d = ui.render('Downloads', { visible: true, category: 'active', records: [r], viewportWidth: width, viewportHeight: height, strings: { text: k => k === spec.uiKeys[activity] ? long : k, errorText: e => e.message } }, scale), ns = ui.flat(d.roots), label = ns.find(n => n.type === 'Text' && n.args[0] === long);
  check(() => { assert.ok(label); assert.equal(label.attrs.maxLines, undefined); assert.equal(label.attrs.width[0], '100%'); assert.ok(ns.filter(n => ['List', 'Scroll'].includes(n.type)).some(n => ui.flat(n.children).includes(label))); assert.ok(ui.button(d, 'stop_download')); });
});
if (require.main === module) f.run(tests, 'download activity').catch(error => { console.error(error); process.exitCode = 1; });
module.exports = tests;
