// Real preference transaction and resource packs; native configuration is separately exercised on a simulator.
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const h=require('./feature-regression.test.cjs'),prefs=require('./preferences-platform.cjs').install(h.platform,h.directory);
const {LanguagePreferences:L}=h.load('service/LanguagePreferences.ets'),{effectiveUiLanguage,validUiLanguage,UI_LANGUAGES,uiLanguageCaption}=h.load('utils/UiLanguage.ts');
const tests=[],test=(n,f)=>tests.push([n,f]),calls=[];let system,preferred,failPreferred,failApply;const context={...h.context,getApplicationContext:()=>({setLanguage(language){calls.push(['apply',language]);if(failApply-->0)throw Error('native language failed')}})};
Object.assign(h.platform.get('@ohos.i18n').System,{getSystemLanguage:()=>system,getSystemLocale:()=>system,getAppPreferredLanguage:()=>preferred,setAppPreferredLanguage(value){calls.push(['preferred',value]);if(failPreferred-->0)throw Error('native preference failed');preferred=value}});
function reset(){h.reset();prefs.reset();fs.rmSync(path.join(h.directory,'ui_language.fixture.json'),{force:true});Object.assign(L,{context:undefined,store:undefined,loading:undefined,writes:Promise.resolve(),value:'system',persisted:'',applied:'',issue:''});system='zh-Hans';preferred='default';failPreferred=failApply=0;calls.length=0}
async function ready(){await L.attach(context)}
const disk=()=>JSON.parse(fs.readFileSync(path.join(h.directory,'ui_language.fixture.json'),'utf8'));
test('complete English resources cover every base key without duplicate, empty or untranslated values',()=>{const read=p=>JSON.parse(fs.readFileSync(p)).string,base=read('entry/src/main/resources/base/element/string.json'),en=read('entry/src/main/resources/en_US/element/string.json');assert.ok(base.length>0);assert.equal(new Set(en.map(x=>x.name)).size,en.length);assert.deepEqual(en.map(x=>x.name).sort(),base.map(x=>x.name).sort());for(const x of en){assert.ok(x.value.trim(),x.name);assert.ok(!/[\u3400-\u9fff]/.test(x.value),x.name);const source=base.find(b=>b.name===x.name).value;assert.deepEqual(x.value.match(/%(?:\d+\$)?[dsf%]/g),source.match(/%(?:\d+\$)?[dsf%]/g),x.name)}assert.match(read('AppScope/resources/en_US/element/string.json')[0].value,/CineIsle/)});
test('supported choices are explicit and fallback does not claim other languages are translated',()=>{for(const x of ['system','zh-CN','zh-TW','en-US','fr-FR','es-ES','de-DE','it-IT','pt-PT','pt-BR','ko-KR','ru-RU','pl-PL','he-IL','nl-NL','sv-SE','es-419','es-MX','cs-CZ','uk-UA','bg-BG','hu-HU','sk-SK','vi-VN','sl-SI','ro-RO','yue'])assert.equal(validUiLanguage(x),true);for(const x of ['','zh-Hant','fr','../en','EN-US'])assert.equal(validUiLanguage(x),false);for(const lang of ['zh','zh-CN','zh-Hans','zh-Hans-CN','zh-SG'])assert.equal(effectiveUiLanguage('system',lang),'zh-CN');for(const lang of ['en-GB','ja',''])assert.equal(effectiveUiLanguage('system',lang),'en-US');assert.equal(effectiveUiLanguage('en-US','zh-CN'),'en-US');assert.equal(effectiveUiLanguage('zh-CN','en-US'),'zh-CN')});
test('initial attach follows system without writing preferences or changing cold-start preference',async()=>{await ready();assert.equal(L.snapshot(),'system');assert.deepEqual(calls,[['apply','zh-CN']]);assert.equal(prefs.state.calls.some(c=>c[0]==='put'),false);assert.equal(preferred,'default')});
test('concurrent attach shares a read and does not repeatedly apply the same language',async()=>{await Promise.all([ready(),ready(),ready()]);assert.equal(prefs.state.calls.filter(c=>c[0]==='open').length,1);assert.equal(calls.length,1)});
test('saving English persists only a global language token and updates current plus cold-start language',async()=>{await ready();await L.save('en-US',()=>true);assert.equal(L.snapshot(),'en-US');assert.deepEqual(disk(),{choice_v1:'en-US'});assert.equal(preferred,'en-US');assert.deepEqual(calls.slice(-2),[['preferred','en-US'],['apply','en-US']])});
test('cold reconstruction reads English even when the system is Chinese',async()=>{await ready();await L.save('en-US',()=>true);prefs.state.instances.clear();Object.assign(L,{store:undefined,loading:undefined,value:'system',persisted:'',applied:''});calls.length=0;await ready();assert.equal(L.snapshot(),'en-US');assert.deepEqual(calls,[['apply','en-US']])});
test('switching back to system restores the native default and follows later system changes',async()=>{await ready();await L.save('en-US',()=>true);await L.save('system',()=>true);assert.equal(preferred,'default');assert.equal(L.snapshot(),'system');system='de-AT';L.systemChanged();assert.deepEqual(calls.at(-1),['apply','de-DE']);system='zh-Hans';L.systemChanged();assert.deepEqual(calls.at(-1),['apply','zh-CN'])});
test('explicit language does not change when the system language changes',async()=>{await ready();await L.save('zh-CN',()=>true);const count=calls.length;system='en-US';L.systemChanged();assert.equal(calls.length,count);assert.equal(L.snapshot(),'zh-CN')});
test('foreground application errors remain visible and can recover on the next update',async()=>{await ready();system='en-US';failApply=1;L.systemChanged();assert.equal(L.issue,'ui_language_apply_failed');L.systemChanged();assert.deepEqual(calls.at(-1),['apply','en-US']);assert.equal(L.issue,'')});
test('missing context fails explicitly and performs no platform writes',async()=>{await assert.rejects(()=>L.save('en-US',()=>true),/ui_language_load_failed/);await assert.rejects(()=>L.attach({}),/ui_language_load_failed/);assert.equal(calls.length,0)});
test('corrupt preference is preserved until an explicit valid repair',async()=>{const store=await prefs.api.getPreferences(context,{name:'ui_language'});await store.put('choice_v1','unknown');await store.flush();await assert.rejects(ready,/ui_language_invalid/);assert.equal(disk().choice_v1,'unknown');assert.equal(calls.length,0);await L.save('en-US',()=>true);assert.equal(disk().choice_v1,'en-US');assert.equal(L.snapshot(),'en-US')});
test('failed preference read does not force a different current language',async()=>{prefs.state.failGet=true;await assert.rejects(ready,/ui_language_load_failed/);assert.equal(calls.length,0)});
test('a denied owner performs no write and invalid input cannot reach the native API',async()=>{await ready();const before=prefs.state.calls.length;await assert.rejects(()=>L.save('en-US',()=>false),/ui_language_cancelled/);await assert.rejects(()=>L.save('fr',()=>true),/ui_language_invalid/);assert.equal(prefs.state.calls.length,before);assert.equal(calls.length,1)});
test('cancellation after persistence restores the old record and language',async()=>{await ready();let owner=true;const gate=h.deferred();prefs.state.flushWait=gate.promise;const pending=L.save('en-US',()=>owner);await new Promise(setImmediate);owner=false;gate.resolve();await assert.rejects(()=>pending,/ui_language_cancelled/);assert.equal(L.snapshot(),'system');assert.equal(disk().choice_v1,'');assert.equal(preferred,'default');assert.deepEqual(calls.at(-1),['apply','zh-CN'])});
test('flush failure restores the previous durable record without publishing success',async()=>{await ready();await L.save('zh-CN',()=>true);prefs.state.failFlush=1;await assert.rejects(()=>L.save('en-US',()=>true),/ui_language_save_failed/);assert.equal(L.snapshot(),'zh-CN');assert.equal(disk().choice_v1,'zh-CN');assert.equal(preferred,'zh-CN')});
test('native preference failure rolls back the persisted choice',async()=>{await ready();failPreferred=1;await assert.rejects(()=>L.save('en-US',()=>true),/ui_language_save_failed/);assert.equal(L.snapshot(),'system');assert.equal(disk().choice_v1,'');assert.equal(preferred,'default')});
test('live configuration failure restores the native preference and original current language',async()=>{await ready();failApply=1;await assert.rejects(()=>L.save('en-US',()=>true),/ui_language_save_failed/);assert.equal(L.snapshot(),'system');assert.equal(disk().choice_v1,'');assert.equal(preferred,'default');assert.deepEqual(calls.slice(-2),[['preferred','default'],['apply','zh-CN']])});
test('a failed compensation is explicitly unconfirmed rather than reported as a normal save failure',async()=>{await ready();prefs.state.failFlush=2;await assert.rejects(()=>L.save('en-US',()=>true),/ui_language_restore_failed/);assert.equal(L.issue,'ui_language_restore_failed');assert.equal(L.snapshot(),'system')});
test('queued changes serialize and use the last committed choice for rollback',async()=>{await ready();const gate=h.deferred();prefs.state.flushWait=gate.promise;const first=L.save('en-US',()=>true),second=L.save('zh-CN',()=>true);await new Promise(setImmediate);assert.equal(prefs.state.calls.filter(c=>c[0]==='put').length,1);gate.resolve();await Promise.all([first,second]);assert.equal(disk().choice_v1,'zh-CN');assert.equal(preferred,'zh-CN');assert.equal(L.snapshot(),'zh-CN')});
test('failed repair preserves the malformed original record and reopening reports it again',async()=>{const store=await prefs.api.getPreferences(context,{name:'ui_language'});await store.put('choice_v1',37);await store.flush();await assert.rejects(ready,/ui_language_invalid/);prefs.state.failFlush=1;await assert.rejects(()=>L.save('en-US',()=>true),/ui_language_save_failed/);assert.equal(disk().choice_v1,37);await assert.rejects(ready,/ui_language_invalid/)});
test('complete Traditional Chinese pack preserves keys, format arguments and technical tokens',()=>{const read=p=>JSON.parse(fs.readFileSync(p)).string,base=read('entry/src/main/resources/base/element/string.json'),tw=read('entry/src/main/resources/zh_TW/element/string.json');assert.equal(new Set(tw.map(x=>x.name)).size,tw.length);assert.equal(tw.length,base.length);assert.deepEqual(tw.map(x=>x.name).sort(),base.map(x=>x.name).sort());const technical=/\b(?:Jellyfin|CineIsle|Intro Skipper|Quick Connect|Jellyscrub|SRT|ASS|BIF|HTTP|HTTPS|API|AMOLED|PIN|MB|MiB|Wi-Fi)\b/g;for(const x of tw){const old=base.find(b=>b.name===x.name).value;assert.ok(x.value.trim(),x.name);assert.deepEqual(x.value.match(/%(?:\d+\$)?[dsf%]/g),old.match(/%(?:\d+\$)?[dsf%]/g),x.name);assert.deepEqual(x.value.match(technical),old.match(technical),x.name);assert.ok(!/服务器|设置|用户|视频|音频|缓存|信息|文件|默认|网络|窗口|队列|登录|啓|程式程式/.test(x.value),x.name);}assert.equal(read('AppScope/resources/zh_TW/element/string.json')[0].value,'映嶼 · CineIsle')});
test('Traditional terminology covers visible navigation, sensitive actions and playback controls',()=>{const values=Object.fromEntries(JSON.parse(fs.readFileSync('entry/src/main/resources/zh_TW/element/string.json')).string.map(x=>[x.name,x.value]));for(const [key,value]of Object.entries({settings:'設定',username:'使用者名稱',saved_accounts:'已儲存帳號',saved_servers:'已儲存伺服器',detail_size:'檔案大小',detail_video:'視訊',detail_audio:'音訊',pip_enter:'子母畫面',poster_cache_group:'海報與頭像快取',ui_language_saved:'介面語言已儲存並套用'}))assert.equal(values[key],value);assert.match(values.server_delete_confirm,/永久刪除/);assert.match(values.server_delete_confirm,/本機下載檔案會保留/);assert.match(values.remove_account_confirm,/不刪除伺服器內容/)});
test('language script takes precedence over region while Hong Kong and Macao use Traditional',()=>{for(const lang of ['zh-TW','zh-HK','zh-MO','zh-Hant','zh-Hant-TW','zh-Hant-CN','ZH_hAnT_hK',' zh_TW '])assert.equal(effectiveUiLanguage('system',lang),'zh-TW',lang);for(const lang of ['zh-Hans-TW','zh-Hans-HK','zh_CN','zh-SG','zh','zh-Hantx','zh-unknown'])assert.equal(effectiveUiLanguage('system',lang),'zh-CN',lang);for(const lang of ['yue-Hans-HK','en-TW'])assert.equal(effectiveUiLanguage('system',lang),'en-US',lang);assert.equal(effectiveUiLanguage('zh-TW','en-US'),'zh-TW')});
test('choice list and native-language captions stay in one order with a localized system label',()=>{assert.deepEqual(Array.from(UI_LANGUAGES),['system','zh-CN','zh-TW','en-US','fr-FR','es-ES','de-DE','it-IT','pt-PT','pt-BR','ko-KR','ru-RU','pl-PL','he-IL','nl-NL','sv-SE','es-419','es-MX','cs-CZ','uk-UA','bg-BG','hu-HU','sk-SK','vi-VN','sl-SI','ro-RO','yue']);assert.deepEqual(Array.from(UI_LANGUAGES,v=>uiLanguageCaption(v,'跟隨系統')),['跟隨系統','简体中文','繁體中文','English','Français','Español (España)','Deutsch','Italiano','Português (Portugal)','Português (Brasil)','한국어','Русский','Polski','עברית','Nederlands','Svenska','Español (Latinoamérica)','Español (México)','Čeština','Українська','Български','Magyar','Slovenčina','Tiếng Việt','Slovenščina','Română','粵語'])});
test('Traditional selection persists the global token and survives cold reconstruction',async()=>{await ready();await L.save('zh-TW',()=>true);assert.equal(preferred,'zh-TW');assert.equal(disk().choice_v1,'zh-TW');assert.deepEqual(calls.at(-1),['apply','zh-TW']);prefs.state.instances.clear();Object.assign(L,{store:undefined,value:'system',persisted:'',applied:''});system='en-US';calls.length=0;await ready();assert.equal(L.snapshot(),'zh-TW');assert.deepEqual(calls,[['apply','zh-TW']])});
test('system-follow mode crosses Traditional and Simplified without changing the saved choice',async()=>{system='zh-Hant-TW';await ready();assert.deepEqual(calls.at(-1),['apply','zh-TW']);system='zh-Hans';L.systemChanged();assert.deepEqual(calls.at(-1),['apply','zh-CN']);system='zh-HK';L.systemChanged();assert.deepEqual(calls.at(-1),['apply','zh-TW']);system='ja-JP';L.systemChanged();assert.deepEqual(calls.at(-1),['apply','en-US']);assert.equal(L.snapshot(),'system');assert.equal(preferred,'default');assert.equal(prefs.state.calls.some(x=>x[0]==='put'),false)});
test('failed Traditional selection restores the original explicit language and durable record',async()=>{await ready();await L.save('en-US',()=>true);failApply=1;await assert.rejects(()=>L.save('zh-TW',()=>true),/ui_language_save_failed/);assert.equal(L.snapshot(),'en-US');assert.equal(disk().choice_v1,'en-US');assert.equal(preferred,'en-US');assert.deepEqual(calls.at(-1),['apply','en-US'])});
test('explicit Traditional choice ignores later system changes',async()=>{await ready();await L.save('zh-TW',()=>true);const count=calls.length;system='zh-Hans';L.systemChanged();assert.equal(calls.length,count);assert.equal(L.snapshot(),'zh-TW')});
// Android API 34 resource lookup with the fixed phone qualifiers and library locales.
const platform = h.platform.get('@ohos.i18n').System;
function order(...tags) {
  system = tags[0];
  platform.getPreferredLanguageList = () => tags;
}
for (const [tags, target] of [
  [['bo', 'zh-Hans'], 'zh-CN'], [['ug-CN', 'zh-Hans'], 'zh-CN'],
  [['bo-CN', 'zh-Hant', 'fr'], 'zh-TW'], [['bo', 'sv-SE', 'fr'], 'sv-SE'],
  [['bo', 'ug', 'es-MX'], 'es-MX'], [['bo', 'ug', 'es-AR'], 'es-419'],
  [['bo', 'ug'], 'en-US'], [['bo', 'en-US', 'fr'], 'en-US'],
  [['bo', 'ja', 'fr'], 'en-US'], [['ja-JP', 'fr-FR'], 'en-US'],
  [['ar', 'zh-Hans'], 'en-US'], [['pt-BR', 'es'], 'pt-BR']
]) {
  test('system language order ' + tags.join(',') + ' selects ' + target, async () => {
    order(...tags);
    await ready();
    assert.deepEqual(calls, [['apply', target]]);
    assert.equal(L.snapshot(), 'system');
    assert.equal(prefs.state.calls.some(x => x[0] === 'put'), false);
  });
}
test('refresh rechecks secondary languages without replacing the full primary locale', async () => {
  order('bo', 'zh-Hans');
  system = 'bo-Tibt-CN';
  await ready();
  order('bo', 'fr', 'zh-Hans');
  L.systemChanged();
  L.systemChanged();
  order('pt', 'fr');
  system = 'pt-Latn-BR';
  L.systemChanged();
  assert.deepEqual(calls, [['apply', 'zh-CN'], ['apply', 'fr-FR'], ['apply', 'pt-BR']]);
});
test('unavailable or inconsistent preference lists fall back until the next update', async () => {
  order('ug', 'fr');
  platform.getPreferredLanguageList = () => { throw Error('list unavailable'); };
  await ready();
  for (const list of [undefined, [], ['zh-Hans', 'fr'], ['ug', null], ['ug', '']]) {
    platform.getPreferredLanguageList = () => list;
    L.systemChanged();
    assert.equal(L.issue, '');
    assert.deepEqual(calls, [['apply', 'en-US']]);
  }
  order('ug', 'fr');
  L.systemChanged();
  assert.deepEqual(calls.at(-1), ['apply', 'fr-FR']);
});
test('explicit language ignores locale read failures and returning to system restores order', async () => {
  order('bo', 'zh-Hans');
  await ready();
  const get = platform.getSystemLocale;
  platform.getSystemLocale = () => { throw Error('OS unavailable'); };
  try {
    await L.save('fr-FR', () => true);
    assert.deepEqual(calls.at(-1), ['apply', 'fr-FR']);
    assert.equal(disk().choice_v1, 'fr-FR');
  } finally { platform.getSystemLocale = get; }
  await L.save('system', () => true);
  assert.deepEqual(calls.at(-1), ['apply', 'zh-CN']);
  assert.equal(disk().choice_v1, 'system');
  assert.equal(preferred, 'default');
});
(async()=>{for(const[n,f]of tests){reset();await f();console.log('PASS '+n)}console.log(`${tests.length} app language regressions passed. Preference/configuration fixtures are not native locale acceptance.`)})().catch(e=>{console.error(e);process.exitCode=1});
