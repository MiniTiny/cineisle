// Fixed Android locks the current orientation with its control lock. SDK window enum values
// are independently declared by window-platform; these cases do not simulate physical sensors.
const assert = require('node:assert/strict');
const h = require('./player-regression.test.cjs'), native = require('./window-platform.cjs');
const { PlaybackWindow } = h.load('service/PlaybackWindow.ets');
const { render, button, flat } = require('./brand-forms.test.cjs');
const tests = [], test = (name, run) => tests.push([name, run]), owners = [];
const visible = { visible: true, playing: true, immersive: true, locked: false, pip: false };
async function win(flags = {}) {
  const errors = [], w = new PlaybackWindow(h.systemPlatform.context, code => errors.push(code));
  owners.push(w); await w.update({ ...visible, ...flags });
  return { w, errors, n: native.main };
}
function player(w, overrides = {}, scale = 1) {
  const f = render('Player', { alive: true, visible: true, locked: false, immersive: true,
    controlsVisible: true, state: 'playing', window: w,
    route: { item: { Id: 'movie', Name: 'Movie', Type: 'Movie' }, sources: [] },
    controller: { setSpeed() {}, setStyledSubtitleVisible() {} },
    system: { refreshAutoPiP() {}, sync() {} }, ...overrides }, scale);
  return f;
}
// Independent API 26 measurements: window requests 1, 2, 3, 4 gave Display.orientation 0, 3, 2, 1.
// The desktop can switch to portrait while the app has released its preference.
for (const [name, atLock, desktop, expected] of [
  ['landscape', 3, 0, 2], ['reverse landscape', 1, 0, 4],
  ['portrait', 0, 1, 1], ['reverse portrait', 2, 1, 3]
]) {
  test('return keeps the original ' + name + ' rather than the desktop direction', async () => {
    const immersive = expected === 2 || expected === 4;
    native.main.orientation = 5;
    native.screen.orientation = atLock;
    const { w, n } = await win({ immersive });
    const locked = { ...visible, immersive, controlsLocked: true };
    await w.update(locked);
    assert.equal(n.orientation, 11);
    for (const playing of [false, true]) {
      await w.update({ ...locked, playing });
      await w.background();
      assert.equal(n.orientation, 5);
      native.screen.orientation = desktop;
      await w.foreground();
      assert.equal(n.orientation, expected);
      assert.equal(n.props.isKeepScreenOn, playing);
    }
    await w.update({ ...visible, immersive });
    assert.equal(n.orientation, immersive ? 7 : 5);
    await w.dispose(); assert.equal(n.orientation, 5);
  });
}
test('the live window display, not the original or default screen, determines the lock', async () => {
  native.main.props.displayId = 5;
  const { w, n } = await win();
  native.main.props.displayId = 0;
  native.screens.set(0, { orientation: 3 });
  await w.update({ ...visible, controlsLocked: true });
  await w.background();
  native.screens.get(0).orientation = 0;
  await w.foreground();
  assert.equal(n.orientation, 2);
  assert.deepEqual(native.displayReads, [0]);
});
test('a rapid Home and return cannot lose the saved direction behind a pending write', async () => {
  native.screen.orientation = 3;
  const { w, n } = await win({ controlsLocked: true });
  const wait = h.deferred();
  native.waits.set('brightness', wait.promise);
  const write = w.setBrightness(.45); await h.settle();
  const leaving = w.background();
  native.screen.orientation = 0;
  const returning = w.foreground();
  wait.resolve(); await Promise.all([write, leaving, returning]);
  assert.equal(n.orientation, 2);
  assert.equal(n.props.brightness, .45);
  assert.deepEqual(native.displayReads, ['default']);
});
test('unlock in background and relock records a new direction', async () => {
  const { w, n } = await win({ controlsLocked: true });
  await w.background(); await w.update(visible);
  native.screen.orientation = 3;
  await w.foreground(); assert.equal(n.orientation, 7);
  await w.update({ ...visible, controlsLocked: true });
  await w.background(); native.screen.orientation = 0;
  await w.foreground(); assert.equal(n.orientation, 2);
});
test('the successor never inherits the previous control lock', async () => {
  const { w } = await win({ controlsLocked: true });
  await w.background();
  native.screen.orientation = 0;
  const next = await win({ immersive: false, controlsLocked: true });
  await next.w.background(); native.screen.orientation = 1; await next.w.foreground();
  assert.equal(next.n.orientation, 1);
  await w.foreground();
  assert.equal(next.n.orientation, 1);
});
for (const first of ['page', 'ability']) {
  test('no orientation writes while still hidden after the first ' + first + ' callback', async () => {
    const locked = { ...visible, controlsLocked: true };
    const { w, n } = await win(locked);
    await w.background(); await w.update({ ...locked, visible: false });
    native.screen.orientation = 0;
    if (first === 'page') await w.update(locked); else await w.foreground();
    assert.equal(n.orientation, 0);
    if (first === 'page') await w.foreground(); else await w.update(locked);
    assert.equal(n.orientation, 4);
  });
}
test('an in-flight brightness write cannot defer the orientation sample until after Home', async () => {
  const { w, n } = await win(), wait = h.deferred();
  native.screen.orientation = 3;
  native.waits.set('brightness', wait.promise);
  const bright = w.setBrightness(.6); await h.settle();
  const lock = w.update({ ...visible, controlsLocked: true });
  const hiding = w.background();
  native.screen.orientation = 0;
  wait.resolve(); await Promise.all([bright, lock, hiding]);
  assert.equal(n.orientation, 0);
  await w.foreground(); assert.equal(n.orientation, 2);
});
for (const action of ['unlock', 'PIN', 'dispose', 'PiP']) {
  test('a delayed return write yields to ' + action, async () => {
    native.screen.orientation = 3;
    const { w, n } = await win({ controlsLocked: true });
    await w.background(); native.screen.orientation = 0;
    const wait = h.deferred(); native.waits.set('orientation', wait.promise);
    const returning = w.foreground(); await h.settle();
    assert.deepEqual(native.calls.filter(c => c[0] === 'orientation').at(-1), ['orientation', 2]);
    const next = action === 'PIN' ? w.setLocked(true) : action === 'dispose' ? w.dispose() :
      w.update({ ...visible, controlsLocked: action !== 'unlock', pip: action === 'PiP' });
    wait.resolve(); await Promise.all([returning, next]);
    assert.equal(n.orientation, action === 'unlock' ? 7 : 0);
    if (action === 'PIN' || action === 'PiP') {
      await w.setLocked(false); await w.update({ ...visible, controlsLocked: true });
      assert.equal(n.orientation, 2);
    }
  });
}
test('a rejected restore retries the captured direction even after another screen change', async () => {
  const { w, n, errors } = await win({ controlsLocked: true });
  await w.background(); native.screen.orientation = 0;
  native.failures.add('orientation'); await w.foreground();
  assert.equal(n.orientation, 0); assert.deepEqual(errors, ['window_unavailable']);
  native.failures.clear(); native.screen.orientation = 3;
  await w.update({ ...visible, controlsLocked: true });
  assert.equal(n.orientation, 4);
});
for (const invalid of [undefined, -1, 4, '1', null]) {
  test('invalid display sample keeps the native lock fallback ' + String(invalid), async () => {
    native.screen.orientation = invalid;
    const { w, n } = await win({ controlsLocked: true });
    assert.equal(n.orientation, 11);
    await w.background(); native.screen.orientation = 0; await w.foreground();
    assert.equal(n.orientation, 11);
    await w.update(visible); assert.equal(n.orientation, 7);
  });
}
test('a missing secondary display cannot supply a direction from a different display', async () => {
  native.main.props.displayId = 12;
  const { w, n } = await win({ controlsLocked: true });
  await w.background(); await w.foreground();
  assert.equal(n.orientation, 11);
  assert.deepEqual(native.displayReads, [12]);
  await w.update(visible); assert.equal(n.orientation, 7);
});

test('control lock freezes the current direction and unlock restores sensor landscape', async () => {
  const { w, n } = await win();
  await w.update({ ...visible, controlsLocked: true }); assert.equal(n.orientation, 11);
  await w.update({ ...visible, controlsLocked: false }); assert.equal(n.orientation, 7);
  assert.deepEqual(native.calls.filter(c => c[0] === 'orientation').map(c => c[1]), [7, 11, 7]);
});
test('normal layout locks its current direction and unlock restores the original preference', async () => {
  native.main.orientation = 1;
  const { w, n } = await win({ immersive: false, controlsLocked: true }); assert.equal(n.orientation, 11);
  await w.update({ ...visible, immersive: false, controlsLocked: false }); assert.equal(n.orientation, 1);
  assert.equal(n.props.isFullScreen, false);
});
test('pause keeps orientation locked and releases only the existing screen-on lease', async () => {
  const { w, n } = await win({ controlsLocked: true }); await w.setBrightness(.35);
  await w.update({ ...visible, playing: false, controlsLocked: true });
  assert.equal(n.orientation, 11); assert.equal(n.props.isKeepScreenOn, false);
  assert.equal(n.props.brightness, .35); assert.equal(n.props.isFullScreen, true);
});
test('legacy window callers without a control flag keep their existing orientation policy', async () => {
  const { w, n } = await win(); assert.equal(n.orientation, 7);
  await w.update({ ...visible, immersive: false }); assert.equal(n.orientation, 0);
});
for (const flag of [{ visible: false }, { locked: true }, { pip: true }]) {
  test('inactive window releases a retained control lock: ' + JSON.stringify(flag), async () => {
    const { w, n } = await win({ controlsLocked: true }); await w.setBrightness(.4);
    await w.update({ ...visible, controlsLocked: true, ...flag });
    assert.equal(n.orientation, 0); assert.equal(n.props.brightness, -1);
    assert.equal(n.props.isFullScreen, false); assert.equal(n.props.isKeepScreenOn, false);
    await w.update({ ...visible, controlsLocked: true }); assert.equal(n.orientation, 4);
  });
}
test('ability background and foreground restore and reapply a retained control lock', async () => {
  const { w, n } = await win({ controlsLocked: true }); await w.background(); assert.equal(n.orientation, 0);
  await w.update({ ...visible, controlsLocked: true }); assert.equal(n.orientation, 0);
  await w.foreground(); assert.equal(n.orientation, 4);
});
test('ability PIN gate wins over an unlocked page snapshot', async () => {
  const { w, n } = await win({ controlsLocked: true }); await w.setLocked(true);
  await w.update({ ...visible, controlsLocked: true }); assert.equal(n.orientation, 0);
  await w.setLocked(false); assert.equal(n.orientation, 4);
});
test('disposal restores the original direction and a stale page update cannot relock it', async () => {
  native.main.orientation = 1; const { w, n } = await win({ controlsLocked: true });
  await w.dispose(); assert.equal(n.orientation, 1); assert.equal(PlaybackWindow.current, undefined);
  const count = native.calls.length; await w.update({ ...visible, controlsLocked: true });
  assert.equal(native.calls.length, count); assert.equal(n.orientation, 1);
});
for (const action of ['unlock', 'hide', 'PIN', 'dispose']) {
  test('late native lock is followed by the latest ' + action + ' intent', async () => {
    const { w, n } = await win(), gate = h.deferred(); native.waits.set('orientation', gate.promise);
    const locking = w.update({ ...visible, controlsLocked: true }); await h.settle();
    const latest = action === 'dispose' ? w.dispose() : action === 'PIN' ? w.setLocked(true) :
      w.update({ ...visible, controlsLocked: action !== 'unlock', visible: action !== 'hide' });
    gate.resolve(); await locking; await latest;
    assert.equal(n.orientation, action === 'unlock' ? 7 : 0);
  });
}
test('native lock failure stays unacknowledged, reports an error and permits a later retry', async () => {
  const { w, n, errors } = await win(); native.failures.add('orientation');
  await w.update({ ...visible, controlsLocked: true }); assert.equal(n.orientation, 7);
  assert.deepEqual(errors, ['window_unavailable']); native.failures.clear();
  await w.update({ ...visible, controlsLocked: true }); assert.equal(n.orientation, 11);
});
test('successor waits for failed orientation restoration before taking the original baseline', async () => {
  native.main.orientation = 1; const { w, n } = await win({ controlsLocked: true });
  native.failures.add('orientation'); await w.dispose(); assert.equal(n.orientation, 11);
  const next = await win(); assert.ok(next.errors.includes('window_unavailable'));
  assert.equal(n.orientation, 11); native.failures.clear();
  await next.w.update(visible); assert.equal(n.orientation, 7);
  await next.w.dispose(); assert.equal(n.orientation, 1);
});
test('SDK lock and unlock callbacks reach the real serialized window service without saving preferences', async () => {
  const { w, n } = await win(), f = player(w, { options: true });
  button(f, 'controls_lock').attrs.onClick[0](); await h.settle();
  assert.equal(f.view.controlsLocked, true); assert.equal(n.orientation, 11); assert.equal(f.view.options, false);
  assert.equal(f.events.some(e => e[0] === 'save'), false);
  const unlocked = player(w, { controlsLocked: true });
  button(unlocked, 'controls_unlock').attrs.onClick[0](); await h.settle();
  assert.equal(unlocked.view.controlsLocked, false); assert.equal(n.orientation, 7);
  f.view.clearHide(); unlocked.view.clearHide();
});
for (const flag of [{ alive: false }, { visible: false }, { locked: true }, { pipActive: true }, { accountChanged: true }, { denied: true }]) {
  test('previously rendered SDK control callback is inert after ownership loss: ' + JSON.stringify(flag), async () => {
    const { w } = await win(), f = player(w); const click = button(f, 'controls_lock').attrs.onClick[0];
    Object.assign(f.view, flag);
    if (flag.accountChanged) f.AppService.client = { session: { userId: 'other' } };
    if (flag.denied) f.AppLock.permit = () => false;
    const count = native.calls.length; click(); await h.settle();
    assert.equal(f.view.controlsLocked, false); assert.equal(native.calls.length, count); f.view.clearHide();
  });
}
for (const scale of [1, 2]) {
  test('SDK locked error state keeps an accessible unlock target and visible native failure at ' + scale + 'x', async () => {
    const { w, n } = await win({ controlsLocked: true });
    const f = player(w, { controlsLocked: true, message: 'window_unavailable', viewportWidth: 760, viewportHeight: 280 }, scale);
    assert.ok(button(f, 'controls_unlock')); assert.equal(button(f, 'playback_options'), undefined);
    assert.ok(flat(f.roots).some(node => node.type === 'Text' && node.args[0] === 'window_unavailable'));
    button(f, 'controls_unlock').attrs.onClick[0](); await h.settle(); assert.equal(n.orientation, 7); f.view.clearHide();
  });
}
async function cleanup() {
  native.failures.clear(); native.waits.clear();
  for (const w of owners.splice(0)) await w.dispose(); PlaybackWindow.current = undefined;
}
if (require.main === module) (async () => {
  for (const [name, run] of tests) { await cleanup(); h.reset(); native.reset(); await run(); console.log('PASS ' + name); }
  await cleanup(); console.log(`${tests.length} controls orientation lock regressions passed. Real SDK callbacks and explicit window fixtures do not prove physical rotation or native window acceptance.`);
})().catch(async error => { await cleanup(); console.error(error); process.exitCode = 1; });
