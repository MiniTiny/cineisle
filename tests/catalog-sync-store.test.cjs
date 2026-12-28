// Durable journal primitives, real isolated files, explicit platform and file-lock adapters.
// AppService/OS-worker integration is a separate requirement; these tests do not claim it.
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const {spawn,spawnSync}=require('node:child_process'),{once}=require('node:events');
const h=require('./feature-regression.test.cjs');
const {AppService:A}=h.load('service/AppService.ets');
const {CatalogSyncStore:Store}=h.load('service/CatalogSyncStore.ets');
const {CatalogSyncState, CatalogSyncPhase:P, CatalogSyncIssue:I, CatalogWorkPolicy,
  validCatalogSyncState:valid}=h.load('utils/CatalogSync.ts');
const RUN='11111111-1111-4111-8111-111111111111',NEXT='22222222-2222-4222-8222-222222222222';
const tests=[],test=(name,run)=>tests.push([name,run]);
const plain=value=>JSON.parse(JSON.stringify(value)),api=h.platform.get('@ohos.file.fs');
const readText=api.readTextSync;
api.readTextSync=(...args)=>{try{return readText(...args);}catch(error){if(error.code==='ENOENT')throw Object.assign(Error('explicit SDK missing-file fixture'),{code:13900002});throw error;}};
function fixture(){
 const c=h.activate(),store=new Store(h.context,c.session),dir=A.local.directory;
 const library=path.join(dir,'library.json');fs.writeFileSync(library,JSON.stringify({syncedAt:1,items:[h.film('healthy')],actors:[]}));
 return {store,dir,library,healthy:fs.readFileSync(library),header:path.join(dir,'catalog-sync.json')};
}
function initialized(f){
 f.store.request(RUN,100);
 return f.store.update(RUN,state=>{state.phase=P.Running;state.initialized=true;state.libraries=[{...h.library('library'),Name:'北方岛屿 åäö',CollectionType:'movies'}];return true;});
}
const page=(extra={})=>({requestId:RUN,libraryIndex:0,startIndex:0,total:2,items:[{...h.film('first'),Name:'北方港口 åäö'}],...extra});
const bytes=f=>fs.readFileSync(f.header);
const keep=f=>assert.deepEqual(fs.readFileSync(f.library),f.healthy);
test('missing journal is idle and never creates a completed catalog',()=>{
 const f=fixture(),s=f.store.snapshot();assert.equal(s.owner,'server_a');assert.equal(s.phase,'idle');assert.equal(fs.existsSync(f.header),false);keep(f);
});
test('request is durable and active duplicate requests KEEP the original identity and bytes',()=>{
 const f=fixture(),first=f.store.request(RUN,100),before=bytes(f);assert.equal(first.phase,'queued');
 const duplicate=f.store.request(NEXT,200);assert.equal(duplicate.requestId,RUN);assert.deepEqual(bytes(f),before);
 const cold=new Store(h.context,A.client.session);assert.deepEqual(plain(cold.snapshot()),plain(first));keep(f);
});
test('short pages advance only the journal and do not publish completion or replace healthy media',()=>{
 const f=fixture();initialized(f);const first=f.store.appendPage(page(),0,110);
 assert.deepEqual([first.pageCount,first.processedItems,first.libraryIndex,first.offset,first.total],[1,1,0,1,2]);
 const second=f.store.appendPage(page({startIndex:1,items:[h.film('second')]}),1,120);
 assert.deepEqual([second.pageCount,second.processedItems,second.libraryIndex,second.offset,second.total],[2,2,1,0,-1]);
 assert.equal(second.phase,'running');assert.equal(second.publishedItems,0);keep(f);
 assert.equal(f.store.readPage(second,0).items[0].Name,'北方港口 åäö');
});
test('empty complete libraries have a durable zero-item page',()=>{
 const f=fixture();initialized(f);const result=f.store.appendPage(page({total:0,items:[]}),0,110);
 assert.deepEqual([result.libraryIndex,result.pageCount,result.processedItems],[1,1,0]);assert.equal(result.phase,'running');keep(f);
});
test('late duplicate page completion cannot overwrite an indexed page',()=>{
 const f=fixture();initialized(f);f.store.appendPage(page(),0,110);const before=bytes(f),body=f.store.readPage(f.store.snapshot(),0);
 f.store.appendPage(page({items:[h.film('late')]}),0,120);assert.deepEqual(bytes(f),before);assert.deepEqual(plain(f.store.readPage(f.store.snapshot(),0)),plain(body));keep(f);
});
test('cancellation survives cold reconstruction and old completions cannot revive a new request',()=>{
 const f=fixture();initialized(f);f.store.cancel(RUN,110);const old=bytes(f);
 const cold=new Store(h.context,A.client.session);assert.equal(cold.snapshot().phase,'cancelled');
 cold.appendPage(page(),0,120);assert.deepEqual(bytes(f),old);cold.request(NEXT,130);const next=bytes(f);
 cold.cancel(RUN,140);cold.update(RUN,state=>{state.phase=P.Running;return true;});cold.appendPage(page(),0,150);
 assert.deepEqual(bytes(f),next);assert.equal(cold.snapshot().requestId,NEXT);keep(f);
});
test('blocked or failed jobs require a fresh explicit request rather than an automatic update',()=>{
 const f=fixture();f.store.request(RUN,100);f.store.update(RUN,state=>{state.phase=P.Blocked;state.issue=I.Authentication;return true;});const before=bytes(f);
 f.store.update(RUN,state=>{state.phase=P.Running;state.issue=I.None;return true;});assert.deepEqual(bytes(f),before);
 assert.equal(f.store.request(NEXT,200).requestId,NEXT);keep(f);
});
test('terminal identities and old page directories cannot be reused as a new generation',()=>{
 const f=fixture();initialized(f);f.store.appendPage(page(),0,110);f.store.cancel(RUN,120);const old=bytes(f);
 assert.throws(()=>f.store.request(RUN,130),/catalog_sync_state_invalid/);assert.deepEqual(bytes(f),old);
 f.store.request(NEXT,140);f.store.cancel(NEXT,150);const next=bytes(f);
 assert.throws(()=>f.store.request(RUN,160),/catalog_sync_state_invalid/);assert.deepEqual(bytes(f),next);keep(f);
});
for(const mutation of [s=>{s.owner='server_b';},s=>{s.version=2;},s=>{s.requestId='../foreign';},s=>{s.phase='success';},s=>{s.pageCount=1;},s=>{s.libraryIndex=2;},s=>{s.failures=7;},s=>{s.updatedAt=-1;},s=>{delete s.offset;}])test('strict journal validation retains corrupted bytes '+mutation.toString(),()=>{
 const f=fixture();f.store.request(RUN,100);const value=plain(f.store.snapshot());mutation(value);fs.writeFileSync(f.header,JSON.stringify(value));const before=bytes(f);
 assert.throws(()=>f.store.snapshot(),/catalog_sync_state_invalid/);assert.deepEqual(bytes(f),before);assert.throws(()=>f.store.request(NEXT,200),/catalog_sync_state_invalid/);assert.deepEqual(bytes(f),before);keep(f);
});
test('malformed JSON remains evidence and is never silently converted to idle',()=>{
 const f=fixture();fs.writeFileSync(f.header,'{broken');assert.throws(()=>f.store.snapshot(),/catalog_sync_state_invalid/);assert.equal(fs.readFileSync(f.header,'utf8'),'{broken');keep(f);
});
for(const code of [13900005,201,'13900002',undefined])test('only numeric missing-file errors may become an idle job '+String(code),()=>{
 const f=fixture();f.store.request(RUN,100);const before=bytes(f),read=api.readTextSync;
 api.readTextSync=(name,...args)=>{if(name===f.header)throw Object.assign(Error('owned read fault'),{code});return read(name,...args);};
 try{assert.throws(()=>f.store.snapshot(),/catalog_sync_storage_failed/);assert.throws(()=>f.store.request(NEXT,200),/catalog_sync_storage_failed/);}finally{api.readTextSync=read;}
 assert.deepEqual(bytes(f),before);keep(f);
});
for(const fault of ['open','partial','sync','rename'])test('header '+fault+' failure retains the old journal and a retry can commit',()=>{
 const f=fixture();f.store.request(RUN,100);f.store.cancel(RUN,110);const before=bytes(f);
 const original={open:api.openSync,write:api.writeSync,sync:api.fsyncSync,rename:api.renameSync},targets=new Set();
 api.openSync=(name,...args)=>{if(name===f.header+'.tmp'&&fault==='open')throw Error('owned header fault');const file=original.open(name,...args);if(name===f.header+'.tmp')targets.add(file.fd);return file;};
 api.writeSync=(fd,...args)=>targets.has(fd)&&fault==='partial'?0:original.write(fd,...args);
 api.fsyncSync=fd=>{if(targets.has(fd)&&fault==='sync')throw Error('owned header fault');return original.sync(fd);};
 api.renameSync=(from,to)=>{if(to===f.header&&fault==='rename')throw Error('owned header fault');return original.rename(from,to);};
 try{assert.throws(()=>f.store.request(NEXT,200),/catalog_sync_storage_failed/);}finally{Object.assign(api,{openSync:original.open,writeSync:original.write,fsyncSync:original.sync,renameSync:original.rename});}
 assert.deepEqual(bytes(f),before);assert.equal(f.store.request(NEXT,210).requestId,NEXT);keep(f);
});
test('a durable unindexed page survives header failure and can be adopted without losing the old catalog',()=>{
 const f=fixture();initialized(f);const before=bytes(f),rename=api.renameSync;
 api.renameSync=(from,to)=>{if(to===f.header)throw Error('owned header rename fault');return rename(from,to);};
 try{assert.throws(()=>f.store.appendPage(page(),0,110),/catalog_sync_storage_failed/);}finally{api.renameSync=rename;}
 assert.deepEqual(bytes(f),before);const orphan=f.store.readPage(f.store.snapshot(),0);assert.deepEqual(plain(orphan),page());
 const adopted=f.store.appendPage(orphan,0,120);assert.equal(adopted.pageCount,1);assert.equal(adopted.offset,1);keep(f);
});
for(const patch of [{requestId:NEXT},{items:[null]},{items:[{...h.film('bad'),Type:'Episode'}]},{startIndex:-1},{total:0}])test('untrusted persisted page validation '+JSON.stringify(patch),()=>{
 const f=fixture();initialized(f);const state=f.store.appendPage(page(),0,110),file=path.join(f.dir,'catalog-sync-'+RUN,'page-0.json');
 fs.writeFileSync(file,JSON.stringify(page(patch)));const before=fs.readFileSync(file);assert.throws(()=>f.store.readPage(state,0),/catalog_sync_state_invalid/);assert.deepEqual(fs.readFileSync(file),before);keep(f);
});
for(const bad of [page({items:[h.film('duplicate'),h.film('duplicate')]}),page({items:[{...h.film('bad'),Type:'Series'}]}),page({total:1,items:[]}),page({items:Array.from({length:201},(_,i)=>h.film('film-'+i)),total:201})])test('invalid response page cannot create a body or advance the header '+JSON.stringify(bad.items.map(i=>i.Id)).slice(0,50),()=>{
 const f=fixture();initialized(f);const before=bytes(f);assert.throws(()=>f.store.appendPage(bad,0,110),/sync_incomplete/);assert.deepEqual(bytes(f),before);assert.equal(f.store.readPage(f.store.snapshot(),0),undefined);keep(f);
});
test('journal owner separates users on one server and servers for one user',()=>{
 const f=fixture();f.store.request(RUN,100);const session=A.client.session;
 for(const other of [{...session,userId:'b'},{...session,serverId:'other'}]){
  const store=new Store(h.context,other);assert.equal(store.snapshot().phase,'idle');assert.equal(store.request(NEXT,120).requestId,NEXT);
 }
 assert.equal(f.store.snapshot().requestId,RUN);keep(f);
});
test('retry deadlines preserve five Android exponential retries and reject an exhausted sixth wait',()=>{
 assert.deepEqual([1,2,3,4,5].map(n=>CatalogWorkPolicy.retryAt(1000,n)),[31000,61000,121000,241000,481000]);
 assert.throws(()=>CatalogWorkPolicy.retryAt(1000,0),/invalid_catalog_retry/);assert.throws(()=>CatalogWorkPolicy.retryAt(1000,6),/invalid_catalog_retry/);
 const s=new CatalogSyncState('server_a');Object.assign(s,{requestId:RUN,phase:P.Waiting,issue:I.Network,requestedAt:100,updatedAt:100,failures:5,nextRetryAt:481000});assert.equal(valid(s,'server_a'),true);
 s.failures=6;assert.equal(valid(s,'server_a'),false);s.phase=P.Failed;s.nextRetryAt=0;assert.equal(valid(s,'server_a'),true);
});
for(const mode of ['warm','orphan'])test('SIGKILL and independent process recover '+mode+' journal pages without publishing a catalog',async()=>{
 const f=fixture(),worker=path.join(__dirname,'catalog-store-process-worker.cjs');
 const child=spawn(process.execPath,[worker,mode,h.directory],{stdio:['ignore','pipe','pipe']});let stderr='';child.stderr.on('data',b=>{stderr+=b;});
 let deadline;
 try{
  const ready=await new Promise((resolve,reject)=>{
   let buffered='';deadline=setTimeout(()=>reject(Error('Process fixture boundary timeout: '+stderr)),30000);
   child.once('error',reject);child.once('exit',(code,signal)=>reject(Error('Process ended before checkpoint: '+code+'/'+signal+' '+stderr)));
   child.stdout.on('data',data=>{buffered+=data;const line=buffered.split('\n').find(s=>s.startsWith('READY '));if(line){clearTimeout(deadline);resolve(JSON.parse(line.slice(6)));}});
  });
  assert.equal(ready.pid,child.pid);assert.equal(ready.pageCount,mode==='warm'?1:0);assert.equal(ready.phase,'running');
  const ended=once(child,'exit');child.kill('SIGKILL');const [code,signal]=await ended;assert.equal(code,null);assert.equal(signal,'SIGKILL');
  const cold=spawnSync(process.execPath,[worker,'cold',h.directory],{encoding:'utf8',timeout:30000,maxBuffer:1024*1024});
  assert.equal(cold.status,0,cold.stderr);const lines=cold.stdout.split('\n').filter(s=>s.startsWith('COLD '));assert.equal(lines.length,1);const result=JSON.parse(lines[0].slice(5));
  assert.notEqual(result.pid,ready.pid);assert.deepEqual(result.ids,['first','second']);assert.equal(result.pageCount,2);assert.equal(result.processed,2);assert.equal(result.phase,'running');
  assert.equal(result.healthySha256,ready.healthySha256);keep(f);
 }finally{clearTimeout(deadline);if(child.exitCode===null&&child.signalCode===null){child.kill('SIGKILL');await once(child,'exit');}}
});
(async()=>{for(const[name,run]of tests){h.reset();await run();console.log('PASS '+name);}console.log(`${tests.length} catalog sync store regressions passed. Worker/UI and native OS recovery remain separate acceptance.`);})().catch(error=>{console.error(error);process.exitCode=1;});
