const assert = require('node:assert/strict');
const fs = require('node:fs');
const { load } = require('./feature-regression.test.cjs');
const { effectiveUiLanguage, validUiLanguage, uiLanguageCaption } = load('utils/UiLanguage.ts');

const read = path => JSON.parse(fs.readFileSync(path, 'utf8')).string;
const resource = locale => read('entry/src/main/resources/' + locale + '/element/string.json');
const format = value => value.match(/%(?:\d+\$)?[dsf%]|%/g);
const tests = [];

tests.push(['Ukrainian resource pack covers all keys and preserves parameter contracts', () => {
  const base = resource('base');
  const english = new Map(resource('en_US').map(row => [row.name, row.value]));
  const ukrainian = resource('uk_UA');
  assert.deepEqual(ukrainian.map(row => row.name).sort(), base.map(row => row.name).sort());
  const shared = [];
  for (const { name, value } of ukrainian) {
    assert.ok(value.trim(), name);
    assert.ok(!/[\u3400-\u9fff]/u.test(value), name);
    const source = english.get(name);
    assert.deepEqual(format(value), format(source), name);
    assert.equal(value.split('\n').length, source.split('\n').length, name);
    if (value === source) shared.push(name);
  }
  assert.deepEqual(shared.sort(), ['download_tab_count', 'mpv_audio_ohaudio', 'mpv_audio_opensles', 'subtitle_chip', 'version']);
  assert.deepEqual(read('AppScope/resources/uk_UA/element/string.json'), [
    { name: 'app_name', value: 'CineIsle' },
  ]);
}]);

tests.push(['Ukrainian has one persisted identity and a native caption', () => {
  assert.ok(validUiLanguage('uk-UA'));
  assert.equal(uiLanguageCaption('uk-UA', 'Follow system'), 'Українська');
  for (const locale of ['uk', 'uk-Cyrl-UA', 'uk_UA', 'UK-UA', 'uk-PL', ' uk-UA', '../uk-UA']) {
    assert.equal(validUiLanguage(locale), false, locale);
  }
}]);

tests.push(['System following resolves Cyrillic Ukrainian without changing neighboring languages', () => {
  for (const locale of ['uk', 'uk-UA', ' uk_Cyrl_ua ', 'uk-Cyrl-PL', 'uk-001', 'uk-UA-u-nu-latn']) {
    assert.equal(effectiveUiLanguage('system', locale), 'uk-UA', locale);
  }
  for (const locale of ['uk-Latn-UA', 'uk-Arab', 'uk--UA', 'uk-UA-invalidxx', 'uk-UKR', 'uk/UA']) {
    assert.equal(effectiveUiLanguage('system', locale), 'en-US', locale);
  }
  assert.equal(effectiveUiLanguage('system', 'ru-UA'), 'ru-RU');
  assert.equal(effectiveUiLanguage('system', 'en-UA'), 'en-US');
  assert.equal(effectiveUiLanguage('uk-UA', 'en-US'), 'uk-UA');
}]);

const android = require('./fixtures/ukrainian-android-locales.json');
for (const { system, expected } of android.cases) {
  tests.push(['fixed Android Ukrainian resource routing ' + system, () => {
    assert.equal(effectiveUiLanguage('system', system), expected);
  }]);
}

for (const [name, run] of tests) {
  run();
  console.log('PASS ' + name);
}
console.log(tests.length + ' Ukrainian language regressions passed. Native layout acceptance is separate.');
