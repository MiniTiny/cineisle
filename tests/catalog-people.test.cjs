const contract = require('./catalog-contract-fixture.cjs').make('catalog-people');
const { assert, h } = contract;
const fs = require('node:fs'), path = require('node:path');
const { CatalogPeople, validCatalogPeople } = h.load('utils/CatalogPeople.ts');
const { CatalogPersonState, LibrarySnapshot } = h.load('model/Models.ts');
const { validSnapshot } = h.load('utils/Cache.ts');
const { LocalStore } = h.load('service/LocalStore.ets');
const tests = [], test = (name, fn) => tests.push({ name, action: async check => check(fn) });
// Opaque SHA256-shaped inputs stand for boundary-produced signatures; these tests do not emulate the DTO encoder.
const BEFORE = 'a'.repeat(64), AFTER = 'b'.repeat(64);
const person = (id = 'p', name = 'First', extra = {}) => ({ Id: id, Name: name, Type: 'Actor', ...extra });
const movie = (id, people = [], extra = {}) => ({ Id: id, Name: id, Type: 'Movie', People: people, ...extra });
const row = (item, signature = BEFORE) => ({ item, signature });
const input = (items = []) => Object.assign(new LibrarySnapshot(), { items });
const seed = () => { const state = new CatalogPeople(); state.applyPage([row(movie('A', [person('p', 'First', { Role: 'A role' })])), row(movie('B', [person('p', 'Later', { Role: 'B role' })]))]); return state; };

test('first Actor metadata within a changed page is canonical and per-work roles remain independent', () => {
  const state = seed(); assert.equal(state.person('p').Name, 'First');
  assert.equal(state.creditsFor(movie('A'))[0].role, 'A role'); assert.equal(state.creditsFor(movie('B'))[0].role, 'B role');
});
test('a later changed page updates the canonical person without replacing an older work payload', () => {
  const state = new CatalogPeople(), work = movie('A', [person('p', 'Original')]), before = JSON.stringify(work);
  state.applyPage([row(work)]); state.applyPage([row(movie('B', [person('p', 'Current', { PrimaryImageTag: 'current-image' })]))]);
  assert.equal(state.person('p').Name, 'Current'); assert.equal(state.person('p').PrimaryImageTag, 'current-image'); assert.equal(JSON.stringify(work), before);
});
test('an unchanged earlier page cannot overwrite a newer canonical name', () => {
  const state = seed(); state.applyPage([row(movie('B', [person('p', 'Updated')]), AFTER)]);
  state.applyPage([row(movie('A', [person('p', 'First')]))]); assert.equal(state.person('p').Name, 'Updated');
});
test('cleared association on unchanged B stays absent when only A changes and recreates the person', () => {
  const state = seed(); assert.equal(state.remove('p'), true);
  state.applyPage([row(movie('A', [person('p', 'Updated A')]), AFTER), row(movie('B', [person('p', 'Later')]))]);
  assert.equal(state.person('p').Name, 'Updated A'); assert.equal(state.creditsFor(movie('A')).length, 1); assert.deepEqual(state.creditsFor(movie('B')), []);
});
test('all-person removal keeps signatures and unchanged synchronization does not restore people or links', () => {
  const state = seed(), before = JSON.stringify(state.snapshot().fingerprints); state.remove();
  state.applyPage([row(movie('A', [person()])), row(movie('B', [person()]))]);
  assert.deepEqual(state.persons(), []); assert.deepEqual(state.creditsFor(movie('A')), []); assert.equal(JSON.stringify(state.snapshot().fingerprints), before);
});
test('selected removal keeps other people and their work associations', () => {
  const state = new CatalogPeople(); state.applyPage([row(movie('A', [person('p'), person('q', 'Other')]))]); state.remove('p');
  assert.equal(state.person('p'), undefined); assert.equal(state.person('q').Name, 'Other'); assert.deepEqual(state.creditsFor(movie('A')).map(x => x.personId), ['q']);
});
test('changed empty work credits remove only that work association and retain orphan canonical metadata', () => {
  const state = seed(); state.applyPage([row(movie('A'), AFTER)]);
  assert.deepEqual(state.creditsFor(movie('A')), []); assert.equal(state.creditsFor(movie('B')).length, 1); assert.equal(state.person('p').Name, 'First');
});
test('episode metadata can update a canonical person without creating an episode work association', () => {
  const state = seed(); state.applyPage([row(movie('episode', [person('p', 'Episode name')], { Type: 'Episode' }))]);
  assert.equal(state.person('p').Name, 'Episode name'); assert.deepEqual(state.creditsFor(movie('episode', [], { Type: 'Episode' })), []); assert.equal(state.creditsFor(movie('A')).length, 1);
});
test('non Actor credits neither update canonical metadata nor create work associations', () => {
  const state = seed(); state.applyPage([row(movie('C', [person('p', 'Director', { Type: 'Director' })]))]);
  assert.equal(state.person('p').Name, 'First'); assert.deepEqual(state.creditsFor(movie('C')), []);
});
test('one page keeps first person metadata and one upserted association for repeated person IDs', () => {
  const state = new CatalogPeople(); state.applyPage([row(movie('A', [person('p', 'First', { Role: 'First role' }), person('p', 'Second', { Role: 'Last role' })]))]);
  assert.equal(state.person('p').Name, 'First'); assert.equal(state.creditsFor(movie('A')).length, 1); assert.equal(state.creditsFor(movie('A'))[0].role, 'Last role');
});
test('constructing and exporting state detach mutable metadata and association objects', () => {
  const original = seed().snapshot(), state = new CatalogPeople(original); original.people[0].Name = 'external'; original.credits[0].role = 'external';
  const copy = state.snapshot(); copy.people[0].Name = 'changed'; copy.credits[0].role = 'changed'; copy.fingerprints[0].signature = AFTER;
  assert.equal(state.person('p').Name, 'First'); assert.equal(state.creditsFor(movie('A'))[0].role, 'A role'); assert.equal(state.snapshot().fingerprints[0].signature, BEFORE);
});
test('generation pruning removes inaccessible signatures while retaining independent orphan people and credits', () => {
  const state = seed(), final = state.snapshot(['A']); assert.deepEqual(final.fingerprints.map(x => x.itemId), ['A']);
  assert.equal(final.people.length, 1); assert.equal(final.credits.length, 2); assert.equal(validCatalogPeople(final), true);
});
test('cold account file round trip preserves canonical names roles and all signatures', () => {
  const c = contract.client(), local = new LocalStore(h.context, c.session), snapshot = input([movie('A'), movie('B')]); snapshot.personCache = seed().snapshot(); local.saveSnapshot(snapshot);
  const cold = new LocalStore(h.context, c.session).snapshot(); assert.equal(JSON.stringify(cold.personCache), JSON.stringify(snapshot.personCache)); assert.equal(new CatalogPeople(cold.personCache).person('p').Name, 'First');
});
for (const dimension of ['userId', 'serverId']) test('person state remains isolated by ' + dimension, () => {
  const c = contract.client(), local = new LocalStore(h.context, c.session), snapshot = input(); snapshot.personCache = seed().snapshot(); local.saveSnapshot(snapshot);
  const other = new LocalStore(h.context, { ...c.session, [dimension]: 'separate' }); assert.notEqual(other.directory, local.directory); assert.equal(other.snapshot().personCache, undefined);
});
test('legacy flat cache remains valid and seeds old canonical metadata without fabricating DTO signatures', () => {
  const legacy = { syncedAt: 1, items: [movie('A', [person('p', 'Nested old')])], actors: [{ person: person('p', 'Existing canonical'), playCount: 0, itemCount: 1 }] };
  assert.equal(validSnapshot(legacy), true); const state = CatalogPeople.fromSnapshot(legacy);
  assert.equal(state.person('p').Name, 'Existing canonical'); assert.equal(state.creditsFor(movie('A')).length, 1); assert.deepEqual(state.snapshot().fingerprints, []); assert.equal(legacy.personCache, undefined);
});
test('explicitly empty authoritative metadata never falls back to nested legacy credits', () => {
  const snapshot = input([movie('A', [person()])]); snapshot.personCache = new CatalogPersonState();
  assert.deepEqual(CatalogPeople.fromSnapshot(snapshot).persons(), []); assert.equal(validSnapshot(snapshot), true);
});
test('present invalid authoritative metadata is rejected before the legacy flat cache fast path', () => {
  const legacy = { syncedAt: 1, items: [], actors: [] };
  for (const value of [null, {}, { version: 9, people: [], credits: [], fingerprints: [] }]) {
    assert.equal(validSnapshot({ ...legacy, personCache: value }), false); assert.throws(() => CatalogPeople.fromSnapshot({ ...legacy, personCache: value }));
  }
});
test('invalid present metadata is quarantined during cold recovery without deleting local media', () => {
  const c = contract.client(), local = new LocalStore(h.context, c.session), file = path.join(local.directory, 'library.json'), video = path.join(local.directory, 'retained.mp4');
  const corrupt = JSON.stringify({ syncedAt: 1, items: [], actors: [], personCache: { version: 7, people: [], credits: [], fingerprints: [] } });
  fs.writeFileSync(file, corrupt); fs.writeFileSync(video, 'retained fixture'); const cold = new LocalStore(h.context, c.session); assert.deepEqual(cold.snapshot().items, []); assert.equal(cold.recovered, true);
  const backups = fs.readdirSync(local.directory).filter(x => x.startsWith('library.json.corrupt-')); assert.equal(backups.length, 1); assert.equal(fs.readFileSync(path.join(local.directory, backups[0]), 'utf8'), corrupt); assert.equal(fs.readFileSync(video, 'utf8'), 'retained fixture');
});
test('cache format rejects duplicate identities and associations without a canonical person', () => {
  const state = seed().snapshot(); for (const change of [s => s.people.push({ ...s.people[0] }), s => s.credits.push({ ...s.credits[0] }), s => s.credits[0].personId = 'missing', s => s.fingerprints.push({ ...s.fingerprints[0] })]) {
    const corrupt = JSON.parse(JSON.stringify(state)); change(corrupt); assert.equal(validCatalogPeople(corrupt), false);
  }
});
test('100 rows keep the first canonical metadata within the same changed page', () => {
  const rows = Array.from({ length: 100 }, (_, i) => row(movie('m' + i, i === 0 ? [person('p', 'First page')] : i === 99 ? [person('p', 'Hundredth')] : [])));
  const state = new CatalogPeople(); state.applyPage(rows); assert.equal(state.person('p').Name, 'First page');
});
test('typed199 episodes split100 and99 allow a last-episode metadata update on the second page', () => {
  const state = new CatalogPeople(); state.applyPage([row(movie('series', [person('p', 'Series')], { Type: 'Series' }))]);
  const rows = Array.from({ length: 199 }, (_, i) => row(movie('e' + i, i === 0 ? [person('p', 'First episode')] : i === 198 ? [person('p', 'Last episode')] : [], { Type: 'Episode' })));
  state.applyPage(rows.slice(0, 100)); state.applyPage(rows.slice(100)); assert.equal(state.person('p').Name, 'Last episode'); assert.equal(state.snapshot().credits.length, 1);
});
test('invalid later signature cannot partially modify an otherwise valid changed page', () => {
  const state = seed(), before = JSON.stringify(state.snapshot());
  assert.throws(() => state.applyPage([row(movie('A', [person('p', 'Changed')]), AFTER), row(movie('C'), 'invalid')]), /catalog_sync_state_invalid/); assert.equal(JSON.stringify(state.snapshot()), before);
});
test('duplicate item identity within one page is rejected before applying either payload', () => {
  const state = seed(), before = JSON.stringify(state.snapshot()); assert.throws(() => state.applyPage([row(movie('C')), row(movie('C'), AFTER)]), /catalog_sync_state_invalid/); assert.equal(JSON.stringify(state.snapshot()), before);
});
test('invalid single removal cannot mean clear all people', () => {
  const state = seed(), before = JSON.stringify(state.snapshot()); for (const id of ['', '  ', null, 0]) assert.equal(state.remove(id), false); assert.equal(JSON.stringify(state.snapshot()), before);
});
test('cold reconstruction after explicit removal retains fingerprints and rejects unchanged resurrection', () => {
  const c = contract.client(), local = new LocalStore(h.context, c.session), state = seed(); state.remove(); const snapshot = input([movie('A', [person()]), movie('B', [person()])]); snapshot.personCache = state.snapshot(); local.saveSnapshot(snapshot);
  const resumed = CatalogPeople.fromSnapshot(new LocalStore(h.context, c.session).snapshot()); resumed.applyPage([row(movie('A', [person()])), row(movie('B', [person()]))]); assert.deepEqual(resumed.persons(), []); assert.equal(resumed.snapshot().fingerprints.length, 2);
});

if (require.main === module) contract.run(tests).catch(error => { console.error(error); process.exitCode = 1; });
module.exports = tests;
