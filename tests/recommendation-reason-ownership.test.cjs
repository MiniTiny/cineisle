const f = require('./catalog-contract-fixture.cjs').make('recommendation-reason-ownership');
const { assert, h, A, client, response, page, movie } = f;
const tests = [], test = (name, action) => tests.push({ name, action });
const candidate = (name, played = false) => movie('shared', { Name: name + ' movie',
  People: [{ Id: 'person', Name: name + ' actor', Type: 'Actor' }], Genres: name === 'Current' ? ['Crime'] : ['Old genre'], UserData: { Played: played } });
function signals() {
  A.snapshot.items = [movie('signal', { Genres: ['Crime'], UserData: { IsFavorite: true } })];
  A.experience.update(state => { state.follows = [{ id: 'person', acknowledged: [] }]; });
}
function prepare(version, replies, discover = true) {
  client(version); signals(); const pending = [...replies];
  f.provider(() => { assert.ok(pending.length, 'Unexpected extra HTTP request'); return pending.shift(); });
  return h.page({ tab: 0, discover });
}
function current(p) {
  assert.deepEqual(p.items.map(item => item.Name), ['Current movie']);
  assert.deepEqual(p.discoveries.map(value => ({ id: value.item.Id, name: value.item.Name, actors: value.actors, genres: value.genres, score: value.score })),
    [{ id: 'shared', name: 'Current movie', actors: ['Current actor'], genres: ['Crime'], score: 6 }]);
  assert.equal(p.total, 1); assert.equal(p.message, ''); assert.equal(p.busy, false);
}
for (const version of ['10.8.9', '10.10.0']) {
  test('recommendation old success before current response ' + version, async check => {
    const old = h.deferred(), fresh = h.deferred(), p = prepare(version, [old.promise, fresh.promise]);
    const first = p.load(); await f.settle(); const second = p.load(); await f.settle();
    old.resolve(response(page([candidate('Old')]))); await first;
    const pending = { items: p.items, reasons: p.discoveries, busy: p.busy, message: p.message };
    fresh.resolve(response(page([candidate('Current')]))); await second;
    check(() => { assert.deepEqual(pending, { items: [], reasons: [], busy: true, message: '' }); current(p); assert.equal(f.requests().length, 2); });
  });
  test('recommendation old success after current response ' + version, async check => {
    const old = h.deferred(), p = prepare(version, [old.promise, response(page([candidate('Current')]))]);
    const first = p.load(); await f.settle(); await p.load();
    old.resolve(response(page([candidate('Old')]))); await first;
    check(() => { current(p); assert.equal(f.requests().length, 2); });
  });
  for (const status of [401, 500]) test('recommendation old error after current response ' + version + ' ' + status, async check => {
    const old = h.deferred(), p = prepare(version, [old.promise, response(page([candidate('Current')]))]);
    const first = p.load(); await f.settle(); await p.load();
    old.resolve(response({}, status)); await first;
    check(() => { current(p); assert.equal(f.requests().length, 2); });
  });
  test('recommendation discovery response after switching to rewatch ' + version, async check => {
    const old = h.deferred(), p = prepare(version, [old.promise, response([{ Items: [candidate('Current', true)] }])]);
    const first = p.load(); await f.settle(); p.discover = false; await p.load();
    old.resolve(response(page([candidate('Old')]))); await first;
    check(() => { assert.equal(p.items[0].Name, 'Current movie'); assert.equal(p.items[0].UserData.Played, true); assert.deepEqual(p.discoveries, []); assert.equal(p.busy, false); assert.equal(p.message, ''); assert.ok(f.requests()[1].url.pathname.endsWith('/Movies/Recommendations')); });
  });
  test('recommendation rewatch response after switching to discovery ' + version, async check => {
    const old = h.deferred(), p = prepare(version, [old.promise, response(page([candidate('Current')]))], false);
    const first = p.load(); await f.settle(); p.discover = true; await p.load();
    old.resolve(response([{ Items: [candidate('Old', true)] }])); await first;
    check(() => { current(p); assert.ok(f.requests()[0].url.pathname.endsWith('/Movies/Recommendations')); });
  });
  test('recommendation old account with same media id cannot replace explanations ' + version, async check => {
    const old = h.deferred(), p = prepare(version, [old.promise, response(page([candidate('Current')]))]);
    const first = p.load(); await f.settle(); h.activate('b'); signals(); p.resetAccountState(); p.tab = 0; p.discover = true; await p.load();
    old.resolve(response(page([candidate('Old')]))); await first;
    check(() => { current(p); assert.equal(A.client.session.userId, 'b'); assert.equal(f.requests().length, 2); });
  });
  test('recommendation account reset without another request remains clear ' + version, async check => {
    const old = h.deferred(), p = prepare(version, [old.promise]);
    const first = p.load(); await f.settle(); h.activate('b'); p.resetAccountState();
    old.resolve(response(page([candidate('Old')]))); await first;
    check(() => { assert.deepEqual(p.items, []); assert.deepEqual(p.discoveries, []); assert.equal(p.total, 0); assert.equal(p.message, ''); assert.equal(p.busy, false); assert.equal(f.requests().length, 1); });
  });
}
if (require.main === module) f.run(tests).catch(error => { console.error(error); process.exitCode = 1; });
module.exports = tests;
