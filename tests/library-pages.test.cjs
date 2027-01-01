// Real Index lifecycle, Jellyfin query mapping and account files, with controlled responses.
const assert = require('node:assert/strict');
const h = require('./feature-regression.test.cjs');
const { AppService: A } = h.load('service/AppService.ets');
const tests = [], test = (name, fn) => tests.push([name, fn]);
async function switchAway(fromHome = false, type = 'Movie') {
  const f = await pagedGrid('10.10.0', type, 78, -31);
  f.p.sectionTitle = 'Coast';
  f.p.libraryFromHome = fromHome;
  const tap = label => {
    f.redraw();
    button(f.ui, label).attrs.onClick[0]();
  };
  tap('tab_actors');
  assert.equal(f.p.tab, 3);
  return { ...f, tap, resume: () => tap(fromHome ? 'tab_home' : 'tab_more') };
}

for (const home of [true, false]) for (const type of ['Movie', 'Series', 'BoxSet']) {
  test('library tab rechecks the visible page for ' + type + ' via ' + (home ? 'Home' : 'More'), async () => {
    const f = await switchAway(home, type);
    const updated = slice(60, 60, type);
    updated[12].Name = 'Refreshed';
    h.queue.push(h.response(records(updated, 140)), h.response(records(slice(120, 20, type), 140)));
    f.resume(); await settlePage();
    assert.equal(f.p.parentId, 'lib');
    assert.equal(f.p.sectionTitle, 'Coast');
    assert.equal(f.p.libraryFromHome, home);
    assert.equal(A.experience.snapshot().tab, home ? 1 : 4);
    assert.deepEqual(offsets(), [0, 60, 60]);
    assert.equal(h.requests[1].url, h.requests[2].url);
    assert.equal(f.p.items[72].Name, 'Refreshed');
    f.oldStart(); f.previous(0, 2); f.layout(); f.layout();
    assert.equal(f.jumps.length, 1);
    assert.deepEqual(f.jumps[0].slice(0, 3), [73, false, 'start']);
    assert.equal(f.jumps[0][3].extraOffset.value, 31);
    f.redraw(); f.scroll()(114, 120); await settlePage();
    assert.deepEqual(offsets(), [0, 60, 60, 120]);
    assert.equal(f.p.items.length, 140);
    f.p.aboutToDisappear();
  });
}

test('home and directory can suspend different libraries and Back pops the correct one', async () => {
  const f = await switchAway(true);
  f.tap('tab_more');
  assert.equal(f.p.tab, 4);
  f.c.rootLibraries = async () => [{ ...library('tvshows'), Id: 'other', Name: 'Second' }];
  f.tap('tab_library'); await settlePage();
  h.queue.push(h.response(records(slice(0, 8, 'Series'))));
  f.p.libraryAction('other')(); await settlePage();
  assert.equal(f.p.parentId, 'other');
  h.queue.push(h.response(records(slice(60, 60), 140)));
  f.resume(); await settlePage(); f.layout();
  assert.equal(f.p.parentId, 'lib');
  assert.equal(f.jumps[0][0], 73);
  h.queue.push(h.response(records(slice(0, 8, 'Series'))));
  f.tap('tab_more'); await settlePage();
  assert.equal(f.p.parentId, 'other'); assert.equal(f.p.collectionType, 'tvshows');
  assert.equal(f.p.onBackPress(), true); await settlePage();
  assert.equal(f.p.tab, 2); assert.equal(f.p.mode, ''); assert.equal(f.p.directoryTarget, 'other');
  assert.equal(f.p.onBackPress(), true);
  f.tap('tab_actors'); f.tap('tab_more');
  assert.equal(f.p.tab, 4);
  f.p.aboutToDisappear();
});

for (const loss of ['token', 'store', 'lock', 'dispose', 'account']) {
  test('parked library does not reopen after ' + loss, async () => {
    const f = await switchAway();
    if (loss === 'token') f.c.session.token = 'rotated';
    if (loss === 'store') A.experience = Object.create(A.experience);
    if (loss === 'lock') { f.p.locked = true; f.p.catalogUpdated(); f.p.locked = false; }
    if (loss === 'dispose') f.p.aboutToDisappear();
    if (loss === 'account') { h.activate('other'); f.p.resetAccountState(); }
    f.resume(); await settlePage(); f.layout();
    assert.equal(f.p.tab, 4);
    assert.equal(f.p.parentId, '');
    assert.deepEqual(offsets(), [0, 60]); assert.deepEqual(f.jumps, []);
    f.p.aboutToDisappear();
  });
}
for (const reason of ['sort', 'changed page', 'delete', 'forbidden']) {
  test('library tab does not replay an invalid prefix after ' + reason, async () => {
    const f = await switchAway();
    const removed = { ...row('work-4'), CanDelete: true };
    if (reason === 'sort') f.p.libraryDescending = false;
    if (reason === 'changed page') h.queue.push(h.response(records([row('different')], 61)));
    if (reason === 'delete') {
      f.c.detail = async () => removed; f.c.removeItem = async () => {};
      await A.deleteMedia(removed);
    }
    if (reason === 'forbidden') h.queue.push({ responseCode: 403, result: '' });
    else h.queue.push(h.response(records(reason === 'delete' ? [removed, row('fresh')] : [row('fresh')])));
    f.resume(); await settlePage(); f.layout();
    assert.equal(f.p.mode, 'library');
    assert.deepEqual(offsets(), reason === 'changed page' ? [0, 60, 60, 0] : [0, 60, reason === 'forbidden' ? 60 : 0]);
    if (reason === 'forbidden') { assert.ok(f.p.browseError); assert.equal(f.p.usingCache, false); }
    assert.deepEqual(ids(f.p), reason === 'forbidden' ? [] : ['fresh']);
    assert.deepEqual(f.jumps, []);
    f.p.aboutToDisappear();
  });
}
for (const phase of ['read', 'layout']) {
  test('rapid library tab departure during ' + phase + ' retains only the original return', async () => {
    const f = await switchAway(), gate = h.deferred();
    const page = h.response(records(slice(60, 60), 140));
    h.queue.push(phase === 'read' ? gate.promise : page, page);
    f.resume(); await settlePage();
    f.tap('tab_actors');
    f.resume(); await settlePage();
    gate.resolve(h.response(records([row('late')]))); await settlePage();
    f.layout();
    assert.deepEqual(offsets(), [0, 60, 60, 60]);
    assert.equal(f.p.items.length, 120);
    assert.deepEqual(f.jumps.map(j => j[0]), [73]);
    f.p.aboutToDisappear();
  });
}
test('scrolling before the library tab finishes suppresses the jump', async () => {
  const f = await switchAway(), gate = h.deferred();
  h.queue.push(gate.promise);
  f.resume(); await settlePage(); f.redraw(); f.start()();
  gate.resolve(h.response(records(slice(60, 60), 140))); await settlePage(); f.layout();
  assert.equal(f.p.items.length, 120); assert.deepEqual(f.jumps, []);
  f.p.aboutToDisappear();
});
test('offline library tab finds the same visible work after the catalog changes order', async () => {
  const f = await cachedVisit('offline', 'Movie', 18, false, true);
  f.p.switchTab(3);
  f.catalog(['new', alias, 'tail'], 'Reordered');
  f.p.switchTab(4); await settlePage(); f.layout();
  assert.equal(f.p.parentId, 'lib'); assert.equal(f.p.usingCache, true);
  assert.deepEqual(f.jumps.map(j => j[0]), [3]);
  assert.equal(h.requests.length, 0);
  f.p.aboutToDisappear();
});

for (const type of ['Movie', 'Series', 'BoxSet']) test('library search revalidates the visible page and keeps sort and position for ' + type, async () => {
  const f = await leaveLibrary('10.10.0', type, 78, -26, true);
  h.queue.push(h.response(records(slice(60, 60, type), 140)));
  f.p.onPageShow(); await settlePage(); f.redraw(); f.layout(); f.layout();
  assert.deepEqual(offsets(), [0, 60, 60]);
  assert.equal(h.requests[1].url, h.requests[2].url);
  assert.equal(f.p.mode, 'library'); assert.equal(f.p.parentId, 'lib');
  assert.equal(f.p.librarySort, 'DateCreated'); assert.equal(f.p.libraryDescending, true);
  assert.equal(f.p.items.length, 120); assert.deepEqual(f.rects, [73]);
  assert.equal(f.jumps.length, 1); assert.deepEqual(f.jumps[0].slice(0, 3), [73, false, 'start']);
  assert.equal(f.jumps[0][3].extraOffset.value, 26);
  await f.old(); assert.equal(f.routes.length, 1);
  f.p.onPageHide();
});
for (const source of ['offline', 'legacy', 'fallback']) test('library search returns to the visible cached work after reorder: ' + source, async () => {
  const f = await cachedVisit(source, 'Movie', 18, true);
  f.catalog(['new', alias, 'tail'], 'Reordered');
  if (source === 'fallback') h.queue.push({ responseCode: 503, result: '' });
  await f.back(); f.layout();
  assert.deepEqual(f.rects, [20]);
  assert.deepEqual(f.jumps[0].slice(0, 3), [3, false, 'start']);
  assert.equal(f.jumps[0][3].extraOffset.value, -63);
  assert.deepEqual(ids(f.p), ['new', alias, 'tail']);
  f.p.onPageHide();
});
test('library search suppresses duplicate pushes, clears failed return state and permits retry', async () => {
  const gate = h.deferred(), routes = [];
  const { p, ui, scroll } = onlineGrid(h.activate(), { items: slice(0, 10), total: 10,
    router: { pushUrl(route) { routes.push(route); return routes.length === 1 ? gate.promise : Promise.resolve(); } } });
  scroll()(3, 6);
  const open = button(ui, 'search_hint').attrs.onClick[0];
  const first = open(); open(); assert.equal(routes.length, 1);
  gate.reject(Error('route unavailable')); await first;
  assert.equal(p.browseReturn, undefined); assert.ok(p.message);
  await open(); assert.equal(routes.length, 2);
  assert.equal(p.searchExpanded, false); assert.equal(p.parentId, 'lib');
  p.onPageHide();
});
for (const loss of ['hidden', 'locked', 'client', 'library', 'sort', 'visit']) test('library search rejects stale header after ' + loss, async () => {
  let pushes = 0;
  const { p, ui } = onlineGrid(h.activate(), { router: { pushUrl: async () => { ++pushes; } } });
  const open = button(ui, 'search_hint').attrs.onClick[0];
  if (loss === 'hidden') p.onPageHide();
  if (loss === 'locked') p.locked = true;
  if (loss === 'client') h.activate('other');
  if (loss === 'library') p.parentId = 'changed';
  if (loss === 'sort') p.libraryDescending = false;
  if (loss === 'visit') ++p.browseVisit;
  await open(); assert.equal(pushes, 0); assert.equal(p.searchExpanded, false);
});
const movieId = '1a0759abbc3d4aa88113ceee812b5571';
const alias = '1A0759AB-BC3D-4AA8-8113-CEEE812B5571';
const row = (id, type = 'Movie') => ({ ...h.film(id), Type: type });
const records = (items, total = items.length) => ({ Items: items, TotalRecordCount: total });
const ids = p => Array.from(p.items, item => item.Id);
const tick = () => new Promise(setImmediate);
const query = params => Object.fromEntries(params.map(({ key, value }) => [key, value]));
const library = type => ({ ...h.library('lib'), CollectionType: type });
const view = (type = 'movies') => h.page({ tab: 2, mode: 'library', parentId: 'lib', collectionType: type,
  locked: false, librarySort: 'DateCreated', libraryDescending: true });

const searchPage = (term = 'River', type = '') => h.page({ tab: 1, mode: 'search', searchOnly: true,
  searchQuery: term, search: 'unsent', searchType: type, locked: false });

for (const mode of ['search', 'library']) test(mode + ' projects the latest account state on both pages after a slow append', async () => {
  const client = h.activate(), gate = h.deferred(), starts = [];
  const first = { ...row(movieId), Name: 'River One', UserData: { PlaybackPositionTicks: 40000000, Played: false } };
  const second = { ...row('second'), Name: 'River Two', UserData: { IsFavorite: false } };
  const original = JSON.stringify([first, second]);
  client.items = async params => {
    starts.push(query(params).StartIndex);
    return starts.length === 1 ? records([first], 2) : gate.promise;
  };
  const p = mode === 'library' ? view() : searchPage();
  A.experience.update(s => { s.positions = [{ id: alias, item: row(alias), ticks: 700000000, revision: 1 }]; });
  await p.load();
  assert.equal(p.items[0].UserData.PlaybackPositionTicks, 700000000);
  const result = p.load(true); await tick(); assert.equal(p.busy, true);
  A.recordOnlineProgress(client, row(alias), 23000);
  A.experience.update(s => { s.pending = [
    { id: alias, item: row(alias), field: 'played', value: true, revision: 2 },
    { id: 'second', item: second, field: 'favorite', value: true, revision: 3 },
    { id: 'ghost', item: row('ghost'), field: 'favorite', value: true, revision: 4 }
  ]; });
  gate.resolve(records([second], 2)); await result;
  assert.deepEqual(starts, ['0', '1']); assert.deepEqual(ids(p), [movieId, 'second']); assert.equal(p.total, 2);
  assert.equal(p.items[0].UserData.PlaybackPositionTicks, 230000000);
  assert.equal(p.items[0].UserData.Played, true); assert.equal(p.items[1].UserData.IsFavorite, true);
  assert.equal(p.items[0].Name, 'River One'); assert.equal(p.usingCache, false);
  assert.equal(JSON.stringify([first, second]), original); assert.equal(A.experience.snapshot().pending.length, 3);
});

test('online rewatch keeps server order and current seek including zero', async () => {
  const client = h.activate(), gate = h.deferred();
  const source = ['z', 'a'].map(id => ({ ...row(id), UserData: { Played: true, PlaybackPositionTicks: 40000000 } }));
  client.recommend = () => gate.promise;
  const p = h.page({ tab: 0, discover: false, locked: false });
  const result = p.load(); await tick();
  A.recordOnlineProgress(client, source[0], 0); A.recordOnlineProgress(client, source[1], 23000);
  gate.resolve(source); await result;
  assert.deepEqual(ids(p), ['z', 'a']); assert.equal(p.total, 2); assert.equal(p.usingCache, false);
  assert.deepEqual(Array.from(p.items, x => x.UserData.PlaybackPositionTicks), [0, 230000000]);
  assert.deepEqual(source.map(x => x.UserData.PlaybackPositionTicks), [40000000, 40000000]);
});

for (const mode of ['library', 'search', 'legacy']) test(mode + ' reads the durable edit after a cache mirror write fails', async () => {
  h.activate(); A.experience.update(s => { s.offline = true; });
  const item = { ...row(movieId), Name: 'River', UserData: { Played: false } };
  A.snapshot = mode === 'legacy' ? h.snapshot([item]) : h.snapshot([item], [library('movies')], [{ libraryId: 'lib', itemIds: [movieId] }]);
  A.local.saveSnapshot(A.snapshot);
  const save = A.local.saveSnapshot;
  A.local.saveSnapshot = () => { throw Error('disk_full'); };
  try { await assert.rejects(A.edit(item, false, true, true), /sync_cache_write_failed/); }
  finally { A.local.saveSnapshot = save; }
  const p = mode === 'library' ? view() : mode === 'search' ? searchPage() : h.page({ tab: 2, locked: false });
  await p.load();
  assert.equal(p.usingCache, true); assert.deepEqual(ids(p), [movieId]); assert.equal(p.items[0].UserData.Played, true);
  assert.equal(A.experience.snapshot().pending[0].value, true);
  assert.equal(A.snapshot.items[0].UserData.Played, false); assert.equal(A.local.snapshot().items[0].UserData.Played, false);
  assert.equal(h.requests.length, 0);
});

for (const mode of ['library', 'search']) test(mode + ' uses the latest flags and playback at connection fallback', async () => {
  h.activate();
  const other = { ...row('other'), Name: 'River 1', UserData: { LastPlayedDate: '2024-01-01' } };
  const current = { ...row(movieId), Name: 'River 2', UserData: { LastPlayedDate: '2019-01-01', IsFavorite: false } };
  A.snapshot = h.snapshot([other, current], [library('movies')], [{ libraryId: 'lib', itemIds: ['other', movieId] }]);
  const before = JSON.stringify(A.snapshot), p = mode === 'library' ? view() : searchPage();
  p.librarySort = 'DatePlayed'; p.libraryDescending = true;
  const gate = h.deferred(); h.queue.push(gate.promise);
  const loading = p.load(); await tick(); assert.equal(h.requests.length, 1); assert.equal(p.busy, true);
  A.experience.update(s => {
    s.pending = [{ id: alias, field: 'favorite', value: true, revision: 2, item: row(alias) },
      { id: 'ghost', field: 'favorite', value: true, revision: 3, item: { ...row('ghost'), Name: 'River 3' } }];
    s.positions = [{ id: alias, item: row(alias), ticks: 1200, viewedAt: Date.parse('2026-01-01'), revision: 4 }];
    s.onlineProgress = [{ id: movieId, ticks: 650, revision: 5 }, { id: 'other', ticks: 880, revision: 6 }];
  });
  gate.resolve({ responseCode: 503, result: '' }); await loading;
  assert.equal(p.usingCache, true); assert.equal(p.total, 2);
  assert.deepEqual(ids(p), mode === 'library' ? [movieId, 'other'] : ['other', movieId]);
  const projected = p.items.find(item => item.Id === movieId);
  assert.equal(projected.Name, 'River 2'); assert.equal(projected.UserData.IsFavorite, true);
  assert.equal(projected.UserData.PlaybackPositionTicks, 650); assert.equal(projected.UserData.LastPlayedDate, '2026-01-01T00:00:00.000Z');
  assert.equal(p.items.find(item => item.Id === 'other').UserData.PlaybackPositionTicks, 880);
  assert.equal(JSON.stringify(A.snapshot), before); assert.equal(A.experience.snapshot().pending.length, 2);
});

test('filtered search resolves parent counts before excluding episodes and does not leak edits between accounts', async () => {
  h.activate();
  const show = { ...row('show', 'Series'), Name: 'River', UserData: { UnplayedItemCount: 7 } };
  const ep = { ...row('ep', 'Episode'), SeriesId: 'show', SeasonId: 'season' };
  const load = async () => {
    A.snapshot = h.snapshot([show, ep]);
    A.experience.update(s => { s.offline = true; });
    const p = searchPage('River', 'Series'); await p.load(); assert.deepEqual(ids(p), ['show']);
    return p.items[0].UserData.UnplayedItemCount;
  };
  A.experience.update(s => { s.pending = [{ id: 'ep', field: 'played', value: true, revision: 1 }]; });
  assert.equal(await load(), undefined); assert.equal(show.UserData.UnplayedItemCount, 7);
  h.activate('b'); assert.equal(await load(), 7); assert.equal(h.requests.length, 0);
});

test('library orders series by pending episode history even when the episode is outside the selected library', async () => {
  h.activate();
  const series = id => ({ ...row(id, 'Series'), UserData: { LastPlayedDate: id === 'a' ? '2024-01-01' : '2019-01-01' } });
  const ep = { ...row('ep', 'Episode'), SeriesId: 'b', SeasonId: 's' };
  A.snapshot = h.snapshot([series('a'), series('b'), ep], [library('tvshows')], [{ libraryId: 'lib', itemIds: ['a', 'b'] }]);
  A.experience.update(s => {
    s.offline = true;
    s.positions = [{ id: 'ep', item: ep, revision: 1, ticks: 800, viewedAt: Date.parse('2026-01-01') }];
  });
  const p = view('tvshows'); p.librarySort = 'DatePlayed'; await p.load();
  assert.deepEqual(ids(p), ['b', 'a']); assert.equal(p.items[0].UserData.PlaybackPositionTicks, undefined);
  const search = searchPage('ep', 'Episode'); await search.load();
  assert.deepEqual(ids(search), ['ep']); assert.equal(search.items[0].UserData.PlaybackPositionTicks, 800);
});

const directoryRows = ['music', 'tvshows', 'homevideos', 'movies', 'playlists', 'boxsets', 'books', 'livetv', 'unknown', 'photos']
  .map(type => ({ ...h.library(type), CollectionType: type }));
const visible = ['tvshows', 'movies', 'boxsets', 'legacy', 'blank'];
const mixedViews = [...directoryRows, h.library('legacy'), { ...h.library('blank'), CollectionType: '' }];
const hiddenViews = directoryRows.filter(item => !visible.includes(item.Id));

for (const version of ['10.8.13', '10.10.0']) {
  test(version + ' directory and grouped user views can differ on the same account', async () => {
    const client = h.activate(); client.useServerVersion(version);
    h.queue.push(h.response(records([{ ...library('movies'), Id: 'group' }])),
      h.response(records([...mixedViews, { ...h.library('other'), CollectionType: 'Movies' }])));
    const views = await client.libraries();
    const p = h.page({ tab: 2, locked: false });
    await p.load();
    assert.deepEqual(Array.from(views, item => item.Id), ['group']);
    assert.deepEqual(Array.from(p.libraries, item => item.Id), ['tvshows', 'movies', 'boxsets']);
    assert.deepEqual(h.requests.map(r => new URL(r.url).pathname),
      [version === '10.8.13' ? '/jellyfin/Users/a/Views' : '/jellyfin/UserViews', '/jellyfin/Items']);
  });

  for (const [kind, type] of [['movies', 'Movie'], ['tvshows', 'Series'], ['boxsets', 'BoxSet']]) {
    test(version + ' directory opens the selected root as ' + type, async () => {
      const client = h.activate(); client.useServerVersion(version);
      const p = h.page({ tab: 2, locked: false, discoveryVisible: true });
      h.queue.push(h.response(records(mixedViews)), h.response(records([row('child', type)])));
      await p.load();
      p.libraryAction(kind)(); await settlePage();
      assert.equal(p.collectionType, kind); assert.equal(p.parentId, kind);
      assert.deepEqual(ids(p), ['child']); assert.equal(h.requests.length, 2);
      const q = new URL(h.requests[1].url).searchParams;
      assert.deepEqual(q.getAll('includeItemTypes'), [type]);
      assert.equal(q.get('parentId'), kind); assert.equal(q.get('recursive'), 'true');
    });
  }
}

for (const body of [{ Items: {} }, records([library('movies'), null])]) {
  test('directory rejects invalid ' + (Array.isArray(body.Items) ? 'root entry' : 'root list'), async () => {
    const client = h.activate();
    h.queue.push(h.response(body));
    await assert.rejects(client.rootLibraries(), /api_response_invalid/);
    assert.equal(h.requests.length, 1);
  });
}

for (const source of ['10.8.13', '10.10.0', 'offline', '503']) {
  for (const empty of [false, true]) test('directory filters unsupported libraries from ' + source + ', empty=' + empty, async () => {
    const client = h.activate();
    const incoming = empty ? hiddenViews : mixedViews;
    const online = source.startsWith('10.');
    A.snapshot = h.snapshot([row('unrelated')], online ? [h.library('cached')] : incoming);
    const before = structuredClone(A.snapshot.libraries);
    if (online) {
      client.useServerVersion(source);
      h.queue.push(h.response(records(incoming)));
    } else if (source === 'offline') {
      A.experience.update(s => { s.offline = true; });
    } else {
      h.queue.push({ responseCode: 503, result: '' });
    }
    const p = h.page({ tab: 2, locked: false, libraries: [h.library('stale')] });
    await p.load();
    assert.deepEqual(Array.from(p.libraries, item => item.Id), empty ? [] :
      online ? ['tvshows', 'movies', 'boxsets'] : visible);
    if (online) {
      const url = new URL(h.requests[0].url);
      assert.equal(url.pathname, '/jellyfin/Items');
      assert.deepEqual([...url.searchParams], [['userId', 'a']]);
    }
    assert.equal(p.mode, ''); assert.equal(p.usingCache, !online);
    assert.deepEqual(ids(p), []); assert.equal(p.total, 0);
    const { render, flat } = require('./brand-forms.test.cjs');
    const tree = render('Index', { ready: true, signedIn: true, tab: 2, locked: false, mode: p.mode,
      libraries: p.libraries, busy: p.busy, message: p.message, usingCache: p.usingCache, offline: p.offline });
    assert.equal(flat(tree.roots).some(n => n.type === 'Text' && n.args[0] === 'app.string.no_items'), empty);
    assert.deepEqual(A.snapshot.libraries, before);
    assert.equal(h.requests.length, source === 'offline' ? 0 : 1);
  });
}

for (const offline of [true, false]) test('only an unscoped legacy cache opens flat media, offline=' + offline, async () => {
  h.activate();
  A.experience.update(s => { s.offline = offline; });
  A.snapshot = h.snapshot([row('legacy')]);
  if (!offline) h.queue.push({ responseCode: 503, result: '' });
  const p = h.page({ tab: 2, locked: false });
  await p.load();
  assert.equal(p.mode, 'offline-library'); assert.deepEqual(ids(p), ['legacy']);
  A.snapshot = h.snapshot([row('unrelated')], hiddenViews);
  if (!offline) h.queue.push({ responseCode: 503, result: '' });
  await p.load();
  assert.equal(p.mode, ''); assert.deepEqual(ids(p), []); assert.deepEqual(p.libraries, []);
});

test('offline without a snapshot clears previously visible directory entries', async () => {
  h.activate(); A.experience.update(s => { s.offline = true; });
  const p = h.page({ tab: 2, locked: false, libraries: [h.library('old')] });
  await p.load();
  assert.deepEqual(p.libraries, []); assert.equal(h.requests.length, 0);
});

for (const [type, types] of [['movies', ['Movie']], ['tvshows', ['Series']], ['boxsets', ['BoxSet']],
  ['', ['Movie', 'Series']], ['unknown', ['Movie', 'Series']]]) {
  for (const version of ['10.8.13', '10.10.0']) test(version + ' scope and order survive both pages of ' + (type || 'legacy'), async () => {
    const client = h.activate(); client.useServerVersion(version);
    const p = view(type);
    h.queue.push(h.response(records([row('first', types[0])], 2)), h.response(records([row('last', types.at(-1))], 2)));
    await p.load(); await p.load(true);
    assert.deepEqual(ids(p), ['first', 'last']); assert.equal(p.total, 2);
    assert.equal(h.requests.length, 2);
    h.requests.forEach(({ url }, index) => {
      const q = new URL(url).searchParams;
      assert.deepEqual(q.getAll('includeItemTypes'), types);
      assert.deepEqual(['parentId', 'sortBy', 'sortOrder', 'startIndex', 'limit'].map(key => q.get(key)),
        ['lib', 'DateCreated', 'Descending', String(index), '60']);
      assert.equal(q.get('recursive'), 'true');
    });
  });
}

test('view all uses the current shelf type and not the previously opened library', async () => {
  const client = h.activate();
  const { render, button } = require('./brand-forms.test.cjs');
  const { AppLock } = h.load('service/AppLock.ets');
  const tree = render('Index', { appService: A, appLock: AppLock, ready: true, tab: 1, signedIn: true,
    discoveryVisible: true, locked: false, collectionType: 'tvshows',
    homeSections: [{ id: 'latest', kind: 'latest', name: 'Cinema', libraryId: 'lib', collectionType: 'movies', items: [row('movie')] }] });
  const p = tree.view; p.sessionClient = client;
  let request;
  client.items = async values => { request = query(values); return records([row('movie')]); };
  button(tree, 'view_all').attrs.onClick[0](); await tick();
  assert.equal(p.mode, 'library'); assert.equal(request.IncludeItemTypes, 'Movie');
  assert.equal(request.ParentId, 'lib'); assert.deepEqual(ids(p), ['movie']);
});

for (const type of ['movies', 'tvshows']) for (const offline of [true, false]) {
  test(type + ' mixed cache respects membership and type, manual offline=' + offline, async () => {
    const client = h.activate();
    const mixed = [row('one'), row('two', 'Series'), row('three', 'Episode'), row('other')];
    A.snapshot = h.snapshot(mixed, [library(type)], [{ libraryId: 'lib', itemIds: ['one', 'two', 'three'] }]);
    A.experience.update(s => { s.offline = offline; });
    let reads = 0;
    client.items = async () => { ++reads; throw Object.assign(Error('http_503'), { status: 503 }); };
    const p = view(type); await p.load();
    assert.equal(reads, offline ? 0 : 1); assert.equal(p.usingCache, true);
    assert.deepEqual(ids(p), type === 'movies' ? ['one'] : ['two']); assert.equal(p.total, 1);
  });
}

async function overlap() {
  const client = h.activate(), p = view();
  const target = { ...row(movieId), CanDelete: true };
  const sent = h.deferred(), page = h.deferred(), reads = [];
  let writes = 0;
  client.detail = async () => target;
  client.removeItem = async () => { ++writes; await sent.promise; };
  const pages = [page.promise];
  client.items = async params => {
    reads.push(query(params));
    const result = pages.shift();
    if (result instanceof Error) throw result;
    return result;
  };
  p.onPageHide();
  const deletion = A.deleteMedia(target); await tick(); assert.equal(writes, 1);
  p.onPageShow(); await tick(); assert.equal(reads.length, 1);
  const finish = async (items, total) => { page.resolve(records(items, total)); await tick(); assert.equal(p.busy, false); };
  const remove = async (fail = false) => {
    if (fail) { sent.reject(Error('denied')); await assert.rejects(deletion, /denied/); }
    else { sent.resolve(); await deletion; }
    assert.equal(writes, 1);
  };
  return { p, finish, remove, pages, reads, offsets: () => reads.map(r => r.StartIndex) };
}

for (const first of ['remove', 'page', 'reject']) test('return from movie detail with ' + first + ' first', async () => {
  const { p, finish, remove, pages, offsets } = await overlap();
  const rows = [row(alias), row('keep')];
  if (first === 'page') { await finish(rows); assert.deepEqual(ids(p), [alias, 'keep']); }
  await remove(first === 'reject');
  if (first !== 'page') await finish(rows);
  assert.deepEqual(ids(p), first === 'reject' ? [alias, 'keep'] : ['keep']);
  assert.equal(p.total, p.items.length); assert.deepEqual(offsets(), ['0']);
  pages.push(records(rows)); await p.load();
  assert.deepEqual(ids(p), [alias, 'keep']); p.onPageHide();
});

for (const shifted of [true, false]) test('delete while appending a short page, shifted=' + shifted, async () => {
  const { p, finish, remove, pages, offsets, reads } = await overlap();
  await finish([row(alias), row('keep')], 3);
  const response = h.deferred();
  pages.push(response.promise, records([row('tail')], 2));
  const loading = p.load(true); await tick(); await remove();
  assert.deepEqual(ids(p), ['keep']); assert.equal(p.total, 2);
  response.resolve(shifted ? records([], 2) : records([row('tail')], 3)); await loading;
  assert.deepEqual(ids(p), ['keep', 'tail']); assert.equal(p.total, 2);
  assert.deepEqual(offsets(), shifted ? ['0', '2', '1'] : ['0', '2']);
  for (const r of reads) assert.deepEqual([r.ParentId, r.IncludeItemTypes, r.SortBy, r.SortOrder, r.Limit],
    ['lib', 'Movie', 'DateCreated', 'Descending', '60']);
  p.onPageHide();
});

test('only removed row in a short page still leads to the next position', async () => {
  const { p, finish, remove, pages, offsets } = await overlap();
  await remove(); await finish([row(alias)], 2);
  assert.deepEqual(ids(p), []); assert.equal(p.total, 1);
  pages.push(records([row(movieId)], 2), records([row('tail')], 2));
  await p.load(true); assert.ok(p.message); assert.deepEqual(ids(p), []);
  await p.load(true); assert.deepEqual(offsets(), ['0', '1', '1']); assert.deepEqual(ids(p), ['tail']);
  assert.equal(p.total, 1); p.onPageHide();
});

test('failed shift correction preserves prefix and offset for retry', async () => {
  const { p, finish, remove, pages, offsets } = await overlap();
  await remove(); await finish([row(alias), row('keep')], 3);
  pages.push(records([], 2), Error('offline'), records([], 2), records([row('tail')], 2));
  await p.load(true); assert.ok(p.message); assert.deepEqual(ids(p), ['keep']); assert.equal(p.total, 2);
  await p.load(true); assert.deepEqual(ids(p), ['keep', 'tail']); assert.equal(p.message, '');
  assert.deepEqual(offsets(), ['0', '2', '1', '2', '1']); p.onPageHide();
});

for (const loss of ['hide', 'switch', 'sorting', 'lock']) test('a late shifted page cannot publish after ' + loss, async () => {
  const { p, finish, remove, pages, offsets } = await overlap();
  await remove(); await finish([row(alias), row('keep')], 3);
  const gate = h.deferred(); pages.push(records([], 2), gate.promise, records([row('fresh')]));
  const loading = p.load(true); await tick(); assert.deepEqual(offsets(), ['0', '2', '1']);
  if (loss === 'hide') p.onPageHide();
  if (loss === 'switch') h.activate('other');
  if (loss === 'sorting') { p.librarySort = 'SortName'; await p.load(); }
  if (loss === 'lock') p.locked = true;
  gate.resolve(records([row('late')], 2)); await loading;
  assert.deepEqual(ids(p), loss === 'switch' ? [] : loss === 'sorting' ? ['fresh'] : ['keep']);
  if (loss === 'switch') assert.equal(p.parentId, '');
  p.onPageHide();
});

test('return after a hidden read loads the current page instead of publishing the previous one', async () => {
  const client = h.activate(), p = view(), gate = h.deferred();
  let calls = 0; client.items = async () => ++calls === 1 ? gate.promise : records([row('current')]);
  p.onPageShow(); await tick(); p.onPageHide(); p.onPageShow(); await tick();
  gate.resolve(records([row('stale')])); await tick();
  assert.equal(calls, 2); assert.deepEqual(ids(p), ['current']); assert.equal(p.busy, false);
  p.onPageHide();
});

for (const invalid of ['duplicate', 'wrong type', 'gap', 'bad count']) test('retry a library append after ' + invalid, async () => {
  const client = h.activate(), p = view(), offsets = [];
  const bad = { duplicate: records([row(alias)], 2), 'wrong type': records([row('series', 'Series')], 2),
    gap: records([], 2), 'bad count': records([row('tail')], 1) };
  const pages = [records([row(movieId)], 2), bad[invalid], records([row('tail')], 2)];
  client.items = async params => { offsets.push(query(params).StartIndex); return pages.shift(); };
  await p.load(); await p.load(true);
  assert.ok(p.message); assert.deepEqual(ids(p), [movieId]); assert.equal(p.total, 2);
  await p.load(true); assert.deepEqual(ids(p), [movieId, 'tail']); assert.deepEqual(offsets, ['0', '1', '1']);
});

// Drive the installed SDK's Grid and footer callbacks through the real page and Jellyfin adapter.
const { render, flat, button } = require('./brand-forms.test.cjs');
function onlineGrid(client, extra = {}, scale = 1) {
  const ui = render('Index', { appService: A, appLock: h.load('service/AppLock.ets').AppLock,
    signedIn: true, ready: true, locked: false, tab: 2, mode: 'library', parentId: 'lib', collectionType: 'movies',
    librarySort: 'DateCreated', libraryDescending: true, discoveryVisible: true, sessionClient: client, ...extra }, scale);
  const p = ui.view;
  const redraw = () => { ui.roots.length = 0; p.mediaItemsChanged(); p.initialRender(); };
  const scroll = () => {
    const grid = flat(ui.roots).find(n => n.type === 'Grid');
    assert.equal(typeof grid?.attrs.onScrollIndex?.[0], 'function', 'Library grid must request its next page as the last row comes into view');
    return grid.attrs.onScrollIndex[0];
  };
  const manual = () => button(ui, 'load_more')?.attrs.onClick[0];
  return { ui, p, redraw, scroll, manual };
}
const slice = (start, count, type = 'Movie') => Array.from({ length: count }, (_, i) => row('work-' + (start + i), type));
const settlePage = async () => { for (let i = 0; i < 8; ++i) await tick(); };

for (const append of [false, true]) test('sort can supersede a pending library ' + (append ? 'append' : 'first page'), async () => {
  const c = h.activate(), old = h.deferred(), changing = h.deferred(), latest = h.deferred();
  c.useServerVersion('10.10.0');
  const { p, ui, redraw } = onlineGrid(c);
  const toolbar = () => button(ui, 'library_sort').attrs;
  const choices = () => flat(ui.roots).filter(n => n.type === 'Select').map(n => n.attrs);
  if (append) {
    h.queue.push(h.response(records(slice(0, 60), 121)));
    await p.load(); p.browseFirst = 43; redraw();
  }
  const previous = toolbar().bindMenu[0];
  h.queue.push(old.promise, changing.promise, latest.promise);
  const pending = p.load(append);
  await settlePage(); redraw();
  assert.equal(toolbar().enabled[0], true);
  assert.equal(button(ui, 'refresh').attrs.enabled[0], false);
  assert.deepEqual(choices().map(x => x.enabled[0]), [true, true]);
  const read = p.libraryRead, cancel = read.cancel;
  let cancelled = 0;
  read.cancel = () => { ++cancelled; cancel(); };
  const menu = append ? previous : toolbar().bindMenu[0];
  menu[3].action(); // Choosing the active field must not restart the read.
  assert.equal(cancelled, 0);
  menu[0].action(); await settlePage(); redraw();
  assert.equal(cancelled, 1); assert.equal(read.current(), false);
  assert.equal(p.browseFirst, 0); assert.deepEqual(ids(p), []);
  menu[1].action(); // The menu for the replaced visit has expired.
  choices()[1].onSelect[0](0); await settlePage();
  const params = h.requests.slice(append ? 1 : 0).map(r => new URL(r.url).searchParams);
  assert.deepEqual(params.map(q => ['startIndex', 'sortBy', 'sortOrder'].map(k => q.get(k))), [
    [append ? '60' : '0', 'DateCreated', 'Descending'], ['0', 'SortName', 'Descending'], ['0', 'SortName', 'Ascending']
  ]);
  old.resolve(h.response(records([row('stale')]))); await pending;
  assert.equal(p.busy, true); assert.deepEqual(ids(p), []);
  latest.resolve(h.response(records([row('latest')]))); await settlePage();
  changing.resolve({ responseCode: 401, result: '{}' }); await settlePage();
  assert.deepEqual(ids(p), ['latest']); assert.equal(p.busy, false);
  assert.equal(p.message, ''); assert.equal(A.client, c);
  const saved = A.experience.snapshot();
  assert.deepEqual([saved.librarySort, saved.libraryDescending], ['SortName', false]);
});

test('failed preference write keeps the pending library read alive', async () => {
  const c = h.activate(), next = h.deferred(); c.useServerVersion('10.10.0');
  const { p, ui, redraw } = onlineGrid(c);
  h.queue.push(next.promise);
  const loading = p.load(); await settlePage(); redraw();
  const update = A.experience.update;
  let attempts = 0;
  try {
    A.experience.update = () => { ++attempts; throw new Error('cache_write_failed'); };
    flat(ui.roots).find(n => n.type === 'Select').attrs.onSelect[0](0);
  } finally { A.experience.update = update; }
  assert.equal(attempts, 1); assert.ok(p.message);
  assert.equal(p.libraryRead.current(), true); assert.equal(p.librarySort, 'DateCreated');
  next.resolve(h.response(records([row('original')]))); await loading;
  assert.deepEqual(ids(p), ['original']); assert.equal(h.requests.length, 1);
});

for (const [version, collectionType, type, width, scale] of [
  ['10.8.13', 'movies', 'Movie', 360, 1], ['10.10.0', 'tvshows', 'Series', 760, 2],
  ['10.10.0', 'boxsets', 'BoxSet', 320, 1]
]) test('visible grid requests the next library page exactly once for ' + type, async () => {
  const c = h.activate(), next = h.deferred(); c.useServerVersion(version);
  const { p, redraw, scroll, manual } = onlineGrid(c, { collectionType, viewportWidth: width, viewportHeight: width === 760 ? 280 : 740 }, scale);
  h.queue.push(h.response(records(slice(0, 60, type), 121)), next.promise, h.response(records(slice(120, 1, type), 121)));
  await p.load(); redraw();
  const first = scroll(), oldMore = manual();
  for (const [a, b] of [[0, 8], [30, 44], [-1, 60], [60, 59], [42, NaN], [42, 59.5], [50, 80]]) first(a, b);
  await settlePage(); assert.equal(h.requests.length, 1);
  first(53, 59); first(55, 60); oldMore(); await settlePage();
  assert.equal(p.busy, true); assert.equal(h.requests.length, 2); assert.equal(p.items.length, 60);
  next.resolve(h.response(records(slice(60, 60, type), 121))); await settlePage(); redraw();
  first(55, 60); oldMore(); await settlePage();
  assert.equal(h.requests.length, 2); assert.equal(p.items.length, 120);
  scroll()(115, 120); await settlePage(); redraw();
  assert.equal(p.busy, false); assert.equal(manual(), undefined);
  scroll()(116, 121); await settlePage(); assert.equal(h.requests.length, 3);
  assert.deepEqual(ids(p), slice(0, 121, type).map(v => v.Id));
  for (const [i, request] of h.requests.entries()) {
    const q = new URL(request.url).searchParams;
    assert.deepEqual(['parentId', 'includeItemTypes', 'sortBy', 'sortOrder', 'startIndex', 'limit'].map(k => q.get(k)),
      ['lib', type, 'DateCreated', 'Descending', String(i * 60), '60']);
  }
});

for (const status of [401, 403, 503]) test('failed automatic append waits for manual retry at the same offset ' + status, async () => {
  const c = h.activate(), { ui, p, redraw, scroll, manual } = onlineGrid(c);
  h.queue.push(h.response(records(slice(0, 60), 61)), { responseCode: status, result: '{}' }, h.response(records(slice(60, 1), 61)));
  await p.load(); redraw();
  const obsolete = manual(); scroll()(56, 60); await settlePage(); redraw();
  assert.ok(p.message); assert.equal(p.busy, false); assert.equal(p.items.length, 60); assert.equal(p.usingCache, false);
  assert.ok(flat(ui.roots).some(n => n.type === 'Text' && n.args[0] === p.message));
  obsolete(); scroll()(55, 60); scroll()(56, 61); await settlePage();
  assert.equal(h.requests.length, 2);
  const again = manual(); again(); again(); await settlePage(); redraw();
  assert.equal(p.items.length, 61); assert.equal(p.message, ''); assert.equal(manual(), undefined);
  assert.deepEqual(h.requests.map(r => new URL(r.url).searchParams.get('startIndex')), ['0', '60', '60']);
});

test('grid and footer cannot append outside their visible online library', async () => {
  const c = h.activate(), { p, scroll, manual } = onlineGrid(c, { items: slice(0, 60), total: 62 });
  const event = scroll(), more = manual();
  const check = async () => { event(55, 60); more(); await settlePage(); assert.equal(h.requests.length, 0); };
  for (const [k, v] of Object.entries({ locked: true, discoveryVisible: false, signedIn: false, ready: false,
    offline: true, usingCache: true, busy: true, searchExpanded: true, tab: 0, mode: 'search', parentId: 'other',
    librarySort: 'PremiereDate', libraryDescending: false, collectionType: 'tvshows', total: 60 })) {
    const saved = p[k]; p[k] = v; await check(); p[k] = saved;
  }
  const token = c.session.token; c.session.token = 'other'; await check(); c.session.token = token;
  p.onPageHide(); p.discoveryVisible = true; await check();
  h.activate('other'); await check();
});

for (const loss of ['lock', 'visit', 'session', 'refresh']) test('an automatic page cannot publish after ' + loss, async () => {
  const c = h.activate(), gate = h.deferred(), { p, redraw, scroll } = onlineGrid(c);
  h.queue.push(h.response(records(slice(0, 60), 61)), gate.promise, h.response(records([row('fresh')])));
  await p.load(); redraw(); const event = scroll(); event(54, 60); await settlePage(); assert.equal(h.requests.length, 2);
  if (loss === 'lock') { p.locked = true; p.catalogUpdated(); p.locked = false; }
  if (loss === 'visit') p.onPageHide();
  if (loss === 'session') c.session.token = 'other';
  if (loss === 'refresh') await p.load();
  gate.resolve(h.response(records([row('retired')], 61))); await settlePage(); event(54, 60); await settlePage();
  assert.equal(h.requests.length, loss === 'refresh' ? 3 : 2);
  assert.equal(p.message, ''); assert.equal(p.busy, false);
  assert.deepEqual(ids(p), loss === 'refresh' ? ['fresh'] : slice(0, 60).map(v => v.Id));
});

// Exercise the compiled grid, the card navigation callback, page lifecycle and real query adapter.
async function pagedGrid(version, type, selected, y) {
  const layouts = new Set(), rects = [];
  const c = h.activate(), jumps = [], routes = [];
  c.useServerVersion(version);
  const collectionType = type === 'Movie' ? 'movies' : type === 'Series' ? 'tvshows' : 'boxsets';
  const grid = onlineGrid(c, { collectionType, libraryScroller: {
    getItemRect(index) { rects.push(index); return { y, height: y === undefined ? 0 : 215 }; },
    scrollToIndex: (...args) => jumps.push(args)
  },
    router: { pushUrl: async route => { routes.push(route); } } });
  const { p, scroll, redraw } = grid;
  const context = p.getUIContext();
  p.getUIContext = () => ({ ...context, getUIObserver: () => ({
    on(name, fn) { assert.equal(name, 'didLayout'); layouts.add(fn); },
    off(name, fn) { assert.equal(name, 'didLayout'); assert.ok(layouts.delete(fn)); }
  }) });
  const layout = () => [...layouts].forEach(fn => fn());
  const start = () => flat(grid.ui.roots).find(n => n.type === 'Grid').attrs.onScrollStart[0];
  h.queue.push(h.response(records(slice(0, 60, type), 140)), h.response(records(slice(60, 60, type), 140)));
  await p.load(); await p.load(true); redraw();
  const previous = scroll(), oldStart = start();
  if (selected >= 60) previous(73, 81);
  return { ...grid, c, jumps, routes, previous, oldStart, start, layout, layouts, rects };
}
async function leaveLibrary(version = '10.10.0', type = 'Movie', selected = 78, y, search = false) {
  const grid = await pagedGrid(version, type, selected, y);
  const { p, routes } = grid;
  const old = search ? button(grid.ui, 'search_hint').attrs.onClick[0] : p.browseCard(p.items[selected]);
  old(); await settlePage(); assert.equal(routes.length, 1);
  if (search) assert.deepEqual(JSON.parse(JSON.stringify(routes[0])), { url: 'pages/Index', params: { searchOnly: true } });
  else assert.equal(routes[0].params.item.Id, 'work-' + selected);
  p.onPageHide();
  return { ...grid, old };
}
const offsets = () => h.requests.map(x => Number(new URL(x.url).searchParams.get('startIndex')));
for (const [version, type] of [['10.8.13', 'Movie'], ['10.10.0', 'Series'], ['10.10.0', 'BoxSet']]) {
  test('detail return rechecks the selected library page and resumes the grid once for ' + type, async () => {
    const { p, scroll, redraw, previous, old, routes, jumps, layout } = await leaveLibrary(version, type);
    const changed = slice(60, 60, type); changed[18].Name = 'Rechecked';
    const gate = h.deferred(); h.queue.push(gate.promise, h.response(records(slice(120, 20, type), 140)));
    p.onPageShow(); await settlePage();
    assert.deepEqual(offsets(), [0, 60, 60], 'return must recheck the selected page instead of reopening page zero');
    assert.equal(p.busy, true); assert.deepEqual(ids(p), []);
    old(); previous(110, 120); assert.equal(routes.length, 1);
    gate.resolve(h.response(records(changed, 140))); await settlePage(); redraw();
    assert.equal(p.message, ''); assert.equal(p.items.length, 120); assert.equal(p.total, 140);
    assert.equal(p.items[78].Name, 'Rechecked');
    previous(0, 6); assert.deepEqual(jumps, []);
    scroll()(0, 6); layout(); scroll()(73, 81); assert.deepEqual(jumps, [[73, false, 'start']]);
    scroll()(114, 120); await settlePage();
    assert.deepEqual(offsets(), [0, 60, 60, 120]); assert.deepEqual(ids(p), slice(0, 140, type).map(m => m.Id));
    const queries = h.requests.map(r => Object.fromEntries(new URL(r.url).searchParams));
    assert.deepEqual(queries[2], queries[1]); p.onPageHide();
  });
}

for (const [version, type] of [['10.8.13', 'Movie'], ['10.10.0', 'Series'], ['10.10.0', 'BoxSet']]) {
  for (const y of [-31, 0, 237]) test('online anchor preserves ' + type + ' at ' + y, async () => {
    const f = await leaveLibrary(version, type, 78, y);
    const page = slice(60, 60, type);
    page[18].Name = 'Updated';
    h.queue.push(h.response(records(page, 140)));
    f.p.onPageShow(); await settlePage(); f.redraw();
    f.previous(0, 7); f.oldStart(); f.scroll()(0, 7);
    assert.deepEqual(f.jumps, [], 'wait for the new grid layout');
    f.layout(); f.layout();
    assert.deepEqual(f.rects, [79]);
    assert.equal(f.p.items[78].Name, 'Updated');
    assert.equal(f.jumps.length, 1);
    assert.deepEqual(f.jumps[0].slice(0, 3), [79, false, 'start']);
    assert.equal(f.jumps[0][3].extraOffset.value, y === 0 ? 0 : -y);
    assert.equal(f.layouts.size, 0); assert.deepEqual(offsets(), [0, 60, 60]);
    f.p.onPageHide();
  });
}
for (const change of ['width', 'height', 'font']) test('online anchor adapts to ' + change, async () => {
  const f = await leaveLibrary('10.10.0', 'Movie', 78, 320);
  h.queue.push(h.response(records(slice(60, 60), 140)));
  f.p.onPageShow(); await settlePage();
  if (change === 'font') f.p.fontScale = 2;
  if (change === 'width') f.p.viewportWidth += 100;
  if (change === 'height') f.p.viewportHeight += 100;
  f.layout();
  assert.deepEqual(f.jumps, [[79, false, 'start']]);
  f.p.onPageHide();
});
for (const change of ['loading scroll', 'scroll', 'sort', 'lock', 'token', 'hide', 'account', 'refresh']) {
  test('online anchor drops the jump after ' + change, async () => {
    const f = await leaveLibrary('10.10.0', 'Movie', 78, 227);
    const gate = h.deferred(); h.queue.push(gate.promise);
    f.p.onPageShow(); await settlePage(); f.redraw();
    if (change === 'loading scroll') f.start()();
    gate.resolve(h.response(records(slice(60, 60), 140))); await settlePage(); f.redraw();
    const [late] = f.layouts;
    if (change === 'scroll') f.start()();
    if (change === 'sort') f.p.libraryDescending = false;
    if (change === 'lock') f.p.locked = true;
    if (change === 'token') f.c.session.token = 'renewed';
    if (change === 'hide') f.p.onPageHide();
    if (change === 'account') h.activate('other');
    if (change === 'refresh') {
      h.queue.push(h.response(records([row('fresh')]))); await f.p.load();
    }
    late?.(); f.scroll()(0, 6);
    assert.deepEqual(f.jumps, []); assert.equal(f.layouts.size, 0);
    f.p.onPageHide();
  });
}
test('online anchor restores a first-page card without a grid scroll notification', async () => {
  const f = await leaveLibrary('10.10.0', 'Movie', 3, 107);
  h.queue.push(h.response(records(slice(0, 60), 140)));
  f.p.onPageShow(); await settlePage(); f.layout();
  assert.deepEqual(offsets(), [0, 60, 0]); assert.equal(f.jumps.length, 1);
  assert.equal(f.jumps[0][0], 4); assert.equal(f.jumps[0][3].extraOffset.value, -107);
  f.p.onPageHide();
});

for (const change of ['order', 'total', 'short']) test('library return discards a changed window and restarts once after ' + change, async () => {
  const { p, scroll, redraw, jumps } = await leaveLibrary();
  const page = slice(60, 60);
  if (change === 'order') page.reverse();
  if (change === 'short') page.pop();
  h.queue.push(h.response(records(page, change === 'total' ? 141 : 140)), h.response(records([row('fresh')])));
  p.onPageShow(); await settlePage(); redraw(); scroll()(0, 1);
  assert.deepEqual(offsets(), [0, 60, 60, 0]); assert.deepEqual(ids(p), ['fresh']); assert.deepEqual(jumps, []);
  p.onPageHide();
});

for (const change of ['sort', 'token', 'locked', 'library']) test('library return discards the previous visit on changed ' + change, async () => {
  const { p, c, scroll, redraw, jumps } = await leaveLibrary();
  if (change === 'sort') p.libraryDescending = false;
  if (change === 'token') c.session.token = 'changed';
  if (change === 'locked') { p.locked = true; p.catalogUpdated(); p.locked = false; }
  if (change === 'library') p.parentId = 'elsewhere';
  h.queue.push(h.response(records([row('current')])));
  p.onPageShow(); await settlePage(); redraw(); scroll()(0, 1);
  assert.deepEqual(offsets(), [0, 60, 0]); assert.deepEqual(ids(p), ['current']); assert.deepEqual(jumps, []);
  p.onPageHide();
});

for (const status of [401, 403]) test('library return never displays the saved prefix after ' + status, async () => {
  const { p, routes, jumps } = await leaveLibrary();
  h.queue.push({ responseCode: status, result: '{}' });
  p.onPageShow(); await settlePage();
  assert.deepEqual(offsets(), [0, 60, 60]); assert.deepEqual(ids(p), []); assert.equal(p.total, 0);
  assert.equal(p.usingCache, false); assert.equal(p.browseError, status === 401 ? 'login_expired' : 'permission_denied');
  assert.equal(routes.length, status === 401 ? 2 : 1); assert.deepEqual(jumps, []); p.onPageHide();
});

test('library return does not restart or scroll after a newer refresh wins', async () => {
  const { p, scroll, redraw, jumps } = await leaveLibrary();
  const gate = h.deferred();
  h.queue.push(gate.promise, h.response(records([row('current')])));
  p.onPageShow(); await settlePage(); await p.load();
  gate.resolve(h.response(records([row('stale')]))); await settlePage(); redraw(); scroll()(0, 1);
  assert.deepEqual(offsets(), [0, 60, 60, 0]); assert.deepEqual(ids(p), ['current']); assert.deepEqual(jumps, []);
  p.onPageHide();
});

test('a confirmed delete while away is excluded even if the library still returns it', async () => {
  const { p, c, jumps } = await leaveLibrary();
  const removed = { ...row('work-78'), CanDelete: true };
  c.detail = async () => removed; c.removeItem = async () => {};
  await A.deleteMedia(removed);
  h.queue.push(h.response(records([removed, row('other')])));
  p.onPageShow(); await settlePage();
  assert.deepEqual(offsets(), [0, 60, 0]); assert.deepEqual(ids(p), ['other']); assert.equal(p.total, 1);
  assert.deepEqual(jumps, []); p.onPageHide();
});

// The compiled grid has two full-width rows in cache mode, for sorting and cache status.
async function cachedVisit(source = 'offline', type = 'Movie', selected = 18, search = false, stay = false) {
  const c = h.activate(), jumps = [], rects = [], layouts = new Set(), routes = [];
  const legacy = source === 'legacy', scope = type === 'Movie' ? 'movies' : 'tvshows';
  const catalog = (keys, name = 'Original') => {
    const items = keys.map((key, index) => ({ ...row(key, type), Name: name + String(index).padStart(3, '0') }));
    A.snapshot = legacy ? h.snapshot(items) : h.snapshot(items, [library(scope)], [{ libraryId: 'lib', itemIds: keys }]);
  };
  const original = Array.from({ length: 90 }, (_, i) => i === selected ? movieId : 'film-' + i);
  catalog(original);
  if (source === 'fallback') h.queue.push({ responseCode: 503, result: '' });
  else A.experience.update(s => { s.offline = true; });
  const grid = onlineGrid(c, {
    collectionType: legacy ? '' : scope, mode: legacy ? 'offline-library' : 'library', parentId: legacy ? '' : 'lib',
    librarySort: 'SortName', libraryDescending: false,
    libraryScroller: {
      getItemRect(index) { rects.push(index); return { y: 63, height: 212 }; },
      scrollToIndex(...a) { jumps.push(a); }
    },
    router: { pushUrl: async route => { routes.push(route); } }
  });
  const { p, redraw, ui } = grid, context = p.getUIContext();
  p.getUIContext = () => ({ ...context, getUIObserver: () => ({
    on(name, fn) { assert.equal(name, 'didLayout'); layouts.add(fn); },
    off(name, fn) { assert.equal(name, 'didLayout'); assert.ok(layouts.delete(fn)); }
  }) });
  await p.load(); redraw();
  assert.equal(p.usingCache, true); assert.equal(p.items[selected]?.Id, movieId);
  if (stay) {
    grid.scroll()(20, 28);
    return { p, catalog, layout, jumps };
  }
  if (search) {
    grid.scroll()(20, 28);
    await button(ui, 'search_hint').attrs.onClick[0]();
    assert.equal(routes[0].params.searchOnly, true);
  } else {
    p.browseCard(p.items[selected])(); await settlePage();
    assert.equal(routes[0].params.item.Id, movieId);
  }
  p.onPageHide();
  async function back() { p.onPageShow(); await settlePage(); }
  function layout() { [...layouts].forEach(fn => fn()); }
  function scroll() { redraw(); flat(ui.roots).find(n => n.type === 'Grid').attrs.onScrollStart[0](); }
  return { c, p, original, catalog, jumps, layouts, rects, back, layout, scroll };
}
for (const source of ['offline', 'legacy', 'fallback']) test(source + ' library returns to the same work after local reorder', async () => {
  const f = await cachedVisit(source, source === 'offline' ? 'Series' : 'Movie');
  f.catalog(['new', 'first', alias, 'tail'], 'Changed');
  if (source === 'fallback') h.queue.push({ responseCode: 503, result: '' });
  await f.back();
  assert.deepEqual(ids(f.p), ['new', 'first', alias, 'tail']);
  assert.equal(f.p.items[2].Name, 'Changed002');
  assert.equal(f.layouts.size, 1); assert.deepEqual(f.jumps, []);
  f.layout(); f.layout();
  assert.deepEqual(f.rects, [20]); assert.equal(f.jumps.length, 1);
  assert.deepEqual(f.jumps[0].slice(0, 3), [4, false, 'start']);
  assert.equal(f.jumps[0][3].extraOffset.value, -63);
  assert.deepEqual(offsets(), source === 'fallback' ? [0, 0] : []);
  f.p.onPageHide();
});
for (const change of ['next', 'previous', 'unrelated', 'empty', 'resize']) test('cached library handles ' + change + ' after detail', async () => {
  const f = await cachedVisit();
  const keys = { next: ['film-17', 'extra', 'film-19'], previous: ['extra', 'film-17'], unrelated: ['extra'],
    empty: [], resize: ['extra', movieId] };
  f.catalog(keys[change]);
  if (change === 'resize') f.p.viewportWidth += 100;
  await f.back(); f.layout();
  if (change === 'unrelated' || change === 'empty') assert.deepEqual(f.jumps, []);
  else if (change === 'resize') assert.deepEqual(f.jumps, [[3, false, 'start']]);
  else assert.equal(f.jumps[0][0], change === 'next' ? 4 : 3);
  assert.equal(f.layouts.size, 0); f.p.onPageHide();
});
for (const loss of ['scroll', 'refresh', 'hide', 'token', 'lock', 'sort', 'library', 'account']) {
  test('cached library cancels a queued jump on ' + loss, async () => {
    const f = await cachedVisit();
    await f.back();
    const [late] = f.layouts; assert.equal(typeof late, 'function');
    if (loss === 'scroll') f.scroll();
    if (loss === 'refresh') await f.p.load();
    if (loss === 'hide') f.p.onPageHide();
    if (loss === 'token') f.c.session.token = 'rotated';
    if (loss === 'lock') f.p.locked = true;
    if (loss === 'sort') f.p.libraryDescending = true;
    if (loss === 'library') f.p.parentId = 'other';
    if (loss === 'account') h.activate('other');
    late();
    assert.deepEqual(f.jumps, []); assert.equal(f.layouts.size, 0);
    f.p.onPageHide();
  });
}
for (const code of [200, 401, 403]) test('return from fallback never reuses local rows as server pages after HTTP ' + code, async () => {
  const f = await cachedVisit('fallback', 'Movie', 78);
  h.queue.push(code === 200 ? h.response(records([row('fresh')])) : { responseCode: code, result: '' });
  await f.back(); f.layout();
  assert.deepEqual(offsets(), [0, 0]);
  assert.equal(f.p.usingCache, false); assert.deepEqual(ids(f.p), code === 200 ? ['fresh'] : []);
  assert.deepEqual(f.jumps, []); f.p.onPageHide();
});
test('an online card can return to fresh cached rows after a connection failure', async () => {
  const { p, jumps } = await leaveLibrary();
  const layouts = new Set();
  p.getUIContext = () => ({ getUIObserver: () => ({
    on(name, fn) { layouts.add(fn); }, off(name, fn) { layouts.delete(fn); }
  }) });
  const keys = ['fresh', 'work-78'];
  A.snapshot = h.snapshot(keys.map((key, i) => ({ ...row(key), DateCreated: '2025-01-0' + (2 - i) })),
    [library('movies')], [{ libraryId: 'lib', itemIds: keys }]);
  h.queue.push({ responseCode: 503, result: '' });
  p.onPageShow(); await settlePage();
  assert.equal(p.usingCache, true); assert.deepEqual(ids(p), keys);
  [...layouts].forEach(fn => fn());
  assert.deepEqual(jumps, [[3, false, 'start']]); p.onPageHide();
});

for (const area of ['directory', 'library', 'search']) {
  const open = () => Object.assign(area === 'library' ? view() : area === 'search' ? searchPage() :
    h.page({ tab: 2, mode: '', locked: false }), { discoveryVisible: true });
  const reply = id => h.response(records([area === 'directory' ? { ...library('movies'), Id: id } : row(id)]));
  const shown = p => area === 'directory' ? Array.from(p.libraries, item => item.Id) : ids(p);

  for (const status of [200, 401, 503]) test(area + ' discards a late first response after session renewal ' + status, async () => {
    const client = h.activate(), gate = h.deferred(), p = open();
    const item = { ...row('cache'), Name: 'River' };
    A.snapshot = h.snapshot([item], [library('movies')], [{ libraryId: 'lib', itemIds: ['cache'] }]);
    h.queue.push(gate.promise);
    const pending = p.load(); await settlePage(); assert.equal(h.requests.length, 1);
    client.session.token = 'renewed';
    gate.resolve(status === 200 ? reply('old') : { responseCode: status, result: '{}' }); await pending;
    assert.deepEqual(shown(p), []); assert.equal(p.usingCache, false); assert.equal(p.message, '');
    assert.equal(p.browseError, ''); assert.equal(p.busy, false); assert.equal(A.client, client);
  });

  test(area + ' cancels on PIN lock and reads the first page once on unlock', async () => {
    h.activate(); const gate = h.deferred(), p = open();
    h.queue.push(gate.promise, reply('fresh'));
    let ended = false;
    const pending = p.load().then(() => { ended = true; }); await settlePage();
    assert.equal(h.requests.length, 1);
    p.locked = true; p.catalogUpdated(); p.catalogUpdated(); await settlePage();
    const released = ended; assert.equal(h.requests.length, 1);
    p.locked = false; p.catalogUpdated(); p.catalogUpdated(); await settlePage();
    gate.resolve(reply('old')); await pending; await settlePage();
    assert.equal(released, true); assert.equal(h.requests.length, 2);
    assert.equal(h.requests[0].url, h.requests[1].url); assert.deepEqual(shown(p), ['fresh']);
    assert.equal(p.busy, false); assert.equal(p.message, '');
  });

  test(area + ' waits for PIN on entry and never restarts a replaced session', async () => {
    const client = h.activate(), p = open(), { AppLock } = h.load('service/AppLock.ets');
    h.queue.push(reply('fresh'));
    AppLock.locked = p.locked = true;
    await p.load(); p.catalogUpdated(); assert.equal(h.requests.length, 0);
    client.session.token = 'renewed';
    AppLock.locked = p.locked = false;
    p.catalogUpdated(); await settlePage(); assert.equal(h.requests.length, 0);
    await p.load(); assert.deepEqual(shown(p), ['fresh']);
  });

  test(area + ' disposal cancels only the page data request', async () => {
    const client = h.activate(), gate = h.deferred(), p = open();
    h.queue.push(gate.promise, h.response(records([row('sibling')])));
    let ended = false;
    const pending = p.load().then(() => { ended = true; }); await settlePage();
    const other = client.items(); p.aboutToDisappear(); await settlePage();
    const released = ended;
    gate.resolve(reply('old')); await pending;
    assert.equal((await other).Items[0].Id, 'sibling'); assert.equal(released, true);
    assert.deepEqual(shown(p), []); assert.equal(p.message, '');
  });

  test(area + ' departure preserves shared negotiation but skips its own data request', async () => {
    const client = h.activate(), gate = h.deferred(), p = open();
    client.versionResolved = false;
    h.queue.push(gate.promise, h.response(records([row('sibling')])), reply('old'));
    const pending = p.load(), other = client.items([{ key: 'SearchTerm', value: 'sibling' }]);
    await settlePage(); assert.equal(h.requests.length, 1); p.onPageHide();
    gate.resolve(h.response({ Id: client.session.serverId, ProductName: 'Jellyfin Server', Version: '10.10.0' }));
    await pending; const data = await other;
    assert.equal(h.requests.length, 2); assert.match(h.requests[1].url, /sibling/);
    assert.equal(data.Items[0].Id, 'sibling'); assert.deepEqual(shown(p), []);
  });
}

const alternate = 'https://backup.invalid/alt';
const unavailable = { responseCode: 503, result: '{}' };
const identity = id => h.response({ Id: id, ProductName: 'Jellyfin Server', Version: '10.10.0' });
function withBackup() {
  const client = h.activate();
  client.session.addresses = [client.session.server, alternate];
  return client;
}
for (const area of ['directory', 'library', 'search', 'discover', 'rewatch']) {
  const open = () => Object.assign(area === 'library' ? view() : area === 'search' ? searchPage() :
    h.page({ tab: area === 'directory' ? 2 : 0, discover: area === 'discover', locked: false }),
    { discoveryVisible: true });
  const movie = id => ({ ...row(id), Name: 'River', CommunityRating: 8, UserData: { Played: area === 'rewatch' } });
  const reply = id => {
    const result = records([area === 'directory' ? { ...library('movies'), Id: id } : movie(id)]);
    return h.response(area === 'rewatch' ? [result] : result);
  };
  const shown = p => area === 'directory' ? Array.from(p.libraries, item => item.Id) : ids(p);

  test(area + ' displays a verified alternate response without losing query scope', async () => {
    const client = withBackup(), p = open();
    h.queue.push(unavailable, identity('server'), reply('fresh'));
    await p.load();
    assert.equal(client.session.server, alternate);
    assert.equal(h.requests.length, 3);
    const [original, probe, replay] = h.requests;
    assert.equal(probe.url, alternate + '/System/Info/Public');
    assert.ok(!probe.options.header.Authorization.includes('Token='));
    assert.equal(replay.url, original.url.replace('https://example.invalid/jellyfin', alternate));
    assert.deepEqual(shown(p), ['fresh']); assert.equal(p.message, ''); assert.equal(p.usingCache, false);
  });

  test(area + ' keeps authorization failure after recovery distinct from cached data', async () => {
    withBackup(); const p = open();
    A.snapshot = h.snapshot([movie('cached')], [library('movies')], [{ libraryId: 'lib', itemIds: ['cached'] }]);
    h.queue.push(unavailable, identity('server'), { responseCode: 403, result: '{}' });
    await p.load();
    assert.equal(h.requests.length, 3); assert.equal(p.browseError, 'permission_denied');
    assert.deepEqual(shown(p), []); assert.equal(p.usingCache, false);
  });

  test(area + ' immediately switches to the committed offline catalog and rejects late data', async () => {
    const client = h.activate(), p = open(), gate = h.deferred();
    A.snapshot = h.snapshot([movie('cached')], [library('movies')], [{ libraryId: 'lib', itemIds: ['cached'] }]);
    h.queue.push(gate.promise);
    p.onPageShow(); await settlePage();
    assert.equal(h.requests.length, 1); assert.equal(p.busy, true);
    A.experience.update(s => { s.offline = true; }); await settlePage();
    const switched = [p.busy, p.offline, p.usingCache, client.transport.pending.size];
    gate.resolve(reply('late')); await settlePage();
    const local = shown(p);
    const version = p.generation;
    A.experience.update(s => { s.followedOnly = true; }); await settlePage();
    assert.equal(p.generation, version); assert.equal(h.requests.length, 1);
    h.queue.push(reply('live')); A.experience.update(s => { s.offline = false; }); await settlePage();
    p.onPageHide();
    assert.deepEqual(switched, [false, true, true, 0]);
    assert.deepEqual(local, [area === 'directory' ? 'lib' : 'cached']);
    assert.deepEqual(shown(p), ['live']); assert.equal(h.requests.length, 2); assert.equal(p.usingCache, false);
    if (area === 'search') { assert.equal(p.searchQuery, 'River'); assert.equal(p.search, 'unsent'); }
  });

  if (area === 'discover' || area === 'rewatch') {
    test(area + ' cancels on PIN and resumes the same mode only once', async () => {
      const client = h.activate(), p = open(), slow = h.deferred();
      h.queue.push(slow.promise, reply('fresh'));
      const pending = p.load(); await settlePage();
      p.locked = true; p.catalogUpdated(); p.catalogUpdated(); await settlePage();
      assert.equal(client.transport.pending.size, 0);
      p.locked = false; p.catalogUpdated(); p.catalogUpdated(); await settlePage();
      slow.resolve(reply('old')); await pending;
      assert.equal(h.requests.length, 2); assert.deepEqual(shown(p), ['fresh']); assert.equal(p.busy, false);
    });
    for (const change of ['mode', 'session', 'none']) test(area + ' defers entry under PIN with ' + change, async () => {
      const { AppLock } = h.load('service/AppLock.ets');
      const client = h.activate(), p = open();
      h.queue.push(reply('fresh'));
      p.locked = AppLock.locked = true;
      try { await p.load(); assert.equal(h.requests.length, 0); }
      finally { p.locked = AppLock.locked = false; }
      if (change === 'mode') p.discover = !p.discover;
      if (change === 'session') client.session.token = 'renewed';
      p.catalogUpdated(); p.catalogUpdated(); await settlePage();
      assert.equal(h.requests.length, change === 'none' ? 1 : 0);
      assert.deepEqual(shown(p), change === 'none' ? ['fresh'] : []);
    });
  }
}

for (const change of ['removed', 'new-address', 'new-token', 'wrong-server']) {
  test('library rejects obsolete alternate read after ' + change, async () => {
    const client = withBackup(), p = view(), gate = h.deferred();
    h.queue.push(unavailable, identity(change === 'wrong-server' ? 'other' : 'server'), gate.promise);
    const pending = p.load(); await settlePage();
    if (change === 'removed') client.session.addresses = [];
    if (change === 'new-token') client.session.token = 'renewed';
    if (change === 'new-address') {
      client.session.server = 'https://other.invalid';
      client.session.addresses.push(client.session.server);
    }
    gate.resolve(h.response(records([row('obsolete')]))); await pending;
    assert.deepEqual(ids(p), []); assert.equal(h.requests.length, change === 'wrong-server' ? 2 : 3);
    assert.equal(p.busy, false);
  });
}

for (const area of ['library', 'search']) {
  test(area + ' preserves page offset when recovering on append', async () => {
    withBackup(); const p = area === 'library' ? view() : searchPage();
    h.queue.push(h.response(records([row('one')], 2)), unavailable, identity('server'), h.response(records([row('two')], 2)));
    await p.load(); await p.load(true);
    assert.equal(new URL(h.requests[3].url).searchParams.get('startIndex'), '1');
    assert.deepEqual(ids(p), ['one', 'two']); assert.equal(p.browseAppendFailed, false);
  });
}

for (const area of ['library', 'search']) {
  test(area + ' keeps the saved detail return through verified recovery', async () => {
    const client = withBackup(), p = area === 'library' ? onlineGrid(client).p : searchPage();
    p.discoveryVisible = true;
    const layouts = new Set(), jumps = [];
    const context = p.getUIContext?.();
    p.getUIContext = () => ({ ...context, getUIObserver: () => ({
      on(name, fn) { assert.equal(name, 'didLayout'); layouts.add(fn); },
      off(name, fn) { assert.equal(name, 'didLayout'); assert.ok(layouts.delete(fn)); }
    }) });
    p.libraryScroller = {
      getItemRect: () => ({ y: 102, height: 212 }),
      scrollToIndex: (...args) => jumps.push(args)
    };
    const reply = h.response(records([row('one'), row('two')]));
    h.queue.push(reply, unavailable, identity('server'), reply);
    await p.load();
    const saved = p.rememberBrowse(p.items[1], client);
    assert.ok(saved?.current());
    await p.load(false, false, saved);
    assert.equal(saved.current(), true); assert.deepEqual(ids(p), ['one', 'two']);
    assert.equal(h.requests.length, 4);
    [...layouts].forEach(fn => fn());
    assert.equal(layouts.size, 0);
    if (area === 'library') {
      assert.equal(jumps.length, 1);
      assert.deepEqual(jumps[0].slice(0, 3), [2, false, 'start']);
      assert.equal(jumps[0][3].extraOffset.value, -102);
    }
  });

  test(area + ' applies a source change made while locked on unlock', async () => {
    const client = h.activate(), p = area === 'library' ? view() : searchPage();
    const cached = { ...row('local'), Name: 'River' };
    A.snapshot = h.snapshot([cached], [library('movies')], [{ libraryId: 'lib', itemIds: ['local'] }]);
    h.queue.push(h.response(records([row('online')])));
    p.onPageShow(); await settlePage();
    assert.deepEqual(ids(p), ['online']);
    p.locked = true; p.catalogUpdated(); A.experience.update(s => { s.offline = true; });
    assert.deepEqual(ids(p), ['online']); assert.equal(p.offline, false);
    p.locked = false; p.catalogUpdated(); p.catalogUpdated(); await settlePage();
    p.onPageHide(); assert.equal(A.client, client);
    assert.deepEqual(ids(p), ['local']); assert.equal(p.usingCache, true); assert.equal(h.requests.length, 1);
  });
}

test('changing offline mode never submits a standalone search draft', async () => {
  h.activate(); const p = searchPage('');
  p.onPageShow(); await settlePage();
  const version = p.generation;
  for (const offline of [true, false]) {
    A.experience.update(s => { s.offline = offline; }); await settlePage();
    assert.equal(h.requests.length, 0); assert.equal(p.generation, version);
    assert.equal(p.search, 'unsent'); assert.equal(p.searchQuery, '');
  }
  p.onPageHide();
});

if (require.main === module) (async () => {
  for (const [name, fn] of tests) { h.reset(); await fn(); console.log('PASS ' + name); }
  console.log(`${tests.length} library page tests passed. Host files and controlled HTTP only.`);
})().catch(e => { console.error(e); process.exitCode = 1; });
