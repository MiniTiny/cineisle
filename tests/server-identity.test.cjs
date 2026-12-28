// Real service and transport paths. The HTTP, discovery and Asset boundaries are local fixtures.
const assert = require('node:assert/strict');
const h = require('./feature-regression.test.cjs');
h.platform.set('@ohos.url', { URL });
h.platform.set('@ohos.worker', { ThreadWorker: class {} });
const { AppService } = h.load('service/AppService.ets');
const { JellyfinClient } = h.load('service/JellyfinClient.ets');
const { QuickConnectLogin } = h.load('service/QuickConnectLogin.ets');
const { ServerDiscovery } = h.load('service/ServerDiscovery.ets');
const { loadPublicUsers } = h.load('service/PublicUsers.ets');
const { NativeHttpTransport } = h.load('api/NativeHttpTransport.ets');
const tests = [];
function test(name, run) { tests.push({ name, run }); }
const host = 'https://home.invalid/path';
const backup = 'https://backup.invalid/path';
const third = 'https://third.invalid/root';
const server = { ProductName: 'Jellyfin Server', Id: 'island', Version: '10.10.0', ServerName: 'Island' };
const account = () => ({ server: host, serverId: 'island', userId: 'member', token: 'local-fixture',
  deviceId: 'device', addresses: [host, backup, third] });
const success = { User: { Id: 'member', Name: 'User' }, ServerId: 'island', AccessToken: 'fixture-only' };
const allowed = () => true;
const publicPath = '/System/Info/Public';
function anonymous(request, address) {
  assert.equal(request.options.method, 'GET');
  assert.equal(request.url, address + publicPath);
  assert.doesNotMatch(request.options.header.Authorization, /Token=|local-fixture/);
  assert.equal(request.options.extraData, undefined);
}
const invalid = [
  ['no id', { Id: undefined }, 'login_response_invalid'],
  ['empty id', { Id: '' }, 'login_response_invalid'],
  ['invalid id', { Id: 'a/b' }, 'login_response_invalid'],
  ['wrong id type', { Id: 42 }, 'login_response_invalid'],
  ['wrong name type', { ServerName: [] }, 'login_response_invalid'],
  ['missing product', { ProductName: undefined }, 'server_product_invalid'],
  ['null product', { ProductName: null }, 'server_product_invalid'],
  ['non-text product', { ProductName: ['Jellyfin Server'] }, 'server_product_invalid'],
  ['foreign product', { ProductName: 'Other Server' }, 'server_product_invalid'],
  ['case sensitive product', { ProductName: 'jellyfin server' }, 'server_product_invalid'],
  ['trailing product text', { ProductName: 'Jellyfin Server ' }, 'server_product_invalid'],
  ['older release', { Version: '10.7.13' }, 'server_version_unsupported'],
  ['below minimum', { Version: '10.8.0.1' }, 'server_version_unsupported'],
  ['short version', { Version: '10.8' }, 'api_response_invalid'],
  ['non-numeric version', { Version: '10.9.3-rc.1' }, 'api_response_invalid'],
  ['extra segment', { Version: '10.11.2.3.4' }, 'api_response_invalid'],
  ['integer overflow', { Version: '2147483648.10.10' }, 'api_response_invalid']
];
for (const [name, overrides, error] of invalid) {
  test('password stops before submission for ' + name, async () => {
    h.queue.push(h.response({ ...server, ...overrides }), h.response(success));
    await assert.rejects(JellyfinClient.login(host, 'User', 'fixture'), { message: error });
    assert.equal(h.requests.length, 1);
    anonymous(h.requests[0], host);
  });
}
for (const [name, overrides, error] of invalid.filter(([, value]) => !('Id' in value))) {
  test('anonymous pairing and directory reject ' + name, async () => {
    const info = h.response({ ...server, ...overrides });
    const quick = new QuickConnectLogin();
    h.queue.push(info, info);
    await assert.rejects(quick.begin(host, 'island'), { message: error });
    assert.equal(quick.code, '');
    await assert.rejects(loadPublicUsers(host, 'island', allowed, () => assert.fail('unexpected capability')), { message: error });
    assert.equal(h.requests.length, 2);
    h.requests.forEach(r => anonymous(r, host));
    assert.equal(h.assets.size, 0);
  });
  test('saved account stays anonymous and can retry after ' + name, async () => {
    const client = new JellyfinClient(account());
    h.queue.push(h.response({ ...server, ...overrides }), h.response(server), h.response(success.User));
    await assert.rejects(client.validateAccount(), { message: error });
    assert.equal(h.requests.length, 1);
    await client.validateAccount();
    assert.equal(h.requests.length, 3);
    anonymous(h.requests[0], host);
    anonymous(h.requests[1], host);
    assert.equal(h.requests[2].url, host + '/Users/Me');
    assert.match(h.requests[2].options.header.Authorization, /local-fixture/);
  });
  test('same-ID unusable backup is skipped for ' + name, async () => {
    const session = account(), transport = new NativeHttpTransport(session), selected = [];
    transport.endpointChanged = value => selected.push(value);
    h.queue.push({ responseCode: 503, result: '{}' }, h.response({ ...server, ...overrides }), h.response(server), h.response({ ok: true }));
    const value = await transport.request('/probe', 'GET', [], '');
    assert.equal(value.ok, true);
    assert.deepEqual(selected, [third]);
    anonymous(h.requests[1], backup);
    anonymous(h.requests[2], third);
    assert.equal(h.requests[3].url, third + '/probe');
    assert.match(h.requests[3].options.header.Authorization, /local-fixture/);
    assert.equal(h.requests.length, 4);
  });
}
for (const [label, changes, error] of [
  ['foreign product', { ProductName: 'Not Jellyfin' }, 'server_product_invalid'],
  ['old server', { Version: '10.8.0' }, 'server_version_unsupported']
]) {
  test('server registration refuses ' + label + ' before a vault write', async () => {
    h.queue.push(h.response({ ...server, ...changes }));
    await assert.rejects(AppService.addServerAddress(host, '', allowed), { message: error });
    assert.equal(h.assets.size, 0);
    assert.equal(h.requests.length, 1);
    anonymous(h.requests[0], host);
  });
  test('discovery reports ' + label + ' without accepting a candidate', async () => {
    const address = 'http://192.168.1.21:8096';
    h.queue.push(h.response({ ...server, ...changes }));
    await assert.rejects(new ServerDiscovery().verify({ name: 'Home', address, id: 'island' }), { message: error });
    assert.equal(h.assets.size, 0);
    assert.equal(h.requests.length, 1);
    assert.equal(h.requests[0].url, address + publicPath);
  });
}
for (const [Version, old] of [['10.8.1', true], ['10.8.1.0', true], ['10.8.1.1', true],
  ['10.08.2', true], ['10.8.13', true], ['10.10.0', false], ['10.10.0.0', false], ['11.0.0', false]]) {
  test('accepted version and negotiated routes ' + Version, async () => {
    h.queue.push(h.response({ ...server, Version }), h.response(success), h.response({ Items: [] }));
    const client = await JellyfinClient.login(host, 'User', 'fixture', 'island');
    await client.libraries();
    anonymous(h.requests[0], host);
    assert.equal(h.requests[1].options.method, 'POST');
    assert.equal(h.requests[1].url, host + '/Users/AuthenticateByName');
    assert.equal(new URL(h.requests[2].url).pathname, '/path/' + (old ? 'Users/member/Views' : 'UserViews'));
    assert.equal(h.requests.length, 3);
  });
}
test('recovered login revalidates the public response before password submission', async () => {
  h.queue.push({ responseCode: 503, result: '{}' }, h.response(server), h.response({ ...server, ProductName: null }), h.response(success));
  await assert.rejects(JellyfinClient.login(host, 'User', 'fixture', 'island', [backup]), /server_product_invalid/);
  assert.equal(h.requests.length, 3);
  [host, backup, backup].forEach((address, i) => anonymous(h.requests[i], address));
});
test('a rejected backup preserves the original failure, endpoint and unknown write outcome', async () => {
  const session = account(), transport = new NativeHttpTransport(session);
  h.queue.push({ responseCode: 503, result: '{}' }, h.response({ ...server, ProductName: 'Other' }), h.response({ ...server, Version: '10.6.0' }));
  await assert.rejects(transport.request('/probe', 'POST', [], '{}'), /http_failed/);
  assert.equal(session.server, host);
  assert.equal(h.requests.length, 3);
  anonymous(h.requests[1], backup);
  anonymous(h.requests[2], third);
});
(async () => {
  let failures = 0;
  for (const { name, run } of tests) {
    h.reset();
    try { await run(); console.log('PASS ' + name); }
    catch (e) { failures++; console.error('FAIL ' + name, e.message.slice(0, 160)); }
  }
  if (failures) throw Error(failures + ' of ' + tests.length + ' server identity checks failed');
  console.log(tests.length + ' server identity checks passed. HTTP and Asset are fixtures.');
})().catch(error => { console.error(error.message); process.exitCode = 1; });
