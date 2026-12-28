// Actual admission, transfer adapters and durable files; HTTP and platform task APIs are fixtures.
const f = require('./download-contract-fixture.cjs');
const { assert, h, A, backend, item, observe } = f;
const tests = [], test = (name, action) => tests.push({ name, action });
const episode = () => item('episode', { Type: 'Episode', SeriesId: 'show', SeasonId: 'season', SeriesName: 'Show' });
const parents = () => ({ series: { Id: 'show', Name: 'Saved show', Type: 'Series' }, season: { Id: 'season', Name: 'Saved season', Type: 'Season', SeriesId: 'show', IndexNumber: 1 } });
for (const agent of [false, true]) {
  test(`durable parents precede ${agent ? 'persistent' : 'legacy'} transfer creation`, async check => {
    const requests = [], values = parents();
    const b = backend(agent, { detail: async id => { requests.push(id); return id === 'show' ? values.series : values.season; }, create: () => { assert.deepEqual(requests, ['show', 'season']); } });
    const result = await observe(A.download(episode()));
    const stored = b.local.downloads();
    check(() => { assert.equal(result.error, undefined); assert.equal(b.made.length, 1); assert.deepEqual(stored[0].parents, values); assert.equal(stored[0].id, 'episode'); assert.equal(stored[0].mediaSourceId, 'source'); });
    h.activate(); check(() => assert.deepEqual(A.local.downloads()[0].parents, values));
  });
  test(`wrong parent prevents ${agent ? 'persistent' : 'legacy'} task and durable record`, async check => {
    const values = parents(); values.season.SeriesId = 'wrong-show';
    const b = backend(agent, { detail: async id => id === 'show' ? values.series : values.season });
    const result = await observe(A.download(episode()));
    check(() => { assert.match(result.error?.message || '', /api_response_invalid/); assert.equal(b.made.length, 0); assert.equal(A.downloads.length, 0); assert.deepEqual(b.local.downloads(), []); });
  });
  test(`failed parent lookup keeps explicit error before ${agent ? 'persistent' : 'legacy'} admission`, async check => {
    const failure = new Error('api_forbidden'), b = backend(agent, { detail: async () => { throw failure; } });
    const result = await observe(A.download(episode()));
    check(() => { assert.equal(result.error, failure); assert.equal(b.made.length, 0); assert.deepEqual(b.local.downloads(), []); });
  });
  test(`account replaced during parent lookup cannot create ${agent ? 'persistent' : 'legacy'} task`, async check => {
    const a = h.deferred(), b = h.deferred(), entered = h.deferred(); let requests = 0;
    const backendState = backend(agent, { detail: id => { if (++requests === 2) entered.resolve(); return id === 'show' ? a.promise : b.promise; } });
    const pending = observe(A.download(episode()));
    // Wait until admission has actually reached the owned parent lookup.
    await Promise.race([entered.promise, pending.then(() => { throw new Error('admission terminated before parent lookup'); })]);
    h.activate(); a.resolve(parents().series); b.resolve(parents().season);
    const result = await pending;
    check(() => { assert.match(result.error?.message || '', /login_required/); assert.equal(backendState.made.length, 0); assert.deepEqual(backendState.local.downloads(), []); assert.deepEqual(A.local.downloads(), []); });
  });
  test(`movies retain their original metadata with no parent request on ${agent ? 'persistent' : 'legacy'}`, async check => {
    let requests = 0; const b = backend(agent, { detail: async () => { requests++; throw new Error('unexpected movie parent read'); } });
    const result = await observe(A.download(item()));
    check(() => { assert.equal(result.error, undefined); assert.equal(requests, 0); assert.equal(b.made.length, 1); assert.equal(Object.hasOwn(b.local.downloads()[0], 'parents'), false); });
  });
}
if (require.main === module) f.run(tests, 'download parent admission').catch(error => { console.error(error); process.exitCode = 1; });
module.exports = tests;
