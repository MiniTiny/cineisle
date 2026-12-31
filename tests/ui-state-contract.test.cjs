const f=require('./ui-state-fixture.cjs'),{assert,h}=f,fs=require('node:fs'),path=require('node:path');
const tests=[],test=(name,action)=>tests.push({name,action}),visual=['cineIslePalette','cineIslePaletteStatus','cineIsleAmoled','cineIsleExtraInfo'];
test('UI state actual appearance attach publishes original keys in order',async check=>{await f.attach();const rows=f.events();check(()=>{assert.deepEqual(rows.map(x=>x[0]),visual);assert.equal(AppStorage.values.get('cineIslePalette').dynamic,true);assert.equal(AppStorage.values.get('cineIslePaletteStatus'),'dynamic_colors_active');assert.equal(AppStorage.values.get('cineIsleAmoled'),false);assert.equal(AppStorage.values.get('cineIsleExtraInfo'),false);});});
test('UI state actual durable appearance save publishes original payloads',async check=>{await f.attach();const start=f.events().length;await f.A.save({amoled:true,extraInfo:true,dynamicColors:false},()=>true);const rows=f.events().slice(start);check(()=>{assert.deepEqual(rows.map(x=>x[0]),visual);assert.equal(AppStorage.values.get('cineIsleAmoled'),true);assert.equal(AppStorage.values.get('cineIsleExtraInfo'),true);assert.equal(AppStorage.values.get('cineIslePaletteStatus'),'dynamic_colors_off');});});
test('UI state actual native failure recovery publishes original status key',async check=>{await f.attach();const start=f.events().length;await f.eventFailure();check(()=>{assert.deepEqual(f.events().slice(start).map(x=>x[0]),['cineIslePaletteStatus']);assert.equal(AppStorage.values.get('cineIslePaletteStatus'),'dynamic_colors_update_failed');assert.equal(f.A.issue,'appearance_unavailable');});});
test('UI state actual configuration entry publishes original viewport keys',async check=>{const p=f.trace().call('ability-load',()=>require('./player-regression.test.cjs')),Entry=p.load('entryability/EntryAbility.ets').default,ability=new Entry(),direction=p.platform.get('@ohos.app.ability.ConfigurationConstant').Direction.DIRECTION_HORIZONTAL;ability.onConfigurationUpdated({fontSizeScale:1.75,direction});check(()=>{assert.equal(AppStorage.values.get('cineIsleFontScale'),1.75);assert.equal(AppStorage.values.get('cineIsleLandscape'),true);assert.deepEqual(f.events().map(x=>x[0]),['cineIsleFontScale','cineIsleLandscape']);});});
test('UI state actual lock initialization publishes closed then unlocked',async check=>{const {AppLock}=h.load('service/AppLock.ets');await AppLock.initialize();check(()=>{assert.deepEqual(f.events(),[['cineIsleLocked',true],['cineIsleLocked',false]]);assert.equal(AppStorage.values.get('cineIsleLocked'),false);});});
test('UI state literal subscribers agree with fixed publisher contract',async check=>{const found=f.trace().call('subscriber-read',()=>{const keys=[],walk=dir=>{for(const e of fs.readdirSync(dir,{withFileTypes:true})){const file=path.join(dir,e.name);if(e.isDirectory())walk(file);else if(e.name.endsWith('.ets'))for(const m of fs.readFileSync(file,'utf8').matchAll(/@StorageLink\('([^']+)'\)\s*(?:@Watch\('[^']+'\)\s*)?(\w+)\s*:/g))keys.push([file,m[2],m[1]]);}};walk('entry/src/main/ets');return keys.sort((a,b)=>a[0].localeCompare(b[0])||a[1].localeCompare(b[1]));});check(()=>assert.deepEqual(found,[...require('./fixtures/ui-state-subscribers.json').bindings, ['entry/src/main/ets/pages/Index.ets','catalogRevision','cineIsleCatalogRevision'],
  ['entry/src/main/ets/pages/Downloads.ets','catalogRevision','cineIsleCatalogRevision'],
  ['entry/src/main/ets/components/MainNavigation.ets','amoled','cineIsleAmoled'],
  ['entry/src/main/ets/components/MainNavigation.ets','fontScale','cineIsleFontScale'],
  ['entry/src/main/ets/components/MainNavigation.ets','palette','cineIslePalette'],
  ['entry/src/main/ets/components/CompactDialog.ets','locked','cineIsleLocked'],
  ['entry/src/main/ets/components/DownloadVersionDialog.ets','locked','cineIsleLocked'],
  ['entry/src/main/ets/components/ReadErrorActions.ets','amoled','cineIsleAmoled'],
  ['entry/src/main/ets/components/ReadErrorActions.ets','locked','cineIsleLocked'],
  ['entry/src/main/ets/components/ReadErrorActions.ets','palette','cineIslePalette'],
  ['entry/src/main/ets/components/ManualServerConnect.ets','locked','cineIsleLocked'],
  ['entry/src/main/ets/components/ManualServerConnect.ets','palette','cineIslePalette'],
  ['entry/src/main/ets/components/PublicUserPicker.ets','amoled','cineIsleAmoled'],
  ['entry/src/main/ets/components/PublicUserPicker.ets','fontScale','cineIsleFontScale'],
  ['entry/src/main/ets/components/UserPortrait.ets','locked','cineIsleLocked'],
  ['entry/src/main/ets/components/UserPortrait.ets','palette','cineIslePalette']
].sort((a,b)=>a[0].localeCompare(b[0])||a[1].localeCompare(b[1]))));});
test('UI state actual poster cancellation publishes epoch and honors silent flag',async check=>{const {PosterCache}=h.load('service/PosterCache.ets'),cache=new PosterCache(h.context);cache.cancelAll();cache.cancelAll(false);cache.cancelAll(true);check(()=>assert.deepEqual(f.events(),[['cineIslePosterRevision',1],['cineIslePosterRevision',3]]));});
for(const [message,expected]of [['offline','sync_retry_waiting'],['http_401','sync_auth_required']])test('UI state actual sync deferred '+message,async check=>{
  const {PendingSync}=h.load('service/PendingSync.ets'),{AppService}=h.load('service/AppService.ets');
  const client=h.activate();
  client.favorite=async()=>{throw Error(message);};
  h.context.applicationInfo={name:'com.cineisle.fixture'};
  h.capabilities.add('SystemCapability.ResourceSchedule.WorkScheduler');
  PendingSync.configure(h.context,()=>({client,store:AppService.experience,local:AppService.local}));
  PendingSync.interactive=false;
  const start=f.events().length;
  await AppService.edit(h.film('movie'),true,true);
  await PendingSync.jobs;
  check(()=>{
    assert.deepEqual(f.events().slice(start),[['cineIsleSyncIssue',expected]]);
    assert.equal(PendingSync.issue,expected);
    assert.equal(AppService.experience.snapshot().pending.length,1);
  });
});
if(require.main===module)f.run(tests).catch(e=>{console.error(e);process.exitCode=1});module.exports=tests;
