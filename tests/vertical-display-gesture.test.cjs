// Actual rules and SDK-compiled Player callbacks; platform effects are explicit
// fixtures here. Continuous native touch has a separate acceptance record.
const assert = require('node:assert/strict');
const h = require('./player-regression.test.cjs');
const { VerticalDisplayGesture } = h.load('utils/VerticalDisplayGesture.ts');
const { systemVolumeLevel } = h.load('utils/SystemVolume.ts');
const tests = [], test = (name, run) => tests.push([name, run]);
const near = (actual, expected) => assert.ok(Math.abs(actual - expected) < 1e-6, `${actual} != ${expected}`);
const owners = [];

// Independent translation of pinned phone PlayerGestureHelper's Float arithmetic.
// Expected values do not import the product gain or tracker implementation.
function android(kind, initial, samples, height = 1280) {
  const f = Math.fround; let current = f(initial), previous = 0;
  return samples.map(offset => {
    const distance = f(previous - offset); previous = offset;
    const ratio = f(distance / f(height * f(.66)));
    current = Math.max(0, Math.min(kind === 'volume' ? 15 : 1,
      f(current + (kind === 'volume' ? f(ratio * 15) : ratio))));
    return kind === 'volume' ? Math.trunc(current) : current;
  });
}

function page(layer, kind, initial) {
  const writes = [], controller = { setVolume(value) { writes.push(['volume', value]); return true; }, setStyledSubtitleVisible() {} };
  const window = { brightness: kind === 'brightness' ? initial : .5, async setBrightness(value) { this.brightness = value; writes.push(['brightness', value]); return true; } };
  const values = { alive: true, visible: true, locked: false, state: 'paused', ownerClient: h.AppService.client,
    surfaceWidth: 800, surfaceHeight: 1280, volume: kind === 'volume' ? initial / 15 : .5,
    windowBrightness: window.brightness, controller, window, route: h.route(), systemVolumeSupported: false };
  const ui = layer === 'sdk' ? require('./brand-forms.test.cjs').render('Player', values) : undefined;
  const p = ui?.view || Object.assign(new h.Player(), values); owners.push(p);
  const gesture = ui?.gestures.find(g => g.type === 'PanGesture');
  const x = kind === 'brightness' ? 150 : 650, y = 640;
  const event = (offset, dx = 0) => ({ offsetX: dx, offsetY: offset, fingerList: [{ localX: x + dx, localY: y + offset }] });
  return { p, ui, writes, window,
    begin() { if (gesture) gesture.callbacks.onActionStart(event(0)); else p.beginPan(x, y); },
    move(offset, dx = 0) { if (gesture) gesture.callbacks.onActionUpdate(event(offset, dx)); else p.updatePan(dx, offset); },
    end() { if (gesture) gesture.callbacks.onActionEnd(); else p.endPan(); },
    cancel() { if (gesture) gesture.callbacks.onActionCancel(); else p.cancelGesture(); },
    value() { return kind === 'brightness' ? p.windowBrightness : systemVolumeLevel({ minimum: 0, maximum: 15, level: 7 }, p.volume); }
  };
}

for (const layer of ['lower', 'sdk']) {
  for (const c of [
    { name: 'quarter-height volume', kind: 'volume', initial: 7, samples: [-320], expected: [12] },
    { name: '400px volume', kind: 'volume', initial: 7, samples: [-400], expected: [14] },
    { name: 'quarter-height brightness', kind: 'brightness', initial: .5, samples: [-320], expected: [.8787878787878788] },
    { name: 'volume upper limit then reverse', kind: 'volume', initial: 14, samples: [-300, -172], expected: [15, 12] },
    { name: 'volume lower limit then reverse', kind: 'volume', initial: 1, samples: [300, 172], expected: [0, 2] },
    { name: 'brightness upper limit then reverse', kind: 'brightness', initial: .95, samples: [-300, -172], expected: [1, .8484848484848485] }
  ]) test(`${layer}: ${c.name}`, async () => {
    const model = android(c.kind, c.initial, c.samples);
    const r = page(layer, c.kind, c.initial), observed = []; r.begin();
    for (const offset of c.samples) { r.move(offset); await h.settle(); observed.push(r.value()); }
    r.end(); await h.settle();
    c.expected.forEach((value, i) => { near(observed[i], value); near(model[i], value); });
    assert.equal(r.p.panX, -1); assert.equal(r.p.panMode, '');
  });
  test(`${layer}: brightness reverses immediately from preserved5% floor`, async () => {
    const r = page(layer, 'brightness', .1); r.begin(); r.move(300); await h.settle(); near(r.value(), .05);
    r.move(172); await h.settle(); near(r.value(), .20151515151515154); r.end();
  });
  test(`${layer}: confirmed window zero seeds motion before applying requested brightness floor`, async () => {
    const r = page(layer, 'brightness', 0); r.begin(); r.move(-128); await h.settle(); near(r.value(), .15151515151515152);
  });
  test(`${layer}: small moves keep fractional intent despite integer volume output`, async () => {
    const r = page(layer, 'volume', 7); r.begin();
    for (const offset of [-12, -20, -30, -40, -50, -60]) { r.move(offset); await h.settle(); }
    assert.equal(r.value(), 8); r.end();
  });
  test(`${layer}: duplicate and invalid samples do not replay writes or consume distance`, async () => {
    const r = page(layer, 'brightness', .5); r.begin(); r.move(-100); await h.settle(); const n = r.writes.length;
    for (const offset of [-100, NaN, Infinity, -Infinity]) r.move(offset);
    await h.settle(); assert.equal(r.writes.length, n); r.move(-200); await h.settle(); near(r.value(), .7367424242424242);
  });
  test(`${layer}: canceled gesture cannot move and next gesture seeds the new native value`, async () => {
    const r = page(layer, 'brightness', .5); r.begin(); r.move(-1280); await h.settle(); r.cancel();
    const n = r.writes.length; r.move(-1152); await h.settle(); assert.equal(r.writes.length, n);
    r.window.brightness = .3; r.begin(); r.move(-128); await h.settle(); near(r.value(), .45151515151515154);
  });
  test(`${layer}: geometry change invalidates in-flight vertical coordinates`, async () => {
    const r = page(layer, 'brightness', .5); r.begin(); r.move(-100); await h.settle(); const n = r.writes.length;
    r.p.measureSurface(800, 640); r.move(-200); r.end(); await h.settle(); assert.equal(r.writes.length, n);
    r.begin(); r.move(-128); await h.settle(); assert.equal(r.p.panX, -1); // original start640 lies outside resized safe region
  });
}
for (const flag of ['locked', 'controlsLocked', 'pipActive', 'busy', 'settingsBusy']) test('ownership cancellation: ' + flag, async () => {
  const r = page('sdk', 'brightness', .5); r.begin(); r.move(-100); await h.settle(); const n = r.writes.length;
  r.p[flag] = true; r.move(-200); r.p[flag] = false; r.move(-300); await h.settle(); assert.equal(r.writes.length, n); assert.equal(r.p.panX, -1);
});
test('hidden page cancels tracker rather than reviving old offsets', async () => {
  const r = page('sdk', 'brightness', .5); r.begin(); r.move(-100); await h.settle(); const n = r.writes.length;
  r.p.visible = false; r.move(-200); r.p.visible = true; r.move(-300); await h.settle(); assert.equal(r.writes.length, n);
});
test('system volume gesture refuses an unconfirmed initial native state', () => {
  const r = page('sdk', 'volume', 7); r.p.systemVolumeSupported = true; r.begin(); r.move(-320);
  assert.equal(r.p.panX, -1); assert.deepEqual(r.writes, []); assert.equal(r.p.systemVolumeRequest, undefined);
});
test('new system gesture seeds confirmed SDK level rather than stale view fraction', () => {
  const r = page('sdk', 'volume', 7), changes = []; r.p.systemVolumeSupported = true;
  r.p.systemVolumeState = { minimum: 0, maximum: 15, level: 3 };
  r.p.changeVolume = value => changes.push(value); r.begin(); r.move(-128);
  near(changes[0], .35151515151515156);
});
test('pure tracker rejects malformed seeds/ranges and clears prior gesture', () => {
  const g = new VerticalDisplayGesture();
  for (const args of [[NaN, 1280], [Infinity, 1280], [-.1, 1280], [1.1, 1280], [.5, 0], [.5, -1], [.5, NaN], [.5, Infinity], [.5, 1280, 1, 1], [.5, 1280, NaN, 1], [.5, 1280, -.1, 1], [.5, 1280, 0, 1.1]]) {
    assert.equal(g.begin(.5, 1280), true); assert.equal(g.begin(...args), false); assert.equal(g.update(-128), undefined);
  }
});
test('pure tracker preserves fractions and supports both clamp reversals', () => {
  const g = new VerticalDisplayGesture(); assert.equal(g.begin(.95, 1280), true);
  assert.equal(g.update(-300), 1); near(g.update(-172), .8484848484848485);
  assert.equal(g.update(1280), 0); near(g.update(1152), .15151515151515152);
  g.clear(); assert.equal(g.update(0), undefined);
});
test('SDK surface area callback clears vertical trajectory even if geometry later returns', async () => {
  const r = page('sdk', 'brightness', .5); r.begin(); r.move(-100); await h.settle(); const n = r.writes.length;
  const nodes = require('./brand-forms.test.cjs').flat(r.ui.roots);
  const frame = nodes.find(node => node.type === 'Stack' && node.attrs.onAreaChange);
  assert.ok(frame); frame.attrs.onAreaChange[0]({}, { width: '800', height: '640' });
  frame.attrs.onAreaChange[0]({}, { width: '800', height: '1280' });
  r.move(-200); r.end(); await h.settle(); assert.equal(r.writes.length, n);
});
(async () => {
  for (const [name, run] of tests) {
    h.reset(); try { await run(); console.log('PASS ' + name); }
    finally { for (const p of owners.splice(0)) { p.cancelGesture(); p.clearHide(); p.stopMediaVolume(); } }
  }
  console.log(`${tests.length} vertical display gesture tests passed. SDK fixtures do not prove native touch.`);
})().catch(error => { console.error(error); process.exitCode = 1; });
