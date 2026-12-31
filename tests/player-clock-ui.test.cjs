// Independent fixed Media3 binary results; real SDK compiles the product UI.
// Native geometry, decoding and system clocks require separate device evidence.
const assert = require('node:assert/strict');
const { render, flat } = require('./brand-forms.test.cjs');
const corpus = require('./fixtures/player-clock-android.json');
const tests = [], test = (name, run) => tests.push([name, run]);
function player(props = {}, scale = 1) {
  const seeks = [];
  const f = render('Player', {
    alive: true, visible: true, state: 'paused', controlsVisible: true, immersive: true,
    route: { item: { Id: 'clock', Name: 'Clock', Type: 'Movie' }, sources: [] },
    duration: 6600000, playbackPosition: 5415000,
    strings: { text: (key, ...args) => [key, ...args].join(':') },
    controller: { seek: value => seeks.push(value) }, ...props
  }, scale);
  f.seeks = seeks;
  return f;
}
const reference = player();
for (const row of corpus.cases) test(`fixed Android playback clock at ${row.millis}ms`, () => {
  assert.equal(reference.view.clock(row.millis), row.expected);
});
test('unknown or non-finite time cannot appear as NaN, Infinity or a negative position', () => {
  for (const ms of [-1, -1000, -9223372036854775807, NaN, Infinity, -Infinity, Number.MAX_VALUE]) {
    assert.equal(reference.view.clock(ms), '00:00');
  }
});
for (const [width, height, scale] of [[320, 640, 1], [360, 740, 2], [760, 280, 1], [760, 280, 2]]) {
  test(`elapsed, duration and thumbnail share hour format at ${width}/${height}/${scale}`, () => {
    const f = player({ viewportWidth: width, viewportHeight: height,
      sliderPreview: 5415500, thumbnail: {}, thumbnailTime: 3661000 }, scale);
    const texts = flat(f.roots).filter(n => n.type === 'Text').map(n => n.args[0]);
    const idle = player({ viewportWidth: width, viewportHeight: height }, scale);
    assert.ok(flat(idle.roots).some(n => n.type === 'Text' && n.args[0] === '1:30:15'));
    assert.ok(!texts.includes('1:30:15'));
    for (const label of ['1:30:16', '1:50:00', '1:01:01']) assert.ok(texts.includes(label), label);
    const slider = flat(f.roots).find(n => n.type === 'Slider');
    assert.equal(slider.args[0].value, 5415500);
    assert.equal(slider.args[0].max, 6600000);
    assert.deepEqual(f.seeks, []);
  });
}
for (const [width, height, scale] of [[320, 640, 2], [760, 280, 1]]) {
  test('swipe overlay keeps a localized release instruction at ' + width, () => {
    const hint = '+00:00:10 [01:30:25]';
    const f = player({ viewportWidth: width, viewportHeight: height, gestureHint: hint, seekPreview: 5425800 }, scale);
    const overlay = flat(f.roots).find(n => n.type === 'Text' && n.args[0] === hint);
    assert.ok(overlay);
    assert.equal(overlay.attrs.accessibilityText[0], 'gesture_seek_preview:01:30:25');
    assert.ok(overlay.attrs.hitTestBehavior);
    assert.deepEqual(f.seeks, []);
  });
}
for (const [width, height, scale] of [[809, 366, 1], [320, 190, 2], [360, 640, 2]]) {
  test('surface swipe stacks the frame clock above the target at ' + width, () => {
    const hint = '+00:00:10 [01:30:25]';
    const f = player({ surfaceWidth: width, surfaceHeight: height, gestureHint: hint,
      seekPreview: 5425800, thumbnail: {}, thumbnailTime: 5400000 }, scale);
    const nodes = flat(f.roots);
    const layer = nodes.find(n => n.attrs.id?.[0] === 'playerPanOverlay');
    assert.ok(layer && layer.type === 'Column');
    assert.equal(layer.attrs.hitTestBehavior[0], 1);
    assert.ok(nodes.indexOf(layer) > nodes.findIndex(n => n.type === 'Slider'));
    const items = flat(layer.children);
    assert.deepEqual(items.filter(n => n.type === 'Text').map(n => n.args[0]), ['1:30:00', hint]);
    const target = items.find(n => n.attrs.id?.[0] === 'playerPanTarget');
    const image = items.find(n => n.type === 'Image');
    const top = layer.attrs.padding[0].top + image.attrs.height[0] + 28 + 2 * layer.args[0].space;
    assert.ok(top + target.attrs.height[0] <= height);
    if (height >= 360) assert.equal(top + target.attrs.height[0] / 2, height / 2);
    assert.equal(target.attrs.accessibilityText[0], 'gesture_seek_preview:01:30:25');
    assert.deepEqual(f.seeks, []);
  });
}
for (const [height, target] of [[72, 5425800], [320, -1]]) {
  test('a short surface or released swipe keeps only the target at ' + height, () => {
    const hint = '+00:00:10 [01:30:25]';
    const f = player({ surfaceHeight: height, gestureHint: hint, seekPreview: target,
      thumbnail: {}, thumbnailTime: 5400000 }, 2);
    const layer = flat(f.roots).find(n => n.attrs.id?.[0] === 'playerPanOverlay');
    assert.ok(layer);
    const items = flat(layer.children);
    assert.equal(items.some(n => n.type === 'Image'), false);
    const label = items.find(n => n.type === 'Text');
    assert.equal(label.args[0], hint);
    assert.equal(layer.attrs.padding[0].top + label.attrs.height[0] / 2, height / 2);
    assert.equal(label.attrs.accessibilityText[0], target < 0 ? hint : 'gesture_seek_preview:01:30:25');
  });
}
test('surface gesture preview formats hours but commits the exact millisecond target once', () => {
  const f = player({ surfaceWidth: 360, surfaceHeight: 300, trickplayEnabled: false });
  try {
    f.view.beginSeek(150, 100); f.view.previewSeek(120);
    assert.equal(f.view.seekPreview, 5425800);
    assert.equal(f.view.gestureHint, '+00:00:10 [01:30:25]');
    assert.deepEqual(f.seeks, []);
    f.view.endSeek();
    assert.deepEqual(f.seeks, [5425800]);
  } finally { f.view.clearHide(); f.view.cancelGesture(); }
});
for (const [position, offset, preview, hint] of [
  [2500, -100, 0, '-00:00:09 [00:00:00]'],
  [6599500, 100, 6600000, '+00:00:09 [01:50:00]'],
  [3599999, -1, 3599909, '-00:00:00 [00:59:59]'],
  [3600049, 0, 3600049, '+00:00:00 [01:00:00]']
]) test('swipe hint preserves signed displacement at ' + position, () => {
  const f = player({ playbackPosition: position, surfaceWidth: 360, surfaceHeight: 300, trickplayEnabled: false });
  try {
    f.view.beginSeek(150, 100); f.view.previewSeek(80); f.view.previewSeek(offset);
    assert.equal(f.view.seekPreview, preview);
    assert.equal(f.view.gestureHint, hint);
    assert.deepEqual(f.seeks, []);
    f.view.endSeek();
    assert.deepEqual(f.seeks, [preview]);
  } finally { f.view.clearHide(); f.view.cancelGesture(); }
});
test('slider display rounding never rounds the actual committed seek target', () => {
  const f = player();
  try {
    const change = flat(f.roots).find(n => n.type === 'Slider').attrs.onChange[0];
    change(3599500, 1);
    assert.equal(f.view.clock(f.view.sliderPreview), '1:00:00');
    assert.deepEqual(f.seeks, []);
    change(3599500, 2);
    assert.deepEqual(f.seeks, [3599500]);
  } finally { f.view.clearHide(); }
});
(async () => {
  for (const [name, run] of tests) { await run(); console.log('PASS ' + name); }
  console.log(`${tests.length} player clock UI regressions passed. SDK callbacks do not prove native geometry or decoding.`);
})().catch(error => { console.error(error); process.exitCode = 1; });
