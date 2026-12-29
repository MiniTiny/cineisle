const assert = require('node:assert/strict');
const fs = require('node:fs');
const { load } = require('./feature-regression.test.cjs');
const { effectiveUiLanguage, validUiLanguage, uiLanguageCaption } = load('utils/UiLanguage.ts');

const read = path => JSON.parse(fs.readFileSync(path, 'utf8')).string;
const resource = locale => read('entry/src/main/resources/' + locale + '/element/string.json');
const format = value => value.match(/%(?:\d+\$)?[dsf%]|%/g);
const tests = [];

tests.push(['Hungarian resource pack covers all keys and preserves parameter contracts', () => {
  const base = resource('base');
  const english = new Map(resource('en_US').map(row => [row.name, row.value]));
  const hungarian = resource('hu_HU');
  assert.deepEqual(hungarian.map(row => row.name).sort(), base.map(row => row.name).sort());
  const shared = [];
  for (const { name, value } of hungarian) {
    assert.ok(value.trim(), name);
    assert.ok(!/[\u3400-\u9fff]/u.test(value), name);
    const source = english.get(name);
    assert.deepEqual(format(value), format(source), name);
    assert.equal(value.split('\n').length, source.split('\n').length, name);
    if (value === source) shared.push(name);
  }
  assert.deepEqual(shared.sort(), ['actor_tag_fantasy', 'actor_tag_horror', 'actor_tag_thriller', 'download_tab_count', 'mpv_audio_ohaudio', 'mpv_audio_opensles', 'subtitle_chip', 'version']);
  assert.deepEqual(read('AppScope/resources/hu_HU/element/string.json'), [
    { name: 'app_name', value: 'CineIsle' },
  ]);
}]);

tests.push(['Hungarian has one persisted identity and a native caption', () => {
  assert.ok(validUiLanguage('hu-HU'));
  assert.equal(uiLanguageCaption('hu-HU', 'Follow system'), 'Magyar');
  for (const locale of ['hu', 'hu-Latn-HU', 'hu_HU', 'HU-HU', 'hu-RO', ' hu-HU', '../hu-HU']) {
    assert.equal(validUiLanguage(locale), false, locale);
  }
}]);

tests.push(['System following resolves Latin Hungarian without changing neighboring languages', () => {
  for (const locale of ['hu', 'hu-HU', ' hu_Latn_hu ', 'hu-Latn-RO', 'hu-001', 'hu-HU-u-nu-latn']) {
    assert.equal(effectiveUiLanguage('system', locale), 'hu-HU', locale);
  }
  for (const locale of ['hu-Cyrl-HU', 'hu-Arab', 'hu--HU', 'hu-HU-invalidxx', 'hu-HUR', 'hu/HU']) {
    assert.equal(effectiveUiLanguage('system', locale), 'en-US', locale);
  }
  assert.equal(effectiveUiLanguage('system', 'ru-HU'), 'ru-RU');
  assert.equal(effectiveUiLanguage('system', 'en-HU'), 'en-US');
  assert.equal(effectiveUiLanguage('hu-HU', 'en-US'), 'hu-HU');
}]);

const android = require('./fixtures/hungarian-android-locales.json');
for (const { system, expected } of android.cases) {
  tests.push(['fixed Android Hungarian resource routing ' + system, () => {
    // The isolated reference omits Slovak and Romanian. The full app ships both.
    const expectedLocale = ['sk-SK', 'ro-RO'].includes(system) ? system : expected;
    assert.equal(effectiveUiLanguage('system', system), expectedLocale);
  }]);
}

for (const [name, run] of tests) {
  run();
  console.log('PASS ' + name);
}
console.log(tests.length + ' Hungarian language regressions passed. Native layout acceptance is separate.');
