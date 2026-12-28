// Real coordinator, Asset credential store, runner and file journal. OS scheduler, HTTP and clock are explicit fixtures.
const assert=require('node:assert/strict');
const wire=require('./catalog-wire-fixture.cjs');
global.AppStorage||={values:new Map(),setOrCreate(key,value){this.values.set(key,value);}};
const {setup,h,A,P,RUN}=require('./catalog-resume-fixture.cjs');
const {CatalogWork:C}=h.load('service/CatalogWork.ets'),{SessionStore:S}=h.load('service/SessionStore.ets');
const {AppLock}=h.load('service/AppLock.ets'),{NetworkPolicy,NetworkOptions}=h.load('utils/NetworkOptions.ts');
const {NetworkPreferences}=h.load('service/NetworkPreferences.ets'),{CatalogSyncAbility}= {CatalogSyncAbility:h.load('entryability/CatalogSyncAbility.ets').default};
const scheduler=h.platform.get('@ohos.resourceschedule.workScheduler'),asset=h.platform.get('@ohos.security.asset'),net=h.platform.get('@ohos.net.connection');
const originalAsset=asset.query,originalUptime=h.platform.get('@ohos.systemDateTime').getUptime,originalDate=Date.now;
const tests=[],test=(name,run)=>tests.push([name,run]),flush=async()=>{for(let i=0;i<120;i++)await Promise.resolve();};
let time,events,handlers,registered,unregistered;
function coldLock(){Object.assign(AppLock,{initialized:false,initialization:undefined,secret:undefined,locked:true,enabled:false,fault:false});}
function savedPin(){const crypto=require('node:crypto'),salt=Array.from({length:16},(_,i)=>i);return new Uint8Array(Buffer.from(JSON.stringify({version:1,iterations:210000,salt,hash:Array.from(crypto.pbkdf2Sync('123456',Buffer.from(salt),210000,32,'sha256'))})));}
async function fixture(){
 const f=setup();f.library=()=>wire.library('movies');f.page=wire.page;h.context.applicationInfo={name:'com.cineisle.fixture'};NetworkPolicy.publish(new NetworkOptions());NetworkPolicy.networkAvailable=undefined;
 Object.assign(NetworkPreferences,{context:undefined,store:undefined,loading:undefined,writes:Promise.resolve(),persisted:'',issue:''});
 Object.assign(C,{context:undefined,observer:undefined,revised:undefined,interactive:false,timer:-1,wakeRevision:0,net:undefined,running:undefined,reconciling:undefined,reconcileAgain:false,priority:[],issue:''});C.progress.clear();
 time=require('./resource-timeout-fixture.cjs').clock({call:(_name,fn)=>fn()});h.platform.get('@ohos.systemDateTime').getUptime=()=>time.now();Date.now=()=>1000+time.now();
 events=[];handlers=[];registered=unregistered=0;scheduler.jobs.clear();scheduler.calls.length=0;
 scheduler.obtainAllWorks=async()=>{scheduler.calls.push(['all']);return [...scheduler.jobs.values()];};
 scheduler.startWork=work=>{scheduler.calls.push(['start',work]);scheduler.jobs.set(work.workId,work);};
 scheduler.stopWork=(work,cancel)=>{scheduler.calls.push(['stop',work.workId,cancel]);scheduler.jobs.delete(work.workId);};
 net.createNetConnection=()=>({on(event,fn){assert.equal(event,'netAvailable');handlers.push(fn);},register(cb){registered++;cb();},unregister(cb){unregistered++;cb();}});
 h.capabilities.add('SystemCapability.ResourceSchedule.WorkScheduler');await S.save(f.client.session);C.configure(h.context);
 f.store.update(RUN,s=>{s.phase=P.Queued;return true;});
 const provide=body=>f.provider((url,options)=>{
  if(url.pathname.endsWith('/System/Info/Public'))return f.response({Id:'server',ProductName:'Jellyfin Server',Version:'10.10.0'});
  if(url.pathname.endsWith('/Users/Me'))return f.response({Id:'a'});
  return body(url,options);
 });
 provide(url=>f.response(url.pathname.endsWith('Views')?f.page([f.library()]):f.page([wire.movie('fresh')])));
 return {...f,provide,observe:()=>C.configure(h.context,(session,state,snapshot)=>events.push({session,state,snapshot}))};
}
async function settle(){await flush();for(let n=0;n<10;n++){const pending=C.reconciling;if(!pending)break;await pending;await flush();}}
async function cleanup(){C.background();C.stop();if(C.running)await C.running.work;asset.query=originalAsset;await settle();C.context=undefined;C.observer=undefined;time.restore();h.platform.get('@ohos.systemDateTime').getUptime=originalUptime;Date.now=originalDate;}
test('persisted catalog registration is independent of the existing outbox and contains no credentials',async()=>{
 const f=await fixture();scheduler.jobs.set(1701,{workId:1701,abilityName:'PendingSyncAbility',bundleName:'com.cineisle.fixture'});await C.reconcile();
 const work=scheduler.jobs.get(1702);assert.deepEqual(work,{workId:1702,bundleName:'com.cineisle.fixture',abilityName:'CatalogSyncAbility',isPersisted:true,networkType:0,isRepeat:true,repeatCycleTime:7200000});assert.equal(scheduler.jobs.get(1701).abilityName,'PendingSyncAbility');assert.ok(!JSON.stringify(work).includes(f.client.session.token));assert.equal(f.requests.length,0);
});
test('active KEEP request retains its identity and only one OS registration',async()=>{
 const f=await fixture(),first=C.request(f.client.session),second=C.request(f.client.session);await settle();assert.equal(first.requestId,RUN);assert.equal(second.requestId,RUN);assert.equal(scheduler.calls.filter(c=>c[0]==='start').length,1);assert.equal(f.requests.length,0);
});
test('a failed OS query is not treated as an absent registered job',async()=>{
 const f=await fixture();scheduler.jobs.set(1701,{workId:1701});scheduler.obtainAllWorks=async()=>{throw Object.assign(Error('SDK query unavailable'),{code:9700003});};await C.reconcile();assert.equal(C.issue,'catalog_sync_schedule_unavailable');assert.equal(scheduler.calls.length,0);assert.equal(f.store.snapshot().phase,'queued');assert.ok(scheduler.jobs.has(1701));
});
test('registration failure preserves intent and a later reconciliation repairs registration',async()=>{
 const f=await fixture(),start=scheduler.startWork;scheduler.startWork=()=>{throw Object.assign(Error('SDK register unavailable'),{code:9700005});};await C.reconcile();assert.equal(C.issue,'catalog_sync_schedule_unavailable');assert.equal(f.store.snapshot().phase,'queued');assert.equal(f.requests.length,0);scheduler.startWork=start;await C.reconcile();assert.ok(scheduler.jobs.has(1702));assert.equal(C.issue,'');
});
test('conflicting work identity is visible and never stopped or replaced',async()=>{
 await fixture();const work={workId:1702,abilityName:'OtherAbility',bundleName:'com.cineisle.fixture'};scheduler.jobs.set(1702,work);await C.reconcile();assert.equal(C.issue,'catalog_sync_schedule_unavailable');assert.equal(scheduler.jobs.get(1702),work);assert.equal(scheduler.calls.some(c=>c[0]==='start'||c[0]==='stop'),false);
});
test('cancelling the final catalog intent removes only its own OS work',async()=>{
 const f=await fixture();scheduler.jobs.set(1701,{workId:1701});await C.reconcile();C.cancel(f.client.session,RUN);await settle();assert.equal(f.store.snapshot().phase,'cancelled');assert.equal(scheduler.jobs.has(1702),false);assert.ok(scheduler.jobs.has(1701));assert.deepEqual(scheduler.calls.filter(c=>c[0]==='stop'),[['stop',1702,true]]);
});
test('cold worker context restores actual saved credentials without an AppService UI client',async()=>{
 const f=await fixture();A.client=undefined;A.local=undefined;const outcomes=await C.run();assert.equal(outcomes.length,1);assert.equal(outcomes[0].state.phase,'complete');assert.deepEqual(f.local.snapshot().items.map(i=>i.Id),[wire.uuid('fresh')]);assert.equal(f.requests.length,4);assert.equal(C.running,undefined);await settle();assert.equal(scheduler.jobs.has(1702),false);
});
test('OS entry ignores other work IDs and runs the shared engine for its own ID',async()=>{
 const f=await fixture(),ability=new CatalogSyncAbility();ability.context=h.context;ability.onWorkStart({workId:1701});assert.equal(C.running,undefined);assert.equal(f.requests.length,0);ability.onWorkStart({workId:1702});assert.ok(C.running);await C.running.work;assert.equal(f.store.snapshot().phase,'complete');
});
test('background work respects the PIN gate and leaves the intent eligible for unlock',async()=>{
 const f=await fixture();AppLock.locked=true;await C.run();assert.equal(f.requests.length,0);assert.equal(f.store.snapshot().phase,'queued');AppLock.locked=false;await C.run();assert.equal(f.store.snapshot().phase,'complete');
});
test('manual offline mode leaves catalog work durable without network traffic',async()=>{
 const f=await fixture();A.experience.update(s=>{s.offline=true;});await C.run();await settle();assert.equal(f.requests.length,0);assert.equal(f.store.snapshot().phase,'queued');assert.ok(scheduler.jobs.has(1702));assert.throws(()=>C.request(f.client.session),/offline_mode_enabled/);A.experience.update(s=>{s.offline=false;});await C.run();assert.equal(f.store.snapshot().phase,'complete');
});
test('removed credentials after an in-flight response cannot publish a page or snapshot',async()=>{
 const f=await fixture(),seen=h.deferred(),gate=h.deferred();f.provide(url=>{if(url.pathname.endsWith('Views')){seen.resolve();return gate.promise;}return f.response(f.page([]));});const run=C.run();await seen.promise;await S.clear();assert.equal((await S.list()).length,0);gate.resolve(f.response(f.page([f.library()])));await run;assert.equal(f.store.snapshot().initialized,false);assert.equal(f.store.snapshot().pageCount,0);assert.equal(f.store.snapshot().failures,0);f.kept();await settle();assert.equal(scheduler.jobs.has(1702),false);
});
test('rotating the saved token rejects late results and resumes with the new credential',async()=>{
 const f=await fixture(),seen=h.deferred(),gate=h.deferred();f.provide(url=>{if(url.pathname.endsWith('Views')){seen.resolve();return gate.promise;}return f.response(f.page([]));});const run=C.run();await seen.promise;await S.save({...f.client.session,token:'fixture-rotated-token'});gate.resolve(f.response(f.page([f.library()])));await run;assert.equal(f.store.snapshot().pageCount,0);f.kept();
 f.provide(url=>f.response(url.pathname.endsWith('Views')?f.page([f.library()]):f.page([wire.movie('fresh')])));const before=f.requests.length;await C.run();assert.equal(f.store.snapshot().phase,'complete');assert.ok(f.requests.slice(before).filter(r=>!r.url.pathname.endsWith('Public')).every(r=>r.options.header.Authorization.includes('fixture-rotated-token')));
});
test('network failure records its retry deadline and foreground wake never retries early',async()=>{
 const f=await fixture();f.provider(()=>{throw Object.assign(Error('SDK network unavailable'),{code:2300006});});await C.run();const state=f.store.snapshot();assert.equal(state.phase,'waiting');assert.equal(state.failures,1);assert.equal(state.nextRetryAt,31000);const before=f.requests.length;C.foreground();time.tick(500);await C.running?.work;await settle();assert.equal(f.requests.length,before);time.tick(29499);await flush();assert.equal(f.requests.length,before);time.tick(1);if(C.running)await C.running.work;await settle();assert.equal(f.store.snapshot().failures,2);
});
test('network listener is released in background and its late callback cannot schedule work',async()=>{
 const f=await fixture();h.capabilities.add('SystemCapability.Communication.NetManager.Core');C.foreground();assert.equal(registered,1);const old=handlers[0];C.background();assert.equal(unregistered,1);old();time.tick(1000);await settle();assert.equal(f.requests.length,0);assert.equal(C.timer,-1);C.foreground();assert.equal(registered,2);
});
test('OS stop closes owned metadata HTTP and a later OS start resumes the durable task',async()=>{
 const f=await fixture(),seen=h.deferred(),gate=h.deferred(),ability=new CatalogSyncAbility();ability.context=h.context;f.provide(url=>{if(url.pathname.endsWith('Views')){seen.resolve();return gate.promise;}return f.response(f.page([wire.movie('fresh')]));});ability.onWorkStart({workId:1702});const running=C.running.work;await seen.promise;ability.onWorkStop({workId:1701});assert.equal(C.running.stopped,false);ability.onWorkStop({workId:1702});await running;assert.equal(f.store.snapshot().phase,'queued');assert.equal(f.store.snapshot().failures,0);f.kept();gate.resolve(f.response(f.page([f.library()])));await flush();f.provide(url=>f.response(url.pathname.endsWith('Views')?f.page([f.library()]):f.page([wire.movie('fresh')])));ability.onWorkStart({workId:1702});await C.running.work;assert.equal(f.store.snapshot().phase,'complete');
});
test('OS stop returns even while the Asset credential read remains pending',async()=>{
 const f=await fixture(),seen=h.deferred(),gate=h.deferred();asset.query=async attrs=>{seen.resolve();await gate.promise;return originalAsset(attrs);};const running=C.run();await seen.promise;C.stop();const outcomes=await running;assert.deepEqual(outcomes,[]);assert.equal(f.requests.length,0);assert.equal(C.running,undefined);gate.resolve();asset.query=originalAsset;await settle();assert.equal(f.requests.length,0);f.kept();
});
test('whole worker budget includes delayed startup reads before a runner lease exists',async()=>{
 const f=await fixture(),seen=h.deferred(),gate=h.deferred();asset.query=async attrs=>{seen.resolve();await gate.promise;return originalAsset(attrs);};const running=C.run();await seen.promise;time.tick(80000);await running;assert.equal(C.running,undefined);assert.equal(f.requests.length,0);assert.equal(f.store.snapshot().phase,'queued');gate.resolve();asset.query=originalAsset;await settle();assert.equal(f.requests.length,0);f.kept();
});
test('observer gets the correct completed account and cannot roll back a durable publish',async()=>{
 const f=await fixture();f.observe();await C.run();const complete=events.filter(e=>e.snapshot);assert.equal(complete.length,1);assert.equal(complete[0].session.userId,'a');assert.equal(complete[0].state.requestId,RUN);assert.deepEqual(complete[0].snapshot.items.map(i=>i.Id),[wire.uuid('fresh')]);
});
test('cold worker completes without AppService UI state or an ArkUI AppStorage global',async()=>{
 const f=await fixture();A.client=undefined;A.local=undefined;A.experience=undefined;C.observer=undefined;C.revised=undefined;
 coldLock();
 const saved=global.AppStorage;delete global.AppStorage;let outcomes;
 try{outcomes=await C.run();}finally{global.AppStorage=saved;}
 assert.equal(outcomes.length,1,'a cold lock must initialize before the non-UI worker can run');
 assert.equal(outcomes[0].state.phase,'complete','non-UI worker must publish without ArkUI AppStorage');assert.deepEqual(f.local.snapshot().items.map(i=>i.Id),[wire.uuid('fresh')]);assert.equal(f.requests.length,4);assert.equal(A.client,undefined);
});
test('cold headless initialization honors the saved PIN and never rewrites its Asset',async()=>{
 const f=await fixture(),crypto=require('node:crypto'),salt=Array.from({length:16},(_,i)=>i);
 const raw=new Uint8Array(Buffer.from(JSON.stringify({version:1,iterations:210000,salt,hash:Array.from(crypto.pbkdf2Sync('123456',Buffer.from(salt),210000,32,'sha256'))})));
 h.assets.set('cineisle.app.lock.v1',raw);coldLock();const saved=global.AppStorage;delete global.AppStorage;
 try{
  await C.run();assert.equal(AppLock.enabled,true);assert.equal(AppLock.locked,true);assert.equal(AppLock.fault,false);assert.equal(AppLock.permit(),false);assert.equal(f.requests.length,0);assert.equal(f.store.snapshot().phase,'queued');
  assert.equal(await AppLock.unlock('123456'),true);await C.run();assert.equal(f.store.snapshot().phase,'complete');assert.equal(f.requests.length,4);assert.deepEqual(h.assets.get('cineisle.app.lock.v1'),raw);
 }finally{global.AppStorage=saved;}
});
for(const failure of ['unreadable','corrupt'])test('cold headless PIN '+failure+' fails closed without charging a catalog retry',async()=>{
 const f=await fixture();coldLock();
 if(failure==='unreadable')asset.query=async()=>{throw Error('owned Asset access unavailable');};
 else h.assets.set('cineisle.app.lock.v1',new Uint8Array(Buffer.from('{"version":99}')));
 const saved=global.AppStorage;delete global.AppStorage;
 try{
  await C.run();assert.equal(AppLock.locked,true);assert.equal(AppLock.fault,true);assert.equal(AppLock.permit(),false);assert.equal(f.requests.length,0);assert.equal(f.store.snapshot().phase,'queued');assert.equal(f.store.snapshot().failures,0);f.kept();
 }finally{global.AppStorage=saved;asset.query=originalAsset;}
});
test('OS invocation rechecks a PIN enabled by another runtime while metadata is held',async()=>{
 const f=await fixture();coldLock();await AppLock.ensureInitialized();const seen=h.deferred(),gate=h.deferred(),ability=new CatalogSyncAbility();ability.context=h.context;
 f.provide(url=>{if(url.pathname.endsWith('Views'))return f.response(f.page([f.library()]));seen.resolve();return gate.promise;});
 ability.onWorkStart({workId:1702});const running=C.running.work;await seen.promise;
 h.assets.set('cineisle.app.lock.v1',savedPin());assert.equal(AppLock.enabled,false);assert.equal(AppLock.permit(),true);
 gate.resolve(f.response(f.page([wire.movie('fresh')])));await running;
 assert.equal(f.store.snapshot().phase,'queued');assert.equal(f.store.snapshot().pageCount,0);assert.equal(f.store.snapshot().failures,0);f.kept();
 h.assets.delete('cineisle.app.lock.v1');f.provide(url=>f.response(url.pathname.endsWith('Views')?f.page([f.library()]):f.page([wire.movie('fresh')])));
 ability.onWorkStart({workId:1702});await C.running.work;assert.equal(f.store.snapshot().phase,'complete');assert.equal(f.store.snapshot().requestId,RUN);
});
test('OS invocation rejects a new PIN after the last page is durable and before publishing',async()=>{
 const f=await fixture();coldLock();await AppLock.ensureInitialized();const io=h.platform.get('@ohos.file.fs'),rename=io.renameSync;let changed=false;
 io.renameSync=(from,to)=>{const value=rename(from,to);if(!changed&&String(to).endsWith('/catalog-sync.json')){const state=f.store.snapshot();if(state.pageCount===1&&state.libraryIndex===1){changed=true;h.assets.set('cineisle.app.lock.v1',savedPin());}}return value;};
 try{const ability=new CatalogSyncAbility();ability.context=h.context;ability.onWorkStart({workId:1702});await C.running.work;}finally{io.renameSync=rename;}
 assert.equal(changed,true);assert.equal(AppLock.permit(),true);assert.equal(f.store.snapshot().phase,'queued');assert.equal(f.store.snapshot().pageCount,1);assert.equal(f.store.snapshot().failures,0);f.kept();
});
test('OS invocation checks fresh PIN before the authenticated request after server discovery',async()=>{
 const f=await fixture();coldLock();await AppLock.ensureInitialized();const seen=h.deferred(),gate=h.deferred(),ability=new CatalogSyncAbility();ability.context=h.context;
 f.provider(url=>{if(url.pathname.endsWith('/System/Info/Public')){seen.resolve();return gate.promise;}if(url.pathname.endsWith('/Users/Me'))return f.response({Id:'a'});return f.response(url.pathname.endsWith('Views')?f.page([f.library()]):f.page([wire.movie('fresh')]));});
 ability.onWorkStart({workId:1702});const running=C.running.work;await seen.promise;h.assets.set('cineisle.app.lock.v1',savedPin());gate.resolve(f.response({Id:'server',ProductName:'Jellyfin Server',Version:'10.10.0'}));await running;
 assert.equal(f.requests.some(r=>r.url.pathname.endsWith('/Users/Me')),false);assert.equal(f.store.snapshot().failures,0);assert.equal(f.store.snapshot().phase,'queued');f.kept();
});
for(const end of ['OS stop','slice expiry'])test('late background PIN read after '+end+' cannot interrupt the next foreground owner',async()=>{
 const f=await fixture();coldLock();await AppLock.ensureInitialized();const seen=h.deferred(),oldRead=h.deferred();let attrsSaved,pinReads=0;
 asset.query=async attrs=>{if(new TextDecoder().decode(attrs.get('alias'))==='cineisle.app.lock.v1'&&++pinReads===2){attrsSaved=attrs;seen.resolve();return oldRead.promise;}return originalAsset(attrs);};
 const oldRun=C.run(true);await seen.promise;h.assets.set('cineisle.app.lock.v1',savedPin());const stale=await originalAsset(attrsSaved);h.assets.delete('cineisle.app.lock.v1');
 if(end==='OS stop')C.stop();else time.tick(80000);
 await oldRun;asset.query=originalAsset;
 const newSeen=h.deferred(),newRead=h.deferred();f.provide(url=>{if(url.pathname.endsWith('Views')){newSeen.resolve();return newRead.promise;}return f.response(f.page([wire.movie('fresh')]))});
 let finished=false;const next=C.run().finally(()=>{finished=true;});await newSeen.promise;oldRead.resolve(stale);await flush();
 assert.equal(finished,false,'the old PIN result must not cancel a later task for the same account');assert.equal(f.store.snapshot().phase,'running');assert.equal(f.store.snapshot().failures,0);f.kept();
 newRead.resolve(f.response(f.page([f.library()])));await next;assert.equal(f.store.snapshot().phase,'complete');assert.equal(f.store.snapshot().requestId,RUN);assert.equal(f.store.snapshot().failures,0);
});
test('removing a saved PIN lets a later OS invocation resume despite its old locked cache',async()=>{
 const f=await fixture();h.assets.set('cineisle.app.lock.v1',savedPin());coldLock();await AppLock.ensureInitialized();const ability=new CatalogSyncAbility();ability.context=h.context;
 ability.onWorkStart({workId:1702});await C.running.work;assert.equal(f.requests.length,0);assert.equal(f.store.snapshot().phase,'queued');assert.equal(AppLock.permit(),false);
 h.assets.delete('cineisle.app.lock.v1');ability.onWorkStart({workId:1702});await C.running.work;
 assert.equal(f.store.snapshot().phase,'complete');assert.equal(f.store.snapshot().requestId,RUN);assert.equal(f.requests.length,4);assert.equal(AppLock.locked,true,'background admission must not fabricate a UI unlock');
});
test('an unlocked foreground PIN remains usable while the OS invocation stays gated',async()=>{
 const f=await fixture(),raw=savedPin();h.assets.set('cineisle.app.lock.v1',raw);coldLock();await AppLock.ensureInitialized();assert.equal(await AppLock.unlock('123456'),true);
 const ability=new CatalogSyncAbility();ability.context=h.context;ability.onWorkStart({workId:1702});await C.running.work;assert.equal(f.requests.length,0);assert.equal(f.store.snapshot().phase,'queued');
 await C.run();assert.equal(f.store.snapshot().phase,'complete');assert.equal(f.requests.length,4);assert.deepEqual(h.assets.get('cineisle.app.lock.v1'),raw);
});
for(const failure of ['unreadable','corrupt'])test('warm OS invocation fails closed on fresh '+failure+' PIN policy without a retry',async()=>{
 const f=await fixture();coldLock();await AppLock.ensureInitialized();
 if(failure==='unreadable')asset.query=async attrs=>{if(new TextDecoder().decode(attrs.get('alias'))==='cineisle.app.lock.v1')throw Error('owned PIN policy unreadable');return originalAsset(attrs);};
 else h.assets.set('cineisle.app.lock.v1',new Uint8Array(Buffer.from('{"version":99}')));
 const ability=new CatalogSyncAbility();ability.context=h.context;ability.onWorkStart({workId:1702});await C.running.work;
 assert.equal(AppLock.permit(),true,'the stale unlocked cache is the negative control');assert.equal(f.requests.length,0);assert.equal(f.store.snapshot().phase,'queued');assert.equal(f.store.snapshot().failures,0);f.kept();
});
test('a failed optional revision observer cannot turn a durable scan into a retry',async()=>{
 const f=await fixture();let notifications=0;C.configure(h.context,undefined,()=>{notifications++;throw Error('owned UI revision observer unavailable');});
 const outcomes=await C.run();assert.ok(notifications>0);assert.equal(outcomes[0].state.phase,'complete');assert.equal(outcomes[0].state.failures,0);assert.deepEqual(f.local.snapshot().items.map(i=>i.Id),[wire.uuid('fresh')]);
});
test('explicit start uses the persisted intent and propagates progress failure as a resumable outcome',async()=>{
 const f=await fixture(),error=Error('owned visible progress failure');const outcome=await C.start(f.client.session,()=>{throw error;});assert.equal(outcome.error,error);assert.equal(outcome.state.phase,'queued');assert.equal(outcome.state.pageCount,0);assert.equal(outcome.state.failures,0);f.kept();
});
test('missing scheduler capability is visible while an explicit foreground scan still works',async()=>{
 const f=await fixture();h.capabilities.delete('SystemCapability.ResourceSchedule.WorkScheduler');await C.reconcile();assert.equal(C.issue,'catalog_sync_schedule_unavailable');const outcome=await C.start(f.client.session,()=>{});assert.equal(outcome.state.phase,'complete');assert.equal(scheduler.jobs.size,0);
});
(async()=>{for(const[name,run]of tests){try{await run();console.log('PASS '+name);}finally{if(time)await cleanup();}}console.log(`${tests.length} catalog work regressions passed. OS scheduler/HTTP/clock fixtures do not prove native scheduling or real Jellyfin.`);})().catch(error=>{console.error(error);process.exitCode=1;});
