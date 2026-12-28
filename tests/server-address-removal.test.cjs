// SDK-transformed Accounts, actual server service and transport, synthetic Asset and HTTP boundaries.
const assert = require('node:assert/strict');
const { createHash } = require('node:crypto');
const h = require('./feature-regression.test.cjs');
const { render, flat } = require('./brand-forms.test.cjs');
const { AppService: app } = h.load('service/AppService.ets');
const { SessionStore: store } = h.load('service/SessionStore.ets');
const { AppLock: lock } = h.load('service/AppLock.ets');
const asset = h.platform.get('@ohos.security.asset');
const a = 'https://example.invalid/jellyfin', b = 'https://backup.invalid/media';
const c = 'https://backup.invalid/media2', d = 'https://other.invalid';
const root = 'cineisle.current.session';
const info = (Id = 'server') => h.response({ Id, ProductName: 'Jellyfin Server', Version: '10.10.0', ServerName: 'Elsewhere' });
const outage = () => ({ responseCode: 503, result: '' });
const settle = () => new Promise(resolve => setImmediate(resolve));
const plain = v => JSON.parse(JSON.stringify(v));
const bytes = () => Array.from(h.assets, ([k, v]) => [k, createHash('sha256').update(v).digest('hex')]).sort();
const calls = () => h.requests.map(({ url, options }) => [url, options.method, options.header.Authorization.includes('Token=')]);
const tests = [];
function test(name, run) { tests.push({ name, run }); }
async function seed(addresses = [a, b, c]) {
  const client = h.activate();
  client.session.addresses = [...addresses];
  client.session.serverName = '  Home  ';
  await store.save(client.session);
  return client;
}
const current = async () => (await store.servers()).find(p => p.id === 'server');
const remove = (server, address = b, check = () => true) => app.removeServerAddress(server, address, check);
const request = (client, path = '/Items', method = 'GET') => client.transport.request(path, method, [], '');
async function editor(server, fields = {}, scale = 1) {
  const ui = render('Accounts', { visible: true, locked: false, busy: false, adding: false, editingId: server.id,
    originalServer: server, addressClient: app.client, appService: app, appLock: lock, sessionStore: store,
    strings: { errorText: e => e.message, text: key => key },
    serverName: server.name, addressText: server.addresses.join('\n'), servers: await store.servers(),
    viewportWidth: scale === 1 ? 400 : 320, viewportHeight: scale === 1 ? 800 : 260, ...fields }, scale);
  const buttons = flat(ui.roots).filter(n => n.type === 'Button' && n.attrs.accessibilityText?.[0] === 'app.string.remove');
  const dialog = () => ui.events.findLast(e => e[0] === 'customDialog')?.[1];
  function open(i = 0) {
    const old = dialog();
    buttons[i].attrs.onClick[0]();
    const next = dialog();
    assert.ok(next && next !== old, 'expected a confirmation for the selected address');
    if (scale === 2) {
      const data = next.data;
      assert.equal(data.actions[0].value, 'cancel');
      const choose = async index => {
        data.choose(index);
        await settle();
        assert.ok(ui.events.some(e => e[0] === 'closeCustomDialog' && e[1] === next));
      };
      return { confirm: () => choose(1), cancel: () => choose(0), title: data.title, message: data.message,
        destructive: data.actions[1].value };
    }
    const data = next.data;
    return { confirm: data.actions[1].action, cancel: data.actions[0].action, message: data.message,
      title: data.title, destructive: data.actions[1].value };
  }
  return { view: ui.view, events: ui.events, buttons, open, dialog };
}

test('returning from the background dismisses the address prompt without changing the server', async () => {
  await seed();
  const page = await editor(await current()), before = bytes();
  const intent = page.open();
  const content = page.dialog();
  lock.background();
  lock.foreground();
  await settle();
  assert.equal(page.view.removalDialog.dismiss, undefined);
  assert.equal(page.events.filter(e => e[0] === 'closeCustomDialog' && e[1] === content).length, 1);
  content.data.choose(1);
  await intent.confirm();
  assert.deepEqual(bytes(), before);
});

for (const scale of [1, 2]) {
  test('address-specific confirmation removes only the chosen backup at ' + scale + 'x', async () => {
    const client = await seed();
    const before = bytes(), page = await editor(await current(), {}, scale);
    assert.equal(page.buttons.length, 2);
    assert.ok(page.buttons.every(n => n.attrs.enabled[0] && n.attrs.width[0] === '100%'));
    const intent = page.open(1);
    assert.equal(intent.message, c);
    assert.equal(intent.title, 'server_address_label');
    assert.equal(intent.destructive, 'remove');
    assert.deepEqual(bytes(), before);
    await intent.confirm();
    assert.equal(page.view.editingId, '');
    assert.equal(page.view.message, '');
    assert.equal(page.view.busy, false);
    assert.deepEqual(plain(page.view.servers[0].addresses), [a, b]);
    assert.deepEqual(plain(client.session.addresses), [a, b]);
    assert.deepEqual(plain((await store.load()).addresses), [a, b]);
    assert.deepEqual(calls(), []);
  });
}
test('preferred and live addresses are independently protected, even if they differ', async () => {
  const client = await seed();
  client.session.server = b;
  const profile = await current(), page = await editor(profile);
  assert.equal(page.buttons.length, 1);
  const choice = page.open();
  assert.equal(choice.message, c);
  await choice.confirm();
  assert.equal(client.session.server, b);
  assert.equal((await current()).preferred, a);
  assert.deepEqual(plain(client.session.addresses), [a, b]);
});
test('single saved address and PIN gate have no remove-address action', async () => {
  await seed([a]);
  assert.equal((await editor(await current())).buttons.length, 0);
  await store.updateServer({ ...await current(), addresses: [a, b] });
  assert.equal((await editor(await current(), { locked: true })).buttons.length, 0);
});
for (const edit of [{ busy: true }, { serverName: 'unsaved' }, { addressText: a + '\n' + d }]) {
  test('no immediate removal while ' + Object.keys(edit)[0] + ' is pending', async () => {
    await seed();
    const before = bytes(), page = await editor(await current(), edit);
    assert.equal(page.buttons.length, 2);
    for (const button of page.buttons) {
      assert.equal(button.attrs.enabled[0], false);
      button.attrs.onClick[0]();
    }
    assert.equal(page.dialog(), undefined);
    assert.deepEqual(bytes(), before);
  });
}
function invalidate(kind, page, client) {
  const view = page.view;
  switch (kind) {
    case 'cancel': break;
    case 'hide-show': view.onPageHide(); view.visible = true; view.addressClient = client; break;
    case 'PIN': view.locked = true; view.removalLockChanged(); view.locked = false; break;
    case 'lock': lock.locked = true; break;
    case 'owner': app.client = h.activate('other'); break;
    case 'replacement': view.originalServer = plain(view.originalServer); break;
    case 'draft': view.addressText = a; break;
    case 'name': view.serverName = 'changed'; break;
    case 'list': view.servers = []; break;
    case 'preferred': view.servers = [{ ...view.servers[0], preferred: b }]; break;
    case 'recovery': client.session.server = b; break;
    default: throw Error(kind);
  }
}
for (const reason of ['cancel', 'hide-show', 'PIN', 'lock', 'owner', 'replacement', 'draft', 'name', 'list', 'preferred', 'recovery']) {
  test('a confirmation cannot outlive ' + reason, async () => {
    const client = await seed(), before = bytes(), page = await editor(await current());
    const intent = page.open();
    if (reason === 'cancel') intent.cancel();
    invalidate(reason, page, client);
    await intent.confirm();
    assert.deepEqual(bytes(), before);
    assert.equal(page.view.busy, false);
    assert.equal(page.view.editingId, 'server');
    assert.deepEqual(calls(), []);
  });
}
test('another prompt supersedes the first, repeated confirmation writes once', async () => {
  await seed();
  const before = bytes(), page = await editor(await current());
  const first = page.open(0), last = page.open(1);
  first.cancel();
  await first.confirm();
  assert.deepEqual(bytes(), before);
  await Promise.all([last.confirm(), last.confirm()]);
  const after = bytes();
  await last.confirm();
  assert.deepEqual(bytes(), after);
  assert.deepEqual(plain((await current()).addresses), [a, b]);
});
test('captured address control cannot act on a reopened editor', async () => {
  await seed();
  const page = await editor(await current());
  const click = page.buttons[0].attrs.onClick[0];
  page.view.endEditing();
  page.view.editServer(await current());
  click();
  assert.equal(page.dialog(), undefined);
});
test('two users retain their credentials, server name and account stores after a cold read', async () => {
  const client = await seed();
  await store.save({ ...client.session, userId: 'b', userName: 'Other', token: 'fixture-other' });
  await store.select('server_a');
  const previous = plain(await store.list()), stores = [app.local, app.experience, app.downloads, app.snapshot];
  const saved = await current();
  await remove(saved);
  assert.deepEqual(plain(saved.addresses), [a, b, c]);
  assert.deepEqual(plain(await current()), { id: 'server', addresses: [a, c], preferred: a, name: '  Home  ' });
  assert.deepEqual(plain(await store.list()), previous);
  assert.equal(app.client, client);
  assert.ok([app.local, app.experience, app.downloads, app.snapshot].every((v, i) => v === stores[i]));
  assert.equal((await store.get('server_b')).token, 'fixture-other');
  assert.equal((await store.load()).token, client.session.token);
  for (const key of ['server_a', 'server_b']) assert.deepEqual(plain((await store.get(key)).addresses), [a, c]);
  assert.deepEqual(calls(), []);
});
for (const mode of ['logged-out', 'other-server']) {
  test(mode + ' can remove a backup locally without a login', async () => {
    const client = mode === 'other-server' ? await seed([a]) : undefined;
    const profile = { id: 'other', name: 'Away', addresses: [c, d], preferred: d };
    await store.updateServer(profile);
    const page = await editor(profile);
    assert.equal(page.buttons.length, 1);
    await page.open().confirm();
    assert.deepEqual(plain((await store.servers()).find(s => s.id === 'other')), { ...profile, addresses: [d] });
    assert.equal(app.client, client);
    assert.equal((await store.list()).length, client ? 1 : 0);
    if (client) assert.deepEqual(plain(client.session.addresses), [a]);
    assert.deepEqual(calls(), []);
  });
}
for (const reason of ['preferred', 'live', 'only', 'unknown', 'alias', 'reordered', 'renamed', 'deleted', 'other-owner',
  'permission', 'busy', 'tasks', 'PIN']) {
  test('service rejects ' + reason + ' without changes', async () => {
    const client = await seed(reason === 'only' ? [a] : [a, b, c]);
    const server = await current();
    let target = b;
    if (reason === 'preferred' || reason === 'only') target = a;
    if (reason === 'live') client.session.server = b;
    if (reason === 'unknown') target = d;
    if (reason === 'alias') target = b + '/';
    if (reason === 'reordered') await store.updateServer({ ...server, addresses: [a, c, b] });
    if (reason === 'renamed') await store.updateServer({ ...server, name: 'Changed' });
    if (reason === 'deleted') await store.removeServer('server');
    if (reason === 'other-owner') server.id = 'other';
    if (reason === 'busy') app.accountBusy = true;
    if (reason === 'tasks') app.syncing = true;
    if (reason === 'PIN') lock.locked = true;
    const before = bytes(), live = plain(client.session);
    try { await assert.rejects(remove(server, target, () => reason !== 'permission'),
      /account_switching|tasks_active|lock_pin_wrong|server_address_cancelled|invalid_server|account_not_found/); }
    finally { app.accountBusy = false; }
    assert.deepEqual(bytes(), before);
    assert.deepEqual(plain(client.session), live);
    assert.deepEqual(calls(), []);
  });
}
async function duringWrite(kind, start, during) {
  const wait = h.deferred(), add = asset.add;
  let hit = false;
  asset.add = async args => {
    await add(args);
    const isRoot = new TextDecoder().decode(args.get('alias')) === root;
    if ((kind === 'root') === isRoot && !hit) { hit = true; await wait.promise; }
  };
  let writing;
  try {
    writing = start();
    await settle();
    assert.ok(hit, 'write reached ' + kind);
    await during();
  } finally {
    wait.resolve();
    try { await writing; } finally { asset.add = add; }
  }
}
for (const stage of ['part', 'root']) {
  for (const reason of ['hide-show', 'PIN', 'owner', 'draft']) {
    test('cancel ' + stage + ' on ' + reason + ' restores original Asset and backup list', async () => {
      const client = await seed(), before = bytes(), page = await editor(await current());
      await duringWrite(stage, page.open().confirm, () => invalidate(reason, page, client));
      assert.deepEqual(bytes(), before);
      assert.deepEqual(plain(client.session.addresses), [a, b, c]);
      assert.equal(page.view.editingId, 'server');
      assert.equal(page.view.busy, false);
    });
  }
}
test('root failure preserves the entry and allows a second attempt', async () => {
  const client = await seed(), before = bytes(), page = await editor(await current());
  const add = asset.add;
  asset.add = async attrs => {
    if (new TextDecoder().decode(attrs.get('alias')) === root) throw Error('fixture write failed');
    await add(attrs);
  };
  try { await page.open().confirm(); } finally { asset.add = add; }
  assert.ok(page.view.message);
  assert.equal(page.view.busy, false);
  assert.deepEqual(bytes(), before);
  assert.deepEqual(plain(client.session.addresses), [a, b, c]);
  await page.open().confirm();
  assert.equal(page.view.message, '');
  assert.deepEqual(plain((await current()).addresses), [a, c]);
});
test('a concurrent credential update between read and commit wins', async () => {
  const client = await seed();
  const prepare = store.prepareServerChange;
  let updated;
  store.prepareServerChange = async check => {
    const change = await prepare.call(store, check);
    await store.save({ ...client.session, token: 'fixture-refreshed' });
    updated = bytes();
    return change;
  };
  try { await assert.rejects(remove(await current()), /account_switching/); }
  finally { store.prepareServerChange = prepare; }
  assert.deepEqual(bytes(), updated);
  assert.equal((await store.load()).token, 'fixture-refreshed');
  assert.deepEqual(plain(client.session.addresses), [a, b, c]);
});
for (const mode of ['edit', 'remove', 'during-commit', 'replace']) {
  test('late anonymous success cannot reconnect to removed address via ' + mode, async () => {
    if (mode === 'during-commit' || mode === 'remove') assert.equal(typeof app.removeServerAddress, 'function');
    const client = await seed([a, b]), profile = await current(), pending = h.deferred();
    h.queue.push(outage(), pending.promise);
    const work = request(client).then(() => 'unexpected success', () => 'failed');
    await settle();
    assert.deepEqual(calls(), [[a + '/Items', 'GET', true], [b + '/System/Info/Public', 'GET', false]]);
    const resume = async () => {
      h.queue.push(h.response({ Items: [] }));
      pending.resolve(info());
      assert.equal(await work, 'failed');
    };
    if (mode === 'during-commit') {
      await duringWrite('root', () => remove(profile), resume);
    } else {
      if (mode === 'edit') await app.saveServer('server', profile.name, [a], () => true, profile);
      if (mode === 'remove') await remove(profile);
      if (mode === 'replace') {
        h.queue.push(info());
        await app.saveServer('server', profile.name, [c], () => true, profile);
      }
      await resume();
    }
    assert.equal(client.session.server, a);
    assert.equal(calls().length, mode === 'replace' ? 3 : 2);
    assert.equal(calls().filter(row => row[2]).length, 1);
    assert.equal(app.client.session.server, mode === 'replace' ? c : a);
    assert.deepEqual(plain((await current()).addresses), [mode === 'replace' ? c : a]);
  });
}
for (const which of ['pending', 'later']) {
  test('shared recovery skips ' + which + ' removed candidate but tries remaining known routes', async () => {
    assert.equal(typeof app.removeServerAddress, 'function');
    const client = await seed([a, b, c, d]), pending = h.deferred();
    h.queue.push(outage(), outage(), pending.promise);
    const reads = [request(client), request(client, '/UserViews')];
    await settle();
    assert.equal(calls().length, 3);
    await remove(await current(), which === 'pending' ? b : c);
    h.queue.push(info(), h.response([]), h.response([]));
    pending.resolve(info(which === 'pending' ? 'server' : 'different'));
    await Promise.all(reads);
    const next = which === 'pending' ? c : d;
    assert.equal(client.session.server, next);
    assert.deepEqual(calls().slice(2, 4), [[b + '/System/Info/Public', 'GET', false],
      [next + '/System/Info/Public', 'GET', false]]);
    assert.equal(calls().length, 6);
    assert.ok(calls().slice(4).every(row => row[0].startsWith(next + '/') && row[2]));
    assert.equal((await store.load()).server, next);
  });
}
for (const method of ['POST', 'DELETE']) {
  test(method + ' is not replayed after removing the pending backup', async () => {
    assert.equal(typeof app.removeServerAddress, 'function');
    const client = await seed(), pending = h.deferred();
    h.queue.push(outage(), pending.promise, info());
    const work = assert.rejects(request(client, '/Items', method));
    await settle();
    await remove(await current());
    pending.resolve(info());
    await work;
    assert.equal(client.session.server, c);
    assert.deepEqual(calls(), [[a + '/Items', method, true], [b + '/System/Info/Public', 'GET', false],
      [c + '/System/Info/Public', 'GET', false]]);
  });
}
async function run() {
  let failed = 0;
  for (const { name, run } of tests) {
    h.reset();
    try {
      await run();
      assert.equal(app.accountBusy, false);
      console.log('PASS ' + name);
    } catch (e) {
      failed++;
      console.error('FAIL ' + name, e.message.slice(0, 130), e.stack.split('\n')[1]);
    }
  }
  if (failed) throw Error(failed + ' of ' + tests.length + ' checks failed');
  console.log(tests.length + ' server address removal checks passed. SDK-rendered UI, HTTP and Asset fixtures.');
}
run().catch(e => { console.error(e.message); process.exitCode = 1; });
