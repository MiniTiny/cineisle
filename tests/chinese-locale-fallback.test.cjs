// Resource expectations come from the fixed Android packages running on API34.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const h = require('./feature-regression.test.cjs');
const prefs = require('./preferences-platform.cjs').install(h.platform, h.directory);
const { effectiveUiLanguage } = h.load('utils/UiLanguage.ts');
const { LanguagePreferences: L } = h.load('service/LanguagePreferences.ets');
const reference = require('./fixtures/chinese-locale-android34.json');
const tests = [], calls = [];
let system, preferred, failApply;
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
  system = 'zh-CN'; preferred = 'default'; failApply = 0; calls.length = 0;
}
const disk = () => JSON.parse(fs.readFileSync(path.join(h.directory, 'ui_language.fixture.json')));
const reconstruct = () => {
  prefs.state.instances.clear();
  Object.assign(L, { store: undefined, loading: undefined, value: 'system', persisted: '', applied: '' });
};
for (const row of reference.cases) tests.push([`fixed Android Chinese routing: ${row.input}`, () => {
  assert.equal(effectiveUiLanguage('system', row.input), row.expected);
}]);
tests.push(['case, surrounding whitespace and legacy separators retain canonical routing', () => {
  for (const [input, expected] of [[' ZH_us ', 'zh-TW'], ['zh_ca', 'zh-CN'], ['ZH_hAnS_US', 'zh-CN'], ['ZH_hAnT_CN', 'zh-TW'], ['zh_1996', 'zh-CN'], ['zh_x_hant', 'zh-CN']]) {
    assert.equal(effectiveUiLanguage('system', input), expected, input);
  }
}]);
tests.push(['invalid subtag characters and lengths keep the English fallback', () => {
  for (const input of ['zh-', 'zh--CN', 'zh-Hans-!', 'zh-CN-../', 'zh-CN-abcdefghi', 'zh\0-CN', 'zh-*']) {
    assert.equal(effectiveUiLanguage('system', input), 'en-US', input);
  }
}]);
tests.push(['manual choices override every captured system tag', () => {
  for (const choice of ['zh-CN', 'zh-TW', 'en-US']) for (const row of reference.cases) {
    assert.equal(effectiveUiLanguage(choice, row.input), choice, choice + ':' + row.input);
  }
}]);
tests.push(['foreground system changes follow region, script and extensions without saving a choice', async () => {
  await L.attach(context);
  for (const [input, expected] of [['zh-US', 'zh-TW'], ['zh-Hans-US', 'zh-CN'], ['zh-Hant-CN', 'zh-TW'], ['zh-CA', 'zh-CN'], ['zh-x-us', 'zh-CN'], ['zh-Cyrl-HK', 'en-US']]) {
    system = input; L.systemChanged(); assert.equal(calls.at(-1), expected, input);
  }
  assert.equal(L.snapshot(), 'system'); assert.equal(preferred, 'default');
  assert.equal(prefs.state.calls.some(call => call[0] === 'put'), false);
}]);
tests.push(['saved system choice resolves the current region again after cold reconstruction', async () => {
  await L.attach(context); await L.save('en-US', () => true); await L.save('system', () => true);
  const saved = disk(); reconstruct(); system = 'zh-AU'; await L.attach(context);
  assert.equal(calls.at(-1), 'zh-TW'); assert.equal(L.snapshot(), 'system');
  assert.equal(preferred, 'default'); assert.deepEqual(disk(), saved);
}]);
for (const choice of ['zh-CN', 'zh-TW']) tests.push([`${choice} explicit preference survives conflicting region and cold reconstruction`, async () => {
  system = 'zh-US'; await L.attach(context); await L.save(choice, () => true);
  reconstruct(); system = 'zh-Hans-US'; await L.attach(context);
  assert.equal(calls.at(-1), choice); assert.equal(L.snapshot(), choice);
  assert.equal(preferred, choice); assert.equal(disk().choice_v1, choice);
  const count = calls.length; system = 'zh-Hant-CN'; L.systemChanged(); assert.equal(calls.length, count);
}]);
tests.push(['failed switch to system restores the original explicit language and durable token', async () => {
  await L.attach(context); await L.save('en-US', () => true); system = 'zh-US'; failApply = 1;
  await assert.rejects(L.save('system', () => true), /ui_language_save_failed/);
  assert.equal(calls.at(-1), 'en-US'); assert.equal(preferred, 'en-US');
  assert.equal(L.snapshot(), 'en-US'); assert.equal(disk().choice_v1, 'en-US');
}]);
tests.push(['ownership loss while saving system following restores the original explicit choice', async () => {
  await L.attach(context); await L.save('en-US', () => true); system = 'zh-US';
  let owned = true; const gate = h.deferred(); prefs.state.flushWait = gate.promise;
  const pending = L.save('system', () => owned); await new Promise(setImmediate); owned = false; gate.resolve();
  await assert.rejects(pending, /ui_language_cancelled/);
  assert.equal(calls.at(-1), 'en-US'); assert.equal(preferred, 'en-US');
  assert.equal(L.snapshot(), 'en-US'); assert.equal(disk().choice_v1, 'en-US');
}]);
tests.push(['a failed foreground application remains visible and recovers without writing preferences', async () => {
  await L.attach(context); system = 'zh-US'; failApply = 1; L.systemChanged();
  assert.equal(L.issue, 'ui_language_apply_failed'); L.systemChanged();
  assert.equal(L.issue, ''); assert.equal(calls.at(-1), 'zh-TW');
  assert.equal(L.snapshot(), 'system'); assert.equal(preferred, 'default');
  assert.equal(prefs.state.calls.some(call => call[0] === 'put'), false);
}]);
(async () => {
  try {
    for (const [name, run] of tests) { reset(); await run(); console.log('PASS ' + name); }
    console.log(`${tests.length} Chinese locale fallback regressions passed. Native resource routing and actual OS configuration changes remain separate.`);
  } finally { fs.rmSync(h.directory, { recursive: true, force: true }); }
})().catch(error => { console.error(error); process.exitCode = 1; });
