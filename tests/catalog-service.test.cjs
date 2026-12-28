// Actual AppService.sync -> CatalogWork -> private REST client -> scanner/publisher, with real isolated files.
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const wire=require('./catalog-wire-fixture.cjs');
global.AppStorage||={setOrCreate(){}};
const {setup,h,A,P,RUN,io}=require('./catalog-resume-fixture.cjs');
const {CatalogWork:C}=h.load('service/CatalogWork.ets'),{SessionStore:S}=h.load('service/SessionStore.ets');
const {NetworkPolicy,NetworkOptions}=h.load('utils/NetworkOptions.ts');
const tests=[],test=(name,run)=>tests.push([name,run]),flush=async()=>{for(let i=0;i<150;i++)await Promise.resolve();};
const originalDate=Date.now,uptime=h.platform.get('@ohos.systemDateTime'),originalUptime=uptime.getUptime;let time;
async function fixture(){
 const f=setup();f.page=wire.page;f.library=wire.library;h.context.applicationInfo={name:'com.cineisle.fixture'};NetworkPolicy.publish(new NetworkOptions());NetworkPolicy.networkAvailable=undefined;
 h.load('utils/Strings.ets').initializeStrings(h.context.resourceManager);
 time=require('./resource-timeout-fixture.cjs').clock({call:(_name,fn)=>fn()});Date.now=()=>1000+time.now();uptime.getUptime=()=>time.now();
 await S.save(f.client.session);h.capabilities.add('SystemCapability.ResourceSchedule.WorkScheduler');const scheduler=h.platform.get('@ohos.resourceschedule.workScheduler');scheduler.jobs.clear();scheduler.calls.length=0;
 f.store.update(RUN,state=>{state.phase=P.Queued;return true;});
 const provide=body=>f.provider((url,options)=>{
  if(url.pathname.endsWith('/System/Info/Public'))return f.response({Id:'server',ProductName:'Jellyfin Server',Version:'10.10.0'});
  if(url.pathname.endsWith('/Users/Me'))return f.response({Id:'a'});
  return body(url,options);
 });
 provide(url=>f.response(url.pathname.endsWith('Views')?f.page([f.library()]):f.page([wire.movie('fresh')])));
 return {...f,provide,scheduler};
}
async function settle(){await flush();for(let i=0;i<10&&C.reconciling;i++){await C.reconciling;await flush();}}
async function cleanup(){C.background();C.stop();if(C.running)await C.running.work;await settle();C.context=undefined;time.restore();Date.now=originalDate;uptime.getUptime=originalUptime;}
test('a confirmed deletion during the second library survives publication and cold account restore', async () => {
  const f = await fixture(), first = wire.library('movies', 'first'), second = wire.library('movies', 'second');
  const target = wire.movie('deleted', { CanDelete: true }), kept = wire.movie('retained');
  const held = h.deferred(), entered = h.deferred();
  f.provide((url, options) => {
    if (url.pathname.endsWith('Views')) return f.response(f.page([first, second]));
    if (url.pathname.endsWith('/Items/' + target.Id)) {
      return options.method === 'DELETE' ? { responseCode: 204, result: '' } : f.response(target);
    }
    if (url.searchParams.get('parentId') === first.Id) return f.response(f.page([target]));
    entered.resolve();
    return held.promise;
  });
  const progress = [], running = A.sync(message => progress.push(message));
  await entered.promise;
  try {
    assert.equal(f.store.snapshot().pageCount, 1);
    await A.deleteMedia(target);
    assert.equal(f.requests.filter(r => r.options.method === 'DELETE').length, 1);
  } finally { held.resolve(f.response(f.page([kept]))); }
  await running;
  const state = f.store.snapshot();
  assert.deepEqual(A.snapshot.items.map(item => item.Id), [kept.Id]);
  assert.deepEqual(f.local.snapshot().memberships.map(row => row.itemIds), [[], [kept.Id]]);
  assert.equal(state.processedItems, 2);
  assert.equal(state.publishedItems, 1);
  assert.equal(state.completion.movies, 1);
  assert.equal(progress.at(-1), 'sync_complete:1,0');
  A.useClient(f.client);
  assert.deepEqual(A.snapshot.items.map(item => item.Id), [kept.Id]);
});
for (const stage of ['observer', 'manual completion']) {
  test('a delayed ' + stage + ' cannot overwrite a deletion after catalog commit', async () => {
    const f = await fixture(), target = wire.movie('fresh', { CanDelete: true });
    const { CatalogRunner } = h.load('service/CatalogRunner.ets');
    const owner = stage === 'observer' ? CatalogRunner : C;
    const method = stage === 'observer' ? 'run' : 'start';
    const original = owner[method], entered = h.deferred(), held = h.deferred();
    owner[method] = async (...args) => {
      const result = await original.apply(owner, args);
      entered.resolve();
      await held.promise;
      return result;
    };
    try {
      const running = A.sync(() => {});
      await entered.promise;
      try {
        assert.equal(f.local.snapshot().items[0].Id, target.Id);
        f.client.detail = async () => target;
        f.client.removeItem = async id => assert.equal(id, target.Id);
        await A.deleteMedia(target);
        assert.deepEqual(f.local.snapshot().items, []);
      } finally { held.resolve(); }
      await running;
      assert.deepEqual(A.snapshot.items, []);
      assert.equal(f.store.snapshot().completion.movies, 1);
    } finally { owner[method] = original; }
  });
}
test('manual sync uses the shared production engine and confirms completion only after final publication',async()=>{
 const f=await fixture(),progress=[];await A.sync(message=>progress.push({message,phase:f.store.snapshot().phase}));assert.deepEqual(A.snapshot.items.map(i=>i.Id),[wire.uuid('fresh')]);assert.equal(f.store.snapshot().phase,'complete');assert.equal(progress.at(-1).message,'sync_complete:1,0');assert.equal(progress.at(-1).phase,'complete');assert.equal(A.syncing,false);assert.equal(f.requests.length,4);
});
test('fresh intent and edit tracking exist before the first metadata HTTP request',async()=>{
 const f=await fixture();f.store.cancel(RUN,1000);A.experience.endCatalog(RUN);let first;
 f.provider(url=>{const state=f.store.snapshot();first||=state.requestId;assert.notEqual(state.requestId,RUN);assert.equal(A.experience.snapshot().catalogTracking.requestId,state.requestId);if(url.pathname.endsWith('/System/Info/Public'))return f.response({Id:'server',ProductName:'Jellyfin Server',Version:'10.10.0'});if(url.pathname.endsWith('/Users/Me'))return f.response({Id:'a'});return f.response(url.pathname.endsWith('Views')?f.page([f.library()]):f.page([wire.movie('fresh')]));});
 await A.sync(()=>{});assert.equal(f.store.snapshot().requestId,first);assert.equal(f.store.snapshot().phase,'complete');
});
test('network failure preserves the healthy catalog and the registered retry intent',async()=>{
 const f=await fixture();f.provider(()=>{throw Object.assign(Error('SDK network fixture'),{code:2300006});});await assert.rejects(A.sync(()=>{}),/network_failed/);assert.equal(A.syncing,false);assert.equal(f.store.snapshot().phase,'waiting');assert.equal(f.store.snapshot().failures,1);assert.equal(f.store.snapshot().nextRetryAt,31000);f.kept();await settle();assert.ok(f.scheduler.jobs.has(1702));
});
test('a later background slice updates the active in-memory snapshot through the real observer',async()=>{
 const f=await fixture();f.provider(()=>{throw Object.assign(Error('SDK network fixture'),{code:2300006});});await assert.rejects(A.sync(()=>{}),/network_failed/);f.provide(url=>f.response(url.pathname.endsWith('Views')?f.page([f.library()]):f.page([wire.movie('fresh')])));C.background();time.tick(30000);await C.run();assert.equal(f.store.snapshot().phase,'complete');assert.deepEqual(A.snapshot.items.map(i=>i.Id),[wire.uuid('fresh')]);assert.equal(A.syncing,false);
});
test('foreground cancellation persists a terminal state before closing owned metadata HTTP',async()=>{
 const f=await fixture(),seen=h.deferred(),gate=h.deferred();f.provide(url=>{if(url.pathname.endsWith('Views')){seen.resolve();return gate.promise;}return f.response(f.page([wire.movie('fresh')]));});const run=A.sync(()=>{});await seen.promise;A.cancelSync();await assert.rejects(run,/sync_cancelled/);assert.equal(f.store.snapshot().phase,'cancelled');assert.equal(A.syncing,false);gate.resolve(f.response(f.page([f.library()])));await flush();assert.equal(f.store.snapshot().pageCount,0);f.kept();
});
test('cancel during outbox flush cannot recreate the cancelled catalog generation',async()=>{
 const f=await fixture(),seen=h.deferred(),gate=h.deferred();A.experience.update(s=>{s.pending.push({id:'film',field:'favorite',value:true,revision:500,item:f.movie});});
 f.provider((url,options)=>{if(options.method==='POST'){assert.equal(f.store.snapshot().phase,'queued');seen.resolve();return gate.promise;}throw Error('Cancelled catalog must not start metadata');});
 const run=A.sync(()=>{});await seen.promise;const id=f.store.snapshot().requestId;A.cancelSync();gate.resolve({responseCode:204,result:''});await assert.rejects(run,/sync_cancelled/);assert.equal(f.store.snapshot().requestId,id);assert.equal(f.store.snapshot().phase,'cancelled');assert.equal(f.requests.filter(r=>r.options.method==='GET').length,0);
 // Cancelling a catalog does not undo an independently confirmed user-edit upload.
 const retained=f.local.snapshot().items;assert.deepEqual(retained.map(i=>i.Id),['film']);assert.equal(retained[0].Name,'Old title');assert.equal(retained[0].UserData.IsFavorite,true);assert.equal(A.experience.snapshot().pending.length,0);
});
test('a detached account cannot receive a late foreground result in the new active snapshot',async()=>{
 const f=await fixture(),seen=h.deferred(),gate=h.deferred();f.provide(url=>{if(url.pathname.endsWith('Views')){seen.resolve();return gate.promise;}return f.response(f.page([wire.movie('fresh')]));});const run=A.sync(()=>{});await seen.promise;h.activate('b');const second=A.snapshot;gate.resolve(f.response(f.page([f.library()])));await assert.rejects(run,/sync_cancelled/);assert.equal(A.client.session.userId,'b');assert.equal(A.snapshot,second);assert.deepEqual(A.snapshot.items,[]);f.kept();
});
test('progress callback failure keeps the task resumable and never emits completion',async()=>{
 const f=await fixture(),error=Error('owned UI progress failure'),messages=[];await assert.rejects(A.sync(message=>{messages.push(message);throw error;}),e=>e===error);assert.equal(f.store.snapshot().phase,'queued');assert.equal(f.store.snapshot().pageCount,0);assert.ok(messages.every(m=>!m.startsWith('sync_complete:')));f.kept();
});
test('completion callback failure cannot undo the already durable completed catalog',async()=>{
 const f=await fixture(),error=Error('owned completion callback failure');await assert.rejects(A.sync(message=>{if(message.startsWith('sync_complete:'))throw error;}),e=>e===error);assert.equal(f.store.snapshot().phase,'complete');assert.deepEqual(f.local.snapshot().items.map(i=>i.Id),[wire.uuid('fresh')]);assert.equal(A.syncing,false);
});
test('permission rejection does not convert into a connection retry or replace the healthy cache',async()=>{
 const f=await fixture();f.provider(()=>f.response({},403));await assert.rejects(A.sync(()=>{}),/permission_denied/);assert.equal(f.store.snapshot().phase,'blocked');assert.equal(f.store.snapshot().failures,0);f.kept();
});
test('failure acquiring the execution lease is surfaced by the original AppService entry',async()=>{
 const f=await fixture(),open=io.openSync;io.openSync=(...args)=>{if(String(args[0]).endsWith('catalog-sync-run.lock'))throw Object.assign(Error('SDK lock admission denied'),{code:201});return open(...args);};
 try{await assert.rejects(A.sync(()=>{}),/catalog_sync_storage_failed/);assert.equal(f.requests.length,0);assert.equal(A.syncing,false);f.kept();}finally{io.openSync=open;}
});
test('attaching to an explicitly identified completed generation never queues a duplicate scan',async()=>{
 const f=await fixture();await A.sync(()=>{});const state=f.store.snapshot(),before=f.requests.length;const result=await C.start(f.client.session,()=>{},state.requestId);assert.equal(result.state.phase,'complete');assert.equal(result.state.requestId,state.requestId);assert.equal(f.requests.length,before);
});
(async()=>{for(const[name,run]of tests){try{await run();console.log('PASS '+name);}finally{if(time)await cleanup();}}console.log(`${tests.length} catalog service regressions passed. HTTP, SDK scheduler and time remain explicit fixtures; native UI and OS recovery require separate acceptance.`);})().catch(error=>{console.error(error);process.exitCode=1;});
