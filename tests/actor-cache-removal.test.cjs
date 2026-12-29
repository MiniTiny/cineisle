// Actual service, atomic local files and explicit platform/lock fixtures; no native or real-server claim.
const assert = require('node:assert/strict'), fs = require('node:fs'), path = require('node:path');
const h = require('./feature-regression.test.cjs');
const wire = require('./catalog-wire-fixture.cjs');
const { AppService: A } = h.load('service/AppService.ets');
const { LocalStore } = h.load('service/LocalStore.ets');
const { AppLock } = h.load('service/AppLock.ets');
const { actorProfiles } = h.load('utils/Experience.ts');
const { rankActors } = h.load('utils/Protocol.ts');
const tests = [], test = (name, run) => tests.push([name, run]);
const plain = value => JSON.parse(JSON.stringify(value));
const cast = id => ({ Id: id, Name: 'Actor ' + id, Type: 'Actor', Role: 'Role ' + id });
function seed(identity = id => id) {
  const client = h.activate();
  const items = [
    { ...h.film('movie', [cast('a'), cast('a'), cast('b'), { ...cast('a'), Type: 'Director' }]), UserData: { PlayCount: 7, Played: true, IsFavorite: true, PlaybackPositionTicks: 88 }, Genres: ['Crime'] },
    { ...h.film('series', [cast('a'), cast('b'), { ...cast('c'), Type: 'Writer' }]), Type: 'Series', Overview: 'Preserve metadata' },
    { ...h.film('episode', [cast('a')]), Type: 'Episode' },
    h.film('empty'),
  ];
  for (const item of items) { item.Id = identity(item.Id); item.People?.forEach(person => { person.Id = identity(person.Id); }); }
  const snapshot = h.snapshot(items, [h.library(identity('library'))], [{ libraryId: identity('library'), itemIds: items.map(x => x.Id) }]);
  snapshot.actors = rankActors(items); A.snapshot = snapshot; A.local.saveSnapshot(snapshot);
  A.experience.update(state => { state.offline = true; state.follows = [{ id: identity('a'), acknowledged: [identity('movie')] }]; });
  return { client, local: A.local, before: plain(snapshot), memory: snapshot };
}
const actorIds = () => Array.from(A.snapshot.actors, row => row.person.Id).sort();
const bytes = local => fs.readFileSync(path.join(local.directory, 'library.json'), 'utf8');
async function waitTurn() { await new Promise(setImmediate); }
function assertKept(before, after) {
  assert.equal(after.syncedAt, before.syncedAt);
  assert.deepEqual(plain(after.libraries), before.libraries); assert.deepEqual(plain(after.memberships), before.memberships);
  // Remote payloads, including Actor credits and roles, are kept byte-for-byte in the model.
  assert.deepEqual(plain(after.items), before.items);
}
test('single removal drops duplicate Actor links only and preserves media, other roles, ranking and follow state', async () => {
  const { local, before, memory } = seed(), experience = fs.readFileSync(path.join(local.directory, 'experience.json'), 'utf8');
  await A.removeActorCache('a');
  assert.deepEqual(actorIds(), ['b']); assertKept(before, A.snapshot); assert.deepEqual(plain(memory), before);
  assert.deepEqual(plain(local.snapshot()), plain(A.snapshot));
  assert.equal(fs.readFileSync(path.join(local.directory, 'experience.json'), 'utf8'), experience);
  assert.deepEqual(Array.from(actorProfiles(A.snapshot.items, A.experience.snapshot().follows, A.snapshot.personCache), p => p.person.Id), ['b']);
  assert.equal(h.requests.length, 0);
});
test('all removal clears only the indexed cast and preserves every work and other role', async () => {
  const { local, before } = seed(); await A.removeActorCache(); assert.deepEqual(actorIds(), []);
  assertKept(before, A.snapshot); assert.deepEqual(plain(local.snapshot()), plain(A.snapshot)); assert.equal(h.requests.length, 0);
});
for (const id of ['', ' ', null, 42, 'unknown']) test('invalid or absent single selection cannot mean clear-all: ' + JSON.stringify(id), async () => {
  const { local, memory } = seed(), old = bytes(local); await A.removeActorCache(id);
  assert.strictEqual(A.snapshot, memory); assert.equal(bytes(local), old); assert.deepEqual(actorIds(), ['a', 'b']);
});
for (const fault of ['openSync', 'writeSync', 'fsyncSync', 'renameSync']) test('atomic ' + fault + ' failure leaves durable and published index unchanged, and a retry succeeds', async () => {
  const { local, memory } = seed(), old = bytes(local), api = h.platform.get('@ohos.file.fs'), original = api[fault];
  api[fault] = () => { throw Error('injected disk failure'); };
  try { await assert.rejects(A.removeActorCache('a'), error => {
    if (fault !== 'openSync') { assert.equal(error.message, 'sync_cache_write_failed');
      const resources = JSON.parse(fs.readFileSync('entry/src/main/resources/base/element/string.json')).string;
      assert.ok(resources.some(row => row.name === error.message), 'Displayed storage error must have a real resource'); }
    return /sync_cache_write_failed|injected disk failure/.test(error.message);
  }); }
  finally { api[fault] = original; }
  assert.strictEqual(A.snapshot, memory); assert.equal(bytes(local), old);
  await A.removeActorCache('a'); assert.deepEqual(actorIds(), ['b']);
});
test('removal persists across a cold account reconstruction without reviving old pending item cast', async () => {
  seed(); A.experience.update(state => { state.pending = [{ id: 'movie', field: 'favorite', value: false, revision: 3, item: plain(A.snapshot.items[0]) }]; });
  await A.removeActorCache('a'); h.activate();
  assert.deepEqual(actorIds(), ['b']); assert.equal(A.snapshot.items[0].UserData.IsFavorite, false);
  assert.equal(A.experience.snapshot().pending.length, 1); assert.equal(A.experience.snapshot().follows[0].id, 'a');
});
for (const kind of ['favorite', 'position']) test('cold-recovered ' + kind + ' seed is removable before its catalog mirror exists', async () => {
  h.activate(); A.local.saveSnapshot(h.snapshot([]));
  const item = h.film('recovered', [cast('a'), { ...cast('a'), Type: 'Director' }]);
  A.experience.update(state => { state.offline = true;
    if (kind === 'favorite') state.pending = [{ id: item.Id, field: 'favorite', value: true, revision: 3, item }];
    else state.positions = [{ id: item.Id, ticks: 9000000, revision: 3, item }];
  });
  h.activate(); assert.equal(actorProfiles(A.snapshot.items, [], A.snapshot.personCache).length, 1); assert.equal(A.local.snapshot().items.length, 0);
  const experience = fs.readFileSync(path.join(A.local.directory, 'experience.json'), 'utf8');
  await A.removeActorCache('a'); assert.deepEqual(actorIds(), []); assert.equal(actorProfiles(A.snapshot.items, [], A.snapshot.personCache).length, 0);
  assert.equal(A.local.snapshot().items.length, 1); assert.deepEqual(plain(A.snapshot.items[0].People), plain(item.People)); assert.deepEqual(A.snapshot.personCache.people, []); assert.deepEqual(A.snapshot.personCache.credits, []);
  assert.equal(fs.readFileSync(path.join(A.local.directory, 'experience.json'), 'utf8'), experience);
  h.activate(); assert.equal(actorProfiles(A.snapshot.items, [], A.snapshot.personCache).length, 0);
  if (kind === 'favorite') assert.equal(A.snapshot.items[0].UserData.IsFavorite, true);
  else assert.equal(A.snapshot.items[0].UserData.PlaybackPositionTicks, 9000000);
});
test('clear-all merges recovered intent seeds while preserving catalog directories and intent bytes', async () => {
  const { local, before } = seed();
  A.experience.update(state => {
    state.pending = [{ id: 'recovered-favorite', field: 'favorite', value: true, revision: 4, item: h.film('recovered-favorite', [cast('c')]) }];
    state.positions = [{ id: 'recovered-position', ticks: 9000000, revision: 5, item: h.film('recovered-position', [cast('d')]) }];
  });
  h.activate(); assert.equal(actorProfiles(A.snapshot.items, [], A.snapshot.personCache).length, 4);
  const experience = fs.readFileSync(path.join(local.directory, 'experience.json'), 'utf8');
  await A.removeActorCache(); assert.deepEqual(actorIds(), []); assert.equal(A.local.snapshot().items.length, 6);
  assert.deepEqual(plain(A.snapshot.memberships), before.memberships); assert.deepEqual(plain(A.snapshot.libraries), before.libraries);
  assert.equal(fs.readFileSync(path.join(local.directory, 'experience.json'), 'utf8'), experience);
  h.activate(); assert.equal(actorProfiles(A.snapshot.items, [], A.snapshot.personCache).length, 0); assert.equal(A.experience.snapshot().pending.length, 1); assert.equal(A.experience.snapshot().positions.length, 1);
});
test('a failed recovered-seed write cannot materialize or publish a partial catalog', async () => {
  h.activate(); A.local.saveCatalogSnapshot(h.snapshot([])); A.experience.update(s => { s.offline = true; s.pending = [{ id:'recovered', field:'favorite', value:true, revision:3, item:h.film('recovered',[cast('a')]) }]; });
  h.activate(); const local = A.local, memory = A.snapshot, before = bytes(local), original = local.saveCatalogSnapshot;
  local.saveCatalogSnapshot = () => { throw Error('disk full'); };
  try { await assert.rejects(A.removeActorCache(), /sync_cache_write_failed/); } finally { local.saveCatalogSnapshot = original; }
  assert.strictEqual(A.snapshot, memory); assert.equal(bytes(local), before); assert.equal(actorProfiles(A.snapshot.items, [], A.snapshot.personCache).length, 1); assert.equal(A.experience.snapshot().pending.length, 1);
  await A.removeActorCache(); assert.deepEqual(actorIds(), []); assert.equal(A.local.snapshot().items.length, 1);
});
test('local removal does not rewrite download metadata, home cache, credentials or media files', async () => {
  const { local } = seed();
  const files = ['downloads.json', 'home.json', 'download-keep.bin'];
  for (const file of files) fs.writeFileSync(path.join(local.directory, file), 'preserve-' + file);
  A.downloads = [{ id: 'download', path: path.join(local.directory, 'download-keep.bin') }];
  const downloads = A.downloads, session = plain(A.client.session);
  await A.removeActorCache(); assert.strictEqual(A.downloads, downloads); assert.deepEqual(plain(A.client.session), session);
  for (const file of files) assert.equal(fs.readFileSync(path.join(local.directory, file), 'utf8'), 'preserve-' + file);
});
test('full library synchronization restores cast and original follow acknowledgements', async () => {
  // Legacy snapshots have no original DTO hashes. Their first typed scan bootstraps real fingerprints.
  const { client, before } = seed(wire.uuid); await A.removeActorCache();
  A.experience.update(s => { s.offline = false; });
  await h.load('service/SessionStore.ets').SessionStore.save(client.session);
  const movies = before.items.filter(i => i.Type === 'Movie'), shows = before.items.filter(i => i.Type === 'Series');
  const episodes = before.items.filter(i => i.Type === 'Episode').map(i => ({...i,SeriesId:wire.uuid('series'),SeasonId:wire.uuid('season')}));
  h.queue.push(h.response({Id:'server',ProductName:'Jellyfin Server',Version:'10.10.0'}),h.response({Id:client.session.userId}),
    h.response(wire.page([wire.library('movies','films'),wire.library('tvshows','shows')])),
    h.response(wire.page(movies)),h.response(wire.page(shows)),h.response(wire.page([])),h.response(wire.page(episodes)));
  await A.sync(() => {}); assert.deepEqual(actorIds(), [wire.uuid('a'), wire.uuid('b')].sort());
  const profile = actorProfiles(A.snapshot.items, A.experience.snapshot().follows, A.snapshot.personCache).find(p => p.person.Id === wire.uuid('a'));
  assert.equal(profile.followed, true); assert.equal(profile.newCount, 1); assert.equal(h.requests.length, 7);
  assert.equal(A.snapshot.personCache.catalogComplete, true); assert.equal(A.snapshot.personCache.fingerprints.length, 4);
});
test('another account sharing the server is untouched', async () => {
  const { local } = seed(), old = bytes(local); h.activate('other');
  const other = A.local; other.saveSnapshot(h.snapshot([h.film('other', [cast('x')])])); A.snapshot = other.snapshot();
  await A.removeActorCache(); assert.equal(bytes(local), old); assert.deepEqual(plain(other.snapshot().items[0].People), [cast('x')]); assert.deepEqual(other.snapshot().personCache.people, []); assert.deepEqual(other.snapshot().actors, []);
});
for (const reason of ['cancel', 'account', 'store', 'locked', 'syncing']) test('rechecks ' + reason + ' after waiting on the transfer lock', async () => {
  const { local, memory } = seed(), old = bytes(local), entered = h.deferred(), release = h.deferred();
  const blocker = local.transfer(async () => { entered.resolve(); await release.promise; }); await entered.promise;
  let owner = true; const operation = A.removeActorCache('a', () => owner); await waitTurn();
  if (reason === 'cancel') owner = false;
  if (reason === 'account') A.client = { ...A.client };
  if (reason === 'store') A.local = new LocalStore(h.context, { ...A.client.session, userId: 'other' });
  if (reason === 'locked') AppLock.locked = true;
  if (reason === 'syncing') A.syncing = true;
  release.resolve(); await blocker;
  if (reason === 'locked' || reason === 'syncing') await assert.rejects(operation, new RegExp(reason === 'locked' ? 'lock_pin_wrong' : 'sync_active'));
  else await operation;
  assert.strictEqual(A.snapshot, memory); assert.equal(bytes(local), old);
});
for (const person of ['a', undefined]) test('a sync published while waiting cannot inherit an earlier removal for ' + (person || 'all'), async () => {
  const { local, memory } = seed(), entered = h.deferred(), gate = h.deferred();
  let latest;
  const blocker = local.transfer(async () => {
    entered.resolve(); await gate.promise;
    const next = local.snapshot();
    ++next.syncedAt;
    next.items.push(h.film('new-movie', [cast('a'), cast('new')]));
    next.actors = rankActors(next.items);
    local.saveSnapshot(next);
    latest = bytes(local);
  });
  await entered.promise;
  const pending = A.removeActorCache(person, () => true, memory.syncedAt);
  await waitTurn(); gate.resolve();
  await blocker;
  await assert.rejects(pending, /sync_cancelled/);
  assert.equal(bytes(local), latest);
  assert.strictEqual(A.snapshot, memory);
  assert.ok(local.snapshot().items.some(i => i.Id === 'new-movie'));
});
test('reads the latest disk snapshot under the lock, preserving background acknowledgements', async () => {
  const { local, before } = seed(), entered = h.deferred(), release = h.deferred();
  const blocker = local.transfer(async () => { entered.resolve(); await release.promise; const latest = local.snapshot(); latest.items[0].UserData.PlayCount = 99; latest.items[0].UserData.PlaybackPositionTicks = 999; latest.items.push(h.film('background', [cast('b')])); latest.memberships[0].itemIds.push('background'); local.saveSnapshot(latest); });
  await entered.promise; const operation = A.removeActorCache('a'); await waitTurn(); release.resolve(); await blocker; await operation;
  assert.equal(A.snapshot.items[0].UserData.PlayCount, 99); assert.equal(A.snapshot.items[0].UserData.PlaybackPositionTicks, 999);
  assert.deepEqual(Array.from(A.snapshot.memberships[0].itemIds), [...before.memberships[0].itemIds, 'background']); assert.deepEqual(actorIds(), ['b']);
});
test('pending intent acknowledgement after removal cannot restore removed actor links', async () => {
  seed(); A.experience.update(s => { s.pending = [{ id: 'movie', field: 'favorite', value: false, revision: 3, item: plain(A.snapshot.items[0]) }]; });
  await A.removeActorCache('a'); A.experience.acknowledge('movie', () => true);
  assert.deepEqual(actorIds(), ['b']); assert.deepEqual(Array.from(A.local.snapshot().actors, r => r.person.Id), ['b']);
  assert.equal(A.experience.snapshot().pending.length, 0); assert.equal(A.snapshot.items[0].UserData.IsFavorite, false);
});
test('overlapping removals serialize without reviving either actor', async () => {
  seed(); await Promise.all([A.removeActorCache('a'), A.removeActorCache('b')]); assert.deepEqual(actorIds(), []);
  assert.equal(A.local.snapshot().actors.length, 0); assert.equal(A.mutations.size, 0);
});
test('every delivered locale supplies all652 keys and the same actor removal argument contract', () => {
  const root = path.resolve('entry/src/main/resources'); const packs = fs.readdirSync(root).filter(n => fs.existsSync(path.join(root, n, 'element/string.json')));
  assert.equal(packs.length, 26);
  const keys = ['actor_clear_cache', 'actor_remove_confirm', 'actor_clear_confirm'];
  for (const pack of packs) {
    const rows = JSON.parse(fs.readFileSync(path.join(root, pack, 'element/string.json'))).string;
    assert.equal(rows.length, 691); assert.equal(new Set(rows.map(r => r.name)).size, 691);
    for (const key of keys) { const value = rows.find(r => r.name === key)?.value; assert.ok(value?.trim(), pack + '/' + key); assert.deepEqual(value.match(/%[dsf]/g), key === 'actor_remove_confirm' ? ['%s'] : null); }
  }
});
(async () => { for (const [name, run] of tests) { h.reset(); await run(); console.log('PASS ' + name); }
  console.log(tests.length + ' actor cache removal cases passed. Files and SDK fixtures do not prove native UI or real Jellyfin.');
})().catch(error => { console.error(error); process.exitCode = 1; });
