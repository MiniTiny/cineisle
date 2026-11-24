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
    for (const label of ['1:30:15', '1:50:00', '1:01:01']) assert.ok(texts.includes(label), label);
    const slider = flat(f.roots).find(n => n.type === 'Slider');
    assert.equal(slider.args[0].value, 5415500);
    assert.equal(slider.args[0].max, 6600000);
    assert.deepEqual(f.seeks, []);
  });
}
test('surface gesture preview formats hours but commits the exact millisecond target once', () => {
  const f = player({ surfaceWidth: 360, surfaceHeight: 300, trickplayEnabled: false });
  try {
    f.view.beginSeek(150, 100); f.view.previewSeek(120);
    assert.equal(f.view.seekPreview, 5445000);
    assert.equal(f.view.gestureHint, 'gesture_seek_preview:1:30:45');
    assert.deepEqual(f.seeks, []);
    f.view.endSeek();
    assert.deepEqual(f.seeks, [5445000]);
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
