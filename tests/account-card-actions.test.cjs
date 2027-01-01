// Run the DevEco-transformed selection pages with real session and account services.
// The vault, network, and router use isolated fixtures.
const assert = require('node:assert/strict');
const h = require('./feature-regression.test.cjs');
const { render, flat, button } = require('./brand-forms.test.cjs');
const { AppService: app } = h.load('service/AppService.ets');
const { SessionStore: store } = h.load('service/SessionStore.ets');
const { AppLock: lock } = h.load('service/AppLock.ets');
const alt = 'https://backup.invalid/proxy', remote = 'https://north.invalid/media';
const snapshot = () => Array.from(h.assets, ([k,v]) => [k, Buffer.from(v)]).sort();
const tests = [], test = (name, run) => tests.push({name, run});
const title = { user: 'Cove', address: alt, server: 'North', manager: 'North' };
const confirmKey = { user: 'remove_account_confirm', server: 'remove_server_confirm', manager: 'remove_server_confirm', address: alt };
const reply = value => ({ responseCode: 200, result: JSON.stringify(value) });
const info = id => reply({ Id: id, ProductName: 'Jellyfin Server', Version: '10.10.0', ServerName: id === 'north' ? 'North' : 'Lake' });
const tick = () => new Promise(resolve => setImmediate(resolve));
const settle = async () => { for (let i = 0; i < 8; i++) await tick(); };
async function page(mode, scale = 1, remembered = true) {
  h.reset();
  const owner = h.activate('a'), first = owner.session.server;
  Object.assign(owner.session, { userName: 'Coral', serverName: 'Lake', addresses: [first, alt] });
  const other = { ...owner.session, serverId: 'north', serverName: 'North', userId: 'c', userName: 'Wharf',
    server: remote, addresses: [remote] };
  await store.save(other);
  await store.save({ ...owner.session, userId: 'b', userName: 'Cove' });
  await store.save(owner.session);
  await store.updateServer({ id: 'server', name: 'Lake', addresses: [first, alt], preferred: first });
  if (!remembered) await store.remove('north_c');
  const scoped = mode !== 'manager';
  const accounts = (await store.list()).filter(u => mode === 'user' ? u.serverId === 'server' : mode !== 'address');
  const servers = (await store.servers()).filter(s => mode === 'user' || mode === 'address' ? s.id === 'server' : true);
  const routes = [], router = { back: () => routes.push('back'), replaceUrl: async r => routes.push(r.url), clear: () => routes.push('clear') };
  const f = render('Accounts', {
    strings: { text: (k,...args) => [k,...args].join(' '), errorText: e => e.message },
    appService: app, sessionStore: store, appLock: lock, addressClient: owner, visible: true, locked: false, accounts, servers,
    router, serversOnly: mode === 'server', usersOnly: mode === 'user', addressesOnly: mode === 'address',
    scopedServerId: scoped ? 'server' : '', viewportWidth: scale === 1 ? 360 : 760, viewportHeight: scale === 1 ? 740 : 280
  }, scale);
  const heads = () => flat(f.roots).filter(n => n.type === 'Button' && n.attrs.accessibilityText && n.attrs.onClick);
  const header = label => heads().find(n => n.attrs.accessibilityText[0] === label);
  const holds = f.gestures.filter(g => g.type === 'LongPressGesture');
  const dialog = () => f.events.findLast(ev => ev[0] === 'customDialog')?.[1].data;
  return { ...f, owner, first, routes, header, holds, dialog, before: snapshot() };
}

const modes = ['user', 'address', 'server', 'manager'];
const names = f => (f.view.usersOnly ? f.view.accounts.map(u => u.userName) :
  f.view.addressesOnly ? f.view.servers[0].addresses :
  [...(f.view.serversOnly ? [] : f.view.accounts.map(u => u.userName)), ...f.view.servers.map(s => s.name)]);
function hold(f, label) {
  const g = f.holds[names(f).indexOf(label)];
  assert.ok(g, label);
  assert.equal(g.args[0].repeat, false);
  return g.callbacks.onAction;
}
const tap = (f, label) => f.header(label).attrs.onClick[0];
const active = (f, mode) => mode === 'user' ? 'Coral' : mode === 'address' ? f.first : 'Lake';
function untouched(f) {
  assert.deepEqual(f.routes, []);
  assert.equal(app.client, f.owner);
  assert.equal(h.requests.length, 0);
  assert.deepEqual(snapshot(), f.before);
}
function redraw(f) { f.roots.length = 0; f.view.initialRender(); }
const press = (f, label) => button(f, label).attrs.onClick[0]();
const add = { user: 'add_server_user', address: 'add_server_address', server: 'add_server' };
for (const mode of ['user', 'server', 'manager']) {
  test(mode + ' card images leave the hold with their own row', async () => {
    const f = await page(mode);
    for (const label of mode === 'manager' ? ['Cove', 'North'] : [title[mode]]) {
      const images = flat(f.header(label).children).filter(n => n.type === 'Image');
      assert.deepEqual(images.map(n => n.attrs.draggable?.[0]), [false]);
      hold(f, label)();
      const d = f.dialog();
      assert.ok(d.message.includes(label));
      d.choose(0);
      await settle();
      untouched(f);
    }
  });
}
for (const saved of [false, true]) {
  test('decoded portrait preserves the drag policy of its caller, saved=' + saved, () => {
    const f = render('UserPortrait', saved ? { allowImageDrag: false } : {});
    f.view.bitmap = { release: async () => {} };
    redraw(f);
    const image = flat(f.roots).find(n => n.type === 'Image');
    assert.ok(image.attrs.onError);
    assert.equal(image.attrs.draggable[0], !saved);
  });
}
for (const mode of ['user', 'address', 'server']) {
  for (const via of ['system', 'header']) test(mode + ' ' + via + ' back returns from form to its list before leaving settings', async () => {
    const f = await page(mode, via === 'system' ? 1 : 2);
    await press(f, add[mode]); redraw(f);
    assert.equal(f.view.adding, true);
    if (mode === 'user') { f.view.username = 'draft'; f.view.password = 'fixture'; }
    else { f.view.server = 'https://draft.invalid'; }
    f.view.message = 'old';
    if (via === 'system') assert.equal(f.view.onBackPress(), true);
    else await press(f, 'back');
    await settle(); redraw(f);
    assert.equal(f.view.adding, false);
    assert.equal(f.view.username + f.view.password + f.view.server + f.view.message, '');
    assert.ok(f.header(title[mode]));
    assert.equal(f.view.onBackPress(), false);
    untouched(f);
    await press(f, 'back');
    assert.deepEqual(f.routes, ['back']);
  });
}
test('closed user form cannot populate, submit or close a later visit', async () => {
  const f = await page('user');
  await press(f, add.user); redraw(f);
  const picker = f.childViews.findLast(v => v.constructor.name === 'PublicUserPicker');
  const password = flat(f.roots).filter(n => n.type === 'TextInput').at(-1);
  const close = button(f, 'saved_accounts').attrs.onClick[0];
  await close(); redraw(f);
  await press(f, add.user); redraw(f);
  f.view.username = 'new';
  picker.onSelect('stale'); picker.onQuickConnect(true);
  password.attrs.onChange[0]('old');
  password.attrs.onSubmit[0](password.attrs.enterKeyType[0]);
  await close(); await settle();
  assert.equal(f.view.adding, true);
  assert.equal(f.view.username, 'new');
  assert.equal(f.view.password, '');
  assert.equal(f.view.quickAvailable, undefined);
  untouched(f);
});
test('user back cancels pairing before dismissing the login and keeps the manager independent', async () => {
  const f = await page('user');
  await press(f, add.user); redraw(f);
  f.view.quickCode = '123456'; f.view.username = 'draft';
  await press(f, 'back');
  assert.equal(f.view.quickCode, '');
  assert.equal(f.view.adding, true);
  assert.equal(f.view.username, 'draft');
  assert.equal(f.view.onBackPress(), true);
  assert.equal(f.view.adding, false);
  untouched(f);
  const manager = await page('manager');
  await press(manager, 'add_account_server');
  assert.equal(manager.view.onBackPress(), false);
  await press(manager, 'back');
  assert.deepEqual(manager.routes, ['back']);
});
for (const mode of ['user', 'address', 'server']) test(mode + ' back invalidates an in-flight form before a new visit', async () => {
  const f = await page(mode);
  await press(f, add[mode]); redraw(f);
  const method = mode === 'user' ? 'login' : 'addServerAddress', original = app[method];
  let allowed, reject;
  app[method] = (...args) => new Promise((_, fail) => {
    allowed = args[mode === 'user' ? 3 : 2]; reject = fail;
  });
  try {
    if (mode === 'user') f.view.username = 'draft';
    else f.view.server = 'https://draft.invalid';
    const pending = mode === 'user' ? f.view.login() : f.view.saveServer();
    assert.equal(allowed(), true);
    assert.equal(f.view.onBackPress(), true);
    assert.equal(allowed(), false);
    await settle(); redraw(f);
    await press(f, add[mode]);
    f.view.message = 'new visit';
    reject(Error('late failure')); await pending;
    assert.equal(allowed(), false);
    assert.equal(f.view.adding, true);
    assert.equal(f.view.message, 'new visit');
    assert.equal(f.view.busy, false);
    untouched(f);
  } finally { app[method] = original; }
});
for (const mode of modes) {
  test(mode + ' tap checks the chosen endpoint and user before going home', async () => {
    const f = await page(mode);
    const id = mode === 'user' ? 'b' : mode === 'address' ? 'a' : 'c';
    const url = mode === 'address' ? alt : mode === 'user' ? f.first : remote;
    h.queue.push(info(id === 'c' ? 'north' : 'server'), reply({ Id: id, Name: id }));
    await tap(f, title[mode])();
    await settle();
    assert.equal(f.view.message, '');
    assert.deepEqual(f.routes, ['pages/Index', 'clear']);
    assert.equal((await store.load()).userId, id);
    assert.equal(app.client.session.server, url);
    assert.deepEqual(h.requests.map(r => [r.url.split('?')[0], r.options.header.Authorization.includes('Token=')]),
      [[url + '/System/Info/Public', false], [url + '/Users/Me', true]]);
  });
  test(mode + ' active target tap checks local ownership and returns once', async () => {
    const f = await page(mode);
    const press = tap(f, active(f, mode));
    await Promise.all([press(), press()]);
    await settle();
    assert.equal(app.client, f.owner);
    assert.deepEqual(f.routes, ['pages/Index', 'clear']);
    assert.deepEqual(snapshot(), f.before);
    assert.equal(h.requests.length, 0);
  });
  test(mode + ' short window exposes the correct name and independent removal dialog', async () => {
    const f = await page(mode, 2);
    const label = title[mode], b = f.header(label);
    assert.ok(b.attrs.constraintSize[0].minHeight >= 44);
    assert.equal(b.attrs.enabled[0], true);
    hold(f, label)();
    const d = f.events.findLast(e => e[0] === 'customDialog')[1].data;
    assert.ok(d.message.includes(confirmKey[mode]) && d.message.includes(label));
    assert.equal(d.actions[0].defaultFocus, true);
    d.choose(0);
    await settle();
    untouched(f);
  });
  test(mode + ' hold confirms the exact target once without switching', async () => {
    const f = await page(mode);
    const press = hold(f, title[mode]);
    press();
    const first = f.dialog();
    assert.ok(first.message.includes(confirmKey[mode]) && first.message.includes(title[mode]));
    if (mode === 'server' || mode === 'manager') assert.ok(first.message.includes(remote));
    first.release();
    await first.actions[1].action();
    untouched(f);
    press();
    const d = f.dialog();
    assert.notEqual(first, d);
    const submit = d.actions[1].action;
    await Promise.all([submit(), submit()]);
    assert.equal(f.view.message, '');
    assert.equal(h.requests.length, 0);
    assert.deepEqual(f.routes, []);
    const accounts = await store.list(), servers = await store.servers();
    assert.equal(accounts.find(u => u.active).userName, 'Coral');
    assert.equal(accounts.some(u => u.userName === 'Cove'), mode !== 'user');
    assert.equal(servers.some(s => s.name === 'North'), mode === 'address' || mode === 'user');
    assert.equal(servers.find(s => s.name === 'Lake').addresses.includes(alt), mode !== 'address');
  });
  for (const event of ['hide', 'lock', 'target replaced', 'busy']) {
    test(mode + ' discards captured actions on ' + event, async () => {
      const f = await page(mode), press = hold(f, title[mode]), choose = tap(f, title[mode]);
      press();
      const d = f.dialog();
      if (event === 'hide') {
        const users = f.view.accounts, profiles = f.view.servers;
        f.view.onPageHide();
        Object.assign(f.view, { visible: true, accounts: users, servers: profiles, addressClient: f.owner });
      }
      if (event === 'lock') { f.view.locked = true; f.view.removalLockChanged(); f.view.locked = false; }
      if (event === 'target replaced') {
        if (mode === 'user') f.view.accounts.find(v => v.userName === 'Cove').userName = 'Changed';
        else f.view.servers.find(v => v.name === (mode === 'address' ? 'Lake' : 'North')).name = 'Changed';
      }
      if (event === 'busy') f.view.busy = true;
      await d.actions[1].action();
      press(); await choose(); await settle();
      assert.equal(f.dialog(), d);
      assert.equal(f.view.adding, false);
      untouched(f);
    });
  }
}
for (const mode of ['user','address']) test('current ' + mode + ' cannot be removed by holding', async () => {
  const f = await page(mode);
  hold(f, active(f, mode))();
  assert.equal(f.dialog(), undefined);
  untouched(f);
});
for (const mode of ['server', 'manager']) test(mode + ' with no remembered user opens the selected login', async () => {
  const f = await page(mode, 1, false);
  await tap(f,'North')();
  assert.equal(f.view.discoveredId, 'north');
  assert.equal(f.view.server, remote);
  assert.equal(f.view.username, '');
  assert.equal(f.view.adding, true);
  untouched(f);
});
test('holding the active server asks about the whole server, cancel keeps all users', async () => {
  const f = await page('server');
  hold(f, 'Lake')();
  const d = f.dialog();
  assert.ok(d.message.includes('Lake') && d.message.includes(f.first));
  d.actions[0].action();
  await d.actions[1].action();
  untouched(f);
});
test('retained explicit user removal cannot open after a page visit', async () => {
  const f = await page('user');
  const remove = flat(f.roots).find(n => n.type === 'Button' &&
    n.attrs.accessibilityText?.[0] === 'app.string.remove_saved_account' && n.attrs.enabled[0]);
  const users = f.view.accounts;
  f.view.onPageHide();
  f.view.visible = true;
  f.view.accounts = users;
  remove.attrs.onClick[0]();
  assert.equal(f.dialog(), undefined);
  untouched(f);
});
test('wrong server identity never receives saved credentials on address tap', async () => {
  const f = await page('address');
  h.queue.push(info('unrelated'));
  await tap(f, alt)();
  await settle();
  assert.equal(f.view.message, 'server_identity_mismatch');
  assert.deepEqual(h.requests.map(r => r.options.header.Authorization.includes('Token=')), [false]);
  assert.deepEqual(f.routes, []);
  assert.deepEqual(snapshot(), f.before);
});
(async () => {
  for (const {name, run} of tests) { await run(); console.log('PASS ' + name); }
  console.log(tests.length + ' account card action cases passed. Platform and network fixtures only.');
})().catch(e => { console.error(e); process.exitCode = 1; });
