// The locale routing fixture was captured from fixed Android resources on API34.
// SDK mocks prove policy/persistence only; native translation and layout are separate.
const assert = require('node:assert/strict');
const fs = require('node:fs'), path = require('node:path');
const h = require('./feature-regression.test.cjs');
const prefs = require('./preferences-platform.cjs').install(h.platform, h.directory);
const { LanguagePreferences: L } = h.load('service/LanguagePreferences.ets');
const { effectiveUiLanguage, validUiLanguage, UI_LANGUAGES, uiLanguageCaption } = h.load('utils/UiLanguage.ts');
const reference = require('./fixtures/czech-android-locales.json');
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
test('Czech retains its canonical identity and picker order', () => {
  assert.deepEqual(Array.from(UI_LANGUAGES), ['system','zh-CN','zh-TW','en-US','fr-FR','es-ES','de-DE','it-IT','pt-PT','pt-BR','ko-KR','ru-RU','pl-PL','he-IL','nl-NL','sv-SE','es-419','es-MX','cs-CZ','uk-UA','bg-BG','hu-HU','sk-SK','vi-VN','sl-SI','ro-RO','yue']);
  assert.equal(validUiLanguage('cs-CZ'), true); assert.equal(uiLanguageCaption('cs-CZ', 'System'), 'Čeština');
  for (const value of ['cs','cs-SK','cs_CZ','CS-CZ','cs-Latn-CZ',' cs-CZ','../cs-CZ','cz-CZ']) assert.equal(validUiLanguage(value), false, value);
});
for (const row of reference.cases) test(`fixed Android Czech routing ${row.system}`, () => {
  // The isolated reference omits Slovak; the full app now has its own pack.
  assert.equal(effectiveUiLanguage('system', row.system), row.system === 'sk-SK' ? 'sk-SK' : row.expected);
});
test('Czech handles normalized separators and rejects malformed or incompatible scripts', () => {
  for (const value of [' CS_latn_cz ','cs_Latn_SK','cs-u-nu-latn','cs-CZ-x-SK']) assert.equal(effectiveUiLanguage('system', value), 'cs-CZ', value);
  for (const value of ['ces','cs-Arab','cs-Cyrl-SK','cs--CZ','cs-','cs-CZE','cs/cs-CZ','cs-CZ-abcdefghi']) assert.equal(effectiveUiLanguage('system', value), 'en-US', value);
  assert.equal(effectiveUiLanguage('cs-CZ', 'en-US'), 'cs-CZ');
});
test('all622 Czech strings preserve resource keys, formatting and technical identities', () => {
  const cs = read('entry/src/main/resources/cs_CZ/element/string.json');
  const base = read('entry/src/main/resources/base/element/string.json');
  const en = new Map(read('entry/src/main/resources/en_US/element/string.json').map(r => [r.name,r.value]));
  assert.equal(cs.length, 711); assert.equal(new Set(cs.map(r=>r.name)).size, 711);
  assert.deepEqual(cs.map(r=>r.name).sort(),base.map(r=>r.name).sort());
  const tokens = value => (value.match(/\b(?:Jellyfin|CineIsle|HarmonyOS|OpenHarmony|Intro Skipper|Quick Connect|Jellyscrub|SRT|ASS|SSA|BIF|HTTP|HTTPS|API|AMOLED|MB|MiB|Wi-Fi|PiP|MPV)\b/g)||[]).sort();
  const conventional = ['download_tab_count', 'mpv_audio_ohaudio', 'mpv_audio_opensles', 'version','media_video','subtitle_chip','detail_video','runtime_minutes','source_number','trailer','ok', 'actor_tag_thriller', 'actor_tag_fantasy'];
  for (const r of cs) {
    const source=en.get(r.name); assert.ok(r.value.trim(),r.name);
    assert.ok(!/[\u3400-\u9fff\u202a-\u202e]/.test(r.value),r.name);
    assert.deepEqual(r.value.match(/%(?:\d+\$)?[dsf%]/g),source.match(/%(?:\d+\$)?[dsf%]/g),r.name);
    assert.equal(r.value.split('\n').length,source.split('\n').length,r.name);
    assert.deepEqual(tokens(r.value),tokens(source),r.name);
    if (!conventional.includes(r.name)) assert.notEqual(r.value,source,r.name);
  }
  assert.deepEqual(read('AppScope/resources/cs_CZ/element/string.json'),[{name:'app_name',value:'CineIsle'}]);
});
test('Czech preserves deletion scope, offline retention and unconfirmed operations', () => {
  const cs=Object.fromEntries(read('entry/src/main/resources/cs_CZ/element/string.json').map(r=>[r.name,r.value]));
  assert.equal(cs.settings,'Nastavení');assert.equal(cs.username,'Uživatelské jméno');assert.equal(cs.play,'Přehrát');
  assert.match(cs.server_delete_confirm,/Trvale/);assert.match(cs.server_delete_confirm,/všech uživatelů/);assert.match(cs.server_delete_confirm,/zůstanou zachovány/);
  assert.match(cs.remove_account_confirm,/pouze místně uložené/);assert.match(cs.remove_account_confirm,/Obsah serveru nebude odstraněn/);
  assert.match(cs.download_location_hint,/Odinstalováním/);assert.match(cs.change_queued_blocked,/nepotvrdil/);assert.match(cs.change_queued_blocked,/pozastaveno/);
  assert.match(cs.caption_scope,/ostatní aplikace/);assert.match(cs.caption_scope,/zahodí/);
  assert.match(cs.ui_language_hint,/češtinu/);assert.match(cs.ui_language_hint,/pouze rozhraní/);assert.match(cs.ui_language_hint,/samostatné/);
});
test('explicit Czech survives cold reconstruction and later system changes',async()=>{
  await L.attach(context);await L.save('cs-CZ',()=>true);
  assert.deepEqual(disk(),{choice_v1:'cs-CZ'});assert.equal(preferred,'cs-CZ');assert.equal(calls.at(-1),'cs-CZ');
  prefs.state.instances.clear();Object.assign(L,{store:undefined,loading:undefined,value:'system',persisted:'',applied:''});locale='sk-SK';await L.attach(context);
  assert.equal(L.snapshot(),'cs-CZ');assert.equal(calls.at(-1),'cs-CZ');const count=calls.length;locale='en-US';L.systemChanged();assert.equal(calls.length,count);
});
test('system Czech region changes do not persist a language override',async()=>{
  locale='cs-Latn-SK';await L.attach(context);assert.equal(calls.at(-1),'cs-CZ');locale='en-GB';L.systemChanged();assert.equal(calls.at(-1),'en-US');
  assert.equal(L.snapshot(),'system');assert.equal(preferred,'default');assert.equal(prefs.state.calls.some(r=>r[0]==='put'),false);
});
test('failed native Czech application restores the confirmed language and token',async()=>{
  await L.attach(context);await L.save('en-US',()=>true);failApply=1;await assert.rejects(L.save('cs-CZ',()=>true),/ui_language_save_failed/);
  assert.equal(L.snapshot(),'en-US');assert.equal(disk().choice_v1,'en-US');assert.equal(preferred,'en-US');assert.equal(calls.at(-1),'en-US');
});
test('lost page ownership cannot publish a pending Czech save',async()=>{
  await L.attach(context);await L.save('en-US',()=>true);let owner=true;const gate=h.deferred();prefs.state.flushWait=gate.promise;
  const pending=L.save('cs-CZ',()=>owner);await new Promise(setImmediate);owner=false;gate.resolve();await assert.rejects(pending,/ui_language_cancelled/);
  assert.equal(L.snapshot(),'en-US');assert.equal(disk().choice_v1,'en-US');assert.equal(preferred,'en-US');
});
test('a noncanonical persisted Czech token remains intact until explicit repair',async()=>{
  const store=await prefs.api.getPreferences(context,{name:'ui_language'});await store.put('choice_v1','cs');await store.flush();
  await assert.rejects(L.attach(context),/ui_language_invalid/);assert.equal(disk().choice_v1,'cs');await L.save('cs-CZ',()=>true);assert.equal(disk().choice_v1,'cs-CZ');
});
(async()=>{for(const[name,run]of tests){reset();await run();console.log('PASS '+name);}console.log(`${tests.length} Czech language regressions passed. Native glyphs, translations and layout require separate acceptance.`);})().catch(error=>{console.error(error);process.exitCode=1;});
