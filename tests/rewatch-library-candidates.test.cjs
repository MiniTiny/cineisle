const f = require('./rewatch-fixture.cjs');
const { assert, h, A, client, movie, response, page, queue, library, queueFallback, ids, dailyIds, day, state, observed, params } = f;
const tests = [], test = (name, action) => tests.push({ name, action });
const supported = () => [library('a', 'movies'), library('music', 'music'), library('b', 'tvshows'), library('unknown'), library('c', 'boxsets')];
const candidates = () => Array.from({ length: 3 }, (_, part) => Array.from({ length: 67 }, (_, i) => movie(part * 67 + i)).concat([movie('skip-' + part, false), movie(0)]));
function multi() { queue(response([]), response(page(supported())), ...candidates().map(items => response(page(items)))); }
for (const version of ['10.8.9', '10.10.0']) test('real multi-library fallback uses fixed root/order/offset ' + version, async check => {
  const c = client(version); multi(); const result = await observed(c.recommend());
  check(() => {
    assert.ifError(result.error); assert.deepEqual(ids(result.value), dailyIds(201));
    assert.equal(h.requests.length, 5); assert.equal(h.queue.length, 0);
    assert.equal(params(1).get('parentId'), null); assert.equal(params(1).get('recursive'), null);
    assert.equal(params(1).get('includeItemTypes'), null);
    for (let i = 2; i < 5; i++) {
      const q = params(i); assert.equal(q.get('parentId'), ['a', 'b', 'c'][i - 2]);
      assert.equal(q.get('startIndex'), '1'); assert.equal(q.get('limit'), '100');
      assert.equal(q.get('recursive'), 'true'); assert.equal(q.get('isPlayed'), null);
      assert.equal(q.get('includeItemTypes'), 'Movie'); assert.equal(q.get('sortBy'), 'DatePlayed'); assert.equal(q.get('sortOrder'), 'Descending');
    }
    assert.equal(state().calendarCalls, 1); assert.equal(state().randomCalls, 0);
    assert.deepEqual(state().trace, ['plugin', 'libraries', 'fallback', 'fallback', 'fallback', 'calendar']);
  });
});
test('repeated facade loads retain the same day order without persistent state', async check => {
  const c = client(); multi(); const first = await c.recommend(); multi(); const second = await c.recommend();
  check(() => { assert.deepEqual(ids(first), dailyIds(201)); assert.deepEqual(second, first); assert.equal(state().calendarCalls, 2); });
});
test('a new local day uses the corresponding independent Kotlin order', async check => {
  const c = client(); multi(); const first = await c.recommend(); day(20745); multi(); const second = await c.recommend();
  check(() => { assert.deepEqual(ids(second), dailyIds(201, 20745)); assert.notDeepEqual(ids(first), ids(second)); });
});
test('the local day is read after the last network response', async check => {
  const c = client(), gate = h.deferred(); queueFallback(response([]), gate.promise);
  const pending = observed(c.recommend()); for (let i = 0; i < 5; i++) await new Promise(setImmediate);
  const waiting = state(); day(20745); gate.resolve(response(page(Array.from({ length: 16 }, (_, i) => movie(i)))));
  const result = await pending;
  check(() => { assert.equal(waiting.calendarCalls, 0); assert.deepEqual(waiting.trace, ['plugin', 'libraries', 'fallback']); assert.ifError(result.error); assert.deepEqual(ids(result.value), dailyIds(16, 20745)); assert.equal(state().calendarCalls, 1); });
});
for (const [label, roots] of [['empty root', []], ['unsupported and missing types', [library('music', 'music'), library('missing'), library('upper', 'Movies'), library('empty', '')]]]) {
  test('no movie page request for ' + label, async check => {
    const c = client(); queue(response([]), response(page(roots))); const result = await observed(c.recommend());
    check(() => { assert.ifError(result.error); assert.deepEqual(result.value, []); assert.equal(h.requests.length, 2); assert.deepEqual(state().trace, ['plugin', 'libraries', 'calendar']); });
  });
}
test('empty movie pages remain a successful empty daily result', async check => {
  const c = client(); queueFallback(response([]), response(page([]))); const result = await observed(c.recommend());
  check(() => { assert.ifError(result.error); assert.deepEqual(result.value, []); assert.equal(state().calendarCalls, 1); assert.equal(h.requests.length, 3); });
});
test('duplicate root entries retain request order and media still deduplicates', async check => {
  const c = client(); queue(response([]), response(page([library('a', 'movies'), library('a', 'movies')])), response(page([movie('one')])), response(page([movie('one')])));
  const result = await observed(c.recommend());
  check(() => { assert.ifError(result.error); assert.deepEqual(ids(result.value), ['one']); assert.equal(h.requests.length, 4); assert.equal(params(2).get('parentId'), 'a'); assert.equal(params(3).get('parentId'), 'a'); });
});
for (const [status, message] of [[401, 'login_expired'], [403, 'permission_denied'], [404, 'http_failed:404'], [500, 'http_failed:500']]) {
  test('required root failure propagates without movie requests ' + status, async check => {
    const c = client(); queue(response([]), response({}, status)); const result = await observed(c.recommend());
    check(() => { assert.equal(result.error?.message, message); assert.equal(h.requests.length, 2); assert.equal(state().calendarCalls, 0); assert.deepEqual(state().trace, ['plugin', 'libraries']); });
  });
  test('second movie page failure stops before a third or partial result ' + status, async check => {
    const c = client(); queue(response([]), response(page(supported())), response(page([movie('first')])), response({}, status));
    const result = await observed(c.recommend());
    check(() => { assert.equal(result.error?.message, message); assert.equal(result.value, undefined); assert.equal(h.requests.length, 4); assert.equal(state().calendarCalls, 0); });
  });
}
for (const malformed of [{}, { Items: {} }, { Items: null }]) test('invalid root response is not reported as empty success ' + JSON.stringify(malformed), async check => {
  const c = client(); queue(response([]), response(malformed)); const result = await observed(c.recommend());
  check(() => { assert.equal(result.error?.message, 'api_response_invalid'); assert.equal(h.requests.length, 2); assert.equal(state().calendarCalls, 0); });
});
test('root request must resolve before starting any movie page', async check => {
  const c = client(), rootGate = h.deferred(); queue(response([]), rootGate.promise, response(page([movie('one')])));
  const pending = observed(c.recommend()); for (let i = 0; i < 5; i++) await new Promise(setImmediate);
  const count = h.requests.length; rootGate.resolve(response(page([library('a', 'movies')]))); const result = await pending;
  check(() => { assert.equal(count, 2); assert.ifError(result.error); assert.deepEqual(ids(result.value), ['one']); });
});
test('movie pages stay serial in root library order', async check => {
  const c = client(), firstGate = h.deferred(); queue(response([]), response(page([library('a', 'movies'), library('b', 'tvshows')])), firstGate.promise, response(page([movie(1)])));
  const pending = observed(c.recommend()); for (let i = 0; i < 5; i++) await new Promise(setImmediate);
  const count = h.requests.length; firstGate.resolve(response(page([movie(0)]))); const result = await pending;
  check(() => { assert.equal(count, 3); assert.ifError(result.error); assert.equal(params(2).get('parentId'), 'a'); assert.equal(params(3).get('parentId'), 'b'); assert.deepEqual(ids(result.value), dailyIds(2)); });
});
test('first watched duplicate keeps its metadata after cross-library flattening', async check => {
  const c = client(); queue(response([]), response(page([library('a', 'movies'), library('b', 'movies')])),
    response(page([movie('a', false), movie('a', true, { Name: 'first watched' })])), response(page([movie('a', true, { Name: 'later' })])));
  const result = await observed(c.recommend());
  check(() => { assert.ifError(result.error); assert.equal(result.value.length, 1); assert.equal(result.value[0].Name, 'first watched'); });
});
test('account replacement during a library page cannot publish into the new account', async check => {
  client(); const gate = h.deferred(); queue(response([]), response(page([library('a', 'movies'), library('b', 'tvshows')])), gate.promise, response(page([movie('old-b')])));
  const current = h.page({ tab: 0, discover: false }), pending = current.load(); for (let i = 0; i < 5; i++) await new Promise(setImmediate);
  h.activate('b'); gate.resolve(response(page([movie('old-a')]))); await pending;
  check(() => { assert.deepEqual(current.items, []); assert.equal(h.requests.length, 3); assert.equal(A.client.session.userId, 'b'); assert.ok(h.requests.every(row => new URL(row.url).searchParams.get('userId') === 'a')); });
});
test('cross-library UUID aliases occupy one slot before shuffling', async check => {
  const c = client(), dashed = 'acbdf012-1234-4abc-8abc-123456789abc';
  queue(response([]), response(page([library('a', 'movies'), library('b', 'movies')])),
    response(page([movie(dashed, true, { Name: 'First' })])),
    response(page([movie(dashed.replaceAll('-', '').toUpperCase()), ...Array.from({ length: 15 }, (_, i) => movie(i + 1))])));
  const result = await observed(c.recommend());
  check(() => {
    assert.ifError(result.error); assert.deepEqual(ids(result.value), dailyIds(16).map(id => id === '0' ? dashed : id));
  });
});
for (const change of ['mode', 'hidden', 'lock', 'session']) test('retired library list stops before the first movie page after ' + change, async check => {
  const c = client(), gate = h.deferred();
  queue(response([]), gate.promise, response(page([movie('unexpected')])));
  const p = h.page({ tab: 0, discover: false }), pending = p.load();
  for (let i = 0; i < 5; i++) await new Promise(setImmediate);
  const before = state().trace;
  if (change === 'mode') p.discover = true;
  if (change === 'hidden') p.onPageHide();
  if (change === 'lock') { p.locked = true; p.catalogUpdated(); }
  if (change === 'session') c.session.token = 'changed';
  gate.resolve(response(page([library('a', 'movies')]))); await pending;
  check(() => {
    assert.deepEqual(before, ['plugin', 'libraries']); assert.deepEqual(state().trace, before);
    assert.deepEqual(p.items, []); assert.equal(p.message, '');
  });
});
if (require.main === module) f.run(tests).catch(error => { console.error(error); process.exitCode = 1; });
module.exports = tests;
