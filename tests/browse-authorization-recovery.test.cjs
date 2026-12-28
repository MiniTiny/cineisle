// Original SDK controls and Index loader -> JellyfinClient -> isolated real account files.
const f = require('./home-contract-fixture.cjs');
const { assert, h, A, response, page, media, client, settle } = f;
const { render, flat, button } = require('./brand-forms.test.cjs');
const { AppLock } = h.load('service/AppLock.ets');
const { LocalStore } = h.load('service/LocalStore.ets');
const { SessionStore } = h.load('service/SessionStore.ets');
const { NetworkPolicy, NetworkOptions } = h.load('utils/NetworkOptions.ts');
const fs = require('node:fs'), path = require('node:path');
const tests = [], test = (name, action) => tests.push({ name, action });
const redraw = ui => { ui.roots.length = 0; ui.view.initialRender(); };
const invoke = node => { assert.ok(node, 'original SDK action exists'); return node.attrs.onClick[0](); };
const files = directory => new Map(fs.readdirSync(directory).filter(n => n.endsWith('.json')).map(n => [n, fs.readFileSync(path.join(directory, n), 'utf8')]));
function browse(mode) {
  const c = client(), routes = []; NetworkPolicy.publish(new NetworkOptions());
  const ui = render('Index', { appService: A, appLock: AppLock, networkOptionsModule: { NetworkPolicy, NetworkOptions }, ready: true, signedIn: true, discoveryVisible: true,
    tab: mode === 'library' ? 2 : 1, mode, parentId: mode === 'library' ? 'movies' : '',
    collectionType: mode === 'library' ? 'movies' : '', librarySort: 'DateCreated', libraryDescending: true,
    searchQuery: mode === 'search' ? 'Northern' : '', searchType: mode === 'search' ? 'Movie' : '',
    sectionTitle: mode === 'library' ? 'Harbor Movies' : '', router: { pushUrl: async route => { routes.push(route); } } });
  ui.view.sessionClient = c; return { c, ui, p: ui.view, routes };
}
function invalidate(r, change) {
  if (change === 'hidden') r.p.onPageHide();
  if (change === 'PIN') r.p.locked = true;
  if (change === 'permit') AppLock.locked = true;
  if (change === 'account') h.activate('other');
  if (change === 'no-client') A.client = undefined;
  if (change === 'tab') r.p.tab = 4;
  if (change === 'mode') r.p.mode = 'favorites';
  if (change === 'parent') r.p.parentId = 'other-parent';
  if (change === 'library-type') r.p.collectionType = 'tvshows';
  if (change === 'query') r.p.searchQuery = 'other-query';
  if (change === 'type') r.p.searchType = 'Series';
  if (change === 'sort') r.p.librarySort = 'ProductionYear';
  if (change === 'direction') r.p.libraryDescending = false;
  if (change === 'new-generation') ++r.p.generation;
}
for (const mode of ['library', 'search']) for (const status of [401, 403]) test(mode + ' initial' + status + ' exposes owned recovery and retains durable account data', async check => {
  const r = browse(mode), local = A.local; await SessionStore.save(r.c.session);
  local.saveHome([{ id: 'resume', kind: 'resume', name: '', libraryId: '', items: [media('saved-private')] }]);
  A.experience.update(s => { s.offline = true; s.searches = ['kept search']; });
  await A.edit(media('kept-favorite'), true, true); A.experience.update(s => { s.offline = false; });
  const saved = files(local.directory), pending = JSON.stringify(A.experience.snapshot().pending);
  let recovered = false; f.provider(() => recovered ? response(page([media('fresh')])) : response({}, status));
  await r.p.load(); redraw(r.ui);
  const initial = { message: r.p.message, error: r.p.browseError, items: r.p.items.length, cached: r.p.usingCache,
    empty: flat(r.ui.roots).some(n => n.type === 'Text' && n.args[0] === 'app.string.no_items'),
    routes: JSON.parse(JSON.stringify(r.routes)), query: Object.fromEntries(f.requests()[0].url.searchParams), types: f.requests()[0].url.searchParams.getAll('includeItemTypes') };
  const retry = button(r.ui, 'retry'), before = f.requests().length;
  recovered = true; invoke(retry); invoke(retry); await settle(); redraw(r.ui);
  const after = f.requests().slice(before), session = await SessionStore.load();
  check(() => {
    assert.equal(initial.message, status === 401 ? 'login_expired' : 'permission_denied'); assert.equal(initial.error, initial.message);
    assert.equal(initial.items, 0); assert.equal(initial.cached, false); assert.equal(initial.empty, false);
    assert.equal(initial.routes.length, status === 401 ? 1 : 0);
    if (status === 401) assert.deepEqual(initial.routes[0], { url: 'pages/Accounts', params: { expectedServerId: 'server', reauthenticateUserId: 'a' } });
    assert.equal(after.length, 1); assert.deepEqual(Object.fromEntries(after[0].url.searchParams), initial.query);
    assert.equal(initial.query.startIndex, '0'); assert.equal(initial.query.limit, '60');
    assert.deepEqual(initial.types, ['Movie']);
    assert.deepEqual(after[0].url.searchParams.getAll('includeItemTypes'), initial.types);
    assert.equal(initial.query.sortBy, mode === 'library' ? 'DateCreated' : 'SortName');
    assert.equal(initial.query.sortOrder, mode === 'library' ? 'Descending' : 'Ascending');
    assert.equal(initial.query.parentId, mode === 'library' ? 'movies' : undefined);
    assert.equal(initial.query.searchTerm, mode === 'search' ? 'Northern' : undefined);
    assert.equal(r.p.browseError, ''); assert.equal(r.p.message, ''); assert.equal(r.p.busy, false);
    assert.deepEqual(Array.from(r.p.items, v => v.Id), ['fresh']); assert.equal(button(r.ui, 'retry'), undefined);
    assert.deepEqual(files(local.directory), saved); assert.ok(new LocalStore(h.context, r.c.session).home().length);
    assert.equal(JSON.stringify(A.experience.snapshot().pending), pending); assert.deepEqual(A.experience.snapshot().searches, ['kept search']);
    assert.equal(session.token, r.c.session.token); assert.equal(session.userId, 'a'); assert.equal((A.downloads ?? []).length, 0);
  }); r.p.onPageHide();
});
for (const mode of ['library', 'search']) for (const change of ['hidden', 'PIN', 'permit', 'account', 'no-client', 'tab', 'mode', 'parent', 'library-type', 'query', 'type', 'sort', 'direction', 'new-generation']) {
  test(mode + ' captured authorization retry is inert after ' + change, async check => {
    const r = browse(mode); f.provider(() => response({}, 403)); await r.p.load(); redraw(r.ui);
    const retry = button(r.ui, 'retry'), before = f.requests().length, directory = A.local.directory, saved = files(directory);
    invalidate(r, change); invoke(retry); await settle(); AppLock.locked = false;
    check(() => { assert.equal(f.requests().length, before); assert.deepEqual(files(directory), saved); }); r.p.onPageHide();
  });
}
for (const mode of ['library', 'search']) for (const change of ['hidden', 'PIN', 'permit', 'account', 'tab', 'query', 'type', 'new-generation']) {
  test(mode + ' late401 cannot open login after ' + change, async check => {
    const r = browse(mode), d = h.deferred(); f.provider(() => d.promise);
    const loading = r.p.load(); await settle(); invalidate(r, change); d.resolve(response({}, 401)); await loading; await settle();
    AppLock.locked = false; check(() => assert.equal(r.routes.length, 0)); r.p.onPageHide();
  });
}
for (const mode of ['library', 'search']) for (const status of [401, 403]) test(mode + ' failed append' + status + ' keeps the list and retries the same offset', async check => {
  const r = browse(mode); let stage = 'first';
  f.provider(() => stage === 'failure' ? response({}, status) : response({ Items: [media(stage === 'first' ? 'first' : 'second')], TotalRecordCount: 2 }));
  await r.p.load(); stage = 'failure'; await r.p.load(true); redraw(r.ui);
  const retained = Array.from(r.p.items, v => v.Id), before = f.requests().length, failedQuery = Object.fromEntries(f.requests().at(-1).url.searchParams);
  stage = 'recovered'; invoke(button(r.ui, 'load_more')); await settle();
  check(() => {
    assert.deepEqual(retained, ['first']); assert.equal(r.p.browseError, ''); assert.equal(r.routes.length, 0);
    assert.equal(f.requests().length, before + 1); assert.equal(failedQuery.startIndex, '1');
    assert.deepEqual(Object.fromEntries(f.requests().at(-1).url.searchParams), failedQuery);
    assert.deepEqual(Array.from(r.p.items, v => v.Id), ['first', 'second']);
  }); r.p.onPageHide();
});
for (const mode of ['library', 'search']) for (const autoCache of [true, false]) test(mode + ' connection failure preserves auto-cache=' + autoCache, async check => {
  const r = browse(mode), options = new NetworkOptions(); options.autoCache = autoCache; NetworkPolicy.publish(options);
  A.snapshot = h.snapshot([media('cached')], [h.library('movies')], [{ libraryId: 'movies', itemIds: ['cached'] }]);
  f.provider(() => response({}, 503)); await r.p.load(); redraw(r.ui);
  const retry = button(r.ui, 'retry');
  const details = button(r.ui, 'error_details');
  assert.equal(r.p.browseError, ''); assert.equal(r.routes.length, 0); assert.equal(r.p.usingCache, autoCache);
  if (!autoCache) {
    f.provider(() => response(page([media('recovered')])));
    invoke(retry); invoke(retry); await settle(); redraw(r.ui);
  }
  check(() => {
    assert.equal(Boolean(retry), !autoCache);
    assert.equal(Boolean(details), !autoCache);
    assert.equal(f.requests().length, autoCache ? 1 : 2);
    if (!autoCache) {
      assert.deepEqual([...f.requests()[1].url.searchParams], [...f.requests()[0].url.searchParams]);
      assert.deepEqual(Array.from(r.p.items, v => v.Id), ['recovered']);
      assert.equal(button(r.ui, 'error_details'), undefined);
    }
  });
  r.p.onPageHide(); NetworkPolicy.publish(new NetworkOptions());
});
for (const mode of ['library', 'search']) test(mode + ' successful empty result keeps the original empty state', async check => {
  const r = browse(mode); f.provider(() => response(page([]))); await r.p.load(); redraw(r.ui);
  check(() => { assert.equal(r.p.browseError, ''); assert.equal(r.p.message, ''); assert.equal(r.routes.length, 0);
    assert.ok(flat(r.ui.roots).some(n => n.type === 'Text' && n.args[0] === 'app.string.no_items')); assert.equal(button(r.ui, 'retry'), undefined); }); r.p.onPageHide();
});
for (const mode of ['', 'favorites', 'offline-library']) test('root views recover401 while legacy favorites mode remains scoped: ' + mode, async check => {
  const r = browse('library'); r.p.mode = mode; r.p.parentId = ''; f.provider(() => response({}, 401)); await r.p.load();
  check(() => { const root = mode !== 'favorites'; assert.equal(r.p.browseError, root ? 'login_expired' : ''); assert.equal(r.routes.length, root ? 1 : 0); }); r.p.onPageHide();
});
if (require.main === module) f.run(tests).catch(error => { console.error(error); process.exitCode = 1; });
module.exports = tests;
