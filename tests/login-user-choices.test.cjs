// Real service and SDK-compiled picker callbacks. HTTP, Asset and input events are fixtures.
const assert = require('node:assert/strict');
const h = require('./feature-regression.test.cjs');
const { render, flat, button } = require('./brand-forms.test.cjs');
const { SessionStore: store } = h.load('service/SessionStore.ets');
const { loadPublicUsers } = h.load('service/PublicUsers.ets');
const { JellyfinClient } = h.load('service/JellyfinClient.ets');
const tests = [];
const test = (name, check) => tests.push([name, check]);
const tick = () => new Promise(resolve => setImmediate(resolve));
const server = 'https://one.invalid/path';
const backup = 'https://backup.invalid/path';
const other = 'https://other.invalid';
const account = (userId, userName, host = server, serverId = 'island') => ({
  server: host, serverId, userId, userName, deviceId: 'fixture-device', token: 'fixture-only'
});
const person = (Id, Name) => ({ Id, Name, ServerId: 'island' });
const info = (Id = 'island', Version = '10.10.0') => h.response({ Id, ProductName: 'Jellyfin Server', Version });
const names = rows => Array.from(rows, r => r.name);
const assets = () => Array.from(h.assets, ([key, bytes]) => [key, Array.from(bytes)]);
async function seed() {
  await store.save(account('one', 'Saved One'));
  await store.save(account('two', 'Private Two'));
  await store.save(account('one', 'Another One', other, 'other'));
  await store.save(account('three', 'Another Three', other, 'other'));
}
async function heldResponse(action) {
  const request = JellyfinClient.prototype.publicUsers;
  const arrived = h.deferred(), release = h.deferred();
  JellyfinClient.prototype.publicUsers = async function () {
    const users = await request.call(this);
    arrived.resolve();
    await release.promise;
    return users;
  };
  try {
    h.queue.push(info(), h.response([person('x', 'Public')]));
    const work = loadPublicUsers(server, 'island');
    await Promise.race([arrived.promise, work.then(() => assert.fail('request did not reach user list'))]);
    await action();
    release.resolve();
    return await work;
  } finally {
    release.resolve();
    JellyfinClient.prototype.publicUsers = request;
  }
}
for (const version of ['10.8.13', '10.10.0']) {
  test(version + ' saved first, stable public order, anonymous and read-only', async () => {
    await seed();
    const before = assets();
    h.queue.push(info('island', version), h.response([
      person('b', 'Same'), person('one', 'Remote One'), person('a', 'Same'), person('b', 'Discard')
    ]));
    const users = await loadPublicUsers('  ' + server + '// ', 'island');
    assert.deepEqual(users, [
      { id: 'one', name: 'Saved One', saved: true }, { id: 'two', name: 'Private Two', saved: true },
      { id: 'b', name: 'Same' }, { id: 'a', name: 'Same' }
    ]);
    assert.deepEqual(h.requests.map(r => new URL(r.url).pathname), ['/path/System/Info/Public', '/path/Users/Public']);
    for (const { url, options } of h.requests) {
      assert.doesNotMatch(JSON.stringify([url, options]), /Token=|fixture-only|Saved One|Private Two|Another Three/);
      assert.equal(options.method, 'GET');
    }
    assert.deepEqual(assets(), before);
  });
  test(version + ' empty public response retains only same-server saved users', async () => {
    await seed();
    h.queue.push(info('island', version), h.response([]));
    assert.deepEqual(names(await loadPublicUsers(server)), ['Saved One', 'Private Two']);
  });
}
test('legacy login lookup does not migrate or replace a credential', async () => {
  h.assets.set('cineisle.current.session', new TextEncoder().encode(JSON.stringify(account('old', 'Legacy'))));
  const before = assets();
  h.queue.push(info(), h.response([]));
  assert.deepEqual(names(await loadPublicUsers(server)), ['Legacy']);
  assert.deepEqual(assets(), before);
});
test('alternate saved address shares the same verified directory', async () => {
  await seed();
  await store.updateServer({ id: 'island', name: 'Island', addresses: [server, backup], preferred: server });
  h.queue.push(info(), h.response([]));
  assert.deepEqual(names(await loadPublicUsers(backup)), ['Saved One', 'Private Two']);
  assert.ok(h.requests.every(r => r.url.startsWith(backup + '/')));
});
test('an unregistered host claiming a known server ID cannot list saved users', async () => {
  await seed();
  h.queue.push(info(), h.response([person('x', 'Public')]));
  assert.deepEqual(names(await loadPublicUsers(backup, 'island')), ['Public']);
});
test('UUID spelling differences collapse without changing arbitrary IDs', async () => {
  await store.save(account('AAAAFFFF0011223344556677889900CC', 'Local'));
  h.queue.push(info(), h.response([person('aaaaffff-0011-2233-4455-6677889900cc', 'Remote'),
    person('a-b', 'First'), person('ab', 'Second')]));
  assert.deepEqual(names(await loadPublicUsers(server)), ['Local', 'First', 'Second']);
});
test('unusable local names cannot obscure valid public rows', async () => {
  await store.save(account('one', '  '));
  await store.save(account('two', 'x'.repeat(257)));
  await store.save(account('three', '名字'.repeat(128)));
  h.queue.push(info(), h.response([person('one', 'Alpha'), person('two', 'Beta')]));
  assert.deepEqual(names(await loadPublicUsers(server)), ['名字'.repeat(128), 'Alpha', 'Beta']);
});
test('discovery and saved profile disagreement stops before the network', async () => {
  await seed();
  h.queue.push(info(), h.response([]));
  await assert.rejects(loadPublicUsers(server, 'other'), /server_identity_mismatch/);
  assert.equal(h.requests.length, 0);
});
test('unsaved discovery ID is verified before requesting names', async () => {
  h.queue.push(info('different'), h.response([]));
  await assert.rejects(loadPublicUsers(server, 'island'), /server_identity_mismatch/);
  assert.equal(h.requests.length, 1);
});
test('malformed public duplicates of saved names still reject the whole response', async () => {
  await seed();
  h.queue.push(info(), h.response([person('one', ' ')]));
  await assert.rejects(loadPublicUsers(server), /public_users_invalid/);
});
test('denied public response never publishes a partial local directory', async () => {
  await seed();
  h.queue.push(info(), { responseCode: 403, result: '' });
  await assert.rejects(loadPublicUsers(server), /permission_denied/);
  assert.equal(h.requests.length, 2);
});
test('current names are read after the network finishes', async () => {
  await seed();
  const result = await heldResponse(async () => {
    await store.remove('island_two');
    await store.save(account('one', 'Renamed'));
  });
  assert.deepEqual(names(result), ['Renamed', 'Public']);
});
test('address removed during lookup does not retain access to saved names', async () => {
  await seed();
  await assert.rejects(heldResponse(() => store.updateServer({
    id: 'island', name: 'Island', addresses: [backup], preferred: backup
  })), /server_identity_mismatch/);
});
for (const phase of ['start', 'after identity', 'after response']) {
  test('cancel ' + phase + ' suppresses remaining work', async () => {
    await seed();
    h.queue.push(info(), h.response([person('one', 'Remote')]));
    const limit = ['start', 'after identity', 'after response'].indexOf(phase);
    await assert.rejects(loadPublicUsers(server, 'island', () => h.requests.length < limit), /cancelled/);
    assert.equal(h.requests.length, limit);
  });
}

function form(name, options = {}, scale = 1) {
  const ui = render(name, { ready: true, signedIn: false, adding: true, server, discoveredId: 'island',
    username: 'Current', password: 'synthetic-only', ...options }, scale);
  const picker = ui.childViews.find(v => v.constructor.name === 'PublicUserPicker');
  const input = flat(ui.roots).find(n => n.type === 'TextInput' && n.attrs.id?.[0]?.endsWith('login-password'));
  return { ...ui, picker, input };
}
for (const page of ['Accounts', 'Index']) {
  test(page + ' selected server loads once and choosing a name never authenticates', async () => {
    await seed();
    h.queue.push(info(), h.response([person('x', 'Public')]), h.response(true));
    const f = form(page, { publicRequest: loadPublicUsers });
    f.picker.aboutToAppear();
    await tick();
    assert.deepEqual(names(f.picker.users), ['Saved One', 'Private Two', 'Public']);
    assert.equal(h.requests.length, 3);
    f.picker.onSelect('Private Two');
    assert.equal(f.view.username, 'Private Two');
    assert.equal(f.view.password, '');
    assert.ok(f.events.some(e => e[0] === 'focus' && e[1].endsWith('login-password')));
    assert.equal(h.requests.length, 3);
    f.picker.aboutToDisappear();
  });
  test(page + ' manual typing stays local until a button is pressed', async () => {
    const seen = [];
    const f = form(page, { discoveredId: '', publicRequest: async (...args) => { seen.push(args); return []; } });
    f.picker.aboutToAppear();
    f.view.changeServer(backup);
    f.picker.server = backup;
    f.picker.serverChanged();
    await tick();
    assert.equal(seen.length, 0);
    await button(f, 'public_users_load').attrs.onClick[0]();
    assert.equal(seen.length, 1);
    assert.equal(seen[0][0], backup);
    assert.equal(seen[0][1], '');
    assert.equal(f.picker.loaded, true);
    f.picker.aboutToDisappear();
  });
  test(page + ' offline preference suppresses automatic HTTP', async () => {
    let calls = 0;
    const f = form(page, { publicRequest: async () => { calls++; return []; } });
    f.settings.offline = true;
    f.picker.aboutToAppear();
    await tick();
    assert.equal(calls, 0);
    f.picker.aboutToDisappear();
  });
  for (const change of ['hide', 'lock', 'server', 'account', 'busy']) {
    test(page + ' delayed names ignored after ' + change, async () => {
      const delayed = h.deferred();
      let count = 0;
      const f = form(page, { publicRequest: () => { count++; return delayed.promise; } });
      f.picker.aboutToAppear();
      await tick();
      assert.equal(count, 1);
      if (change === 'hide') f.view[page === 'Accounts' ? 'visible' : 'discoveryVisible'] = false;
      if (change === 'lock') f.view.locked = true;
      if (change === 'server') f.view.changeServer(other);
      if (change === 'account') f.AppService.client = { session: { userId: 'switched' } };
      if (change === 'busy') f.view.busy = true;
      delayed.resolve([{ id: 'one', name: 'Stale', saved: true }]);
      await tick();
      assert.equal(f.picker.users.length, 0);
      assert.equal(f.picker.loaded, false);
      assert.equal(f.picker.busy, false);
      f.picker.aboutToDisappear();
    });
  }
  for (const [width, height, scale] of [[320, 700, 1], [760, 320, 2]]) {
    test(page + ' keyboard Go submits once through password login at ' + width + 'vp', async () => {
      const wait = h.deferred(), calls = [];
      const f = form(page, { viewportWidth: width, viewportHeight: height }, scale);
      assert.ok(flat(f.roots).some(n => n.type === 'Scroll'));
      assert.equal(f.input.attrs.enterKeyType[0], 2);
      const submit = f.input.attrs.onSubmit[0];
      f.AppService.login = async (...args) => { calls.push(args); await wait.promise; throw Error('login_expired'); };
      submit(3);
      assert.equal(calls.length, 0);
      submit(2);
      submit(2);
      await tick();
      assert.equal(calls.length, 1);
      assert.equal(calls[0][0], server);
      assert.equal(calls[0][1], 'Current');
      assert.equal(calls[0][4], 'island');
      assert.equal(f.view.busy, true);
      wait.resolve();
      await tick();
      assert.equal(f.view.busy, false);
      assert.equal(f.view.message, 'login_expired');
    });
  }
  for (const action of ['empty user', 'hidden', 'locked', 'replaced form']) test(page + ' Go blocked for ' + action, async () => {
    const f = form(page);
    let count = 0;
    f.AppService.login = async () => { count++; throw Error('unexpected'); };
    if (action === 'empty user') f.view.username = '  ';
    if (action === 'hidden') f.view[page === 'Index' ? 'discoveryVisible' : 'visible'] = false;
    if (action === 'locked') f.view.locked = true;
    if (action === 'replaced form') {
      if (page === 'Index') f.view.signedIn = true;
      else f.view.quickEntry = true;
    }
    f.input.attrs.onSubmit[0](2);
    await tick();
    assert.equal(count, 0);
  });
}
test('saved section labels local users and stale actions cannot refill after a reload', () => {
  const selected = [];
  const f = render('PublicUserPicker', { alive: true, server, loaded: true,
    users: [{ id: 'a', name: 'Local', saved: true }, { id: 'b', name: 'Remote' }],
    onSelect: name => selected.push(name) }, 2);
  const nodes = flat(f.roots);
  const label = nodes.find(n => n.type === 'Text' && n.args[0] === 'app.string.saved_accounts');
  const buttons = nodes.filter(n => n.type === 'Button');
  assert.ok(label);
  assert.deepEqual(buttons.map(b => b.attrs.accessibilityText[0]), ['Local', 'app.string.public_users_load', 'Remote']);
  buttons[0].attrs.onClick[0]();
  buttons[2].attrs.onClick[0]();
  f.view.serverChanged();
  f.view.users = [{ id: 'a', name: 'Local', saved: true }];
  f.view.loaded = true;
  buttons[0].attrs.onClick[0]();
  assert.deepEqual(selected, ['Local', 'Remote']);
});
test('a hide and show cycle invalidates the first request even after the same server returns', async () => {
  const prior = h.deferred(), next = h.deferred();
  let calls = 0;
  const f = render('PublicUserPicker', { server, expectedServerId: 'island',
    publicRequest: () => (++calls === 1 ? prior.promise : next.promise) });
  f.view.aboutToAppear();
  await tick();
  f.view.active = false;
  f.view.serverChanged();
  f.view.active = true;
  f.view.serverChanged();
  await tick();
  assert.equal(calls, 2);
  prior.resolve([{ id: 'old', name: 'Old' }]);
  await tick();
  assert.equal(f.view.busy, true);
  assert.equal(f.view.loaded, false);
  next.resolve([{ id: 'new', name: 'New' }]);
  await tick();
  assert.deepEqual(names(f.view.users), ['New']);
  f.view.aboutToDisappear();
});
test('replacing a selected server while loading ignores the previous error and keeps the new list', async () => {
  const pending = h.deferred(), calls = [];
  const f = render('PublicUserPicker', { server, expectedServerId: 'island', publicRequest: async (url, id) => {
    calls.push([url, id]);
    return url === server ? pending.promise : [{ id: 'b', name: 'Other' }];
  } });
  f.view.aboutToAppear();
  await tick();
  assert.deepEqual(calls, [[server, 'island']]);
  f.view.server = other;
  f.view.serverChanged();
  f.view.expectedServerId = 'different';
  f.view.serverChanged();
  await tick();
  pending.reject(Error('permission_denied'));
  await tick();
  assert.deepEqual(calls, [[server, 'island'], [other, 'different']]);
  assert.deepEqual(names(f.view.users), ['Other']);
  assert.equal(f.view.message, '');
  f.view.aboutToDisappear();
});
function quickButton(f) {
  f.roots.length = 0;
  f.view.initialRender();
  return button(f, 'quick_connect_login');
}
for (const page of ['Accounts', 'Index']) {
  for (const [label, response, expected] of [
    ['enabled', h.response(true), true], ['disabled', h.response(false), false],
    ['not boolean', h.response('true'), false], ['denied', { responseCode: 403, result: '{}' }, false],
    ['server error', { responseCode: 503, result: '{}' }, false]
  ]) {
    test(page + ' checks Quick Connect anonymously when ' + label, async () => {
      await seed();
      const before = assets();
      h.queue.push(info(), h.response([person('x', 'Remote')]), response);
      const f = form(page, { publicRequest: loadPublicUsers });
      assert.ok(!button(f, 'quick_connect_login'), 'pending must not offer pairing');
      f.picker.aboutToAppear();
      await tick();
      assert.deepEqual(names(f.picker.users), ['Saved One', 'Private Two', 'Remote']);
      assert.equal(f.picker.message, '');
      assert.equal(!!quickButton(f), expected);
      assert.deepEqual(h.requests.map(r => new URL(r.url).pathname), [
        '/path/System/Info/Public', '/path/Users/Public', '/path/QuickConnect/Enabled'
      ]);
      for (const r of h.requests) {
        assert.equal(r.options.method, 'GET');
        assert.doesNotMatch(JSON.stringify(r), /Token=|fixture-only|synthetic-only|Saved One|Private Two|QuickConnect\/Initiate/i);
      }
      assert.equal(f.view.password, 'synthetic-only');
      assert.deepEqual(assets(), before);
      f.picker.aboutToDisappear();
    });
  }
  test(page + ' public list failure is independent of Quick Connect capability', async () => {
    h.queue.push(info(), { responseCode: 403, result: '{}' }, h.response(true));
    const f = form(page, { publicRequest: loadPublicUsers });
    f.picker.aboutToAppear();
    await tick();
    assert.ok(f.picker.message);
    assert.ok(quickButton(f));
    assert.equal(h.requests.length, 3);
    f.picker.aboutToDisappear();
  });
  test(page + ' unverified server cannot offer Quick Connect or receive a capability query', async () => {
    h.queue.push(info('mismatch'));
    const f = form(page, { publicRequest: loadPublicUsers });
    f.picker.aboutToAppear();
    await tick();
    assert.ok(f.picker.message);
    assert.equal(h.requests.length, 1);
    assert.equal(!!quickButton(f), false);
    f.picker.aboutToDisappear();
  });
  test(page + ' manual address still allows direct pairing until explicitly checked', async () => {
    const f = form(page, { discoveredId: '', publicRequest: loadPublicUsers });
    f.picker.aboutToAppear();
    await tick();
    assert.ok(button(f, 'quick_connect_login'));
    assert.equal(h.requests.length, 0);
    h.queue.push(info(), h.response([]), h.response(false));
    await button(f, 'public_users_load').attrs.onClick[0]();
    await tick();
    assert.equal(h.requests.length, 3);
    assert.equal(!!quickButton(f), false);
    f.view.changeServer(other);
    assert.ok(quickButton(f));
    assert.equal(h.requests.length, 3);
    f.picker.aboutToDisappear();
  });
  test(page + ' slow capability does not delay user choices and an explicit retry supersedes it', async () => {
    const gate = h.deferred(), original = JellyfinClient.prototype.quickEnabled;
    let checks = 0;
    JellyfinClient.prototype.quickEnabled = async () => ++checks === 1 ? gate.promise : false;
    try {
      h.queue.push(info(), h.response([person('one', 'First')]), info(), h.response([person('two', 'Second')]));
      const f = form(page, { publicRequest: loadPublicUsers });
      f.picker.aboutToAppear();
      await tick();
      assert.equal(checks, 1);
      assert.deepEqual(names(f.picker.users), ['First']);
      assert.equal(f.picker.busy, false);
      await f.picker.load();
      assert.equal(checks, 2);
      gate.resolve(true);
      await tick();
      assert.deepEqual(names(f.picker.users), ['Second']);
      assert.equal(!!quickButton(f), false);
      f.picker.aboutToDisappear();
    } finally { gate.resolve(false); JellyfinClient.prototype.quickEnabled = original; }
  });
  for (const event of ['hide', 'lock', 'account', 'retire', 'busy', 'new address']) {
    test(page + ' ignores late capability after ' + event, async () => {
      let publish;
      const f = form(page, { publicRequest: async (address, id, allowed, notify) => { publish = notify; return []; } });
      f.picker.aboutToAppear();
      await tick();
      assert.equal(typeof publish, 'function');
      if (event === 'hide') f.view[page === 'Accounts' ? 'visible' : 'discoveryVisible'] = false;
      if (event === 'lock') f.view.locked = true;
      if (event === 'account') f.AppService.client = { session: { userId: 'switched' } };
      if (event === 'retire') f.picker.aboutToDisappear();
      if (event === 'busy') f.view.busy = true;
      if (event === 'new address') f.view.selectDiscovered({ id: 'other', address: other, name: 'Other' });
      publish(true);
      assert.equal(!!quickButton(f), false);
      f.picker.aboutToDisappear();
    });
  }
  test(page + ' disabled can be refreshed and stale button cannot start pairing after revocation', async () => {
    let enabled = false;
    const f = form(page, { publicRequest: async (address, id, allowed, notify) => { notify(enabled); return []; } });
    f.picker.aboutToAppear();
    await tick();
    assert.equal(!!quickButton(f), false);
    enabled = true;
    await f.picker.load();
    const previous = quickButton(f);
    assert.ok(previous);
    enabled = false;
    await f.picker.load();
    let started = false;
    if (page === 'Accounts') f.view.quick = { cancel() {}, async begin() { started = true; throw Error('unexpected'); } };
    await previous.attrs.onClick[0]();
    assert.equal(started, false);
    assert.equal(!!quickButton(f), false);
    assert.equal(f.events.filter(e => e[0] === 'route').length, 0);
    f.picker.aboutToDisappear();
  });
}
for (const page of ['Accounts', 'Index']) {
  test(page + ' a slow directory does not block a verified 10.8 capability', async () => {
    const original = JellyfinClient.prototype.publicUsers, wait = h.deferred();
    JellyfinClient.prototype.publicUsers = () => wait.promise;
    try {
      h.queue.push(info('island', '10.8.13'), h.response(true));
      const f = form(page, { publicRequest: loadPublicUsers });
      f.picker.aboutToAppear();
      await tick();
      assert.equal(f.picker.busy, true);
      assert.ok(quickButton(f));
      assert.deepEqual(h.requests.map(r => new URL(r.url).pathname),
        ['/path/System/Info/Public', '/path/QuickConnect/Enabled']);
      wait.resolve([{ id: 'z', name: 'Late' }]);
      await tick();
      assert.deepEqual(names(f.picker.users), ['Late']);
      f.picker.aboutToDisappear();
    } finally { wait.resolve([]); JellyfinClient.prototype.publicUsers = original; }
  });
  test(page + ' retry after a busy form reloads both directory and availability once', async () => {
    const replies = [];
    const f = form(page, { publicRequest: async (address, id, allowed, notify) => {
      replies.push(notify);
      return [{ id: 'u', name: 'Attempt ' + replies.length }];
    } });
    f.picker.aboutToAppear();
    await tick();
    f.picker.available = false;
    f.picker.availabilityChanged();
    f.picker.available = true;
    f.picker.availabilityChanged();
    await tick();
    assert.equal(replies.length, 2);
    assert.deepEqual(names(f.picker.users), ['Attempt 2']);
    replies[0](true);
    assert.equal(!!quickButton(f), false);
    replies[1](true);
    assert.ok(quickButton(f));
    f.picker.aboutToDisappear();
  });
  test(page + ' manual server change forgets the old disabled response without auto-loading', async () => {
    let lookups = 0;
    const f = form(page, { publicRequest: async (address, id, allowed, notify) => {
      lookups++;
      notify(false);
      return [];
    } });
    f.picker.aboutToAppear();
    await tick();
    assert.equal(!!quickButton(f), false);
    f.view.changeServer(other);
    f.picker.server = other;
    f.picker.expectedServerId = '';
    f.picker.serverChanged();
    await tick();
    assert.equal(lookups, 1);
    assert.ok(quickButton(f));
    f.picker.aboutToDisappear();
  });
}
// Portrait HTTP is anonymous on both schema profiles. The list and visible rows own the work.
const { UserPortraits } = h.load('service/UserPortraits.ets');
const photo = () => ({ responseCode: 200, result: new Uint8Array([255, 216, 255, 234]).buffer });
async function directory(version = '10.10.0', rows = [person('one', 'Same'), person('two', 'Same')], allowed = () => true) {
  let portraits;
  h.queue.push(info('island', version), h.response(rows));
  const users = await loadPublicUsers(server, 'island', allowed, undefined, value => { portraits = value; });
  assert.ok(portraits);
  assert.equal(h.requests.length, 2);
  return { portraits, users };
}
function checkPortraitRequest(request, version, id) {
  const url = new URL(request.url);
  assert.equal(url.origin, 'https://one.invalid');
  assert.equal(url.pathname, version.startsWith('10.8.') ? '/path/Users/' + id + '/Images/Primary' : '/path/UserImage');
  assert.deepEqual(url.searchParams.getAll('userId'), version.startsWith('10.8.') ? [] : [id]);
  assert.equal(url.searchParams.get('maxWidth'), '160');
  assert.equal(url.searchParams.get('maxHeight'), '160');
  assert.equal(url.searchParams.get('format'), 'Jpg');
  assert.equal(request.options.method, 'GET');
  assert.equal(request.options.usingCache, false);
  assert.equal(request.options.maxLimit, 2097152);
  assert.deepEqual(Object.keys(request.options.header), ['Accept']);
  assert.doesNotMatch(request.url, /api_key|fixture-only|token/i);
}
for (const version of ['10.8.13', '10.10.0']) {
  test('portrait endpoint and no implicit authentication on ' + version, async () => {
    await seed();
    const before = assets();
    const { portraits, users } = await directory(version);
    assert.deepEqual(names(users), ['Saved One', 'Private Two']);
    h.queue.push(photo(), photo());
    for (const user of users) await portraits.request(user.id, () => true).result;
    assert.equal(h.requests.length, 4);
    checkPortraitRequest(h.requests[2], version, 'one');
    checkPortraitRequest(h.requests[3], version, 'two');
    assert.deepEqual(assets(), before);
  });
}
test('portrait source cannot reuse an authenticated client or substitute an unknown server', async () => {
  const session = account('one', 'Name');
  const client = new JellyfinClient(session, '10.10.0');
  await assert.rejects(client.userPortrait('one', () => true).result, /cancelled/);
  session.token = '';
  for (const [host, id] of [[other, 'island'], [server, 'other']]) {
    const images = new UserPortraits(host, id, () => true, client);
    await assert.rejects(images.request('one', () => true).result, /cancelled/);
  }
  for (const user of ['', 'bad/name', 'a?b', 'ü', 'a'.repeat(129), null]) {
    await assert.rejects(client.userPortrait(user, () => true).result, /cancelled/);
  }
  assert.equal(h.requests.length, 0);
  h.queue.push(photo());
  await client.userPortrait('a'.repeat(128), () => true).result;
  assert.equal(h.requests.length, 1);
});
test('identity mismatch blocks all shared portrait rows', async () => {
  h.queue.push(info('wrong'));
  const portraits = new UserPortraits(server, 'island', () => true);
  await Promise.all(['one', 'two'].map(id =>
    assert.rejects(portraits.request(id, () => true).result, /server_identity_mismatch/)));
  assert.equal(h.requests.length, 1);
  assert.equal(new URL(h.requests[0].url).pathname, '/path/System/Info/Public');
});
test('one probe serves overlapping saved rows, cancelling one before its response keeps the other', async () => {
  const pending = h.deferred();
  h.queue.push(pending.promise, photo());
  const portraits = new UserPortraits(server, 'island', () => true);
  const one = portraits.request('one', () => true), two = portraits.request('two', () => true);
  await tick();
  assert.equal(h.requests.length, 1);
  const cancelled = assert.rejects(one.result, /cancelled/);
  one.cancel();
  pending.resolve(info());
  await Promise.all([cancelled, two.result]);
  assert.equal(h.requests.length, 2);
  checkPortraitRequest(h.requests[1], '10.10.0', 'two');
});
test('three active transfers, bounded waiters, immediate queued cancellation and capacity recovery', async () => {
  const { portraits } = await directory();
  const holds = Array.from({ length: 3 }, () => h.deferred());
  h.queue.push(...holds.map(g => g.promise), photo());
  const jobs = Array.from({ length: 51 }, (_, i) => portraits.request('u' + i, () => true));
  const pending = Promise.allSettled(jobs.map(job => job.result));
  await tick();
  assert.equal(h.requests.length, 5);
  await assert.rejects(portraits.request('overflow', () => true).result, /cancelled/);
  for (const job of jobs.slice(3)) job.cancel();
  const last = portraits.request('current', () => true);
  jobs[0].cancel();
  await tick();
  assert.equal(h.requests.length, 6);
  checkPortraitRequest(h.requests.at(-1), '10.10.0', 'current');
  for (const gate of holds) gate.resolve(photo());
  await last.result;
  const result = await pending;
  assert.equal(result.filter(j => j.status === 'fulfilled').length, 2);
  assert.equal(h.requests.length, 6);
});
for (const [name, response, code] of [
  ['missing', { responseCode: 404 }, 'missing'], ['denied', { responseCode: 403 }, 'denied'],
  ['html', h.response('html'), 'invalid'], ['empty', { responseCode: 200, result: new ArrayBuffer(0) }, 'invalid'],
  ['oversized', { responseCode: 200, result: undefined }, 'invalid'],
  ['unavailable', new Error('network'), 'unavailable']
]) test('optional portrait error does not retry or change users: ' + name, async () => {
  if (name === 'oversized') {
    const bytes = new Uint8Array(2097153);
    bytes.set([255, 216, 255]);
    response.result = bytes.buffer;
  }
  const { portraits, users } = await directory();
  h.queue.push(response);
  await assert.rejects(portraits.request('one', () => true).result, new RegExp('poster_' + code));
  assert.deepEqual(names(users), ['Same', 'Same']);
  assert.equal(h.requests.length, 3);
});
function portraitsOf(ui) {
  return ui.childViews.filter(v => v.constructor.name === 'UserPortrait');
}
function redrawPortraits(ui) {
  ui.childViews.length = 0;
  ui.roots.length = 0;
  ui.view.initialRender();
  return portraitsOf(ui);
}
test('visible rows request different portraits for identical names and keep their login actions', async () => {
  const selected = [];
  const ui = render('PublicUserPicker', { server, active: true, publicRequest: loadPublicUsers,
    onSelect: name => selected.push(name) }, 2);
  h.queue.push(info(), h.response([person('one', 'Twin'), person('two', 'Twin')]), h.response(true));
  ui.view.aboutToAppear();
  await ui.view.load();
  const views = redrawPortraits(ui);
  assert.equal(views.length, 2);
  assert.deepEqual(views.map(v => v.userId), ['one', 'two']);
  const nodes = flat(ui.roots);
  const rows = nodes.filter(n => n.type === 'Row' && n.attrs.onVisibleAreaChange);
  assert.equal(rows.length, 2);
  assert.equal(h.requests.length, 3);
  views.forEach(v => v.aboutToAppear());
  h.queue.push(photo(), { responseCode: 404 });
  rows[1].attrs.onVisibleAreaChange[1](true);
  rows[1].attrs.onVisibleAreaChange[1](true);
  rows[0].attrs.onVisibleAreaChange[1](true);
  await tick();
  assert.equal(h.requests.length, 5);
  checkPortraitRequest(h.requests[3], '10.10.0', 'two');
  checkPortraitRequest(h.requests[4], '10.10.0', 'one');
  assert.ok(views[1].bitmap?.fixtureBitmap);
  assert.equal(views[0].bitmap, undefined);
  const buttons = nodes.filter(n => n.type === 'Button' && n.attrs.accessibilityText?.[0] === 'Twin');
  assert.equal(buttons.length, 2);
  buttons.forEach(n => n.attrs.onClick[0]());
  assert.deepEqual(selected, ['Twin', 'Twin']);
  rows[1].attrs.onVisibleAreaChange[1](false);
  assert.equal(views[1].bitmap, undefined);
  views.forEach(v => v.aboutToDisappear());
  assert.equal(ui.events.filter(e => e[0] === 'releaseBitmap').length, 1);
  ui.view.serverChanged();
  buttons[0].attrs.onClick[0]();
  assert.equal(selected.length, 2);
});
for (const change of ['scroll', 'lock', 'account', 'address', 'offline', 'disappear']) {
  test('portrait releases decode completed after ' + change, async () => {
    let current = true, offline = false, released = 0, decodes = 0;
    const { portraits } = await directory('10.10.0', undefined, () => current);
    const decode = h.deferred();
    const owner = { client: {}, experience: { snapshot: () => ({ offline }) } };
    const ui = render('UserPortrait', { portraits, userId: 'one', appService: owner, posterDecode: (bytes, width) => {
      assert.equal(width, 160);
      decodes++;
      return decode.promise;
    } });
    const v = ui.view;
    v.aboutToAppear();
    h.queue.push(photo());
    v.visibleArea(true);
    await tick();
    assert.equal(decodes, 1);
    if (change === 'scroll') v.visibleArea(false);
    if (change === 'lock') { v.locked = true; await v.refresh(); }
    if (change === 'account') owner.client = {};
    if (change === 'address') current = false;
    if (change === 'offline') offline = true;
    if (change === 'disappear') v.aboutToDisappear();
    decode.resolve({ release: async () => { released++; } });
    await tick();
    assert.equal(released, 1);
    assert.equal(v.bitmap, undefined);
    assert.equal(h.requests.length, 3);
    v.aboutToDisappear();
  });
}
test('reverse completion binds each same-name portrait to the right visible user', async () => {
  const options = await directory();
  const first = h.deferred();
  const ui = render('PublicUserPicker', { ...options, alive: true, loaded: true, server,
    posterDecode: async bytes => ({ color: new Uint8Array(bytes)[3], release: async () => {} }) });
  const [a, b] = portraitsOf(ui);
  h.queue.push(first.promise, photo());
  for (const row of [a, b]) { row.aboutToAppear(); row.visibleArea(true); }
  await tick();
  assert.equal(a.bitmap, undefined);
  assert.equal(b.bitmap.color, 234);
  first.resolve({ responseCode: 200, result: new Uint8Array([255, 216, 255, 72]).buffer });
  await tick();
  assert.equal(a.bitmap.color, 72);
  assert.equal(b.bitmap.color, 234);
  for (const row of [a, b]) row.aboutToDisappear();
});
test('leaving the visible area cancels pending HTTP and a later visit owns its bitmap', async () => {
  const pending = h.deferred();
  const { portraits } = await directory();
  const ui = render('UserPortrait', { portraits, userId: 'one' });
  h.queue.push(pending.promise, photo());
  const v = ui.view;
  v.aboutToAppear();
  v.visibleArea(true);
  await tick();
  assert.equal(h.requests.length, 3);
  v.visibleArea(false);
  v.visibleArea(true);
  await tick();
  const map = v.bitmap;
  assert.ok(map);
  pending.resolve(photo());
  await tick();
  assert.equal(v.bitmap, map);
  assert.equal(h.requests.length, 4);
  v.aboutToDisappear();
});
for (const mode of ['current', 'global', 'offline', 'foreign', 'removed', 'lock', 'hide']) {
  test('saved account portrait admission ' + mode, async () => {
    const owner = { session: account('one', 'First') };
    const appService = { client: owner, experience: { snapshot: () => ({ offline: mode === 'offline' }) } };
    await seed();
    await store.save(owner.session);
    const addresses = mode === 'removed' ? [backup] : [server];
    const sessionStore = { list: () => store.list(), servers: async () => [{ id: 'island', addresses }] };
    const router = { getParams: () => mode === 'global' ? {} : { switchUserServerId: mode === 'foreign' ? 'other' : 'island' } };
    const ui = render('Accounts', { appService, router, sessionStore, locked: false,
      strings: { text: key => key, errorText: e => e.message } });
    ui.view.aboutToAppear();
    ui.view.onPageShow();
    await ui.view.reload();
    const views = redrawPortraits(ui);
    assert.equal(views.length, mode === 'global' ? 4 : mode === 'foreign' ? 0 : 2);
    assert.equal(h.requests.length, 0);
    if (mode === 'hide') ui.view.onPageHide();
    if (mode === 'lock') ui.view.locked = true;
    if (mode === 'current') h.queue.push(info(), photo(), photo());
    views.forEach(v => { v.aboutToAppear(); v.visibleArea(true); });
    await tick();
    assert.equal(h.requests.length, mode === 'current' ? 3 : 0);
    if (mode === 'current') {
      assert.equal(new URL(h.requests[0].url).pathname, '/path/System/Info/Public');
      views.forEach((v, i) => {
        assert.ok(v.bitmap);
        checkPortraitRequest(h.requests[i + 1], '10.10.0', v.userId);
      });
    }
    views.forEach(v => v.aboutToDisappear());
  });
}

(async () => {
  let failed = 0;
  for (const [name, run] of tests) {
    h.reset();
    try { await run(); console.log('PASS ' + name); }
    catch (e) { failed++; console.error('FAIL ' + name, e.message.slice(0, 170), e.stack.split('\n').find(s => s.includes(' at '))); }
  }
  if (failed) throw Error(failed + ' of ' + tests.length + ' login choice checks failed');
  console.log(tests.length + ' login choice checks passed. SDK and platform fixtures only.');
})().catch(error => { console.error(error.message); process.exitCode = 1; });
