const f = require('./catalog-contract-fixture.cjs').make('recommendation-reason-ownership');
const { assert, h, A, client, response, page, movie } = f;
const tests = [], test = (name, action) => tests.push({ name, action });
const candidate = (name, played = false) => movie('shared', { Name: name + ' movie',
  People: [{ Id: 'person', Name: name + ' actor', Type: 'Actor' }], Genres: name === 'Current' ? ['Crime'] : ['Old genre'], UserData: { Played: played } });
function signals() {
  A.snapshot.items = [movie('signal', { Genres: ['Crime'], UserData: { IsFavorite: true } })];
  A.experience.update(state => { state.follows = [{ id: 'person', acknowledged: [] }]; });
}
function prepare(version, replies, discover = true) {
  client(version); signals(); const pending = [...replies];
  f.provider(() => { assert.ok(pending.length, 'Unexpected extra HTTP request'); return pending.shift(); });
  return h.page({ tab: 0, discover });
}
function current(p) {
  assert.deepEqual(p.items.map(item => item.Name), ['Current movie']);
  assert.deepEqual(p.discoveries.map(value => ({ id: value.item.Id, name: value.item.Name, actors: value.actors, genres: value.genres, score: value.score })),
    [{ id: 'shared', name: 'Current movie', actors: ['Current actor'], genres: ['Crime'], score: 6 }]);
  assert.equal(p.total, 1); assert.equal(p.message, ''); assert.equal(p.busy, false);
}
const { render, button } = require('./brand-forms.test.cjs');
function deniedPage(version, discover, status) {
  const c = client(version), routes = [];
  signals();
  const replies = [response({}, status), response({}, 403),
    response(discover ? page([candidate('Current')]) : [{ Items: [candidate('Current', true)] }])];
  f.provider(() => { assert.ok(replies.length, 'Unexpected extra request'); return replies.shift(); });
  const ui = render('Index', { ready: true, signedIn: true, locked: false, discoveryVisible: true, appService: A,
    appLock: h.load('service/AppLock.ets').AppLock, tab: 0, discover, router: { pushUrl: async route => { routes.push(route); } } });
  const redraw = () => { ui.roots.length = 0; ui.view.initialRender(); };
  return { c, routes, ui, p: ui.view, redraw };
}
for (const version of ['10.8.9', '10.10.0']) {
  for (const discover of [true, false]) for (const status of [401, 403]) {
    test('recommendation ' + (discover ? 'discover' : 'rewatch') + ' current retry after ' + status + ' ' + version, async check => {
      const { c, routes, ui, p, redraw } = deniedPage(version, discover, status);
      await p.load(); redraw();
      const initial = [p.browseError, p.usingCache, p.items.length, p.discoveries.length, f.requests().length];
      const controls = ['discover', 'rewatch'].every(key => !!button(ui, key));
      const old = button(ui, 'retry').attrs.onClick[0];
      old(); old(); await f.settle(); redraw();
      const denied = p.browseError, retry = button(ui, 'retry').attrs.onClick[0];
      old(); await f.settle(); const before = f.requests().length;
      retry(); await f.settle();
      check(() => {
        assert.deepEqual(initial, [status === 401 ? 'login_expired' : 'permission_denied', false, 0, 0, 1]);
        assert.equal(controls, true); assert.equal(routes.length, status === 401 ? 1 : 0);
        if (status === 401) {
          assert.equal(routes[0].params.expectedServerId, c.session.serverId);
          assert.equal(routes[0].params.reauthenticateUserId, c.session.userId);
        }
        assert.equal(denied, 'permission_denied'); assert.equal(before, 2); assert.equal(f.requests().length, 3);
        assert.equal(p.browseError, ''); assert.equal(p.usingCache, false); assert.equal(p.busy, false);
        assert.deepEqual(Array.from(p.items, item => item.Name), ['Current movie']);
        assert.equal(p.discoveries.length, discover ? 1 : 0);
      });
    });
  }
  test('recommendation retry is bound to mode, session and visit ' + version, async check => {
    const { c, ui, p, redraw } = deniedPage(version, false, 403);
    await p.load(); redraw();
    const retry = button(ui, 'retry').attrs.onClick[0];
    p.discover = true; retry(); p.discover = false;
    const token = c.session.token; c.session.token = 'changed'; retry(); c.session.token = token;
    p.onPageHide(); p.discoveryVisible = true; retry(); await f.settle();
    check(() => { assert.equal(f.requests().length, 1); assert.equal(p.busy, false); });
  });
  test('recommendation old success before current response ' + version, async check => {
    const old = h.deferred(), fresh = h.deferred(), p = prepare(version, [old.promise, fresh.promise]);
    const first = p.load(); await f.settle(); const second = p.load(); await f.settle();
    old.resolve(response(page([candidate('Old')]))); await first;
    const pending = { items: p.items, reasons: p.discoveries, busy: p.busy, message: p.message };
    fresh.resolve(response(page([candidate('Current')]))); await second;
    check(() => { assert.deepEqual(pending, { items: [], reasons: [], busy: true, message: '' }); current(p); assert.equal(f.requests().length, 2); });
  });
  test('recommendation old success after current response ' + version, async check => {
    const old = h.deferred(), p = prepare(version, [old.promise, response(page([candidate('Current')]))]);
    const first = p.load(); await f.settle(); await p.load();
    old.resolve(response(page([candidate('Old')]))); await first;
    check(() => { current(p); assert.equal(f.requests().length, 2); });
  });
  for (const status of [401, 500]) test('recommendation old error after current response ' + version + ' ' + status, async check => {
    const old = h.deferred(), p = prepare(version, [old.promise, response(page([candidate('Current')]))]);
    const first = p.load(); await f.settle(); await p.load();
    old.resolve(response({}, status)); await first;
    check(() => { current(p); assert.equal(f.requests().length, 2); });
  });
  test('recommendation discovery response after switching to rewatch ' + version, async check => {
    const old = h.deferred(), p = prepare(version, [old.promise, response([{ Items: [candidate('Current', true)] }])]);
    const first = p.load(); await f.settle(); p.discover = false; await p.load();
    old.resolve(response(page([candidate('Old')]))); await first;
    check(() => { assert.equal(p.items[0].Name, 'Current movie'); assert.equal(p.items[0].UserData.Played, true); assert.deepEqual(p.discoveries, []); assert.equal(p.busy, false); assert.equal(p.message, ''); assert.ok(f.requests()[1].url.pathname.endsWith('/Movies/Recommendations')); });
  });
  test('recommendation rewatch response after switching to discovery ' + version, async check => {
    const old = h.deferred(), p = prepare(version, [old.promise, response(page([candidate('Current')]))], false);
    const first = p.load(); await f.settle(); p.discover = true; await p.load();
    old.resolve(response([{ Items: [candidate('Old', true)] }])); await first;
    check(() => { current(p); assert.ok(f.requests()[0].url.pathname.endsWith('/Movies/Recommendations')); });
  });
  test('recommendation old account with same media id cannot replace explanations ' + version, async check => {
    const old = h.deferred(), p = prepare(version, [old.promise, response(page([candidate('Current')]))]);
    const first = p.load(); await f.settle(); h.activate('b'); signals(); p.resetAccountState(); p.tab = 0; p.discover = true; await p.load();
    old.resolve(response(page([candidate('Old')]))); await first;
    check(() => { current(p); assert.equal(A.client.session.userId, 'b'); assert.equal(f.requests().length, 2); });
  });
  test('recommendation account reset without another request remains clear ' + version, async check => {
    const old = h.deferred(), p = prepare(version, [old.promise]);
    const first = p.load(); await f.settle(); h.activate('b'); p.resetAccountState();
    old.resolve(response(page([candidate('Old')]))); await first;
    check(() => { assert.deepEqual(p.items, []); assert.deepEqual(p.discoveries, []); assert.equal(p.total, 0); assert.equal(p.message, ''); assert.equal(p.busy, false); assert.equal(f.requests().length, 1); });
  });
}
if (require.main === module) f.run(tests).catch(error => { console.error(error); process.exitCode = 1; });
module.exports = tests;
