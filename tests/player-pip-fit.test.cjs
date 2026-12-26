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
(async () => {
  for (const [name, run] of tests) {
    h.reset();
    await run();
    console.log('PASS ' + name);
  }
  console.log(tests.length + ' PiP video fit tests passed. SDK layout and fixture windows only.');
})().catch(error => { console.error(error); process.exitCode = 1; });
