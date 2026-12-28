// SDK-built Index menu and Settings page with real AppService and SessionStore. All accounts and platform I/O are isolated fixtures.
const assert = require('node:assert/strict');
const h = require('./feature-regression.test.cjs');
const { render, button } = require('./brand-forms.test.cjs');
const { AppService: A } = h.load('service/AppService.ets');
const { SessionStore: S } = h.load('service/SessionStore.ets');
const { AppLock: lock } = h.load('service/AppLock.ets');
const asset = h.platform.get('@ohos.security.asset');
const root = 'cineisle.current.session', pin = 'cineisle.app.lock.v1';
const bytes = () => Array.from(h.assets, ([key, value]) => [key, Buffer.from(value)]).sort(([a], [b]) => a.localeCompare(b));
const ids = async () => Array.from(await S.list(), row => row.key).sort();
const settle = () => new Promise(resolve => setImmediate(resolve));
const tests = [];
function test(name, run) { tests.push({ name, run }); }
async function page({ compact = false, legacy = false } = {}) {
  const client = h.activate();
  const session = client.session;
  if (legacy) {
    h.assets.set(root, Buffer.from(JSON.stringify(session)));
  } else {
    await S.save({ ...session, userId: 'b', userName: 'Beryl', token: 'fixture'.repeat(320) });
    await S.save(session);
  }
  h.assets.set(pin, Buffer.from('pin-stand-in'));
  const ui = render('Index', { appService: A, appLock: lock, ready: true, signedIn: true, sessionClient: client,
    strings: { text: (key, ...args) => [key, ...args].join(' '), errorText: e => e.message },
    tab: 4, discoveryVisible: true, locked: false, load: () => {}, viewportWidth: 760, viewportHeight: compact ? 280 : 800 });
  const view = ui.view;
  const action = button(ui, 'change_account').attrs.onClick[0];
  const dialog = () => ui.events.findLast(e => e[0] === 'customDialog')?.[1];
  function open() {
    const prior = dialog();
    action();
    const d = dialog();
    assert.ok(d && d !== prior);
    assert.equal(ui.events.some(e => e[0] === 'dialog'), false);
    assert.equal(d.data.actions[0].defaultFocus, true);
    if (compact) return d.data;
    return { cancel: d.data.actions[0].action, confirm: d.data.actions[1].action };
  }
  return { client, view, ui, action, dialog, open, before: bytes() };
}
function cycle(p) {
  p.view.locked = true;
  p.view.catalogUpdated();
  p.view.locked = false;
}
async function switchAccount() {
  await S.select('server_b');
  h.activate('b');
}
test('confirm removes only the current credential, resets once and keeps server and PIN', async () => {
  const p = await page(), d = p.open();
  p.view.items = [h.film('private')];
  p.view.password = 'fixture';
  let resets = 0;
  const reset = p.view.resetAccountState.bind(p.view);
  p.view.resetAccountState = () => { resets++; reset(); };
  A.subscribeAccount(p.view.accountChanged);
  await d.confirm();
  assert.equal(A.client, undefined);
  assert.equal(resets, 1);
  assert.equal(p.view.signedIn, false);
  assert.equal(p.view.password, '');
  assert.equal(p.view.items.length, 0);
  assert.deepEqual(await ids(), ['server_b']);
  assert.equal((await S.servers()).length, 1);
  assert.equal(await S.load(), undefined);
  assert.equal((await S.get('server_b')).token, 'fixture'.repeat(320));
  assert.equal(h.assets.get(pin).toString(), 'pin-stand-in');
});
test('cancel cannot be followed by the old positive callback', async () => {
  const p = await page(), d = p.open();
  d.cancel();
  await d.confirm();
  assert.deepEqual(bytes(), p.before);
  assert.equal(A.client, p.client);
});
test('newer confirmation replaces old one and ignores a late cancel', async () => {
  const p = await page(), first = p.open(), second = p.open();
  await first.confirm();
  first.cancel();
  assert.deepEqual(bytes(), p.before);
  await second.confirm();
  assert.equal(A.client, undefined);
  assert.deepEqual(await ids(), ['server_b']);
});
test('a consumed success cannot sign a later account out', async () => {
  const p = await page(), d = p.open();
  await d.confirm();
  await switchAccount();
  const later = A.client, before = bytes();
  await d.confirm();
  assert.equal(A.client, later);
  assert.deepEqual(bytes(), before);
});
const stale = [
  ['page hide', p => p.view.onPageHide()],
  ['hide and return', p => { p.view.onPageHide(); p.view.discoveryVisible = true; }],
  ['leave More', p => { p.view.tab = 0; }],
  ['tab round trip', p => { p.view.switchTab(0); p.view.switchTab(4); }],
  ['page generation', p => p.view.generation++],
  ['search', p => { p.view.searchExpanded = true; }],
  ['page mode', p => { p.view.mode = 'downloads'; }],
  ['page lock', p => { p.view.locked = true; }],
  ['lock then unlock', cycle],
  ['service lock', () => { lock.locked = true; }],
  ['different client for same account', () => h.activate()],
  ['replace session object', p => { p.client.session = { ...p.client.session }; }],
  ['switch active user', switchAccount]
];
for (const [name, change] of stale) {
  test('confirmation expires on ' + name, async () => {
    const p = await page(), d = p.open();
    await change(p);
    const owner = A.client, saved = bytes();
    p.view.message = 'newer';
    await d.confirm();
    assert.equal(A.client, owner);
    assert.deepEqual(bytes(), saved);
    assert.equal(p.view.message, 'newer');
  });
  test('playback shutdown rechecks ' + name, async () => {
    const p = await page(), d = p.open(), barrier = h.deferred();
    let entered = false;
    A.closePlayback = async () => { entered = true; await barrier.promise; };
    const pending = d.confirm();
    await settle();
    await change(p);
    const owner = A.client, saved = bytes();
    p.view.message = 'newer';
    barrier.resolve();
    await pending;
    assert.ok(entered);
    assert.equal(A.client, owner);
    assert.deepEqual(bytes(), saved);
    assert.equal(p.view.message, 'newer');
  });
}
test('previously rendered sign-out control cannot open after page retirement', async () => {
  const p = await page();
  p.view.onPageHide();
  p.view.discoveryVisible = true;
  p.action();
  assert.equal(p.dialog(), undefined);
});
test('an in-place change to a different user cannot redirect the dialog', async () => {
  const p = await page(), d = p.open();
  p.client.session.userId = 'b';
  await d.confirm();
  assert.deepEqual(bytes(), p.before);
  assert.equal(p.view.message, '');
});
test('duplicate confirm and repeat menu click during close are ignored', async () => {
  const p = await page(), d = p.open(), shown = p.dialog(), gate = h.deferred();
  let calls = 0;
  A.closePlayback = async () => { calls++; await gate.promise; };
  const pending = d.confirm();
  await settle();
  const duplicate = d.confirm();
  p.action();
  gate.resolve();
  await Promise.all([pending, duplicate]);
  assert.equal(calls, 1);
  assert.equal(p.dialog(), shown);
  assert.deepEqual(await ids(), ['server_b']);
});
for (const [name, alter] of [
  ['selected account changed', () => S.select('server_b')],
  ['renewed login', client => S.save({ ...client.session, token: 'renewed' })],
  ['device changed', client => S.save({ ...client.session, deviceId: 'replacement' })]
]) test('vault refuses sign-out when ' + name, async () => {
  const p = await page(), d = p.open();
  await alter(p.client);
  const saved = bytes();
  await d.confirm();
  assert.deepEqual(bytes(), saved);
  assert.equal(A.client, p.client);
  assert.equal(p.view.message, 'account_switching');
});
test('service without a live client cannot clear a selected vault account', async () => {
  const p = await page();
  A.client = undefined;
  await A.logout();
  assert.deepEqual(bytes(), p.before);
});
test('denied logout cannot start closing playback', async () => {
  const p = await page();
  let calls = 0;
  A.closePlayback = async () => { calls++; };
  await assert.rejects(A.logout(() => false), /account_removal_cancelled/);
  assert.equal(calls, 0);
  assert.deepEqual(bytes(), p.before);
});
test('queued logout invalidates before the vault job starts', async () => {
  const p = await page(), gate = h.deferred();
  const first = S.run(() => gate.promise), pending = p.open().confirm();
  await settle();
  const blocked = A.logout().then(() => '', e => e.message);
  p.view.onPageHide();
  gate.resolve();
  await Promise.all([first, pending]);
  assert.equal(await blocked, 'account_switching');
  assert.equal(A.client, p.client);
  assert.deepEqual(bytes(), p.before);
});
test('busy sync rejects once, a fresh prompt can sign out', async () => {
  const p = await page(), d = p.open();
  A.syncing = true;
  await d.confirm();
  assert.equal(p.view.message, 'tasks_active');
  A.syncing = false;
  await d.confirm();
  assert.deepEqual(bytes(), p.before);
  await p.open().confirm();
  assert.equal(A.client, undefined);
});
test('late playback failure cannot publish onto a different page', async () => {
  const p = await page(), gate = h.deferred();
  A.closePlayback = () => gate.promise;
  const pending = p.open().confirm();
  await settle();
  p.view.onPageHide();
  p.view.message = 'other';
  gate.reject(new Error('close-failed'));
  await pending;
  assert.equal(p.view.message, 'other');
  assert.deepEqual(bytes(), p.before);
});
for (const legacy of [false, true]) {
  for (const phase of ['read', 'part', 'root']) {
    test((legacy ? 'legacy' : 'multipart') + ' stale Asset ' + phase + ' preserves all original bytes', async () => {
      const p = await page({ legacy }), gate = h.deferred();
      const op = phase === 'read' ? 'query' : 'add', original = asset[op];
      let stopped = false, parts = 0;
      asset[op] = async attrs => {
        const value = await original(attrs);
        const name = new TextDecoder().decode(attrs.get('alias'));
        if (name.startsWith('cineisle.sessions.')) parts++;
        if (!stopped && (phase === 'part' ? parts === (legacy ? 1 : 2) : name === root)) {
          stopped = true;
          await gate.promise;
        }
        return value;
      };
      try {
        const pending = p.open().confirm();
        await settle();
        p.view.onPageHide();
        p.view.message = 'newer';
        gate.resolve();
        await pending;
        assert.ok(stopped);
        assert.deepEqual(bytes(), p.before);
        assert.equal(A.client, p.client);
        assert.equal(p.view.message, 'newer');
      } finally { gate.resolve(); asset[op] = original; }
    });
  }
}
test('valid legacy logout keeps its server and requires no preliminary migration', async () => {
  const p = await page({ legacy: true });
  const add = asset.add;
  let roots = 0;
  asset.add = async attrs => {
    if (new TextDecoder().decode(attrs.get('alias')) === root) roots++;
    await add(attrs);
  };
  try { await p.open().confirm(); } finally { asset.add = add; }
  assert.equal(roots, 1);
  assert.equal(A.client, undefined);
  assert.deepEqual(await ids(), []);
  assert.equal((await S.servers()).length, 1);
  assert.equal(h.assets.get(pin).toString(), 'pin-stand-in');
});
test('corrupt vault is not silently reset on logout', async () => {
  const p = await page();
  h.assets.set(root, Buffer.from('{broken'));
  const saved = bytes();
  await p.open().confirm();
  assert.equal(p.view.message, 'session_read_failed');
  assert.deepEqual(bytes(), saved);
  assert.equal(A.client, p.client);
});
test('root failure keeps the old vault and needs new confirmation', async () => {
  const p = await page(), d = p.open(), add = asset.add;
  asset.add = async attrs => {
    if (new TextDecoder().decode(attrs.get('alias')) === root) throw Error('disk');
    await add(attrs);
  };
  try { await d.confirm(); } finally { asset.add = add; }
  assert.equal(p.view.message, 'session_save_failed');
  assert.deepEqual(bytes(), p.before);
  await d.confirm();
  assert.deepEqual(bytes(), p.before);
  await p.open().confirm();
  assert.deepEqual(await ids(), ['server_b']);
});
test('after root commit, late cleanup cannot clear a replacement client or reset its page', async () => {
  const p = await page(), gate = h.deferred(), remove = asset.remove;
  let started = false;
  asset.remove = async attrs => {
    if (!started) { started = true; await gate.promise; }
    await remove(attrs);
  };
  try {
    const pending = p.open().confirm();
    await settle();
    const client = h.activate('b');
    p.view.sessionClient = client;
    p.view.message = 'newer';
    gate.resolve();
    await pending;
    assert.ok(started);
    assert.equal(A.client, client);
    assert.equal(p.view.message, 'newer');
    assert.deepEqual(await ids(), ['server_b']);
  } finally { gate.resolve(); asset.remove = remove; }
});
for (const choice of ['confirm', 'cancel', 'leave before close resolves', 'lock before close resolves']) {
  test('short window ' + choice, async () => {
    const p = await page({ compact: true }), d = p.open();
    d.choose(choice === 'cancel' ? 0 : 1);
    d.choose(1);
    if (choice.startsWith('leave')) p.view.onPageHide();
    if (choice.startsWith('lock')) cycle(p);
    await settle();
    if (choice === 'confirm') {
      assert.equal(A.client, undefined);
      assert.deepEqual(await ids(), ['server_b']);
    } else {
      assert.deepEqual(bytes(), p.before);
      assert.equal(A.client, p.client);
    }
  });
}
async function settingsLogout(compact = false) {
  const client = h.activate();
  await S.save({ ...client.session, userId: 'b', userName: 'Beryl', token: 'fixture'.repeat(320) });
  await S.save(client.session);
  h.assets.set(pin, Buffer.from('pin-stand-in'));
  const routes = [];
  const ui = render('Settings', { deviceVisible: true, locked: false, appService: A, appLock: lock,
    strings: { text: key => key, errorText: e => e.message },
    router: { back: () => routes.push(A.client ? 'still signed in' : 'back'), pushUrl: r => routes.push(r.url) },
    viewportWidth: compact ? 760 : 320, viewportHeight: compact ? 280 : 800 });
  const view = ui.view;
  view.aboutToAppear();
  view.initialRender();
  const dialog = () => ui.events.findLast(e => e[0] === 'customDialog')?.[1];
  const action = button(ui, 'change_account').attrs.onClick[0];
  const open = () => {
    const prior = dialog();
    action();
    const d = dialog();
    assert.ok(d && d !== prior);
    assert.equal(ui.events.some(e => e[0] === 'dialog'), false);
    assert.equal(d.data.actions[0].defaultFocus, true);
    if (compact) return d.data;
    return { cancel: d.data.actions[0].action, confirm: d.data.actions[1].action };
  };
  return { ui, view, client, action, dialog, open, before: bytes(), routes };
}

test('settings confirms once and returns to Index only after clearing the active account', async () => {
  const p = await settingsLogout(), d = p.open(), gate = h.deferred();
  let calls = 0;
  A.closePlayback = async () => { calls++; await gate.promise; };
  const pending = d.confirm();
  try {
    await settle();
    await d.confirm();
    p.action();
    await button(p.ui, 'switch_server').attrs.onClick[0]();
    assert.equal(calls, 1);
    assert.deepEqual(p.routes, []);
    assert.deepEqual(bytes(), p.before);
  } finally { gate.resolve(); await pending; }
  assert.deepEqual(p.routes, ['back']);
  assert.equal(A.client, undefined);
  assert.deepEqual(await ids(), ['server_b']);
  assert.equal((await S.get('server_b')).token, 'fixture'.repeat(320));
  assert.equal((await S.servers()).length, 1);
  assert.equal(await S.load(), undefined);
  assert.equal(h.assets.get(pin).toString(), 'pin-stand-in');
});
test('settings cancellation and superseded dialogs cannot log out a later user', async () => {
  const p = await settingsLogout(), first = p.open(), second = p.open();
  await first.confirm();
  second.cancel();
  await second.confirm();
  assert.deepEqual(bytes(), p.before);
  assert.equal(A.client, p.client);
  assert.deepEqual(p.routes, []);
});
test('settings server navigation makes an unconfirmed logout obsolete', async () => {
  const p = await settingsLogout(), d = p.open();
  await button(p.ui, 'switch_server_user').attrs.onClick[0]();
  await d.confirm();
  assert.deepEqual(p.routes, ['pages/Accounts']);
  assert.equal(A.client, p.client);
  assert.deepEqual(bytes(), p.before);
});
test('settings shows a failed logout and permits an explicit retry', async () => {
  const p = await settingsLogout();
  A.closePlayback = async () => { throw Error('close failed'); };
  await p.open().confirm();
  assert.deepEqual(p.routes, []);
  assert.equal(p.view.serverEntryMessage, 'close failed');
  assert.deepEqual(bytes(), p.before);
  A.closePlayback = async () => {};
  await p.open().confirm();
  assert.deepEqual(p.routes, ['back']);
});
const retireSettings = {
  lock: p => { p.view.locked = true; p.view.deviceLockChanged(); p.view.locked = false; },
  hide: p => { p.view.onPageHide(); p.view.deviceVisible = true; },
  replace: () => h.activate('b'),
  session: p => { p.client.session = { ...p.client.session }; },
  user: p => { p.client.session.userId = 'b'; },
  server: p => { p.client.session.serverId = 'north'; },
  renewal: p => { p.client.session.token = 'refreshed'; },
  device: p => { p.client.session.deviceId = 'replacement'; },
  address: p => { p.client.session.server = 'https://other.invalid'; }
};
for (const [event, retire] of Object.entries(retireSettings)) {
  for (const phase of ['button', 'prompt', 'close']) {
    test('settings logout invalidated at ' + phase + ' by ' + event, async () => {
      const p = await settingsLogout(), gate = h.deferred();
      let closes = 0;
      A.closePlayback = async () => { closes++; await gate.promise; };
      const d = phase === 'button' ? undefined : p.open();
      const pending = phase === 'close' ? d.confirm() : undefined;
      let owner;
      try {
        await settle();
        retire(p);
        owner = A.client;
        p.view.serverEntryMessage = 'newer';
        if (phase === 'button') { p.action(); assert.equal(p.dialog(), undefined); }
        if (phase === 'prompt') await d.confirm();
      } finally { gate.resolve(); await pending; }
      assert.equal(closes, phase === 'close' ? 1 : 0);
      assert.deepEqual(bytes(), p.before);
      assert.equal(A.client, owner);
      assert.ok(A.client);
      assert.equal(p.view.serverEntryMessage, 'newer');
      assert.deepEqual(p.routes, []);
    });
  }
}
for (const choice of ['confirm', 'cancel', 'lock', 'hide']) {
  test('settings short dialog ' + choice, async () => {
    const p = await settingsLogout(true), d = p.open();
    d.choose(choice === 'cancel' ? 0 : 1);
    d.choose(1);
    if (choice === 'lock' || choice === 'hide') retireSettings[choice](p);
    await settle();
    if (choice === 'confirm') {
      assert.deepEqual(p.routes, ['back']);
      assert.deepEqual(await ids(), ['server_b']);
    } else {
      assert.equal(A.client, p.client);
      assert.deepEqual(bytes(), p.before);
      assert.deepEqual(p.routes, []);
    }
  });
}

for (const [entry, make] of [['More', compact => page({ compact })], ['Settings', settingsLogout]]) {
  for (const [field, value] of [['token', 'renewed'], ['deviceId', 'replaced'], ['server', 'https://backup.invalid']]) {
    for (const phase of ['before tap', 'during prompt', 'closing dialog']) {
      test(entry + ' refuses an updated ' + field + ' ' + phase, async () => {
        const p = await make(false);
        let closes = 0;
        A.closePlayback = async () => { closes++; };
        const d = phase === 'before tap' ? undefined : p.open();
        // Both the live object and the vault change. A check only inside logout would see the new identity.
        if (phase === 'closing dialog') p.dialog().data.choose(1);
        p.client.session[field] = value;
        await S.save(p.client.session);
        const current = bytes();
        if (!d) { p.action(); assert.equal(p.dialog(), undefined); }
        else if (phase === 'during prompt') await d.confirm();
        await settle();
        assert.equal(closes, 0);
        assert.deepEqual(bytes(), current);
        assert.equal(A.client, p.client);
        assert.deepEqual(await ids(), ['server_a', 'server_b']);
      });
    }
  }
  test(entry + ' rendered button cannot target a replacement session for the same user', async () => {
    const p = await make(false);
    p.client.session = { ...p.client.session };
    p.action();
    assert.equal(p.dialog(), undefined);
    assert.deepEqual(bytes(), p.before);
  });
  for (const compact of [false, true]) {
    for (const event of ['background', 'hide', 'lock', 'system back', 'replace']) {
      test(entry + (compact ? ' compact ' : ' portrait ') + event + ' retires only the old prompt', async () => {
        const p = await make(compact);
        p.open();
        const first = p.dialog();
        const old = first.data;
        if (event === 'background') { lock.background(); lock.foreground(); }
        if (event === 'hide') { p.view.onPageHide(); p.view.onPageHide(); }
        if (event === 'lock') {
          if (entry === 'More') cycle(p);
          else retireSettings.lock(p);
        }
        if (event === 'system back') { old.release(); old.release(); }
        if (event === 'replace') p.open();
        await settle();
        assert.equal(p.ui.events.filter(e => e[0] === 'closeCustomDialog' && e[1] === first).length,
          event === 'system back' ? 0 : 1);
        old.choose(1);
        await old.actions[1].action();
        assert.deepEqual(bytes(), p.before);
        assert.equal(A.client, p.client);
        if (event === 'hide' || event === 'lock') return;
        if (event !== 'replace') p.open();
        const fresh = p.dialog();
        old.release();
        fresh.data.choose(1);
        fresh.data.choose(1);
        await settle();
        assert.equal(A.client, undefined);
        assert.deepEqual(await ids(), ['server_b']);
        assert.equal(p.ui.events.filter(e => e[0] === 'closeCustomDialog' && e[1] === fresh).length, 1);
      });
    }
  }
  test(entry + ' background during an unresolved close cannot log out after resume', async () => {
    const p = await make(false), gate = h.deferred();
    let content, closes = 0;
    p.view.getUIContext = () => ({ getPromptAction: () => ({
      openCustomDialog(c) { content = c; return Promise.resolve(); },
      closeCustomDialog(c) { assert.equal(c, content); closes++; return gate.promise; }
    }) });
    p.action();
    content.data.choose(1);
    content.data.release();
    lock.background();
    lock.foreground();
    gate.resolve();
    await settle();
    assert.equal(closes, 1);
    assert.equal(A.client, p.client);
    assert.deepEqual(bytes(), p.before);
    assert.equal(p.view.logoutDialog.dismiss, undefined);
  });
}
test('switching away from More dismisses logout even if the same tab is immediately restored', async () => {
  const p = await page(), d = p.open();
  p.view.switchTab(0);
  p.view.switchTab(4);
  await settle();
  assert.equal(p.ui.events.filter(e => e[0] === 'closeCustomDialog').length, 1);
  await d.confirm();
  assert.deepEqual(bytes(), p.before);
});
test('More cannot start sign-out after a sync begins behind a prompt', async () => {
  const p = await page(), d = p.open();
  p.view.syncing = true;
  await d.confirm();
  assert.deepEqual(bytes(), p.before);
  assert.equal(A.client, p.client);
});

async function main() {
  for (const { name, run } of tests) {
    h.reset();
    await run();
    assert.equal(h.requests.length, 0);
    assert.equal(A.accountBusy, false);
    console.log('PASS ' + name);
  }
  console.log(tests.length + ' logout confirmation tests passed. Platform, Asset and network are fixtures.');
}
main().catch(error => { console.error(error); process.exitCode = 1; });
