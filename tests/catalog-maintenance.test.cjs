// Real store/runner/coordinator and isolated files; file locks/HTTP/Asset use explicit SDK fixtures.
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
global.AppStorage||={setOrCreate(){}};
const {setup,h,A,P,RUN,NEXT,Store,io}=require('./catalog-resume-fixture.cjs');
const {CatalogWork:C}=h.load('service/CatalogWork.ets'),{SessionStore:S}=h.load('service/SessionStore.ets');
const tests=[],test=(name,run)=>tests.push([name,run]),ARCHIVE='33333333-3333-4333-8333-333333333333';
const header=f=>path.join(f.local.directory,'catalog-sync.json'),staging=f=>path.join(f.local.directory,'catalog-sync-'+RUN);
function scanned(){const f=setup();f.provider(url=>f.response(url.pathname.endsWith('Views')?f.page([f.library()]):f.page([f.movie])));return f;}
async function cancelled(){const f=scanned();await f.scan();f.store.cancel(RUN,300);return f;}
function corrupt(f,raw='{broken catalog'){fs.writeFileSync(header(f),raw);return f.store.repairToken('');}
function preserved(f){assert.deepEqual(fs.readFileSync(f.file),f.healthy);}
test('completed cleanup removes only staged payloads and retains a generation retirement marker',async()=>{
 const f=scanned();await f.publish(await f.scan());const data=fs.readFileSync(f.file),before=fs.readFileSync(header(f));
 assert.ok(fs.readdirSync(staging(f)).length);assert.equal(f.store.cleanup(RUN),true);assert.deepEqual(fs.readdirSync(staging(f)),[]);assert.deepEqual(fs.readFileSync(f.file),data);assert.deepEqual(fs.readFileSync(header(f)),before);assert.equal(f.store.cleanup(RUN),true);
 f.store.request(NEXT,400);f.store.cancel(NEXT,500);assert.throws(()=>f.store.request(RUN,600),/catalog_sync_state_invalid/);
});
test('cancelled cleanup preserves healthy media downloads and independent user intents',async()=>{
 const f=await cancelled(),video=path.join(f.local.directory,'owned-video.bin');fs.writeFileSync(video,Buffer.from([0,17,128,255]));A.experience.update(s=>{s.pending.push({id:'film',field:'favorite',value:true,revision:400});});const intent=fs.readFileSync(path.join(f.local.directory,'experience.json'));
 assert.equal(f.store.cleanup(RUN),true);preserved(f);assert.deepEqual(fs.readFileSync(video),Buffer.from([0,17,128,255]));assert.deepEqual(fs.readFileSync(path.join(f.local.directory,'experience.json')),intent);assert.deepEqual(fs.readdirSync(staging(f)),[]);
});
test('cleanup never erases an active generation or a different account generation',async()=>{
 const f=scanned();await f.scan();const before=fs.readFileSync(path.join(staging(f),'page-0.json'));assert.equal(f.store.cleanup(RUN),false);assert.deepEqual(fs.readFileSync(path.join(staging(f),'page-0.json')),before);
 const other=h.activate('b'),store=new Store(h.context,other.session);store.request(NEXT,100);store.cancel(NEXT,200);f.store.cancel(RUN,300);assert.equal(f.store.cleanup(NEXT),false);assert.equal(store.snapshot().phase,'cancelled');preserved(f);
});
test('cleanup yields to an owned execution lease without losing any staged bytes',async()=>{
 const f=await cancelled(),lease=f.store.tryRun(),before=fs.readFileSync(path.join(staging(f),'page-0.json'));try{assert.equal(f.store.cleanup(RUN),false);assert.deepEqual(fs.readFileSync(path.join(staging(f),'page-0.json')),before);}finally{lease.release();}assert.equal(f.store.cleanup(RUN),true);
});
test('unexpected staging children are preserved before any ordinary payload is removed',async()=>{
 const f=await cancelled();fs.writeFileSync(path.join(staging(f),'owned-video.mp4'),'keep');const before=fs.readFileSync(path.join(staging(f),'page-0.json'));assert.throws(()=>f.store.cleanup(RUN),/catalog_sync_storage_failed/);assert.deepEqual(fs.readFileSync(path.join(staging(f),'page-0.json')),before);assert.equal(fs.readFileSync(path.join(staging(f),'owned-video.mp4'),'utf8'),'keep');preserved(f);
});
test('cleanup unlinks a staged symlink without following it to media bytes',async()=>{
 const f=await cancelled(),video=path.join(f.local.directory,'owned-video.bin'),page=path.join(staging(f),'page-0.json');fs.writeFileSync(video,'video');fs.unlinkSync(page);fs.symlinkSync(video,page);assert.equal(f.store.cleanup(RUN),true);assert.equal(fs.readFileSync(video,'utf8'),'video');assert.deepEqual(fs.readdirSync(staging(f)),[]);preserved(f);
});
test('a staging directory symlink is never traversed by cleanup and can be archived by explicit repair',async()=>{
 const f=await cancelled(),outside=path.join(f.local.directory,'owned-videos');fs.mkdirSync(outside);fs.writeFileSync(path.join(outside,'movie.bin'),'video');fs.rmSync(staging(f),{recursive:true});fs.symlinkSync(outside,staging(f));assert.throws(()=>f.store.cleanup(RUN),/catalog_sync_storage_failed/);
 const token=f.store.repairToken(RUN);f.store.repair(ARCHIVE,token);assert.equal(fs.readFileSync(path.join(outside,'movie.bin'),'utf8'),'video');assert.ok(fs.lstatSync(staging(f)+'.corrupt').isSymbolicLink());assert.deepEqual(fs.readdirSync(staging(f)),[]);preserved(f);
});
test('storage-failed payloads are archived instead of silently discarded',async()=>{
 const f=scanned();await f.scan();f.store.update(RUN,s=>{s.phase=P.Failed;s.issue='storage';return true;});const before=fs.readFileSync(path.join(staging(f),'page-0.json'));assert.equal(f.store.cleanup(RUN),true);assert.deepEqual(fs.readFileSync(path.join(staging(f)+'.corrupt','page-0.json')),before);assert.deepEqual(fs.readdirSync(staging(f)),[]);assert.equal(f.store.cleanup(RUN),true);preserved(f);
});
test('a partial cleanup failure retains the terminal header and can be retried safely',async()=>{
 const f=await cancelled(),before=fs.readFileSync(header(f)),unlink=io.unlinkSync;let removed=0;io.unlinkSync=name=>{if(name.startsWith(staging(f))&&++removed===2)throw Error('owned cleanup fault');return unlink(name);};
 try{assert.throws(()=>f.store.cleanup(RUN),/catalog_sync_storage_failed/);}finally{io.unlinkSync=unlink;}assert.deepEqual(fs.readFileSync(header(f)),before);preserved(f);assert.equal(f.store.cleanup(RUN),true);assert.deepEqual(fs.readdirSync(staging(f)),[]);
});
test('explicit repair archives exact malformed bytes and preserves independent experience data',()=>{
 const f=scanned(),token=corrupt(f,'{"bad":"åäö 北方"');A.experience.update(s=>{s.positions.push({id:'film',ticks:123,revision:400,item:f.movie});});const intent=fs.readFileSync(path.join(f.local.directory,'experience.json'));const state=f.store.repair(ARCHIVE,token);assert.equal(state.phase,'idle');assert.equal(fs.readFileSync(header(f)+'.corrupt-'+ARCHIVE,'utf8'),token);assert.equal(fs.existsSync(header(f)),false);assert.equal(f.store.snapshot().phase,'idle');assert.deepEqual(fs.readFileSync(path.join(f.local.directory,'experience.json')),intent);preserved(f);
});
test('repair of an owned malformed header preserves its original staged pages too',async()=>{
 const f=scanned();await f.scan();const previous=f.store.snapshot(),body=fs.readFileSync(path.join(staging(f),'page-0.json'));fs.writeFileSync(header(f),JSON.stringify({...previous,version:2}));const token=f.store.repairToken('');f.store.repair(ARCHIVE,token);assert.deepEqual(fs.readFileSync(path.join(staging(f)+'.corrupt','page-0.json')),body);assert.equal(f.store.snapshot().phase,'idle');preserved(f);
});
test('stale repair confirmation cannot reset a newer queued or completed generation',async()=>{
 const f=scanned(),original=fs.readFileSync(header(f)),token=corrupt(f);fs.writeFileSync(header(f),original);f.store.cancel(RUN,300);f.store.request(NEXT,400);const fresh=fs.readFileSync(header(f));assert.throws(()=>f.store.repair(ARCHIVE,token),/sync_cancelled/);assert.deepEqual(fs.readFileSync(header(f)),fresh);assert.equal(fs.existsSync(header(f)+'.corrupt-'+ARCHIVE),false);preserved(f);
});
test('a valid active task cannot be selected for repair',()=>{
 const f=scanned(),before=fs.readFileSync(header(f));assert.throws(()=>f.store.repairToken(''),/sync_cancelled/);assert.throws(()=>f.store.repair(ARCHIVE,before.toString()),/sync_cancelled/);assert.deepEqual(fs.readFileSync(header(f)),before);preserved(f);
});
test('repair refuses an existing archive destination and preserves both files',()=>{
 const f=scanned(),token=corrupt(f),target=header(f)+'.corrupt-'+ARCHIVE;fs.writeFileSync(target,'older evidence');assert.throws(()=>f.store.repair(ARCHIVE,token),/catalog_sync_storage_failed/);assert.equal(fs.readFileSync(target,'utf8'),'older evidence');assert.equal(fs.readFileSync(header(f),'utf8'),token);preserved(f);
});
test('repair rename failure preserves the original header and remains explicitly retryable',()=>{
 const f=scanned(),token=corrupt(f),rename=io.renameSync;io.renameSync=(from,to)=>{if(from===header(f))throw Error('owned archive rename fault');return rename(from,to);};try{assert.throws(()=>f.store.repair(ARCHIVE,token),/catalog_sync_storage_failed/);}finally{io.renameSync=rename;}assert.equal(fs.readFileSync(header(f),'utf8'),token);f.store.repair(ARCHIVE,token);assert.equal(f.store.snapshot().phase,'idle');preserved(f);
});
test('repair never treats an unreadable header as an empty successful task',()=>{
 const f=scanned(),token=corrupt(f),read=io.readTextSync;io.readTextSync=(...args)=>{if(args[0]===header(f))throw Object.assign(Error('SDK denied header fixture'),{code:13900012});return read(...args);};try{assert.throws(()=>f.store.repair(ARCHIVE,token),/catalog_sync_storage_failed/);}finally{io.readTextSync=read;}assert.equal(fs.readFileSync(header(f),'utf8'),token);preserved(f);
});
test('repair checks the confirmed bytes before interrupting another scan',async()=>{
 const {CatalogRunner}=h.load('service/CatalogRunner.ets');
 const f=scanned();await S.save(f.client.session);C.configure(h.context);
 const old=fs.readFileSync(header(f)),token=corrupt(f);
 fs.writeFileSync(header(f),old);f.store.cancel(RUN,300);f.store.request(NEXT,400);
 const latest=fs.readFileSync(header(f)),original=CatalogRunner.quiesce;let stopped=0;
 CatalogRunner.quiesce=async()=>{++stopped;};
 try {await assert.rejects(C.repair(f.client.session,token,()=>true),/sync_cancelled/);}
 finally {CatalogRunner.quiesce=original;}
 assert.equal(stopped,0);assert.deepEqual(fs.readFileSync(header(f)),latest);preserved(f);
});
test('coordinator repair clears only auxiliary tracking and allows a new durable request',async()=>{
 const f=scanned();await S.save(f.client.session);C.configure(h.context);A.experience.update(s=>{s.pending.push({id:'film',field:'favorite',value:true,revision:500,item:f.movie});});const token=corrupt(f);await C.repair(f.client.session,token,()=>true);assert.equal(A.experience.snapshot().catalogTracking,undefined);assert.equal(A.experience.snapshot().pending.length,1);assert.equal(f.store.snapshot().phase,'idle');const state=C.request(f.client.session);assert.equal(state.phase,'queued');assert.notEqual(state.requestId,RUN);preserved(f);
});
test('coordinator rejects repair after credential rotation or lost page ownership',async()=>{
 const f=scanned();await S.save(f.client.session);C.configure(h.context);const token=corrupt(f);await assert.rejects(C.repair(f.client.session,token,()=>false),/sync_cancelled/);await S.save({...f.client.session,token:'fixture-rotated'});await assert.rejects(C.repair(f.client.session,token,()=>true),/sync_cancelled/);assert.equal(fs.readFileSync(header(f),'utf8'),token);preserved(f);
});
test('repair yields to a transfer owner and never steals its lock',async()=>{
 const f=scanned();await S.save(f.client.session);C.configure(h.context);const token=corrupt(f),gate=h.deferred(),seen=h.deferred();const held=f.local.transfer(async()=>{seen.resolve();await gate.promise;});await seen.promise;try{await assert.rejects(C.repair(f.client.session,token,()=>true),/sync_active/);assert.equal(fs.readFileSync(header(f),'utf8'),token);}finally{gate.resolve();await held;}preserved(f);
});
test('new account cleanup failures and recovery notify even while the global issue is unchanged',async()=>{
 const f=scanned();await f.scan();f.store.cancel(RUN,300);await S.save(f.client.session);h.context.applicationInfo={name:'com.cineisle.fixture'};
 h.capabilities.add('SystemCapability.ResourceSchedule.WorkScheduler');const revisions=[],saved=global.AppStorage;
 global.AppStorage={...saved,setOrCreate(key,value){saved.setOrCreate.call(saved,key,value);if(key==='cineIsleCatalogRevision')revisions.push(value);}};
 try{
  A.configureCatalogWork();fs.writeFileSync(path.join(staging(f),'unexpected-owned-video.bin'),'keep A');await C.reconcile();assert.equal(C.cleanupFailed(f.client.session),true);assert.equal(C.issue,'catalog_sync_storage_failed');assert.ok(revisions.length>0,'original app publisher updates its UI resource');
  const other=h.activate('b');await S.save(other.session);const local=A.local,store=new Store(h.context,other.session);store.request(NEXT,400);store.cancel(NEXT,500);
  const directory=path.join(local.directory,'catalog-sync-'+NEXT);fs.mkdirSync(directory,{recursive:true});const unexpected=path.join(directory,'unexpected-owned-video.bin');fs.writeFileSync(unexpected,'keep B');
  const before=revisions.length;await C.reconcile();assert.equal(C.cleanupFailed(other.session),true);assert.equal(C.issue,'catalog_sync_storage_failed');assert.ok(revisions.length>before,'new account repair controls must receive a native UI revision');
  const failed=revisions.length;await C.reconcile();assert.equal(revisions.length,failed,'unchanged failures do not produce an event loop');
  fs.unlinkSync(unexpected);await C.reconcile();assert.equal(C.cleanupFailed(other.session),false);assert.equal(C.cleanupFailed(f.client.session),true);assert.equal(C.issue,'catalog_sync_storage_failed');assert.ok(revisions.length>failed);preserved(f);
 }finally{global.AppStorage=saved;}
});
test('a successful explicit retry clears only that account cleanup warning before queuing a new task',async()=>{
 const f=scanned();await f.scan();f.store.cancel(RUN,300);await S.save(f.client.session);h.context.applicationInfo={name:'com.cineisle.fixture'};h.capabilities.add('SystemCapability.ResourceSchedule.WorkScheduler');C.configure(h.context);
 const unexpected=path.join(staging(f),'unexpected-owned-video.bin');fs.writeFileSync(unexpected,'keep');await C.reconcile();assert.equal(C.cleanupFailed(f.client.session),true);
 fs.unlinkSync(unexpected);const state=C.request(f.client.session);assert.equal(state.phase,'queued');assert.notEqual(state.requestId,RUN);assert.equal(C.cleanupFailed(f.client.session),false);assert.deepEqual(fs.readdirSync(staging(f)),[]);preserved(f);
});
test('actor-cache removal respects a durable queued job even between execution slices',async()=>{
 const f=scanned(),item={...f.movie,People:[{Id:'person',Name:'Person',Type:'Actor'}]};f.store.update(RUN,state=>{state.phase=P.Queued;return true;});A.snapshot=h.snapshot([item]);f.local.saveSnapshot(A.snapshot);const before=fs.readFileSync(f.file);await assert.rejects(A.removeActorCache(),/sync_active/);assert.deepEqual(fs.readFileSync(f.file),before);f.store.cancel(RUN,300);await A.removeActorCache();const cleared=f.local.snapshot();assert.deepEqual(cleared.items[0].People,item.People);assert.deepEqual(cleared.personCache.people,[]);assert.deepEqual(cleared.personCache.credits,[]);
});
test('actor-cache mutation also respects an independently held execution lease',async()=>{
 const f=scanned();f.store.cancel(RUN,300);const lease=f.store.tryRun();try{await assert.rejects(A.removeActorCache(),/sync_active/);preserved(f);}finally{lease.release();}
});
(async()=>{for(const[name,run]of tests){try{await run();console.log('PASS '+name);}finally{C.background();C.stop();if(C.running)await C.running.work;C.context=undefined;++C.contextRevision;if(C.reconciling)await C.reconciling;}}console.log(`${tests.length} catalog maintenance regressions passed. Host files and SDK lock fixtures do not prove native OS recovery.`);})().catch(error=>{console.error(error);process.exitCode=1;});
