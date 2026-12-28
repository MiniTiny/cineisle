const assert = require('node:assert/strict');
const fs = require('node:fs');
const { load } = require('./feature-regression.test.cjs');
const android = require('./fixtures/cantonese-android-locales.json');
const { effectiveUiLanguage, validUiLanguage, uiLanguageCaption } = load('utils/UiLanguage.ts');

const read = path => JSON.parse(fs.readFileSync(path, 'utf8')).string;
const resource = locale => read('entry/src/main/resources/' + locale + '/element/string.json');
const values = locale => new Map(resource(locale).map(row => [row.name, row.value]));
const format = value => value.match(/%(?:\d+\$)?[dsf%]|%/g);

const tests = [
  ['Cantonese retains the default-language fallback and format contracts', () => {
    const english = values('en_US');
    const cantonese = values('yue');
    assert.equal(cantonese.size, resource('yue').length);
    assert.deepEqual([...cantonese.keys()].sort(), resource('base').map(row => row.name).sort());
    for (const [name, value] of cantonese) {
      assert.ok(value.trim(), name);
      assert.deepEqual(format(value), format(english.get(name)), name);
      assert.equal(value.split('\n').length, english.get(name).split('\n').length, name);
      if (name.startsWith('player_')) assert.equal(value, english.get(name), name);
    }
    assert.equal(cantonese.get('server_address_label'), '伺服器地址');
    assert.equal(cantonese.get('username'), '用戶名');
    assert.equal(cantonese.get('login'), '連接並登入');
    assert.equal(cantonese.get('ui_language_save'), '套用介面語言');
    assert.equal(cantonese.get('tab_recommend'), '發現');
    assert.deepEqual(read('AppScope/resources/yue/element/string.json'), [
      { name: 'app_name', value: 'CineIsle' },
    ]);
  }],
  ['Cantonese persists a single identity independently of system language', () => {
    assert.equal(validUiLanguage('yue'), true);
    assert.equal(uiLanguageCaption('yue', 'Follow system'), '粵語');
    assert.equal(effectiveUiLanguage('yue', 'en-US'), 'yue');
    for (const tag of ['YUE', 'yue-HK', 'yue-Hant-HK', 'zh-yue-HK']) {
      assert.equal(validUiLanguage(tag), false, tag);
    }
  }],
  ['Cantonese validates system tags and keeps region and extension subtags distinct', () => {
    for (const tag of ['yue--HK', 'yue/US', 'yue-HKG', 'yue-HK-oversized', 'zh-yue--HK']) {
      assert.equal(effectiveUiLanguage('system', tag), 'en-US', tag);
    }
    for (const tag of [' YUE_hant_hk ', 'yue-HK-u-nu-latn', 'yue-u-rg-cnzzzz']) {
      assert.equal(effectiveUiLanguage('system', tag), 'yue', tag);
    }
  }],
];
for (const [scope, routes] of [
  ['core and player', android.resourceRouting],
  ['regional add-server label', android.regionalAddServerRouting],
]) {
  for (const [tag, expected] of Object.entries(routes)) {
    tests.push(['fixed Android ' + scope + ' routes ' + tag, () => {
      assert.equal(effectiveUiLanguage('system', tag), expected, tag);
    }]);
  }
}

for (const [name, test] of tests) {
  test();
  console.log('PASS ' + name);
}
console.log(tests.length + ' Cantonese language regressions passed. Native resource acceptance is separate.');
