// Last-success metadata follows the durable job header. HTTP/SDK locks are explicit fixtures; files are real and isolated.
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const {setup,h,A,Store,P,RUN,NEXT,io}=require('./catalog-resume-fixture.cjs');
const {catalogCompletion,validCatalogCompletion}=h.load('utils/CatalogCompletion.ts');
const {CatalogSyncState,validCatalogSyncState,CatalogSyncIssue:I}=h.load('utils/CatalogSync.ts');
const tests=[],test=(name,run)=>tests.push([name,run]),plain=value=>JSON.parse(JSON.stringify(value));
const OLD={completedAt:90,movies:7,shows:4,episodes:12,actors:19};
const EXPECTED={completedAt:200,movies:2,shows:1,episodes:2,actors:2};
const ARCHIVE='33333333-3333-4333-8333-333333333333';
const header=f=>path.join(f.local.directory,'catalog-sync.json');
function historical(f){f.store.update(RUN,state=>{state.completion={...OLD};return true;});}
function mixed(f){
 const actor=id=>({Id:id,Name:id,Type:'Actor'}),library=f.library();delete library.CollectionType;
 const items=[h.film('movie-a',[actor('person-a')]),h.film('movie-b'),
  {...h.film('show',[actor('person-a'),actor('person-b')]),Type:'Series'},
  {...h.film('season'),Type:'Season',SeriesId:'show'},
  {...h.film('episode-a'),Type:'Episode',SeriesId:'show',SeasonId:'season'},
  {...h.film('episode-b'),Type:'Episode',SeriesId:'show',SeasonId:'season'}];
 f.provider(url=>f.response(url.pathname.endsWith('Views')?f.page([library]):f.page(items)));return items;
}
async function completed(version='10.10.0'){const f=setup(version);mixed(f);const result=await f.scan();f.published=await f.publish(result);A.snapshot=f.published;return f;}
function preserved(f,expected=OLD){assert.deepEqual(plain(new Store(h.context,f.client.session).snapshot().completion),expected);}
function failedAttempt(f){f.store.request(NEXT,300);f.store.update(NEXT,s=>{s.phase=P.Failed;s.issue=I.Storage;s.updatedAt=301;return true;});}

test('displayed categories exclude seasons and preserve an explicit zero-completion record',()=>{
 assert.deepEqual(plain(catalogCompletion([{Type:'Movie'},{Type:'Series'},{Type:'Season'},{Type:'Episode'},{Type:'Episode'}],8,123)),{completedAt:123,movies:1,shows:1,episodes:2,actors:8});
 assert.deepEqual(plain(catalogCompletion([],0,0)),{completedAt:0,movies:0,shows:0,episodes:0,actors:0});assert.equal(validCatalogCompletion(catalogCompletion([],0,0)),true);
});
for(const field of ['completedAt','movies','shows','episodes','actors'])for(const [label,value]of [['negative',-1],['fraction',.5],['nan',NaN],['infinite',Infinity],['unsafe',Number.MAX_SAFE_INTEGER+1],['string','1'],['null',null],['missing',undefined]])test(field+' rejects '+label,()=>{
 assert.equal(validCatalogCompletion({...OLD,[field]:value}),false);
});
for(const value of [null,undefined,[],true,1,'record'])test('completion record shape rejects '+String(value),()=>assert.equal(validCatalogCompletion(value),false));
test('the category sum must remain a safe integer',()=>assert.equal(validCatalogCompletion({...OLD,movies:Number.MAX_SAFE_INTEGER,shows:1}),false));
test('a safe integer outside the calendar range is invalid completion metadata',()=>assert.equal(validCatalogCompletion({...OLD,completedAt:9000000000000000}),false));
test('legacy idle and active headers without completion retain their existing shape and version',()=>{
 const idle=new CatalogSyncState('owner');assert.equal(validCatalogSyncState(idle,'owner'),true);assert.equal(JSON.parse(JSON.stringify(idle)).completion,undefined);assert.equal(idle.version,1);
 const f=setup();assert.equal(f.store.snapshot().completion,undefined);assert.equal(f.store.snapshot().version,1);
});
test('a new state rejects malformed optional metadata independently of the job phase',()=>{
 const idle=new CatalogSyncState('owner');idle.completion={...OLD,movies:-1};assert.equal(validCatalogSyncState(idle,'owner'),false);
});
for(const version of ['10.8.13','10.10.0'])test(version+' publishes all four historical statistics with the durable complete state',async()=>{
 const f=await completed(version),state=f.store.snapshot();assert.equal(state.phase,P.Complete);assert.equal(state.publishedItems,6);assert.equal(state.publishedActors,2);preserved(f,EXPECTED);
 assert.deepEqual(JSON.parse(fs.readFileSync(header(f))).completion,EXPECTED);assert.equal(f.local.snapshot().completion,undefined,'media snapshot format stays unchanged');
});
test('overlapping libraries contribute a single unique movie to the last-completion count',async()=>{
 const f=setup();f.provider(url=>f.response(url.pathname.endsWith('Views')?f.page([f.library('movies','one'),f.library('movies','two')]):f.page([h.film('shared')])));
 const result=await f.scan();await f.publish(result);preserved(f,{completedAt:200,movies:1,shows:0,episodes:0,actors:0});
});
test('an empty successful scan records known zeros rather than an unknown legacy result',async()=>{
 const f=setup();f.provider(url=>f.response(url.pathname.endsWith('Views')?f.page([f.library()]):f.page([])));const result=await f.scan();await f.publish(result);preserved(f,{completedAt:200,movies:0,shows:0,episodes:0,actors:0});
});
test('scan completion alone does not update the historical record before publication',async()=>{
 const f=setup();historical(f);mixed(f);const result=await f.scan();assert.ok(result.snapshot);assert.equal(f.store.snapshot().phase,P.Running);preserved(f);f.kept();
});
test('a new request and cancellation retain the previous completed statistics',async()=>{
 const f=await completed();f.store.request(NEXT,300);preserved(f,EXPECTED);assert.equal(f.store.snapshot().phase,P.Queued);f.store.cancel(NEXT,301);preserved(f,EXPECTED);
});
test('a later failed attempt and repeated cold reads keep the prior completion',async()=>{
 const f=await completed();failedAttempt(f);preserved(f,EXPECTED);assert.equal(new Store(h.context,f.client.session).snapshot().phase,P.Failed);preserved(f,EXPECTED);
});
for(const reason of ['cancel','account','budget'])test('publication revoked by '+reason+' retains history',async()=>{
 const f=setup();historical(f);mixed(f);const result=await f.scan();
 if(reason==='cancel')f.store.cancel(RUN,201);else if(reason==='account')h.activate('b');else f.context.exhausted=()=>true;
 await assert.rejects(f.publish(result));preserved(f);f.kept();
});
test('snapshot rename failure cannot advance the completion record',async()=>{
 const f=setup();historical(f);mixed(f);const result=await f.scan(),before=fs.readFileSync(header(f)),rename=io.renameSync;let injected=false;
 io.renameSync=(from,to)=>{if(to===f.file&&from.endsWith('.tmp')){injected=true;throw Error('explicit snapshot rename fault');}return rename(from,to);};
 try{await assert.rejects(f.publish(result),error=>error.failureCode==='catalog_sync_storage_failed'&&error.category==='storage');}finally{io.renameSync=rename;}
 assert.equal(injected,true);assert.deepEqual(fs.readFileSync(header(f)),before);preserved(f);f.kept();
});
for(const fault of ['write','fsync','rename'])test('failed final header '+fault+' keeps the old record until a complete retry',async()=>{
 const f=setup();historical(f);mixed(f);const result=await f.scan(),before=fs.readFileSync(header(f));let targetFd;
 const original={openSync:io.openSync,writeSync:io.writeSync,fsyncSync:io.fsyncSync,renameSync:io.renameSync};
 io.openSync=(...args)=>{const file=original.openSync(...args);if(args[0]===header(f)+'.tmp')targetFd=file.fd;return file;};
 io.writeSync=(...args)=>{if(fault==='write'&&args[0]===targetFd)throw Error('explicit header write fault');return original.writeSync(...args);};
 io.fsyncSync=(...args)=>{if(fault==='fsync'&&args[0]===targetFd)throw Error('explicit header fsync fault');return original.fsyncSync(...args);};
 io.renameSync=(from,to)=>{if(fault==='rename'&&to===header(f)&&from.endsWith('.tmp'))throw Error('explicit header rename fault');return original.renameSync(from,to);};
 try{await assert.rejects(f.publish(result),/catalog_sync_storage_failed/);}finally{Object.assign(io,original);}
 assert.deepEqual(fs.readFileSync(header(f)),before);preserved(f);assert.equal(f.store.snapshot().phase,P.Running);
 // Existing catalog publication can already be durable when the final job-header write fails.
 // Its separate timestamp must not masquerade as the last successfully committed job statistics.
 assert.equal(f.local.snapshot().syncedAt,200);await f.publish(result);preserved(f,EXPECTED);assert.equal(f.store.snapshot().phase,P.Complete);
});
test('invalid proposed completion is rejected before the snapshot publication callback',async()=>{
 const f=setup();historical(f);mixed(f);const result=await f.scan();let published=false;const before=fs.readFileSync(header(f));
 assert.throws(()=>f.store.complete(RUN,result.state.pageCount,{items:6,actors:2,completion:{...EXPECTED,actors:3}},()=>{published=true;},200),/catalog_sync_state_invalid/);
 assert.equal(published,false);assert.deepEqual(fs.readFileSync(header(f)),before);preserved(f);f.kept();
});
test('legacy completion callers without detailed statistics remain supported and explicitly unknown',async()=>{
 const f=setup();historical(f);mixed(f);const result=await f.scan();f.store.complete(RUN,result.state.pageCount,{items:6,actors:2},()=>{},200);
 const state=f.store.snapshot();assert.equal(state.phase,P.Complete);assert.equal(state.completion,undefined);
});
test('removing cached actors and recording offline progress do not rewrite historical statistics',async()=>{
 const f=await completed();const before=fs.readFileSync(header(f));await A.removeActorCache();assert.equal(A.snapshot.actors.length,0);assert.deepEqual(fs.readFileSync(header(f)),before);preserved(f,EXPECTED);
 A.recordOfflinePosition(A.snapshot.items.find(i=>i.Id==='movie-a'),23000);assert.deepEqual(fs.readFileSync(header(f)),before);preserved(f,EXPECTED);
});
test('server media deletion preserves prior completion totals despite the smaller cache',async()=>{
 const f=await completed(),movie=A.snapshot.items.find(i=>i.Id==='movie-a'),before=fs.readFileSync(header(f));let deletes=0;
 f.client.detail=async()=>({...movie,CanDelete:true});f.client.removeItem=async id=>{assert.equal(id,'movie-a');deletes++;};await A.deleteMedia(movie);
 assert.equal(deletes,1);assert.equal(A.snapshot.items.some(i=>i.Id==='movie-a'),false);assert.deepEqual(fs.readFileSync(header(f)),before);preserved(f,EXPECTED);
});
test('separate account journals cannot inherit or accept the other account completion',async()=>{
 const f=await completed();const other=h.activate('b'),foreign=new Store(h.context,other.session);assert.equal(foreign.snapshot().completion,undefined);
 fs.writeFileSync(path.join(foreign.directory,'catalog-sync.json'),fs.readFileSync(header(f)));assert.throws(()=>foreign.snapshot(),/catalog_sync_state_invalid/);preserved(f,EXPECTED);
});
test('trusted completion survives explicit repair of a failed attempt',async()=>{
 const f=await completed();failedAttempt(f);const original=fs.readFileSync(header(f));const repaired=f.store.repair(ARCHIVE,f.store.repairToken(NEXT));assert.equal(repaired.phase,P.Idle);preserved(f,EXPECTED);
 assert.deepEqual(fs.readFileSync(header(f)+'.corrupt-'+ARCHIVE),original);assert.equal(f.store.snapshot().phase,P.Idle);
});
test('failed replacement during repair restores the old header and its trusted completion',async()=>{
 const f=await completed();failedAttempt(f);const before=fs.readFileSync(header(f)),rename=io.renameSync;
 io.renameSync=(from,to)=>{if(to===header(f)&&from.endsWith('.tmp'))throw Error('explicit repaired-header rename fault');return rename(from,to);};
 try{assert.throws(()=>f.store.repair(ARCHIVE,f.store.repairToken(NEXT)),/catalog_sync_storage_failed/);}finally{io.renameSync=rename;}
 assert.deepEqual(fs.readFileSync(header(f)),before);preserved(f,EXPECTED);assert.equal(f.store.snapshot().phase,P.Failed);
});
test('stale repair confirmation cannot replace a newer attempt or its retained completion',async()=>{
 const f=await completed();failedAttempt(f);const token=f.store.repairToken(NEXT);const newer='44444444-4444-4444-8444-444444444444';f.store.request(newer,400);const before=fs.readFileSync(header(f));
 assert.throws(()=>f.store.repair(ARCHIVE,token),error=>error.failureCode==='sync_cancelled'&&error.category==='response');assert.deepEqual(fs.readFileSync(header(f)),before);preserved(f,EXPECTED);
});
test('malformed completion follows job-header corruption recovery while media and intents remain untouched',async()=>{
 const f=setup(),state=f.store.snapshot();state.completion={...OLD,episodes:-1};const raw=JSON.stringify(state);fs.writeFileSync(header(f),raw);
 A.experience.update(s=>s.pending.push({id:'film',field:'favorite',value:true,revision:500,item:f.movie}));const outbox=fs.readFileSync(path.join(f.local.directory,'experience.json'));
 assert.throws(()=>f.store.snapshot(),/catalog_sync_state_invalid/);const repaired=f.store.repair(ARCHIVE,f.store.repairToken(''));assert.equal(repaired.phase,P.Idle);assert.equal(repaired.completion,undefined);assert.equal(fs.readFileSync(header(f)+'.corrupt-'+ARCHIVE,'utf8'),raw);f.kept();assert.deepEqual(fs.readFileSync(path.join(f.local.directory,'experience.json')),outbox);
});

if(require.main===module)(async()=>{for(const [name,run]of tests){await run();console.log('PASS '+name);}console.log(tests.length+' sync completion tests passed. HTTP, locks and OS remain explicit fixtures; no native or real-server acceptance.');})().catch(e=>{console.error(e);process.exitCode=1;});
module.exports=tests;
