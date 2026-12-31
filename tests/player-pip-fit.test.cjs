// Real SDK component layout and player lifecycle with a fixture PiPWindow, not native pixels.
const assert = require('node:assert/strict');
const h = require('./player-regression.test.cjs');
const { render, flat } = require('./brand-forms.test.cjs');
const sdk = h.systemPlatform;
const tests = [], test = (name, run) => tests.push([name, run]);
function near(actual, expected) {
  assert.ok(Math.abs(actual - expected) < 1e-6, actual + ' != ' + expected);
}
function scene(width, height, videoWidth, videoHeight, zoomed) {
  const frame = { bitmap: {}, canvasWidth: videoWidth, canvasHeight: videoHeight,
    width: videoWidth / 2, height: videoHeight / 8, left: videoWidth / 4, top: videoHeight * 3 / 4 };
  const ui = render('Player', {
    route: h.route(), state: 'playing', frameReady: true, alive: true, visible: true, locked: false,
    zoomed, night: true, dimOpacity: 0.28, surfaceWidth: width, surfaceHeight: height,
    videoAspect: videoWidth / videoHeight, styledFrame: frame
  });
  const p = ui.view;
  function check(active, crop) {
    const start = flat(ui.roots).length;
    p.initialRender();
    const nodes = flat(ui.roots).slice(start);
    const surfaces = nodes.filter(n => n.type === 'XComponent');
    assert.equal(surfaces.length, 1);
    const scale = (crop ? Math.max : Math.min)(p.surfaceWidth / videoWidth, p.surfaceHeight / videoHeight);
    const w = videoWidth * scale, height = videoHeight * scale;
    near(surfaces[0].attrs.width[0], w);
    near(surfaces[0].attrs.height[0], height);
    assert.equal(nodes.some(n => n.attrs.opacity?.[0] === 0.28), !active);
    const image = nodes.find(n => n.attrs.id?.[0] === 'playbackAssSubtitle');
    if (active) {
      assert.equal(image, undefined);
      assert.ok(w <= p.surfaceWidth + 1e-6 && height <= p.surfaceHeight + 1e-6);
    } else {
      near(image.attrs.width[0], w / 2);
      near(image.attrs.height[0], height / 8);
      near(image.attrs.position[0].x, (p.surfaceWidth - w) / 2 + w / 4);
      near(image.attrs.position[0].y, (p.surfaceHeight - height) / 2 + height * 3 / 4);
    }
  }
  return { p, frame, check };
}
for (const [width, height, vw, vh] of [[360, 300, 1920, 1080], [720, 320, 1080, 1920], [480, 270, 1280, 720]]) {
  for (const zoomed of [true, false]) {
    test('fit, rotate and return at ' + width + 'x' + height + ', crop=' + zoomed, () => {
      const { p, check } = scene(width, height, vw, vh, zoomed);
      check(false, zoomed);
      p.pipActive = true;
      check(true, false);
      p.pinch(zoomed ? 0.5 : 2);
      p.surfaceWidth = height;
      p.surfaceHeight = width;
      check(true, false);
      p.pipActive = false;
      assert.equal(p.zoomed, zoomed);
      check(false, zoomed);
    });
  }
}
test('a pinch before PiP is retained until a new pinch after return', () => {
  const { p, check } = scene(360, 300, 1920, 1080, false);
  p.pinch(1.4);
  assert.equal(p.zoomed, true);
  check(false, true);
  p.pipActive = true;
  check(true, false);
  p.pipActive = false;
  check(false, true);
  p.pinch(0.6);
  assert.equal(p.zoomed, false);
  check(false, false);
});
for (const mode of ['manual', 'automatic', 'rejected', 'error']) {
  test('playback window transition ' + mode, async () => {
    const route = h.route();
    h.setRoute(route);
    h.AppService.client.report = async () => {};
    const page = new h.Player();
    page.aboutToAppear();
    const system = page.system;
    const gate = h.deferred();
    try {
      await system.initialize();
      page.surfaceId = 'video';
      await page.controller.open(route, page.surfaceId);
      await h.settle();
      page.pinch(1.4);
      assert.equal(page.zoomed, true);
      const { p, frame, check } = scene(360, 300, 1920, 1080, page.zoomed);
      const verify = active => {
        assert.equal(page.pipActive, active);
        assert.equal(page.zoomed, true);
        p.pipActive = page.pipActive;
        p.zoomed = page.zoomed;
        check(active, !active);
      };
      verify(false);
      if (mode === 'automatic') {
        page.ui.autoPiP = true;
        system.refreshAutoPiP();
        await h.settle();
        const win = sdk.windows.at(-1);
        assert.equal(win.auto, true);
        verify(false);
        await win.autoEnter();
      } else {
        sdk.failPiP = mode === 'rejected';
        sdk.startPiPWait = gate.promise;
        const entering = system.startPiP();
        await h.settle();
        assert.equal(sdk.windows.length, 1);
        verify(false);
        gate.resolve();
        await entering;
      }
      if (mode === 'rejected') {
        assert.equal(page.message, 'pip_failed');
        verify(false);
        return;
      }
      verify(true);
      const win = sdk.windows.at(-1);
      assert.equal(win.config.componentController, page.surface);
      system.updateStyledSubtitle(frame);
      win.config.customUIController.aboutToResize({ width: 360, height: 300 });
      const bounds = win.captionNode.builderNode.params.bounds;
      near(bounds.width, 180);
      near(bounds.height, 202.5 / 8);
      near(bounds.left, 90);
      near(bounds.top, (300 - 202.5) / 2 + 202.5 * 3 / 4);
      if (mode === 'error') {
        await win.emit('stateChange', 6); // ERROR
        assert.equal(page.message, 'pip_failed');
      } else {
        await win.emit('stateChange', 5); // ABOUT_TO_RESTORE
        verify(true);
        await system.stopPiP();
      }
      verify(false);
      assert.equal(h.nativePlayers.length, 1);
    } finally {
      gate.resolve();
      page.aboutToDisappear();
      await system.dispose();
      await h.settle();
    }
  });
}
// Capture the overlay timeout while letting the actual player and PiP callbacks run.
async function withOverlay(run) {
  h.setRoute(h.route());
  h.AppService.client.report = async () => {};
  const page = new h.Player();
  const schedule = global.setTimeout;
  const clear = global.clearTimeout;
  const timers = new Map();
  let id = 0;
  global.setTimeout = (fn, ms, ...args) => {
    if (ms !== 3000) return schedule(fn, ms, ...args);
    timers.set(++id, fn);
    return id;
  };
  global.clearTimeout = timer => {
    if (!timers.delete(timer)) clear(timer);
  };
  try {
    page.aboutToAppear();
    await page.system.initialize();
    page.surfaceId = 'video';
    await page.controller.open(page.route, page.surfaceId);
    await h.settle();
    assert.equal(page.state, 'playing');
    await run(page, timers);
  } finally {
    page.aboutToDisappear();
    await page.system.dispose();
    global.setTimeout = schedule;
    global.clearTimeout = clear;
  }
}
for (const route of ['app', 'button', 'page-last']) {
  test('restored video hides controls after a fresh timeout via ' + route, () => withOverlay(async (page, timers) => {
    const system = page.system;
    page.ui.autoPiP = true;
    system.refreshAutoPiP(); await h.settle();
    const win = sdk.windows.at(-1);
    await win.autoEnter();
    page.onPageHide(); await system.background(true);
    if (route === 'app') system.requestPlayerReturn();
    else await win.emit('stateChange', 5);
    if (route !== 'page-last') page.onPageShow();
    system.foreground(true);
    if (route !== 'app') await win.emit('stateChange', 4);
    if (route === 'page-last') page.onPageShow();
    await h.settle();
    assert.equal(page.pipActive, false);
    assert.equal(page.controlsVisible, true);
    assert.equal(timers.size, 1, 'visible restored controls need one fresh timer');
    const expire = [...timers.values()][0];
    system.sync(true);
    assert.deepEqual([...timers.values()], [expire], 'metadata must not restart the timeout');
    expire();
    assert.equal(page.controlsVisible, false);
    page.singleTap();
    assert.equal(page.controlsVisible, true);
  }));
}
test('a timeout queued before manual PiP cannot dismiss the restored controls', () => withOverlay(async (page, timers) => {
  page.showControls();
  const stale = [...timers.values()][0];
  await page.system.startPiP();
  assert.equal(timers.size, 0);
  await page.system.stopPiP();
  assert.equal(timers.size, 1);
  stale();
  assert.equal(page.controlsVisible, true);
  [...timers.values()][0]();
  assert.equal(page.controlsVisible, false);
}));
for (const mode of ['hidden', 'paused', 'options', 'ordinary', 'locked']) {
  test('manual PiP return respects ' + mode, () => withOverlay(async (page, timers) => {
    if (mode === 'hidden') page.singleTap();
    if (mode === 'paused') await page.system.pause();
    if (mode === 'ordinary') page.toggleImmersive();
    await page.system.startPiP();
    assert.equal(page.pipActive, true);
    if (mode === 'options') page.options = true;
    if (mode === 'locked') page.locked = true;
    await page.system.stopPiP();
    await h.settle();
    assert.equal(page.controlsVisible, mode !== 'hidden');
    assert.equal(timers.size, 0);
    assert.equal(page.state, mode === 'paused' ? 'paused' : 'playing');
  }));
}

const native = require('./window-platform.cjs');
function brightnessCase(name, run) {
  test('PiP brightness ' + name, async () => {
    native.reset();
    native.systemBrightness = '51';
    await withOverlay(async p => {
      const main = native.main, w = p.window;
      const enter = async () => { await p.system.startPiP(); await h.settle(); assert.equal(p.pipActive, true); };
      const leave = async () => {
        const win = sdk.windows.at(-1);
        await win.emit('stateChange', 5);
        await win.emit('stateChange', 4);
        await h.settle();
        assert.equal(p.pipActive, false);
      };
      p.options = true;
      p.night = true;
      p.zoomed = true;
      await run({ p, w, main, enter, leave });
      assert.equal(p.night, true);
      assert.equal(p.zoomed, true);
    });
  });
}

for (const order of ['page last', 'ability last', 'visible']) {
  brightnessCase('drops a transient override and shows the latest system level, ' + order, async ({ p, w, main, enter, leave }) => {
    p.ui.rememberBrightness = false;
    p.ui.brightness = .65;
    await p.changeBrightness(.73);
    near(main.props.brightness, .73);
    await enter();
    assert.equal(main.props.brightness, -1);
    if (order !== 'visible') { p.onPageHide(); await w.background(); }
    native.systemBrightness = '204';
    await leave();
    if (order === 'page last') { await w.foreground(); p.onPageShow(); }
    if (order === 'ability last') { p.onPageShow(); await w.foreground(); }
    await h.settle();
    assert.equal(main.props.brightness, -1);
    near(p.windowBrightness, .8);
    assert.equal(p.ui.brightness, .65);
    assert.deepEqual(native.calls.filter(c => c[0] === 'brightness'), [['brightness', .73], ['brightness', -1]]);
  });
}
for (const saved of [0, .44, 1, -1, 1.1, NaN]) {
  brightnessCase('uses confirmed memory or follows system, saved=' + saved, async ({ p, main, enter, leave }) => {
    p.ui.rememberBrightness = true;
    p.ui.brightness = saved;
    await p.changeBrightness(.67);
    await enter();
    assert.equal(main.props.brightness, -1);
    await leave();
    const expected = saved >= 0 && saved <= 1 ? saved : -1;
    assert.equal(main.props.brightness, expected);
    near(p.windowBrightness, expected === -1 ? .2 : expected);
  });
}
brightnessCase('failed startup and ordinary Home keep a temporary override', async ({ p, w, main }) => {
  await p.changeBrightness(.7);
  sdk.failPiP = true;
  await p.system.startPiP();
  assert.equal(p.pipActive, false);
  await w.background(); await w.foreground();
  near(main.props.brightness, .7);
});
brightnessCase('a write spanning the entire transition cannot restore an unconfirmed gesture', async ({ p, main, enter, leave }) => {
  const gate = h.deferred();
  native.waits.set('brightness', gate.promise);
  const request = p.changeBrightness(.94, true);
  await h.settle();
  try { await enter(); await leave(); }
  finally { gate.resolve(); }
  await request; await h.settle();
  assert.equal(main.props.brightness, -1);
  near(p.windowBrightness, .2);
});
brightnessCase('a late read cannot update another account', async ({ p, main, enter, leave }) => {
  await p.changeBrightness(.63);
  await enter();
  const client = h.AppService.client;
  h.AppService.client = {};
  try {
    await leave();
    near(p.windowBrightness, .63);
    assert.equal(main.props.brightness, -1);
  } finally { h.AppService.client = client; }
});
brightnessCase('failed remembered write displays only the actual window level', async ({ p, main, enter, leave }) => {
  p.ui.rememberBrightness = true;
  p.ui.brightness = .81;
  await p.changeBrightness(.81);
  await enter();
  native.failures.add('brightness');
  try {
    await leave();
    assert.equal(main.props.brightness, -1);
    near(p.windowBrightness, .2);
    assert.match(p.message, /brightness_failed/);
  } finally { native.failures.clear(); }
  p.syncWindow();
  await h.settle();
  near(main.props.brightness, .81);
  near(p.windowBrightness, .81);
});

(async () => {
  for (const [name, run] of tests) {
    h.reset();
    await run();
    console.log('PASS ' + name);
  }
  console.log(tests.length + ' PiP video fit tests passed. SDK layout and fixture windows only.');
})().catch(error => { console.error(error); process.exitCode = 1; });
