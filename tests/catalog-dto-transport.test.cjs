// Real generated operations, native transport and DTO decoder; HTTP/OS are explicit fixtures.
const assert = require('node:assert/strict');
const h = require('./feature-regression.test.cjs');
const { JellyfinClient } = h.load('service/JellyfinClient.ets'), { CatalogDtoDate } = h.load('api/CatalogDtoDate.ts');
const { AppFailure } = h.load('utils/Failures.ts');
const tests = [], test = (name, run) => tests.push([name, run]);
const dates = () => ({ zone: 'UTC', offsetAt: () => 0 });
const session = () => ({ server: 'https://first.invalid', serverId: 'server', userId: 'a', token: 'fixture-token', deviceId: 'fixture-device', addresses: ['https://first.invalid'] });
const item = (extra = {}) => ({ Id: '00000000000000000000000000000001', Name: 'Movie', Type: 'Movie', ...extra });
const response = value => ({ responseCode: 200, result: typeof value === 'string' ? value : JSON.stringify(value) });
const page = items => ({ Items: items, TotalRecordCount: items.length, StartIndex: 0 });
for (const version of ['10.8.9', '10.10.0']) test('typed catalog uses exact fields and the generated ' + version + ' route', async () => {
  const client = new JellyfinClient(session(), version); h.queue.push(response(page([item()])));
  const result = await client.catalogPage([{ key: 'IncludeItemTypes', value: 'Movie' }, { key: 'ParentId', value: 'library' }, { key: 'StartIndex', value: '0' }, { key: 'Limit', value: '100' }], dates());
  assert.equal(result.Items[0].Id, '00000000000000000000000000000001'); assert.equal(result.fingerprintInputs.length, 1); assert.match(result.fingerprintInputs[0], /^jellyfin-sdk1\.4\.6-typed-v1\n/);
  assert.equal(h.requests.length, 1); const request = h.requests[0], url = new URL(request.url);
  assert.equal(url.pathname, '/Items'); assert.equal(url.searchParams.get('userId'), 'a');
  assert.deepEqual(url.searchParams.getAll('fields'), ['People', 'Genres', 'Overview', 'DateCreated']); assert.equal(url.searchParams.get('limit'), '100'); assert.equal(url.searchParams.get('recursive'), 'true');
  assert.equal(url.searchParams.get('includeItemTypes'), 'Movie'); assert.equal(url.searchParams.has('enableUserData'), false); assert.equal(request.options.header.Accept, 'application/json'); assert.equal(request.options.usingCache, false); assert.ok(!request.url.includes('fixture-token'));
});
for (const version of ['10.8.9', '10.10.0']) test(version + ' catalog carries only explicit virtual episodes through persistence', async () => {
  const client = new JellyfinClient(session(), version);
  const rows = ['Virtual', 'FileSystem', 'Offline', 'Remote', undefined, null].map((location, i) =>
    item({ Id: String(i + 1).padStart(32, '0'), Type: 'Episode', LocationType: location, MissingEpisode: true, MediaSources: [] }));
  rows.push(item({ Id: '7'.padStart(32, '0'), LocationType: 'Virtual' }));
  h.queue.push(response(page(rows)));
  const result = await client.catalogPage([], dates());
  assert.equal(result.TotalRecordCount, 7);
  assert.equal(result.fingerprintInputs.length, 7);
  assert.deepEqual(Array.from(result.Items, x => x.MissingEpisode), [true, undefined, undefined, undefined, undefined, undefined, undefined]);
  const { AppService: A } = h.load('service/AppService.ets');
  h.activate();
  A.local.saveSnapshot(h.snapshot(result.Items));
  h.activate();
  assert.equal(A.snapshot.items[0].MissingEpisode, true);
  assert.equal(A.snapshot.items.length, 7);
  assert.equal(h.requests.length, 1);
});
test('typed catalog shares negotiated field compatibility with the generated API', async () => {
  const legacy = new JellyfinClient(session(), '10.8.9'); await assert.rejects(() => legacy.catalogPage([{ key: 'IndexNumber', value: '1' }], dates()), /api_parameter_invalid/); assert.equal(h.requests.length, 0);
  const modern = new JellyfinClient(session(), '10.10.0'); h.queue.push(response(page([item()]))); await modern.catalogPage([{ key: 'IndexNumber', value: '1' }], dates()); assert.equal(new URL(h.requests[0].url).searchParams.get('indexNumber'), '1');
});
test('typed raw JSON ignores unknown large integers and preserves nullable catalog-name projection', async () => {
  const client = new JellyfinClient(session(), '10.10.0'); const raw = JSON.stringify(page([item({ Name: null, People: [{ Id: '00000000000000000000000000000002', Type: 'Actor', Name: null }] })])).slice(0, -1) + ',"Unknown":92233720368547758079999999}';
  h.queue.push(response(raw)); const result = await client.catalogPage([], dates()); assert.equal(result.Items[0].Name, ''); assert.equal(result.Items[0].People[0].Name, ''); assert.equal(result.Items[0].People[0].Id, '00000000000000000000000000000002');
  h.queue.push(response(raw)); await assert.rejects(() => client.items([]), /api_numeric_range/);
});
test('SDK signatures normalize UUID aliases while public media IDs preserve the original wire spelling', async () => {
  const client = new JellyfinClient(session(), '10.10.0');
  h.queue.push(response(page([item()]))); const compact = await client.catalogPage([], dates());
  const dashedId = '00000000-0000-0000-0000-000000000001'; h.queue.push(response(page([item({ Id: dashedId })]))); const dashed = await client.catalogPage([], dates());
  assert.equal(compact.fingerprintInputs[0], dashed.fingerprintInputs[0]); assert.equal(compact.Items[0].Id, '00000000000000000000000000000001'); assert.equal(dashed.Items[0].Id, dashedId);
});
test('signature input includes Etag and remains aligned with returned item order', async () => {
  const client = new JellyfinClient(session(), '10.10.0'), a = item({ Etag: 'one' }), b = item({ Id: '00000000000000000000000000000002', Etag: 'two' });
  h.queue.push(response(page([a, b]))); const first = await client.catalogPage([], dates());
  h.queue.push(response(page([{ ...a, Etag: 'new' }, b]))); const second = await client.catalogPage([], dates());
  assert.notEqual(first.fingerprintInputs[0], second.fingerprintInputs[0]); assert.equal(first.fingerprintInputs[1], second.fingerprintInputs[1]); assert.deepEqual(first.Items.map(x => x.Id), ['00000000000000000000000000000001', '00000000000000000000000000000002']);
});
test('malformed SDK user data and missing required query headers fail before returning a page', async () => {
  const client = new JellyfinClient(session(), '10.10.0'); h.queue.push(response(page([item({ UserData: { Played: false, IsFavorite: false, PlaybackPositionTicks: 0 } })]))); await assert.rejects(() => client.catalogPage([], dates()), /api_response_invalid/);
  h.queue.push(response({ Items: [], TotalRecordCount: 0 })); await assert.rejects(() => client.catalogPage([], dates()), /api_response_invalid/); assert.equal(h.requests.length, 2);
});
test('unrepresentable domain runtime numbers remain rejected after exact SDK decoding', async () => {
  const client = new JellyfinClient(session(), '10.10.0'); h.queue.push(response('{"Items":[{"Id":"00000000000000000000000000000001","Name":"Movie","Type":"Movie","RunTimeTicks":9223372036854775807}],"TotalRecordCount":1,"StartIndex":0}'));
  await assert.rejects(() => client.catalogPage([], dates()), /api_numeric_range/);
});
test('authorization failures retain their identity and do not return cached fake success', async () => {
  const client = new JellyfinClient(session(), '10.10.0'); h.queue.push({ responseCode: 401, result: '' }); await assert.rejects(() => client.catalogPage([], dates()), error => error.message === 'login_expired'); assert.equal(h.requests.length, 1);
});
test('closed owners stop typed requests before HTTP', async () => {
  const client = new JellyfinClient(session(), '10.10.0'), failure = Error('owned-request-closed'); client.closeRequests(failure); await assert.rejects(() => client.catalogPage([], dates()), error => error === failure); assert.equal(h.requests.length, 0);
});
test('budget exhaustion after HTTP stays visible and releases the native connection', async () => {
  let remaining = 10000, destroyed = 0; const failure = Error('slice-exhausted'), api = h.platform.get('@ohos.net.http'), original = api.createHttp;
  api.createHttp = () => { const raw = original(); return { ...raw, async request(...args) { const value = await raw.request(...args); remaining = 0; return value; }, destroy() { ++destroyed; raw.destroy(); } }; };
  try {
    const client = new JellyfinClient(session(), '10.10.0', { remainingMs: () => remaining, requestCapMs: 5000, exhausted: () => failure }); h.queue.push(response(page([item()]))); await assert.rejects(() => client.catalogPage([], dates()), error => error === failure); assert.equal(destroyed, 1);
  } finally { api.createHttp = original; }
});
test('typed reads reuse verified endpoint recovery without sending credentials to its identity probe', async () => {
  const active = session(); active.addresses.push('https://second.invalid'); const client = new JellyfinClient(active, '10.10.0');
  h.queue.push(new AppFailure('network_failed', 'network'), response({ Id: 'server', ProductName: 'Jellyfin Server', Version: '10.10.0' }), response(page([item()])));
  const result = await client.catalogPage([], dates()); assert.equal(result.Items.length, 1); assert.equal(h.requests.length, 3); assert.equal(new URL(h.requests[1].url).pathname, '/System/Info/Public'); assert.ok(!h.requests[1].options.header.Authorization.includes('fixture-token')); assert.equal(new URL(h.requests[2].url).origin, 'https://second.invalid');
});
if (require.main === module) (async () => {
  for (const [name, run] of tests) { h.reset(); h.load('utils/Strings.ets').initializeStrings(h.context.resourceManager); await run(); console.log('PASS ' + name); }
  console.log(tests.length + ' catalog DTO transport regressions passed. HTTP/OS fixtures, original generated routing and real decoder; device and real Jellyfin remain separate.');
})().catch(error => { console.error(error); process.exitCode = 1; });
module.exports = tests;
