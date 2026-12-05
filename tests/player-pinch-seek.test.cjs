// Independent phone time boundaries, actual Player methods and SDK-compiled callbacks.
const assert = require('node:assert/strict'), h = require('./player-regression.test.cjs');
const { PlayerPinchSeek } = h.load('utils/PlayerPinchSeek.ts');
const tests = [], test = (name, run) => tests.push([name, run]), owners = [];
global.SliderChangeMode = { Begin: 0, Moving: 1, End: 2, Click: 3 };
function rig(layer) {
  const clock = { now: 1000, fail: false, types: [] }, seeks = [], writes = [];
  const read = type => { clock.types.push(type); assert.equal(type, 0); if (clock.fail) throw Error('clock unavailable'); return clock.now; };
  h.platform.get('@ohos.systemDateTime').getUptime = read;
  const values = { alive: true, visible: true, locked: false, state: 'paused', ownerClient: h.AppService.client,
    controlsVisible: true, surfaceWidth: 800, surfaceHeight: 1280, duration: 120000, playbackPosition: 10000,
    route: h.route(), volume: .5, windowBrightness: .5, systemVolumeSupported: false, uptimeRead: read,
    window: { brightness: .5, async setBrightness(v) { writes.push(v); this.brightness = v; return true; } },
    controller: { setStyledSubtitleVisible() {}, seek: value => seeks.push(value), setSpeed() {}, setVolume() { return true; } } };
  const ui = layer === 'sdk' ? require('./brand-forms.test.cjs').render('Player', values) : undefined;
  const p = ui?.view || Object.assign(new h.Player(), values); owners.push(p); assert.notEqual(p.gestureUptime, read);
  // Inject the platform read, leaving the product clock method and its exception handling intact.
  const pan = ui?.gestures.find(g => g.type === 'PanGesture'), pinch = ui?.gestures.find(g => g.type === 'PinchGesture');
  const event = (dx, dy = 0) => ({ offsetX: dx, offsetY: dy, fingerList: [{ localX: 150 + dx, localY: 640 + dy }] });
  return { p, ui, clock, seeks, writes,
    scale(value = 1.01) { if (pinch) pinch.callbacks.onActionUpdate({ scale: value }); else p.pinch(value); },
    begin() { if (pan) pan.callbacks.onActionStart(event(0)); else p.beginPan(150, 640); },
    move(dx = 100, dy = 0) { if (pan) pan.callbacks.onActionUpdate(event(dx, dy)); else p.updatePan(dx, dy); },
    end() { if (pan) pan.callbacks.onActionEnd(); else p.endPan(); },
    cancel() { if (pan) pan.callbacks.onActionCancel(); else p.cancelGesture(); }
  };
}
test('fresh page has no artificial boot-time suppression', () => {
  const p = new PlayerPinchSeek(); assert.equal(p.canSeek(0), true); assert.equal(p.canSeek(NaN), true);
});
test('phone strict200 boundary uses last scale update', () => {
  for (const [elapsed, allowed] of [[0, false], [199, false], [200, false], [201, true]]) {
    const p = new PlayerPinchSeek(); p.scaled(1000); assert.equal(p.canSeek(1000 + elapsed), allowed);
  }
});
test('each new scale sample extends the guard', () => {
  const p = new PlayerPinchSeek(); p.scaled(1000); p.scaled(1190); assert.equal(p.canSeek(1201), false); assert.equal(p.canSeek(1390), false); assert.equal(p.canSeek(1391), true);
});
test('unavailable scale clock recovers with a full bounded valid window', () => {
  const p = new PlayerPinchSeek(); p.scaled(NaN); assert.equal(p.canSeek(Infinity), false); assert.equal(p.canSeek(2000), false); assert.equal(p.canSeek(2200), false); assert.equal(p.canSeek(2201), true);
});
test('backward uptime reanchors pending suppression without bypass', () => {
  const p = new PlayerPinchSeek(); p.scaled(1000); assert.equal(p.canSeek(900), false); assert.equal(p.canSeek(1100), false); assert.equal(p.canSeek(1101), true);
});
test('bad pending reads do not renew a confirmed scale timestamp', () => {
  const p = new PlayerPinchSeek(); p.scaled(1000); for (const now of [NaN, Infinity, -1, 1.5]) assert.equal(p.canSeek(now), false); assert.equal(p.canSeek(1201), true);
});
for (const layer of ['lower', 'sdk']) {
  for (const [delay, allowed] of [[0, false], [199, false], [200, false], [201, true]]) test(`${layer}: pinch then pan at${delay}ms`, () => {
    const r = rig(layer); r.scale(); r.clock.now += delay; r.begin(); r.move();
    assert.equal(r.p.seekPreview, allowed ? 19000 : -1); assert.deepEqual(r.seeks, []); r.end(); assert.deepEqual(r.seeks, allowed ? [19000] : []); assert.ok(r.clock.types.length > 0);
  });
  test(`${layer}: micro pinch counts even without switching crop`, () => {
    const r = rig(layer); r.scale(1.001); assert.equal(r.p.zoomed, false); r.clock.now = 1200; r.begin(); r.move(); r.end(); assert.deepEqual(r.seeks, []);
  });
  test(`${layer}: repeated scale callbacks refresh the deadline`, () => {
    const r = rig(layer); r.scale(); r.clock.now = 1190; r.scale(.999); r.clock.now = 1201; r.begin(); r.move(); r.end(); assert.deepEqual(r.seeks, []);
    r.clock.now = 1391; r.begin(); r.move(); r.end(); assert.deepEqual(r.seeks, [19000]);
  });
  test(`${layer}: canceled contacts cannot erase pending suppression`, () => {
    const r = rig(layer); r.scale(); r.cancel(); r.begin(); r.move(); r.cancel(); r.clock.now = 1200; r.begin(); r.move(); r.end(); assert.deepEqual(r.seeks, []);
  });
  test(`${layer}: same contact can seek once its eligible later sample is past200`, () => {
    const r = rig(layer); r.scale(); r.clock.now = 1100; r.begin(); r.move(60); assert.equal(r.p.panMode, '');
    r.clock.now = 1201; r.move(100); r.end(); assert.deepEqual(r.seeks, [19000]);
  });
  test(`${layer}: blocked horizontal does not steal an eligible vertical action`, async () => {
    const r = rig(layer); r.scale(); r.begin(); r.move(100); r.move(101, -100); await h.settle(); assert.equal(r.p.panMode, 'brightness'); assert.ok(r.writes.length > 0); r.end(); assert.deepEqual(r.seeks, []);
  });
  test(`${layer}: pinch clears existing preview and stale release cannot commit it`, () => {
    const r = rig(layer); r.begin(); r.move(); assert.equal(r.p.seekPreview, 19000); r.scale(); assert.equal(r.p.seekPreview, -1); r.clock.now = 1500; r.end(); assert.deepEqual(r.seeks, []);
  });
  test(`${layer}: disabled zoom and invalid scales do not suppress a later pan`, () => {
    const r = rig(layer); r.p.ui.zoom = false; r.scale(2); r.p.ui.zoom = true; for (const value of [0, -1, NaN, Infinity]) r.scale(value); r.begin(); r.move(); r.end(); assert.deepEqual(r.seeks, [19000]);
  });
  test(`${layer}: blocked late scale cannot refresh the last accepted sample`, () => {
    const r = rig(layer); r.scale(); r.clock.now = 1190; r.p.controlsLocked = true; r.scale(2); r.p.controlsLocked = false; r.clock.now = 1201; r.begin(); r.move(); r.end(); assert.deepEqual(r.seeks, [19000]);
  });
  test(`${layer}: clock exception during pinch preserves zoom and suppresses until recovery`, () => {
    const r = rig(layer); r.clock.fail = true; r.scale(1.3); assert.equal(r.p.zoomed, true); r.begin(); r.move(); r.end(); assert.deepEqual(r.seeks, []);
    r.clock.fail = false; r.clock.now = 2000; r.begin(); r.move(); r.end(); assert.deepEqual(r.seeks, []); r.clock.now = 2201; r.begin(); r.move(); r.end(); assert.deepEqual(r.seeks, [19000]);
  });
  test(`${layer}: doubletap remains independent and does not clear swipe suppression`, () => {
    const r = rig(layer); r.scale(); r.p.doubleTap(750, 640); assert.deepEqual(r.seeks, [25000]); r.begin(); r.move(); r.end(); assert.deepEqual(r.seeks, [25000]);
  });
  test(`${layer}: slider remains independent and does not clear swipe suppression`, () => {
    const r = rig(layer); r.scale();
    if (r.ui) {
      const walk = nodes => nodes.flatMap(n => [n, ...walk(n.children || [])]);
      const slider = walk(r.ui.roots).find(n => n.type === 'Slider' && n.args[0]?.max === 120000 && n.args[0]?.step === 1000); assert.ok(slider); slider.attrs.onChange[0](35000, 2);
    } else r.p.sliderSeek(35000, 2);
    assert.deepEqual(r.seeks, [35000]); r.begin(); r.move(); r.end(); assert.deepEqual(r.seeks, [35000]);
  });
  test(`${layer}: wall-clock jumps cannot shorten monotonic suppression`, () => {
    const r = rig(layer), original = Date.now;
    try { Date.now = () => 9000000000000; r.scale(); Date.now = () => 0; r.clock.now = 1200; r.begin(); r.move(); r.end(); assert.deepEqual(r.seeks, []); r.clock.now = 1201; r.begin(); r.move(); r.end(); assert.deepEqual(r.seeks, [19000]); }
    finally { Date.now = original; }
  });
}
test('SDK scale begin alone and scale end do not start a new suppression window', () => {
  const r = rig('sdk'), pinch = r.ui.gestures.find(g => g.type === 'PinchGesture'); pinch.callbacks.onActionStart({ scale: 1 }); r.begin(); r.move(); r.end(); assert.deepEqual(r.seeks, [19000]);
  r.scale(); r.clock.now = 1150; pinch.callbacks.onActionEnd?.(); r.clock.now = 1201; r.begin(); r.move(); r.end(); assert.deepEqual(r.seeks, [19000, 19000]);
});
(async () => {
  const originalClockRead = h.platform.get('@ohos.systemDateTime').getUptime;
  try { for (const [name, run] of tests) { h.reset(); try { await run(); await h.settle(); console.log('PASS ' + name); } finally { for (const p of owners.splice(0)) { p.cancelGesture(); p.clearHide(); p.stopMediaVolume(); } } } }
  finally { h.platform.get('@ohos.systemDateTime').getUptime = originalClockRead; }
  console.log(`${tests.length} pinch seek suppression regressions passed. Physical multi-touch arbitration and native timing remain separate acceptance.`);
})().catch(error => { console.error(error); process.exitCode = 1; });
