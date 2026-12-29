// Actual SDK-transformed page/builders; catalog/HTTP/lock and native dialog APIs are explicit fixtures.
const assert = require('node:assert/strict');
const ui = require('./brand-forms.test.cjs');
const tests = [], test = (name, action) => tests.push([name, action]);
const plain = value => JSON.parse(JSON.stringify(value));
const deferred = () => { let resolve, reject; const promise = new Promise((a, b) => { resolve = a; reject = b; }); return { promise, resolve, reject }; };
const settle = async () => { for (let i = 0; i < 12; ++i) await Promise.resolve(); };
const edits = (...ids) => ids.map((id, i) => ({id, field: 'favorite', value: true, revision: i + 1}));
const positions = (...ids) => ids.map((id, i) => ({id, item: {Id: id, Type: 'Movie'}, ticks: 310000000, revision: i + 1}));
const completion = { completedAt: 1700000000000, movies: 11, shows: 7, episodes: 101, actors: 23 };
function dialogPlatform(scale) {
  const options = [], alerts = [], contents = [], events = [], timers = [];
  const prompt = { openCustomDialog: async () => events.push('open'), closeCustomDialog: async () => events.push('close'), showToast: value => events.push(['toast', value.message]) };
  return { options, alerts, contents, events, observeOptions: value => options.push(value),
    context: { fp2px: value => value * scale, vp2px: value => value, px2vp: value => value, getPromptAction: () => prompt },
    ComponentContent: class { constructor(context, builder, data) { this.data = data; this.disposed = 0; contents.push(this); builder(data); } dispose() { ++this.disposed; } },
    AlertDialog: { show: value => alerts.push(value) }, setTimeout: callback => timers.push(callback),
    flush() { while (timers.length) timers.shift()(); }
  };
}
function page(props = {}, scale = 1) {
  const formatted = [], strings = { text: (key, ...args) => { formatted.push([key, ...args]); return [key, ...args].join('|'); }, errorText: error => error.message };
  const native = dialogPlatform(scale);
  const f = ui.render('Index', { ready: true, signedIn: true, tab: 4, busy: false, viewportWidth: 360, viewportHeight: 800,
    syncIssue: '', dialogPlatform: native, strings, ...props }, scale);
  const calls = { catalog: 0, flush: 0 };
  f.AppService.unsubscribeAccount = listener => f.events.push(['unsubscribeAccount', listener]);
  f.AppService.catalogState = () => { ++calls.catalog; return { phase: 'complete', completion: { ...completion } }; };
  f.AppService.flushPending = async () => { ++calls.flush; };
  return { ...f, formatted, native, calls };
}
function click(f, key) { const button = ui.button(f, key); assert.ok(button, key); assert.notEqual(button.attrs.enabled?.[0], false); return button.attrs.onClick[0](); }
function lose(f, reason) {
  if (reason === 'hidden') f.view.onPageHide();
  if (reason === 'locked') f.view.locked = true;
  if (reason === 'PIN') f.AppLock.permit = () => false;
  if (reason === 'client') f.AppService.client = { session: { userId: 'b' } };
  if (reason === 'store') f.AppService.experience = { snapshot: () => ({ pending: [], positions: [] }) };
  if (reason === 'signedOut') f.view.signedIn = false;
  if (reason === 'notReady') f.view.ready = false;
  if (reason === 'tab') f.view.tab = 0;
  if (reason === 'mode') f.view.mode = 'search';
  if (reason === 'search') f.view.searchExpanded = true;
  if (reason === 'generation') ++f.view.generation;
  if (reason === 'reset') { f.view.resetAccountState(); f.view.tab = 4; }
}
for (const [width, height, scale] of [[320, 700, 1], [320, 700, 2], [760, 280, 1], [760, 280, 2]]) {
  test(`original More summary entry and dialog ${width}x${height}/${scale}`, async () => {
    const f = page({ viewportWidth: width, viewportHeight: height }, scale);
    const b = ui.button(f, 'sync_summary'); assert.ok(b); assert.equal(b.attrs.width[0], '100%');
    assert.ok(ui.flat(f.roots).filter(n => n.type === 'Scroll').some(n => ui.flat(n.children).includes(b)));
    assert.ok(b.attrs.constraintSize[0].minHeight >= (scale === 1 ? 52 : 80));
    click(f, 'sync_summary'); await settle(); const d = f.native.options.at(-1);
    assert.equal(f.normalize(d.title), 'app.string.sync_summary'); assert.equal(d.buttons.length, 1); assert.equal(f.normalize(d.buttons[0].value), 'app.string.ok');
    assert.deepEqual(f.formatted.find(x => x[0] === 'sync_summary_detail'), ['sync_summary_detail', new Date(1700000000000).toLocaleString(), '11', '7', '101', '23']);
    if (height === 700) { assert.equal(f.native.alerts.length, 1); assert.equal(f.native.contents.length, 0); d.buttons[0].action(); }
    else {
      assert.equal(f.native.alerts.length, 0); assert.equal(f.native.contents.length, 1);
      const outer = ui.flat(f.roots).findLast(n => n.attrs.id?.[0] === 'CineIsleCompactDialog'); assert.ok(outer);
      const message = ui.flat(outer.children).find(n => n.type === 'Text' && n.args[0] === d.message); assert.ok(message); assert.equal(message.attrs.maxLines, undefined);
      assert.ok(ui.flat(outer.children).some(n => n.type === 'Scroll' && ui.flat(n.children).includes(message)));
      const close = ui.flat(outer.children).find(n => n.type === 'Button'); assert.ok(close); close.attrs.onClick[0](); await settle(); f.native.flush();
      assert.equal(f.native.contents[0].disposed, 1); assert.ok(f.native.events.includes('close'));
    }
    assert.equal(f.calls.catalog, 1); assert.equal(f.calls.flush, 0);
  });
}
test('successful empty scan shows known zero counts instead of legacy unknown', () => {
  const f = page(); f.AppService.catalogState = () => ({ phase: 'complete', completion: { ...completion, movies: 0, shows: 0, episodes: 0, actors: 0 } });
  click(f, 'sync_summary'); assert.deepEqual(f.formatted.find(x => x[0] === 'sync_summary_detail').slice(2), ['0', '0', '0', '0']);
  assert.equal(f.formatted.some(x => x[0] === 'sync_summary_legacy'), false);
});
test('legacy cache keeps its historical time with explicit unknown counts and no inferred array totals', () => {
  const f = page({ lastSyncedAt: 1600000000000 }); f.AppService.catalogState = () => ({ phase: 'idle' });
  f.AppService.snapshot.items = [{ Type: 'Movie' }, { Type: 'Series' }]; f.AppService.snapshot.actors = [{ Id: 'a' }];
  click(f, 'sync_summary'); assert.deepEqual(f.formatted.at(-1), ['sync_summary_legacy', new Date(1600000000000).toLocaleString()]);
  assert.equal(f.formatted.some(x => x[0] === 'sync_summary_detail'), false);
});
test('never synced has no fabricated time or counts', () => {
  const f = page({ lastSyncedAt: 0 }); f.AppService.catalogState = () => ({ phase: 'idle' }); click(f, 'sync_summary');
  assert.deepEqual(f.formatted.at(-1), ['not_synced']);
});
test('later failed job and mutable cache use the prior committed completion, including full safe-integer strings', () => {
  const f = page({ lastSyncedAt: 1800000000000 });
  f.AppService.catalogState = () => ({ phase: 'failed', completion: { ...completion, movies: 4294967297, episodes: 9007199254740000 } });
  f.AppService.snapshot.items = []; f.AppService.snapshot.actors = []; click(f, 'sync_summary');
  assert.deepEqual(f.formatted.at(-1), ['sync_summary_detail', new Date(1700000000000).toLocaleString(), '4294967297', '7', '9007199254740000', '23']);
});
for (const [code, key] of [['catalog_sync_state_invalid', 'catalog_sync_state_invalid'], ['storage_failure', 'catalog_sync_storage_failed']]) {
  test(`summary ${code} clears stale task and displays a read error without stale counts`, () => {
    const f = page({ catalogTask: { completion: { ...completion } } });
    const { AppFailure } = require('./feature-regression.test.cjs').load('utils/Failures.ts');
    f.AppService.catalogState = () => { throw new AppFailure(code, 'storage'); }; click(f, 'sync_summary');
    assert.equal(f.view.catalogTask, undefined); assert.deepEqual(f.formatted.at(-1), [key]);
    assert.equal(f.formatted.some(x => x[0] === 'sync_summary_detail'), false);
  });
}
for (const reason of ['hidden', 'locked', 'PIN', 'client', 'store', 'signedOut', 'notReady', 'tab', 'mode', 'search', 'reset']) {
  test(`constructor-bound data actions reject ${reason} ownership before I/O`, async () => {
    const f = page(); const summary = ui.button(f, 'sync_summary').attrs.onClick[0], manual = ui.button(f, 'flush_changes').attrs.onClick[0];
    lose(f, reason); const before = { ...f.calls }; summary(); await manual();
    assert.deepEqual(f.calls, before); assert.equal(f.native.options.length, 0);
  });
}
for (const reason of ['hidden', 'locked', 'PIN', 'client', 'store', 'signedOut', 'notReady', 'tab', 'mode', 'search', 'generation', 'reset']) {
  for (const fails of [false, true]) test(`late manual ${fails ? 'failure' : 'success'} cannot publish after ${reason}`, async () => {
    const gate = deferred(), f = page(); let calls = 0; f.AppService.flushPending = () => { ++calls; return gate.promise; };
    const running = click(f, 'flush_changes'); assert.equal(calls, 1); lose(f, reason);
    f.view.syncMessage = 'current owner message'; f.view.manualSyncError = 'current owner error'; f.view.pendingCount = 61;
    if (fails) gate.reject(Error('old owner error')); else gate.resolve(); await running;
    assert.equal(f.view.syncMessage, 'current owner message'); assert.equal(f.view.manualSyncError, 'current owner error'); assert.equal(f.view.pendingCount, 61);
  });
}
function feedback(f) {
  f.roots.length = 0;
  f.view.morePanel();
  const data = ui.flat(f.roots).findLast(n => n.type === 'Column' &&
    ui.flat(n.children).some(c => c.type === 'Text' && c.args[0] === 'app.string.menu_data'));
  assert.ok(data);
  return ui.flat(data.children).filter(n => n.type === 'Text').map(n => n.args[0])
    .filter(t => typeof t === 'string' && (['app.string.pending_changes', 'app.string.sync_changes_active', 'app.string.sync_changes_done'].includes(t) || !t.startsWith('app.')));
}
function catalog(f, action) {
  f.view.refreshActors = () => {};
  f.AppService.catalogState = () => ({ phase: 'complete', publishedItems: 29, publishedActors: 0 });
  f.AppService.sync = action;
  return f.view.sync();
}
test('manual replay has one count and keeps the acknowledged portion of a failed batch', async () => {
  const f = page({ pendingCount: 3 });
  f.settings.pending = edits('one', 'two'); f.settings.positions = positions('three');
  f.AppService.flushPending = async () => { f.settings.pending.shift(); throw Error('refused'); };
  await click(f, 'flush_changes');
  assert.equal(f.view.pendingCount, 2);
  assert.deepEqual(feedback(f).sort(), ['app.string.pending_changes', 'refused']);
  f.AppService.flushPending = async () => { f.settings.pending = []; f.settings.positions = []; };
  await click(f, 'flush_changes');
  assert.equal(f.view.pendingCount, 0);
  assert.deepEqual(feedback(f), ['app.string.sync_changes_done']);
});
test('a pending total is read from one snapshot, including edits and positions', async () => {
  const f = page(); let reads = 0;
  f.AppService.experience.snapshot = () => (++reads === 1 ? { pending: edits('film'), positions: positions('ep-1', 'ep-2') } : { pending: [], positions: [] });
  await click(f, 'flush_changes');
  assert.equal(reads, 1); assert.equal(f.view.pendingCount, 3);
});
test('manual replay never reports zero if reading the current outbox fails', async () => {
  const f = page({ pendingCount: 4 });
  f.AppService.experience.snapshot = () => { throw Error('outbox read failed'); };
  await click(f, 'flush_changes');
  assert.equal(f.view.pendingCount, 4);
  assert.ok(feedback(f).includes('outbox read failed'));
});
test('a store change while reading the count cannot publish the previous total', async () => {
  const f = page({ pendingCount: 7 });
  f.AppService.experience.snapshot = () => { lose(f, 'store'); return { pending: [], positions: [] }; };
  await click(f, 'flush_changes');
  assert.equal(f.view.pendingCount, 7);
});
test('progress is temporary and the saved catalog completion and outbox appear once', async () => {
  const f = page({ pendingCount: 1 }), gate = deferred();
  f.settings.pending = edits('film');
  const run = catalog(f, async progress => {
    progress('reading library'); await gate.promise;
    f.settings.pending = []; progress('sync_complete|29|0');
  });
  assert.ok(feedback(f).includes('reading library'));
  gate.resolve(); await run;
  assert.equal(f.view.pendingCount, 0);
  assert.deepEqual(feedback(f).sort(), ['app.string.sync_changes_done', 'sync_complete|29|0']);
  f.view.catalogTask = { phase: 'complete', publishedItems: 4, publishedActors: 2 };
  assert.deepEqual(feedback(f).sort(), ['app.string.sync_changes_done', 'sync_complete|4|2']);
});
test('catalog failure after a partial replay keeps the error and refreshes remaining positions', async () => {
  const f = page({ pendingCount: 3 });
  f.settings.positions = positions('film');
  await catalog(f, async progress => { progress('reading library'); throw Error('catalog failed'); });
  assert.equal(f.view.pendingCount, 1);
  assert.ok(feedback(f).includes('catalog failed'));
  assert.ok(!feedback(f).includes('reading library'));
  await click(f, 'flush_changes');
  assert.ok(feedback(f).includes('catalog failed'));
});
test('catalog replay clears an earlier manual failure only after the outbox drains', async () => {
  const f = page();
  f.settings.pending = edits('film'); f.AppService.flushPending = async () => { throw Error('refused'); };
  await click(f, 'flush_changes');
  await catalog(f, async () => {});
  assert.ok(feedback(f).includes('refused'));
  await catalog(f, async () => { f.settings.pending = []; });
  assert.equal(f.view.pendingCount, 0);
  assert.ok(!feedback(f).includes('refused'));
});
test('catalog completion cannot dismiss a newer manual failure', async () => {
  const f = page(), gate = deferred();
  const run = catalog(f, () => gate.promise);
  f.AppService.flushPending = async () => { throw Error('new failure'); };
  await click(f, 'flush_changes');
  gate.resolve(); await run;
  assert.ok(feedback(f).includes('new failure'));
});
test('manual success cannot erase a concurrent catalog update', async () => {
  const f = page(), gate = deferred();
  const run = catalog(f, async progress => { progress('catalog in progress'); await gate.promise; });
  await click(f, 'flush_changes');
  assert.ok(feedback(f).includes('catalog in progress'));
  gate.resolve(); await run;
  assert.ok(!feedback(f).includes('catalog in progress'));
});
for (const reason of ['hidden', 'locked', 'client', 'store', 'generation']) {
  test('catalog feedback ignores a late outbox update after ' + reason, async () => {
    const f = page(), gate = deferred();
    const run = catalog(f, () => gate.promise);
    lose(f, reason); f.view.pendingCount = 19; f.view.syncMessage = 'new message';
    gate.reject(Error('stale error')); await run;
    assert.equal(f.view.pendingCount, 19); assert.equal(f.view.syncMessage, 'new message');
    assert.equal(f.view.syncing, false);
  });
}
test('changing account clears the previous manual error and replaces the pending count', async () => {
  const f = page({ pendingCount: 2 });
  f.settings.pending = edits('one', 'two'); f.AppService.flushPending = async () => { throw Error('old error'); };
  await click(f, 'flush_changes'); assert.ok(feedback(f).includes('old error'));
  lose(f, 'store'); lose(f, 'client'); f.view.resetAccountState();
  assert.equal(f.view.pendingCount, 0); assert.ok(!feedback(f).includes('old error'));
});
test('same-owner failure remains visible and a later success refreshes the actual outbox total', async () => {
  const f = page(); f.AppService.flushPending = async () => { throw Error('server fixture failure'); };
  await click(f, 'flush_changes'); assert.ok(feedback(f).includes('server fixture failure'));
  f.settings.pending = edits('one', 'two'); f.settings.positions = positions('three'); f.AppService.flushPending = async () => {};
  await click(f, 'flush_changes'); assert.equal(f.view.pendingCount, 3); assert.deepEqual(feedback(f), ['app.string.pending_changes']);
  assert.equal(f.settings.pending.length, 2); assert.equal(f.settings.positions.length, 1);
});
for (const oldFails of [false, true]) test(`latest manual request wins over an older ${oldFails ? 'failure' : 'success'}`, async () => {
  const first = deferred(), second = deferred(), f = page(); let calls = 0;
  f.AppService.flushPending = () => (++calls === 1 ? first : second).promise;
  const a = click(f, 'flush_changes'), b = click(f, 'flush_changes'); assert.equal(calls, 2);
  second.reject(Error('new request failure')); await b; f.view.pendingCount = 37;
  if (oldFails) first.reject(Error('old request failure')); else first.resolve(); await a;
  assert.ok(feedback(f).includes('new request failure')); assert.equal(f.view.pendingCount, 37);
});
test('constructor callbacks bind query generation at click and remain usable after query refreshes', async () => {
  const f = page(); ++f.view.generation; await click(f, 'flush_changes'); click(f, 'sync_summary');
  assert.equal(f.calls.flush, 1); assert.equal(f.calls.catalog, 1); assert.equal(f.native.options.length, 1);
});
for (const reason of ['hidden', 'reset']) test(`renewed callbacks work after ${reason} while old callbacks stay invalid`, async () => {
  const f = page({ dataActionRevision: 17 }); const old = ui.button(f, 'flush_changes').attrs.onClick[0];
  assert.ok(f.forEachKeys.some(keys => plain(keys).join() === '17'));
  lose(f, reason); f.view.discoveryVisible = true; f.view.tab = 4; await old(); assert.equal(f.calls.flush, 0);
  assert.equal(f.view.dataActionRevision, 18);
  await f.view.manualSyncAction()(); f.view.catalogSummaryAction()();
  assert.equal(f.calls.flush, 1); assert.equal(f.native.options.length, 1);
});
test('a catalog read that changes account cannot open the former account detail', () => {
  const f = page(); f.AppService.catalogState = () => { f.AppService.client = { session: { userId: 'b' } }; return { completion: { ...completion } }; };
  click(f, 'sync_summary'); assert.equal(f.native.options.length, 0);
});
if (require.main === module) (async () => {
  for (const [name, action] of tests) { await action(); console.log('PASS ' + name); }
  console.log(`${tests.length} sync summary UI regressions passed. SDK/native API fixtures do not prove device geometry, Asset, real Jellyfin or process survival.`);
})().catch(error => { console.error(error); process.exitCode = 1; });
module.exports = tests;
