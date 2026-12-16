// Actual SDK Detail lifecycle -> production query/ownership -> isolated real LocalStore.
// Only the interval clock and Harmony request transport are fixtures; no event is emitted.
const f = require('./download-contract-fixture.cjs');
const { assert, fs, A, h, backend, record, settle } = f;
const ui = require('./brand-forms.test.cjs');
const tests = [], test = (name, action) => tests.push({ name, action });
const info = (state, bytes = 50) => ({ progress: { state, processed: bytes, sizes: [100] }, faults: 32 });
let views = [];
function clock() {
  let id = 0;
  const jobs = new Map(), periods = [];
  return { jobs, periods,
    setInterval(callback, period) { const key = id++; jobs.set(key, callback); periods.push(period); return key; },
    clearInterval(key) { jobs.delete(key); },
    async tick() { for (const callback of [...jobs.values()]) callback(); await settle(); }
  };
}
function page(hooks = {}, seed = {}, props = {}) {
  let queries = 0;
  const b = backend(true, { show: id => { queries++; return hooks.show ? hooks.show(id) : info(48); } });
  Object.assign(f.api.agent.State, { WAITING: 16, PAUSED: 48 });
  const r = record({ agentId: '1', mediaSourceId: 'source', progress: .05, ...seed });
  fs.writeFileSync(r.path, 'partial'); A.downloads = [r]; b.local.saveDownloads(A.downloads);
  const timer = clock(), form = ui.render('Detail', {
    appService: A, records: A.downloads, item: r.item, loaded: false,
    downloadSources: [{ Id: 'source', Name: 'HD', Container: 'mp4' }], sourceId: 'source', intervals: timer, ...props
  });
  views.push(form.view);
  return { ...b, r, timer, form, p: form.view, queries: () => queries };
}
for (const [state, activity, label] of [[16, 'waiting', 'download_waiting'], [48, 'paused', 'download_paused'], [32, undefined, 'download_progress'], [33, undefined, 'download_progress']]) {
  test('visible detail queries native state ' + state + ' when no event arrives', async check => {
    const b = page({ show: () => info(state, 75) }, { activity: 'paused' });
    b.p.onPageShow(); await b.timer.tick();
    const saved = b.local.downloads()[0];
    check(() => { assert.deepEqual(b.timer.periods, [1000]); assert.equal(b.queries(), 1); assert.equal(b.r.activity, activity); assert.equal(saved.activity, activity); assert.equal(saved.progress, .75); assert.equal(b.p.downloadState, label); });
  });
}
test('terminal query clears activity and releases detail timer', async check => {
  const b = page({ show: () => info(64, 100) }, { activity: 'paused' }); b.p.onPageShow(); await b.timer.tick();
  check(() => { assert.equal(b.r.state, 'complete'); assert.equal(b.r.activity, undefined); assert.equal(b.p.downloadState, 'download_complete'); assert.equal(b.timer.jobs.size, 0); assert.equal(b.p.downloadTimer, -1); });
});
for (const state of ['queued', 'complete', 'failed', 'aborted']) test('detail has no refresh timer for ' + state, async check => {
  const b = page({}, { state }); b.p.onPageShow(); await b.timer.tick();
  check(() => { assert.equal(b.timer.jobs.size, 0); assert.equal(b.queries(), 0); });
});
test('another item downloading does not start a detail query timer', async check => {
  const b = page({}, {}, { item: { Id: 'other', Type: 'Movie', Name: 'Other' } }); b.p.onPageShow(); await b.timer.tick();
  check(() => { assert.equal(b.timer.jobs.size, 0); assert.equal(b.queries(), 0); });
});
test('new active record notification starts refresh only after page show', async check => {
  const b = page(); A.downloads = []; b.p.updateDownload(); const before = b.timer.jobs.size;
  b.p.onPageShow(); A.downloads = [b.r]; A.notifyDownloads(); await b.timer.tick();
  check(() => { assert.equal(before, 0); assert.deepEqual(b.timer.periods, [1000]); assert.equal(b.queries(), 1); assert.equal(b.p.downloadState, 'download_paused'); });
});
for (const exit of ['onPageHide', 'aboutToDisappear']) test(exit + ' releases the timer and rejects a queued callback', async check => {
  const b = page(); b.p.onPageShow(); const callback = [...b.timer.jobs.values()][0]; b.p[exit](); callback(); await settle();
  check(() => { assert.equal(b.timer.jobs.size, 0); assert.equal(b.queries(), 0); assert.equal(A.downloadListener, undefined); });
});
test('hide/show retains one timer and cannot revive the old queued callback', async check => {
  const b = page(); b.p.onPageShow(); const old = [...b.timer.jobs.values()][0]; b.p.onPageHide(); b.p.onPageShow(); b.p.onPageShow(); old(); await settle(); const before = b.queries(); await b.timer.tick(); const activeTimers = b.timer.jobs.size;
  check(() => { assert.equal(before, 0); assert.equal(activeTimers, 1); assert.deepEqual(b.timer.periods, [1000, 1000]); assert.equal(b.queries(), 1); });
});
for (const [name, change] of [
  ['PIN', b => { b.p.locked = true; }],
  ['denied permit', b => { b.form.AppLock.permit = () => false; }],
  ['account replacement', () => { A.client = {}; }]
]) test('detail refresh cannot query after ' + name, async check => {
  const b = page(); b.p.onPageShow(); change(b); await b.timer.tick(); check(() => assert.equal(b.queries(), 0));
});
test('overlapping detail ticks keep the existing service query exclusion', async check => {
  const gate = h.deferred(), b = page({ show: () => gate.promise }); b.p.onPageShow(); await b.timer.tick(); await b.timer.tick(); const before = b.queries(); gate.resolve(info(48)); await settle();
  check(() => { assert.equal(before, 1); assert.equal(b.queries(), 1); assert.equal(b.p.downloadState, 'download_paused'); assert.equal(A.polling, false); });
});
test('inflight account replacement cannot save old query into either account', async check => {
  const gate = h.deferred(), b = page({ show: () => gate.promise }); b.p.onPageShow(); await b.timer.tick(); const writes = b.saves.length; A.client = {}; gate.resolve(info(48)); await settle();
  check(() => { assert.equal(b.r.activity, undefined); assert.equal(b.saves.length, writes); assert.equal(b.local.downloads()[0].activity, undefined); });
});
test('hidden detail does not receive a late shared record update and restores on show', async check => {
  const gate = h.deferred(), b = page({ show: () => gate.promise }); b.p.onPageShow(); await b.timer.tick(); b.p.onPageHide(); const caption = b.p.downloadState; gate.resolve(info(48)); await settle(); const hiddenCaption = b.p.downloadState; b.p.onPageShow(); const activeTimers = b.timer.jobs.size;
  check(() => { assert.equal(hiddenCaption, caption); assert.equal(b.local.downloads()[0].activity, 'paused'); assert.equal(b.p.downloadState, 'download_paused'); assert.equal(activeTimers, 1); });
});
test('record removal notification releases detail refresh without a native query', async check => {
  const b = page(); b.p.onPageShow(); A.downloads = []; A.notifyDownloads(); await b.timer.tick();
  check(() => { assert.equal(b.timer.jobs.size, 0); assert.equal(b.queries(), 0); assert.equal(b.p.downloadState, ''); });
});
const wrapped = tests.map(({ name, action }) => ({ name, action: async check => {
  views = [];
  try { await action(check); } finally { for (const view of views) view.onPageHide(); }
} }));
f.run(wrapped, 'detail download refresh').catch(error => { console.error(error); process.exitCode = 1; });
