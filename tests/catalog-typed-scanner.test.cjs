// Real runner/generated HTTP decoder/SHA orchestration/store/publication and isolated files.
// HTTP, Harmony crypto and timezone APIs are explicit fixtures, not native/service acceptance.
const assert = require('node:assert/strict'), fs = require('node:fs'), path = require('node:path'), crypto = require('node:crypto');
const { spawnSync } = require('node:child_process');
const { setup, h, A, Store, Scanner, RUN, NEXT, io } = require('./catalog-resume-fixture.cjs');
const { CatalogRunner: Runner } = h.load('service/CatalogRunner.ets');
const { CatalogPeople } = h.load('utils/CatalogPeople.ts');
const { CatalogSystemCalendar } = h.load('service/CatalogSystemCalendar.ets');
const { CatalogFingerprint } = h.load('service/CatalogFingerprint.ets');
const tests = [], test = (name, run) => tests.push([name, run]);
const id = n => n.toString(16).padStart(32, '0'), dashed = n => id(n).replace(/^(........)(....)(....)(....)(............)$/, '$1-$2-$3-$4-$5');
const person = (name = 'Actor', role = 'Role') => ({ Id: id(8000), Name: name, Type: 'Actor', Role: role });
const movie = (n, extra = {}) => ({ Id: id(n), Name: 'Movie ' + n, Type: 'Movie', People: [person()], ...extra });
const library = (type = 'movies') => ({ Id: id(9000), Name: 'Library', Type: 'CollectionFolder', CollectionType: type });
function fixture(type = 'movies', items = [movie(1)]) {
  const f = setup(); let permitted = true, remaining = 80000, body;
  const options = { context: h.context, session: f.client.session, requestId: RUN, permit: () => permitted, allowed: async () => permitted,
    remainingMs: () => remaining, now: () => 1000, progress: f.context.progress };
  const requests = () => f.requests.filter(r => r.url.pathname.endsWith('/Items'));
  const provide = fn => { body = fn; };
  f.provider((url, request) => {
    if (url.pathname.endsWith('/System/Info/Public')) return f.response({ Id: 'server', ProductName: 'Jellyfin Server', Version: '10.10.0' });
    if (url.pathname.endsWith('/Users/Me')) return f.response({ Id: 'a' });
    if (url.pathname.endsWith('Views')) return f.response({ Items: [library(type)], TotalRecordCount: 1, StartIndex: 0 });
    if (body) return body(url, request);
    const start = Number(url.searchParams.get('startIndex')), kind = url.searchParams.get('includeItemTypes'), values = items.filter(i => i.Type === kind);
    return f.response({ Items: values.slice(start, start + 100), TotalRecordCount: values.length, StartIndex: start });
  });
  const run = async (requestId = RUN) => { const outcome = await Runner.run({ ...options, requestId }); if (outcome.snapshot) A.snapshot = outcome.snapshot; return outcome; };
  return { ...f, options, requests, provide, run, permit: value => { permitted = value; }, budget: value => { remaining = value; } };
}
test('confirmed removals survive a deferred typed scan, across UUID aliases and a new store', async () => {
  const f = fixture(), entered = h.deferred(), held = h.deferred();
  const rows = Array.from({ length: 101 }, (_, n) => movie(n + 1));
  f.provide(url => {
    if (url.searchParams.get('startIndex') === '0') {
      return f.response({ Items: rows.slice(0, 100), TotalRecordCount: 101, StartIndex: 0 });
    }
    entered.resolve();
    return held.promise;
  });
  const run = f.run();
  await entered.promise;
  const target = movie(1, { Id: dashed(1), CanDelete: true });
  f.client.detail = async () => target;
  f.client.removeItem = async value => assert.equal(value, target.Id);
  try {
    await A.deleteMedia(target);
    f.budget(0);
  } finally { held.resolve(f.response({ Items: rows.slice(100), TotalRecordCount: 101, StartIndex: 100 })); }
  const paused = await run;
  assert.equal(paused.state.phase, 'queued');
  assert.equal(paused.state.pageCount, 1);
  A.useClient(f.client);
  f.budget(80000);
  const resumed = await f.run();
  assert.ifError(resumed.error);
  assert.deepEqual(f.requests().map(r => r.url.searchParams.get('startIndex')), ['0', '100', '100']);
  assert.equal(resumed.state.phase, 'complete');
  assert.equal(resumed.state.processedItems, 101);
  assert.equal(resumed.state.publishedItems, 100);
  assert.equal(resumed.state.completion.movies, 100);
  const saved = A.local.snapshot();
  assert.deepEqual(saved.items.map(i => i.Id), rows.slice(1).map(i => i.Id));
  assert.deepEqual(saved.memberships[0].itemIds, rows.slice(1).map(i => i.Id));
  assert.deepEqual(saved.personCache.fingerprints.map(row => row.itemId), rows.slice(1).map(i => dashed(parseInt(i.Id, 16))));
  assert.equal(saved.actors[0].itemCount, 100);
  assert.equal(A.experience.snapshot().catalogTracking, undefined);
  f.store.request(NEXT, 1100);
  f.provide(() => f.response({ Items: [movie(1)], TotalRecordCount: 1, StartIndex: 0 }));
  const newer = await f.run(NEXT);
  assert.ifError(newer.error);
  assert.deepEqual(newer.snapshot.items.map(i => i.Id), [id(1)]);
});
test('a pending checkpoint cannot restore a deletion until a later complete scan publishes the movie', async () => {
  const f = fixture('movies', [movie(1), movie(2)]);
  assert.ifError((await f.run()).error);
  const target = movie(1, { Id: dashed(1), CanDelete: true });
  A.experience.update(s => {
    s.positions = [{ id: id(1), item: movie(1), ticks: 90000, revision: 14 }];
    s.pending = [{ id: target.Id, item: target, field: 'favorite', value: true, revision: 15 }];
  });
  f.client.detail = async () => target;
  f.client.removeItem = async () => {};
  await A.deleteMedia(target);
  f.store.request(NEXT, 1100);
  f.provide(() => f.response({ Items: [movie(2)], TotalRecordCount: 1, StartIndex: 0 }));
  assert.ifError((await f.run(NEXT)).error);
  A.useClient(f.client);
  assert.deepEqual(A.snapshot.items.map(i => i.Id), [id(2)]);
  assert.deepEqual(A.cachedFavorites(A.experience.snapshot()), []);
  const restored = '33333333-3333-4333-8333-333333333333';
  f.store.request(restored, 1200);
  f.provide(() => f.response({ Items: [movie(1, { Name: 'Restored' })], TotalRecordCount: 1, StartIndex: 0 }));
  assert.ifError((await f.run(restored)).error);
  A.useClient(f.client);
  assert.deepEqual(A.snapshot.items.map(i => i.Name), ['Restored']);
  assert.equal(A.snapshot.items[0].UserData.PlaybackPositionTicks, 90000);
  assert.equal(A.snapshot.items[0].UserData.IsFavorite, true);
  assert.equal(A.experience.snapshot().positions.length, 1);
  assert.equal(A.experience.snapshot().pending.length, 1);
  assert.equal(A.experience.snapshot().deletedSeedIds, undefined);
});
test('actual runner migrates the job and uses exact Movie100 requests with complete fingerprints and canonical cast', async () => {
  const f = fixture('movies', Array.from({ length: 101 }, (_, n) => movie(n + 1))), result = await f.run(); assert.ifError(result.error);
  assert.equal(result.state.phase, 'complete'); assert.equal(result.state.version, 2); assert.equal(result.snapshot.items.length, 101);
  assert.equal(result.snapshot.personCache.catalogComplete, true); assert.equal(result.snapshot.personCache.fingerprints.length, 101);
  assert.equal(result.snapshot.personCache.people.length, 1); assert.equal(result.snapshot.personCache.credits.length, 101);
  assert.deepEqual(f.requests().map(r => r.url.searchParams.get('startIndex')), ['0', '100']);
  for (const { url } of f.requests()) { assert.equal(url.searchParams.get('limit'), '100'); assert.equal(url.searchParams.get('includeItemTypes'), 'Movie'); assert.deepEqual(url.searchParams.getAll('fields'), ['People', 'Genres', 'Overview', 'DateCreated']); assert.equal(url.searchParams.has('enableUserData'), false); }
  const store = new Store(h.context, f.client.session), saved = store.readPage(result.state, 0); assert.equal(saved.signatures.length, 100);
  assert.deepEqual(saved.signatures, result.snapshot.personCache.fingerprints.slice(0, 100).map(row => row.signature));
});
test('TV scan requests each kind separately and persists one membership including empty kinds', async () => {
  const items = [movie(1, { Type: 'Series' }), movie(2, { Type: 'Episode', SeriesId: id(1), SeasonId: id(3) })], f = fixture('tvshows', items), result = await f.run(); assert.ifError(result.error);
  assert.deepEqual(f.requests().map(r => r.url.searchParams.get('includeItemTypes')), ['Series', 'Season', 'Episode']);
  assert.deepEqual(result.snapshot.memberships, [{ libraryId: id(9000), itemIds: [id(1), id(2)] }]);
  assert.equal(result.state.pageCount, 3); assert.equal(result.snapshot.personCache.credits.length, 1);
});
test('empty typed kinds confirm durable pages without emitting media progress', async () => {
  const f = fixture('tvshows', []), result = await f.run(); assert.ifError(result.error);
  assert.equal(result.state.phase, 'complete'); assert.equal(result.state.pageCount, 3); assert.equal(result.state.processedItems, 0);
  assert.deepEqual(f.progress, []); assert.deepEqual(result.snapshot.items, []); assert.deepEqual(result.snapshot.memberships, [{ libraryId: id(9000), itemIds: [] }]);
});
test('canonical metadata uses the first changed Actor within a page, then later changed pages in order', async () => {
  const items = Array.from({ length: 101 }, (_, n) => movie(n + 1, { People: [person(n === 0 ? 'First page first' : n === 100 ? 'Second page first' : 'Ignored later duplicate', 'Role ' + n)] }));
  const f = fixture('movies', items), result = await f.run(); assert.ifError(result.error);
  assert.equal(result.snapshot.personCache.people[0].Name, 'Second page first'); assert.equal(result.snapshot.items[0].People[0].Name, 'First page first');
  assert.equal(result.snapshot.personCache.credits.find(c => c.itemId === id(1)).role, 'Role 0'); assert.equal(result.snapshot.personCache.credits.find(c => c.itemId === id(101)).role, 'Role 100');
});
test('unchanged typed DTO does not restore removed canonical metadata, but an original Etag change does', async () => {
  const source = movie(1, { Etag: 'original' }), f = fixture('movies', [source]); assert.equal((await f.run()).state.phase, 'complete');
  const saved = f.local.snapshot(), canonical = new CatalogPeople(saved.personCache); canonical.remove(id(8000)); saved.personCache = canonical.snapshot(saved.items.map(i => i.Id)); saved.actors = []; f.local.saveCatalogSnapshot(saved);
  f.store.request(NEXT, 1100); const unchanged = await f.run(NEXT); assert.ifError(unchanged.error); assert.deepEqual(unchanged.snapshot.personCache.people, []); assert.deepEqual(unchanged.snapshot.personCache.credits, []);
  source.Etag = 'changed'; const third = '33333333-3333-4333-8333-333333333333'; f.store.request(third, 1200); const changed = await f.run(third); assert.ifError(changed.error); assert.equal(changed.snapshot.personCache.people[0].Name, 'Actor'); assert.equal(changed.snapshot.personCache.credits.length, 1);
});
test('a later incomplete typed page keeps the previous healthy catalog and durable edits', async () => {
  const f = fixture(), before = fs.readFileSync(f.file); A.experience.update(s => { s.pending.push({ id: 'film', field: 'favorite', value: true, revision: 3, item: f.movie }); }); const pending = JSON.stringify(A.experience.snapshot().pending);
  f.provide(url => { const start = Number(url.searchParams.get('startIndex')); return f.response({ Items: start ? [movie(101)] : Array.from({ length: 100 }, (_, n) => movie(n + 1)), TotalRecordCount: 102, StartIndex: start }); });
  const result = await f.run(); assert.equal(result.state.phase, 'failed'); assert.equal(result.state.issue, 'data'); assert.equal(result.error.message, 'sync_incomplete'); assert.equal(result.state.pageCount, 1);
  assert.deepEqual(fs.readFileSync(f.file), before); assert.equal(JSON.stringify(A.experience.snapshot().pending), pending);
});
test('a duplicate UUID disguised as another kind cannot overwrite confirmed staged media', async () => {
  const f = fixture('tvshows', [movie(1, { Type: 'Series' }), movie(1, { Id: dashed(1), Type: 'Season', SeriesId: id(2) })]), result = await f.run();
  assert.equal(result.state.phase, 'failed'); assert.equal(result.error.message, 'sync_incomplete'); assert.equal(result.state.kindIndex, 1); assert.equal(result.state.pageCount, 1); f.kept();
});
test('revocation during asynchronous SHA256 prevents page persistence and failure-counter updates', async () => {
  const f = fixture(), api = h.platform.get('@ohos.security.cryptoFramework'), create = api.createMd;
  api.createMd = algorithm => { const md = create(algorithm); return { ...md, async update(value) { await md.update(value); f.permit(false); } }; };
  try { const result = await f.run(); assert.equal(result.error.message, 'sync_cancelled'); assert.equal(result.state.phase, 'running'); assert.equal(result.state.pageCount, 0); assert.equal(result.state.failures, 0); f.kept(); } finally { api.createMd = create; }
});
test('legacy200 payloads are retained as evidence and never reused by the actual typed runner', async () => {
  const f = fixture(); f.store.update(RUN, s => { s.initialized = true; s.libraries = [{ ...h.library('legacy'), CollectionType: 'movies' }]; return true; });
  f.store.appendPage({ requestId: RUN, libraryIndex: 0, startIndex: 0, total: 201, items: Array.from({ length: 200 }, (_, n) => h.film('old-' + n)) }, 0, 150);
  const oldFile = path.join(f.local.directory, 'catalog-sync-' + RUN, 'page-0.json'), oldBytes = fs.readFileSync(oldFile), result = await f.run(); assert.ifError(result.error);
  assert.equal(result.state.phase, 'complete'); assert.deepEqual(result.snapshot.items.map(i => i.Id), [id(1)]); assert.equal(f.requests()[0].url.searchParams.get('startIndex'), '0'); assert.deepEqual(fs.readFileSync(oldFile), oldBytes);
});
test('platform calendar captures the system zone and rejects unknown region fallback', () => {
  const calendar = CatalogSystemCalendar.capture(), zone = new Intl.DateTimeFormat().resolvedOptions().timeZone;
  assert.equal(calendar.zone, zone); assert.equal(calendar.offsetAt('Unknown/Invalid', 0), undefined); assert.ok(Number.isInteger(calendar.offsetAt(zone, 0)));
});
test('SDK SHA256 adapter hashes UTF8 canonical wire bytes and checks ownership after each async operation', async () => {
  const input = 'jellyfin-sdk1.4.6-typed-v1\n{"Name":"演员 🎥","Id":"00000000-0000-0000-0000-000000000001"}'; let checks = 0;
  const digest = await CatalogFingerprint.digest(input, async () => { ++checks; }); assert.equal(digest, crypto.createHash('sha256').update(input, 'utf8').digest('hex')); assert.equal(checks, 3);
  await assert.rejects(() => CatalogFingerprint.digest('{"domain":"not typed"}', async () => {}), /api_response_invalid/);
});
test('completed catalog counters include retained canonical actors without visible works', async () => {
  const f = fixture(), saved = f.local.snapshot(), people = CatalogPeople.fromSnapshot(saved);
  people.applyPage([{ item: movie(7000, { People: [{ Id: id(8001), Name: 'Retained orphan', Type: 'Actor' }] }), signature: '2'.repeat(64) }]);
  saved.personCache = people.snapshot(); f.local.saveCatalogSnapshot(saved);
  const result = await f.run(); assert.ifError(result.error); assert.equal(result.snapshot.personCache.people.length, 2); assert.equal(result.snapshot.actors.length, 2); assert.equal(result.snapshot.actors.filter(a => a.itemCount > 0).length, 1); assert.equal(result.snapshot.actors.find(a => a.person.Id === id(8001)).itemCount, 0);
  assert.equal(result.state.publishedActors, 2); assert.equal(result.state.completion.actors, 2);
  const { actorProfiles, actorDetailProfile } = h.load('utils/Experience.ts');
  const restored = f.local.snapshot();
  for (const { items, personCache } of [result.snapshot, restored]) {
    assert.deepEqual(Array.from(actorProfiles(items, [], personCache), row => row.person.Id), [id(8000)]);
    assert.equal(actorDetailProfile(id(8001), items, [], new CatalogPeople(personCache)), undefined);
    assert.equal(personCache.people.length, 2);
  }
});
test('a cold host process resumes staged canonical people after a bounded materialization checkpoint', async () => {
  const f = fixture('movies', Array.from({ length: 101 }, (_, n) => movie(n + 1, { People: [person(n ? 'Later page' : 'Initial page', 'Role ' + n)] })));
  f.options.remainingMs = () => f.store.snapshot().pageCount >= 2 ? 0 : 80000;
  const pages = await f.run(); assert.equal(pages.state.phase, 'queued'); assert.equal(pages.state.pageCount, 2); f.kept();
  const read = io.readTextSync; let count = 0;
  io.readTextSync = (name, ...args) => { const value = read(name, ...args); if (/page-\d+\.json$/.test(name)) ++count; return value; };
  f.options.remainingMs = () => count >= 2 ? 0 : 80000;
  try { const partial = await f.run(); assert.equal(partial.state.phase, 'queued'); } finally { io.readTextSync = read; }
  const checkpoint = f.store.readMaterialization(f.store.snapshot()); assert.equal(checkpoint.cursor.pageCount, 1); assert.equal(checkpoint.personCache.fingerprints.length, 100); f.kept();
  const code = `const h=require('./tests/feature-regression.test.cjs');h.reset();h.context.filesDir=process.argv[1];const c=h.activate();h.platform.get('@ohos.net.http').createHttp=()=>({destroy(){},async request(address){const url=new URL(address);if(url.pathname.endsWith('/System/Info/Public'))return {responseCode:200,result:JSON.stringify({Id:'server',ProductName:'Jellyfin Server',Version:'10.10.0'})};if(url.pathname.endsWith('/Users/Me'))return {responseCode:200,result:JSON.stringify({Id:'a'})};throw Error('Cold resume must not request libraries or confirmed pages');}});const R=h.load('service/CatalogRunner.ets').CatalogRunner;R.run({context:h.context,session:c.session,requestId:process.argv[2],allowed:async()=>true,permit:()=>true,remainingMs:()=>80000,now:()=>2000,progress(){}}).then(r=>{if(r.error)throw r.error;console.log(JSON.stringify({phase:r.state.phase,items:r.snapshot.items.length,people:r.snapshot.personCache.people[0].Name,credits:r.snapshot.personCache.credits.length,fingerprints:r.snapshot.personCache.fingerprints.length}));}).catch(e=>{console.error(e);process.exitCode=1;});`;
  const result = spawnSync(process.execPath, ['-e', code, h.context.filesDir, RUN], { cwd: path.resolve(__dirname, '..'), encoding: 'utf8' }); assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(JSON.parse(result.stdout.trim().split('\n').at(-1)), { phase: 'complete', items: 101, people: 'Later page', credits: 101, fingerprints: 101 });
});
if (require.main === module) (async () => {
  for (const [name, run] of tests) { h.reset(); await run(); console.log('PASS ' + name); }
  console.log(tests.length + ' typed catalog scanner regressions passed. HTTP/crypto/timezone are explicit host fixtures; native and real Jellyfin remain separate.');
})().catch(error => { console.error(error); process.exitCode = 1; });
module.exports = tests;
