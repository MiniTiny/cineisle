// Android BasePlayerActivity stores playWhenReady across a non-PiP pause.
// Exercise real page, ability, system commands and media controller with SDK fixtures.
const assert = require('node:assert/strict');
const h = require('./player-regression.test.cjs');
const { AppLock } = h.load('service/AppLock.ets');
const EntryAbility = h.load('entryability/EntryAbility.ets').default;
const tests = [];
const test = (name, run) => tests.push([name, run]);
const count = (n, action) => n.calls.filter(c => c[0] === action).length;
async function page(run, setup) {
  h.reset();
  const clock = h.platform.get('@ohos.systemDateTime'), read = clock.getUptime;
  let elapsed = 1000;
  clock.getUptime = () => elapsed;
  const a = new EntryAbility(), n = new h.NativePlayer();
  h.nativeQueue.push(n);
  h.setRoute(h.route());
  h.AppService.client.report = async () => {};
  const p = new h.Player();
  p.aboutToAppear();
  const s = p.system, c = p.controller;
  try {
    await s.initialize();
    const session = h.systemPlatform.sessions[0];
    const r = { a, n, p, s, c, session, advance: ms => { elapsed += ms; } };
    if (setup) setup(r);
    p.surfaceId = 'main';
    await c.open(p.route, p.surfaceId);
    await h.settle();
    if (!setup) assert.equal(n.state, 'playing');
    await run(r);
  } finally {
    if (p.alive) p.aboutToDisappear();
    await s.dispose();
    AppLock.enabled = false;
    AppLock.locked = false;
    AppLock.backgroundAt = undefined;
    clock.getUptime = read;
    await h.settle();
    assert.equal(h.systemPlatform.taskActive, false);
  }
}
for (const pageFirst of [false, true]) for (const showFirst of [false, true]) {
  test('two lifecycle owners hide page first ' + pageFirst + ', show page first ' + showFirst, () =>
    page(async ({ p, a, n, session }) => {
      n.emit('timeUpdate', 17234);
      const hide = () => p.onPageHide(), leave = () => a.onBackground();
      const show = () => p.onPageShow(), enter = () => a.onForeground();
      (pageFirst ? hide : leave)();
      await h.settle();
      (pageFirst ? leave : hide)();
      await h.settle();
      assert.equal(n.state, 'paused');
      assert.equal(count(n, 'pause'), 1);
      assert.equal(h.systemPlatform.taskActive, false);
      (showFirst ? show : enter)();
      await h.settle();
      assert.equal(n.state, 'paused', 'other owner is still hidden');
      (showFirst ? enter : show)();
      await h.settle();
      assert.equal(n.state, 'playing', 'foreground should restore the interrupted play intent');
      assert.equal(session.states.at(-1).state, 2);
      assert.equal(session.states.at(-1).position.elapsedTime, 17234);
      show(); enter(); await h.settle();
      assert.equal(count(n, 'play'), 2);
      assert.equal(count(n, 'seek'), 0);
      assert.equal(h.nativePlayers.length, 1);
    }));
}
test('ability-only transition with touch controls locked resumes on the same media', () =>
  page(async ({ a, n, p }) => {
    p.controlsLocked = true;
    a.onBackground(); await h.settle(); assert.equal(n.state, 'paused');
    a.onForeground(); await h.settle();
    assert.equal(n.state, 'playing'); assert.equal(p.controlsLocked, true);
  }));
for (const when of ['before', 'hidden', 'approved']) {
  test('explicit session pause wins ' + when, () => page(async ({ a, n, session }) => {
    if (when === 'before') await session.emit('pause');
    a.onBackground(); await h.settle();
    if (when === 'hidden') await session.emit('pause');
    a.onForeground();
    if (when === 'approved') await session.emit('pause');
    await h.settle();
    assert.equal(count(n, 'play'), 1); assert.equal(n.state, 'paused');
  }));
}
for (const reason of ['pin', 'expired', 'owner', 'error', 'stop', 'dispose', 'focus', 'new route']) {
  test('drop a suspended request on ' + reason, () => page(async ({ a, n, p, s, session, c, advance }) => {
    if (reason === 'expired') AppLock.enabled = true;
    a.onBackground(); await h.settle();
    if (reason === 'pin') AppLock.locked = true;
    if (reason === 'expired') advance(16 * 60 * 1000);
    if (reason === 'owner') h.AppService.client = undefined;
    if (reason === 'error') n.change('error');
    if (reason === 'stop') await session.emit('stop');
    if (reason === 'dispose') p.aboutToDisappear();
    if (reason === 'focus') n.emit('audioInterrupt', { eventType: 1, forceType: 0, hintType: 2 });
    if (reason === 'new route') await c.open(h.route(h.episode('second', 1, 2)), 'next', 0, true);
    a.onForeground(); await h.settle();
    if (reason === 'expired') assert.equal(AppLock.locked, true);
    AppLock.locked = false;
    s.foreground(); await h.settle();
    assert.equal(count(n, 'play'), 1);
    if (reason === 'new route') assert.equal(count(h.nativePlayers.at(-1), 'play'), 0);
  }));
}
test('a foreground return waits for native pause and ignores duplicate notifications', () =>
  page(async ({ a, p, n }) => {
    const gate = h.deferred(), pause = n.pause.bind(n);
    let requests = 0;
    n.pause = async () => { requests++; await gate.promise; await pause(); };
    a.onBackground(); p.onPageHide(); a.onForeground(); p.onPageShow();
    await h.settle();
    assert.equal(count(n, 'play'), 1);
    gate.resolve(); await h.settle();
    assert.equal(requests, 1); assert.equal(count(n, 'play'), 2); assert.equal(n.state, 'playing');
  }));
test('a second background wins during a pending pause, then restores exactly once', () =>
  page(async ({ a, n }) => {
    const gate = h.deferred(), pause = n.pause.bind(n);
    n.pause = async () => { await gate.promise; await pause(); };
    a.onBackground(); a.onForeground(); a.onBackground();
    gate.resolve(); await h.settle();
    assert.equal(n.state, 'paused'); assert.equal(count(n, 'pause'), 1);
    a.onForeground(); await h.settle();
    assert.equal(n.state, 'playing'); assert.equal(count(n, 'play'), 2);
  }));
test('return while a failed pause is outstanding never restarts a released engine', () =>
  page(async ({ a, n, session }) => {
    const gate = h.deferred();
    n.pause = async () => { await gate.promise; throw new Error('refused'); };
    a.onBackground(); a.onForeground(); gate.resolve(); await h.settle();
    assert.equal(n.state, 'released'); assert.equal(count(n, 'play'), 1); assert.equal(session.destroyed, 1);
  }));
for (const action of ['pause', 'pin', 'switch', 'hide']) {
  test('cancel a foreground request during permission check on ' + action, () =>
    page(async ({ a, s, n, session }) => {
      a.onBackground(); await h.settle();
      const gate = h.deferred(), permit = s.permitPlay.bind(s);
      let entered = false;
      s.permitPlay = async () => { const allowed = await permit(); entered = true; await gate.promise; return allowed; };
      a.onForeground(); await h.settle();
      assert.equal(entered, true);
      if (action === 'pause') await session.emit('pause');
      if (action === 'pin') AppLock.locked = true;
      if (action === 'switch') h.AppService.client = undefined;
      if (action === 'hide') a.onBackground();
      gate.resolve(); await h.settle();
      assert.equal(n.state, 'paused'); assert.equal(count(n, 'play'), 1);
      if (action === 'hide') { a.onForeground(); await h.settle(); assert.equal(count(n, 'play'), 2); }
    }));
}
test('a pending native play is not started twice on immediate return', () => {
  const gate = h.deferred();
  return page(async ({ a, n }) => {
    assert.equal(count(n, 'play'), 1);
    a.onBackground(); a.onForeground(); await h.settle();
    gate.resolve(); await h.settle();
    assert.equal(n.state, 'playing'); assert.equal(count(n, 'play'), 1);
  }, ({ n }) => { n.playWait = gate.promise; });
});
for (const early of [false, true]) {
  test('preserve intent without bypassing initial track setup, return early ' + early, () => {
    const gate = h.deferred();
    return page(async ({ a, n }) => {
      assert.equal(n.state, 'prepared');
      a.onBackground(); await h.settle();
      if (early) a.onForeground();
      await h.settle(); assert.equal(count(n, 'play'), 0);
      gate.resolve(); await h.settle();
      if (!early) { assert.equal(count(n, 'play'), 0); a.onForeground(); await h.settle(); }
      assert.equal(n.state, 'playing'); assert.equal(count(n, 'play'), 1);
    }, ({ n }) => { n.getTrackDescription = async () => { await gate.promise; return n.tracks; }; });
  });
}
test('a replacement Surface continues the same suspended route, not a stale play time', () =>
  page(async ({ a, n, p, c }) => {
    n.emit('timeUpdate', 9217); a.onBackground(); await h.settle();
    await c.openSurface(p.route, 'replaced'); await h.settle();
    const next = h.nativePlayers.at(-1);
    assert.notEqual(next, n); assert.equal(count(next, 'play'), 0);
    a.onForeground(); await h.settle();
    assert.equal(count(n, 'play'), 1); assert.equal(count(next, 'play'), 1);
    assert.equal(next.calls.find(c => c[0] === 'seek')[1], 9217);
  }));
test('permitted background audio does not create a resume command', () =>
  page(async ({ s, a, n }) => {
    await s.setBackground(true);
    a.onBackground(); await h.settle(); a.onForeground(); await h.settle();
    assert.equal(n.state, 'playing'); assert.equal(count(n, 'play'), 1); assert.equal(count(n, 'pause'), 0);
    assert.equal(h.systemPlatform.taskActive, true);
  }));
test('a paused PiP is still paused on restore', () => page(async ({ s, a, n, session }) => {
  await s.startPiP(); a.onBackground(); await h.settle();
  const window = h.systemPlatform.windows[0];
  await session.emit('pause'); await h.settle();
  await window.emit('stateChange', 5); await window.emit('stateChange', 4);
  a.onForeground(); await h.settle();
  assert.equal(n.state, 'paused'); assert.equal(count(n, 'play'), 1);
}));
for (const elapsed of [899999, 900000, 900001]) {
  test('foreground playback uses the first background time at ' + elapsed, () => page(async ({ a, n, advance }) => {
    AppLock.enabled = true;
    a.onBackground(); await h.settle();
    advance(600000);
    a.onBackground();
    advance(elapsed - 600000);
    a.onForeground(); await h.settle();
    assert.equal(AppLock.locked, elapsed >= 900000);
    assert.equal(n.state, elapsed < 900000 ? 'playing' : 'paused');
    assert.equal(count(n, 'play'), elapsed < 900000 ? 2 : 1);
  }));
}
test('an expired return is not retried on a later unlocked visit', () => page(async ({ a, n, advance }) => {
  AppLock.enabled = true;
  a.onBackground(); await h.settle();
  advance(16 * 60 * 1000);
  a.onForeground(); await h.settle();
  assert.equal(AppLock.locked, true);
  AppLock.locked = false;
  a.onBackground(); await h.settle(); a.onForeground(); await h.settle();
  assert.equal(n.state, 'paused'); assert.equal(count(n, 'play'), 1);
}));
test('a late pause failure on replaced media cannot stop the new route', () =>
  page(async ({ a, n, c, s }) => {
    const gate = h.deferred();
    n.pause = async () => { await gate.promise; throw new Error('old player gone'); };
    a.onBackground();
    await c.open(h.route(h.episode('new', 1, 2)), 'second', 0, true);
    await h.settle();
    a.onForeground(); gate.resolve(); await h.settle();
    assert.equal(s.isClosed, false);
    assert.equal(h.nativePlayers.at(-1).state, 'prepared');
    assert.equal(count(h.nativePlayers.at(-1), 'play'), 0);
  }));
test('foreground does not repeat a pending explicit native play after pause', () =>
  page(async ({ a, n, s }) => {
    await s.pause();
    const gate = h.deferred();
    n.playWait = gate.promise;
    const play = s.play(); await h.settle();
    assert.equal(count(n, 'play'), 2);
    a.onBackground(); a.onForeground(); await h.settle();
    gate.resolve(); await play; await h.settle();
    assert.equal(n.state, 'playing'); assert.equal(count(n, 'play'), 2);
  }));
test('repeated visits while waiting for automatic PiP ignore the previous wait', () =>
  page(async ({ p, a, s, n }) => {
    p.ui.autoPiP = true;
    s.refreshAutoPiP(); await h.settle();
    const window = h.systemPlatform.windows[0];
    assert.equal(window.auto, true);
    a.onBackground(); p.onPageHide(); a.onForeground(); p.onPageShow();
    p.onPageHide(); a.onBackground();
    await h.settle(); await window.autoEnter(); await h.settle();
    assert.equal(s.pipActive, true); assert.equal(n.state, 'playing');
    assert.equal(count(n, 'play'), 1); assert.equal(count(n, 'pause'), 0);
  }));
test('a pending audio interruption is not a lifecycle pause', () =>
  page(async ({ a, n }) => {
    n.change('paused');
    n.emit('audioInterrupt', { eventType: 1, forceType: 0, hintType: 2 });
    a.onBackground(); a.onForeground(); await h.settle();
    n.emit('audioInterrupt', { eventType: 2, forceType: 1, hintType: 1 });
    await h.settle();
    assert.equal(n.state, 'paused'); assert.equal(count(n, 'play'), 1);
  }));
test('play after settling a pause can be explicitly overridden while the app is hidden', () =>
  page(async ({ a, s, n, session }) => {
    a.onBackground(); await h.settle();
    await s.setBackground(true);
    await session.emit('play'); await h.settle();
    assert.equal(n.state, 'playing'); assert.equal(h.systemPlatform.taskActive, true);
    await session.emit('pause'); await h.settle();
    a.onForeground(); await h.settle();
    assert.equal(count(n, 'play'), 2); assert.equal(n.state, 'paused');
  }));
(async () => {
  for (const [name, run] of tests) {
    try { await run(); console.log('PASS ' + name); }
    catch (e) { console.error('FAIL ' + name, e); process.exitCode = 1; }
  }
  if (process.exitCode) throw new Error('Failed lifecycle cases');
  console.log(tests.length + ' foreground playback checks passed. Platform events are fixtures.');
})().catch(e => { console.error(e); process.exitCode = 1; });
