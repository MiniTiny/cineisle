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

if (require.main === module) (async () => {
  for (const [name, fn] of tests) { h.reset(); await fn(); console.log('PASS ' + name); }
  console.log(`${tests.length} library page tests passed. Host files and controlled HTTP only.`);
})().catch(e => { console.error(e); process.exitCode = 1; });
