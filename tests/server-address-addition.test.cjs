// Real page, service and vault with synthetic HTTP, Asset and SDK-compiled controls.
const assert = require('node:assert/strict');
const { createHash } = require('node:crypto');
const h = require('./feature-regression.test.cjs');
const { render, button } = require('./brand-forms.test.cjs');
const { Accounts } = h.load('pages/Accounts.ets');
const { AppService: app } = h.load('service/AppService.ets');
const { AppLock: lock } = h.load('service/AppLock.ets');
const { SessionStore: store } = h.load('service/SessionStore.ets');
const asset = h.platform.get('@ohos.security.asset'), net = h.platform.get('@ohos.net.http');
const root = 'cineisle.current.session';
const primary = 'https://example.invalid/jellyfin', backup = 'https://backup.invalid/media';
const next = 'https://new.invalid/path', other = 'https://other.invalid';
const info = (Id = 'server', Version = '10.10.0') => h.response({ Id, ProductName: 'Jellyfin Server', Version, ServerName: 'Remote' });
const bytes = () => Array.from(h.assets, ([k, v]) => [k, createHash('sha256').update(v).digest('hex')]).sort();
const plain = v => JSON.parse(JSON.stringify(v));
const tests = [];
function test(name, run) { tests.push({ name, run }); }
function form(overrides = {}) {
  return Object.assign(new Accounts(), { visible: true, locked: false, adding: true, server: next,
    addressClient: app.client, username: 'unused', password: 'synthetic-only', ...overrides });
}
async function seed(addresses = [primary, backup]) {
  const client = h.activate();
  client.session.addresses = addresses;
  client.session.serverName = 'Home';
  await store.save(client.session);
  return client;
}
function anonymous(address) {
  assert.equal(h.requests.length, 1);
  const { url, options } = h.requests[0];
  assert.equal(url, address + '/System/Info/Public');
  assert.equal(options.method, 'GET');
  assert.doesNotMatch(JSON.stringify(options), /Token=|mock-token|synthetic-only|unused/);
}
function sdk(fields, scale = 1) {
  return render('Accounts', { visible: true, locked: false, adding: true, server: next, addressClient: app.client,
    appService: app, appLock: lock, sessionStore: store, strings: { errorText: e => e.message, text: key => key },
    ...fields }, scale);
}

for (const version of ['10.8.13', '10.10.0']) {
  test(version + ' adding another address retains both existing endpoints and the live account', async () => {
    const client = await seed();
    const local = app.local, experience = app.experience, downloads = app.downloads, snapshot = app.snapshot;
    const before = plain(await store.list());
    const p = form({ server: '  ' + next + '/// ', discoveredId: 'server', serverName: 'Discovery' });
    h.queue.push(info('server', version));
    await p.saveServer();
    assert.equal(p.message, '');
    anonymous(next);
    assert.deepEqual(plain(await store.servers()), [
      { id: 'server', name: 'Home', addresses: [primary, backup, next], preferred: primary }
    ]);
    assert.deepEqual(plain(await store.list()), before);
    assert.equal(app.client === client && app.local === local && app.experience === experience &&
      app.downloads === downloads && app.snapshot === snapshot, true);
    assert.equal(client.session.server, primary);
    assert.deepEqual(Array.from(client.session.addresses), [primary, backup, next]);
    assert.equal(p.adding, false);
    assert.equal(p.password, '');
    assert.deepEqual(plain(p.servers), plain(await store.servers()));
  });
}
test('first anonymous save uses verified data and does not sign in', async () => {
  const p = form({ serverName: 'Stale editor draft' });
  h.queue.push(info());
  await p.saveServer();
  anonymous(next);
  assert.deepEqual(plain(await store.servers()), [{ id: 'server', name: 'Remote', addresses: [next], preferred: next }]);
  assert.equal(await store.load(), undefined);
  assert.equal(app.client, undefined);
  assert.equal(p.adding, false);
});
test('inactive server keeps a non-first preference, position and both users across restore', async () => {
  const c = await seed();
  await store.save({ ...c.session, userId: 'b' });
  await store.rememberAddress('server', backup);
  const another = { ...c.session, serverId: 'other', server: other, addresses: [other], serverName: 'Away' };
  await store.save(another);
  Object.assign(c.session, another);
  const before = plain(await store.list());
  h.queue.push(info());
  const page = form();
  await page.saveServer();
  anonymous(next);
  assert.deepEqual(plain(await store.list()), before);
  assert.deepEqual(plain(await store.servers()), [
    { id: 'server', name: 'Home', addresses: [primary, backup, next], preferred: backup },
    { id: 'other', name: 'Away', addresses: [other], preferred: other }
  ]);
  assert.equal((await store.load()).server, other);
  for (const id of ['a','b']) {
    const s = await store.get('server_' + id);
    assert.equal(s.server, backup);
    assert.deepEqual(Array.from(s.addresses), [primary, backup, next]);
  }
  assert.deepEqual(Array.from(c.session.addresses), [other]);
});
test('server without users keeps local name and non-first preferred path', async () => {
  await store.updateServer({ id: 'server', addresses: [primary, backup], name: 'Island', preferred: backup });
  h.queue.push(info());
  await form().saveServer();
  assert.deepEqual(plain(await store.servers()), [
    { id: 'server', name: 'Island', addresses: [primary, backup, next], preferred: backup }
  ]);
  assert.equal(await store.load(), undefined);
});
const full = [primary, backup, ...Array.from({ length: 6 }, (_, i) => 'https://relay.invalid/base' + i)];
for (const target of [primary, backup, full[7]]) {
  test('duplicate at full capacity is a verified no-op for ' + target, async () => {
    const owner = await seed(full), before = bytes();
    h.queue.push(info());
    const page = form({ server: target + '/' });
    await page.saveServer();
    anonymous(target);
    assert.equal(page.message, '');
    assert.deepEqual(bytes(), before);
    assert.equal(app.client === owner, true);
    assert.equal(page.adding, false);
  });
}
test('seventh to eighth address succeeds without dropping earlier rows', async () => {
  await seed(full.slice(0, 7));
  h.queue.push(info());
  await form({ server: full[7] }).saveServer();
  assert.deepEqual(Array.from((await store.load()).addresses), full);
});
test('ninth distinct address keeps draft and reports the address limit', async () => {
  await seed(full);
  const p = form(), before = bytes();
  h.queue.push(info());
  await p.saveServer();
  assert.equal(p.message, 'addresses_hint');
  assert.equal(p.adding, true);
  assert.equal(p.server, next);
  assert.deepEqual(bytes(), before);
});
for (const [label, fields, response, error] of [
  ['different discovery ID', { discoveredId: 'expected' }, info(), 'server_identity_mismatch'],
  ['assigned address now claiming another server', { server: primary }, info('other'), 'server_address_conflict'],
  ['invalid server ID', {}, info('bad id'), 'login_response_invalid'],
  ['invalid public name', {}, h.response({ Id: 'server', ServerName: {}, ProductName: 'Jellyfin Server', Version: '10.10.0' }), 'login_response_invalid'],
  ['unavailable endpoint', {}, { responseCode: 503, result: '' }, null]
]) {
  test(label + ' cannot mutate the vault or silently switch to a working host', async () => {
    const owner = await seed(), before = bytes(), page = form(fields);
    h.queue.push(response);
    await page.saveServer();
    anonymous(page.server);
    if (error) assert.equal(page.message, error);
    else assert.ok(page.message);
    assert.equal(page.adding, true);
    assert.deepEqual(bytes(), before);
    assert.equal(app.client === owner, true);
  });
}
for (const reason of ['hidden', 'locked', 'PIN', 'stale client', 'empty', 'closed', 'pairing', 'tasks', 'busy']) {
  test(reason + ' is refused before probing', async () => {
    const owner = await seed(), p = form(), before = bytes();
    if (reason === 'hidden') p.visible = false;
    if (reason === 'locked') p.locked = true;
    if (reason === 'PIN') lock.locked = true;
    if (reason === 'stale client') p.addressClient = undefined;
    if (reason === 'empty') p.server = '  ';
    if (reason === 'closed') p.adding = false;
    if (reason === 'pairing') p.quickEntry = true;
    if (reason === 'tasks') app.syncing = true;
    if (reason === 'busy') p.busy = true;
    h.queue.push(info());
    await p.saveServer();
    assert.equal(h.requests.length, 0);
    if (reason === 'tasks') assert.equal(p.message, 'tasks_active');
    assert.equal(app.client === owner, true);
    assert.deepEqual(bytes(), before);
  });
}

// Pause real operations at the platform boundary, including the native root acknowledgement.
async function overlap(phase, start, change) {
  const wait = h.deferred();
  const add = asset.add, create = net.createHttp, query = asset.query;
  let hit = false;
  const pause = async label => {
    if (label === phase && !hit) { hit = true; await wait.promise; }
  };
  asset.query = async args => { const result = await query(args); await pause('read'); return result; };
  asset.add = async args => {
    await add(args);
    await pause(new TextDecoder().decode(args.get('alias')) === root ? 'root' : 'part');
  };
  net.createHttp = () => {
    const handle = create(), request = handle.request;
    handle.request = async (...args) => { const result = await request(...args); await pause('probe'); return result; };
    return handle;
  };
  let saving;
  try {
    saving = start();
    await new Promise(resolve => setImmediate(resolve));
    assert.ok(hit, 'operation reached ' + phase);
    await change();
  } finally {
    wait.resolve();
    try { await saving; }
    finally { asset.add = add; asset.query = query; net.createHttp = create; }
  }
}
function edit(servers) {
  const p = form({ adding: false, servers });
  p.editServer(servers[0]);
  p.addressText = next;
  p.serverName = 'New';
  return p;
}
for (const mode of ['add', 'edit']) {
  for (const phase of ['read', 'probe', 'part', 'root']) {
    for (const event of ['hide', 'lock']) {
      test(mode + ' ' + phase + ' acknowledgement after ' + event + ' cannot commit', async () => {
        const c = await seed();
        const p = mode === 'edit' ? edit(await store.servers()) : form();
        const before = bytes();
        h.queue.push(info());
        await overlap(phase, () => p.saveServer(), () => {
          if (event === 'hide') { p.onPageHide(); p.onPageShow(); }
          else { p.locked = true; p.removalLockChanged(); p.locked = false; }
          p.message = 'new page';
        });
        assert.equal(p.message, 'new page');
        assert.equal(p.busy, false);
        assert.equal(app.client === c, true);
        assert.equal(c.session.server, primary);
        assert.deepEqual(bytes(), before);
        assert.equal(h.requests.length, phase === 'read' ? 0 : 1);
      });
    }
  }
  test(mode + ' cannot undo a concurrent vault update', async () => {
    const client = await seed();
    const p = mode === 'add' ? form() : edit(await store.servers());
    h.queue.push(info());
    await overlap('probe', () => p.saveServer(), () => store.rememberAddress('server', backup));
    assert.equal(p.message, 'account_switching');
    assert.equal(app.client === client, true);
    assert.deepEqual(plain(await store.servers()), [
      { id: 'server', name: 'Home', addresses: [primary, backup], preferred: backup }
    ]);
  });
  test(mode + ' does not replace a different account during a delayed lookup', async () => {
    const client = await seed();
    const p = mode === 'add' ? form() : edit(await store.servers());
    const before = bytes();
    let replacement;
    h.queue.push(info());
    await overlap('probe', () => p.saveServer(), () => {
      replacement = h.activate('b');
      p.message = 'other session';
    });
    assert.equal(app.client === replacement, true);
    assert.deepEqual(bytes(), before);
    assert.equal(p.message, 'other session');
  });
}
test('first anonymous save cancelled during root publication leaves no credential or orphan', async () => {
  const p = form();
  h.queue.push(info());
  await overlap('root', () => p.saveServer(), () => p.onPageHide());
  assert.equal(h.assets.size, 0);
  assert.equal(app.client, undefined);
});
test('failed save restores the existing root and permits a retry', async () => {
  const c = await seed(), before = bytes(), page = form(), add = asset.add;
  asset.add = async attrs => {
    if (new TextDecoder().decode(attrs.get('alias')) === root) throw Error('fixture write failed');
    await add(attrs);
  };
  h.queue.push(info());
  try { await page.saveServer(); } finally { asset.add = add; }
  assert.equal(page.message, 'session_save_failed');
  assert.equal(page.adding, true);
  assert.equal(page.busy, false);
  assert.deepEqual(bytes(), before);
  assert.equal(app.client === c, true);
  h.queue.push(info());
  await page.saveServer();
  assert.equal(page.message, '');
  assert.deepEqual(Array.from((await store.load()).addresses), [primary, backup, next]);
});
test('duplicate presses share one pending operation and cannot release a replacement form', async () => {
  await seed();
  const p = form(), before = bytes();
  h.queue.push(info());
  await overlap('probe', () => p.saveServer(), async () => {
    await p.saveServer();
    assert.equal(app.accountBusy, true);
    assert.equal(p.busy, true);
    p.onPageHide();
    assert.equal(p.busy, false);
    p.onPageShow();
    p.busy = true;
    p.message = 'replacement';
  });
  assert.equal(p.busy, true);
  assert.equal(p.message, 'replacement');
  assert.deepEqual(bytes(), before);
  anonymous(next);
});
test('changing the typed address during verification cancels the old request', async () => {
  await seed();
  const p = form(), before = bytes();
  h.queue.push(info());
  await overlap('probe', () => p.saveServer(), () => p.changeServer(other));
  assert.equal(p.server, other);
  assert.equal(p.busy, false);
  assert.deepEqual(bytes(), before);
});
test('a stale editor cannot overwrite newer address changes', async () => {
  await seed();
  const p = edit(await store.servers());
  await store.updateServer({ id: 'server', name: 'Corrected', addresses: [primary, backup, other], preferred: primary });
  const before = bytes();
  h.queue.push(info());
  await p.saveServer();
  assert.equal(p.message, 'account_switching');
  assert.equal(h.requests.length, 0);
  assert.deepEqual(bytes(), before);
  assert.equal(p.editingId, 'server');
});
test('explicit replacement still checks identity and publishes the selected owner to the page', async () => {
  await seed();
  const page = edit(await store.servers());
  h.queue.push(info());
  await page.saveServer();
  anonymous(next);
  assert.equal(page.message, '');
  assert.equal(app.client.session.server, next);
  assert.equal(page.addressClient === app.client, true);
  assert.equal(page.editingId, '');
  assert.equal(page.canLogin(), true);
  assert.deepEqual(plain(await store.servers()), [{ id: 'server', name: 'New', addresses: [next], preferred: next }]);
});
test('legacy credential is untouched if identity validation fails', async () => {
  const c = h.activate();
  h.assets.set(root, Buffer.from(JSON.stringify(c.session)));
  const before = bytes(), p = form({ discoveredId: 'server' });
  h.queue.push(info('other'));
  await p.saveServer();
  assert.equal(p.message, 'server_identity_mismatch');
  assert.deepEqual(bytes(), before);
});
for (const [width, scale] of [[320, 2], [740, 1]]) {
  test('SDK save-only action returns to refreshed server cards at ' + width + 'vp', async () => {
    const c = await seed();
    const ui = sdk({ viewportWidth: width, viewportHeight: 300, servers: await store.servers() }, scale);
    const press = button(ui, 'save_server_only').attrs.onClick[0];
    h.queue.push(info());
    await press();
    anonymous(next);
    assert.equal(ui.view.adding, false);
    assert.equal(ui.view.busy, false);
    assert.deepEqual(Array.from(ui.view.servers[0].addresses), [primary, backup, next]);
    assert.equal(app.client === c, true);
    ui.view.editServer(ui.view.servers[0]);
    ui.view.serverName = 'Draft';
    const before = bytes();
    await press();
    assert.deepEqual(bytes(), before);
    assert.equal(ui.view.editingId, 'server');
  });
}

for (const target of [primary, next]) {
  test('preserve the exact saved display name when adding ' + target, async () => {
    const c = h.activate();
    c.session.serverName = '  Home  ';
    await store.save(c.session);
    const before = bytes();
    h.queue.push(info());
    await form({ server: target }).saveServer();
    assert.equal((await store.load()).serverName, '  Home  ');
    if (target === primary) assert.deepEqual(bytes(), before);
  });
}
test('new fallback handles a later outage only after a fresh anonymous identity check', async () => {
  const c = await seed([primary]);
  h.queue.push(info());
  await form().saveServer();
  anonymous(next);
  h.queue.push({ responseCode: 503, result: '' }, info(), h.response({ Id: 'a', Name: 'A' }));
  await c.api.getCurrentUser();
  assert.deepEqual(h.requests.map(r => r.url), [
    next + '/System/Info/Public', primary + '/Users/Me', next + '/System/Info/Public', next + '/Users/Me'
  ]);
  assert.doesNotMatch(h.requests[2].options.header.Authorization, /Token=/);
  assert.match(h.requests[3].options.header.Authorization, /Token=/);
  assert.equal((await store.load()).server, next);
  assert.equal(c.session.server, next);
});
test('a later outage cannot send credentials to a newly added host whose identity changed', async () => {
  const c = await seed([primary]);
  h.queue.push(info());
  await form().saveServer();
  anonymous(next);
  h.queue.push({ responseCode: 503, result: '' }, info('other'));
  await assert.rejects(c.api.getCurrentUser());
  assert.equal(h.requests.length, 3);
  assert.equal(h.requests[2].url, next + '/System/Info/Public');
  assert.doesNotMatch(h.requests[2].options.header.Authorization, /Token=/);
  assert.equal((await store.load()).server, primary);
});
test('a known address with a conflicting discovery ID stops before HTTP', async () => {
  await seed();
  const before = bytes(), page = form({ server: backup, discoveredId: 'other' });
  await page.saveServer();
  assert.equal(page.message, 'server_identity_mismatch');
  assert.equal(h.requests.length, 0);
  assert.deepEqual(bytes(), before);
});
test('a removed server cannot be recreated from an old editor', async () => {
  const s = { id: 'server', name: 'Home', addresses: [primary], preferred: primary };
  await store.updateServer(s);
  const p = edit([s]);
  await store.removeServer('server');
  const before = bytes();
  await p.saveServer();
  assert.equal(p.message, 'account_switching');
  assert.deepEqual(bytes(), before);
  assert.equal(p.editingId, 'server');
});
test('duplicate add is legal at the server limit while the twenty-first server fails intact', async () => {
  for (let i = 1; i <= 20; i++) {
    const url = 'https://test.invalid/base' + i;
    await store.updateServer({ id: 's' + i, name: String(i), addresses: [url], preferred: url });
  }
  const before = bytes(), p = form(), existing = form({ server: 'https://test.invalid/base1' });
  h.queue.push(info('s1'), info('s21'));
  await existing.saveServer();
  assert.equal(existing.message, '');
  assert.deepEqual(bytes(), before);
  await p.saveServer();
  assert.equal(p.message, 'account_store_full');
  assert.deepEqual(bytes(), before);
});

async function main() {
  let failed = 0;
  for (const { name, run } of tests) {
    h.reset();
    try {
      await run();
      assert.equal(app.accountBusy, false);
      console.log('PASS ' + name);
    } catch (e) {
      failed++;
      console.error('FAIL ' + name, e.message.slice(0, 170), e.stack.split('\n').find(row => row.includes(' at ')));
    }
  }
  if (failed) throw Error(failed + ' of ' + tests.length + ' server address checks failed');
  console.log(tests.length + ' server address checks passed. HTTP, Asset and platform UI use fixtures.');
}
main().catch(e => { console.error(e.message); process.exitCode = 1; });
