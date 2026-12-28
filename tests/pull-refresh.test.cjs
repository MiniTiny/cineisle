// SDK-transformed pages and native gesture callbacks. App data, HTTP and account storage are fixtures.
const assert = require('node:assert/strict');
const h = require('./feature-regression.test.cjs');
const { render, flat, button } = require('./brand-forms.test.cjs');
const { AppService: app } = h.load('service/AppService.ets');
const { AppLock: lock } = h.load('service/AppLock.ets');
const tests = [];
const test = (name, run) => tests.push({ name, run });
const tabs = { recommend: 0, home: 1, library: 2, actors: 3, more: 4 };
const tick = () => new Promise(resolve => setImmediate(resolve));
const movie = id => ({ ...h.film(id), CommunityRating: 8.5, UserData: { Played: false, IsFavorite: true } });
const first = '1a0759abbc3d4aa88113ceee812b5571';
const second = 'a71bbceb693f40c4959e6ab160e79e4c';
const container = f => flat(f.roots).find(n => n.type === 'Refresh');
const pull = f => container(f).attrs.onRefreshing[0];
const providers = { refreshFavorites: app.refreshFavorites, cachedFavorites: app.cachedFavorites };
function setup(screen, opts = {}, scale = 1) {
  h.reset();
  const client = h.activate('owner');
  const f = render(screen === 'favorites' ? 'Favorites' : 'Index', {
    appService: app, appLock: lock, signedIn: true, ready: true, locked: false, mode: '', tab: tabs[screen] ?? 1,
    discoveryVisible: true, ...opts
  }, scale);
  f.client = client;
  return f;
}

for (const screen of ['home', 'recommend', 'actors', 'favorites']) {
  for (const [width, height, scale] of [[320, 700, 1], [740, 320, 2]]) {
    test(screen + ' wraps one scrolling feed, outside navigation and existing refresh at ' + width, () => {
      const f = setup(screen, { viewportWidth: width, viewportHeight: height, landscape: width > height }, scale);
      const controls = flat(f.roots).filter(n => n.type === 'Refresh');
      assert.equal(controls.length, 1);
      assert.equal(container(f).attrs.layoutWeight[0], 1);
      assert.equal(container(f).attrs.pullToRefresh[0], true);
      assert.equal(typeof pull(f), 'function');
      const inner = flat(container(f).children);
      assert.ok(inner.some(n => n.type === (['home', 'actors'].includes(screen) ? 'List' : 'Grid')));
      const toolbar = button(f, 'refresh');
      assert.ok(toolbar && !inner.includes(toolbar));
      assert.ok(!inner.includes(button(f, 'tab_more')));
    });
  }
  test(screen + ' blocks a gesture during other work', async () => {
    const f = setup(screen, { busy: true });
    assert.equal(container(f).attrs.pullToRefresh[0], false);
    f.view.load = f.view.refresh = () => assert.fail('busy');
    await pull(f)();
  });
  test(screen + ' ignores stale controls after lock, owner replacement or a new visit', async () => {
    const f = setup(screen);
    const action = pull(f);
    f.view.load = f.view.refresh = () => assert.fail('stale callback');
    f.view.locked = true;
    await action();
    f.view.locked = false;
    const client = app.client;
    app.client = undefined;
    await action();
    app.client = client;
    f.view.onPageHide();
    await action();
    f.view.visible = true;
    f.view.discoveryVisible = true;
    await action();
  });
}
for (const [tab, opts] of [['library', {}], ['more', {}], ['home', { searchExpanded: true }],
  ['home', { mode: 'downloads' }], ['library', { mode: 'library', parentId: 'child' }]]) {
  test('no unexpected gesture for ' + tab + ' ' + JSON.stringify(opts), () => {
    assert.equal(container(setup(tab, opts)), undefined);
  });
}
test('home publishes one progressive load through its last shelf and releases the indicator', async () => {
  const f = setup('home');
  const c = f.client, last = h.deferred(), calls = [];
  c.resume = async () => { calls.push('resume'); return []; };
  c.nextUp = async () => { calls.push('next'); return []; };
  c.libraries = async () => { calls.push('views'); return [{ Id: first, Name: 'Movies', CollectionType: 'movies', Type: 'CollectionFolder' }]; };
  c.latest = async id => { assert.equal(id, first); calls.push('latest'); return last.promise; };
  const action = pull(f);
  const pending = action();
  await tick();
  assert.ok(f.view.busy && f.view.pulling);
  await action();
  assert.deepEqual(calls.sort(), ['latest', 'next', 'resume', 'views']);
  last.resolve([movie(second)]);
  await pending;
  assert.equal(f.view.pulling, false);
  assert.equal(f.view.busy, false);
  assert.ok(f.view.homeSections.some(s => s.items.some(m => m.Id === second)));
});
for (const discover of [false, true]) {
  test('recommendations respect current mode and drop a reply after hide ' + discover, async () => {
    const f = setup('recommend', { discover });
    const d = h.deferred(), calls = [];
    f.client.recommend = () => { calls.push('rewatch'); return d.promise; };
    f.client.discoveryCandidates = () => { calls.push('discover'); return d.promise; };
    const job = pull(f)();
    assert.deepEqual(calls, [discover ? 'discover' : 'rewatch']);
    assert.ok(f.view.pulling);
    f.view.onPageHide();
    assert.equal(f.view.pulling, false);
    d.resolve([movie(first)]);
    await job;
    assert.equal(f.view.items.length, 0);
    assert.equal(f.view.discover, discover);
  });
}
test('a failed recommendation pull releases controls for retry', async () => {
  const f = setup('recommend');
  f.client.recommend = async () => { throw new Error('invalid_item'); };
  await pull(f)();
  assert.ok(f.view.message);
  assert.equal(f.view.pulling, false);
  assert.equal(f.view.busy, false);
  f.roots.length = 0;
  f.view.initialRender();
  f.client.recommend = async () => [movie(second)];
  await pull(f)();
  assert.equal(f.view.items[0].Id, second);
});
test('local actor refresh preserves query and reads the latest catalog without a synchronization', async () => {
  const f = setup('actors', { actorQuery: 'Coral', actorOrder: 'name' });
  app.snapshot = h.snapshot([h.film(first, [{ Id: second, Name: 'Coral', Type: 'Actor' }])]);
  await pull(f)();
  assert.equal(f.view.pulling, false);
  assert.equal(f.view.actorQuery, 'Coral');
  assert.equal(f.view.actorOrder, 'name');
  assert.equal(f.view.profiles[0].person.Id, second);
  assert.equal(h.requests.length, 0);
});
test('favorite refresh preserves the filter and verifies selection against the final result', async () => {
  const f = setup('favorites', { query: 'Red', selection: true, selected: [first, second] });
  const gate = h.deferred();
  const visible = { ...movie(first), Name: 'Red' };
  let reads = 0;
  app.cachedFavorites = () => [visible];
  app.refreshFavorites = async () => { ++reads; return gate.promise; };
  const action = pull(f);
  const job = action();
  await action();
  assert.equal(reads, 1);
  assert.ok(f.view.pulling);
  gate.resolve([visible]);
  await job;
  assert.equal(f.view.query, 'Red');
  assert.equal(f.view.visibleItems[0].Id, first);
  assert.deepEqual(Array.from(f.view.selected), [first]);
  assert.ok(!f.view.pulling && !f.view.busy);
});
test('an older favorite response cannot finish a new visit or clear its loading state', async () => {
  const f = setup('favorites');
  const firstRead = h.deferred(), secondRead = h.deferred();
  let count = 0;
  app.cachedFavorites = () => [];
  app.refreshFavorites = () => (++count === 1 ? firstRead : secondRead).promise;
  const previous = pull(f)();
  f.view.onPageHide();
  f.view.visible = true; f.roots.length = 0; f.view.initialRender();
  const now = pull(f)();
  firstRead.resolve([movie(first)]);
  await previous;
  assert.ok(f.view.pulling && f.view.busy);
  secondRead.resolve([movie(second)]);
  await now;
  assert.equal(f.view.visibleItems[0].Id, second);
  assert.ok(!f.view.pulling && !f.view.busy);
});
for (const screen of ['home', 'favorites']) {
  test(screen + ' uses only local data in manual offline mode', async () => {
    const f = setup(screen);
    app.snapshot = h.snapshot([movie(first)]);
    app.experience.update(state => { state.offline = true; });
    app.cachedFavorites = () => [movie(first)];
    app.refreshFavorites = () => assert.fail('unexpected online favorite read');
    await pull(f)();
    assert.equal(h.requests.length, 0);
    assert.ok(f.view.usingCache);
    if (screen === 'favorites') assert.equal(f.view.visibleItems[0].Id, first);
    else assert.equal(f.view.lastSyncedAt, 1);
    assert.ok(!f.view.busy && !f.view.pulling);
  });
  test(screen + ' does not revive a previous callback on unlock', async () => {
    const f = setup(screen);
    const action = pull(f);
    f.view.load = f.view.refresh = () => assert.fail('incorrect visit after unlock');
    f.view.locked = true;
    if (screen === 'favorites') f.view.lockChanged();
    else f.view.catalogUpdated();
    f.view.locked = false;
    await action();
  });
}
test('pulling home cannot interrupt playback preparation or a new search', async () => {
  const f = setup('home');
  const action = pull(f);
  f.view.load = () => assert.fail('unexpected home read');
  f.view.preparingPlayback = true;
  await action();
  f.view.preparingPlayback = false;
  ++f.view.searchRevision;
  await action();
});
(async () => {
  for (const { name, run } of tests) {
    try { await run(); console.log('PASS', name); }
    catch (error) { console.error('FAIL', name, error); process.exitCode = 1; }
    finally { Object.assign(app, providers); }
  }
  if (!process.exitCode) console.log(tests.length + ' pull refresh regressions passed. SDK trees with fixture data.');
})().catch(e => { console.error(e); process.exitCode = 1; });
