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
function reopen(f) {
  const client = new JellyfinClient({...f.client.session}, '10.10.0');
  A.useClient(client);
  return client;
}
function progressHttp(f, code) {
  const calls = [];
  delete f.client.report;
  http.createHttp = () => ({destroy() {}, async request(address, options) {
    const path = new URL(address).pathname;
    calls.push({path, body: options.extraData ? JSON.parse(options.extraData) : {}});
    return {responseCode: path.endsWith('/Progress') ? code : 204, result: ''};
  }});
  return calls;
}
for (const entry of ['movie', 'episode', 'version']) {
  for (const [ms, ticks, played] of [[3000, 0, false], [60000, 600000000, false], [115000, 0, true]]) {
    test('confirmed stop during source lookup for ' + entry + ' at ' + ms, async () => {
      const f = setup(), gate = hold();
      const item = {...f.item, Id: '00000000-0000-0000-0000-0000000000AB', MediaSources: [{Id: 'remote'}],
        UserData: {PlaybackPositionTicks: 350000000, Played: false}};
      if (entry === 'episode') Object.assign(item, {Type: 'Episode', SeriesId: 'series', SeasonId: 'season'});
      const alias = {...item, Id: item.Id.replaceAll('-', '').toLowerCase()};
      f.client.playbackInfo = () => gate.promise;
      f.client.stream = () => 'fixture-stream';
      const prepare = () => entry === 'version' ? A.movieVersionPlayback(item, {sourceId: 'remote'}, false) :
        A.detailPlayback(item, 'remote');
      const first = prepare();
      await A.reportPlaybackStop(f.client, alias, ms, 120000, async () => {});
      const state = f.store.snapshot();
      assert.deepEqual(state.positions, []); assert.deepEqual(state.pending, []);
      const later = prepare();
      gate.resolve({MediaSources: item.MediaSources});
      const route = await first;
      assert.equal(route.item.UserData.PlaybackPositionTicks, ticks);
      assert.equal(route.item.UserData.Played, played);
      assert.equal(route.item.Id, item.Id); assert.equal(route.mediaSourceId, 'remote');
      assert.equal((await later).item.UserData.PlaybackPositionTicks, 350000000);
      assert.equal(item.UserData.PlaybackPositionTicks, 350000000);
      assert.deepEqual(f.store.snapshot(), state);
      assert.equal(f.store.playbackReads.size, 0);
      const {p, n} = await fixture.start(route); players.push(p);
      assert.deepEqual(n.calls.filter(c => c[0] === 'seek').map(c => c[1]), ticks ? [60000] : []);
    });
  }
}

for (const action of ['restart', 'live', 'new stop', 'cancel', 'failure', 'logout']) {
  test('source confirmation yields to ' + action, async () => {
    const f = setup(), gate = hold(), visit = {current: () => true};
    f.client.playbackInfo = async () => {
      await gate.promise;
      if (action === 'failure') throw Error('network_failed');
      return {MediaSources: [{Id:'remote'}]};
    };
    f.client.stream = () => 'fixture-stream';
    const loading = A.detailPlayback(f.item, 'remote', false, action === 'restart', '', visit);
    await A.reportPlaybackStop(f.client, f.item, 59000, 120000, async () => {});
    if (action === 'live') A.recordOnlineProgress(f.client, f.item, 27000);
    if (action === 'new stop') await A.reportPlaybackStop(f.client, f.item, 27000, 120000, async () => {});
    if (action === 'cancel') { visit.cancel(); assert.equal(f.store.playbackReads.size, 0); }
    if (action === 'logout') A.useClient(new JellyfinClient({...f.client.session, userId: 'other'}, '10.10.0'));
    gate.resolve();
    const error = {failure:'network_failed', cancel:'playback_cancelled', logout:'login_required'}[action];
    if (error) await assert.rejects(loading, {message: error});
    else assert.equal((await loading).item.UserData.PlaybackPositionTicks, action === 'restart' ? 0 : 270000000);
    assert.equal(f.store.playbackReads.size, 0);
  });
}

function queueEpisode(n) {
  return {Id:'e'+n, Type:'Episode', Name:'Episode '+n, SeriesId:'series', SeasonId:'season',
    ParentIndexNumber:1, IndexNumber:n, RunTimeTicks:1200000000, UserData:{PlaybackPositionTicks:350000000}};
}
for (const entry of ['next', 'previous', 'season', 'series']) {
  test(entry + ' honors a confirmed stop during episode paging', async () => {
    const f = setup(), gate = hold(), entered = hold();
    const target = queueEpisode(2), source = {...f.play, item:queueEpisode(entry === 'next' ? 1 : 3)};
    f.client.nextUp = async () => [target];
    f.client.episodePage = () => { entered.resolve(); return gate.promise; };
    f.client.playbackInfo = async () => ({MediaSources:[{Id:'remote'}]});
    f.client.stream = () => 'fixture-stream';
    const preparing = entry === 'next' ? A.nextPlayback(source) : entry === 'previous' ? A.previousPlayback(source) :
      A.detailPlayback(entry === 'series' ? {Id:'series', Type:'Series'} : {Id:'season', Type:'Season', SeriesId:'series'});
    await entered.promise;
    await A.reportPlaybackStop(f.client, target, 62000, 120000, async () => {});
    const items = ['next', 'previous'].includes(entry) ? [queueEpisode(1), target, queueEpisode(3)] : [target];
    gate.resolve({Items:items, TotalRecordCount:items.length});
    const route = await preparing;
    assert.equal(route.item.Id, target.Id);
    assert.equal(route.item.UserData.PlaybackPositionTicks, 620000000);
    assert.equal(target.UserData.PlaybackPositionTicks, 350000000);
    assert.equal(f.store.playbackReads.size, 0);
  });
}

for (const point of ['nextup', 'queue', 'source', 'replay']) {
  test('completed Next Up is not reopened during ' + point, async () => {
    const f = setup(), gate = hold(), entered = hold(), sources = [];
    const target = queueEpisode(2), other = queueEpisode(3);
    async function wait(stage) { if (stage === point || (stage === 'source' && point === 'replay')) { entered.resolve(); await gate.promise; } }
    f.client.nextUp = async () => { await wait('nextup'); return [target, other]; };
    f.client.episodePage = async () => { await wait('queue'); return {Items:[target, other], TotalRecordCount:2}; };
    f.client.playbackInfo = async id => { sources.push(id); await wait('source'); return {MediaSources:[{Id:'remote'}]}; };
    f.client.stream = () => 'fixture-stream';
    const preparing = A.detailPlayback({Id:'series', Type:'Series'});
    await entered.promise;
    await A.reportPlaybackStop(f.client, target, 115000, 120000, async () => {});
    if (point === 'replay') A.recordOnlineProgress(f.client, target, 27000);
    gate.resolve();
    if (point === 'nextup') assert.equal((await preparing).item.Id, other.Id);
    else if (point === 'replay') assert.equal((await preparing).item.UserData.PlaybackPositionTicks, 270000000);
    else await assert.rejects(preparing, /no_playable_episode/);
    assert.deepEqual(sources, point === 'nextup' ? ['e3'] : point === 'queue' ? [] : ['e2']);
    assert.equal(f.store.playbackReads.size, 0);
  });
}

for (const entry of ['movie', 'episode', 'version']) {
  test('initial seek uses the live position after slow source preparation for ' + entry, async () => {
    const f = setup(), gate = hold(), calls = [];
    const item = { ...f.item, UserData: { PlaybackPositionTicks: 40000000 }, MediaSources: [{Id: 'remote'}] };
    if (entry === 'episode') Object.assign(item, {Type: 'Episode', Id: 'episode', SeriesId: 'series', SeasonId: 'season'});
    f.client.playbackInfo = id => { calls.push(id); return gate.promise; };
    f.client.stream = () => 'fixture-stream';
    const preparing = entry === 'version' ? A.movieVersionPlayback(item, { sourceId: 'remote' }, false) :
      A.detailPlayback(item, 'remote');
    assert.deepEqual(calls, [item.Id]);
    A.recordOnlineProgress(f.client, item, 23000);
    gate.resolve({ MediaSources: item.MediaSources, PlaySessionId: 'current-session' });
    const route = await preparing;
    assert.equal(route.mediaSourceId, 'remote'); assert.equal(route.offline, false);
    assert.equal(route.item.UserData.PlaybackPositionTicks, 230000000);
    assert.equal(item.UserData.PlaybackPositionTicks, 40000000);
    const {p, n} = await fixture.start(route); players.push(p);
    assert.deepEqual(n.calls.filter(c => c[0] === 'seek').map(c => c[1]), [23000]);
  });
}

test('direct downloads and selected local versions use queued state without consuming it', async () => {
  const f = setup(), copy = A.downloads[0];
  f.store.update(s => { s.positions = [{ id: f.item.Id, item: f.item, revision: 10, ticks: 290000000 }]; });
  const version = { sourceId: copy.mediaSourceId, download: copy, downloadPath: copy.path };
  const original = JSON.stringify(f.store.snapshot());
  for (const route of [A.downloadPlayback(copy), await A.detailPlayback(f.item), await A.movieVersionPlayback(f.item, version, false)]) {
    assert.equal(route.item.UserData.PlaybackPositionTicks, 290000000); assert.equal(route.offline, true);
    assert.equal(route.filePath, copy.path); assert.equal(route.mediaSourceId, copy.mediaSourceId);
  }
  const restart = await A.movieVersionPlayback(f.item, version, true);
  assert.equal(restart.item.UserData.PlaybackPositionTicks, 0);
  assert.equal(JSON.stringify(f.store.snapshot()), original);
  assert.equal(f.item.UserData.PlaybackPositionTicks, 0);
  assert.equal(copy.item.UserData.PlaybackPositionTicks, 0);
});

for (const restart of [true, false]) test('a zero position remains authoritative after selection, restart=' + restart, async () => {
  const f = setup(), target = { ...f.item, UserData: { PlaybackPositionTicks: 700000000 } };
  A.recordOnlineProgress(f.client, target, restart ? 43000 : 0);
  const route = await A.detailPlayback(target, '', false, restart);
  assert.equal(route.item.UserData.PlaybackPositionTicks, 0);
  assert.equal(target.UserData.PlaybackPositionTicks, 700000000);
  assert.equal(f.store.snapshot().onlineProgress[0].ticks, restart ? 430000000 : 0);
});

test('a server version prepared by a retired client cannot read the new account position', async () => {
  const f = setup(), original = A.playback, gate = hold();
  try {
    A.playback = () => gate.promise;
    const prepared = A.movieVersionPlayback(f.item, {sourceId: 'source'}, false);
    const other = new JellyfinClient({...f.client.session, userId: 'other-progress'}, '10.10.0');
    A.useClient(other); A.recordOnlineProgress(other, f.item, 41000);
    gate.resolve({item: f.item, mediaSourceId: 'source'});
    await assert.rejects(prepared, /login_required/);
    assert.equal(A.experience.snapshot().onlineProgress[0].ticks, 410000000);
    assert.equal(f.item.UserData.PlaybackPositionTicks, 0);
  } finally { A.playback = original; }
});

for (const seconds of [23, 0, 95]) test('account feeds prefer live ' + seconds + 's over the earlier offline 70s', () => {
  const f = setup(), {cachedHome} = h.load('service/HomeFeed.ets');
  const {CachedRecommendations} = h.load('utils/CachedRecommendations.ts');
  A.recordOfflinePosition(f.item, 70000); A.recordOnlineProgress(f.client, f.item, seconds * 1000);
  const before = JSON.stringify(A.snapshot), state = f.store.snapshot(), journal = JSON.stringify(state);
  assert.equal(state.positions[0].ticks, 700000000); assert.equal(state.onlineProgress[0].ticks, seconds * 10000000);
  const resume = cachedHome(A.snapshot, state).find(section => section.kind === 'resume');
  if (seconds === 0) assert.equal(resume, undefined);
  else assert.equal(resume.items[0].UserData.PlaybackPositionTicks, seconds * 10000000);
  assert.equal(A.cachedFavorites(state)[0].UserData.PlaybackPositionTicks, seconds * 10000000);
  for (const discover of [false, true]) {
    const item = {...f.item, UserData: {...f.item.UserData, Played: !discover}};
    const feed = CachedRecommendations.select({...A.snapshot, items: [item]}, state, discover);
    assert.equal(feed.items[0].UserData.PlaybackPositionTicks, seconds * 10000000);
    assert.equal(item.UserData.PlaybackPositionTicks, 0);
  }
  assert.equal(JSON.stringify(A.snapshot), before); assert.equal(JSON.stringify(f.store.snapshot()), journal);
  assert.equal(f.reports.length, 0);
});

for (const offline of [false, true]) test('detail and playback routes keep the current seek, offline=' + offline, async () => {
  const f = setup(), {loadDetail} = h.load('service/DetailData.ets');
  A.recordOfflinePosition(f.item, 70000);
  const gate = hold();
  f.client.detail = () => gate.promise;
  f.store.update(s => { s.offline = offline; });
  const loading = offline ? undefined : loadDetail(f.client, f.item.Id);
  A.recordOnlineProgress(f.client, f.item, 23000);
  gate.resolve({...f.item, Name: 'Refreshed title'});
  const detail = await (loading ?? loadDetail(f.client, f.item.Id));
  assert.equal(detail.offline, offline); assert.equal(detail.item.Name, offline ? f.item.Name : 'Refreshed title');
  assert.equal(detail.item.UserData.PlaybackPositionTicks, 230000000);
  const local = await A.detailPlayback(detail.item, '', offline);
  assert.equal(local.offline, true); assert.equal(local.item.UserData.PlaybackPositionTicks, 230000000);
  if (!offline) {
    f.client.playbackInfo = async () => ({MediaSources: [{Id: 'online-source'}], PlaySessionId: 'new'});
    f.client.stream = () => 'fixture-stream';
    const stream = await A.detailPlayback(detail.item, 'online-source');
    assert.equal(stream.offline, false); assert.equal(stream.item.UserData.PlaybackPositionTicks, 230000000);
  }
  const restart = await A.detailPlayback(detail.item, '', offline, true);
  assert.equal(restart.item.UserData.PlaybackPositionTicks, 0);
  assert.equal(detail.item.UserData.PlaybackPositionTicks, 230000000);
  assert.equal(f.store.snapshot().positions[0].ticks, 700000000);
  assert.equal(f.store.snapshot().onlineProgress[0].ticks, 230000000); assert.equal(f.reports.length, 0);
});

for (const source of ['server', 'cache', 'offline']) for (const [ms, ticks, played] of [
  [11999, 0, false], [12000, 120000000, false], [109199, 1091990000, false], [109200, 0, true]
]) test('queued stop projects ' + ms + ' into ' + source + ' detail and restart choices', async () => {
  const f = setup(), gate = hold(), {loadDetail} = h.load('service/DetailData.ets');
  const {cachedHome, projectHomeItems} = h.load('service/HomeFeed.ets');
  const revision = A.recordOnlineProgress(f.client, f.item, 35000);
  const sends = [];
  const stop = A.reportPlaybackStop(f.client, f.item, ms, 120000, async () => { sends.push(ms); }, revision, gate.promise);
  f.client.detail = async () => {
    if (source === 'cache') throw Error('network_failed');
    return {...f.item, Name: 'Fresh'};
  };
  f.store.update(s => { s.offline = source === 'offline'; });
  const before = file(f.local, 'experience');
  try {
    const result = await loadDetail(f.client, f.item.Id);
    assert.equal(result.offline, source !== 'server');
    assert.equal(result.item.Name, result.offline ? f.item.Name : 'Fresh');
    assert.equal(result.item.UserData.PlaybackPositionTicks, ticks);
    assert.equal(result.item.UserData.Played, played);
    assert.equal(result.item.UserData.IsFavorite, true);
    const download = await A.detailPlayback(f.item, '', result.offline);
    assert.equal(download.item.UserData.PlaybackPositionTicks, ticks);
    assert.equal((await A.detailPlayback(f.item, '', result.offline, true)).item.UserData.PlaybackPositionTicks, 0);
    if (!result.offline) {
      f.client.playbackInfo = async () => ({MediaSources: [{Id: 'server'}]});
      f.client.stream = () => 'fixture-stream';
      const route = await A.detailPlayback(f.item, 'server');
      assert.equal(route.item.UserData.PlaybackPositionTicks, ticks);
      assert.equal(route.offline, false);
    }
    const state = f.store.snapshot('playback');
    const resume = cachedHome(A.snapshot, state).find(s => s.kind === 'resume');
    assert.equal(resume?.items[0].UserData.PlaybackPositionTicks ?? 0, ticks);
    assert.equal(projectHomeItems('resume', [f.item], state).length, ticks ? 1 : 0);
    assert.equal(file(f.local, 'experience'), before);
    assert.equal(f.store.snapshot().onlineProgress[0].ticks, 350000000);
    assert.deepEqual(f.store.snapshot().pending, []);
    assert.deepEqual(sends, []);
  } finally { gate.resolve(); await stop; }
  assert.deepEqual(sends, [ms]);
  assert.deepEqual(f.store.snapshot('playback'), f.store.snapshot());
});

test('transfer wait previews a completion without a progress sample or a synthetic stop in storage', async () => {
  const f = setup(), gate = hold(), busy = f.local.transfer(() => gate.promise);
  const original = file(f.local, 'experience');
  const stop = A.reportPlaybackStop(f.client, f.item, 120000, 120000, async () => {});
  await h.settle();
  try {
    assert.equal(A.downloadPlayback(A.downloads[0]).item.UserData.Played, true);
    assert.equal(file(f.local, 'experience'), original);
    assert.equal(f.store.snapshot().positions.length, 0);
  } finally { gate.resolve(); await busy; await stop; }
  assert.deepEqual(f.store.snapshot('playback'), f.store.snapshot());
});
for (const mode of ['online', 'offline', 'account', 'failed queue']) {
  test('a waiting completion yields to ' + mode, async () => {
    const f = setup(), gate = hold();
    const rev = A.recordOnlineProgress(f.client, f.item, 32000);
    const prior = gate.promise.then(() => { if (mode === 'failed queue') throw Error('prior failed'); });
    const stop = A.reportPlaybackStop(f.client, f.item, 119000, 120000, async () => {}, rev, prior);
    try {
      assert.equal(A.downloadPlayback(A.downloads[0]).item.UserData.Played, true);
      if (mode === 'online') A.recordOnlineProgress(f.client, f.item, 52000);
      if (mode === 'offline') A.recordOfflinePosition(f.item, 42000);
      if (mode === 'account') A.useClient(new JellyfinClient({...f.client.session, userId: 'replacement'}, '10.10.0'));
      if (mode !== 'failed queue') assert.deepEqual(f.store.snapshot('playback'), f.store.snapshot());
    } finally {
      if (mode === 'failed queue') {
        gate.resolve();
        await assert.rejects(stop, /prior failed/);
      } else { gate.resolve(); await stop; }
    }
    assert.deepEqual(f.store.snapshot('playback'), f.store.snapshot());
  });
}
test('newer stop survives retirement of the first queued UUID alias', async () => {
  const f = setup(), first = hold(), second = hold();
  const id = '12345678-9012-3456-7890-123456789012';
  const item = {...f.item, Id: id}, alias = {...item, Id: id.replaceAll('-', '')};
  const one = A.reportPlaybackStop(f.client, item, 31000, 120000, async () => {}, undefined, first.promise);
  const two = A.reportPlaybackStop(f.client, alias, 44000, 120000, async () => {}, undefined, second.promise);
  const {projectAccountItems} = h.load('utils/Experience.ts');
  const position = () => projectAccountItems([item], f.store.snapshot('playback'))[0].UserData.PlaybackPositionTicks;
  try {
    assert.equal(position(), 440000000);
    first.resolve(); await one;
    assert.equal(position(), 440000000);
  } finally { first.resolve(); second.resolve(); await Promise.all([one, two]); }
  assert.deepEqual(f.store.snapshot('playback'), f.store.snapshot());
});

const {loadDetail: delayedDetail} = h.load('service/DetailData.ets');
for (const [ms, ticks, played] of [[11999, 0, false], [12000, 120000000, false],
  [109199, 1091990000, false], [109200, 0, true]]) {
  test('a detail opened before the stop ACK keeps its result at ' + ms, async () => {
    const f = setup(), ack = hold(), sent = hold(), gate = hold();
    const stop = A.reportPlaybackStop(f.client, f.item, ms, 120000, async () => { sent.resolve(); await ack.promise; });
    await sent.promise;
    const raw = {...f.item, Name: 'Recent metadata', PlayAccess: 'None',
      UserData: {Played: false, PlaybackPositionTicks: 350000000, IsFavorite: false}};
    f.client.detail = () => gate.promise;
    const loading = delayedDetail(f.client, f.item.Id);
    ack.resolve(); await stop;
    assert.deepEqual(f.store.snapshot().positions, []); assert.deepEqual(f.store.snapshot().pending, []);
    const before = file(f.local, 'experience');
    const later = delayedDetail(f.client, f.item.Id);
    gate.resolve(raw);
    const result = (await loading).item;
    assert.equal(result.UserData.PlaybackPositionTicks, ticks);
    assert.equal(result.UserData.Played, played);
    assert.equal(result.UserData.IsFavorite, false);
    assert.equal(result.Name, raw.Name); assert.equal(result.PlayAccess, 'None');
    assert.equal(raw.UserData.PlaybackPositionTicks, 350000000);
    assert.deepEqual((await later).item, raw);
    assert.deepEqual(file(f.local, 'experience'), before);
  });
}

for (const newer of ['none', 'live', 'local', 'stop']) {
  test('detail reads keep the newest playback when a stop starts after the GET: ' + newer, async () => {
    const f = setup(), gate = hold();
    f.client.detail = () => gate.promise;
    const loading = delayedDetail(f.client, f.item.Id);
    await A.reportPlaybackStop(f.client, f.item, 31000, 120000, async () => {});
    if (newer === 'live') A.recordOnlineProgress(f.client, f.item, 42000);
    if (newer === 'local') A.recordOfflinePosition(f.item, 42000);
    if (newer === 'stop') await A.reportPlaybackStop(f.client, f.item, 42000, 120000, async () => {});
    gate.resolve(f.item);
    const item = (await loading).item;
    const ticks = newer === 'none' ? 310000000 : 420000000;
    assert.equal(item.UserData.PlaybackPositionTicks, ticks);
    assert.equal((await A.detailPlayback(item)).item.UserData.PlaybackPositionTicks, ticks);
  });
}

for (const kind of ['Season', 'Series']) test('episode completion during ' + kind + ' read honors aliases', async () => {
  const f = setup(), gate = hold(), requested = hold();
  const parent = {Id: kind, Type: kind, SeriesId: 'Series', Name: 'Parent'};
  const episode = {...f.item, Id: '12345678-9012-3456-7890-123456789012', Type: 'Episode', SeriesId: 'Series', SeasonId: 'Season'};
  const delayed = () => { requested.resolve(); return gate.promise; };
  f.client.detail = async () => parent;
  f.client.children = kind === 'Season' ? delayed : async () => [];
  f.client.nextUp = delayed;
  const loading = delayedDetail(f.client, parent.Id);
  await requested.promise;
  await A.reportPlaybackStop(f.client, episode, 115000, 120000, async () => {});
  gate.resolve([{...episode, Id: episode.Id.replaceAll('-', '')}, {...episode, Id: 'second'}]);
  const result = await loading;
  assert.equal(result.warning, '');
  if (kind === 'Series') assert.equal(result.nextUp.Id, 'second');
  else assert.equal(result.children.find(row => row.Id !== 'second').UserData.Played, true);
});

for (const favorite of [true, false]) test('manual flag ACK after completion wins only its field, favorite=' + favorite, async () => {
  const f = setup(), gate = hold();
  f.client.detail = () => gate.promise;
  f.client.played = f.client.favorite = async (id, value, admit) => { await admit(); };
  const loading = delayedDetail(f.client, f.item.Id);
  await A.reportPlaybackStop(f.client, f.item, 115000, 120000, async () => {});
  await A.edit(f.item, favorite, false);
  assert.deepEqual(f.store.snapshot().pending, []);
  gate.resolve({...f.item, UserData: {Played: true, IsFavorite: true, PlaybackPositionTicks: 350000000}});
  const result = (await loading).item;
  assert.equal(result.UserData.Played, favorite);
  assert.equal(result.UserData.IsFavorite, !favorite);
  assert.equal(result.UserData.PlaybackPositionTicks, 0);
  assert.equal(f.store.playbackReads.size, 0);
});

for (const mode of ['cancel', 'logout', 'failed']) test('release a delayed detail after ' + mode, async () => {
  const f = setup(), gate = hold();
  let active = true;
  f.client.detail = async () => { await gate.promise; if (mode === 'failed') throw Error('api_response_invalid'); return f.item; };
  const loading = delayedDetail(f.client, f.item.Id, '', false, {current: () => active});
  await A.reportPlaybackStop(f.client, f.item, 31000, 120000, async () => {});
  if (mode === 'cancel') active = false;
  if (mode === 'logout') A.client = undefined;
  gate.resolve();
  await assert.rejects(loading, {message: {cancel:'detail_cancelled', logout:'login_required', failed:'api_response_invalid'}[mode]});
  assert.equal(f.store.playbackReads.size, 0);
});

test('favorite refresh preserves current playback from preview to the final catalog', async () => {
  const f = setup(), previews = [];
  A.recordOfflinePosition(f.item, 70000); A.recordOnlineProgress(f.client, f.item, 23000);
  f.client.items = async () => ({Items: [f.item], TotalRecordCount: 1});
  const result = await A.refreshFavorites(() => true, rows => previews.push(rows[0].UserData.PlaybackPositionTicks));
  assert.deepEqual(previews, [230000000]); assert.equal(result[0].UserData.PlaybackPositionTicks, 230000000);
  assert.equal(A.snapshot.items[0].UserData.PlaybackPositionTicks, 230000000);
  assert.equal(f.store.snapshot().positions[0].ticks, 700000000);
  assert.equal(f.store.snapshot().onlineProgress[0].ticks, 230000000);
});

test('interrupted 503 recovers into detail and both playback routes, then sync sends just the position once', async () => {
  const f = setup(), calls = progressHttp(f, 503), {p, n} = await f.start();
  n.emit('timeUpdate', 37000); await p.controller.reports;
  assert.ok(p.reportMessage); checkpoint(37);
  const stops = () => calls.filter(c => c.path.endsWith('/Stopped'));
  await f.local.transfer(() => PendingSync.flush(f.client, f.store, async () => true));
  assert.equal(stops().length, 0);
  const client = reopen(f), stored = A.experience.snapshot();
  assert.deepEqual(fixture.ticks(), [370000000, 370000000, 370000000]);
  assert.equal(stored.onlineProgress, undefined); assert.deepEqual(stored.pending, []);
  assert.equal(stored.positions[0].viewedAt, undefined); assert.equal(stored.positions[0].item.UserData.LastPlayedDate, date);
  client.detail = async () => ({...f.item, Name: 'From server', UserData: {PlaybackPositionTicks: 0, Played: false}});
  const {loadDetail} = h.load('service/DetailData.ets');
  const detail = await loadDetail(client, f.item.Id);
  assert.equal(detail.offline, false); assert.equal(detail.item.Name, 'From server');
  assert.equal(detail.item.UserData.PlaybackPositionTicks, 370000000);
  const downloaded = await A.detailPlayback(detail.item);
  assert.equal(downloaded.offline, true); assert.equal(downloaded.item.UserData.PlaybackPositionTicks, 370000000);
  client.playbackInfo = async () => ({MediaSources: [{Id: 'online-source'}], PlaySessionId: 'new'});
  client.stream = () => 'fixture-stream';
  const stream = await A.detailPlayback(detail.item, 'online-source');
  assert.equal(stream.offline, false); assert.equal(stream.item.UserData.PlaybackPositionTicks, 370000000);
  const restart = await A.detailPlayback(detail.item, 'online-source', false, true);
  assert.equal(restart.item.UserData.PlaybackPositionTicks, 0);
  assert.equal(A.experience.snapshot().positions[0].ticks, 370000000);
  for (let attempt = 0; attempt < 2; ++attempt) {
    await A.local.transfer(() => PendingSync.flush(client, A.experience, async () => true));
  }
  assert.deepEqual(stops().map(c => c.body), [{ItemId: f.item.Id, PositionTicks: 370000000}]);
  assert.deepEqual(fixture.ticks(), [370000000, undefined, 370000000]);
  assert.deepEqual(A.local.home()[0].items[0].UserData, {PlaybackPositionTicks: 370000000, Played: false, IsFavorite: true, LastPlayedDate: date});
});
for (const status of [401, 403]) test('progress refusal ' + status + ' preserves the position but blocks automatic replay', async () => {
  const f = setup(), calls = progressHttp(f, status), {p, n} = await f.start();
  n.emit('timeUpdate', 54000); await p.controller.reports;
  assert.ok(p.reportMessage);
  assert.equal(f.store.snapshot().positions.length, 0);
  reopen(f);
  const state = A.experience.snapshot();
  assert.equal(state.syncBlocked, true);
  assert.deepEqual(state.positions.map(row => row.ticks), [540000000]);
  assert.equal(calls.filter(c => c.path.endsWith('/Stopped')).length, 0);
});
test('successful same-position pause retires the failed report without a synthetic sync', async () => {
  const f = setup(), {p, n} = await f.start();
  let attempts = 0;
  f.client.report = async event => { if (event === 'Progress' && ++attempts === 1) throw Error('offline'); };
  n.emit('timeUpdate', 20000); await p.controller.reports;
  const point = f.store.snapshot().onlineProgress[0]; assert.equal(point.recovery, 'retry');
  await p.controller.pausePlayback(); await p.controller.reports;
  const updated = f.store.snapshot().onlineProgress[0]; assert.equal(updated.revision, point.revision);
  assert.equal(updated.recovery, undefined); assert.equal(attempts, 2);
  reopen(f); checkpoint(20);
});
test('coalesced latest failure survives an older in-flight result without inheriting its position', async () => {
  const f = setup(), gate = hold(), {p, n} = await f.start(), calls = [];
  f.client.report = async (event, id, source, session, seconds) => {
    if (event !== 'Progress') return;
    calls.push(seconds); if (calls.length === 1) await gate.promise; else throw Error('network');
  };
  for (const s of [25, 30, 35]) { now += 5000; n.emit('timeUpdate', s * 1000); await h.settle(); }
  assert.deepEqual(calls, [25]); gate.resolve(); await p.controller.reports;
  assert.deepEqual(calls, [25, 35]); reopen(f);
  assert.deepEqual(fixture.ticks(), [350000000, 350000000, 350000000]);
});
test('late failure cannot attach to a newer saved revision or a replacement account', async () => {
  const f = setup(), gate = hold(), {p, n} = await f.start();
  f.client.report = async event => { if (event === 'Progress') { await gate.promise; throw Error('network'); } };
  n.emit('timeUpdate', 22000); await h.settle();
  A.recordOnlineProgress(f.client, f.item, 39000);
  const saved = file(f.local, 'experience');
  gate.resolve(); await p.controller.reports;
  assert.equal(file(f.local, 'experience'), saved);
  const next = hold();
  f.client.report = async event => { if (event === 'Progress') { await next.promise; throw Error('network'); } };
  now += 5000; n.emit('timeUpdate', 44000); await h.settle();
  const prior = file(f.local, 'experience');
  A.useClient(new JellyfinClient({...f.client.session, userId: 'replacement'}, '10.10.0'));
  A.recordOnlineProgress(A.client, f.item, 46000);
  const other = file(A.local, 'experience');
  next.resolve(); await p.controller.reports;
  assert.equal(file(f.local, 'experience'), prior); assert.equal(file(A.local, 'experience'), other);
});
test('normal stop owns the final thresholds and clears an earlier failed progress mark', async () => {
  const f = setup(), calls = progressHttp(f, 503), {p, n} = await f.start();
  n.emit('timeUpdate', 4500); await p.controller.reports;
  assert.equal(f.store.snapshot().onlineProgress[0].recovery, 'retry');
  await p.controller.close(); await p.controller.reports;
  assert.equal(calls.filter(c => c.path.endsWith('/Stopped')).length, 1);
  reopen(f);
  assert.deepEqual(fixture.ticks(), [0, undefined, 0]);
  assert.equal(A.experience.snapshot().onlineProgress, undefined);
});
for (const source of ['download', 'home']) test('recovery from ' + source + ' alone respects the stored episode ID and series', async () => {
  const f = setup(), id = '10000000000040008000000000000001';
  const episode = {...f.item, Id: id, Type: 'Episode', SeriesId: 'show', SeasonId: 'season'};
  f.play.item = {...episode, Id: '10000000-0000-4000-8000-000000000001'};
  A.snapshot.items = []; f.local.saveSnapshot(A.snapshot);
  if (source === 'download') {
    A.downloads[0].id = id; A.downloads[0].item = episode;
    f.local.saveDownloads(A.downloads); f.local.saveHome([]);
  } else {
    f.local.saveDownloads([]);
    f.local.saveHome([{id: 'h', kind: 'recent', name: 'Home', libraryId: 'tv', items: [episode]}]);
  }
  const {p, n} = await f.start();
  f.client.report = async event => { if (event === 'Progress') throw Error('network'); };
  n.emit('timeUpdate', 27000); await p.controller.reports;
  const client = reopen(f);
  const pending = A.experience.snapshot().positions;
  assert.equal(pending.length, 1); assert.equal(pending[0].id, id);
  assert.equal(pending[0].item.SeriesId, 'show'); assert.equal(pending[0].viewedAt, undefined);
  client.detail = async () => f.play.item;
  const detail = await h.load('service/DetailData.ets').loadDetail(client, id);
  assert.equal(detail.item.UserData.PlaybackPositionTicks, 270000000);
});
test('a new read from the server still wins after acknowledged progress and interrupted playback', async () => {
  const f = setup(), {p, n} = await f.start();
  n.emit('timeUpdate', 37000); await p.controller.reports;
  const client = reopen(f); checkpoint(37);
  client.detail = async () => ({...f.item, UserData: {PlaybackPositionTicks: 0, Played: true}});
  const detail = await h.load('service/DetailData.ets').loadDetail(client, f.item.Id);
  assert.equal(detail.item.UserData.PlaybackPositionTicks, 0); assert.equal(detail.item.UserData.Played, true);
});
test('deleted, unowned and invalid recovery markers never create new playback work', () => {
  const f = setup();
  f.store.update(s => {
    s.deletedSeedIds = [f.item.Id];
    s.onlineProgress = [{id: f.item.Id, ticks: 10, revision: 91, recovery: 'retry'},
      {id: 'absent', ticks: 20, revision: 92, recovery: 'retry'}, {id: 'other', ticks: 30, revision: 93, recovery: 'unknown'}];
  });
  reopen(f);
  assert.deepEqual(A.experience.snapshot().positions, []);
  assert.ok(!A.snapshot.items.some(item => item.Id === 'absent'));
});
test('failed recovery commit remains recoverable without resetting a blocked account or losing a favorite', async () => {
  const f = setup(), {p, n} = await f.start();
  f.store.update(s => {
    s.syncBlocked = true; s.syncAttempts = 2;
    s.pending = [{id: f.item.Id, field: 'favorite', revision: 91, value: false}];
  });
  f.client.report = async event => { if (event === 'Progress') throw Error('network'); };
  n.emit('timeUpdate', 50000); await p.controller.reports;
  io.renameSync = (from, to) => { if (path.basename(to) === 'experience.json') throw Error('interrupted'); return rename(from, to); };
  assert.throws(() => f.local.recoverOnlineProgress(), /interrupted/);
  io.renameSync = rename;
  assert.equal(f.store.snapshot().onlineProgress[0].recovery, 'retry');
  assert.equal(f.store.snapshot().positions.length, 0);
  reopen(f); const state = A.experience.snapshot();
  assert.equal(state.positions.length, 1); assert.equal(state.positions[0].ticks, 500000000);
  assert.equal(state.syncBlocked, true); assert.equal(state.syncAttempts, 2);
  assert.deepEqual(state.pending, [{id: f.item.Id, field: 'favorite', revision: 91, value: false}]);
});
// Advance wall time independently of the AVPlayer clock. A queued callback can outlive cancellation.
async function withProgressClock(run) {
  const schedule = global.setTimeout, cancel = global.clearTimeout;
  const pending = new Map();
  let sequence = 0;
  global.setTimeout = (fn, ms, ...args) => {
    const id = ++sequence;
    pending.set(id, { at: now + ms, fire: () => fn(...args) });
    return id;
  };
  global.clearTimeout = id => pending.delete(id);
  const advance = async ms => {
    const target = now + ms;
    for (let i = 0; i < 100; ++i) {
      const first = [...pending].sort((a, b) => a[1].at - b[1].at)[0];
      if (!first || first[1].at > target) { now = target; return; }
      const [id, task] = first;
      pending.delete(id);
      now = task.at;
      task.fire();
      await h.settle();
    }
    assert.fail('non-advancing clock');
  };
  const watches = () => [...pending.values()].filter(task => task.at === now + 5000);
  try { await run(advance, watches); }
  finally { global.setTimeout = schedule; global.clearTimeout = cancel; }
}
test('missing first time event reads the advancing native clock and saves before HTTP', () => withProgressClock(async advance => {
  const f = setup(), calls = progressHttp(f, 204), { p, n } = await f.start();
  const ticks = () => calls.filter(x => x.path.endsWith('/Progress')).map(x => x.body.PositionTicks);
  n.currentTime = 6200;
  await advance(4999);
  assert.equal(p.playbackPosition, 0);
  assert.deepEqual(ticks(), []);
  await advance(1); await p.controller.reports;
  assert.equal(p.playbackPosition, 6200);
  checkpoint(6.2);
  assert.deepEqual(ticks(), [62000000]);
  n.currentTime = 12200;
  await advance(5000); await p.controller.reports;
  assert.equal(p.controller.snapshot().checkpoint, 12200);
  assert.deepEqual(ticks(), [62000000, 122000000]);
  checkpoint(12.2);
}));
test('regular time events postpone the read and resume without duplicate progress', () => withProgressClock(async advance => {
  const f = setup(), { p, n } = await f.start();
  await advance(3800);
  n.emit('timeUpdate', 4000); n.currentTime = 8500;
  await advance(4999);
  assert.equal(p.playbackPosition, 4000);
  await advance(1);
  assert.equal(p.playbackPosition, 8500);
  n.emit('timeUpdate', 8600);
  await p.controller.reports;
  assert.deepEqual(f.reports.filter(r => r.event === 'Progress').map(r => r.seconds), [4, 8.5]);
  assert.equal(p.playbackPosition, 8600);
  checkpoint(8.5);
}));
test('no position is invented for a stalled, regressing or unreadable clock', () => withProgressClock(async advance => {
  const f = setup(), { p, n } = await f.start();
  n.emit('timeUpdate', 8000);
  for (const bad of [8000, 1, NaN, Infinity, -1, 120001]) {
    n.currentTime = bad; await advance(5000);
    assert.equal(p.playbackPosition, 8000);
  }
  Object.defineProperty(n, 'currentTime', { configurable: true, get() { throw Error('unavailable'); } });
  await advance(5000); await p.controller.reports;
  assert.equal(f.reports.filter(r => r.event === 'Progress').length, 1);
  delete n.currentTime;
  n.currentTime = 9400; await advance(5000);
  checkpoint(9.4);
}));
test('a pending seek only accepts an engine acknowledgement', () => withProgressClock(async advance => {
  const f = setup(), { p, n } = await f.start();
  n.emit('timeUpdate', 25000);
  n.seek = () => {};
  p.controller.seek(2000);
  n.currentTime = 37000;
  await advance(10000);
  assert.equal(p.controller.snapshot().checkpoint, 25000);
  checkpoint(25);
  n.completeSeek(2000, 1800);
  assert.equal(p.playbackPosition, 1800);
  n.currentTime = 5300;
  await advance(5000);
  checkpoint(5.3);
}));
test('paused and retired clock tasks cannot consume the resumed or replacement interval', () => withProgressClock(async (advance, watches) => {
  const f = setup(), { p, n } = await f.start();
  const [prior] = watches();
  assert.ok(prior);
  await p.controller.pausePlayback();
  assert.equal(watches().length, 0);
  n.currentTime = 2500;
  await advance(6000);
  assert.equal(p.playbackPosition, 0);
  await p.controller.play();
  await h.settle();
  prior.fire();
  assert.equal(p.playbackPosition, 0);
  assert.equal(watches().length, 1);
  const [stale] = watches();
  await p.controller.open(f.play, 'replacement', 0);
  await h.settle();
  const newer = h.nativePlayers.at(-1);
  newer.currentTime = 6700;
  stale.fire();
  assert.equal(p.playbackPosition, 0);
  assert.equal(watches().length, 1);
  await advance(5000);
  assert.equal(p.playbackPosition, 6700);
  await p.controller.close();
  assert.equal(watches().length, 0);
}));
test('a failed player retires its read and retry gets a fresh one', () => withProgressClock(async (advance, watches) => {
  const f = setup(), { p, n } = await f.start();
  n.currentTime = 13000;
  await advance(5000);
  const [old] = watches();
  n.change('error');
  assert.equal(watches().length, 0);
  await p.controller.retry('retry'); await h.settle();
  const next = h.nativePlayers.at(-1);
  assert.ok(next.calls.some(call => call[0] === 'seek' && call[1] === 13000));
  next.currentTime = 18500; old.fire();
  assert.equal(p.playbackPosition, 13000);
  await advance(5000);
  assert.equal(p.playbackPosition, 18500);
  next.change('completed');
  assert.equal(watches().length, 0);
}));
test('a different client cannot inherit a delayed sample', () => withProgressClock(async advance => {
  const f = setup(), { p, n } = await f.start();
  const before = fixture.ticks(f.client);
  n.currentTime = 9300;
  reopen(f);
  await advance(5000); await p.controller.reports;
  assert.equal(p.playbackPosition, 0);
  assert.deepEqual(fixture.ticks(f.client), before);
  assert.equal(f.reports.filter(r => r.event === 'Progress').length, 0);
}));
test('a missing time event advances the downloaded file and its pending record together', () => withProgressClock(async advance => {
  const {route} = fixture.setup(0);
  const {p, n} = await fixture.start(route);
  players.push(p);
  n.currentTime = 17500;
  await advance(5000);
  assert.equal(p.playbackPosition, 17500);
  assert.deepEqual(fixture.ticks(), [175000000, 175000000, 175000000]);
}));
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
test('pause refreshes the page, system session, account file and report between time callbacks', async () => {
  const f = setup(), calls = progressHttp(f, 204), {p, n} = await f.start();
  n.emit('timeUpdate', 30000);
  await p.controller.reports;
  n.currentTime = 31875;
  assert.equal(await p.controller.pausePlayback(), true);
  await p.controller.reports;
  await h.settle();
  assert.equal(p.playbackPosition, 31875);
  assert.equal(h.systemPlatform.sessions.at(-1).states.at(-1).position.elapsedTime, 31875);
  checkpoint(31.875);
  assert.deepEqual(calls.filter(c => c.path.endsWith('/Progress')).map(c =>
    [c.body.PositionTicks, c.body.IsPaused]), [[300000000, false], [318750000, true]]);
});
test('a pending seek keeps even a readable native clock out of pause and stop reports', async () => {
  const f = setup(), calls = progressHttp(f, 204), {p, n} = await f.start();
  n.emit('timeUpdate', 30000);
  await p.controller.reports;
  n.seek = () => {};
  p.controller.seek(95000);
  n.currentTime = 94500;
  await p.controller.pausePlayback();
  await p.controller.close();
  await p.controller.reports;
  assert.deepEqual(calls.filter(c => c.path.endsWith('/Progress') || c.path.endsWith('/Stopped'))
    .map(c => c.body.PositionTicks), [300000000, 300000000]);
  assert.equal(fixture.ticks()[0], 300000000);
});
async function pausedOnline(f) {
  const {p, n} = await f.start();
  n.emit('timeUpdate', 30000); await p.controller.reports;
  assert.equal(await p.controller.pausePlayback(), true);
  await p.controller.reports;
  checkpoint(30);
  return {p, n};
}
test('downloaded playback rejects oversized ticks and waits for a valid paused landing', async () => {
  const {route} = fixture.setup(0);
  const {p, n} = await fixture.start(route);
  players.push(p);
  n.emit('timeUpdate', 30000);
  now += 5000;
  n.emit('timeUpdate', 120001);
  await p.controller.pausePlayback();
  assert.deepEqual(fixture.ticks(), [300000000, 300000000, 300000000]);
  n.seek = () => {};
  p.controller.seek(50000);
  n.completeSeek(50000, 120001);
  n.emit('timeUpdate', 120002);
  assert.deepEqual(fixture.ticks(), [300000000, 300000000, 300000000]);
  n.emit('timeUpdate', 49750);
  assert.deepEqual(fixture.ticks(), [497500000, 497500000, 497500000]);
});
test('oversized AVPlayer updates cannot replace the page, resume point or next progress slot', async () => {
  const f = setup(), calls = progressHttp(f, 204), {p, n} = await f.start();
  n.emit('timeUpdate', 30000);
  await p.controller.reports;
  const count = calls.length;
  now += 5000;
  n.emit('timeUpdate', 120001);
  await p.controller.reports;
  assert.equal(p.playbackPosition, 30000, 'clock exceeded duration');
  assert.equal(p.controller.snapshot().checkpoint, 30000);
  assert.equal(p.controller.relativeSeekPosition, 30000);
  assert.equal(calls.length, count);
  checkpoint(30);
  n.emit('timeUpdate', 35000);
  await p.controller.reports;
  assert.equal(calls.length, count + 1);
  assert.equal(calls.at(-1).body.PositionTicks, 350000000);
  checkpoint(35);
});
for (const landing of [120001, -1, NaN]) {
  test('paused AVPlayer waits through oversized updates after seek clock ' + landing, async () => {
    const f = setup(), calls = progressHttp(f, 204), {p, n} = await pausedOnline(f);
    const count = calls.length;
    n.seek = () => {};
    p.controller.seek(51000);
    n.completeSeek(51000, landing);
    n.emit('timeUpdate', 120001);
    await p.controller.reports;
    assert.equal(p.controller.pendingSeekTarget, 51000);
    assert.equal(p.controller.snapshot().checkpoint, 30000);
    assert.equal(calls.length, count);
    checkpoint(30);
    n.emit('timeUpdate', 50800);
    await p.controller.reports;
    assert.equal(p.controller.pendingSeekTarget, undefined);
    assert.equal(p.playbackPosition, 50800);
    assert.equal(calls.length, count + 1);
    assert.equal(calls.at(-1).body.PositionTicks, 508000000);
    checkpoint(50.8);
  });
}
test('leaving during oversized seek readback stops at the last confirmed position', async () => {
  const f = setup(), calls = progressHttp(f, 204), {p, n} = await pausedOnline(f);
  n.seek = () => {};
  p.controller.seek(26000);
  n.completeSeek(26000, 120001);
  await p.controller.close();
  await p.controller.reports;
  assert.ok(calls.at(-1).path.endsWith('/Stopped'));
  assert.equal(calls.at(-1).body.PositionTicks, 300000000);
  assert.equal(fixture.ticks()[0], 300000000);
});
test('a new seek supersedes an oversized readback waiting for the next sample', async () => {
  const f = setup(), calls = progressHttp(f, 204), {p, n} = await pausedOnline(f);
  const count = calls.length;
  n.seek = () => {};
  p.controller.seek(50000);
  n.completeSeek(50000, 150000);
  p.controller.seek(0);
  n.emit('timeUpdate', 49990);
  await p.controller.reports;
  assert.equal(p.controller.pendingSeekTarget, 0);
  assert.equal(calls.length, count);
  n.completeSeek(0, 0);
  await p.controller.reports;
  assert.equal(p.controller.snapshot().checkpoint, 0);
  assert.equal(calls.at(-1).body.PositionTicks, 0);
});
for (const [duration, value] of [[120000,119999], [120000,120000], [0,37000], [-1,38000]]) {
  test('AVPlayer accepts valid progress ' + value + ' with duration ' + duration, async () => {
    const f = setup(), {p, n} = await f.start();
    n.duration = duration;
    n.emit('timeUpdate', value);
    assert.equal(p.playbackPosition, value);
    assert.equal(p.controller.snapshot().checkpoint, value);
  });
}
test('out-of-order and invalid AVPlayer clocks cannot leak a target to disk or HTTP', async () => {
  const f = setup(), calls = progressHttp(f, 204), {p, n} = await pausedOnline(f);
  const prior = calls.length, requests = [];
  n.seek = ms => requests.push(ms);
  p.controller.seek(81000);
  p.controller.seek(12456.75);
  assert.deepEqual(requests, [81000, 12456]);
  n.completeSeek(81000, 80600);
  n.completeSeek(12456, -1);
  n.emit('timeUpdate', NaN);
  await p.controller.reports;
  checkpoint(30);
  assert.equal(calls.length, prior);
  n.emit('timeUpdate', 12400);
  n.completeSeek(81000, 80600);
  n.completeSeek(12456, 12200);
  await p.controller.reports;
  checkpoint(12.4);
  assert.equal(p.controller.snapshot().checkpoint, 12400);
  assert.equal(calls.length, prior + 1);
  assert.equal(calls.at(-1).body.PositionTicks, 124000000);
  assert.equal(calls.at(-1).body.IsPaused, true);
});
for (const [target, actual] of [[97000, 96500], [7500, 8000], [0, 0]]) {
  test('paused online seek saves the confirmed native position before HTTP at ' + actual, async () => {
    const f = setup(), calls = progressHttp(f, 204), {p, n} = await pausedOnline(f);
    const prior = calls.length;
    n.seek = () => {};
    p.controller.seek(target);
    now += 6000;
    for (const stale of [29000, target]) n.emit('timeUpdate', stale);
    await p.controller.reports;
    checkpoint(30); assert.equal(calls.length, prior);
    n.completeSeek(target, actual);
    checkpoint(actual / 1000);
    n.completeSeek(target, actual);
    await p.controller.reports;
    assert.equal(calls.length, prior + 1);
    const {path, body} = calls.at(-1);
    assert.ok(path.endsWith('/Progress'));
    assert.equal(body.PositionTicks, actual * 10000);
    assert.equal(body.IsPaused, true);
    assert.equal(body.PlaySessionId, 'live-session');
    assert.equal(n.state, 'paused');
  });
}
for (const resume of [true, false]) {
  test('pause during seek waits for confirmation and uses current pause state, resume=' + resume, async () => {
    const f = setup(), {p, n} = await f.start();
    n.emit('timeUpdate', 30000); await p.controller.reports;
    n.seek = () => {}; p.controller.seek(90000);
    await p.controller.pausePlayback(); await p.controller.reports;
    if (resume) { await p.controller.play(); await p.controller.reports; }
    checkpoint(30);
    const progress = () => f.reports.filter(r => r.event === 'Progress').map(r => [r.seconds, r.paused]);
    assert.deepEqual(progress(), [[30, false]]);
    n.completeSeek(90000, 88000); await p.controller.reports;
    checkpoint(88); assert.deepEqual(progress(), [[30, false], [88, !resume]]);
  });
}
test('synchronous seek completion wins over requested time through resume and the next save', async () => {
  const f = setup(), {p, n} = await pausedOnline(f);
  n.seek = request => n.completeSeek(request, 34000);
  p.controller.seek(35000);
  await p.controller.reports;
  assert.equal(p.controller.snapshot().position, 34000);
  await p.controller.play(); await p.controller.reports;
  assert.deepEqual(f.reports.slice(-2).map(r => [r.seconds, r.paused]), [[34, true], [34, false]]);
  checkpoint(34);
});
test('slow paused HTTP coalesces seeks and still persists each confirmed position', async () => {
  const f = setup(), {p} = await pausedOnline(f), wait = hold(), observed = [];
  f.client.report = async (event, id, source, session, seconds, paused) => {
    observed.push([event, seconds, paused]); await wait.promise;
  };
  p.controller.seek(45000); await h.settle(); checkpoint(45);
  p.controller.seek(60000); checkpoint(60);
  p.controller.seek(5000); checkpoint(5);
  assert.deepEqual(observed, [['Progress', 45, true]]);
  wait.resolve(); await p.controller.reports;
  assert.deepEqual(observed, [['Progress', 45, true], ['Progress', 5, true]]);
});
test('account switch while a seek is queued drops the pending progress and late acknowledgements', async () => {
  const f = setup(), {p, n} = await pausedOnline(f), gate = hold(), sent = [];
  f.client.report = async (event, id, source, session, seconds) => { sent.push(seconds); await gate.promise; };
  p.controller.seek(48000); await h.settle();
  p.controller.seek(25000); checkpoint(25);
  n.seek = () => {}; p.controller.seek(77000);
  A.useClient(new JellyfinClient({...f.client.session, userId: 'other-seek-owner'}, '10.10.0'));
  const before = file(f.local, 'experience');
  n.completeSeek(77000, 77000);
  gate.resolve(); await p.controller.reports;
  assert.deepEqual(sent, [48]);
  assert.equal(file(f.local, 'experience'), before);
  assert.equal(A.experience.snapshot().onlineProgress, undefined);
});
test('a failed paused seek report is recoverable without replaying a stop or changing watch time', async () => {
  const f = setup(), {p} = await pausedOnline(f), calls = progressHttp(f, 503);
  p.controller.seek(18500); await p.controller.reports;
  checkpoint(18.5);
  assert.equal(calls.length, 1); assert.ok(calls[0].path.endsWith('/Progress'));
  assert.equal(f.store.snapshot().onlineProgress[0].recovery, 'retry');
  reopen(f);
  assert.deepEqual(fixture.ticks(), [185000000, 185000000, 185000000]);
  assert.equal(A.experience.snapshot().positions[0].viewedAt, undefined);
});
for (const confirmed of [undefined, 0, 30000]) {
  test('close before seek confirmation never sends the target or outgoing frame, prior=' + confirmed, async () => {
    const f = setup(), calls = progressHttp(f, 204), {p, n} = await f.start();
    if (confirmed !== undefined) n.emit('timeUpdate', confirmed);
    await p.controller.reports;
    const start = calls.find(c => c.path.endsWith('/Playing')).body.PositionTicks;
    n.seek = () => {};
    p.controller.seek(75000);
    p.controller.seek(95000);
    n.emit('timeUpdate', 61000);
    await p.controller.pausePlayback();
    await p.controller.close();
    n.emit('seekDone', 95000);
    await p.controller.reports;
    const stops = calls.filter(c => c.path.endsWith('/Stopped'));
    assert.equal(stops.length, 1);
    assert.equal(stops[0].body.PositionTicks, confirmed === undefined ? start : confirmed * 10000);
    assert.equal(calls.filter(c => c.path.endsWith('/Progress')).length, confirmed === undefined ? 0 : 1);
    if (confirmed !== undefined) assert.equal(fixture.ticks()[0], confirmed * 10000);
  });
}
test('only confirmed native seek positions replace a checkpoint, including a deliberate seek to zero', async () => {
  const f = setup(), {n, p} = await f.start();
  n.emit('timeUpdate', 30000); await p.controller.reports;
  n.seek = () => {}; p.controller.seek(0); now += 5100;
  for (const t of [NaN, Infinity, -1, 45000]) n.emit('timeUpdate', t);
  await p.controller.reports; checkpoint(30);
  assert.deepEqual(f.reports.filter(r => r.event === 'Progress').map(r => r.seconds), [30]);
  n.completeSeek(0, 0); n.change('paused'); await p.controller.reports; checkpoint(0);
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
for (const source of ['stream', 'download', 'acknowledged stop', 'unrelated', 'failed save']) {
  test('completion before first progress waits behind Start without replacing newer ' + source, async () => {
    const f = setup(), gate = hold(), entered = hold(), report = f.client.report;
    f.client.report = async (...args) => {
      await report(...args);
      if (args[0] === '') { entered.resolve(); await gate.promise; }
    };
    const {p, n} = await f.start();
    await entered.promise;
    n.change('completed');
    assert.equal(f.store.snapshot().onlineProgress, undefined);
    assert.equal(f.reports.length, 1);
    if (source === 'stream') A.recordOnlineProgress(f.client, f.item, 47000);
    if (source === 'download') A.recordOfflinePosition(f.item, 47000, false, true);
    if (source === 'acknowledged stop') {
      await A.reportPlaybackStop(f.client, f.item, 47000, 120000, async () => {});
      assert.equal(f.store.snapshot().positions.length, 0);
    }
    if (source === 'unrelated') A.recordOnlineProgress(f.client, A.snapshot.items[1], 47000);
    if (source === 'failed save') {
      io.renameSync = (from, to) => { if (path.basename(to) === 'experience.json') throw Error('fixture storage'); return rename(from, to); };
      assert.throws(() => A.recordOnlineProgress(f.client, f.item, 47000), /fixture storage/);
      io.renameSync = rename;
    }
    const before = f.store.snapshot();
    gate.resolve(); await p.controller.reports;
    assert.deepEqual(f.reports.map(r => [r.event, r.session]), [['', 'live-session'], ['Stopped', 'live-session']]);
    const cold = fixture.cold();
    if (source === 'unrelated' || source === 'failed save') {
      assert.equal(cold.library.items[0].UserData.Played, true);
      assert.deepEqual(cold.pending.onlineProgress, before.onlineProgress);
    } else {
      assert.equal(cold.library.items[0].UserData.PlaybackPositionTicks, 470000000);
      assert.equal(cold.library.items[0].UserData.Played, false);
      assert.deepEqual(cold.pending, before);
    }
  });
}
test('an unversioned stop blocked on transfer cannot replace a new zero checkpoint', async () => {
  const f = setup(), gate = hold(), busy = f.local.transfer(() => gate.promise);
  A.recordOnlineProgress(f.client, f.item, 0);
  let sent = 0;
  const stopped = A.reportPlaybackStop(f.client, f.item, 119000, 120000, async () => { sent++; });
  const revision = A.recordOnlineProgress(f.client, f.item, 0);
  gate.resolve(); await busy; await stopped;
  assert.equal(sent, 1); checkpoint(0);
  assert.equal(f.store.snapshot().onlineProgress[0].revision, revision);
});
// The destination can act before the old page disappears or PiP cleanup releases the engine.
for (const exit of ['Back', 'header', 'removal']) for (const watched of [true, false]) {
  test(exit + ' orders a returning watched edit before delayed native cleanup, watched=' + watched, async () => {
    const f = setup(), start = hold(), cleanup = hold(), events = [];
    f.client.report = async (event, id, source, session, seconds) => {
      if (!event) await start.promise;
      if (event === 'Stopped') events.push(['stop', seconds]);
    };
    f.client.played = async (id, value, admit) => { await admit(); events.push(['edit', value]); };
    const {p, n} = await f.start(), owner = p.system;
    const release = owner.releasePiP.bind(owner);
    let waiting = false;
    owner.releasePiP = async () => { waiting = true; await cleanup.promise; return release(); };
    const position = watched ? 5600 : 112000;
    n.emit('timeUpdate', position);
    if (exit === 'Back') { p.immersive = false; assert.equal(p.onBackPress(), false); }
    if (exit === 'header') assert.equal(p.handleBack(true), false);
    if (exit === 'removal') { p.onPageHide(); p.aboutToDisappear(); }
    const change = A.edit(f.item, false, watched);
    await h.settle();
    const early = events.slice();
    if (exit !== 'removal') { p.onPageHide(); p.aboutToDisappear(); }
    await h.settle();
    try {
      assert.ok(waiting);
      assert.deepEqual(early, []);
      assert.notEqual(n.state, 'released');
      n.emit('timeUpdate', 47000);
      start.resolve();
      await p.controller.reports;
      assert.equal(await change, false);
      assert.deepEqual(events, [['stop', position / 1000], ['edit', watched]]);
      const cold = fixture.cold();
      for (const item of [cold.library.items[0], cold.downloads[0].item, f.local.home()[0].items[0]]) {
        assert.equal(item.UserData.Played, watched);
        assert.equal(item.UserData.PlaybackPositionTicks, 0);
      }
    } finally {
      start.resolve(); cleanup.resolve(); await owner.closing; await p.controller.reports;
    }
    assert.equal(n.state, 'released');
    assert.equal(events.length, 2);
  });
}
test('nonterminal Back and a temporary hide keep the online session available', async () => {
  const f = setup(), {p, n} = await f.start();
  n.emit('timeUpdate', 11000);
  p.controlsLocked = true; assert.equal(p.onBackPress(), true);
  p.controlsLocked = false; assert.equal(p.onBackPress(), true);
  p.onPageHide(); await h.settle(); await p.controller.reports;
  assert.equal(f.reports.some(r => r.event === 'Stopped'), false);
  p.onPageShow(); await h.settle(); await p.system.play(); await h.settle();
  n.emit('timeUpdate', 32000);
  assert.equal(p.onBackPress(), false);
  await p.controller.reports;
  assert.deepEqual(f.reports.filter(r => r.event === 'Stopped').map(r => r.seconds), [32]);
});
for (const seek of [false, true]) test('final Back freezes confirmed online time, pending seek=' + seek, async () => {
  const f = setup(), {p, n} = await f.start();
  n.emit('timeUpdate', 30000); await p.controller.reports;
  if (seek) { n.seek = () => {}; p.controller.seek(95000); }
  n.currentTime = seek ? 94500 : 31875;
  p.immersive = false;
  assert.equal(p.onBackPress(), false);
  n.emit('timeUpdate', 97000);
  await p.controller.reports;
  const expected = seek ? 30 : 31.875;
  assert.deepEqual(f.reports.filter(r => r.event === 'Stopped').map(r => r.seconds), [expected]);
  assert.equal(fixture.ticks()[0], expected * 10000000);
});
for (const stalled of ['start', 'progress', 'no sample']) {
  test('a later online watched change follows the queued stop during ' + stalled, async () => {
    const f = setup(), gate = hold(), entered = hold(), events = [];
    const watched = stalled !== 'start';
    f.client.report = async (event, id, source, session, seconds) => {
      events.push(event || 'Start');
      if (event === (stalled === 'progress' ? 'Progress' : '')) {
        entered.resolve(); await gate.promise;
      }
    };
    f.client.played = async (id, value, admit) => { await admit(); events.push('played-' + value); };
    const {p, n} = await f.start();
    if (stalled === 'progress') n.emit('timeUpdate', 35000);
    await entered.promise;
    if (stalled === 'start') n.change('completed');
    else await p.controller.close();
    const changes = A.edit(f.item, false, watched);
    await h.settle();
    const before = events.slice();
    gate.resolve();
    await p.controller.reports;
    assert.equal(await changes, false);
    const earlier = stalled === 'progress' ? ['Start', 'Progress'] : ['Start'];
    assert.deepEqual(before, earlier);
    assert.deepEqual(events, [...earlier, 'Stopped', 'played-' + watched]);
    const state = fixture.cold();
    assert.equal(state.pending.positions.length, 0);
    assert.equal(state.pending.pending.length, 0);
    for (const item of [state.library.items[0], state.downloads[0].item, f.local.home()[0].items[0]]) {
      assert.equal(item.UserData.Played, watched);
      assert.equal(item.UserData.PlaybackPositionTicks, stalled === 'progress' ? 350000000 : 0);
    }
  });
}
for (const fail of [false, true]) test('a watched edit after transfer contention survives stop failure=' + fail, async () => {
  const f = setup(), gate = hold(), events = [], busy = f.local.transfer(() => gate.promise);
  const rev = A.recordOnlineProgress(f.client, f.item, 33000);
  f.client.played = async (id, value, admit) => { await admit(); events.push('played-' + value); };
  const stop = A.reportPlaybackStop(f.client, f.item, 35000, 120000, async () => {
    events.push('stop'); if (fail) throw Error('network_failed');
  }, rev);
  const outcome = fail ? assert.rejects(stop, /network_failed/) : stop;
  const edit = A.edit(f.item, false, true);
  await h.settle();
  gate.resolve(); await busy; await outcome;
  assert.equal(await edit, false);
  assert.deepEqual(events, ['stop', 'played-true']);
  const cold = fixture.cold();
  assert.equal(cold.library.items[0].UserData.Played, true);
  assert.equal(cold.library.items[0].UserData.PlaybackPositionTicks, 350000000);
  assert.equal(cold.pending.pending.length, 0);
  assert.deepEqual(cold.pending.positions.map(p => p.ticks), fail ? [350000000] : []);
});
test('a stalled stop does not block favorites or a different movie and an offline action supersedes the waiting edit', async () => {
  const f = setup(), gate = hold(), entered = hold(), events = [];
  f.client.report = async event => {
    if (!event) { entered.resolve(); await gate.promise; }
    else events.push(event);
  };
  f.client.played = async (id, value) => events.push(id + '-' + value);
  f.client.favorite = async (id, value) => events.push('favorite-' + value);
  const {p, n} = await f.start();
  await entered.promise; n.change('completed');
  const waiting = A.edit(f.item, false, false);
  const favorite = A.edit(f.item, true, false);
  const other = A.edit(A.snapshot.items[1], false, true);
  await Promise.all([favorite, other]);
  await A.edit(f.item, false, true, true);
  gate.resolve(); await p.controller.reports;
  assert.equal(await waiting, true);
  assert.deepEqual(events, ['favorite-false', 'other-true', 'Stopped']);
  const cold = fixture.cold();
  assert.equal(cold.library.items[0].UserData.Played, true);
  assert.equal(cold.library.items[0].UserData.IsFavorite, false);
  assert.deepEqual(cold.pending.pending.map(p => [p.field, p.value]), [['played', true]]);
});
for (const reverse of [false, true]) test('a watched action waits for overlapping sessions across UUID spellings, reverse=' + reverse, async () => {
  const f = setup(), one = hold(), two = hold(), events = [];
  const compact = '10000000000040008000000000000001', alias = '10000000-0000-4000-8000-000000000001';
  const movie = {...f.item, Id: compact}, route = {...movie, Id: alias};
  A.snapshot.items = [movie]; f.local.saveSnapshot(A.snapshot);
  f.client.played = async (id, value) => events.push([id, value]);
  const first = A.reportPlaybackStop(f.client, route, 28000, 120000, async () => { events.push('first'); }, undefined, one.promise);
  const second = A.reportPlaybackStop(f.client, movie, 56000, 120000, async () => { events.push('second'); }, undefined, two.promise);
  const edit = A.edit(route, false, true);
  if (reverse) { two.resolve(); await second; } else { one.resolve(); await first; }
  await h.settle();
  const before = events.slice();
  one.resolve(); two.resolve();
  await Promise.all([first, second]);
  assert.equal(await edit, false);
  assert.deepEqual(before, [reverse ? 'second' : 'first']);
  assert.deepEqual(events, [...(reverse ? ['second', 'first'] : ['first', 'second']), [compact, true]]);
  const item = fixture.cold().library.items[0];
  assert.equal(item.UserData.Played, true);
  assert.equal(item.UserData.PlaybackPositionTicks, 560000000);
});
test('account replacement while a watched action waits only ends the original session', async () => {
  const f = setup(), gate = hold(), events = [];
  f.client.played = async () => events.push('edit');
  const stop = A.reportPlaybackStop(f.client, f.item, 41000, 120000, async () => { events.push('stop'); }, undefined, gate.promise);
  const edit = assert.rejects(A.edit(f.item, false, true), /login_required/);
  await h.settle();
  const before = file(f.local, 'experience');
  A.useClient(new JellyfinClient({...f.client.session, userId: 'replacement'}, '10.10.0'));
  const current = A.experience.snapshot();
  gate.resolve(); await stop; await edit;
  assert.deepEqual(events, ['stop']);
  assert.equal(file(f.local, 'experience'), before);
  assert.deepEqual(A.experience.snapshot(), current);
});
test('a refused watched request after stop is retained for the next manual replay', async () => {
  const f = setup(), gate = hold(), events = [];
  const stop = A.reportPlaybackStop(f.client, f.item, 42000, 120000, async () => { events.push('stop'); }, undefined, gate.promise);
  f.client.played = async () => { events.push('rejected'); throw Error('permission_denied'); };
  const edit = A.edit(f.item, false, true);
  await h.settle(); gate.resolve(); await stop; assert.equal(await edit, true);
  const cold = fixture.cold();
  assert.equal(cold.pending.syncBlocked, true);
  assert.equal(cold.pending.pending[0].value, true);
  assert.equal(cold.library.items[0].UserData.Played, true);
  assert.equal(cold.library.items[0].UserData.PlaybackPositionTicks, 420000000);
  f.client.played = async (id, value) => events.push('retry-' + value);
  await A.flushPending();
  assert.deepEqual(events, ['stop', 'rejected', 'retry-true']);
  assert.equal(f.store.snapshot().pending.length, 0);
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

// Hold real adapter calls across the controller queue, version discovery and account transfer.
function reportTraffic(f, phase, replyCode = 204) {
  const reply = hold(), calls = [];
  delete f.client.report;
  http.createHttp = () => ({destroy() {}, async request(address, options) {
    const url = new URL(address);
    const event = url.pathname.endsWith('/Public') ? 'version' : url.pathname.endsWith('/Playing') ? 'Start' :
      url.pathname.split('/').pop();
    calls.push({event, host: url.hostname, body: options.extraData ? JSON.parse(options.extraData) : {}});
    if (event === phase) { await reply.promise; }
    if (event === 'version') return {responseCode: 200, result: JSON.stringify({Id: 'server', ProductName: 'Jellyfin Server', Version: '10.10.0'})};
    return {responseCode: event === phase ? replyCode : 204, result: ''};
  }});
  return { calls, events: () => calls.map(row => row.event), reply };
}
function streamNetwork(name, action) {
  test(name, async () => {
    const {NetworkPolicy} = h.load('utils/NetworkOptions.ts');
    const saved = NetworkPolicy.snapshot(), probe = NetworkPolicy.networkAvailable;
    NetworkPolicy.publish({...saved, autoCache: true});
    NetworkPolicy.networkAvailable = () => true;
    try { await action(NetworkPolicy); }
    finally { NetworkPolicy.publish(saved); NetworkPolicy.networkAvailable = probe; }
  });
}
streamNetwork('confirmed disconnect before start skips discovery and saves a recoverable sample', async policy => {
  const f = setup(), traffic = reportTraffic(f, 'none');
  f.client.versionResolved = false;
  policy.networkAvailable = () => false;
  const {p, n} = await f.start();
  n.emit('timeUpdate', 37000); await p.controller.reports;
  assert.deepEqual(traffic.events(), []); assert.equal(p.reportMessage, '');
  assert.equal(f.store.snapshot().onlineProgress[0].recovery, 'retry');
  reopen(f);
  assert.deepEqual(fixture.ticks(), [370000000, 370000000, 370000000]);
});
streamNetwork('offline checkpoint survives a held request and a late acknowledgement', async policy => {
  const f = setup(), traffic = reportTraffic(f, 'Progress'), {p, n} = await f.start();
  n.emit('timeUpdate', 25000); await h.settle();
  assert.deepEqual(traffic.events(), ['Start', 'Progress']);
  policy.networkAvailable = () => false;
  now += 6000; n.emit('timeUpdate', 38000);
  const point = JSON.parse(file(f.local, 'experience')).onlineProgress[0];
  assert.equal(point.ticks, 380000000); assert.equal(point.recovery, 'retry');
  traffic.reply.resolve(); await p.controller.reports;
  assert.deepEqual(traffic.events(), ['Start', 'Progress']);
  assert.deepEqual(f.store.snapshot().onlineProgress[0], point);
});
streamNetwork('pause after reconnection confirms the same offline sample', async policy => {
  const f = setup(), traffic = reportTraffic(f, 'none'), {p, n} = await f.start();
  await p.controller.reports; policy.networkAvailable = () => false;
  n.emit('timeUpdate', 28000); await p.controller.reports;
  assert.deepEqual(traffic.events(), ['Start']);
  assert.equal(f.store.snapshot().onlineProgress[0].recovery, 'retry');
  policy.networkAvailable = () => true;
  await p.controller.pausePlayback(); await p.controller.reports;
  assert.deepEqual(traffic.events(), ['Start', 'Progress']);
  assert.equal(traffic.calls.at(-1).body.IsPaused, true);
  assert.equal(f.store.snapshot().onlineProgress[0].recovery, undefined);
  reopen(f); checkpoint(28);
});
for (const code of [204, 403]) streamNetwork('disconnect during an admitted progress response ' + code, async policy => {
  const f = setup(), traffic = reportTraffic(f, 'Progress', code), {p, n} = await f.start();
  n.emit('timeUpdate', 30000); await h.settle();
  assert.deepEqual(traffic.events(), ['Start', 'Progress']);
  policy.networkAvailable = () => false;
  traffic.reply.resolve(); await p.controller.reports;
  assert.equal(f.store.snapshot().onlineProgress[0].recovery, code === 403 ? 'blocked' : undefined);
  if (code === 403) {
    await p.controller.pausePlayback(); await p.controller.reports;
    assert.equal(f.store.snapshot().onlineProgress[0].recovery, 'blocked');
    assert.deepEqual(traffic.events(), ['Start', 'Progress']);
  }
});
for (const event of ['Start', 'Progress', 'Stopped']) streamNetwork('disconnect during version negotiation for ' + event, async policy => {
  const f = setup(), traffic = reportTraffic(f, 'version');
  if (event === 'Start') f.client.versionResolved = false;
  const {p, n} = await f.start();
  if (event !== 'Start') {
    await p.controller.reports;
    if (event === 'Stopped') { n.emit('timeUpdate', 31000); await p.controller.reports; }
    f.client.versionResolved = false;
    if (event === 'Stopped') await p.controller.close();
    else n.emit('timeUpdate', 31000);
    await h.settle();
  }
  const before = traffic.events(); assert.equal(before.at(-1), 'version');
  policy.networkAvailable = () => false;
  traffic.reply.resolve(); await p.controller.reports;
  assert.deepEqual(traffic.events(), before); assert.equal(p.reportMessage, '');
  const state = f.store.snapshot();
  if (event === 'Progress') assert.equal(state.onlineProgress[0].recovery, 'retry');
  if (event === 'Stopped') assert.deepEqual(state.positions.map(x => x.ticks), [310000000]);
});
for (const seconds of [5, 32, 115]) streamNetwork('offline stop keeps normalized position and history at ' + seconds, async policy => {
  const f = setup(), traffic = reportTraffic(f, 'none'), {p, n} = await f.start();
  n.emit('timeUpdate', seconds * 1000); await p.controller.reports;
  policy.networkAvailable = () => false;
  await p.controller.close(); await p.controller.reports;
  assert.deepEqual(traffic.events(), ['Start', 'Progress']);
  const state = f.store.snapshot(), ticks = seconds === 32 ? 320000000 : 0;
  assert.deepEqual(state.positions.map(x => x.ticks), [ticks]);
  assert.equal(state.positions[0].viewedAt, now);
  assert.equal(state.positions[0].item.UserData.Played, seconds === 115);
  assert.equal(state.syncAttempts, 0); assert.equal(state.syncNextAt, 0); assert.ok(!state.syncBlocked);
  if (seconds === 32) {
    policy.networkAvailable = () => true;
    for (let i = 0; i < 2; i++) await f.local.transfer(() => PendingSync.flush(f.client, f.store, async () => true));
    assert.deepEqual(traffic.calls.filter(x => x.event === 'Stopped').map(x => x.body), [{ItemId: f.item.Id, PositionTicks: ticks}]);
    assert.deepEqual(f.store.snapshot().positions, []);
  }
});
streamNetwork('offline stop surfaces storage failure and leaves the prior sample recoverable', async policy => {
  const f = setup(), traffic = reportTraffic(f, 'none');
  policy.networkAvailable = () => false;
  const revision = A.recordOnlineProgress(f.client, f.item, 35000);
  io.renameSync = (from, to) => { if (path.basename(to) === 'experience.json') throw Error('fixture storage'); return rename(from, to); };
  try {
    await assert.rejects(A.reportPlaybackStop(f.client, f.item, 35000, 120000, () =>
      f.client.report('Stopped', f.item.Id, 'source', 'live-session', 35, true), revision), /fixture storage/);
  } finally { io.renameSync = rename; }
  assert.deepEqual(traffic.events(), []);
  assert.equal(f.store.snapshot().onlineProgress[0].recovery, 'retry');
});
streamNetwork('a late stop acknowledgement remains final after disconnect', async policy => {
  const f = setup(), traffic = reportTraffic(f, 'Stopped'), {p, n} = await f.start();
  n.emit('timeUpdate', 37000); await p.controller.reports;
  await p.controller.close(); await h.settle();
  assert.deepEqual(traffic.events(), ['Start', 'Progress', 'Stopped']);
  assert.equal(f.store.snapshot().positions.length, 1);
  policy.networkAvailable = () => false;
  traffic.reply.resolve(); await p.controller.reports;
  assert.deepEqual(f.store.snapshot().positions, []);
});
for (const mode of ['disabled', 'unknown']) streamNetwork('stream requests remain online when ' + mode, async policy => {
  const f = setup(), traffic = reportTraffic(f, 'none');
  policy.publish({...policy.snapshot(), autoCache: mode !== 'disabled'});
  policy.networkAvailable = () => { if (mode === 'unknown') throw Error('probe'); return false; };
  const {p, n} = await f.start();
  n.emit('timeUpdate', 44000); await p.controller.reports;
  await p.controller.close(); await p.controller.reports;
  assert.deepEqual(traffic.events(), ['Start', 'Progress', 'Stopped']);
  assert.deepEqual(f.store.snapshot().positions, []);
});

function changeOwner(f, change) {
  if (change === 'store') A.useClient(f.client);
  else if (change === 'client') reopen(f);
  else if (change === 'address') f.client.session.server = 'https://unrelated.invalid';
  else if (change === 'session') f.client.session = {...f.client.session};
  else f.client.session[change] = 'changed';
}
for (const change of ['token', 'deviceId', 'userId', 'serverId', 'session', 'address', 'store', 'client']) {
  test('report owner changes during start and queued progress ' + change, async () => {
    const f = setup(), traffic = reportTraffic(f, 'Start'), {p, n} = await f.start();
    assert.deepEqual(traffic.events(), ['Start']);
    n.emit('timeUpdate', 32000); await h.settle();
    changeOwner(f, change);
    const original = file(f.local, 'experience'), next = A.experience.snapshot();
    now += 6000; n.emit('timeUpdate', 49000); await p.controller.close();
    traffic.reply.resolve(); await p.controller.reports;
    const ending = change === 'store' || change === 'client';
    assert.deepEqual(traffic.events(), ending ? ['Start', 'Stopped'] : ['Start']);
    if (ending) assert.equal(traffic.calls.at(-1).body.PlaySessionId, 'live-session');
    assert.equal(file(f.local, 'experience'), original); assert.deepEqual(A.experience.snapshot(), next);
  });
}
for (const event of ['Start', 'Progress', 'Stopped']) {
  for (const change of ['token', 'client']) test('report owner version wait ' + event + ' ' + change, async () => {
    const f = setup(), traffic = reportTraffic(f, 'version');
    if (event === 'Start') f.client.versionResolved = false;
    const {p, n} = await f.start();
    if (event !== 'Start') {
      await p.controller.reports;
      f.client.versionResolved = false;
      if (event === 'Progress') n.emit('timeUpdate', 33000);
      else await p.controller.close();
      await h.settle();
    }
    assert.equal(traffic.events().at(-1), 'version');
    changeOwner(f, change);
    const before = traffic.events(), state = A.experience.snapshot();
    traffic.reply.resolve(); await p.controller.reports;
    const originalStop = event === 'Stopped' && change === 'client';
    assert.deepEqual(traffic.events(), originalStop ? [...before, 'Stopped'] : before);
    assert.deepEqual(A.experience.snapshot(), state);
  });
}
for (const event of ['Progress', 'Stopped']) {
  for (const code of [204, 403, 503]) test('report owner late ' + event + ' response ' + code, async () => {
    const f = setup(), traffic = reportTraffic(f, event, code), {p, n} = await f.start();
    n.emit('timeUpdate', 38000); await h.settle();
    if (event === 'Stopped') { await p.controller.close(); await h.settle(); }
    assert.equal(traffic.events().at(-1), event);
    if (event === 'Progress' && code === 204) f.store.update(s => { s.onlineProgress[0].recovery = 'retry'; });
    const before = file(f.local, 'experience'), message = p.reportMessage;
    changeOwner(f, 'deviceId'); traffic.reply.resolve(); await p.controller.reports;
    assert.equal(file(f.local, 'experience'), before); assert.equal(p.reportMessage, message);
  });
}
test('report owner changes behind account transfer before stop', async () => {
  const f = setup(), gate = hold(), busy = f.local.transfer(() => gate.promise);
  const {p, n} = await f.start(); n.emit('timeUpdate', 39000); await p.controller.reports;
  await p.controller.close(); await h.settle();
  const state = file(f.local, 'experience');
  changeOwner(f, 'token'); gate.resolve(); await busy; await p.controller.reports;
  assert.deepEqual(f.reports.map(v => v.event), ['', 'Progress']); assert.equal(file(f.local, 'experience'), state);
});
test('report owner follows the verified backup after a failed Start without replaying it', async () => {
  const f = setup(), backup = 'https://backup.invalid/alt';
  f.client.session.addresses = [f.client.session.server, backup];
  const traffic = reportTraffic(f, 'Start', 503), {p, n} = await f.start();
  n.emit('timeUpdate', 41000); traffic.reply.resolve(); await p.controller.reports;
  await p.controller.close(); await p.controller.reports;
  assert.equal(f.client.session.server, backup);
  assert.deepEqual(traffic.events(), ['Start', 'version', 'Progress', 'Stopped']);
  assert.ok(traffic.calls.slice(1).every(row => row.host === 'backup.invalid'));
  assert.equal(f.local.snapshot().items[0].UserData.PlaybackPositionTicks, 410000000);
});
for (const change of ['token', 'store']) test('report owner rejects late local file callbacks ' + change, async () => {
  const f = setup(), route = A.downloadPlayback(A.downloads[0]);
  const {p, n} = await fixture.start(route); players.push(p);
  changeOwner(f, change); const before = file(f.local, 'experience');
  now += 6000; n.emit('timeUpdate', 42000); await h.settle(); await p.controller.close(); await p.controller.reports;
  assert.deepEqual(f.reports, []); assert.equal(file(f.local, 'experience'), before);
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
