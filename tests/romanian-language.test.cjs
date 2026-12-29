const assert = require('node:assert/strict');
const fs = require('node:fs');
const { load } = require('./feature-regression.test.cjs');
const { effectiveUiLanguage, validUiLanguage, uiLanguageCaption } = load('utils/UiLanguage.ts');

const read = path => JSON.parse(fs.readFileSync(path, 'utf8')).string;
const resource = locale => read('entry/src/main/resources/' + locale + '/element/string.json');
const format = value => value.match(/%(?:\d+\$)?[dsf%]|%/g);
const tests = [];

tests.push(['Romanian resource pack covers all keys and preserves parameter contracts', () => {
  const base = resource('base');
  const english = new Map(resource('en_US').map(row => [row.name, row.value]));
  const romanian = resource('ro_RO');
  assert.deepEqual(romanian.map(row => row.name).sort(), base.map(row => row.name).sort());
  const shared = [];
  for (const { name, value } of romanian) {
    assert.ok(value.trim(), name);
    assert.ok(!/[\u3400-\u9fff]/u.test(value), name);
    const source = english.get(name);
    assert.deepEqual(format(value), format(source), name);
    assert.equal(value.split('\n').length, source.split('\n').length, name);
    if (value === source) shared.push(name);
  }
  assert.deepEqual(shared.sort(), ['actor_tag_thriller', 'detail_audio', 'detail_video', 'download_tab_count', 'mpv_audio_ohaudio', 'mpv_audio_opensles', 'ok', 'runtime_minutes', 'subtitle_chip', 'trailer', 'version']);
  assert.deepEqual(read('AppScope/resources/ro_RO/element/string.json'), [
    { name: 'app_name', value: 'CineIsle' },
  ]);
}]);

tests.push(['Romanian has one persisted identity and a native caption', () => {
  assert.ok(validUiLanguage('ro-RO'));
  assert.equal(uiLanguageCaption('ro-RO', 'Follow system'), 'Română');
  for (const locale of ['ro', 'ro-Latn-RO', 'ro_RO', 'RO-RO', 'ro-MD', ' ro-RO', '../ro-RO']) {
    assert.equal(validUiLanguage(locale), false, locale);
  }
}]);

tests.push(['System following resolves Latin Romanian without changing neighboring languages', () => {
  for (const locale of ['ro', 'ro-RO', ' ro_Latn_ro ', 'ro-Latn-MD', 'ro-001', 'ro-RO-u-nu-latn']) {
    assert.equal(effectiveUiLanguage('system', locale), 'ro-RO', locale);
  }
  for (const locale of ['ro-Cyrl-MD', 'ro-Arab', 'ro--RO', 'ro-RO-invalidxx', 'ro-ROR', 'ro/RO']) {
    assert.equal(effectiveUiLanguage('system', locale), 'en-US', locale);
  }
  assert.equal(effectiveUiLanguage('system', 'ru-MD'), 'ru-RU');
  assert.equal(effectiveUiLanguage('system', 'hu-SK'), 'hu-HU');
  assert.equal(effectiveUiLanguage('system', 'en-RO'), 'en-US');
  assert.equal(effectiveUiLanguage('ro-RO', 'en-US'), 'ro-RO');
}]);

const android = require('./fixtures/romanian-android-locales.json');
for (const { system, expected } of android.cases) {
  tests.push(['fixed Android Romanian resource routing ' + system, () => {
    assert.equal(effectiveUiLanguage('system', system), expected);
  }]);
}

for (const [name, run] of tests) {
  run();
  console.log('PASS ' + name);
}
console.log(tests.length + ' Romanian language regressions passed. Native layout acceptance is separate.');
