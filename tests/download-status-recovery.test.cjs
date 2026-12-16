// Original SDK controls and production download services; platform faults are explicit fixtures.
const f = require('./download-contract-fixture.cjs');
const { assert, fs, h, A, P, backend, item, settle, LocalStore } = f;
const { AppLock } = h.load('service/AppLock.ets');
const { DownloadTaskErrors } = h.load('service/DownloadTaskErrors.ets');
const detailData = h.load('service/DetailData.ets');
const { render, flat } = require('./brand-forms.test.cjs');
const tests = [], test = (name, action) => tests.push({ name, action });
const queryError = (code = 13400003) => Object.assign(Error('untrusted SDK message'), { code });
const info = agent => agent ? { progress: { state: 32, processed: 50, sizes: [100] } } :
  { downloadId: 1, downloadedBytes: 50, downloadTotalBytes: 100, status: 0 };
const bytes = b => fs.readFileSync(b.local.directory + '/downloads.json', 'utf8');
const cold = b => new LocalStore(h.context, b.client.session).downloads();
function page() {
  const ui = render('Downloads', { appService: A, appLock: AppLock, detailData, records: A.downloads, category: 'active',
    locked: false, visible: true, categoryChosen: true,
    strings: { text: (key, ...args) => [key, ...args].join(':'), errorText: e => e.message } }, 1);
  ui.view.client = A.client; ui.view.onPageShow(); return ui;
}
function redraw(ui) { ui.roots.length = 0; ui.view.initialRender(); return ui; }
function refreshButton(ui) {
  const panel = flat(ui.roots).filter(n => n.type === 'Column' && flat(n.children).some(v =>
    v.type === 'Text' && v.args[0] === 'app.string.download_status_refresh_failed')).at(-1);
  return panel && flat(panel.children).find(n => n.type === 'Button' && n.attrs.accessibilityText?.[0] === 'app.string.retry');
}
const invoke = button => { assert.ok(button, 'original status retry button'); return button.attrs.onClick[0](); };
async function start(agent, hooks = {}, id = 'movie') {
  f.expectFailure(agent ? 'agent-show' : 'legacy-info');
  const b = backend(agent, hooks); await A.download(item(id), 'source'); return b;
}
function failing(agent, query) { return agent ? { show: query } : { info: query }; }
test('only the declared numeric missing-task identity retires an agent binding', check => {
  const values = [queryError(21900006), queryError(13400003), queryError(21900007), queryError('21900006'),
    Error('21900006 task missing'), undefined, null, '21900006', { code: 401 }].map(v => DownloadTaskErrors.missing(v));
  check(() => assert.deepEqual(values, [true, false, false, false, false, false, false, false, false]));
});
for (const agent of [false, true]) {
  const name = agent ? 'agent' : 'legacy';
  test(name + ' read failure keeps durable transfer state and independent stop with visible safe recovery', async check => {
    const b = await start(agent, failing(agent, async () => { throw queryError(); }));
    const before = bytes(b), ui = page(); ui.view.message = 'Existing task feedback';
    await A.pollDownloads(); redraw(ui); const retry = refreshButton(ui), nodes = flat(ui.roots);
    const stop = nodes.find(n => n.type === 'Button' && n.attrs.accessibilityText?.[0] === 'app.string.stop_download');
    ui.view.onPageHide();
    check(() => { assert.ok(retry); assert.equal(retry.attrs.enabled[0], true); assert.equal(stop.attrs.enabled[0], true);
      assert.equal(A.downloadRefreshFailed, true); assert.equal(bytes(b), before); assert.equal(A.downloads[0].state, 'downloading');
      assert.equal(ui.view.message, 'Existing task feedback'); assert.equal(b.made.length, 1);
      assert.ok(!nodes.some(n => n.type === 'Text' && String(n.args[0]).includes('untrusted SDK'))); });
  });
  test(name + ' original retry refreshes once without restarting the transfer and clears only refresh feedback', async check => {
    let broken = true, calls = 0;
    const b = await start(agent, failing(agent, async () => { calls++; if (broken) throw queryError(); return info(agent); }));
    const ui = page(); ui.view.message = 'Other task feedback'; await A.pollDownloads(); redraw(ui);
    broken = false; await invoke(refreshButton(ui)); redraw(ui); ui.view.onPageHide();
    check(() => { assert.equal(calls, 2); assert.equal(b.made.length, 1); assert.deepEqual(b.removed, []);
      assert.equal(A.downloadRefreshFailed, false); assert.equal(refreshButton(ui), undefined);
      assert.equal(ui.view.message, 'Other task feedback'); assert.equal(ui.view.category, 'active'); assert.equal(cold(b)[0].progress, .5); });
  });
  test(name + ' duplicate captured retry cannot overlap an in-flight status query', async check => {
    const gate = h.deferred(); let calls = 0;
    const b = await start(agent, failing(agent, () => ++calls === 1 ? Promise.reject(queryError()) : gate.promise));
    const ui = page(); await A.pollDownloads(); redraw(ui); const retry = refreshButton(ui);
    const pending = invoke(retry); await settle(); redraw(ui); const disabled = refreshButton(ui).attrs.enabled[0];
    await invoke(retry); const during = calls; gate.resolve(info(agent)); await pending; ui.view.onPageHide();
    check(() => { assert.equal(disabled, false); assert.equal(during, 2); assert.equal(calls, 2); assert.equal(b.made.length, 1); assert.equal(A.downloadRefreshFailed, false); });
  });
  test(name + ' unsuccessful read retry retains the warning and original bytes', async check => {
    let calls = 0; const b = await start(agent, failing(agent, async () => { calls++; throw queryError(); }));
    const before = bytes(b), ui = page(); await A.pollDownloads(); redraw(ui); await invoke(refreshButton(ui)); redraw(ui); ui.view.onPageHide();
    check(() => { assert.equal(calls, 2); assert.ok(refreshButton(ui)); assert.equal(A.downloadRefreshFailed, true);
      assert.equal(bytes(b), before); assert.equal(b.made.length, 1); assert.equal(A.downloadRefreshBusy, false); });
  });
  for (const fault of ['hidden', 'PIN', 'permit', 'account', 'generation', 'navigation', 'healthy', 'no-client']) {
    test(name + ' captured refresh rejects ' + fault, async check => {
      let broken = true, calls = 0;
      await start(agent, failing(agent, async () => { calls++; if (broken) throw queryError(); return info(agent); }));
      const ui = page(); await A.pollDownloads(); redraw(ui); const retry = refreshButton(ui);
      if (fault === 'hidden') ui.view.onPageHide(); if (fault === 'PIN') ui.view.locked = true;
      if (fault === 'permit') AppLock.locked = true; if (fault === 'account') h.activate('other');
      if (fault === 'generation') ui.view.generation++; if (fault === 'navigation') ui.view.busy = true;
      if (fault === 'healthy') { broken = false; await A.pollDownloads(); }
      if (fault === 'no-client') A.client = undefined;
      const before = calls; await invoke(retry); AppLock.locked = false; ui.view.onPageHide();
      check(() => assert.equal(calls, before));
    });
  }
  for (const transition of ['progress', 'pause', 'complete', 'removed', 'replacement', 'account']) {
    test(name + ' late query error cannot override ' + transition, async check => {
      const gate = h.deferred(), b = await start(agent, failing(agent, () => gate.promise)), r = A.downloads[0];
      const pending = A.pollDownloads(); await settle();
      if (transition === 'progress') await b.emit(b.made[0], 'progress', 75, 32);
      if (transition === 'pause') await b.emit(b.made[0], 'pause', 50, 48);
      if (transition === 'complete') await b.emit(b.made[0], agent ? 'completed' : 'complete');
      if (transition === 'removed') await A.removeDownload(r);
      if (transition === 'replacement') A.downloads = [{ ...r }];
      if (transition === 'account') h.activate('other');
      const snapshot = JSON.stringify(A.downloads), durable = bytes(b); gate.reject(queryError()); await pending;
      check(() => { assert.equal(A.downloadRefreshFailed, false); assert.equal(JSON.stringify(A.downloads), snapshot); assert.equal(bytes(b), durable); });
    });
  }
  test(name + ' a healthy sibling does not hide the current failed query', async check => {
    let queries = 0; const b = await start(agent, failing(agent, async () => { if (++queries === 1) throw queryError(); return info(agent); }), 'first');
    await A.download(item('second'), 'source'); const first = JSON.stringify(A.downloads[0]); await A.pollDownloads();
    check(() => { assert.equal(queries, 2); assert.equal(A.downloadRefreshFailed, true); assert.equal(JSON.stringify(A.downloads[0]), first);
      assert.equal(cold(b)[1].progress, .5); assert.equal(b.made.length, 2); });
  });
  for (const processed of [0, 75]) test(name + ' newer event with bytes ' + processed + ' retires an earlier failed-query warning before batch publication', async check => {
    const second = h.deferred(); let queries = 0;
    const b = await start(agent, failing(agent, () => ++queries === 1 ? Promise.reject(queryError()) : second.promise), 'first');
    await A.download(item('second'), 'source'); await b.emit(b.made[0], 'progress', 0, 32);
    const pending = A.pollDownloads(); await settle(); await b.emit(b.made[0], 'progress', processed, 32); second.resolve(info(agent)); await pending;
    check(() => { assert.equal(queries, 2); assert.equal(A.downloadRefreshFailed, false); assert.equal(A.downloads[0].progress, processed / 100); assert.equal(cold(b)[1].progress, .5); });
  });
  test(name + ' removing the failed-read task during its sibling query clears only the obsolete issue', async check => {
    const second = h.deferred(); let queries = 0;
    const b = await start(agent, failing(agent, () => ++queries === 1 ? Promise.reject(queryError()) : second.promise), 'first');
    await A.download(item('second'), 'source'); const old = A.downloads[0], pending = A.pollDownloads(); await settle(); await A.removeDownload(old);
    second.resolve(info(agent)); await pending;
    check(() => { assert.equal(A.downloadRefreshFailed, false); assert.equal(A.downloads.length, 1); assert.equal(A.downloads[0].id, 'second'); assert.equal(cold(b)[0].progress, .5); });
  });
}
for (const entry of ['poll', 'restore']) test('missing agent ' + entry + ' retires only the OS identity and explicit retry creates a fresh transfer', async check => {
  const b = await start(true, { show: async () => { throw queryError(21900006); }, remove: async () => { throw queryError(21900006); } });
  const r = A.downloads[0]; fs.writeFileSync(r.path, 'owned partial bytes');
  await (entry === 'poll' ? A.pollDownloads() : A.restoreDownloads());
  const retained = fs.readFileSync(r.path, 'utf8'), state = cold(b)[0];
  await A.retryDownload(r);
  check(() => { assert.equal(retained, 'owned partial bytes'); assert.equal(state.state, 'interrupted'); assert.equal(state.agentId, undefined);
    assert.equal(state.activity, undefined); assert.equal(A.downloadRefreshFailed, false); assert.equal(b.made.length, 2);
    assert.ok(!A.downloads.includes(r)); assert.equal(A.downloads[0].state, 'downloading'); assert.equal(A.downloads[0].mediaSourceId, 'source');
    assert.equal(A.downloads[0].agentId, '2'); assert.equal(cold(b)[0].agentId, '2'); });
});
for (const entry of ['poll', 'restore']) test('late missing agent ' + entry + ' error cannot retire a newer event', async check => {
  const gate = h.deferred(), b = await start(true, { show: () => gate.promise }), r = A.downloads[0];
  const pending = entry === 'poll' ? A.pollDownloads() : A.restoreDownloads(); await settle();
  await b.emit(b.made[0], 'progress', 75, 32); const before = bytes(b); gate.reject(queryError(21900006)); await pending;
  check(() => { assert.equal(r.agentId, '1'); assert.equal(r.state, 'downloading'); assert.equal(r.progress, .75); assert.equal(bytes(b), before); assert.equal(A.downloadRefreshFailed, false); });
});
for (const code of [21900006, 13400003, '21900006']) test('explicit owned removal distinguishes SDK identity ' + code + ' (' + typeof code + ')', async check => {
  const b = await start(true, { remove: async () => { throw queryError(code); } }), r = A.downloads[0];
  fs.writeFileSync(r.path, 'owned partial bytes'); const before = bytes(b), outcome = await f.observe(A.removeDownload(r));
  check(() => {
    if (code === 21900006) { assert.equal(outcome.error, undefined); assert.equal(A.downloads.length, 0); assert.ok(!fs.existsSync(r.path)); }
    else { assert.equal(outcome.error.code, code); assert.ok(A.downloads.includes(r)); assert.equal(fs.readFileSync(r.path, 'utf8'), 'owned partial bytes'); assert.equal(bytes(b), before); }
  });
});
test('missing first task and transient second query preserve both distinct recovery states', async check => {
  const b = await start(true, { show: async id => { throw queryError(id === '1' ? 21900006 : 13400003); } }, 'first');
  await A.download(item('second'), 'source'); await A.pollDownloads(); const saved = cold(b);
  check(() => { assert.equal(A.downloadRefreshFailed, true); assert.equal(saved[0].state, 'interrupted'); assert.equal(saved[0].agentId, undefined);
    assert.equal(saved[1].state, 'downloading'); assert.equal(saved[1].agentId, '2'); assert.equal(b.made.length, 2); });
});
test('account switch never exposes the previous account query warning', async check => {
  await start(true, { show: async () => { throw queryError(); } }); await A.pollDownloads(); const old = A.downloadRefreshFailed;
  h.activate('other'); const next = A.downloadRefreshFailed, busy = A.downloadRefreshBusy;
  check(() => { assert.equal(old, true); assert.equal(next, false); assert.equal(busy, false); });
});
test('known empty downloads clear an obsolete refresh issue without new OS tasks', async check => {
  const b = await start(true, { show: async () => { throw queryError(); } }); await A.pollDownloads();
  await A.removeDownload(A.downloads[0]); await A.pollDownloads();
  check(() => { assert.equal(A.downloadRefreshFailed, false); assert.equal(A.downloadRefreshBusy, false); assert.equal(b.made.length, 1); assert.equal(A.downloads.length, 0); });
});
test('a faulty status observer cannot stop query cleanup or transfer retention', async check => {
  const b = await start(true, { show: async () => { throw queryError(); } }), before = bytes(b);
  A.downloadListener = () => { throw Error('synthetic observer failure'); }; await A.pollDownloads();
  check(() => { assert.equal(A.downloadListener, undefined); assert.equal(A.downloadRefreshFailed, true); assert.equal(A.downloadRefreshBusy, false); assert.equal(bytes(b), before); });
});
if (require.main === module) f.run(tests, 'download status recovery').catch(error => { console.error(error); process.exitCode = 1; });
module.exports = tests;
