// Locale policy and real durable preference transactions; glyphs and RTL layout need native evidence.
const assert = require('node:assert/strict');
const fs = require('node:fs'), path = require('node:path');
const h = require('./feature-regression.test.cjs');
const prefs = require('./preferences-platform.cjs').install(h.platform, h.directory);
const { LanguagePreferences: L } = h.load('service/LanguagePreferences.ets');
const { effectiveUiLanguage, validUiLanguage, UI_LANGUAGES, uiLanguageCaption } = h.load('utils/UiLanguage.ts');
const tests = [], test = (name, run) => tests.push([name, run]);
let locale, preferred, failApply; const calls = [];
const context = { ...h.context, getApplicationContext: () => ({ setLanguage(value) {
  calls.push(value); if (failApply-- > 0) throw Error('native configuration failed');
} }) };
Object.assign(h.platform.get('@ohos.i18n').System, {
  getSystemLocale: () => locale, getAppPreferredLanguage: () => preferred,
  setAppPreferredLanguage: value => { preferred = value; }
});
function reset() {
  h.reset(); prefs.reset(); fs.rmSync(path.join(h.directory, 'ui_language.fixture.json'), { force: true });
  Object.assign(L, { context: undefined, store: undefined, loading: undefined, writes: Promise.resolve(),
    value: 'system', persisted: '', applied: '', issue: '' });
  locale = 'en-US'; preferred = 'default'; failApply = 0; calls.length = 0;
}
const read = p => JSON.parse(fs.readFileSync(p)).string;
const disk = () => JSON.parse(fs.readFileSync(path.join(h.directory, 'ui_language.fixture.json')));
test('Hebrew appends a single canonical choice without replacing the legacy Android locale identity', () => {
  assert.deepEqual(Array.from(UI_LANGUAGES), ['system', 'zh-CN', 'zh-TW', 'en-US', 'fr-FR', 'es-ES', 'de-DE', 'it-IT', 'pt-PT', 'pt-BR', 'ko-KR', 'ru-RU', 'pl-PL', 'he-IL', 'nl-NL', 'sv-SE','es-419','es-MX','cs-CZ','uk-UA','bg-BG','hu-HU','sk-SK','vi-VN','sl-SI','ro-RO','yue']);
  assert.equal(validUiLanguage('he-IL'), true); assert.equal(uiLanguageCaption('he-IL', 'System'), 'עברית');
  for (const value of ['he', 'iw', 'iw-IL', 'he_IL', 'HE-IL', 'he-Hebr-IL', ' he-IL', '../he-IL']) assert.equal(validUiLanguage(value), false, value);
});
test('modern he and legacy iw system aliases select Hebrew resources across compatible regions and extensions', () => {
  for (const value of ['he', 'iw', 'he-IL', 'iw_IL', ' HE_hebr_il ', 'iw-Hebr', 'he-US', 'he-001', 'he-IL-u-nu-latn', 'iw-IL-x-US', 'he-u-ca-hebrew']) assert.equal(effectiveUiLanguage('system', value), 'he-IL', value);
  for (const value of ['heb', 'he-Latn-IL', 'iw-Cyrl', 'he--IL', 'he-', 'he-ISR', 'he/he-IL', 'en-IL', 'ar-IL', 'he-IL-abcdefghi']) assert.equal(effectiveUiLanguage('system', value), 'en-US', value);
  assert.equal(effectiveUiLanguage('he-IL', 'en-US'), 'he-IL');
});
test('all622 Hebrew UI strings are complete with independent formatting and newline contracts', () => {
  const he = read('entry/src/main/resources/he_IL/element/string.json');
  const base = read('entry/src/main/resources/base/element/string.json');
  const en = new Map(read('entry/src/main/resources/en_US/element/string.json').map(r => [r.name, r.value]));
  assert.equal(he.length, 622); assert.equal(new Set(he.map(r => r.name)).size, 622);
  assert.deepEqual(he.map(r => r.name).sort(), base.map(r => r.name).sort());
  for (const r of he) {
    const source = en.get(r.name); assert.ok(r.value.trim(), r.name);
    assert.deepEqual(r.value.match(/%(?:\d+\$)?[dsf%]/g), source.match(/%(?:\d+\$)?[dsf%]/g), r.name);
    assert.equal(r.value.split('\n').length, source.split('\n').length, r.name);
    assert.ok(!/[\u3400-\u9fff\u202a-\u202e\u2066-\u2069]/.test(r.value), r.name);
    if (!['download_tab_count', 'mpv_audio_ohaudio', 'mpv_audio_opensles', 'version', 'subtitle_chip'].includes(r.name)) { assert.match(r.value, /[\u05d0-\u05ea]/, r.name); assert.notEqual(r.value, source, r.name); }
  }
  assert.deepEqual(read('AppScope/resources/he_IL/element/string.json'), [{ name: 'app_name', value: 'CineIsle' }]);
});
test('Hebrew preserves deletion ownership, retained data and unconfirmed system-wide effects', () => {
  const he = Object.fromEntries(read('entry/src/main/resources/he_IL/element/string.json').map(r => [r.name, r.value]));
  assert.equal(he.settings, 'הגדרות'); assert.equal(he.username, 'שם משתמש'); assert.equal(he.play, 'הפעלה');
  assert.match(he.server_delete_confirm, /לצמיתות/); assert.match(he.server_delete_confirm, /כל המשתמשים/); assert.match(he.server_delete_confirm, /יישמרו/);
  assert.match(he.remove_account_confirm, /רק את פרטי הגישה/); assert.match(he.remove_account_confirm, /תוכן השרת לא יימחק/);
  assert.match(he.download_location_hint, /הסרת היישום מוחקת אותם/);
  assert.match(he.change_queued_blocked, /לא אושרו בשרת/); assert.match(he.change_queued_blocked, /האוטומטיות הושהו/);
  assert.match(he.caption_scope, /יישומים אחרים/); assert.match(he.caption_scope, /משליכה את הטיוטה/);
  assert.match(he.caption_color_hint, /#RRGGBB/); assert.match(he.caption_color_hint, /#AARRGGBB/);
  assert.match(he.ui_language_hint, /עברית/); assert.match(he.ui_language_hint, /רק את הממשק/);
});
test('explicit Hebrew persists its canonical token and survives cold reconstruction with another system locale', async () => {
  await L.attach(context); await L.save('he-IL', () => true);
  assert.deepEqual(disk(), { choice_v1: 'he-IL' }); assert.equal(preferred, 'he-IL'); assert.equal(calls.at(-1), 'he-IL');
  prefs.state.instances.clear(); Object.assign(L, { store: undefined, loading: undefined, value: 'system', persisted: '', applied: '' });
  locale = 'zh-Hans-CN'; await L.attach(context); assert.equal(L.snapshot(), 'he-IL'); assert.equal(calls.at(-1), 'he-IL');
  const count = calls.length; locale = 'pl-PL'; L.systemChanged(); assert.equal(calls.length, count);
});
test('system following crosses iw, he and English without changing stored preference or OS locale', async () => {
  locale = 'iw-Hebr-IL'; await L.attach(context); assert.equal(calls.at(-1), 'he-IL');
  locale = 'he-US'; L.systemChanged(); assert.equal(calls.at(-1), 'he-IL');
  locale = 'en-GB'; L.systemChanged(); assert.equal(calls.at(-1), 'en-US');
  assert.equal(L.snapshot(), 'system'); assert.equal(preferred, 'default'); assert.equal(prefs.state.calls.some(r => r[0] === 'put'), false);
});
test('Hebrew native apply failure restores the confirmed English token and locale', async () => {
  await L.attach(context); await L.save('en-US', () => true); failApply = 1;
  await assert.rejects(L.save('he-IL', () => true), /ui_language_save_failed/);
  assert.equal(L.snapshot(), 'en-US'); assert.equal(disk().choice_v1, 'en-US'); assert.equal(preferred, 'en-US'); assert.equal(calls.at(-1), 'en-US');
});
test('revoked page ownership during Hebrew persistence restores the previous durable language', async () => {
  await L.attach(context); await L.save('en-US', () => true);
  let owner = true; const gate = h.deferred(); prefs.state.flushWait = gate.promise;
  const pending = L.save('he-IL', () => owner); await new Promise(setImmediate); owner = false; gate.resolve();
  await assert.rejects(pending, /ui_language_cancelled/);
  assert.equal(L.snapshot(), 'en-US'); assert.equal(disk().choice_v1, 'en-US'); assert.equal(preferred, 'en-US');
});
test('legacy iw is accepted only as system input and cannot bypass durable preference validation', async () => {
  const store = await prefs.api.getPreferences(context, { name: 'ui_language' }); await store.put('choice_v1', 'iw-IL'); await store.flush();
  await assert.rejects(L.attach(context), /ui_language_invalid/); assert.equal(disk().choice_v1, 'iw-IL');
  await L.save('he-IL', () => true); assert.equal(disk().choice_v1, 'he-IL'); assert.equal(L.snapshot(), 'he-IL');
});
(async () => {
  for (const [name, run] of tests) { reset(); await run(); console.log('PASS ' + name); }
  console.log(`${tests.length} Hebrew language regressions passed. Native locale, glyphs and RTL layout require separate acceptance.`);
})().catch(error => { console.error(error); process.exitCode = 1; });
