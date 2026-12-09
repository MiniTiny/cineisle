// Actual scanner/publisher/store, real isolated files and independent process recovery.
// The per-slice read budget is explicit; this is not a native performance claim.
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const {spawn,spawnSync}=require('node:child_process'),{once}=require('node:events');
const {setup,h,A,Store,Scanner,RUN,NEXT,io}=require('./catalog-resume-fixture.cjs');
const tests=[],test=(name,run)=>tests.push([name,run]);
const ids=items=>Array.from(items,i=>i.Id),plain=v=>JSON.parse(JSON.stringify(v));
async function seeded(){
 const f=setup(),items=Array.from({length:600},(_,i)=>h.film('material-'+i));
 f.provider(url=>f.response(url.pathname.endsWith('Views')?f.page([f.library()]):f.page(items.slice(Number(url.searchParams.get('startIndex')),Number(url.searchParams.get('startIndex'))+200),600)));
 f.context.exhausted=()=>f.store.snapshot().pageCount===3;
 assert.equal((await f.scan()).snapshot,undefined);f.kept();
 return Object.assign(f,{items,materialFile:path.join(f.local.directory,'catalog-sync-'+RUN,'materialized.json')});
}
async function partial(f){
 const read=io.readTextSync;let pages=0;
 io.readTextSync=(file,...args)=>{const value=read(file,...args);if(typeof file==='string'&&/page-\d+\.json$/.test(file))++pages;return value;};
 f.context.exhausted=()=>pages>=2;
 try{assert.equal((await f.scan()).snapshot,undefined);}finally{io.readTextSync=read;}
 assert.ok(fs.existsSync(f.materialFile));f.kept();return JSON.parse(fs.readFileSync(f.materialFile));
}
async function finish(f){
 f.context.exhausted=()=>false;const network=f.requests.length,result=await Scanner.scan(f.client,new Store(h.context,f.client.session),RUN,f.context);
 assert.deepEqual(ids(result.snapshot.items),ids(f.items));assert.equal(f.requests.length,network);f.kept();
 await f.publish(result);assert.equal(f.store.snapshot().phase,'complete');return result;
}
test('a legacy journal without a materialization checkpoint still publishes all confirmed pages',async()=>{
 const f=await seeded();assert.equal(fs.existsSync(f.materialFile),false);await finish(f);
});
const mutations={
 version:v=>{v.version=2;},cursor:v=>{v.cursor=null;},owner:v=>{v.cursor.owner='server_b';},generation:v=>{v.cursor.requestId=NEXT;},
 phase:v=>{v.cursor.phase='complete';},ahead:v=>{v.cursor.pageCount=100;},negative:v=>{v.cursor.pageCount=-1;},
 offset:v=>{++v.cursor.offset;},total:v=>{++v.cursor.libraryTotals[0];},
 library:v=>{v.cursor.libraries[0].Id='foreign';},libraryType:v=>{v.cursor.libraries[0].CollectionType='tvshows';},
 duplicate:v=>{v.items.push(plain(v.items[0]));},items:v=>{v.items={};},invalidItem:v=>{v.items[0].Type='Episode';},
 missingItem:v=>{v.items.pop();},extraItem:v=>{v.items.push(h.film('unreferenced'));},
 membership:v=>{v.memberships[0].libraryId='foreign';},duplicateMember:v=>{v.memberships[0].itemIds[0]=v.memberships[0].itemIds[1];},
 foreignMember:v=>{v.memberships[0].itemIds[0]='foreign';},membershipCount:v=>{v.memberships.pop();}
};
for(const[name,mutate]of Object.entries(mutations))test('corrupt materialization '+name+' retains bytes, healthy catalog and independent edits',async()=>{
 const f=await seeded(),value=await partial(f);A.experience.update(s=>{s.pending.push({id:'film',field:'favorite',value:true,revision:300,item:f.movie});});
 const header=fs.readFileSync(path.join(f.local.directory,'catalog-sync.json')),experience=fs.readFileSync(path.join(f.local.directory,'experience.json'));
 mutate(value);fs.writeFileSync(f.materialFile,JSON.stringify(value));const bad=fs.readFileSync(f.materialFile),requests=f.requests.length;f.context.exhausted=()=>false;
 await assert.rejects(f.scan(),/catalog_sync_state_invalid/);assert.deepEqual(fs.readFileSync(f.materialFile),bad);assert.deepEqual(fs.readFileSync(path.join(f.local.directory,'catalog-sync.json')),header);
 assert.deepEqual(fs.readFileSync(path.join(f.local.directory,'experience.json')),experience);assert.equal(f.requests.length,requests);f.kept();
});
test('malformed checkpoint JSON is preserved instead of silently restarting from zero',async()=>{
 const f=await seeded();await partial(f);fs.writeFileSync(f.materialFile,'{broken');f.context.exhausted=()=>false;
 await assert.rejects(f.scan(),/catalog_sync_state_invalid/);assert.equal(fs.readFileSync(f.materialFile,'utf8'),'{broken');f.kept();
});
for(const fault of ['open','partial','sync','rename'])test('checkpoint '+fault+' failure preserves previous progress and can resume',async()=>{
 const f=await seeded();await partial(f);const before=fs.readFileSync(f.materialFile),header=fs.readFileSync(path.join(f.local.directory,'catalog-sync.json'));
 const original={open:io.openSync,write:io.writeSync,sync:io.fsyncSync,rename:io.renameSync},targets=new Set();
 io.openSync=(file,...args)=>{if(file===f.materialFile+'.tmp'&&fault==='open')throw Error('owned checkpoint open');const v=original.open(file,...args);if(file===f.materialFile+'.tmp')targets.add(v.fd);return v;};
 io.writeSync=(fd,...args)=>targets.has(fd)&&fault==='partial'?0:original.write(fd,...args);
 io.fsyncSync=fd=>{if(targets.has(fd)&&fault==='sync')throw Error('owned checkpoint fsync');return original.sync(fd);};
 io.renameSync=(from,to)=>{if(to===f.materialFile&&fault==='rename')throw Error('owned checkpoint rename');return original.rename(from,to);};
 f.context.exhausted=()=>false;
 try{await assert.rejects(f.scan(),/catalog_sync_storage_failed/);}finally{Object.assign(io,{openSync:original.open,writeSync:original.write,fsyncSync:original.sync,renameSync:original.rename});}
 assert.deepEqual(fs.readFileSync(f.materialFile),before);assert.deepEqual(fs.readFileSync(path.join(f.local.directory,'catalog-sync.json')),header);f.kept();await finish(f);
});
for(const reason of ['cancel','account','admission','budget'])test('late '+reason+' during a replay page cannot save stale partial metadata',async()=>{
 const f=await seeded();await partial(f);const before=fs.readFileSync(f.materialFile),read=io.readTextSync,gate=h.deferred();let reached=false;
 io.readTextSync=(file,...args)=>{const v=read(file,...args);if(typeof file==='string'&&/page-\d+\.json$/.test(file))reached=true;return v;};
 f.context.exhausted=()=>false;f.context.allowed=()=>reached?gate.promise:Promise.resolve(A.client===f.client);
 const pending=f.scan();for(let i=0;i<20&&!reached;i++)await new Promise(setImmediate);assert.equal(reached,true);
 let otherFile,otherBytes;
 if(reason==='cancel')f.store.cancel(RUN,201);
 if(reason==='account'){h.activate('b');A.local.saveSnapshot(h.snapshot([h.film('foreign')]));otherFile=path.join(A.local.directory,'library.json');otherBytes=fs.readFileSync(otherFile);}
 if(reason==='budget')f.context.exhausted=()=>true;
 gate.resolve(reason!=='admission');
 try{if(reason==='budget')assert.equal((await pending).snapshot,undefined);else await assert.rejects(pending,/sync_cancelled/);}finally{io.readTextSync=read;}
 assert.deepEqual(fs.readFileSync(f.materialFile),before);if(otherFile)assert.deepEqual(fs.readFileSync(otherFile),otherBytes);f.kept();
});
test('ownership revoked inside the header lock cannot replace a checkpoint',async()=>{
 const f=await seeded();await partial(f);const before=fs.readFileSync(f.materialFile),open=io.openSync;let permitted=true;
 f.context.permit=()=>permitted;f.context.exhausted=()=>false;
 io.openSync=(file,...args)=>{const v=open(file,...args);if(String(file).endsWith('/catalog-sync.lock'))permitted=false;return v;};
 try{await assert.rejects(f.scan(),/sync_cancelled/);}finally{io.openSync=open;}
 assert.deepEqual(fs.readFileSync(f.materialFile),before);f.kept();
});
test('an old generation cannot checkpoint after a newer request becomes active',async()=>{
 const f=await seeded(),value=await partial(f),old=f.store.snapshot();f.store.cancel(RUN,201);f.store.request(NEXT,202);
 const header=fs.readFileSync(path.join(f.local.directory,'catalog-sync.json')),before=fs.readFileSync(f.materialFile);
 assert.equal(f.store.saveMaterialization(old,value,()=>true),false);assert.deepEqual(fs.readFileSync(f.materialFile),before);
 assert.deepEqual(fs.readFileSync(path.join(f.local.directory,'catalog-sync.json')),header);f.kept();
});
test('terminal cleanup removes only owned pages and checkpoint, preserving media and pending edits',async()=>{
 const f=await seeded();await partial(f);await finish(f);const healthy=fs.readFileSync(f.file),media=path.join(f.local.directory,'owned-video.bin');fs.writeFileSync(media,'owned-media');
 A.experience.update(s=>{s.pending.push({id:'film',field:'favorite',value:true,revision:300,item:f.movie});});const edits=fs.readFileSync(path.join(f.local.directory,'experience.json'));
 assert.equal(f.store.cleanup(RUN),true);assert.deepEqual(fs.readdirSync(path.dirname(f.materialFile)),[]);assert.deepEqual(fs.readFileSync(f.file),healthy);
 assert.equal(fs.readFileSync(media,'utf8'),'owned-media');assert.deepEqual(fs.readFileSync(path.join(f.local.directory,'experience.json')),edits);
});
test('one uninterrupted materialization avoids rewriting the full aggregate for every page',async()=>{
 const f=setup(),items=Array.from({length:6000},(_,i)=>h.film('batch-'+i));
 f.provider(url=>f.response(url.pathname.endsWith('Views')?f.page([f.library()]):f.page(items.slice(Number(url.searchParams.get('startIndex')),Number(url.searchParams.get('startIndex'))+200),6000)));
 const rename=io.renameSync;let writes=0;
 io.renameSync=(from,to)=>{if(String(to).endsWith('/materialized.json'))++writes;return rename(from,to);};
 let result;try{result=await f.scan();}finally{io.renameSync=rename;}
 assert.deepEqual(ids(result.snapshot.items),ids(items));assert.ok(writes>=2&&writes<=3,'30 pages must not cause30 full-prefix serializations');
 f.kept();await f.publish(result);assert.equal(f.store.snapshot().phase,'complete');
});
test('bounded checkpoints preserve empty libraries, overlapping memberships and first-item metadata',async()=>{
 const f=setup(),libraries=[f.library('movies','empty'),f.library('movies','first'),f.library('movies','second')];
 f.provider(url=>{
  if(url.pathname.endsWith('Views'))return f.response(f.page(libraries));
  const id=url.searchParams.get('parentId');return f.response(f.page(id==='empty'?[]:[{...h.film('shared'),Name:id+' metadata'},h.film(id)]));
 });
 f.context.exhausted=()=>f.store.snapshot().pageCount===3;assert.equal((await f.scan()).snapshot,undefined);f.kept();const network=f.requests.length,read=io.readTextSync;let pages=0,result;
 io.readTextSync=(file,...args)=>{const value=read(file,...args);if(typeof file==='string'&&/page-\d+\.json$/.test(file))++pages;return value;};
 try{
  for(let slice=0;slice<4&&!result?.snapshot;slice++){
   pages=0;f.context.exhausted=()=>pages>=2;result=await Scanner.scan(f.client,new Store(h.context,f.client.session),RUN,f.context);f.kept();
  }
 }finally{io.readTextSync=read;}
 assert.ok(result.snapshot);assert.deepEqual(ids(result.snapshot.items),['shared','first','second']);assert.equal(result.snapshot.items[0].Name,'first metadata');
 assert.deepEqual(plain(result.snapshot.memberships),[{libraryId:'empty',itemIds:[]},{libraryId:'first',itemIds:['shared','first']},{libraryId:'second',itemIds:['shared','second']}]);
 assert.equal(f.requests.length,network);f.context.exhausted=()=>false;await f.publish(result);assert.equal(f.store.snapshot().phase,'complete');
});
test('independent process survives SIGKILL after a materialization checkpoint and skips its confirmed prefix',async()=>{
 const f=await seeded(),worker=path.join(__dirname,'catalog-materialization-process-worker.cjs'),child=spawn(process.execPath,[worker,'warm',h.directory],{stdio:['ignore','pipe','pipe']});let errors='',deadline;
 child.stderr.on('data',data=>{errors+=data;});
 try{
  const ready=await new Promise((resolve,reject)=>{let buffer='';deadline=setTimeout(()=>reject(Error('materialization checkpoint timeout '+errors)),30000);child.once('error',reject);child.once('exit',(code,signal)=>reject(Error('materialization warm ended '+code+'/'+signal+' '+errors)));child.stdout.on('data',data=>{buffer+=data;const line=buffer.split('\n').find(s=>s.startsWith('READY '));if(line){clearTimeout(deadline);resolve(JSON.parse(line.slice(6)));}});});
  assert.equal(ready.pid,child.pid);assert.ok(ready.materialized>0);assert.equal(ready.requests,0);f.kept();const end=once(child,'exit');child.kill('SIGKILL');assert.deepEqual(await end,[null,'SIGKILL']);
  const cold=spawnSync(process.execPath,[worker,'cold',h.directory],{encoding:'utf8',timeout:30000,maxBuffer:1024*1024});assert.equal(cold.status,0,cold.stderr);
  const line=cold.stdout.split('\n').find(s=>s.startsWith('COLD '));assert.ok(line);const result=JSON.parse(line.slice(5));assert.notEqual(result.pid,ready.pid);assert.equal(result.requests,0);
  assert.equal(result.seenPages.includes('page-0.json'),false);assert.deepEqual(result.ids,ids(f.items));assert.equal(result.phase,'complete');assert.deepEqual(ids(f.local.snapshot().items),ids(f.items));
 }finally{clearTimeout(deadline);if(child.exitCode===null&&child.signalCode===null){child.kill('SIGKILL');await once(child,'exit');}}
});
(async()=>{for(const[name,run]of tests){await run();console.log('PASS '+name);}console.log(`${tests.length} catalog materialization regressions passed. Native timing and OS recovery remain separate acceptance.`);})().catch(e=>{console.error(e);process.exitCode=1});
