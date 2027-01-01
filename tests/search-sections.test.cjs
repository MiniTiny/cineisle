// Real query/page lifecycle methods with explicit HTTP fixtures. No native UI/server claim.
const assert = require('node:assert/strict');
const h = require('./feature-regression.test.cjs');
const { AppService } = h.load('service/AppService.ets');
const { searchPage, browseParams, cachedItems } = h.load('utils/Browse.ts');
const tests = [], test = (name, fn) => tests.push([name, fn]);
const item = (id, type = 'Movie', name = 'Island') => ({ Id: id, Type: type, Name: name,
  ...(type === 'Episode' ? { SeriesId: 'show', SeasonId: 'season' } : {}) });
const ids = values => Array.from(values, i => i.Id);
const value = (params, key) => params.find(p => p.key === key)?.value;
function page(props = {}) {
  h.activate(); return h.page({ locked: false, signedIn: true, mode: 'search', searchExpanded: true, search: 'Island', searchQuery: 'Island', ...props });
}
test('every same-name identity keeps its server order through page admission', () => {
  const values = searchPage([], [item('e', 'Episode'), item('m2'), item('s', 'Series'), item('m1')], 4);
  assert.deepEqual(ids(values), ['e', 'm2', 's', 'm1']);
});
for (const type of ['', 'Movie', 'Series', 'Episode']) test('server search type is query-scoped: ' + (type || 'all'), () => {
  const p = browseParams('search', ' Island ', '', '', 'DatePlayed', true, '', type);
  assert.equal(value(p, 'IncludeItemTypes'), type || 'Movie,Series,Episode');
  assert.equal(value(p, 'SearchTerm'), 'Island');
  assert.equal(p.some(param => param.key === 'SortBy' || param.key === 'SortOrder'), false);
  assert.equal(value(browseParams('favorites', '', '', '', '', false, '', type), 'IncludeItemTypes'), 'Movie,Series,Episode');
});
for (const version of ['10.8.13', '10.10.0']) for (const type of ['', 'Episode']) {
  test('search defers ordering to the server across a failed append and retry: ' + version + '/' + (type || 'all'), async () => {
    const p = page({ librarySort: 'CommunityRating', libraryDescending: true, searchType: type });
    AppService.client.useServerVersion(version);
    const rows = Array.from({ length: 61 }, (_, i) =>
      item('rank-' + i, type || ['Movie', 'Series', 'Episode'][i % 3], 'Island ' + String(100 - i).padStart(3, '0')));
    h.queue.push(h.response({ Items: rows.slice(0, 60), TotalRecordCount: 61 }),
      { responseCode: 503, result: '{}' }, h.response({ Items: rows.slice(60), TotalRecordCount: 61 }));
    await p.load();
    p.search = 'Unsubmitted';
    await p.load(true);
    assert.ok(p.message); assert.deepEqual(ids(p.items), ids(rows.slice(0, 60)));
    await p.load(true);
    assert.deepEqual(ids(p.items), ids(rows));
    const queries = h.requests.map(r => new URL(r.url).searchParams);
    assert.deepEqual(queries.map(q => q.get('startIndex')), ['0', '60', '60']);
    for (const q of queries) {
      assert.equal(q.has('sortBy'), false); assert.equal(q.has('sortOrder'), false);
      assert.equal(q.get('searchTerm'), 'Island'); assert.equal(q.get('limit'), '60');
      assert.deepEqual(q.getAll('includeItemTypes'), type ? ['Episode'] : ['Movie', 'Series', 'Episode']);
    }
  });
}
test('offline type and case-insensitive query filter the whole account cache', () => {
  const s = h.snapshot([item('m'), item('s', 'Series'), item('e', 'Episode'), item('other', 'Episode', 'Ocean')]);
  assert.deepEqual(ids(cachedItems(s, 'search', 'isLAND', '', '', 'SortName', false, 'Episode')), ['e']);
  assert.deepEqual(ids(cachedItems(s, 'search', 'Island', '', '', 'SortName', false, 'unsupported')), ['e', 'm', 's']);
});
test('page validation preserves raw loaded offset and admits final/empty results', () => {
  assert.deepEqual(ids(searchPage([item('m')], [item('e', 'Episode')], 2)), ['m', 'e']);
  assert.deepEqual(ids(searchPage([], [], 0)), []);
});
test('real generated HTTP query loads 60 then 1 with independent type sections', async () => {
  const p = page(); const values = Array.from({ length: 61 }, (_, i) => item('id' + i, ['Movie', 'Series', 'Episode'][i % 3]));
  h.queue.push(h.response({ Items: values.slice(0, 60), TotalRecordCount: 61 }), h.response({ Items: values.slice(60), TotalRecordCount: 61 }));
  await p.load(); assert.equal(p.items.length, 60); assert.equal(p.total, 61);
  await p.load(true); assert.equal(p.items.length, 61); assert.equal(p.total, 61);
  const url = new URL(h.requests.at(-1).url); assert.equal(url.searchParams.get('startIndex'), '60'); assert.equal(url.searchParams.get('limit'), '60');
  assert.equal(url.searchParams.get('searchTerm'), 'Island'); assert.deepEqual(['Movie', 'Series', 'Episode'].map(type => p.items.filter(i => i.Type === type).length), [21, 20, 20]);
});
for (const [name, current, incoming, total, type] of [
  ['duplicate page', [], [item('a'), item('a')], 2], ['overlap', [item('a')], [item('a')], 2],
  ['empty gap', [], [], 20], ['decreased count', [item('a')], [item('b')], 1],
  ['wrong type', [], [item('a')], 1, 'Episode'], ['unsupported type', [], [item('a', 'Person')], 1],
  ['invalid count', [], [item('a')], NaN]
]) test('broken search page is rejected: ' + name, () => assert.throws(() => searchPage(current, incoming, total, type), /api_response_invalid/));
test('append uses submitted query and a single global offset even after input is edited', async () => {
  const p = page({ search: 'Unsubmitted edit', items: [item('m')], total: 2 }); let params;
  AppService.client.items = async query => { params = query; return { Items: [item('e', 'Episode')], TotalRecordCount: 2 }; };
  await p.load(true);
  assert.equal(value(params, 'SearchTerm'), 'Island'); assert.equal(value(params, 'StartIndex'), '1');
  assert.equal(value(params, 'Limit'), '60'); assert.deepEqual(ids(p.items), ['m', 'e']);
});
test('changing type requests page zero and clears the previous type results', async () => {
  const p = page({ items: [item('m')], total: 200 }); let params;
  AppService.client.items = async query => { params = query; return { Items: [item('e', 'Episode')], TotalRecordCount: 61 }; };
  await p.changeSearchType(3);
  assert.equal(p.searchType, 'Episode'); assert.equal(value(params, 'IncludeItemTypes'), 'Episode');
  assert.equal(value(params, 'StartIndex'), '0'); assert.equal(p.total, 61); assert.deepEqual(ids(p.items), ['e']);
});
test('busy, PIN, signed-out and invalid type selections cannot issue a query', async () => {
  for (const props of [{ busy: true }, { locked: true }, { signedIn: false }]) {
    const p = page(props); let calls = 0; AppService.client.items = async () => { calls++; };
    await p.changeSearchType(3); assert.equal(calls, 0); assert.equal(p.searchType, '');
  }
  const p = page(); for (const index of [-1, 4, 1.1, NaN]) await p.changeSearchType(index);
  assert.equal(p.searchType, '');
});
test('failed/duplicate append keeps list and offset available for an exact retry', async () => {
  const p = page({ items: [item('m')], total: 2 }); const starts = []; let calls = 0;
  AppService.client.items = async params => { starts.push(value(params, 'StartIndex')); return { Items: [item(calls++ ? 'e' : 'm', calls > 1 ? 'Episode' : 'Movie')], TotalRecordCount: 2 }; };
  await p.load(true); assert.deepEqual(ids(p.items), ['m']); assert.equal(p.total, 2); assert.ok(p.message);
  await p.load(true); assert.deepEqual(ids(p.items), ['m', 'e']); assert.deepEqual(starts, ['1', '1']);
});
for (const action of ['hide', 'account', 'close', 'query']) test('late result cannot publish after ' + action, async () => {
  const p = page(); const pending = h.deferred(); AppService.client.items = () => pending.promise;
  const loading = p.load();
  if (action === 'hide') p.onPageHide();
  else if (action === 'account') h.activate('other');
  else if (action === 'close') p.switchTab(4);
  else { p.searchQuery = 'Ocean'; AppService.client.items = async () => ({ Items: [item('new')], TotalRecordCount: 1 }); await p.load(); }
  pending.resolve({ Items: [item('old')], TotalRecordCount: 1 }); await loading;
  assert.ok(!ids(p.items).includes('old')); if (action === 'query') assert.deepEqual(ids(p.items), ['new']);
});
test('manual offline type change uses cache without an HTTP request', async () => {
  const p = page(); AppService.snapshot = h.snapshot([item('m'), item('e', 'Episode')]);
  AppService.experience = { snapshot: () => ({ offline: true, pending: [], positions: [] }) };
  AppService.client.items = () => { throw new Error('must not query offline'); };
  await p.changeSearchType(3); assert.deepEqual(ids(p.items), ['e']); assert.equal(p.usingCache, true); assert.equal(p.total, 1);
});
test('account reset and closing search clear submitted query and type', () => {
  const p = page({ searchType: 'Episode' }); p.resetAccountState(); assert.equal(p.searchQuery, ''); assert.equal(p.searchType, '');
  p.searchQuery = 'Island'; p.searchType = 'Movie'; p.load = () => {}; p.switchTab(4); assert.equal(p.searchQuery, ''); assert.equal(p.searchType, '');
});
const target = '1a0759abbc3d4aa88113ceee812b5571', alias = '1A0759AB-BC3D-4AA8-8113-CEEE812B5571';
const tick = () => new Promise(setImmediate);
const result = (rows, total = rows.length) => ({ Items: rows, TotalRecordCount: total });
async function returning(searchOnly = false) {
  const p = page({ searchOnly, search: 'Draft', items: [item(target), item('keep')], total: 2 });
  const client = AppService.client, movie = { ...h.film(target), CanDelete: true };
  const gate = h.deferred(), reply = h.deferred(), reads = [];
  let writes = 0;
  client.detail = async () => movie;
  client.removeItem = async () => { ++writes; await gate.promise; };
  client.items = async params => { reads.push(params); return reply.promise; };
  p.onPageHide();
  const deletion = AppService.deleteMedia(movie);
  await tick(); assert.equal(writes, 1);
  p.onPageShow(); await tick();
  assert.equal(reads.length, 1);
  assert.equal(reads[0].some(param => param.key === 'SortBy' || param.key === 'SortOrder'), false);
  const remove = async (failed = false) => {
    if (failed) { gate.reject(Error('denied')); await assert.rejects(deletion, /denied/); }
    else { gate.resolve(); await deletion; }
    assert.equal(writes, 1);
  };
  const finish = async (rows, total = rows.length) => { reply.resolve(result(rows, total)); await tick(); assert.equal(p.busy, false); };
  const offsets = () => reads.map(params => value(params, 'StartIndex'));
  const next = (...pages) => {
    client.items = async params => {
      reads.push(params);
      const data = pages.shift();
      if (data instanceof Error) throw data;
      return data;
    };
  };
  return { p, remove, finish, next, offsets, reads, reply };
}
const orphan = id => ({ ...item(id, 'Episode'), SeasonId: undefined });

test('switching to a shorter offline result discards online gaps before local removal', async () => {
  const p = page();
  h.queue.push(h.response(result([item('a'), item('b'), item('c'), orphan('missing')], 5)));
  await p.load();
  assert.equal(p.total, 4);
  AppService.snapshot = h.snapshot([item('offline')]);
  AppService.experience.update(s => { s.offline = true; });
  await p.load(true);
  assert.equal(p.usingCache, true);
  assert.deepEqual(ids(p.items), ['offline']);
  assert.deepEqual(ids(p.browsePagination.remove(p.items, 'offline')), []);
  assert.equal(h.requests.length, 1);
});

test('search hides unlinked episodes after raw identity validation and keeps the retry position', async () => {
  const p = page();
  const skipped = [orphan(target), { ...item('self', 'Episode'), SeriesId: 'self' },
    { ...item('same', 'Episode'), SeasonId: 'show' }, { ...item('bad', 'Episode'), SeasonId: 'bad/path' },
    { ...item('empty', 'Episode'), SeriesId: '' }];
  const linked = { ...item('keep', 'Episode'), PlayAccess: 'None', LocationType: 'Virtual', UserData: { PlaybackPositionTicks: 42 } };
  h.queue.push(h.response(result([...skipped, linked], 7)), h.response(result([item(alias)], 7)),
    h.response(result([item('tail')], 7)));
  await p.load();
  assert.deepEqual(ids(p.items), ['keep']); assert.equal(p.total, 2);
  assert.equal(p.items[0].PlayAccess, 'None'); assert.equal(p.items[0].MissingEpisode, true);
  assert.equal(p.items[0].UserData.PlaybackPositionTicks, 42);
  await p.load(true);
  assert.ok(p.message); assert.deepEqual(ids(p.items), ['keep']); assert.equal(p.total, 2);
  await p.load(true);
  assert.deepEqual(ids(p.items), ['keep', 'tail']); assert.equal(p.total, 2);
  assert.deepEqual(h.requests.map(r => new URL(r.url).searchParams.get('startIndex')), ['0', '6', '6']);
});

for (const removeFirst of [false, true]) test('only a confirmed deletion shifts a search with missing parents, remove first=' + removeFirst, async () => {
  const { p, remove, finish, next, offsets } = await returning();
  if (removeFirst) await remove();
  await finish([item(alias), orphan('missing'), item('keep')], 4);
  if (!removeFirst) await remove();
  assert.deepEqual(ids(p.items), ['keep']); assert.equal(p.total, 2);
  next(result([], 3), Error('retry'), result([], 3), result([item('tail', 'Episode')], 3));
  await p.load(true);
  assert.ok(p.message); assert.deepEqual(ids(p.items), ['keep']);
  await p.load(true);
  assert.deepEqual(offsets(), ['0', '3', '2', '3', '2']);
  assert.deepEqual(ids(p.items), ['keep', 'tail']); assert.equal(p.total, 2);
  p.onPageHide();
});

for (const offline of [false, true]) test('cache projection omits invalid parent IDs without modifying the snapshot, offline=' + offline, async () => {
  const p = page({ searchType: 'Episode' });
  AppService.snapshot = h.snapshot([orphan('missing'), item('e', 'Episode'), item('movie'),
    { ...item(alias, 'Episode'), SeasonId: target }, { ...item('bad', 'Episode'), SeriesId: target, SeasonId: alias }]);
  const before = JSON.stringify(AppService.snapshot);
  AppService.experience.update(s => { s.offline = offline; });
  if (!offline) h.queue.push({ responseCode: 503, result: '{}' });
  await p.load();
  assert.equal(h.requests.length, offline ? 0 : 1); assert.equal(p.usingCache, true);
  assert.deepEqual(ids(p.items), ['e']); assert.equal(p.total, 1);
  assert.equal(JSON.stringify(AppService.snapshot), before);
});

for (const standalone of [false, true]) for (const resultFirst of [false, true]) {
  test('return to search during DELETE standalone=' + standalone + ', result first=' + resultFirst, async () => {
    const { p, remove, finish, next, offsets } = await returning(standalone);
    const rows = [item(alias), item('keep')];
    if (resultFirst) { await finish(rows); assert.deepEqual(ids(p.items), [alias, 'keep']); }
    await remove();
    if (!resultFirst) await finish(rows);
    assert.deepEqual(ids(p.items), ['keep']); assert.equal(p.total, 1); assert.equal(p.message, '');
    assert.equal(p.search, 'Draft'); assert.equal(p.searchQuery, 'Island');
    assert.deepEqual(offsets(), ['0']);
    next(result(rows)); await p.load();
    assert.deepEqual(ids(p.items), [alias, 'keep']); assert.equal(p.total, 2);
    p.onPageHide();
  });
}
test('a rejected removal cannot hide a returned card or change its total', async () => {
  const { p, remove, finish } = await returning();
  await remove(true); await finish([item(alias)]);
  assert.deepEqual(ids(p.items), [alias]); assert.equal(p.total, 1); p.onPageHide();
});
for (const shifted of [false, true]) test('short search page follows the original offset, server shifted=' + shifted, async () => {
  const { p, remove, finish, next, offsets, reads } = await returning();
  await remove(); await finish([item(alias), item('keep')], 3);
  assert.deepEqual(ids(p.items), ['keep']); assert.equal(p.total, 2);
  const tail = item('tail', 'Episode');
  if (shifted) next(result([], 2), result([tail], 2));
  else next(result([tail], 3));
  await p.load(true);
  assert.equal(p.message, ''); assert.deepEqual(ids(p.items), ['keep', 'tail']); assert.equal(p.total, 2);
  assert.deepEqual(offsets(), shifted ? ['0', '2', '1'] : ['0', '2']);
  assert.ok(reads.every(q => value(q, 'SearchTerm') === 'Island' && value(q, 'Limit') === '60'));
  p.onPageHide();
});
test('a removed-only page still advances and a duplicate UUID alias fails before filtering', async () => {
  const { p, remove, finish, next, offsets } = await returning();
  await remove(); await finish([item(alias)], 2);
  assert.equal(p.total, 1); assert.deepEqual(ids(p.items), []);
  next(result([item(target)], 2), result([item('tail')], 2));
  await p.load(true); assert.ok(p.message); assert.deepEqual(ids(p.items), []); assert.equal(p.total, 1);
  await p.load(true); assert.deepEqual(offsets(), ['0', '1', '1']); assert.deepEqual(ids(p.items), ['tail']); assert.equal(p.total, 1);
  p.onPageHide();
});
test('a deletion not seen in the prefix only changes the total if the old page includes it', async () => {
  const { p, remove, finish, next, offsets } = await returning();
  await finish([item('keep')], 3); await remove(); assert.equal(p.total, 3);
  next(result([item(alias), item('tail')], 3));
  await p.load(true); assert.deepEqual(ids(p.items), ['keep', 'tail']); assert.equal(p.total, 2);
  assert.deepEqual(offsets(), ['0', '1']); p.onPageHide();
});
test('a failed offset correction keeps the raw position and permits a clean retry', async () => {
  const { p, remove, finish, next, offsets } = await returning();
  await remove(); await finish([item(alias), item('keep')], 3);
  next(result([], 2), Error('unavailable'), result([], 2), result([item('tail')], 2));
  await p.load(true); assert.ok(p.message); assert.deepEqual(ids(p.items), ['keep']); assert.equal(p.total, 2);
  await p.load(true); assert.deepEqual(ids(p.items), ['keep', 'tail']); assert.equal(p.message, '');
  assert.deepEqual(offsets(), ['0', '2', '1', '2', '1']); p.onPageHide();
});
for (const loss of ['hide', 'account', 'type']) test('a shifted append cannot publish after ' + loss, async () => {
  const { p, remove, finish, next, offsets } = await returning(true);
  await remove(); await finish([item(alias), item('keep')], 3);
  const gate = h.deferred(); next(result([], 2), gate.promise, result([item('new', 'Episode')]));
  const loading = p.load(true); await tick(); assert.deepEqual(offsets(), ['0', '2', '1']);
  if (loss === 'hide') p.onPageHide();
  else if (loss === 'account') h.activate('another');
  else { p.searchType = 'Episode'; await p.load(); }
  gate.resolve(result([item('tail')], 2)); await loading;
  if (loss === 'account') {
    assert.deepEqual(ids(p.items), []); assert.equal(p.total, 0); assert.equal(p.searchQuery, '');
  } else assert.deepEqual(ids(p.items), loss === 'type' ? ['new'] : ['keep']);
  p.onPageHide();
});
for (const status of [403, 503]) test('a failed return after deletion respects cache policy: ' + status, async () => {
  const { p, remove, reply } = await returning(true);
  await remove();
  // Simulate an old cache still available after the confirmed write.
  AppService.snapshot = h.snapshot([item(alias), item('keep')]);
  reply.reject(Object.assign(Error('http_' + status), { status }));
  await tick(); assert.equal(p.busy, false);
  assert.equal(p.usingCache, status === 503);
  assert.deepEqual(ids(p.items), status === 503 ? ['keep'] : []);
  assert.equal(p.total, status === 503 ? 1 : 0);
  if (status === 403) assert.ok(p.browseError);
  p.onPageHide();
});
test('an append already in flight is reconciled when its prefix loses a card', async () => {
  const { p, remove, finish, next, offsets } = await returning();
  await finish([item(alias), item('keep')], 3);
  const gate = h.deferred(); next(gate.promise);
  const loading = p.load(true); await tick();
  await remove(); assert.deepEqual(ids(p.items), ['keep']); assert.equal(p.total, 2);
  gate.resolve(result([item('tail')], 3)); await loading;
  assert.deepEqual(ids(p.items), ['keep', 'tail']); assert.equal(p.total, 2);
  assert.deepEqual(offsets(), ['0', '2']); p.onPageHide();
});
test('a malformed shortened page cannot trigger a second read or consume the offset', async () => {
  const { p, remove, finish, next, offsets } = await returning();
  await remove(); await finish([item(alias), item('keep')], 4);
  next(result([item(target)], 3), result([item('next'), item('last')], 4));
  await p.load(true); assert.ok(p.message); assert.deepEqual(offsets(), ['0', '2']);
  await p.load(true); assert.deepEqual(ids(p.items), ['keep', 'next', 'last']);
  assert.deepEqual(offsets(), ['0', '2', '2']); p.onPageHide();
});
test('UUID aliases are rejected within and across pages while opaque identifiers remain distinct', () => {
  assert.throws(() => searchPage([], [item(alias), item(target)], 2), /api_response_invalid/);
  assert.throws(() => searchPage([item(target)], [item(alias)], 2), /api_response_invalid/);
  assert.deepEqual(ids(searchPage([], [item('KEY'), item('key')], 2)), ['KEY', 'key']);
});
if (require.main === module) (async () => {
  for (const [name, fn] of tests) { h.reset(); await fn(); console.log('PASS ' + name); }
  console.log(`${tests.length} search section regressions passed. Explicit HTTP/cache fixtures do not prove native layouts or real Jellyfin.`);
})().catch(e => { console.error(e); process.exitCode = 1; });
