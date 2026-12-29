// Production SDK callbacks, public-info transport and per-account files. HTTP and native tasks use fixtures.
const assert = require('node:assert/strict');
const fs = require('node:fs'), path = require('node:path');
const h = require('./feature-regression.test.cjs');
const { AppService: A } = h.load('service/AppService.ets');
const { AppLock } = h.load('service/AppLock.ets');
const { AppFailure } = h.load('utils/Failures.ts');
const { NetworkPolicy, NetworkOptions } = h.load('utils/NetworkOptions.ts');
const { render, flat, button } = require('./brand-forms.test.cjs');
const tests = [], test = (name, run) => tests.push([name, run]);
const ok = { Id: 'server', Version: '10.10.0', ProductName: 'Jellyfin Server' };
const status = code => ({ responseCode: code, result: '{}' });
async function settle() { for (let n = 0; n < 6; ++n) await new Promise(setImmediate); }
function setup({ offline = false, route = {}, scale = 1, compact = false } = {}) {
  h.reset();
  NetworkPolicy.networkAvailable = undefined;
  NetworkPolicy.publish(new NetworkOptions());
  const client = h.activate(), store = A.experience;
  if (offline) store.update(next => { next.offline = true; });
  const file = path.join(A.local.directory, 'experience.json');
  const original = () => fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : undefined;
  const periods = [], routes = [];
  const ui = render('Downloads', { appService: A, appLock: AppLock, client, locked: false,
    viewportWidth: compact ? 740 : 360, viewportHeight: compact ? 290 : 780, landscape: compact,
    intervals: { setInterval: callback => { periods.push(callback); return periods.length; }, clearInterval: () => {} },
    router: { getParams: () => route, back() {}, pushUrl: async r => routes.push(r) },
    strings: { text: key => key, errorText: error => error.message } }, scale);
  const p = ui.view;
  p.aboutToAppear();
  function draw() { ui.roots.length = 0; p.initialRender(); }
  function visible(shown = true) {
    draw();
    const list = flat(ui.roots).find(n => n.type === 'List');
    assert.ok(list, 'download list is available');
    list.attrs.onVisibleAreaChange?.[1](shown, shown ? 1 : 0);
  }
  const action = () => { draw(); return button(ui, 'offline_mode')?.attrs.onClick[0]; };
  const texts = () => { draw(); return flat(ui.roots).filter(n => n.type === 'Text').map(n => n.args[0]); };
  return { client, store, ui, p, original, periods, routes, visible, action, texts };
}
function assertProbe(n = 1) {
  assert.equal(h.requests.length, n);
  for (const { url, options } of h.requests) {
    assert.equal(url, 'https://example.invalid/jellyfin/System/Info/Public');
    assert.equal(options.method, 'GET');
    assert.doesNotMatch(options.header.Authorization, /Token=|mock-token/i);
  }
}
for (const compact of [false, true]) test('visible download root offers explicit offline mode after 503, compact=' + compact, async () => {
  const f = setup({ compact, scale: compact ? 2 : 1 });
  const before = f.original();
  h.queue.push(status(503));
  f.p.onPageShow(); f.visible(false); assertProbe(0);
  f.visible(); await settle();
  const select = f.action();
  assert.ok(select, 'missing offline action after a failed public server check');
  assertProbe();
  assert.equal(f.store.snapshot().offline, false);
  assert.equal(f.original(), before);
  assert.ok(f.texts().includes('app.string.network_failed'));
  assert.equal(f.p.refreshFailed, false);
  assert.ok(f.texts().includes('app.string.no_downloads'));
  assert.equal(f.p.category, 'complete');
  f.p.selectCategory('failed'); f.visible();
  select(); const saved = f.original();
  assert.equal(f.store.snapshot().offline, true);
  assert.equal(f.p.category, 'failed');
  assert.equal(f.action(), undefined);
  assert.ok(!f.texts().includes('app.string.network_failed'));
  assert.ok(f.texts().includes('app.string.offline_mode'));
  select(); assert.equal(f.original(), saved);
  f.p.onPageHide(); f.p.onPageShow(); f.visible(); await settle();
  assertProbe(); f.p.aboutToDisappear();
  h.activate('b'); assert.equal(A.experience.snapshot().offline, false);
  h.activate(); assert.equal(A.experience.snapshot().offline, true);
});
for (const [label, result, offer] of [
  ['success', h.response(ok), false], ['other server', h.response({ ...ok, Id: 'other' }), false],
  ['invalid version', h.response({ ...ok, Version: 'bad' }), false],
  ['invalid JSON', { responseCode: 200, result: '{' }, false],
  ['storage error', new AppFailure('network_failed', 'storage'), false],
  ['transport timeout', Object.assign(Error('native failure'), { code: 2300028 }), true],
  ...[401, 403, 404, 408, 429, 500, 502, 504].map(code => ['HTTP ' + code, status(code), code === 408 || code >= 500])
]) test('server check classifies ' + label + ' without changing mode', async () => {
  const f = setup(), before = f.original();
  h.queue.push(result);
  f.visible(); assertProbe(0);
  f.p.onPageShow(); await settle();
  f.visible(false); f.visible(); f.p.updateRecords(); await settle();
  assertProbe();
  assert.equal(!!f.action(), offer);
  assert.equal(f.original(), before);
  assert.equal(f.p.refreshFailed, false);
  assert.equal(f.p.message, '');
  f.p.aboutToDisappear();
});
for (const reason of ['manual offline', 'series', 'season', 'foreign route', 'PIN', 'no permit']) {
  test('no server request or offer for ' + reason, async () => {
    const route = ['series', 'season', 'foreign route'].includes(reason) ?
      { seriesId: 'show', serverId: 'server', userId: reason === 'foreign route' ? 'other' : 'a' } : {};
    if (reason === 'season') route.seasonId = 'season';
    const f = setup({ offline: reason === 'manual offline', route });
    f.visible();
    if (reason === 'PIN') { f.p.locked = true; f.p.lockChanged(); }
    if (reason === 'no permit') AppLock.locked = true;
    f.p.onPageShow(); await settle();
    assertProbe(0);
    assert.equal(f.p.offerOffline, false);
    f.p.aboutToDisappear();
  });
}
test('network unavailable offers explicit offline mode without starting HTTP', async () => {
  const f = setup();
  NetworkPolicy.networkAvailable = () => false;
  f.p.onPageShow(); f.visible(); await settle(); assertProbe(0);
  assert.ok(f.action()); assert.equal(f.store.snapshot().offline, false);
  f.p.aboutToDisappear();
});
test('local playback and download status remain independent while the server is pending', async () => {
  const f = setup(), gate = h.deferred();
  const fileId = 'a'.repeat(32), file = path.join(A.local.directory, 'download-' + fileId + '.mp4');
  fs.writeFileSync(file, 'fixture');
  const item = { ...h.film('m'), PlayAccess: 'Full', UserData: { Played: false, PlaybackPositionTicks: 0 } };
  A.downloads = [{ id: item.Id, item, mediaSourceId: 'version', path: file, fileId,
    state: 'complete', progress: 1, expectedSize: 7, subtitleState: 'ready', subtitles: [] }];
  A.local.saveDownloads(A.downloads);
  h.queue.push(gate.promise);
  f.p.onPageShow(); f.visible(); f.visible();
  assertProbe(); assert.equal(f.periods.length, 1);
  assert.equal(f.p.busy, false); assert.equal(f.action(), undefined);
  const play = button(f.ui, 'play');
  assert.ok(play.attrs.enabled[0]); await play.attrs.onClick[0]();
  assert.equal(f.routes[0].params.filePath, file);
  assert.equal(f.routes[0].params.offline, true);
  assert.equal(f.routes[0].params.mediaSourceId, 'version');
  f.p.refreshFailed = true;
  gate.resolve(status(503)); await settle();
  assert.ok(f.action()); assert.ok(button(f.ui, 'retry'));
  assert.ok(button(f.ui, 'play').attrs.enabled[0]);
  assert.equal(f.p.refreshFailed, true);
  assertProbe(); f.p.aboutToDisappear();
});
for (const change of ['hide', 'dispose', 'lock', 'renew', 'store', 'account', 'offline']) {
  test('late response ignored after ' + change, async () => {
    const f = setup(), pending = h.deferred();
    h.queue.push(pending.promise);
    f.p.onPageShow(); f.visible();
    assertProbe();
    if (change === 'hide') f.p.onPageHide();
    if (change === 'dispose') f.p.aboutToDisappear();
    if (change === 'lock') { f.p.locked = true; f.p.lockChanged(); f.p.locked = false; f.p.lockChanged(); }
    if (change === 'renew') f.client.session.token = 'changed';
    if (change === 'store') A.experience = undefined;
    if (change === 'account') h.activate('b');
    if (change === 'offline') f.store.update(next => { next.offline = true; });
    pending.resolve(status(503)); await settle();
    assert.equal(f.p.offerOffline, false); assert.equal(f.p.connectionMessage, '');
    f.p.aboutToDisappear();
  });
}
test('leaving cancels the public probe without closing another request on the same client', async () => {
  const f = setup(), pending = h.deferred(), other = h.deferred();
  const api = h.platform.get('@ohos.net.http'), create = api.createHttp;
  let destroyed = 0;
  api.createHttp = () => ({ ...create(), destroy: () => { ++destroyed; } });
  try {
    h.queue.push(pending.promise, other.promise);
    f.p.onPageShow(); f.visible();
    const reading = f.client.items();
    await settle(); assert.equal(h.requests.length, 2);
    f.p.onPageHide(); await settle();
    assert.equal(destroyed, 1);
    other.resolve(h.response({ Items: [], TotalRecordCount: 0 }));
    assert.equal((await reading).Items.length, 0); assert.equal(destroyed, 2);
    h.queue.push(h.response(ok)); f.p.onPageShow(); f.visible(); await settle();
    pending.resolve(status(503)); await settle();
    assert.equal(f.action(), undefined); assert.equal(h.requests.length, 3);
  } finally { api.createHttp = create; f.p.aboutToDisappear(); }
});
for (const change of ['hide', 'return', 'lock', 'permit', 'account', 'renew', 'store', 'under lock']) {
  test('captured offline offer cannot write after ' + change, async () => {
    const f = setup(), before = f.original();
    h.queue.push(status(503)); f.p.onPageShow(); f.visible(); await settle();
    const action = f.action(); assert.ok(action);
    if (change === 'hide' || change === 'return') f.p.onPageHide();
    if (change === 'return') {
      h.queue.push(status(503)); f.p.onPageShow(); f.visible(); await settle();
      assert.ok(f.action());
    }
    if (change === 'lock') { f.p.locked = true; f.p.lockChanged(); f.p.locked = false; f.p.lockChanged(); }
    if (change === 'permit') AppLock.locked = true;
    if (change === 'renew') f.client.session.token = 'replaced';
    if (change === 'account') h.activate('b');
    if (change === 'store') A.experience = undefined;
    const io = h.platform.get('@ohos.file.fs'), open = io.openSync;
    let switched = false;
    if (change === 'under lock') io.openSync = (file, mode) => {
      if (!switched && file.endsWith('/experience.lock')) { switched = true; h.activate('b'); }
      return open(file, mode);
    };
    try { action(); } finally { io.openSync = open; }
    assert.equal(switched, change === 'under lock');
    assert.equal(f.original(), before);
    if (A.experience) assert.equal(A.experience.snapshot().offline, false);
    f.p.aboutToDisappear();
  });
}
test('a failed offline preference write leaves a working retry and the old mode', async () => {
  const f = setup(), io = h.platform.get('@ohos.file.fs'), rename = io.renameSync;
  h.queue.push(status(503)); f.p.onPageShow(); f.visible(); await settle();
  const action = f.action(), before = f.original();
  io.renameSync = () => { throw Error('controlled preference failure'); };
  try { action(); } finally { io.renameSync = rename; }
  assert.equal(f.original(), before); assert.equal(f.store.snapshot().offline, false);
  assert.ok(f.texts().includes('controlled preference failure'));
  f.action()();
  assert.equal(f.store.snapshot().offline, true);
  assert.equal(f.p.connectionMessage, ''); assertProbe();
  f.p.aboutToDisappear();
});
test('the public check works before version negotiation and leaves negotiation with the client', async () => {
  const f = setup();
  const { JellyfinClient } = h.load('service/JellyfinClient.ets');
  const client = new JellyfinClient(h.session('a'));
  const read = { current: () => true };
  h.queue.push(h.response(ok), h.response(ok), h.response({ Items: [], TotalRecordCount: 0 }));
  await client.checkServerConnection(read); assertProbe();
  assert.equal(read.cancel, undefined);
  await client.items();
  assert.deepEqual(h.requests.map(r => new URL(r.url).pathname),
    ['/jellyfin/System/Info/Public', '/jellyfin/System/Info/Public', '/jellyfin/Items']);
  f.p.aboutToDisappear();
});
test('the offline choice is explicit even with automatic fallback disabled', async () => {
  const f = setup(), prefs = new NetworkOptions();
  prefs.autoCache = false; NetworkPolicy.publish(prefs);
  h.queue.push(status(503)); f.p.onPageShow(); f.visible(); await settle();
  assertProbe(); assert.equal(f.store.snapshot().offline, false);
  f.action()(); assert.equal(f.store.snapshot().offline, true);
  assert.equal(NetworkPolicy.snapshot().autoCache, false);
  f.p.aboutToDisappear();
});
(async () => {
  for (const [name, run] of tests) {
    try { await run(); console.log('PASS ' + name); }
    finally { NetworkPolicy.networkAvailable = undefined; NetworkPolicy.publish(new NetworkOptions()); AppLock.locked = false; }
  }
  console.log(tests.length + ' download connection tests passed. Host SDK, HTTP fixtures and isolated account files.');
})().catch(error => { console.error(error); process.exitCode = 1; });
