const assert = require('node:assert/strict');
const { fixture, current, eager, hintControl, profiles, movie, person, actorProfiles, dataSources } = require('./actor-list-fixture.cjs');
const tests = [], test = (name, run) => tests.push([name, run]);
test('explicit twelve-row viewport preserves all40000 profiles and reaches first and final windows', () => {
  const all = actorProfiles(Array.from({ length: 40000 }, (_, i) => { const name = 'Scale Actor ' + String(i).padStart(6, '0'); return { ...movie(name), Id: 'work-' + i, People: [{ ...person(name), Id: 'actor-' + i }] }; })), f = fixture(all);
  assert.equal(f.view.actorSource.totalCount(), 40000); assert.equal(f.view.actorSource.getData(39999).person.Name, 'Scale Actor 039999');
  assert.equal(f.images().length, 12); assert.equal(f.imageCreations(), 12);
  assert.deepEqual(f.images().map(i => i.imageId), all.slice(0, 12).map(p => p.person.Id));
  f.scrollTo(39988); assert.equal(f.images().length, 12); assert.equal(f.imageCreations(), 24);
  assert.deepEqual(f.images().map(i => i.imageId), all.slice(-12).map(p => p.person.Id));
  f.update([]); assert.equal(f.view.actorSource.totalCount(), 0); assert.equal(f.images().length, 0);
});
test('ordinary100-row negative control remains eager and cannot be silently viewport-truncated', () => {
  const all = Array.from({ length: 100 }, (_, i) => { const p = profiles('Actor ' + i)[0]; p.person.Id = 'actor-' + i; return p; });
  const f = fixture(all, eager); assert.equal(f.images().length, 100); assert.equal(f.imageCreations(), 100);
});
test('complete source reload changes window metadata and then new-account data without old callbacks', () => {
  const all = Array.from({ length: 30 }, (_, i) => { const p = profiles('Actor ' + i)[0]; p.person.Id = 'actor-' + i; return p; }), f = fixture(all);
  f.scrollTo(18); const next = all.map(p => ({ ...p, person: { ...p.person, Name: p.person.Name + ' updated' } })); f.update(next);
  assert.equal(f.view.actorSource.totalCount(), 30); assert.equal(f.images().length, 12); assert.ok(f.texts().includes('Actor 29 updated')); assert.ok(!f.texts().includes('Actor 29'));
  f.scrollTo(0); f.update([]); const other = profiles('Other')[0]; other.person.Id = 'other'; f.update([other]);
  assert.deepEqual(f.images().map(i => i.imageId), ['other']); assert.equal(f.view.actorSource.totalCount(), 1);
});


for (const initial of [[], profiles('Aster')]) test('first completed sync clears hint even with initial cached-person count ' + initial.length, () => {
  const f = fixture(initial, current, { first: 0, count: 12 }, 0);
  assert.ok(f.texts().some(v => v?.name === 'app.string.actors_sync_hint'));
  f.service.snapshot.syncedAt = 123; f.view.actorIndexPresent = true; f.view.hasActorProfiles = true; f.view.lastSyncedAt = 123; f.update(profiles('Aster'));
  assert.ok(!f.texts().some(v => v?.name === 'app.string.actors_sync_hint'));
  assert.ok(f.actions().some(a => a.label?.name === 'app.string.actor_clear_cache'));
});
test('returning to the same nonempty actor list renews only the current clear action', () => {
  const rows = profiles('Aster'), f = fixture(rows);
  const clear = () => f.actions().find(a => a.label?.name === 'app.string.actor_clear_cache').onSelect;
  const old = clear();
  ++f.view.browseVisit;
  f.update(rows);
  const fresh = clear();
  old();
  assert.equal(f.events.length, 0);
  fresh();
  assert.deepEqual(f.events, [['remove', undefined, undefined]]);
});
test('unobserved snapshot negative control preserves the native stale-hint counterexample', () => {
  const f = fixture([], hintControl, { first: 0, count: 12 }, 0);
  f.service.snapshot.syncedAt = 123; f.view.actorIndexPresent = true; f.view.hasActorProfiles = true; f.view.lastSyncedAt = 123; f.update(profiles('Aster'));
  assert.ok(f.texts().some(v => v?.name === 'app.string.actors_sync_hint'));
  assert.ok(f.actions().some(a => a.label?.name === 'app.string.actor_clear_cache'));
});


test('typed source preserves complete profile objects and duplicate/unregistered listener semantics', () => {
  const source = new dataSources.ListDataSource(), rows = profiles('Actor'), events = [];
  const one = { onDataReloaded: () => events.push('one') }, two = { onDataReloaded: () => events.push('two') };
  source.registerDataChangeListener(one); source.registerDataChangeListener(one); source.registerDataChangeListener(two); source.replace(rows);
  assert.equal(source.totalCount(), 1); assert.strictEqual(source.getData(0), rows[0]); assert.deepEqual(events, ['one', 'two']);
  source.unregisterDataChangeListener(one); source.replace([]); assert.equal(source.totalCount(), 0); assert.deepEqual(events, ['one', 'two', 'two']);
});
test('existing media grid source preserves MediaItem objects and reload notifications', () => {
  const source = new dataSources.MediaGridDataSource(), item = movie('Actor'); let reloads = 0;
  source.registerDataChangeListener({ onDataReloaded: () => reloads++ }); source.replace([item]);
  assert.equal(source.totalCount(), 1); assert.strictEqual(source.getData(0), item); source.replace([]);
  assert.equal(source.totalCount(), 0); assert.equal(reloads, 2);
});

for (const [name, run] of tests) { run(); console.log('PASS ' + name); }
console.log(tests.length + ' actor list cases passed. SDK fixtures do not prove native layout or real Jellyfin.');
