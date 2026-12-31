// Real queue, client, file selection and page methods. HTTP and media engines are fixtures.
const fs = require('node:fs');
const path = require('node:path');
const f = require('./catalog-contract-fixture.cjs').make('episode-mixed-queue');
const { assert, h, A, client, response, page, movie, observed } = f;
const { NetworkPolicy } = h.load('utils/NetworkOptions.ts');
const { Detail } = h.load('pages/Detail.ets');
const { downloadDetailRoute } = h.load('service/DetailData.ets');
const tests = [], test = (name, action) => tests.push({ name, action });
const episode = (n, extra = {}) => movie('e' + n, {
  Type: 'Episode', SeriesId: 'show', SeasonId: 'season', ParentIndexNumber: 1, IndexNumber: n, ...extra
});
function save(n, version = 'A') {
  const item = episode(n), id = version + n;
  const file = path.join(A.local.directory, id + '.mp4');
  fs.writeFileSync(file, id);
  fs.writeFileSync(file + '.srt', '1\n00:00:00,000 --> 00:00:01,000\n' + id);
  const record = { id: item.Id, item, state: 'complete', path: file, sourceName: version, mediaSourceId: id,
    subtitles: [{ index: 1, title: id, language: 'eng', state: 'ready', path: file + '.srt' }] };
  A.downloads.push(record);
  return record;
}
function supply(items) {
  f.provider(url => {
    if (url.pathname.endsWith('/NextUp')) return response(page([items[0]]));
    if (url.pathname.endsWith('/PlaybackInfo')) {
      const id = url.pathname.split('/').at(-2);
      return response({ PlaySessionId: 'play-' + id, MediaSources: [{ Id: 'source-' + id, Container: 'mp4' }] });
    }
    if (url.pathname.endsWith('/Episodes')) {
      const start = Number(url.searchParams.get('startIndex'));
      return response(page(items.slice(start, start + 2), items.length));
    }
    return response({}, 404);
  });
}
const requests = () => f.requests().map(r => r.url.pathname);
const streams = () => requests().filter(p => p.endsWith('/PlaybackInfo')).map(p => p.split('/').at(-2));
for (const version of ['10.8.9', '10.10.0']) {
  test('online to local to online both ways ' + version, async check => {
    client(version);
    const file = save(2);
    supply([episode(1), episode(2, { MediaSources: [] }), episode(3)]);
    const a = await A.detailPlayback(episode(1));
    const b = await A.nextPlayback(a), c = await A.nextPlayback(b);
    const d = await A.previousPlayback(c), e = await A.previousPlayback(d);
    const end = await A.nextPlayback(c);
    check(() => {
      assert.deepEqual([a, b, c, d, e].map(r => r.item.Id), ['e1', 'e2', 'e3', 'e2', 'e1']);
      assert.deepEqual(streams(), ['e1', 'e3', 'e1']);
      for (const route of [b, d]) {
        assert.equal(route.offline, true);
        assert.equal(route.filePath, file.path);
        assert.equal(route.subtitles[0].path, file.subtitles[0].path);
        assert.equal(route.playSessionId, '');
      }
      assert.equal(c.offline, false);
      assert.equal(c.playSessionId, 'play-e3');
      assert.equal(c.filePath, '');
      assert.deepEqual(c.subtitles, []);
      assert.equal(end, undefined);
    });
  });
  for (const type of ['Series', 'Season', 'Episode']) test('downloaded first item via ' + type + ' ' + version, async check => {
    client(version);
    const first = save(1, 'B');
    save(2);
    const second = save(2, 'B');
    supply([episode(1), episode(2), episode(3)]);
    const parent = type === 'Series' ? movie('show', { Type: type }) : movie('season', { Type: type, SeriesId: 'show' });
    const a = await A.detailPlayback(type === 'Episode' ? episode(1) : parent);
    const b = await A.nextPlayback(a), c = await A.nextPlayback(b);
    check(() => {
      assert.equal(a.filePath, first.path);
      assert.equal(b.filePath, second.path);
      assert.equal(b.mediaSourceId, 'B2');
      assert.match(fs.readFileSync(b.subtitles[0].path, 'utf8'), /B2$/);
      assert.equal(c.mediaSourceId, 'source-e3');
      assert.deepEqual(streams(), ['e3']);
    });
  });
}
for (const mode of ['download', 'selected file', 'old route', 'cached', 'manual', 'no network']) {
  test('local queue never requests missing media via ' + mode, async check => {
    client();
    const file = save(1);
    save(2);
    A.snapshot = h.snapshot([episode(1), episode(2), episode(3)]);
    const route = mode === 'download' ? A.downloadPlayback(file) :
      await A.detailPlayback(episode(1), '', mode === 'cached', false, mode === 'selected file' ? file.path : '');
    if (mode === 'old route') delete route.onlineEpisodeQueue;
    if (mode === 'manual') A.experience.update(s => { s.offline = true; });
    const network = NetworkPolicy.networkAvailable;
    if (mode === 'no network') NetworkPolicy.networkAvailable = () => false;
    try {
      const next = await A.nextPlayback(route);
      const result = await observed(A.nextPlayback(next));
      check(() => {
        assert.equal(next.mediaSourceId, 'A2');
        assert.equal(result.error?.message, 'next_not_downloaded');
        assert.deepEqual(requests(), []);
      });
    } finally { NetworkPolicy.networkAvailable = network; }
  });
}
for (const mode of ['refresh', 'removed', 'other source']) test('download detail online ' + mode, async check => {
  const active = client();
  const record = save(1);
  active.detail = async () => episode(1, { MediaSources: [{ Id: 'A1' }, { Id: 'other' }] });
  supply([episode(1), episode(2)]);
  h.setRoute(downloadDetailRoute(record));
  const p = new Detail(), router = h.platform.get('@ohos.router'), push = router.pushUrl;
  let route;
  router.pushUrl = async value => { route = value.params; };
  try {
    p.locked = false;
    await p.aboutToAppear();
    if (mode === 'removed') A.downloads = [];
    if (mode === 'other source') {
      p.sourceId = 'other';
      f.provider(() => response({ MediaSources: [{ Id: 'other' }] }));
    }
    await p.play();
    const next = mode === 'refresh' && route ? await A.nextPlayback(route) : undefined;
    check(() => {
      assert.ok(p.loaded && !p.usingCache);
      if (mode === 'other source') {
        assert.equal(route.mediaSourceId, 'other');
        assert.equal(route.offline, false);
        assert.deepEqual(streams(), ['e1']);
        return;
      }
      if (mode === 'removed') assert.equal(route, undefined);
      else assert.equal(route.filePath, record.path);
      assert.equal(next, undefined);
      assert.deepEqual(requests(), []);
    });
  } finally { router.pushUrl = push; p.aboutToDisappear(); }
});
for (const [mode, reason] of [
  [401, 'login_expired'], [403, 'permission_denied'], [408, 'http_failed:408'],
  ['denied', 'play_not_allowed'], ['duplicate', 'episode_queue_failed'], ['partial', 'http_failed:503'],
  ['disabled', 'http_failed:503'], ['no neighbour', 'http_failed:503'], ['unavailable', '']
]) test('local file keeps server boundary on ' + mode, async check => {
  client();
  save(1);
  if (mode !== 'no neighbour') save(2);
  const route = await A.detailPlayback(episode(1));
  f.provider(url => {
    if (mode === 'denied') return response(page([episode(1), episode(2, { PlayAccess: 'None' })]));
    if (mode === 'duplicate') return response(page([episode(1), episode(1)]));
    if (mode === 'partial' && url.searchParams.get('startIndex') === '0') {
      return response(page([episode(1), episode(2, { PlayAccess: 'None' })], 3));
    }
    return response({}, typeof mode === 'number' ? mode : 503);
  });
  const saved = NetworkPolicy.snapshot();
  if (mode === 'disabled') NetworkPolicy.publish({ ...saved, autoCache: false });
  try {
    const result = await observed(A.nextPlayback(route));
    check(() => {
      if (reason) assert.equal(result.error?.message, reason);
      else assert.equal(result.value?.mediaSourceId, 'A2');
      assert.equal(requests().length, mode === 'partial' ? 2 : 1);
      assert.deepEqual(streams(), []);
    });
  } finally { NetworkPolicy.publish(saved); }
});
for (const version of ['10.8.9', '10.10.0']) test('local fallback repositions a moved episode and then resumes online ' + version, async check => {
  client(version);
  const start = save(1), stale = save(2), moved = save(3);
  const group = { SeriesId: 'new-show', SeasonId: 'new-season' };
  Object.assign(moved.item, group);
  const route = await A.detailPlayback(start.item);
  A.snapshot = h.snapshot([episode(1, group)]);
  f.provider(() => response({}, 503));
  const local = await A.nextPlayback(route);
  const calls = requests().length;
  supply([episode(3, group), episode(4, group)]);
  const online = await A.nextPlayback(local);
  check(() => {
    assert.equal(calls, 1); assert.equal(local.onlineEpisodeQueue, true);
    assert.notEqual(local.filePath, stale.path); assert.equal(local.filePath, moved.path);
    assert.equal(online.item.Id, 'e4'); assert.deepEqual(streams(), ['e4']);
  });
});
// Drop connectivity while the last page is in flight. The previous cache contains a different neighbor.
for (const version of ['10.8.9', '10.10.0']) for (const direction of ['nextPlayback', 'previousPlayback']) {
  for (const source of ['stream', 'file']) test('complete page survives disconnect ' + version + ' ' + direction + ' ' + source, async check => {
    client(version);
    const forward = direction === 'nextPlayback', from = forward ? 1 : 4, to = forward ? 4 : 1;
    if (source === 'file') save(from, 'B');
    supply([episode(from)]);
    const start = await A.detailPlayback(episode(from));
    save(2);
    const first = save(3), second = save(3, 'B');
    const selected = source === 'file' ? second : first;
    A.snapshot = h.snapshot([episode(1), episode(2), episode(4)]);
    const fresh = episode(3, { Name: 'Fresh', MediaSources: [{ Id: 'remote' }] });
    const items = [episode(1), fresh, episode(4)];
    const gate = h.deferred(), probe = NetworkPolicy.networkAvailable;
    f.provider(url => url.searchParams.get('startIndex') === '0' ? response(page(items.slice(0, 2), 3)) : gate.promise);
    try {
      const pending = observed(A[direction](start)); await f.settle();
      NetworkPolicy.networkAvailable = () => false;
      gate.resolve(response(page([items[2]], 3)));
      const result = await pending, local = result.value;
      const before = requests();
      NetworkPolicy.networkAvailable = () => true;
      supply(items);
      const last = local && await A[direction](local);
      check(() => {
        assert.ifError(result.error);
        assert.equal(before.filter(p => p.endsWith('/Episodes')).length, 2);
        assert.equal(local.item.Name, 'Fresh');
        assert.equal(local.filePath, selected.path);
        assert.equal(local.subtitles[0].path, selected.subtitles[0].path);
        assert.equal(local.onlineEpisodeQueue, true);
        assert.deepEqual(local.sources, []);
        assert.equal(last.item.Id, 'e' + to); assert.equal(last.offline, false);
        assert.deepEqual(streams(), source === 'file' ? ['e' + to] : ['e' + from, 'e' + to]);
      });
    } finally { NetworkPolicy.networkAvailable = probe; }
  });
}
for (const [mode, reason] of [
  ['manual', 'offline_mode_enabled'], ['partial', 'offline_mode_enabled'], ['denied', 'play_not_allowed'],
  ['file denied', 'play_not_allowed'], ['missing', 'next_not_downloaded'], ['deleted', 'next_not_downloaded'],
  ['duplicate', 'episode_queue_failed'], ['account', 'login_required'], ['cancel', 'playback_cancelled'],
  ['end', undefined]
]) test('final episode page enforces ' + mode + ' on disconnect', async check => {
  client();
  const file = mode === 'missing' ? undefined : save(2);
  if (mode === 'file denied') file.item.PlayAccess = 'None';
  save(3);
  A.snapshot = h.snapshot([episode(1), episode(2), episode(3)]);
  const gate = h.deferred(), probe = NetworkPolicy.networkAvailable;
  f.provider(() => gate.promise);
  let current = true;
  const job = observed(A.nextPlayback({ item: episode(1), offline: false }, { current: () => current }));
  await f.settle();
  try {
    if (mode === 'manual') A.experience.update(s => { s.offline = true; });
    if (mode === 'account') h.activate('replacement');
    if (mode === 'cancel') current = false;
    if (mode === 'deleted') fs.unlinkSync(file.path);
    NetworkPolicy.networkAvailable = () => false;
    const target = mode === 'duplicate' ? episode(1) : episode(2, mode === 'denied' ? { PlayAccess: 'None' } : {});
    const items = mode === 'end' ? [episode(1)] : [episode(1), target, episode(3)];
    gate.resolve(response(page(items, mode === 'partial' ? 4 : items.length)));
    const result = await job;
    check(() => {
      assert.equal(result.error?.message, reason); assert.equal(result.value, undefined);
      assert.equal(requests().length, 1); assert.deepEqual(streams(), []);
    });
  } finally { NetworkPolicy.networkAvailable = probe; }
});
for (const type of ['Series', 'Season', 'virtual']) for (const mode of ['disconnect', 'manual']) {
  test('complete initial catalog ' + type + ' ' + mode, async check => {
    client();
    const local = save(2);
    const start = type === 'Series' ? movie('show', { Type: type }) : type === 'Season' ?
      movie('season', { Type: type, SeriesId: 'show' }) : episode(1, { MissingEpisode: true });
    const gate = h.deferred(), probe = NetworkPolicy.networkAvailable;
    f.provider(url => url.pathname.endsWith('/NextUp') ? response(page([episode(2)])) : gate.promise);
    const pending = observed(A.detailPlayback(start));
    await f.settle();
    try {
      if (mode === 'manual') A.experience.update(s => { s.offline = true; });
      else NetworkPolicy.networkAvailable = () => false;
      const items = [episode(2), episode(3)];
      gate.resolve(response(page(type === 'virtual' ? [episode(1, { LocationType: 'Virtual' }), ...items] : items)));
      const result = await pending, before = requests();
      NetworkPolicy.networkAvailable = () => true;
      supply(items);
      const last = result.value && mode !== 'manual' && await A.nextPlayback(result.value);
      check(() => {
        assert.equal(before.length, type === 'Series' ? 2 : 1);
        if (mode === 'manual') { assert.equal(result.error?.message, 'offline_mode_enabled'); return; }
        assert.ifError(result.error);
        assert.equal(result.value.filePath, local.path);
        assert.equal(result.value.onlineEpisodeQueue, true);
        assert.deepEqual(result.value.sources, []);
        assert.equal(last.mediaSourceId, 'source-e3');
        assert.deepEqual(streams(), ['e3']);
      });
    } finally { NetworkPolicy.networkAvailable = probe; }
  });
}
for (const mode of ['503', 'disconnected']) test('online queue resumes after ' + mode, async check => {
  client();
  save(1);
  save(2, 'B');
  const first = await A.detailPlayback(episode(1));
  const network = NetworkPolicy.networkAvailable;
  if (mode === 'disconnected') NetworkPolicy.networkAvailable = () => false;
  f.provider(() => response({}, 503));
  let second;
  try { second = await A.nextPlayback(first); }
  finally { NetworkPolicy.networkAvailable = network; }
  const count = requests().length;
  supply([episode(1), episode(2), episode(3)]);
  const third = await A.nextPlayback(second);
  check(() => {
    assert.equal(count, mode === '503' ? 1 : 0);
    assert.equal(second.mediaSourceId, 'B2');
    assert.equal(third.mediaSourceId, 'source-e3');
    assert.deepEqual(streams(), ['e3']);
  });
});
for (const phase of ['page', 'stream']) for (const mode of ['account', 'offline']) {
  test('late ' + phase + ' after switching ' + mode, async check => {
    client();
    save(1);
    const route = await A.detailPlayback(episode(1));
    const pending = h.deferred();
    f.provider(url => phase === 'page' || url.pathname.endsWith('/PlaybackInfo') ? pending.promise :
      response(page([episode(1), episode(2)])));
    const task = observed(A.nextPlayback(route));
    await f.settle();
    const count = requests().length;
    if (mode === 'account') h.activate('other');
    else A.experience.update(s => { s.offline = true; });
    pending.resolve(response(phase === 'page' ? page([episode(1)], 2) : { MediaSources: [{ Id: 'e2' }] }));
    const result = await task;
    check(() => {
      assert.equal(count, phase === 'page' ? 1 : 2);
      assert.equal(requests().length, count);
      assert.equal(result.error?.message, mode === 'account' ? 'login_required' : 'offline_mode_enabled');
    });
  });
}

for (const version of ['10.8.9', '10.10.0']) for (const direction of ['nextPlayback', 'previousPlayback']) {
  test('stream crosses a season boundary via a download on 503 and rejoins online ' + direction + ' ' + version, async check => {
    client(version);
    const forward = direction === 'nextPlayback';
    const group = { SeasonId: 'season-2', ParentIndexNumber: 2 };
    const items = [episode(1), episode(2, forward ? group : {}), episode(3, group)];
    const local = save(2, 'B');
    local.item = items[1];
    supply(items);
    const start = await A.detailPlayback(items[forward ? 0 : 2]);
    f.provider(() => response({}, 503));
    const middle = await A[direction](start);
    const beforeRecovery = requests();
    supply(items);
    const last = await A[direction](middle);
    check(() => {
      assert.equal(start.offline, false);
      assert.equal(middle.onlineEpisodeQueue, true);
      assert.equal(middle.filePath, local.path);
      assert.equal(middle.offline, true);
      assert.equal(middle.subtitles[0].path, local.subtitles[0].path);
      assert.deepEqual(middle.sources, []);
      assert.equal(middle.playSessionId, '');
      assert.equal(beforeRecovery.length, 2);
      assert.ok(beforeRecovery[1].endsWith('/Episodes'));
      assert.equal(last.offline, false);
      assert.equal(last.item.Id, forward ? 'e3' : 'e1');
      assert.deepEqual(streams(), forward ? ['e1', 'e3'] : ['e3', 'e1']);
    });
  });
}
for (const [mode, reason] of [
  [401, 'login_expired'], [403, 'permission_denied'], [408, 'http_failed:408'],
  ['disabled', 'http_failed:503'], ['partial', 'http_failed:503'], ['invalid', 'episode_queue_failed'],
  ['denied', 'play_not_allowed'], ['file denied', 'play_not_allowed'], ['missing', 'http_failed:503'],
  ['unavailable', 'http_failed:503'], ['no neighbor', 'http_failed:503']
]) test('stream fallback respects ' + mode, async check => {
  client();
  const route = { item: episode(1), offline: false };
  const cached = episode(2, mode === 'denied' ? { PlayAccess: 'None' } : {});
  if (mode !== 'no neighbor') {
    A.snapshot = h.snapshot([episode(1), cached, episode(3)]);
    save(3);
    if (mode !== 'unavailable') {
      const local = save(2);
      if (mode === 'missing') fs.unlinkSync(local.path);
      if (mode === 'file denied') local.item.PlayAccess = 'None';
    }
  }
  f.provider(url => {
    if (mode === 'invalid') return response(page([episode(1), episode(1)]));
    if (mode === 'partial' && url.searchParams.get('startIndex') === '0') {
      return response(page([episode(1), episode(2, { PlayAccess: 'None' })], 3));
    }
    return response({}, typeof mode === 'number' ? mode : 503);
  });
  const policy = NetworkPolicy.snapshot();
  if (mode === 'disabled') NetworkPolicy.publish({ ...policy, autoCache: false });
  try {
    const result = await observed(A.nextPlayback(route));
    check(() => {
      assert.equal(result.error?.message, reason);
      assert.equal(requests().length, mode === 'partial' ? 2 : 1);
      assert.deepEqual(streams(), []);
    });
  } finally { NetworkPolicy.publish(policy); }
});
for (const [mode, reason] of [['account', 'login_required'], ['cancel', 'playback_cancelled'], ['manual', 'offline_mode_enabled']]) {
  test('obsolete stream lookup cannot open a saved episode after ' + mode, async check => {
    client();
    save(2);
    const pending = h.deferred();
    f.provider(() => pending.promise);
    let active = true;
    const task = observed(A.nextPlayback({ item: episode(1), offline: false }, { current: () => active }));
    await f.settle();
    if (mode === 'account') h.activate('other');
    if (mode === 'cancel') active = false;
    if (mode === 'manual') A.experience.update(s => { s.offline = true; });
    pending.resolve(response({}, 503));
    const result = await task;
    check(() => {
      assert.equal(result.error?.message, reason);
      assert.equal(requests().length, 1);
    });
  });
}

for (const mode of ['off', 'server off', 'on']) test('virtual episode on disconnect respects ' + mode, async check => {
  const active = client();
  const local = save(2), probe = NetworkPolicy.networkAvailable;
  A.experience.update(s => { s.autoNextMode = mode === 'server off' ? 'server' : mode; s.serverAutoNext = false; });
  let reads = 0;
  active.autoNextEnabled = async () => { reads++; return true; };
  f.provider(() => {
    NetworkPolicy.networkAvailable = () => false;
    return response(page([episode(1, { LocationType: 'Virtual' }), episode(2)]));
  });
  try {
    const result = await observed(A.detailPlayback(episode(1, { MissingEpisode: true })));
    check(() => {
      assert.equal(reads, 0); assert.equal(requests().length, 1);
      if (mode === 'on') assert.equal(result.value?.filePath, local.path);
      else assert.equal(result.error?.message, 'no_playable_episode');
    });
  } finally { NetworkPolicy.networkAvailable = probe; }
});
for (const mode of ['manual', 'disconnected']) test('initial queue cannot start a late stream after ' + mode, async check => {
  client();
  const gate = h.deferred(), probe = NetworkPolicy.networkAvailable;
  f.provider(url => url.pathname.endsWith('/Episodes') ? response(page([episode(1)])) : gate.promise);
  const task = observed(A.detailPlayback(movie('season', { Type: 'Season', SeriesId: 'show' })));
  await f.settle();
  try {
    if (mode === 'manual') A.experience.update(s => { s.offline = true; });
    else NetworkPolicy.networkAvailable = () => false;
    gate.resolve(response({ MediaSources: [{ Id: 'remote' }] }));
    const result = await task;
    check(() => {
      assert.deepEqual(streams(), ['e1']);
      assert.equal(result.value, undefined); assert.equal(result.error?.message, 'offline_mode_enabled');
    });
  } finally { NetworkPolicy.networkAvailable = probe; }
});

// Use the player fixture's separate SDK runtime. Restore the real preference reader after reset.
const player = require('./player-regression.test.cjs');
const service = player.AppService, loadAutoNext = service.loadAutoNext;
for (const mode of ['server on', 'server off', 'download', 'stream first', 'stream outage', 'final page disconnect']) test('completion through local file via ' + mode, async check => {
  player.reset();
  service.loadAutoNext = loadAutoNext;
  const file = path.join(player.directory, 'second.mp4');
  fs.writeFileSync(file, 'media');
  const item = player.episode('e2', 1, 2);
  const record = { id: item.Id, item, state: 'complete', path: file, mediaSourceId: 'saved' };
  service.downloads = [record];
  const calls = [];
  const policy = player.load('utils/NetworkOptions.ts').NetworkPolicy, probe = policy.networkAvailable;
  const streamFirst = mode === 'stream first' || mode === 'stream outage' || mode === 'final page disconnect';
  service.client.autoNextEnabled = async () => { calls.push('preference'); return mode === 'server on' || streamFirst; };
  let outage = mode === 'stream outage';
  service.client.episodePage = async () => {
    calls.push('episodes');
    if (outage) { outage = false; throw Error('http_503'); }
    if (mode === 'final page disconnect' && calls.length === 2) policy.networkAvailable = () => false;
    return page([player.episode('e1', 1, 1), item, player.episode('e3', 1, 3)]);
  };
  service.client.playbackInfo = async id => { calls.push(id); return { MediaSources: [{ Id: 'third' }] }; };
  service.client.report = async () => {};
  const route = mode === 'download' ? service.downloadPlayback(record) :
    streamFirst ? player.route() : await service.detailPlayback(item);
  const stop = service.recordOfflineStop, savePosition = service.recordOfflinePosition;
  const router = player.platform.get('@ohos.router'), back = router.back;
  let exits = 0;
  router.back = () => { exits++; };
  service.recordOfflineStop = current => { calls.push('stop-' + current.Id); };
  service.recordOfflinePosition = () => {};
  player.setRoute(route);
  const view = new player.Player();
  view.aboutToAppear();
  const system = view.system;
  try {
    await system.initialize();
    view.surfaceId = '123';
    await view.controller.open(route, '123');
    await player.settle();
    player.nativePlayers[0].change('completed');
    await f.settle();
    const middle = view.route.filePath;
    policy.networkAvailable = probe;
    if (streamFirst) {
      player.nativePlayers[1]?.change('completed');
      await f.settle();
    }
    const actual = calls.slice(), id = view.route.item.Id, state = view.state, count = exits;
    check(() => {
      if (mode === 'server on' || streamFirst) {
        if (streamFirst) assert.equal(middle, file);
        assert.deepEqual(actual, streamFirst ?
          ['preference', 'episodes', 'stop-e2', 'episodes', 'e3'] : ['preference', 'stop-e2', 'episodes', 'e3']);
        assert.equal(id, 'e3');
        assert.equal(state, 'playing');
        assert.equal(count, 0);
      } else {
        assert.deepEqual(actual, mode === 'download' ? ['stop-e2'] : ['preference', 'stop-e2']);
        assert.equal(id, 'e2');
        assert.equal(count, 1);
      }
    });
  } finally {
    policy.networkAvailable = probe;
    view.aboutToDisappear();
    await system.dispose();
    await player.settle();
    router.back = back;
    service.recordOfflineStop = stop;
    service.recordOfflinePosition = savePosition;
  }
});

if (require.main === module) {
  let finished = false;
  process.once('beforeExit', () => { if (!finished) process.exitCode = 1; });
  f.run(tests).then(() => { finished = true; }, error => { console.error(error); process.exitCode = 1; });
}
module.exports = tests;
