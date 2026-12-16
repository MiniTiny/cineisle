// Expected language packs come from actual fixed-Android resource contexts.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const h = require('./feature-regression.test.cjs');
const prefs = require('./preferences-platform.cjs').install(h.platform, h.directory);
const { effectiveUiLanguage } = h.load('utils/UiLanguage.ts');
const { LanguagePreferences: L } = h.load('service/LanguagePreferences.ets');
const reference = require('./fixtures/ui-locale-variants-android34.json');
const tests = [], calls = [];
let system = 'en-US', preferred = 'default', failApply = 0;
const context = { ...h.context, getApplicationContext: () => ({ setLanguage(value) {
  calls.push(value);
  if (failApply-- > 0) throw Error('native language failure');
} }) };
Object.assign(h.platform.get('@ohos.i18n').System, {
  getSystemLocale: () => system,
  getAppPreferredLanguage: () => preferred,
  setAppPreferredLanguage: value => { preferred = value; }
});
function reconstruct() {
  Object.assign(L, { context: undefined, store: undefined, loading: undefined,
    writes: Promise.resolve(), value: 'system', persisted: '', applied: '',
    updatingNative: false, refreshQueued: false, issue: '' });
}
function reset() {
  h.reset(); prefs.reset();
  fs.rmSync(path.join(h.directory, 'ui_language.fixture.json'), { force: true });
  reconstruct();
  system = 'en-US'; preferred = 'default'; failApply = 0; calls.length = 0;
}
for (const row of reference.cases) {
  tests.push([`fixed Android locale variant: ${row.input}`, () => {
    assert.equal(effectiveUiLanguage('system', row.input), row.expected);
  }]);
}
const languages = [
  ['sv', 'Latn', 'SE', 'sv-SE'], ['nl', 'Latn', 'NL', 'nl-NL'],
  ['he', 'Hebr', 'IL', 'he-IL'], ['iw', 'Hebr', 'IL', 'he-IL'],
  ['pl', 'Latn', 'PL', 'pl-PL'], ['ru', 'Cyrl', 'RU', 'ru-RU'],
  ['ko', 'Kore', 'KR', 'ko-KR'], ['pt', 'Latn', 'PT', 'pt-PT'],
  ['es', 'Latn', 'ES', 'es-ES'], ['cs', 'Latn', 'CZ', 'cs-CZ'],
  ['hu', 'Latn', 'HU', 'hu-HU'], ['sk', 'Latn', 'SK', 'sk-SK'],
  ['vi', 'Latn', 'VN', 'vi-VN'], ['sl', 'Latn', 'SI', 'sl-SI'],
  ['ro', 'Latn', 'RO', 'ro-RO'], ['uk', 'Cyrl', 'UA', 'uk-UA'],
  ['bg', 'Cyrl', 'BG', 'bg-BG'], ['yue', 'Hant', 'HK', 'yue'],
  ['zh-yue', 'Hant', 'HK', 'yue']
];
for (const [language, script, region, choice] of languages) {
  const incompatible = script === 'Cyrl' ? 'Latn' : 'Cyrl';
  tests.push([`${language} foreground variants retain system choice without preference writes`, async () => {
    system = `${language}-${script}-${region}`;
    await L.attach(context);
    assert.equal(calls.at(-1), choice);
    const count = calls.length;
    system = `${language}-1901`; L.systemChanged();
    assert.equal(calls.length, count);
    system = `${language}-${incompatible}`; L.systemChanged();
    assert.equal(calls.at(-1), 'en-US');
    system = `${language}-${script}-1996`; L.systemChanged();
    assert.equal(calls.at(-1), choice);
    const restored = calls.length;
    system = `${language}-fonipa`; L.systemChanged();
    assert.equal(calls.length, restored);
    assert.equal(L.snapshot(), 'system');
    assert.equal(preferred, 'default');
    assert.equal(prefs.state.calls.some(call => call[0] === 'put'), false);
  }]);
  tests.push([`${language} explicit choice survives variant updates and cold reconstruction`, async () => {
    system = `${language}-${incompatible}`;
    await L.attach(context);
    await L.save(choice, () => true);
    assert.equal(calls.at(-1), choice);
    prefs.state.instances.clear(); reconstruct();
    await L.attach(context);
    assert.equal(calls.at(-1), choice);
    assert.equal(L.snapshot(), choice);
    assert.equal(preferred, choice);
    assert.equal(JSON.parse(fs.readFileSync(path.join(h.directory, 'ui_language.fixture.json'))).choice_v1, choice);
    const count = calls.length;
    system = `${language}-1996`; L.systemChanged();
    system = `${language}-${incompatible}`; L.systemChanged();
    assert.equal(calls.length, count);
  }]);
  tests.push([`${language} failed variant application remains visible and recovers`, async () => {
    system = `${language}-${incompatible}`;
    await L.attach(context);
    assert.equal(calls.at(-1), 'en-US');
    system = `${language}-1996`; failApply = 1;
    L.systemChanged();
    assert.equal(L.issue, 'ui_language_apply_failed');
    L.systemChanged();
    assert.equal(L.issue, '');
    assert.equal(calls.at(-1), choice);
    assert.equal(L.snapshot(), 'system');
    assert.equal(preferred, 'default');
    assert.equal(prefs.state.calls.some(call => call[0] === 'put'), false);
  }]);
  for (const malformed of [`${language}-123456789`, `${language}--${region}`]) {
    tests.push([`${language} malformed raw input keeps existing guard: ${malformed}`, () => {
      assert.equal(effectiveUiLanguage('system', malformed), 'en-US');
    }]);
  }
}
for (const choice of ['en-US', 'fr-FR', 'de-DE', 'it-IT', 'zh-CN', 'zh-TW',
  'es-ES', 'es-419', 'es-MX', 'pt-PT', 'pt-BR', 'ko-KR', 'ru-RU', 'pl-PL',
  'he-IL', 'nl-NL', 'sv-SE', 'cs-CZ', 'uk-UA', 'bg-BG', 'hu-HU', 'sk-SK',
  'vi-VN', 'sl-SI', 'ro-RO', 'yue']) {
  tests.push([`explicit ${choice} is independent of system variant`, () => {
    assert.equal(effectiveUiLanguage(choice, 'sv-fonipa'), choice);
  }]);
}
(async () => {
  try {
    for (const [name, run] of tests) { reset(); await run(); console.log('PASS ' + name); }
    console.log(`${tests.length} UI locale variant regressions passed. OS selectors and actual system notifications remain separate.`);
  } finally { fs.rmSync(h.directory, { recursive: true, force: true }); }
})().catch(error => { console.error(error); process.exitCode = 1; });
