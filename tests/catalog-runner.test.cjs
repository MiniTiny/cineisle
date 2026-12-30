// Real shared runner, REST adapter, journal, tracker and files. SDK/HTTP remain explicit fixtures.
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const wire=require('./catalog-wire-fixture.cjs');
const {setup,h,A,P,RUN,NEXT,io}=require('./catalog-resume-fixture.cjs');
const {CatalogRunner:Runner}=h.load('service/CatalogRunner.ets');
const tests=[],test=(name,run)=>tests.push([name,run]),flush=async()=>{for(let n=0;n<40;n++)await Promise.resolve();};
function fixture(version='10.10.0'){
 const f=setup(version);f.page=wire.page;f.library=wire.library;
 f.movie={...f.movie,Id:wire.uuid('film'),UserData:{...f.movie.UserData,PlayCount:0}};
 A.snapshot.items=[f.movie];f.local.saveSnapshot(A.snapshot);const healthy=fs.readFileSync(f.file);f.kept=()=>assert.deepEqual(fs.readFileSync(f.file),healthy);
 A.experience.endCatalog(RUN);f.store.update(RUN,s=>{s.phase=P.Queued;return true;});let now=1000,remaining=80000,permitted=true,allowed=true;
 const options={context:h.context,session:f.client.session,requestId:RUN,allowed:async()=>allowed,permit:()=>permitted,remainingMs:()=>remaining,now:()=>now,progress:f.context.progress};
 const provide=body=>f.provider((url,request)=>{
  if(url.pathname.endsWith('/System/Info/Public'))return f.response({Id:'server',ProductName:'Jellyfin Server',Version:version});
  if(url.pathname.endsWith('/Users/Me'))return f.response({Id:'a'});
  return body(url,request);
 });
 provide(url=>f.response(url.pathname.endsWith('Views')?f.page([f.library()]):f.page([wire.movie('fresh')])));
 return {...f,options,provide,run:()=>Runner.run(options),time:value=>{now=value;},budget:value=>{remaining=value;},permit:value=>{permitted=value;},allow:value=>{allowed=value;}};
}
for(const version of ['10.8.13','10.10.0'])test(version+' shared runner validates identity then publishes the complete catalog',async()=>{
 const f=fixture(version),result=await f.run();assert.ifError(result.error);assert.equal(result.state.phase,'complete');assert.deepEqual(result.snapshot.items.map(i=>i.Id),[wire.uuid('fresh')]);assert.equal(result.state.publishedItems,1);assert.equal(A.experience.snapshot().catalogTracking,undefined);
 assert.deepEqual(f.requests.map(r=>r.url.pathname),['/jellyfin/System/Info/Public','/jellyfin/Users/Me',version==='10.8.13'?'/jellyfin/Users/a/Views':'/jellyfin/UserViews','/jellyfin/Items']);assert.equal(f.requests[3].url.searchParams.get('userId'),'a');assert.equal(f.client.session.server,'https://example.invalid/jellyfin');
});
test('tracking is durable before the first metadata request and pending intents survive publication',async()=>{
 const f=fixture();A.experience.update(s=>{s.pending.push({id:wire.uuid('film'),field:'favorite',value:true,revision:200,item:f.movie});});let checked=false;
 f.provider(url=>{assert.equal(A.experience.snapshot().catalogTracking.requestId,RUN);checked=true;if(url.pathname.endsWith('/System/Info/Public'))return f.response({Id:'server',ProductName:'Jellyfin Server',Version:'10.10.0'});if(url.pathname.endsWith('/Users/Me'))return f.response({Id:'a'});return f.response(url.pathname.endsWith('Views')?f.page([f.library()]):f.page([f.movie]));});
 const result=await f.run();assert.ifError(result.error);assert.ok(checked);assert.equal(result.snapshot.items[0].UserData.IsFavorite,true);assert.equal(A.experience.snapshot().pending.length,1);
});
test('concurrent same-account same-generation callers share one run and one page request',async()=>{
 const f=fixture(),gate=h.deferred();f.provide(url=>url.pathname.endsWith('Views')?gate.promise:f.response(f.page([wire.movie('fresh')])));
 const first=f.run(),second=f.run();assert.equal(first,second);await flush();gate.resolve(f.response(f.page([f.library()])));const results=await Promise.all([first,second]);assert.equal(results[0],results[1]);assert.equal(f.requests.filter(r=>r.url.pathname.endsWith('Items')).length,1);
});
test('file lease contention leaves the durable job and catalog unchanged without any HTTP',async()=>{
 const f=fixture(),lease=f.store.tryRun(),header=fs.readFileSync(path.join(f.local.directory,'catalog-sync.json'));
 try{const result=await f.run();assert.equal(result.busy,true);assert.equal(f.requests.length,0);assert.deepEqual(fs.readFileSync(path.join(f.local.directory,'catalog-sync.json')),header);f.kept();}finally{lease.release();}
 assert.equal((await f.run()).state.phase,'complete');
});
for(const gate of ['permit','allow'])test(gate+' denied before admission cannot start metadata or alter intent',async()=>{
 const f=fixture(),header=fs.readFileSync(path.join(f.local.directory,'catalog-sync.json'));f[gate](false);const result=await f.run();assert.equal(result.state.phase,'queued');assert.equal(f.requests.length,0);assert.deepEqual(fs.readFileSync(path.join(f.local.directory,'catalog-sync.json')),header);f.kept();
});
test('zero remaining budget yields without consuming a retry or starting HTTP',async()=>{
 const f=fixture();f.budget(0);const result=await f.run();assert.ifError(result.error);assert.equal(result.state.phase,'queued');assert.equal(result.state.failures,0);assert.equal(f.requests.length,0);f.kept();
});
test('page budget yield resumes exact offset without another library scan',async()=>{
 const f=fixture(),values=Array.from({length:101},(_,index)=>wire.movie('entry-'+index));let first=true;
 f.provide(url=>{if(url.pathname.endsWith('Views'))return f.response(f.page([f.library()]));if(first){first=false;f.budget(0);}const start=Number(url.searchParams.get('startIndex'));return f.response(f.page(values.slice(start,start+100),101,start));});
 const a=await f.run();assert.ifError(a.error);assert.equal(a.state.phase,'queued');assert.equal(a.state.pageCount,0); // An HTTP response after expiry is still unconfirmed.
 f.budget(80000);f.options.remainingMs=()=>f.store.snapshot().pageCount>=1?0:80000;const b=await f.run();assert.equal(b.state.pageCount,1);assert.equal(b.state.offset,100);assert.equal(b.state.failures,0);f.kept();
 f.options.remainingMs=()=>80000;const before=f.requests.length,c=await f.run();assert.equal(c.state.phase,'complete');assert.deepEqual(c.snapshot.items.map(i=>i.Id),values.map(i=>i.Id));assert.deepEqual(f.requests.slice(before).filter(r=>r.url.pathname.endsWith('Items')).map(r=>r.url.searchParams.get('startIndex')),['100']);
});
test('five connection retries use exact exponential deadlines and the sixth failure stops',async()=>{
 const f=fixture();f.provider(()=>{throw Object.assign(Error('SDK network fixture'),{code:2300006});});let now=1000;
 for(let failures=1;failures<=6;failures++){
  f.time(now);const result=await f.run();assert.equal(result.error.message,'network_failed');assert.equal(result.state.failures,failures);assert.equal(result.state.issue,'network');f.kept();
  if(failures<6){assert.equal(result.state.phase,'waiting');assert.equal(result.state.nextRetryAt,now+30000*2**(failures-1));const before=f.requests.length;const held=await f.run();assert.equal(held.state.phase,'waiting');assert.equal(f.requests.length,before);now=result.state.nextRetryAt;}
  else{assert.equal(result.state.phase,'failed');assert.equal(result.state.nextRetryAt,0);const before=f.requests.length;await f.run();assert.equal(f.requests.length,before);}
 }
});
for(const status of [401,403])test('HTTP '+status+' blocks authentication without spending connection retries',async()=>{
 const f=fixture();f.provider(()=>f.response({},status));const result=await f.run();assert.equal(result.state.phase,'blocked');assert.equal(result.state.issue,'authentication');assert.equal(result.state.failures,0);assert.ok(result.error);f.kept();
 const before=f.requests.length;await f.run();assert.equal(f.requests.length,before);
});
test('different server identity is a data failure before credential-bearing requests',async()=>{
 const f=fixture();f.provider(()=>f.response({Id:'other',ProductName:'Jellyfin Server',Version:'10.10.0'}));const result=await f.run();assert.equal(result.state.phase,'failed');assert.equal(result.state.issue,'data');assert.equal(result.state.failures,0);assert.equal(f.requests.length,1);assert.ok(!f.requests[0].options.header.Authorization.includes('mock-token'));f.kept();
});
test('invalid later page is terminal data failure and retains the complete healthy catalog',async()=>{
 const f=fixture(),first=Array.from({length:100},(_,index)=>wire.movie('valid-'+index));
 f.provide(url=>{if(url.pathname.endsWith('Views'))return f.response(f.page([f.library()]));const start=Number(url.searchParams.get('startIndex'));return f.response(f.page(start?[{Id:wire.uuid('wrong'),Name:'Wrong kind',Type:'Series'}]:first,101,start));});
 const result=await f.run();assert.equal(result.state.phase,'failed');assert.equal(result.state.issue,'data');assert.equal(result.error.message,'sync_incomplete');assert.equal(result.state.pageCount,1);f.kept();
});
test('OS interruption closes in-flight HTTP and keeps an eligible durable job for a later slice',async()=>{
 const f=fixture(),gate=h.deferred(),seen=h.deferred();f.provide(url=>{if(url.pathname.endsWith('Views')){seen.resolve();return gate.promise;}return f.response(f.page([wire.movie('fresh')]));});const running=f.run();await seen.promise;Runner.interrupt(h.context,f.client.session);
 const result=await running;assert.ifError(result.error);assert.equal(result.state.phase,'queued');assert.equal(result.state.failures,0);gate.resolve(f.response(f.page([f.library()])));await flush();assert.equal(f.store.snapshot().pageCount,0);f.kept();
 f.provide(url=>f.response(url.pathname.endsWith('Views')?f.page([f.library()]):f.page([wire.movie('fresh')])));assert.equal((await f.run()).state.phase,'complete');
});
test('explicit cancellation is durable before a late HTTP response and never resumes automatically',async()=>{
 const f=fixture(),gate=h.deferred(),seen=h.deferred();f.provide(url=>{if(url.pathname.endsWith('Views')){seen.resolve();return gate.promise;}return f.response(f.page([wire.movie('fresh')]));});const running=f.run();await seen.promise;const state=Runner.cancel(h.context,f.client.session,RUN,1500);assert.equal(state.phase,'cancelled');const result=await running;assert.equal(result.state.phase,'cancelled');gate.resolve(f.response(f.page([f.library()])));await flush();const before=f.requests.length;await f.run();assert.equal(f.requests.length,before);f.kept();
});
test('revoked owner after HTTP cannot record progress or publish failure counters',async()=>{
 const f=fixture();f.provide(url=>{if(url.pathname.endsWith('Views')){f.allow(false);return f.response(f.page([f.library()]));}return f.response(f.page([]));});const result=await f.run();assert.equal(result.error.message,'sync_cancelled');assert.equal(result.state.phase,'running');assert.equal(result.state.failures,0);assert.equal(result.state.initialized,false);f.kept();
});
test('progress callback failure yields its page without consuming a network retry',async()=>{
 const f=fixture(),error=Error('owned progress callback');f.options.progress=()=>{throw error;};const result=await f.run();assert.equal(result.error,error);assert.equal(result.state.phase,'queued');assert.equal(result.state.pageCount,0);assert.equal(result.state.failures,0);f.kept();f.options.progress=()=>{};assert.equal((await f.run()).state.phase,'complete');
});
test('initialized resume without its edit history fails before another HTTP request',async()=>{
 const f=fixture();f.store.update(RUN,s=>{s.initialized=true;s.libraries=[f.library()];return true;});assert.equal(A.experience.snapshot().catalogTracking,undefined);const result=await f.run();assert.equal(result.state.phase,'failed');assert.equal(result.state.issue,'storage');assert.equal(f.requests.length,0);f.kept();
});
for (const version of ['10.8.13', '10.10.0']) test(version + ' incomplete catalog publication fails and retains the last good library', async () => {
  const f = fixture(version), {openSync, writeSync} = io;
  let target, hits = 0;
  io.openSync = (p, ...args) => {
    const result = openSync(p, ...args);
    if (p === f.file + '.tmp') target = result.fd;
    return result;
  };
  io.writeSync = (fd, data, ...args) => {
    if (fd !== target) return writeSync(fd, data, ...args);
    target = undefined;
    hits++;
    return writeSync(fd, Buffer.from(data).subarray(0, -1));
  };
  try {
    const result = await f.run();
    assert.equal(hits, 1);
    assert.equal(result.state.phase, 'failed');
    assert.equal(result.state.issue, 'storage');
    assert.equal(result.snapshot, undefined);
    assert.equal(f.store.snapshot().phase, 'failed');
    f.kept();
  } finally { Object.assign(io, {openSync, writeSync}); }
});
test('failed tracking write is a storage failure before any metadata request',async()=>{
 const f=fixture(),rename=io.renameSync;io.renameSync=(from,to)=>{if(to===path.join(f.local.directory,'experience.json'))throw Error('owned tracker IO fault');return rename(from,to);};
 try{const result=await f.run();assert.equal(result.state.phase,'failed');assert.equal(result.state.issue,'storage');assert.equal(result.error.message,'catalog_sync_storage_failed');assert.equal(f.requests.length,0);f.kept();}finally{io.renameSync=rename;}
});
test('old-generation cancellation cannot cancel a fresh pending generation',async()=>{
 const f=fixture();f.store.cancel(RUN,1000);f.store.request(NEXT,1100);assert.equal(Runner.cancel(h.context,f.client.session,RUN,1200).requestId,NEXT);assert.equal(f.store.snapshot().phase,'queued');
});
test('delayed account admission expires without HTTP or retaining the run lease',async()=>{
 const f=fixture(),time=require('./resource-timeout-fixture.cjs').clock({call:(_name,fn)=>fn()}),gate=h.deferred();f.options.remainingMs=()=>200-time.now();f.options.allowed=()=>gate.promise;
 try{const pending=f.run();await flush();time.tick(200);const result=await pending;assert.ifError(result.error);assert.equal(result.state.phase,'queued');assert.equal(result.state.failures,0);assert.equal(f.requests.length,0);gate.resolve(true);await flush();assert.equal(f.requests.length,0);const lease=f.store.tryRun();assert.ok(lease);lease.release();f.kept();}finally{time.restore();}
});
test('OS stop cancels a delayed credential read before any HTTP begins',async()=>{
 const f=fixture(),gate=h.deferred(),seen=h.deferred();f.options.allowed=()=>{seen.resolve();return gate.promise;};const pending=f.run();await seen.promise;Runner.interrupt(h.context,f.client.session);const result=await pending;assert.equal(result.state.phase,'queued');assert.equal(result.state.failures,0);assert.equal(f.requests.length,0);gate.resolve(true);await flush();assert.equal(f.requests.length,0);f.kept();
});
test('a busy same-process transfer yields instead of waiting through the execution slice',async()=>{
 const f=fixture(),gate=h.deferred(),entered=h.deferred();const held=f.local.transfer(async()=>{entered.resolve();await gate.promise;});await entered.promise;
 try{const result=await f.run();assert.ifError(result.error);assert.equal(result.state.phase,'queued');assert.equal(result.state.failures,0);assert.equal(f.requests.length,0);f.kept();}finally{gate.resolve();await held;}
 assert.equal((await f.run()).state.phase,'complete');
});
test('a native transfer-lock contention yields but other SDK lock errors remain storage failures',async()=>{
 const f=fixture(),lock=io.openSync(path.join(f.local.directory,'sync-transfer.lock'),io.OpenMode.CREATE|io.OpenMode.READ_WRITE);lock.tryLock(true);
 try{const result=await f.run();assert.ifError(result.error);assert.equal(result.state.phase,'queued');assert.equal(f.requests.length,0);}finally{io.closeSync(lock);}
 const open=io.openSync;io.openSync=(...args)=>{const file=open(...args);if(String(args[0]).endsWith('sync-transfer.lock'))file.tryLock=()=>{throw Object.assign(Error('SDK no-lock-resource fixture'),{code:13900043});};return file;};
 try{const result=await f.run();assert.equal(result.state.phase,'failed');assert.equal(result.state.issue,'storage');assert.equal(result.state.failures,0);assert.equal(f.requests.length,0);f.kept();}finally{io.openSync=open;}
});
for(const name of ['catalog-sync-run.lock','sync-transfer.lock'])for(const code of [13900010,13900034])test(name+' SDK busy '+code+' preserves the task and resumes after release',async()=>{
 const f=fixture(),open=io.openSync;io.openSync=(...args)=>{const file=open(...args);if(String(args[0]).endsWith(name))file.tryLock=()=>{throw Object.assign(Error('explicit numeric SDK contention'),{code});};return file;};
 try{const result=await f.run();assert.ifError(result.error);assert.equal(result.state.phase,'queued');assert.equal(result.state.failures,0);assert.equal(f.requests.length,0);assert.equal(result.busy,name==='catalog-sync-run.lock');f.kept();}finally{io.openSync=open;}
 const after=await f.run();assert.equal(after.state.phase,'complete');assert.equal(after.state.requestId,RUN);assert.equal(after.state.failures,0);
});
for(const code of [13900010,13900034])for(const fault of ['open','close'])test('transfer '+fault+' SDK code '+code+' remains a storage error',async()=>{
 const f=fixture(),open=io.openSync,close=io.closeSync;let target;
 io.openSync=(...args)=>{if(String(args[0]).endsWith('sync-transfer.lock')&&fault==='open')throw Object.assign(Error('explicit SDK open fault'),{code});const file=open(...args);if(String(args[0]).endsWith('sync-transfer.lock'))target=file;return file;};
 io.closeSync=file=>{const value=close(file);if(file===target&&fault==='close')throw Object.assign(Error('explicit SDK close fault'),{code});return value;};
 try{const result=await f.run();assert.equal(result.state.phase,'failed');assert.equal(result.state.issue,'storage');assert.equal(result.state.failures,0);assert.equal(f.requests.length,0);f.kept();}finally{io.openSync=open;io.closeSync=close;}
});
test('publication contention preserves acknowledged edits and resumes without refetching scanned media',async()=>{
 const f=fixture(),gate=h.deferred();let held;
 f.provide(url=>f.response(url.pathname.endsWith('Views')?f.page([f.library()]):f.page([f.movie])));
 f.options.progress=()=>{held=f.local.transfer(async()=>{await gate.promise;});};
 try{
  const first=await f.run();assert.ifError(first.error);assert.equal(first.state.phase,'queued');assert.equal(first.state.pageCount,1);f.kept();
  A.experience.update(s=>{s.pending.push({id:wire.uuid('film'),field:'favorite',value:true,revision:500,item:f.movie});});A.experience.acknowledge(wire.uuid('film'),()=>true,'favorite');assert.equal(A.experience.snapshot().pending.length,0);
 }finally{gate.resolve();if(held)await held;}
 f.options.progress=()=>{};const before=f.requests.length,result=await f.run();assert.equal(result.state.phase,'complete');assert.equal(result.snapshot.items[0].UserData.IsFavorite,true);assert.deepEqual(f.requests.slice(before).map(r=>r.url.pathname),['/jellyfin/System/Info/Public','/jellyfin/Users/Me']);
});
for(const fault of ['open','string-code','string-try-again','close'])test('transfer '+fault+' failure is storage failure and never a busy success',async()=>{
 const f=fixture(),open=io.openSync,close=io.closeSync;let target;
 io.openSync=(...args)=>{if(String(args[0]).endsWith('sync-transfer.lock')&&fault==='open')throw Object.assign(Error('owned lock-open fault'),{code:201});const file=open(...args);if(String(args[0]).endsWith('sync-transfer.lock')){target=file;if(fault==='string-code'||fault==='string-try-again')file.tryLock=()=>{throw Object.assign(Error('string SDK code fixture'),{code:fault==='string-code'?'13900034':'13900010'});};}return file;};
 io.closeSync=file=>{const value=close(file);if(file===target&&fault==='close')throw Error('owned lock-close fault');return value;};
 try{const result=await f.run();assert.equal(result.state.phase,'failed');assert.equal(result.state.issue,'storage');assert.equal(result.state.failures,0);assert.equal(f.requests.length,0);f.kept();}finally{io.openSync=open;io.closeSync=close;}
});
(async()=>{for(const[name,run]of tests){await run();console.log('PASS '+name);}console.log(`${tests.length} catalog runner regressions passed. Native OS scheduling and SDK locks remain separate acceptance.`);})().catch(error=>{console.error(error);process.exitCode=1;});
