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

function page(layer, kind, initial, timerPlatform, scale = 1) {
  const writes = [], controller = { setVolume(value) { writes.push(['volume', value]); return true; }, setStyledSubtitleVisible() {} };
  const window = { brightness: kind === 'brightness' ? initial : .5, async setBrightness(value) { this.brightness = value; writes.push(['brightness', value]); return true; } };
  const values = { alive: true, visible: true, locked: false, state: 'paused', ownerClient: h.AppService.client,
    surfaceWidth: 800, surfaceHeight: 1280, volume: kind === 'volume' ? initial / 15 : .5,
    windowBrightness: window.brightness, controller, window, route: h.route(), systemVolumeSupported: false };
  const ui = layer === 'sdk' ? require('./brand-forms.test.cjs').render('Player', { ...values, timerPlatform }, scale) : undefined;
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
  test(`${layer}: brightness reverses immediately from the fixed Android zero floor`, async () => {
    const r = page(layer, 'brightness', .1); r.begin(); r.move(300); await h.settle(); near(r.value(), 0);
    r.move(172); await h.settle(); near(r.value(), .15151515151515152); r.end();
  });
  test(`${layer}: confirmed window zero seeds motion across the full brightness range`, async () => {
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
// Pinned phone releaseAction keeps volume and brightness visible for 1000 ms.
function indicatorPage(kind, scale = 1) {
  const timers = new Map(); let now = 0, next = 0;
  const timerPlatform = {
    setTimeout(fn, delay) { timers.set(++next, { fn, at: now + delay }); return next; },
    clearTimeout(id) { timers.delete(id); }
  };
  const r = page('sdk', kind, kind === 'brightness' ? .5 : 7, timerPlatform, scale);
  return { ...r, timers,
    tick(ms) {
      now += ms;
      for (const [id, timer] of [...timers]) if (timer.at <= now) { timers.delete(id); timer.fn(); }
    },
    nodes() {
      const { flat } = require('./brand-forms.test.cjs');
      const before = new Set(flat(r.ui.roots));
      r.p.initialRender();
      return flat(r.ui.roots).filter(node => !before.has(node));
    }
  };
}
for (const kind of ['brightness', 'volume']) {
  for (const scale of [1, 2]) test('SDK ' + kind + ' meter shows the confirmed value opposite the finger for one second at ' + scale + 'x', async () => {
    const r = indicatorPage(kind, scale);
    r.begin(); r.move(-320); await h.settle();
    const expected = kind === 'brightness' ? 87 : 84;
    const meter = nodes => nodes.find(n => n.attrs.id?.[0] === 'playerDisplayIndicator');
    const active = r.nodes();
    assert.ok(meter(active), 'drag should expose the level meter');
    assert.ok(active.some(n => n.type === 'Text' && n.args[0] === expected + '%'));
    const side = active.find(n => n.attrs.id?.[0] === 'playerDisplayOverlay');
    assert.equal(side.attrs.hitTestBehavior[0], 1);
    const items = side.children.flatMap(n => n.type === 'If' ? n.children : [n]);
    assert.deepEqual(items.map(n => n.type), kind === 'brightness' ? ['Blank', 'Column'] : ['Column', 'Blank']);
    assert.equal(active.find(n => n.attrs.id?.[0] === 'playerDisplayFill').attrs.height[0], expected + '%');
    assert.equal(meter(active).attrs.accessibilityText[0], kind === 'brightness' ? 'player_brightness_value' : 'player_volume_value');
    r.end(); await h.settle(); assert.equal(r.p.panX, -1);
    r.tick(999); const released = r.nodes(); assert.ok(meter(released));
    assert.ok(released.some(n => n.type === 'Text' && n.args[0] === expected + '%'));
    r.tick(1); assert.equal(meter(r.nodes()), undefined);
  });
  test('SDK ' + kind + ' new contact supersedes the previous release timer even at the same level', async () => {
    const r = indicatorPage(kind);
    r.begin(); r.move(-1400); await h.settle(); r.end(); await h.settle();
    const first = [...r.timers.values()].find(t => t.at === 1000); assert.ok(first);
    r.tick(650); r.begin(); r.move(-1400); await h.settle(); r.end(); await h.settle();
    first.fn(); r.tick(350);
    assert.ok(r.nodes().some(n => n.type === 'Text' && n.args[0] === '100%'));
    r.tick(650); assert.equal(r.p.displayIndicator, '');
    r.begin(); r.move(1400); await h.settle();
    assert.ok(r.nodes().some(n => n.type === 'Text' && n.args[0] === '0%'));
    r.cancel(); assert.equal(r.p.displayIndicator, ''); assert.equal(r.timers.size, 0);
  });
}
for (const kind of ['volume', 'brightness']) {
  test('immersive ' + kind + ' feedback uses the safe surface and resets in ordinary layout', async () => {
    const r = indicatorPage(kind, 2);
    r.p.immersive = true;
    r.p.cutout = { left: 35, right: 20, top: 14, bottom: 6 };
    r.begin(); r.move(-320); await h.settle(); r.end(); await h.settle();
    r.p.measureSurface(300, 147);
    const overlay = nodes => nodes.find(n => n.attrs.id?.[0] === 'playerDisplayOverlay');
    const short = r.nodes();
    assert.deepEqual({ ...overlay(short).attrs.padding[0] }, { left: 51, right: 36, top: 14, bottom: 6 });
    assert.ok(!short.some(n => n.attrs.id?.[0] === 'playerDisplayFill'));
    r.p.measureSurface(300, 148);
    assert.ok(r.nodes().some(n => n.attrs.id?.[0] === 'playerDisplayFill'));
    r.p.measureSurface(150, 148);
    assert.equal(overlay(r.nodes()), undefined);
    r.p.measureSurface(151, 100);
    assert.ok(overlay(r.nodes()));
    r.p.measureSurface(151, 99);
    assert.equal(overlay(r.nodes()), undefined);
    r.p.immersive = false;
    const normal = overlay(r.nodes());
    assert.equal(normal.attrs.padding[0].left, 16);
    assert.equal(normal.attrs.padding[0].right, 16);
    r.tick(1000);
    assert.equal(overlay(r.nodes()), undefined);
  });
}
test('short player retains the icon and percentage without clipping a tall bar', async () => {
  const r = indicatorPage('brightness', 2);
  r.begin(); r.move(-320); await h.settle(); r.end(); await h.settle();
  r.p.measureSurface(300, 100);
  const nodes = r.nodes();
  assert.ok(nodes.some(n => n.type === 'Text' && n.args[0] === '87%'));
  assert.ok(nodes.some(n => n.type === 'Image' && n.args[0] === 'app.media.player_brightness'));
  assert.ok(!nodes.some(n => n.attrs.id?.[0] === 'playerDisplayFill'));
  const updates = [];
  r.window.update = state => updates.push(state);
  r.p.lockControls();
  assert.equal(updates.at(-1).controlsLocked, true);
  assert.equal(r.p.displayIndicator, '');
});
for (const outcome of ['confirmed', 'failed', 'expired', 'superseded', 'hidden', 'locked', 'new owner']) {
  test('SDK delayed brightness confirmation after release: ' + outcome, async () => {
    const r = indicatorPage('brightness'), gate = h.deferred();
    r.window.setBrightness = () => gate.promise;
    r.begin(); r.move(-320); r.end();
    assert.equal(r.p.displayIndicator, '');
    if (outcome === 'expired') r.tick(1000);
    if (outcome === 'superseded') r.begin();
    if (outcome === 'hidden') r.p.visible = false;
    if (outcome === 'locked') r.p.controlsLocked = true;
    if (outcome === 'new owner') r.p.ownerClient = {};
    gate.resolve(outcome !== 'failed'); await h.settle();
    assert.equal(r.p.displayIndicator, outcome === 'confirmed' ? 'brightness' : '');
    r.tick(1000); assert.equal(r.p.displayIndicator, '');
  });
}
test('unaccepted relative volume and settings changes do not show a gesture meter', async () => {
  const r = indicatorPage('volume');
  r.p.controller.setVolume = () => false;
  r.begin(); r.move(-320); r.end(); assert.equal(r.p.displayIndicator, '');
  await r.p.changeBrightness(.4, true); assert.equal(r.p.displayIndicator, '');
});
(async () => {
  for (const [name, run] of tests) {
    h.reset(); try { await run(); console.log('PASS ' + name); }
    finally { for (const p of owners.splice(0)) { p.cancelGesture(); p.clearHide(); p.stopMediaVolume(); } }
  }
  console.log(`${tests.length} vertical display gesture tests passed. SDK fixtures do not prove native touch.`);
})().catch(error => { console.error(error); process.exitCode = 1; });
