// Literal expectations come from the fixed Android225 repository/profile/DAO sources.
// Index, JellyfinClient and stores execute; HTTP, files and ArkUI use the shared platform fixtures.
const f = require('./catalog-contract-fixture.cjs').make('online-discovery-signals');
const { assert, h, A, movie, response, page } = f;
const { discovery } = h.load('utils/Experience.ts');
const { rankActors } = h.load('utils/Protocol.ts');
const vectors = require('./fixtures/online-discovery-signals.json');
const tests = [], test = (name, action) => tests.push({ name, action });
const person = (id, name = id, type = 'Actor') => ({ Id: id, Name: name, Type: type });
const follow = id => ({ id, acknowledged: [] });
const summary = rows => rows.map(row => ({ id: row.item.Id, actors: row.actors, genres: row.genres, score: row.score }));
const pure = (name, action) => test(name, async check => check(action));
function seed(items, follows = [], people) {
  A.snapshot = h.snapshot(items);
  A.snapshot.actors = people ? people.map(p => ({ person: p, itemCount: 1, playCount: 0 })) : rankActors(items);
  A.experience.update(state => { state.follows = follows; });
}
for (const version of ['10.8.9', '10.10.0']) {
  for (const data of vectors) test('fixed Android online discovery ' + version + ' ' + data.id, async check => {
    f.client(version, true);
    seed([...data.signals, ...data.cached], data.follows);
    const before = JSON.stringify({ snapshot: A.snapshot, state: A.experience.snapshot() });
    f.provider(url => url.pathname.endsWith('/System/Info/Public')
      ? response({ ProductName: 'Jellyfin Server', Version: version, Id: 'server' }) : response(page(data.response)));
    const view = h.page({ tab: 0, discover: true }); await view.load();
    check(() => {
      assert.equal(view.message, ''); assert.equal(view.busy, false);
      assert.deepEqual(summary(view.discoveries), data.androidExpected);
      assert.deepEqual(view.items.map(item => item.Id), data.androidExpected.map(item => item.id));
      for (const item of view.items) {
        const remote = data.response.find(value => value.Id === item.Id);
        assert.ok(remote, 'cache signals must not invent a candidate');
        assert.equal(item.Name, remote.Name); assert.equal(item.DateCreated, remote.DateCreated);
      }
      const requests = f.requests().filter(row => row.phase === 'request');
      assert.equal(requests.length, 1); assert.equal(f.requests()[0].phase, 'version');
      const query = requests[0].url.searchParams;
      assert.equal(query.get('limit'), '200'); assert.equal(query.get('filters'), 'IsUnplayed');
      assert.deepEqual(query.getAll('includeItemTypes'), ['Movie', 'Series']);
      assert.equal(query.get('sortBy'), 'DateCreated'); assert.equal(query.get('sortOrder'), 'Descending');
      assert.equal(JSON.stringify({ snapshot: A.snapshot, state: A.experience.snapshot() }), before);
    });
  });
  test('duplicate responses rank the first row but render the last card ' + version, async check => {
    f.client(version);
    const id = '12345678-90ab-4cde-8fed-1234567890ab';
    const alias = id.replace(/-/g, '').toUpperCase();
    const first = movie(id, { Name: 'Earlier title', DateCreated: '2025-03-01T00:00:00Z', People: [person('a', 'First cast')] });
    const other = movie('other', { Name: 'Other title', DateCreated: '2025-02-01T00:00:00Z', People: [person('a', 'Other cast')] });
    const last = movie(alias, { Name: 'Updated title', DateCreated: '2025-01-01T00:00:00Z', Genres: ['Drama'] });
    seed([movie('fav', { UserData: { IsFavorite: true }, Genres: ['Drama'] })], [follow('a')]);
    f.provider(() => response(page([first, other, last])));
    const view = h.page({ tab: 0, discover: true }); await view.load();
    check(() => {
      assert.equal(view.message, '');
      assert.deepEqual(view.items.map(item => item.Name), ['Updated title', 'Other title']);
      assert.equal(view.items[0].DateCreated, last.DateCreated);
      assert.equal(view.discoveries[0].item, view.items[0]);
      assert.deepEqual(view.discoveries[0].actors, ['First cast']);
      assert.deepEqual(view.discoveries[0].genres, []);
      assert.equal(view.discoveries[0].score, 4);
    });
  });
  for (const value of [true, false]) test('pending favorite while original HTTP is held ' + version + ' ' + value, async check => {
    f.client(version);
    const favorite = movie('favorite', { Genres: ['Crime'], UserData: { IsFavorite: !value } });
    const candidate = movie('candidate', { Genres: ['Crime'] }); seed([favorite]);
    const favoritePath = version === '10.8.9' ? '/jellyfin/Users/a/FavoriteItems/favorite' : '/jellyfin/UserFavoriteItems/favorite';
    const held = h.deferred(); let favoriteRequests = 0, reached = false;
    f.provider((url, options) => {
      if (url.pathname === favoritePath) { assert.equal(options.method, value ? 'POST' : 'DELETE'); ++favoriteRequests; reached = true; return held.promise; }
      return response(page([candidate]));
    });
    const editing = f.observed(A.edit(favorite, true, value));
    try {
      await f.settle();
      assert.equal(reached, true, 'test must overlap the original network write');
      const state = A.experience.snapshot();
      assert.equal(state.pending.find(edit => edit.id === favorite.Id && edit.field === 'favorite')?.value, value);
      assert.equal(A.snapshot.items[0].UserData.IsFavorite, !value, 'cached snapshot must still hold the preceding value');
      const view = h.page({ tab: 0, discover: true }); await view.load();
      check(() => {
        assert.equal(view.message, ''); assert.equal(view.busy, false);
        assert.deepEqual(view.items.map(item => item.Id), ['candidate']);
        assert.deepEqual(view.discoveries[0].genres, value ? ['Crime'] : []);
        assert.equal(view.discoveries[0].score, value ? 2 : 0);
        assert.equal(favoriteRequests, 1);
        assert.equal(f.requests().filter(row => row.url.pathname !== favoritePath).length, 1);
      });
    } finally { held.resolve(response({ IsFavorite: value })); }
    const result = await editing; check(() => { assert.equal(result.error, undefined); assert.equal(result.value, false); });
  });
  test('Index resolves existing canonical names only for cached fallback ' + version, async check => {
    f.client(version);
    seed([movie('fallback', { People: [person('a', 'Old'), person('b', 'Old')] })], [follow('a'), follow('b')],
      [person('a', 'Current A'), person('b', 'Current B')]);
    f.provider(() => response(page([movie('fallback', { Name: 'Remote metadata' })])));
    const view = h.page({ tab: 0, discover: true }); await view.load();
    check(() => {
      assert.equal(view.message, ''); assert.equal(view.items[0].Name, 'Remote metadata');
      assert.deepEqual(view.discoveries[0].actors, ['Current A', 'Current B']); assert.equal(view.discoveries[0].score, 8);
    });
  });
  test('old account candidate cannot acquire replacement account cache signals ' + version, async check => {
    f.client(version); seed([movie('same', { People: [person('old')] })], [follow('old')]);
    const held = h.deferred(); f.provider(() => held.promise);
    const view = h.page({ tab: 0, discover: true }), loading = view.load(); await f.settle();
    h.activate('b'); seed([movie('same', { People: [person('replacement')] })], [follow('replacement')]); view.resetAccountState();
    held.resolve(response(page([movie('same')]))); await loading;
    check(() => {
      assert.deepEqual(view.items, []); assert.deepEqual(view.discoveries, []);
      assert.equal(view.busy, false); assert.equal(view.message, ''); assert.equal(A.client.session.userId, 'b');
    });
  });
  for (const credit of [{ Id: 'person', Name: null }, { Id: 'person' }]) test('invalid credit name retains DTO failure ' + version + ' ' + String(credit.Name), async check => {
    f.client(version); seed([movie('same', { People: [person('person')] })], [follow('person')]);
    f.provider(() => response(page([movie('same', { People: [credit] })])));
    const view = h.page({ tab: 0, discover: true }); await view.load();
    check(() => {
      assert.equal(view.message, 'api_response_invalid:'); assert.equal(view.busy, false);
      assert.deepEqual(view.items, []); assert.deepEqual(view.discoveries, []); assert.equal(view.usingCache, false);
    });
  });
}
pure('raw Kotlin whitespace and empty genre matching preserves original evidence', () => {
  const signals = [movie('favorite', { Genres: ['\u00a0DRAMA\u00a0', '\ufeffCrime', ' '], UserData: { IsFavorite: true } })];
  const result = discovery([movie('candidate', { Genres: ['drama', 'Crime', '\ufeffCrime', '', ' '] })], signals, []);
  assert.deepEqual(result[0].genres, ['drama', '\ufeffCrime', '', ' ']); assert.equal(result[0].score, 8);
});
pure('only favorite Movie and Series supply genres', () => {
  const signals = ['Movie', 'Series', 'Episode', 'Season', 'BoxSet'].map(type => movie(type, { Type: type, Genres: [type], UserData: { IsFavorite: true } }));
  const result = discovery([movie('candidate', { Genres: ['Movie', 'Series', 'Episode', 'Season', 'BoxSet'] })], signals, []);
  assert.deepEqual(result[0].genres, ['Movie', 'Series']); assert.equal(result[0].score, 4);
});
for (const type of ['Director', 'Writer', undefined]) pure('online followed credit matches role ' + type, () => {
  const credit = person('followed', 'Name'); if (type === undefined) delete credit.Type; else credit.Type = type;
  const result = discovery([movie('candidate', { People: [credit, credit, person('other', 'Other')] })], [], [follow('followed')]);
  assert.deepEqual(result[0].actors, ['Name']); assert.equal(result[0].score, 4);
});
pure('online distinct names suppress and do not merge cached fallback', () => {
  const result = discovery([movie('same', { People: [person('a', 'Remote', 'Director'), person('b', 'Remote', 'Writer')] })],
    [movie('same', { People: [person('a', 'Cached A'), person('b', 'Cached B'), person('c', 'Cached C')] })],
    [follow('a'), follow('b'), follow('c')], [person('a', 'Canonical A')]);
  assert.deepEqual(result[0].actors, ['Remote']); assert.equal(result[0].score, 4);
});
pure('empty online name is a valid matched string and suppresses fallback', () => {
  const result = discovery([movie('same', { People: [person('a', '')] })], [movie('same', { People: [person('a', 'Cached')] })], [follow('a')]);
  assert.deepEqual(result[0].actors, ['']); assert.equal(result[0].score, 4);
});
pure('unfollowed online credits permit same work fallback with canonical distinct names', () => {
  const result = discovery([movie('same', { People: [person('unfollowed')] })],
    [movie('same', { People: [person('a', 'Old A'), person('b', 'Old B'), person('director', 'Director', 'Director')] })],
    [follow('a'), follow('b'), follow('director')], [person('a', 'Current'), person('b', 'Current')]);
  assert.deepEqual(result[0].actors, ['Current']); assert.equal(result[0].score, 4);
});
for (const type of ['Movie', 'Series', 'Episode', 'Season']) pure('cached fallback work kind ' + type, () => {
  const result = discovery([movie('same')], [movie('same', { Type: type, People: [person('a')] })], [follow('a')]);
  assert.deepEqual(result[0].actors, ['Movie', 'Series'].includes(type) ? ['a'] : []);
  assert.equal(result[0].score, ['Movie', 'Series'].includes(type) ? 4 : 0);
});
pure('cached actor fallback never crosses work identity or invents candidates', () => {
  const result = discovery([movie('remote')], [movie('cached', { People: [person('a')] })], [follow('a')]);
  assert.deepEqual(summary(result), [{ id: 'remote', actors: [], genres: [], score: 0 }]);
  assert.deepEqual(discovery([], [movie('cached', { People: [person('a')] })], [follow('a')]), []);
});
pure('legacy cached actor names remain usable without canonical entries', () => {
  const result = discovery([movie('same')], [movie('same', { People: [person('a', 'Legacy')] })], [follow('a')]);
  assert.deepEqual(result[0].actors, ['Legacy']); assert.equal(result[0].score, 4);
});
pure('canonical empty name remains a distinct valid fallback string', () => {
  const result = discovery([movie('same')], [movie('same', { People: [person('a', 'Old')] })], [follow('a')], [person('a', '')]);
  assert.deepEqual(result[0].actors, ['']); assert.equal(result[0].score, 4);
});
pure('online selection leaves input order objects signals follows and people unchanged', () => {
  const items = [movie('b'), movie('a', { Genres: ['Crime', 'Crime'] })], signals = [movie('a', { People: [person('a')] }), movie('fav', { Genres: ['CRIME'], UserData: { IsFavorite: true } })];
  const follows = [follow('a')], people = [person('a', 'Current')], before = JSON.stringify({ items, signals, follows, people });
  const result = discovery(items, signals, follows, people);
  assert.equal(result[0].item, items[1]); assert.equal(result[0].score, 8);
  assert.equal(JSON.stringify({ items, signals, follows, people }), before);
});
pure('later rows cannot undo first-row exclusion or replace a film with an episode', () => {
  const film = movie('film');
  const rows = [movie('seen', { UserData: { Played: true } }), film, movie('seen'),
    movie('film', { Type: 'Episode', People: [person('followed')] })];
  const result = discovery(rows, [], [follow('followed')]);
  assert.deepEqual(result.map(r => r.item), [film]); assert.equal(result[0].score, 0);
});
pure('card refresh does not change the ranking cutoff or mutate either input row', () => {
  const rows = Array.from({ length: 31 }, (_, i) => movie(String(i).padStart(2, '0')));
  const last = movie('30', { Name: 'Still outside', People: [person('a')] });
  const replacement = movie('00', { Name: 'New title', DateCreated: '1990-01-01T00:00:00Z' });
  const input = [...rows, last, replacement], before = JSON.stringify(input);
  const ranked = discovery(input, [], [follow('a')]);
  assert.equal(ranked.length, 30); assert.equal(ranked[0].item, replacement);
  assert.deepEqual(ranked.map(r => r.item.Id), rows.slice(0, 30).map(r => r.Id));
  assert.equal(JSON.stringify(input), before);
});
if (require.main === module) f.run(tests).catch(error => { console.error(error); process.exitCode = 1; });
module.exports = tests;
