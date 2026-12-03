const assert = require('node:assert/strict');
const fs = require('node:fs');
const { load } = require('./feature-regression.test.cjs');
const { effectiveUiLanguage, validUiLanguage, uiLanguageCaption } = load('utils/UiLanguage.ts');

const read = path => JSON.parse(fs.readFileSync(path, 'utf8')).string;
const resource = locale => read('entry/src/main/resources/' + locale + '/element/string.json');
const format = value => value.match(/%(?:\d+\$)?[dsf%]|%/g);
const tests = [];

tests.push(['Vietnamese resource pack covers all keys and preserves parameter contracts', () => {
  const base = resource('base');
  const english = new Map(resource('en_US').map(row => [row.name, row.value]));
  const vietnamese = resource('vi_VN');
  assert.deepEqual(vietnamese.map(row => row.name).sort(), base.map(row => row.name).sort());
  const shared = [];
  for (const { name, value } of vietnamese) {
    assert.ok(value.trim(), name);
    assert.ok(!/[\u3400-\u9fff]/u.test(value), name);
    const source = english.get(name);
    assert.deepEqual(format(value), format(source), name);
    assert.equal(value.split('\n').length, source.split('\n').length, name);
    if (value === source) shared.push(name);
  }
  assert.deepEqual(shared.sort(), ['detail_video', 'download_tab_count', 'media_video', 'mpv_audio_ohaudio', 'mpv_audio_opensles', 'subtitle_chip', 'version']);
  assert.deepEqual(read('AppScope/resources/vi_VN/element/string.json'), [
    { name: 'app_name', value: 'CineIsle' },
  ]);
}]);

tests.push(['Vietnamese has one persisted identity and a native caption', () => {
  assert.ok(validUiLanguage('vi-VN'));
  assert.equal(uiLanguageCaption('vi-VN', 'Follow system'), 'Tiếng Việt');
  for (const locale of ['vi', 'vi-Latn-VN', 'vi_VN', 'VN-VN', 'vi-US', ' vi-VN', '../vi-VN']) {
    assert.equal(validUiLanguage(locale), false, locale);
  }
}]);

tests.push(['System following resolves Latin Vietnamese without changing neighboring languages', () => {
  for (const locale of ['vi', 'vi-VN', ' vi_Latn_vn ', 'vi-Latn-US', 'vi-001', 'vi-VN-u-nu-latn']) {
    assert.equal(effectiveUiLanguage('system', locale), 'vi-VN', locale);
  }
  for (const locale of ['vi-Cyrl-VN', 'vi-Arab', 'vi--VN', 'vi-VN-invalidxx', 'vi-VNR', 'vi/VN']) {
    assert.equal(effectiveUiLanguage('system', locale), 'en-US', locale);
  }
  assert.equal(effectiveUiLanguage('system', 'cs-SK'), 'cs-CZ');
  assert.equal(effectiveUiLanguage('system', 'hu-SK'), 'hu-HU');
  assert.equal(effectiveUiLanguage('system', 'en-VN'), 'en-US');
  assert.equal(effectiveUiLanguage('vi-VN', 'en-US'), 'vi-VN');
}]);

const android = require('./fixtures/vietnamese-android-locales.json');
for (const { system, expected } of android.cases) {
  tests.push(['fixed Android Vietnamese resource routing ' + system, () => {
    assert.equal(effectiveUiLanguage('system', system), expected);
  }]);
}

for (const [name, run] of tests) {
  run();
  console.log('PASS ' + name);
}
console.log(tests.length + ' Vietnamese language regressions passed. Native layout acceptance is separate.');
