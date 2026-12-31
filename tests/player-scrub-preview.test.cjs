// The fixed Android phone listener follows the time bar, independently of BIF frame cadence.
// Exercise the production SDK page callbacks, with actual geometry checked separately on device.
const assert = require('node:assert/strict');
const { render, flat } = require('./brand-forms.test.cjs');
const tests = [], test = (name, run) => tests.push([name, run]);
function player(options = {}) {
  const seeks = [];
  const f = render('Player', {
    route: { item: { Id: 'clip', Name: 'Clip', Type: 'Movie' }, sources: [], mediaSourceId: 'v1' },
    alive: true, visible: true, state: 'paused', controlsVisible: true, immersive: true,
    viewportWidth: 360, viewportHeight: 640, duration: 120000, playbackPosition: 14000,
    controller: { seek: value => seeks.push(value) }, ...options
  });
  f.seeks = seeks;
  f.nodes = flat(f.roots);
  f.bar = f.nodes.find(n => n.type === 'Slider' && n.attrs.accessibilityText?.[0] === 'app.string.player_seek');
  f.change = f.bar.attrs.onChange[0];
  f.texts = f.nodes.filter(n => n.type === 'Text').map(n => n.args[0]);
  return f;
}
function preview(options) {
  const f = player({ thumbnail: {}, thumbnailTime: 30000, sliderPreview: 45000, ...options });
  const box = f.nodes.find(n => n.attrs.id?.[0] === 'playerScrubFrame');
  assert.ok(box);
  const image = flat(box.children).find(n => n.type === 'Image');
  assert.equal(box.attrs.hitTestBehavior[0], 1);
  assert.equal(image.args[0], f.view.thumbnail);
  return { ...f, x: box.attrs.position[0].x, y: box.attrs.position[0].y,
    width: image.attrs.width[0], height: image.attrs.height[0] };
}
test('the first and last frames clear physical cutouts without shifting the measured bar center', () => {
  const args = { viewportWidth: 810, viewportHeight: 366, pageLeft: 20, pageTop: 10,
    cutout: { left: 35, right: 29, top: 0, bottom: 0 }, seekBar: { x: 117, y: 238, width: 650, height: 40 } };
  const first = preview({ ...args, sliderPreview: 0 });
  const last = preview({ ...args, sliderPreview: 120000 });
  const center = preview({ ...args, sliderPreview: 60000 });
  assert.equal(first.x, 43);
  assert.equal(last.x + last.width, 773);
  assert.equal(center.x + center.width / 2, 422);
  assert.equal(center.y, 98);
  assert.equal(first.width, 160);
  assert.equal(preview({ ...args, immersive: false, sliderPreview: 0 }).x, 17);
});
test('the fallback preview stays inside the usable area before a slider measurement', () => {
  const f = preview({ viewportWidth: 320, viewportHeight: 300, sliderPreview: 60000,
    cutout: { left: 40, right: 10, top: 10, bottom: 30 } });
  assert.equal(f.x + f.width / 2, 175);
  assert.equal(f.y + f.height + 32, 262);
});
test('top and bottom cutouts determine which side of a short track can fit the full clock', () => {
  const args = { viewportWidth: 350, viewportHeight: 218,
    seekBar: { x: 12, y: 95, width: 270, height: 28 } };
  const below = preview({ ...args, cutout: { left: 0, top: 30, right: 0, bottom: 10 } });
  const above = preview({ ...args, cutout: { left: 0, top: 10, right: 0, bottom: 30 } });
  assert.equal(below.y, 131);
  assert.equal(below.y + below.height + 32, 200);
  assert.equal(above.y, 18);
  assert.equal(above.y + above.height + 32, 87);
  assert.equal(above.width / above.height, 16 / 9);
});
test('a surface swipe fits the cached frame and clock inside the short safe surface', () => {
  const f = player({ seekPreview: 53000, gestureHint: '+00:00:39 [00:00:53]', thumbnailTime: 30000, thumbnail: {}, surfaceHeight: 180,
    surfaceWidth: 300, cutout: { left: 35, top: 12, right: 0, bottom: 14 } });
  const image = f.nodes.find(n => n.type === 'Image' && n.args[0] === f.view.thumbnail);
  assert.ok(image.attrs.height[0] > 0 && image.attrs.height[0] + 32 + 64 <= 154);
  assert.equal(image.attrs.width[0] * 9, image.attrs.height[0] * 16);
  const frame = f.nodes.find(n => n.type === 'Column' && n.attrs.hitTestBehavior?.[0] === 1 && flat(n.children).includes(image));
  const padding = frame.attrs.padding[0];
  const target = flat(frame.children).find(n => n.args[0] === '+00:00:39 [00:00:53]');
  assert.deepEqual({ ...padding }, { left: 35, right: 0, top: padding.top, bottom: 14 });
  assert.ok(padding.top >= 12);
  assert.ok(padding.top + image.attrs.height[0] + 28 + 2 * frame.args[0].space + target.attrs.height[0] <= 166);
  assert.ok(f.texts.includes('00:30'));
});
test('a drag with no plugin reports its target, not stale playback time', () => {
  const f = player({ sliderPreview: 46500, trickplayEnabled: false });
  assert.ok(f.texts.includes('00:47'));
  assert.ok(!f.texts.includes('00:14'));
  assert.ok(!f.nodes.some(n => n.attrs.id?.[0] === 'playerScrubFrame'));
  assert.equal(f.view.playbackPosition, 14000);
  assert.deepEqual(f.seeks, []);
});
test('the target, BIF clock and total duration describe different times', () => {
  const f = preview({});
  for (const clock of ['00:45', '00:30', '02:00']) assert.ok(f.texts.includes(clock));
  assert.equal(f.bar.args[0].value, 45000);
});
test('the measured physical bar is relative to the player, including a nonzero window origin', () => {
  const f = player();
  const area = (x, y, width, height) => ({ globalPosition: { x, y }, width, height });
  f.roots[0].attrs.onAreaChange[0]({}, area(42, 35, 760, 300));
  f.bar.attrs.onAreaChange[0]({}, area(532, 195, 200, 36));
  f.change(30000, 0);
  assert.equal(f.view.scrubBounds().x, 460);
  assert.equal(f.view.scrubBounds().y, 30);
  f.change(90000, 1);
  assert.equal(f.view.scrubBounds().x, 560);
  assert.deepEqual(f.seeks, []);
  f.change(90000, 2);
  assert.deepEqual(f.seeks, [90000]);
  assert.equal(f.view.sliderPreview, -1);
});
for (const [time, left] of [[0, 8], [30000, 30], [60000, 100], [90000, 170], [120000, 192]]) {
  test('thumbnail remains on screen along the LTR timeline at ' + time, () => {
    const f = preview({ sliderPreview: time, seekBar: { x: 40, y: 510, width: 280, height: 40 } });
    assert.equal(f.x, left);
    assert.equal(f.y, 380);
    assert.equal(f.width, 160);
    assert.equal(f.height, 90);
    assert.deepEqual(f.bar.attrs.direction, [0]);
  });
}
test('near the top of the side panel the image sits below the track', () => {
  const f = preview({ viewportWidth: 780, viewportHeight: 320, sliderPreview: 60000, immersive: false,
    seekBar: { x: 490, y: 70, width: 240, height: 36 } });
  assert.equal(f.x, 530);
  assert.equal(f.y, 114);
  assert.ok(f.y + f.height + 32 <= 312);
});
test('a short window scales down the image without covering the thumb', () => {
  const f = preview({ viewportWidth: 300, viewportHeight: 190,
    seekBar: { x: 30, y: 98, width: 240, height: 30 } });
  assert.ok(f.y >= 8 && f.y + f.height + 32 <= 90);
  assert.ok(f.height > 0 && f.height < 90);
  assert.equal(f.width / f.height, 16 / 9);
});
test('invalid measurements do not propagate into ArkUI offsets', () => {
  const f = preview({ seekBar: { x: Infinity, y: NaN, width: -1, height: 0 } });
  assert.ok(f.x >= 8 && f.x + f.width <= 352 && f.y >= 8 && f.y + f.height < 640);
});
test('surface panning keeps the centered video overlay and elapsed time', () => {
  const f = player({ seekPreview: 53000, gestureHint: '+00:00:39 [00:00:53]', thumbnailTime: 30000, thumbnail: {} });
  assert.ok(f.texts.includes('00:14') && f.texts.includes('00:30'));
  assert.ok(!f.nodes.some(n => n.attrs.id?.[0] === 'playerScrubFrame'));
  assert.equal(f.nodes.filter(n => n.type === 'Image' && n.args[0] === f.view.thumbnail).length, 1);
});
test('touch cancellation removes the frame, rejects a late end and allows the next drag', () => {
  const f = player();
  f.change(10000, 0);
  f.change(22000, 1);
  f.bar.attrs.onTouch[0]({ type: 3 });
  assert.equal(f.view.sliderPreview, -1);
  f.change(22000, 2);
  assert.deepEqual(f.seeks, []);
  f.change(35000, 0);
  f.change(35555, 2);
  assert.deepEqual(f.seeks, [35555]);
});
for (const kind of ['source', 'episode', 'page', 'picker', 'account']) {
  test('old slider events cannot seek after ' + kind + ' changes', () => {
    const f = player();
    f.change(1000, 0);
    if (kind === 'source') f.view.route.mediaSourceId = 'v2';
    if (kind === 'episode') f.view.route.item.Id = 'new';
    if (kind === 'page') f.view.invalidateMenus();
    if (kind === 'picker') f.view.picker = { kind: 'speed' };
    if (kind === 'account') f.AppService.client = { session: { userId: 'new' } };
    f.change(85000, 2);
    f.change(11000, 3);
    assert.deepEqual(f.seeks, []);
  });
}
for (const reason of ['source', 'episode', 'page', 'options']) {
  test('discarded slider touches cannot cancel or revive a fresh drag after ' + reason, () => {
    const f = player(), touch = f.bar.attrs.onTouch[0];
    if (reason === 'source') f.view.route.mediaSourceId = 'v2';
    if (reason === 'episode') f.view.route.item.Id = 'other';
    if (reason === 'page') f.view.invalidateMenus();
    if (reason === 'options') f.view.options = true;
    const change = f.view.sliderAction(f.view.menuRevision, f.view.options);
    change(40000, 0); touch({ type: 3 });
    assert.equal(f.view.sliderPreview, 40000);
    f.view.cancelGesture(); touch({ type: 0 }); change(60000, 2);
    assert.deepEqual(f.seeks, []);
    change(32123, 3); assert.deepEqual(f.seeks, [32123]);
  });
}
test('duplicate release and late motion do not commit a completed drag twice', () => {
  const f = player();
  f.change(10000, 0); f.change(9999, 2); f.change(9998, 1); f.change(9997, 2);
  assert.deepEqual(f.seeks, [9999]); assert.equal(f.view.sliderPreview, -1);
  f.bar.attrs.onTouch[0]({ type: 0 }); f.change(45000, 1); f.change(45000, 2);
  assert.deepEqual(f.seeks, [9999, 45000]);
});
test('touch bubbles do not rearm the immersive timeout during dragging', () => {
  const f = player({ state: 'playing' });
  try {
    f.change(11000, 0);
    f.nodes.find(n => n.type === 'Scroll' && n.attrs.onTouch).attrs.onTouch[0]();
    assert.equal(f.view.hideTimer, -1);
    f.view.singleTap();
    assert.equal(f.view.controlsVisible, true);
    f.change(23000, 2);
    assert.ok(f.view.hideTimer >= 0);
  } finally { f.view.clearHide(); }
});
(async () => {
  for (const [name, run] of tests) { await run(); console.log('PASS ' + name); }
  console.log(tests.length + ' player scrub preview regressions passed.');
})().catch(error => { console.error(error); process.exitCode = 1; });
