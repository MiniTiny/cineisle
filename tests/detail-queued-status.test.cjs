// Real batch admission and queue pump, isolated LocalStore and actual SDK UI builder.
// Platform transport/remote metadata and the interval clock remain explicit fixtures.
const f = require('./download-contract-fixture.cjs');
const { assert, A, backend, item, record, strings, settle } = f;
const ui = require('./brand-forms.test.cjs');
const tests = [], test = (name, action) => tests.push({ name, action });
const flat = nodes => nodes.flatMap(n => [n, ...flat(n.children)]);
let views = [];
function clock() {
  let id = 0; const jobs = new Map(), periods = [];
  return { jobs, periods,
    setInterval(fn, period) { const key = id++; jobs.set(key, fn); periods.push(period); return key; },
    clearInterval(key) { jobs.delete(key); },
    async tick() { for (const fn of [...jobs.values()]) fn(); await settle(); }
  };
}
function detail(r, extra = {}) {
  const timer = clock(), form = ui.render('Detail', { appService: A, records: A.downloads,
    item: r.item, loaded: false, locked: false, busy: false, strings, intervals: timer,
    downloadSources: [{ Id: 'source', Name: 'HD', Container: 'mp4' }], ...extra });
  views.push(form.view); form.view.onPageShow();
  return { form, p: form.view, timer };
}
function renderTexts(form) {
  form.roots.length = 0; form.view.initialRender();
  return flat(form.roots).filter(n => n.type === 'Text').map(n => n.args[0]);
}
async function batch(agent) {
  let queries = 0;
  const episode = id => item(id, { Type: 'Episode', SeriesId: 'series', ParentIndexNumber: 1, IndexNumber: Number(id.slice(1)) + 1 });
  const b = backend(agent, { detail: episode, show: () => { queries++; return { progress: { state: 32, processed: 75, sizes: [100] } }; } });
  const errors = await A.batchDownload(Array.from({ length: 5 }, (_, i) => episode('e' + i)));
  const queued = A.downloads.find(r => r.id === 'e4');
  assert.ok(queued, 'Real queue pump must retain the fifth episode');
  return { ...b, queued, errors, queries: () => queries };
}
for (const agent of [true, false]) {
  const label = agent ? 'persistent' : 'legacy';
  test(label + ' batch fifth queued episode agrees between Detail and Downloads', async check => {
    const b = await batch(agent), d = detail(b.queued); await d.timer.tick();
    const caption = d.p.downloadState, texts = renderTexts(d.form);
    const list = ui.render('Downloads', { appService: A, records: A.downloads, category: 'active', locked: false, strings });
    const listTexts = renderTexts(list), saved = b.local.downloads().find(r => r.id === 'e4');
    check(() => {
      assert.deepEqual(b.errors, []); assert.equal(b.made.length, 4);
      assert.equal(A.downloads.filter(r => r.state === 'downloading').length, 4);
      assert.equal(b.queued.state, 'queued'); assert.equal(saved.state, 'queued');
      assert.equal(b.queued.agentId, undefined); assert.equal(d.p.downloadRecord(), b.queued);
      assert.equal(caption, strings.text('download_queued'));
      assert.ok(texts.includes(strings.text('download_queued')));
      assert.ok(!texts.includes(strings.text('download_interrupted')));
      assert.ok(listTexts.includes('app.string.download_queued'));
      assert.equal(d.timer.jobs.size, 0); assert.equal(b.queries(), 0);
    });
  });
  test(label + ' queued removal clears Detail and retains the four active transfers', async check => {
    const b = await batch(agent), d = detail(b.queued), active = A.downloads.filter(r => r.state === 'downloading');
    await A.removeDownload(b.queued); await d.timer.tick();
    check(() => {
      assert.equal(d.p.downloadState, ''); assert.equal(d.timer.jobs.size, 0);
      assert.deepEqual(A.downloads, active); assert.deepEqual(b.removed, []);
      assert.equal(b.made.length, 4); assert.equal(b.local.downloads().length, 4);
      assert.equal(b.queries(), 0);
    });
  });
  test(label + ' queued Detail follows real completion admission into active download', async check => {
    const b = await batch(agent), d = detail(b.queued), before = d.p.downloadState;
    await b.emit(b.made[0], agent ? 'completed' : 'complete', 100); await settle();
    const admitted = A.downloads.find(r => r.id === 'e4');
    const activeCaption = d.p.downloadState, timers = d.timer.jobs.size;
    check(() => {
      assert.equal(before, strings.text('download_queued'));
      assert.notEqual(admitted, b.queued); assert.equal(admitted.state, 'downloading');
      assert.equal(d.p.downloadRecord(), admitted); assert.equal(b.made.length, 5);
      assert.equal(A.downloads.filter(r => r.state === 'downloading').length, 4);
      assert.equal(activeCaption, strings.text('download_progress', '0'));
      assert.equal(timers, 1); assert.deepEqual(d.timer.periods, [1000]);
      assert.equal(b.queries(), 0);
    });
  });
}
test('queued caption ignores stale platform activity and failure metadata without starting a timer', async check => {
  backend(true); const r = record({ state: 'queued', activity: 'paused', failureKind: 'server', progress: .75 }); A.downloads = [r];
  const d = detail(r); await d.timer.tick();
  check(() => { assert.equal(d.p.downloadState, strings.text('download_queued')); assert.equal(d.timer.jobs.size, 0); assert.equal(r.activity, 'paused'); assert.equal(r.failureKind, 'server'); });
});
test('queued Detail caption remains bound to the selected download version', async check => {
  backend(true); const a = record({ state: 'queued', mediaSourceId: 'a' }), b = record({ state: 'complete', mediaSourceId: 'b' }); A.downloads = [b, a];
  const d = detail(a, { sourceId: 'a', downloadSources: [{ Id: 'a', Name: 'A' }, { Id: 'b', Name: 'B' }] });
  const selectedA = d.p.downloadRecord(), captionA = d.p.downloadState;
  d.p.sourceId = 'b'; d.p.updateDownload();
  check(() => { assert.equal(selectedA, a); assert.equal(captionA, strings.text('download_queued')); assert.equal(d.p.downloadRecord(), b); assert.equal(d.p.downloadState, strings.text('download_complete')); assert.equal(d.timer.jobs.size, 0); });
});
test('queued fallback cannot claim an explicitly selected unavailable version', async check => {
  backend(true); const r = record({ state: 'queued', mediaSourceId: '' }); A.downloads = [r];
  const d = detail(r, { sourceId: 'missing', downloadSources: [{ Id: 'missing', Name: 'Missing' }] });
  check(() => { assert.equal(d.p.downloadRecord(), undefined); assert.equal(d.p.downloadState, ''); assert.equal(d.timer.jobs.size, 0); });
});
test('queued record transitions retain existing complete failure interrupted and paused captions', async check => {
  backend(true); const r = record({ state: 'queued' }); A.downloads = [r]; const d = detail(r);
  const observations = [['queued', undefined, undefined], ['complete', undefined, undefined],
    ['failed', undefined, 'server'], ['failed', undefined, undefined], ['aborted', undefined, undefined],
    ['missing', undefined, undefined], ['downloading', 'paused', undefined]].map(([state, activity, failureKind]) => {
      Object.assign(r, { state, activity, failureKind }); d.p.updateDownload(); return d.p.downloadState;
    });
  check(() => assert.deepEqual(observations, ['download_queued', 'download_complete', 'download_failure_server',
    'download_interrupted', 'download_interrupted', 'download_interrupted', 'download_paused'].map(key => strings.text(key))));
});
f.run(tests.map(({ name, action }) => ({ name, action: async check => {
  views = []; try { await action(check); } finally { for (const p of views) p.onPageHide(); }
} })), 'detail queued status').catch(error => { console.error(error); process.exitCode = 1; });
