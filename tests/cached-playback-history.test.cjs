const assert = require('node:assert/strict');
const h = require('./feature-regression.test.cjs');
const { CachedPlaybackHistory: History } = h.load('utils/CachedPlaybackHistory.ts');
const { ExperienceState, applyPending, validExperience } = h.load('utils/Experience.ts');
const { CatalogEditTracking, rememberCatalogEdit, validCatalogEditTracking } = h.load('utils/CatalogEdits.ts');
const tests = [], test = (name, run) => tests.push([name, run]);
const old = '2020-01-01T00:00:00.000Z', recent = '2026-01-01T00:00:00.000Z', stamp = 1767225600000;
const movie = (id, date = old, extra = {}) => ({ Id: id, Name: id, Type: 'Movie', UserData: { LastPlayedDate: date }, ...extra });
const episode = movie('episode', old, { Type: 'Episode', SeriesId: 'show', SeasonId: 'season' });
const position = (item = episode, viewedAt = stamp) => ({ id: item.Id, item, ticks: 500000000, revision: 10, viewedAt });
const plain = value => JSON.parse(JSON.stringify(value));
const { cachedItems } = h.load('utils/Browse.ts');
const { CachedCatalog } = h.load('utils/CachedCatalog.ts');
const { CachedRecommendations } = h.load('utils/CachedRecommendations.ts');
const { actorProfiles, discovery } = h.load('utils/Experience.ts');
const wall = '2026-01-01T04:00:00.0000000', earlier = '2026-01-01T10:00:00+08:00', later = '2025-12-31T21:00:00-08:00';
const ids = items => Array.from(items, item => item.Id);
function inZone(zone, check) {
  const original = process.env.TZ;
  try { process.env.TZ = zone; check(); }
  finally { if (original === undefined) delete process.env.TZ; else process.env.TZ = original; }
}

for (const zone of ['Asia/Shanghai', 'UTC', 'America/Los_Angeles']) {
  test('catalog history retains the newest instant and original spelling in ' + zone, () => inZone(zone, () => {
    assert.equal(History.latestDate(earlier, wall), wall);
    assert.equal(History.latestDate(wall, later), later);
    assert.equal(History.latestDate(wall, '2026-01-01T04:00:00.000Z'), wall);
    assert.equal(History.latestDate('2026-01-01T04:00', earlier), '2026-01-01T04:00');
    const fresh = movie('m', earlier), saved = movie('m', wall);
    assert.equal(History.retain([fresh], [saved])[0].UserData.LastPlayedDate, wall);
    assert.equal(fresh.UserData.LastPlayedDate, earlier);
    const [changed] = applyPending([saved], [], [position(saved, Date.parse(later))]);
    assert.equal(changed.UserData.LastPlayedDate, '2026-01-01T05:00:00.000Z');
    assert.equal(saved.UserData.LastPlayedDate, wall);
  }));
  test('library, home, actors and rewatch agree on mixed timestamps in ' + zone, () => inZone(zone, () => {
    const rows = [wall, earlier, later].map((date, i) => ({
      ...movie('work' + i), People: [{ Id: 'p' + i, Type: 'Actor', Name: 'Actor ' + i }],
      DateCreated: date, PremiereDate: date, UserData: { LastPlayedDate: date, Played: true }
    }));
    const before = plain(rows), expected = ['work2', 'work0', 'work1'];
    const snapshot = h.snapshot(rows.concat(h.film('unknown')));
    for (const sort of ['DateCreated', 'DatePlayed', 'PremiereDate']) {
      assert.deepEqual(ids(cachedItems(snapshot, 'library', '', '', '', sort, true)), [...expected, 'unknown']);
      assert.deepEqual(ids(cachedItems(snapshot, 'offline-library', '', '', '', sort)), [...expected].reverse().concat('unknown'));
    }
    assert.deepEqual(ids(CachedRecommendations.select(snapshot, undefined, false).items), expected);
    const records = Array.from(CachedCatalog.index(rows).values()).sort(CachedCatalog.byAdded);
    assert.deepEqual(ids(records.map(r => r.item)), expected);
    assert.equal(actorProfiles(rows).find(a => a.person.Id === 'p0').lastViewed, 1767240000000);
    assert.deepEqual(plain(rows), before);
  }));
  test('discovery uses UTC for the 200th candidate and equal-score ranking in ' + zone, () => inZone(zone, () => {
    const people = [{ Id: 'p', Name: 'Actor', Type: 'Actor' }];
    const edge = [wall, earlier, later].map((date, i) => ({ ...h.film('m' + i, people), DateCreated: date }));
    const state = new ExperienceState(); state.follows = [{ id: 'p', acknowledged: [] }];
    const fresh = Array.from({ length: 198 }, (_, i) => ({ ...h.film('new' + i), DateCreated: '2026-01-02T00:00:00Z' }));
    const result = CachedRecommendations.select(h.snapshot(fresh.concat(edge)), state, true);
    assert.deepEqual(ids(result.items.slice(0, 2)), ['m2', 'm0']); assert.equal(ids(result.items).includes('m1'), false);
    assert.deepEqual(ids(discovery(edge, [], state.follows).map(d => d.item)), ['m2', 'm0', 'm1']);
  }));
}

test('a local daylight saving gap cannot normalize a UTC catalog time', () => inZone('America/Los_Angeles', () => {
  const spring = '2026-03-08T02:30:00', after = '2026-03-08T02:31:00Z';
  assert.equal(History.latestDate(spring, after), after);
}));

for (const [label, left, right, expected] of [
  ['missing', undefined, undefined, undefined], ['older remote', old, recent, recent],
  ['newer remote', recent, old, recent], ['equal', recent, recent, recent],
  ['invalid remote', 'invalid', recent, recent], ['missing previous', recent, undefined, recent],
  ['both before epoch', '1960-01-01', '1950-01-01', '1970-01-01T00:00:00.000Z']
]) test('source MAX date: ' + label, () => assert.equal(History.latestDate(left, right), expected));
test('retaining recency changes only the existing work date and preserves all fresh metadata', () => {
  const current = movie('m', old, { Name: 'Current title', Genres: ['Crime'], UserData: { LastPlayedDate: old, Played: false, PlaybackPositionTicks: 123 } });
  const previous = movie('m', recent, { Name: 'Old title', UserData: { LastPlayedDate: recent, Played: true, PlaybackPositionTicks: 999 } });
  assert.deepEqual(History.retain([current], [previous]), [{ ...current, UserData: { ...current.UserData, LastPlayedDate: recent } }]);
  assert.equal(current.UserData.LastPlayedDate, old);
});
test('retention never resurrects items removed by the current catalog', () => assert.deepEqual(History.retain([], [movie('old', recent)]), []));
test('duplicate previous metadata retains the maximum date independently of array order', () => {
  for (const previous of [[movie('m', recent), movie('m')], [movie('m'), movie('m', recent)]]) assert.equal(History.retain([movie('m')], previous)[0].UserData.LastPlayedDate, recent);
});
test('positive episode viewed marker updates its series without inventing parent position or played state', () => {
  const show = movie('show', old, { Type: 'Series', UserData: { LastPlayedDate: old, Played: true, PlaybackPositionTicks: 17, UnplayedItemCount: 6 } });
  const season = movie('season', old, { Type: 'Season', SeriesId: 'show' });
  const result = applyPending([episode, show, season], [], [position()]);
  assert.equal(result[0].UserData.PlaybackPositionTicks, 500000000);
  assert.deepEqual(result[1].UserData, { ...show.UserData, LastPlayedDate: recent });
  assert.equal(result[2], season);
});
test('a legacy position without a stop marker does not imply a parent viewing event', () => {
  const legacy = position(); delete legacy.viewedAt; legacy.item = { ...episode, UserData: { LastPlayedDate: recent } };
  const show = movie('show', old, { Type: 'Series' });
  const result = applyPending([episode, show], [], [legacy]);
  assert.equal(result[0].UserData.LastPlayedDate, recent); assert.equal(result[1], show);
});
test('an older pending payload cannot downgrade a newer cache viewing date', () => {
  assert.equal(applyPending([movie('episode', recent)], [], [position()])[0].UserData.LastPlayedDate, recent);
});
test('multiple episode stops retain the newest series event regardless of position order', () => {
  const another = { ...episode, Id: 'other' }, earlier = position(another, 1577836800000);
  for (const values of [[position(), earlier], [earlier, position()]]) assert.equal(applyPending([movie('show', old, { Type: 'Series' })], [], values)[0].UserData.LastPlayedDate, recent);
});
test('series identity cannot write a season or unrelated movie date', () => {
  for (const type of ['Movie', 'Season']) assert.equal(applyPending([movie('show', old, { Type: type })], [], [position()])[0].UserData.LastPlayedDate, old);
});
test('selection leaves source metadata and the durable journal unchanged', () => {
  const input = [episode, movie('show', old, { Type: 'Series' })], positions = [position()];
  const before = JSON.stringify({ input, positions }); applyPending(input, [], positions);
  assert.equal(JSON.stringify({ input, positions }), before);
});
for (const invalid of [-1, 0.5, NaN, Infinity, 8640000000000001, '1767225600000']) test('invalid viewed marker is rejected: ' + String(invalid), () => {
  const state = new ExperienceState(); state.positions = [position(episode, invalid)]; assert.equal(validExperience(state), false);
  assert.equal(applyPending([movie('show', old, { Type: 'Series' })], [], state.positions)[0].UserData.LastPlayedDate, old);
});
test('old position format and valid epoch/date limit markers remain readable', () => {
  for (const date of [undefined, 0, stamp, 8640000000000000]) { const state = new ExperienceState(); state.positions = [position(episode, date)]; if(date===undefined)delete state.positions[0].viewedAt; assert.equal(validExperience(state), true); }
});
test('catalog edit tracking preserves only needed identity/date/stop metadata', () => {
  const tracking = new CatalogEditTracking('11111111-1111-4111-8111-111111111111');
  rememberCatalogEdit(tracking, 'episode', 'position', 500000000, 10, { ...episode, Overview: 'private overview', MediaSources: [{ Id: 'secret-source', Path: 'secret-path' }] }, stamp);
  assert.equal(validCatalogEditTracking(tracking), true);
  assert.deepEqual(plain(tracking.edits[0]), { id: 'episode', field: 'position', value: 500000000, revision: 10, viewedAt: stamp, item: { Id: 'episode', Name: '', Type: 'Episode', SeriesId: 'show', SeasonId: 'season', UserData: { LastPlayedDate: old } } });
});
test('tracking accepts legacy stamps and rejects viewed metadata on a boolean edit', () => {
  const tracking = new CatalogEditTracking('11111111-1111-4111-8111-111111111111');
  rememberCatalogEdit(tracking, 'episode', 'position', 0, 1, episode); assert.equal(validCatalogEditTracking(tracking), true);
  tracking.edits[0].viewedAt = -1; assert.equal(validCatalogEditTracking(tracking), false);
  tracking.edits[0] = { id: 'episode', field: 'played', value: true, revision: 1, viewedAt: stamp }; assert.equal(validCatalogEditTracking(tracking), false);
});
const compact = '10000000000040008000000000000001', dashed = '10000000-0000-4000-8000-000000000001';
const compactParent = '10000000000040008000000000000002', dashedParent = '10000000-0000-4000-8000-000000000002';
test('catalog aliases preserve only maximum viewing time and retain remote identity and metadata', () => {
  const work = movie(dashed, old, { Name: 'Fresh title' });
  const [actual] = History.retain([work], [movie(compact, recent), movie(dashed, old)]);
  assert.equal(actual.Id, dashed);
  assert.equal(actual.Name, 'Fresh title');
  assert.equal(actual.UserData.LastPlayedDate, recent);
  assert.equal(work.UserData.LastPlayedDate, old);
});
test('the latest position revision and the greatest stop time are independent across episode aliases', () => {
  const child = { ...episode, Id: compact, SeriesId: compactParent };
  const parent = movie(compactParent, old, { Type: 'Series', UserData: { Played: false, PlaybackPositionTicks: 22, LastPlayedDate: old } });
  const stopped = position({ ...child, Id: dashed, SeriesId: dashedParent });
  const checkpoint = { ...position(child, stamp - 1000), ticks: 780000000, revision: 11 };
  for (const order of [[stopped, checkpoint], [checkpoint, stopped]]) {
    const [item, show] = applyPending([child, parent], [], order);
    assert.equal(item.UserData.PlaybackPositionTicks, 780000000);
    assert.equal(item.UserData.LastPlayedDate, recent);
    assert.deepEqual(plain(show.UserData), { Played: false, PlaybackPositionTicks: 22, LastPlayedDate: recent });
  }
});
(async () => { for (const [name, run] of tests) { await run(); console.log('PASS ' + name); } console.log(`${tests.length} cached playback history regressions passed. Pure rules and explicit SDK fixtures do not prove native playback.`); })().catch(error => { console.error(error); process.exitCode = 1; });
