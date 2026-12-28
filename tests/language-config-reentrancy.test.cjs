// Synchronous native configuration feedback, as captured in the actual API26 failure stack.
const assert = require('node:assert/strict'), fs = require('node:fs'), path = require('node:path');
const h = require('./feature-regression.test.cjs'), prefs = require('./preferences-platform.cjs').install(h.platform, h.directory);
const { LanguagePreferences: L } = h.load('service/LanguagePreferences.ets');
let system, preferred, actual, depth, maximumDepth, failPreferred, failApply, changeDuringApply, calls;
const context = { ...h.context, getApplicationContext: () => ({ setLanguage(language) {
  calls.push(['apply', language]); depth++; maximumDepth = Math.max(maximumDepth, depth);
  try {
    if (depth > 16) throw Error('probe_depth_protection');
    if (failApply-- > 0) throw Error('apply_failure');
    actual = language;
    if (changeDuringApply) { system = changeDuringApply; changeDuringApply = undefined; }
    L.systemChanged();
  } finally { depth--; }
} }) };
Object.assign(h.platform.get('@ohos.i18n').System, { getSystemLocale: () => system, getSystemLanguage: () => system, getAppPreferredLanguage: () => preferred, setAppPreferredLanguage(value) {
  calls.push(['preferred', value]); if (failPreferred-- > 0) throw Error('preferred_failure'); preferred = value; L.systemChanged();
} });
function reset() {
  h.reset(); prefs.reset(); fs.rmSync(path.join(h.directory, 'ui_language.fixture.json'), { force: true });
  Object.assign(L, { context: undefined, store: undefined, loading: undefined, writes: Promise.resolve(), value: 'system', persisted: '', applied: '', updatingNative: false, refreshQueued: false, issue: '' });
  system = 'zh-CN'; preferred = 'default'; actual = ''; depth = maximumDepth = failPreferred = failApply = 0; changeDuringApply = undefined; calls = [];
}
const tick = () => new Promise(setImmediate);
const drain = async () => { for (let i = 0; i < 5; i++) { await tick(); await L.writes; } };
const ready = async () => { await L.attach(context); await drain(); };
const disk = () => JSON.parse(fs.readFileSync(path.join(h.directory, 'ui_language.fixture.json'), 'utf8')).choice_v1;
const tests = [], test = (name, run) => tests.push([name, run]);
test('cold attach applies once even when the native setter synchronously calls systemChanged', async () => {
  await ready(); assert.deepEqual(calls, [['apply', 'zh-CN']]); assert.equal(maximumDepth, 1); assert.equal(actual, 'zh-CN'); assert.equal(L.issue, '');
});
test('both preferred-language and resource callbacks cannot restore an obsolete system choice during explicit save', async () => {
  await ready(); calls = []; await L.save('en-US', () => true); await drain();
  assert.deepEqual(calls, [['preferred', 'en-US'], ['apply', 'en-US']]); assert.equal(actual, 'en-US'); assert.equal(preferred, 'en-US'); assert.equal(disk(), 'en-US'); assert.equal(L.snapshot(), 'en-US');
});
test('an actual OS locale change during native application is reconciled after the acknowledgement', async () => {
  changeDuringApply = 'fr-FR'; await ready();
  assert.deepEqual(calls, [['apply', 'zh-CN'], ['apply', 'fr-FR']]); assert.equal(actual, 'fr-FR'); assert.equal(maximumDepth, 1); assert.equal(L.snapshot(), 'system');
});
test('switching an explicit choice back to system coalesces callbacks against the committed choice', async () => {
  await ready(); await L.save('en-US', () => true); await drain(); calls = []; system = 'de-DE';
  await L.save('system', () => true); await drain(); assert.deepEqual(calls, [['preferred', 'default'], ['apply', 'de-DE']]); assert.equal(actual, 'de-DE'); assert.equal(L.snapshot(), 'system');
});
test('failed native resource application preserves the confirmation and permits a later retry', async () => {
  failApply = 1; await assert.rejects(() => L.attach(context), /ui_language_apply_failed/); await drain();
  await ready(); assert.equal(actual, 'zh-CN'); assert.equal(L.applied, 'zh-CN'); assert.equal(L.updatingNative, false);
});
test('preferred-language failure restores the old record and releases the native reentry guard', async () => {
  await ready(); failPreferred = 1; await assert.rejects(() => L.save('en-US', () => true), /ui_language_save_failed/); await drain();
  assert.equal(L.snapshot(), 'system'); assert.equal(disk(), ''); assert.equal(actual, 'zh-CN'); assert.equal(preferred, 'default');
  await L.save('sv-SE', () => true); await drain(); assert.equal(actual, 'sv-SE'); assert.equal(preferred, 'sv-SE'); assert.equal(L.updatingNative, false);
});
test('resource failure compensates both native settings without recursive configuration publication', async () => {
  await ready(); failApply = 1; await assert.rejects(() => L.save('en-US', () => true), /ui_language_save_failed/); await drain();
  assert.equal(L.snapshot(), 'system'); assert.equal(disk(), ''); assert.equal(preferred, 'default'); assert.equal(actual, 'zh-CN'); assert.equal(maximumDepth, 1);
});
test('overlapping saved choices finish without self-dependent queued refreshes', async () => {
  await ready(); const pending = h.deferred(); prefs.state.flushWait = pending.promise;
  const first = L.save('en-US', () => true), second = L.save('fr-FR', () => true); await tick(); pending.resolve();
  await Promise.all([first, second]); await drain(); assert.equal(actual, 'fr-FR'); assert.equal(disk(), 'fr-FR'); assert.equal(L.snapshot(), 'fr-FR'); assert.equal(maximumDepth, 1);
});
test('ordinary color/font configuration notifications do not reapply the confirmed language', async () => {
  await ready(); const count = calls.length; for (let i = 0; i < 100; i++) L.systemChanged(); await drain(); assert.equal(calls.length, count);
});
(async () => { for (const [name, run] of tests) { reset(); await run(); console.log('PASS ' + name); } console.log(`${tests.length} language configuration reentry regressions passed. Native SDK event delivery remains separately verified.`); })().catch(error => { console.error(error); process.exitCode = 1; });
