// Exercises real SystemPlayback, PlaybackController, Player and EntryAbility with explicit SDK fixtures.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const h = require('./player-regression.test.cjs');
const { load, nativePlayers, route, episode, deferred, settle, AppService, Player, systemPlatform: sdk } = h;
const { SystemPlayback } = load('service/SystemPlayback.ets');
const { PlaybackController } = load('service/PlaybackController.ets');
const EntryAbility = load('entryability/EntryAbility.ets').default;
const all = [], tests = [];
const test = (name, fn) => tests.push([name, fn]);
async function rig(item = route()) {
  let system;
  const values = { states: [], errors: [], next: 0, stopped: 0 };
  const surface = {};
  const controller = new PlaybackController({ report: async () => {} }, {
    state: value => { values.state = value; system?.sync(true); },
    time: () => system?.sync(), tracks() {}, subtitle() {}, error: e => values.errors.push(e), reportError() {}, complete() {},
    beforePlay: () => system.permitPlay(), interrupted: () => system.interrupted()
  });
  system = new SystemPlayback(sdk.context, controller, surface, item, {
    changed: value => { values.states.push(value); values.flags = value; }, error: e => values.errors.push(e),
    next: async () => { values.next++; }, stopped: () => { values.stopped++; }
  });
  all.push(system); await system.initialize(); if (!system.disposed) await controller.open(item, 'surface-main'); await settle();
  return { s: system, c: controller, v: values, n: nativePlayers.at(-1), session: sdk.sessions.at(-1), surface };
}
async function command(session, event, value) { await session.emit(event, value); await settle(); }
async function page() {
  h.setRoute(route()); AppService.client.report = async () => {};
  const p = new Player(); p.aboutToAppear(); await p.system.initialize(); all.push(p.system);
  p.surfaceId = 'surface-page'; await p.controller.open(p.route, p.surfaceId); await settle(); return p;
}
test('module declares audio background mode, permission and singleton launch', () => {
  const module = JSON.parse(fs.readFileSync('entry/src/main/module.json5')).module;
  assert.ok(module.requestPermissions.some(p => p.name === 'ohos.permission.KEEP_BACKGROUND_RUNNING'));
  assert.deepEqual(module.abilities[0].backgroundModes, ['audioPlayback', 'dataTransfer']); assert.equal(module.abilities[0].launchType, 'singleton');
});
test('session publishes real metadata, position in milliseconds and launch target without credentials', async () => {
  const r = route(episode('e1', 1, 1, { Name: '第一集', SeriesName: '剧集' })); r.url += '?api_key=private';
  const { s, c, session } = await rig(r); c.seek(12000); s.sync(true); await settle();
  assert.equal(session.active, true); assert.equal(sdk.calls[0][1], 'audio');
  assert.deepEqual(session.metadata.at(-1), { assetId: 'e1', title: '第一集', artist: '剧集', duration: 60000 });
  assert.equal(session.states.at(-1).position.elapsedTime, 12000); assert.equal(session.states.at(-1).state, 2);
  assert.ok(session.states.at(-1).position.updateTime > 0);
  assert.equal(sdk.want.wants[0].abilityName, 'EntryAbility'); assert.equal(sdk.want.wants[0].parameters, undefined);
  assert.ok(!JSON.stringify(session.metadata).includes('private')); assert.ok(!JSON.stringify(session.metadata).includes('api_key'));
});
test('default background pauses without a lease and restores the prior play intent on return', async () => {
  const { s, n } = await rig(); s.background(); await settle(); assert.equal(n.state, 'paused'); assert.equal(s.canContinue, false);
  s.foreground(); await settle(); assert.equal(n.state, 'playing'); assert.equal(sdk.taskActive, false);
});
test('native pause failure while going to background closes player and session', async () => {
  const { s, n, session, v } = await rig(); n.failPause = true; await s.background();
  assert.equal(n.state, 'released'); assert.equal(session.destroyed, 1); assert.equal(v.stopped, 1); assert.equal(sdk.taskActive, false);
});
test('background preference obtains one task, continues audio and releases task on pause', async () => {
  const { s, n, session } = await rig(); await s.setBackground(true); s.background(); await settle();
  assert.equal(n.state, 'playing'); assert.equal(s.canContinue, true); assert.equal(sdk.taskActive, true);
  await command(session, 'pause'); assert.equal(n.state, 'paused'); assert.equal(sdk.taskActive, false);
  assert.equal(sdk.calls.filter(c => c[0] === 'taskStart').length, 1);
});
test('lock-screen resume reapplies background task before playing; duplicate play is idempotent', async () => {
  const { s, n, session } = await rig(); await s.setBackground(true); s.background(); await s.pause();
  const before = n.calls.filter(c => c[0] === 'play').length;
  await command(session, 'play'); await command(session, 'play');
  assert.equal(n.state, 'playing'); assert.equal(sdk.taskActive, true); assert.equal(n.calls.filter(c => c[0] === 'play').length, before + 1);
  assert.equal(sdk.calls.filter(c => c[0] === 'taskStart').length, 2);
});
test('background grant failure never enables toggle or allows hidden playback', async () => {
  const { s, v, n } = await rig(); sdk.failTask = true; await s.setBackground(true);
  assert.equal(v.flags.backgroundEnabled, false); s.background(); await settle(); assert.equal(n.state, 'paused'); assert.equal(s.canContinue, false);
  await s.play(); assert.equal(n.state, 'paused'); assert.ok(v.errors.includes('background_unavailable'));
});
test('unsupported background capability falls back to foreground playback', async () => {
  const { s, n, v } = await rig(); sdk.capabilities['SystemCapability.ResourceSchedule.BackgroundTaskManager.ContinuousTask'] = false;
  await s.setBackground(true); assert.equal(v.flags.backgroundEnabled, false); assert.equal(n.state, 'playing'); assert.equal(sdk.calls.filter(c => c[0] === 'taskStart').length, 0);
});
test('session failure keeps foreground AVPlayer usable and disables system controls', async () => {
  sdk.failSession = true; const { s, n, v, session } = await rig(); assert.equal(n.state, 'playing'); assert.equal(v.flags.ready, false);
  await s.setBackground(true); assert.equal(v.flags.backgroundEnabled, false); assert.equal(session.destroyed, 1); assert.ok(v.errors.includes('session_unavailable'));
});
test('session capability guard prevents creating unavailable session', async () => {
  sdk.capabilities['SystemCapability.Multimedia.AVSession.Core'] = false; const { s, n, v } = await rig();
  assert.equal(v.flags.ready, false); assert.equal(sdk.sessions.length, 0); assert.equal(n.state, 'playing'); await s.startPiP(); assert.equal(sdk.windows.length, 0);
});
test('WantAgent failure destroys session and leaves system controls disabled', async () => {
  sdk.failWant = true; const { v, session } = await rig(); assert.equal(session.destroyed, 1); assert.equal(v.flags.ready, false);
});
test('lock-screen seek and skip clamp positions; nonfinite values are rejected', async () => {
  const { session, c } = await rig(); await command(session, 'seek', 20000); assert.equal(c.snapshot().position, 20000);
  await command(session, 'fastForward', 10000); assert.equal(c.snapshot().position, 30000);
  await command(session, 'rewind', 999999); assert.equal(c.snapshot().position, 0);
  await command(session, 'seek', Infinity); assert.equal(c.snapshot().position, 0);
  await command(session, 'seek', 999999); assert.equal(c.snapshot().position, 60000);
});
async function panPage() {
  const p = await page();
  p.surfaceWidth = 400; p.surfaceHeight = 300;
  p.getUIContext = () => ({ vp2px: value => value });
  p.ui.gestures = true; p.ui.seek = true; p.ui.vertical = true;
  const n = nativePlayers.at(-1);
  n.emit('timeUpdate', 10000);
  const pan = (dx = 100) => { p.beginPan(100, 100); p.updatePan(dx, 0); };
  return { p, n, session: sdk.sessions.at(-1), pan };
}
for (const [event, amount, target] of [['seek', 31000, 31000], ['fastForward', 6000, 16000], ['rewind', 4000, 6000]]) {
  test('accepted session ' + event + ' supersedes an earlier video drag before release', async () => {
    const { p, n, session, pan } = await panPage();
    const calls = [];
    n.seek = value => calls.push(value);
    pan();
    assert.equal(p.seekPreview, 19000);
    await command(session, event, amount);
    const during = [p.seekPreview, p.gestureHint];
    p.endPan();
    assert.deepEqual(calls, [target]);
    assert.deepEqual(during, [-1, '']);
    pan(-60);
    p.endPan();
    assert.deepEqual(calls, [target, target - 5400]);
    p.cancelGesture();
  });
}
test('a second pending seek drops the drag even when the finger keeps moving', async () => {
  const { p, n, session, pan } = await panPage();
  const calls = [];
  n.seek = value => calls.push(value);
  await command(session, 'seek', 12000);
  pan();
  assert.equal(p.seekPreview, 21000);
  await command(session, 'seek', 24000);
  p.updatePan(140, 0);
  p.endPan();
  assert.deepEqual(calls, [12000, 24000]);
});
test('native confirmation of an earlier seek preserves the new preview', async () => {
  const { p, n, session, pan } = await panPage();
  const calls = [];
  n.seek = value => calls.push(value);
  await command(session, 'seek', 12000);
  pan();
  n.emit('timeUpdate', 12000);
  n.emit('seekDone', 12000);
  assert.equal(p.seekPending, false);
  assert.equal(p.seekPreview, 21000);
  p.endPan();
  assert.deepEqual(calls, [12000, 21000]);
  p.cancelGesture();
});
test('clock ticks, invalid commands and failed dispatch leave the drag usable', async () => {
  const { p, n, session, pan } = await panPage();
  pan();
  n.emit('timeUpdate', 13000);
  await command(session, 'seek', Infinity);
  const seek = n.seek;
  n.seek = () => { throw Error('refused'); };
  await command(session, 'seek', 20000);
  n.seek = seek;
  p.updatePan(120, 0);
  assert.equal(p.seekPreview, 23800);
  p.endPan();
  assert.equal(p.controller.snapshot().position, 23800);
  assert.ok(p.gestureHint);
  await command(session, 'seek', 12000);
  assert.equal(p.gestureHint, '');
});
test('a synchronous session seek clears the slider before the next touch callback', async () => {
  const { p, session } = await panPage();
  const modes = global.SliderChangeMode;
  try {
    global.SliderChangeMode = { Begin: 0, Moving: 1, End: 2, Click: 3 };
    const old = p.sliderAction(p.menuRevision, p.options);
    old(34000, SliderChangeMode.Begin);
    assert.equal(p.sliderPreview, 34000);
    await command(session, 'seek', 25000);
    assert.equal(p.sliderPreview, -1);
    p.sliderSeek(36000, SliderChangeMode.Moving);
    p.sliderSeek(36000, SliderChangeMode.End);
    assert.equal(p.controller.snapshot().position, 25000);
    const fresh = p.sliderAction(p.menuRevision, p.options);
    fresh(41000, SliderChangeMode.Begin);
    old(36000, SliderChangeMode.Click);
    old(36000, SliderChangeMode.End);
    assert.equal(p.sliderPreview, 41000);
    fresh(42000, SliderChangeMode.End);
    assert.equal(p.controller.snapshot().position, 42000);
  } finally {
    if (modes === undefined) delete global.SliderChangeMode;
    else global.SliderChangeMode = modes;
  }
});
test('a session seek keeps an unrelated vertical gesture active', async () => {
  const { p, session } = await panPage();
  p.beginPan(80, 150); p.updatePan(0, -60);
  assert.equal(p.panMode, 'brightness');
  await command(session, 'seek', 30000);
  assert.equal(p.panMode, 'brightness');
  p.cancelGesture();
});
test('lock-screen speed sets real native rate and rejects unsupported values', async () => {
  const { session, c, n, v } = await rig(); await command(session, 'setSpeed', 1.25); assert.equal(c.snapshot().speed, 1.25);
  assert.deepEqual(n.calls.at(-1), ['speed', 2]); assert.equal(session.states.at(-1).speed, 1.25);
  await command(session, 'setSpeed', 3); assert.equal(c.snapshot().speed, 1.25); assert.ok(v.errors.includes('speed_failed'));
});
async function speedPage() {
  const p = await page();
  p.surfaceWidth = 400; p.surfaceHeight = 300;
  const n = nativePlayers.at(-1), session = sdk.sessions.at(-1);
  const speeds = () => n.calls.filter(c => c[0] === 'speed').map(c => c[1]);
  const published = () => [p.speed, p.controller.snapshot().speed, session.states.at(-1).speed];
  return { p, n, session, speeds, published };
}
for (const paused of [false, true]) {
  test('session speed reaches the page before any time callback, paused=' + paused, async () => {
    const { p, session, speeds, published } = await speedPage();
    if (paused) await command(session, 'pause');
    await command(session, 'setSpeed', 1.5);
    assert.deepEqual(published(), [1.5, 1.5, 1.5]);
    if (paused) await command(session, 'play');
    p.holdSpeed(200, 150);
    assert.equal(p.heldSpeed, 1.5);
    p.cancelGesture();
    await settle();
    assert.deepEqual(speeds().slice(-3), [3, 4, 3]);
    assert.deepEqual(published(), [1.5, 1.5, 1.5]);
  });
}
for (const selected of [0.75, 2]) {
  test('explicit session speed supersedes an active hold even at the same rate ' + selected, async () => {
    const { p, n, session, speeds, published } = await speedPage();
    p.changeSpeed(1.25);
    p.holdSpeed(200, 150);
    assert.equal(p.speed, 2);
    assert.ok(p.gestureHint);
    await command(session, 'setSpeed', selected);
    const count = speeds().length;
    assert.equal(p.heldSpeed, 0);
    assert.equal(p.gestureHint, '');
    n.emit('timeUpdate', 31000);
    p.cancelGesture();
    await settle();
    assert.equal(speeds().length, count);
    assert.deepEqual(published(), [selected, selected, selected]);
  });
}
for (const retry of ['page', 'session']) {
  test('a successful ' + retry + ' rate change retires a native failure and restores auto-hide', async () => {
    const { p, n, session, published } = await speedPage();
    assert.equal(p.state, 'playing');
    p.immersive = true;
    const original = n.setSpeed;
    n.setSpeed = () => { throw Error('refused'); };
    if (retry === 'page') await command(session, 'setSpeed', 1.75);
    else p.changeSpeed(1.75);
    assert.equal(p.message, 'speed_failed');
    assert.equal(p.canHideControls(), false);
    n.setSpeed = original;
    if (retry === 'page') p.changeSpeed(1.25);
    else await command(session, 'setSpeed', 1.25);
    await settle();
    assert.equal(p.message, '');
    assert.equal(p.canHideControls(), true);
    assert.notEqual(p.hideTimer, -1);
    assert.deepEqual(published(), [1.25, 1.25, 1.25]);
    p.clearHide();
  });
}
test('invalid session rate while paused reveals a recoverable error without playing', async () => {
  const { p, session, published } = await speedPage();
  p.immersive = true;
  await command(session, 'pause');
  p.singleTap();
  assert.equal(p.controlsVisible, false);
  await command(session, 'setSpeed', 3);
  assert.equal(p.message, 'speed_failed');
  assert.equal(p.controlsVisible, true);
  p.changeSpeed(1.5);
  await settle();
  assert.equal(p.message, '');
  assert.deepEqual(published(), [1.5, 1.5, 1.5]);
  p.singleTap();
  assert.equal(p.controlsVisible, false);
  assert.equal(p.state, 'paused');
});
test('rate and track successes only dismiss their own failures, even with identical text', async () => {
  const { p, session } = await speedPage();
  const callbacks = p.controller.view;
  await command(session, 'setSpeed', 3);
  callbacks.trackResult(false, '');
  assert.equal(p.message, 'speed_failed');
  callbacks.trackResult(true, 'speed_failed');
  await command(session, 'setSpeed', 1.5);
  callbacks.trackResult(false, '');
  assert.equal(p.message, 'speed_failed');
  callbacks.trackResult(true, '');
  assert.equal(p.message, '');
  await command(session, 'setSpeed', 3);
  callbacks.error('speed_failed');
  p.changeSpeed(0.75);
  assert.equal(p.message, 'speed_failed');
  p.clearHide();
});
test('recovering from a rejected hold does not leave the speed error over the next boost', async () => {
  const { p, n } = await speedPage();
  const original = n.setSpeed;
  n.setSpeed = () => { throw Error('refused'); };
  p.holdSpeed(200, 150);
  assert.equal(p.message, 'speed_failed');
  n.setSpeed = original;
  p.holdSpeed(200, 150);
  assert.equal(p.speed, 2);
  assert.equal(p.message, '');
  p.cancelGesture();
  assert.equal(p.speed, 1);
  p.clearHide();
});
for (const audio of [false, true]) {
  test('confirmed track callbacks keep unchanged choices interactive, audio=' + audio, async () => {
    const { p } = await speedPage();
    const view = p.controller.view;
    const sound = [{ key:'a', label:'Stereo' }, { key:'b', label:'Stereo' }];
    const subs = [{ key:'c', label:'Caption', remote:true }, { key:'d', label:'Caption', remote:true }];
    view.tracks(sound, subs, 'a', 'c');
    const requested = [];
    p.controller.selectAudio = async key => requested.push(key);
    p.controller.selectSubtitle = async key => requested.push(key);
    p.openPicker(audio ? 'audio' : 'subtitle');
    const menu = p.picker;
    view.tracks(sound.slice(), subs.slice(), 'b', 'd');
    assert.equal(p.picker, menu);
    assert.equal(p.audioKey, 'b');
    assert.equal(p.subtitleKey, 'd');
    assert.deepEqual(requested, []);
    menu.select(1);
    await settle();
    assert.deepEqual(requested, [audio ? 'a' : 'c']);
    assert.equal(p.picker, undefined);
    p.clearHide();
  });
}
for (const change of ['replaced','reordered','removed','unrelated']) {
  test('subtitle menu ownership on track refresh ' + change, async () => {
    const { p } = await speedPage();
    const view = p.controller.view;
    const sound = [{ key:'a', label:'Stereo' }];
    const subs = [{ key:'c', label:'Same' }, { key:'d', label:'Same' }];
    view.tracks(sound, subs, 'a', 'c');
    const requested = [];
    p.controller.selectSubtitle = async key => requested.push(key);
    p.openPicker('subtitle');
    const menu = p.picker;
    const next = change === 'removed' ? subs.slice(1) : change === 'reordered' ? subs.slice().reverse() :
      change === 'replaced' ? subs.map(t => ({ ...t })) : subs.slice();
    view.tracks([], next, '', 'd');
    if (change === 'unrelated') {
      assert.equal(p.picker, menu);
      menu.select(0);
      assert.deepEqual(requested, ['']);
    } else {
      assert.equal(p.picker, undefined);
      p.openPicker('subtitle');
      const newer = p.picker;
      menu.select(1); menu.close();
      assert.equal(p.picker, newer);
      assert.deepEqual(requested, []);
      newer.close();
    }
    p.clearHide();
  });
}
test('session speed changes keep the open picker and do not replay a page selection', async () => {
  const { p, n, session, published } = await speedPage();
  p.openPicker('speed');
  const menu = p.picker;
  await command(session, 'setSpeed', 1.5);
  assert.deepEqual(published(), [1.5, 1.5, 1.5]);
  assert.equal(p.picker, menu);
  n.setSpeed = () => { throw Error('refused'); };
  await command(session, 'setSpeed', 2);
  assert.equal(p.picker, menu);
  assert.equal(p.speed, 1.5);
  menu.close();
  assert.equal(p.picker, undefined);
  assert.equal(p.speed, 1.5);
  p.clearHide();
});
test('rejected page, system and hold commands retain the selected rate through source replacement', async () => {
  const { p, n, session, published } = await speedPage();
  p.changeSpeed(1.25);
  await settle();
  n.setSpeed = () => { throw Error('refused'); };
  p.changeSpeed(0.75);
  assert.equal(p.message, 'speed_failed');
  assert.deepEqual(published(), [1.25, 1.25, 1.25]);
  await command(session, 'setSpeed', 1.75);
  n.emit('timeUpdate', 17000);
  assert.deepEqual(published(), [1.25, 1.25, 1.25]);
  p.holdSpeed(200, 150);
  assert.equal(p.heldSpeed, 0);
  assert.equal(p.gestureHint, '');
  p.cancelGesture();
  await p.controller.open(route(undefined, 'source-b'), p.surfaceId);
  await settle();
  assert.deepEqual(nativePlayers.at(-1).calls.find(c => c[0] === 'speed'), ['speed', 2]);
  assert.deepEqual(published(), [1.25, 1.25, 1.25]);
});
test('invalid and refused session commands cannot cancel a temporary hold', async () => {
  const { p, n, session, published } = await speedPage();
  p.changeSpeed(1.25);
  p.holdSpeed(200, 150);
  const original = n.setSpeed;
  n.setSpeed = () => { throw Error('refused'); };
  await command(session, 'setSpeed', 3);
  await command(session, 'setSpeed', 1.5);
  assert.equal(p.heldSpeed, 1.25);
  assert.ok(p.gestureHint);
  assert.deepEqual(published(), [2, 2, 2]);
  n.setSpeed = original;
  p.cancelGesture();
  await settle();
  assert.deepEqual(published(), [1.25, 1.25, 1.25]);
});
test('refusing release does not carry temporary double speed into the next item', async () => {
  const { p, n, published } = await speedPage();
  p.changeSpeed(1.5);
  p.holdSpeed(200, 150);
  n.setSpeed = () => { throw Error('refused'); };
  p.cancelGesture();
  await settle();
  assert.equal(p.message, 'speed_failed');
  assert.deepEqual(published(), [2, 2, 2]);
  await p.controller.open(route(episode('e2', 1, 2)), p.surfaceId);
  await settle();
  assert.deepEqual(nativePlayers.at(-1).calls.find(c => c[0] === 'speed'), ['speed', 3]);
  assert.deepEqual(published(), [1.5, 1.5, 1.5]);
});
test('lock-screen next only exists for episodes; no fake previous command', async () => {
  const { session, v } = await rig(); await command(session, 'playNext'); assert.equal(v.next, 1); assert.equal(session.handlers.playPrevious, undefined);
  const movie = await rig(route({ Id: 'film', Name: 'film', Type: 'Movie' })); assert.equal(movie.session.handlers.playNext, undefined);
});
test('PiP uses same surface and player, reports native controls and video dimensions', async () => {
  const { s, surface, n, v } = await rig(); await s.startPiP(); const window = sdk.windows[0];
  assert.equal(window.config.componentController, surface); assert.equal(nativePlayers.length, 1); assert.equal(n.state, 'playing');
  assert.equal(window.config.contentWidth, 1920); assert.equal(window.config.contentHeight, 1080);
  assert.equal(window.auto, false); assert.equal(window.enabled[1], false); assert.equal(window.enabled[2], true); assert.equal(v.flags.pipActive, true);
  s.background(); await settle(); assert.equal(n.state, 'playing'); assert.equal(s.canContinue, true);
  assert.ok(window.controls.some(c => c[0] === 0 && c[1] === 1));
});
test('PiP publishes once on entry, then changes controls and video size independently of clock ticks', async () => {
  const { s, n, session } = await rig(); await s.startPiP();
  const win = sdk.windows[0]; const before = win.dimensions.length;
  for (let i = 1; i <= 100; ++i) n.emit('timeUpdate', i * 100);
  assert.equal(win.dimensions.length - before, 0);
  assert.deepEqual(win.dimensions, [[1920, 1080]]); assert.deepEqual(win.controls, [[0, 1]]);
  await command(session, 'pause'); assert.deepEqual(win.controls, [[0, 1], [0, 0]]);
  n.width = 600; n.height = 2000; s.sync(true);
  assert.deepEqual(win.dimensions, [[1920, 1080], [600, 1434]]); assert.equal(win.controls.length, 2);
  await command(session, 'play'); assert.deepEqual(win.controls.at(-1), [0, 1]); assert.equal(win.dimensions.length, 2);
  await s.stopPiP(); await settle(); s.sync(true); assert.equal(win.dimensions.length, 2);
  await s.startPiP(); assert.deepEqual(win.dimensions[2], [600, 1434]); assert.equal(win.controls.length, 4);
});
test('PiP uses Android phone aspect limits at creation and resize without modifying the player', async () => {
  const { s, n, c } = await rig(); n.width = 3840; n.height = 1080; await s.startPiP();
  const win = sdk.windows[0];
  assert.equal(win.config.contentWidth, 2581); assert.equal(win.config.contentHeight, 1080);
  assert.equal(c.snapshot().width, 3840); assert.equal(c.snapshot().height, 1080);
  for (const [width, height] of [[238, 100], [239, 100], [240, 100], [100, 240], [100, 239], [100, 238], [1080, 3840]]) {
    n.width = width; n.height = height; s.sync();
  }
  assert.deepEqual(win.dimensions, [[2581, 1080], [238, 100], [239, 100], [100, 239], [100, 238], [1080, 2581]]);
});
for (const [api, reject] of [[12, false], [19, false], [20, false], [26, true]]) {
  test('PiP only requests a bounded ratio when the engine preserves aspect, API ' + api + ', reject=' + reject, async () => {
    const info = h.platform.get('@ohos.deviceInfo'), previous = info.sdkApiVersion;
    const player = new h.NativePlayer(); player.width = 720; player.height = 240;
    const writes = [];
    Object.defineProperty(player, 'videoScaleType', { set(value) {
      writes.push([player.state, value]); if (reject) throw new Error('unsupported');
    } });
    h.nativeQueue.push(player); info.sdkApiVersion = api;
    try {
      const { s, n } = await rig(); assert.equal(n, player); assert.equal(n.state, 'playing');
      assert.deepEqual(writes, api >= 20 ? [['prepared', 2]] : []);
      await s.startPiP(); const win = sdk.windows[0];
      const expected = api === 20 ? [573, 240] : [720, 240];
      assert.deepEqual([win.config.contentWidth, win.config.contentHeight], expected);
      assert.deepEqual(win.dimensions, [expected]);
    } finally { info.sdkApiVersion = previous; }
  });
}
test('PiP ignores incomplete and invalid pixel pairs until both source dimensions are known', async () => {
  const { s, n } = await rig(); n.height = 0; await s.startPiP(); const win = sdk.windows[0];
  assert.equal(win.config.contentWidth, undefined); assert.equal(win.config.contentHeight, undefined);
  for (const [width, height] of [[0, 1080], [640, -1], [NaN, 480], [Infinity, 480], [640, 480.5]]) {
    n.width = width; n.height = height; s.sync(true);
  }
  assert.deepEqual(win.dimensions, []);
  n.width = 640; n.height = 480; s.sync(true); assert.deepEqual(win.dimensions, [[640, 480]]);
});
test('automatic PiP starts with the current frame size even before another time event arrives', async () => {
  const { s, n } = await rig(); s.autoPiP = () => true; s.refreshAutoPiP(); await settle();
  const win = sdk.windows[0]; assert.equal(win.auto, true); assert.deepEqual(win.dimensions, []);
  n.width = 720; n.height = 1280;
  await win.autoEnter();
  assert.deepEqual(win.dimensions, [[720, 1280]]); assert.deepEqual(win.controls, [[0, 1]]);
  s.sync(); assert.equal(win.dimensions.length, 1); assert.equal(win.controls.length, 1);
});
test('PiP retries only the failed native update, leaving the other property current', async () => {
  const { s, n, v } = await rig(); await s.startPiP(); const win = sdk.windows[0];
  const resize = win.updateContentSize.bind(win), control = win.updatePiPControlStatus.bind(win);
  win.updateContentSize = () => { throw new Error('resize'); };
  n.width = 800; n.height = 600; s.sync(); assert.equal(v.errors.at(-1), 'pip_failed');
  win.updateContentSize = resize; s.sync(); s.sync();
  assert.deepEqual(win.dimensions, [[1920, 1080], [800, 600]]); assert.equal(win.controls.length, 1);
  win.updatePiPControlStatus = () => { throw new Error('control'); };
  n.width = 640; n.height = 360; await s.pause();
  assert.deepEqual(win.dimensions.at(-1), [640, 360]); assert.equal(win.controls.length, 1);
  win.updatePiPControlStatus = control; s.sync(); s.sync();
  assert.deepEqual(win.controls, [[0, 1], [0, 0]]); assert.equal(win.dimensions.length, 3);
});
test('a denied PiP play action restores the paused button without a later clock tick', async () => {
  const { s, n } = await rig(); await s.pause(); await s.startPiP(); const win = sdk.windows[0];
  assert.deepEqual(win.controls, [[0, 0]]);
  sdk.failTask = true;
  await win.emit('controlPanelActionEvent', 'playbackStateChanged', 1); await settle();
  assert.equal(n.state, 'paused'); assert.deepEqual(win.controls, [[0, 0], [0, 0]]);
  assert.equal(win.dimensions.length, 1);
});
test('repeated PiP start creates and starts only one window', async () => {
  const { s } = await rig(); await Promise.all([s.startPiP(), s.startPiP()]); assert.equal(sdk.windows.length, 1); assert.equal(sdk.windows[0].started, 1);
});
test('unsupported PiP is rejected without task or native window', async () => {
  sdk.enabled = false; const { s, v } = await rig(); await s.startPiP(); assert.equal(sdk.windows.length, 0); assert.equal(sdk.taskActive, false); assert.ok(v.errors.includes('pip_unavailable'));
});
test('PiP startup failure cancels extra background task', async () => {
  const { s, v, n } = await rig(); sdk.failPiP = true; await s.startPiP(); assert.equal(v.flags.pipActive, false); assert.equal(sdk.taskActive, false); assert.equal(n.state, 'playing'); assert.ok(v.errors.includes('pip_failed'));
});
test('PiP pause and resume buttons share background and native playback control', async () => {
  const { s, n } = await rig(); await s.startPiP(); s.background(); const window = sdk.windows[0];
  await window.emit('controlPanelActionEvent', 'playbackStateChanged', 0); await settle(); assert.equal(n.state, 'paused'); assert.equal(sdk.taskActive, false);
  await window.emit('controlPanelActionEvent', 'playbackStateChanged', 1); await settle(); assert.equal(n.state, 'playing'); assert.equal(sdk.taskActive, true);
});
test('PiP next and forward/backward call real shared commands', async () => {
  const { s, c, v } = await rig(); await s.startPiP(); const window = sdk.windows[0];
  await window.emit('controlPanelActionEvent', 'fastForward'); assert.equal(c.snapshot().position, 15000);
  await window.emit('controlPanelActionEvent', 'fastBackward'); assert.equal(c.snapshot().position, 10000);
  await window.emit('controlPanelActionEvent', 'nextVideo'); await settle(); assert.equal(v.next, 1);
});
test('PiP close in background pauses even when background preference is enabled', async () => {
  const { s, n, v } = await rig(); await s.setBackground(true); await s.startPiP(); s.background(); await sdk.windows[0].emit('stateChange', 4); await settle();
  assert.equal(n.state, 'paused'); assert.equal(sdk.taskActive, false); assert.equal(v.flags.pipActive, false);
});
test('PiP restore keeps native playback and releases PiP-only background task', async () => {
  const { s, n } = await rig(); await s.startPiP(); s.background(); const window = sdk.windows[0];
  await window.emit('stateChange', 5); await window.emit('stateChange', 4); await settle(); assert.equal(n.state, 'playing'); assert.equal(sdk.taskActive, false);
});
test('turning background off while hidden pauses before releasing task', async () => {
  const { s, n } = await rig(); await s.setBackground(true); s.background(); await s.setBackground(false);
  assert.equal(n.state, 'paused'); assert.equal(sdk.taskActive, false); assert.equal(s.canContinue, false);
});
test('turning background off while PiP active retains required task', async () => {
  const { s, n } = await rig(); await s.setBackground(true); await s.startPiP(); s.background(); await s.setBackground(false);
  assert.equal(n.state, 'playing'); assert.equal(s.canContinue, true); assert.equal(sdk.taskActive, true);
});
test('audio interruption pauses and cancels task; RESUME hint cannot undo user pause', async () => {
  const { s, n } = await rig(); await s.setBackground(true); s.background(); n.change('paused');
  n.emit('audioInterrupt', { eventType: 1, forceType: 0, hintType: 2 }); await settle();
  assert.equal(n.state, 'paused'); assert.equal(sdk.taskActive, false); await s.pause();
  n.emit('audioInterrupt', { eventType: 2, forceType: 1, hintType: 1 }); await settle(); assert.equal(n.state, 'paused');
  assert.equal(n.audioRendererInfo.usage, 10);
});
test('STOP interruption also cancels background audio without automatic resume', async () => {
  const { s, n } = await rig(); await s.setBackground(true); s.background(); n.change('paused');
  n.emit('audioInterrupt', { eventType: 1, forceType: 0, hintType: 3 }); await settle();
  n.emit('audioInterrupt', { eventType: 2, forceType: 1, hintType: 1 }); await settle();
  assert.equal(n.state, 'paused'); assert.equal(sdk.taskActive, false); assert.equal(s.canAutoAdvance, false);
});
for (const mode of ['background', 'auto', 'locked', 'denied']) {
  test('focus returns before native pause with ' + mode, async () => {
    const { AppLock } = load('service/AppLock.ets');
    const { s, n } = await rig();
    if (mode === 'auto') {
      s.autoPiP = () => true;
      s.refreshAutoPiP();
      await settle();
      assert.equal(sdk.windows[0].auto, true);
    } else {
      await s.setBackground(true);
      await s.background();
    }
    const allowed = mode === 'background' || mode === 'auto';
    try {
      n.emit('audioInterrupt', { eventType: 1, forceType: 0, hintType: 2 });
      n.emit('audioInterrupt', { eventType: 2, forceType: 1, hintType: 1 });
      await settle();
      assert.equal(s.canAutoAdvance, false);
      if (mode === 'auto') assert.equal(sdk.windows[0].auto, false);
      if (mode === 'locked') AppLock.locked = true;
      if (mode === 'denied') sdk.failTask = true;
      n.change('paused');
      await settle();
      assert.equal(n.state, allowed ? 'playing' : 'paused');
      assert.equal(s.canAutoAdvance, allowed);
      assert.equal(sdk.taskActive, allowed);
      if (mode === 'auto') assert.equal(sdk.windows[0].auto, true);
      if (mode === 'background') assert.equal(s.canContinue, true);
    } finally { AppLock.locked = false; sdk.failTask = false; }
  });
}

test('matching transient resume reacquires permitted background work before playing', async () => {
  const { s, n } = await rig(); await s.setBackground(true); s.background(); await settle();
  n.change('paused'); n.emit('audioInterrupt', { eventType: 1, forceType: 0, hintType: 2 }); await settle();
  assert.equal(sdk.taskActive, false);
  n.emit('audioInterrupt', { eventType: 2, forceType: 1, hintType: 1 }); await settle();
  assert.equal(n.state, 'playing'); assert.equal(sdk.taskActive, true);
});
test('disabling background during automatic resume permission prevents late playback', async () => {
  const { s, n } = await rig(); await s.setBackground(true); s.background(); await settle();
  n.change('paused'); n.emit('audioInterrupt', { eventType: 1, forceType: 0, hintType: 2 }); await settle();
  const wait = deferred(); sdk.taskWait = wait.promise;
  n.emit('audioInterrupt', { eventType: 2, forceType: 1, hintType: 1 }); await settle();
  const disabling = s.setBackground(false); wait.resolve(); await disabling; await settle();
  assert.equal(n.state, 'paused'); assert.equal(sdk.taskActive, false);
});
test('explicit play after pending shared-pause manual cancellation retains the newer background task', async () => {
  const { s, n } = await rig(); await s.setBackground(true); s.background(); await settle();
  const gate=deferred();n.pause=async()=>{n.calls.push(['pause']);await gate.promise;n.change('paused');};
  n.emit('audioInterrupt',{eventType:1,forceType:1,hintType:2});await settle();
  const pausing=s.pause();await settle();const playing=s.play();await settle();
  gate.resolve();await Promise.all([pausing,playing]);await settle();
  assert.equal(n.state,'playing');assert.equal(sdk.taskActive,true);assert.equal(s.canContinue,true);assert.equal(s.isClosed,false);
});
test('shared PAUSE and early RESUME reacquire background permission only after native pause acknowledgement', async () => {
  const { s, n }=await rig();await s.setBackground(true);s.background();await settle();
  const gate=deferred();n.pause=async()=>{n.calls.push(['pause']);await gate.promise;n.change('paused');};
  n.emit('audioInterrupt',{eventType:1,forceType:1,hintType:2});n.emit('audioInterrupt',{eventType:2,forceType:1,hintType:1});
  await settle();assert.equal(n.calls.filter(c=>c[0]==='play').length,1);gate.resolve();await settle();
  assert.equal(n.state,'playing');assert.equal(sdk.taskActive,true);assert.equal(s.canContinue,true);
});
test('manual pause wins over early shared RESUME while native pause is awaiting', async () => {
  const { s, n }=await rig();await s.setBackground(true);s.background();await settle();
  const gate=deferred();n.pause=async()=>{n.calls.push(['pause']);await gate.promise;n.change('paused');};
  n.emit('audioInterrupt',{eventType:1,forceType:1,hintType:2});n.emit('audioInterrupt',{eventType:2,forceType:1,hintType:1});
  const manual=s.pause();await settle();gate.resolve();await manual;await settle();
  assert.equal(n.state,'paused');assert.equal(sdk.taskActive,false);assert.equal(n.calls.filter(c=>c[0]==='play').length,1);
});
test('new explicit play cannot reuse the pre-pause background grant after reactivation fails', async () => {
  const { s, n }=await rig();await s.setBackground(true);s.background();await settle();
  const gate=deferred();n.pause=async()=>{n.calls.push(['pause']);await gate.promise;n.change('paused');};
  n.emit('audioInterrupt',{eventType:1,forceType:1,hintType:2});await settle();
  const pausing=s.pause();await settle();const playing=s.play();await settle();
  sdk.failTask=true;gate.resolve();await Promise.all([pausing,playing]);await settle();
  assert.equal(n.state,'paused');assert.equal(sdk.taskActive,false);assert.equal(n.calls.filter(c=>c[0]==='play').length,1);
});
for (const hintType of [2,3]) test('new interruption cancels an older explicit play awaiting permission: '+hintType, async()=>{
  const {s,n}=await rig();await s.setBackground(true);s.background();await settle();await s.pause();
  const gate=deferred();sdk.taskWait=gate.promise;const play=s.play();await settle();
  n.emit('audioInterrupt',{eventType:1,forceType:0,hintType});gate.resolve();await play;await settle();
  assert.equal(n.state,'paused');assert.equal(sdk.taskActive,false);assert.equal(s.canContinue,false);
  delete sdk.taskWait;await s.play();await settle();assert.equal(n.state,'playing');assert.equal(sdk.taskActive,true);
});
test('pause during delayed background resume prevents late playback', async () => {
  const { s, n } = await rig(); await s.setBackground(true); s.background(); await s.pause(); const wait = deferred(); sdk.taskWait = wait.promise;
  const playing = s.play(); await settle(); const pausing = s.pause(); wait.resolve(); await Promise.all([playing, pausing]);
  assert.equal(n.state, 'paused'); assert.equal(sdk.taskActive, false);
});
test('pause during pending native play overrides late playing event', async () => {
  const { s, n } = await rig(); await s.setBackground(true); s.background(); await s.pause();
  const wait = deferred(); n.playWait = wait.promise; const playing = s.play(); await settle(); await s.pause(); wait.resolve(); await playing; await settle();
  assert.equal(n.state, 'paused'); assert.equal(sdk.taskActive, false); assert.equal(s.canAutoAdvance, false);
});
test('paused time updates while obtaining resume grant do not cancel explicit play', async () => {
  const { s, n } = await rig(); await s.setBackground(true); s.background(); await s.pause();
  const wait = deferred(); sdk.taskWait = wait.promise; const playing = s.play(); await settle(); n.emit('timeUpdate', 12000);
  wait.resolve(); await playing; await settle(); assert.equal(n.state, 'playing'); assert.equal(sdk.taskActive, true);
});
test('disabling background while grant is pending cancels the eventual grant', async () => {
  const { s, v } = await rig(); const wait = deferred(); sdk.taskWait = wait.promise;
  const enabled = s.setBackground(true); await settle(); const disabled = s.setBackground(false); wait.resolve(); await Promise.all([enabled, disabled]);
  assert.equal(v.flags.backgroundEnabled, false); assert.equal(sdk.taskActive, false);
});
test('exit during pending background grant stops task and native player', async () => {
  const { s, n, session } = await rig(); const wait = deferred(); sdk.taskWait = wait.promise;
  const enabled = s.setBackground(true); await settle(); const closing = s.dispose(); wait.resolve(); await Promise.all([enabled, closing]);
  assert.equal(n.state, 'released'); assert.equal(sdk.taskActive, false); assert.equal(session.destroyed, 1);
});
test('exit during session creation destroys late session without activation', async () => {
  const wait = deferred(); sdk.sessionWait = wait.promise; const pending = rig(); await settle(); const closing = all[0].dispose(); wait.resolve();
  const { session } = await pending; await closing; assert.equal(session.destroyed, 1); assert.equal(session.activations, 0); assert.equal(SystemPlayback.current, undefined);
});
for (const stage of ['queued', 'grant', 'create', 'start']) {
  test('closing manual PiP cancels the old request during ' + stage, async () => {
    const { s, n, v } = await rig();
    const wait = deferred();
    if (stage === 'grant') sdk.taskWait = wait.promise;
    if (stage === 'create') sdk.createPiPWait = wait.promise;
    if (stage === 'start') sdk.startPiPWait = wait.promise;
    const starting = s.startPiP();
    if (stage !== 'queued') await settle();
    const closing = s.stopPiP();
    if (stage === 'start') await sdk.windows[0].emit('controlPanelActionEvent', 'playbackStateChanged', 0);
    wait.resolve();
    await Promise.all([starting, closing]);
    await settle();
    assert.equal(sdk.windows.length, ['create', 'start'].includes(stage) ? 1 : 0);
    assert.equal(sdk.windows[0]?.started ?? 0, stage === 'start' ? 1 : 0);
    assert.equal(sdk.windows[0]?.stopped ?? 0, stage === 'start' ? 1 : 0);
    assert.equal(v.states.some(state => state.pipActive), false);
    assert.equal(n.state, 'playing');
    assert.equal(sdk.taskActive, false);
    assert.deepEqual(v.errors, []);
    await s.startPiP();
    assert.equal(v.flags.pipActive, true);
    assert.equal(sdk.windows.length, 1);
    assert.equal(sdk.taskActive, true);
  });
}
test('a lock during window creation releases an unused PiP audio task', async () => {
  const { AppLock } = load('service/AppLock.ets');
  const { s, v } = await rig();
  const gate = deferred();
  sdk.createPiPWait = gate.promise;
  const starting = s.startPiP();
  await settle();
  AppLock.locked = true;
  try {
    gate.resolve();
    await starting;
    assert.equal(sdk.windows[0].started, 0);
    assert.equal(sdk.taskActive, false);
    assert.deepEqual(v.errors, []);
  } finally { AppLock.locked = false; }
});
test('unlocking before creation completes cannot revive the request stopped by the lock', async () => {
  const { AppLock } = load('service/AppLock.ets');
  const { s, v } = await rig();
  const gate = deferred();
  sdk.createPiPWait = gate.promise;
  const starting = s.startPiP();
  await settle();
  AppLock.locked = true;
  const pause = s.pause(), close = s.stopPiP();
  await settle();
  AppLock.locked = false;
  gate.resolve();
  await Promise.all([starting, pause, close]);
  assert.equal(sdk.windows[0].started, 0);
  assert.equal(v.states.some(state => state.pipActive), false);
  assert.deepEqual(v.errors, []);
  await s.startPiP();
  assert.equal(sdk.windows[0].started, 1);
  assert.equal(v.flags.pipActive, true);
  assert.equal(sdk.taskActive, false, 'paused manual entry needs no playback task');
});
for (const stage of ['grant', 'start']) {
  test('manual PiP rejection after cancellation during ' + stage + ' cannot report a stale failure', async () => {
    const { s, v } = await rig();
    const gate = deferred();
    if (stage === 'grant') sdk.taskWait = gate.promise;
    else sdk.startPiPWait = gate.promise;
    const starting = s.startPiP();
    await settle();
    const closing = s.stopPiP();
    sdk.failTask = stage === 'grant';
    sdk.failPiP = stage === 'start';
    gate.resolve();
    await Promise.all([starting, closing]);
    assert.deepEqual(v.errors, []);
    assert.equal(sdk.taskActive, false);
    assert.equal(v.flags.pipActive, false);
  });
}
test('an already submitted PiP start cannot take down independent hidden audio when cancelled', async () => {
  const { s, n, v } = await rig();
  await s.setBackground(true);
  const gate = deferred();
  sdk.startPiPWait = gate.promise;
  const starting = s.startPiP();
  await settle();
  await s.background();
  const closing = s.stopPiP();
  gate.resolve();
  await Promise.all([starting, closing]);
  await settle();
  assert.equal(sdk.windows[0].stopped, 1);
  assert.equal(v.states.some(state => state.pipActive), false);
  assert.equal(n.state, 'playing');
  assert.equal(s.canContinue, true);
  assert.equal(sdk.taskActive, true);
  assert.deepEqual(v.errors, []);
});
test('a cancelled controller ignores late actions and rejects an unexpected foreground STARTED', async () => {
  const { s, n, v } = await rig();
  const gate = deferred();
  sdk.createPiPWait = gate.promise;
  const starting = s.startPiP();
  await settle();
  const closing = s.stopPiP();
  gate.resolve();
  await Promise.all([starting, closing]);
  const window = sdk.windows[0];
  await window.emit('controlPanelActionEvent', 'playbackStateChanged', 0);
  await window.emit('controlPanelActionEvent', 'nextVideo');
  await window.emit('stateChange', 2);
  await settle();
  assert.equal(n.state, 'playing');
  assert.equal(v.next, 0);
  assert.equal(v.flags.pipActive, false);
  assert.equal(window.stopped, 1);
  assert.equal(sdk.taskActive, false);
  assert.deepEqual(v.errors, []);
});
test('permission lost during native submission closes the late window without a second stop command', async () => {
  const { AppLock } = load('service/AppLock.ets');
  const { s, v } = await rig();
  const gate = deferred();
  sdk.startPiPWait = gate.promise;
  const starting = s.startPiP();
  await settle();
  AppLock.locked = true;
  try {
    gate.resolve();
    await starting;
    await settle();
    assert.equal(sdk.windows[0].stopped, 1);
    assert.equal(v.states.some(state => state.pipActive), false);
    assert.equal(sdk.taskActive, false);
    assert.deepEqual(v.errors, []);
  } finally { AppLock.locked = false; }
});
test('a terminal window event before start resolves cannot reactivate a stopped window', async () => {
  const { s, v } = await rig();
  const platform = h.platform.get('@ohos.PiPWindow'), create = platform.create;
  platform.create = async config => {
    const window = await create(config);
    window.startPiP = async () => {
      await window.emit('stateChange', 2);
      await window.emit('stateChange', 4);
    };
    return window;
  };
  try {
    await s.startPiP();
    await settle();
    assert.equal(v.flags.pipActive, false);
    assert.equal(sdk.taskActive, false);
  } finally { platform.create = create; }
});
test('exit during PiP creation leaves late window inactive and auto-start disabled', async () => {
  const { s } = await rig(); const wait = deferred(); sdk.createPiPWait = wait.promise;
  const starting = s.startPiP(); await settle(); const closing = s.dispose(); assert.equal(s.controller.snapshot().state, 'paused'); wait.resolve(); await Promise.all([starting, closing]);
  assert.equal(sdk.windows[0].started, 0); assert.equal(sdk.windows[0].auto, false); assert.equal(sdk.taskActive, false);
});
test('exit during PiP startup stops the late native window', async () => {
  const { s } = await rig(); const wait = deferred(); sdk.startPiPWait = wait.promise;
  const starting = s.startPiP(); await settle(); const closing = s.dispose(); wait.resolve(); await Promise.all([starting, closing]);
  assert.equal(sdk.windows[0].stopped, 1); assert.equal(sdk.taskActive, false); assert.deepEqual(sdk.windows[0].handlers, {});
});
test('stop releases player, session and PiP once; stale callbacks cannot resurrect playback', async () => {
  const { s, n, session, v } = await rig(); await s.startPiP(); const latePlay = session.handlers.play;
  await command(session, 'stop'); await s.dispose(); latePlay(); await settle();
  assert.equal(n.state, 'released'); assert.equal(n.calls.filter(c => c[0] === 'release').length, 1); assert.equal(session.destroyed, 1);
  assert.equal(v.stopped, 1); assert.equal(sdk.windows[0].stopped, 1); assert.equal(sdk.taskActive, false); assert.equal(SystemPlayback.current, undefined);
});
test('failed task cleanup is visible and retry succeeds without double session destruction', async () => {
  const { s, session, v } = await rig(); await s.setBackground(true); sdk.failStopTask = true; await s.dispose();
  assert.equal(sdk.taskActive, true); assert.ok(v.errors.includes('background_stop_failed')); sdk.failStopTask = false; await s.dispose();
  assert.equal(sdk.taskActive, false); assert.equal(session.destroyed, 1); assert.equal(SystemPlayback.current, undefined);
});
test('failed PiP cleanup retains owner until a successful retry', async () => {
  const { s, v } = await rig(); await s.startPiP(); sdk.failStopPiP = true; await s.dispose();
  assert.equal(SystemPlayback.current, s); assert.equal(v.flags.pipActive, true); assert.ok(v.errors.includes('system_playback_cleanup_failed'));
  sdk.failStopPiP = false; await s.dispose(); assert.equal(sdk.windows[0].stopped, 1); assert.equal(v.flags.pipActive, false); assert.equal(SystemPlayback.current, undefined);
});
test('failed session destruction retains ownership and is retried', async () => {
  const { s, session, v } = await rig(); sdk.failDestroySession = true; await s.dispose();
  assert.equal(SystemPlayback.current, s); assert.equal(session.destroyed, 0); assert.ok(v.errors.includes('system_playback_cleanup_failed'));
  sdk.failDestroySession = false; await s.dispose(); assert.equal(session.destroyed, 1); assert.equal(SystemPlayback.current, undefined);
});
test('new owner disposes previous player and session before activating replacement', async () => {
  const old = await rig(); await old.s.setBackground(true); const replacement = await rig(route(episode('e2', 1, 2)));
  assert.equal(old.n.state, 'released'); assert.equal(old.session.destroyed, 1); assert.equal(SystemPlayback.current, replacement.s); assert.equal(sdk.taskActive, false);
});
test('a vanished system session is replaced without replaying or reopening the paused video', async () => {
  const { s, c, n, session, v } = await rig();
  await s.pause(); c.seek(21000); await settle();
  const oldPlay = session.handlers.play, oldStop = session.handlers.stop;
  const before = n.calls.length;
  session.lost(); await settle();
  assert.equal(sdk.sessions.length, 2);
  const replacement = sdk.sessions[1];
  assert.equal(replacement.active, true);
  assert.equal(v.flags.ready, true);
  assert.equal(replacement.metadata.at(-1).assetId, 'e1');
  assert.equal(replacement.states.at(-1).position.elapsedTime, 21000);
  assert.equal(replacement.states.at(-1).state, session.states.at(-1).state);
  oldPlay(); oldStop(); await settle();
  assert.equal(n.calls.length, before);
  assert.equal(n.state, 'paused');
  await command(replacement, 'play');
  assert.equal(n.state, 'playing'); assert.equal(nativePlayers.length, 1);
});
for (const stage of ['setAVMetadata', 'setAVPlaybackState']) {
  test('missing session during ' + stage + ' repairs only the system controls', async () => {
    const { s, c, n, session, v } = await rig();
    session[stage] = async () => { throw { code: 6600102 }; };
    c.seek(6200); s.sync(true); await settle();
    assert.equal(sdk.sessions.length, 2);
    assert.equal(sdk.sessions[1].states.at(-1).position.elapsedTime, 6200);
    assert.equal(v.flags.ready, true); assert.equal(n.state, 'playing');
    assert.deepEqual(v.errors, []);
  });
}
for (const code of [6600101, 401, '6600102', undefined]) {
  test('publication error ' + code + ' does not imply a destroyed session', async () => {
    const { s, session, v } = await rig();
    session.setAVMetadata = async () => { throw { code, message: '6600102' }; };
    s.sync(true); await settle();
    assert.equal(sdk.sessions.length, 1); assert.equal(v.flags.ready, true);
    assert.ok(v.errors.includes('session_update_failed'));
  });
}
async function sessionQuery(apiLevel, lookup, action) {
  const api = h.platform.get('@ohos.multimedia.avsession');
  const device = h.platform.get('@ohos.deviceInfo');
  const level = device.sdkApiVersion, original = api.getAVSession;
  let calls = 0;
  device.sdkApiVersion = apiLevel;
  api.getAVSession = async context => {
    ++calls;
    assert.equal(context, sdk.context);
    return lookup();
  };
  try { await action(() => calls); }
  finally {
    device.sdkApiVersion = level;
    if (original) api.getAVSession = original; else delete api.getAVSession;
  }
}
for (const mode of ['foreground', 'audio', 'pip']) {
  test('pause repairs an unreported session loss without leaving ' + mode, async () => {
    const { s, c, session, n, v } = await rig();
    if (mode === 'audio') await s.setBackground(true);
    if (mode === 'pip') await s.startPiP();
    if (mode !== 'foreground') await s.background();
    c.seek(12300);
    await settle();
    session.active = false;
    await sessionQuery(22, () => { throw { code: 6600102 }; }, async calls => {
      await s.pause(); await settle();
      assert.equal(calls(), 1);
      assert.equal(sdk.sessions.length, 2);
      const replacement = sdk.sessions[1];
      assert.equal(replacement.active, true);
      assert.equal(replacement.states.at(-1).position.elapsedTime, 12300);
      assert.equal(replacement.states.at(-1).state, 3);
      assert.equal(replacement.metadata.at(-1).assetId, session.metadata.at(-1).assetId);
      assert.equal(n.state, 'paused');
      assert.equal(c.resumeOnReturn, false);
      assert.equal(!!sdk.taskActive, false);
      assert.equal(v.flags.pipActive, mode === 'pip');
      await command(session, 'play');
      assert.equal(n.state, 'paused');
      await command(replacement, 'play');
      assert.equal(n.state, 'playing');
      assert.equal(!!sdk.taskActive, mode !== 'foreground');
      assert.equal(nativePlayers.length, 1);
      assert.deepEqual(v.errors, []);
    });
  });
}
for (const [level, code] of [[12, 6600102], [21, 6600102], [22, 6600101], [26, '6600102'], [26, 0]]) {
  test('a pause keeps a live or unconfirmed session ' + [level, typeof code, code], async () => {
    const { s, session, n, v } = await rig();
    await sessionQuery(level, () => { if (code) throw { code }; return session; }, async calls => {
      await command(session, 'pause');
      for (let i = 0; i < 20; i++) s.sync(true);
      await settle();
      assert.equal(calls(), level < 22 ? 0 : 1);
      assert.equal(n.state, 'paused');
      assert.equal(sdk.sessions.length, 1);
      assert.deepEqual(v.errors, []);
    });
  });
}
test('task release and a later explicit play do not wait on the pause lookup', async () => {
  const { s, n } = await rig(), gate = deferred();
  await s.setBackground(true);
  await s.background();
  await sessionQuery(26, async () => { await gate.promise; throw { code: 6600102 }; }, async calls => {
    try {
      let done = false;
      s.pause().then(() => { done = true; });
      await settle();
      assert.equal(done, true);
      assert.equal(calls(), 1);
      assert.equal(sdk.taskActive, false);
      assert.equal(n.state, 'paused');
      await s.play(); await settle();
      assert.equal(n.state, 'playing');
      assert.equal(sdk.taskActive, true);
      gate.resolve(); await settle();
      assert.equal(sdk.sessions.length, 2);
      assert.equal(sdk.sessions[1].states.at(-1).state, 2);
      assert.equal(n.state, 'playing');
      assert.equal(sdk.taskActive, true);
    } finally { gate.resolve(); }
  });
});
test('a late pause lookup does not replace the session already repaired by its observer', async () => {
  const { s, session, n, v } = await rig(), gate = deferred();
  await sessionQuery(26, async () => { await gate.promise; throw { code: 6600102 }; }, async calls => {
    try {
      await s.pause(); await settle();
      assert.equal(calls(), 1);
      session.lost(); await settle();
      await command(sdk.sessions[1], 'play');
      gate.resolve(); await settle();
      assert.equal(sdk.sessions.length, 2);
      assert.equal(v.flags.ready, true);
      assert.equal(n.state, 'playing');
      assert.deepEqual(v.errors, []);
    } finally { gate.resolve(); }
  });
});
test('a pause query overlapping foreground return and shutdown never recreates a closed owner', async () => {
  const { s, session } = await rig(), gate = deferred();
  await sessionQuery(26, async () => { await gate.promise; throw { code: 6600102 }; }, async calls => {
    try {
      await s.pause(); await settle();
      assert.equal(calls(), 1);
      await s.background(); s.foreground(); await settle();
      assert.equal(calls(), 1);
      await s.dispose();
      gate.resolve(); await settle();
      assert.equal(session.destroyed, 1);
      assert.equal(SystemPlayback.current, undefined);
      assert.equal(sdk.sessions.length, 1);
    } finally { gate.resolve(); }
  });
});
test('pause under revoked control does not try to restore access', async () => {
  const { s, n } = await rig();
  s.view.canControl = () => false;
  await sessionQuery(26, () => { throw { code: 6600102 }; }, async calls => {
    await s.pause(); await settle();
    assert.equal(n.state, 'paused');
    assert.equal(calls(), 0);
    assert.equal(sdk.sessions.length, 1);
  });
});
test('a transient hide without explicit pause checks the session only on return', async () => {
  const { s, session, n } = await rig();
  await sessionQuery(26, () => session, async calls => {
    await s.background(); await settle();
    assert.equal(calls(), 0);
    assert.equal(n.state, 'paused');
    s.foreground(); await settle();
    assert.equal(calls(), 1);
    assert.equal(n.state, 'playing');
  });
});
async function withSessionObserver(active, action) {
  const api = h.platform.get('@ohos.multimedia.avsession'), create = api.createAVSession;
  const calls = { checks: 0, reads: 0 };
  api.createAVSession = async (...args) => {
    const session = await create(...args);
    const original = session.getController.bind(session);
    session.getController = async () => {
      ++calls.reads;
      const observer = await original();
      observer.isActiveSync = () => {
        ++calls.checks;
        return active(session);
      };
      return observer;
    };
    return session;
  };
  try { await action(calls); }
  finally { api.createAVSession = create; }
}
for (const result of [true, false, 6600103, 6600102]) {
  test('pause reuses the session observer and only trusts a positive active state ' + result, async () => {
    await withSessionObserver(() => {
      if (typeof result === 'number') throw { code: result };
      return result;
    }, async observer => {
      const { s, session, n, v } = await rig();
      await sessionQuery(26, () => session, async calls => {
        await s.pause(); await settle();
        assert.equal(observer.checks, 1);
        assert.equal(calls(), result === true ? 0 : 1);
        assert.equal(observer.reads, 1);
        assert.equal(n.state, 'paused');
        assert.equal(sdk.sessions.length, 1);
        assert.deepEqual(v.errors, []);
      });
    });
  });
}
for (const mode of ['resume', 'paused', 'audio', 'pip']) {
  for (const pageFirst of [true, false]) {
    test('foreground keeps the observed session during repeated returns ' + [mode, pageFirst], async () => {
      await withSessionObserver(session => session.active, async observer => {
        const { s, n, session, v } = await rig();
        if (mode === 'paused') await s.pause();
        if (mode === 'audio') await s.setBackground(true);
        if (mode === 'pip') await s.startPiP();
        await sessionQuery(22, () => session, async calls => {
          for (let i = 1; i <= 8; ++i) {
            await s.background(!pageFirst); await s.background(pageFirst);
            assert.equal(n.state, ['resume', 'paused'].includes(mode) ? 'paused' : 'playing');
            s.foreground(pageFirst); await settle();
            assert.equal(observer.checks, i - 1);
            s.foreground(!pageFirst); s.foreground(!pageFirst); await settle();
            assert.equal(calls(), 0);
            assert.equal(observer.checks, i);
            assert.equal(observer.reads, 1);
            assert.equal(n.state, mode === 'paused' ? 'paused' : 'playing');
            assert.equal(!!sdk.taskActive, mode === 'audio' || mode === 'pip');
            assert.equal(v.flags.ready, true);
            assert.equal(session.destroyed, 0);
          }
          assert.deepEqual(v.errors, []);
          assert.equal(nativePlayers.length, 1);
          assert.equal(sdk.sessions.length, 1);
        });
      });
    });
  }
}
for (const result of [false, 6600103, 6600102]) {
  for (const missing of [false, true]) {
    test('foreground confirms loss separately from observer status ' + [result, missing], async () => {
      await withSessionObserver(() => {
        if (typeof result === 'number') throw { code: result };
        return result;
      }, async observer => {
        const { s, session, n, v } = await rig();
        await s.setBackground(true); await s.background();
        await sessionQuery(26, () => {
          if (missing) throw { code: 6600102 };
          return session;
        }, async calls => {
          s.foreground(); await settle();
          assert.equal(calls(), 1);
          assert.equal(observer.checks, 1);
          assert.equal(sdk.sessions.length, missing ? 2 : 1);
          assert.equal(sdk.sessions.at(-1).active, true);
          assert.equal(n.state, 'playing');
          assert.equal(sdk.taskActive, true);
          assert.deepEqual(v.errors, []);
        });
      });
    });
  }
}
test('an active observer cannot skip the shutdown check while publication is blocked', async () => {
  await withSessionObserver(() => true, async observer => {
    const { s, session } = await rig(), gate = deferred();
    session.setAVMetadata = () => gate.promise;
    s.sync(true); await settle();
    await sessionQuery(26, () => { throw { code: 6600102 }; }, async calls => {
      const closed = s.dispose();
      try {
        await settle();
        assert.equal(calls(), 1);
        assert.equal(observer.checks, 0);
        assert.equal(SystemPlayback.current, undefined);
        assert.equal(sdk.sessions.length, 1);
      } finally { gate.resolve(); await closed; }
    });
  });
});

for (const mode of ['foreground', 'audio', 'pip']) {
  test('native pause without a command detects missed session loss in ' + mode, async () => {
    const { s, session, n, v } = await rig();
    if (mode === 'audio') await s.setBackground(true);
    if (mode === 'pip') await s.startPiP();
    if (mode !== 'foreground') await s.background();
    session.active = false;
    await sessionQuery(26, () => { throw { code: 6600102 }; }, async calls => {
      n.change('paused'); await settle();
      n.change('paused'); s.sync(true); await settle();
      assert.equal(calls(), 1);
      assert.equal(sdk.sessions.length, 2);
      assert.equal(sdk.sessions[1].states.at(-1).state, 3);
      assert.equal(n.state, 'paused');
      assert.equal(!!sdk.taskActive, false);
      assert.equal(v.flags.pipActive, mode === 'pip');
      assert.deepEqual(v.errors, []);
    });
  });
}
test('an old pause confirmation cannot check a session after control was revoked', async () => {
  const { s, n } = await rig(), gate = deferred();
  n.pause = async () => { await gate.promise; n.change('paused'); };
  await sessionQuery(26, () => { throw { code: 6600102 }; }, async calls => {
    const pending = s.pause();
    s.view.canControl = () => false;
    gate.resolve(); await pending; await settle();
    assert.equal(calls(), 0);
    assert.equal(n.state, 'paused');
    assert.equal(sdk.sessions.length, 1);
  });
});

async function autoWindow() {
  const r = await rig();
  r.s.autoPiP = () => true;
  r.s.refreshAutoPiP(); await settle();
  const win = sdk.windows[0];
  await win.autoEnter();
  await r.s.background(true);
  return { ...r, win, ability: new EntryAbility() };
}
for (const pageFirst of [false, true]) {
  test('reopening the app restores the same playing surface after both owners return, page first ' + pageFirst, async () => {
    const { s, n, win, v, ability } = await autoWindow();
    await s.background();
    ability.onNewWant();
    s.foreground(!pageFirst); await settle();
    assert.equal(win.stopped, 0);
    s.foreground(pageFirst); await settle();
    assert.equal(win.stopped, 1);
    assert.equal(v.flags.pipActive, false);
    assert.equal(n.state, 'playing');
    assert.equal(win.auto, true);
    assert.equal(sdk.taskActive, true);
    await win.autoEnter(); await s.background(true);
    assert.equal(v.flags.pipActive, true);
    ability.onForeground(); await settle();
    assert.equal(win.stopped, 1);
    ability.onNewWant(); ability.onNewWant(); await settle();
    assert.equal(win.stopped, 2);
    assert.deepEqual(v.errors, []);
  });
}
test('return via the singleton entry keeps a paused small window paused', async () => {
  const { s, n, win, ability } = await autoWindow();
  await s.pause(); ability.onNewWant(); ability.onForeground(); await settle();
  assert.equal(n.state, 'paused');
  assert.equal(win.stopped, 1);
  assert.equal(win.auto, false);
  assert.equal(sdk.taskActive, false);
});
test('an entry request before manual PiP cannot close a later window', async () => {
  const { s, v } = await rig();
  const ability = new EntryAbility();
  ability.onNewWant(); await s.startPiP(); await s.background(true);
  ability.onForeground(); await settle();
  assert.equal(v.flags.pipActive, true);
  ability.onNewWant(); await settle();
  assert.equal(v.flags.pipActive, false);
});
test('a system restore already underway owns its native stop', async () => {
  const { win, ability, v } = await autoWindow();
  ability.onNewWant(); await win.emit('stateChange', 5);
  ability.onForeground(); await settle();
  assert.equal(win.stopped, 0);
  await win.emit('stateChange', 4); await settle();
  assert.equal(win.auto, true);
  assert.equal(v.flags.pipActive, false);
});
for (const cause of ['hide', 'restore', 'dispose', 'denied']) {
  test('queued app return cannot close a stale window after ' + cause, async () => {
    const { s, win, ability } = await autoWindow();
    const wait = deferred();
    s.pipWork = s.pipWork.then(() => wait.promise);
    ability.onNewWant(); ability.onForeground(); await settle();
    if (cause === 'hide') { await s.background(true); ability.onForeground(); }
    if (cause === 'restore') await win.emit('stateChange', 5);
    if (cause === 'denied') s.view.canControl = () => false;
    const closing = cause === 'dispose' ? s.dispose() : undefined;
    wait.resolve(); await closing; await settle();
    assert.equal(win.stopped, cause === 'dispose' ? 1 : 0);
    if (cause === 'denied') s.view.canControl = () => true;
    if (cause === 'restore') await win.emit('stateChange', 4);
  });
}
test('native close failure keeps the window available for a new return request', async () => {
  const { ability, v, win } = await autoWindow();
  sdk.failStopPiP = true;
  try { ability.onNewWant(); ability.onForeground(); await settle(); }
  finally { sdk.failStopPiP = false; }
  assert.equal(v.flags.pipActive, true);
  assert.deepEqual(v.errors, ['pip_failed']);
  ability.onNewWant(); await settle();
  assert.equal(win.stopped, 1);
  assert.equal(win.auto, true);
});

for (const paused of [true, false]) {
  test('foreground detects missed destruction after both visibility notifications, paused=' + paused, async () => {
    const { s, n, session, c, v } = await rig();
    if (paused) await s.pause();
    c.seek(12600);
    await s.background(); await s.background(true);
    session.active = false;
    await sessionQuery(22, () => { throw { code: 6600102 }; }, async calls => {
      s.foreground(true); await settle();
      assert.equal(calls(), 0);
      s.foreground(); s.foreground(); await settle();
      assert.equal(sdk.sessions.length, 2);
      assert.equal(calls(), 1);
      assert.equal(sdk.sessions[1].active, true);
      assert.equal(sdk.sessions[1].states.at(-1).position.elapsedTime, 12600);
      assert.equal(n.state, paused ? 'paused' : 'playing');
      assert.equal(nativePlayers.length, 1);
      assert.deepEqual(v.errors, []);
    });
  });
}
for (const [level, code] of [[12, 6600102], [21, 6600102], [22, 6600101], [26, '6600102'], [26, 0]]) {
  test('session presence check respects API and error identity ' + [level, typeof code, code], async () => {
    const { s, session, n, v } = await rig();
    await s.pause();
    await sessionQuery(level, () => { if (code) throw { code }; return session; }, async calls => {
      await s.background(); s.foreground(); await settle();
      assert.equal(calls(), level < 22 ? 0 : 1);
      assert.equal(sdk.sessions.length, 1);
      assert.equal(session.active, true);
      assert.equal(n.state, 'paused');
      assert.deepEqual(v.errors, []);
    });
  });
}
test('slow presence read is shared and cannot invalidate a newer owner', async () => {
  const { s } = await rig();
  const gate = deferred();
  await sessionQuery(26, async () => { await gate.promise; throw { code: 6600102 }; }, async calls => {
    try {
      for (let i = 0; i < 3; ++i) {
        await s.background(); s.foreground(); await settle();
      }
      assert.equal(calls(), 1);
      const opening = rig(route(episode('e2', 2, 1))); await settle();
      assert.equal(sdk.sessions.length, 2);
      const next = await opening;
      gate.resolve(); await settle();
      assert.equal(SystemPlayback.current, next.s);
      assert.equal(next.session.active, true);
      assert.equal(next.session.metadata.at(-1).assetId, 'e2');
      assert.equal(sdk.sessions.length, 2);
    } finally { gate.resolve(); }
  });
});
test('presence check on exit releases a blocked publication only for a confirmed missing session', async () => {
  const { s, session } = await rig();
  const gate = deferred();
  session.setAVMetadata = () => gate.promise;
  s.sync(true); await settle();
  await sessionQuery(26, () => { throw { code: 6600102 }; }, async calls => {
    const closed = s.dispose();
    try {
      await settle();
      assert.equal(calls(), 1);
      assert.equal(SystemPlayback.current, undefined);
      assert.equal(session.destroyed, 0);
      assert.equal(sdk.sessions.length, 1);
    } finally { gate.resolve(); await closed; }
  });
});
// Observer setup is optional after activation. Delay only that read, never the
// creation, activation or release of the actual media session.
function holdObserver(code) {
  const api = h.platform.get('@ohos.multimedia.avsession');
  const create = api.createAVSession;
  const gate = deferred();
  let calls = 0;
  api.createAVSession = async (...args) => {
    const session = await create(...args);
    const get = session.getController.bind(session);
    session.getController = async () => {
      ++calls;
      await gate.promise;
      if (code) throw { code };
      return get();
    };
    return session;
  };
  return {
    restore() { api.createAVSession = create; },
    release() { gate.resolve(); },
    requested() { assert.equal(calls, 1); }
  };
}
for (const replacement of [false, true]) {
  for (const code of [0, 6600102, 6600101]) {
    test('late controller lookup cannot block or retake the next page ' + [replacement, code], async () => {
      const first = replacement ? await rig() : undefined;
      const observer = holdObserver(code);
      let starting, next;
      try {
        if (first) first.session.lost();
        else starting = rig();
        await settle();
        observer.requested();
        observer.restore();
        const old = sdk.sessions.at(-1);
        assert.equal(old.active, true);
        next = rig(route(episode('e2', 2, 1)));
        await settle();
        assert.equal(old.destroyed, 1);
        assert.equal(sdk.sessions.at(-1).metadata.at(-1).assetId, 'e2');
        const newer = await next;
        observer.release(); await settle();
        assert.equal(old.ended, undefined);
        assert.equal(SystemPlayback.current, newer.s);
        assert.equal(sdk.sessions.filter(s => s.active).length, 1);
        assert.equal(sdk.sessions.length, replacement ? 3 : 2);
        assert.deepEqual(newer.v.errors, []);
        await command(newer.session, 'pause');
        assert.equal(newer.n.state, 'paused');
      } finally {
        observer.restore(); observer.release(); await starting; await next;
      }
    });
  }
}
for (const code of [0, 6600101, 6600102]) {
  test('foreground playback starts before controller lookup completes ' + code, async () => {
    const observer = holdObserver(code);
    const opening = rig();
    try {
      await settle(); observer.requested(); observer.restore();
      assert.equal(nativePlayers.length, 1);
      assert.equal(nativePlayers[0].state, 'playing');
      observer.release();
      const { s, v } = await opening; await settle();
      assert.equal(v.flags.ready, true);
      assert.equal(sdk.sessions.length, code === 6600102 ? 2 : 1);
      if (code !== 6600101) assert.equal(typeof sdk.sessions.at(-1).ended, 'function');
      await s.pause();
      assert.equal(nativePlayers[0].state, 'paused');
      assert.deepEqual(v.errors, []);
    } finally { observer.restore(); observer.release(); await opening; }
  });
}
for (const stage of ['setAVMetadata', 'setAVPlaybackState']) {
  for (const loss of ['before-wait', 'during-wait', 'none']) {
    test('handoff with pending ' + stage + ' and loss ' + loss, async () => {
      const { s, n, session, v } = await rig();
      await s.startPiP(); await s.setBackground(true); await settle();
      const gate = deferred();
      let submitted = 0;
      session[stage] = async () => { ++submitted; await gate.promise; if (loss !== 'none') throw { code: 6600102 }; };
      const late = session.ended;
      s.sync(true); await settle();
      assert.equal(submitted, 1);
      const close = s.dispose();
      if (loss === 'before-wait') session.lost();
      const successor = rig(route(episode('e2', 2, 1)));
      try {
        await settle();
        assert.equal(n.state, 'released');
        assert.equal(sdk.windows[0].stopped, 1);
        assert.equal(sdk.taskActive, false);
        if (loss !== 'before-wait') {
          assert.equal(sdk.sessions.length, 1);
          assert.equal(session.destroyed, 0);
        }
        if (loss === 'during-wait') session.lost();
        if (loss === 'none') gate.resolve();
        await settle();
        assert.equal(sdk.sessions.length, 2);
        assert.equal(sdk.sessions[1].active, true);
        assert.equal(session.destroyed, 1);
        assert.equal(session.ended, undefined);
        const current = await successor;
        gate.resolve(); late(); await settle();
        assert.equal(SystemPlayback.current, current.s);
        assert.equal(current.session.metadata.at(-1).assetId, 'e2');
        assert.equal(current.n.state, 'playing');
        assert.deepEqual(v.errors, []);
        assert.equal(sdk.sessions.length, 2);
      } finally { gate.resolve(); await close; await successor; }
    });
  }
}
for (const code of [6600102, 6600101, '6600102']) {
  test('publication rejected during exit, missing session requires numeric code ' + typeof code + ' ' + code, async () => {
    const { s, session, v } = await rig();
    const wait = deferred();
    let called = false;
    const destroy = session.destroy.bind(session);
    session.destroy = async () => { called = true; await destroy(); };
    session.setAVMetadata = async () => { await wait.promise; throw { code }; };
    s.sync(true); await settle();
    const closing = s.dispose(); await settle();
    wait.resolve(); await closing;
    assert.equal(called, code !== 6600102);
    assert.equal(session.ended, undefined);
    assert.equal(SystemPlayback.current, undefined);
    assert.equal(sdk.sessions.length, 1);
    assert.deepEqual(v.errors, []);
  });
}
test('queued destruction during deactivation prevents another destroy without reviving the owner', async () => {
  const { s, session, v } = await rig();
  const ended = session.ended;
  const wait = deferred();
  let deactivating = false;
  session.deactivate = async () => { deactivating = true; await wait.promise; };
  const closing = s.dispose(); await settle();
  try {
    assert.equal(deactivating, true);
    assert.equal(session.ended, undefined);
    session.lost(); ended();
  } finally { wait.resolve(); await closing; }
  assert.equal(session.destroyed, 1);
  assert.equal(sdk.sessions.length, 1);
  assert.equal(SystemPlayback.current, undefined);
  assert.deepEqual(v.errors, []);
});
test('a delayed update of a lost session cannot publish to the replacement or block its controls', async () => {
  const { s, c, session, v } = await rig();
  const wait = deferred(), before = session.states.length;
  session.setAVMetadata = () => wait.promise;
  s.sync(true); await settle(); session.lost(); await settle();
  c.seek(8600); s.sync(true); await settle();
  assert.equal(sdk.sessions[1].states.at(-1).position.elapsedTime, 8600);
  wait.resolve(); await settle();
  assert.equal(session.states.length, before); assert.deepEqual(v.errors, []);
});
test('duplicate and late loss notifications cannot revive the previous owner', async () => {
  const { s, session } = await rig();
  const late = session.ended;
  session.lost(); late(); await settle(); late(); await settle();
  assert.equal(sdk.sessions.length, 2);
  await s.dispose(); late(); await settle();
  assert.equal(sdk.sessions.length, 2); assert.equal(SystemPlayback.current, undefined);
  assert.equal(sdk.sessions[1].ended, undefined);
});
test('loss during switch to a new page cannot deadlock the handoff or leave an extra session', async () => {
  const old = await rig(), wait = deferred();
  sdk.sessionWait = wait.promise;
  old.session.lost(); await settle();
  const creating = rig(route(episode('e2', 2, 1)));
  await settle(); wait.resolve();
  const current = await creating; await settle();
  assert.equal(SystemPlayback.current, current.s);
  assert.equal(current.v.flags.ready, true);
  assert.equal(sdk.sessions.filter(item => item.active).length, 1);
  assert.equal(current.session.metadata.at(-1).assetId, 'e2');
});
test('dispose before the queued replacement cannot create an orphan session', async () => {
  const { s, session } = await rig();
  session.lost(); await s.dispose(); await settle();
  assert.equal(sdk.sessions.length, 1); assert.equal(SystemPlayback.current, undefined);
});
test('a lost session while locked does not recreate controls or resume playback', async () => {
  const { s, n, session, v } = await rig();
  s.view.canControl = () => false;
  await s.pause();
  session.lost(); await settle();
  assert.equal(sdk.sessions.length, 1); assert.equal(v.flags.ready, false);
  assert.equal(n.state, 'paused');
});
test('revocation while a replacement is being created destroys the unpublished session', async () => {
  const { s, session, v } = await rig(), wait = deferred();
  sdk.sessionWait = wait.promise; session.lost(); await settle();
  s.view.canControl = () => false;
  wait.resolve(); await s.initialize(); await settle();
  assert.equal(v.flags.ready, false);
  assert.equal(sdk.sessions.length, 2);
  assert.equal(sdk.sessions[1].activations, 0);
  assert.equal(sdk.sessions[1].destroyed, 1);
});
test('a replacement adopts the newest frame while creation is pending', async () => {
  const { s, c, session } = await rig(), wait = deferred();
  sdk.sessionWait = wait.promise; session.lost(); await settle();
  c.seek(13500); await s.pause(); wait.resolve(); await s.initialize(); await settle();
  assert.equal(sdk.sessions[1].states.at(-1).position.elapsedTime, 13500);
  assert.equal(sdk.sessions[1].states.at(-1).state, h.platform.get('@ohos.multimedia.avsession').PlaybackState.PLAYBACK_STATE_PAUSE);
});
test('repeated loss stops retrying and leaves foreground playback available', async () => {
  const { s, session, v, n } = await rig();
  session.lost(); await settle();
  sdk.sessions[1].lost(); await settle();
  s.sync(true); await s.initialize(); await settle();
  assert.equal(sdk.sessions.length, 2); assert.equal(v.flags.ready, false);
  assert.equal(n.state, 'playing'); assert.ok(v.errors.includes('session_unavailable'));
});
test('failed recovery releases hidden playback and its background task', async () => {
  const { s, session, v, n } = await rig();
  await s.setBackground(true); s.background(); await settle();
  assert.equal(sdk.taskActive, true);
  sdk.failSession = true;
  session.lost(); await settle();
  assert.equal(sdk.sessions.length, 2);
  assert.equal(n.state, 'paused'); assert.equal(v.flags.backgroundEnabled, false);
  assert.equal(sdk.taskActive, false); assert.equal(v.flags.ready, false);
});
test('an already missing session cannot block the next player during cleanup', async () => {
  const old = await rig();
  old.session.destroy = async () => { throw { code: 6600102 }; };
  const next = await rig(route(episode('e2', 2, 1)));
  assert.equal(next.v.flags.ready, true);
  assert.equal(SystemPlayback.current, next.s);
  assert.ok(!old.v.errors.includes('system_playback_cleanup_failed'));
});
test('metadata publication coalesces slow requests and finishes with new route identity', async () => {
  const { s, c, session } = await rig(); const wait = deferred(); sdk.metadataWait = wait.promise;
  c.seek(1000); s.sync(true); await settle(); await c.open(route(episode('e2', 1, 2), 'source-b'), 'surface-main'); await settle();
  c.seek(23000); s.sync(true); delete sdk.metadataWait; wait.resolve(); await settle();
  assert.equal(session.metadata.at(-1).assetId, 'e2'); assert.equal(session.states.at(-1).position.elapsedTime, 23000);
});
test('terminal queue releases background task without restarting native player', async () => {
  const { s, n } = await rig(); await s.setBackground(true); n.change('completed'); await s.queueEnded();
  assert.equal(n.state, 'completed'); assert.equal(sdk.taskActive, false); assert.equal(s.canAutoAdvance, false);
});
test('UIAbility background/foreground share page controller and destruction cleans resources', async () => {
  const { s, n, session } = await rig(); await s.setBackground(true); const ability = new EntryAbility(); ability.onBackground(); await settle();
  assert.equal(n.state, 'playing'); ability.onForeground(); assert.equal(n.state, 'playing'); ability.onDestroy(); await s.dispose();
  assert.equal(session.destroyed, 1); assert.equal(n.state, 'released'); assert.equal(sdk.taskActive, false);
});
test('actual player page continues next episode in authorized background and updates session metadata', async () => {
  const p = await page(); const original = AppService.nextPlayback; AppService.nextPlayback = async () => route(episode('e2', 1, 2));
  try { await p.system.setBackground(true); p.onPageHide(); nativePlayers.at(-1).change('completed'); await settle();
    assert.equal(p.route.item.Id, 'e2'); assert.equal(nativePlayers.at(-1).state, 'playing'); assert.equal(nativePlayers.at(-1).calls.some(c => c[0] === 'seek'), false);
    assert.equal(sdk.sessions[0].metadata.at(-1).assetId, 'e2'); assert.equal(sdk.taskActive, true);
  } finally { AppService.nextPlayback = original; p.aboutToDisappear(); await settle(); }
});
for (const failure of [false, true]) test('lock cycle cancels a background lookup without a stale prompt, failure=' + failure, async () => {
  const p = await page(), original = AppService.nextPlayback, wait = deferred();
  let cancelled = 0;
  AppService.nextPlayback = (_, visit) => {
    visit.cancel = () => { ++cancelled; };
    return wait.promise;
  };
  try {
    await p.system.setBackground(true); p.onPageHide();
    nativePlayers[0].change('completed'); await settle();
    p.locked = true; p.windowStateChanged(); p.locked = false; p.windowStateChanged();
    if (failure) wait.resolve(Promise.reject(Error('network_failed')));
    else wait.resolve(route(episode('e2', 1, 2)));
    await settle();
    assert.equal(cancelled, 1); assert.equal(p.route.item.Id, 'e1'); assert.equal(p.message, '');
    assert.equal(p.busy, false); assert.equal(sdk.taskActive, false); assert.equal(nativePlayers.length, 1);
  } finally { AppService.nextPlayback = original; p.aboutToDisappear(); await settle(); }
});
test('pause during delayed auto-next response prevents new player startup', async () => {
  const p = await page(); const original = AppService.nextPlayback, wait = deferred(); AppService.nextPlayback = () => wait.promise;
  try { await p.system.setBackground(true); p.onPageHide(); nativePlayers[0].change('completed'); await settle(); await p.system.pause();
    wait.resolve(route(episode('e2', 1, 2))); await settle(); assert.equal(p.route.item.Id, 'e1'); assert.equal(nativePlayers.length, 1); assert.equal(sdk.taskActive, false);
  } finally { AppService.nextPlayback = original; p.aboutToDisappear(); await settle(); }
});
test('lock-screen pause cancels delayed manual next even while page is visible', async () => {
  const p = await page(); const original = AppService.nextPlayback, wait = deferred(); AppService.nextPlayback = () => wait.promise;
  try { const next = p.system.next(); await settle(); await p.system.pause(); wait.resolve(route(episode('e2', 1, 2))); await next; await settle();
    assert.equal(p.route.item.Id, 'e1'); assert.equal(nativePlayers.length, 1); assert.equal(nativePlayers[0].state, 'paused');
  } finally { AppService.nextPlayback = original; p.aboutToDisappear(); await settle(); }
});
test('page terminal episode cancels task and lock-screen stop allows explicit UI restart', async () => {
  const p = await page(); const original = AppService.nextPlayback; AppService.nextPlayback = async () => undefined;
  try { await p.system.setBackground(true); p.onPageHide(); nativePlayers[0].change('completed'); await settle(); assert.equal(sdk.taskActive, false);
    p.onPageShow(); await command(sdk.sessions[0], 'stop'); assert.equal(p.state, 'released'); await p.toggle(); await settle();
    assert.equal(nativePlayers.at(-1).state, 'playing'); assert.equal(sdk.sessions.length, 2); all.push(p.system);
  } finally { AppService.nextPlayback = original; p.aboutToDisappear(); await settle(); }
});
test('page exit always cleans active PiP and background task', async () => {
  const p = await page(); await p.system.startPiP(); await p.system.setBackground(true); p.onPageHide(); const owner = p.system;
  p.aboutToDisappear(); await owner.dispose(); assert.equal(sdk.taskActive, false); assert.equal(sdk.windows[0].stopped, 1); assert.equal(sdk.sessions[0].destroyed, 1);
});
(async () => {
  for (const [name, fn] of tests) {
    h.reset(); all.length = 0; SystemPlayback.current = undefined;
    try { await fn(); await settle(); console.log('PASS ' + name); }
    finally { delete sdk.taskWait; delete sdk.sessionWait; sdk.failStopTask = false; for (const s of all) await s.dispose(); await settle(); }
  }
  console.log(`${tests.length} system playback regression tests passed. SDK mocks do not prove PiP UI, lock-screen UI, background survival or device decoding.`);
})().catch(e => { console.error(e); process.exitCode = 1; });
