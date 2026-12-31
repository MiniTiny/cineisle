// Fixed phone lock layout and single-tap controller behaviour on the SDK-compiled page.
const assert = require('node:assert/strict');
const { render, flat, button } = require('./brand-forms.test.cjs');
const tests = [], test = (name, action) => tests.push({ name, action });
const caption = 'On the water';
function player(overrides = {}, scale = 1) {
  const scheduled = [], actions = [];
  const f = render('Player', {
    alive: true, visible: true, frameReady: true, immersive: true, controlsLocked: true, controlsVisible: true,
    surfaceWidth: 760, surfaceHeight: 280, viewportWidth: 760, viewportHeight: 280, state: 'playing',
    route: { item: { Id: 'clip', Name: 'Private title', Type: 'Movie' }, sources: [], mediaSourceId: 'file-A' },
    duration: 60000, playbackPosition: 10000, subtitle: caption,
    timerPlatform: {
      setTimeout(fn, delay) { scheduled.push({ fn, delay }); return scheduled.length; },
      clearTimeout(id) { scheduled[id - 1].cleared = true; }
    },
    controller: { seek: ms => actions.push(ms), setSpeed: n => actions.push(n), setStyledSubtitleVisible() {} },
    system: { play: () => actions.push('play'), pause: () => actions.push('pause'), refreshAutoPiP() {} },
    ...overrides
  }, scale);
  const tap = f.gestures.find(g => g.type === 'TapGesture' && g.args[0].count === 1);
  return { ...f, nodes: flat(f.roots), scheduled, actions, tap: () => tap.callbacks.onAction({}) };
}
for (const immersive of [true, false]) {
  for (const [w,h,scale] of [[760,280,1],[320,640,2]]) {
    test('only unlock and subtitles over the video at ' + [immersive,w,h,scale], () => {
      const f = player({ immersive, surfaceWidth: w, surfaceHeight: h, viewportWidth: w, viewportHeight: h, night: true }, scale);
      const unlock = button(f, 'controls_unlock');
      assert.ok(unlock);
      assert.equal(f.nodes.filter(n => n.type === 'Button').length, 1, 'ordinary header remains on the locked video');
      assert.equal(f.nodes.filter(n => n.type === 'XComponent').length, 1);
      assert.equal(f.nodes.filter(n => n.type === 'Text' && n.args[0] === caption).length, 1);
      assert.ok(!f.nodes.some(n => ['Scroll', 'Slider'].includes(n.type) || n.args[0] === 'Private title'));
      assert.equal(unlock.attrs.width[0], 56);
      assert.equal(unlock.attrs.height[0], 56);
      assert.equal(unlock.attrs.position[0].x, w - 68);
      assert.equal(unlock.attrs.accessibilityDescription[0], 'app.string.player_locked_hint');
      assert.ok(!unlock.attrs.opacity);
      assert.deepEqual(f.actions, []);
    });
  }
  test('timeout, tap and Back reveal only the locked overlay ' + immersive, () => {
    const f = player({ immersive });
    f.view.showControls();
    assert.equal(f.scheduled[0].delay, 3000);
    f.scheduled[0].fn();
    assert.equal(f.view.controlsVisible, false);
    f.tap();
    assert.equal(f.view.controlsVisible, true);
    f.tap();
    assert.equal(f.view.controlsVisible, false);
    assert.equal(f.view.onBackPress(), true);
    assert.equal(f.view.controlsVisible, true);
    assert.equal(f.view.controlsLocked, true);
    assert.equal(f.view.immersive, immersive);
    assert.deepEqual(f.actions, []);
  });
  test('hidden locked page leaves one surface, one caption and no buttons ' + immersive, () => {
    const f = player({ immersive, controlsVisible: false });
    for (const [type,count] of [['Button',0],['Scroll',0],['XComponent',1]]) {
      assert.equal(f.nodes.filter(n => n.type === type).length, count);
    }
    assert.equal(f.nodes.filter(n => n.type === 'Text' && n.args[0] === caption).length, 1);
    f.tap();
    assert.equal(f.view.controlsLocked, true);
    assert.equal(f.view.controlsVisible, true);
  });
}
for (const [immersive, controlsLocked] of [[true, false], [true, true], [false, true]]) {
  test('pause keeps controls until a tap and permits restoring them ' + [immersive, controlsLocked], () => {
    const f = player({ immersive, controlsLocked, state: 'paused' });
    f.view.showControls();
    assert.equal(f.view.controlsVisible, true);
    assert.equal(f.scheduled.length, 0);
    f.tap();
    assert.equal(f.view.controlsVisible, false);
    const stale = button(f, controlsLocked ? 'controls_unlock' : 'controls_lock');
    stale.attrs.onClick[0]();
    assert.equal(f.view.controlsLocked, controlsLocked);
    f.tap();
    assert.equal(f.view.controlsVisible, true);
    assert.equal(f.view.controlsLocked, controlsLocked);
    assert.equal(f.scheduled.length, 0);
    assert.deepEqual(f.actions, []);
    if (controlsLocked) {
      f.tap();
      assert.equal(f.view.onBackPress(), true);
      assert.ok(f.view.controlsVisible && f.view.controlsLocked);
    }
  });
}
test('a playing timer cannot consume a manual pause reveal and resume starts a fresh timeout', () => {
  const f = player({ controlsLocked: false });
  f.view.showControls();
  f.view.state = 'paused';
  f.view.showControls();
  f.tap();
  assert.equal(f.view.controlsVisible, false);
  f.tap();
  f.scheduled[0].fn();
  assert.ok(f.view.controlsVisible);
  assert.equal(f.scheduled.length, 1);
  f.view.state = 'playing';
  f.view.showControls();
  assert.equal(f.scheduled[1].delay, 3000);
  f.scheduled[1].fn();
  assert.equal(f.view.controlsVisible, false);
  assert.deepEqual(f.actions, []);
});
test('paused taps do not dismiss embedded controls, a modal, a drag or a playback notice', () => {
  const f = player({ controlsLocked: false, state: 'paused' });
  for (const [key, value] of Object.entries({ immersive: false, busy: true, settingsBusy: true,
    options: true, picker: { kind: 'speed' }, sliderPreview: 0, message: 'error', reportMessage: 'not saved',
    systemVolumeIssue: true, locked: true, visible: false, pipActive: true, state: 'completed' })) {
    const before = f.view[key];
    f.view[key] = value;
    f.tap();
    assert.equal(f.view.controlsVisible, true, key);
    f.view[key] = before;
  }
  assert.equal(f.scheduled.length, 0);
  assert.deepEqual(f.actions, []);
});
test('paused fullscreen notices appear once above the timeline on a short display', () => {
  const f = player({ controlsLocked: false, state: 'paused', reportMessage: 'not saved' }, 2);
  const notices = f.nodes.filter(n => n.type === 'Text' && n.args[0] === 'not saved');
  const slider = f.nodes.find(n => n.type === 'Slider');
  assert.equal(notices.length, 1);
  assert.ok(slider && f.nodes.indexOf(notices[0]) < f.nodes.indexOf(slider));
  assert.ok(button(f, 'controls_lock'));
});
test('a late checkpoint failure reveals paused controls without starting the video', () => {
  const f = player({ state: 'paused', controlsLocked: false, reportCurrent: () => true });
  const route = f.view.route;
  route.offline = true;
  f.view.controller.snapshot = () => ({ route, state: 'paused', checkpoint: 10000 });
  let writes = 0;
  f.AppService.recordOfflinePosition = () => { ++writes; throw new Error('full'); };
  f.tap();
  assert.equal(f.view.controlsVisible, false);
  f.view.saveOffline();
  assert.equal(writes, 1);
  assert.ok(f.view.reportMessage);
  assert.ok(f.view.controlsVisible);
  assert.equal(f.scheduled.length, 0);
  assert.deepEqual(f.actions, []);
});
test('cancelled timers cannot hide a newer unlock surface or restored playback controls', () => {
  const f = player();
  f.view.showControls();
  f.tap(); f.tap();
  assert.ok(f.scheduled[0].cleared);
  f.scheduled[0].fn();
  assert.equal(f.view.controlsVisible, true);
  assert.equal(f.view.hideTimer, 2);
  button(f, 'controls_unlock').attrs.onClick[0]();
  assert.equal(f.view.controlsLocked, false);
  assert.ok(f.scheduled[1].cleared);
  f.scheduled[1].fn();
  assert.equal(f.view.controlsVisible, true);
  assert.equal(f.view.hideTimer, 3);
  f.scheduled[2].fn();
  assert.equal(f.view.controlsVisible, false);
});
test('duplicate lock or unlock callbacks cannot toggle the new mode', () => {
  for (const initial of [true, false]) {
    const f = player({ controlsLocked: initial });
    const change = button(f, initial ? 'controls_unlock' : 'controls_lock').attrs.onClick[0];
    change(); change();
    assert.equal(f.view.controlsLocked, !initial);
    assert.deepEqual(f.actions, []);
  }
});
for (const key of ['source','route','account','PIN','PiP','hidden','left','timeout','rebuilt']) {
  test('old unlock cannot affect a changed player after ' + key, () => {
    const f = player(), click = button(f, 'controls_unlock').attrs.onClick[0];
    const p = f.view;
    if (key === 'source') p.route.mediaSourceId = 'new-file';
    if (key === 'route') p.route = { ...p.route };
    if (key === 'account') f.AppService.client = {};
    if (key === 'PIN') f.AppLock.permit = () => false;
    if (key === 'PiP') p.pipActive = true;
    if (key === 'hidden') p.visible = false;
    if (key === 'left') p.alive = false;
    if (key === 'timeout') { p.showControls(); f.scheduled[0].fn(); }
    if (key === 'rebuilt') p.invalidateMenus();
    click();
    assert.equal(p.controlsLocked, true);
    assert.deepEqual(f.actions, []);
  });
}
for (const props of [{state:'paused'}, {state:'error',message:'decoder failed'}, {busy:true},
  {message:'window error'}, {reportMessage:'progress failed'}, {systemVolumeIssue:true}]) {
  test('unlock stays available with ' + JSON.stringify(props), () => {
    const f = player(props, 2);
    f.view.showControls();
    assert.equal(f.scheduled.length, 0);
    assert.ok(button(f, 'controls_unlock'));
    if (props.message || props.reportMessage) assert.ok(f.nodes.some(n => n.type === 'Text' &&
      n.args[0] === (props.message || props.reportMessage)));
    assert.equal(button(f, 'playback_options'), undefined);
    assert.equal(button(f, 'player_retry'), undefined);
  });
}
test('locking cannot expose controls in PiP or behind a PIN', () => {
  for (const props of [{pipActive:true},{locked:true},{visible:false}]) {
    const f = player(props);
    assert.equal(button(f, 'controls_unlock'), undefined);
    assert.equal(button(f, 'back'), undefined);
    assert.equal(button(f, 'pause'), undefined);
  }
});
test('double tap and pan do not control locked playback while the unlock target is hidden', () => {
  const f = player({ controlsVisible: false });
  const double = f.gestures.find(g => g.type === 'TapGesture' && g.args[0].count === 2);
  double.callbacks.onAction({ fingerList:[{ localX:640, localY:110 }] });
  f.view.beginSeek(200,100); f.view.previewSeek(180); f.view.endSeek();
  assert.deepEqual(f.actions, []);
  assert.equal(f.view.controlsLocked, true);
});
test('unlocked immersive playback still allows manual dismissal of a transient warning', () => {
  const f = player({ controlsLocked: false, message: 'warning' });
  f.view.showControls();
  assert.equal(f.scheduled.length, 0);
  f.tap();
  assert.equal(f.view.controlsVisible, false);
  assert.deepEqual(f.actions, []);
});
test('locked playback resumes its hide timer after application unlock', () => {
  const f = player(), requests = [];
  f.AppService.trickplay = (id, offline, owned) => {
    requests.push([id, offline, owned()]);
    return undefined;
  };
  f.view.locked = true;
  f.view.windowStateChanged();
  assert.equal(f.scheduled.length, 0);
  assert.deepEqual(requests, []);
  f.view.locked = false;
  f.view.windowStateChanged();
  assert.deepEqual(requests, [['clip', false, true]]);
  assert.equal(f.scheduled[0].delay, 3000);
  f.scheduled[0].fn();
  assert.equal(f.view.controlsVisible, false);
  assert.equal(f.view.controlsLocked, true);
});
(async () => {
  for (const { name, action } of tests) { await action(); console.log('PASS ' + name); }
  console.log(tests.length + ' player control lock regressions passed.');
})().catch(error => { console.error(error); process.exitCode = 1; });
