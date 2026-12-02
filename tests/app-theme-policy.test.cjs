// Pure policy/color checks. System events, native widget inheritance and pixels are separate gates.
const assert = require('node:assert/strict');
const h = require('./feature-regression.test.cjs');
const { AppearanceOptions, validAppearance, copyAppearance, appearanceTheme, appearanceIsLight, appearanceAmoled } = h.load('utils/Appearance.ts');
const { wallpaperPalette } = h.load('utils/DynamicPalette.ts');
const { uiPalette } = h.load('utils/UiPalette.ets');
global.ColorFilter = class { constructor(matrix) { this.matrix = matrix; } };
const tests = [], test = (name, run) => tests.push([name, run]);
const legacy = { amoled: false, extraInfo: false, dynamicColors: true };
function luminance(hex) {
  const c = hex.slice(1).match(/../g).map(v => parseInt(v, 16) / 255).map(v => v <= .04045 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4);
  return .2126 * c[0] + .7152 * c[1] + .0722 * c[2];
}
function contrast(a, b) { const x = luminance(a), y = luminance(b); return (Math.max(x, y) + .05) / (Math.min(x, y) + .05); }
function readable(p) {
  for (const background of [p.background, p.surface, p.raised, p.selected, p.action]) {
    for (const foreground of ['#17303D', p.accent, p.muted, p.warm, p.danger]) {
      assert.ok(contrast(foreground, background) >= 4.5, `${foreground} on ${background}`);
    }
  }
}
test('missing theme preserves legacy dark choice, defaults and serialized payload', () => {
  assert.deepEqual({ ...new AppearanceOptions() }, legacy);
  assert.equal(appearanceTheme(legacy), 'dark');
  assert.deepEqual(copyAppearance(legacy), legacy);
  assert.equal(JSON.stringify(copyAppearance(legacy)), JSON.stringify(legacy));
  assert.equal(appearanceIsLight(legacy, true), false);
});
test('only three canonical theme tokens are accepted without coercion', () => {
  for (const theme of ['system', 'light', 'dark']) assert.equal(validAppearance({ ...legacy, theme }), true);
  for (const theme of ['', 'auto', 'LIGHT', ' dark ', null, true, 1, [], {}]) assert.equal(validAppearance({ ...legacy, theme }), false);
});
test('theme round trips preserve independent appearance flags and copy ownership', () => {
  for (const theme of ['system', 'light', 'dark']) {
    const original = { amoled: true, extraInfo: true, dynamicColors: false, theme };
    const copy = copyAppearance(JSON.parse(JSON.stringify(original)));
    assert.deepEqual(copy, original); copy.theme = 'other';
    assert.equal(original.theme, theme);
  }
});
test('system following and explicit choices resolve both OS modes independently of AMOLED', () => {
  for (const theme of ['system', 'light', 'dark']) for (const system of [false, true]) for (const amoled of [false, true]) {
    const value = { ...legacy, theme, amoled }, light = theme === 'light' || theme === 'system' && system;
    assert.equal(appearanceIsLight(value, system), light);
    assert.equal(appearanceAmoled(value, system), amoled && !light);
    assert.equal(value.amoled, amoled, 'resolution must not erase the stored AMOLED preference');
  }
});
test('static light palette preserves readable action and selected controls without claiming wallpaper colors', () => {
  const light = uiPalette(undefined, true);
  assert.equal(light.light, true); assert.equal(light.dynamic, false); readable(light);
  assert.equal(light.onAction, light.foreground);
  assert.ok(contrast(light.onAction, light.action) >= 4.5);
  const filter = light.filter(light.accent); assert.equal(filter.matrix.length, 20);
  assert.deepEqual(filter.matrix.slice(-5), [0, 0, 0, 1, 0]);
});
test('existing dark palette retains its foreground and default icon behavior', () => {
  const dark = uiPalette(); assert.equal(dark.light, false); assert.equal(dark.dynamic, false);
  assert.equal(dark.foreground, '#F2F3FA'); assert.equal(dark.onAction, '#F2F3FA');
  assert.equal(dark.filter('#123456'), undefined);
});
test('sampled light wallpaper gamut protects semantic text and all shared surfaces', () => {
  let count = 0;
  for (const red of [0, 32, 64, 128, 192, 255]) for (const green of [0, 32, 64, 128, 192, 255]) for (const blue of [0, 32, 64, 128, 192, 255]) {
    const colors = [{ red, green, blue, alpha: 255 }];
    const light = wallpaperPalette(colors, true); readable(light);
    const dark = wallpaperPalette(colors), mapped = uiPalette(dark, true);
    assert.equal(mapped.light, true); assert.equal(mapped.dynamic, true);
    for (const field of ['background', 'surface', 'raised', 'selected', 'action', 'accent', 'muted', 'warm', 'danger']) assert.equal(mapped[field], light[field]);
    assert.notEqual(light.background, dark.background); count++;
  }
  assert.equal(count, 216);
});
test('invalid light seeds use static colors and never mutate the confirmed dark palette', () => {
  const original = wallpaperPalette([{ red: 30, green: 120, blue: 200, alpha: 255 }]);
  const snapshot = JSON.stringify(original); uiPalette(original, true); assert.equal(JSON.stringify(original), snapshot);
  for (const seed of ['', '#FFF', '#GGGGGG', 'transparent']) {
    const actual = uiPalette({ ...original, seed }, true);
    assert.equal(actual.dynamic, false); assert.equal(actual.background, '#F4F8FA');
  }
});
for (const [name, run] of tests) { run(); console.log('PASS ' + name); }
console.log(`${tests.length} app theme policy regressions passed (216 light wallpaper swatches). Native system following remains unverified.`);
