// Fixed Android resource references define selectable capabilities; dormant handlers do not.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { render, flat } = require('./brand-forms.test.cjs');
const baseline = require('../docs/source-baseline.json');
const fixtures = path.join(__dirname, 'fixtures/android-fixed-appearance');
const tests = [], test = (name, action) => tests.push([name, action]);
const reference = (file, source) => {
  const bytes = fs.readFileSync(path.join(fixtures, file));
  const locked = baseline.files.find(entry => entry.path === source);
  assert.ok(locked, source);
  assert.equal(crypto.createHash('sha256').update(bytes).digest('hex'), locked.sha256);
  return bytes.toString('utf8');
};
const themes = () => reference('themes.xml', 'core/src/main/res/values/themes.xml');
const preferences = () => reference('preferences.xml', 'core/src/main/res/xml/fragment_settings_appearance.xml');
const arrayItems = (xml, name) => {
  const match = xml.match(new RegExp('<string-array name="' + name + '">([\\s\\S]*?)</string-array>'));
  assert.ok(match, name);
  return [...match[1].matchAll(/<item>([^<]*)<\/item>/g)].map(value => value[1].trim());
};
test('fixed phone theme selector resolves to one dark value, despite its system default', () => {
  assert.equal(baseline.head, '225fba7cb5ad68865986a96e4b62d883c1d987a0');
  const entry = preferences().match(/<ListPreference\b[^>]*\/>/)[0];
  const attributes = Object.fromEntries([...entry.matchAll(/app:([A-Za-z]+)="([^"]*)"/g)].map(value => [value[1], value[2]]));
  assert.equal(attributes.key, 'theme');
  assert.equal(attributes.defaultValue, 'system');
  assert.equal(attributes.entries, '@array/themes');
  assert.equal(attributes.entryValues, '@array/themes_value');
  assert.deepEqual(arrayItems(themes(), 'themes'), ['@string/theme_dark']);
  assert.deepEqual(arrayItems(themes(), 'themes_value'), ['dark']);
  assert.match(themes(), /name="Base.Theme.Findroid" parent="Theme.Material3.Dark.NoActionBar"/);
});
test('the reachable fixed phone appearance switches remain independently identifiable', () => {
  const controls = [...preferences().matchAll(/<SwitchPreferenceCompat\b[^>]*\/>/g)];
  assert.deepEqual(controls.map(value => value[0].match(/app:key="([^"]+)"/)[1]), ['dynamic_colors', 'pref_amoled_theme', 'pref_display_extra_info']);
});
for (const [width, height, scale] of [[320, 640, 1], [360, 740, 2], [760, 280, 1], [760, 280, 2]]) {
  test(`actual appearance controls retain the fixed phone scope at ${width}/${height}/${scale}`, () => {
    const f = render('Settings', { viewportWidth: width, viewportHeight: height, appearance: { amoled: false, extraInfo: true, dynamicColors: false } }, scale);
    const groups = flat(f.roots).filter(node => node.type === 'Column' && flat(node.children).some(child => child.type === 'Text' && child.args[0] === 'app.string.appearance_group') && flat(node.children).some(child => child.type === 'Checkbox' && child.attrs.accessibilityText?.[0] === 'app.string.dynamic_colors'));
    groups.sort((a, b) => flat(a.children).length - flat(b.children).length);
    assert.ok(groups.length, 'appearance section');
    const controls = flat(groups[0].children).filter(node => ['Checkbox', 'Select', 'Toggle', 'Slider', 'TextInput', 'Button'].includes(node.type));
    assert.deepEqual(controls.map(node => node.type), ['Checkbox', 'Checkbox', 'Checkbox']);
    assert.deepEqual(controls.map(node => node.attrs.accessibilityText[0]), ['app.string.dynamic_colors', 'app.string.appearance_amoled', 'app.string.appearance_extra_info']);
    assert.deepEqual(controls.map(node => node.attrs.select[0]), [false, false, true]);
  });
}
(async () => {
  for (const [name, action] of tests) { await action(); console.log('PASS ' + name); }
  console.log(`${tests.length} fixed phone appearance regressions passed. Resource reachability and SDK trees do not prove native pixels.`);
})().catch(error => { console.error(error); process.exitCode = 1; });
