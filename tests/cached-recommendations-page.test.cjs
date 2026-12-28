const contract = require('./catalog-contract-fixture.cjs').make('cached-recommendations-page');
const { assert, h, A, client, response, page, movie } = contract;
const { NetworkOptions, NetworkPolicy } = h.load('utils/NetworkOptions.ts');
const { LocalStore } = h.load('service/LocalStore.ets');
const { ExperienceStore } = h.load('service/ExperienceStore.ets');
const tests = [], test = (name, fn) => tests.push({ name, action: fn });
const ids = current => Array.from(current.items, item => item.Id);
const watched = (id, i = 0) => movie(id, { UserData: { Played: true, LastPlayedDate: new Date(Date.UTC(2026, 0, i + 1)).toISOString() } });
const population = () => [...Array.from({ length: 36 }, (_, i) => watched('played-' + String(i).padStart(2, '0'), i)), movie('unplayed')];
function options(autoCache = true) { const value = new NetworkOptions(); value.autoCache = autoCache; NetworkPolicy.publish(value); }
function fail(status = 503) {
  contract.provider(url => url.pathname.endsWith('/Movies/Recommendations') ? response([]) : response({ Message: 'synthetic unavailable' }, status));
}
function root(discover = false, overrides = {}) {
  return h.page({ tab: 0, discover, discoveries: [{ item: movie('stale'), actors: ['stale actor'], genres: [], score: 4 }], ...overrides });
}
for (const version of ['10.8.9', '10.10.0']) for (const discover of [false, true]) {
  test('actual503 mode-specific cached feed ' + version + '/' + discover, async check => {
    client(version); options(); A.snapshot = h.snapshot(population()); fail(); const current = root(discover); await current.load();
    check(() => {
      assert.equal(current.offline, false); assert.equal(current.usingCache, true); assert.equal(current.busy, false);
      assert.ok(current.message.includes('503')); assert.equal(current.total, discover ? 1 : 30);
      assert.deepEqual(ids(current), discover ? ['unplayed'] : Array.from({ length: 30 }, (_, i) => 'played-' + String(35 - i).padStart(2, '0')));
      assert.deepEqual(current.discoveries.map(value => value.item.Id), discover ? ['unplayed'] : []);
      assert.equal(contract.requests().length, discover ? 1 : 2);
    });
  });
  test('disabled automatic cache never publishes local recommendations ' + version + '/' + discover, async check => {
    client(version); options(false); A.snapshot = h.snapshot(population()); fail(); const current = root(discover); await current.load();
    check(() => { assert.equal(current.usingCache, false); assert.deepEqual(ids(current), []); assert.equal(current.total, 0); });
  });
  test('authorization denial does not use recommendation cache ' + version + '/' + discover, async check => {
    client(version); options(); A.snapshot = h.snapshot(population()); fail(403); const current = root(discover); await current.load();
    check(() => { assert.equal(current.usingCache, false); assert.deepEqual(ids(current), []); assert.equal(current.total, 0); });
  });
  test('missing synced snapshot clears cached reasons ' + version + '/' + discover, async check => {
    client(version); options(); A.snapshot = h.snapshot(population()); A.snapshot.syncedAt = 0; fail(); const current = root(discover); await current.load();
    check(() => { assert.deepEqual(ids(current), []); assert.deepEqual(current.discoveries, []); assert.equal(current.total, 0); assert.equal(current.usingCache, false); });
  });
}
test('cold account files supply current pending state and discovery evidence', async check => {
  const c = client(); options();
  const favorite = watched('favorite'); favorite.Genres = ['Crime'];
  const candidate = movie('candidate', { UserData: { Played: true }, Genres: ['crime'], People: [{ Id: 'actor', Name: 'Actor', Type: 'Actor' }] });
  const snapshot = h.snapshot([favorite, candidate]); A.local.saveSnapshot(snapshot);
  A.experience.update(next => {
    next.follows = [{ id: 'actor', name: 'Actor', acknowledged: [] }];
    next.pending = [{ id: 'favorite', field: 'favorite', value: true, revision: 1 }, { id: 'candidate', field: 'played', value: false, revision: 2 }];
  });
  const disk = new LocalStore(h.context, c.session); A.snapshot = disk.snapshot(); A.experience = new ExperienceStore(disk);
  const before = require('node:fs').readFileSync(disk.directory + '/library.json', 'utf8'); fail(); const current = root(true); await current.load();
  check(() => {
    assert.deepEqual(ids(current), ['candidate']); assert.equal(current.discoveries[0].score, 6);
    assert.deepEqual(current.discoveries[0].actors, ['Actor']); assert.deepEqual(current.discoveries[0].genres, ['crime']);
    assert.equal(require('node:fs').readFileSync(disk.directory + '/library.json', 'utf8'), before);
    assert.equal(new ExperienceStore(disk).snapshot().pending.length, 2);
  });
});
for (const props of [{ mode: 'library', parentId: 'library', librarySort: 'SortName' }, { parentId: 'library' }, { mode: 'search', search: 'played' }]) {
  test('non-recommendation cache consumer keeps its full browse result ' + JSON.stringify(props), async check => {
    client(); options(); const items = population();
    A.snapshot = h.snapshot(items, [{ Id: 'library', Name: 'Library', Type: 'CollectionFolder' }], [{ libraryId: 'library', itemIds: items.map(item => item.Id) }]);
    fail(); const current = root(false, props); await current.load();
    check(() => { assert.equal(current.usingCache, true); assert.equal(current.items.length, 37); assert.ok(ids(current).includes('unplayed')); });
  });
}
test('failed append preserves the current browse list and does not replace it with recommendation cache', async check => {
  client(); options(); A.snapshot = h.snapshot(population()); fail(); const existing = [movie('existing')];
  const current = root(false, { mode: 'search', search: 'term', items: existing, total: 5 }); await current.load(true);
  check(() => { assert.deepEqual(ids(current), ['existing']); assert.equal(current.total, 5); assert.equal(current.usingCache, false); });
});
test('late discovery failure cannot replace a newer rewatch cache feed or its reasons', async check => {
  client(); options(); A.snapshot = h.snapshot(population()); const pending = h.deferred(); let first = true;
  contract.provider(url => {
    if (url.pathname.endsWith('/Movies/Recommendations')) return response([]);
    if (first) { first = false; return pending.promise; }
    return response({}, 503);
  });
  const current = root(true), old = current.load(); await contract.settle(); current.discover = false; await current.load();
  const accepted = ids(current); pending.resolve(response({}, 503)); await old;
  check(() => { assert.equal(current.discover, false); assert.deepEqual(ids(current), accepted); assert.equal(accepted.length, 30); assert.deepEqual(current.discoveries, []); assert.equal(current.busy, false); });
});
test('old account failure cannot publish cache after the active client changes', async check => {
  client(); options(); A.snapshot = h.snapshot(population()); const pending = h.deferred(); contract.provider(() => pending.promise);
  const old = root(true), work = old.load(); await contract.settle();
  h.activate('b'); const fresh = h.snapshot([watched('account-b')]); A.snapshot = fresh;
  pending.resolve(response({}, 503)); await work;
  check(() => { assert.equal(A.client.session.userId, 'b'); assert.equal(A.snapshot, fresh); assert.deepEqual(ids(old), []); assert.equal(old.usingCache, false); });
});
for (const version of ['10.8.9', '10.10.0']) test('positive online rewatch retains uncapped service recommendations ' + version, async check => {
  client(version); options(); A.snapshot = h.snapshot([watched('cached')]); const online = Array.from({ length: 40 }, (_, i) => watched('online-' + i));
  contract.provider(url => { assert.ok(url.pathname.endsWith('/Movies/Recommendations')); return response([{ Items: online }]); });
  const current = root(); await current.load();
  check(() => { assert.equal(current.items.length, 40); assert.ok(ids(current).every(id => id.startsWith('online-'))); assert.equal(current.usingCache, false); assert.equal(contract.requests().length, 1); });
});
test('mode with no eligible cached works clears an old explanation', async check => {
  client(); options(); A.snapshot = h.snapshot([watched('watched')]); fail(); const current = root(true); await current.load();
  check(() => { assert.deepEqual(ids(current), []); assert.deepEqual(current.discoveries, []); assert.equal(current.total, 0); assert.equal(current.usingCache, true); });
});

if (require.main === module) contract.run(tests).catch(error => { console.error(error); process.exitCode = 1; });
module.exports = tests;
