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
const info = () => reply({ Id: 'north', ServerName: 'North', Version: '10.10.0' });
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
  h.queue.push(reply({ Id: 'different', Version: '10.10.0' }));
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
