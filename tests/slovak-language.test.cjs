const assert = require('node:assert/strict');
const fs = require('node:fs');
const { load } = require('./feature-regression.test.cjs');
const { effectiveUiLanguage, validUiLanguage, uiLanguageCaption } = load('utils/UiLanguage.ts');

const read = path => JSON.parse(fs.readFileSync(path, 'utf8')).string;
const resource = locale => read('entry/src/main/resources/' + locale + '/element/string.json');
const format = value => value.match(/%(?:\d+\$)?[dsf%]|%/g);
const tests = [];

tests.push(['Slovak resource pack covers all keys and preserves parameter contracts', () => {
  const base = resource('base');
  const english = new Map(resource('en_US').map(row => [row.name, row.value]));
  const slovak = resource('sk_SK');
  assert.deepEqual(slovak.map(row => row.name).sort(), base.map(row => row.name).sort());
  const shared = [];
  for (const { name, value } of slovak) {
    assert.ok(value.trim(), name);
    assert.ok(!/[\u3400-\u9fff]/u.test(value), name);
    const source = english.get(name);
    assert.deepEqual(format(value), format(source), name);
    assert.equal(value.split('\n').length, source.split('\n').length, name);
    if (value === source) shared.push(name);
  }
  assert.deepEqual(shared.sort(), ['actor_tag_fantasy', 'detail_video', 'download_tab_count', 'media_video', 'mpv_audio_ohaudio', 'mpv_audio_opensles', 'ok', 'runtime_minutes', 'subtitle_chip', 'version']);
  assert.deepEqual(read('AppScope/resources/sk_SK/element/string.json'), [
    { name: 'app_name', value: 'CineIsle' },
  ]);
}]);

tests.push(['Slovak has one persisted identity and a native caption', () => {
  assert.ok(validUiLanguage('sk-SK'));
  assert.equal(uiLanguageCaption('sk-SK', 'Follow system'), 'Slovenčina');
  for (const locale of ['sk', 'sk-Latn-SK', 'sk_SK', 'SK-SK', 'sk-CZ', ' sk-SK', '../sk-SK']) {
    assert.equal(validUiLanguage(locale), false, locale);
  }
}]);

tests.push(['System following resolves Latin Slovak without changing neighboring languages', () => {
  for (const locale of ['sk', 'sk-SK', ' sk_Latn_sk ', 'sk-Latn-CZ', 'sk-001', 'sk-SK-u-nu-latn']) {
    assert.equal(effectiveUiLanguage('system', locale), 'sk-SK', locale);
  }
  for (const locale of ['sk-Cyrl-SK', 'sk-Arab', 'sk--SK', 'sk-SK-invalidxx', 'sk-SKR', 'sk/SK']) {
    assert.equal(effectiveUiLanguage('system', locale), 'en-US', locale);
  }
  assert.equal(effectiveUiLanguage('system', 'cs-SK'), 'cs-CZ');
  assert.equal(effectiveUiLanguage('system', 'hu-SK'), 'hu-HU');
  assert.equal(effectiveUiLanguage('system', 'en-SK'), 'en-US');
  assert.equal(effectiveUiLanguage('sk-SK', 'en-US'), 'sk-SK');
}]);

const android = require('./fixtures/slovak-android-locales.json');
for (const { system, expected } of android.cases) {
  tests.push(['fixed Android Slovak resource routing ' + system, () => {
    // The isolated Android package omits Slovenian. The full app ships its own pack.
    assert.equal(effectiveUiLanguage('system', system), system === 'sl-SI' ? 'sl-SI' : expected);
  }]);
}

for (const [name, run] of tests) {
  run();
  console.log('PASS ' + name);
}
console.log(tests.length + ' Slovak language regressions passed. Native layout acceptance is separate.');
