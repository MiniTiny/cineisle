// Original SDK controls -> original Home loader / Jellyfin client -> isolated real LocalStore files.
const f = require('./home-contract-fixture.cjs');
const { assert, h, A, response, page, media, view, client, settle } = f;
const { render, flat, button } = require('./brand-forms.test.cjs');
const { LocalStore } = h.load('service/LocalStore.ets');
const { AppLock } = h.load('service/AppLock.ets');
const fs = require('node:fs'), path = require('node:path');
const tests = [], test = (name, action) => tests.push({ name, action });
const redraw = ui => { ui.roots.length = 0; ui.view.initialRender(); return ui; };
const invoke = node => { assert.ok(node, 'original SDK action exists'); return node.attrs.onClick[0](); };
const contents = local => new Map(fs.readdirSync(local.directory).filter(n => /home/i.test(n)).map(n => [n, fs.readFileSync(path.join(local.directory, n), 'utf8')]));
function home() {
  const routes = [], ui = render('Index', { appService: A, appLock: AppLock, ready: true, signedIn: true, tab: 1,
    discoveryVisible: true, router: { pushUrl: async route => { routes.push(route); } } });
  ui.view.sessionClient = A.client; return { ui, routes };
}
function rig(status, target, afterPartial = false) {
  const c = client(), local = A.local;
  local.saveHome([{ id: 'resume', kind: 'resume', name: '', libraryId: '', items: [media('saved-private')] }]);
  let stage = afterPartial ? 'partial' : 'authorization';
  f.provider((phase, url) => {
    if (phase === target && stage !== 'recovered') return response({}, stage === 'partial' ? 500 : status);
    if (phase === 'views') return response(page([view('movies', 'movies')]));
    if (phase === 'latest') return response([media('fresh-latest')]);
    return response(page([f.shelfItem(phase, 'fresh-' + phase)]));
  });
  return { c, local, stage: value => { stage = value; }, ...home() };
}
for (const status of [401, 403]) for (const target of ['resume', 'nextup', 'views', 'latest']) for (const afterPartial of [false, true]) {
  test(`${status} from ${target} ${afterPartial ? 'section retry' : 'initial load'} becomes a recoverable global error`, async check => {
    const r = rig(status, target, afterPartial), p = r.ui.view;
    if (afterPartial) {
      await p.load(); assert.equal(p.homeFailures.length, 1);
      assert.equal(r.ui.events.filter(e => e[0] === 'scroll').length, 0, 'ordinary section failure preserves the viewport');
      r.stage('authorization'); redraw(r.ui); invoke(button(r.ui, 'retry')); await settle();
    } else await p.load();
    redraw(r.ui); const beforeRetry = f.requests().length, saved = contents(r.local), stopped = p.homeLoader;
    const result = { global: p.homeError, message: p.message, failures: p.homeFailures.length, private: p.homeSections.length,
      cached: p.usingCache, routes: r.routes.map(v => JSON.parse(JSON.stringify(v))), saved: new LocalStore(h.context, r.c.session).home(),
      emptyState: flat(r.ui.roots).some(n => n.type === 'Text' && n.args[0] === 'app.string.no_items'), scrolls: r.ui.events.filter(e => e[0] === 'scroll') };
    r.stage('recovered'); const retry = button(r.ui, 'retry'); invoke(retry); invoke(retry); await settle();
    const phases = f.requests().slice(beforeRetry).map(v => v.phase); p.onPageHide();
    check(() => {
      const expected = status === 401 ? 'login_expired' : 'permission_denied';
      assert.equal(result.global, expected); assert.equal(result.message, expected); assert.equal(result.failures, 0);
      assert.equal(result.private, 0); assert.equal(result.cached, false); assert.equal(result.emptyState, false);
      assert.deepEqual(JSON.parse(JSON.stringify(result.scrolls)), [['scroll', { xOffset: 0, yOffset: 0 }]], 'whole authorization error must reveal its explanation at the top');
      assert.ok(result.saved.length > 0, 'fatal failure must not replace durable Home cache with an empty result');
      assert.equal(result.routes.length, status === 401 ? 1 : 0);
      if (status === 401) assert.deepEqual(result.routes[0], { url: 'pages/Accounts', params: { expectedServerId: 'server', reauthenticateUserId: 'a' } });
      assert.deepEqual(phases, ['resume', 'nextup', 'views', 'latest', 'capabilities']); assert.notEqual(p.homeLoader, stopped);
      assert.equal(p.homeError, ''); assert.equal(p.message, ''); assert.equal(p.busy, false);
      assert.deepEqual(p.homeSections.map(s => s.id), ['resume', 'nextup', 'library-movies']);
      assert.ok(saved.size > 0);
    });
  });
}
for (const change of ['hidden', 'PIN', 'permit', 'account', 'tab', 'search', 'new-generation']) test('captured global retry is inert after ' + change, async check => {
  const r = rig(403, 'resume'); await r.ui.view.load(); redraw(r.ui); const retry = button(r.ui, 'retry'), p = r.ui.view;
  const before = f.requests().length, files = contents(r.local);
  if (change === 'hidden') p.onPageHide();
  if (change === 'PIN') p.locked = true;
  if (change === 'permit') AppLock.locked = true;
  if (change === 'account') h.activate('other');
  if (change === 'tab') p.tab = 4;
  if (change === 'search') p.searchExpanded = true;
  if (change === 'new-generation') ++p.generation;
  invoke(retry); await settle(); AppLock.locked = false; p.onPageHide();
  check(() => { assert.equal(f.requests().length, before); assert.deepEqual(contents(r.local), files); });
});
for (const change of ['hidden', 'PIN', 'permit', 'account', 'tab']) test('captured section retry is inert after ' + change, async check => {
  const r = rig(403, 'resume', true); await r.ui.view.load(); redraw(r.ui); const retry = button(r.ui, 'retry'), p = r.ui.view;
  const before = f.requests().length;
  if (change === 'hidden') p.onPageHide();
  if (change === 'PIN') p.locked = true;
  if (change === 'permit') AppLock.locked = true;
  if (change === 'account') h.activate('other');
  if (change === 'tab') p.tab = 4;
  invoke(retry); await settle(); AppLock.locked = false; p.onPageHide(); check(() => assert.equal(f.requests().length, before));
});
for (const status of [401, 403]) test(status + ' discards late private results and preserves the exact cache bytes', async check => {
  const c = client(), local = A.local, auth = h.deferred(), late = h.deferred();
  local.saveHome([{ id: 'resume', kind: 'resume', name: '', libraryId: '', items: [media('saved-private')] }]);
  f.provider(phase => phase === 'resume' ? auth.promise : phase === 'nextup' ? late.promise : response(page([])));
  const r = home(), p = r.ui.view, op = p.load(); await settle(); const files = contents(local);
  auth.resolve(response({}, status)); await op; await settle(); const routes = r.routes.length;
  late.resolve(response(page([media('late-private')]))); await settle();
  check(() => { assert.equal(p.homeError, status === 401 ? 'login_expired' : 'permission_denied'); assert.equal(p.homeSections.length, 0);
    assert.equal(r.routes.length, routes); assert.deepEqual(contents(local), files); assert.ok(new LocalStore(h.context, c.session).home().length); });
  p.onPageHide();
});
for (const change of ['hidden', 'PIN', 'permit', 'account', 'tab', 'search']) test('late 401 cannot open reauthentication after ' + change, async check => {
  client(); const auth = h.deferred(); f.provider(phase => phase === 'resume' ? auth.promise : response(page([])));
  const r = home(), p = r.ui.view, op = p.load(); await settle();
  if (change === 'hidden') p.onPageHide();
  if (change === 'PIN') p.locked = true;
  if (change === 'permit') AppLock.locked = true;
  if (change === 'account') h.activate('other');
  if (change === 'tab') p.tab = 4;
  if (change === 'search') p.searchExpanded = true;
  auth.resolve(response({}, 401)); await op; await settle(); AppLock.locked = false; p.onPageHide();
  check(() => { assert.equal(r.routes.length, 0); assert.equal(r.ui.events.filter(e => e[0] === 'scroll').length, 0); });
});
for (const change of ['none', 'other-user', 'other-server', 'malformed-user', 'no-client', 'PIN', 'permit']) test('reauthentication route validates current identity: ' + change, async check => {
  const c = client(); const route = { expectedServerId: c.session.serverId, reauthenticateUserId: c.session.userId };
  if (change === 'other-user') route.reauthenticateUserId = 'other';
  if (change === 'other-server') route.expectedServerId = 'other';
  if (change === 'malformed-user') route.reauthenticateUserId = { id: 'a' };
  if (change === 'no-client') A.client = undefined;
  if (change === 'permit') AppLock.locked = true;
  const ui = render('Accounts', { appService: A, appLock: AppLock, locked: change === 'PIN', router: { getParams: () => route } });
  ui.view.aboutToAppear(); await settle(); redraw(ui);
  const p = ui.view; AppLock.locked = false;
  check(() => {
    assert.equal(p.adding, change === 'none'); assert.equal(p.quickEntry, false); assert.equal(p.password, '');
    assert.equal(p.username, change === 'none' ? c.session.userName : '');
    assert.equal(p.server, change === 'none' ? c.session.server : ''); assert.equal(p.reauthenticating, change === 'none');
    if (change === 'none') { assert.ok(button(ui, 'login')); assert.equal(p.discoveredId, 'server'); assert.equal(p.message, 'login_expired'); }
  });
});
test('normal password and Quick Connect account routes retain their original behavior', async check => {
  client(); const rows = [];
  for (const route of [{}, { quick: true, server: 'https://fixture.invalid', expectedServerId: 'fixture' }]) {
    const ui = render('Accounts', { appService: A, appLock: AppLock, router: { getParams: () => route } });
    ui.view.aboutToAppear(); await settle(); rows.push({ adding: ui.view.adding, quick: ui.view.quickEntry, server: ui.view.server, reauthenticating: ui.view.reauthenticating });
  }
  check(() => assert.deepEqual(rows, [{ adding: false, quick: false, server: '', reauthenticating: false }, { adding: true, quick: true, server: 'https://fixture.invalid', reauthenticating: false }]));
});
for (const accepted of [true, false]) test('original reauthentication login ' + (accepted ? 'updates the same account and keeps local intent' : 'retains the old account on failure'), async check => {
  const c = client(), local = A.local, { SessionStore } = h.load('service/SessionStore.ets');
  await SessionStore.save(c.session);
  local.saveHome([{ id: 'resume', kind: 'resume', name: '', libraryId: '', items: [media('saved-private')] }]);
  A.experience.update(state => { state.offline = true; state.searches = ['kept search']; });
  await A.edit(media('kept-favorite'), true, true);
  const pending = JSON.stringify(A.experience.snapshot().pending), files = contents(local);
  f.provider((phase, url) => {
    if (phase === 'version') return response({ Id: 'server', ProductName: 'Jellyfin Server', Version: '10.10.0' });
    if (url.pathname.endsWith('/AuthenticateByName')) return accepted ? response({ AccessToken: 'synthetic-refreshed-session', User: { Id: 'a', Name: 'a' } }) : response({}, 401);
    assert.fail('Unexpected reauthentication request: ' + url.pathname);
  });
  const routes = [], route = { expectedServerId: 'server', reauthenticateUserId: 'a' };
  const ui = render('Accounts', { appService: A, appLock: AppLock, router: { getParams: () => route, replaceUrl: async v => routes.push(v.url), clear: () => routes.push('clear') } });
  ui.view.aboutToAppear(); ui.view.onPageShow(); await settle(); redraw(ui);
  const password = flat(ui.roots).find(n => n.type === 'TextInput' && n.attrs.id?.[0] === 'account-login-password');
  assert.ok(password); password.attrs.onChange[0]('synthetic-password'); invoke(button(ui, 'login')); await settle();
  const accounts = await SessionStore.list(), current = await SessionStore.load();
  // The contract runner evaluates assertions after the page has been hidden.
  const rejected = ui.view.loginRejected;
  const inline = flat(redraw(ui).roots).some(n => n.type === 'Text' && n.args[0] === 'app.string.login_rejected');
  const cleared = ui.view.password === '';
  check(() => {
    assert.ok(cleared); assert.equal(ui.view.password, ''); assert.equal(ui.view.busy, false); assert.equal(accounts.length, 1);
    assert.equal(current.serverId, 'server'); assert.equal(current.userId, 'a'); assert.equal(A.client === c, !accepted);
    assert.equal(current.token === c.session.token, !accepted); assert.deepEqual(contents(local), files);
    assert.equal(JSON.stringify(A.experience.snapshot().pending), pending); assert.deepEqual(A.experience.snapshot().searches, ['kept search']);
    assert.deepEqual(routes, accepted ? ['pages/Index', 'clear'] : []); assert.equal(ui.view.message, '');
    assert.equal(rejected, !accepted);
    assert.equal(inline, !accepted);
    assert.equal(ui.view.loginRejected, false);
    assert.deepEqual(f.requests().map(v => v.url.pathname), ['/jellyfin/System/Info/Public', '/jellyfin/Users/AuthenticateByName']);
  });
  ui.view.onPageHide();
});
if (require.main === module) f.run(tests).catch(error => { console.error(error); process.exitCode = 1; });
module.exports = tests;
