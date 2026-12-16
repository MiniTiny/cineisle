// Independent fixed Android Float boundaries, actual Player and SDK callbacks.
const assert = require('node:assert/strict'), h = require('./player-regression.test.cjs');
const { PlayerPinchScale } = h.load('utils/PlayerPinchScale.ts');
const tests = [], test = (name, run) => tests.push([name, run]), owners = [];
function rig(layer, zoomed = false) {
  const clock = { now: 1000 }, seeks = [], speeds = [];
  h.platform.get('@ohos.systemDateTime').getUptime = () => clock.now;
  const values = { alive: true, visible: true, locked: false, state: 'paused', ownerClient: h.AppService.client,
    controlsVisible: true, surfaceWidth: 800, surfaceHeight: 1280, duration: 120000, playbackPosition: 10000,
    route: h.route(), zoomed, speed: 1, uptimeRead: () => clock.now,
    controller: { seek: p => seeks.push(p), setSpeed: s => speeds.push(s), setStyledSubtitleVisible() {}, setVolume() { return true; } } };
  const ui = layer === 'sdk' ? require('./brand-forms.test.cjs').render('Player', values) : undefined;
  const p = ui?.view || Object.assign(new h.Player(), values); owners.push(p);
  const pinch = ui?.gestures.find(g => g.type === 'PinchGesture');
  return { p, clock, seeks, speeds,
    begin(scale = 1) { if (pinch) pinch.callbacks.onActionStart({ scale }); else p.beginPinch(scale); },
    update(scale) { if (pinch) pinch.callbacks.onActionUpdate({ scale }); else p.pinch(scale); return p.zoomed; },
    end() { if (pinch) pinch.callbacks.onActionEnd({ scale: 1 }); else p.cancelGesture(); },
    cancel() { if (pinch) pinch.callbacks.onActionCancel(); else p.cancelGesture(); }
  };
}
for (const [factor, expected] of [[1, undefined], [1.005, undefined], [1.0099999904632568, undefined], [1.0100001096725464, true], [.9900000095367432, undefined], [.9899999499320984, false], [1.02, true], [.98, false]]) test('independent Float threshold at ' + factor, () => {
  const s = new PlayerPinchScale(); assert.equal(s.update(factor), expected);
});
test('small accepted updates replace the previous reference', () => {
  const s = new PlayerPinchScale(); assert.equal(s.update(1.005), undefined); assert.equal(s.update(1.01499), undefined);
});
test('invalid samples preserve last valid reference', () => {
  const s = new PlayerPinchScale(); s.reset(1.3); for (const n of [NaN, Infinity, -Infinity, 0, -1]) assert.equal(s.update(n), undefined); assert.equal(s.update(1.32), true);
});
test('unknown start anchors first valid sample', () => {
  const s = new PlayerPinchScale(); s.reset(NaN); assert.equal(s.update(1.5), undefined); assert.equal(s.update(1.53), true);
});
test('extreme ratio cannot invent a direction and recovers', () => {
  const s = new PlayerPinchScale(); s.reset(Number.MIN_VALUE); assert.equal(s.update(1), undefined); assert.equal(s.update(1.02), true);
});
for (const layer of ['lower', 'sdk']) {
  test(`${layer}: two percent expansion selects crop`, () => {
    const r = rig(layer); r.begin(); assert.equal(r.update(1.02), true); assert.deepEqual(r.seeks, []);
  });
  test(`${layer}: reversing above total1.1 selects fit`, () => {
    const r = rig(layer); r.begin(); assert.equal(r.update(1.3), true); assert.equal(r.update(1.2), false);
  });
  test(`${layer}: reversing below total1 selects crop`, () => {
    const r = rig(layer, true); r.begin(); assert.equal(r.update(.7), false); assert.equal(r.update(.72), true);
  });
  test(`${layer}: small steps never accumulate a mode change`, () => {
    const r = rig(layer); r.begin(); let scale = 1;
    for (let i = 0; i < 60; i++) { scale *= 1.005; assert.equal(r.update(scale), false); }
    assert.ok(scale > 1.3);
  });
  test(`${layer}: recognition start is a reference only`, () => {
    const r = rig(layer); r.begin(1.3); assert.equal(r.p.zoomed, false); assert.equal(r.update(1.306), false); assert.equal(r.update(1.34), true);
  });
  test(`${layer}: Float1.01 and0.99 keep prior mode`, () => {
    const a = rig(layer); a.begin(); assert.equal(a.update(1.01), false);
    const b = rig(layer, true); b.begin(); assert.equal(b.update(.99), true);
  });
  test(`${layer}: tiny reverse keeps crop until a qualifying step`, () => {
    const r = rig(layer); r.begin(); r.update(1.3); assert.equal(r.update(1.295), true); assert.equal(r.update(1.27), false);
  });
  test(`${layer}: next recognition replaces old cumulative scale`, () => {
    const r = rig(layer); r.begin(); r.update(1.4); r.end(); r.begin(.8); assert.equal(r.update(.804), true); assert.equal(r.update(.78), false);
  });
  test(`${layer}: cancel resets reference but preserves seek suppression`, () => {
    const r = rig(layer); r.begin(); r.update(1.4); r.cancel(); r.begin(1.2); assert.equal(r.update(1.198), true); r.p.beginSeek(150, 640); assert.equal(r.p.seekAnchor, -1);
  });
  test(`${layer}: locked and disabled updates are not accepted`, () => {
    const r = rig(layer); r.begin(); r.p.controlsLocked = true; assert.equal(r.update(1.5), false); r.p.controlsLocked = false;
    r.p.ui.zoom = false; assert.equal(r.update(1.5), false); r.p.ui.zoom = true; assert.equal(r.update(1.02), true);
  });
  test(`${layer}: invalid scales cannot poison valid pinch state`, () => {
    const r = rig(layer); r.begin(1.3); for (const s of [NaN, Infinity, 0, -1]) assert.equal(r.update(s), false); assert.equal(r.update(1.32), true);
  });
  test(`${layer}: canceling one-finger work preserves pinch reference`, () => {
    const r = rig(layer); r.begin(); r.update(1.3); r.p.heldSpeed = 1; r.p.speed = 2; r.p.seekAnchor = 10000; r.p.seekPreview = 40000;
    assert.equal(r.update(1.2), false); assert.equal(r.p.heldSpeed, 0); assert.equal(r.p.speed, 1); assert.equal(r.p.seekPreview, -1); assert.deepEqual(r.speeds, [1]); assert.deepEqual(r.seeks, []);
  });
  test(`${layer}: tiny scale still refreshes strict200 seek guard`, () => {
    const r = rig(layer); r.begin(); r.update(1.005); r.clock.now = 1190; r.update(1.006); r.end();
    r.clock.now = 1390; r.p.beginSeek(150, 640); assert.equal(r.p.seekAnchor, -1); r.clock.now = 1391; r.p.beginSeek(150, 640); assert.equal(r.p.seekAnchor, 10000);
  });
}
(async () => {
  const original = h.platform.get('@ohos.systemDateTime').getUptime;
  try { for (const [name, run] of tests) { h.reset(); try { await run(); await h.settle(); console.log('PASS ' + name); } finally { for (const p of owners.splice(0)) { p.cancelGesture(); p.clearHide(); p.stopMediaVolume(); } } } }
  finally { h.platform.get('@ohos.systemDateTime').getUptime = original; }
  console.log(`${tests.length} pinch scale regressions passed. Native gesture and crop geometry acceptance are separate.`);
})().catch(e => { console.error(e); process.exitCode = 1; });
