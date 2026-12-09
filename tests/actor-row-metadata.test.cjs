const assert = require('node:assert/strict');
const { fixture, profiles, movie, person, actorProfiles, control } = require('./actor-list-fixture.cjs');
const tests = [], test = (name, run) => tests.push([name, run]);
test('same-ID metadata replacement updates visible and accessible name plus original detail and removal actions', () => {
  const before = profiles('Aster Before'), after = profiles('Aster After');
  assert.deepEqual(before[0].tags, []); assert.equal(before[0].unplayed, after[0].unplayed);
  const f = fixture(before); f.update(after);
  assert.ok(f.texts().includes('Aster After')); assert.ok(!f.texts().includes('Aster Before'));
  const button = f.buttons().find(b => b.accessibilityText === 'Aster After'); assert.ok(button); button.onClick();
  assert.equal(f.events.at(-1)[1].params.personId, 'actor-a'); assert.equal(f.events.at(-1)[1].params.personName, 'Aster After');
  f.actions().find(a => a.label.name === 'app.string.remove').onSelect();
  assert.deepEqual(f.events.at(-1), ['remove', 'actor-a', 'Aster After']);
});
test('image-tag-only replacement refreshes original CachedImage parameters', () => {
  const f = fixture(profiles('Aster', 'old-image')); f.update(profiles('Aster', 'new-image'));
  assert.equal(f.images().length, 1); assert.equal(f.images()[0].imageId, 'actor-a'); assert.equal(f.images()[0].tag, 'new-image');
  f.update(profiles('Aster')); assert.equal(f.images()[0].tag, '');
});
test('unchanged fresh profiles retain their existing row', () => {
  const f = fixture(profiles('Aster', 'image')); f.update(profiles('Aster', 'image'));
  assert.equal(f.imageCreations(), 1); assert.equal(f.images().length, 1);
});
test('original played counts and follow/new-work changes still replace summary rows', () => {
  const f = fixture(profiles('Aster')), work = movie('Aster'); work.UserData = { Played: true, PlayCount: 3 };
  f.update(actorProfiles([work], [{ id: 'actor-a', acknowledged: [] }]));
  assert.ok(f.texts().some(v => v?.name === 'app.string.actor_counts' && v.args.join(',') === '1,1,0'));
  assert.ok(f.texts().some(v => v?.name === 'app.string.actor_new_count' && v.args[0] === 1));
});
test('tag evidence callback uses the new actor profile and supporting work', () => {
  const works = (name, genre) => ['one', 'two', 'three'].map(Id => ({ ...movie(name), Id, Genres: [genre] }));
  const f = fixture(actorProfiles(works('Aster', 'Crime')));
  f.update(actorProfiles(works('Aster After', 'Mystery')));
  const tag = f.actions().find(a => a.label === 'Mystery'); assert.ok(tag); tag.onSelect();
  assert.equal(f.events.at(-1)[1].person.Name, 'Aster After'); assert.equal(f.events.at(-1)[2].works[0].Genres[0], 'Mystery');
});
test('empty/new-account replacement drops old rows and callbacks', () => {
  const f = fixture(profiles('Aster')); f.update([]); assert.equal(f.images().length, 0); assert.equal(f.buttons().length, 0);
  const work = movie('Other'); work.People[0].Id = 'actor-b'; f.update(actorProfiles([work]));
  assert.deepEqual(f.images().map(i => i.imageId), ['actor-b']); assert.ok(!f.texts().includes('Aster'));
});
test('distinct actor rows and existing order survive name changes with punctuation', () => {
  const a = movie('同名|:[]'), b = { ...movie('同名|:[]'), Id: 'work-b', People: [{ ...person('同名|:[]'), Id: 'actor-b' }] };
  const f = fixture(actorProfiles([a, b])); a.People = [person('新姓名|:[]')]; f.update(actorProfiles([a, b]));
  assert.equal(f.images().length, 2); assert.ok(f.texts().includes('新姓名|:[]')); assert.ok(f.texts().includes('同名|:[]'));
});
test('old row-key negative control reproduces stale name and captured route despite fresh profiles', () => {
  const f = fixture(profiles('Aster Before'), control); f.update(profiles('Aster After'));
  assert.ok(f.texts().includes('Aster Before')); assert.ok(!f.texts().includes('Aster After'));
  f.buttons().find(b => b.accessibilityText === 'Aster Before').onClick();
  assert.equal(f.events.at(-1)[1].params.personName, 'Aster Before');
});
for (const [name, run] of tests) { run(); console.log('PASS ' + name); }
console.log(tests.length + ' actor row metadata cases passed. SDK retained rows do not prove native layout, image pixels or real Jellyfin.');
