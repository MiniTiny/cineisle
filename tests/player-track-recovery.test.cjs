// SDK surface callbacks and the actual controller. AVPlayer, MPV and network IO use explicit fixtures.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const h = require('./player-regression.test.cjs');
const { render, flat } = require('./brand-forms.test.cjs');
const { rig: mpvRig } = require('./mpv-engine.test.cjs');
const { ass } = require('./ass-test-fixture.cjs');
const tests = [], owners = [];
const test = (name, run) => tests.push([name, run]);
const cue = text => '1\n00:00:01,000 --> 00:00:03,000\n' + text + '\n';
const keys = r => [r.values.audioKey, r.values.subtitleKey];
const selected = ['native:8', 'server:20'];
const defaults = ['native:5', ''];
function setup() {
  const r = h.rig(), route = h.route();
  owners.push(r.c);
  route.sources = structuredClone(route.sources);
  const prefs = { version: 1, audioLanguage: '', subtitleLanguage: '', subtitlesOff: false };
  r.c.preferences = () => prefs;
  return { ...r, prefs, route };
}
async function start(r, paused = false) {
  await r.c.open(r.route, '123', 0, paused);
  await h.settle();
}
async function choose(r, subtitle = 'server:20') {
  await r.c.selectAudio('native:8');
  await r.c.selectSubtitle(subtitle);
  assert.deepEqual(keys(r), ['native:8', subtitle]);
}
async function rebuild(r) {
  await r.c.openSurface(r.route, '456');
  await h.settle();
  return h.nativePlayers.at(-1);
}
for (const paused of [false, true]) {
  test('SDK onLoad restores confirmed audio and fresh external captions, paused=' + paused, async () => {
    const r = setup(), reads = [];
    r.c.client.subtitle = async (id, source, index) => {
      reads.push([id, source, index]);
      return cue('caption ' + reads.length);
    };
    await start(r);
    await choose(r);
    r.c.setSpeed(1.5);
    h.nativePlayers[0].emit('timeUpdate', 1500);
    if (paused) await r.c.pausePlayback();
    const ui = render('Player', { alive: true, locked: false, state: r.values.state, route: r.route, controller: r.c });
    ui.view.surface.getXComponentSurfaceId = () => '456';
    flat(ui.roots).find(n => n.type === 'XComponent').attrs.onLoad[0]();
    await h.settle();
    const n = h.nativePlayers.at(-1);
    assert.equal(n.surfaceId, '456');
    assert.deepEqual(keys(r), selected);
    assert.deepEqual(reads, [['e1', 'source-a', 20], ['e1', 'source-a', 20]]);
    assert.equal(r.values.subtitle, 'caption 2');
    assert.equal(r.c.snapshot().position, 1500);
    assert.equal(r.c.snapshot().speed, 1.5);
    assert.equal(n.state, paused ? 'prepared' : 'playing');
    const calls = n.calls.map(c => c[0]);
    assert.ok(n.selected.includes(8));
    if (!paused) assert.ok(calls.indexOf('select') < calls.indexOf('play'));
    assert.deepEqual(r.values.errors, []);
  });
}
test('retry restores embedded tracks even over unchanged language and default-off choices', async () => {
  const r = setup();
  Object.assign(r.prefs, { audioLanguage: 'en', subtitlesOff: true });
  await start(r);
  await choose(r, 'native:12');
  h.nativePlayers[0].emit('error', Error('fixture'));
  await h.settle();
  await r.c.retry('789');
  await h.settle();
  assert.deepEqual(keys(r), ['native:8', 'native:12']);
  assert.deepEqual(h.nativePlayers.at(-1).selected, [8, 12]);
  assert.equal(r.prefs.subtitlesOff, true);
  assert.deepEqual(r.values.errors, ['play_error']);
});
test('MPV creation hides its default before reselecting and revealing the manual track', async () => {
  const r = setup(), engines = [];
  r.c.engineFactory = async () => {
    const engine = mpvRig();
    engines.push(engine);
    engine.value.tracks.push({ index: 8, id: 2, kind: 'audio', language: 'fra', title: 'Alternate', selected: false },
      { index: 12, id: 3, kind: 'sub', language: 'fra', title: 'Translation', selected: false });
    return engine.Engine.create('/cache');
  };
  await start(r);
  await choose(r, 'native:12');
  await rebuild(r);
  const calls = engines[1].calls;
  assert.equal(calls.find(c => c[0] === 'create')[1].subtitleVisible, false);
  assert.ok(calls.some(c => c[0] === 'audio' && c[1] === 8));
  const track = calls.findIndex(c => c[0] === 'subtitle' && c[1] === 12);
  assert.ok(track >= 0 && calls.findIndex(c => c[0] === 'subtitle-visible' && c[1] === 1) > track);
  assert.deepEqual(keys(r), ['native:8', 'native:12']);
});
for (const mode of ['episode', 'version', 'new route', 'final close', 'new open']) {
  test('manual indices do not cross a ' + mode, async () => {
    const r = setup();
    await start(r);
    await choose(r);
    const next = mode === 'episode' ? h.route(h.episode('e2', 1, 2)) :
      mode === 'version' ? h.route(r.route.item, 'source-b') : mode === 'new route' ? h.route() : r.route;
    if (mode === 'final close') await r.c.close();
    if (next === r.route) await r.c.open(next, '456');
    else await r.c.openSurface(next, '456');
    await h.settle();
    assert.deepEqual(keys(r), defaults);
    await r.c.openSurface(next, '789');
    await h.settle();
    assert.deepEqual(keys(r), defaults);
  });
}
const external = (Index, Language, DisplayTitle = 'Captions', Codec = 'subrip') =>
  ({ Index, Language, DisplayTitle, Codec, Type: 'Subtitle', IsExternal: true });
test('a second description of the same server track cannot steal the preferred language', async () => {
  const r = setup(), reads = [];
  r.prefs.subtitleLanguage = 'sv';
  const streams = [external(20, 'fra'), external(20, 'swe', 'Wrong', 'webvtt'), external(21, 'swe')];
  r.route.sources[0].MediaStreams = streams;
  r.c.client.subtitle = async (id, source, index, options, format) => {
    reads.push([source, index, format]);
    return cue(index === 21 ? 'Swedish' : 'French');
  };
  await start(r);
  h.nativePlayers[0].emit('timeUpdate', 1500);
  assert.deepEqual(reads, [['source-a', 21, 'srt']]);
  assert.equal(r.values.subtitleKey, 'server:21');
  assert.equal(r.values.subtitle, 'Swedish');
  assert.deepEqual(r.values.subtitles.filter(t => t.remote).map(t => [t.key, t.language, t.format]),
    [['server:20', 'fra', 'srt'], ['server:21', 'swe', 'srt']]);
  assert.equal(streams.length, 3);
  await r.c.selectSubtitle('server:20');
  assert.equal(r.values.subtitle, 'French');
  assert.deepEqual(reads[1], ['source-a', 20, 'srt']);
});
test('an exact repeat contributes one option and one request, distinct same-name tracks remain selectable', async () => {
  const r = setup(), reads = [];
  r.route.sources[0].MediaStreams = [external(12, 'fra'), external(15, 'fra'), external(12, 'fra')];
  r.c.client.subtitle = async (id, source, index) => { reads.push(index); return cue('Track ' + index); };
  await start(r);
  assert.deepEqual(r.values.subtitles.map(t => t.key), ['native:12', 'server:12', 'server:15']);
  for (const key of ['server:12', 'server:15', 'native:12', '']) {
    await r.c.selectSubtitle(key);
    assert.equal(r.values.subtitleKey, key);
  }
  assert.deepEqual(reads, [12, 15]);
  assert.deepEqual(r.values.errors, []);
});
test('nontext entries do not reserve indices and language matches stay scoped to the active source', async () => {
  const r = setup(), reads = [];
  r.prefs.subtitleLanguage = 'sv';
  r.route.sources[0].MediaStreams = [external(0, 'swe', 'Image', 'hdmv_pgs_subtitle'),
    external(0, 'swe'), external(0, 'fra')];
  r.route.sources[1].MediaStreams = [external(0, 'fra'), external(1, 'swe')];
  r.c.client.subtitle = async (id, source, index) => { reads.push([source, index]); return cue(source); };
  await start(r);
  assert.equal(r.values.subtitleKey, 'server:0');
  const next = Object.assign(h.route(r.route.item, 'source-b'), { sources: r.route.sources });
  await r.c.open(next, '456');
  await h.settle();
  assert.equal(r.values.subtitleKey, 'server:1');
  assert.deepEqual(reads, [['source-a', 0], ['source-b', 1]]);
  assert.deepEqual(r.values.subtitles.filter(t => t.remote).map(t => t.language), ['fra', 'swe']);
});
test('repeated native indices cannot add false language matches to audio or subtitles', async () => {
  const r = setup(), n = new h.NativePlayer();
  n.tracks.push({ track_index: 8, track_type: 0, language: 'swe' },
    { track_index: 12, track_type: 2, language: 'swe' },
    { track_index: 13, track_type: 0, language: 'swe' },
    { track_index: 14, track_type: 2, language: 'swe' });
  h.nativeQueue.push(n);
  Object.assign(r.prefs, { audioLanguage: 'sv', subtitleLanguage: 'sv' });
  await start(r);
  assert.deepEqual(keys(r), ['native:13', 'native:14']);
  assert.deepEqual(r.values.audio.map(t => t.index), [5, 8, 13]);
  assert.deepEqual(r.values.subtitles.filter(t => !t.remote).map(t => t.index), [12, 14]);
  assert.ok(!n.calls.some(call => call[0] === 'select' && [8, 12].includes(call[1])));
});
test('negative native indices cannot make a requested language appear available', async () => {
  const r = setup(), n = new h.NativePlayer();
  n.tracks.push({ track_index: -1, track_type: 0, language: 'swe' },
    { track_index: -2, track_type: 2, language: 'swe' });
  h.nativeQueue.push(n);
  Object.assign(r.prefs, { audioLanguage: 'sv', subtitleLanguage: 'sv' });
  await start(r);
  assert.deepEqual(keys(r), defaults);
  assert.ok([...r.values.audio, ...r.values.subtitles].every(t => t.index >= 0));
  assert.deepEqual(r.values.errors, []);
});
test('a manual choice made while ambiguous does not become a sticky override when the duplicate disappears', async () => {
  const r = setup(), n = new h.NativePlayer();
  n.tracks.push({ ...n.tracks.find(t => t.track_index === 8) });
  h.nativeQueue.push(n);
  const streams = r.route.sources[0].MediaStreams;
  streams.push({ ...streams.find(t => t.Index === 20) });
  await start(r);
  await choose(r);
  streams.pop();
  await rebuild(r);
  assert.deepEqual(keys(r), defaults);
});
test('one repeated index does not block recovery of unrelated unique choices', async () => {
  const r = setup(), n = new h.NativePlayer();
  n.tracks.push({ ...n.tracks[0] });
  h.nativeQueue.push(n);
  const streams = r.route.sources[0].MediaStreams;
  streams.push(external(33, 'fra'), external(33, 'eng'));
  await start(r);
  await choose(r);
  await rebuild(r);
  assert.deepEqual(keys(r), selected);
});
for (const mode of ['missing', 'duplicate', 'language', 'title', 'codec']) {
  test('a missing or incompatible track falls back to current preferences, ' + mode, async () => {
    const r = setup();
    Object.assign(r.prefs, { audioLanguage: 'en', subtitleLanguage: 'en' });
    await start(r);
    await choose(r);
    const n = new h.NativePlayer(), stream = r.route.sources[0].MediaStreams.find(s => s.Index === 20);
    const audio = n.tracks.find(t => t.track_index === 8);
    if (mode === 'missing') {
      n.tracks.splice(n.tracks.indexOf(audio), 1);
      r.route.sources[0].MediaStreams = [];
    }
    if (mode === 'duplicate') { n.tracks.push({ ...audio }); r.route.sources[0].MediaStreams.push({ ...stream }); }
    if (mode === 'title') { audio.track_name = 'Commentary'; stream.DisplayTitle = 'Other'; }
    if (mode === 'language') { audio.language = 'deu'; stream.Language = 'deu'; }
    if (mode === 'codec') { audio.codec_mime = 'audio/new'; stream.Codec = 'webvtt'; }
    h.nativeQueue.push(n);
    await rebuild(r);
    assert.deepEqual(keys(r), ['native:5', 'native:12']);
    assert.ok(!n.calls.some(call => call[0] === 'select' && call[1] === 8));
  });
}
test('each preference is invalidated independently and automatic language matches are not pinned', async () => {
  const r = setup();
  await start(r);
  await choose(r);
  r.prefs.audioLanguage = 'en';
  await rebuild(r);
  assert.deepEqual(keys(r), ['native:5', 'server:20']);
  r.prefs.subtitlesOff = true;
  await rebuild(r);
  assert.deepEqual(keys(r), defaults);
  Object.assign(r.prefs, { subtitlesOff: false, subtitleLanguage: 'en', audioLanguage: 'zh' });
  await r.c.applyPreferences(r.prefs);
  assert.deepEqual(keys(r), ['native:8', 'native:12']);
  const n = new h.NativePlayer();
  n.tracks.push({ track_index: 41, track_type: 0, language: 'zh' }, { track_index: 42, track_type: 2, language: 'en' });
  n.selected = [41, 42];
  h.nativeQueue.push(n);
  await rebuild(r);
  assert.deepEqual(keys(r), ['native:41', 'native:42']);
});
test('manual audio and subtitle off override previously confirmed positive selections', async () => {
  const r = setup();
  await start(r);
  await choose(r);
  await r.c.selectAudio('');
  await r.c.selectSubtitle('');
  const n = await rebuild(r);
  assert.deepEqual(keys(r), ['', '']);
  assert.ok(n.calls.some(call => call[0] === 'muted' && call[2] === true));
});
test('failed manual changes cannot replace the last confirmed tracks', async () => {
  const r = setup();
  await start(r);
  await choose(r);
  h.nativePlayers[0].failSelect = true;
  await r.c.selectAudio('native:5');
  await r.c.selectSubtitle('native:12');
  assert.deepEqual(r.values.errors, ['track_switch_failed', 'subtitle_failed']);
  await rebuild(r);
  assert.deepEqual(keys(r), selected);
});
test('a failed recovery does not claim a selection or stop playback', async () => {
  const r = setup();
  await start(r);
  await choose(r);
  const n = new h.NativePlayer();
  n.failSelect = true;
  h.nativeQueue.push(n);
  r.c.client.subtitle = async () => { throw Error('fixture'); };
  await rebuild(r);
  assert.equal(n.state, 'playing');
  assert.deepEqual(keys(r), defaults);
  assert.deepEqual(r.values.errors, ['track_switch_failed', 'subtitle_failed']);
  assert.equal(r.values.subtitle, '');
});
for (const change of ['item', 'session', 'source']) {
  test('reusing a route with a changed ' + change + ' never reuses its selections', async () => {
    const r = setup(), requests = [];
    r.c.client.subtitle = async id => { requests.push(id); return cue('first'); };
    await start(r);
    await choose(r);
    if (change === 'item') r.route.item = h.episode('e2', 1, 2);
    if (change === 'session') r.route.playSessionId = 'session-b';
    if (change === 'source') {
      r.route.mediaSourceId = 'different';
      r.route.sources[0].Id = 'different';
    }
    await rebuild(r);
    assert.deepEqual(requests, ['e1']);
    assert.deepEqual(keys(r), defaults);
  });
}
test('an unconfirmed selection on the discarded player cannot replace a confirmed choice', async () => {
  const r = setup(), wait = h.deferred();
  await start(r);
  await choose(r, 'native:12');
  const original = h.nativePlayers[0];
  original.muteWait = wait.promise;
  r.c.client.subtitle = () => wait.promise;
  const audio = r.c.selectAudio('native:5'), subtitle = r.c.selectSubtitle('server:20');
  await h.settle();
  assert.equal(original.calls.at(-1)[0], 'muted');
  await rebuild(r);
  assert.deepEqual(keys(r), ['native:8', 'native:12']);
  wait.resolve(cue('late'));
  await Promise.all([audio, subtitle]);
  await rebuild(r);
  assert.deepEqual(keys(r), ['native:8', 'native:12']);
  assert.deepEqual(r.values.errors, []);
});
const embeddedCue = (player, text, startTime = 0, duration = 8000) =>
  player.emit('subtitleUpdate', { text, startTime, duration });
async function switchingEmbedded(run, reject = false) {
  const r = setup(), gate = h.deferred(), player = new h.NativePlayer();
  player.selected = [5, 12];
  player.tracks.push({ track_index: 13, track_type: 2, language: 'zho' });
  h.nativeQueue.push(player);
  await start(r);
  embeddedCue(player, 'confirmed');
  const select = player.selectTrack.bind(player);
  player.selectTrack = async index => {
    if (index === 13) {
      embeddedCue(player, 'incoming');
      await gate.promise;
      if (reject) throw Error('rejected selection');
    }
    await select(index);
  };
  const pending = r.c.selectSubtitle('native:13');
  const finish = async () => { gate.resolve(); await pending; await h.settle(); };
  try {
    await h.settle();
    await run(r, player, finish);
  } finally { await finish(); }
}
test('early embedded cue is published only after confirmation and expires at its original end', () =>
  switchingEmbedded(async (r, player, finish) => {
    assert.equal(r.values.subtitle, 'confirmed');
    assert.equal(r.values.subtitleKey, 'native:12');
    player.emit('timeUpdate', 1000);
    embeddedCue(player, 'newest', 1200, 300);
    assert.equal(r.values.subtitle, 'confirmed');
    await finish();
    assert.equal(r.values.subtitleKey, 'native:13');
    assert.equal(r.values.subtitle, '');
    player.emit('timeUpdate', 1200);
    assert.equal(r.values.subtitle, 'newest');
    player.emit('timeUpdate', 1500);
    assert.equal(r.values.subtitle, '');
  }));
test('rejected selection discards early updates and does not poison a retry', () =>
  switchingEmbedded(async (r, player, finish) => {
    assert.equal(r.values.subtitle, 'confirmed');
    await finish();
    player.emit('timeUpdate', 1000);
    assert.equal(r.values.subtitle, 'confirmed');
    assert.deepEqual(r.values.errors, ['subtitle_failed']);
    player.selectTrack = h.NativePlayer.prototype.selectTrack.bind(player);
    await r.c.selectSubtitle('native:13');
    assert.equal(r.values.subtitleKey, 'native:13');
    assert.equal(r.values.subtitle, '');
    embeddedCue(player, 'retry');
    assert.equal(r.values.subtitle, 'retry');
  }, true));
test('rapid reselect reads the engine selection after the older command finishes', () =>
  switchingEmbedded(async (r, player, finish) => {
    const latest = r.c.selectSubtitle('native:12');
    await h.settle();
    await finish();
    await latest;
    assert.deepEqual(player.selected, [5, 12]);
    assert.equal(r.values.subtitleKey, 'native:12');
    assert.equal(r.values.subtitle, '');
    embeddedCue(player, 'back');
    assert.equal(r.values.subtitle, 'back');
  }));
for (const action of ['seek', 'completed', 'off', 'external']) {
  test('incoming embedded cues cannot reappear after ' + action, () =>
    switchingEmbedded(async (r, player, finish) => {
      if (action === 'seek') r.c.seek(1500);
      if (action === 'completed') player.change('completed');
      if (action === 'off') await r.c.selectSubtitle('');
      if (action === 'external') {
        r.c.client.subtitle = async () => cue('external');
        await r.c.selectSubtitle('server:20');
      }
      await finish();
      if (action === 'completed') await r.c.play();
      player.emit('timeUpdate', 1700);
      assert.equal(r.values.subtitle, action === 'external' ? 'external' : '');
      if (action === 'off') assert.equal(r.values.subtitleKey, '');
      assert.deepEqual(r.values.errors, []);
    }));
}
for (const action of ['surface', 'retry', 'episode']) {
  test('late embedded command cannot clear the next player cue after ' + action, () =>
    switchingEmbedded(async (r, player, finish) => {
      const next = new h.NativePlayer();
      h.nativeQueue.push(next);
      if (action === 'surface') await rebuild(r);
      if (action === 'retry') { player.emit('error'); await h.settle(); await r.c.retry('456'); }
      if (action === 'episode') await r.c.open(h.route(h.episode('e2', 1, 2)), '456');
      await h.settle();
      await r.c.selectSubtitle('native:12');
      embeddedCue(next, 'replacement');
      assert.equal(r.values.subtitle, 'replacement');
      await finish();
      player.emit('timeUpdate', 1500);
      next.emit('timeUpdate', 1700);
      assert.equal(r.values.subtitle, 'replacement');
      assert.equal(r.values.subtitleKey, 'native:12');
      assert.equal(next.state, 'playing');
    }));
}
test('the latest confirmed tracks survive overlapping Surface loads', async () => {
  const r = setup(), gate = h.deferred();
  await start(r);
  await choose(r);
  h.nativePlayers[0].releaseWait = gate.promise;
  const stale = r.c.openSurface(r.route, '456');
  const current = r.c.openSurface(r.route, '789');
  gate.resolve();
  await Promise.all([stale, current]);
  await h.settle();
  assert.equal(h.nativePlayers.length, 2);
  assert.equal(h.nativePlayers[1].surfaceId, '789');
  assert.deepEqual(keys(r), selected);
});
for (const action of ['disable', 'switch', 'replace', 'close']) {
  test('slow subtitle recovery never blocks video or supersedes ' + action, async () => {
    const r = setup(), gate = h.deferred();
    await start(r);
    await choose(r);
    let reads = 0;
    r.c.client.subtitle = async () => { ++reads; await gate.promise; return cue('stale'); };
    const n = await rebuild(r);
    assert.equal(reads, 1);
    assert.equal(n.state, 'playing');
    assert.equal(r.values.subtitleKey, '');
    if (action === 'disable') await r.c.selectSubtitle('');
    if (action === 'switch') await r.c.selectSubtitle('native:12');
    if (action === 'replace') await r.c.open(h.route(h.episode('next', 1, 2)), '789');
    if (action === 'close') await r.c.close();
    gate.resolve();
    await h.settle();
    h.nativePlayers.at(-1).emit('timeUpdate', 1500);
    assert.equal(r.values.subtitle, '');
    assert.equal(r.values.subtitleKey, action === 'switch' ? 'native:12' : '');
    assert.deepEqual(r.values.errors, []);
  });
}
function localEpisode(n) {
  const filePath = path.join(h.directory, 'episode-' + n + '.mp4');
  fs.writeFileSync(filePath, 'fixture');
  return Object.assign(h.route(h.episode('e' + n, 1, n)), { offline: true, filePath });
}
function withDefaultTracks() {
  const player = new h.NativePlayer();
  player.selected = [5, 12];
  h.nativeQueue.push(player);
  return player;
}
for (const local of [true, false]) for (const paused of [true, false]) {
  for (const mode of ['audio', 'subtitle', 'both']) {
    test('leaving a file keeps ' + mode + ' off, next file=' + local + ', paused=' + paused, async () => {
      const r = setup(), stops = [];
      r.route = localEpisode(1);
      r.c.view.closed = status => stops.push([status.route.item.Id, status.checkpoint]);
      const first = withDefaultTracks();
      await start(r);
      first.emit('timeUpdate', 17300);
      if (mode !== 'subtitle') await r.c.selectAudio('');
      if (mode !== 'audio') await r.c.selectSubtitle('');
      const expected = [mode === 'subtitle' ? 'native:5' : '', mode === 'audio' ? 'native:12' : ''];
      assert.deepEqual(keys(r), expected);
      const next = withDefaultTracks();
      await r.c.open(local ? localEpisode(2) : h.route(h.episode('e2', 1, 2)), '456', 0, paused);
      await h.settle();
      assert.equal(first.state, 'released');
      assert.deepEqual(stops, [['e1', 17300]]);
      assert.deepEqual(keys(r), expected);
      assert.equal(next.state, paused ? 'prepared' : 'playing');
      const mute = next.calls.findIndex(call => call[0] === 'muted' && call[2] === true);
      assert.equal(mute >= 0, mode !== 'subtitle');
      if (!paused && mute >= 0) assert.ok(mute < next.calls.findIndex(call => call[0] === 'play'));
      await r.c.close();
      assert.equal(stops.filter(([id]) => id === 'e1').length, 1);
      withDefaultTracks();
      await r.c.open(h.route(h.episode('e3', 1, 3)), '789');
      await h.settle();
      assert.deepEqual(keys(r), ['native:5', 'native:12']);
      assert.deepEqual(r.values.errors, []);
    });
  }
}
test('offline exit before session disposal clears both choices and finalizes once', async () => {
  const r = setup(), stops = [];
  r.route = localEpisode(1);
  r.c.view.closed = status => stops.push(status.route.item.Id);
  withDefaultTracks();
  await start(r);
  await r.c.selectAudio('');
  await r.c.selectSubtitle('');
  r.c.settleOfflineExit();
  r.c.settleOfflineExit();
  assert.deepEqual(stops, ['e1']);
  await r.c.close();
  assert.deepEqual(stops, ['e1']);
  withDefaultTracks();
  await r.c.open(localEpisode(2), '456');
  await h.settle();
  assert.deepEqual(keys(r), ['native:5', 'native:12']);
});
test('the new player confirms off before the old file mute resolves', async () => {
  const r = setup(), gate = h.deferred();
  r.route = localEpisode(1);
  const old = withDefaultTracks();
  await start(r);
  old.muteWait = gate.promise;
  const pending = r.c.selectAudio('');
  await h.settle();
  assert.ok(old.calls.some(call => call[0] === 'muted' && call[2] === true));
  const next = withDefaultTracks();
  await r.c.open(localEpisode(2), '456');
  await h.settle();
  assert.deepEqual(keys(r), ['', 'native:12']);
  assert.ok(next.calls.some(call => call[0] === 'muted' && call[2] === true));
  await r.c.selectAudio('native:8');
  gate.resolve();
  await pending;
  assert.deepEqual(keys(r), ['native:8', 'native:12']);
});
test('MPV receives off choices before playing after a file', async () => {
  const r = setup(), engine = mpvRig();
  r.route = localEpisode(1);
  withDefaultTracks();
  await start(r);
  await r.c.selectAudio('');
  await r.c.selectSubtitle('');
  r.c.engineFactory = () => engine.Engine.create('/cache');
  await r.c.open(h.route(h.episode('e2', 1, 2)), '456');
  await h.settle();
  const calls = engine.calls;
  assert.equal(calls.find(call => call[0] === 'create')[1].subtitleVisible, false);
  const muted = calls.findIndex(call => call[0] === 'audio-off' && call[1] === 1);
  const playing = calls.findIndex(call => call[0] === 'pause' && call[1] === 0);
  assert.ok(muted >= 0 && muted < playing);
  assert.equal(r.values.state, 'playing');
  assert.deepEqual(keys(r), ['', '']);
});
test('offline restoration reads the current file only while its path matches', async () => {
  const r = setup(), file = path.join(h.directory, 'track.srt'), video = path.join(h.directory, 'movie.mp4');
  const item = { index: 9, title: 'Text', language: 'en', path: file, state: 'ready', format: 'srt' };
  fs.writeFileSync(file, cue('first'));
  fs.writeFileSync(video, 'fixture');
  Object.assign(r.route, { offline: true, filePath: video, subtitles: [item] });
  r.c.client.subtitle = async () => assert.fail('unexpected remote subtitle');
  await start(r);
  await choose(r, 'local:9');
  fs.writeFileSync(file, cue('second'));
  const n = await rebuild(r);
  n.emit('timeUpdate', 1500);
  assert.equal(r.values.subtitle, 'second');
  item.path = path.join(h.directory, 'other.srt');
  await rebuild(r);
  assert.deepEqual(keys(r), ['native:8', '']);
  assert.deepEqual(r.values.errors, []);
});
async function offlinePlayer(run, format = 'srt') {
  const service = h.AppService;
  const video = path.join(h.directory, 'refresh.mp4'), file = path.join(h.directory, 'refresh.subtitle-9.' + format);
  const prior = { index: 9, title: 'Swedish', language: 'swe', path: file, state: 'ready' };
  if (format !== 'srt') prior.format = format;
  fs.writeFileSync(video, 'fixture');
  fs.writeFileSync(file, format === 'ass' ? ass : cue('Original'));
  const route = Object.assign(h.route(), { offline: true, filePath: video, subtitles: [{ ...prior }] });
  const record = { id: route.item.Id, item: route.item, path: video, mediaSourceId: route.mediaSourceId,
    state: 'complete', subtitles: [prior] };
  const sibling = { ...record, path: video + '.other', mediaSourceId: 'other', subtitles: [{ ...prior, language: 'deu' }] };
  service.downloads = [sibling, record];
  const replace = (fields = {}) => {
    fs.writeFileSync(file, format === 'ass' ? ass : cue('Replacement'));
    record.subtitles = [{ ...prior, language: 'eng', title: 'English', ...fields }];
  };
  h.setRoute(route);
  const p = new h.Player();
  p.aboutToAppear();
  const c = p.controller;
  const local = () => p.subtitles.find(t => t.key === 'local:9');
  const notify = () => service.notifyDownloads();
  try {
    p.surfaceId = '123';
    await c.open(p.route, '123');
    await h.settle();
    assert.equal(local()?.language, 'swe');
    await run({ c, p, record, sibling, replace, local, notify, file, service });
  } finally {
    p.aboutToDisappear();
    await h.settle();
  }
}
test('a stale offline picker never reads replacement bytes under the old label', () =>
  offlinePlayer(async ({ c, p, replace, local, file }) => {
    replace();
    const io = h.platform.get('@ohos.file.fs'), read = io.readTextSync;
    let attempts = 0;
    io.readTextSync = name => { if (name === file) attempts++; return read(name); };
    try { await c.selectSubtitle('local:9'); } finally { io.readTextSync = read; }
    h.nativePlayers.at(-1).emit('timeUpdate', 1500);
    assert.equal(p.subtitle, '');
    assert.equal(attempts, 0);
    assert.equal(p.subtitleKey, '');
    assert.equal(local().language, 'eng');
    await c.selectSubtitle('local:9');
    assert.equal(p.subtitle, 'Replacement');
  }));
for (const changed of [{language: 'swe'}, {title: 'Swedish'}, {}]) {
  test('download notification invalidates only the changed offline selection ' + JSON.stringify(changed), () =>
    offlinePlayer(async ({ c, p, replace, local, sibling, notify }) => {
      await c.selectAudio('native:8');
      await c.selectSubtitle('local:9');
      h.nativePlayers.at(-1).emit('timeUpdate', 1500);
      assert.equal(p.subtitle, 'Original');
      const menu = p.subtitles;
      sibling.subtitles = [];
      notify();
      assert.equal(p.subtitles, menu);
      assert.equal(p.subtitle, 'Original');
      replace(changed);
      notify();
      assert.equal(p.subtitleKey, '');
      assert.equal(p.subtitle, '');
      assert.equal(p.audioKey, 'native:8');
      assert.notEqual(p.subtitles, menu);
      assert.equal(local().language, changed.language || 'eng');
      assert.equal(local().sourceTitle, changed.title || 'English');
      await c.selectSubtitle('local:9');
      assert.equal(p.subtitle, 'Replacement');
    }));
}
test('surface reconstruction uses current file metadata and forgets an obsolete manual choice', () =>
  offlinePlayer(async ({ c, p, replace, local }) => {
    await c.selectSubtitle('local:9');
    replace();
    await c.openSurface(p.route, '456');
    await h.settle();
    assert.equal(p.subtitleKey, '');
    assert.equal(local().language, 'eng');
    h.nativePlayers.at(-1).emit('timeUpdate', 1500);
    assert.equal(p.subtitle, '');
  }));
for (const recovery of ['surface', 'retry']) {
  for (const change of ['language', 'title', 'removed and restored', 'default off', 'native default',
    'preference', 'late notification', 'manual off', 'new selection', 'unchanged']) {
    test('offline ' + recovery + ' rechecks subtitles after audio recovery: ' + change, () =>
      offlinePlayer(async ({ c, p, record, replace, notify, file }) => {
        const prefs = { version: 1, audioLanguage: '', subtitleLanguage: ['preference', 'late notification'].includes(change) ? 'en' : '',
          subtitlesOff: change === 'default off' };
        c.preferences = () => prefs;
        await c.selectAudio('native:8');
        await c.selectSubtitle('local:9');
        assert.equal(p.subtitleKey, 'local:9');
        const gate = h.deferred(), n = new h.NativePlayer();
        if (change === 'native default') n.selected.push(12);
        n.muteWait = gate.promise;
        h.nativeQueue.push(n);
        if (recovery === 'retry') {
          h.nativePlayers.at(-1).emit('error', Error('fixture'));
          await h.settle();
          await c.retry('456');
        } else {
          await c.openSurface(p.route, '456');
        }
        await h.settle();
        assert.ok(n.calls.some(call => call[0] === 'select' && call[1] === 8));
        assert.equal(n.state, 'prepared');
        assert.equal(p.subtitleKey, '');
        const io = h.platform.get('@ohos.file.fs'), read = io.readTextSync;
        let reads = 0;
        io.readTextSync = name => { if (name === file) reads++; return read(name); };
        try {
          if (change === 'removed and restored') {
            const tracks = record.subtitles;
            record.subtitles = [];
            notify();
            record.subtitles = tracks;
          } else if (change === 'unchanged') {
            record.subtitles = record.subtitles.map(track => ({ ...track }));
          } else {
            replace(change === 'title' ? { language: 'swe' } : { title: 'Swedish' });
          }
          if (change !== 'late notification') notify();
          if (change === 'manual off') await c.selectSubtitle('');
          if (change === 'new selection') await c.selectSubtitle('local:9');
          gate.resolve();
          await h.settle();
        } finally {
          gate.resolve();
          io.readTextSync = read;
        }
        n.emit('timeUpdate', 1500);
        const local = change === 'unchanged' || change === 'new selection';
        const native = ['native default', 'preference', 'late notification'].includes(change);
        assert.equal(reads, local ? 1 : 0);
        assert.equal(p.subtitleKey, local ? 'local:9' : native ? 'native:12' : '');
        assert.equal(p.subtitle, change === 'unchanged' ? 'Original' : local ? 'Replacement' : '');
        assert.equal(p.audioKey, 'native:8');
        assert.equal(n.state, 'playing');
      }));
  }
}
for (const change of ['account', 'path', 'version', 'item', 'state', 'missing', 'pending']) {
  test('offline tracks cannot outlive their ' + change + ' owner', () =>
    offlinePlayer(async ({ c, p, record, service, notify, local }) => {
      if (change === 'account') service.client = undefined;
      if (change === 'path') record.path += '.other';
      if (change === 'version') record.mediaSourceId = 'other';
      if (change === 'item') record.id = 'other';
      if (change === 'state') record.state = 'failed';
      if (change === 'pending') record.subtitles[0].state = 'pending';
      if (change === 'missing') service.downloads = [];
      notify();
      await c.selectSubtitle('local:9');
      assert.equal(local(), undefined);
      assert.equal(p.subtitleKey, '');
      assert.ok(p.subtitles.some(t => t.key === 'native:12'));
    }));
}
test('ASS renderer finishing after a local replacement is released without publication', () =>
  offlinePlayer(async ({ c, p, replace, notify, local }) => {
    const gate = h.deferred();
    let closed = 0, started = 0;
    c.view.createStyledSubtitle = async () => { started++; await gate.promise; return {
      render() {}, clear() {}, close() { closed++; }
    }; };
    const pending = c.selectSubtitle('local:9');
    await h.settle();
    assert.equal(started, 1);
    replace(); notify();
    gate.resolve();
    await pending;
    assert.equal(closed, 1);
    assert.equal(p.subtitleKey, '');
    assert.equal(local().language, 'eng');
  }, 'ass'));
test('refresh adds a newly ready sidecar without interrupting an unchanged cue', () =>
  offlinePlayer(async ({ c, p, record, notify }) => {
    await c.selectSubtitle('local:9');
    h.nativePlayers.at(-1).emit('timeUpdate', 1500);
    const file = path.join(h.directory, 'refresh.subtitle-10.vtt');
    fs.writeFileSync(file, 'WEBVTT\n\n00:00:01.000 --> 00:00:03.000\nNew version\n');
    record.subtitles = [...record.subtitles, { ...record.subtitles[0], index: 10, format: 'vtt', path: file }];
    notify();
    assert.equal(p.subtitle, 'Original');
    assert.equal(p.subtitleKey, 'local:9');
    assert.ok(p.subtitles.some(t => t.key === 'local:10'));
    record.subtitles = [{ ...record.subtitles[1], index: 9 }];
    notify();
    assert.equal(p.subtitle, '');
    assert.equal(p.subtitleKey, '');
    await c.selectSubtitle('local:9');
    assert.equal(p.subtitleKey, 'local:9');
    assert.equal(p.positionedSubtitles[0].text, 'New version');
  }));
test('a revoked offline choice restores the previously visible native track after the hide completes', () =>
  offlinePlayer(async ({ c, p, replace, notify }) => {
    await c.selectSubtitle('native:12');
    const gate = h.deferred(), calls = [];
    c.player.setNativeSubtitleVisible = async visible => { calls.push(visible); if (!visible) await gate.promise; };
    const pending = c.selectSubtitle('local:9');
    await h.settle();
    assert.deepEqual(calls, [false]);
    replace(); notify();
    gate.resolve();
    await pending;
    assert.deepEqual(calls, [false, true]);
    assert.equal(p.subtitleKey, 'native:12');
  }));
test('leaving the page removes its offline listener without replacing the download page listener', async () => {
  const before = h.AppService.subtitleListeners.size;
  const listener = h.AppService.downloadListener;
  await offlinePlayer(async ({ service }) => {
    assert.equal(service.subtitleListeners.size, before + 1);
    assert.equal(service.downloadListener, listener);
  });
  assert.equal(h.AppService.subtitleListeners.size, before);
});
test('ASS restoration discards the previous renderer and builds a fresh one', async () => {
  const r = setup(), engines = [];
  r.c.client.subtitle = async () => ass;
  r.c.view.createStyledSubtitle = async document => {
    assert.equal(document, ass);
    const engine = { released: false, render() {}, clear() {}, close() { this.released = true; } };
    engines.push(engine);
    return engine;
  };
  await start(r);
  await choose(r, 'server:21');
  await rebuild(r);
  assert.deepEqual(keys(r), ['native:8', 'server:21']);
  assert.deepEqual(engines.map(e => e.released), [true, false]);
  await r.c.close();
  assert.equal(engines[1].released, true);
});
(async () => {
  for (const [name, run] of tests) {
    h.reset();
    try { await run(); } finally { for (const c of owners.splice(0)) await c.close(); }
    console.log('PASS', name);
  }
  console.log(tests.length + ' player track recovery tests passed. Fixture playback and SDK UI only.');
})().catch(error => { console.error(error); process.exitCode = 1; });
