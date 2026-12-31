// Real file route, controller, account journal and HTTP adapter. AVPlayer, transport and clock are fixtures.
const assert = require('node:assert/strict');
const fixture = require('./offline-progress.test.cjs'), {h} = fixture, A = h.AppService;
const {PendingSync} = h.load('service/PendingSync.ets');
const {PendingWork} = h.load('utils/Experience.ts');
const {NetworkPolicy} = h.load('utils/NetworkOptions.ts');
const {AppLock} = h.load('service/AppLock.ets');
const {JellyfinClient} = h.load('service/JellyfinClient.ets');
const http = h.platform.get('@ohos.net.http'), createHttp = http.createHttp;
const clock = Date.now, available = NetworkPolicy.networkAvailable;
const tests = [], test = (name, action) => tests.push({name, action});
let now, page, gates;
function gate() { const hold = h.deferred(); gates.push(hold); return hold; }

async function open({manual = false, catalog = true, response, paused = false} = {}) {
  const {route, client} = fixture.setup(0), calls = [], {local, experience: store} = A;
  if (catalog) { A.snapshot.syncedAt = 1; local.saveSnapshot(A.snapshot); }
  store.update(s => { s.offline = manual; s.positions = []; s.pending = []; });
  http.createHttp = () => ({destroy() {}, async request(address, options) {
    const path = new URL(address).pathname.split('/Sessions/Playing').pop();
    const event = path === '' ? 'Start' : path.startsWith('/') ? path.slice(1) : path;
    const body = options.extraData ? JSON.parse(options.extraData) : {};
    calls.push({event, body});
    return {responseCode: response ? await response(event) : 204, result: ''};
  }});
  client.played = async (id, value) => { calls.push({event: 'played', id, value}); };
  client.favorite = async (id, value) => { calls.push({event: 'favorite', id, value}); };
  const {p, n} = await fixture.start(route, undefined, paused);
  p.autoNext = false; page = p;
  const events = () => calls.map(c => c.event);
  const flush = async () => local.transfer(() => PendingSync.flush(client, store, async () => !store.snapshot().offline && !store.snapshot().syncBlocked));
  const tick = async (seconds, delta = 5000) => {
    now += delta; n.emit('timeUpdate', seconds * 1000);
    await p.controller.reports;
  };
  const exit = async () => { await fixture.leave(p); page = undefined; await p.controller.reports; await flush(); };
  return {n, p, calls, client, store, local, route, flush, events, tick, exit};
}

for (const catalog of [true, false]) test('live file never replays a stop, synced catalog ' + catalog, async () => {
  const f = await open({catalog});
  for (const second of [30, 35, 40]) {
    await f.tick(second); await f.flush();
    assert.equal(f.p.controller.snapshot().state, 'playing');
    assert.deepEqual(fixture.ticks(), Array(3).fill(second * 10000000));
    assert.equal(PendingWork.replayReady(f.store.snapshot()), false);
  }
  assert.deepEqual(f.events(), ['Start', 'Progress', 'Progress', 'Progress']);
  assert.deepEqual(f.calls.map(c => c.body.PositionTicks), [30, 30, 35, 40].map(s => s * 10000000));
  for (const {body} of f.calls) {
    assert.equal(body.ItemId, 'movie'); assert.equal(body.IsPaused, false);
    assert.equal(body.PlayMethod, 'DirectPlay');
    assert.equal('MediaSourceId' in body || 'PlaySessionId' in body, false);
    assert.equal(JSON.stringify(body).includes(f.route.filePath), false);
  }
  await f.exit(); await f.flush();
  assert.deepEqual(f.events().slice(4), ['Stopped']);
  assert.deepEqual(f.calls.at(-1).body, {ItemId: 'movie', PositionTicks: 400000000});
  assert.deepEqual(fixture.ticks(), [400000000, undefined, 400000000]);
});
test('pause and resume report confirmed samples even inside five seconds', async () => {
  const f = await open(); await f.tick(30); await f.tick(34, 4999);
  assert.deepEqual(f.events(), ['Start', 'Progress']);
  await f.p.controller.pausePlayback(); await f.p.controller.reports; await f.flush();
  assert.deepEqual(fixture.ticks(), Array(3).fill(340000000));
  await f.p.system.play(); await h.settle(); await f.p.controller.reports;
  assert.deepEqual(f.calls.slice(2).map(c => [c.event, c.body.PositionTicks, c.body.IsPaused]),
    [['Progress', 340000000, true], ['Progress', 340000000, false]]);
});
test('no start before confirmed progress, including immediate exit', async () => {
  const f = await open(); await f.exit(); assert.deepEqual(f.events(), []);
});
test('an unconfirmed seek does not leak a provisional position', async () => {
  const f = await open(); await f.tick(30);
  f.n.seek = () => {}; f.p.controller.seek(70000);
  await f.tick(70); await f.p.controller.pausePlayback(); await f.p.controller.reports; await f.flush();
  assert.deepEqual(f.events(), ['Start', 'Progress']);
  assert.deepEqual(fixture.ticks(), Array(3).fill(300000000));
});
for (const mode of ['manual', 'disconnected', 'locked', 'wrong-file', 'wrong-source']) {
  test('network gate ' + mode + ' keeps a resumable position and starts only on recovery', async () => {
    const f = await open({manual: mode === 'manual'});
    const file = A.downloads[0], path = file.path, source = file.mediaSourceId;
    if (mode === 'disconnected') NetworkPolicy.networkAvailable = () => false;
    if (mode === 'locked') AppLock.locked = true;
    if (mode === 'wrong-file') file.path = path + '.other';
    if (mode === 'wrong-source') file.mediaSourceId = 'other';
    await f.tick(30); await f.flush();
    assert.deepEqual(f.events(), []);
    assert.equal(f.store.snapshot().positions[0].ticks, 300000000);
    NetworkPolicy.networkAvailable = () => true; AppLock.locked = false;
    file.path = path; file.mediaSourceId = source;
    f.store.update(s => { s.offline = false; });
    await f.flush(); assert.deepEqual(f.events(), []);
    await f.tick(35); await f.flush(); assert.deepEqual(f.events(), ['Start', 'Progress']);
    await f.exit(); assert.deepEqual(f.events().slice(2), ['Stopped']);
  });
}
test('manual offline through exit retains an ordinary stop without making an HTTP request', async () => {
  const f = await open({manual: true}); await f.tick(5); await f.exit();
  assert.deepEqual(f.events(), []); assert.deepEqual(fixture.ticks(), [0, 0, 0]);
  assert.equal(PendingWork.replayReady(f.store.snapshot()), true);
  f.store.update(s => { s.offline = false; }); await f.flush();
  assert.deepEqual(f.events(), ['played', 'Stopped']);
});
test('defer only this item, with its own favorite sent in order on exit', async () => {
  const f = await open(); await f.tick(30);
  await A.edit(f.route.item, true, true, true);
  await A.edit({Id: 'other', Type: 'Movie', Name: 'Other'}, true, true, true);
  assert.equal(PendingWork.replayReady(f.store.snapshot()), true);
  await f.flush(); assert.deepEqual(f.events(), ['Start', 'Progress', 'favorite']);
  assert.equal(f.calls.at(-1).id, 'other');
  await f.exit(); assert.deepEqual(f.events().slice(3), ['Stopped', 'favorite']);
  assert.equal(f.calls.at(-1).id, 'movie');
});
test('interrupted file after a failed progress report still replays its last position', async () => {
  const f = await open({response: event => event === 'Progress' ? 503 : 204});
  await f.tick(33); await f.flush();
  assert.equal(fixture.cold().pending.positions[0].liveDownload, true);
  const next = new JellyfinClient({...f.client.session}, '10.10.0');
  A.useClient(next);
  await fixture.leave(f.p); page = undefined;
  assert.equal(A.experience.snapshot().positions[0].liveDownload, undefined);
  assert.deepEqual(fixture.ticks(), Array(3).fill(330000000));
  await A.local.transfer(() => PendingSync.flush(next, A.experience, async () => true));
  assert.deepEqual(f.events(), ['Start', 'Progress', 'Stopped']);
  assert.deepEqual(f.calls.at(-1).body, {ItemId: 'movie', PositionTicks: 330000000});
});
test('a finished download is settled once, even when the worker drains before navigation', async () => {
  const f = await open(); await f.tick(32); f.n.change('completed'); await h.settle(); await f.flush();
  assert.deepEqual(f.events(), ['Start', 'Progress', 'Stopped']);
  assert.equal(fixture.cold().library.items[0].UserData.Played, true);
  assert.deepEqual(f.calls[2].body, {ItemId: 'movie', PositionTicks: 1200000000});
  assert.ok(fixture.cold().library.items[0].UserData.LastPlayedDate);
  await f.exit(); assert.equal(f.calls.length, 3);
});
test('a file switch settles the old item before the new load', async () => {
  const f = await open(); await f.tick(37);
  const next = {...f.route, item: {...f.route.item, Id: 'second-movie'}};
  const replacement = new h.NativePlayer(); h.nativeQueue.push(Promise.resolve(replacement));
  f.p.route = next; await f.p.controller.open(next, 'surface'); await h.settle(); await f.flush();
  assert.deepEqual(f.events().slice(2), ['Stopped']);
  assert.deepEqual(f.calls.at(-1).body, {ItemId: 'movie', PositionTicks: 370000000});
});
// A connectivity change can happen after the request is on the wire but before the response.
async function holdReport(phase, code) {
  const entered = gate(), reply = gate();
  const f = await open({response: async event => {
    if (event !== phase) return 204;
    entered.resolve(); await reply.promise; return code;
  }});
  f.n.emit('timeUpdate', 32000);
  await entered.promise;
  const finish = async () => {
    reply.resolve(); await f.p.controller.reports;
    await f.local.transfer(async () => {});
  };
  return {f, finish};
}
for (const phase of ['Start', 'Progress']) for (const mode of ['disconnected', 'manual']) {
  for (const code of [401, 403]) test(phase + ' keeps a late refusal across ' + mode + ' ' + code, async () => {
    const {f, finish} = await holdReport(phase, code);
    if (mode === 'manual') f.store.update(s => { s.offline = true; });
    else NetworkPolicy.networkAvailable = () => false;
    await finish();
    assert.equal(fixture.cold().pending.syncBlocked, true);
    assert.equal(f.store.snapshot().positions[0].reportedProgress, undefined);
    NetworkPolicy.networkAvailable = () => true;
    f.store.update(s => { s.offline = false; });
    await f.tick(39); await f.exit();
    assert.deepEqual(f.events(), phase === 'Start' ? ['Start'] : ['Start', 'Progress']);
    assert.deepEqual(fixture.ticks(), Array(3).fill(390000000));
    assert.equal(fixture.cold().pending.syncBlocked, true);
  });
}
for (const phase of ['Start', 'Progress']) for (const mode of ['connected', 'disconnected', 'completed']) {
  test(phase + ' refusal after exit protects the final stop when ' + mode, async () => {
    const {f, finish} = await holdReport(phase, 403);
    if (mode === 'disconnected') NetworkPolicy.networkAvailable = () => false;
    if (mode === 'completed') { f.n.change('completed'); await h.settle(); }
    await fixture.leave(f.p); page = undefined;
    const before = f.events(), draining = f.flush();
    await finish(); await draining;
    NetworkPolicy.networkAvailable = () => true; await f.flush();
    assert.deepEqual(f.events(), before);
    const state = fixture.cold().pending;
    assert.equal(state.syncBlocked, true);
    assert.equal(state.positions[0].ticks, mode === 'completed' ? 0 : 320000000);
    assert.equal(state.positions[0].liveDownload, undefined);
    assert.equal(state.pending.find(e => e.field === 'played').value, mode === 'completed');
  });
}
for (const code of [204, 503]) test('disconnect during Progress preserves the actual result ' + code, async () => {
  const {f, finish} = await holdReport('Progress', code);
  NetworkPolicy.networkAvailable = () => false;
  await finish();
  const state = fixture.cold().pending;
  assert.ok(!state.syncBlocked);
  assert.equal(PendingWork.countItems(state), code === 204 ? 0 : 1);
  assert.equal(state.positions[0].ticks, 320000000);
  NetworkPolicy.networkAvailable = () => true;
  await f.tick(39); await f.exit();
  assert.deepEqual(f.events(), ['Start', 'Progress', 'Progress', 'Stopped']);
});
for (const change of ['account', 'token', 'file', 'online', 'same-file', 'other-file']) {
  test('an obsolete download refusal cannot block ' + change, async () => {
    const {f, finish} = await holdReport('Progress', 403);
    if (change === 'account') A.useClient(new JellyfinClient({...f.client.session, userId: 'new-owner'}, '10.10.0'));
    if (change === 'token') f.client.session.token = 'changed';
    if (change === 'file') A.downloads[0].path += '.removed';
    if (change === 'online') A.recordOnlineProgress(f.client, f.route.item, 47000);
    const second = change.endsWith('-file') ? await secondDownload(f, false, change === 'same-file') : undefined;
    try {
      if (second) { now += 6000; second.n.emit('timeUpdate', 32000); }
      await finish();
      assert.ok(!f.store.snapshot().syncBlocked);
      assert.ok(!A.experience.snapshot().syncBlocked);
      if (second) assert.equal(A.experience.snapshot().positions[0].ticks, 320000000);
    } finally { if (second) await fixture.leave(second.p); }
  });
}
test('two exits on the same route cannot transfer a late refusal to the second stop', async () => {
  const {f, finish} = await holdReport('Progress', 403);
  await fixture.leave(f.p); page = undefined;
  const first = f.store.snapshot().positions[0];
  const second = await fixture.start(f.route);
  second.p.autoNext = false;
  now += 6000; second.n.emit('timeUpdate', 32000);
  await fixture.leave(second.p);
  const latest = f.store.snapshot().positions[0];
  assert.notEqual(latest.revision, first.revision);
  assert.equal(latest.ticks, first.ticks);
  await finish(); await second.p.controller.reports;
  await f.local.transfer(async () => {});
  assert.ok(!f.store.snapshot().syncBlocked);
  assert.deepEqual(f.events(), ['Start', 'Progress', 'Stopped']);
  assert.deepEqual(f.store.snapshot().positions, []);
});
for (const code of [401, 403]) test('a refusal blocks automatic retries through exit ' + code, async () => {
  const f = await open({response: e => e === 'Progress' ? code : 204});
  await f.tick(32); assert.equal(f.store.snapshot().syncBlocked, true);
  await f.tick(37); await f.exit();
  assert.deepEqual(f.events(), ['Start', 'Progress']);
  assert.equal(f.store.snapshot().syncBlocked, true);
  assert.deepEqual(fixture.ticks(), Array(3).fill(370000000));
});
test('a denied request stays blocked when the file finishes naturally', async () => {
  const f = await open({response: e => e === 'Progress' ? 403 : 204});
  await f.tick(32); f.n.change('completed'); await h.settle(); await f.exit();
  assert.deepEqual(f.events(), ['Start', 'Progress']);
  assert.equal(f.store.snapshot().syncBlocked, true);
  assert.equal(f.store.snapshot().pending.find(x => x.field === 'played').value, true);
  assert.deepEqual(fixture.ticks(), [0, 0, 0]);
});
test('a transient error leaves progress durable and allows the next sample', async () => {
  let fail = true;
  const f = await open({response: e => e === 'Progress' && fail ? 503 : 204});
  await f.tick(32); await f.flush(); assert.deepEqual(f.events(), ['Start', 'Progress']);
  fail = false; await f.tick(37); await f.flush(); await f.exit();
  assert.deepEqual(f.events(), ['Start', 'Progress', 'Progress', 'Stopped']);
});
test('a slow start cannot send stale progress after exit or overtake the final stop', async () => {
  const hold = gate(), entered = gate();
  const f = await open({response: async e => {
    if (e === 'Start') { entered.resolve(); await hold.promise; }
    return 204;
  }});
  f.n.emit('timeUpdate', 30000); await entered.promise;
  now += 5000; f.n.emit('timeUpdate', 35000);
  assert.deepEqual(fixture.ticks(), Array(3).fill(350000000));
  await fixture.leave(f.p); page = undefined;
  const draining = f.flush(); await h.settle(); assert.deepEqual(f.events(), ['Start']);
  hold.resolve(); await draining; await f.p.controller.reports;
  assert.deepEqual(f.events(), ['Start', 'Stopped']);
  assert.equal(f.calls.at(-1).body.PositionTicks, 350000000);
});
for (const mode of ['offline', 'owner', 'account-lock']) test('recheck ' + mode + ' behind a transfer', async () => {
  const f = await open(), hold = gate();
  const pending = f.local.transfer(() => hold.promise);
  f.n.emit('timeUpdate', 31000); await h.settle();
  if (mode === 'offline') f.store.update(s => { s.offline = true; });
  if (mode === 'account-lock') AppLock.locked = true;
  if (mode === 'owner') A.useClient(new JellyfinClient({...f.client.session, userId: 'other'}, '10.10.0'));
  hold.resolve(); await pending; await f.p.controller.reports;
  assert.deepEqual(f.events(), []);
  if (mode === 'owner') { assert.deepEqual(A.experience.snapshot().positions, []); }
});

for (const [seconds, resume, played] of [[5, 0, false], [12, 12, false], [108, 108, false], [111, 0, true]]) {
  test('report raw stop before sync, normalized local position at ' + seconds, async () => {
    const f = await open(); await f.tick(seconds);
    f.p.immersive = false;
    assert.equal(f.p.onBackPress(), false);
    const ticks = resume * 10000000;
    assert.deepEqual(fixture.ticks(), [ticks, ticks, ticks]);
    assert.equal(f.store.snapshot().positions[0].liveDownload, true);
    assert.equal(fixture.cold().library.items[0].UserData.Played, played);
    await h.settle();
    assert.deepEqual(f.events(), ['Start', 'Progress', 'Stopped']);
    assert.deepEqual(f.calls.at(-1).body, {ItemId: 'movie', PositionTicks: seconds * 10000000});
    await f.exit(); assert.equal(f.calls.length, 3);
    assert.deepEqual(fixture.ticks(), [ticks, undefined, ticks]);
    assert.equal(fixture.cold().downloads[0].item.UserData.Played, played);
  });
}
for (const code of [401, 403, 503]) test('failed stop keeps the normalized pair for retry ' + code, async () => {
  let first = true;
  const f = await open({response: event => {
    if (event === 'Stopped' && first) { first = false; return code; }
    return 204;
  }});
  await f.tick(111);
  await fixture.leave(f.p); page = undefined; await h.settle();
  assert.deepEqual(f.events(), ['Start', 'Progress', 'Stopped']);
  assert.equal(f.calls.at(-1).body.PositionTicks, 1110000000);
  const state = f.store.snapshot();
  assert.equal(state.syncBlocked === true, code !== 503);
  assert.equal(state.positions[0].liveDownload, undefined);
  assert.equal(state.pending.find(p => p.field === 'played').value, true);
  assert.deepEqual(fixture.ticks(), [0, 0, 0]);
  if (code !== 503) {
    await f.flush(); assert.equal(f.calls.length, 3);
    f.store.update(s => { s.syncBlocked = false; });
  }
  await f.flush(); await f.flush();
  assert.deepEqual(f.events().slice(3), ['played', 'Stopped']);
  assert.equal(f.calls.at(-2).value, true); assert.equal(f.calls.at(-1).body.PositionTicks, 0);
  assert.deepEqual(fixture.ticks(), [0, undefined, 0]);
});
test('normal stop cannot race with a worker or consume a concurrent favorite', async () => {
  const hold = gate(), entered = gate();
  const f = await open({response: async event => {
    if (event === 'Stopped') { entered.resolve(); await hold.promise; }
    return 204;
  }});
  await f.tick(5); await fixture.leave(f.p); page = undefined; await entered.promise;
  await A.edit(f.route.item, true, true, true);
  assert.equal(PendingWork.replayReady(f.store.snapshot()), false);
  const flush = f.flush(); await h.settle(); assert.equal(f.calls.length, 3);
  hold.resolve(); await flush;
  assert.deepEqual(f.events(), ['Start', 'Progress', 'Stopped', 'favorite']);
  assert.equal(f.calls[2].body.PositionTicks, 50000000);
  assert.equal(f.calls[3].value, true); assert.deepEqual(f.store.snapshot().pending, []);
});
test('a slow stop cannot release or acknowledge a newer playback checkpoint', async () => {
  const hold = gate(), entered = gate();
  const f = await open({response: async event => {
    if (event === 'Stopped') { entered.resolve(); await hold.promise; }
    return 204;
  }});
  await f.tick(111); await fixture.leave(f.p); page = undefined; await entered.promise;
  A.recordOfflinePosition(f.route.item, 26000, false, true);
  const next = f.store.snapshot().positions[0];
  hold.resolve(); await f.flush(); await h.settle();
  assert.equal(f.calls.length, 3);
  assert.deepEqual(f.store.snapshot().positions, [next]);
  assert.equal(next.liveDownload, true);
  assert.deepEqual(fixture.ticks(), Array(3).fill(260000000));
});
for (const mode of ['offline', 'unavailable', 'superseded', 'owner']) {
  test('queued stop revalidates ' + mode + ' behind a transfer', async () => {
    const f = await open(); await f.tick(111);
    const wait = gate(), pending = f.local.transfer(() => wait.promise);
    await fixture.leave(f.p); page = undefined;
    assert.equal(f.store.snapshot().positions[0].liveDownload, true);
    if (mode === 'offline') f.store.update(s => { s.offline = true; });
    if (mode === 'unavailable') NetworkPolicy.networkAvailable = () => false;
    if (mode === 'superseded') A.recordOfflineStop(f.route.item, 23000, 120000);
    if (mode === 'owner') A.useClient(new JellyfinClient({...f.client.session, userId: 'new-owner'}, '10.10.0'));
    wait.resolve(); await pending; await h.settle();
    assert.deepEqual(f.events(), ['Start', 'Progress']);
    if (mode === 'owner') {
      assert.deepEqual(A.experience.snapshot().positions, []);
      A.useClient(f.client);
    }
    assert.equal(f.store.snapshot().positions[0].liveDownload, undefined);
    NetworkPolicy.networkAvailable = () => true; f.store.update(s => { s.offline = false; });
    await f.flush(); assert.deepEqual(f.events().slice(2), ['played', 'Stopped']);
    assert.equal(f.calls.at(-1).body.PositionTicks, mode === 'superseded' ? 230000000 : 0);
  });
}
async function restart(f) {
  const next = new JellyfinClient({...f.client.session}, '10.10.0');
  A.useClient(next);
  await fixture.leave(f.p); page = undefined;
  await f.p.controller.reports;
  return () => A.local.transfer(() => PendingSync.flush(next, A.experience, async () => true));
}
for (const catalog of [true, false]) test('a reported file survives restart without another stop, synced ' + catalog, async () => {
  const f = await open({catalog});
  f.local.saveHome([{id: 'home', kind: 'recent', name: 'Home', libraryId: 'movies', items: [f.route.item]}]);
  await f.tick(33); await f.flush();
  assert.equal(PendingWork.countItems(f.store.snapshot()), 0);
  assert.deepEqual(fixture.ticks(), Array(3).fill(330000000));
  const flush = await restart(f);
  assert.equal(A.experience.snapshot().positions.length, 0);
  assert.deepEqual(fixture.ticks(), [330000000, undefined, 330000000]);
  assert.equal(A.local.home()[0].items[0].UserData.PlaybackPositionTicks, 330000000);
  await flush();
  assert.deepEqual(f.events(), ['Start', 'Progress']);
});
test('a saved file with no server response is still recoverable', async () => {
  const f = await open();
  f.n.emit('timeUpdate', 33000);
  const flush = await restart(f);
  assert.deepEqual(fixture.ticks(), Array(3).fill(330000000));
  await flush(); assert.deepEqual(f.events(), ['Stopped']);
  assert.deepEqual(f.calls[0].body, {ItemId: 'movie', PositionTicks: 330000000});
});
test('offline progress remains pending until an actual report succeeds', async () => {
  const f = await open({manual: true});
  await f.tick(30); f.store.update(s => { s.offline = false; });
  assert.equal(PendingWork.countItems(f.store.snapshot()), 1);
  await f.flush(); assert.deepEqual(f.events(), []);
  await f.tick(35); assert.equal(PendingWork.countItems(f.store.snapshot()), 0);
  const flush = await restart(f); await flush();
  assert.deepEqual(f.events(), ['Start', 'Progress']);
  assert.deepEqual(fixture.ticks(), [350000000, undefined, 350000000]);
});
test('same-position pause failure and resume replace only that report result', async () => {
  let fail = false;
  const f = await open({response: event => event === 'Progress' && fail ? 503 : 204});
  await f.tick(32);
  const current = () => f.store.snapshot().positions[0];
  const revision = current().revision;
  assert.equal(PendingWork.countItems(f.store.snapshot()), 0);
  fail = true; await f.p.controller.pausePlayback(); await f.p.controller.reports;
  assert.equal(current().revision, revision);
  assert.equal(PendingWork.countItems(f.store.snapshot()), 1);
  fail = false; await f.p.system.play(); await h.settle(); await f.p.controller.reports;
  assert.equal(current().revision, revision);
  assert.equal(PendingWork.countItems(f.store.snapshot()), 0);
});
test('the confirmation never retires a concurrent favorite after reload', async () => {
  const f = await open(); await f.tick(33);
  await A.edit(f.route.item, true, true, true);
  assert.equal(PendingWork.countItems(f.store.snapshot()), 1);
  const flush = await restart(f);
  assert.equal(A.experience.snapshot().pending[0].field, 'favorite');
  assert.deepEqual(fixture.ticks(), [330000000, undefined, 330000000]);
  f.client.favorite = async () => { throw Error('old owner'); };
  A.client.favorite = async (id, value) => { f.calls.push({event: 'favorite', id, value}); };
  await flush();
  assert.deepEqual(f.events(), ['Start', 'Progress', 'favorite']);
  assert.equal(f.calls.at(-1).value, true);
});
test('a pending unplayed request still needs its position restored after the server reset', async () => {
  const f = await open(); await A.edit(f.route.item, false, false, true); await f.tick(33);
  const flush = await restart(f);
  A.client.played = async (id, value) => { f.calls.push({event: 'played', id, value}); };
  await flush();
  assert.deepEqual(f.events(), ['Start', 'Progress', 'played', 'Stopped']);
  assert.equal(f.calls[2].value, false);
  assert.deepEqual(f.calls.at(-1).body, {ItemId: 'movie', PositionTicks: 330000000});
});
for (const replacement of [30000, 37000]) test('a late confirmation cannot retire a newer save at ' + replacement, async () => {
  const hold = gate(), entered = gate();
  const f = await open({response: async event => {
    if (event === 'Progress') { entered.resolve(); await hold.promise; }
    return 204;
  }});
  f.n.emit('timeUpdate', 30000); await entered.promise;
  A.recordOfflinePosition(f.route.item, replacement, false, true);
  hold.resolve(); await f.p.controller.reports;
  assert.equal(PendingWork.countItems(f.store.snapshot()), 1);
  const flush = await restart(f); await flush();
  assert.deepEqual(f.calls.at(-1).body, {ItemId: 'movie', PositionTicks: replacement * 10000});
});
for (const field of ['id', 'ticks', 'revision']) test('a mismatched persisted confirmation cannot discard progress, ' + field, async () => {
  const f = await open(); await f.tick(33);
  f.store.update(s => { s.positions[0].reportedProgress[field] = field === 'id' ? 'other' : 7; });
  assert.equal(PendingWork.countItems(f.store.snapshot()), 1);
  const flush = await restart(f); await flush();
  assert.deepEqual(f.events(), ['Start', 'Progress', 'Stopped']);
  assert.equal(f.calls.at(-1).body.PositionTicks, 330000000);
});
test('a failed confirmation write keeps the last durable recovery position', async () => {
  const hold = gate(), entered = gate();
  const f = await open({response: async event => {
    if (event === 'Progress') { entered.resolve(); await hold.promise; }
    return 204;
  }});
  f.n.emit('timeUpdate', 33000); await entered.promise;
  const save = f.local.saveExperience;
  try {
    f.local.saveExperience = () => { throw Error('write failed'); };
    hold.resolve(); await f.p.controller.reports;
  } finally { f.local.saveExperience = save; }
  assert.equal(PendingWork.countItems(f.store.snapshot()), 1);
  assert.equal(f.p.reportMessage, 'progress_not_saved');
  const flush = await restart(f); await flush();
  assert.deepEqual(f.events(), ['Start', 'Progress', 'Stopped']);
});
// Hold the real version negotiation between admission and the generated playback operation.
function discovery(f) {
  const hold = gate(), entered = gate(), create = http.createHttp;
  f.client.versionResolved = false;
  f.client.versionRequest = undefined;
  http.createHttp = () => {
    const req = create(), request = req.request.bind(req);
    req.request = async (address, options) => {
      if (!new URL(address).pathname.endsWith('/System/Info/Public')) return request(address, options);
      entered.resolve(); await hold.promise;
      return { responseCode: 200, result: JSON.stringify({ Id: 'server', ProductName: 'Jellyfin Server', Version: '10.10.0' }) };
    };
    return req;
  };
  return { entered: entered.promise, resume: hold.resolve };
}
for (const event of ['Start', 'Progress', 'Stopped']) for (const change of ['remove', 'offline', 'new-session']) {
  test(event + ' rechecks ' + change + ' after version negotiation', async () => {
    const f = await open();
    if (event !== 'Start') await f.tick(25);
    const before = f.calls.length, blocked = f.store.snapshot().syncBlocked, pending = discovery(f);
    if (event === 'Stopped') { await fixture.leave(f.p); page = undefined; }
    else { now += 5000; f.n.emit('timeUpdate', 31000); }
    await pending.entered;
    if (change === 'remove') await A.removeDownload(A.downloads[0]);
    if (change === 'offline') f.store.update(s => { s.offline = true; });
    if (change === 'new-session') A.recordOfflinePosition(f.route.item, 31000, false, true);
    pending.resume();
    await f.p.controller.reports;
    await f.local.transfer(async () => {});
    await h.settle();
    assert.deepEqual(f.events().slice(before), []);
    assert.equal(f.store.snapshot().syncBlocked, blocked);
    const checkpoint = f.store.snapshot().positions[0];
    assert.equal(checkpoint.reportedProgress, undefined);
    if (event === 'Stopped' && change !== 'new-session') {
      assert.equal(checkpoint.liveDownload, undefined);
      assert.equal(checkpoint.ticks, 250000000);
    }
    if (event === 'Start' && change === 'offline') {
      f.store.update(s => { s.offline = false; });
      await f.tick(36);
      assert.deepEqual(f.events(), ['Start', 'Progress']);
    }
  });
}
for (const stage of ['queued', 'removed', 'replay', 'between-edits', 'wire']) {
  test('a newer online checkpoint holds a downloaded stop at ' + stage, async () => {
    const direct = stage === 'queued' || stage === 'removed';
    const f = await open({manual: !direct});
    await f.tick(39);
    const before = f.calls.length;
    const wait = gate(), held = f.local.transfer(() => wait.promise);
    await fixture.leave(f.p); page = undefined;
    if (stage === 'removed') await A.removeDownload(A.downloads[0]);
    f.store.update(s => { s.offline = false; });
    const start = () => A.recordOnlineProgress(f.client, f.route.item, 62000);
    let revision;
    if (stage === 'between-edits') f.client.played = async () => { revision = start(); };
    else if (stage !== 'wire') revision = start();
    if (stage === 'wire') delete f.client.played; // Exercise real version discovery and admission for the first edit.
    const pending = stage === 'wire' ? discovery(f) : undefined;
    wait.resolve(); await held;
    const replay = f.flush();
    if (pending) { await pending.entered; revision = start(); pending.resume(); }
    await replay; await h.settle();
    assert.deepEqual(f.events().slice(before), []);
    const saved = f.store.snapshot();
    assert.equal(saved.onlineProgress[0].revision, revision);
    assert.equal(saved.positions[0].ticks, 390000000);
    assert.equal(saved.positions[0].liveDownload, undefined);
    assert.equal(PendingWork.countItems(saved), 1);
    assert.equal(PendingWork.replayReady(saved), false);
    assert.equal(fixture.ticks()[0], 620000000);
    await A.reportPlaybackStop(f.client, f.route.item, 69000, 120000, async () => {}, revision);
    await f.flush();
    assert.equal(fixture.ticks()[0], 690000000);
    assert.equal(f.store.snapshot().positions.length, 0);
    assert.deepEqual(f.events().slice(before), []);
  });
}
test('a live online item holds its whole stop group while unrelated work remains eligible', async () => {
  const f = await open({manual: true}); await f.tick(30);
  await fixture.leave(f.p); page = undefined;
  A.recordOnlineProgress(f.client, f.route.item, 51000);
  f.store.update(s => {
    s.offline = false;
    s.pending.push({ id:'movie', field:'favorite', value:true, revision:22, item:f.route.item });
    s.pending.push({ id:'other', field:'favorite', value:true, revision:23, item:{ ...f.route.item, Id:'other' } });
  });
  assert.equal(PendingWork.replayReady(f.store.snapshot()), true);
  await f.flush();
  assert.deepEqual(f.calls, [{event:'favorite', id:'other', value:true}]);
  assert.equal(PendingWork.replayReady(f.store.snapshot()), false);
  assert.equal(f.store.snapshot().pending.length, 2);
  A.useClient(f.client);
  assert.equal(PendingWork.replayReady(A.experience.snapshot()), true);
  await A.local.transfer(() => PendingSync.flush(f.client, A.experience, async () => true));
  assert.deepEqual(f.events(), ['favorite', 'played', 'favorite', 'Stopped']);
  assert.equal(f.calls.at(-1).body.PositionTicks, 510000000);
});
test('a standalone favorite can sync during online playback, unlike played changes for a UUID alias', async () => {
  const f = await open();
  const raw = 'f2bc868f-ec3d-49fa-9c12-212fd6559749', alias = raw.replaceAll('-', '').toUpperCase();
  A.recordOnlineProgress(f.client, { ...f.route.item, Id:raw }, 52000);
  f.store.update(s => { s.pending = [{id:alias, field:'favorite', value:true, revision:21}]; });
  assert.equal(PendingWork.replayReady(f.store.snapshot()), true);
  await f.flush();
  assert.deepEqual(f.calls, [{event:'favorite', id:alias, value:true}]);
  f.store.update(s => { s.pending = [{id:alias, field:'played', value:false, revision:22}]; });
  assert.equal(PendingWork.replayReady(f.store.snapshot()), false);
  await f.flush();
  assert.equal(f.calls.length, 1);
  assert.equal(f.store.snapshot().pending[0].revision, 22);
});
test('online progress arriving while a replay request is in flight keeps the group for the new stop', async () => {
  const wait = gate(), entered = gate();
  const f = await open({manual:true, response: async event => {
    if (event === 'Stopped') { entered.resolve(); await wait.promise; }
    return 204;
  }});
  await f.tick(35);
  await fixture.leave(f.p); page = undefined;
  f.store.update(s => { s.offline = false; });
  const sending = f.flush();
  await entered.promise;
  const revision = A.recordOnlineProgress(f.client, f.route.item, 78000);
  wait.resolve(); await sending;
  assert.equal(f.store.snapshot().onlineProgress[0].revision, revision);
  assert.equal(f.store.snapshot().positions[0].ticks, 350000000);
  assert.equal(fixture.ticks()[0], 780000000);
  await f.flush();
  assert.deepEqual(f.events(), ['played', 'Stopped']);
});
async function secondDownload(f, remove = false, same = false) {
  const old = A.downloads[0];
  if (remove) await A.removeDownload(old);
  if (!same) {
    const fileId = 'b'.repeat(32), path = old.path.replace(old.fileId, fileId);
    require('node:fs').writeFileSync(path, 'replacement file');
    A.downloads.push({ ...old, fileId, path, mediaSourceId: remove ? old.mediaSourceId : 'other-version' });
    f.local.saveDownloads(A.downloads);
  }
  const route = A.downloadPlayback(A.downloads.at(-1));
  const second = await fixture.start(route);
  second.p.autoNext = false;
  return second;
}
for (const mode of ['replaced', 'sibling', 'same-file', 'equal-ticks', 'first-sample']) {
  test('late callbacks cannot replace newer playback after ' + mode, async () => {
    const f = await open({manual: true});
    if (mode !== 'first-sample') await f.tick(33);
    const second = await secondDownload(f, mode === 'replaced', mode === 'same-file');
    try {
      const seconds = mode === 'equal-ticks' ? 33 : 47;
      now += 5000;
      second.n.emit('timeUpdate', seconds * 1000);
      const saved = fixture.cold().pending.positions[0];
      assert.equal(saved.ticks, seconds * 10000000);
      assert.equal(saved.liveDownload, true);
      const edits = fixture.cold().pending.pending;
      assert.equal(f.n.state, 'released');
      await f.tick(83);
      f.n.change('paused');
      await f.exit();
      assert.deepEqual(fixture.ticks(), Array(3).fill(seconds * 10000000));
      assert.deepEqual(fixture.cold().pending.positions, [saved]);
      assert.deepEqual(fixture.cold().pending.pending, edits);
    } finally { await fixture.leave(second.p); }
  });
}
test('old file retains the actual stop if deletion is the only change', async () => {
  const f = await open({manual: true});
  await f.tick(35);
  await A.removeDownload(A.downloads[0]);
  await f.tick(41);
  await f.exit();
  assert.deepEqual(fixture.ticks(), [410000000, 410000000, undefined]);
  assert.equal(fixture.cold().pending.positions[0].liveDownload, undefined);
  assert.equal(PendingWork.replayReady(f.store.snapshot()), true);
  assert.deepEqual(f.events(), []);
});
for (const code of [408, 503, 400, 403]) test('file stop publishes retry policy with its durable pair after HTTP ' + code, async () => {
  const f = await open({response: event => event === 'Stopped' ? code : 204});
  await f.tick(111);
  await fixture.leave(f.p); page = undefined; await h.settle();
  const saved = fixture.cold().pending, retry = code === 408 || code === 503;
  assert.deepEqual(f.events(), ['Start', 'Progress', 'Stopped']);
  assert.equal(f.calls[2].body.PositionTicks, 1110000000);
  assert.equal(saved.positions[0].ticks, 0); assert.equal(saved.positions[0].liveDownload, undefined);
  assert.equal(saved.pending[0].value, true);
  assert.equal(saved.syncBlocked === true, !retry);
  assert.equal(saved.syncNextAt ?? 0, retry ? now + 30000 : 0);
});

for (const replacement of ['file', 'online', 'offline edit']) test('obsolete failed stop cannot delay new ' + replacement, async () => {
  const hold = gate(), entered = gate();
  const f = await open({response: async event => {
    if (event !== 'Stopped') return 204;
    entered.resolve(); await hold.promise; return 503;
  }});
  await f.tick(111); await fixture.leave(f.p); page = undefined; await entered.promise;
  if (replacement === 'file') A.recordOfflinePosition(f.route.item, 26000, false, true);
  if (replacement === 'online') A.recordOnlineProgress(f.client, f.route.item, 26000);
  if (replacement === 'offline edit') await A.edit(f.route.item, false, false, true);
  hold.resolve(); await f.local.transfer(async () => {}); await h.settle();
  const state = fixture.cold().pending;
  assert.equal(state.syncNextAt ?? 0, 0); assert.ok(!state.syncBlocked);
  if (replacement === 'file') assert.equal(state.positions[0].liveDownload, true);
  if (replacement === 'online') assert.equal(state.onlineProgress[0].ticks, 260000000);
  if (replacement === 'offline edit') assert.equal(state.pending[0].value, false);
});

for (const code of [204, 503]) test('file exit preserves an unrelated account retry deadline after ' + code, async () => {
  const f = await open({response: event => event === 'Stopped' ? code : 204});
  await f.tick(36);
  f.store.update(s => {
    s.pending.push({id: 'other', field: 'favorite', value: true, revision: 1, item: {Id: 'other', Name: 'Other', Type: 'Movie'}});
    s.syncAttempts = 3; s.syncNextAt = now + 120000;
  });
  await fixture.leave(f.p); page = undefined; await h.settle();
  const state = fixture.cold().pending;
  assert.equal(state.pending[0].id, 'other');
  assert.equal(state.syncAttempts, 3); assert.equal(state.syncNextAt, now + 120000);
});


test('a failed local stop acknowledgement retains replay without a transport refusal', async () => {
  const f = await open();
  await f.tick(36);
  const ack = f.store.acknowledgePlayback;
  f.store.acknowledgePlayback = () => { throw Error('sync_cache_write_failed'); };
  try { await fixture.leave(f.p); page = undefined; await h.settle(); }
  finally { f.store.acknowledgePlayback = ack; }
  assert.deepEqual(f.events(), ['Start', 'Progress', 'Stopped']);
  const state = fixture.cold().pending;
  assert.equal(state.positions[0].ticks, 360000000);
  assert.equal(state.positions[0].liveDownload, undefined);
  assert.ok(!state.syncBlocked); assert.equal(state.syncNextAt ?? 0, 0);
  await f.flush();
  assert.deepEqual(f.events().slice(3), ['played', 'Stopped']);
});

test('a new file stop does not replenish exhausted automatic retries for another movie', async () => {
  const f = await open({response: event => event === 'Stopped' ? 503 : 204});
  await f.tick(36);
  f.store.update(s => {
    s.pending.push({id: 'other', field: 'favorite', value: true, revision: 1});
    s.syncAttempts = 5; s.syncNextAt = now - 1;
  });
  await fixture.leave(f.p); page = undefined; await h.settle();
  const state = fixture.cold().pending;
  assert.equal(state.syncAttempts, 5);
  assert.equal(state.pending.length, 2); assert.equal(state.positions.length, 1);
});


let finished = 0;
process.on('beforeExit', () => { if (finished !== tests.length) process.exitCode = 1; });
(async () => {
  for (const {name, action} of tests) {
    now = clock(); Date.now = () => now; gates = [];
    NetworkPolicy.networkAvailable = () => true;
    try {
      await action(); finished++; console.log('PASS ' + name);
    } finally {
      gates.forEach(g => g.resolve()); AppLock.locked = false;
      if (page) { await fixture.leave(page); await page.controller.reports; page = undefined; }
      Date.now = clock; NetworkPolicy.networkAvailable = available; http.createHttp = createHttp;
    }
  }
  console.log(tests.length + ' downloaded playback reports passed. Local file and HTTP fixtures only.');
})().catch(e => { console.error(e); process.exitCode = 1; });
