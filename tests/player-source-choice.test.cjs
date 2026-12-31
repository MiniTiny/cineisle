// SDK Select callbacks and actual playback orchestration. The engine and server are fixtures.
const assert = require('node:assert/strict');
const fs = require('node:fs'), path = require('node:path');
const h = require('./player-regression.test.cjs');
const { render, flat } = require('./brand-forms.test.cjs');
const { AppService: A } = h;
const { NetworkPolicy } = h.load('utils/NetworkOptions.ts');
const tests = [], test = (name, run) => tests.push([name, run]);
const settle = async () => { await h.settle(); await h.settle(); };
const movie = () => ({ Id: 'movie', Type: 'Movie', Name: 'Film' });
const episode = () => h.episode('e1', 1, 1);
function setup(item = movie()) {
  h.reset();
  const route = h.route(item);
  route.sources = structuredClone(route.sources);
  const file = path.join(h.directory, item.Id + '.mp4');
  fs.writeFileSync(file, 'local fixture');
  fs.writeFileSync(file + '.srt', '1\n00:00:16,000 --> 00:00:21,000\nlocal caption');
  const record = { id: item.Id, item: structuredClone(item), state: 'complete', mediaSourceId: 'source-b',
    sourceName: 'B', path: file,
    subtitles: [{ title: 'Local', language: 'en', state: 'ready', index: 20, path: file + '.srt' }] };
  A.downloads = [record];
  const client = A.client, reads = [];
  client.report = async () => {};
  client.playbackInfo = async id => {
    reads.push(id);
    return { MediaSources: route.sources.slice().reverse(), PlaySessionId: 'server-' + reads.length };
  };
  return { route, item, record, client, reads };
}
async function play(f, action) {
  h.setRoute(f.route);
  const stops = [], stop = A.recordOfflineStop, position = A.recordOfflinePosition;
  A.recordOfflineStop = (item, ms, duration, route) => { stops.push([item.Id, ms, route.filePath]); };
  A.recordOfflinePosition = () => {};
  const p = new h.Player();
  p.aboutToAppear();
  const system = p.system;
  try {
    await system.initialize();
    p.surfaceId = '123';
    await p.controller.open(f.route, p.surfaceId);
    await settle();
    p.options = true;
    const select = async row => { p.sourceMenu(p.menuRevision)(row); await settle(); };
    await action({ ...f, p, system, stops, select });
  } finally {
    p.aboutToDisappear();
    await system.dispose();
    await settle();
    A.recordOfflineStop = stop;
    A.recordOfflinePosition = position;
  }
}
for (const single of [true, false]) for (const paused of [false, true]) {
  test('movie starts locally and can switch to the same server ID, single=' + single + ', paused=' + paused, async () => {
    const f = setup();
    const sources = single ? f.route.sources.slice(1) : f.route.sources;
    const target = { ...f.item, MediaSources: sources };
    f.route = await A.detailPlayback(target, single ? '' : 'source-b');
    assert.equal(f.route.filePath, f.record.path);
    assert.equal(f.route.offline, true);
    assert.notEqual(f.route.onlineEpisodeQueue, true);
    assert.deepEqual(f.reads, []);
    await play(f, async ({ p, select, record, reads, stops }) => {
      assert.equal(p.hasSourceChoices(), true);
      assert.equal(p.sourceIndex(), sources.length);
      assert.deepEqual(p.sourceOptions().map(o => o.value), [...sources.map(s => s.Name), 'downloads · B']);
      assert.deepEqual(p.subtitles.map(t => t.key).filter(k => !k.startsWith('native:')), ['local:20']);
      await p.track('local:20', false);
      p.controller.seek(18000);
      await settle();
      assert.equal(p.subtitle, 'local caption');
      if (paused) await p.system.pause();
      await select(sources.length - 1);
      assert.deepEqual(reads, ['movie']);
      assert.equal(p.route.mediaSourceId, 'source-b');
      assert.equal(p.route.playSessionId, 'server-1');
      assert.equal(p.route.offline, false);
      assert.equal(p.route.filePath, '');
      assert.equal(p.subtitle, '');
      assert.equal(p.state, paused ? 'prepared' : 'playing');
      assert.deepEqual(stops, [['movie', 18000, record.path]]);
      assert.ok(h.nativePlayers[1].calls.some(c => c[0] === 'seek' && c[1] === 18000));
      await select(2);
      assert.equal(p.route.filePath, record.path);
      assert.equal(p.state, paused ? 'prepared' : 'playing');
      assert.equal(p.route.subtitles[0].path, record.subtitles[0].path);
      assert.deepEqual(reads, ['movie']);
    });
  });
}
for (const origin of ['download', 'file path', 'cached', 'manual', 'disconnected', 'no alternatives']) {
  test('movie local entry has no server choices from ' + origin, async () => {
    const f = setup(), network = NetworkPolicy.networkAvailable;
    const target = { ...f.item, MediaSources: origin === 'no alternatives' ? [] : f.route.sources };
    f.record.item.MediaSources = f.route.sources;
    const previous = A.experience;
    try {
      if (origin === 'manual') {
        const { ExperienceState } = h.load('utils/Experience.ts');
        const state = new ExperienceState();
        state.offline = true;
        A.experience = { snapshot: () => state };
      }
      if (origin === 'disconnected') NetworkPolicy.networkAvailable = () => false;
      const route = origin === 'download' ? A.downloadPlayback(f.record) :
        await A.detailPlayback(target, '', origin === 'cached', false, origin === 'file path' ? f.record.path : '');
      assert.equal(route.filePath, f.record.path);
      assert.deepEqual(route.sources, []);
      assert.equal(route.subtitles[0].path, f.record.subtitles[0].path);
      assert.deepEqual(f.reads, []);
    } finally { A.experience = previous; NetworkPolicy.networkAvailable = network; }
  });
}
for (const reason of ['removed', 'ambiguous', 'disconnected']) {
  test('automatic movie keeps playing the file when the server source is ' + reason, async () => {
    const f = setup(), network = NetworkPolicy.networkAvailable;
    const server = f.route.sources[1];
    f.route = await A.detailPlayback({ ...f.item, MediaSources: [server] });
    try {
      await play(f, async ({ p, select, reads, client }) => {
        client.playbackInfo = async id => {
          reads.push(id);
          return { MediaSources: reason === 'removed' ? [] : [server, server] };
        };
        if (reason === 'disconnected') NetworkPolicy.networkAvailable = () => false;
        await select(0);
        assert.equal(p.message, 'source_switch_failed');
        assert.equal(p.route.filePath, f.record.path);
        assert.equal(h.nativePlayers.length, 1);
        assert.deepEqual(reads, reason === 'disconnected' ? [] : ['movie']);
      });
    } finally { NetworkPolicy.networkAvailable = network; }
  });
}
for (const kind of ['server name', 'server container', 'download name', 'download metadata']) {
  test('rendered source selection expires on changed ' + kind, () => {
    const f = setup();
    const source = f.route.sources[1];
    const row = kind.startsWith('server') ? 1 : 2;
    if (kind === 'server container') { source.Name = ''; source.Container = 'mkv'; }
    if (kind === 'download metadata') {
      f.record.sourceName = '';
      f.record.item.MediaSources = [{ Id: 'source-b', Name: 'Original' }];
    }
    const calls = [];
    const renderPicker = () => {
      const ui = render('Player', {
        records: [f.record], route: f.route, alive: true, visible: true, locked: false, state: 'playing', options: true,
        introEnabled: false, trickplayEnabled: false, source: (index, copy) => calls.push([index, copy?.path])
      });
      const picker = flat(ui.roots).find(n => n.type === 'Select' && n.attrs.accessibilityText[0] === 'app.string.media_source');
      const label = picker.args[0][row].value;
      return { label, choose: () => picker.attrs.onSelect[0](row, label) };
    };
    const original = renderPicker();
    if (kind === 'server name') source.Name = 'Director cut';
    if (kind === 'server container') source.Container = 'mp4';
    if (kind === 'download name') f.record.sourceName = 'Director cut';
    if (kind === 'download metadata') f.record.item.MediaSources[0].Name = 'Director cut';
    original.choose();
    assert.deepEqual(calls, [], 'stale source label accepted');
    const updated = renderPicker();
    assert.notEqual(updated.label, original.label);
    updated.choose();
    assert.deepEqual(calls, [[row, row === 2 ? f.record.path : undefined]]);
  });
}
for (const row of [1, 2]) {
  test('source selection survives unchanged visible version at row ' + row, () =>
    play(setup(), async ({ p, record, route, reads }) => {
      const pick = p.sourceMenu(p.menuRevision);
      record.progress = 1;
      route.sources[1].Container = 'mp4';
      route.sources[0].Name = 'Renamed other version';
      pick(row);
      await settle();
      assert.equal(p.route.mediaSourceId, 'source-b');
      assert.equal(p.route.offline, row === 2);
      assert.deepEqual(reads, row === 2 ? [] : ['movie']);
    }));
}
test('SDK picker exposes one online movie version beside its automatic local copy', async () => {
  const f = setup();
  const route = await A.detailPlayback({ ...f.item, MediaSources: [f.route.sources[1]] });
  const calls = [];
  const ui = render('Player', {
    records: [f.record], route, alive: true, visible: true, locked: false, state: 'playing', options: true,
    introEnabled: false, trickplayEnabled: false, source: (row, record) => calls.push([row, record?.path])
  });
  const picker = flat(ui.roots).find(n => n.type === 'Select' && n.attrs.accessibilityText[0] === 'app.string.media_source');
  assert.ok(picker);
  assert.deepEqual(Array.from(picker.args[0], o => o.value), ['B', 'downloads · B']);
  assert.equal(picker.attrs.selected[0], 1);
  picker.attrs.onSelect[0](0, 'B');
  assert.deepEqual(calls, [[0, undefined]]);
});
test('only usable local files appear alongside the two server sources', () =>
  play(setup(), async ({ p, record, reads }) => {
    const { DownloadedMedia } = h.load('service/DownloadedMedia.ets');
    const publish = () => {};
    const previous = A.local;
    A.local = { directory: h.directory };
    DownloadedMedia.bind(publish);
    const refresh = () => DownloadedMedia.refresh('owner', h.directory, [record], true);
    try {
      record.progress = 1;
      const subtitle = record.subtitles[0];
      const file = path.join(h.directory, record.id + '.subtitle-' + subtitle.index + '.srt');
      fs.renameSync(subtitle.path, file);
      subtitle.path = file;
      refresh();
      assert.equal(p.sourceOptions().length, 3);
      const pick = p.sourceMenu(p.menuRevision);
      fs.unlinkSync(record.path);
      refresh();
      assert.equal(p.sourceOptions().length, 2);
      pick(2);
      await settle();
      assert.equal(p.route.offline, false);
      assert.deepEqual(reads, []);
      fs.writeFileSync(record.path, 'back');
      refresh();
      assert.equal(p.sourceOptions().length, 3);
    } finally {
      DownloadedMedia.unbind(publish);
      A.local = previous;
    }
  }));
for (const item of [movie, episode]) for (const paused of [false, true]) {
  test(item.name + ' switches between server and local copies with the same source, paused=' + paused,
    () => play(setup(item()), async ({ p, select, record, reads, stops }) => {
      h.nativePlayers[0].emit('timeUpdate', 17000);
      if (paused) await p.system.pause();
      await select(1);
      assert.equal(p.route.offline, false);
      assert.equal(p.route.mediaSourceId, 'source-b');
      assert.equal(p.route.playSessionId, 'server-1');
      assert.equal(p.sourceIndex(), 0);
      assert.deepEqual(reads, [record.id]);
      await select(0);
      assert.equal(h.nativePlayers.length, 2);
      await select(2);
      assert.equal(p.sourceIndex(), 2);
      assert.equal(p.route.filePath, record.path);
      assert.equal(p.route.offline, true);
      assert.equal(p.route.playSessionId, '');
      assert.equal(p.route.mediaSourceId, 'source-b');
      assert.equal(p.state, paused ? 'prepared' : 'playing');
      assert.deepEqual(reads, [record.id]);
      assert.deepEqual(p.subtitles.map(t => t.key).filter(k => !k.startsWith('native:')), ['local:20']);
      await p.track('local:20', false);
      p.controller.seek(18000);
      await settle();
      assert.equal(p.controller.snapshot().checkpoint, 18000);
      assert.equal(p.subtitle, 'local caption');
      await select(2);
      assert.equal(h.nativePlayers.length, 3);
      await select(0);
      assert.equal(p.route.offline, false);
      assert.equal(p.route.playSessionId, 'server-2');
      assert.equal(p.route.mediaSourceId, 'source-b');
      assert.equal(p.sourceIndex(), 0);
      assert.equal(p.state, paused ? 'prepared' : 'playing');
      assert.equal(p.subtitle, '');
      assert.deepEqual(p.route.subtitles, []);
      assert.deepEqual(reads, [record.id, record.id]);
      assert.deepEqual(stops, [[record.id, 18000, record.path]]);
      for (const [i, ms] of [[1, 17000], [2, 17000], [3, 18000]]) {
        const calls = h.nativePlayers[i].calls;
        assert.ok(calls.some(c => c[0] === 'seek' && c[1] === ms));
        assert.equal(calls.some(c => c[0] === 'play'), !paused);
      }
    }));
}
for (const item of [movie, episode]) {
  for (const direction of ['server to server', 'server to file', 'file to server']) {
    test('source handoff samples the running clock: ' + item.name + ' ' + direction, () =>
      play(setup(item()), async ({ p, client, route, select, stops, record }) => {
        const offline = direction === 'file to server';
        if (offline) await select(2);
        const old = h.nativePlayers.at(-1), stopped = [];
        client.report = async (event, id, source, session, seconds) => {
          if (event === 'Stopped') stopped.push([source, seconds]);
        };
        old.emit('timeUpdate', 17000);
        await settle();
        old.currentTime = 18000;
        if (direction === 'server to file') {
          old.currentTime = 19250;
          await select(2);
        } else {
          const gate = h.deferred();
          client.playbackInfo = () => gate.promise;
          const switching = p.source(offline ? 0 : 1);
          await settle();
          assert.equal(p.busy, true);
          old.currentTime = 19250;
          gate.resolve({ MediaSources: route.sources, PlaySessionId: 'live' });
          await switching;
          await settle();
        }
        const next = h.nativePlayers.at(-1);
        assert.notEqual(next, old);
        assert.deepEqual(next.calls.filter(c => c[0] === 'seek'), [['seek', 19250]]);
        await p.controller.reports;
        if (offline) assert.deepEqual(stops, [[record.id, 19250, record.path]]);
        else assert.deepEqual(stopped, [['source-a', 19.25]]);
        assert.equal(next.state, 'playing');
      }));
  }
}
for (const action of ['pause', 'play', 'play then pause', 'pause then play']) {
  test('source handoff honors an unacknowledged ' + action, () =>
    play(setup(episode()), async ({ p, client, route }) => {
      const old = h.nativePlayers[0], gate = h.deferred(), native = h.deferred();
      old.emit('timeUpdate', 17000);
      if (action.startsWith('play')) await p.controller.pausePlayback();
      client.playbackInfo = () => gate.promise;
      const switching = p.source(1);
      await settle();
      assert.equal(p.busy, true);
      old.pause = async () => { await native.promise; old.change('paused'); };
      old.playWait = native.promise;
      const operations = [];
      for (const command of action.split(' then ')) {
        operations.push(command === 'play' ? p.controller.play() : p.controller.pausePlayback());
        await settle();
      }
      assert.equal(p.state, action.startsWith('play') ? 'paused' : 'playing');
      gate.resolve({ MediaSources: route.sources, PlaySessionId: 'new' });
      await switching;
      await settle();
      const next = h.nativePlayers[1];
      const before = next.state;
      native.resolve();
      await Promise.all(operations);
      await settle();
      const paused = action.endsWith('pause');
      assert.equal(before, paused ? 'prepared' : 'playing');
      assert.equal(next.state, before);
      assert.equal(next.calls.filter(c => c[0] === 'play').length, paused ? 0 : 1);
      assert.equal(p.state, before);
    }));
}
for (const clock of [NaN, Infinity, -1, 9000, 60001, 'throw', 'paused']) {
  test('source handoff ignores stale or invalid clocks: ' + clock, () =>
    play(setup(), async ({ p, select }) => {
      const old = h.nativePlayers[0];
      old.emit('timeUpdate', 17000);
      if (clock === 'paused') await p.controller.pausePlayback();
      if (clock === 'throw') Object.defineProperty(old, 'currentTime', { get() { throw Error('unavailable'); } });
      else old.currentTime = clock === 'paused' ? 20000 : clock;
      await select(2);
      assert.deepEqual(h.nativePlayers[1].calls.filter(c => c[0] === 'seek'), [['seek', 17000]]);
      assert.equal(p.state, clock === 'paused' ? 'prepared' : 'playing');
    }));
}
for (const target of [42375, 0]) for (const paused of [false, true]) {
  test('pending seek survives a switch to a download, target=' + target + ', paused=' + paused,
    () => play(setup(), async ({ p, select, record, client }) => {
      const stopped = [];
      client.report = async (event, id, source, session, seconds) => {
        if (event === 'Stopped') stopped.push([source, seconds]);
      };
      const old = h.nativePlayers[0];
      old.emit('timeUpdate', 17000);
      if (paused) await p.system.pause();
      old.seek = ms => old.calls.push(['seek', ms]);
      p.controller.seek(target);
      old.emit('timeUpdate', 17500);
      // AVPlayer timeUpdate is only authoritative after seekDone. The handoff
      // still owns the requested destination, including zero.
      assert.equal(p.playbackPosition, 17000);
      assert.equal(p.controller.pendingSeekTarget, target);
      assert.equal(p.controller.snapshot().checkpoint, 17000);
      await select(2);
      assert.equal(p.route.filePath, record.path);
      const calls = h.nativePlayers[1].calls;
      assert.deepEqual(calls.filter(c => c[0] === 'seek'), target ? [['seek', target]] : []);
      assert.equal(calls.some(c => c[0] === 'play'), !paused);
      old.emit('seekDone', 41000);
      assert.equal(p.playbackPosition, target);
      await p.controller.reports;
      assert.deepEqual(stopped, [['source-a', 17]]);
    }));
}
for (const mode of ['pending', 'confirmed', 'rejected', 'superseded']) {
  test('server source resolves after a ' + mode + ' seek', () => play(setup(episode()), async ({ p, client, route }) => {
    const old = h.nativePlayers[0];
    old.emit('timeUpdate', 17000);
    const wait = h.deferred();
    client.playbackInfo = async () => {
      await wait.promise;
      return { MediaSources: route.sources, PlaySessionId: 'next-session' };
    };
    const switching = p.source(1);
    await settle();
    assert.equal(p.busy, true);
    old.seek = ms => {
      if (mode === 'rejected') throw Error('seek rejected');
      old.calls.push(['seek', ms]);
    };
    p.controller.seek(42000);
    old.emit('timeUpdate', 17700);
    if (mode === 'confirmed') old.completeSeek(42000, 41500);
    if (mode === 'superseded') p.controller.seek(24500);
    wait.resolve();
    await switching;
    await settle();
    const expected = { pending: 42000, confirmed: 41500, rejected: 17700, superseded: 24500 }[mode];
    assert.equal(p.route.playSessionId, 'next-session');
    assert.deepEqual(h.nativePlayers[1].calls.filter(c => c[0] === 'seek'), [['seek', expected]]);
    old.emit('seekDone', 40000);
    assert.equal(p.playbackPosition, expected);
  }));
}
test('leaving a download carries a pending seek but saves only its confirmed stop', () =>
  play(setup(episode()), async ({ p, select, stops, record }) => {
    await select(2);
    const file = h.nativePlayers[1];
    file.emit('timeUpdate', 17000);
    file.seek = ms => file.calls.push(['seek', ms]);
    p.controller.seek(42000);
    file.emit('timeUpdate', 17500);
    await select(1);
    assert.equal(p.route.offline, false);
    assert.deepEqual(stops, [[record.id, 17000, record.path]]);
    assert.deepEqual(h.nativePlayers[2].calls.filter(c => c[0] === 'seek'), [['seek', 42000]]);
  }));
test('online file continues to the server and direct download never gains server choices', async () => {
  const f = setup(episode());
  const item = { ...f.item, MediaSources: f.route.sources };
  const automatic = await A.detailPlayback(item);
  const picked = A.selectedFilePlayback(item, f.record, f.route.sources);
  f.client.episodePage = async () => ({ Items: [item, h.episode('e2', 1, 2)], TotalRecordCount: 2 });
  for (const route of [automatic, picked]) {
    assert.equal(route.filePath, f.record.path);
    assert.equal(route.sources.length, 2);
    assert.equal((await A.nextPlayback(route)).item.Id, 'e2');
  }
  assert.deepEqual(f.reads, ['e2', 'e2']);
  for (const route of [A.downloadPlayback(f.record), await A.detailPlayback(item, '', true),
    await A.detailPlayback(item, 'source-b', false, false, f.record.path)]) {
    assert.equal(route.sources.length, 0);
    assert.equal(await A.nextPlayback(route), undefined);
  }
  assert.deepEqual(f.reads, ['e2', 'e2']);
});
for (const mode of ['missing', 'duplicate', 'offline', 'offline after lookup', 'failed']) {
  test('server selection never substitutes the available file on ' + mode, () => play(setup(), async ({ p, client, route }) => {
    let reads = 0;
    const network = NetworkPolicy.networkAvailable;
    try {
      if (mode === 'offline') NetworkPolicy.networkAvailable = () => false;
      client.playbackInfo = async () => {
        ++reads;
        if (mode === 'failed') throw Error('network_failed');
        if (mode === 'offline after lookup') NetworkPolicy.networkAvailable = () => false;
        return { MediaSources: mode === 'missing' ? [route.sources[0]] :
          mode === 'duplicate' ? [...route.sources, route.sources[1]] : route.sources };
      };
      await p.source(1);
      assert.equal(reads, mode === 'offline' ? 0 : 1);
      assert.equal(p.route, route);
      assert.equal(p.message, 'source_switch_failed');
      assert.equal(p.busy, false);
      assert.equal(h.nativePlayers.length, 1);
    } finally { NetworkPolicy.networkAvailable = network; }
  }));
}
for (const mode of ['removed', 'replaced', 'another path', 'another source', 'denied', 'pending', 'wrong item', 'file missing']) {
  test('saved copy refuses ' + mode + ' without a stream fallback', () => play(setup(), async ({ p, route, record, reads }) => {
    const pick = p.sourceMenu(p.menuRevision);
    if (mode === 'removed') A.downloads = [];
    if (mode === 'replaced') A.downloads = [{ ...record }];
    if (mode === 'another path') record.path += '-replaced';
    if (mode === 'another source') record.mediaSourceId = 'source-c';
    if (mode === 'denied') record.item.PlayAccess = 'None';
    if (mode === 'pending') record.state = 'queued';
    if (mode === 'wrong item') record.item.Id = 'other';
    if (mode === 'file missing') fs.unlinkSync(record.path);
    pick(2);
    await settle();
    assert.equal(p.route, route);
    assert.equal(p.message, mode === 'file missing' ? 'source_switch_failed' : '');
    assert.equal(h.nativePlayers.length, 1);
    assert.deepEqual(reads, []);
  }));
}
test('source admission checks record ownership, playback rights and item type', () => {
  const f = setup(), open = record => A.selectedFilePlayback(f.item, record, f.route.sources);
  assert.throws(() => open({ ...f.record }), /next_not_downloaded/);
  f.item.PlayAccess = 'None';
  assert.throws(() => open(f.record), /play_not_allowed/);
  f.item.PlayAccess = 'Full';
  f.record.item.Type = 'Episode';
  assert.throws(() => open(f.record), /next_not_downloaded/);
});
test('movie version dialog file keeps the server menu without making a stream request', async () => {
  const f = setup();
  const target = { ...f.item, MediaSources: f.route.sources };
  const route = await A.movieVersionPlayback(target, { sourceId: 'source-b', download: f.record, downloadPath: f.record.path }, false);
  assert.equal(route.filePath, f.record.path);
  assert.deepEqual(route.sources.map(s => s.Id), ['source-a', 'source-b']);
  assert.deepEqual(f.reads, []);
});
for (const local of [false, true]) {
  test('SDK Select identifies both B rows and rejects stale choices, file=' + local, () => {
    const f = setup();
    const route = local ? A.selectedFilePlayback(f.item, f.record, f.route.sources) : f.route;
    const calls = [];
    const records = [f.record, { ...f.record, item: episode() }, { ...f.record, state: 'failed' }];
    const ui = render('Player', {
      records, route, alive: true, visible: true, locked: false, state: 'playing', options: true,
      introEnabled: false, trickplayEnabled: false,
      source: (index, record) => calls.push([index, record?.path])
    }, local ? 2 : 1);
    const picker = flat(ui.roots).find(n => n.type === 'Select' &&
      n.attrs.accessibilityText[0] === 'app.string.media_source');
    assert.deepEqual(Array.from(picker.args[0], o => o.value), ['A', 'B', 'downloads · B']);
    assert.equal(picker.attrs.selected[0], local ? 2 : 0);
    const select = picker.attrs.onSelect[0];
    select(1, 'B');
    select(2, 'downloads · B');
    select(2, 'B');
    records[0] = { ...f.record };
    select(2, 'downloads · B');
    assert.deepEqual(calls, [[1, undefined], [2, f.record.path]]);
  });
}

test('a hidden picker releases its request without releasing a newer source lookup', () =>
  play(setup(), async ({ p, client, route }) => {
    const gates = [h.deferred(), h.deferred()], cancelled = [];
    let count = 0;
    client.playbackInfo = async (id, read) => {
      const n = count++;
      if (read) read.cancel = () => cancelled.push(n);
      return gates[n].promise;
    };
    const old = p.source(1); await settle();
    p.onPageHide(); p.onPageShow(); await settle();
    const fresh = p.source(1); await settle();
    gates[0].resolve({ MediaSources: route.sources, PlaySessionId: 'stale' });
    await old;
    const busy = p.busy;
    gates[1].resolve({ MediaSources: route.sources, PlaySessionId: 'fresh' });
    await fresh;
    assert.deepEqual(cancelled, [0]); assert.equal(busy, true);
    assert.equal(p.route.playSessionId, 'fresh'); assert.equal(p.busy, false);
  }));

let passed = 0;
process.once('beforeExit', () => { if (passed !== tests.length) process.exitCode = 1; });
(async () => {
  for (const [name, run] of tests) {
    await run();
    ++passed;
    console.log('PASS', name);
  }
  console.log(passed + ' player source choice tests passed. SDK and player fixtures only.');
})().catch(error => { console.error(error); process.exitCode = 1; });
