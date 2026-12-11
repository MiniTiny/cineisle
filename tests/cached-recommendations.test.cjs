const contract = require('./catalog-contract-fixture.cjs').make('cached-recommendations');
const { assert, h } = contract;
const { CachedRecommendations } = h.load('utils/CachedRecommendations.ts');
const { ExperienceState, discovery, rankDiscoveries } = h.load('utils/Experience.ts');
const tests = [], test = (name, fn) => tests.push({ name, action: async check => check(fn) });
const movie = (id, data = {}) => ({ Id: id, Name: id, Type: 'Movie', ...data });
const watched = (id, date, data = {}) => movie(id, { UserData: { Played: true, LastPlayedDate: date }, ...data });
const person = (id, name = id, type = 'Actor') => ({ Id: id, Name: name, Type: type });
const state = data => Object.assign(new ExperienceState(), data);
const ids = value => Array.from(value.items, item => item.Id);
const cache = (items, discover = false, prefs, actors = []) => {
  const snapshot = h.snapshot(items); snapshot.actors = actors;
  return CachedRecommendations.select(snapshot, prefs, discover);
};
const follow = id => ({ id, name: id, acknowledged: [] });

for (const discover of [false, true]) test('empty cached feed has no items or retained reasons ' + discover, () => {
  assert.deepEqual(cache([], discover), { items: [], discoveries: [] });
});
test('rewatch strictly selects watched movies and series', () => {
  const input = [watched('movie'), watched('series', undefined, { Type: 'Series' }),
    movie('unwatched', { UserData: { Played: false } }), movie('unknown'),
    movie('wrong-boolean', { UserData: { Played: 'true' } }),
    watched('episode', undefined, { Type: 'Episode' }), watched('season', undefined, { Type: 'Season' }), watched('collection', undefined, { Type: 'BoxSet' })];
  assert.deepEqual(ids(cache(input)), ['movie', 'series']);
});
test('rewatch sorts by cached played time then binary identity', () => {
  assert.deepEqual(ids(cache([watched('z', '2020-01-01T00:00:00Z'), watched('b', '2026-01-01T00:00:00Z'), watched('a', '2026-01-01T00:00:00Z')])), ['a', 'b', 'z']);
});
test('rewatch source zero default distinguishes missing metadata from pre-epoch dates', () => {
  const input = [watched('d-before', '1960-01-01T00:00:00Z'), watched('b-invalid', 'invalid'), watched('c-epoch', '1970-01-01T00:00:00Z'), watched('a-missing')];
  assert.deepEqual(ids(cache(input)), ['a-missing', 'b-invalid', 'c-epoch', 'd-before']);
});
for (const size of [29, 30, 31, 201]) test('rewatch result boundary ' + size, () => {
  const input = Array.from({ length: size }, (_, i) => watched('m' + String(i).padStart(3, '0'))).reverse();
  const result = cache(input); assert.equal(result.items.length, Math.min(size, 30));
  assert.deepEqual(ids(result), Array.from({ length: Math.min(size, 30) }, (_, i) => 'm' + String(i).padStart(3, '0')));
  assert.deepEqual(result.discoveries, []);
});
test('rewatch applies pending played state before eligibility', () => {
  const prefs = state({ pending: [{ id: 'old', field: 'played', value: false, revision: 1 }, { id: 'new', field: 'played', value: true, revision: 2 }] });
  assert.deepEqual(ids(cache([watched('old'), movie('new')], false, prefs)), ['new']);
});
test('rewatch applies pending position date before ordering', () => {
  const recent = watched('recent', '2026-12-11T12:00:00Z');
  const prefs = state({ positions: [{ id: 'recent', ticks: 10, revision: 1, item: recent }] });
  assert.deepEqual(ids(cache([watched('older', '2025-01-01T00:00:00Z'), watched('recent', '2020-01-01T00:00:00Z')], false, prefs)), ['recent', 'older']);
});
test('rewatch neither reads random nor changes with the current wall clock', () => {
  const random = Math.random, now = Date.now;
  try {
    Math.random = () => { throw Error('offline feed must not shuffle'); };
    Date.now = () => { throw Error('offline order uses cached metadata'); };
    const input = [watched('b'), watched('a')]; assert.deepEqual(ids(cache(input)), ['a', 'b']); assert.deepEqual(ids(cache(input)), ['a', 'b']);
  } finally { Math.random = random; Date.now = now; }
});
test('cache identities are deduplicated before either mode selects results', () => {
  assert.deepEqual(ids(cache([watched('a'), watched('a')])), ['a']);
  assert.deepEqual(ids(cache([movie('a'), movie('a')], true)), ['a']);
});
test('discovery excludes played works and non-work kinds', () => {
  assert.deepEqual(ids(cache([watched('watched'), movie('episode', { Type: 'Episode' }), movie('movie'), movie('series', { Type: 'Series', UserData: { Played: false } })], true)), ['movie', 'series']);
});
test('discovery sorts equal scores by creation date and identity', () => {
  assert.deepEqual(ids(cache([movie('old', { DateCreated: '2020-01-01T00:00:00Z' }), movie('b', { DateCreated: '2026-01-01T00:00:00Z' }), movie('a', { DateCreated: '2026-01-01T00:00:00Z' })], true)), ['a', 'b', 'old']);
});
test('discovery followed actors outweigh a favorite genre and recency', () => {
  const input = [movie('fresh', { DateCreated: '2026-12-01T00:00:00Z' }), movie('genre', { Genres: ['Crime'], DateCreated: '2025-01-01T00:00:00Z' }),
    movie('actor', { People: [person('followed')], DateCreated: '2020-01-01T00:00:00Z' }), watched('favorite', undefined, { Genres: [' crime '], UserData: { Played: true, IsFavorite: true } })];
  const result = cache(input, true, state({ follows: [follow('followed')] }));
  assert.deepEqual(ids(result), ['actor', 'genre', 'fresh']); assert.deepEqual(result.discoveries.map(value => value.score), [4, 2, 0]);
  assert.deepEqual(result.discoveries[0].actors, ['followed']); assert.deepEqual(result.discoveries[1].genres, ['Crime']);
});
test('discovery raw genre matches retain duplicate source evidence', () => {
  const result = cache([watched('favorite', undefined, { Genres: ['CRIME'], UserData: { Played: true, IsFavorite: true } }), movie('candidate', { Genres: ['Crime', 'Crime', ' crime '] })], true);
  assert.deepEqual(result.discoveries[0].genres, ['Crime', 'Crime', ' crime ']); assert.equal(result.discoveries[0].score, 6);
});
test('discovery cache matching does not use translated display aliases', () => {
  const result = cache([watched('favorite', undefined, { Genres: ['犯罪'], UserData: { Played: true, IsFavorite: true } }), movie('candidate', { Genres: ['Crime'] })], true);
  assert.deepEqual(result.discoveries[0].genres, []); assert.equal(result.discoveries[0].score, 0);
});
test('favorite episodes do not create work genre signals', () => {
  const result = cache([movie('episode', { Type: 'Episode', Genres: ['Crime'], UserData: { IsFavorite: true } }), movie('candidate', { Genres: ['Crime'] })], true);
  assert.deepEqual(ids(result), ['candidate']); assert.equal(result.discoveries[0].score, 0);
});
test('discovery uses Kotlin trim boundaries rather than ECMAScript BOM trimming', () => {
  const result = cache([watched('favorite', undefined, { Genres: ['\u00a0DRAMA\u00a0', '\ufeffCrime'], UserData: { Played: true, IsFavorite: true } }),
    movie('drama', { Genres: ['drama'] }), movie('crime', { Genres: ['Crime'] })], true);
  assert.deepEqual(ids(result), ['drama', 'crime']); assert.deepEqual(result.discoveries.map(value => value.score), [2, 0]);
});
test('source empty genre keys are not silently discarded', () => {
  const result = cache([watched('favorite', undefined, { Genres: [' '], UserData: { Played: true, IsFavorite: true } }), movie('candidate', { Genres: [''] })], true);
  assert.deepEqual(result.discoveries[0].genres, ['']); assert.equal(result.discoveries[0].score, 2);
});
test('followed person credits require Actor type and deduplicate names', () => {
  const prefs = state({ follows: [follow('a'), follow('b'), follow('director')] });
  const result = cache([movie('candidate', { People: [person('a', 'Same'), person('a', 'Same'), person('b', 'Same'), person('director', 'Director', 'Director'), person('unfollowed')] })], true, prefs);
  assert.deepEqual(result.discoveries[0].actors, ['Same']); assert.equal(result.discoveries[0].score, 4);
});
test('current cached person metadata supplies followed actor names', () => {
  const result = cache([movie('candidate', { People: [person('actor', 'Old')] })], true, state({ follows: [follow('actor')] }), [{ person: person('actor', 'Current'), playCount: 0, itemCount: 1 }]);
  assert.deepEqual(result.discoveries[0].actors, ['Current']); assert.equal(result.discoveries[0].score, 4);
});
test('pending favorites affect discovery signals and pending played states affect candidates', () => {
  const prefs = state({ pending: [{ id: 'favorite', field: 'favorite', value: true, revision: 1 }, { id: 'candidate', field: 'played', value: false, revision: 2 }, { id: 'remove', field: 'played', value: true, revision: 3 }] });
  const result = cache([watched('favorite', undefined, { Genres: ['Crime'] }), watched('candidate', undefined, { Genres: ['Crime'] }), movie('remove')], true, prefs);
  assert.deepEqual(ids(result), ['candidate']); assert.equal(result.discoveries[0].score, 2);
});
for (const size of [29, 30, 31]) test('discovery result boundary ' + size, () => {
  const result = cache(Array.from({ length: size }, (_, i) => movie('m' + String(i).padStart(3, '0'))), true);
  assert.equal(result.items.length, Math.min(size, 30)); assert.equal(result.discoveries.length, Math.min(size, 30));
});
test('discovery limits newest unwatched candidates before signal ranking', () => {
  const unplayed = Array.from({ length: 200 }, (_, i) => movie('candidate' + String(i).padStart(3, '0'), { DateCreated: '2025-01-01T00:00:00Z' }));
  const played = Array.from({ length: 50 }, (_, i) => watched('played' + i, undefined, { DateCreated: '2026-01-01T00:00:00Z' }));
  const outside = movie('outside', { DateCreated: '2020-01-01T00:00:00Z', People: [person('followed')] });
  const result = cache([...played, ...unplayed, outside], true, state({ follows: [follow('followed')] }));
  assert.equal(result.items.length, 30); assert.ok(!ids(result).includes('outside')); assert.equal(result.items[0].Id, 'candidate000');
});
test('candidate boundary includes a followed work at position200', () => {
  const input = Array.from({ length: 201 }, (_, i) => movie('candidate' + String(i).padStart(3, '0')));
  input[199].People = [person('followed')]; input[200].People = [person('followed'), person('second')];
  const result = cache(input, true, state({ follows: [follow('followed'), follow('second')] }));
  assert.equal(result.items[0].Id, 'candidate199'); assert.ok(!ids(result).includes('candidate200'));
});
test('cache tie identity ordering is stable and independent of locale collation', () => {
  assert.deepEqual(ids(cache([movie('a'), movie('_'), movie('A')], true)), ['A', '_', 'a']);
});
test('selection never mutates source metadata, cache order or pending data', () => {
  const snapshot = h.snapshot([watched('b'), movie('a', { Genres: ['Crime'] })]);
  const prefs = state({ pending: [{ id: 'b', field: 'played', value: false, revision: 1 }] });
  const before = JSON.stringify({ snapshot, prefs });
  CachedRecommendations.select(snapshot, prefs, false); CachedRecommendations.select(snapshot, prefs, true);
  assert.equal(JSON.stringify({ snapshot, prefs }), before);
});
test('online ranking matches raw genres and preserves repeated evidence', () => {
  const candidate = movie('candidate', { Genres: ['Crime', 'Crime'] });
  const values = discovery([candidate], [movie('favorite', { Genres: ['犯罪'], UserData: { IsFavorite: true } })], []);
  assert.deepEqual(values[0].genres, []); assert.equal(values[0].score, 0);
  const exact = discovery([candidate], [movie('favorite', { Genres: ['Crime'], UserData: { IsFavorite: true } })], []);
  assert.deepEqual(exact[0].genres, ['Crime', 'Crime']); assert.equal(exact[0].score, 4);
});
test('shared ranking does not reorder caller-owned reason arrays', () => {
  const values = [{ item: movie('z'), actors: [], genres: [], score: 0 }, { item: movie('a'), actors: [], genres: [], score: 0 }];
  const before = JSON.stringify(values); assert.equal(rankDiscoveries(values)[0].item.Id, 'a'); assert.equal(JSON.stringify(values), before);
});

if (require.main === module) contract.run(tests).catch(error => { console.error(error); process.exitCode = 1; });
module.exports = tests;
