// SDK-rendered Accounts callbacks. HTTP, router, lock and Asset are isolated platform fixtures.
const assert = require('node:assert/strict');
const { createHash } = require('node:crypto');
const h = require('./feature-regression.test.cjs');
const { render, button, flat } = require('./brand-forms.test.cjs');
const { AppService: A } = h.load('service/AppService.ets');
const { SessionStore: S } = h.load('service/SessionStore.ets');
const { JellyfinClient: Client } = h.load('service/JellyfinClient.ets');
const { AppLock: lock } = h.load('service/AppLock.ets');
const { NetworkPolicy, NetworkOptions } = h.load('utils/NetworkOptions.ts');
const net = h.platform.get('@ohos.net.http'), asset = h.platform.get('@ohos.security.asset');
const root = 'cineisle.current.session', pin = 'cineisle.app.lock.v1';
const backup = 'https://secondary.invalid';
const bytes = () => Array.from(h.assets, ([name, value]) =>
  [name, createHash('sha256').update(value).digest('hex')]).sort(([a], [b]) => a.localeCompare(b));
const tick = () => new Promise(resolve => setImmediate(resolve));
const reply = (body, responseCode = 200) => ({ responseCode, result: JSON.stringify(body) });
const info = () => reply({ Id: 'server', Version: '10.10.0', ServerName: 'Island' });
const valid = () => reply({ Id: 'b', Name: 'Updated name' });
const unavailable = () => Object.assign(Error('fixture failure'), { code: 2300006 });
const tests = [];
function test(name, run) { tests.push({ name, run }); }
async function page({ addresses, offline, active = false, onReplace } = {}) {
  const owner = h.activate();
  const target = { ...owner.session, userId: 'b', userName: 'Beryl', token: 'fixture'.repeat(320), addresses };
  if (offline) {
    const local = A.prepareClient(new Client(target, '10.10.0'));
    local.experience.update(state => { state.offline = true; });
  }
  await S.save(target);
  await S.save(owner.session);
  h.assets.set(pin, Buffer.from('fixture-pin'));
  const row = (await S.list()).find(value => value.active === active);
  const routes = [];
  const router = {
    getParams: () => ({}),
    replaceUrl: async r => { routes.push(r.url); if (onReplace) await onReplace(); },
    clear: () => routes.push('clear')
  };
  const strings = { text: (key, ...args) => [key, ...args].join(' '), errorText: e => e.message };
  const ui = render('Accounts', { router, strings, appService: A, sessionStore: S, appLock: lock,
    accounts: [row], servers: await S.servers(), visible: true, locked: false, addressClient: owner,
    busy: false, adding: false, viewportWidth: 400, viewportHeight: 800 });
  const control = button(ui, 'switch_account');
  const press = async () => { await control.attrs.onClick[0](); await tick(); };
  return { owner, target, row, ui, view: ui.view, control, press, routes, before: bytes() };
}
test('a committed switch survives a failed home route and can retry from the current server card', async () => {
  let attempts = 0;
  const p = await page({ onReplace: () => { if (++attempts === 1) throw Error('route-failure'); } });
  h.queue.push(info(), valid());
  await p.press();
  assert.equal(A.client.session.userId, 'b');
  assert.equal((await S.load()).userId, 'b');
  const committed = bytes();
  assert.deepEqual(p.routes, ['pages/Index']);
  assert.equal(p.view.message, 'route-failure');
  assert.equal(p.view.busy, false);
  assert.equal(p.view.addressClient === A.client, true, 'account screen still belongs to the previous session');
  assert.deepEqual(Array.from(p.view.accounts, row => [row.userId, row.active]), [['a', false], ['b', true]]);
  await p.press();
  assert.equal(attempts, 1);
  p.ui.roots.length = 0;
  p.view.initialRender();
  const retry = flat(p.ui.roots).find(n => n.type === 'Button' &&
    n.attrs.accessibilityText?.[0] === 'server_continue_as Updated name');
  assert.ok(retry);
  await retry.attrs.onClick[0]();
  await tick();
  assert.deepEqual(p.routes, ['pages/Index', 'pages/Index', 'clear']);
  assert.deepEqual(bytes(), committed);
  assert.equal(h.requests.length, 2);
});
for (const event of ['hide', 'lock', 'replacement']) {
  test('rejected home route cannot reclaim the account screen after ' + event, async () => {
    const gate = h.deferred();
    const p = await page({ onReplace: () => gate.promise });
    h.queue.push(info(), valid());
    const pending = p.press();
    await tick();
    assert.deepEqual(p.routes, ['pages/Index']);
    if (event === 'hide') p.view.onPageHide();
    if (event === 'lock') cycle(p);
    if (event === 'replacement') p.view.addressClient = h.activate('c');
    const owner = p.view.addressClient;
    p.view.message = 'new feedback';
    gate.reject(Error('late rejection'));
    await pending;
    assert.equal(p.view.addressClient === owner, true);
    assert.equal(p.view.message, 'new feedback');
    assert.deepEqual(p.routes, ['pages/Index']);
  });
}
function cycle(p) {
  p.view.locked = true;
  p.view.removalLockChanged();
  p.view.locked = false;
}
async function renew(p) {
  await S.save({ ...p.target, token: 'replacement' });
  await S.select('server_a');
}
async function hold(p, phase, change) {
  const gate = h.deferred();
  const add = asset.add, query = asset.query, create = net.createHttp, close = A.closePlayback;
  let arrived = false, parts = 0, closes = 0;
  async function pause(name) {
    if (arrived || phase !== name) return;
    arrived = true;
    await gate.promise;
  }
  net.createHttp = () => {
    const task = create(), send = task.request;
    task.request = async (...args) => {
      const result = await send(...args);
      await pause('http' + h.requests.length);
      return result;
    };
    return task;
  };
  A.closePlayback = async () => { closes++; await pause('close'); };
  asset.query = async attrs => { const result = await query(attrs); await pause('read'); return result; };
  asset.add = async attrs => {
    await add(attrs);
    const alias = new TextDecoder().decode(attrs.get('alias'));
    if (alias.startsWith('cineisle.sessions.') && ++parts === 2) await pause('part');
    if (alias === root) await pause('root');
  };
  try {
    const pending = p.press();
    await tick();
    const entered = arrived;
    await change(p);
    const owner = A.client;
    p.view.message = 'new page';
    gate.resolve();
    await pending;
    assert.ok(entered, phase);
    assert.equal(A.client, owner);
    assert.deepEqual(p.routes, []);
    assert.equal(p.view.adding, false);
    assert.equal(p.view.busy, false);
    return closes;
  } finally {
    gate.resolve();
    asset.add = add; asset.query = query; net.createHttp = create; A.closePlayback = close;
  }
}
test('success activates the named user, retains the other account and clears routes after replacement', async () => {
  const p = await page();
  const order = [];
  A.closePlayback = async () => order.push(A.client.session.userId);
  A.subscribeAccount(() => order.push(A.client.session.userId));
  h.queue.push(info(), valid());
  await p.press();
  assert.deepEqual(order, ['a', 'b']);
  assert.equal(A.client.session.userName, 'Updated name');
  assert.equal((await S.load()).userName, 'Updated name');
  assert.equal((await S.get('server_a')).userId, 'a');
  assert.deepEqual(p.routes, ['pages/Index', 'clear']);
  assert.equal(p.view.busy, false);
  assert.equal(h.requests.length, 2);
});
test('offline choice does not issue a validation request', async () => {
  const p = await page({ offline: true });
  await p.press();
  assert.equal(h.requests.length, 0);
  assert.equal(A.client.session.userId, 'b');
  assert.equal(A.experience.snapshot().offline, true);
});
for (const autoCache of [true, false]) test('network failure respects auto-cache ' + autoCache, async () => {
  const p = await page();
  NetworkPolicy.publish(Object.assign(new NetworkOptions(), { autoCache }));
  h.queue.push(unavailable());
  await p.press();
  assert.equal(A.client.session.userId, autoCache ? 'b' : 'a');
  assert.equal(h.requests.length, 1);
  if (!autoCache) {
    assert.equal(p.view.message, 'network_failed');
    assert.deepEqual(bytes(), p.before);
  }
});
for (const status of [401, 403]) test('current ' + status + ' opens only the saved login form', async () => {
  const p = await page();
  p.view.password = 'fixture';
  h.queue.push(info(), reply({}, status));
  await p.press();
  assert.equal(A.client, p.owner);
  assert.deepEqual(bytes(), p.before);
  assert.deepEqual(p.routes, []);
  assert.equal(p.view.adding, true);
  assert.equal(p.view.username, p.row.userName);
  assert.equal(p.view.server, p.row.address);
  assert.equal(p.view.password, '');
  assert.equal(p.view.busy, false);
});
test('wrong response identity never falls back to cached credentials', async () => {
  const p = await page();
  h.queue.push(info(), reply({ Id: 'other' }));
  await p.press();
  assert.equal(p.view.message, 'login_response_invalid');
  assert.equal(A.client, p.owner);
  assert.deepEqual(bytes(), p.before);
});
test('active row cannot be selected even if its disabled callback is invoked', async () => {
  const p = await page({ active: true });
  assert.equal(p.control.attrs.enabled[0], false);
  await p.press();
  assert.equal(h.requests.length, 0);
  assert.deepEqual(bytes(), p.before);
});
for (const [event, change] of [
  ['hide', p => p.view.onPageHide()],
  ['return after hide', p => { p.view.onPageHide(); p.view.visible = true; p.view.addressClient = p.owner; }],
  ['new client', () => h.activate('c')],
  ['locked page', p => { p.view.locked = true; }],
  ['removed row', p => { p.view.accounts = []; }],
  ['renamed row', p => { p.row.userName = 'changed'; }],
  ['replaced key', p => { p.row.key = 'server_a'; }],
  ['editor active', p => { p.view.editingId = 'server'; }],
  ['login form active', p => { p.view.adding = true; }]
]) test('old button does nothing after ' + event, async () => {
  const p = await page();
  h.queue.push(info(), valid());
  change(p);
  const owner = A.client;
  p.view.message = 'elsewhere';
  await p.press();
  assert.equal(h.requests.length, 0);
  assert.equal(A.client, owner);
  assert.deepEqual(bytes(), p.before);
  assert.equal(p.view.message, 'elsewhere');
  assert.deepEqual(p.routes, []);
});
for (const phase of ['read', 'http1', 'http2', 'close', 'part', 'root']) {
  for (const [name, change] of [
    ['hide', p => p.view.onPageHide()],
    ['lock', () => { lock.locked = true; }],
    ['lock and unlock', cycle],
    ['new client', () => h.activate('c')]
  ]) test(phase + ' invalidated by ' + name, async () => {
    const p = await page();
    h.queue.push(info(), valid());
    const closes = await hold(p, phase, change);
    assert.deepEqual(bytes(), p.before);
    assert.equal(p.view.message, 'new page');
    assert.equal(h.requests.length, phase === 'read' ? 0 : phase === 'http1' ? 1 : 2);
    assert.equal(closes, ['read', 'http1', 'http2'].includes(phase) ? 0 : 1);
  });
}
for (const phase of ['http1', 'http2', 'close']) {
  for (const [name, change] of [
    ['account removed', () => S.remove('server_b')],
    ['login renewed', renew],
    ['server removed', () => S.removeServer('server')],
    ['profile changed', async () => { const [server] = await S.servers(); await S.updateServer({ ...server, name: 'New' }); }]
  ]) test(phase + ' prevents overwriting a vault with ' + name, async () => {
    const p = await page();
    h.queue.push(info(), valid());
    let after;
    const closes = await hold(p, phase, async () => { await change(p); after = bytes(); });
    assert.deepEqual(bytes(), after);
    assert.equal(closes, phase === 'close' ? 1 : 0);
    assert.equal(h.requests.length, phase === 'http1' ? 1 : 2);
    if (name === 'login renewed') assert.equal((await S.get('server_b')).token, 'replacement');
  });
}
for (const [name, change] of [
  ['client switch', () => h.activate('c')],
  ['service lock', () => { lock.locked = true; }],
  ['credential renewal', renew]
]) test('401 after ' + name + ' does not open reauthentication', async () => {
  const p = await page();
  h.queue.push(info(), reply({}, 401));
  p.view.password = 'untouched';
  const closes = await hold(p, 'http2', change);
  assert.equal(p.view.password, 'untouched');
  assert.equal(closes, 0);
});
test('a matching server at a saved backup address can become preferred', async () => {
  const p = await page({ addresses: ['https://example.invalid/jellyfin', backup] });
  h.queue.push(info(), unavailable(), info(), valid());
  await p.press();
  assert.equal(h.requests.length, 4);
  assert.equal(A.client.session.server, backup);
  assert.equal((await S.load()).server, backup);
  assert.equal((await S.servers())[0].preferred, backup);
  assert.deepEqual(p.routes, ['pages/Index', 'clear']);
  p.view.onPageHide();
  h.queue.push(valid());
  await A.client.validateAccount();
  assert.equal(h.requests.length, 5);
});
test('expiry during public backup probe prevents the authenticated retry', async () => {
  const p = await page({ addresses: ['https://example.invalid/jellyfin', backup] });
  h.queue.push(info(), unavailable(), info(), valid());
  const closes = await hold(p, 'http3', row => row.view.onPageHide());
  assert.equal(h.requests.length, 3);
  assert.deepEqual(bytes(), p.before);
  assert.equal(closes, 0);
});
test('stale displayed profile rejects before the first request', async () => {
  const p = await page();
  const [server] = await S.servers();
  await S.updateServer({ ...server, name: 'New' });
  const saved = bytes();
  h.queue.push(info(), valid());
  await p.press();
  assert.equal(h.requests.length, 0);
  assert.deepEqual(bytes(), saved);
  assert.equal(A.client, p.owner);
});
test('selection waiting behind another vault job cannot start after leaving', async () => {
  const p = await page(), gate = h.deferred();
  const job = S.run(() => gate.promise);
  h.queue.push(info(), valid());
  const pending = p.press();
  await tick();
  p.view.onPageHide();
  gate.resolve();
  await Promise.all([job, pending]);
  assert.deepEqual(bytes(), p.before);
  assert.equal(h.requests.length, 0);
  assert.equal(p.view.busy, false);
});
test('repeated clicks do not overlap credential switches and logout stays serialized', async () => {
  const p = await page(), gate = h.deferred();
  let closes = 0;
  h.queue.push(info(), valid());
  A.closePlayback = async () => { closes++; await gate.promise; };
  const pending = p.press();
  await tick();
  const second = p.press();
  const blocked = A.logout().then(() => '', e => e.message);
  gate.resolve();
  await Promise.all([pending, second]);
  assert.equal(await blocked, 'account_switching');
  assert.equal(closes, 1);
  assert.deepEqual(p.routes, ['pages/Index', 'clear']);
});
test('storage failure releases both locks, fresh selection can succeed', async () => {
  const p = await page(), add = asset.add;
  h.queue.push(info(), valid(), info(), valid());
  asset.add = async attrs => {
    if (new TextDecoder().decode(attrs.get('alias')) === root) throw Error('disk');
    await add(attrs);
  };
  try { await p.press(); } finally { asset.add = add; }
  assert.equal(p.view.message, 'session_save_failed');
  assert.equal(A.client, p.owner);
  assert.deepEqual(bytes(), p.before);
  assert.equal(A.accountBusy, false);
  assert.equal(p.view.busy, false);
  await p.press();
  assert.equal(A.client.session.userId, 'b');
  assert.deepEqual(p.routes, ['pages/Index', 'clear']);
});
test('return from old selection cannot release the new page busy state', async () => {
  const p = await page(), gate = h.deferred();
  h.queue.push(info(), valid());
  A.closePlayback = () => gate.promise;
  const pending = p.press();
  await tick();
  p.view.onPageHide();
  p.view.visible = true; p.view.busy = true; p.view.message = 'new';
  gate.resolve();
  await pending;
  assert.equal(p.view.busy, true);
  assert.equal(p.view.message, 'new');
  assert.deepEqual(bytes(), p.before);
});
test('download restoration for an old account cannot pump or navigate a replacement', async () => {
  const p = await page(), gate = h.deferred();
  const restore = A.restoreDownloads, pump = A.pumpDownloads;
  let restoring = false, pumps = 0;
  A.restoreDownloads = async () => { restoring = true; await gate.promise; };
  A.pumpDownloads = async () => { pumps++; };
  h.queue.push(info(), valid());
  try {
    const pending = p.press();
    await tick();
    const replacement = h.activate('c');
    gate.resolve();
    await pending;
    assert.ok(restoring);
    assert.equal(A.client, replacement);
    assert.deepEqual(p.routes, []);
    assert.equal(pumps, 0);
  } finally { gate.resolve(); A.restoreDownloads = restore; A.pumpDownloads = pump; }
});
test('a replacement session during router replace keeps its navigation stack', async () => {
  const p = await page({ onReplace: () => h.activate('c') });
  h.queue.push(info(), valid());
  await p.press();
  assert.deepEqual(p.routes, ['pages/Index']);
  assert.equal(A.client.session.userId, 'c');
});
async function main() {
  for (const { name, run } of tests) {
    h.reset();
    NetworkPolicy.publish(new NetworkOptions());
    await run();
    assert.equal(A.accountBusy, false);
    assert.equal(h.assets.get(pin).toString(), 'fixture-pin');
    console.log('PASS ' + name);
  }
  console.log(tests.length + ' saved account switch tests passed. Asset, UI platform and network are fixtures.');
}
main().catch(error => { console.error(error); process.exitCode = 1; });
