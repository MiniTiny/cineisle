// Actual global store and SDK-compiled shared fields; fixtures do not prove native layout/durability.
const assert = require('node:assert/strict');
const h = require('./player-regression.test.cjs');
const { PlaybackPreferenceStore } = h.load('service/PlaybackPreferenceStore.ets');
const preference = (audio = '', subtitle = '', off = false) => ({ version: 1, audioLanguage: audio, subtitleLanguage: subtitle, subtitlesOff: off });
const tests = [], test = (name, action) => tests.push([name, action]);
test('a cancelled settings owner cannot enter the shared store write queue', async () => {
  const store = new PlaybackPreferenceStore(); await store.load({ filesDir: h.directory });
  await assert.rejects(store.save(preference('wel', 'swe'), () => false), /playback_preferences_cancelled/);
  assert.deepEqual(store.snapshot(), preference());
  assert.equal(h.preferencesPlatform.state.calls.filter(x => x[0] === 'put').length, 0);
});
const reference = require('./fixtures/settings-media-languages-android.json');
const { MEDIA_LANGUAGE_CODES, mediaLanguageChoice, mediaLanguageIndex } = h.load('utils/MediaLanguageOptions.ts');
test('all fixed phone choices retain their original order and stable ISO values', () => {
  assert.equal(reference.fixedAndroid, '225fba7cb5ad68865986a96e4b62d883c1d987a0');
  assert.equal(reference.choices.length, 185); assert.equal(reference.choices[0][0], 'null');
  assert.deepEqual(Array.from(MEDIA_LANGUAGE_CODES), reference.choices.slice(1).map(row => row[0]));
  assert.equal(mediaLanguageChoice(0), '');
  for (let index = 1; index < reference.choices.length; index++) {
    assert.equal(mediaLanguageChoice(index), reference.choices[index][0]);
    assert.equal(mediaLanguageIndex(reference.choices[index][0]), index);
  }
  for (const bad of [-1, 185, .5, NaN, Infinity]) assert.equal(mediaLanguageChoice(bad), undefined);
  assert.equal(mediaLanguageIndex(''), 0);
  for (const custom of ['zh-Hant', 'qaa-XX', 'cy-GB']) assert.equal(mediaLanguageIndex(custom), 185);
});
test('all 26 locale packs match the independent baseline with discovery replacements and delivered messages', () => {
  const fs = require('node:fs'), path = require('node:path');
  const replacements = new Map([['discovery_reason', 'discovery_unwatched'], ['discovery_recent', 'discovery_followed_actors']]);
  const baseline = reference.originalResourceKeys.map(key => replacements.get(key) ?? key);
  const expected = [...baseline, 'playback_language_default', 'playback_language_custom', 'playback_language_settings_saved', 'download_target_version','download_choose_version','download_defaults_hint','download_choice_save_failed','download_failure_space','download_failure_storage','download_failure_server','download_failure_unknown','download_waiting','download_paused','player_system_volume','player_system_volume_hint','season_number','download_status_refresh_failed','catalog_sync_queued','catalog_sync_running','catalog_sync_waiting','catalog_sync_paused','catalog_sync_exhausted','catalog_sync_auth_required','catalog_sync_state_invalid','catalog_sync_storage_failed','catalog_sync_schedule_unavailable','catalog_sync_reset','catalog_sync_reset_confirm','catalog_sync_reset_done','search_clear_history','sync_summary','sync_summary_detail','sync_summary_legacy','actor_roles','actor_roles_source','actor_roles_empty','actor_overview_expand','actor_overview_collapse','select_none','batch_download_mobile_confirm','batch_download_roaming_confirm','download_mobile_confirm','download_roaming_confirm','server_continue_as','error_details','share_error_details','share_open_failed','search_error_unknown','search_error_report','read_error_unknown','read_error_report','favorites_cached_count','favorites_refresh_retry','login_rejected','episode_missing','sync_changes_active','sync_changes_done','player_rewind_step','player_forward_step','player_playback_speed','player_selected_choice','switch_server_user','add_server_user','add_server_address','switch_server','add_server','connect_server','server_product_invalid','server_version_unsupported','actor_tag_summary','actor_insufficient','actor_clear_filter', 'actor_followed','actor_tag_crime','actor_tag_mystery','actor_tag_thriller','actor_tag_comedy','actor_tag_action','actor_tag_romance','actor_tag_scifi','actor_tag_fantasy','actor_tag_family','actor_tag_horror','home_go_online','sync_background_summary','artwork_poster','artwork_backdrop','artwork_still','artwork_portrait'].sort();
  const root = path.resolve(__dirname, '../entry/src/main/resources'); let count = 0;
  for (const locale of fs.readdirSync(root)) {
    const p = path.join(root, locale, 'element/string.json'); if (!fs.existsSync(p)) continue;
    const rows = JSON.parse(fs.readFileSync(p, 'utf8')).string; assert.equal(rows.length, 711); assert.equal(new Set(rows.map(x => x.name)).size, 711);
    const messages = Object.fromEntries(rows.map(row => [row.name, row.value]));
    assert.ok(messages.discovery_unwatched.trim(), locale);
    assert.equal(messages.discovery_followed_actors.split('%s').length, 2, locale);
    assert.deepEqual(rows.map(x => x.name).sort(), expected, locale); for (const key of expected.slice().filter(x => x.startsWith('playback_language_'))) assert.ok(rows.find(x => x.name === key).value.trim()); count++;
  }
  assert.equal(count, 26);
});
test('a queued settings write rechecks ownership after an earlier writer completes', async () => {
  const store = new PlaybackPreferenceStore(); await store.load({ filesDir: h.directory });
  const gate = h.deferred(); h.preferencesPlatform.state.flushWait = gate.promise;
  const first = store.save(preference('en')); await h.settle(); let allowed = true;
  const second = store.save(preference('wel'), () => allowed); const rejection = assert.rejects(second, /cancelled/);
  allowed = false; gate.resolve(); await first; await rejection;
  assert.deepEqual(store.snapshot(), preference('en'));
  assert.equal(h.preferencesPlatform.state.calls.filter(x => x[0] === 'put').length, 1);
});
test('ownership lost during flush restores the exact prior durable value before the next writer', async () => {
  const store = new PlaybackPreferenceStore(); await store.load({ filesDir: h.directory }); await store.save(preference('en', 'ja'));
  const native = [...h.preferencesPlatform.state.instances.values()][0], raw = native.values.settings_v1;
  const gate = h.deferred(); h.preferencesPlatform.state.flushWait = gate.promise; let allowed = true;
  const pending = store.save(preference('wel', 'swe', true), () => allowed); const rejection = assert.rejects(pending, /cancelled/);
  await h.settle(); allowed = false; gate.resolve(); await rejection;
  assert.equal(native.values.settings_v1, raw); assert.deepEqual(store.snapshot(), preference('en', 'ja')); assert.equal(store.issue, '');
  await store.save(preference('fr')); assert.deepEqual(store.snapshot(), preference('fr'));
});
test('ownership lost during put prevents a stale flush and restores the prior durable value', async () => {
  const store = new PlaybackPreferenceStore(); await store.load({ filesDir: h.directory }); await store.save(preference('en'));
  const native = [...h.preferencesPlatform.state.instances.values()][0], originalPut = native.put.bind(native), gate = h.deferred(); let first = true, allowed = true;
  native.put = async (...args) => { await originalPut(...args); if (first) { first = false; await gate.promise; } };
  const pending = store.save(preference('wel'), () => allowed), rejection = assert.rejects(pending, /cancelled/);
  await h.settle(); allowed = false; gate.resolve(); await rejection;
  assert.deepEqual(store.snapshot(), preference('en')); assert.equal(JSON.parse(native.values.settings_v1).audioLanguage, 'en');
});
test('a failed cancellation rollback retains the existing restore-failure identity', async () => {
  const store = new PlaybackPreferenceStore(); await store.load({ filesDir: h.directory }); await store.save(preference('en'));
  const gate = h.deferred(); h.preferencesPlatform.state.flushWait = gate.promise; let allowed = true;
  const pending = store.save(preference('wel'), () => allowed), rejection = assert.rejects(pending, /playback_preferences_restore_failed/);
  await h.settle(); allowed = false; h.preferencesPlatform.state.failFlush = 2; gate.resolve(); await rejection;
  assert.deepEqual(store.snapshot(), preference('en')); assert.equal(store.issue, 'playback_preferences_restore_failed');
});
test('the existing unguarded Player writer still commits durably when its page goes away', async () => {
  const store = new PlaybackPreferenceStore(); await store.load({ filesDir: h.directory });
  const gate = h.deferred(); h.preferencesPlatform.state.flushWait = gate.promise; const pending = store.save(preference('wel'));
  await h.settle(); gate.resolve(); await pending; assert.deepEqual(store.snapshot(), preference('wel'));
});
let forms;
function settings(props = {}, scale = 1) {
  forms ??= require('./brand-forms.test.cjs');
  return forms.render('Settings', { deviceVisible: true, mediaKnown: true, ...props }, scale);
}
function selector(f, kind) { return forms.flat(f.roots).find(n => n.type === 'Select' && n.attrs.accessibilityText?.[0] === 'app.string.preferred_' + kind + '_language'); }
function input(f, kind) { return forms.flat(f.roots).find(n => n.type === 'TextInput' && n.attrs.accessibilityText?.[0] === 'app.string.preferred_' + kind + '_language'); }
for (const [width, height, scale] of [[320, 640, 1], [360, 740, 2], [760, 280, 1], [760, 280, 2]]) test(`actual settings fields remain scrollable at ${width}/${height}/${scale}`, () => {
  const f = settings({ viewportWidth: width, viewportHeight: height }, scale), rows = forms.flat(f.roots), scroll = rows.find(n => n.type === 'Scroll');
  for (const kind of ['audio', 'subtitle']) {
    const node = selector(f, kind); assert.ok(node); assert.equal(node.args[0].length, 186); assert.equal(node.attrs.width[0], '100%');
    assert.equal(node.attrs.height[0], scale === 1 ? 40 : 80); assert.ok(forms.flat(scroll.children).includes(node)); assert.equal(node.attrs.enabled[0], true);
    assert.equal(input(f, kind).attrs.maxLength[0], 63); assert.equal(input(f, kind).attrs.type[0], 0);
  }
});
test('large-font choice captions remain fully available outside the native single-line selector', () => {
  const f = settings({ mediaAudio: 'wel' }, 2), rows = forms.flat(f.roots), picker = selector(f, 'audio');
  const caption = rows.find(n => n.type === 'Text' && n.args[0] === picker.attrs.value[0]);
  assert.ok(caption); assert.equal(caption.attrs.width[0], '100%'); assert.equal(caption.attrs.maxLines, undefined);
});
test('every selector row routes its independent fixed ISO value through the real callback', () => {
  const f = settings();
  for (let index = 0; index < 185; index++) for (const kind of ['audio', 'subtitle']) {
    selector(f, kind).attrs.onSelect[0](index); assert.equal(f.view[kind === 'audio' ? 'mediaAudio' : 'mediaSubtitle'], index === 0 ? '' : reference.choices[index][0]);
  }
});
test('custom tags survive opening and changing the custom row, and malformed callbacks cannot erase them', () => {
  const f = settings({ mediaAudio: 'zh-Hant', mediaSubtitle: 'qaa-XX' });
  assert.equal(selector(f, 'audio').attrs.selected[0], 185); assert.equal(input(f, 'audio').args[0].text, 'zh-Hant');
  for (const index of [185, -1, 186, NaN, .5]) { selector(f, 'audio').attrs.onSelect[0](index); selector(f, 'subtitle').attrs.onSelect[0](index); }
  assert.equal(f.view.mediaAudio, 'zh-Hant'); assert.equal(f.view.mediaSubtitle, 'qaa-XX');
});
test('save uses the global store, preserves canonical results and reports next-playback semantics', async () => {
  const store = new PlaybackPreferenceStore(); await store.load({ filesDir: h.directory });
  const f = settings({ mediaStore: store, mediaAudio: ' SWE ', mediaSubtitle: 'wel', mediaOff: true });
  await forms.button(f, 'save').attrs.onClick[0]();
  assert.deepEqual(store.snapshot(), preference('sv', 'wel', true)); assert.equal(f.view.mediaAudio, 'sv');
  assert.equal(f.view.mediaMessage, 'playback_language_settings_saved'); assert.equal(f.view.mediaBusy, false);
  const p = new h.Player(); h.AppService.playbackPreferences = store; h.setRoute(h.route()); p.aboutToAppear();
  assert.equal(p.audioLanguage, 'sv'); assert.equal(p.subtitleLanguage, 'wel'); assert.equal(p.subtitlesOff, true); p.aboutToDisappear(); await h.settle();
});
test('reset persists existing media defaults instead of changing the interface language', async () => {
  const store = new PlaybackPreferenceStore(); await store.load({ filesDir: h.directory }); await store.save(preference('wel', 'swe', true));
  const f = settings({ mediaStore: store, mediaAudio: 'wel', mediaSubtitle: 'swe', mediaOff: true, languageDraft: 'sv-SE' });
  await forms.button(f, 'reset_playback_preferences').attrs.onClick[0](); assert.deepEqual(store.snapshot(), preference());
  assert.equal(f.view.mediaOff, false); assert.equal(f.view.languageDraft, 'sv-SE');
});
test('invalid input and a failed flush retain the draft and old durable settings for retry', async () => {
  const store = new PlaybackPreferenceStore(); await store.load({ filesDir: h.directory }); await store.save(preference('en'));
  const f = settings({ mediaStore: store, mediaAudio: 'English' }); await f.view.saveMediaLanguages();
  assert.equal(f.view.mediaMessage, 'playback_language_invalid'); assert.deepEqual(store.snapshot(), preference('en'));
  f.view.mediaAudio = 'wel'; h.preferencesPlatform.state.failFlush = 1; await f.view.saveMediaLanguages();
  assert.equal(f.view.mediaMessage, 'playback_preferences_save_failed'); assert.equal(f.view.mediaAudio, 'wel'); assert.deepEqual(store.snapshot(), preference('en'));
  await f.view.saveMediaLanguages(); assert.deepEqual(store.snapshot(), preference('wel'));
});
for (const action of ['hide', 'PIN', 'account']) test('a pending real settings save rolls back after ' + action, async () => {
  const store = new PlaybackPreferenceStore(); await store.load({ filesDir: h.directory }); await store.save(preference('en'));
  const gate = h.deferred(); h.preferencesPlatform.state.flushWait = gate.promise;
  const f = settings({ mediaStore: store, mediaAudio: 'wel' }); const pending = f.view.saveMediaLanguages(); await h.settle();
  if (action === 'hide') f.view.onPageHide(); else if (action === 'PIN') { f.view.locked = true; f.view.deviceLockChanged(); } else f.AppService.client = { session: { userId: 'other' } };
  gate.resolve(); await pending; assert.deepEqual(store.snapshot(), preference('en')); assert.equal(f.view.mediaMessage, '');
  const draft = f.view.mediaAudio; input(f, 'audio').attrs.onChange[0]('fr'); assert.equal(f.view.mediaAudio, draft);
});
test('overlapping submit is deduplicated and subtitle-off disables editing without dropping the draft', async () => {
  const gate = h.deferred(); let saves = 0; const f = settings({ mediaSubtitle: 'wel', mediaOff: true, mediaStore: { async save(v) { saves++; await gate.promise; return v; } } });
  assert.equal(input(f, 'subtitle').attrs.enabled[0], false); assert.equal(selector(f, 'subtitle').attrs.enabled[0], false);
  input(f, 'subtitle').attrs.onChange[0]('fr'); selector(f, 'subtitle').attrs.onSelect[0](1); assert.equal(f.view.mediaSubtitle, 'wel');
  const first = f.view.saveMediaLanguages(); await f.view.saveMediaLanguages(); assert.equal(saves, 1); gate.resolve(); await first;
});
test('a failed settings load disables saving and reopening retries without replacing unrelated UI language', async () => {
  let count = 0; const value = preference('wel', 'zh-Hant');
  const f = settings({ mediaKnown: false, languageDraft: 'sv-SE', mediaStore: { issue: '', snapshot: () => value, async load() { if (count++ === 0) throw Error('playback_preferences_load_failed'); } } });
  await f.view.loadMediaLanguages(); assert.equal(f.view.mediaKnown, false); assert.equal(f.view.mediaMessage, 'playback_preferences_load_failed');
  await f.view.loadMediaLanguages(); assert.equal(f.view.mediaKnown, true); assert.equal(f.view.mediaAudio, 'wel'); assert.equal(f.view.mediaSubtitle, 'zh-Hant'); assert.equal(f.view.languageDraft, 'sv-SE');
});
test('the shared editor keeps the existing Player custom-input surface and save/apply button', () => {
  forms ??= require('./brand-forms.test.cjs'); const f = forms.render('Player', { options: true, audioLanguage: 'zh-Hant', subtitleLanguage: 'wel' });
  assert.ok(input(f, 'audio')); assert.equal(input(f, 'audio').args[0].text, 'zh-Hant'); assert.equal(selector(f, 'audio'), undefined);
  assert.ok(forms.button(f, 'save_playback_preferences'));
});
(async () => {
  for (const [name, action] of tests) { h.reset(); h.preferencesPlatform.reset(); await action(); console.log('PASS ' + name); }
  console.log(`${tests.length} settings media language regressions passed. SDK/Preferences fixtures do not prove native UI or physical audio.`);
})().catch(error => { console.error(error); process.exitCode = 1; });
