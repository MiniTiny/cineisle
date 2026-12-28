// Real controller, client, generated route and HTTP adapter. Only the SDK connection and player are fixtures.
const assert = require('node:assert/strict');
const h = require('./player-regression.test.cjs');
const { JellyfinClient } = h.load('service/JellyfinClient.ets');
const http = h.platform.get('@ohos.net.http');
const tests = [];
const test = (name, run) => tests.push([name, run]);
const caption = value => ({ responseCode: 200,
  result: new TextEncoder().encode('1\n00:00:01,000 --> 00:00:03,000\n' + value).buffer });
const identity = { responseCode: 200, result: JSON.stringify({ Id: 'server', ProductName: 'Jellyfin Server', Version: '10.10.0' }) };
const empty = { responseCode: 204 };

async function exercise(run) {
  h.reset();
  const previous = http.createHttp, wire = [], controllers = [];
  const client = h.AppService.client;
  const start = async (owner = client) => {
    const { c, values } = h.rig();
    controllers.push(c);
    await c.open(h.route(), 'surface');
    await h.settle();
    c.client = owner;
    return { c, values };
  };
  http.createHttp = () => {
    const request = { destroyed: 0, ...h.deferred() };
    return {
      async request(url, options) {
        const path = new URL(url).pathname;
        const query = path.includes('/Subtitles/') ? 'subtitle' :
          path.endsWith('/System/Info/Public') ? 'identity' : path.endsWith('/Progress') ? 'progress' : '';
        if (!query) return empty;
        Object.assign(request, { query, path, method: options.method });
        wire.push(request);
        return request.promise;
      },
      destroy() { request.destroyed++; }
    };
  };
  try {
    await run({ start, client, wire });
  } finally {
    for (const request of wire) request.resolve(empty);
    for (const c of controllers) await c.close();
    await h.settle();
    http.createHttp = previous;
  }
}
for (const mode of ['off', 'replace', 'embedded', 'preferences', 'failure', 'rebuild', 'close', 'source']) {
  test(mode + ' releases the pending read before the SDK supplies any response', async ({ start, wire }) => {
    const { c, values } = await start();
    let finished = false;
    const first = c.selectSubtitle('server:20').then(() => { finished = true; });
    await h.settle();
    assert.equal(wire.length, 1);
    assert.equal(wire[0].query, 'subtitle');
    assert.equal(wire[0].method, 'GET');
    assert.match(wire[0].path, /\/Videos\/e1\/source-a\/Subtitles\/20\/Stream\.srt$/);
    if (mode === 'off') await c.selectSubtitle('');
    if (mode === 'replace') {
      const next = c.selectSubtitle('server:20');
      await h.settle();
      assert.equal(wire[1].destroyed, 0);
      wire[1].resolve(caption('current'));
      await next;
    }
    if (mode === 'embedded') await c.selectSubtitle('native:12');
    if (mode === 'preferences') await c.applyPreferences({ audioLanguage: '', subtitleLanguage: '', subtitlesOff: true });
    if (mode === 'failure') h.nativePlayers[0].emit('error', Error('fixture'));
    if (mode === 'rebuild') await c.openSurface(c.route, 'second');
    if (mode === 'close') await c.close();
    if (mode === 'source') await c.open(h.route(c.route.item, 'source-b'), 'second');
    await h.settle();
    assert.equal(wire[0].destroyed, 1);
    assert.equal(finished, true);
    wire[0].resolve(mode === 'replace' ? caption('obsolete') : { responseCode: 503 });
    await first;
    await h.settle();
    assert.equal(wire[0].destroyed, 1);
    assert.equal(values.subtitleKey, mode === 'embedded' ? 'native:12' : mode === 'replace' ? 'server:20' : '');
    assert.deepEqual(values.errors, mode === 'failure' ? ['play_error'] : []);
    if (mode === 'replace') {
      c.seek(1500);
      assert.equal(values.subtitle, 'current');
    }
  });
}
test('another playback and the progress write on the same account survive cancellation', async ({ start, client, wire }) => {
  const a = await start(), b = await start();
  const first = a.c.selectSubtitle('server:20');
  const second = b.c.selectSubtitle('server:20');
  const report = client.report('Progress', 'e1', 'source-a', 'current', 8, false);
  await h.settle();
  assert.deepEqual(wire.map(x => x.query), ['subtitle', 'subtitle', 'progress']);
  await a.c.selectSubtitle('');
  await h.settle();
  assert.deepEqual(wire.map(x => x.destroyed), [1, 0, 0]);
  wire[1].resolve(caption('owner B'));
  wire[2].resolve(empty);
  await Promise.all([first, second, report]);
  b.c.seek(1500);
  assert.equal(b.values.subtitle, 'owner B');
  assert.equal(a.values.subtitleKey, '');
  assert.deepEqual(wire.map(x => x.destroyed), [1, 1, 1]);
  assert.equal(client.transport.pending.size, 0);
});
test('account shutdown reaches every playback read', async ({ start, client, wire }) => {
  const a = await start(), b = await start();
  const reads = [a.c.selectSubtitle('server:20'), b.c.selectSubtitle('server:20')];
  await h.settle();
  client.closeRequests(Error('account_closed'));
  await h.settle();
  assert.deepEqual(wire.map(x => x.destroyed), [1, 1]);
  await Promise.all(reads);
  assert.equal(client.transport.pending.size, 0);
  assert.equal(a.values.subtitleKey, '');
  assert.equal(b.values.subtitleKey, '');
});
test('cancellation during shared version discovery never starts the retired GET', async ({ start, client, wire }) => {
  const owner = new JellyfinClient({ ...client.session, serverId: 'server' });
  const { c, values } = await start(owner);
  const old = c.selectSubtitle('server:20');
  const report = owner.report('Progress', 'e1', 'source-a', 'current', 8, false);
  await h.settle();
  await c.selectSubtitle('');
  assert.deepEqual(wire.map(x => x.query), ['identity']);
  assert.equal(wire[0].destroyed, 0);
  wire[0].resolve(identity);
  await h.settle();
  assert.deepEqual(wire.map(x => x.query), ['identity', 'progress']);
  wire[1].resolve(empty);
  await Promise.all([old, report]);
  assert.deepEqual(values.errors, []);
});
for (const cancel of [true, false]) {
  test('backup identity probe follows its subtitle read, cancel=' + cancel, async ({ start, client, wire }) => {
    const primary = client.session.server, backup = primary.replace('example.invalid', 'backup.invalid');
    Object.assign(client.session, { addresses: [primary, backup], serverId: 'server' });
    const changed = [];
    client.onEndpointChange(server => changed.push(server));
    const { c, values } = await start();
    const old = c.selectSubtitle('server:20');
    await h.settle();
    wire[0].resolve({ responseCode: 503 });
    await h.settle();
    assert.deepEqual(wire.map(x => x.query), ['subtitle', 'identity']);
    if (cancel) await c.selectSubtitle('');
    await h.settle();
    assert.equal(wire[1].destroyed, cancel ? 1 : 0);
    wire[1].resolve(identity);
    await h.settle();
    if (!cancel) wire[2].resolve(caption('recovered'));
    await old;
    assert.equal(wire.length, cancel ? 2 : 3);
    assert.deepEqual(changed, cancel ? [] : [backup]);
    assert.equal(client.session.server, cancel ? primary : backup);
    assert.equal(values.subtitleKey, cancel ? '' : 'server:20');
    assert.deepEqual(values.errors, []);
  });
}
test('current request failure preserves the confirmed caption and allows a manual retry', async ({ start, wire }) => {
  const { c, values } = await start();
  for (const [index, response, expected] of [[0, caption('original'), 'original'],
    [1, { responseCode: 403 }, 'original'], [2, caption('retry'), 'retry']]) {
    const work = c.selectSubtitle('server:20');
    await h.settle();
    wire[index].resolve(response);
    await work;
    c.seek(1500);
    assert.equal(values.subtitle, expected);
    assert.equal(wire[index].destroyed, 1);
  }
  assert.deepEqual(values.errors, ['subtitle_failed']);
  assert.equal(wire.length, 3);
});
let completed = 0;
process.on('beforeExit', () => { if (completed !== tests.length) process.exitCode = 1; });
(async () => {
  for (const [name, run] of tests) {
    await exercise(run);
    completed++;
    console.log('PASS', name);
  }
  console.log(completed + ' subtitle read ownership tests passed. SDK HTTP and decoding use fixtures.');
})().catch(error => { console.error(error); process.exitCode = 1; });
