// Original ArkUI controls and generated REST client. HTTP and Asset are isolated fixtures.
const assert = require('node:assert/strict');
const { createHash } = require('node:crypto');
const h = require('./feature-regression.test.cjs');
const { render, button, flat } = require('./brand-forms.test.cjs');
const { AppService: A } = h.load('service/AppService.ets');
const { AppLock } = h.load('service/AppLock.ets');
const { SessionStore } = h.load('service/SessionStore.ets');
const { JellyfinClient } = h.load('service/JellyfinClient.ets');
const { AppFailure, authorizationFailure, connectionFailure } = h.load('utils/Failures.ts');

const server = 'https://example.invalid/jellyfin';
const info = () => h.response({ Id: 'server', ServerName: 'Island', ProductName: 'Jellyfin Server', Version: '10.10.0' });
const refusal = (responseCode = 401) => ({ responseCode, result: '{"Message":"private details"}' });
const accepted = () => h.response({ User: { Id: 'b', Name: 'River' }, AccessToken: 'fixture-updated' });
const tick = () => new Promise(resolve => setImmediate(resolve));
const vault = () => Array.from(h.assets, ([name, value]) => [name, createHash('sha256').update(value).digest('hex')]);
const requests = () => h.requests.map(r => [r.options.method, new URL(r.url).pathname.slice('/jellyfin'.length)]);
const handshake = ['GET', '/System/Info/Public'];
const post = ['POST', '/Users/AuthenticateByName'];
const warning = 'app.string.login_rejected';
const tests = [];
const test = (name, run) => tests.push({ name, run });

async function form(page, large = false) {
  const owner = page === 'Accounts' ? h.activate('a') : undefined;
  if (owner) await SessionStore.save(owner.session);
  const effects = [];
  A.closePlayback = async () => { effects.push('close'); };
  A.restoreDownloads = async () => { effects.push('restore'); };
  A.pumpDownloads = async () => { effects.push('pump'); };
  const ui = render(page, {
    appService: A, appLock: AppLock, sessionStore: SessionStore, addressClient: owner,
    ready: true, signedIn: false, visible: true, locked: false, adding: true, busy: false,
    server, discoveredId: 'server', username: 'River', password: 'synthetic-only',
    viewportWidth: large ? 760 : 360, viewportHeight: large ? 320 : 720,
    router: { replaceUrl: async r => effects.push(r.url), clear: () => effects.push('clear') },
    load: async () => { effects.push('home'); }
  }, large ? 2 : 1);
  const p = ui.view;
  const redraw = () => { ui.roots.length = 0; p.initialRender(); return flat(ui.roots); };
  const inputs = () => flat(ui.roots).filter(n => n.type === 'TextInput');
  const edit = (index, value) => inputs()[index].attrs.onChange[0](value);
  const submit = () => button(ui, 'login').attrs.onClick[0]();
  const go = () => inputs()[2].attrs.onSubmit[0](2);
  const before = vault();
  function unchanged() {
    assert.equal(A.client === owner, true);
    assert.deepEqual(vault(), before);
    assert.deepEqual(effects, []);
    assert.equal(A.accountBusy, false);
  }
  function checkWarning(visible) {
    const nodes = redraw();
    const warnings = nodes.filter(n => n.type === 'Text' && n.args[0] === warning);
    assert.equal(warnings.length, visible ? 1 : 0);
    assert.ok(!nodes.some(n => n.type === 'Text' && String(n.args[0]).includes('private details')));
    if (!visible) return;
    const fields = inputs();
    assert.equal(fields.length, 3);
    assert.ok(fields.every(n => n.attrs.enabled[0] === true));
    assert.ok(nodes.indexOf(fields[1]) < nodes.indexOf(warnings[0]));
    assert.ok(nodes.indexOf(warnings[0]) < nodes.indexOf(fields[2]));
    assert.ok(nodes.some(n => n.type === 'Scroll' && flat(n.children).includes(warnings[0])));
    assert.equal(button(ui, 'login').attrs.enabled[0], true);
    assert.equal(p.message, '');
    assert.equal(p.busy, false);
    assert.equal(p.password, '');
    assert.equal(p.username, 'River');
    assert.equal(p.server, server);
  }
  async function reject() {
    h.queue.push(info(), refusal());
    await submit();
    await tick();
    checkWarning(true);
    unchanged();
    assert.deepEqual(requests(), [handshake, post]);
  }
  return { ui, p, effects, edit, go, submit, reject, unchanged, checkWarning };
}

test('only a rejected password POST produces a typed credential error without replay', async () => {
  h.queue.push(info(), refusal());
  await assert.rejects(JellyfinClient.login(server, 'River', 'synthetic-only', 'server', ['https://backup.invalid']),
    e => e instanceof AppFailure && e.failureCode === 'login_rejected' && e.message === 'login_rejected' &&
      authorizationFailure(e) && !connectionFailure(e));
  assert.deepEqual(requests(), [handshake, post]);
});

for (const page of ['Index', 'Accounts']) {
  test(page + ' native input echoes after clearing a password keep the error visible', async () => {
    const f = await form(page);
    await f.reject();
    f.edit(2, '');
    f.checkWarning(true);
    f.edit(1, 'River');
    f.checkWarning(true);
    assert.deepEqual(requests(), [handshake, post]);
    f.unchanged();
  });
  for (const large of [false, true]) {
    test(page + ' correct rejected credentials and sign in once, large=' + large, async () => {
      const f = await form(page, large);
      await f.reject();
      f.edit(2, 'replacement');
      f.checkWarning(false);
      const pending = h.deferred();
      h.queue.push(info(), pending.promise);
      if (large) { f.go(); f.go(); } else { f.submit(); f.submit(); }
      await tick();
      assert.equal(f.p.busy, true);
      assert.deepEqual(requests(), [handshake, post, handshake, post]);
      assert.equal(JSON.parse(h.requests[3].options.extraData).Pw === 'replacement', true);
      pending.resolve(accepted());
      await tick();
      assert.equal(A.client.session.userId, 'b');
      assert.equal((await SessionStore.load()).userId, 'b');
      assert.equal(f.p.password, '');
      assert.equal(f.p.loginRejected, false);
      assert.deepEqual(f.effects, ['close', 'restore', 'pump', ...(page === 'Index' ? ['home'] : ['pages/Index', 'clear'])]);
      assert.equal(h.requests.length, 4);
    });
  }
  for (const action of ['name', 'public choice', 'address', 'discover', 'hide', 'lock']) {
    test(page + ' rejection expires on ' + action, async () => {
      const f = await form(page);
      await f.reject();
      if (action === 'name') f.edit(1, 'Ash');
      if (action === 'public choice') f.ui.childViews.find(v => v.constructor.name === 'PublicUserPicker').onSelect('Ash');
      if (action === 'address') f.edit(0, 'https://other.invalid');
      if (action === 'discover') f.p.selectDiscovered({ name: 'Other', id: 'other', address: 'https://other.invalid' });
      if (action === 'hide') f.p.onPageHide();
      if (action === 'lock') {
        f.p.locked = true;
        if (page === 'Index') f.p.catalogUpdated(); else f.p.removalLockChanged();
        f.p.locked = false;
      }
      f.checkWarning(false);
      if (['name', 'public choice'].includes(action)) assert.equal(f.p.username, 'Ash');
      if (['address', 'discover'].includes(action)) assert.equal(f.p.username, '');
      assert.equal(f.p.password, '');
      assert.deepEqual(requests(), [handshake, post]);
      f.unchanged();
    });
  }
  for (const [name, replies, message] of [
    ['public info 401', [refusal()], 'login_expired'],
    ['foreign server', [h.response({ Id: 'other', ProductName: 'Jellyfin Server', Version: '10.10.0' })], 'server_identity_mismatch'],
    ['permission', [info(), refusal(403)], 'permission_denied'],
    ['response', [info(), h.response({})], 'login_response_invalid'],
    ['network', [info(), new AppFailure('network_failed', 'network', 'network_failed')], 'network_failed']
  ]) {
    test(page + ' replaces old rejection on retry with ' + name, async () => {
      const f = await form(page);
      await f.reject();
      h.queue.push(...replies);
      await f.submit();
      await tick();
      f.checkWarning(false);
      assert.equal(f.p.message, message);
      assert.deepEqual(requests(), [handshake, post, handshake, ...(replies.length === 2 ? [post] : [])]);
      f.unchanged();
    });
  }
  for (const phase of ['server', 'post']) {
    test(page + ' ignores a late ' + phase + ' denial after leaving the form', async () => {
      const f = await form(page);
      const pending = h.deferred();
      if (phase === 'post') h.queue.push(info());
      h.queue.push(pending.promise);
      const work = f.submit();
      await tick();
      assert.equal(f.p.busy, true);
      f.p.onPageHide();
      f.p.password = 'replacement';
      f.p.message = 'current';
      pending.resolve(refusal());
      await work;
      await tick();
      assert.equal(f.p.loginRejected, false);
      assert.equal(f.p.password === 'replacement', true);
      assert.equal(f.p.message, 'current');
      assert.deepEqual(requests(), phase === 'server' ? [handshake] : [handshake, post]);
      f.unchanged();
    });
  }
}

async function main() {
  for (const { name, run } of tests) {
    h.reset();
    await run();
    assert.equal(h.queue.length, 0);
    console.log('PASS ' + name);
  }
  console.log(tests.length + ' login rejection tests passed. Platform fixtures do not prove device or real-service acceptance.');
}
main().catch(error => { console.error(error); process.exitCode = 1; });
