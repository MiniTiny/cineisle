// SDK-built controls and actual account operations. Asset and HTTP are in-memory platform fixtures.
const assert = require('node:assert/strict');
const fs = require('node:fs'), path = require('node:path');
const h = require('./feature-regression.test.cjs');
const { render, button } = require('./brand-forms.test.cjs');
const { AppService: A } = h.load('service/AppService.ets');
const { SessionStore: S } = h.load('service/SessionStore.ets');
const { AppLock: lock } = h.load('service/AppLock.ets');
const asset = h.platform.get('@ohos.security.asset');
const root = 'cineisle.current.session', pin = 'cineisle.app.lock.v1';
const saved = () => Array.from(h.assets, ([key, value]) => [key, Buffer.from(value)]).sort(([a], [b]) => a.localeCompare(b));
const userIds = async () => Array.from(await S.list(), row => row.key).sort();
const tests = [];
function test(name, run) { tests.push({ name, run }); }
const resources = dir => Object.fromEntries(JSON.parse(fs.readFileSync(
  path.join(__dirname, '../entry/src/main/resources', dir, 'element/string.json'), 'utf8')).string.map(r => [r.name, r.value]));
const base = resources('base');
const strings = {
  text(key, ...args) { let i = 0; return (base[key] || key).replace(/%s/g, () => args[i++]); },
  errorText: e => e.message
};
const labels = { account: 'remove_saved_account', server: 'remove_saved_server', reset: 'reset_saved_accounts' };
const settle = () => new Promise(resolve => setImmediate(resolve));
const lastDialog = ui => ui.events.findLast(e => e[0] === 'customDialog')?.[1].data;
async function page(kind, options = {}) {
  const client = h.activate();
  const other = { ...client.session, serverId: 'isle', serverName: 'Orchid', userId: 'b', userName: 'Beryl',
    server: 'https://isle.invalid', ...options.other };
  await S.save(other);
  await S.save({ ...client.session, serverName: 'Cedar', userName: 'Ash', ...options.current });
  const accounts = await S.list(), servers = await S.servers();
  const target = accounts.find(row => row.active === !!options.active);
  const ui = render('Accounts', { appService: A, sessionStore: S, appLock: lock, strings, accounts: [target], servers,
    visible: true, addressClient: client, locked: false, busy: false, adding: false, viewportWidth: 400, viewportHeight: 800,
    editingId: kind === 'server' ? target.serverId : '', serverName: 'Unsaved', addressText: 'https://draft.invalid' });
  const view = ui.view;
  const action = button(ui, labels[kind]);
  function open() {
    const old = lastDialog(ui);
    action.attrs.onClick[0]();
    const d = lastDialog(ui);
    assert.ok(d && d !== old, 'expected new confirmation');
    return { message: d.message, confirm: d.actions[1].action, cancel: d.actions[0].action };
  }
  return { client, target, view, ui, open, action, before: saved() };
}
function relock(p) {
  p.view.locked = true;
  p.view.removalLockChanged();
  p.view.locked = false;
}
test('all language packs keep the named target separate from the retention warning', async () => {
  const dir = path.join(__dirname, '../entry/src/main/resources');
  const packs = fs.readdirSync(dir).filter(n => fs.existsSync(path.join(dir, n, 'element/string.json')));
  assert.equal(packs.length, 26);
  for (const pack of packs) {
    const r = resources(pack);
    assert.match(r.remove_account_confirm, /^%s · %s\n\S/, pack);
    assert.match(r.remove_server_confirm, /^%s\n\S/, pack);
    assert.doesNotMatch(r.reset_accounts_confirm, /%s/, pack);
  }
});
test('account shows the user and saved server, only the selected credential is removed', async () => {
  const p = await page('account');
  const d = p.open();
  assert.match(d.message, /^Beryl · Orchid\n/);
  await d.confirm();
  assert.deepEqual(await userIds(), ['server_a']);
  assert.equal((await S.servers()).length, 2);
  assert.equal(A.client, p.client);
  assert.equal((await S.load()).userId, 'a');
});
test('server names use the saved label and never the draft input', async () => {
  const p = await page('server');
  const d = p.open();
  assert.match(d.message, /^Orchid\n/);
  assert.doesNotMatch(d.message, /Unsaved|draft/);
  await d.confirm();
  assert.deepEqual(await userIds(), ['server_a']);
  assert.deepEqual(Array.from(await S.servers(), row => row.id), ['server']);
  assert.equal(A.client, p.client);
});
test('names cannot insert lines or direction overrides into a removal warning', async () => {
  const p = await page('account', { other: { userName: 'X\n\u202eY', serverName: '' } });
  const d = p.open();
  assert.doesNotMatch(d.message, /\u202e/);
  assert.equal(d.message.split('\n').length, 2);
  assert.match(d.message, /^X\s+Y · https:\/\/isle.invalid\n/);
  d.cancel();
});
test('unnamed server falls back to its saved address', async () => {
  const p = await page('server', { other: { serverName: '' } });
  assert.match(p.open().message, /^https:\/\/isle.invalid\n/);
});
test('current user cannot be removed via button or stale callbacks', async () => {
  const p = await page('account', { active: true });
  assert.equal(p.action.attrs.enabled[0], false);
  p.action.attrs.onClick[0]();
  p.view.remove(p.target);
  assert.equal(lastDialog(p.ui), undefined);
  assert.deepEqual(saved(), p.before);
});
test('active client and active vault each block individual removal', async () => {
  const p = await page('account');
  await assert.rejects(A.removeAccount('server_a'), /active_account/);
  assert.deepEqual(saved(), p.before);
  await S.select('isle_b');
  const changed = saved();
  await assert.rejects(A.removeAccount('isle_b'), /active_account/);
  await assert.rejects(A.removeAccount('server_a'), /active_account/);
  assert.deepEqual(saved(), changed);
});
test('active user can still log out explicitly', async () => {
  await page('account');
  await A.logout();
  assert.equal(A.client, undefined);
  assert.deepEqual(await userIds(), ['isle_b']);
});
test('confirmed removal of the active server signs out only its users', async () => {
  const p = await page('server', { active: true });
  let closed = 0;
  A.closePlayback = async () => { closed++; };
  await p.open().confirm();
  assert.equal(closed, 1);
  assert.equal(A.client, undefined);
  assert.deepEqual(await userIds(), ['isle_b']);
  assert.equal(p.view.editingId, '');
});
test('corrupt root recovery still keeps PIN and local data', async () => {
  const p = await page('reset');
  h.assets.set(root, Buffer.from('{broken'));
  h.assets.set(pin, Buffer.from('pin-stand-in'));
  const keep = path.join(h.directory, 'keep-media');
  fs.writeFileSync(keep, 'offline');
  await p.open().confirm();
  assert.equal(await S.load(), undefined);
  assert.equal(h.assets.get(pin).toString(), 'pin-stand-in');
  assert.equal(fs.readFileSync(keep, 'utf8'), 'offline');
  assert.equal(A.client, undefined);
});
for (const kind of ['account', 'server', 'reset']) {
  for (const [event, invalidate] of [
    ['cancel', (p, d) => d.cancel()],
    ['replacement', p => p.open()],
    ['hide', p => p.view.onPageHide()],
    ['lock service', () => { lock.locked = true; }],
    ['lock cycle', relock],
    ['different client', () => h.activate('different')]
  ]) test(kind + ' rejects expired confirmation after ' + event, async () => {
    const p = await page(kind), d = p.open();
    invalidate(p, d);
    p.view.message = 'new page';
    await d.confirm();
    assert.deepEqual(saved(), p.before);
    assert.equal(p.view.message, 'new page');
    assert.equal(p.view.busy, false);
  });
  test(kind + ' rejects a late cancel from the previous prompt and accepts the new one once', async () => {
    const p = await page(kind);
    const old = p.open(), next = p.open();
    old.cancel();
    await old.confirm();
    assert.deepEqual(saved(), p.before);
    await Promise.all([next.confirm(), next.confirm()]);
    const applied = saved();
    assert.notDeepEqual(applied, p.before);
    await next.confirm();
    assert.deepEqual(saved(), applied);
  });
  test(kind + ' rejects a second action while waiting in the store queue', async () => {
    const p = await page(kind), d = p.open();
    const gate = h.deferred();
    const previous = S.run(() => gate.promise);
    const pending = d.confirm();
    await settle();
    const busy = A.accountBusy;
    const distinct = A.resetAccounts().then(() => '', e => e.message);
    p.view.onPageHide();
    gate.resolve();
    await Promise.all([pending, previous]);
    assert.equal(busy, true);
    assert.equal(await distinct, 'account_switching');
    assert.deepEqual(saved(), p.before);
    assert.equal(A.accountBusy, false);
  });
  test(kind + ' never retries the same confirmation after storage failure', async () => {
    const p = await page(kind), d = p.open();
    const key = kind === 'reset' ? 'remove' : 'add', original = asset[key];
    let calls = 0;
    asset[key] = async () => { calls++; throw Error('disk'); };
    try { await d.confirm(); await d.confirm(); } finally { asset[key] = original; }
    assert.equal(calls, 1);
    assert.equal(p.view.message, kind === 'reset' ? 'session_clear_failed' : 'session_save_failed');
    assert.deepEqual(saved(), p.before);
    await p.open().confirm();
    assert.notDeepEqual(saved(), p.before);
  });
  for (const phase of kind === 'reset' ? ['read', 'root'] : ['read', 'part', 'root']) {
    test(kind + ' invalidated during Asset ' + phase + ' preserves the original vault', async () => {
      const p = await page(kind, { current: { token: 'fixture'.repeat(320) } });
      const gate = h.deferred();
      const key = phase === 'read' ? 'query' : kind === 'reset' ? 'remove' : 'add';
      const original = asset[key];
      let paused = false, parts = 0;
      asset[key] = async attrs => {
        const result = await original(attrs);
        const alias = new TextDecoder().decode(attrs.get('alias'));
        if (alias.startsWith('cineisle.sessions.')) parts++;
        if (!paused && (phase === 'part' ? parts === 2 : alias === root)) {
          paused = true;
          await gate.promise;
        }
        return result;
      };
      try {
        const pending = p.open().confirm();
        await settle();
        p.view.onPageHide();
        p.view.message = 'elsewhere';
        gate.resolve();
        await pending;
        assert.equal(paused, true);
        assert.deepEqual(saved(), p.before);
        assert.equal(p.view.message, 'elsewhere');
        assert.equal(A.client, p.client);
        assert.equal(A.accountBusy, false);
      } finally { gate.resolve(); asset[key] = original; }
      assert.deepEqual(await userIds(), ['isle_b', 'server_a']);
    });
  }
}
for (const kind of ['server', 'reset']) {
  for (const [event, change] of [
    ['hide', p => p.view.onPageHide()], ['service lock', () => { lock.locked = true; }],
    ['account switch', () => h.activate('other')], ['lock then unlock', relock]
  ]) test(kind + ' invalidated during playback close by ' + event, async () => {
    const p = await page(kind, { active: true });
    const gate = h.deferred();
    let closing = false;
    A.closePlayback = async () => { closing = true; await gate.promise; };
    const pending = p.open().confirm();
    await settle();
    change(p);
    const owner = A.client;
    gate.resolve();
    await pending;
    assert.equal(closing, true);
    assert.equal(A.client, owner);
    assert.deepEqual(saved(), p.before);
  });
}
test('account that became active while the prompt was open is protected in the vault', async () => {
  const p = await page('account'), d = p.open();
  await S.select('isle_b');
  const changed = saved();
  await d.confirm();
  assert.deepEqual(saved(), changed);
  assert.equal((await S.load()).userId, 'b');
});
test('in-place account target changes cannot redirect the old action', async () => {
  const p = await page('account'), d = p.open();
  p.view.accounts[0].key = 'server_a';
  await d.confirm();
  assert.deepEqual(saved(), p.before);
  assert.equal(p.view.message, '');
});
test('another editor cannot confirm the previous server', async () => {
  const p = await page('server'), d = p.open();
  p.view.editServer(p.view.servers.find(s => s.id === 'server'));
  await d.confirm();
  assert.deepEqual(saved(), p.before);
  assert.equal(p.view.editingId, 'server');
});
for (const kind of ['account', 'server']) {
  test(kind + ' rechecks the saved identity at write time', async () => {
    const p = await page(kind), d = p.open();
    const target = (await S.servers()).find(s => s.id === 'isle');
    await S.updateServer({ ...target, name: 'New name' });
    const updated = saved();
    await d.confirm();
    assert.deepEqual(saved(), updated);
  });
}
test('late cancellation restores unreadable root bytes without touching PIN', async () => {
  await page('reset');
  h.assets.set(root, Buffer.from('{broken'));
  h.assets.set(pin, Buffer.from('pin-stand-in'));
  const before = saved(), remove = asset.remove;
  let allowed = true;
  asset.remove = async attrs => { await remove(attrs); allowed = false; };
  try { await assert.rejects(A.resetAccounts(() => allowed), /account_removal_cancelled/); }
  finally { asset.remove = remove; }
  assert.deepEqual(saved(), before);
});
test('a failed rollback never removes the parts behind the newly published root', async () => {
  await page('account');
  const add = asset.add;
  let allowed = true;
  asset.add = async attrs => {
    if (!allowed) throw Error('cannot restore');
    await add(attrs);
    if (new TextDecoder().decode(attrs.get('alias')) === root) allowed = false;
  };
  try { await assert.rejects(A.removeAccount('isle_b', () => allowed), /session_save_failed/); }
  finally { asset.add = add; }
  assert.deepEqual(await userIds(), ['server_a']);
  assert.equal((await S.load()).userId, 'a');
});

test('PIN-protected account removal disappears on hide without changing the saved accounts', async () => {
  const p = await page('account');
  lock.enabled = true;
  p.action.attrs.onClick[0]();
  assert.equal(p.ui.events.find(e => e[0] === 'dialog'), undefined, 'a system alert would outlive the protected page');
  const content = p.ui.events.findLast(e => e[0] === 'customDialog')[1];
  assert.match(content.data.message, /Beryl/);
  lock.background();
  lock.foreground();
  await settle();
  assert.equal(p.ui.events.filter(e => e[0] === 'closeCustomDialog' && e[1] === content).length, 1);
  content.data.choose(1);
  await settle();
  assert.deepEqual(saved(), p.before);
  assert.equal(p.view.busy, false);
});

for (const kind of ['account', 'server', 'reset']) {
  for (const height of [800, 280]) {
    test(kind + ' without PIN retires on background and accepts a fresh prompt at ' + height, async () => {
      const p = await page(kind);
      assert.equal(lock.enabled, false);
      p.view.viewportHeight = height;
      const old = p.open(), data = lastDialog(p.ui);
      assert.equal(p.ui.events.some(e => e[0] === 'dialog'), false);
      lock.background();
      lock.foreground();
      await settle();
      assert.equal(p.ui.events.filter(e => e[0] === 'closeCustomDialog' && e[1].data === data).length, 1);
      data.choose(1);
      await old.confirm();
      assert.deepEqual(saved(), p.before);
      p.open();
      lastDialog(p.ui).choose(1);
      await settle();
      assert.deepEqual(await userIds(), kind === 'reset' ? [] : ['server_a']);
      assert.equal(p.view.removalDialog.dismiss, undefined);
    });
  }
  test(kind + ' late disappearance cannot retire the newer confirmation', async () => {
    const p = await page(kind);
    p.open();
    const old = lastDialog(p.ui);
    p.open();
    const fresh = lastDialog(p.ui);
    old.release();
    await settle();
    p.view.onPageHide();
    p.view.aboutToDisappear();
    await settle();
    const closed = p.ui.events.filter(e => e[0] === 'closeCustomDialog').map(e => e[1].data);
    assert.equal(closed.filter(d => d === fresh).length, 1);
    fresh.choose(1);
    await fresh.actions[1].action();
    assert.deepEqual(saved(), p.before);
  });
}

function pendingRemoval(p, pending) {
  let closes = 0;
  p.view.getUIContext = () => ({ getPromptAction: () => ({
    openCustomDialog(content) {
      p.ui.events.push(['customDialog', content]);
      return pending.open?.promise ?? Promise.resolve();
    },
    closeCustomDialog() {
      closes++;
      return closes === 1 && pending.close ? pending.close.promise : Promise.resolve();
    },
    showToast() { p.ui.events.push(['error']); }
  }) });
  p.open();
  return { data: lastDialog(p.ui), closes: () => closes };
}
test('background before opening completes closes once even after page hide', async () => {
  const p = await page('account'), open = h.deferred();
  const dialog = pendingRemoval(p, { open });
  lock.background();
  p.view.onPageHide();
  lock.foreground();
  dialog.data.choose(1);
  await settle();
  assert.equal(dialog.closes(), 0);
  open.resolve();
  await settle();
  assert.equal(dialog.closes(), 1);
  assert.deepEqual(saved(), p.before);
});
for (const failed of [false, true]) {
  test('background while confirming discards a late ' + (failed ? 'failure' : 'success'), async () => {
    const p = await page('account'), close = h.deferred();
    const dialog = pendingRemoval(p, { close });
    dialog.data.choose(1);
    assert.equal(dialog.closes(), 1);
    if (!failed) dialog.data.release();
    lock.background();
    lock.foreground();
    await settle();
    assert.equal(dialog.closes(), 1);
    if (failed) close.reject(Error('EIO'));
    else close.resolve();
    await settle();
    assert.equal(dialog.closes(), failed ? 2 : 1);
    assert.equal(p.ui.events.some(e => e[0] === 'error'), false);
    assert.deepEqual(saved(), p.before);
    assert.equal(p.view.removalDialog.dismiss, undefined);
  });
}
test('an unowned system dismissal cancels the original operation', async () => {
  const p = await page('account');
  const old = p.open(), data = lastDialog(p.ui);
  data.release();
  data.release();
  await old.confirm();
  assert.deepEqual(saved(), p.before);
  assert.equal(p.view.removalDialog.dismiss, undefined);
});
test('a failed open retires the operation and detaches the page handle', async () => {
  const p = await page('account'), open = h.deferred();
  const dialog = pendingRemoval(p, { open });
  open.reject(Error('EIO'));
  await settle();
  assert.equal(p.ui.events.filter(e => e[0] === 'error').length, 1);
  assert.equal(p.view.removalDialog.dismiss, undefined);
  await dialog.data.actions[1].action();
  assert.deepEqual(saved(), p.before);
});

function protectedPrompt(version, height, pending = {}) {
  lock.enabled = true;
  const ui = render('Accounts', { appLock: lock, visible: true, locked: false, accounts: [], servers: [] });
  const state = { open: 0, close: 0, cancel: 0, select: 0, errors: [] };
  const context = () => ({ getPromptAction: () => ({
    openCustomDialog(content) {
      state.content = content; state.open++;
      return pending.open?.promise || Promise.resolve();
    },
    closeCustomDialog(content) {
      assert.equal(content, state.content); state.close++;
      return pending.close?.promise || Promise.resolve();
    },
    showToast(options) { state.errors.push(options.message); }
  }) });
  const cancel = () => { state.cancel++; };
  const choose = () => { state.select++; };
  if (version) {
    ui.showDownloadVersionDialog(context, {
      choices: [{ id: 'one', label: 'Private source', ordinal: '1' }], notice: 'Notice',
      onCancel: cancel, onSelect: choose
    }, 400, height);
  } else {
    ui.showBrandDialog(context, {
      title: 'Private action', message: 'Private label', cancel,
      buttons: [{ value: 'Choose', action: choose }]
    }, 400, height);
  }
  return state;
}

for (const [name, version, height] of [['portrait', false, 800], ['short window', false, 280], ['version picker', true, 800]]) {
  test(name + ' opening across a lock drops the action and closes only after open completes', async () => {
    const open = h.deferred(), p = protectedPrompt(version, height, { open });
    assert.equal(p.open, 1);
    lock.lock();
    assert.equal(p.cancel, 1);
    p.content.data.choose(0);
    await settle();
    assert.equal(p.close, 0);
    open.resolve();
    await settle();
    assert.equal(p.close, 1);
    p.content.data.release();
    p.content.data.choose(0);
    assert.equal(p.select, 0);
    assert.equal(p.cancel, 1);
  });
  test(name + ' late close after background and foreground cannot submit', async () => {
    const close = h.deferred(), p = protectedPrompt(version, height, { close });
    p.content.data.choose(0);
    assert.equal(p.close, 1);
    p.content.data.release();
    lock.background();
    lock.foreground();
    close.resolve();
    await settle();
    assert.equal(p.close, 1);
    assert.equal(p.cancel, 1);
    assert.equal(p.select, 0);
  });
  test(name + ' protected selection still submits once and retires before later lock', async () => {
    const p = protectedPrompt(version, height);
    p.content.data.choose(0);
    p.content.data.choose(0);
    await settle();
    lock.lock();
    await settle();
    assert.equal(p.select, 1);
    assert.equal(p.cancel, 0);
    assert.equal(p.close, 1);
  });
  test(name + ' cannot open while hidden, locked or after a rejected open', async () => {
    const open = h.deferred(), p = protectedPrompt(version, height, { open });
    open.reject(new Error('EIO'));
    await settle();
    assert.equal(p.errors.length, 1);
    lock.background();
    try {
      assert.equal(protectedPrompt(version, height).open, 0);
    } finally { lock.foreground(); }
    lock.lock();
    assert.equal(protectedPrompt(version, height).open, 0);
    assert.equal(p.select, 0);
    assert.equal(p.close, 0);
    assert.equal(p.cancel, version ? 1 : 0);
  });
}

async function main() {
  for (const { name, run } of tests) {
    h.reset();
    await run();
    assert.equal(h.requests.length, 0);
    assert.equal(A.accountBusy, false);
    console.log('PASS ' + name);
  }
  console.log(tests.length + ' account removal confirmation tests passed. Asset and platform UI remain fixtures.');
}
main().catch(error => { console.error(error); process.exitCode = 1; });
