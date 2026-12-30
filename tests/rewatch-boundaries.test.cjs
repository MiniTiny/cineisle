const f = require('./rewatch-fixture.cjs');
const { assert, h, A, playedRecommendations, observed, ids, movie, client, random, response, queue, page, paths, params, state, queueFallback, dailyIds } = f;
const tests = [], test = (name, action) => tests.push({ name, action });
for (const count of [0, 1, 14, 15, 16]) test('rewatch fallback size ' + count, check => {
  const input = Array.from({ length: count }, (_, i) => movie(i)), before = [...input];
  const value = playedRecommendations([], input);
  const expected = count === 0 ? [] : Array.from({ length: Math.min(count - 1, 15) }, (_, i) => String(i + 1)).concat(count <= 15 ? ['0'] : []);
  check(() => { assert.deepEqual(ids(value), expected); assert.equal(state().randomCalls, Math.max(0, count - 1)); assert.deepEqual(input, before); });
});
test('rewatch strict watched filtering precedes stable deduplication', check => {
  const first = movie('a', true, { Name: 'first watched' });
  const groups = [movie('a', false), first, movie('a', true, { Name: 'later' }), movie('b', 1), movie('c', 'true'), movie('d', null), movie('e', true, { UserData: undefined })];
  const value = playedRecommendations(groups, [movie('fallback')]);
  check(() => { assert.deepEqual(value, [first]); assert.strictEqual(value[0], first); assert.equal(state().randomCalls, 0); });
});
test('rewatch fallback filters and deduplicates before shuffling', check => {
  const a = movie('a'), b = movie('b'), c = movie('c'), d = movie('d');
  random([.75, 0, .5]);
  const input = [movie('skip', false), a, b, movie('a'), c, d], original = [...input];
  const value = playedRecommendations([movie('plugin-unwatched', false)], input);
  check(() => { assert.deepEqual(value, [c, b, a, d]); assert.equal(state().randomCalls, 3); assert.deepEqual(input, original); });
});
test('rewatch high random value retains Fisher Yates self swaps', check => {
  random(() => .9999999999999999); const value = playedRecommendations([], ['a', 'b', 'c', 'd'].map(id => movie(id)));
  check(() => { assert.deepEqual(ids(value), ['a', 'b', 'c', 'd']); assert.equal(state().randomCalls, 3); });
});
test('rewatch fractional draws preserve floor and descending swap order', check => {
  random([.6, .4, .2]); const value = playedRecommendations([], ['a', 'b', 'c', 'd'].map(id => movie(id)));
  check(() => { assert.deepEqual(ids(value), ['d', 'a', 'b', 'c']); assert.equal(state().randomCalls, 3); });
});
test('rewatch plugin output is uncapped and bypasses fallback random', check => {
  const groups = Array.from({ length: 43 }, (_, i) => movie(i));
  const value = playedRecommendations(groups, [movie('fallback')]);
  check(() => { assert.deepEqual(value, groups); assert.equal(value.length, 43); assert.equal(state().randomCalls, 0); });
});
for (const version of ['10.8.13', '10.10.0']) for (const cold of [false, true]) {
  const label = `${version} ${cold ? 'cold' : 'warm'}`;
  test('rewatch plugin actual parameters ' + label, async check => {
    const c = client(version, cold); if (cold) queue(response({ Id: 'server', ProductName: 'Jellyfin Server', Version: version }));
    queue(response([{ Items: [movie('a'), movie('not', false)] }, { Items: [movie('a'), movie('b')] }]));
    const result = await observed(c.recommend()), query = params();
    check(() => {
      assert.ifError(result.error); assert.deepEqual(ids(result.value), ['a', 'b']);
      assert.equal(query.get('categoryLimit'), '5'); assert.equal(query.get('itemLimit'), '8'); assert.equal(query.get('fields'), 'People'); assert.equal(query.get('userId'), 'a');
      assert.deepEqual(paths(), [...(cold ? ['/jellyfin/System/Info/Public'] : []), '/jellyfin/Movies/Recommendations']);
      assert.equal(state().randomCalls, 0); assert.equal(h.queue.length, 0);
    });
  });
  test('rewatch fallback actual parameters ' + label, async check => {
    const c = client(version, cold); if (cold) queue(response({ Id: 'server', ProductName: 'Jellyfin Server', Version: version }));
    queueFallback(response([{ Items: [movie('not', false)] }]), response(page(Array.from({ length: 16 }, (_, i) => movie(i)))));
    const result = await observed(c.recommend()), query = params();
    check(() => {
      assert.ifError(result.error); assert.deepEqual(ids(result.value), dailyIds(16));
      assert.equal(query.get('limit'), '100'); assert.equal(query.get('isPlayed'), null); assert.equal(query.get('parentId'), 'library'); assert.equal(query.get('startIndex'), '1'); assert.equal(query.get('recursive'), 'true'); assert.equal(query.get('sortBy'), 'DatePlayed'); assert.equal(query.get('sortOrder'), 'Descending'); assert.equal(query.get('includeItemTypes'), 'Movie');
      assert.equal(state().randomCalls, 0); assert.equal(state().calendarCalls, 1); assert.deepEqual(state().trace, [...(cold ? ['version'] : []), 'plugin', 'libraries', 'fallback', 'calendar']); assert.equal(h.queue.length, 0);
      assert.equal(paths().at(-1), '/jellyfin/Items');
    });
  });
}
for (const [label, plugin] of [['empty', []], ['missing items', [{}]], ['null group', [null]], ['not array', {}], ['partial malformed', [{ Items: [movie('partial')] }, { Items: {} }]]]) test('rewatch plugin fallback ' + label, async check => {
  const c = client(); queueFallback(response(plugin), response(page([movie('fallback')])));
  const result = await observed(c.recommend());
  check(() => { assert.ifError(result.error); assert.deepEqual(ids(result.value), ['fallback']); assert.deepEqual(state().trace, ['plugin', 'libraries', 'fallback', 'calendar']); });
});
for (const [status, key] of [[401, 'login_expired'], [403, 'permission_denied']]) test('rewatch plugin refuses fallback after ' + status, async check => {
  const c = client(); queueFallback(response({}, status), response(page([movie('unexpected')])));
  const result = await observed(c.recommend());
  check(() => { assert.equal(result.error?.message, key); assert.deepEqual(state().trace, ['plugin']); });
});
const compactId = 'acbdf01212344abc8abc123456789abc';
const dashedId = 'ACBDF012-1234-4ABC-8ABC-123456789ABC';
function unusable() {
  return [
    movie(dashedId, true, { Type: 'Person' }),
    movie('audio', true, { Type: 'Audio' }),
    movie('collection', true, { Type: 'BoxSet' }),
    movie('orphan', true, { Type: 'Episode', SeriesId: 'series' }),
    movie('no-show', true, { Type: 'Episode', SeasonId: 'season' }),
    movie('loop', true, { Type: 'Episode', SeriesId: dashedId, SeasonId: compactId }),
    movie('season', true, { Type: 'Season' }),
    movie(compactId, true, { Type: 'Season', SeriesId: dashedId })
  ];
}
for (const version of ['10.8.13', '10.10.0']) {
  test('rewatch ignores unusable played rows before deciding fallback ' + version, async check => {
    client(version);
    const rows = Array.from({ length: 16 }, (_, i) => movie(i));
    queueFallback(response([{ Items: [...unusable(), movie('skip', false)] }]),
      response(page([movie('0', true, { Type: 'Person' }), ...rows, ...unusable()])));
    const view = h.page({ tab: 0, discover: false }); await view.load();
    check(() => {
      assert.equal(view.message, ''); assert.equal(view.busy, false);
      assert.deepEqual(state().trace, ['plugin', 'libraries', 'fallback', 'calendar']);
      assert.deepEqual(ids(view.items), dailyIds(16)); assert.equal(view.total, 15);
      assert.ok(view.items.every(item => item.Type === 'Movie'));
      assert.equal(h.queue.length, 0);
    });
  });
  test('rewatch keeps the first supported played identity across mixed groups ' + version, async check => {
    const c = client(version);
    queue(response([{ Items: unusable() }, { Items: [
      movie(compactId, true, { Name: 'Playable' }), movie('series', true, { Type: 'Series' }),
      movie('season', true, { Type: 'Season', SeriesId: 'series' }),
      movie('orphan', true, { Type: 'Episode', SeasonId: 'season', SeriesId: 'series' }),
      movie(dashedId)
    ] }]));
    const result = await observed(c.recommend());
    check(() => {
      assert.ifError(result.error); assert.deepEqual(state().trace, ['plugin']);
      assert.deepEqual(ids(result.value), [compactId, 'series', 'season', 'orphan']);
      assert.equal(result.value[0].Name, 'Playable'); assert.equal(result.value[3].SeasonId, 'season');
    });
  });
}
test('rewatch skips unsupported rows before consuming shuffle draws', check => {
  const valid = movie(compactId);
  const value = playedRecommendations(unusable(), [...unusable(), valid, movie('next')]);
  check(() => {
    assert.deepEqual(ids(value), ['next', compactId]); assert.strictEqual(value[1], valid);
    assert.equal(state().randomCalls, 1);
  });
});
test('rewatch plugin keeps the first played UUID spelling and distinct opaque IDs', async check => {
  const c = client(), dashed = 'acbdf012-1234-4abc-8abc-123456789abc', compact = dashed.replaceAll('-', '');
  queue(response([{ Items: [movie(dashed, false), movie(compact, true, { Name: 'First' }), movie('Private')] },
    { Items: [movie(dashed.toUpperCase()), movie('private')] }]));
  const result = await observed(c.recommend());
  check(() => {
    assert.ifError(result.error); assert.deepEqual(ids(result.value), [compact, 'Private', 'private']);
    assert.equal(result.value[0].Name, 'First'); assert.deepEqual(state().trace, ['plugin']);
  });
});
for (const status of [404, 500]) test('rewatch optional plugin status ' + status, async check => {
  const c = client(); queueFallback(response({}, status), response(page([movie('fallback')])));
  const result = await observed(c.recommend());
  check(() => { assert.ifError(result.error); assert.deepEqual(ids(result.value), ['fallback']); assert.deepEqual(state().trace, ['plugin', 'libraries', 'fallback', 'calendar']); });
});
for (const [status, message] of [[401, 'login_expired'], [403, 'permission_denied'], [500, 'http_failed:500']]) test('rewatch fallback error propagates ' + status, async check => {
  const c = client(); queueFallback(response([]), response({}, status)); const result = await observed(c.recommend());
  check(() => { assert.equal(result.error?.message, message); assert.deepEqual(state().trace, ['plugin', 'libraries', 'fallback']); assert.equal(state().randomCalls, 0); });
});
test('rewatch version failure remains outside optional plugin catch', async check => {
  const c = client('10.10.0', true); queue(response({}, 401), response([{ Items: [movie('forbidden')] }])); const result = await observed(c.recommend());
  check(() => { assert.equal(result.error?.message, 'login_expired'); assert.deepEqual(state().trace, ['version']); });
});
test('rewatch fallback mapping failure propagates outside plugin catch', async check => {
  const c = client(); queueFallback(response([]), response({ Items: {}, TotalRecordCount: 1 }));
  const result = await observed(c.recommend());
  check(() => { assert.equal(result.error?.message, 'api_response_invalid'); assert.deepEqual(state().trace, ['plugin', 'libraries', 'fallback']); });
});
test('rewatch fallback waits for the plugin result before making its request', async check => {
  const c = client(), gate = h.deferred(); queueFallback(gate.promise, response(page([movie('fallback')])));
  const pending = observed(c.recommend());
  for (let i = 0; i < 5; i++) await new Promise(setImmediate);
  const stalled = state(); gate.resolve(response([])); const result = await pending;
  check(() => { assert.deepEqual(stalled.trace, ['plugin']); assert.ifError(result.error); assert.deepEqual(ids(result.value), ['fallback']); assert.deepEqual(state().trace, ['plugin', 'libraries', 'fallback', 'calendar']); });
});
test('rewatch real facade preserves uncapped plugin groups', async check => {
  const c = client(), values = Array.from({ length: 43 }, (_, i) => movie(i)); queue(response([{ Items: values }]), response(page([movie('forbidden-fallback')])));
  const result = await observed(c.recommend());
  check(() => { assert.ifError(result.error); assert.deepEqual(ids(result.value), ids(values)); assert.equal(state().randomCalls, 0); assert.deepEqual(state().trace, ['plugin']); });
});
test('rewatch Index load uses production facade and fallback', async check => {
  client(); queueFallback(response([]), response(page(Array.from({ length: 16 }, (_, i) => movie(i)))));
  const p = h.page({ tab: 0, discover: false }); await p.load();
  check(() => { assert.deepEqual(ids(p.items), dailyIds(16)); assert.equal(p.total, 15); assert.equal(p.busy, false); assert.equal(p.message, ''); assert.equal(params().get('limit'), '100'); });
});
for (const [status, key] of [[401, 'login_expired'], [403, 'permission_denied'], [500, 'http_failed']]) test('rewatch Index error display ' + status, async check => {
  client(); queueFallback(response([]), response({}, status)); const p = h.page({ tab: 0, discover: false }); await p.load();
  check(() => { assert.equal(p.message, status === 500 ? f.strings.text(key, 500) : f.strings.text(key)); assert.equal(p.busy, false); assert.deepEqual(p.items, []); });
});
test('rewatch old account response cannot publish or start a new request', async check => {
  const c = client(), gate = h.deferred(), oldRequest = h.platform.get('@ohos.net.http').createHttp;
  h.platform.get('@ohos.net.http').createHttp = () => {
    const connection = oldRequest(); return { ...connection, async request(url, options) { await gate.promise; return connection.request(url, options); } };
  };
  queue(response([{ Items: [movie('old')] }])); const p = h.page({ tab: 0, discover: false }), pending = p.load();
  for (let i = 0; i < 5; i++) await new Promise(setImmediate);
  h.activate('b'); gate.resolve(); await pending;
  check(() => { assert.deepEqual(p.items, []); assert.notStrictEqual(A.client, c); assert.deepEqual(state().trace, ['plugin']); });
});
test('rewatch account change before ready prevents the plugin request', async check => {
  client(); queue(response([{ Items: [movie('old')] }]));
  const p = h.page({ tab: 0, discover: false }), pending = p.load();
  h.activate('b'); await pending;
  check(() => { assert.deepEqual(state().trace, []); assert.deepEqual(p.items, []); });
});
test('rewatch late plugin miss cannot request another account page', async check => {
  client(); const gate = h.deferred(); queueFallback(gate.promise, response(page([movie('old-fallback')])));
  const p = h.page({ tab: 0, discover: false }), pending = p.load();
  for (let i = 0; i < 5; i++) await new Promise(setImmediate);
  h.activate('b'); gate.resolve(response([])); await pending;
  check(() => { assert.deepEqual(p.items, []); assert.equal(params().get('userId'), 'a'); assert.equal(A.client.session.userId, 'b'); assert.deepEqual(state().trace, ['plugin']); });
});
if (require.main === module) f.run(tests).catch(error => { console.error(error); process.exitCode = 1; });
module.exports = tests;
