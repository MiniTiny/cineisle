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
test('acknowledging all works replaces the visible count and its accessible description with followed status', () => {
  const first = movie('Aster'), second = { ...first, Id: 'work-b' };
  const following = ids => [{ id: 'actor-a', acknowledged: ids }];
  const view = fixture(actorProfiles([first], following([])));
  const check = (key, count) => {
    const status = view.texts().filter(t => ['app.string.actor_new_count', 'app.string.actor_followed'].includes(t?.name));
    assert.equal(status.length, key ? 1 : 0);
    if (key) {
      assert.equal(status[0].name, 'app.string.' + key);
      assert.deepEqual(Array.from(status[0].args), count === undefined ? [] : [count]);
    }
    const summary = view.buttons().find(b => b.accessibilityText === 'Aster');
    assert.equal(summary.accessibilityDescription, key ? 'actor_counts\n' + key : 'actor_counts');
  };
  check('actor_new_count', 1);
  view.update(actorProfiles([first], following([first.Id])));
  check('actor_followed');
  view.update(actorProfiles([first, second], following([first.Id])));
  check('actor_new_count', 1);
  view.update(actorProfiles([first, second], following([])));
  check('actor_new_count', 2);
  view.update(actorProfiles([first, second]));
  check();
});
test('an actor with no remaining visible credits keeps the followed status without a zero badge', () => {
  const [profile] = profiles('Aster');
  const f = fixture([{ ...profile, followed: true, newCount: 0, works: [], unplayed: 0 }]);
  assert.ok(f.texts().some(t => t?.name === 'app.string.actor_followed'));
  assert.ok(!f.texts().some(t => t?.name === 'app.string.actor_new_count'));
  f.buttons().find(b => b.accessibilityText === 'Aster').onClick();
  assert.equal(f.events.at(-1)[1].params.personId, 'actor-a');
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
test('each locale has a standalone followed label and one new-work count when needed', () => {
  const fs = require('node:fs'), path = require('node:path');
  const root = path.join(__dirname, '../entry/src/main/resources');
  const packs = fs.readdirSync(root).map(name => path.join(root, name, 'element/string.json')).filter(p => fs.existsSync(p));
  assert.equal(packs.length, 26);
  for (const pack of packs) {
    const strings = new Map(JSON.parse(fs.readFileSync(pack, 'utf8')).string.map(r => [r.name, r.value]));
    const label = strings.get('actor_followed'), count = strings.get('actor_new_count');
    assert.ok(label?.trim() && !label.includes('%'), pack);
    assert.notEqual(label, strings.get('follow'), pack);
    assert.ok(count.startsWith(label + ' · '), pack);
    assert.deepEqual(count.match(/%[ds]/g), ['%d'], pack);
    if (pack === path.join(root, 'base/element/string.json')) {
      assert.equal(label, '已关注');
      assert.equal(count, '已关注 · 上次查看后新增 %d 部作品');
    }
  }
});
for (const [name, run] of tests) { run(); console.log('PASS ' + name); }
console.log(tests.length + ' actor row metadata cases passed. SDK retained rows do not prove native layout, image pixels or real Jellyfin.');
