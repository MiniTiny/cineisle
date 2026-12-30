// Expected results come from the fixed phone repository's cache queries, independent of online limits.
const assert = require('node:assert/strict');
const h = require('./feature-regression.test.cjs');
const { cachedHome } = h.load('service/HomeFeed.ets');
const { ExperienceState } = h.load('utils/Experience.ts');
const tests = [], test = (name, action) => tests.push({ name, action });
const date = n => new Date(Date.UTC(2025, 0, 1, 0, 0, n)).toISOString();
const uid = n => n.toString(16).padStart(32, '0');
const dashed = n => uid(n).replace(/(.{8})(.{4})(.{4})(.{4})(.{12})/, '$1-$2-$3-$4-$5').toUpperCase();
const film = (id, n, ticks = 0) => ({ ...h.film(id), DateCreated: date(n),
  UserData: { PlaybackPositionTicks: ticks, LastPlayedDate: date(n), Played: false } });
const ep = (id, series, n, index, ticks = 0, season = 1) => ({ ...film(id, n, ticks), Type: 'Episode',
  SeriesId: series, SeasonId: 'season-' + series, ParentIndexNumber: season, IndexNumber: index });
const list = (items, state) => cachedHome(h.snapshot(items), state);
const ids = (sections, id) => (sections.find(s => s.id === id)?.items ?? []).map(i => i.Id);
const snapshot = items => h.snapshot(items, [h.library('movies')], [{ libraryId: 'movies', itemIds: items.map(i => i.Id) }]);
const position = (item, ticks, revision, viewedAt) => ({ id: item.Id, item, ticks, revision, viewedAt });

test('unsynced and authoritative empty catalogs yield no preview', () => {
  const s = snapshot([film('private', 1, 1)]); s.syncedAt = 0;
  assert.deepEqual(cachedHome(s), []);
  assert.deepEqual(cachedHome(snapshot([])), []);
});
test('resume uses positive ticks, even on played movies, and includes only movies and mapped episodes', () => {
  const watched = film('played', 4, 5); watched.UserData.Played = true;
  const rows = [watched, ep('episode', 's', 6, 1, 10), film('zero', 8), { ...film('series', 10, 3), Type: 'Series' },
    { ...film('season', 12, 2), Type: 'Season' }, { ...ep('no-parent', 's', 14, 1, 5), SeasonId: undefined }];
  assert.deepEqual(ids(list(rows), 'resume'), ['episode', 'played']);
});
test('resume orders by latest viewing, resolves tied UUIDs ascending and treats a missing timestamp as zero', () => {
  const a = film(dashed(10), 9, 1), b = film(uid(11), 7, 1), c = film('missing', 80, 10), d = film('latest', 3, 4);
  b.UserData.LastPlayedDate = date(9); c.UserData.LastPlayedDate = undefined; d.UserData.LastPlayedDate = date(15);
  assert.deepEqual(ids(list([b, c, a, d]), 'resume'), ['latest', a.Id, b.Id, 'missing']);
});
for (const size of [29, 30, 31]) test('resume window ' + size, () => {
  const items = Array.from({ length: size }, (_, n) => film(uid(n), n, n + 1));
  assert.deepEqual(ids(list(items), 'resume'), Array.from({ length: Math.min(size, 30) }, (_, n) => uid(size - n - 1)));
});
test('unusable episode links consume resume slots without publishing or refilling them', () => {
  const rows = Array.from({ length: 30 }, (_, n) => film(uid(n), n, 10));
  rows.push({ ...ep(uid(40), 's', 40, 1, 8), SeasonId: dashed(40) },
    { ...ep('one', 'series', 41, 1, 4), SeasonId: 'series' },
    { ...ep('two', 's', 42, 1, 9), SeasonId: 'bad/path' });
  assert.deepEqual(ids(list(rows), 'resume'), Array.from({ length: 27 }, (_, n) => uid(29 - n)));
});

test('an unmappable episode occupies a resume slot before mapping', () => {
  const items = Array.from({ length: 30 }, (_, n) => film(uid(n), n, 10));
  items.push({ ...ep('broken', '', 50, 2, 1), SeriesId: undefined });
  assert.deepEqual(ids(list(items), 'resume'), Array.from({ length: 29 }, (_, n) => uid(29 - n)));
});
test('next up preserves first group order, then takes the earliest untouched episode per series', () => {
  const items = [ep('in-progress', 'a', 90, 1, 9), ep('b2', 'b', 80, 2), ep('a-s2', 'a', 60, 1, 0, 2),
    ep('a3', 'a', 50, 3), ep('a2', 'a', 1, 2), ep('only-started', 'c', 40, 2, 2), ep('done', 'b', 100, 1)];
  items.at(-1).UserData.Played = true;
  const sections = list(items);
  assert.deepEqual(ids(sections, 'nextup'), ['a2', 'b2']);
  assert.deepEqual(ids(sections, 'resume'), ['in-progress', 'only-started']);
});
test('missing season and episode numbers default to zero and equal ordinals keep query order', () => {
  const a = ep('s1', 's', 1, 1), b = ep('zero-old', 's', 5, 0, 0, 0);
  const c = { ...ep('zero-new', 's', 10, 9), IndexNumber: undefined, ParentIndexNumber: undefined, UserData: undefined };
  assert.deepEqual(ids(list([a, b, c]), 'nextup'), ['zero-new']);
});
test('next up groups UUID spellings and never emits missing series or season records', () => {
  const rows = [ep('two', dashed(42), 90, 2), ep('one', uid(42), 70, 1),
    { ...ep('no-season', 'x', 80, 1), SeasonId: null }, { ...ep('no-series', 'y', 60, 1), SeriesId: null }];
  assert.deepEqual(ids(list(rows), 'nextup'), ['one']);
});
for (const size of [199, 200, 201]) test('next up applies the unplayed window before grouping ' + size, () => {
  const rows = Array.from({ length: size }, (_, n) => ep(uid(n), 's', 500 - n, size - n));
  const played = ep('played', 'other', 900, 0); played.UserData.Played = true;
  assert.deepEqual(ids(list([played, film('movie', 800), ...rows]), 'nextup'), [uid(Math.min(size, 200) - 1)]);
});
test('progress and unmappable episodes consume window slots while already-played episodes do not', () => {
  const rows = Array.from({ length: 199 }, (_, n) => ep(uid(n), 's', 500 - n, n, 99));
  const missing = { ...ep('missing', 'm', 290, 1), SeasonId: undefined };
  const last = ep('last', 's', 1, 1);
  assert.deepEqual(ids(list([...rows, missing, last]), 'nextup'), []);
  missing.UserData.Played = true;
  assert.deepEqual(ids(list([...rows, missing, last]), 'nextup'), ['last']);
});
test('next up limits successful series selections to twenty after excluding groups without untouched episodes', () => {
  const rows = Array.from({ length: 25 }, (_, n) => ep(uid(n), 's-' + n, 60 - n, 1, n < 3 ? 9 : 0));
  assert.deepEqual(ids(list(rows), 'nextup'), Array.from({ length: 20 }, (_, n) => uid(n + 3)));
});
test('pending positions and played edits change eligibility before limiting, without modifying any inputs', () => {
  const e = ep(dashed(34), 's', 3, 1), e2 = ep('s-2', 's', 5, 2), e3 = ep('s-3', 's', 9, 3);
  const a = film(uid(65), 10, 8), b = film(uid(66), 20, 8), state = new ExperienceState();
  state.positions.push(position({ ...e, Id: uid(34) }, 66, 2, Date.parse(date(90))), position(e, 0, 1),
    position({ ...a, Id: dashed(65) }, 0, 4));
  state.pending.push({ id: e2.Id, field: 'played', value: true, revision: 3, item: e2 });
  const s = snapshot([a, b, e, e2, e3]), before = JSON.stringify([s, state]), out = cachedHome(s, state);
  assert.deepEqual(ids(out, 'resume'), [e.Id, b.Id]);
  assert.equal(out[0].items[0].UserData.PlaybackPositionTicks, 66);
  assert.deepEqual(ids(out, 'nextup'), [e3.Id]);
  assert.equal(JSON.stringify([s, state]), before);
});
test('latest uses library membership, movie and series kinds, independent limits and area order', () => {
  const rows = Array.from({ length: 27 }, (_, n) => film(uid(n), n));
  const show = { ...film('show', 40), Type: 'Series' }, episode = ep('e', 'show', 100, 1);
  const libs = ['b', 'a', 'empty', 'music'].map(id => h.library(id)); libs[3].CollectionType = 'music';
  const s = h.snapshot([...rows, show, episode], libs, [
    { libraryId: 'a', itemIds: [...rows.map(r => r.Id), episode.Id, show.Id] },
    { libraryId: 'b', itemIds: [rows[3].Id, rows[3].Id, rows[1].Id] },
    { libraryId: 'music', itemIds: [rows[4].Id] }, { libraryId: 'empty', itemIds: [] }
  ]);
  const result = cachedHome(s);
  assert.deepEqual(result.map(v => v.id), ['nextup', 'library-b', 'library-a']);
  assert.deepEqual(ids(result, 'library-b'), [uid(3), uid(1)]);
  assert.deepEqual(ids(result, 'library-a'), ['show', ...Array.from({ length: 19 }, (_, n) => uid(26 - n))]);
  assert.equal(result.at(-1).kind, 'latest');
});
test('canonical membership resolves duplicate spelling and stable UTC millisecond ties', () => {
  const a = film(dashed(5), 3), b = film(uid(6), 3);
  a.DateCreated = '2025-01-01T00:00:03.0000010';
  const s = snapshot([b, a, { ...a, Id: uid(5) }]);
  assert.deepEqual(ids(cachedHome(s), 'library-movies'), [a.Id, b.Id]);
});
test('catalog visibility applies to dynamic and library shelves before pending overlay', () => {
  const visible = film('visible', 5, 1), hidden = film('gone', 99, 8);
  const s = snapshot([visible, hidden, ep('deleted', 's', 50, 2)]);
  s.personCache = { version: 1, catalogComplete: true, fingerprints: [{ itemId: visible.Id, signature: 'a'.repeat(64) }], people: [], credits: [] };
  assert.deepEqual(cachedHome(s).map(section => section.items.map(i => i.Id)), [['visible'], ['visible']]);
});
test('flat legacy snapshots preserve alphabetical browsing alongside resume and next up', () => {
  const out = list([film('z', 9, 2), film('a', 6), ep('episode', 's', 7, 1)]);
  assert.deepEqual(out.map(s => s.id), ['resume', 'nextup', 'cached']);
  assert.deepEqual(ids(out, 'cached'), ['a', 'z']);
});
test('large library keeps full underlying directory while its homepage has twenty entries', () => {
  const s = snapshot(Array.from({ length: 40000 }, (_, n) => film('item-' + n, n)));
  const result = cachedHome(s);
  assert.equal(result.length, 1);
  assert.deepEqual(ids(result, 'library-movies'), Array.from({ length: 20 }, (_, n) => 'item-' + (39999 - n)));
  assert.equal(s.items.length, 40000); assert.equal(s.memberships[0].itemIds.length, 40000);
});

for (const { name, action } of tests) { action(); console.log('PASS ' + name); }
console.log(tests.length + ' cached home queries passed. Host catalog and intent fixtures only.');
