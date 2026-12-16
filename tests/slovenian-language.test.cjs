const assert = require('node:assert/strict');
const fs = require('node:fs');
const { load } = require('./feature-regression.test.cjs');
const { effectiveUiLanguage, validUiLanguage, uiLanguageCaption } = load('utils/UiLanguage.ts');

const read = path => JSON.parse(fs.readFileSync(path, 'utf8')).string;
const resource = locale => read('entry/src/main/resources/' + locale + '/element/string.json');
const format = value => value.match(/%(?:\d+\$)?[dsf%]|%/g);
const tests = [];

tests.push(['Slovenian resource pack covers all keys and preserves parameter contracts', () => {
  const base = resource('base');
  const english = new Map(resource('en_US').map(row => [row.name, row.value]));
  const slovenian = resource('sl_SI');
  assert.deepEqual(slovenian.map(row => row.name).sort(), base.map(row => row.name).sort());
  const shared = [];
  for (const { name, value } of slovenian) {
    assert.ok(value.trim(), name);
    assert.ok(!/[\u3400-\u9fff]/u.test(value), name);
    const source = english.get(name);
    assert.deepEqual(format(value), format(source), name);
    assert.equal(value.split('\n').length, source.split('\n').length, name);
    if (value === source) shared.push(name);
  }
  assert.deepEqual(shared.sort(), ['detail_video', 'download_tab_count', 'media_video', 'mpv_audio_ohaudio', 'mpv_audio_opensles', 'runtime_minutes', 'subtitle_chip', 'version']);
  assert.deepEqual(read('AppScope/resources/sl_SI/element/string.json'), [
    { name: 'app_name', value: 'CineIsle' },
  ]);
}]);

tests.push(['Slovenian has one persisted identity and a native caption', () => {
  assert.ok(validUiLanguage('sl-SI'));
  assert.equal(uiLanguageCaption('sl-SI', 'Follow system'), 'Slovenščina');
  for (const locale of ['sl', 'sl-Latn-SI', 'sl_SI', 'SL-SI', 'sl-IT', ' sl-SI', '../sl-SI']) {
    assert.equal(validUiLanguage(locale), false, locale);
  }
}]);

tests.push(['System following resolves Latin Slovenian without changing neighboring languages', () => {
  for (const locale of ['sl', 'sl-SI', ' sl_Latn_si ', 'sl-Latn-IT', 'sl-001', 'sl-SI-u-nu-latn']) {
    assert.equal(effectiveUiLanguage('system', locale), 'sl-SI', locale);
  }
  for (const locale of ['sl-Cyrl-SI', 'sl-Arab', 'sl--SI', 'sl-SI-invalidxx', 'sl-SIR', 'sl/SI']) {
    assert.equal(effectiveUiLanguage('system', locale), 'en-US', locale);
  }
  assert.equal(effectiveUiLanguage('system', 'sk-SK'), 'sk-SK');
  assert.equal(effectiveUiLanguage('system', 'hu-SK'), 'hu-HU');
  assert.equal(effectiveUiLanguage('system', 'en-SI'), 'en-US');
  assert.equal(effectiveUiLanguage('sl-SI', 'en-US'), 'sl-SI');
}]);

const android = require('./fixtures/slovenian-android-locales.json');
for (const { system, expected } of android.cases) {
  tests.push(['fixed Android Slovenian resource routing ' + system, () => {
    assert.equal(effectiveUiLanguage('system', system), expected);
  }]);
}

for (const [name, run] of tests) {
  run();
  console.log('PASS ' + name);
}
console.log(tests.length + ' Slovenian language regressions passed. Native layout acceptance is separate.');
