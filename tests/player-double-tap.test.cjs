// Pinned phone pixel boundaries and real playback controller with a delayed native seek acknowledgement.
const assert = require('node:assert/strict');
const h = require('./player-regression.test.cjs');
const { playerDoubleTapAction } = h.load('utils/PlayerPan.ts');
const tests = [], test = (name, run) => tests.push([name, run]);
function screen(layer, density = 1, width = 360, controller) {
  const calls = [];
  const options = { alive: true, visible: true, locked: false, state: 'playing', route: h.route(),
    duration: 60000, playbackPosition: 20000, deviceDensity: density, fixtureDensity: density,
    surfaceWidth: width, surfaceHeight: 240, ownerClient: h.AppService.client,
    controller: controller || { relativeSeekPosition: 20000, seek: ms => calls.push(ms) },
    system: { sync() {}, pause: async () => calls.push('pause'), play: async () => calls.push('play') } };
  const ui = layer === 'sdk' ? require('./brand-forms.test.cjs').render('Player', options) : undefined;
  const p = ui?.view ?? Object.assign(new h.Player(), options);
  const action = ui?.gestures.find(g => g.type === 'TapGesture' && g.args[0].count === 2);
  if (ui) assert.ok(action, 'SDK double tap callback');
  const tap = (x, y = 100) => action ? action.callbacks.onAction({ fingerList: [{ localX: x, localY: y }] }) : p.doubleTap(x, y);
  return { p, tap, calls };
}
test('physical columns use integer fifths, Float input and a half-open right boundary', () => {
  for (const [x, expected] of [[0, 'back'], [143.99, 'back'], [144, 'toggle'], [215.999, 'toggle'],
    [215.9999999, 'forward'], [216, 'forward'], [362.9, 'forward'], [363, undefined]]) {
    assert.equal(playerDoubleTapAction(x, 363), expected);
  }
  for (const [x, width] of [[NaN, 360], [Infinity, 360], [-1, 360], [12, 0], [2, 8.5], [50, Infinity]]) {
    assert.equal(playerDoubleTapAction(x, width), undefined);
  }
});
for (const layer of ['page', 'sdk']) {
  for (const [density, width, center, right] of [[1, 360, 144, 216], [2, 362, 288, 432], [3.5, 361, 504, 756]]) {
    test(layer + ' measured pixel boundaries at density ' + density, async () => {
      const { p, tap, calls } = screen(layer, density, width);
      tap((center - .25) / density); tap(center / density); tap((right - .25) / density); tap(right / density);
      p.state = 'paused'; tap(center / density); await h.settle();
      assert.deepEqual(calls, [15000, 'pause', 'pause', 35000, 'play']);
    });
  }
  test(layer + ' honors system edges, invalid density, lock, PiP and preferences', () => {
    const { p, tap, calls } = screen(layer);
    tap(23.99); tap(336.1); tap(300, 23.99); tap(50, 216.1); tap(NaN);
    for (const flag of ['busy', 'settingsBusy', 'locked', 'controlsLocked', 'pipActive']) {
      p[flag] = true; tap(50); tap(180); tap(300); p[flag] = false;
    }
    p.ui.gestures = false; tap(300); p.ui.gestures = true;
    assert.deepEqual(calls, []);
    p.ui.back = 12000; p.ui.forward = 30000; tap(24); tap(336);
    p.getUIContext = () => ({ vp2px: () => NaN }); tap(300); tap(180);
    assert.deepEqual(calls, [8000, 50000]);
  });
}
async function withEngine(layer, check) {
  const { c, values } = h.rig();
  const { p, tap } = screen(layer, 1, 360, c);
  c.view.time = (position, duration) => { p.playbackPosition = position; p.duration = duration; };
  try {
    await c.openSurface(p.route, 'surface'); await h.settle();
    const native = h.nativePlayers.at(-1);
    assert.equal(native.state, 'playing');
    native.emit('timeUpdate', 20000);
    const calls = [];
    native.seek = ms => calls.push(ms);
    await check({ c, native, calls, p, values, forward: () => tap(300), back: () => tap(50) });
  } finally { await c.close(); }
}
for (const layer of ['page', 'sdk']) {
  test(layer + ' repeated relative jumps honor the latest target until seekDone', () => withEngine(layer,
    ({ c, native, calls, p, forward, back }) => {
      const prior = c.snapshot().checkpoint;
      assert.equal(prior, 20000);
      forward(); forward();
      assert.equal(p.playbackPosition, 20000);
      native.emit('timeUpdate', 20100); back(); forward(); forward(); back();
      assert.deepEqual(calls, [35000, 50000, 45000, 60000, 60000, 55000]);
      assert.equal(c.snapshot().checkpoint, prior);
      native.completeSeek(55000, 54500);
      assert.equal(c.snapshot().checkpoint, 54500);
      back(); assert.equal(calls.at(-1), 49500);
    }));
  test(layer + ' reads the engine ahead of the page and clamps at each end', () => withEngine(layer,
    ({ native, calls, forward, back }) => {
      native.currentTime = 3200; back(); back(); forward();
      native.completeSeek(15000, 15000); native.currentTime = 53500; forward();
      assert.deepEqual(calls, [0, 0, 15000, 60000]);
    }));
  test(layer + ' refused seek keeps the previous accepted target', () => withEngine(layer,
    ({ native, calls, values, forward, back }) => {
      forward(); const send = native.seek;
      native.seek = () => { throw Error('refused'); };
      forward(); native.seek = send; back();
      assert.deepEqual(calls, [35000, 30000]); assert.equal(values.errors.length, 1);
    }));
}
for (const invalid of [NaN, -1, 'unavailable']) {
  test('engine clock fallback for ' + invalid, () => withEngine('page', ({ native, calls, forward }) => {
    if (invalid === 'unavailable') Object.defineProperty(native, 'currentTime', { get() { throw Error('unavailable'); } });
    else native.currentTime = invalid;
    forward(); assert.deepEqual(calls, [35000]);
  }));
}
(async () => {
  for (const [name, run] of tests) { h.reset(); await run(); await h.settle(); console.log('PASS ' + name); }
  console.log(tests.length + ' player double tap tests passed. Device input and decoding remain unverified.');
})().catch(error => { console.error(error); process.exitCode = 1; });
