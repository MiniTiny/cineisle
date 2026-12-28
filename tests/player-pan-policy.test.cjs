// Pinned phone input rules versus real Player methods and SDK-compiled callbacks.
// Device input, density, audio state and playback position need native acceptance.
const assert = require('node:assert/strict'), h = require('./player-regression.test.cjs');
const rules = h.load('utils/PlayerPan.ts');
const tests = [], test = (name, run) => tests.push([name, run]), owners = [];
const near = (a, b) => assert.ok(Math.abs(a - b) < 1e-6, `${a} != ${b}`);
function rig(layer, { width = 800, density = 1, x = 650, timerPlatform } = {}) {
  const writes = [], seeks = [];
  const window = { brightness: .5, async setBrightness(v) { this.brightness = v; writes.push(['brightness', v]); return true; } };
  const values = { alive: true, visible: true, locked: false, state: 'paused', ownerClient: h.AppService.client,
    surfaceWidth: width, surfaceHeight: 1280, deviceDensity: density, fixtureDensity: density,
    duration: 120000, playbackPosition: 10000, volume: 7 / 15, windowBrightness: .5, systemVolumeSupported: false,
    route: h.route(), window, controller: { setStyledSubtitleVisible() {}, seek: v => seeks.push(v), setVolume(v) { writes.push(['volume', v]); return true; } } };
  const ui = layer === 'sdk' ? require('./brand-forms.test.cjs').render('Player', { ...values, timerPlatform }) : undefined;
  const p = ui?.view || Object.assign(new h.Player(), values); owners.push(p);
  const pan = ui?.gestures.find(g => g.type === 'PanGesture');
  const event = (dx, dy) => ({ offsetX: dx, offsetY: dy, fingerList: [{ localX: x + dx, localY: 640 + dy }] });
  return { p, ui, writes, seeks,
    begin() { if (pan) pan.callbacks.onActionStart(event(0, 0)); else p.beginPan(x, 640); },
    move(dx, dy = 0) { if (pan) pan.callbacks.onActionUpdate(event(dx, dy)); else p.updatePan(dx, dy); },
    end() { if (pan) pan.callbacks.onActionEnd(); else p.endPan(); },
    cancel() { if (pan) pan.callbacks.onActionCancel(); else p.cancelGesture(); }
  };
}
test('phone axis threshold2 uses each signed physical delta', () => {
  for (const [dx, dy, expected] of [[100, 150, 'horizontal'], [100, 199.99, 'horizontal'], [100, 200, 'vertical'], [-100, -200, 'vertical'], [0, -1, 'vertical'], [1, 0, 'horizontal'], [0, 0, ''], [NaN, 1, ''], [1, Infinity, '']]) assert.equal(rules.playerPanAxis(dx, dy), expected);
});
test('phone vertical region uses integer physical half, including exact center', () => {
  for (const [x, width, expected] of [[399, 800, 'brightness'], [400, 800, 'brightness'], [400.99, 800, 'brightness'], [401, 800, 'volume'], [400.99, 801, 'brightness'], [401, 801, 'volume'], [799, 800, 'volume'], [800, 800, undefined], [-1, 800, undefined], [1, 0, undefined], [1, 800.5, undefined], [NaN, 800, undefined]]) assert.equal(rules.playerPanDisplay(x, width), expected);
});
test('phone seek starts strictly beyond50 physical pixels', () => {
  for (const [value, expected] of [[49.99, false], [50, false], [50.0001, true], [51, true], [-50, false], [-51, true], [NaN, false], [Infinity, false]]) assert.equal(rules.playerPanSeekEligible(value), expected);
});
test('phone Float multiply90 and toLong truncation preserve signed offsets', () => {
  for (const [value, expected] of [[400, 36000], [-400, -36000], [51, 4590], [.75, 67], [-.75, -67], [0, 0]]) assert.equal(rules.playerPanSeekDifference(value), expected);
  assert.equal(rules.playerPanSeekDifference(NaN), undefined); assert.equal(rules.playerPanSeekDifference(Infinity), undefined);
});
for (const layer of ['lower', 'sdk']) {
  test(`${layer}: diagonal100/150 seeks rather than changing volume`, async () => {
    const r = rig(layer); r.begin(); r.move(100, 150); assert.equal(r.p.panMode, 'seek'); assert.equal(r.p.seekPreview, 19000); assert.deepEqual(r.writes, []); r.end(); assert.deepEqual(r.seeks, [19000]);
  });
  test(`${layer}: ratio2 belongs to vertical and cannot also seek`, async () => {
    const r = rig(layer); r.begin(); r.move(100, 200); await h.settle(); assert.equal(r.p.panMode, 'volume'); assert.equal(r.writes.length, 1); r.end(); assert.deepEqual(r.seeks, []);
  });
  for (const [x, density, expected] of [[400, 1, 'brightness'], [400.9, 1, 'brightness'], [401, 1, 'volume'], [400.49, 2, 'brightness'], [400.5, 2, 'volume']]) test(`${layer}: center physical region x${x} density${density}`, async () => {
    const r = rig(layer, { x, density }); r.begin(); r.move(0, -128); await h.settle(); assert.equal(r.p.panMode, expected); assert.equal(r.writes[0][0], expected); assert.deepEqual(r.seeks, []);
  });
  for (const width of [400, 800]) test(`${layer}: seek range is independent of width${width}`, () => {
    const r = rig(layer, { width, x: 100 }); r.begin(); r.move(400); assert.equal(r.p.seekPreview, 46000); r.end(); assert.deepEqual(r.seeks, [46000]);
  });
  for (const [density, expected] of [[2, 28000], [3.5, 41500]]) test(`${layer}: vp converted at device density${density}`, () => {
    const r = rig(layer, { density }); r.begin(); r.move(100); assert.equal(r.p.seekPreview, expected); r.end(); assert.deepEqual(r.seeks, [expected]);
  });
  test(`${layer}: exact50 waits and51 claims seek`, () => {
    const r = rig(layer); r.begin(); r.move(50); assert.equal(r.p.panMode, ''); assert.equal(r.p.seekPreview, -1); r.move(51); assert.equal(r.p.seekPreview, 14590); r.end(); assert.deepEqual(r.seeks, [14590]);
  });
  test(`${layer}: physical threshold also applies at density3.5`, () => {
    const r = rig(layer, { density: 3.5 }); r.begin(); r.move(50 / 3.5); assert.equal(r.p.seekPreview, -1); r.move(51 / 3.5); assert.equal(r.p.seekPreview, 14590);
  });
  test(`${layer}: disabled vertical does not claim a later horizontal action`, () => {
    const r = rig(layer); r.p.ui.vertical = false; r.begin(); r.move(0, 80); assert.equal(r.p.panMode, ''); r.move(60, 10); assert.equal(r.p.seekPreview, 15400); r.end(); assert.deepEqual(r.seeks, [15400]);
  });
  test(`${layer}: disabled seek does not claim a later vertical action`, async () => {
    const r = rig(layer); r.p.ui.seek = false; r.begin(); r.move(80, 0); assert.equal(r.p.panMode, ''); r.move(81, 80); await h.settle(); assert.equal(r.p.panMode, 'volume'); assert.equal(r.writes.length, 1); assert.deepEqual(r.seeks, []);
  });
  test(`${layer}: vertical owner skips horizontal deltas and resumes without catchup`, async () => {
    const r = rig(layer, { x: 150 }); r.begin(); r.move(0, -100); await h.settle(); const first = r.p.windowBrightness;
    r.move(100, -99); await h.settle(); assert.equal(r.writes.length, 1); assert.equal(r.p.windowBrightness, first);
    r.move(100, -199); await h.settle(); near(r.p.windowBrightness, .7367424242424242); assert.equal(r.writes.length, 2); assert.deepEqual(r.seeks, []);
  });
  test(`${layer}: seek owner skips vertical events and rebases eligible preview on current time`, () => {
    const r = rig(layer); r.begin(); r.move(60, 0); assert.equal(r.p.seekPreview, 15400); r.move(61, 120); assert.equal(r.p.seekPreview, 15400);
    r.p.playbackPosition = 11000; r.move(80, 120); assert.equal(r.p.seekPreview, 18200); r.end(); assert.deepEqual(r.seeks, [18200]); assert.deepEqual(r.writes, []);
  });
  test(`${layer}: resize before release cancels already active seek`, () => {
    const r = rig(layer); r.begin(); r.move(100); r.p.measureSurface(640, 1280); r.end(); assert.deepEqual(r.seeks, []); assert.equal(r.p.panX, -1);
  });
  test(`${layer}: density change before release cancels old coordinates`, () => {
    const r = rig(layer); r.begin(); r.move(100); r.p.getUIContext = () => ({ vp2px: v => v * 2 }); r.end(); assert.deepEqual(r.seeks, []); assert.equal(r.p.panX, -1);
  });
  test(`${layer}: canceled contact never commits a preview`, () => {
    const r = rig(layer); r.begin(); r.move(100); r.cancel(); r.end(); assert.deepEqual(r.seeks, []); assert.equal(r.p.seekPreview, -1);
  });
  for (const density of [0, -1, NaN, Infinity]) test(`${layer}: invalid device conversion${density} cannot write`, () => {
    const r = rig(layer, { density }); r.begin(); r.move(100); r.end(); assert.equal(r.p.panX, -1); assert.deepEqual(r.seeks, []); assert.deepEqual(r.writes, []);
  });
}
for (const layer of ['page', 'sdk']) {
  test(layer + ' horizontal preview follows the engine and the latest accepted jump', async () => {
    const { c } = h.rig(), r = rig(layer);
    r.p.controller = c;
    r.p.trickplayEnabled = false;
    try {
      await c.open(h.route(), 'surface'); await h.settle();
      const n = h.nativePlayers.at(-1), seeks = [];
      n.emit('timeUpdate', 10000);
      n.currentTime = 20500;
      n.seek = value => seeks.push(value);
      r.begin(); r.move(120);
      assert.equal(r.p.seekPreview, 31300);
      assert.equal(r.p.gestureHint, '+00:00:10 [00:00:31]');
      n.currentTime = 21200;
      r.move(130);
      assert.equal(r.p.seekPreview, 32900);
      assert.equal(r.p.gestureHint, '+00:00:11 [00:00:32]');
      assert.deepEqual(seeks, []);
      r.end();
      assert.deepEqual(seeks, [32900]);
      n.emit('timeUpdate', 11000);
      r.begin(); r.move(-60);
      assert.equal(r.p.gestureHint, '-00:00:05 [00:00:27]');
      r.end();
      assert.deepEqual(seeks, [32900, 27500]);
      assert.equal(c.snapshot().checkpoint, 10000);
      r.begin(); r.move(100); r.cancel(); r.end();
      assert.equal(r.p.gestureHint, '');
      assert.deepEqual(seeks, [32900, 27500]);
    } finally { r.p.cancelGesture(); await c.close(); }
  });
  test(layer + ' release feedback expires after one second and stale timers cannot clear a newer hint', () => {
    const timers = [];
    const timerPlatform = {
      setTimeout(fn, delay) {
        timers.push({ fn, delay, cancelled: false });
        return timers.length;
      },
      clearTimeout(id) { if (timers[id - 1]) timers[id - 1].cancelled = true; }
    };
    const r = rig(layer, { timerPlatform });
    r.p.controller.seekRevision = 0;
    r.p.controller.seek = () => { r.p.controller.seekRevision++; };
    const schedule = global.setTimeout, cancel = global.clearTimeout;
    if (layer === 'page') {
      global.setTimeout = timerPlatform.setTimeout;
      global.clearTimeout = timerPlatform.clearTimeout;
    }
    try {
      r.begin(); r.move(-150); r.end();
      assert.equal(r.p.gestureHint, '-00:00:13 [00:00:00]');
      assert.equal(r.p.seekPreview, -1);
      const first = timers.find(t => t.delay === 1000);
      assert.ok(first);
      r.begin(); r.move(100);
      assert.equal(first.cancelled, true);
      first.fn();
      assert.equal(r.p.gestureHint, '+00:00:09 [00:00:19]');
      r.end();
      const second = timers.find(t => t !== first && t.delay === 1000);
      assert.ok(second);
      first.fn();
      assert.equal(r.p.gestureHint, '+00:00:09 [00:00:19]');
      second.fn();
      assert.equal(r.p.gestureHint, '');
      r.p.controller.seek = () => {};
      r.begin(); r.move(100); r.end();
      assert.equal(r.p.gestureHint, '');
      assert.equal(timers.filter(t => t.delay === 1000).length, 2);
    } finally { r.p.cancelGesture(); r.p.clearHide(); global.setTimeout = schedule; global.clearTimeout = cancel; }
  });
}
(async () => {
  for (const [name, run] of tests) {
    h.reset(); try { await run(); await h.settle(); console.log('PASS ' + name); }
    finally { for (const p of owners.splice(0)) { p.cancelGesture(); p.clearHide(); p.stopMediaVolume(); } }
  }
  console.log(`${tests.length} player pan policy tests passed. SDK fixtures do not prove native touch.`);
})().catch(error => { console.error(error); process.exitCode = 1; });
