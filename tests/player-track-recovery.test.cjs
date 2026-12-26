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
