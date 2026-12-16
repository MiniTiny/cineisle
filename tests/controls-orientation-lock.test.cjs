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
    await w.update({ ...visible, controlsLocked: true }); assert.equal(n.orientation, 11);
  });
}
test('ability background and foreground restore and reapply a retained control lock', async () => {
  const { w, n } = await win({ controlsLocked: true }); await w.background(); assert.equal(n.orientation, 0);
  await w.update({ ...visible, controlsLocked: true }); assert.equal(n.orientation, 0);
  await w.foreground(); assert.equal(n.orientation, 11);
});
test('ability PIN gate wins over an unlocked page snapshot', async () => {
  const { w, n } = await win({ controlsLocked: true }); await w.setLocked(true);
  await w.update({ ...visible, controlsLocked: true }); assert.equal(n.orientation, 0);
  await w.setLocked(false); assert.equal(n.orientation, 11);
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
