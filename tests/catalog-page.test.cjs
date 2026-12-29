// Original SDK-built Index controls, actual service/store/coordinator. Native geometry/OS remain separate.
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
global.AppStorage||={setOrCreate(){}};
const {setup,h,A,P,RUN,NEXT,Store}=require('./catalog-resume-fixture.cjs');
const {CatalogWork:C}=h.load('service/CatalogWork.ets'),{SessionStore:S}=h.load('service/SessionStore.ets');
const {AppLock}=h.load('service/AppLock.ets'),{catalogTaskView}=h.load('utils/CatalogPresentation.ts');
const {MainTab}=h.load('utils/Navigation.ts');
const forms=require('./brand-forms.test.cjs'),tests=[],test=(name,run)=>tests.push([name,run]);
async function fixture(){const f=setup();await S.save(f.client.session);C.configure(h.context);return f;}
function page(f,scale=1,height=800){
 const ui=forms.render('Index',{appService:A,appLock:AppLock,catalogWork:C,ready:false,signedIn:true,locked:false,tab:MainTab.More,viewportHeight:height,
  sessionClient:A.client,strings:{text:(key,...args)=>[key,...args].join(':'),errorText:e=>e.message}},scale);
 ui.view.onPageShow();ui.view.ready=true;redraw(ui);return ui;
}
function redraw(ui){ui.roots.length=0;ui.view.initialRender();return ui;}
const press=button=>{assert.ok(button,'original catalog button');return button.attrs.onClick[0]();};
const messages=ui=>forms.flat(ui.roots).filter(n=>n.type==='Text').map(n=>n.args[0]);
function dialog(ui){const value=ui.events.findLast(e=>e[0]==='customDialog');assert.ok(value,'page-bound reset confirmation');return value[1].data;}
// Navigate through the actual settings callback, then bind the SDK Index page to the returned parameters.
function settings(pushUrl) {
  const ui=forms.render('Settings', {appService:A, appLock:AppLock, locked:false, deviceVisible:true, router:{pushUrl}});
  ui.view.aboutToAppear();
  ui.view.initialRender();
  return ui;
}
async function syncDestination(params = {syncOnly:true}, height = 800, scale = 1) {
  let back = 0;
  const ui = forms.render('Index', {appService:A, appLock:AppLock, catalogWork:C, ready:false, signedIn:false,
    locked:false, viewportHeight:height, viewportWidth:height < 400 ? 760 : 320,
    router:{getParams:()=>params, back:()=>{ ++back; }},
    strings:{text:(key,...args)=>[key,...args].join(':'), errorText:e=>e.message}}, scale);
  // The app is already running when opened from Settings. Keep the fixture's isolated context.
  const initialize = A.initialize;
  A.initialized = true;
  A.initialize = () => initialize.call(A,h.context);
  try { await ui.view.aboutToAppear(); } finally { A.initialize = initialize; }
  ui.view.onPageShow();
  await Promise.resolve();
  return Object.assign(redraw(ui), {backs:()=>back});
}
test('Settings opens sync once, with no account or credential route payload',async()=>{
  const f = await fixture(), gate = h.deferred(), routes = [];
  const ui = settings(route=>{routes.push(route);return gate.promise;});
  const action = forms.button(ui,'menu_data');
  assert.ok(action,'settings must contain a synchronization entry');
  press(action); press(action);
  assert.deepEqual(JSON.parse(JSON.stringify(routes)),[{url:'pages/Index',params:{syncOnly:true}}]);
  ui.view.onPageHide(); gate.reject(Error('late')); await Promise.resolve();
  press(action); assert.equal(routes.length,1); assert.equal(ui.view.serverEntryMessage,'');
  assert.equal(f.requests.length,0);
});
for(const reason of ['lock','hide','account','identity']) test('Settings sync entry rejects '+reason,async()=>{
  const f=await fixture(), routes=[], ui=settings(async route=>routes.push(route));
  const action=forms.button(ui,'menu_data');
  if(reason==='lock')ui.view.locked=true;
  if(reason==='hide')ui.view.onPageHide();
  if(reason==='account')h.activate('other');
  if(reason==='identity')f.client.session.userId='different';
  press(action); await Promise.resolve();
  assert.deepEqual(routes,[]); assert.equal(f.requests.length,0);
});
for(const [height,scale] of [[800,1],[800,2],[280,2]]) test('sync destination shares the running job, cancellation and back without changing tabs '+height+'/'+scale,async()=>{
  const f=await fixture();
  A.experience.update(s=>{s.tab=MainTab.Actors;});
  const ui=await syncDestination({syncOnly:true},height,scale);
  try {
    assert.equal(ui.view.catalogTask.requestId,RUN);
    for(const key of ['search_hint','settings','change_account','tab_home','tab_more','sync_library'])assert.equal(forms.button(ui,key),undefined,key);
    for(const key of ['sync_summary','flush_changes','cancel_sync'])assert.ok(forms.button(ui,key),key);
    assert.ok(messages(ui).some(s=>String(s).startsWith('catalog_sync_running:')));
    press(forms.button(ui,'cancel_sync')); assert.equal(f.store.snapshot().phase,'cancelled');
    assert.equal(ui.view.onBackPress(),false);
    press(forms.button(ui,'back')); assert.equal(ui.backs(),1);
    assert.equal(f.local.experience().tab,MainTab.Actors); assert.equal(f.requests.length,0);
  } finally {ui.view.onPageHide();}
});
for (const origin of ['Settings','More']) test(origin+' shows one cancellation while keeping a distinct error',async()=>{
  const f=await fixture();
  f.store.cancel(RUN,300);
  const ui=origin==='Settings' ? await syncDestination() : page(f);
  try {
    const status=ui.view.catalogText();
    assert.ok(status.includes('cancel'),status);
    ui.view.syncMessage=status;
    assert.equal(messages(redraw(ui)).filter(s=>s===status).length,1,'duplicate cancellation');
    ui.view.syncMessage='storage_failure';
    const visible=messages(redraw(ui));
    assert.ok(visible.includes(status) && visible.includes('storage_failure'));
  } finally {ui.view.onPageHide();}
});
test('offline sync destination explains why starting is disabled and keeps the summary and outbox',async()=>{
  const f=await fixture();f.store.cancel(RUN,300);
  A.experience.update(s=>{s.offline=true; s.pending.push({id:'film',field:'favorite',value:true,revision:500,item:f.movie});});
  const ui=await syncDestination();
  try {
    const start=forms.button(ui,'sync_library');
    assert.equal(start.attrs.enabled[0],false);assert.ok(messages(ui).includes('app.string.offline_mode_enabled'));
    press(start);assert.equal(ui.events.some(x=>x[0]==='customDialog'),false);
    press(forms.button(ui,'sync_summary'));assert.ok(dialog(ui).message);
    const flush=A.flushPending;let calls=0;
    try {
      A.flushPending=async()=>{++calls;throw Error('offline_mode_enabled');};
      await press(forms.button(ui,'flush_changes'));assert.equal(calls,1);
      assert.equal(ui.view.manualSyncError,'offline_mode_enabled');assert.equal(ui.view.pendingCount,1);
    } finally {A.flushPending=flush;}
    assert.equal(f.local.experience().pending.length,1);assert.equal(f.requests.length,0);
  } finally {ui.view.onPageHide();}
});
for(const reason of ['cancel','dismiss','lock','hidden','account','next task','offline']) test('settings sync confirmation cannot queue after '+reason,async()=>{
  const f=await fixture();f.store.cancel(RUN,300);
  const ui=await syncDestination(), sync=A.sync; let calls=0;
  try {
    A.sync=async()=>{++calls;};
    press(forms.button(ui,'sync_library')); const prompt=dialog(ui);
    assert.equal(prompt.actions[0].defaultFocus,true);assert.equal(calls,0);
    if(reason==='cancel')prompt.actions[0].action();
    if(reason==='dismiss')prompt.release();
    if(reason==='lock'){ui.view.locked=true;ui.view.catalogUpdated();ui.view.locked=false;}
    if(reason==='hidden'){ui.view.onPageHide();ui.view.onPageShow();}
    if(reason==='account')h.activate('other');
    if(reason==='next task'){f.store.request(NEXT,400);f.store.cancel(NEXT,500);}
    if(reason==='offline')A.experience.update(s=>{s.offline=true;});
    await prompt.actions[1].action();assert.equal(calls,0);
    assert.equal(f.requests.length,0);assert.equal(f.store.snapshot().phase,'cancelled');
  } finally {A.sync=sync;ui.view.onPageHide();}
});
test('confirmed settings sync publishes once after leaving its page, using the original scanner and isolated files',async()=>{
  const wire=require('./catalog-wire-fixture.cjs'), f=await fixture(), gate=h.deferred(), entered=h.deferred();
  f.store.cancel(RUN,300);
  const ui=await syncDestination(), original=A.sync; let calls=0;
  A.sync=(...args)=>{++calls;return original.apply(A,args);};
  f.provider(async url=>{
    if(url.pathname.endsWith('/System/Info/Public'))return f.response({Id:'server',ProductName:'Jellyfin Server',Version:'10.10.0'});
    if(url.pathname.endsWith('/Users/Me'))return f.response({Id:'a'});
    if(url.pathname.endsWith('Views'))return f.response(wire.page([wire.library()]));
    entered.resolve(); await gate.promise;
    return f.response(wire.page([wire.movie('fresh')]));
  });
  try {
    press(forms.button(ui,'sync_library'));const prompt=dialog(ui);
    const action=prompt.actions[1].action, work=action();action();
    await Promise.race([entered.promise,work]);assert.equal(calls,1);
    assert.equal(f.store.snapshot().phase,'running',ui.view.syncMessage);
    ui.view.onPageHide();gate.resolve();await work;
    assert.equal(f.store.snapshot().phase,'complete');
    assert.deepEqual(f.local.snapshot().items.map(x=>x.Id),[wire.uuid('fresh')]);
    assert.equal(ui.view.syncMessage,'');assert.equal(ui.view.syncProgress,'');
    const again=await syncDestination();
    try {
      press(forms.button(again,'sync_summary'));
      assert.match(dialog(again).message,/^sync_summary_detail:.*:1:0:0:0$/);
    } finally {again.view.onPageHide();}
  } finally {gate.resolve();A.sync=original;ui.view.onPageHide();}
});
for(const phase of ['queued','running','waiting'])test('cold '+phase+' shows saved progress and a real cancel control',async()=>{
 const f=await fixture();f.store.update(RUN,s=>{s.phase=phase;if(phase==='waiting'){s.issue='network';s.failures=2;s.nextRetryAt=2000000000000;}return true;});const ui=page(f);
 assert.ok(messages(ui).some(s=>String(s).startsWith('catalog_sync_'+phase+':')));assert.equal(ui.view.catalogTask.requestId,RUN);assert.equal(forms.button(ui,'sync_library'),undefined);assert.ok(forms.button(ui,'cancel_sync'));assert.equal(f.requests.length,0);ui.view.onPageHide();
});
test('cold completed task reports confirmed counts instead of transient page busy state',async()=>{
 const f=await fixture();f.provider(url=>f.response(url.pathname.endsWith('Views')?f.page([f.library()]):f.page([f.movie])));await f.publish(await f.scan());const ui=page(f);assert.ok(messages(ui).includes('sync_complete:1:0'));assert.ok(forms.button(ui,'sync_library'));assert.equal(forms.button(ui,'cancel_sync'),undefined);ui.view.onPageHide();
});
test('waiting status keeps the saved retry deadline and failure count without starting a request',async()=>{
 const f=await fixture();f.store.update(RUN,s=>{s.phase=P.Waiting;s.issue='network';s.failures=3;s.nextRetryAt=2000000000000;return true;});const ui=page(f);assert.equal(ui.view.catalogView().retryAt,2000000000000);assert.ok(ui.view.catalogText().startsWith('catalog_sync_waiting:3:'));assert.equal(f.requests.length,0);ui.view.onPageHide();
});
test('offline status pauses the visible task while retaining progress and cancellation',async()=>{
 const f=await fixture(),ui=page(f);ui.view.offline=true;redraw(ui);assert.ok(messages(ui).includes('catalog_sync_paused:0'));assert.ok(forms.button(ui,'cancel_sync'));assert.equal(forms.button(ui,'sync_library'),undefined);ui.view.onPageHide();
});
test('cancel invokes the original service and survives a fresh page instance',async()=>{
 const f=await fixture(),ui=page(f);press(forms.button(ui,'cancel_sync'));assert.equal(f.store.snapshot().phase,'cancelled');redraw(ui);assert.ok(messages(ui).includes('sync_cancelled'));ui.view.onPageHide();const cold=page(f);assert.ok(messages(cold).includes('sync_cancelled'));assert.ok(forms.button(cold,'sync_library'));assert.equal(f.requests.length,0);cold.view.onPageHide();
});
test('native button observers refresh the page owner without reconstructing captured builder arguments',async()=>{
 const f=await fixture(),ui=page(f),old=forms.button(ui,'cancel_sync');
 const updates=ui.elementUpdates.filter(u=>u.kind==='Button'&&u.dependencies.has(ui.view.__generation));
 assert.ok(updates.length>0,'native cancel observer subscribes to the page generation');
 ++ui.view.generation;press(old);assert.equal(f.store.snapshot().phase,'running');
 ui.roots.length=0;for(const update of updates)update.callback(1,false);
 press(forms.button(ui,'cancel_sync'));assert.equal(f.store.snapshot().phase,'cancelled');ui.view.onPageHide();
});
test('native button observers refresh a queued task identity while its menu branch stays mounted',async()=>{
 const f=await fixture(),ui=page(f),old=forms.button(ui,'cancel_sync');
 const updates=ui.elementUpdates.filter(u=>u.kind==='Button'&&u.dependencies.has(ui.view.__catalogTask));
 assert.ok(updates.length>0,'native action observes persisted task identity');
 f.store.cancel(RUN,300);f.store.request(NEXT,400);ui.view.refreshCatalog();press(old);assert.equal(f.store.snapshot().phase,'queued');
 ui.roots.length=0;for(const update of updates)update.callback(1,false);
 press(forms.button(ui,'cancel_sync'));assert.equal(f.store.snapshot().requestId,NEXT);assert.equal(f.store.snapshot().phase,'cancelled');ui.view.onPageHide();
});
test('cancel callback from an old generation cannot cancel or invalidate a newer one',async()=>{
 const f=await fixture(),ui=page(f),old=forms.button(ui,'cancel_sync'),revision=A.syncRevision;f.store.cancel(RUN,300);f.store.request(NEXT,400);press(old);assert.equal(f.store.snapshot().requestId,NEXT);assert.equal(f.store.snapshot().phase,'queued');assert.equal(A.syncRevision,revision);ui.view.onPageHide();
});
for(const reason of ['hidden','locked','account'])test('an old cancel control is inert after '+reason,async()=>{
 const f=await fixture(),ui=page(f),old=forms.button(ui,'cancel_sync');if(reason==='hidden')ui.view.onPageHide();else if(reason==='locked'){ui.view.locked=true;AppLock.locked=true;}else{h.activate('b');ui.view.sessionClient=A.client;ui.view.generation++;}press(old);assert.equal(f.store.snapshot().phase,'running');assert.equal(f.requests.length,0);ui.view.onPageHide();
});
test('corrupt cold state is visible and cannot be mistaken for an idle successful task',async()=>{
 const f=await fixture();fs.writeFileSync(path.join(f.local.directory,'catalog-sync.json'),'{broken');const ui=page(f);assert.ok(messages(ui).includes('catalog_sync_state_invalid'));assert.equal(forms.button(ui,'sync_library').attrs.enabled[0],false);assert.ok(forms.button(ui,'catalog_sync_reset'));assert.equal(f.requests.length,0);ui.view.onPageHide();
});
test('reset stays behind its original confirmation and preserves snapshots videos and pending edits',async()=>{
 const f=await fixture(),file=path.join(f.local.directory,'catalog-sync.json');A.experience.update(s=>{s.pending.push({id:'film',field:'favorite',value:true,revision:500,item:f.movie});});fs.writeFileSync(file,'{broken åäö');const video=path.join(f.local.directory,'keep-video.bin');fs.writeFileSync(video,'video');const ui=page(f);press(forms.button(ui,'catalog_sync_reset'));assert.equal(fs.readFileSync(file,'utf8'),'{broken åäö');const confirm=dialog(ui);assert.equal(ui.normalize(confirm.message),'app.string.catalog_sync_reset_confirm');await confirm.actions.at(-1).action();assert.equal(f.store.snapshot().phase,'idle');assert.equal(A.experience.snapshot().pending.length,1);assert.equal(A.experience.snapshot().catalogTracking,undefined);assert.equal(fs.readFileSync(video,'utf8'),'video');f.kept();assert.equal(ui.view.syncMessage,'catalog_sync_reset_done');assert.ok(fs.readdirSync(f.local.directory).some(n=>n.startsWith('catalog-sync.json.corrupt-')));assert.equal(f.requests.length,0);ui.view.onPageHide();
});
for (const cause of ['cancel','outside','reopen','background','closing','renewal','hide-return','PIN cycle','leave tab']) {
 test('reset keeps the original damaged bytes and never dispatches after '+cause,async()=>{
  const f=await fixture(),file=path.join(f.local.directory,'catalog-sync.json');
  fs.writeFileSync(file,'{broken');
  const ui=page(f),open=()=>{press(forms.button(ui,'catalog_sync_reset'));return dialog(ui);};
  const original=A.repairCatalog;let calls=0;
  A.repairCatalog=async(...args)=>{++calls;return original.apply(A,args);};
  try {
   const old=open();
   assert.equal(old.actions[0].defaultFocus,true);
   if(cause==='cancel')old.actions[0].action();
   if(cause==='outside')old.release();
   const fresh=cause==='reopen'?open():undefined;
   if(cause==='closing')old.choose(1);
   if(cause==='background'||cause==='closing'){AppLock.background();AppLock.foreground();}
   if(cause==='renewal'){A.client.session.token='renewed';await S.save(f.client.session);}
   if(cause==='hide-return'){ui.view.onPageHide();ui.view.discoveryVisible=true;}
   if(cause==='PIN cycle'){ui.view.locked=true;ui.view.catalogUpdated();ui.view.locked=false;}
   if(cause==='leave tab')ui.view.tab=MainTab.Actors;
   await new Promise(setImmediate);await old.actions[1].action();
   assert.equal(calls,0);assert.equal(fs.readFileSync(file,'utf8'),'{broken');
   assert.equal(ui.view.catalogRepairing,false);
   if(fresh){await fresh.actions[1].action();await fresh.actions[1].action();assert.equal(calls,1);assert.equal(f.store.snapshot().phase,'idle');}
   f.kept();
  } finally {A.repairCatalog=original;ui.view.onPageHide();}
 });
}
test('repair waiting for the scanner cannot write or report success after backgrounding',async()=>{
 const {CatalogRunner}=h.load('service/CatalogRunner.ets');
 const f=await fixture(),file=path.join(f.local.directory,'catalog-sync.json'),entered=h.deferred(),gate=h.deferred();
 fs.writeFileSync(file,'{broken');
 const ui=page(f),original=CatalogRunner.quiesce;
 press(forms.button(ui,'catalog_sync_reset'));
 CatalogRunner.quiesce=async()=>{entered.resolve();await gate.promise;};
 try {
  const action=dialog(ui).actions[1].action;
  const pending=action();await Promise.race([pending,entered.promise]);
  assert.equal(ui.view.catalogRepairing,true);
  AppLock.background();AppLock.foreground();
  gate.resolve();await pending;
  assert.equal(fs.readFileSync(file,'utf8'),'{broken');assert.equal(ui.view.catalogRepairing,false);
  assert.equal(ui.view.syncMessage,'');f.kept();
 } finally {gate.resolve();CatalogRunner.quiesce=original;ui.view.onPageHide();}
});
test('an old repair confirmation cannot modify the next account',async()=>{
 const f=await fixture(),file=path.join(f.local.directory,'catalog-sync.json');fs.writeFileSync(file,'{broken');const ui=page(f);press(forms.button(ui,'catalog_sync_reset'));const confirm=dialog(ui);h.activate('b');ui.view.sessionClient=A.client;ui.view.generation++;await confirm.actions.at(-1).action();assert.equal(fs.readFileSync(file,'utf8'),'{broken');assert.equal(new Store(h.context,A.client.session).snapshot().phase,'idle');ui.view.onPageHide();
});
test('stale same-account repair confirmation cannot reset a newer queued generation',async()=>{
 const f=await fixture(),file=path.join(f.local.directory,'catalog-sync.json'),original=fs.readFileSync(file);fs.writeFileSync(file,'{broken');const ui=page(f);press(forms.button(ui,'catalog_sync_reset'));const confirm=dialog(ui);fs.writeFileSync(file,original);f.store.cancel(RUN,300);f.store.request(NEXT,400);const fresh=fs.readFileSync(file);await confirm.actions.at(-1).action();assert.deepEqual(fs.readFileSync(file),fresh);assert.equal(ui.view.syncMessage,'sync_cancelled');ui.view.onPageHide();
});
test('page watch callback consumes background publication but ignores updates while hidden',async()=>{
 const f=await fixture(),ui=page(f);f.provider(url=>f.response(url.pathname.endsWith('Views')?f.page([f.library()]):f.page([f.movie])));const snapshot=await f.publish(await f.scan());A.snapshot=snapshot;ui.view.catalogUpdated();assert.equal(ui.view.lastSyncedAt,snapshot.syncedAt);assert.equal(ui.view.catalogTask.phase,'complete');ui.view.onPageHide();const value=ui.view.catalogTask;ui.view.catalogTask=undefined;ui.view.catalogUpdated();assert.equal(ui.view.catalogTask,undefined);assert.equal(value.phase,'complete');
});
for(const [scale,height]of [[1,800],[2,800],[2,280]])test('queued controls retain readable full-width targets at '+scale+'x/'+height,async()=>{
 const f=await fixture();f.store.update(RUN,s=>{s.phase=P.Queued;return true;});const ui=page(f,scale,height),cancel=forms.button(ui,'cancel_sync');assert.ok(cancel.attrs.constraintSize[0].minHeight>=52);assert.ok(forms.flat(ui.roots).some(n=>n.type==='Text'&&String(n.args[0]).startsWith('catalog_sync_queued:')));ui.view.onPageHide();
});
test('presentation distinguishes retry exhaustion authentication and storage recovery',()=>{
 const f=setup(),state=f.store.snapshot();assert.equal(catalogTaskView({...state,phase:'failed',issue:'network',failures:6}).key,'catalog_sync_exhausted');assert.equal(catalogTaskView({...state,phase:'blocked',issue:'authentication'}).key,'catalog_sync_auth_required');assert.equal(catalogTaskView({...state,phase:'failed',issue:'storage'}).canRepair,true);assert.equal(catalogTaskView(undefined,'catalog_sync_storage_failed').canRepair,false);assert.equal(catalogTaskView(undefined,'catalog_sync_state_invalid').canStart,false);
});
(async()=>{for(const[name,run]of tests){try{await run();console.log('PASS '+name);}finally{C.background();C.stop();if(C.running)await C.running.work;C.context=undefined;++C.contextRevision;if(C.reconciling)await C.reconciling;}}console.log(`${tests.length} catalog page regressions passed. Original SDK tree/callback fixtures do not prove native geometry or OS recovery.`);})().catch(error=>{console.error(error);process.exitCode=1;});
