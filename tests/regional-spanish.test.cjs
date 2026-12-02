// Region expectations come from an independently installed API34 Android resource probe.
const assert = require('node:assert/strict'), fs = require('node:fs'), path = require('node:path');
const h = require('./feature-regression.test.cjs');
const prefs = require('./preferences-platform.cjs').install(h.platform, h.directory);
const { LanguagePreferences: L } = h.load('service/LanguagePreferences.ets');
const { effectiveUiLanguage, validUiLanguage, UI_LANGUAGES, uiLanguageCaption } = h.load('utils/UiLanguage.ts');
const reference = JSON.parse(fs.readFileSync('tests/fixtures/regional-spanish-android.json'));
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
const read = name => JSON.parse(fs.readFileSync(name)).string;
const disk = () => JSON.parse(fs.readFileSync(path.join(h.directory, 'ui_language.fixture.json')));
test('regional choices append canonical identities and explicitly distinguish Spain,Latin America and Mexico', () => {
  assert.deepEqual(Array.from(UI_LANGUAGES), ['system', 'zh-CN', 'zh-TW', 'en-US', 'fr-FR', 'es-ES', 'de-DE', 'it-IT', 'pt-PT', 'pt-BR', 'ko-KR', 'ru-RU', 'pl-PL', 'he-IL', 'nl-NL', 'sv-SE', 'es-419', 'es-MX','cs-CZ','uk-UA','bg-BG','hu-HU','sk-SK','vi-VN','sl-SI','ro-RO','yue']);
  assert.equal(uiLanguageCaption('es-ES', 'System'), 'Español (España)');
  assert.equal(uiLanguageCaption('es-419', 'System'), 'Español (Latinoamérica)');
  assert.equal(uiLanguageCaption('es-MX', 'System'), 'Español (México)');
  for (const value of ['es-419', 'es-MX']) assert.equal(validUiLanguage(value), true);
  for (const value of ['es', 'es-r419', 'es_419', 'es_mx', 'es-mx', 'ES-419', ' es-MX', '../es-419']) assert.equal(validUiLanguage(value), false, value);
});
test('all three Spanish navigation captions use the complete action verified at native2x', () => {
  for (const folder of ['es_ES', 'es_419', 'es_MX']) {
    const values = Object.fromEntries(read(`entry/src/main/resources/${folder}/element/string.json`).map(r => [r.name, r.value]));
    assert.equal(values.tab_recommend, 'Explora', folder);
  }
});
for (const fixture of reference.cases) test(`independent Android regional selection ${fixture.tag}`, () => {
  assert.equal(effectiveUiLanguage('system', fixture.tag), fixture.target);
  assert.equal(effectiveUiLanguage('system', fixture.tag.replace('es-', ' ES_latn_') + ' '), fixture.target);
  assert.equal(effectiveUiLanguage('system', fixture.tag + '-u-ca-gregory'), fixture.target);
});
test('only real region subtags select a regional pack;incompatible scripts and malformed input keep English fallback', () => {
  for (const value of ['es', 'es-Latn', 'es-u-nu-mx', 'es-x-419', 'es-ES-x-MX']) assert.equal(effectiveUiLanguage('system', value), 'es-ES', value);
  assert.equal(effectiveUiLanguage('system', 'es-MX-x-419'), 'es-MX');
  assert.equal(effectiveUiLanguage('system', 'es-AR-x-MX'), 'es-419');
  for (const value of ['es-r419', 'es-Cyrl-419', 'es-Arab-MX', 'es-', 'es--MX', 'es-MEX', 'es/419', 'es-MX-abcdefghi']) assert.equal(effectiveUiLanguage('system', value), 'en-US', value);
  assert.equal(effectiveUiLanguage('es-419', 'es-MX'), 'es-419');
  assert.equal(effectiveUiLanguage('es-MX', 'es-AR'), 'es-MX');
  for (const [source, target] of [['sv-FI','sv-SE'],['nl-BE','nl-NL'],['he-IL','he-IL'],['pt-BR','pt-BR'],['pt-PT','pt-PT'],['zh-Hant','zh-TW']]) assert.equal(effectiveUiLanguage('system', source), target);
});
for (const [choice, folder] of [['es-419','es_419'],['es-MX','es_MX']]) {
  test(`all605 ${choice} resources preserve placeholders,newlines and technical names`, () => {
    const rows = read(`entry/src/main/resources/${folder}/element/string.json`);
    const en = new Map(read('entry/src/main/resources/en_US/element/string.json').map(r => [r.name, r.value]));
    assert.equal(rows.length, 609); assert.equal(new Set(rows.map(r => r.name)).size, 609);
    assert.deepEqual(rows.map(r => r.name).sort(), Array.from(en.keys()).sort());
    const technical = /\b(?:Jellyfin|CineIsle|HarmonyOS|OpenHarmony|Intro Skipper|Quick Connect|Jellyscrub|SRT|ASS|SSA|BIF|HTTP|HTTPS|API|AMOLED|MB|MiB|Wi-Fi|PiP|MPV)\b/g;
    for (const row of rows) {
      const source = en.get(row.name); assert.ok(row.value.trim(), row.name);
      assert.ok(!/[\u3400-\u9fff\u202a-\u202e]/.test(row.value), row.name);
      assert.deepEqual(row.value.match(/%(?:\d+\$)?[dsf%]/g), source.match(/%(?:\d+\$)?[dsf%]/g), row.name);
      assert.equal(row.value.split('\n').length, source.split('\n').length, row.name);
      assert.deepEqual((row.value.match(technical) || []).sort(), (source.match(technical) || []).sort(), row.name);
    }
    assert.deepEqual(read(`AppScope/resources/${folder}/element/string.json`), [{ name: 'app_name', value: 'CineIsle' }]);
  });
  test(`${choice} preserves destructive scope,local retention and unconfirmed side effects`, () => {
    const rows = Object.fromEntries(read(`entry/src/main/resources/${folder}/element/string.json`).map(r => [r.name, r.value]));
    assert.equal(rows.settings, 'Configuración'); assert.equal(rows.media_video, 'Video');
    assert.match(rows.server_delete_confirm, /permanentemente/); assert.match(rows.server_delete_confirm, /todos los usuarios/); assert.match(rows.server_delete_confirm, /Se conservarán/);
    assert.match(rows.remove_account_confirm, /solo las credenciales/); assert.match(rows.remove_account_confirm, /No se eliminará el contenido del servidor/);
    assert.match(rows.change_queued_blocked, /no están confirmados/); assert.match(rows.change_queued_blocked, /están pausados/);
    assert.match(rows.caption_scope, /otras aplicaciones/); assert.match(rows.caption_scope, /descarta el borrador/);
    assert.match(rows.ui_language_hint, /Latinoamérica y México/); assert.match(rows.ui_language_hint, /solo cambia la interfaz/);
    assert.match(rows.download_mobile, choice === 'es-MX' ? /datos del celular/ : /datos móviles/);
  });
  test(`${choice} persists globally through cold reconstruction and unrelated system changes`, async () => {
    await L.attach(context); await L.save(choice, () => true);
    assert.deepEqual(disk(), { choice_v1: choice }); assert.equal(preferred, choice); assert.equal(calls.at(-1), choice);
    prefs.state.instances.clear(); Object.assign(L, { store: undefined, loading: undefined, value: 'system', persisted: '', applied: '' });
    locale = 'sv-SE'; await L.attach(context); assert.equal(L.snapshot(), choice); assert.equal(calls.at(-1), choice);
    const count = calls.length; locale = 'es-ES'; L.systemChanged(); assert.equal(calls.length, count);
  });
  test(`${choice} native apply failure restores the last confirmed English preference`, async () => {
    await L.attach(context); await L.save('en-US', () => true); failApply = 1;
    await assert.rejects(L.save(choice, () => true), /ui_language_save_failed/);
    assert.equal(L.snapshot(), 'en-US'); assert.equal(disk().choice_v1, 'en-US'); assert.equal(preferred, 'en-US'); assert.equal(calls.at(-1), 'en-US');
  });
  test(`${choice} cannot publish after page ownership is lost during persistence`, async () => {
    await L.attach(context); await L.save('en-US', () => true);
    let owner = true; const gate = h.deferred(); prefs.state.flushWait = gate.promise;
    const pending = L.save(choice, () => owner); await new Promise(setImmediate); owner = false; gate.resolve();
    await assert.rejects(pending, /ui_language_cancelled/);
    assert.equal(L.snapshot(), 'en-US'); assert.equal(disk().choice_v1, 'en-US'); assert.equal(preferred, 'en-US');
  });
}
test('system-follow normalizes Latin regions explicitly before platform resource matching', async () => {
  locale = 'es-AR'; await L.attach(context); assert.equal(calls.at(-1), 'es-419');
  locale = 'es-MX'; L.systemChanged(); assert.equal(calls.at(-1), 'es-MX');
  locale = 'es-ES'; L.systemChanged(); assert.equal(calls.at(-1), 'es-ES');
  locale = 'en-US'; L.systemChanged(); assert.equal(calls.at(-1), 'en-US');
  assert.equal(L.snapshot(), 'system'); assert.equal(preferred, 'default'); assert.equal(prefs.state.calls.some(r => r[0] === 'put'), false);
});
test('legacy declaration spelling is preserved as invalid disk data until explicitly repaired', async () => {
  const store = await prefs.api.getPreferences(context, { name: 'ui_language' }); await store.put('choice_v1', 'es-r419'); await store.flush();
  await assert.rejects(L.attach(context), /ui_language_invalid/); assert.equal(disk().choice_v1, 'es-r419');
  await L.save('es-419', () => true); assert.equal(disk().choice_v1, 'es-419'); assert.equal(L.snapshot(), 'es-419');
});
(async () => {
  for (const [name, run] of tests) { reset(); await run(); console.log('PASS ' + name); }
  console.log(`${tests.length} regional Spanish regressions passed. Native wording,global OS locale changes and layout remain separate acceptance.`);
})().catch(error => { console.error(error); process.exitCode = 1; });
