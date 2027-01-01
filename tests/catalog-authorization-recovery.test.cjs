// Original SDK controls -> original REST/pagination -> isolated real account files.
const f = require('./home-contract-fixture.cjs');
const { assert, h, A, response, page, client, settle } = f;
const { render, flat, button } = require('./brand-forms.test.cjs');
const { AppLock } = h.load('service/AppLock.ets');
const { SessionStore } = h.load('service/SessionStore.ets');
const { NetworkPolicy, NetworkOptions } = h.load('utils/NetworkOptions.ts');
const fs = require('node:fs'), path = require('node:path');
const tests = [], test = (name, action) => tests.push({ name, action });
const person = { Id: 'person-1', Name: 'Private actor', Type: 'Actor' };
const work = (id = 'work-1') => ({ ...f.media(id), Name: 'Private work', Genres: ['Drama'], People: [person], UserData: { IsFavorite: true, Played: false } });
const library = () => ({ ...h.library('movies'), Name: 'Private library', CollectionType: 'movies' });
const plain = value => JSON.parse(JSON.stringify(value));
const redraw = r => { r.ui.events.length = 0; r.ui.roots.length = 0; r.p.initialRender(); };
const invoke = node => { assert.ok(node, 'original SDK action exists'); return node.attrs.onClick[0](); };
const files = directory => new Map(fs.readdirSync(directory).filter(n => n.endsWith('.json')).map(n => [n, fs.readFileSync(path.join(directory, n), 'utf8')]));
const query = request => [request.url.pathname, Array.from(request.url.searchParams.entries())];
const actor = r => r.kind.startsWith('actor');
function setup(kind, options = {}) {
  const c = client(), routes = []; NetworkPolicy.publish(new NetworkOptions());
  A.snapshot = h.snapshot(options.cached ? [work()] : [], [library()], [{ libraryId: 'movies', itemIds: options.cached ? ['work-1'] : [] }]);
  // Recovery reloads account files after an intent acknowledgement; seed a real persisted cache.
  A.local.saveSnapshot(A.snapshot);
  assert.deepEqual(plain(A.local.snapshot()), plain(A.snapshot), 'authorization fixture starts from a readable account cache');
  const name = kind === 'library' ? 'Index' : kind === 'favorites' ? 'Favorites' : 'Actor';
  const ui = render(name, { appService: A, appLock: AppLock, networkOptionsModule: { NetworkPolicy, NetworkOptions }, ready: true, signedIn: true,
    discoveryVisible: true, tab: 2, mode: '', person: { Id: person.Id, Name: person.Name },
    router: { pushUrl: options.push || (async route => { routes.push(route); }) } });
  const p = ui.view; if (kind === 'library') p.sessionClient = c;
  return { kind, c, routes, ui, p, load: () => kind === 'library' ? p.load() : p.refresh() };
}
function success(r, url, values = [work()]) {
  if (r.kind === 'library') return response(page([library()]));
  if (actor(r) && url.pathname.endsWith('/person-1')) return response({ Id: person.Id, Name: person.Name, Type: 'Person', Overview: 'Private biography' });
  return response(page(values));
}
function origin(r, url) {
  return !actor(r) || (r.kind === 'actor-credits' ? url.pathname.endsWith('/Items') : url.pathname.endsWith('/person-1'));
}
function invalidate(r, change) {
  if (change === 'hidden') r.p.onPageHide();
  if (change === 'PIN') r.p.locked = true;
  if (change === 'permit') AppLock.locked = true;
  if (change === 'account') h.activate('other');
  if (change === 'no-client') A.client = undefined;
  if (change === 'new-generation') r.p[r.kind === 'library' ? 'generation' : 'revision']++;
  if (change === 'tab') r.p.tab = 4;
  if (change === 'mode') r.p.mode = 'favorites';
  if (change === 'parent') r.p.parentId = 'other';
  if (change === 'person') r.p.personId = 'other';
  if (change === 'query') r.p.searchQuery = 'other';
  if (change === 'type') r.p.searchType = 'Series';
  if (change === 'sort') r.p.librarySort = 'ProductionYear';
  if (change === 'direction') r.p.libraryDescending = true;
  if (change === 'search-expanded') r.p.searchExpanded = true;
  if (change === 'person-id') r.p.person = { Id: 'different-person', Name: 'Other' };
}
function hidden(r) {
  const texts = flat(r.ui.roots).filter(n => n.type === 'Text').map(n => n.args[0]);
  assert.ok(!texts.some(t => ['Private biography', 'Private library', 'app.string.no_items', 'app.string.no_favorites', 'app.string.no_matches'].includes(t)));
  assert.ok(!r.ui.events.some(e => e[0] === 'card'));
  for (const name of ['follow', 'unfollow', 'select_items', 'clear_filters', 'batch_unfavorite', 'undo']) assert.equal(button(r.ui, name), undefined);
}
async function deny(r, status = 403) {
  f.provider((_phase, url) => origin(r, url) ? response({}, status) : success(r, url));
  await r.load(); await settle(); redraw(r);
}
for (const kind of ['library', 'actor-biography', 'actor-credits', 'favorites']) for (const status of [401, 403]) for (const loaded of [false, true]) {
  test(kind + status + ' whole error and exact-target retry after loaded=' + loaded, async check => {
    const r = setup(kind, { cached: kind === 'actor-biography' });
    if (kind === 'favorites') { r.p.category = 'Movie'; r.p.genre = 'Drama'; r.p.query = 'Private'; r.p.unwatched = true; r.p.order = 'nameDesc'; }
    if (loaded) { f.provider((_phase, url) => success(r, url)); await r.load(); }
    await SessionStore.save(r.c.session); A.local.saveHome([{ id: 'resume', kind: 'resume', name: '', libraryId: '', items: [work('kept-home')] }]);
    A.experience.update(s => { s.offline = true; s.searches = ['kept']; }); await A.edit({ ...work('kept-intent'), People: [] }, true, true); A.experience.update(s => { s.offline = false; });
    const saved = files(A.local.directory), pending = JSON.stringify(A.experience.snapshot().pending);
    const filter = kind === 'favorites' ? plain([r.p.category, r.p.genre, r.p.query, r.p.unwatched, r.p.order]) : undefined;
    let failedRequest; f.provider((_phase, url) => { if (origin(r, url)) { failedRequest = [url.pathname, Array.from(url.searchParams.entries())]; return response({}, status); } return success(r, url); });
    await r.load(); redraw(r); const retry = button(r.ui, 'retry'), initialRoutes = plain(r.routes), initialMessage = r.p.message; hidden(r);
    assert.deepEqual(files(A.local.directory), saved); const before = f.requests().length;
    f.provider((_phase, url) => success(r, url)); invoke(retry); invoke(retry); await settle(); redraw(r);
    const requests = f.requests().slice(before), session = await SessionStore.load();
    check(() => {
      assert.equal(initialMessage, status === 401 ? 'login_expired' : 'permission_denied'); assert.equal(initialRoutes.length, status === 401 ? 1 : 0);
      if (status === 401) assert.deepEqual(initialRoutes[0], { url: 'pages/Accounts', params: { expectedServerId: 'server', reauthenticateUserId: 'a' } });
      assert.equal(requests.filter(q => origin(r, q.url)).length, 1); assert.deepEqual(query(requests.find(q => origin(r, q.url))), failedRequest);
      if (kind === 'actor-biography') assert.equal(requests.length, 1, 'cached credits remain local');
      assert.ok(requests.every(q => q.options.method === 'GET')); assert.equal(r.p.message, ''); assert.equal(button(r.ui, 'retry'), undefined);
      if (kind === 'library') assert.deepEqual(Array.from(r.p.libraries, x => x.Id), ['movies']);
      if (actor(r)) { assert.equal(r.p.overview, 'Private biography'); assert.deepEqual(Array.from(r.p.works, x => x.Id), ['work-1']); }
      if (kind === 'favorites') { assert.deepEqual(plain([r.p.category, r.p.genre, r.p.query, r.p.unwatched, r.p.order]), filter); assert.ok(r.p.visibleItems.some(x => x.Id === 'work-1')); }
      assert.equal(JSON.stringify(A.experience.snapshot().pending), pending); assert.deepEqual(A.experience.snapshot().searches, ['kept']); assert.equal(session.token, r.c.session.token);
    }); r.p.onPageHide();
  });
}
for (const kind of ['library', 'actor-biography', 'favorites']) for (const change of ['hidden', 'PIN', 'permit', 'account', 'no-client', 'new-generation']) {
  test(kind + ' captured authorization retry refuses ' + change, async check => {
    const r = setup(kind); await deny(r); const retry = button(r.ui, 'retry'), header = kind === 'favorites' ? button(r.ui, 'refresh') : undefined, before = f.requests().length, directory = A.local.directory, saved = files(directory);
    invalidate(r, change); invoke(retry); if (header) invoke(header); await settle(); AppLock.locked = false;
    check(() => { assert.equal(f.requests().length, before); assert.deepEqual(files(directory), saved); }); r.p.onPageHide();
  });
}
for (const change of ['tab', 'mode', 'parent', 'person', 'query', 'type', 'sort', 'direction', 'search-expanded']) test('root library captured retry refuses changed context ' + change, async check => {
  const r = setup('library'); await deny(r); const retry = button(r.ui, 'retry'), before = f.requests().length;
  invalidate(r, change); invoke(retry); await settle(); check(() => assert.equal(f.requests().length, before)); r.p.onPageHide();
});
for (const status of [403, 404]) for (const change of ['query', 'type']) {
  test('root library renews its recovery action after ' + change + ' for ' + status, async check => {
    const r = setup('library');
    await deny(r, status);
    const stale = button(r.ui, 'retry'), before = f.requests().length;
    invalidate(r, change);
    redraw(r);
    const current = button(r.ui, 'retry');
    f.provider((_phase, url) => success(r, url));
    invoke(stale); await settle();
    const afterStale = f.requests().length;
    invoke(current); await settle();
    const ids = Array.from(r.p.libraries, x => x.Id);
    check(() => {
      assert.equal(afterStale, before);
      assert.equal(f.requests().length, before + 1);
      assert.deepEqual(query(f.requests()[before]), query(f.requests()[0]));
      assert.deepEqual(ids, ['movies']);
    });
    r.p.onPageHide();
  });
}
test('actor captured recovery cannot request another person ID', async check => {
  const r = setup('actor-biography'); await deny(r); const retry = button(r.ui, 'retry'), before = f.requests().length; invalidate(r, 'person-id'); invoke(retry); await settle();
  check(() => assert.equal(f.requests().length, before)); r.p.onPageHide();
});
for (const kind of ['library', 'actor-biography', 'favorites']) for (const change of ['hidden', 'PIN', 'permit', 'account', 'no-client', 'new-generation']) {
  test(kind + ' late401 cannot open login after ' + change, async check => {
    const r = setup(kind), d = h.deferred(); f.provider((_phase, url) => origin(r, url) ? d.promise : success(r, url));
    const loading = r.load(); await settle(); invalidate(r, change); d.resolve(response({}, 401)); await loading; await settle(); AppLock.locked = false;
    check(() => assert.equal(r.routes.length, 0)); r.p.onPageHide();
  });
}
for (const change of ['tab', 'parent', 'person']) test('root library late401 cannot cross ' + change + ' context', async check => {
  const r = setup('library'), d = h.deferred(); f.provider(() => d.promise); const loading = r.load(); await settle(); invalidate(r, change); d.resolve(response({}, 401)); await loading;
  check(() => assert.equal(r.routes.length, 0)); r.p.onPageHide();
});
for (const failing of ['biography', 'credits']) for (const status of [401, 403]) test('actor ' + failing + status + ' invalidates late parallel success and acknowledgement', async check => {
  const r = setup('actor-' + failing), bio = h.deferred(), credits = h.deferred(); A.experience.update(s => { s.follows = [{ id: person.Id, acknowledged: [] }]; });
  const before = files(A.local.directory); f.provider((_phase, url) => url.pathname.endsWith('/person-1') ? bio.promise : credits.promise);
  const loading = r.load(); await settle(); (failing === 'biography' ? bio : credits).resolve(response({}, status)); await settle(); redraw(r); hidden(r);
  (failing === 'biography' ? credits : bio).resolve(failing === 'biography' ? response(page([work()])) : response({ Id: person.Id, Name: person.Name, Type: 'Person', Overview: 'Late biography' })); await loading; redraw(r);
  check(() => { hidden(r); assert.equal(r.p.works.length, 0); assert.equal(r.p.overview, ''); assert.equal(r.p.profile, undefined);
    assert.equal(r.routes.length, status === 401 ? 1 : 0); assert.deepEqual(files(A.local.directory), before); }); r.p.onPageHide();
});
for (const first of ['biography', 'credits']) test('actor parallel401/403 first terminal error owns recovery: ' + first, async check => {
  const r = setup('actor-biography'), bio = h.deferred(), credits = h.deferred(); f.provider((_phase, url) => url.pathname.endsWith('/person-1') ? bio.promise : credits.promise);
  const loading = r.load(); await settle(); (first === 'biography' ? bio : credits).resolve(response({}, first === 'biography' ? 401 : 403)); await settle();
  (first === 'biography' ? credits : bio).resolve(response({}, first === 'biography' ? 403 : 401)); await loading;
  check(() => { assert.equal(r.p.message, first === 'biography' ? 'login_expired' : 'permission_denied'); assert.equal(r.routes.length, first === 'biography' ? 1 : 0); }); r.p.onPageHide();
});
for (const last of ['biography', 'credits']) test('actor authorization retry waits for successful ' + last + ' before revealing content', async check => {
  const r = setup('actor-biography'); await deny(r); const bio = h.deferred(), credits = h.deferred();
  f.provider((_phase, url) => url.pathname.endsWith('/person-1') ? bio.promise : credits.promise); const before = f.requests().length, retry = button(r.ui, 'retry'); invoke(retry); invoke(retry); await settle();
  const bioResult = response({ Id: person.Id, Name: person.Name, Type: 'Person', Overview: 'Private biography' }), creditResult = response(page([work()]));
  (last === 'biography' ? credits : bio).resolve(last === 'biography' ? creditResult : bioResult); await settle(); redraw(r); hidden(r);
  (last === 'biography' ? bio : credits).resolve(last === 'biography' ? bioResult : creditResult); await settle(); redraw(r);
  check(() => { assert.equal(f.requests().length, before + 2); assert.equal(r.p.authorizationFailed, false); assert.ok(button(r.ui, 'follow')); assert.equal(r.p.works.length, 1); }); r.p.onPageHide();
});
for (const status of [401, 403]) test('favorites later-page' + status + ' discards private partial results and retries full original pages', async check => {
  const r = setup('favorites'); let recovering = false;
  f.provider((_phase, url) => { const start = url.searchParams.get('startIndex'); return start === '0' ? response({ Items: [work()], TotalRecordCount: 2 }) : recovering ? response({ Items: [work('work-2')], TotalRecordCount: 2 }) : response({}, status); });
  const beforeFiles = files(A.local.directory); await r.load(); redraw(r); hidden(r); assert.deepEqual(files(A.local.directory), beforeFiles);
  const before = f.requests().length; recovering = true; invoke(button(r.ui, 'retry')); await settle();
  check(() => { assert.deepEqual(f.requests().slice(before).map(q => q.url.searchParams.get('startIndex')), ['0', '1']); assert.ok(f.requests().slice(before).every(q => q.url.searchParams.get('limit') === '200')); assert.deepEqual(Array.from(r.p.all, x => x.Id), ['work-1', 'work-2']); }); r.p.onPageHide();
});
test('favorites retry cannot reveal a successful first page while the second is pending', async check => {
  const r = setup('favorites'); await deny(r); const last = h.deferred(); f.provider((_phase, url) => url.searchParams.get('startIndex') === '0' ? response({ Items: [work()], TotalRecordCount: 2 }) : last.promise);
  invoke(button(r.ui, 'retry')); await settle(); redraw(r); hidden(r); const allDuring = r.p.all.length; last.resolve(response({ Items: [work('work-2')], TotalRecordCount: 2 })); await settle();
  check(() => { assert.equal(allDuring, 0); assert.equal(r.p.authorizationFailed, false); assert.equal(r.p.all.length, 2); }); r.p.onPageHide();
});
for (const kind of ['library', 'actor-biography', 'favorites']) for (const autoCache of [true, false]) test(kind + ' ordinary503 preserves cache preference=' + autoCache, async check => {
  const r = setup(kind, { cached: true }), options = new NetworkOptions(); options.autoCache = autoCache; NetworkPolicy.publish(options); f.provider(() => response({}, 503)); await r.load(); redraw(r);
  check(() => { assert.equal(r.routes.length, 0); assert.ok(!r.p.authorizationFailed); if (kind === 'library') { assert.equal(r.p.usingCache, autoCache); assert.equal(r.p.browseError, ''); }
    if (actor(r)) assert.equal(r.p.works.length, autoCache ? 1 : 0); if (kind === 'favorites') assert.equal(r.p.all.length, autoCache ? 1 : 0); }); r.p.onPageHide(); NetworkPolicy.publish(new NetworkOptions());
});
for (const kind of ['actor-biography', 'favorites']) test(kind + ' recovery503 keeps private content hidden and original retry available', async check => {
  const r = setup(kind, { cached: true }); await deny(r); f.provider(() => response({}, 503)); invoke(button(r.ui, 'retry')); await settle(); redraw(r);
  check(() => { hidden(r); assert.ok(button(r.ui, 'retry')); assert.equal(r.p.authorizationFailed, true); assert.equal(r.routes.length, 0); }); r.p.onPageHide();
});
for (const kind of ['library', 'actor-biography', 'favorites']) test(kind + ' explicit manual offline recovery keeps original local read policy', async check => {
  const r = setup(kind, { cached: true }); await deny(r); const before = f.requests().length; A.experience.update(s => { s.offline = true; }); invoke(button(r.ui, 'retry')); await settle(); redraw(r);
  check(() => { assert.equal(f.requests().length, before); assert.equal(button(r.ui, 'retry'), undefined); if (actor(r)) assert.equal(r.p.works.length, 1); if (kind === 'favorites') assert.equal(r.p.all.length, 1); if (kind === 'library') assert.equal(r.p.usingCache, true); }); r.p.onPageHide();
});
for (const kind of ['library', 'actor-biography', 'favorites']) test(kind + ' successful empty data preserves legitimate empty state', async check => {
  const r = setup(kind); f.provider((_phase, url) => actor(r) && url.pathname.endsWith('/person-1') ? response({ Id: person.Id, Name: person.Name, Type: 'Person' }) : response(page([]))); await r.load(); redraw(r);
  check(() => { assert.equal(r.routes.length, 0); assert.equal(button(r.ui, 'retry'), undefined); assert.equal(r.p.message, ''); assert.ok(flat(r.ui.roots).some(n => n.type === 'Text' && ['app.string.no_items', 'app.string.no_favorites'].includes(n.args[0]))); }); r.p.onPageHide();
});
for (const kind of ['library', 'actor-biography', 'favorites']) for (const leave of [false, true]) test(kind + ' rejected login navigation feedback remains owned after hide=' + leave, async check => {
  const route = h.deferred(), r = setup(kind, { push: () => route.promise }); await deny(r, 401); if (leave) r.p.onPageHide(); const before = r.p.message; route.reject(Error('navigation_failed')); await settle();
  check(() => assert.equal(r.p.message, leave ? before : 'navigation_failed')); r.p.onPageHide();
});
for (const mode of ['', 'offline-library']) test('root view mode retains original target recovery: ' + mode, async check => {
  const r = setup('library'); r.p.mode = mode; await deny(r, 401); const before = f.requests().length; f.provider((_phase, url) => success(r, url)); invoke(button(r.ui, 'retry')); await settle();
  check(() => { assert.equal(r.routes.length, 1); assert.equal(f.requests().length, before + 1); assert.equal(r.p.mode, ''); assert.deepEqual(Array.from(r.p.libraries, x => x.Id), ['movies']); }); r.p.onPageHide();
});
for (const status of [401, 403]) test('actor old follow and work controls cannot act after authorization' + status, async check => {
  const r = setup('actor-biography'); f.provider((_phase, url) => success(r, url)); await r.load(); redraw(r);
  const follow = button(r.ui, 'follow'), card = r.ui.childViews.findLast(v => v.props?.item?.Id === 'work-1'); assert.ok(card);
  const saved = files(A.local.directory); await deny(r, status); const before = f.requests().length, routes = r.routes.length;
  invoke(follow); await card.props.onSelect(work()); await settle();
  check(() => { assert.equal(f.requests().length, before); assert.equal(r.routes.length, routes); assert.deepEqual(files(A.local.directory), saved); assert.deepEqual(A.experience.snapshot().follows, []); }); r.p.onPageHide();
});
for (const status of [401, 403]) test('favorites old filters, selection, removal and undo cannot act after authorization' + status, async check => {
  const r = setup('favorites'); f.provider((_phase, url) => success(r, url)); await r.load();
  r.p.query = 'Private'; r.p.filter();
  r.p.selection = true; r.p.selected = ['work-1']; r.p.undoItems = [work('removed')]; redraw(r);
  const controls = ['select_all', 'batch_unfavorite', 'undo', 'clear_filters'].map(label => button(r.ui, label));
  const search = flat(r.ui.roots).find(n => n.type === 'TextInput'), toggles = flat(r.ui.roots).filter(n => n.type === 'Checkbox');
  const saved = files(A.local.directory), filters = plain([r.p.category, r.p.genre, r.p.query, r.p.unwatched, r.p.order]); await deny(r, status); const before = f.requests().length;
  for (const node of controls) invoke(node); search.attrs.onChange[0]('late search'); for (const node of toggles) node.attrs.onChange[0](true); await settle();
  check(() => { assert.equal(f.requests().length, before); assert.deepEqual(files(A.local.directory), saved); assert.equal(r.p.selection, false); assert.deepEqual(Array.from(r.p.selected), []);
    assert.deepEqual(plain([r.p.category, r.p.genre, r.p.query, r.p.unwatched, r.p.order]), filters); assert.deepEqual(Array.from(r.p.undoItems, x => x.Id), ['removed']); assert.ok(!r.ui.events.some(e => e[0] === 'dialog' || e[0] === 'customDialog')); }); r.p.onPageHide();
});
if (require.main === module) f.run(tests).catch(error => { console.error(error); process.exitCode = 1; });
module.exports = tests;
