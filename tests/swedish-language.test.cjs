// Actual policy and preference service; native wording/glyph/layout acceptance remains separate.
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
  locale = 'he-IL'; preferred = 'default'; failApply = 0; calls.length = 0;
}
const read = p => JSON.parse(fs.readFileSync(p)).string;
const disk = () => JSON.parse(fs.readFileSync(path.join(h.directory, 'ui_language.fixture.json')));
test('Swedish appends one canonical choice and preserves every previously delivered language position', () => {
  assert.deepEqual(Array.from(UI_LANGUAGES), ['system', 'zh-CN', 'zh-TW', 'en-US', 'fr-FR', 'es-ES', 'de-DE', 'it-IT', 'pt-PT', 'pt-BR', 'ko-KR', 'ru-RU', 'pl-PL', 'he-IL', 'nl-NL', 'sv-SE','es-419','es-MX','cs-CZ','uk-UA','bg-BG','hu-HU','sk-SK','vi-VN','sl-SI','ro-RO','yue']);
  assert.equal(validUiLanguage('sv-SE'), true); assert.equal(uiLanguageCaption('sv-SE', 'System'), 'Svenska');
  for (const value of ['sv', 'sv-FI', 'sv_SE', 'SV-SE', 'sv-Latn-SE', ' sv-SE', '../sv-SE']) assert.equal(validUiLanguage(value), false, value);
});
test('system Swedish regions use the Latin pack while incompatible scripts and malformed tags use English', () => {
  for (const value of ['sv', 'sv-SE', 'sv_FI', ' SV_latn_se ', 'sv-Latn', 'sv-AX', 'sv-EE', 'sv-001', 'sv-FI-u-nu-latn', 'sv-SE-x-FI', 'sv-u-co-phonebk']) assert.equal(effectiveUiLanguage('system', value), 'sv-SE', value);
  for (const value of ['swe', 'sv-Arab-SE', 'sv-Cyrl-FI', 'sv--SE', 'sv-', 'sv-SWE', 'sv/sv-SE', 'en-SE', 'sv-SE-abcdefghi']) assert.equal(effectiveUiLanguage('system', value), 'en-US', value);
  assert.equal(effectiveUiLanguage('sv-SE', 'he-IL'), 'sv-SE');
});
test('all Swedish strings preserve keys, placeholders, newlines and proper technical names', () => {
  const sv = read('entry/src/main/resources/sv_SE/element/string.json');
  const base = read('entry/src/main/resources/base/element/string.json');
  const en = new Map(read('entry/src/main/resources/en_US/element/string.json').map(r => [r.name, r.value]));
  assert.equal(sv.length, 707); assert.equal(new Set(sv.map(r => r.name)).size, 707);
  assert.deepEqual(sv.map(r => r.name).sort(), base.map(r => r.name).sort());
  const technical = /\b(?:Jellyfin|CineIsle|HarmonyOS|OpenHarmony|Intro Skipper|Quick Connect|Jellyscrub|SRT|ASS|SSA|BIF|HTTP|HTTPS|API|AMOLED|MB|MiB|Wi-Fi|PiP|MPV)\b/g;
  const tokens = value => (value.match(technical) || []).sort();
  const conventional = ['download_tab_count', 'mpv_audio_ohaudio', 'mpv_audio_opensles', 'version', 'media_video', 'subtitle_chip', 'detail_video', 'runtime_minutes', 'source_number', 'trailer', 'ok', 'favorite_genre', 'actor_tag_thriller', 'actor_tag_action', 'actor_tag_scifi', 'actor_tag_fantasy'];
  for (const r of sv) {
    const source = en.get(r.name); assert.ok(r.value.trim(), r.name); assert.ok(!/[\u3400-\u9fff\u202a-\u202e]/.test(r.value), r.name);
    assert.deepEqual(r.value.match(/%(?:\d+\$)?[dsf%]/g), source.match(/%(?:\d+\$)?[dsf%]/g), r.name);
    assert.equal(r.value.split('\n').length, source.split('\n').length, r.name); assert.deepEqual(tokens(r.value), tokens(source), r.name);
    if (!conventional.includes(r.name)) assert.notEqual(r.value, source, r.name);
  }
  assert.deepEqual(read('AppScope/resources/sv_SE/element/string.json'), [{ name: 'app_name', value: 'CineIsle' }]);
});
test('Swedish copy preserves destructive scope, local retention and unconfirmed side effects', () => {
  const sv = Object.fromEntries(read('entry/src/main/resources/sv_SE/element/string.json').map(r => [r.name, r.value]));
  assert.equal(sv.settings, 'Inställningar'); assert.equal(sv.username, 'Användarnamn'); assert.equal(sv.play, 'Spela');
  assert.equal(sv.tab_recommend, 'Förslag'); assert.equal(sv.tab_actors, 'Aktörer'); // Complete words selected after measured native 2x clipping.
  assert.match(sv.server_delete_confirm, /permanent/); assert.match(sv.server_delete_confirm, /alla användare/); assert.match(sv.server_delete_confirm, /behålls/);
  assert.match(sv.remove_account_confirm, /endast bort de lokalt sparade/); assert.match(sv.remove_account_confirm, /Serverinnehåll tas inte bort/);
  assert.match(sv.download_location_hint, /avinstalleras/); assert.match(sv.download_location_hint, /Filerna tas bort/);
  assert.match(sv.change_queued_blocked, /inte bekräftade av servern/); assert.match(sv.change_queued_blocked, /uppladdningar har pausats/);
  assert.match(sv.caption_scope, /andra appar/); assert.match(sv.caption_scope, /kastas utkastet/);
  assert.match(sv.ui_language_hint, /svenska/); assert.match(sv.ui_language_hint, /endast gränssnittet/); assert.match(sv.ui_language_hint, /är separata/);
});
test('Swedish playback copy distinguishes seeking, library search and intro time intervals', () => {
  const sv = Object.fromEntries(read('entry/src/main/resources/sv_SE/element/string.json').map(r => [r.name, r.value]));
  for (const key of ['gesture_hint', 'player_seek_gesture']) {
    assert.match(sv[key], /spola/); assert.doesNotMatch(sv[key], /sök/);
  }
  for (const key of ['player_trickplay', 'player_trickplay_save_failed']) {
    assert.match(sv[key], /miniatyrbilder vid spolning/i); assert.doesNotMatch(sv[key], /sök/);
  }
  assert.match(sv.player_intro_hint, /tidsintervallen/);
  assert.match(sv.player_intro_hint, /Intro Skipper/); assert.doesNotMatch(sv.player_intro_hint, /avsnitt/);
  assert.equal(sv.next_episode, 'Nästa avsnitt'); assert.equal(sv.search_action, 'Sök');
  assert.equal(sv.search_hint, 'Sök efter filmer, serier eller avsnitt');
});
test('explicit Swedish persists globally and survives cold reconstruction and later system changes', async () => {
  await L.attach(context); await L.save('sv-SE', () => true);
  assert.deepEqual(disk(), { choice_v1: 'sv-SE' }); assert.equal(preferred, 'sv-SE'); assert.equal(calls.at(-1), 'sv-SE');
  prefs.state.instances.clear(); Object.assign(L, { store: undefined, loading: undefined, value: 'system', persisted: '', applied: '' });
  locale = 'pl-PL'; await L.attach(context); assert.equal(L.snapshot(), 'sv-SE'); assert.equal(calls.at(-1), 'sv-SE');
  const count = calls.length; locale = 'en-US'; L.systemChanged(); assert.equal(calls.length, count);
});
test('system following crosses Finland Swedish and English without rewriting the saved choice', async () => {
  locale = 'sv-Latn-FI'; await L.attach(context); assert.equal(calls.at(-1), 'sv-SE');
  locale = 'en-GB'; L.systemChanged(); assert.equal(calls.at(-1), 'en-US');
  assert.equal(L.snapshot(), 'system'); assert.equal(preferred, 'default'); assert.equal(prefs.state.calls.some(r => r[0] === 'put'), false);
});
test('failed native Swedish application restores the last confirmed English token and locale', async () => {
  await L.attach(context); await L.save('en-US', () => true); failApply = 1;
  await assert.rejects(L.save('sv-SE', () => true), /ui_language_save_failed/);
  assert.equal(L.snapshot(), 'en-US'); assert.equal(disk().choice_v1, 'en-US'); assert.equal(preferred, 'en-US'); assert.equal(calls.at(-1), 'en-US');
});
test('lost page ownership during Swedish persistence cannot publish the new language', async () => {
  await L.attach(context); await L.save('en-US', () => true);
  let owner = true; const gate = h.deferred(); prefs.state.flushWait = gate.promise;
  const pending = L.save('sv-SE', () => owner); await new Promise(setImmediate); owner = false; gate.resolve();
  await assert.rejects(pending, /ui_language_cancelled/);
  assert.equal(L.snapshot(), 'en-US'); assert.equal(disk().choice_v1, 'en-US'); assert.equal(preferred, 'en-US');
});
test('noncanonical saved Swedish token is preserved until the user explicitly repairs it', async () => {
  const store = await prefs.api.getPreferences(context, { name: 'ui_language' }); await store.put('choice_v1', 'sv'); await store.flush();
  await assert.rejects(L.attach(context), /ui_language_invalid/); assert.equal(disk().choice_v1, 'sv');
  await L.save('sv-SE', () => true); assert.equal(disk().choice_v1, 'sv-SE'); assert.equal(L.snapshot(), 'sv-SE');
});
(async () => { for (const [name, run] of tests) { reset(); await run(); console.log('PASS ' + name); }
  console.log(`${tests.length} Swedish language regressions passed. Native system locale, glyphs, wording and layout remain separate acceptance.`);
})().catch(error => { console.error(error); process.exitCode = 1; });
