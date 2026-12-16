const assert = require('node:assert/strict');
const fs = require('node:fs');
const { load } = require('./feature-regression.test.cjs');
const { effectiveUiLanguage, validUiLanguage, uiLanguageCaption } = load('utils/UiLanguage.ts');

const read = path => JSON.parse(fs.readFileSync(path, 'utf8')).string;
const resource = locale => read('entry/src/main/resources/' + locale + '/element/string.json');
const format = value => value.match(/%(?:\d+\$)?[dsf%]|%/g);
const tests = [];

tests.push(['Bulgarian resource pack covers all keys and preserves parameter contracts', () => {
  const base = resource('base');
  const english = new Map(resource('en_US').map(row => [row.name, row.value]));
  const bulgarian = resource('bg_BG');
  assert.deepEqual(bulgarian.map(row => row.name).sort(), base.map(row => row.name).sort());
  const shared = [];
  for (const { name, value } of bulgarian) {
    assert.ok(value.trim(), name);
    assert.ok(!/[\u3400-\u9fff]/u.test(value), name);
    const source = english.get(name);
    assert.deepEqual(format(value), format(source), name);
    assert.equal(value.split('\n').length, source.split('\n').length, name);
    if (value === source) shared.push(name);
  }
  assert.deepEqual(shared.sort(), ['download_tab_count', 'mpv_audio_ohaudio', 'mpv_audio_opensles', 'subtitle_chip', 'version']);
  assert.deepEqual(read('AppScope/resources/bg_BG/element/string.json'), [
    { name: 'app_name', value: 'CineIsle' },
  ]);
}]);

tests.push(['Bulgarian has one persisted identity and a native caption', () => {
  assert.ok(validUiLanguage('bg-BG'));
  assert.equal(uiLanguageCaption('bg-BG', 'Follow system'), 'Български');
  for (const locale of ['bg', 'bg-Cyrl-BG', 'bg_BG', 'BG-BG', 'bg-RO', ' bg-BG', '../bg-BG']) {
    assert.equal(validUiLanguage(locale), false, locale);
  }
}]);

tests.push(['System following resolves Cyrillic Bulgarian without changing neighboring languages', () => {
  for (const locale of ['bg', 'bg-BG', ' bg_Cyrl_bg ', 'bg-Cyrl-RO', 'bg-001', 'bg-BG-u-nu-latn']) {
    assert.equal(effectiveUiLanguage('system', locale), 'bg-BG', locale);
  }
  for (const locale of ['bg-Latn-BG', 'bg-Arab', 'bg--BG', 'bg-BG-invalidxx', 'bg-BGR', 'bg/BG']) {
    assert.equal(effectiveUiLanguage('system', locale), 'en-US', locale);
  }
  assert.equal(effectiveUiLanguage('system', 'ru-BG'), 'ru-RU');
  assert.equal(effectiveUiLanguage('system', 'en-BG'), 'en-US');
  assert.equal(effectiveUiLanguage('bg-BG', 'en-US'), 'bg-BG');
}]);

const android = require('./fixtures/bulgarian-android-locales.json');
for (const { system, expected } of android.cases) {
  tests.push(['fixed Android Bulgarian resource routing ' + system, () => {
    assert.equal(effectiveUiLanguage('system', system), expected);
  }]);
}

for (const [name, run] of tests) {
  run();
  console.log('PASS ' + name);
}
console.log(tests.length + ' Bulgarian language regressions passed. Native layout acceptance is separate.');
