// Real account transaction, HTTP and Asset code; SDK-built controls, isolated platform adapters.
const assert = require('node:assert/strict');
const h = require('./feature-regression.test.cjs');
const { AppService: A } = h.load('service/AppService.ets');
const { SessionStore: S } = h.load('service/SessionStore.ets');
const { AppLock } = h.load('service/AppLock.ets');
const first = 'https://example.invalid/jellyfin', second = 'https://backup.invalid/proxy';
const profile = () => ({ id: 'server', name: 'Saved server', addresses: [first, second], preferred: first });
const reply = (value, responseCode = 200) => ({ responseCode, result: JSON.stringify(value) });
const info = (id = 'server') => reply({ Id: id, ProductName: 'Jellyfin Server', Version: '10.10.0', ServerName: 'Verified server' });
const user = (id = 'a') => reply({ Id: id, Name: id });
const root = 'cineisle.current.session';
const tests = [], test = (name, action) => tests.push({ name, action });
const settle = async () => { for (let i = 0; i < 8; i++) await new Promise(setImmediate); };
const assets = () => Array.from(h.assets, ([key, value]) => [key, Buffer.from(value).toString('hex')]).sort();
const parsed = () => h.requests.map(r => ({ url: new URL(r.url), options: r.options }));
async function setup() {
  const c = h.activate(); c.session.addresses = [first, second]; c.session.serverName = 'Saved server';
  await S.save(c.session); await S.updateServer(profile()); return c;
}
function render(extra = {}, scale = 1) {
  const p = profile(), calls = [], service = { client: { session: { serverId: 'server', userId: 'a', server: first } } };
  service.switchServerAddress = async (id, address, allowed) => {
    assert.equal(allowed(), true); calls.push({ id, address });
    service.client = { session: { serverId: id, userId: 'a', server: address } }; return service.client;
  };
  const value = require('./brand-forms.test.cjs').render('Accounts', { servers: [p], accounts: [], appService: service, addressClient: service.client, ...extra }, scale);
  return { ...value, service, calls, profile: p };
}
const choice = v => require('./brand-forms.test.cjs').flat(v.roots)
  .find(n => n.type === 'Select' && n.attrs.accessibilityText?.[0] === 'app.string.current_server_address');
const routes = v => v.events.filter(e => e[0] === 'route');

for (const scale of [1, 2]) test('SDK active-server selector switches the saved address and returns home at ' + scale + 'x', async () => {
  const v = render({}, scale), c = choice(v); assert.ok(c); assert.equal(c.attrs.selected[0], 0); assert.equal(c.attrs.width[0], '100%');
  c.attrs.onSelect[0](1); await settle(); assert.deepEqual(v.calls, [{ id: 'server', address: second }]);
  assert.deepEqual(routes(v), [['route', 'pages/Index']]); assert.equal(v.view.busy, false);
});
test('SDK omits selection for a single-address server', async () => {
  const v = render({ servers: [{ ...profile(), addresses: [first] }] }); assert.equal(choice(v), undefined);
});
test('SDK does not offer another server addresses with the current credentials', async () => {
  const v = render({ servers: [{ ...profile(), id: 'other' }] }); assert.equal(choice(v), undefined);
});
test('SDK PIN hides address selection', async () => { assert.equal(choice(render({ locked: true })), undefined); });
test('SDK pending operation disables address selection', async () => { assert.equal(choice(render({ busy: true })).attrs.enabled[0], false); });
for (const index of [0, -1, 2, 0.5, NaN, Infinity]) test('SDK ignores the current or invalid address index ' + index, async () => {
  const v = render(); await choice(v).attrs.onSelect[0](index); assert.equal(v.calls.length, 0); assert.equal(routes(v).length, 0);
});
for (const change of ['hide', 'PIN', 'permit', 'busy', 'account', 'same-server-user', 'same-account-client', 'profile', 'editing', 'adding']) test('captured SDK selection rechecks ownership after ' + change, async () => {
  const v = render(), select = choice(v).attrs.onSelect[0];
  if (change === 'hide') v.view.onPageHide();
  if (change === 'PIN') v.view.locked = true;
  if (change === 'permit') v.AppLock.permit = () => false;
  if (change === 'busy') v.view.busy = true;
  if (change === 'account') v.service.client = { session: { serverId: 'other', userId: 'a', server: first } };
  if (change === 'same-server-user') v.service.client = { session: { serverId: 'server', userId: 'b', server: first } };
  if (change === 'same-account-client') v.service.client = { session: { serverId: 'server', userId: 'a', server: first } };
  if (change === 'profile') v.view.servers = [];
  if (change === 'editing') v.view.editingId = 'server';
  if (change === 'adding') v.view.adding = true;
  await select(1); assert.equal(v.calls.length, 0); assert.equal(routes(v).length, 0);
});
test('SDK retained card callback accepts an equivalent reloaded saved profile', async () => {
  const v = render(), select = choice(v).attrs.onSelect[0];
  v.view.servers = [profile()]; select(1); await settle();
  assert.deepEqual(v.calls, [{ id: 'server', address: second }]); assert.equal(routes(v).length, 1);
});
for (const addresses of [[second, first], [first, 'https://changed.invalid']]) test('SDK old card refuses a changed saved address list ' + addresses.join(','), async () => {
  const v = render(), select = choice(v).attrs.onSelect[0];
  v.view.servers = [{ ...profile(), addresses }]; select(1); await settle();
  assert.equal(v.calls.length, 0); assert.equal(routes(v).length, 0);
});
test('SDK blocks duplicate selection while the service is pending', async () => {
  const v = render(), pending = h.deferred(); let calls = 0;
  v.service.switchServerAddress = async () => { ++calls; return pending.promise; };
  const select = choice(v).attrs.onSelect[0], running = select(1); await select(1);
  assert.equal(calls, 1); assert.equal(v.view.busy, true); v.service.client = { session: { serverId: 'server', userId: 'a', server: second } };
  pending.resolve(v.service.client); await running; await settle(); assert.equal(v.view.busy, false); assert.equal(routes(v).length, 1);
});
for (const change of ['hide', 'PIN', 'account']) test('SDK late completion cannot navigate after ' + change, async () => {
  const v = render(), pending = h.deferred(); v.service.switchServerAddress = () => pending.promise;
  const running = choice(v).attrs.onSelect[0](1), selected = { session: { serverId: 'server', userId: 'a', server: second } };
  if (change === 'hide') v.view.onPageHide();
  if (change === 'PIN') v.view.locked = true;
  v.service.client = change === 'account' ? { session: { serverId: 'other', userId: 'b' } } : selected;
  pending.resolve(selected); await running; await settle(); assert.equal(routes(v).length, 0);
});
test('SDK exposes a current switch failure and keeps the selected address unchanged', async () => {
  const v = render(); v.service.switchServerAddress = async () => { throw Error('server_identity_mismatch'); };
  choice(v).attrs.onSelect[0](1); await settle(); assert.equal(v.view.message, 'server_identity_mismatch'); assert.equal(v.service.client.session.server, first); assert.equal(routes(v).length, 0);
});
test('actual SDK selection drives the real HTTP validation and Asset transaction', async () => {
  await setup(); const servers = await S.servers(); h.queue.push(info(), user());
  const v = require('./brand-forms.test.cjs').render('Accounts', { servers, accounts: [], appService: A, addressClient: A.client });
  choice(v).attrs.onSelect[0](1); await settle();
  assert.equal(h.requests.length, 2); assert.equal((await S.load()).server, second);
  assert.deepEqual(routes(v), [['route', 'pages/Index']]); assert.equal(v.view.busy, false);
});
test('a rejected home route keeps the committed address active and the editor usable', async () => {
  await setup();
  const recorded = [], router = {
    replaceUrl: async r => { recorded.push(r.url); throw Error('route-failure'); },
    clear: () => recorded.push('clear')
  };
  h.queue.push(info(), user());
  const v = require('./brand-forms.test.cjs').render('Accounts', {
    servers: await S.servers(), accounts: await S.list(), appService: A, sessionStore: S,
    addressClient: A.client, router, visible: true, locked: false
  });
  choice(v).attrs.onSelect[0](1);
  await settle();
  assert.equal((await S.load()).server, second);
  assert.equal(v.view.message, 'route-failure');
  assert.equal(v.view.busy, false);
  assert.equal(v.view.addressClient === A.client, true, 'address selection left the previous client on screen');
  assert.equal(v.view.servers[0].preferred, second);
  assert.equal(v.view.accounts[0].address, second);
  assert.deepEqual(recorded, ['pages/Index']);
  assert.equal(h.requests.length, 2);
});
test('address route completion cannot clear another session navigation stack', async () => {
  const calls = [];
  const v = render({ router: {
    replaceUrl: async r => { calls.push(r.url); v.service.client = { session: { userId: 'c' } }; },
    clear: () => calls.push('clear')
  } });
  choice(v).attrs.onSelect[0](1);
  await settle();
  assert.deepEqual(calls, ['pages/Index']);
});
test('SDK navigation rejection reports feedback after a successful address commit', async () => {
  const v = render({ openHome: async () => { throw Error('route-failure'); } });
  choice(v).attrs.onSelect[0](1); await settle();
  assert.equal(v.service.client.session.server, second); assert.equal(v.view.message, 'route-failure'); assert.equal(v.view.busy, false);
});
for (const change of ['hide', 'PIN', 'account']) test('late SDK failure does not overwrite newer feedback after ' + change, async () => {
  const v = render(), pending = h.deferred(); v.service.switchServerAddress = () => pending.promise;
  choice(v).attrs.onSelect[0](1);
  if (change === 'hide') v.view.onPageHide();
  if (change === 'PIN') v.view.locked = true;
  if (change === 'account') v.service.client = { session: { serverId: 'other', userId: 'b' } };
  v.view.message = 'new owner feedback'; pending.reject(Error('late failure')); await settle();
  assert.equal(v.view.message, 'new owner feedback'); assert.equal(routes(v).length, 0);
});
test('explicit switch validates server without token, then the same user only at the selected path', async () => {
  const original = await setup(), data = { local: A.local, snapshot: A.snapshot, experience: A.experience, records: A.downloads };
  A.snapshot.items = [h.film('cached-film')]; A.local.saveSnapshot(A.snapshot);
  h.queue.push(info(), user()); const selected = await A.switchServerAddress('server', second);
  assert.notEqual(selected, original); assert.equal(A.client, selected); assert.equal(selected.session.server, second);
  assert.deepEqual(selected.session.addresses, [first, second]); assert.equal(selected.session.userId, 'a');
  assert.equal(A.local, data.local); assert.equal(A.snapshot, data.snapshot); assert.equal(A.experience, data.experience); assert.equal(A.downloads, data.records); assert.equal(A.snapshot.items[0].Id, 'cached-film');
  const requests = parsed(); assert.deepEqual(requests.map(r => r.url.pathname), ['/proxy/System/Info/Public', '/proxy/Users/Me']);
  assert.ok(requests.every(r => r.url.origin === 'https://backup.invalid' && r.options.method === 'GET'));
  assert.ok(!requests[0].options.header.Authorization.includes('Token=')); assert.ok(requests[1].options.header.Authorization.includes('mock-token'));
  assert.equal((await S.load()).server, second); assert.equal((await S.load()).userId, 'a');
});
test('selected preferred address cold-loads for all users of that server, preserving other server credentials', async () => {
  const c = await setup(); await S.save({ ...c.session, userId: 'b', userName: 'b', token: 'fixture-user-b' });
  await S.save({ ...c.session, serverId: 'other', server: 'https://other.invalid', addresses: ['https://other.invalid'], userId: 'z', token: 'fixture-other' });
  await S.select('server_a'); h.queue.push(info(), user()); await A.switchServerAddress('server', second);
  assert.equal((await S.get('server_b')).server, second); assert.equal((await S.get('server_b')).token, 'fixture-user-b');
  assert.equal((await S.get('other_z')).server, 'https://other.invalid'); assert.equal((await S.get('other_z')).token, 'fixture-other'); assert.equal((await S.load()).userId, 'a');
});
for (const target of ['https://unsaved.invalid', 'https://backup.invalid/other', 'https://backup.invalid/proxy?api_key=fixture', '']) test('unsaved or invalid address refuses HTTP and persistence: ' + target, async () => {
  const c = await setup(), before = assets(); await assert.rejects(A.switchServerAddress('server', target)); assert.equal(A.client, c); assert.deepEqual(assets(), before); assert.equal(h.requests.length, 0);
});
test('wrong server profile refuses credentials before any request', async () => {
  await setup(); await assert.rejects(A.switchServerAddress('other', second), /account_not_found/); assert.equal(h.requests.length, 0);
});
test('selecting the current saved preferred address is an unchanged no-op', async () => {
  const c = await setup(), before = assets(); assert.equal(await A.switchServerAddress('server', first), c); assert.deepEqual(assets(), before); assert.equal(h.requests.length, 0);
});
test('target public identity mismatch never receives the account token', async () => {
  const c = await setup(), before = assets(); h.queue.push(info('different')); await assert.rejects(A.switchServerAddress('server', second), /server_identity_mismatch/);
  assert.equal(h.requests.length, 1); assert.ok(!h.requests[0].options.header.Authorization.includes('Token=')); assert.equal(A.client, c); assert.deepEqual(assets(), before);
});
test('malformed public response is rejected before any authenticated request', async () => {
  const c = await setup(), before = assets(); h.queue.push(reply({ Id: 'server', ProductName: 'Jellyfin Server', Version: null }));
  await assert.rejects(A.switchServerAddress('server', second), /login_response_invalid/);
  assert.equal(h.requests.length, 1); assert.ok(!h.requests[0].options.header.Authorization.includes('Token=')); assert.equal(A.client, c); assert.deepEqual(assets(), before);
});
test('cancellation before validation sends no request and changes no credentials', async () => {
  const c = await setup(), before = assets(); await assert.rejects(A.switchServerAddress('server', second, () => false), /server_address_cancelled/);
  assert.equal(h.requests.length, 0); assert.equal(A.client, c); assert.deepEqual(assets(), before);
});
for (const status of [401, 403, 503]) test('target user HTTP ' + status + ' preserves active client and preference without address fallback', async () => {
  const c = await setup(), before = assets(); h.queue.push(info(), reply({}, status)); await assert.rejects(A.switchServerAddress('server', second));
  assert.equal(h.requests.length, 2); assert.ok(parsed().every(r => r.url.origin === 'https://backup.invalid')); assert.equal(A.client, c); assert.deepEqual(assets(), before);
});
test('wrong user identity is rejected without replacing the current account', async () => {
  const c = await setup(), before = assets(); h.queue.push(info(), user('b')); await assert.rejects(A.switchServerAddress('server', second), /login_response_invalid/); assert.equal(A.client, c); assert.deepEqual(assets(), before);
});
test('playback release failure prevents persistence and releases the operation gate for retry', async () => {
  const c = await setup(), before = assets(); h.queue.push(info(), user()); A.closePlayback = async () => { throw Error('release failure'); };
  await assert.rejects(A.switchServerAddress('server', second), /release failure/); assert.equal(A.client, c); assert.deepEqual(assets(), before);
  A.closePlayback = undefined; h.queue.push(info(), user()); await A.switchServerAddress('server', second); assert.equal((await S.load()).server, second);
});
for (const phase of ['public', 'user', 'close']) test('cancellation at ' + phase + ' keeps the original credentials and stops later effects', async () => {
  const c = await setup(), before = assets(), pending = h.deferred(); let allowed = true, closes = 0;
  A.closePlayback = async () => { ++closes; if (phase === 'close') await pending.promise; };
  if (phase === 'public') h.queue.push(pending.promise); else h.queue.push(info(), phase === 'user' ? pending.promise : user());
  const running = A.switchServerAddress('server', second, () => allowed); await settle(); allowed = false;
  pending.resolve(phase === 'public' ? info() : phase === 'user' ? user() : undefined);
  await assert.rejects(running, /server_address_cancelled/); assert.equal(A.client, c); assert.deepEqual(assets(), before);
  assert.equal(h.requests.length, phase === 'public' ? 1 : 2); assert.equal(closes, phase === 'close' ? 1 : 0);
});
test('PIN during public validation prevents authenticated access and persistence', async () => {
  const c = await setup(), before = assets(), pending = h.deferred(); h.queue.push(pending.promise); const running = A.switchServerAddress('server', second); await settle(); AppLock.locked = true; pending.resolve(info());
  await assert.rejects(running, /server_address_cancelled/); assert.equal(h.requests.length, 1); assert.equal(A.client, c); assert.deepEqual(assets(), before);
});
for (const condition of ['syncing', 'queued', 'downloading', 'mutation', 'PIN']) test('existing ownership gate blocks address switching during ' + condition, async () => {
  const c = await setup(), before = assets(); if (condition === 'syncing') A.syncing = true;
  if (condition === 'queued' || condition === 'downloading') A.downloads = [{ state: condition }];
  if (condition === 'mutation') A.mutations.set('fixture', Promise.resolve()); if (condition === 'PIN') AppLock.locked = true;
  await assert.rejects(A.switchServerAddress('server', second)); assert.equal(A.client, c); assert.equal(h.requests.length, 0); assert.deepEqual(assets(), before);
});
test('overlapping switches share the account exclusion gate', async () => {
  await setup(); const pending = h.deferred(); h.queue.push(pending.promise, user()); const firstSwitch = A.switchServerAddress('server', second); await settle();
  await assert.rejects(A.switchServerAddress('server', second), /account_switching/); assert.equal(h.requests.length, 1); pending.resolve(info()); await firstSwitch; assert.equal((await S.load()).server, second);
});
test('Asset failure before root publication preserves the old client and root', async () => {
  const c = await setup(), before = assets(), api = h.platform.get('@ohos.security.asset'), add = api.add;
  h.queue.push(info(), user()); api.add = async () => { throw Error('fixture storage full'); };
  try { await assert.rejects(A.switchServerAddress('server', second), /session_save_failed/); } finally { api.add = add; }
  assert.equal(A.client, c); assert.deepEqual(assets(), before); assert.equal((await S.load()).server, first);
});
test('cancelled multipart Asset write never publishes its new root', async () => {
  await setup(); const before = assets(), api = h.platform.get('@ohos.security.asset'), add = api.add; let allowed = true;
  api.add = async attrs => { await add(attrs); if (new TextDecoder().decode(attrs.get('alias')) !== root) allowed = false; };
  try { await assert.rejects(S.selectAddress('server', second, 'server_a', () => allowed), /server_address_cancelled/); } finally { api.add = add; }
  assert.deepEqual(assets(), before); assert.equal((await S.load()).server, first);
});
test('late cancellation after native root ACK restores the previous vault before publishing a client', async () => {
  const c = await setup(), api = h.platform.get('@ohos.security.asset'), add = api.add; let allowed = true, roots = 0, queuedRead;
  api.add = async attrs => { await add(attrs); if (new TextDecoder().decode(attrs.get('alias')) === root && ++roots === 1) { allowed = false; queuedRead = S.get('server_a'); } };
  h.queue.push(info(), user());
  try { await assert.rejects(A.switchServerAddress('server', second, () => allowed), /server_address_cancelled/); } finally { api.add = add; }
  assert.equal(roots, 2); assert.equal((await queuedRead).server, first); assert.equal(A.client, c); assert.equal((await S.load()).server, first); assert.equal((await S.get('server_a')).token, 'mock-token');
});
test('cancellation between store completion and service publication restores the original preference', async () => {
  const c = await setup(), select = S.selectAddress; let allowed = true;
  S.selectAddress = async (...args) => { await select.apply(S, args); allowed = false; }; h.queue.push(info(), user());
  try { await assert.rejects(A.switchServerAddress('server', second, () => allowed), /server_address_cancelled/); } finally { S.selectAddress = select; }
  assert.equal(A.client, c); assert.equal((await S.load()).server, first);
});
test('cancelled restore failure is visible and cannot publish the candidate client', async () => {
  const c = await setup(), api = h.platform.get('@ohos.security.asset'), add = api.add; let allowed = true, committed = false;
  api.add = async attrs => {
    if (committed) throw Error('fixture restore unavailable');
    await add(attrs); if (new TextDecoder().decode(attrs.get('alias')) === root) { committed = true; allowed = false; }
  };
  h.queue.push(info(), user());
  try { await assert.rejects(A.switchServerAddress('server', second, () => allowed), /session_save_failed/); } finally { api.add = add; }
  assert.equal(A.client, c); assert.equal(A.client.session.server, first);
  // The native restore failed: durable state is uncertain, never reported as a completed switch.
  assert.equal((await S.load()).server, second);
});
for (const args of [['server', second, 'server_b'], ['server', 'https://unsaved.invalid', 'server_a']]) test('storage rejects a stale active identity or an unsaved target: ' + args.join(' '), async () => {
  await setup(); const before = assets(); await assert.rejects(S.selectAddress(...args, () => true)); assert.deepEqual(assets(), before);
});
test('old recovery during explicit validation cannot overwrite the chosen preference', async () => {
  const c = await setup(), pending = h.deferred(); h.queue.push(pending.promise, user()); const running = A.switchServerAddress('server', second); await settle();
  c.transport.endpointChanged(first); pending.resolve(info()); await running; c.transport.endpointChanged(first); await settle();
  assert.equal(A.client.session.server, second); assert.equal((await S.load()).server, second);
});
test('normal endpoint recovery remains remembered outside account operations', async () => {
  const c = await setup(); c.transport.endpointChanged(second); await settle(); assert.equal((await S.load()).server, second);
});
test('failed explicit validation restores normal recovery persistence after the account gate releases', async () => {
  const c = await setup(); h.queue.push(info('different')); await assert.rejects(A.switchServerAddress('server', second));
  c.transport.endpointChanged(second); await settle(); assert.equal((await S.load()).server, second);
});

// Drive the Settings entry and its restricted list using the SDK-generated controls.
const forms = require('./brand-forms.test.cjs');
const plain = v => JSON.parse(JSON.stringify(v));
const nodes = page => forms.flat(page.roots);
const buttons = (page, key) => nodes(page).filter(n => n.type === 'Button' &&
  n.attrs.accessibilityText?.[0] === 'app.string.' + key);
const redraw = page => { page.roots.length = 0; page.view.initialRender(); };
async function press(control) {
  assert.ok(control, 'missing control');
  await control.attrs.onClick[0]();
  await settle();
}
function settingsPage(pushUrl) {
  const ui = forms.render('Settings', { appService: A, appLock: AppLock, deviceVisible: true, locked: false,
    router: { pushUrl } });
  ui.view.aboutToAppear();
  ui.view.initialRender();
  return ui;
}
test('Settings opens one current address list and passes no endpoint or account data', async () => {
  await setup();
  const requests = [], gate = h.deferred();
  const ui = settingsPage(r => { requests.push(r); return gate.promise; });
  const action = forms.button(ui, 'current_server_address');
  assert.ok(action, 'missing address entry in Settings');
  const firstTap = press(action);
  try {
    await press(action);
    await press(forms.button(ui, 'switch_server_user'));
    assert.deepEqual(plain(requests), [{ url: 'pages/Accounts', params: { switchAddressServerId: 'server' } }]);
  } finally { gate.resolve(); await firstTap; }
});
for (const event of ['lock', 'hide', 'replacement']) test('stale Settings address entry after ' + event, async () => {
  await setup();
  const requests = [], ui = settingsPage(async r => requests.push(r));
  const action = forms.button(ui, 'current_server_address');
  if (event === 'lock') { ui.view.locked = true; ui.view.deviceLockChanged(); ui.view.locked = false; }
  if (event === 'hide') { ui.view.onPageHide(); ui.view.deviceVisible = true; }
  if (event === 'replacement') h.activate('b');
  await press(action);
  assert.deepEqual(requests, []);
});
const foreign = 'https://other.invalid/media', third = 'https://third.invalid/private';
async function addressPage({ id = 'server', scale = 1, reject = false, mixed = false } = {}) {
  const client = await setup();
  await S.save({ ...client.session, serverId: 'other', server: foreign, addresses: [foreign], serverName: 'Other' });
  await S.save(client.session);
  const calls = [], params = [];
  const router = {
    getParams: () => ({ switchAddressServerId: id, quick: true, server: foreign,
      ...(mixed ? { switchUserServerId: 'server' } : {}) }),
    replaceUrl: async r => { calls.push(r.url); params.push(r.params); if (reject && calls.length === 1) throw Error('route-failure'); },
    clear: () => calls.push('clear')
  };
  const ui = forms.render('Accounts', { appService: A, appLock: AppLock, sessionStore: S, router,
    strings: { text: k => k, errorText: e => e.message }, locked: false, viewportWidth: 320, viewportHeight: scale === 2 ? 280 : 800 }, scale);
  const page = ui.view;
  page.aboutToAppear();
  page.onPageShow();
  await settle();
  redraw(ui);
  for (const name of ['manage_addresses', 'remove_saved_server', 'reset_saved_accounts', 'login',
    'add_account_server', 'switch_server_user', 'add_server_user']) assert.equal(forms.button(ui, name), undefined, name);
  assert.equal(page.quickEntry, false);
  assert.deepEqual(plain(page.accounts), []);
  return { ui, page, calls, params, client, before: assets() };
}
for (const scale of [1, 2]) test('current server list displays complete paths and protects the active address at ' + scale + 'x', async () => {
  const { ui, page } = await addressPage({ scale });
  const texts = nodes(ui).filter(n => n.type === 'Text').map(n => n.args[0]);
  assert.deepEqual(plain(page.servers.map(p => p.id)), ['server']);
  assert.ok(texts.includes(first) && texts.includes(second) && !texts.includes(foreign));
  assert.equal(buttons(ui, 'switch_account').length, 1);
  assert.equal(buttons(ui, 'tab_home').length, 1);
  assert.equal(buttons(ui, 'remove').length, 1);
  assert.equal(buttons(ui, 'add_server_address').length, 1);
  assert.equal(h.requests.length, 0);
});
for (const id of ['other', '', null, 1, ['server'], 'ambiguous']) test('rejects invalid address scope ' + JSON.stringify(id), async () => {
  const { ui, page } = await addressPage(id === 'ambiguous' ? { mixed: true } : { id });
  assert.deepEqual(plain(page.servers), []);
  for (const key of ['add_server_address', 'switch_account', 'tab_home', 'remove']) assert.equal(forms.button(ui, key), undefined);
  assert.equal(h.requests.length, 0);
});
test('connected address opens home without touching credentials or making a request', async () => {
  const { ui, calls, client, before } = await addressPage();
  await press(forms.button(ui, 'tab_home'));
  assert.deepEqual(calls, ['pages/Index', 'clear']);
  assert.deepEqual(assets(), before);
  assert.equal(A.client, client);
  assert.equal(h.requests.length, 0);
});
test('selecting a backup probes before sending credentials, updates the vault, and recovers from navigation failure', async () => {
  const { ui, calls, page } = await addressPage({ reject: true });
  h.queue.push(info(), user());
  await press(forms.button(ui, 'switch_account'));
  assert.deepEqual(calls, ['pages/Index']);
  assert.equal(page.message, 'route-failure');
  assert.equal(A.client.session.server, second);
  assert.equal((await S.load()).server, second);
  assert.deepEqual(parsed().map(r => [r.url.pathname, r.options.header.Authorization.includes('Token=')]),
    [['/proxy/System/Info/Public', false], ['/proxy/Users/Me', true]]);
  redraw(ui);
  await press(forms.button(ui, 'tab_home'));
  assert.deepEqual(calls, ['pages/Index', 'pages/Index', 'clear']);
  assert.equal(h.requests.length, 2);
});
test('a mismatched server is never sent credentials on selection', async () => {
  const { ui, calls, client, before, page } = await addressPage();
  h.queue.push(info('other'));
  await press(forms.button(ui, 'switch_account'));
  assert.deepEqual(assets(), before);
  assert.equal(A.client, client);
  assert.equal(page.message, 'server_identity_mismatch');
  assert.deepEqual(calls, []);
  assert.equal(h.requests.length, 1);
  assert.ok(!parsed()[0].options.header.Authorization.includes('Token='));
});
async function enterAddress(ui, address = third) {
  await press(forms.button(ui, 'add_server_address'));
  redraw(ui);
  const inputs = nodes(ui).filter(n => n.type === 'TextInput');
  assert.equal(inputs.length, 1);
  inputs[0].attrs.onChange[0](address);
  redraw(ui);
  return forms.button(ui, 'save');
}
test('adds a verified backup without changing the active address, account or other server', async () => {
  const { ui, client, calls, page } = await addressPage();
  const save = await enterAddress(ui, third + '/');
  h.queue.push(info());
  await press(save);
  assert.equal(h.requests.length, 1);
  assert.ok(!parsed()[0].options.header.Authorization.includes('Token='));
  assert.deepEqual(plain(page.servers[0].addresses), [first, second, third]);
  assert.deepEqual(plain((await S.load()).addresses), [first, second, third]);
  assert.deepEqual(plain((await S.servers()).find(p => p.id === 'other').addresses), [foreign]);
  assert.equal(A.client, client);
  assert.equal(client.session.server, first);
  assert.equal(page.adding, false);
  assert.deepEqual(calls, []);
});
test('adding the wrong server keeps the draft for correction and cancel discards it', async () => {
  const { ui, page, before } = await addressPage();
  const save = await enterAddress(ui);
  h.queue.push(info('other'));
  await press(save);
  assert.equal(page.message, 'server_identity_mismatch');
  assert.equal(page.server, third);
  assert.deepEqual(assets(), before);
  redraw(ui);
  await press(forms.button(ui, 'cancel'));
  assert.equal(page.server, '');
  assert.equal(page.adding, false);
  assert.equal(h.requests.length, 1);
});
test('backup removal covers cancellation and exactly the chosen row, without HTTP', async () => {
  const { ui, before, page } = await addressPage();
  const remove = forms.button(ui, 'remove');
  await press(remove);
  const dialog = () => ui.events.findLast(e => e[0] === 'customDialog')[1].data;
  assert.equal(dialog().message, second);
  dialog().actions[0].action();
  await dialog().actions[1].action();
  assert.deepEqual(assets(), before);
  await press(remove);
  await dialog().actions[1].action();
  await settle();
  assert.deepEqual(plain((await S.load()).addresses), [first]);
  assert.deepEqual(plain(page.servers[0].addresses), [first]);
  redraw(ui);
  assert.equal(buttons(ui, 'remove').length, 0);
  assert.equal(buttons(ui, 'switch_account').length, 0);
  assert.equal(buttons(ui, 'add_server_address').length, 1);
  assert.equal(h.requests.length, 0);
});
async function invalidate(page, event) {
  if (event === 'lock') {
    page.locked = true; page.removalLockChanged();
    page.locked = false; page.removalLockChanged();
  } else if (event === 'hide') {
    page.onPageHide();
    page.onPageShow();
  } else h.activate('b');
  await settle();
}
for (const event of ['lock', 'hide', 'same-server replacement']) {
  test('old address rows cannot act after ' + event, async () => {
    const { ui, before, calls, page } = await addressPage();
    const change = forms.button(ui, 'switch_account'), add = forms.button(ui, 'add_server_address');
    const remove = forms.button(ui, 'remove'), home = forms.button(ui, 'tab_home');
    await press(remove);
    const prompt = ui.events.findLast(e => e[0] === 'customDialog')[1].data;
    await invalidate(page, event);
    await prompt.actions[1].action();
    for (const control of [remove, change, add, home]) await press(control);
    assert.equal(page.adding, false);
    assert.equal(ui.events.filter(e => e[0] === 'customDialog').length, 1);
    assert.deepEqual(assets(), before);
    assert.deepEqual(calls, []);
    assert.equal(h.requests.length, 0);
  });
  for (const kind of ['add', 'switch']) test('delayed ' + kind + ' is cancelled on ' + event, async () => {
    const { ui, before, calls, page } = await addressPage();
    const action = kind === 'add' ? await enterAddress(ui) : forms.button(ui, 'switch_account');
    const gate = h.deferred();
    h.queue.push(gate.promise);
    const pending = press(action);
    await settle();
    try {
      assert.equal(h.requests.length, 1);
      await invalidate(page, event);
    } finally { gate.resolve(info()); await pending; await settle(); }
    assert.equal(h.requests.length, 1);
    assert.deepEqual(calls, []);
    assert.deepEqual(assets(), before);
    assert.equal(page.busy, false);
  });
}

test('compact removal shows the complete path with cancel first and confirms the chosen backup', async () => {
  const { ui, before } = await addressPage({ scale: 2 });
  await press(forms.button(ui, 'remove'));
  const dialog = ui.events.findLast(e => e[0] === 'customDialog')[1];
  assert.equal(dialog.data.message, second);
  assert.equal(dialog.data.actions[0].value, 'cancel');
  assert.equal(dialog.data.actions[1].value, 'remove');
  assert.deepEqual(assets(), before);
  dialog.data.choose(1);
  await settle();
  assert.ok(ui.events.some(e => e[0] === 'closeCustomDialog' && e[1] === dialog));
  assert.deepEqual(plain((await S.load()).addresses), [first]);
});
test('load failure can retry without listing accounts or making a request', async () => {
  const { ui, page, before } = await addressPage();
  const servers = S.servers, list = S.list;
  let reads = 0;
  try {
    S.list = async () => { reads++; return []; };
    S.servers = async () => { throw Error('unreadable'); };
    await page.reload();
    redraw(ui);
    assert.equal(page.message, 'unreadable');
    assert.equal(buttons(ui, 'add_server_address').length, 0);
    S.servers = servers;
    await press(forms.button(ui, 'retry'));
    assert.equal(page.message, '');
    assert.equal(reads, 0);
    assert.deepEqual(plain(page.servers.map(p => p.id)), ['server']);
    assert.deepEqual(assets(), before);
    assert.equal(h.requests.length, 0);
  } finally { S.servers = servers; S.list = list; }
});
test('cancelled address controls cannot submit a newly opened draft', async () => {
  const { ui, page, before } = await addressPage();
  const staleSave = await enterAddress(ui);
  const input = nodes(ui).find(n => n.type === 'TextInput');
  await press(forms.button(ui, 'cancel'));
  redraw(ui);
  await enterAddress(ui, third + '/new');
  input.attrs.onChange[0](foreign);
  await press(staleSave);
  assert.equal(page.server, third + '/new');
  assert.deepEqual(assets(), before);
  assert.equal(h.requests.length, 0);
});

test('address entry opens the Home tab once without overwriting the saved More preference', async () => {
  const { ui, calls, params } = await addressPage();
  await press(forms.button(ui, 'tab_home'));
  assert.deepEqual(calls, ['pages/Index', 'clear']);
  const initialize = A.initialize;
  A.initialize = async () => {};
  try {
    A.experience.update(state => { state.tab = 4; });
    const seen = [];
    const visit = async params => {
      h.setRoute(params);
      const index = h.page();
      index.load = async () => { seen.push(index.tab); };
      await index.aboutToAppear();
    };
    await visit(params[0]);
    await visit({});
    await visit({ openHome: 'true' });
    assert.deepEqual(seen, [1, 4, 4]);
    assert.equal(A.experience.snapshot().tab, 4);
  } finally { A.initialize = initialize; h.setRoute({}); }
});

(async () => {
  const selected = process.argv[2], cases = selected ? tests.filter(t => t.name === selected) : tests; assert.ok(cases.length);
  for (const t of cases) { h.reset(); A.mutations.clear(); await t.action(); console.log('PASS ' + t.name); }
  console.log(cases.length + ' server address switch tests passed. SDK/HTTP/Asset fixtures do not prove device or real Jellyfin acceptance.');
})().catch(e => { console.error(e); process.exitCode = 1; });
