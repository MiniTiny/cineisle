// SDK-built player controls, plus the real player lifecycle with a fixture PiPWindow.
const assert = require('node:assert/strict');
const { render, flat, button } = require('./brand-forms.test.cjs');
const h = require('./player-regression.test.cjs');
const tests = [], test = (name, run) => tests.push([name, run]);

function screen(extra = {}, scale = 1) {
  const calls = [];
  const ui = render('Player', {
    route: h.route(), state: 'paused', alive: true, visible: true, locked: false,
    systemReady: true, pipSupported: true, immersive: true, controlsVisible: true,
    duration: 90000, dimOpacity: 0.43, system: {
      async startPiP() { calls.push('start'); }, async stopPiP() { calls.push('stop'); }, sync() {}
    }, ...extra
  }, scale);
  let nodes = flat(ui.roots);
  const find = id => nodes.find(n => n.attrs.id?.[0] === id);
  const quick = kind => find('playerQuick-' + kind);
  const action = kind => {
    const b = quick(kind);
    assert.ok(b, 'missing direct ' + kind);
    return b.attrs.onClick[0];
  };
  const draw = () => {
    const before = new Set(flat(ui.roots));
    ui.view.initialRender();
    nodes = flat(ui.roots).filter(n => !before.has(n));
  };
  return { ui, p: ui.view, calls, quick, action, draw, nodes: () => nodes };
}
for (const [width, height, scale, immersive] of [[320, 640, 2, false], [360, 800, 1, true],
  [480, 320, 1, false], [760, 280, 2, true]]) {
  test('one video and five direct actions at ' + width + 'vp, scale ' + scale, () => {
    const f = screen({ viewportWidth: width, viewportHeight: height, immersive }, scale);
    for (const kind of ['night', 'pip', 'speed', 'audio', 'subtitle']) {
      const b = f.quick(kind);
      assert.ok(b, 'missing direct ' + kind);
      assert.equal(b.attrs.enabled[0], true);
      assert.equal(b.attrs.width[0], 44); assert.equal(b.attrs.height[0], 44);
    }
    assert.equal(f.quick('night').attrs.accessibilityText[0], 'app.string.player_night_mode');
    assert.equal(f.quick('pip').attrs.accessibilityText[0], 'app.string.pip_enter');
    assert.equal(f.nodes().filter(n => n.type === 'XComponent').length, 1);
    assert.equal(f.p.options, false);
  });
}

test('the mask uses the exact existing intensity without changing brightness, audio or preferences', () => {
  const f = screen({ windowBrightness: 0.26, volume: 0.51, state: 'playing' });
  const before = f.quick('night').attrs.backgroundColor[0];
  f.p.ui.gestures = false;
  f.action('night')(); f.draw();
  assert.equal(f.p.night, true); assert.equal(f.p.picker, undefined);
  assert.notEqual(f.quick('night').attrs.backgroundColor[0], before);
  assert.equal(f.quick('night').attrs.accessibilityText[0], 'app.string.player_selected_choice');
  const mask = () => f.nodes().find(n => n.type === 'Column' && n.attrs.opacity?.[0] === 0.43);
  assert.ok(mask()); assert.equal(mask().attrs.hitTestBehavior[0], 1);
  f.action('night')(); f.draw();
  assert.equal(mask(), undefined); assert.equal(f.p.night, false);
  assert.deepEqual([f.p.dimOpacity, f.p.windowBrightness, f.p.volume], [0.43, 0.26, 0.51]);
  assert.equal(f.ui.events.some(e => e[0] === 'save'), false);
  assert.deepEqual(f.calls, []); f.p.clearHide();
});
test('the original settings switch follows the quick action and can turn the mask off', () => {
  const f = screen();
  f.action('night')();
  button(f.ui, 'playback_options').attrs.onClick[0](); f.draw();
  const toggle = f.nodes().find(n => n.type === 'Toggle' && n.attrs.accessibilityText?.[0] === 'app.string.player_night_mode');
  assert.equal(toggle.args[0].isOn, true); assert.equal(f.quick('night'), undefined);
  toggle.attrs.onChange[0](false); assert.equal(f.p.night, false);
});
test('unsupported PiP is omitted without removing dimming or the settings explanation', () => {
  const f = screen({ pipSupported: false });
  assert.equal(f.quick('pip'), undefined); assert.ok(f.quick('night'));
  button(f.ui, 'playback_options').attrs.onClick[0](); f.draw();
  assert.ok(f.nodes().some(n => n.type === 'Text' && n.args[0] === 'app.string.pip_unavailable'));
});
test('PiP waits for the session and a loaded video, dimming also works at the end', () => {
  for (const extra of [{ systemReady: false }, { state: 'completed' }]) {
    const f = screen(extra);
    assert.equal(f.quick('pip').attrs.enabled[0], false);
    f.action('pip')(); f.action('night')();
    assert.deepEqual(f.calls, []); assert.equal(f.p.night, true);
  }
});
test('hidden controls and locked, loading, error, settings and PiP views have no shortcuts', () => {
  for (const extra of [{ locked: true }, { controlsLocked: true }, { controlsVisible: false },
    { state: 'loading' }, { state: 'error' }, { options: true }, { pipActive: true, immersive: false }]) {
    const f = screen(extra);
    for (const kind of ['night', 'pip']) assert.equal(f.quick(kind), undefined);
  }
});
test('stale clicks have no effect across owner, file, source, account, lock and menu changes', () => {
  const f = screen(), p = f.p;
  const dim = f.action('night'), pip = f.action('pip');
  for (const [obj, key, next] of [
    [p, 'alive', false], [p, 'visible', false], [p, 'busy', true], [p, 'settingsBusy', true],
    [p, 'ownerClient', {}], [p, 'locked', true], [p, 'controlsLocked', true], [p, 'controlsVisible', false],
    [p, 'route', h.route()], [p.route, 'filePath', '/next'], [p.route, 'mediaSourceId', 'new'],
    [p.route.item, 'Id', 'next'], [p.route, 'playSessionId', 'replacement'], [p, 'pipActive', true],
    [p.system, 'isClosed', true], [p, 'state', 'error']
  ]) {
    const original = obj[key]; obj[key] = next;
    dim(); pip(); obj[key] = original;
    assert.equal(p.night, false, key); assert.deepEqual(f.calls, [], key);
  }
  f.action('speed')();
  dim(); pip(); assert.equal(p.night, false); assert.deepEqual(f.calls, []);
  p.onBackPress(); dim(); pip();
  assert.equal(p.night, false); assert.deepEqual(f.calls, []);
});
test('only one PiP request while pending, even when switching to full settings', async () => {
  const gate = h.deferred();
  let starts = 0;
  const f = screen({ system: { startPiP() { starts++; return gate.promise; }, sync() {} } });
  const start = f.action('pip');
  start(); start(); f.draw();
  assert.equal(starts, 1); assert.equal(f.quick('pip').attrs.enabled[0], false);
  assert.equal(f.p.pipActive, false);
  button(f.ui, 'playback_options').attrs.onClick[0](); f.draw();
  const expanded = f.nodes().find(n => n.type === 'Button' && n.attrs.accessibilityText?.[0] === 'app.string.pip_enter');
  assert.equal(expanded.attrs.enabled[0], false); expanded.attrs.onClick[0]();
  assert.equal(starts, 1);
  gate.resolve(); await h.settle(); f.draw();
  const retry = f.nodes().find(n => n.type === 'Button' && n.attrs.accessibilityText?.[0] === 'app.string.pip_enter');
  assert.equal(retry.attrs.enabled[0], true); retry.attrs.onClick[0](); assert.equal(starts, 2);
});

for (const failure of [false, true]) test('real controller, delayed native PiP ' + (failure ? 'failure and retry' : 'activation and return'), async () => {
  const route = h.route(), sdk = h.systemPlatform, gate = h.deferred();
  h.setRoute(route);
  h.AppService.client.report = async () => {};
  const p = new h.Player(); p.aboutToAppear();
  const system = p.system;
  try {
    await system.initialize(); p.surfaceId = 'video';
    await p.controller.open(route, p.surfaceId); await h.settle();
    p.controlsVisible = true;
    const hit = kind => p.quickClick(kind, p.menuRevision)();
    hit('night'); assert.equal(p.night, true);
    sdk.context.moveAbilityToBackground = async () => {};
    sdk.failPiP = failure; sdk.startPiPWait = gate.promise;
    hit('pip'); hit('pip'); await h.settle();
    assert.equal(sdk.windows.length, 1); assert.equal(p.pipActive, false);
    assert.equal(p.quickAvailable('pip'), false);
    gate.resolve(); await h.settle();
    if (failure) {
      assert.equal(p.message, 'pip_failed'); assert.equal(p.pipActive, false);
      assert.equal(p.quickAvailable('pip'), true); assert.equal(p.night, true);
      sdk.failPiP = false; hit('pip'); await h.settle();
    }
    assert.equal(p.pipActive, true); assert.equal(p.quickAvailable('night'), false);
    assert.equal(sdk.windows.at(-1).config.componentController, p.surface);
    await sdk.windows.at(-1).emit('stateChange', 5);
    await system.stopPiP(); await h.settle();
    assert.equal(p.pipActive, false); assert.equal(p.night, true);
    assert.equal(h.nativePlayers.length, 1);
  } finally {
    delete sdk.context.moveAbilityToBackground;
    gate.resolve(); p.aboutToDisappear(); await system.dispose(); await h.settle();
  }
});

for (const immersive of [true, false]) {
  test('title arrow leaves playback once without changing layout, immersive=' + immersive, () => {
    const f = screen({ immersive });
    const back = button(f.ui, 'back').attrs.onClick[0];
    back();
    assert.equal(f.p.immersive, immersive);
    assert.deepEqual(f.ui.events.filter(e => e[0] === 'back'), [['back']]);
    back();
    assert.equal(f.p.onBackPress(), true);
    assert.deepEqual(f.ui.events.filter(e => e[0] === 'back'), [['back']]);
  });
}
test('the full-screen action and system Back only leave full-screen', () => {
  const f = screen();
  const staleBack = button(f.ui, 'back').attrs.onClick[0];
  button(f.ui, 'player_exit_fullscreen').attrs.onClick[0]();
  staleBack();
  assert.equal(f.p.immersive, false);
  assert.equal(f.p.returning, false);
  assert.deepEqual(f.ui.events.filter(e => e[0] === 'back'), []);
  const g = screen();
  assert.equal(g.p.onBackPress(), true);
  assert.equal(g.p.immersive, false);
  assert.equal(g.p.returning, false);
});
test('stale title arrow cannot dismiss the next video or bypass a modal or a lock', () => {
  const f = screen();
  const p = f.p;
  const back = button(f.ui, 'back').attrs.onClick[0];
  for (const [target, key, value] of [
    [p, 'locked', true], [p, 'controlsLocked', true], [p, 'controlsVisible', false],
    [p, 'visible', false], [p, 'alive', false], [p, 'ownerClient', {}], [p, 'pipActive', true],
    [p, 'route', h.route()], [p.route, 'playSessionId', 'changed'], [p.route.item, 'Id', 'next']
  ]) {
    const old = target[key];
    target[key] = value; back(); target[key] = old;
    assert.equal(p.returning, false, key);
    assert.equal(p.immersive, true, key);
  }
  f.action('speed')();
  back();
  assert.equal(p.picker.kind, 'speed');
  assert.equal(p.onBackPress(), true);
  back();
  assert.equal(p.returning, false);
  assert.deepEqual(f.ui.events.filter(e => e[0] === 'back'), []);
});
for (const extra of [{ state: 'error' }, { busy: true }, { options: true }]) {
  test('arrow remains available during ' + Object.keys(extra)[0], () => {
    const f = screen(extra);
    button(f.ui, 'back').attrs.onClick[0]();
    assert.deepEqual(f.ui.events.filter(e => e[0] === 'back'), [['back']]);
  });
}

async function manualWindow(run) {
  const route = h.route(), sdk = h.systemPlatform, moves = [];
  h.setRoute(route);
  h.AppService.client.report = async () => {};
  const p = new h.Player(); p.aboutToAppear();
  const system = p.system, gate = h.deferred();
  sdk.context.moveAbilityToBackground = async () => { moves.push(p.pipActive); };
  try {
    await system.initialize(); p.surfaceId = 'video';
    await p.controller.open(route, p.surfaceId); await h.settle();
    p.controlsVisible = true;
    const hit = () => p.quickClick('pip', p.menuRevision)();
    await run({ p, sdk, system, moves, hit, gate });
  } finally {
    gate.resolve(); p.aboutToDisappear(); await system.dispose(); await h.settle();
    delete sdk.context.moveAbilityToBackground;
  }
}

for (const paused of [false, true]) test('manual PiP moves the parent once after activation, paused=' + paused, () =>
  manualWindow(async ({ p, sdk, system, moves, hit, gate }) => {
    if (paused) await system.pause();
    sdk.startPiPWait = gate.promise;
    hit(); hit(); await h.settle();
    assert.equal(sdk.windows.length, 1);
    assert.deepEqual(moves, []);
    gate.resolve(); await h.settle();
    assert.deepEqual(moves, [true]);
    const win = sdk.windows[0];
    await win.emit('stateChange', 2);
    await system.background(true); p.onPageHide(); await h.settle();
    assert.equal(p.pipActive, true);
    assert.equal(p.state, paused ? 'paused' : 'playing');
    await win.emit('stateChange', 5);
    await win.stopPiP(); p.onPageShow(); system.foreground(true); await h.settle();
    assert.deepEqual(moves, [true]);
    assert.equal(p.pipActive, false);
    assert.equal(p.state, paused ? 'paused' : 'playing');
  }));

for (const action of ['close', 'hidden', 'return', 'source', 'lock', 'back', 'failed', 'dispose']) {
  test('delayed manual PiP cannot send another foreground visit home after ' + action, () =>
    manualWindow(async ({ p, sdk, system, moves, hit, gate }) => {
      sdk.startPiPWait = gate.promise;
      hit(); await h.settle();
      assert.equal(sdk.windows.length, 1);
      if (action === 'close') system.stopPiP();
      if (action === 'hidden' || action === 'return') await system.background(true);
      if (action === 'return') system.foreground(true);
      if (action === 'source') p.loadRevision++;
      if (action === 'lock') h.load('service/AppLock.ets').AppLock.locked = true;
      if (action === 'back') p.goBack();
      if (action === 'failed') sdk.failPiP = true;
      if (action === 'dispose') system.dispose();
      gate.resolve(); await h.settle();
      assert.deepEqual(moves, []);
      if (action !== 'hidden') assert.equal(p.pipActive, false);
    }));
}

test('move denial returns video to the player and allows a second manual attempt', () =>
  manualWindow(async ({ p, sdk, moves, hit }) => {
    sdk.context.moveAbilityToBackground = () => { throw Error('unsupported'); };
    hit(); await h.settle();
    assert.equal(p.message, 'pip_failed');
    assert.equal(sdk.windows[0].stopped, 1);
    assert.equal(p.pipActive, false);
    assert.equal(p.state, 'playing');
    sdk.context.moveAbilityToBackground = async () => { moves.push(p.pipActive); };
    hit(); await h.settle();
    assert.deepEqual(moves, [true]);
  }));

test('a delayed move error cannot close a newer window on the same controller', () =>
  manualWindow(async ({ p, sdk, moves, hit, gate }) => {
    sdk.context.moveAbilityToBackground = () => { moves.push(p.pipActive); return gate.promise.then(() => { throw Error('late'); }); };
    hit(); await h.settle();
    const win = sdk.windows[0];
    await win.stopPiP(); await h.settle();
    sdk.context.moveAbilityToBackground = async () => { moves.push(p.pipActive); };
    hit(); await h.settle();
    assert.deepEqual(moves, [true, true]);
    gate.resolve(); await h.settle();
    assert.equal(win.stopped, 1);
    assert.equal(p.pipActive, true);
    assert.notEqual(p.message, 'pip_failed');
  }));

test('Home with automatic entry never moves the ability a second time', () =>
  manualWindow(async ({ p, sdk, system, moves }) => {
    p.ui.autoPiP = true; system.refreshAutoPiP(); await h.settle();
    const win = sdk.windows[0]; assert.equal(win.auto, true);
    await win.autoEnter(); await system.background(true); await h.settle();
    assert.equal(p.pipActive, true);
    assert.deepEqual(moves, []);
  }));


async function dismissWindow(run) {
  const router = h.platform.get('@ohos.router');
  const previous = router.back, original = router.getState;
  const calls = [];
  router.back = () => calls.push('back');
  router.getState = () => ({ index: 2, name: 'Player' });
  try {
    await manualWindow(async context => {
      const { p, sdk, system, hit } = context;
      hit(); await h.settle();
      assert.equal(p.pipActive, true);
      await system.background(true); p.onPageHide(); await h.settle();
      await run({ ...context, router, calls, win: sdk.windows[0] });
    });
  } finally {
    router.back = previous;
    if (original) router.getState = original;
    else delete router.getState;
  }
}

for (const reason of ['panelActionDelete', 'dragDelete', '0']) {
  test('confirmed user dismissal releases the session before the next foreground visit, ' + reason, () =>
    dismissWindow(async ({ p, system, sdk, win, calls }) => {
      if (reason === 'dragDelete') await system.pause();
      if (reason === 'panelActionDelete') await system.setBackground(true);
      await win.emit('stateChange', 3, reason);
      await h.settle();
      assert.deepEqual(calls, []);
      assert.equal(system.isClosed, false);
      await win.emit('stateChange', 4, reason);
      await win.emit('stateChange', 4, reason);
      await h.settle();
      assert.deepEqual(calls, ['back']);
      assert.equal(system.isClosed, true);
      assert.equal(sdk.sessions[0].destroyed, 1);
      assert.equal(sdk.taskActive, false);
      assert.equal(win.stopped, 0);
      assert.equal(p.returning, true);
    }));
}

for (const cause of ['restore', 'relaunch', 'program', 'other', 'error', 'missing', 'legacyWithoutStart',
  'newPage', 'anotherAccount', 'lock', 'foreground', 'reHide', 'mismatch', 'dispose', 'queuedStop']) {
  test('PiP stop cannot dismiss another page or consume non-user events after ' + cause, () =>
    dismissWindow(async ({ p, sdk, system, win, calls, router }) => {
      const reason = { program: 'requestDelete', other: 'other', missing: undefined, legacyWithoutStart: '0',
        restore: 'panelActionRestore', queuedStop: '0' };
      const value = Object.hasOwn(reason, cause) ? reason[cause] : 'panelActionDelete';
      if (cause !== 'legacyWithoutStart') await win.emit('stateChange', 3, value);
      if (cause === 'restore') await win.emit('stateChange', 5, value);
      if (cause === 'relaunch') system.requestPlayerReturn();
      if (cause === 'newPage') router.getState = () => ({ index: 3, name: 'Detail' });
      if (cause === 'anotherAccount') h.AppService.client = {};
      if (cause === 'lock') h.load('service/AppLock.ets').AppLock.locked = true;
      if (cause === 'foreground') system.foreground(true);
      if (cause === 'reHide') { system.foreground(true); await system.background(true); }
      if (cause === 'dispose') system.dispose();
      if (cause === 'queuedStop') system.stopPiP();
      await win.emit('stateChange', cause === 'error' ? 6 : 4, cause === 'mismatch' ? 'other' : value);
      await h.settle();
      assert.deepEqual(calls, []);
      if (cause !== 'dispose') assert.equal(system.isClosed, false);
    }));
}

test('synchronous legacy STOPPED from an explicit stop is never a user dismissal', () =>
  dismissWindow(async ({ system, win, calls }) => {
    win.stopPiP = async () => {
      await win.emit('stateChange', 3, '0');
      await win.emit('stateChange', 4, '0');
    };
    await system.stopPiP(); await h.settle();
    assert.deepEqual(calls, []);
    assert.equal(system.isClosed, false);
  }));


let done = 0;
process.on('beforeExit', () => { if (done !== tests.length) process.exitCode = 1; });
(async () => {
  for (const [name, run] of tests) { h.reset(); await run(); await h.settle(); done++; console.log('PASS ' + name); }
  console.log(done + ' player display shortcut tests passed. SDK callbacks and fixture window only.');
})().catch(error => { console.error(error); process.exitCode = 1; });
