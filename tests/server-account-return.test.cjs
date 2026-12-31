// Real store, switch and SDK-generated button callbacks. Asset, router and HTTP are isolated fixtures.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { createHash } = require('node:crypto');
const h = require('./feature-regression.test.cjs');
const { render, flat } = require('./brand-forms.test.cjs');
const { SessionStore: store } = h.load('service/SessionStore.ets');
const { AppService: app } = h.load('service/AppService.ets');
const { AppLock: lock } = h.load('service/AppLock.ets');
const { JellyfinClient: Client } = h.load('service/JellyfinClient.ets');
const { NetworkOptions, NetworkPolicy } = h.load('utils/NetworkOptions.ts');
const asset = h.platform.get('@ohos.security.asset');
const alias = 'cineisle.current.session';
const tests = [];
const test = (name, check) => tests.push({ name, check });
const tick = () => new Promise(resolve => setImmediate(resolve));
const signature = () => [...h.assets].map(([key, data]) =>
  [key, createHash('sha256').update(data).digest('hex')]).sort();
const reply = (value, responseCode = 200) => ({ responseCode, result: JSON.stringify(value) });
const info = () => reply({ Id: 'north', ServerName: 'North', ProductName: 'Jellyfin Server', Version: '10.10.0' });
const verified = () => reply({ Id: 'b', Name: 'Cedar' });
function readVault() {
  const index = JSON.parse(Buffer.from(h.assets.get(alias)).toString());
  const parts = Array.from({ length: index.parts }, (_, i) =>
    Buffer.from(h.assets.get('cineisle.sessions.' + index.generation + '.' + i)));
  return JSON.parse(Buffer.concat(parts).toString());
}
function putFixture(vault) {
  const index = JSON.parse(Buffer.from(h.assets.get(alias)).toString());
  const bytes = Buffer.from(JSON.stringify(vault));
  index.parts = Math.ceil(bytes.length / 1000);
  assert.ok(index.parts <= 64);
  for (let i = 0; i < index.parts; i++) {
    h.assets.set('cineisle.sessions.' + index.generation + '.' + i, bytes.slice(i * 1000, (i + 1) * 1000));
  }
  h.assets.set(alias, Buffer.from(JSON.stringify(index)));
}
const keys = async () => (await store.list()).filter(x => x.active || x.remembered).map(x => x.key).sort();
function user(serverId, userId, userName) {
  return { serverId, userId, userName, serverName: 'Island', deviceId: 'fixture-device',
    server: 'https://' + serverId + '.invalid/media', token: 'fixture-' + serverId + '-' + userId };
}
async function seed() {
  const owner = h.activate('a');
  owner.session.userName = 'Juniper';
  await store.save(user('north', 'a', 'Juniper'));
  const target = user('north', 'b', 'Cedar');
  await store.save(target);
  await store.save(owner.session);
  return { owner, target };
}

test('last explicit selection survives switching between servers with duplicate names and user IDs', async () => {
  await seed();
  assert.deepEqual(await keys(), ['north_b', 'server_a']);
  await store.select('north_a');
  await store.select('server_a');
  assert.deepEqual(await keys(), ['north_a', 'server_a']);
  const list = await store.list();
  assert.equal(list.filter(x => x.active).length, 1);
  assert.ok(list.every(row => !('token' in row) && !('deviceId' in row)));
  assert.equal((await store.load()).serverId, 'server');
  assert.equal((await store.get('north_b')).userName, 'Cedar');
});
test('successful sign-in remembers the server being left, even after a legacy migration', async () => {
  const legacy = user('north', 'b', 'Cedar');
  h.assets.set(alias, Buffer.from(JSON.stringify(legacy)));
  assert.equal((await store.load()).userId, 'b');
  const login = await store.prepareLogin(() => {});
  await login.commit(user('south', 'b', 'Cedar'));
  assert.deepEqual(await keys(), ['north_b', 'south_b']);
  assert.equal((await store.load()).serverId, 'south');
});
test('address edits retain the selection and use only the current preferred address', async () => {
  await seed();
  const address = 'https://replacement.invalid';
  await store.updateServer({ id: 'north', name: 'New', preferred: address, addresses: [address] });
  const selected = (await store.list()).find(row => row.remembered);
  assert.equal(selected.key, 'north_b');
  assert.equal(selected.serverName, 'New');
  assert.equal(selected.address, address);
});
for (const [name, action, expected] of [
  ['remove selected user', () => store.remove('north_b'), ['server_a']],
  ['remove sibling', () => store.remove('north_a'), ['north_b', 'server_a']],
  ['forget server', () => store.removeServer('north'), ['server_a']],
  ['forget active server', () => store.removeServer('server'), ['north_b']],
  ['log out with another saved user', async () => { await store.select('north_b'); await store.clear(); }, ['server_a']]
]) test(name + ' never silently chooses another account', async () => {
  await seed();
  await action();
  assert.deepEqual(await keys(), expected);
  if (name.startsWith('log out')) {
    assert.equal(await store.load(), undefined);
    assert.ok(await store.get('north_a'));
  }
});
for (const [name, value] of [
  ['unextended V2', undefined], ['invalid type', 'north_a'], ['null', null], ['unknown key', ['wrong_a']],
  ['same server twice', ['north_a', 'north_b']], ['duplicate', ['north_b', 'north_b']],
  ['conflict with active server', ['server_a']], ['malformed entry', [1]], ['mixed keys', ['north_b', 'gone_user']]
]) test(name + ' cannot choose a fallback, modify or hide valid credentials', async () => {
  await seed();
  const vault = readVault();
  vault.remembered = value;
  putFixture(vault);
  const old = signature();
  assert.deepEqual(await keys(), ['server_a']);
  assert.equal((await store.get('north_b')).userName, 'Cedar');
  assert.deepEqual(signature(), old);
});
test('optional history cannot reduce the 64000-byte capacity or bypass it', async () => {
  await seed();
  const vault = readVault();
  delete vault.remembered;
  const entry = vault.accounts.find(x => x.serverId === 'north' && x.userId === 'b');
  // The new active key is one byte shorter. Keep fewer spare bytes than a single selection needs.
  entry.token += 'x'.repeat(64000 - Buffer.byteLength(JSON.stringify(vault)));
  putFixture(vault);
  await store.select('north_b');
  assert.equal((await store.load()).token, entry.token);
  assert.equal(readVault().accounts.length, 3);
  assert.deepEqual(await keys(), ['north_b']);
  const before = signature();
  await assert.rejects(store.save({ ...entry, token: entry.token + 'xxxx' }), /account_store_full/);
  assert.deepEqual(signature(), before);
});
test('failure writing the root retains the old choice and all old parts', async () => {
  await seed();
  const before = signature(), add = asset.add;
  asset.add = async attrs => {
    if (new TextDecoder().decode(attrs.get('alias')) === alias) throw Error('fixture failure');
    return add(attrs);
  };
  try { await assert.rejects(store.select('north_a'), /session_save_failed/); }
  finally { asset.add = add; }
  assert.deepEqual(signature(), before);
  assert.deepEqual(await keys(), ['north_b', 'server_a']);
});
test('all locale packs have a single accessible name with one user placeholder', () => {
  const root = 'entry/src/main/resources';
  const files = fs.readdirSync(root).map(n => root + '/' + n + '/element/string.json').filter(f => fs.existsSync(f));
  assert.ok(files.length >= 26);
  for (const file of files) {
    const rows = JSON.parse(fs.readFileSync(file, 'utf8')).string.filter(r => r.name === 'server_continue_as');
    assert.equal(rows.length, 1, file);
    assert.equal(rows[0].value.match(/%./g)?.join(''), '%s', file);
    assert.ok(rows[0].value.replace('%s', '').trim(), file);
  }
});

async function page({ offline = false, scale = 1, empty = false, onReplace } = {}) {
  const { owner, target } = await seed();
  if (offline) {
    const local = app.prepareClient(new Client(target, '10.10.0'));
    local.experience.update(x => { x.offline = true; });
  }
  if (empty) await store.remove('north_b');
  const routes = [], router = {
    getParams: () => ({}), clear: () => routes.push('clear'),
    replaceUrl: async r => { routes.push(r.url); if (onReplace) onReplace(); }
  };
  const strings = { text: (name, ...args) => [name, ...args].join(' '), errorText: e => e.message };
  const ui = render('Accounts', { router, strings, appService: app, sessionStore: store, appLock: lock,
    accounts: await store.list(), servers: await store.servers(), visible: true, locked: false, addressClient: owner,
    busy: false, adding: false, viewportWidth: scale === 2 ? 320 : 720, viewportHeight: 360 }, scale);
  const buttons = flat(ui.roots).filter(n => n.type === 'Button');
  const named = text => buttons.filter(n => n.attrs.accessibilityText?.[0] === text);
  const press = async (label = 'Cedar') => {
    const found = named('server_continue_as ' + label);
    assert.equal(found.length, 1, label);
    await found[0].attrs.onClick[0]();
    await tick();
  };
  assert.equal(named('app.string.login').length, 2);
  assert.equal(named('app.string.manage_addresses').length, 2);
  return { owner, target, named, press, view: ui.view, routes, before: signature() };
}
test('short window selects the correct server, verifies the user and restores the previous server choice', async () => {
  const p = await page();
  h.queue.push(info(), verified());
  await p.press();
  assert.equal(app.client.session.serverId, 'north');
  assert.equal(app.client.session.userId, 'b');
  assert.equal((await store.load()).serverId, 'north');
  assert.deepEqual(await keys(), ['north_b', 'server_a']);
  assert.deepEqual(p.routes, ['pages/Index', 'clear']);
  assert.equal(h.requests.length, 2);
  assert.ok(h.requests.every(r => r.url.startsWith('https://north.invalid/media/')));
  assert.ok(!h.requests[0].options.header.Authorization.includes('Token='));
  assert.ok(h.requests[1].options.header.Authorization.includes('fixture-north-b'));
});
test('large text and a removed choice keep the independent login form, not a sibling shortcut', async () => {
  const p = await page({ empty: true, scale: 2 });
  assert.equal(p.named('server_continue_as Cedar').length, 0);
  assert.equal(p.named('server_continue_as Juniper').length, 1);
  p.named('app.string.login')[0].attrs.onClick[0]();
  assert.equal(p.view.adding, true);
  assert.equal(p.view.discoveredId, 'north');
  assert.equal(p.view.server, 'https://north.invalid/media');
  assert.equal(p.view.username, '');
  assert.equal(h.requests.length, 0);
});
test('current server returns home without changing Asset or validating over HTTP', async () => {
  const p = await page();
  await p.press('Juniper');
  assert.equal(app.client, p.owner);
  assert.equal(h.requests.length, 0);
  assert.deepEqual(signature(), p.before);
  assert.deepEqual(p.routes, ['pages/Index', 'clear']);
});
test('stale current client cannot reopen home with replaced credentials', async () => {
  const p = await page();
  await store.save({ ...p.owner.session, token: 'fixture-renewed' });
  await p.press('Juniper');
  assert.deepEqual(p.routes, []);
  assert.equal(p.view.message, 'account_switching');
});
test('an old server shortcut cannot select a still-saved sibling after a different choice', async () => {
  const p = await page();
  await store.select('north_a');
  await store.select('server_a');
  const newer = signature();
  await p.press();
  assert.equal(h.requests.length, 0);
  assert.deepEqual(p.routes, []);
  assert.deepEqual(signature(), newer);
  assert.equal(p.view.message, 'account_not_found');
});
test('offline preference applies to the selected account', async () => {
  const p = await page({ offline: true });
  await p.press();
  assert.equal(h.requests.length, 0);
  assert.equal(app.client.session.userId, 'b');
  assert.equal(app.experience.snapshot().offline, true);
  assert.deepEqual(p.routes, ['pages/Index', 'clear']);
});
for (const status of [401, 403]) test('user verification ' + status + ' opens the precise target login only', async () => {
  const p = await page();
  p.view.password = 'fixture';
  h.queue.push(info(), reply({}, status));
  await p.press();
  assert.equal(app.client, p.owner);
  assert.equal(p.view.adding, true);
  assert.equal(p.view.username, 'Cedar');
  assert.equal(p.view.discoveredId, 'north');
  assert.equal(p.view.password, '');
  assert.deepEqual(p.routes, []);
  assert.deepEqual(signature(), p.before);
});
test('another server identity is rejected before the authenticated request', async () => {
  const p = await page();
  h.queue.push(reply({ Id: 'different', ProductName: 'Jellyfin Server', Version: '10.10.0' }));
  await p.press();
  assert.equal(app.client, p.owner);
  assert.equal(h.requests.length, 1);
  assert.deepEqual(p.routes, []);
  assert.deepEqual(signature(), p.before);
});
test('duplicate taps do not duplicate verification or clear the next owner stack', async () => {
  const p = await page({ onReplace: () => h.activate('c') });
  h.queue.push(info(), verified());
  await Promise.all([p.press(), p.press()]);
  assert.equal(h.requests.length, 2);
  assert.equal(app.client.session.userId, 'c');
  assert.deepEqual(p.routes, ['pages/Index']);
});
for (const label of ['Cedar', 'Juniper']) for (const event of ['hide', 'lock']) {
  test(label + ' invalidated by ' + event + ' while reading the vault', async () => {
    const p = await page(), query = asset.query, gate = h.deferred();
    let started = false;
    asset.query = async attrs => {
      const result = await query(attrs);
      if (!started) { started = true; await gate.promise; }
      return result;
    };
    try {
      const pending = p.press(label);
      await tick();
      if (event === 'hide') p.view.onPageHide();
      else {
        p.view.locked = true;
        p.view.removalLockChanged();
        p.view.locked = false;
      }
      gate.resolve();
      await pending;
      assert.ok(started);
      assert.equal(h.requests.length, 0);
      assert.deepEqual(signature(), p.before);
      assert.deepEqual(p.routes, []);
      assert.equal(app.client, p.owner);
    } finally { gate.resolve(); asset.query = query; }
  });
}
test('expired page during root publication rolls back the remembered user as well as the active session', async () => {
  const p = await page(), add = asset.add;
  let expired = false;
  h.queue.push(info(), verified());
  asset.add = async attrs => {
    await add(attrs);
    if (!expired && new TextDecoder().decode(attrs.get('alias')) === alias) {
      expired = true;
      p.view.onPageHide();
    }
  };
  try { await p.press(); } finally { asset.add = add; }
  assert.ok(expired);
  assert.deepEqual(signature(), p.before);
  assert.deepEqual(p.routes, []);
  assert.equal(app.client, p.owner);
});

const asData = x => JSON.parse(JSON.stringify(x));
const controls = (ui, name) => flat(ui.roots).filter(n => n.type === 'Button' && n.attrs.accessibilityText?.[0] === name);
const action = (ui, name, i = 0) => controls(ui, 'app.string.' + name)[i];
const field = (ui, i = 0) => flat(ui.roots).filter(n => n.type === 'TextInput')[i];
const repaint = ui => { ui.roots.length = 0; ui.view.initialRender(); };
const waitPage = async () => { for (let i = 0; i < 8; i++) await tick(); };
const click = async button => {
  assert.ok(button, 'missing server picker action');
  await button.attrs.onClick[0]();
  await waitPage();
};
function settingsPicker(pushUrl) {
  const ui = render('Settings', { deviceVisible: true, locked: false, appService: app, appLock: lock, router: { pushUrl } });
  ui.view.aboutToAppear();
  ui.view.initialRender();
  return ui;
}
test('Settings opens the server picker once with only the originating server ID', async () => {
  await seed();
  const routes = [], gate = h.deferred();
  const ui = settingsPicker(r => { routes.push(r); return gate.promise; });
  const open = action(ui, 'switch_server');
  assert.ok(open, 'missing server picker in Settings');
  const first = click(open);
  try {
    for (const key of ['switch_server', 'switch_server_user', 'current_server_address']) await click(action(ui, key));
    assert.deepEqual(asData(routes), [{ url: 'pages/Accounts', params: { switchServerFromId: 'server' } }]);
  } finally { gate.resolve(); await first; }
});
for (const event of ['lock', 'hide', 'replace']) test('obsolete settings picker after ' + event, async () => {
  await seed();
  const routes = [], ui = settingsPicker(async r => routes.push(r));
  if (event === 'lock') { ui.view.locked = true; ui.view.deviceLockChanged(); ui.view.locked = false; }
  if (event === 'hide') { ui.view.onPageHide(); ui.view.deviceVisible = true; }
  if (event === 'replace') h.activate('c');
  await click(action(ui, 'switch_server'));
  assert.deepEqual(routes, []);
});
const south = 'https://south.invalid/sea';
const southInfo = () => reply({ Id: 'south', ServerName: 'South', ProductName: 'Jellyfin Server', Version: '10.10.0' });
async function chooser({ params, empty, failHome, scale = 1 } = {}) {
  const { owner, target } = await seed();
  if (empty) await store.remove('north_b');
  const routes = [], router = {
    getParams: () => params || { switchServerFromId: 'server' },
    replaceUrl: async r => { routes.push(asData(r)); if (failHome && routes.length === 1) throw Error('navigation-failed'); },
    clear: () => routes.push('clear')
  };
  const ui = render('Accounts', { router, appService: app, sessionStore: store, appLock: lock,
    strings: { text: (name, ...args) => [name, ...args].join(' '), errorText: e => e.message },
    viewportWidth: scale === 1 ? 400 : 320, viewportHeight: scale === 1 ? 800 : 270, locked: false }, scale);
  const view = ui.view;
  view.aboutToAppear(); view.onPageShow();
  await waitPage();
  repaint(ui);
  for (const k of ['reset_saved_accounts', 'add_account_server', 'manage_addresses', 'remove_saved_account']) {
    assert.equal(action(ui, k), undefined, k);
  }
  return { ui, view, owner, target, routes, before: signature() };
}
const resumeButton = (ui, name) => controls(ui, 'server_continue_as ' + name)[0];
const home = { url: 'pages/Index', params: { openHome: true } };
for (const scale of [1, 2]) test('one remembered user per server with no global management controls at ' + scale + 'x', async () => {
  const { ui, view } = await chooser({ scale });
  assert.equal(view.servers.length, 2);
  for (const label of ['Cedar', 'Juniper']) assert.equal(controls(ui, 'server_continue_as ' + label).length, 1);
  assert.equal(controls(ui, 'app.string.remove_saved_server').length, 2);
  assert.equal(controls(ui, 'app.string.login').length, 0);
  assert.ok(action(ui, 'add_server'));
  assert.equal(h.requests.length, 0);
});
for (const params of [{ switchServerFromId: null }, { switchServerFromId: 'north' }, { switchServerFromId: '' },
  { switchServerFromId: 'server', switchUserServerId: 'server' }, { switchServerFromId: 'server', switchAddressServerId: 'server' }]) {
  test('rejects stale or conflicting server choice ' + JSON.stringify(params), async () => {
    const { ui, view } = await chooser({ params });
    assert.equal(view.servers.length + view.accounts.length, 0);
    for (const label of ['add_server', 'remove_saved_server', 'login', 'add_server_user', 'add_server_address']) {
      assert.equal(action(ui, label), undefined);
    }
  });
}
test('resuming the active server opens Home without making a request or rewriting credentials', async () => {
  const { owner, ui, before, routes } = await chooser();
  await click(resumeButton(ui, 'Juniper'));
  assert.deepEqual(routes, [home, 'clear']);
  assert.equal(app.client, owner);
  assert.equal(h.requests.length, 0);
  assert.deepEqual(signature(), before);
});
test('the remembered user wins over a same-named sibling and the prior server can be selected again', async () => {
  const { ui, routes } = await chooser();
  h.queue.push(info(), verified());
  await click(resumeButton(ui, 'Cedar'));
  assert.equal(app.client.session.serverId, 'north');
  assert.equal(app.client.session.userId, 'b');
  assert.deepEqual(routes, [home, 'clear']);
  assert.deepEqual(await keys(), ['north_b', 'server_a']);
  assert.equal(h.requests.length, 2);
  assert.ok(h.requests[1].options.header.Authorization.includes('fixture-north-b'));
});
test('failed Home navigation rebinds the chooser to the committed server and allows retry', async () => {
  const { ui, routes, view } = await chooser({ failHome: true });
  h.queue.push(info(), verified());
  await click(resumeButton(ui, 'Cedar'));
  assert.equal(view.message, 'navigation-failed');
  repaint(ui);
  await click(resumeButton(ui, 'Cedar'));
  assert.deepEqual(routes, [home, home, 'clear']);
  assert.equal(h.requests.length, 2);
});
for (const reason of ['no choice', 'expired']) test('fixed-address login and cancel after ' + reason, async () => {
  const { ui, owner, view, before, target } = await chooser({ empty: reason === 'no choice' });
  if (reason === 'expired') {
    h.queue.push(info(), reply({}, 401));
    await click(resumeButton(ui, 'Cedar'));
  } else {
    assert.equal(controls(ui, 'server_continue_as Juniper').length, 1);
    await click(action(ui, 'login'));
  }
  repaint(ui);
  assert.equal(view.server, target.server);
  assert.equal(view.discoveredId, 'north');
  assert.equal(view.username, reason === 'expired' ? 'Cedar' : '');
  assert.equal(flat(ui.roots).filter(t => t.type === 'TextInput').length, 2);
  assert.equal(action(ui, 'save_server_only'), undefined);
  assert.equal(action(ui, 'quick_connect_login'), undefined);
  ui.childViews.findLast(v => v.constructor.name === 'PublicUserPicker').onQuickConnect(true);
  repaint(ui);
  assert.ok(action(ui, 'quick_connect_login'));
  await click(action(ui, 'saved_servers'));
  assert.equal(view.adding, false);
  assert.equal(view.username + view.server + view.password, '');
  assert.deepEqual(signature(), before);
  assert.equal(app.client, owner);
  assert.equal(h.requests.length, reason === 'expired' ? 2 : 0);
});
async function connectForm(ui) {
  await click(action(ui, 'add_server'));
  repaint(ui);
  assert.equal(flat(ui.roots).filter(t => t.type === 'TextInput').length, 1);
  assert.equal(action(ui, 'login'), undefined);
  field(ui).attrs.onChange[0](south + '/');
  repaint(ui);
  return action(ui, 'connect_server');
}
test('a verified new server is saved before login, without selecting it or leaking the active token', async () => {
  const { ui, view, owner, routes } = await chooser();
  const connect = await connectForm(ui);
  h.queue.push(southInfo());
  await click(connect);
  repaint(ui);
  assert.equal(view.server, south);
  assert.equal(view.discoveredId, 'south');
  assert.equal(view.username + view.password, '');
  assert.equal(h.requests.length, 1);
  assert.ok(!h.requests[0].options.header.Authorization.includes('Token='));
  assert.equal((await store.servers()).find(p => p.id === 'south').preferred, south);
  assert.equal(app.client, owner);
  assert.deepEqual(routes, []);
  assert.equal(flat(ui.roots).filter(t => t.type === 'TextInput').length, 2);
  await click(action(ui, 'saved_servers'));
  repaint(ui);
  assert.equal(view.servers.length, 3);
  assert.ok(action(ui, 'login'));
  assert.equal((await store.load()).userId, 'a');
});
test('a new server can complete password login and open Home with the original server remembered', async () => {
  const { ui, view, routes } = await chooser();
  h.queue.push(southInfo(), southInfo(), reply({ User: { Id: 'b', Name: 'Bee' }, AccessToken: 'fixture-south', ServerId: 'south' }));
  await click(await connectForm(ui));
  repaint(ui);
  field(ui).attrs.onChange[0]('Bee');
  field(ui, 1).attrs.onChange[0]('fixture');
  repaint(ui);
  await click(action(ui, 'login'));
  assert.equal(view.password, '');
  assert.equal(app.client.session.serverId, 'south');
  assert.deepEqual(routes, [home, 'clear']);
  assert.deepEqual(await keys(), ['north_b', 'server_a', 'south_b']);
  assert.deepEqual(h.requests.map(r => r.options.method), ['GET', 'GET', 'POST']);
  assert.ok(h.requests.every(r => r.url.startsWith(south + '/')));
});
test('a server changing identity between registration and login gets no password', async () => {
  const { ui, view, owner } = await chooser();
  h.queue.push(southInfo(), info());
  await click(await connectForm(ui));
  repaint(ui);
  field(ui).attrs.onChange[0]('Bee');
  field(ui, 1).attrs.onChange[0]('fixture');
  repaint(ui);
  await click(action(ui, 'login'));
  assert.equal(view.message, 'server_identity_mismatch');
  assert.equal(view.password, '');
  assert.equal(app.client, owner);
  assert.deepEqual(h.requests.map(r => r.options.method), ['GET', 'GET']);
});
const dialog = ui => ui.events.findLast(e => e[0] === 'customDialog')?.[1].data;
async function removeFromPicker(ui, id) {
  const i = ui.view.servers.findIndex(r => r.id === id);
  await click(action(ui, 'remove_saved_server', i));
  const confirm = dialog(ui);
  assert.ok(confirm);
  assert.ok(confirm.message.includes(ui.view.servers[i].name));
  return confirm;
}
for (const id of ['north', 'server']) test('confirming local removal of ' + id + ' refreshes only the server chooser', async () => {
  const { ui, owner, view, before } = await chooser();
  const prompt = await removeFromPicker(ui, id);
  prompt.actions[0].action();
  await prompt.actions[1].action();
  assert.deepEqual(signature(), before);
  const second = await removeFromPicker(ui, id);
  await second.actions[1].action();
  await waitPage();
  repaint(ui);
  assert.equal(view.servers.length, 1);
  assert.equal(view.servers.some(row => row.id === id), false);
  assert.ok(action(ui, 'add_server'));
  assert.equal(app.client, id === 'north' ? owner : undefined);
  assert.equal((await store.list()).some(row => row.serverId === id), false);
  assert.equal(h.requests.length, 0);
  if (id === 'server') {
    h.queue.push(info(), verified());
    await click(resumeButton(ui, 'Cedar'));
    assert.equal(app.client.session.serverId, 'north');
  }
});
async function interruptPicker(view, event) {
  if (event === 'lock') {
    view.locked = true; view.removalLockChanged(); view.locked = false; view.removalLockChanged();
  } else if (event === 'hide') { view.onPageHide(); view.onPageShow(); }
  else h.activate('c');
  await waitPage();
}
for (const event of ['lock', 'hide', 'replace']) {
  test('old picker buttons and confirmation expire on ' + event, async () => {
    const { ui, before, view, routes } = await chooser();
    const remove = await removeFromPicker(ui, 'north');
    const add = action(ui, 'add_server'), resume = resumeButton(ui, 'Cedar');
    await interruptPicker(view, event);
    await remove.actions[1].action();
    await click(add); await click(resume);
    assert.equal(view.adding, false);
    assert.equal(h.requests.length, 0);
    assert.deepEqual(signature(), before);
    assert.deepEqual(routes, []);
  });
  test('pending anonymous connection stops on ' + event, async () => {
    const { ui, before, view, routes } = await chooser();
    const submit = await connectForm(ui), gate = h.deferred();
    h.queue.push(gate.promise);
    const pending = click(submit);
    try {
      await waitPage();
      assert.equal(h.requests.length, 1);
      await click(submit);
      await interruptPicker(view, event);
    } finally { gate.resolve(southInfo()); await pending; await waitPage(); }
    assert.deepEqual(signature(), before);
    assert.deepEqual(routes, []);
    assert.equal(h.requests.length, 1);
    assert.equal(view.busy, false);
  });
}

for (const back of ['system', 'header']) test('new server login returns to its editable address via ' + back, async () => {
  const { ui, view, owner, routes } = await chooser({ scale: back === 'header' ? 2 : 1 });
  h.queue.push(southInfo());
  await click(await connectForm(ui));
  repaint(ui);
  const oldPassword = field(ui, 1);
  field(ui).attrs.onChange[0]('Bee'); oldPassword.attrs.onChange[0]('fixture');
  if (back === 'header') await click(action(ui, 'back'));
  else assert.equal(view.onBackPress(), true);
  await waitPage(); repaint(ui);
  assert.equal(view.registeringServer, true);
  assert.equal(view.server, south);
  assert.equal(view.discoveredId, 'south');
  assert.equal(view.password + view.username, '');
  assert.ok(action(ui, 'connect_server'));
  assert.equal(action(ui, 'login'), undefined);
  oldPassword.attrs.onChange[0]('stale');
  assert.equal(view.password, '');
  field(ui).attrs.onChange[0]('https://edited.invalid');
  assert.equal(view.discoveredId, '');
  assert.equal(view.onBackPress(), true);
  await waitPage(); repaint(ui);
  assert.equal(view.adding, false);
  assert.ok(view.servers.some(s => s.id === 'south' && s.preferred === south));
  assert.equal(view.onBackPress(), false);
  assert.equal(h.requests.length, 1);
  assert.equal(app.client, owner);
  assert.deepEqual(routes, []);
});
test('Go on a full address and Connect share one anonymous save, even on repeated submit', async () => {
  const { ui, view, owner } = await chooser();
  const connect = await connectForm(ui), input = field(ui);
  assert.equal(input.attrs.enterKeyType[0], 2);
  const submit = input.attrs.onSubmit[0];
  submit(1); assert.equal(view.busy, false);
  const gate = h.deferred();
  h.queue.push(gate.promise);
  submit(2); submit(2); await click(connect);
  try { assert.equal(h.requests.length, 1); }
  finally { gate.resolve(southInfo()); await waitPage(); }
  assert.equal(view.registeringServer, false);
  assert.equal(view.discoveredId, 'south');
  assert.ok(!h.requests[0].options.header.Authorization.includes('Token='));
  assert.equal(app.client, owner);
  view.onBackPress(); repaint(ui);
  submit(2); await waitPage();
  assert.equal(h.requests.length, 1);
  assert.equal(view.registeringServer, true);
});
test('Go on shorthand only resolves it, then Go confirms the full address', async () => {
  const { ui, view, owner, before } = await chooser();
  await click(action(ui, 'add_server')); repaint(ui);
  field(ui).attrs.onChange[0]('south.invalid:9000/sea'); repaint(ui);
  const manual = ui.childViews.findLast(c => c.constructor.name === 'ManualServerConnect');
  manual.aboutToAppear();
  h.queue.push(southInfo());
  field(ui).attrs.onSubmit[0](2); await waitPage();
  assert.equal(view.server, 'https://south.invalid:9000/sea');
  assert.equal(view.discoveredId, 'south');
  assert.equal(view.registeringServer, true);
  assert.deepEqual(signature(), before);
  manual.aboutToDisappear(); repaint(ui);
  h.queue.push(southInfo());
  field(ui).attrs.onSubmit[0](2); await waitPage();
  assert.equal(view.registeringServer, false);
  assert.equal(h.requests.length, 2);
  assert.deepEqual(h.requests[0].options.header, { Accept: 'application/json' });
  assert.ok(!h.requests[1].options.header.Authorization.includes('Token='));
  assert.equal(app.client, owner);
});
const lanChoice = { id: 'south', address: south, name: 'South' };
async function discoveryForm(ui) {
  await click(action(ui, 'add_server')); repaint(ui);
  const picker = ui.childViews.findLast(c => c.constructor.name === 'ServerDiscoveryPicker');
  picker.aboutToAppear(); await waitPage(); picker.servers = [lanChoice];
  return picker;
}
for (const match of [true, false]) test('selected LAN server rechecks identity before opening login, match ' + match, async () => {
  const { ui, view, owner, before } = await chooser();
  const picker = await discoveryForm(ui);
  h.queue.push(match ? southInfo() : info());
  await picker.choose(lanChoice); await waitPage(); repaint(ui);
  assert.equal(ui.events.filter(e => e[0] === 'discoveryVerify').length, 1);
  assert.equal(h.requests.length, 1);
  assert.ok(!h.requests[0].options.header.Authorization.includes('Token='));
  assert.equal(view.registeringServer, !match);
  assert.equal(view.discoveredId, 'south');
  assert.equal(view.server, south);
  if (match) {
    assert.equal(flat(ui.roots).filter(t => t.type === 'TextInput').length, 2);
    assert.equal((await store.servers()).find(p => p.id === 'south').preferred, south);
    assert.equal(view.onBackPress(), true);
    assert.equal(view.registeringServer, true);
  } else {
    assert.equal(view.message, 'server_identity_mismatch');
    assert.deepEqual(signature(), before);
  }
  assert.equal(app.client, owner);
});
test('leaving discovery while the second identity check is pending invalidates the save and selection', async () => {
  const { ui, view, before } = await chooser();
  const picker = await discoveryForm(ui), gate = h.deferred();
  h.queue.push(gate.promise);
  const pending = picker.choose(lanChoice);
  await waitPage();
  try {
    assert.equal(h.requests.length, 1);
    assert.equal(view.onBackPress(), true);
    await waitPage(); repaint(ui);
    await click(action(ui, 'add_server'));
    picker.onSelect(lanChoice);
  } finally { gate.resolve(southInfo()); await pending; await waitPage(); }
  assert.equal(view.server, '');
  assert.equal(view.registeringServer, true);
  assert.equal(h.requests.length, 1);
  assert.deepEqual(signature(), before);
});
test('an existing server login returns straight to its saved list', async () => {
  const { ui, view, before } = await chooser({ empty: true });
  await click(action(ui, 'login')); repaint(ui);
  assert.equal(view.onBackPress(), true);
  await waitPage(); repaint(ui);
  assert.equal(view.adding, false);
  assert.ok(action(ui, 'add_server'));
  assert.deepEqual(signature(), before);
});

async function main() {
  for (const { name, check } of tests) {
    h.reset();
    NetworkPolicy.publish(new NetworkOptions());
    try {
      await check();
      assert.equal(app.accountBusy, false);
      console.log('PASS ' + name);
    } catch (e) {
      console.error('FAIL ' + name);
      throw e;
    }
  }
  console.log(tests.length + ' server account return tests passed. SDK UI, Asset and HTTP fixtures.');
}
main().catch(error => { console.error(error); process.exitCode = 1; });
