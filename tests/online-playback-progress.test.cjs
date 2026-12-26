// Real controller, service and per-account files. Player callbacks, time and transport are fixtures.
const assert = require('node:assert/strict'), fs = require('node:fs'), path = require('node:path');
const fixture = require('./offline-progress.test.cjs'), {h} = fixture, A = h.AppService;
const {JellyfinClient} = h.load('service/JellyfinClient.ets');
const {LocalStore} = h.load('service/LocalStore.ets');
const {PendingSync} = h.load('service/PendingSync.ets');
const io = h.platform.get('@ohos.file.fs'), rename = io.renameSync, clock = Date.now;
const http = h.platform.get('@ohos.net.http'), createHttp = http.createHttp;
const tests = [], test = (name, action) => tests.push({name, action});
const date = '2021-01-02T03:04:05.000Z';
let now, players, gates;
function setup() {
  const {client, route} = fixture.setup(0);
  A.experience.update(s => { s.offline = false; s.pending = []; s.positions = []; });
  const item = {...route.item, UserData: {PlaybackPositionTicks: 0, Played: false, IsFavorite: true, LastPlayedDate: date}};
  const local = A.local, store = A.experience, reports = [];
  A.snapshot.syncedAt = 1;
  A.snapshot.items = [item, {Id: 'other', Name: 'Other', Type: 'Movie'}];
  local.saveSnapshot(A.snapshot);
  A.downloads[0].item = item;
  local.saveDownloads(A.downloads);
  local.saveHome([{id: 'home', kind: 'recent', name: 'Home', libraryId: 'movies', items: [item]}]);
  const play = {...route, item, offline: false, filePath: '', url: 'fixture-stream', playSessionId: 'live-session'};
  client.report = async (event, id, source, session, seconds, paused) => {
    reports.push({event, id, session, seconds, paused});
  };
  return {client, local, store, item, play, reports,
    async start() {
      const result = await fixture.start(play);
      result.p.autoNext = false; players.push(result.p);
      return result;
    }};
}
function checkpoint(seconds) {
  const ticks = seconds * 10000000;
  assert.deepEqual(fixture.ticks(), [ticks, undefined, ticks]);
  for (const item of [A.snapshot.items[0], A.downloads[0].item, A.local.home()[0].items[0]]) {
    assert.deepEqual(item.UserData, {PlaybackPositionTicks: ticks, Played: false, IsFavorite: true, LastPlayedDate: date});
  }
  assert.equal(fixture.cold().library.items[1].UserData, undefined);
}
function hold() { const gate = h.deferred(); gates.push(gate); return gate; }
function file(local, name) { return fs.readFileSync(path.join(local.directory, name + '.json'), 'utf8'); }
test('actual progress request observes the saved position and pause flag before any stop', async () => {
  const f = setup(), calls = [];
  delete f.client.report;
  http.createHttp = () => ({destroy() {}, async request(address, options) {
    if (new URL(address).pathname.endsWith('/Sessions/Playing/Progress')) {
      calls.push({body: JSON.parse(options.extraData), disk: fixture.ticks()});
    }
    return {responseCode: 204, result: ''};
  }});
  const {p, n} = await f.start();
  n.emit('timeUpdate', 30000); await p.controller.reports; checkpoint(30);
  now += 4999; n.emit('timeUpdate', 34000); await p.controller.reports; checkpoint(30);
  now += 1; n.emit('timeUpdate', 35000); await p.controller.reports; checkpoint(35);
  now += 2; n.emit('timeUpdate', 36000); n.change('paused'); await p.controller.reports; checkpoint(36);
  assert.deepEqual(calls.map(({body, disk}) => [body.ItemId, body.PlaySessionId, body.PositionTicks, body.IsPaused, disk]),
    [[30, false], [35, false], [36, true]].map(([s, paused]) =>
      [f.item.Id, f.play.playSessionId, s * 1e7, paused, [s * 1e7, undefined, s * 1e7]]));
  assert.equal(f.item.UserData.PlaybackPositionTicks, 0);
});
test('stalled HTTP coalesces reports but never delays or rolls back local playback', async () => {
  const f = setup(), gate = hold(), calls = [];
  f.client.report = async (event, id, source, session, s) => {
    if (event === 'Progress') { calls.push(s); if (calls.length === 1) { await gate.promise; throw Error('late failure'); } }
  };
  const {p, n} = await f.start();
  n.emit('timeUpdate', 30000); await h.settle(); checkpoint(30);
  for (const s of [35, 40, 45]) { now += 5000; n.emit('timeUpdate', s * 1000); checkpoint(s); }
  assert.deepEqual(calls, [30]); gate.resolve(); await p.controller.reports;
  assert.deepEqual(calls, [30, 45]); checkpoint(45); assert.equal(p.reportMessage, '');
});
test('failed progress survives cold reads without publishing a synthetic stop or visited date', async () => {
  const f = setup(), stops = [];
  f.client.offlinePosition = async (...args) => stops.push(args);
  f.client.report = async event => { if (event === 'Progress') throw Error('fixture transport'); };
  const {p, n} = await f.start();
  n.emit('timeUpdate', 2000); await p.controller.reports;
  assert.ok(p.reportMessage); checkpoint(2);
  await f.local.transfer(() => PendingSync.flush(f.client, f.store, async () => true));
  assert.deepEqual(stops, []); checkpoint(2);
  A.useClient(f.client); checkpoint(2);
  assert.equal(A.experience.snapshot().onlineProgress, undefined);
  for (const name of ['library', 'downloads', 'home']) assert.ok(file(f.local, name).includes('"PlaybackPositionTicks":20000000'));
});
test('only confirmed native seek positions replace a checkpoint, including a deliberate seek to zero', async () => {
  const f = setup(), {n, p} = await f.start();
  n.emit('timeUpdate', 30000); await p.controller.reports;
  n.seek = () => {}; p.controller.seek(0); now += 5100;
  for (const t of [NaN, Infinity, -1, 45000]) n.emit('timeUpdate', t);
  await p.controller.reports; checkpoint(30);
  assert.deepEqual(f.reports.filter(r => r.event === 'Progress').map(r => r.seconds), [30]);
  n.emit('seekDone', 0); n.change('paused'); await p.controller.reports; checkpoint(0);
});
test('compact writes skip repeated pause and resume and leave the catalog and transfer schedule untouched', async () => {
  const f = setup(), {p, n} = await f.start(), writes = [];
  f.store.update(s => { s.syncAttempts = 1; s.syncBlocked = true; s.syncNextAt = 0;
    s.pending = [{id: f.item.Id, field: 'favorite', value: false, revision: 91, item: f.item}]; });
  const before = f.store.snapshot();
  io.renameSync = (from, to) => { writes.push(path.basename(to)); return rename(from, to); };
  n.emit('timeUpdate', 30000); await p.controller.reports;
  assert.equal(await p.controller.pausePlayback(), true); await p.controller.reports;
  assert.equal(await p.controller.play(), true); await p.controller.reports;
  io.renameSync = rename;
  assert.deepEqual(writes, ['experience.json']);
  const after = f.store.snapshot(), live = after.onlineProgress; delete after.onlineProgress;
  assert.deepEqual(after, before);
  assert.deepEqual(Object.keys(live[0]).sort(), ['id', 'revision', 'ticks']);
  assert.equal(live.length, 1); assert.equal(live[0].ticks, 300000000);
  assert.deepEqual(f.reports.filter(r => r.event === 'Progress').map(r => r.paused), [false, true, false]);
});
test('atomic write failure leaves the prior checkpoint, still transmits and retries identical ticks', async () => {
  const f = setup(), {p, n} = await f.start();
  n.emit('timeUpdate', 30000); await p.controller.reports;
  io.renameSync = (from, to) => { if (path.basename(to) === 'experience.json') throw Error('fixture storage'); return rename(from, to); };
  now += 5000; n.emit('timeUpdate', 35000); await p.controller.reports;
  io.renameSync = rename;
  assert.ok(p.reportMessage); checkpoint(30); assert.equal(f.reports.at(-1).seconds, 35);
  now += 5000; n.emit('timeUpdate', 35000); await p.controller.reports;
  checkpoint(35); assert.equal(p.reportMessage, '');
});
test('interrupted recovery retains the position until every matching file has been repaired', () => {
  const f = setup(); A.recordOnlineProgress(f.client, f.item, 68000);
  io.renameSync = (from, to) => { if (path.basename(to) === 'downloads.json') throw Error('fixture repair'); return rename(from, to); };
  assert.throws(() => f.local.recoverOnlineProgress(), /fixture repair/);
  io.renameSync = rename;
  checkpoint(68); assert.equal(f.store.snapshot().onlineProgress.length, 1);
  const cold = new LocalStore(A.context, f.client.session);
  cold.recoverOnlineProgress(); checkpoint(68); assert.equal(cold.experience().onlineProgress, undefined);
});
test('stop takes over the same media while another live position survives', async () => {
  const f = setup(), {n, p} = await f.start();
  n.emit('timeUpdate', 110000); await p.controller.reports; checkpoint(110);
  A.recordOnlineProgress(f.client, A.snapshot.items[1], 26000);
  n.change('completed'); await h.settle(); await p.controller.reports;
  const cold = fixture.cold();
  assert.deepEqual(fixture.ticks(), [0, undefined, 0]); assert.equal(cold.library.items[0].UserData.Played, true);
  assert.notEqual(cold.library.items[0].UserData.LastPlayedDate, date);
  assert.equal(cold.library.items[1].UserData.PlaybackPositionTicks, 260000000);
  assert.deepEqual(cold.pending.onlineProgress.map(row => row.id), ['other']);
  assert.equal(f.reports.filter(r => r.event === 'Stopped').length, 1);
});
test('old stopped request waiting on the transfer lock cannot settle a newer playback of the same media', async () => {
  const f = setup(), gate = hold();
  const busy = f.local.transfer(() => gate.promise);
  const revision = A.recordOnlineProgress(f.client, f.item, 30000);
  let sent = 0;
  const stopped = A.reportPlaybackStop(f.client, f.item, 30000, 120000, async () => { sent++; }, revision);
  A.recordOnlineProgress(f.client, f.item, 47000); gate.resolve(); await busy; await stopped;
  checkpoint(47); assert.equal(sent, 1); assert.equal(f.store.snapshot().onlineProgress.length, 1);
});
test('response to a previous stop cannot roll the in-memory download back', async () => {
  const f = setup(), gate = hold(), entered = hold();
  const stopped = A.reportPlaybackStop(f.client, f.item, 30000, 120000, async () => { entered.resolve(); await gate.promise; });
  await entered.promise;
  A.recordOnlineProgress(f.client, f.item, 47000);
  gate.resolve(); await stopped;
  assert.deepEqual(fixture.ticks(), [470000000, undefined, 470000000]);
  assert.equal(A.snapshot.items[0].UserData.PlaybackPositionTicks, 470000000);
  assert.equal(A.downloads[0].item.UserData.PlaybackPositionTicks, 470000000);
});
test('cold recovery refreshes an already pending position without adding another stop or clearing its history', () => {
  const f = setup();
  A.recordOfflineStop(f.item, 22000, 120000);
  f.store.update(s => { s.syncBlocked = true; });
  const before = f.store.snapshot();
  A.recordOnlineProgress(f.client, f.item, 65000);
  assert.deepEqual(f.store.snapshot().positions, before.positions);
  A.useClient(f.client);
  const after = A.experience.snapshot();
  assert.deepEqual(fixture.ticks(), [650000000, 650000000, 650000000]);
  assert.equal(A.snapshot.items[0].UserData.PlaybackPositionTicks, 650000000);
  assert.equal(A.downloads[0].item.UserData.PlaybackPositionTicks, 650000000);
  assert.equal(after.positions.length, 1); assert.equal(after.onlineProgress, undefined);
  assert.equal(after.positions[0].item.UserData.PlaybackPositionTicks, 650000000);
  assert.equal(after.positions[0].viewedAt, before.positions[0].viewedAt);
  assert.deepEqual(after.pending, before.pending); assert.equal(after.syncBlocked, true);
});
test('late native callback after account replacement cannot write to either account', async () => {
  const f = setup(), {p, n} = await f.start();
  n.emit('timeUpdate', 30000); await p.controller.reports; checkpoint(30);
  const next = new JellyfinClient({...f.client.session, userId: 'other-user'}, '10.10.0');
  A.useClient(next); const original = file(f.local, 'experience');
  now += 5000; n.emit('timeUpdate', 45000); await p.controller.reports;
  assert.equal(file(f.local, 'experience'), original);
  assert.equal(A.experience.snapshot().onlineProgress, undefined);
  assert.deepEqual(fixture.ticks(), [undefined, undefined, undefined]);
});
test('UUID aliases share one checkpoint, deletion removes it, and absent media never seed the catalog', () => {
  const f = setup(), id = '10000000000040008000000000000001', dashed = '10000000-0000-4000-8000-000000000001';
  const item = {...f.item, Id: id}; A.snapshot.items = [item]; f.local.saveSnapshot(A.snapshot);
  A.recordOnlineProgress(f.client, item, 26000);
  A.recordOnlineProgress(f.client, {...item, Id: dashed}, 31000);
  assert.equal(f.store.snapshot().onlineProgress.length, 1);
  assert.equal(A.snapshot.items[0].UserData.PlaybackPositionTicks, 310000000);
  assert.equal(f.local.snapshot().items[0].UserData.PlaybackPositionTicks, 310000000);
  f.local.removeSnapshotItem(dashed); assert.equal(f.store.snapshot().onlineProgress, undefined);
  A.recordOnlineProgress(f.client, item, 32000); f.local.recoverOnlineProgress();
  assert.deepEqual(f.local.snapshot().items, []);
});
test('invalid live metadata cannot quarantine independent edits or turn nonfinite observations into zero', () => {
  const f = setup();
  f.store.update(s => { s.pending = [{id: 'movie', field: 'favorite', value: true, revision: 43}];
    s.onlineProgress = [null, {id: 'movie', ticks: -1, revision: 7}, {id: 'movie', ticks: 99, revision: 'wrong'}]; });
  for (const value of [NaN, -1, Infinity]) assert.equal(A.recordOnlineProgress(f.client, f.item, value), undefined);
  assert.throws(() => A.recordOnlineProgress(f.client, f.item, Number.MAX_SAFE_INTEGER), /api_numeric_range/);
  checkpoint(0); assert.equal(f.store.snapshot().pending[0].revision, 43); assert.equal(f.local.recovered, false);
  A.recordOnlineProgress(f.client, f.item, 28000); checkpoint(28);
  assert.equal(f.store.snapshot().onlineProgress.length, 1); assert.equal(f.store.snapshot().pending[0].revision, 43);
});
if (require.main === module) (async () => {
  for (const {name, action} of tests) {
    now = clock(); Date.now = () => now; players = []; gates = [];
    try { await action(); console.log('PASS ' + name); }
    finally {
      io.renameSync = rename; Date.now = clock;
      for (const gate of gates) gate.resolve();
      for (const p of players) { await fixture.leave(p); await p.controller.reports; }
      http.createHttp = createHttp; await h.settle();
    }
  }
  console.log(tests.length + ' online playback progress checks passed. Native playback and the service are fixtures.');
})().catch(error => { console.error(error); process.exitCode = 1; });
