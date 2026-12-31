// Actual SDK builders, server discovery and identity checks. Only HTTP and platform services are fixtures.
const assert = require('node:assert/strict');
const h = require('./feature-regression.test.cjs');
const { render, flat, button } = require('./brand-forms.test.cjs');
h.platform.set('@ohos.url', { URL });
const { manualAddressGroups, needsServerLookup } = h.load('utils/ManualServerAddress.ts');
const { ManualServerLookup } = h.load('service/ManualServerLookup.ets');
const net = h.platform.get('@ohos.net.http');
const original = net.createHttp;
const cases = [];
const test = (name, run) => cases.push({ name, run });
const endpoint = 'edge.invalid';
const current = () => true;
const info = (Id = 'home', extra = {}) => h.response({
  Id, ServerName: 'Home', ProductName: 'Jellyfin Server', Version: '10.10.0', ...extra
});
const down = () => ({ responseCode: 503, result: '{}' });
const tick = () => new Promise(resolve => setImmediate(resolve));
const settle = async () => { for (let i = 0; i < 5; ++i) await tick(); };
const captures = [];
function capture() {
  const slot = h.deferred();
  const item = { ended: 0, resolve: slot.resolve };
  captures.push(item);
  return {
    request(url, options) { Object.assign(item, { url, options }); return slot.promise; },
    destroy() { ++item.ended; }
  };
}
const suffix = '/System/Info/Public';
const secure = ['https://edge.invalid', 'https://edge.invalid:8096', 'https://edge.invalid:8920'];
const plain = ['http://edge.invalid', 'http://edge.invalid:8096'];
function probes(targets, sent = h.requests) {
  assert.deepEqual(sent.map(r => r.url), targets.map(v => v + suffix));
  for (const { options } of sent) {
    assert.equal(options.method, 'GET');
    assert.deepEqual(options.header, { Accept: 'application/json' });
    assert.equal(options.extraData, undefined);
    assert.equal(options.maxLimit, 65536);
  }
  assert.equal(h.assets.size, 0);
}

// Candidate order from the fixed Android Jellyfin SDK 1.4.6, with normalized URL defaults.
for (const [input, expected] of [
  [' edge.invalid ', [secure, plain]],
  ['nas', [['https://nas', 'https://nas:8096', 'https://nas:8920'], ['http://nas', 'http://nas:8096']]],
  ['host:80', [['https://host:80'], ['http://host', 'http://host:8096']]],
  ['host:443', [['https://host', 'https://host:8096', 'https://host:8920'], ['http://host:443']]],
  ['10.8.1.2:8096/media///', [['https://10.8.1.2:8096/media'], ['http://10.8.1.2:8096/media']]],
  ['[::1]:8920/jellyfin', [['https://[::1]:8920/jellyfin'], ['http://[::1]:8920/jellyfin']]],
  ['box:3211/a%20b', [['https://box:3211/a%20b'], ['http://box:3211/a%20b']]],
  ['nas:65535', [['https://nas:65535'], ['http://nas:65535']]]
]) test('preserve ports and path for ' + input, () => assert.deepEqual(manualAddressGroups(input), expected));
for (const value of ['', '   ', 'http://edge.invalid', ' HTTPS://example.com:8920/sub/ ']) {
  test('never broaden empty or explicit inputs ' + value, () => {
    assert.equal(needsServerLookup(value), false);
    assert.throws(() => manualAddressGroups(value), /invalid_server/);
  });
}
for (const [i, value] of [null, '', 'a:b', 'a:', 'a:0', 'a:65536', 'a:1:2', 'ftp://host', 'name:pw@host',
  '//host', 'host?q', 'host#fragment', 'host:9000/path?x', 'host\\x', 'host/path\n', 'host\txyz', 'host/../other',
  'host/%2e./path', 'host/%', '::1', '[1::1::1]', '[xyz]', 'a b', '10.0.0.256', 'x'.repeat(2048)].entries()) {
  test('malformed address prevented before networking ' + i, async () => {
    await assert.rejects(new ManualServerLookup().resolve(value, '', current), /invalid_server/);
    probes([]);
  });
}
test('a valid first TLS result wins and releases all outstanding requests', async () => {
  net.createHttp = capture;
  const pending = new ManualServerLookup().resolve(endpoint, '', current);
  probes(secure, captures);
  captures[2].resolve(info('third'));
  captures[0].resolve(info());
  const selected = await pending;
  assert.deepEqual(selected, { id: 'home', name: 'Home', address: secure[0] });
  assert.ok(captures.every(c => c.ended === 1));
  probes(secure, captures);
});
test('a lower priority fast response waits for higher priority addresses', async () => {
  net.createHttp = capture;
  let done = false;
  const pending = new ManualServerLookup().resolve(endpoint, 'home', current).then(value => { done = true; return value; });
  captures[2].resolve(info()); await tick();
  assert.equal(done, false);
  captures[0].resolve(info('other')); captures[1].resolve(info('home', { Version: '10.7.9' }));
  assert.equal((await pending).address, secure[2]);
  probes(secure, captures);
});
test('only compatible matching servers reach the form, in fallback order', async () => {
  h.queue.push(down(), info('home', { ProductName: 'Not Jellyfin' }), info('other'), down(), info());
  const selected = await new ManualServerLookup().resolve(endpoint + '/proxy', 'home', current);
  assert.equal(selected.address, plain[1] + '/proxy');
  probes([...secure, ...plain].map(s => s + '/proxy'));
});
for (const [failure, error] of [[info('wrong'), 'server_identity_mismatch'], [info('home', { ProductName: null }), 'server_product_invalid'],
  [info('home', { Version: '10.8.0' }), 'server_version_unsupported'], [down(), 'discovery_verify_failed']]) {
  test('preserve an actionable error after discovery ' + error, async () => {
    h.queue.push(failure, down());
    await assert.rejects(new ManualServerLookup().resolve('nas:8096', 'home', current), { message: error });
    probes(['https://nas:8096', 'http://nas:8096']);
  });
}
test('a cancelled batch cannot close or publish into its successor', async () => {
  net.createHttp = capture;
  const lookup = new ManualServerLookup();
  const old = lookup.resolve(endpoint, '', current);
  const latest = lookup.resolve('other:8123', '', current);
  await assert.rejects(old, /discovery_cancelled/);
  assert.equal(captures.length, 4);
  assert.deepEqual(captures.map(c => c.ended), [1, 1, 1, 0]);
  captures[0].resolve(info('stale'));
  captures[3].resolve(info('fresh'));
  assert.equal((await latest).id, 'fresh');
  probes([...secure, 'https://other:8123'], captures);
});
test('timeout covers both waves and releases outstanding HTTP exactly once', async () => {
  net.createHttp = capture;
  const set = global.setTimeout, clear = global.clearTimeout;
  const timers = new Map();
  let index = 0;
  try {
    global.setTimeout = (fn, ms) => { assert.equal(ms, 3500); timers.set(++index, fn); return index; };
    global.clearTimeout = key => timers.delete(key);
    const result = new ManualServerLookup().resolve(endpoint, '', current);
    assert.equal(timers.size, 3);
    for (const timeout of [...timers.values()]) timeout();
    await settle();
    assert.equal(timers.size, 2);
    for (const timeout of [...timers.values()]) timeout();
    await assert.rejects(result, /discovery_verify_timeout/);
    assert.equal(timers.size, 0);
    probes([...secure, ...plain], captures);
    assert.ok(captures.every(c => c.ended === 1));
  } finally { global.setTimeout = set; global.clearTimeout = clear; }
});

for (const address of ['http://nas:8096/proxy', 'https://edge.invalid']) {
  test('returning with ' + address + ' keeps discovery available without another automatic scan', async () => {
    const f = render('ServerDiscoveryPicker', { address, active: true });
    f.view.aboutToAppear();
    f.view.availabilityChanged();
    f.view.visibilityChanged();
    await settle();
    assert.equal(f.view.loaded, false);
    assert.equal(f.events.some(e => e[0] === 'discoveryStart'), false);
    assert.ok(!flat(f.roots).some(n => n.args[0] === 'app.string.server_discovery_hint'));
    await click(f, 'discovery_start');
    assert.equal(f.events.filter(e => e[0] === 'discoveryStart').length, 1);
  });
}
test('clearing a prefilled address admits one fresh LAN scan', async () => {
  const f = render('ServerDiscoveryPicker', { address: 'https://edge.invalid', active: true });
  f.view.aboutToAppear();
  f.view.address = '';
  f.view.addressChanged();
  f.view.availabilityChanged();
  await settle();
  assert.equal(f.events.filter(e => e[0] === 'discoveryStart').length, 1);
});
const manual = f => f.childViews.findLast(v => v.constructor.name === 'ManualServerConnect');
function form(kind, server = 'nas:8096/prefix', scale = 1, overrides = {}) {
  const owner = { session: { serverId: 'home', userId: 'one', server: 'https://saved.invalid' } };
  const options = {
    index: {}, add: {}, quick: { quickEntry: true }, register: { serversOnly: true, registeringServer: true },
    backup: { addressesOnly: true, discoveredId: 'home',
      servers: [{ id: 'home', name: 'Home', addresses: [owner.session.server], preferred: owner.session.server }] }
  }[kind];
  const appService = { client: owner };
  const f = render(kind === 'index' ? 'Index' : 'Accounts', {
    server, adding: true, scopedServerId: 'home', locked: false, ready: true, viewportWidth: 320, viewportHeight: 640,
    appService, ...options, ...overrides
  }, scale);
  f.provider = appService;
  manual(f)?.aboutToAppear();
  return f;
}
async function click(f, label) {
  const b = button(f, label);
  assert.ok(b, 'missing ' + label);
  await b.attrs.onClick[0]();
  await settle();
}
for (const kind of ['index', 'add', 'register', 'backup', 'quick']) {
  test(kind + ' requires a separate user action after filling the resolved address', async () => {
    const f = form(kind, undefined, 2);
    assert.ok(manual(f));
    assert.ok(flat(f.roots).some(n => n.type === 'Scroll'));
    assert.equal(flat(f.roots).filter(n => n.type === 'TextInput').length, 1);
    assert.equal(button(f, 'login'), undefined);
    assert.equal(button(f, 'quick_connect_login'), undefined);
    assert.equal(button(f, 'save'), undefined);
    probes([]);
    h.queue.push(down(), info());
    await click(f, 'connect_server');
    probes(['https://nas:8096/prefix', 'http://nas:8096/prefix']);
    assert.equal(f.view.server, 'http://nas:8096/prefix');
    assert.equal(f.view.discoveredId, 'home');
    assert.equal(f.view.username + f.view.password, '');
    assert.equal(f.events.some(e => ['login', 'saveServer', 'route'].includes(e[0])), false);
    f.roots.length = 0; f.view.initialRender();
    const action = { index: 'login', add: 'save_server_only', quick: 'quick_connect_login', register: 'connect_server', backup: 'save' };
    assert.ok(button(f, action[kind]));
    probes(['https://nas:8096/prefix', 'http://nas:8096/prefix']);
  });
  test(kind + ' full URLs keep the existing explicit address workflow', () => {
    const f = form(kind, 'https://host:9000/path');
    assert.equal(manual(f), undefined);
    probes([]);
  });
}
const directory = f => f.childViews.findLast(v => v.constructor.name === 'PublicUserPicker');
function addressSubmit(f) {
  const input = flat(f.roots).find(n => n.type === 'TextInput');
  assert.equal(input.attrs.enterKeyType?.[0], 2);
  return input.attrs.onSubmit[0];
}
for (const kind of ['index', 'add', 'quick']) {
  test(kind + ' address Go resolves shorthand once without starting a login', async () => {
    const f = form(kind, undefined, 2);
    const submit = addressSubmit(f);
    submit(1);
    probes([]);
    h.queue.push(info());
    submit(2); submit(2);
    await click(f, 'connect_server');
    probes(['https://nas:8096/prefix']);
    assert.equal(f.view.server, 'https://nas:8096/prefix');
    assert.equal(f.view.discoveredId, 'home');
    assert.equal(f.events.some(e => ['login', 'saveServer', 'route'].includes(e[0])), false);
    assert.ok(!f.view.quickCode);
  });
}
for (const kind of ['index', 'add']) {
  test(kind + ' full address Go shares directory loading with the button and keeps credentials local', async () => {
    const gate = h.deferred(), calls = [];
    const server = 'https://edge.invalid';
    const f = form(kind, server, 1, { publicRequest(address, id, allowed) {
      calls.push([address, id, allowed()]);
      return gate.promise;
    } });
    const picker = directory(f);
    picker.aboutToAppear();
    f.view.username = 'Unsent'; f.view.password = 'fixture';
    const submit = addressSubmit(f);
    submit(1);
    assert.deepEqual(calls, []);
    submit(2); submit(2);
    await click(f, 'public_users_load');
    gate.resolve([{ name: 'Bee', id: 'two' }]);
    await settle();
    assert.deepEqual(calls, [[server, '', true]]);
    assert.equal(picker.users[0].name, 'Bee');
    assert.equal(f.view.username, 'Unsent');
    assert.equal(f.view.password, 'fixture');
    assert.equal(f.events.some(e => ['login', 'saveServer', 'route'].includes(e[0])), false);
    probes([]);
  });
  test(kind + ' address Go ignores blocked states and discards results after editing', async () => {
    const gate = h.deferred();
    let calls = 0;
    const f = form(kind, 'https://edge.invalid', 1, { publicRequest() { ++calls; return gate.promise; } });
    const picker = directory(f);
    picker.aboutToAppear();
    const submit = addressSubmit(f);
    for (const key of ['busy', 'locked']) {
      f.view[key] = true; submit(2); f.view[key] = false;
    }
    const visible = kind === 'index' ? 'discoveryVisible' : 'visible';
    f.view[visible] = false; submit(2); f.view[visible] = true;
    assert.equal(calls, 0);
    submit(2);
    assert.equal(calls, 1);
    f.view.changeServer('https://other.invalid');
    gate.resolve([{ name: 'Old', id: 'one' }]);
    await settle();
    assert.equal(picker.loaded, false);
    assert.equal(picker.users.length, 0);
    picker.aboutToDisappear();
    submit(2);
    assert.equal(calls, 1);
  });
}
test('Quick Connect Go needs an explicit address and cannot replace an active code', async () => {
  const gate = h.deferred(), calls = [];
  const f = form('quick', 'https://edge.invalid', 1, { quickConnect: class {
    cancel() {}
    begin(address, id) { calls.push([address, id]); return gate.promise; }
  } });
  const submit = addressSubmit(f);
  submit(1);
  f.view.locked = true; submit(2); f.view.locked = false;
  assert.deepEqual(calls, []);
  submit(2); submit(2);
  await click(f, 'quick_connect_login');
  gate.resolve('123456'); await settle();
  submit(2);
  assert.deepEqual(calls, [['https://edge.invalid', '']]);
  assert.equal(f.view.quickCode, '123456');
  assert.equal(f.events.some(e => ['login', 'route'].includes(e[0])), false);
});

test('scoped backup rejects a different server before save', async () => {
  const f = form('backup');
  h.queue.push(info('other'), down());
  await click(f, 'connect_server');
  assert.equal(f.view.server, 'nas:8096/prefix');
  assert.equal(f.view.discoveredId, 'home');
  assert.ok(manual(f).message);
  probes(['https://nas:8096/prefix', 'http://nas:8096/prefix']);
});
for (const reason of ['edit', 'hide', 'pin', 'account', 'close', 'stop', 'visit']) {
  test('no late publication or new fallback after ' + reason, async () => {
    net.createHttp = capture;
    const f = form(reason === 'visit' ? 'register' : 'index');
    const picker = manual(f);
    const pending = picker.connect();
    await picker.connect();
    probes(['https://nas:8096/prefix'], captures);
    if (reason === 'edit') f.view.changeServer('new.invalid');
    if (reason === 'hide') f.view.discoveryVisible = false;
    if (reason === 'pin') f.AppLock.permit = () => false;
    if (reason === 'account') {
      assert.equal(picker.owner, f.provider.client);
      f.provider.client = { session: { serverId: 'other' } };
      assert.notEqual(picker.owner, f.provider.client);
    }
    if (reason === 'close') picker.aboutToDisappear();
    if (reason === 'visit') ++f.view.pickerVisit;
    if (reason === 'stop') {
      f.roots.length = 0; picker.initialRender();
      await click(f, 'discovery_stop');
      assert.equal(captures[0].ended, 1);
    }
    captures[0].resolve(reason === 'hide' ? down() : info());
    await pending;
    assert.equal(picker.message, '');
    assert.equal(picker.probing, false);
    assert.equal(f.view.discoveredId, '');
    assert.equal(f.view.server, reason === 'edit' ? 'new.invalid' : 'nas:8096/prefix');
    assert.equal(captures[0].ended, 1);
    probes(['https://nas:8096/prefix'], captures);
  });
}
(async () => {
  for (const { name, run } of cases) {
    h.requests.length = 0; h.queue.length = 0; captures.length = 0;
    try { await run(); console.log('PASS', name); }
    catch (e) { console.error('FAIL', name, e); process.exitCode = 1; }
    finally { net.createHttp = original; }
  }
  if (!process.exitCode) console.log(cases.length + ' manual server cases passed. SDK builders with HTTP fixtures.');
})().catch(e => { console.error(e); process.exitCode = 1; });
