// Expectations are captured from fixed Android resources, independently of the Harmony policy.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const h = require('./feature-regression.test.cjs');
const prefs = require('./preferences-platform.cjs').install(h.platform, h.directory);
const { effectiveUiLanguage } = h.load('utils/UiLanguage.ts');
const { LanguagePreferences: L } = h.load('service/LanguagePreferences.ets');
const reference = require('./fixtures/ui-locale-script-android34.json');
const tests = [], calls = [];
let system = 'en-US', preferred = 'default', failApply = 0;
const context = { ...h.context, getApplicationContext: () => ({ setLanguage(value) {
  calls.push(value); if (failApply-- > 0) throw Error('native language failure');
} }) };
Object.assign(h.platform.get('@ohos.i18n').System, {
  getSystemLocale: () => system,
  getAppPreferredLanguage: () => preferred,
  setAppPreferredLanguage: value => { preferred = value; }
});
function reset() {
  h.reset(); prefs.reset();
  fs.rmSync(path.join(h.directory, 'ui_language.fixture.json'), { force: true });
  Object.assign(L, { context: undefined, store: undefined, loading: undefined, writes: Promise.resolve(), value: 'system', persisted: '', applied: '', issue: '' });
  system = 'en-US'; preferred = 'default'; failApply = 0; calls.length = 0;
}
for (const row of reference.cases) {
  tests.push([`fixed Android script fallback: ${row.input}`, () => {
    assert.equal(effectiveUiLanguage('system', row.input), row.expected);
  }]);
}
for (const [language, choice] of [['fr', 'fr-FR'], ['de', 'de-DE'], ['it', 'it-IT']]) {
  tests.push([`${language} foreground script changes update only the effective language`, async () => {
    system = `${language}-Latn-CA`;
    await L.attach(context);
    assert.equal(calls.at(-1), choice);
    const count = calls.length;
    system = `${language}-1901`;
    L.systemChanged();
    assert.equal(calls.length, count);
    assert.equal(calls.at(-1), choice);
    system = `${language}-Cyrl-CA`;
    L.systemChanged();
    assert.equal(calls.at(-1), 'en-US');
    system = `${language}-1996`;
    L.systemChanged();
    assert.equal(calls.at(-1), choice);
    assert.equal(L.snapshot(), 'system');
    assert.equal(preferred, 'default');
    assert.equal(prefs.state.calls.some(call => call[0] === 'put'), false);
  }]);
  tests.push([`${language} explicit choice survives conflicting system script and cold reconstruction`, async () => {
    system = `${language}-Cyrl`;
    await L.attach(context);
    assert.equal(calls.at(-1), 'en-US');
    await L.save(choice, () => true);
    assert.equal(calls.at(-1), choice);
    assert.equal(preferred, choice);
    prefs.state.instances.clear();
    Object.assign(L, { store: undefined, loading: undefined, value: 'system', persisted: '', applied: '' });
    await L.attach(context);
    assert.equal(calls.at(-1), choice);
    assert.equal(L.snapshot(), choice);
    system = `${language}-Arab`;
    const count = calls.length;
    L.systemChanged();
    assert.equal(calls.length, count);
    assert.equal(JSON.parse(fs.readFileSync(path.join(h.directory, 'ui_language.fixture.json'))).choice_v1, choice);
  }]);
  tests.push([`${language} failed numeric-variant application recovers without writing preferences`, async () => {
    system = `${language}-Cyrl`;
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
}
(async () => {
  try {
    for (const [name, run] of tests) { reset(); await run(); console.log('PASS ' + name); }
    console.log(`${tests.length} UI locale script regressions passed. Native resource routing and OS locale changes remain separate.`);
  } finally { fs.rmSync(h.directory, { recursive: true, force: true }); }
})().catch(error => { console.error(error); process.exitCode = 1; });
