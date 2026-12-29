// Real Index lifecycle, Jellyfin query mapping and account files, with controlled responses.
const assert = require('node:assert/strict');
const h = require('./feature-regression.test.cjs');
const { AppService: A } = h.load('service/AppService.ets');
const tests = [], test = (name, fn) => tests.push([name, fn]);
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

for (const source of ['10.8.13', '10.10.0', 'offline', '503']) {
  for (const empty of [false, true]) test('directory filters unsupported libraries from ' + source + ', empty=' + empty, async () => {
    const client = h.activate();
    const incoming = empty ? hiddenViews : mixedViews;
    const online = source.startsWith('10.');
    A.snapshot = h.snapshot([row('unrelated')], online ? [h.library('cached')] : incoming);
    const before = structuredClone(A.snapshot.libraries);
    if (online) {
      client.api.setServerVersion(source);
      h.queue.push(h.response(records(incoming)));
    } else if (source === 'offline') {
      A.experience.update(s => { s.offline = true; });
    } else {
      h.queue.push({ responseCode: 503, result: '' });
    }
    const p = h.page({ tab: 2, locked: false, libraries: [h.library('stale')] });
    await p.load();
    assert.deepEqual(Array.from(p.libraries, item => item.Id), empty ? [] : visible);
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
    const client = h.activate(); client.api.setServerVersion(version);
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
for (const [version, collectionType, type, width, scale] of [
  ['10.8.13', 'movies', 'Movie', 360, 1], ['10.10.0', 'tvshows', 'Series', 760, 2],
  ['10.10.0', 'boxsets', 'BoxSet', 320, 1]
]) test('visible grid requests the next library page exactly once for ' + type, async () => {
  const c = h.activate(), next = h.deferred(); c.api.setServerVersion(version);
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

if (require.main === module) (async () => {
  for (const [name, fn] of tests) { h.reset(); await fn(); console.log('PASS ' + name); }
  console.log(`${tests.length} library page tests passed. Host files and controlled HTTP only.`);
})().catch(e => { console.error(e); process.exitCode = 1; });
