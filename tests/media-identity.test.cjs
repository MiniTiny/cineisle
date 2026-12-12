const contract = require('./catalog-contract-fixture.cjs').make('media-identity');
const { assert, h, A } = contract;
const fs = require('node:fs'), path = require('node:path');
const { MediaIdentity: I } = h.load('utils/MediaIdentity.ts');
const { CatalogIdentityMap } = h.load('utils/CatalogIdentityMap.ts');
const { CatalogPeople, validCatalogPeople } = h.load('utils/CatalogPeople.ts');
const { LibrarySnapshot, Session } = h.load('model/Models.ts');
const { validSnapshot, validDownloadParents } = h.load('utils/Cache.ts');
const { LocalStore } = h.load('service/LocalStore.ets'), { ExperienceStore } = h.load('service/ExperienceStore.ets');
const { applyPending, actorProfiles, discovery } = h.load('utils/Experience.ts');
const { rankActors } = h.load('utils/Protocol.ts'), { CachedRecommendations } = h.load('utils/CachedRecommendations.ts');
const { loadDetail } = h.load('service/DetailData.ets');
const tests = [], test = (name, fn) => { assert.notEqual(fn.constructor.name, 'AsyncFunction', 'Use explicit awaited asyncTest actions'); tests.push({ name, action: async check => check(fn) }); };
const asyncTest = (name, action) => tests.push({ name, action });
const WC = '10000000000040008000000000000001', WD = '10000000-0000-4000-8000-000000000001';
const W2 = '10000000000040008000000000000002', D2 = '10000000-0000-4000-8000-000000000002';
const PC = 'abcdef00000040008000000000000001', PD = 'abcdef00-0000-4000-8000-000000000001';
const LC = '30000000000040008000000000000001', LD = '30000000-0000-4000-8000-000000000001';
const signature = '1'.repeat(64), changed = '2'.repeat(64), clone = value => JSON.parse(JSON.stringify(value));
const person = (id = PC, name = 'Cast', role = 'Role') => ({ Id: id, Name: name, Type: 'Actor', Role: role });
const movie = (id = WC, p = PC, extra = {}) => ({ Id: id, Name: 'Movie', Type: 'Movie', People: [person(p)], UserData: { Played: false, IsFavorite: false, PlaybackPositionTicks: 0, PlayCount: 0 }, ...extra });
function snapshot(items = [movie()], complete = true) {
  const value = new LibrarySnapshot(); value.syncedAt = 1; value.items = items;
  if (complete) { const people = new CatalogPeople(); people.applyPage(items.map(item => ({ item, signature }))); value.personCache = people.snapshot(items.map(item => item.Id)); }
  value.actors = rankActors(items, value.personCache); return value;
}
function local(value = snapshot()) {
  const session = new Session(); session.serverId = 'identity-server'; session.userId = 'identity-user';
  const store = new LocalStore(h.context, session); store.saveCatalogSnapshot(value); return store;
}
test('strict wire UUID rules stay fixed while compatibility keys preserve opaque historical IDs', () => {
  assert.equal(I.require(WC), WD); assert.equal(I.require(PD.toUpperCase()), PD); assert.equal(I.require('1-2-3-4-5'), '00000001-0002-0003-0004-000000000005');
  assert.throws(() => I.require(PC.toUpperCase()), /api_response_invalid/); assert.equal(I.key(PC.toUpperCase()), PD);
  assert.equal(I.key('A'), 'A'); assert.equal(I.key('a'), 'a'); assert.equal(I.same('A', 'a'), false); assert.equal(I.same(WC, WD), true); assert.equal(I.same(WC, W2), false);
});
test('person removal accepts equivalent UUIDs and preserves original remote fingerprints', () => {
  const people = new CatalogPeople(); people.applyPage([{ item: movie(), signature }]); const before = JSON.stringify(people.snapshot().fingerprints);
  assert.equal(people.remove(PD), true); people.applyPage([{ item: movie(WD, PD), signature }]); assert.deepEqual(people.persons(), []); assert.equal(JSON.stringify(people.snapshot().fingerprints), before);
});
test('an unchanged aliased page cannot restore removed metadata or overwrite a canonical name', () => {
  const people = new CatalogPeople(); people.applyPage([{ item: movie(), signature }]); people.applyPage([{ item: movie(WD, PD, { People: [person(PD, 'Should not replace')] }), signature }]);
  assert.equal(people.persons().length, 1); assert.equal(people.person(PC).Name, 'Cast'); assert.equal(people.person(PD).Id, PC);
});
test('changed aliased metadata updates values while keeping existing person presentation IDs and independent roles', () => {
  const people = new CatalogPeople(); people.applyPage([{ item: movie(), signature }]); people.applyPage([{ item: movie(WD, PD, { People: [person(PD, 'Current', 'New role')] }), signature: changed }]);
  assert.equal(people.persons().length, 1); assert.equal(people.person(PD).Id, PC); assert.equal(people.person(PC).Name, 'Current'); assert.equal(people.actorsFor(movie())[0].Role, 'New role'); assert.equal(people.hasCredit(movie(WD), PD), true);
});
test('aliased duplicates in one page and persisted authority are rejected before publication', () => {
  const people = new CatalogPeople(); assert.throws(() => people.applyPage([{ item: movie(), signature }, { item: movie(WD), signature }]));
  const state = snapshot().personCache; state.people.push(person(PD)); assert.equal(validCatalogPeople(state), false);
  const other = snapshot().personCache; other.fingerprints.push({ itemId: WC, signature }); assert.equal(validCatalogPeople(other), false);
});
test('complete-cache fingerprint coverage is based on UUID identity and round trips through real account files', () => {
  const value = snapshot(); assert.equal(value.items[0].Id, WC); assert.equal(value.personCache.fingerprints[0].itemId, WD); assert.equal(validSnapshot(value), true);
  const store = local(value), cold = store.snapshot(); assert.equal(cold.items[0].Id, WC); assert.equal(cold.personCache.fingerprints[0].itemId, WD); assert.equal(cold.actors[0].person.Id, PC);
  const duplicate = clone(cold); duplicate.items.push(movie(WD)); assert.equal(validSnapshot(duplicate), false);
});
test('publication aliases retain known libraries, work IDs, parent references and cast IDs without rewriting payloads', () => {
  const old = snapshot([movie()]); old.libraries = [{ Id: LC, Name: 'Library', Type: 'CollectionFolder', CollectionType: 'movies' }];
  const aliases = new CatalogIdentityMap(old), incoming = [movie(WD, PD, { Name: 'Fresh', People: [person(PD, 'Fresh cast', 'Fresh role')] }), movie(W2, PD, { Type: 'Episode', SeriesId: WD })]; const before = JSON.stringify(incoming);
  const projected = aliases.project(incoming); assert.equal(projected[0].Id, WC); assert.equal(projected[0].Name, 'Fresh'); assert.equal(projected[0].People[0].Id, PC); assert.equal(projected[0].People[0].Name, 'Fresh cast'); assert.equal(projected[1].SeriesId, WC); assert.equal(JSON.stringify(incoming), before); assert.equal(aliases.projectLibraries([{ Id: LD, Name: 'Fresh lib', Type: 'CollectionFolder' }])[0].Id, LC);
});
test('media-specific aliases do not share state across independent account projections', () => {
  const a = new CatalogIdentityMap(snapshot()), b = new CatalogIdentityMap(snapshot([movie(WD, PD)])); assert.equal(a.project([movie(WD, PD)])[0].Id, WC); assert.equal(b.project([movie()])[0].Id, WD);
});
test('profiles follow equivalent person IDs and recognize all acknowledged work aliases', () => {
  const value = snapshot([movie(), movie(W2)]), follows = [{ id: PD, acknowledged: [WD] }, { id: PC, acknowledged: [D2] }]; const before = JSON.stringify(follows);
  const profile = actorProfiles(value.items, follows, value.personCache)[0]; assert.equal(profile.followed, true); assert.equal(profile.newCount, 0); assert.equal(profile.works.length, 2); assert.equal(JSON.stringify(follows), before);
});
test('cached and online recommendation joins accept the same actual IDs across UUID spellings', () => {
  const value = snapshot(), follows = [{ id: PD, acknowledged: [] }]; assert.equal(CachedRecommendations.select(value, { follows, pending: [], positions: [] }, true).discoveries[0].score, 4);
  const result = discovery([movie(WD, PD, { People: [] })], value.items, follows, value.personCache.people, value.personCache); assert.equal(result[0].score, 4); assert.deepEqual(result[0].actors, ['Cast']);
});
test('read-only pending projection selects the newest aliased revision without mutating the durable intent representation', () => {
  const edits = [{ id: WC, field: 'favorite', value: true, revision: 3, item: movie() }, { id: WD, field: 'favorite', value: false, revision: 2, item: movie(WD) }];
  const positions = [{ id: WD, ticks: 20, revision: 5, item: movie(WD) }, { id: WC, ticks: 10, revision: 4, item: movie() }], before = JSON.stringify([edits, positions]);
  const projected = applyPending([movie()], edits, positions)[0]; assert.equal(projected.Id, WC); assert.equal(projected.UserData.IsFavorite, true); assert.equal(projected.UserData.PlaybackPositionTicks, 20); assert.equal(JSON.stringify([edits, positions]), before);
});
for (const legacy of [true, false]) test('cold account restore overlays the latest UUID position without rewriting ' + (legacy ? 'legacy' : 'typed') + ' catalog or intents', () => {
  contract.client();
  A.local.saveCatalogSnapshot(snapshot([movie(), movie(W2)], !legacy));
  const latest = '2026-04-10T01:02:03.000Z';
  const positioned = id => movie(id, PD, { UserData: { PlaybackPositionTicks: 780000000, LastPlayedDate: latest } });
  A.experience.update(next => {
    next.pending = [{ id: WD, field: 'favorite', value: true, revision: 2, item: movie(WD) }];
    next.positions = [
      { id: WD, ticks: 780000000, revision: 5, item: positioned(WD) },
      { id: WC, ticks: 120000000, revision: 3, item: movie() },
      { id: D2, ticks: 780000000, revision: 6, item: positioned(D2) }
    ];
  });
  const bytes = name => fs.readFileSync(path.join(A.local.directory, name));
  const intents = bytes('experience.json'), library = bytes('library.json');
  h.activate();
  assert.deepEqual(A.snapshot.items.map(i => i.Id), [WC, W2]);
  assert.equal(A.snapshot.items[0].UserData.IsFavorite, true);
  for (const item of A.snapshot.items) {
    assert.equal(item.UserData.PlaybackPositionTicks, 780000000);
    assert.equal(item.UserData.LastPlayedDate, latest);
  }
  assert.deepEqual(bytes('experience.json'), intents); assert.deepEqual(bytes('library.json'), library);
});
test('an aliased played edit invalidates the matching cached parent aggregate', () => {
  const show = movie(WC, PC, { Type: 'Series', UserData: { UnplayedItemCount: 2 } }), episode = movie(W2, PC, { Type: 'Episode', SeriesId: WD });
  const projected = applyPending([show, episode], [{ id: D2, field: 'played', value: true, revision: 1, item: movie(D2, PC, { Type: 'Episode', SeriesId: WD }) }]); assert.equal(projected[0].UserData.UnplayedItemCount, undefined); assert.equal(projected[1].UserData.Played, true);
});
test('acknowledging one exact intent ID retains a newer alias intent and repairs mirrors without duplicating the media item', () => {
  const store = local(snapshot([movie(WD)])), experience = new ExperienceStore(store), older = { id: WC, field: 'favorite', value: false, revision: 1, item: movie() }, newer = { id: WD, field: 'favorite', value: true, revision: 2, item: movie(WD) };
  experience.update(next => { next.pending = [older, newer]; }); const expectedNewer = JSON.stringify(store.experience().pending[1]);
  experience.acknowledge(WC, next => next.pending.some(edit => edit.id === WC && edit.revision === 1), 'favorite');
  const current = store.snapshot(), remaining = store.experience().pending; assert.equal(current.items.length, 1); assert.equal(current.items[0].Id, WD); assert.equal(remaining.length, 1); assert.equal(JSON.stringify(remaining[0]), expectedNewer); assert.equal(applyPending(current.items, remaining)[0].UserData.IsFavorite, true);
});
test('a mirror write failure preserves original aliased intent bytes until retry succeeds', () => {
  const store = local(snapshot([movie(WD)])), experience = new ExperienceStore(store);
  experience.update(next => { next.pending = [{ id: WC, field: 'favorite', value: true, revision: 1, item: movie() }]; }); const file = path.join(store.directory, 'experience.json'), originalBytes = fs.readFileSync(file, 'utf8'), save = store.saveDownloads.bind(store); store.saveDownloads = () => { throw Error('injected mirror failure'); };
  try { assert.throws(() => experience.acknowledge(WC, () => true, 'favorite'), /sync_cache_write_failed/); } finally { store.saveDownloads = save; }
  assert.equal(fs.readFileSync(file, 'utf8'), originalBytes); assert.equal(store.snapshot().items.length, 1); experience.acknowledge(WC, () => true, 'favorite'); assert.deepEqual(store.experience().pending, []);
});
test('ordinary mirror writes and deletion use equivalent IDs while retaining stable persisted media IDs', () => {
  const store = local(), stale = clone(store.snapshot()); stale.items[0].Id = WD; stale.items[0].UserData.IsFavorite = true; store.saveSnapshot(stale, [WD]); assert.equal(store.snapshot().items[0].Id, WC); assert.equal(store.snapshot().items[0].UserData.IsFavorite, true);
  store.removeSnapshotItem(WD); assert.deepEqual(store.snapshot().items, []); assert.deepEqual(store.snapshot().personCache.fingerprints, []);
});
test('explicit visible-work acknowledgement updates legacy follow aliases without recreating an unfollowed actor', () => {
  const store = local(), experience = new ExperienceStore(store); experience.update(next => { next.follows = [{ id: PC, acknowledged: [WC] }, { id: PD, acknowledged: [W2] }]; });
  assert.equal(experience.acknowledgeActorWorks(PD, [WD]), true); assert.deepEqual(store.experience().follows.map(f => f.id), [PC, PD]); assert.ok(store.experience().follows.every(f => f.acknowledged.length === 1 && f.acknowledged[0] === WD));
  experience.update(next => { next.follows = []; }); assert.equal(experience.acknowledgeActorWorks(PC, [WC]), false); assert.deepEqual(store.experience().follows, []);
});
test('download parent UUID aliases are valid while a disguised parent-child or parent-parent identity collision is rejected', () => {
  const series = movie(WC, PC, { Type: 'Series' }), season = movie(W2, PC, { Type: 'Season', SeriesId: WD });
  const episode = movie('40000000000040008000000000000003', PC, { Type: 'Episode', SeriesId: WD, SeasonId: D2 });
  assert.equal(validDownloadParents(episode, { series, season }), true);
  assert.equal(validDownloadParents({ ...episode, Id: WD }, { series, season }), false);
  assert.equal(validDownloadParents({ ...episode, SeasonId: WD }, { series, season: { ...season, Id: WD } }), false);
});
asyncTest('offline detail accepts an equivalent requested UUID while keeping cached IDs and pending overlays', async check => {
  const client = contract.client(); A.local.saveCatalogSnapshot(snapshot()); A.snapshot = A.local.snapshot(); A.experience.update(next => { next.offline = true; next.pending = [{ id: WD, field: 'favorite', value: true, revision: 1, item: movie(WD) }]; });
  const value = await loadDetail(client, WD);
  check(() => { assert.equal(value.offline, true); assert.equal(value.item.Id, WC); assert.equal(value.item.UserData.IsFavorite, true); assert.equal(contract.requests().length, 0); });
});
asyncTest('actual SDK actor callbacks show followed aliases and unfollow their complete group', async check => {
  const client = contract.client(); A.local.saveCatalogSnapshot(snapshot()); A.snapshot = A.local.snapshot(); A.experience.update(next => { next.offline = true; next.follows = [{ id: PD, acknowledged: [WD] }, { id: PC, acknowledged: [WC] }]; });
  const network = h.load('utils/NetworkOptions.ts'), f = require('./brand-forms.test.cjs').render('Actor', { appService: A, networkOptionsModule: network, locked: false, sessionClient: client, person: person(PD) });
  await f.view.refresh(); f.view.onPageShow(); const followed = f.view.followed, role = f.view.role(f.view.works[0]); f.view.follow();
  const follows = A.experience.snapshot().follows; check(() => { assert.equal(followed, true); assert.equal(role, 'Role'); assert.deepEqual(follows, []); });
});
asyncTest('real complete scan publication retains prior public IDs when the server changes UUID spelling', async check => {
  await contract.catalogClient(); const old = snapshot([movie()], false); old.libraries = [{ Id: LC, Name: 'Library', Type: 'CollectionFolder', CollectionType: 'movies' }]; old.memberships = [{ libraryId: LC, itemIds: [WC] }]; A.local.saveCatalogSnapshot(old);
  contract.catalogProvider(url => contract.response(url.pathname.endsWith('/UserViews') ? contract.page([{ Id: LD, Name: 'Fresh library', Type: 'CollectionFolder', CollectionType: 'movies' }]) : { ...contract.page([movie(WD, PD, { Name: 'Fresh movie', People: [person(PD, 'Fresh cast', 'Fresh role')] })]), StartIndex: 0 }));
  const progress = []; await A.sync(message => progress.push(message)); const saved = A.local.snapshot(), state = A.catalogState();
  check(() => { assert.equal(state.phase, 'complete'); assert.ok(progress.length); assert.equal(saved.items[0].Id, WC); assert.equal(saved.items[0].Name, 'Fresh movie'); assert.equal(saved.items[0].People[0].Id, PC); assert.equal(saved.items[0].People[0].Name, 'Fresh cast'); assert.equal(saved.libraries[0].Id, LC); assert.equal(saved.memberships[0].libraryId, LC); assert.deepEqual(saved.memberships[0].itemIds, [WC]); });
});
asyncTest('a new explicit aliased edit replaces older same-field intents and keeps unrelated durable records', async check => {
  contract.client(); A.local.saveCatalogSnapshot(snapshot()); A.snapshot = A.local.snapshot();
  A.experience.update(next => { next.pending = [
    { id: WD, field: 'favorite', value: true, revision: 1, item: movie(WD) },
    { id: WD, field: 'played', value: true, revision: 2, item: movie(WD, PC, { UserData: { ...movie().UserData, Played: true } }) },
    { id: W2, field: 'favorite', value: true, revision: 3, item: movie(W2) }
  ]; });
  const untouched = A.experience.snapshot().pending.slice(1).map(JSON.stringify);
  const queued = await A.edit(movie(WD), true, false, true), pending = A.local.experience().pending;
  check(() => { assert.equal(queued, true); assert.deepEqual(pending.slice(0, 2).map(JSON.stringify), untouched); const edit = pending[2]; assert.equal(edit.id, WC); assert.equal(edit.item.Id, WC); assert.equal(edit.value, false); assert.ok(edit.revision > 3); assert.equal(pending.length, 3); });
});
asyncTest('a new playback position replaces an older alias while retaining the persisted item representation', async check => {
  contract.client(); A.local.saveCatalogSnapshot(snapshot()); A.snapshot = A.local.snapshot();
  A.experience.update(next => { next.positions = [{ id: WD, ticks: 10, revision: 1, item: movie(WD) }, { id: W2, ticks: 30, revision: 2, item: movie(W2) }]; });
  const untouched = JSON.stringify(A.local.experience().positions[1]); A.recordOfflinePosition(movie(WD), 45000);
  const positions = A.local.experience().positions, saved = A.local.snapshot();
  check(() => { assert.equal(positions.length, 2); assert.equal(JSON.stringify(positions[0]), untouched); assert.equal(positions[1].id, WC); assert.equal(positions[1].item.Id, WC); assert.equal(positions[1].ticks, 450000000); assert.equal(saved.items.length, 1); assert.equal(saved.items[0].Id, WC); assert.equal(saved.items[0].UserData.PlaybackPositionTicks, 450000000); });
});
asyncTest('a delayed online alias confirmation cannot clear a newer offline action for the same actual media', async check => {
  const client = contract.client(), gate = h.deferred(); A.local.saveCatalogSnapshot(snapshot()); A.snapshot = A.local.snapshot();
  // The remote write is explicitly delayed; durable journals and mirror commits stay real.
  client.favorite = async () => { await gate.promise; };
  const older = A.edit(movie(WD), true, true); await contract.settle();
  const queued = await A.edit(movie(WC), true, false, true); const expected = JSON.stringify(A.local.experience().pending[0]);
  gate.resolve(); await older; const pending = A.local.experience().pending;
  check(() => { assert.equal(queued, true); assert.equal(pending.length, 1); assert.equal(JSON.stringify(pending[0]), expected); assert.equal(pending[0].value, false); assert.equal(applyPending(A.local.snapshot().items, pending)[0].UserData.IsFavorite, false); });
});
asyncTest('canonical actor removal handles an existing aliased intent without duplicating media or rewriting the intent', async check => {
  contract.client(); A.local.saveCatalogSnapshot(snapshot()); A.snapshot = A.local.snapshot();
  A.experience.update(next => { next.pending = [{ id: WD, field: 'favorite', value: true, revision: 1, item: movie(WD) }]; });
  const before = JSON.stringify(A.local.experience().pending), result = await contract.observed(A.removeActorCache(PD)), saved = A.local.snapshot();
  check(() => { assert.ifError(result.error); assert.equal(saved.items.length, 1); assert.equal(saved.items[0].Id, WC); assert.equal(saved.items[0].UserData.IsFavorite, true); assert.equal(saved.items[0].People[0].Id, PC); assert.deepEqual(saved.personCache.people, []); assert.deepEqual(saved.personCache.credits, []); assert.equal(saved.personCache.fingerprints.length, 1); assert.equal(JSON.stringify(A.local.experience().pending), before); });
});
function seedReplay() {
  const client = contract.client(); A.local.saveCatalogSnapshot(snapshot()); A.snapshot = A.local.snapshot();
  A.experience.update(state => {
    state.pending = [
      { id: WD, field: 'favorite', value: true, revision: 5, item: movie(WD) },
      { id: WC, field: 'played', value: false, revision: 4, item: movie() },
      { id: WC, field: 'favorite', value: false, revision: 2, item: movie() }
    ];
    state.positions = [
      { id: WD, ticks: 780000000, revision: 5, item: movie(WD) },
      { id: WC, ticks: 120000000, revision: 3, item: movie() }
    ];
  });
  const calls = [];
  client.played = async (id, value) => { calls.push(['played', id, value]); };
  client.favorite = async (id, value) => { calls.push(['favorite', id, value]); };
  client.offlinePosition = async (id, ticks) => { calls.push(['position', id, ticks]); };
  return { client, calls };
}
const expectedReplay = [['played', WC, false], ['favorite', WD, true], ['position', WD, 780000000]];
const journal = () => { const state = A.local.experience(); return JSON.stringify([state.pending, state.positions]); };
asyncTest('alias replay sends only the latest of each field in played, favorite, position order', async check => {
  const { calls } = seedReplay(); await A.flushPending();
  const saved = A.local.snapshot();
  check(() => {
    assert.deepEqual(calls, expectedReplay); assert.equal(journal(), '[[],[]]');
    assert.deepEqual(saved.items.map(i => i.Id), [WC]); assert.equal(saved.items[0].UserData.IsFavorite, true);
    assert.equal(saved.items[0].UserData.PlaybackPositionTicks, 780000000);
    assert.equal(A.snapshot.items[0].UserData.PlaybackPositionTicks, 780000000);
  });
});
asyncTest('partial alias replay fails before position and leaves the entire raw journal for retry', async check => {
  const { client, calls } = seedReplay(), before = journal(), favorite = client.favorite;
  client.favorite = async () => { throw Error('login_expired'); };
  const failed = await contract.observed(A.flushPending()), retained = journal(), prefix = calls.splice(0);
  client.favorite = favorite; await A.flushPending();
  check(() => {
    assert.equal(failed.error?.message, 'login_expired'); assert.equal(retained, before);
    assert.deepEqual(prefix, [expectedReplay[0]]); assert.deepEqual(calls, expectedReplay); assert.equal(journal(), '[[],[]]');
  });
});
for (const change of ['revision', 'spelling', 'superseded revision']) asyncTest('late alias replay cannot clear a changed raw ' + change + ' during the final request', async check => {
  const { client, calls } = seedReplay(), sent = h.deferred(), release = h.deferred();
  client.offlinePosition = async (id, ticks) => { calls.push(['position', id, ticks]); sent.resolve(); await release.promise; };
  const flushing = A.flushPending(); await sent.promise;
  A.experience.update(state => {
    const position = state.positions[0];
    if (change === 'revision') { position.revision++; position.ticks = 990000000; }
    if (change === 'spelling') { position.id = WC; position.item.Id = WC; state.positions[1].id = WD; state.positions[1].item.Id = WD; }
    if (change === 'superseded revision') state.positions[1].revision++;
  });
  const expected = journal(); release.resolve(); await flushing;
  check(() => { assert.equal(journal(), expected); assert.deepEqual(calls, expectedReplay); });
});
asyncTest('alias replay preserves the entire journal through a failed home mirror write', async check => {
  const { calls } = seedReplay(), before = journal(), local = A.local, save = local.saveHome;
  local.saveHome = () => { throw Error('disk_full'); };
  const failed = await contract.observed(A.flushPending()), retained = journal();
  local.saveHome = save; await A.flushPending();
  check(() => {
    assert.equal(failed.error?.message, 'sync_cache_write_failed'); assert.equal(retained, before);
    assert.deepEqual(calls, [...expectedReplay, ...expectedReplay]); assert.equal(journal(), '[[],[]]');
    assert.equal(local.snapshot().items[0].UserData.PlaybackPositionTicks, 780000000);
  });
});
if (require.main === module) contract.run(tests).catch(error => { console.error(error); process.exitCode = 1; });
module.exports = tests;
