// The SDK builds the controls. A controllable UIContext steps the actual animation callbacks.
const assert = require('node:assert/strict');
const h = require('./player-regression.test.cjs');
const { render, flat } = require('./brand-forms.test.cjs');
const tests = [], test = (name, run) => tests.push([name, run]);
function watch(p) {
  const pending = [], context = p.getUIContext();
  p.getUIContext = () => ({ ...context, keyframeAnimateTo(options, frames) {
    pending.push({ frames, finish: options.onFinish, expand: frames[0].event, fade: frames[1].event });
  } });
  return pending;
}
function screen(width = 360, height = 200, scale = 1) {
  const calls = [];
  const ui = render('Player', {
    alive: true, visible: true, locked: false, frameReady: true, state: 'playing', route: h.route(),
    duration: 60000, playbackPosition: 20000, surfaceWidth: width, surfaceHeight: height, subtitle: 'Caption',
    immersive: true, controlsVisible: false, introEnabled: false, trickplayEnabled: false,
    controller: { relativeSeekPosition: 20000, seek: target => calls.push(target) },
    system: { sync() {}, refreshAutoPiP() {}, background() {}, dispose() {},
      async pause() { calls.push('pause'); }, async play() { calls.push('play'); } }
  }, scale);
  const p = ui.view, pending = watch(p);
  const action = ui.gestures.find(g => g.type === 'TapGesture' && g.args[0].count === 2).callbacks.onAction;
  const tap = x => action({ fingerList: [{ localX: x, localY: height / 2 }] });
  const draw = () => {
    const start = flat(ui.roots).length;
    p.initialRender();
    const nodes = flat(ui.roots).slice(start);
    const ripples = nodes.filter(n => n.attrs.id?.[0]?.startsWith('playbackTapRipple-'));
    return { nodes, ripples };
  };
  return { ui, p, calls, tap, pending, draw };
}
for (const [width, height, scale] of [[360, 640, 1], [760, 240, 2]]) {
  test('physical regions, timing and stacking at ' + width + 'vp and font scale ' + scale, () => {
    const r = screen(width, height, scale);
    assert.equal(r.draw().ripples.length, 0);
    for (const x of [50, width / 2, width - 50]) r.tap(x);
    assert.deepEqual(r.calls, [15000, 'pause', 35000]); assert.equal(r.pending.length, 3);
    for (const step of r.pending) {
      assert.equal(step.frames.length, 2);
      assert.equal(step.frames[0].duration, 180); assert.equal(step.frames[1].duration, 150);
      assert.notEqual(step.frames[0].curve, step.frames[1].curve);
    }
    const start = r.draw().ripples;
    assert.equal(start.length, 3);
    for (const node of start) {
      assert.equal(node.attrs.opacity[0], 0); assert.equal(node.attrs.scale[0].x, 1);
    }
    r.pending.forEach(step => step.expand());
    const { nodes, ripples } = r.draw();
    assert.equal(ripples.length, 3);
    const subtitle = nodes.findIndex(n => n.attrs.id?.[0] === 'playbackTextSubtitle');
    const surface = nodes.findIndex(n => n.type === 'XComponent');
    assert.ok(surface >= 0 && subtitle > surface);
    for (const [i, name] of ['back', 'toggle', 'forward'].entries()) {
      const node = ripples[i], a = node.attrs;
      assert.equal(a.id[0], 'playbackTapRipple-' + name);
      assert.equal(a.width[0], 50); assert.equal(a.height[0], 50); assert.equal(a.borderRadius[0], 25);
      assert.equal(a.position[0].x, [0, (width - 50) / 2, width - 50][i]);
      assert.equal(a.position[0].y, (height - 50) / 2);
      assert.equal(a.scale[0].x, width / 50); assert.equal(a.scale[0].y, width / 50);
      assert.equal(a.opacity[0], 1); assert.equal(a.backgroundColor[0], '#22FFFFFF');
      assert.equal(a.accessibilityLevel[0], 'no'); assert.equal(a.hitTestBehavior[0], 1);
      assert.ok(nodes.indexOf(node) > surface && nodes.indexOf(node) < subtitle);
    }
    r.pending[1].fade();
    assert.deepEqual(r.draw().ripples.map(n => n.attrs.opacity[0]), [1, 0, 1]);
    r.pending.forEach(step => step.finish());
    assert.equal(r.draw().ripples.length, 0); assert.equal(r.p.controlsVisible, false);
    assert.deepEqual(r.calls, [15000, 'pause', 35000]);
  });
}
test('a restarted ripple ignores previous keyframes and completion', () => {
  const r = screen();
  r.tap(300); r.pending[0].expand(); r.tap(300);
  const [old, fresh] = r.pending;
  old.expand(); assert.equal(r.draw().ripples[0].attrs.opacity[0], 0);
  fresh.expand(); old.fade(); old.finish();
  assert.equal(r.draw().ripples[0].attrs.opacity[0], 1);
  fresh.fade(); fresh.finish(); fresh.expand();
  assert.equal(r.draw().ripples.length, 0); assert.deepEqual(r.calls, [35000, 35000]);
});
test('gestures blocked by state, missing duration or system edges do not flash', () => {
  const r = screen();
  for (const flag of ['controlsLocked', 'locked', 'pipActive', 'busy', 'settingsBusy']) {
    r.p[flag] = true; r.tap(180); r.tap(300); r.p[flag] = false;
  }
  r.p.ui.gestures = false; r.tap(50); r.p.ui.gestures = true;
  r.tap(23); r.tap(337); r.p.duration = 0; r.tap(50); r.tap(300);
  assert.equal(r.pending.length, 0); assert.deepEqual(r.calls, []);
  r.p.state = 'paused'; r.tap(180);
  assert.deepEqual(r.calls, ['play']); assert.equal(r.pending.length, 1);
});
test('a lost window never retries the playback operation', () => {
  const r = screen();
  r.p.getUIContext = () => ({ vp2px: x => x, keyframeAnimateTo() { throw Error('window closed'); } });
  r.tap(300); r.tap(180);
  assert.equal(r.draw().ripples.length, 0); assert.deepEqual(r.calls, [35000, 'pause']);
});
const transitions = {
  resize: r => r.p.measureSurface(540, 280),
  lock: r => r.p.lockControls(),
  PIN: r => { r.p.locked = true; r.p.windowStateChanged(); r.p.locked = false; },
  hide: r => r.p.onPageHide(),
  destroy: r => r.p.aboutToDisappear(),
  source: r => { r.ui.AppService.playback = () => Promise.resolve(h.route()); return r.p.source(1); },
  episode: r => { r.ui.AppService.nextPlayback = async () => undefined; return r.p.next(); }
};
for (const [name, change] of Object.entries(transitions)) {
  test('stale feedback after ' + name + ' is cleared and cannot reappear', async () => {
    const r = screen(); r.tap(50); r.tap(300);
    r.pending[0].expand(); assert.equal(r.draw().ripples.length, 2);
    await change(r);
    r.pending.forEach(step => step.expand());
    assert.equal(r.draw().ripples.length, 0);
    r.pending.forEach(step => { step.fade(); step.finish(); });
    assert.deepEqual(r.calls, [15000, 35000]);
  });
}
test('switching the session prevents new and delayed feedback', () => {
  const r = screen(); r.tap(300);
  r.ui.AppService.client = {}; r.pending[0].expand(); r.tap(180);
  assert.equal(r.pending.length, 1); assert.equal(r.draw().ripples.length, 0);
});
test('controller pause keeps center feedback but entering PiP clears it', async () => {
  h.setRoute(h.route()); h.AppService.client.report = async () => {};
  const p = new h.Player(); p.aboutToAppear(); await h.settle();
  const system = p.system;
  try {
    await system.initialize(); p.surfaceId = 'surface'; await p.controller.open(p.route, p.surfaceId); await h.settle();
    const pending = watch(p);
    p.doubleTap(180, 100); await h.settle();
    assert.equal(p.state, 'paused'); assert.equal(pending.length, 1);
    pending[0].expand(); assert.equal(p.centerRipple.opacity, 1);
    system.view.changed({ pipActive: true, ready: true, pipSupported: true, backgroundEnabled: false });
    pending[0].expand(); assert.equal(p.centerRipple.attempt, 0); assert.equal(p.centerRipple.opacity, 0);
  } finally { p.aboutToDisappear(); await system.dispose(); }
});
(async () => {
  for (const [name, run] of tests) { h.reset(); await run(); await h.settle(); console.log('PASS ' + name); }
  console.log(tests.length + ' tap feedback tests passed. SDK callbacks do not verify physical animations.');
})().catch(error => { console.error(error); process.exitCode = 1; });
