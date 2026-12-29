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
