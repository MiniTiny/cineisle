// Actual canonical readers, LocalStore/REST and ArkUI compiler. HTTP/OS fixtures are explicit.
const assert = require('node:assert/strict'), fs = require('node:fs'), path = require('node:path');
const h = require('./feature-regression.test.cjs');
const { AppService: A } = h.load('service/AppService.ets');
const { CatalogPeople } = h.load('utils/CatalogPeople.ts');
const { CachedCatalog } = h.load('utils/CachedCatalog.ts');
const { rankActors } = h.load('utils/Protocol.ts');
const { actorProfiles, actorDetailProfile, discovery } = h.load('utils/Experience.ts');
const { CachedRecommendations } = h.load('utils/CachedRecommendations.ts');
const { cachedItems } = h.load('utils/Browse.ts');
const { loadDetail } = h.load('service/DetailData.ets');
const { LocalStore } = h.load('service/LocalStore.ets');
const { JellyfinClient } = h.load('service/JellyfinClient.ets');
const network = h.load('utils/NetworkOptions.ts');
const tests = [], test = (name, run) => tests.push([name, run]);
const plain = value => JSON.parse(JSON.stringify(value));
// Opaque signatures isolate reader/state behavior; these do not implement or validate the pending DTO codec.
const FIRST = 'a'.repeat(64), SECOND = 'b'.repeat(64), NEXT = 'c'.repeat(64);
const person = (name, role, id = 'p') => ({ Id: id, Name: name, Type: 'Actor', Role: role, PrimaryImageTag: name + '-image' });
const movie = (id, cast, extra = {}) => ({ ...h.film(id, cast), DateCreated: id === 'B' ? '2026-01-01T00:00:00Z' : '2020-01-01T00:00:00Z', ...extra });
function data(partial = false) {
  const items = [movie('A', [person('Old A', 'A role'), { Id: 'director', Name: 'Keep director', Type: 'Director' }], { UserData: { Played: false, PlayCount: 2 } }),
    movie('B', [person('Current P', 'B role')], { UserData: { Played: false, PlayCount: 3 } })];
  const people = new CatalogPeople(); people.applyPage([{ item: items[0], signature: FIRST }]); people.applyPage([{ item: items[1], signature: SECOND }]);
  if (partial) {
    people.remove('p'); items[0] = movie('A', [person('Updated A', 'New A role')], { UserData: { Played: false, PlayCount: 2 } });
    people.applyPage([{ item: items[0], signature: NEXT }, { item: items[1], signature: SECOND }]);
  }
  const snapshot = h.snapshot(items, [h.library('lib')], [{ libraryId: 'lib', itemIds: ['A', 'B'] }]);
  snapshot.personCache = people.snapshot(['A', 'B']); snapshot.actors = rankActors(items, snapshot.personCache); return snapshot;
}
function seed(partial = false) {
  const options = new network.NetworkOptions(); options.autoCache = true; network.NetworkPolicy.publish(options);
  h.activate(); const snapshot = data(partial); A.local.saveCatalogSnapshot(snapshot); const client = h.activate();
  A.experience.update(s => { s.offline = true; s.follows = [{ id: 'p', acknowledged: [] }]; });
  return { client, local: A.local, snapshot: A.snapshot };
}
const ids = rows => Array.from(rows, row => row.Id);
const file = local => path.join(local.directory, 'library.json');
const sdk = () => require('./brand-forms.test.cjs');
function form(name, overrides = {}) {
  return sdk().render(name, { appService: A, networkOptionsModule: network, locked: false, ready: true, signedIn: true,
    discoveryVisible: true, sessionClient: A.client, person: { Id: 'p', Name: 'Old route' }, ...overrides });
}

test('membership reads validate credits once without copying people or rebuilding the credit index', () => {
  const snapshot = data(), { credits } = snapshot.personCache, copy = CatalogPeople.copyPerson;
  let copies = 0, reads = 0;
  for (const credit of credits) {
    const type = credit.itemType;
    Object.defineProperty(credit, 'itemType', { enumerable: true, get() { reads++; return type; } });
  }
  try {
    CatalogPeople.copyPerson = p => { copies++; return copy(p); };
    assert.deepEqual(ids(CachedCatalog.items(snapshot)), ['A', 'B']);
    assert.deepEqual({ copies, reads }, { copies: 0, reads: credits.length });
  } finally { CatalogPeople.copyPerson = copy; }
});
test('membership and full person index agree on UUID aliases and distinct opaque ids', () => {
  const snapshot = data(), id = 'aa112233-4455-6677-8899-aabbccddeeff', alias = id.replaceAll('-', '').toUpperCase();
  snapshot.items.push(movie('a', []), movie(alias, []));
  snapshot.personCache.fingerprints.push({ itemId: id, signature: FIRST });
  const indexed = new CatalogPeople(snapshot.personCache), rows = CachedCatalog.items(snapshot);
  assert.deepEqual(ids(rows), ['A', 'B', alias]); assert.deepEqual(rows, indexed.visibleItems(snapshot.items));
  snapshot.personCache.fingerprints.pop();
  assert.deepEqual(ids(CachedCatalog.items(snapshot)), ['A', 'B']);
  assert.deepEqual(ids(CachedCatalog.items(snapshot, undefined, indexed)), ['A', 'B', alias]);
});
test('partial and legacy catalogs retain items without fingerprints', () => {
  const snapshot = data(); snapshot.personCache.fingerprints = [];
  for (const complete of [false, undefined]) {
    snapshot.personCache.catalogComplete = complete;
    assert.equal(CachedCatalog.items(snapshot), snapshot.items);
  }
  delete snapshot.personCache; assert.equal(CachedCatalog.items(snapshot), snapshot.items);
});
test('membership reads still reject corrupt person state even for partial catalogs', () => {
  for (const complete of [true, false]) {
    for (const damage of [s => s.version++, s => s.catalogComplete = 1, s => s.people[0].Name = null,
      s => s.credits[0].personId = 'missing', s => s.credits[0].role = 2,
      s => s.fingerprints[0].signature = 'bad', s => s.fingerprints.push(s.fingerprints[0])]) {
      const snapshot = data(); snapshot.personCache.catalogComplete = complete; damage(snapshot.personCache);
      assert.throws(() => CachedCatalog.items(snapshot), /catalog_sync_state_invalid/);
    }
  }
});
test('local favorite edits overlay members without reviving absent titles or changing the source', () => {
  const snapshot = data(); snapshot.personCache = new CatalogPeople(snapshot.personCache).snapshot(['A']);
  const before = JSON.stringify(snapshot);
  const pending = snapshot.items.map((item, i) => ({ id: item.Id, field: 'favorite', value: true, revision: i + 1, item }));
  const rows = CachedCatalog.items(snapshot, { pending, positions: [] });
  assert.deepEqual(ids(rows), ['A']); assert.equal(rows[0].UserData.IsFavorite, true);
  assert.equal(JSON.stringify(snapshot), before);
});

test('summary and profile readers use canonical names with current per-work statistics', () => {
  const snapshot = data(), actors = rankActors(snapshot.items, snapshot.personCache), profiles = actorProfiles(snapshot.items, [], snapshot.personCache);
  assert.equal(actors[0].person.Name, 'Current P'); assert.equal(actors[0].person.Role, 'B role'); assert.equal(actors[0].itemCount, 2); assert.equal(actors[0].playCount, 5);
  assert.equal(profiles[0].person.Name, 'Current P'); assert.deepEqual(ids(profiles[0].works), ['A', 'B']); assert.equal(profiles[0].playCount, 5);
});
test('independent associations exclude unchanged B after only A recreates a removed person', () => {
  const snapshot = data(true), profiles = actorProfiles(snapshot.items, [], snapshot.personCache);
  assert.equal(profiles[0].person.Name, 'Updated A'); assert.deepEqual(ids(profiles[0].works), ['A']); assert.equal(rankActors(snapshot.items, snapshot.personCache)[0].itemCount, 1);
  assert.deepEqual(ids(cachedItems(snapshot, '', '', '', 'p')), ['A']); assert.equal(snapshot.items[1].People[0].Id, 'p');
});
test('a complete catalog hides an episode-only actor without losing metadata, counters or recommendations', () => {
  const snapshot = data(), people = new CatalogPeople(snapshot.personCache);
  people.applyPage([{ item: movie('episode', [person('Orphan', undefined, 'orphan')], { Type: 'Episode' }), signature: NEXT }]); snapshot.personCache = people.snapshot(['A', 'B']);
  const index = new CatalogPeople(snapshot.personCache), before = JSON.stringify(snapshot);
  assert.equal(index.person('orphan').Name, 'Orphan');
  assert.deepEqual(Array.from(rankActors(snapshot.items, snapshot.personCache), a => [a.person.Id, a.itemCount]), [['p', 2], ['orphan', 0]]);
  assert.deepEqual(Array.from(actorProfiles(snapshot.items, [], snapshot.personCache), p => p.person.Id), ['p']);
  assert.equal(actorDetailProfile('orphan', snapshot.items, [], index), undefined);
  assert.equal(JSON.stringify(snapshot), before);
  assert.deepEqual(ids(CachedRecommendations.select(snapshot, undefined, true).items).sort(), ['A', 'B']);
});
test('unscoped indexes still expose people without works in both the list and detail', () => {
  for (const complete of [false, undefined]) {
    const people = new CatalogPeople();
    people.applyPage([{ item: movie('episode', [person('Orphan', undefined, 'orphan')], { Type: 'Episode' }), signature: NEXT }]);
    const state = people.snapshot();
    if (complete !== undefined) state.catalogComplete = complete;
    const [orphan] = actorProfiles([], [], state);
    assert.equal(orphan.person.Name, 'Orphan');
    assert.deepEqual(orphan.works, []);
    assert.deepEqual(actorDetailProfile('orphan', [], [], new CatalogPeople(state)), orphan);
  }
});
test('complete profiles need a current matching work even if prior credits, raw cast and follows remain', () => {
  const movieId = '0123456789abcdef0123456789abcdef', alias = '01234567-89AB-CDEF-0123-456789ABCDEF';
  const lead = person('Lead', 'Guest'), film = movie(movieId, [lead]), series = movie('series', [lead], { Type: 'Series' });
  const people = new CatalogPeople();
  people.applyPage([{ item: film, signature: FIRST }, { item: series, signature: SECOND }]);
  const follows = [{ id: 'p', acknowledged: [alias] }];
  const check = (state, items, expected) => {
    const before = JSON.stringify([state, items, follows]);
    const list = actorProfiles(items, follows, state);
    const detail = actorDetailProfile('p', items, follows, new CatalogPeople(state));
    assert.equal(list.length, expected.length ? 1 : 0);
    assert.deepEqual(detail, list[0]);
    if (expected.length) {
      assert.deepEqual(ids(detail.works), expected);
      assert.equal(detail.followed, true);
      assert.equal(detail.newCount, expected.includes('series') ? 1 : 0);
    }
    assert.equal(JSON.stringify([state, items, follows]), before);
  };
  const empty = people.snapshot([]);
  assert.equal(empty.credits.length, 2);
  check(empty, [film, series], []);
  check(people.snapshot([movieId]), [], []);
  check(people.snapshot([movieId]), [{ ...film, Type: 'Series' }], []);
  check(people.snapshot([movieId]), [{ ...film, Id: alias }, film, series], [alias]);
  check(people.snapshot(['series']), [film, series], ['series']);
  people.applyPage([{ item: { ...film, People: [] }, signature: NEXT }]);
  check(people.snapshot([movieId]), [film, series], []);
  people.applyPage([{ item: film, signature: FIRST }]);
  check(people.snapshot([movieId, 'series']), [film, series], [movieId, 'series']);
});
test('explicit empty metadata suppresses stale nested actor credits in every cached ranking', () => {
  const snapshot = data(), people = new CatalogPeople(snapshot.personCache); people.remove(); snapshot.personCache = people.snapshot();
  assert.deepEqual(rankActors(snapshot.items, snapshot.personCache), []); assert.deepEqual(actorProfiles(snapshot.items, [], snapshot.personCache), []);
  assert.deepEqual(cachedItems(snapshot, '', '', '', 'p'), []);
  const ranked = CachedRecommendations.select(snapshot, { follows: [{ id: 'p' }], pending: [], positions: [] }, true); assert.deepEqual(ranked.discoveries.map(x => x.score), [0, 0]);
});
test('legacy caches without authoritative metadata keep the original nested-credit behavior', () => {
  const snapshot = data(); delete snapshot.personCache; snapshot.actors = rankActors(snapshot.items);
  assert.equal(actorProfiles(snapshot.items)[0].person.Name, 'Old A'); assert.equal(snapshot.actors[0].person.Name, 'Old A'); assert.deepEqual(ids(cachedItems(snapshot, '', '', '', 'p')), ['A', 'B']);
});
test('cached discovery scores only current associations with current canonical names', () => {
  const snapshot = data(true), result = CachedRecommendations.select(snapshot, { follows: [{ id: 'p' }], pending: [], positions: [] }, true);
  assert.deepEqual(ids(result.items), ['A', 'B']); assert.deepEqual(result.discoveries.map(x => x.score), [4, 0]); assert.deepEqual(result.discoveries[0].actors, ['Updated A']);
});
test('online cached fallback retains remote candidate metadata and excludes a cleared B association', () => {
  const snapshot = data(true), candidates = [movie('B', [], { Name: 'Remote B' }), movie('A', [], { Name: 'Remote A' })];
  const result = discovery(candidates, snapshot.items, [{ id: 'p' }], [], snapshot.personCache);
  assert.deepEqual(result.map(x => [x.item.Name, x.score]), [['Remote A', 4], ['Remote B', 0]]); assert.deepEqual(result[0].actors, ['Updated A']);
});
test('live followed credits across roles take priority even when the cache association is absent', () => {
  const snapshot = data(true), remote = movie('B', [{ Id: 'p', Name: 'Live director', Type: 'Director' }]);
  const result = discovery([remote], snapshot.items, [{ id: 'p' }], [], snapshot.personCache); assert.deepEqual(result[0].actors, ['Live director']); assert.equal(result[0].score, 4);
});
test('current catalog fingerprints prevent stale input items from restoring actor works or cached candidates', () => {
  const snapshot = data(), people = new CatalogPeople(snapshot.personCache); snapshot.personCache = people.snapshot(['A']);
  assert.equal(rankActors(snapshot.items, snapshot.personCache)[0].itemCount, 1); assert.deepEqual(ids(actorProfiles(snapshot.items, [], snapshot.personCache)[0].works), ['A']);
  assert.deepEqual(ids(CachedRecommendations.select(snapshot, undefined, true).items), ['A']); assert.deepEqual(ids(cachedItems(snapshot, '', '', '', 'p')), ['A']);
});
test('cached display projection uses canonical names and each work role without rewriting stored credits', () => {
  const snapshot = data(), raw = JSON.stringify(snapshot.items), people = new CatalogPeople(snapshot.personCache), projected = people.cachedView(snapshot.items[0]);
  assert.equal(projected.People.find(x => x.Type === 'Actor').Name, 'Current P'); assert.equal(projected.People.find(x => x.Type === 'Actor').Role, 'A role'); assert.equal(projected.People.find(x => x.Type === 'Director').Name, 'Keep director');
  assert.equal(JSON.stringify(snapshot.items), raw); assert.notStrictEqual(projected, snapshot.items[0]);
});
test('an absent work role never inherits a canonical role from another work', () => {
  const snapshot = data(), people = new CatalogPeople(snapshot.personCache), item = movie('A', [person('Old A', undefined)]);
  people.applyPage([{ item, signature: NEXT }]); people.applyPage([{ item: movie('B', [person('Current again', 'B role')]), signature: FIRST }]);
  assert.equal(people.person('p').Role, 'B role'); assert.equal(people.actorsFor(item)[0].Role, undefined);
});
test('offline detail reads projected canonical cast and preserves the raw catalog file', async () => {
  const { client, local } = seed(), before = fs.readFileSync(file(local), 'utf8'); const detail = await loadDetail(client, 'A');
  assert.equal(detail.offline, true); assert.equal(detail.item.People.find(x => x.Type === 'Actor').Name, 'Current P'); assert.equal(detail.item.People.find(x => x.Type === 'Actor').Role, 'A role');
  assert.equal(fs.readFileSync(file(local), 'utf8'), before); assert.equal(h.requests.length, 0);
});
test('network fallback detail does not revive a cleared association from raw cached People', async () => {
  const { client } = seed(true); A.experience.update(s => { s.offline = false; }); h.queue.push({ responseCode: 503, result: JSON.stringify({ Message: 'fixture unavailable' }) });
  const detail = await loadDetail(client, 'B'); assert.equal(detail.offline, true); assert.equal(detail.item.People.filter(x => x.Type === 'Actor').length, 0); assert.ok(detail.warning.includes('503'));
});
for (const version of ['10.8.9', '10.10.0']) test('live detail credits remain remote on ' + version, async () => {
  seed(); const client = new JellyfinClient({ ...A.client.session }, version); A.useClient(client); A.experience.update(s => { s.offline = false; });
  h.queue.push(h.response(movie('A', [person('Live person', 'Live role')], { Name: 'Live movie' })));
  const detail = await loadDetail(client, 'A'); assert.equal(detail.offline, false); assert.equal(detail.item.Name, 'Live movie'); assert.equal(detail.item.People[0].Name, 'Live person'); assert.equal(detail.item.People[0].Role, 'Live role'); assert.equal(h.requests.length, 1);
});
test('actual SDK Index refresh displays canonical profiles instead of stale cached summaries', () => {
  seed(true); A.snapshot.actors = []; const f = form('Index', { tab: 3 }); f.view.refreshActors();
  assert.equal(f.view.profiles.length, 1); assert.equal(f.view.profiles[0].person.Name, 'Updated A'); assert.deepEqual(ids(f.view.profiles[0].works), ['A']);
});
test('actual SDK offline actor refresh joins authoritative work links and per-work roles', async () => {
  seed(true); const f = form('Actor'); await f.view.refresh();
  assert.deepEqual(ids(f.view.works), ['A']); assert.equal(f.view.person.Name, 'Updated A'); assert.equal(f.view.role(f.view.works[0]), 'New A role'); assert.equal(f.view.profile.person.Name, 'Updated A'); assert.equal(h.requests.length, 0);
});
test('an open actor page refresh cannot reintroduce a person removed while it was hidden', async () => {
  seed(); const f = form('Actor'); await f.view.refresh(); const before = JSON.stringify(A.snapshot.items); await A.removeActorCache('p'); f.view.onPageShow();
  assert.deepEqual(ids(f.view.works), []); assert.equal(f.view.profile, undefined); assert.equal(JSON.stringify(A.snapshot.items), before); assert.equal(h.requests.length, 0);
});
test('actual SDK live actor works retain live metadata and roles after local user-data refresh', async () => {
  seed(); A.experience.update(s => { s.offline = false; }); let options = new network.NetworkOptions(); options.autoCache = false; network.NetworkPolicy.publish(options);
  h.queue.push(h.response({ Id: 'p', Name: 'Live biography', Type: 'Person' }), h.response({ Items: [movie('A', [person('Live cast', 'Live work role')], { Name: 'Remote work' })], TotalRecordCount: 1 }));
  const f = form('Actor'); await f.view.refresh(); assert.equal(f.view.person.Name, 'Live biography'); assert.equal(f.view.role(f.view.works[0]), 'Live work role');
  options = new network.NetworkOptions(); options.autoCache = true; network.NetworkPolicy.publish(options); A.snapshot.items[0].UserData.IsFavorite = true; f.view.onPageShow();
  assert.equal(f.view.works[0].Name, 'Remote work'); assert.equal(f.view.role(f.view.works[0]), 'Live work role'); assert.equal(f.view.works[0].UserData.IsFavorite, true);
});
test('ordinary mirror writes preserve newer canonical data remote metadata and untouched user fields', () => {
  const { local } = seed(), stale = plain(A.snapshot), current = local.snapshot(), people = new CatalogPeople(current.personCache);
  current.syncedAt = 777; current.items[1].Name = 'New remote name'; current.items[1].UserData.IsFavorite = true;
  people.applyPage([{ item: movie('B', [person('Newest canonical', 'New role')]), signature: NEXT }]); current.personCache = people.snapshot(['A', 'B']); local.saveCatalogSnapshot(current);
  stale.items[0].UserData.Played = true; local.saveSnapshot(stale, ['A']); const saved = local.snapshot();
  assert.equal(saved.personCache.people[0].Name, 'Newest canonical'); assert.equal(saved.items[1].Name, 'New remote name'); assert.equal(saved.items[1].UserData.IsFavorite, true); assert.equal(saved.items[0].UserData.Played, true); assert.equal(saved.syncedAt, 777);
});
test('unsynced legacy deletion keeps other in-memory items without creating catalog data or mutating the previous view', () => {
  h.activate(); const local = A.local, beforeFiles = fs.readdirSync(local.directory), memory = h.snapshot([movie('A', []), movie('B', [])]); memory.syncedAt = 0;
  const result = local.removeSnapshotItem('A', memory); assert.deepEqual(ids(result.items), ['B']); assert.deepEqual(ids(memory.items), ['A', 'B']); assert.deepEqual(fs.readdirSync(local.directory).filter(n => !n.endsWith('.lock')), beforeFiles.filter(n => !n.endsWith('.lock')));
});
test('an unsynced stale view cannot bypass deletion from a newer authoritative catalog', () => {
  const { local } = seed(), memory = h.snapshot([movie('A', []), movie('stale-only', [])]); memory.syncedAt = 0;
  const before = JSON.stringify(memory), result = local.removeSnapshotItem('A', memory), saved = local.snapshot();
  assert.deepEqual(ids(result.items), ['B']); assert.deepEqual(ids(saved.items), ['B']); assert.equal(JSON.stringify(memory), before);
  assert.equal(saved.personCache.people[0].Name, 'Current P'); assert.deepEqual(saved.personCache.fingerprints.map(x => x.itemId), ['B']);
});
test('catalog publication arriving before the deletion lock is reflected in the same transaction', () => {
  h.activate(); const local = A.local, memory = h.snapshot([movie('A', []), movie('stale-only', [])]); memory.syncedAt = 0;
  const io = h.platform.get('@ohos.file.fs'), open = io.openSync; let published = false;
  io.openSync = (name, ...args) => {
    if (!published && name.endsWith('/library-write.lock')) { published = true; local.saveCatalogSnapshot(data()); }
    return open(name, ...args);
  };
  let result; try { result = local.removeSnapshotItem('A', memory); } finally { io.openSync = open; }
  assert.equal(published, true); assert.deepEqual(ids(result.items), ['B']); assert.deepEqual(ids(local.snapshot().items), ['B']);
  assert.deepEqual(ids(memory.items), ['A', 'stale-only']);
});
test('a stale ordinary mirror cannot restore a removed catalog identity or its fingerprint', () => {
  const { local } = seed(), stale = plain(A.snapshot); local.removeSnapshotItem('B'); stale.items[1].UserData.PlayCount = 99; local.saveSnapshot(stale, ['B']); const saved = local.snapshot();
  assert.deepEqual(ids(saved.items), ['A']); assert.deepEqual(saved.personCache.fingerprints.map(x => x.itemId), ['A']); assert.equal(saved.personCache.people.length, 1); assert.equal(saved.personCache.credits.length, 2); assert.equal(saved.actors[0].itemCount, 1);
});
test('only an explicit catalog write replaces canonical data while ordinary writes keep it', () => {
  const { local } = seed(), cleared = local.snapshot(), people = new CatalogPeople(cleared.personCache); people.remove(); cleared.personCache = people.snapshot();
  local.saveSnapshot(cleared); assert.equal(local.snapshot().personCache.people.length, 1);
  people.remove(); cleared.personCache = people.snapshot(); local.saveCatalogSnapshot(cleared); assert.equal(local.snapshot().personCache.people.length, 0); assert.equal(local.snapshot().items[0].People[0].Name, 'Old A');
});
test('library write contention leaves the catalog intact and releases the failed writer handle', () => {
  const { local } = seed(), io = h.platform.get('@ohos.file.fs'), before = fs.readFileSync(file(local), 'utf8');
  const lock = io.openSync(path.join(local.directory, 'library-write.lock'), io.OpenMode.CREATE | io.OpenMode.READ_WRITE); lock.tryLock(true);
  try { assert.throws(() => local.saveSnapshot(local.snapshot()), e => e.code === 13900010); } finally { io.closeSync(lock); }
  assert.equal(fs.readFileSync(file(local), 'utf8'), before); local.saveSnapshot(local.snapshot()); assert.equal(local.snapshot().personCache.people[0].Name, 'Current P');
});
test('a failed canonical rename preserves the old file and a later retry commits the complete replacement', () => {
  const { local } = seed(), before = fs.readFileSync(file(local), 'utf8'), next = local.snapshot(), people = new CatalogPeople(next.personCache); people.remove(); next.personCache = people.snapshot();
  const io = h.platform.get('@ohos.file.fs'), original = io.renameSync, fault = Error('injected canonical rename'); io.renameSync = (from, to) => { if (to === file(local)) throw fault; return original(from, to); };
  try { assert.throws(() => local.saveCatalogSnapshot(next), e => e === fault); } finally { io.renameSync = original; }
  assert.equal(fs.readFileSync(file(local), 'utf8'), before); local.saveCatalogSnapshot(next); assert.deepEqual(local.snapshot().personCache.people, []);
});
test('an incomplete full-catalog fingerprint set is rejected before replacing the cache', () => {
  const { local } = seed(), before = fs.readFileSync(file(local), 'utf8'), bad = local.snapshot(); bad.personCache.fingerprints.pop();
  assert.throws(() => local.saveCatalogSnapshot(bad), /catalog_sync_state_invalid/); assert.equal(fs.readFileSync(file(local), 'utf8'), before);
});
test('clearing actor metadata cannot copy a deleted work from a pending edit back into a legacy catalog', async () => {
  const client = h.activate(), local = A.local;
  const gone = movie('gone', [person('Gone', 'role')], { CanDelete: true });
  const other = movie('other', [person('Other', 'role', 'other-person')]);
  A.snapshot = h.snapshot([gone, other]); local.saveSnapshot(A.snapshot);
  A.experience.update(s => { s.pending = [{ id: gone.Id, item: gone, field: 'played', value: true, revision: 12 }]; });
  client.detail = async () => gone;
  client.removeItem = async () => {};
  await A.deleteMedia(gone);
  await A.removeActorCache();
  assert.deepEqual(ids(local.snapshot().items), ['other']);
  assert.deepEqual(ids(A.snapshot.items), ['other']);
  assert.equal(local.snapshot().personCache.people.length, 0);
  assert.equal(local.experience().pending[0].item.People[0].Name, 'Gone');
});
test('removing a recovered legacy intent seed preserves its raw credits and durable intent bytes', async () => {
  h.activate(); A.local.saveSnapshot(h.snapshot([])); const item = movie('recovered', [person('Recovered', 'Recover role')]);
  A.experience.update(s => { s.offline = true; s.pending = [{ id: item.Id, field: 'favorite', value: true, revision: 7, item }]; }); h.activate();
  const before = fs.readFileSync(path.join(A.local.directory, 'experience.json'), 'utf8'); await A.removeActorCache('p');
  assert.equal(A.snapshot.items.length, 1); assert.equal(A.snapshot.items[0].People[0].Name, 'Recovered'); assert.deepEqual(A.snapshot.personCache.people, []); assert.deepEqual(A.snapshot.actors, []); assert.equal(fs.readFileSync(path.join(A.local.directory, 'experience.json'), 'utf8'), before);
});
test('acknowledgement uses the latest saved catalog and retains other current pending edits', () => {
  const { local } = seed(), newer = local.snapshot(), people = new CatalogPeople(newer.personCache); newer.items[1].Name = 'Background title';
  people.applyPage([{ item: movie('B', [person('Background person', 'Background role')]), signature: NEXT }]); newer.personCache = people.snapshot(['A', 'B']); local.saveCatalogSnapshot(newer);
  A.experience.update(s => { s.pending = [{ id: 'A', field: 'favorite', value: true, revision: 1, item: A.snapshot.items[0] }, { id: 'B', field: 'played', value: true, revision: 2, item: A.snapshot.items[1] }]; });
  A.experience.acknowledge('A', () => true, 'favorite'); assert.equal(A.snapshot.personCache.people[0].Name, 'Background person'); assert.equal(A.snapshot.items[1].Name, 'Background title'); assert.equal(A.snapshot.items[1].UserData.Played, true); assert.equal(A.experience.snapshot().pending.length, 1);
});

if (require.main === module) (async () => {
  for (const [name, run] of tests) { h.reset(); h.load('utils/Strings.ets').initializeStrings(h.context.resourceManager); await run(); console.log('PASS ' + name); }
  console.log(tests.length + ' catalog person reader regressions passed. Real files and SDK trees use explicit HTTP/OS fixtures; native and real Jellyfin remain separate.');
})().catch(error => { console.error(error); process.exitCode = 1; });
module.exports = tests;
