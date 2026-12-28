const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const {spawn,spawnSync}=require('node:child_process'),{once}=require('node:events');
const {setup,h,A,Store,Scanner,Publisher,P,RUN,NEXT,io}=require('./catalog-resume-fixture.cjs');
const {ExperienceStore}=h.load('service/ExperienceStore.ets'),{CatalogScanDeferred}=h.load('utils/CatalogSync.ts');
const tests=[],test=(name,run)=>tests.push([name,run]);
const ids=items=>Array.from(items,item=>item.Id),plain=value=>JSON.parse(JSON.stringify(value));
const fresh=f=>({...f.movie,Name:'Fresh title',UserData:{IsFavorite:false,Played:false,PlaybackPositionTicks:0}});
function movies(f,items=[fresh(f)]){f.provider(url=>f.response(url.pathname.endsWith('Views')?f.page([f.library()]):f.page(items)));}
for(const version of ['10.8.13','10.10.0']){
 test(version+' resumes 1506 items across bounded slices without refetching completed offsets',async()=>{
  const f=setup(version),items=Array.from({length:1506},(_,i)=>h.film('film-'+i));let calls=0,threshold=2;
  f.provider(url=>{if(url.pathname.endsWith('Views'))return f.response(f.page([f.library()]));++calls;const start=Number(url.searchParams.get('startIndex'));return f.response(f.page(items.slice(start,start+200),1506));});
  f.context.exhausted=()=>calls>=threshold;let result,slices=0;
  do{result=await f.scan();f.kept();++slices;threshold=calls+2;}while(!result.snapshot&&slices<10);
  assert.equal(slices,5);assert.equal(calls,8);assert.deepEqual(ids(result.snapshot.items),ids(items));assert.equal(f.store.snapshot().phase,'running');
  const queries=f.requests.filter(r=>r.url.searchParams.has('startIndex'));
  assert.deepEqual(queries.map(r=>r.url.searchParams.get('startIndex')),['0','200','400','600','800','1000','1200','1400']);
  for(const {url}of queries){assert.equal(url.searchParams.get('limit'),'200');assert.equal(url.searchParams.get('sortBy'),'SortName');assert.equal(url.searchParams.get('sortOrder'),'Ascending');assert.deepEqual(url.searchParams.getAll('includeItemTypes'),['Movie','Series','Season','Episode']);}
  f.context.exhausted=()=>false;const published=await f.publish(result);assert.equal(published.items.length,1506);assert.equal(f.store.snapshot().phase,'complete');
 });
 test(version+' handles empty and unsupported libraries with complete membership records',async()=>{
  const f=setup(version);f.provider(url=>f.response(url.pathname.endsWith('Views')?f.page([f.library('boxsets','ignored'),f.library('movies','empty')]):f.page([])));
  const result=await f.scan();assert.deepEqual(plain(result.snapshot.memberships),[{libraryId:'empty',itemIds:[]}]);assert.equal(f.requests.length,2);f.kept();await f.publish(result);assert.equal(f.store.snapshot().publishedItems,0);
 });
 test(version+' resumes a durable orphan page without repeating its network request',async()=>{
  const f=setup(version);movies(f);const rename=io.renameSync;
  io.renameSync=(from,to)=>{if(to===path.join(f.local.directory,'catalog-sync.json')&&from.endsWith('.tmp')&&fs.existsSync(path.join(f.local.directory,'catalog-sync-'+RUN,'page-0.json')))throw Error('owned header fault');return rename(from,to);};
  try{await assert.rejects(f.scan(),/catalog_sync_storage_failed/);}finally{io.renameSync=rename;}
  assert.equal(f.store.snapshot().pageCount,0);const count=f.requests.length;const result=await f.scan();assert.ok(result.snapshot);assert.equal(f.requests.length,count);assert.equal(f.store.snapshot().pageCount,1);f.kept();
 });
 test(version+' preserves healthy catalog after second-page drift and duplicate responses',async()=>{
  for(const kind of ['drift','duplicate']){
   const f=setup(version);f.provider(url=>{if(url.pathname.endsWith('Views'))return f.response(f.page([f.library()]));const first=url.searchParams.get('startIndex')==='0';return f.response(f.page([h.film(first?'first':kind==='duplicate'?'first':'second')],first?2:kind==='drift'?3:2));});
   await assert.rejects(f.scan(),/sync_incomplete/);assert.equal(f.store.snapshot().pageCount,1);assert.equal(f.store.snapshot().offset,1);f.kept();
  }
 });
 test(version+' retains completed-library membership while resuming a later library',async()=>{
  const f=setup(version);let requests=0,threshold=1;
  f.provider(url=>{if(url.pathname.endsWith('Views'))return f.response(f.page([f.library('movies','one'),f.library('movies','two')]));++requests;return f.response(f.page([h.film(url.searchParams.get('parentId'))]));});
  f.context.exhausted=()=>requests>=threshold;let result=await f.scan();assert.equal(result.snapshot,undefined);assert.equal(result.state.libraryIndex,1);threshold=3;
  result=await f.scan();assert.deepEqual(plain(result.snapshot.memberships),[{libraryId:'one',itemIds:['one']},{libraryId:'two',itemIds:['two']}]);assert.equal(requests,2);f.kept();
 });
}
test('same item in overlapping libraries remains one item with both memberships',async()=>{
 const f=setup();f.provider(url=>f.response(url.pathname.endsWith('Views')?f.page([f.library('movies','one'),f.library('movies','two')]):f.page([fresh(f)])));
 const result=await f.scan();assert.deepEqual(ids(result.snapshot.items),['film']);assert.equal(result.snapshot.memberships.length,2);await f.publish(result);assert.equal(f.store.snapshot().publishedItems,1);
});
for(const bad of ['index','missing-page','wrong-offset','duplicate-page'])test('corrupted '+bad+' cannot publish a completed catalog',async()=>{
 const f=setup();let count=0;f.context.exhausted=()=>count>=1;
 f.provider(url=>{if(url.pathname.endsWith('Views'))return f.response(f.page([f.library()]));++count;const start=Number(url.searchParams.get('startIndex'));return f.response(f.page([h.film(start===0?'one':'two')],2));});
 await f.scan();const dir=path.join(f.local.directory,'catalog-sync-'+RUN);
 if(bad==='index')fs.writeFileSync(path.join(dir,'index-1.json'),'{}');
 else if(bad==='missing-page')fs.unlinkSync(path.join(dir,'page-0.json'));
 else {const file=path.join(dir,'page-0.json'),value=JSON.parse(fs.readFileSync(file));if(bad==='wrong-offset')value.startIndex=1;else value.items=[h.film('two')];fs.writeFileSync(file,JSON.stringify(value));}
 f.context.exhausted=()=>false;await assert.rejects(f.scan(),/catalog_sync_state_invalid/);f.kept();assert.notEqual(f.store.snapshot().phase,'complete');
});
test('progress rejection and cancellation precede journal-page publication',async()=>{
 for(const cancel of [false,true]){
  const f=setup();movies(f);const error=Error('explicit callback failure');f.context.progress=()=>{if(cancel)f.store.cancel(RUN,201);else throw error;};
  if(cancel)await assert.rejects(f.scan(),/sync_cancelled/);else await assert.rejects(f.scan(),e=>e===error);
  assert.equal(f.store.snapshot().pageCount,0);f.kept();
 }
});
test('late network results after cancellation cannot write a page',async()=>{
 const f=setup(),gate=h.deferred();let reached=false;
 f.provider(url=>url.pathname.endsWith('Views')?f.response(f.page([f.library()])):(reached=true,gate.promise));
 const pending=f.scan();for(let i=0;i<20&&!reached;i++)await new Promise(setImmediate);assert.equal(reached,true);f.store.cancel(RUN,201);gate.resolve(f.response(f.page([fresh(f)])));
 await assert.rejects(pending,/sync_cancelled/);assert.equal(f.store.snapshot().pageCount,0);f.kept();
});
test('publisher waits for the transfer lock then merges the latest unconfirmed local intent',async()=>{
 const f=setup();movies(f);const result=await f.scan(),gate=h.deferred(),entered=h.deferred();
 const holder=f.local.transfer(async()=>{entered.resolve();await gate.promise;});await entered.promise;
 const publishing=f.publish(result);A.experience.update(s=>{s.pending.push({id:'film',field:'favorite',value:true,revision:300,item:f.movie});});const intent=plain(A.experience.snapshot().pending);
 gate.resolve();await holder;const snapshot=await publishing;assert.equal(snapshot.items[0].UserData.IsFavorite,true);assert.equal(snapshot.items[0].Name,'Fresh title');assert.deepEqual(plain(A.experience.snapshot().pending),intent);
});
test('a deletion removes all stale memberships without changing the staged data or unrelated outbox', async () => {
  const f = setup(), first = f.library('movies', 'one'), second = f.library('movies', 'two');
  const kept = h.film('other');
  const rows = [fresh(f), kept, h.film('second-delete')];
  f.provider(url => f.response(url.pathname.endsWith('Views') ? f.page([first, second]) : f.page(rows)));
  const result = await f.scan(), before = plain(result.snapshot);
  await A.edit(kept, true, true, true);
  const pending = plain(A.experience.snapshot().pending);
  f.client.detail = async id => ({ ...h.film(id), CanDelete: true });
  const removed = [];
  f.client.removeItem = async id => removed.push(id);
  await A.deleteMedia(f.movie);
  await A.deleteMedia(rows[2]);
  assert.deepEqual(removed, ['film', 'second-delete']);
  const snapshot = await f.publish(result);
  assert.deepEqual(plain(result.snapshot), before);
  assert.deepEqual(ids(snapshot.items), ['other']);
  assert.equal(snapshot.items[0].UserData.IsFavorite, true);
  assert.deepEqual(plain(snapshot.memberships).map(m => m.itemIds), [['other'], ['other']]);
  assert.deepEqual(plain(A.experience.snapshot().pending), pending);
  assert.equal(f.store.snapshot().completion.movies, 1);
});
for (const failure of ['permission', 'uncertain']) {
  test(failure + ' deletion does not suppress a scanned movie', async () => {
    const f = setup();
    movies(f);
    const result = await f.scan();
    f.client.detail = async () => ({ ...f.movie, CanDelete: failure !== 'permission' });
    f.client.removeItem = async () => { throw new Error('network_failed'); };
    await assert.rejects(A.deleteMedia(f.movie), failure === 'permission' ? /delete_not_allowed/ : /network_failed/);
    assert.deepEqual(ids((await f.publish(result)).items), ['film']);
  });
}
test('removal while publishing is queued on the same account rechecks ownership', async () => {
  const f = setup(), entered = h.deferred(), held = h.deferred(), sent = h.deferred();
  const holder = f.local.transfer(async () => { entered.resolve(); await held.promise; });
  await entered.promise;
  f.client.detail = async () => ({ ...f.movie, CanDelete: true });
  f.client.removeItem = async () => sent.resolve();
  const pending = A.deleteMedia(f.movie);
  await sent.promise;
  await new Promise(resolve => setImmediate(resolve));
  try {
    h.activate('b');
    A.snapshot = h.snapshot([h.film('other-account')]);
    A.local.saveSnapshot(A.snapshot);
  } finally { held.resolve(); }
  await holder;
  await assert.rejects(pending, /media_deleted_cache_failed/);
  assert.deepEqual(ids(A.snapshot.items), ['other-account']);
  assert.deepEqual(ids(A.local.snapshot().items), ['other-account']);
  f.kept();
});
test('removal does not excuse missing membership in the original scan', async () => {
  const f = setup();
  movies(f);
  const result = await f.scan();
  f.client.detail = async () => ({ ...f.movie, CanDelete: true });
  f.client.removeItem = async id => assert.equal(id, 'film');
  await A.deleteMedia(f.movie);
  result.snapshot.memberships[0].itemIds = [];
  await assert.rejects(f.publish(result), /catalog_sync_state_invalid/);
  assert.deepEqual(ids(f.local.snapshot().items), []);
  assert.notEqual(f.store.snapshot().phase, 'complete');
});
test('a deletion journal write failure preserves pending edits and the original catalog', async () => {
  const f = setup();
  await A.edit(f.movie, true, true, true);
  const pending = plain(A.experience.snapshot().pending), before = fs.readFileSync(f.file);
  const rename = io.renameSync;
  let sent = 0;
  f.client.detail = async () => ({ ...f.movie, CanDelete: true });
  f.client.removeItem = async () => { sent++; };
  io.renameSync = (from, to) => {
    if (to === path.join(f.local.directory, 'experience.json')) throw new Error('synthetic journal disk failure');
    return rename(from, to);
  };
  try { await assert.rejects(A.deleteMedia(f.movie), /media_deleted_cache_failed/); }
  finally { io.renameSync = rename; }
  assert.equal(sent, 1);
  assert.deepEqual(fs.readFileSync(f.file), before);
  assert.deepEqual(plain(A.experience.snapshot().pending), pending);
});
test('a recorded deletion survives a failed catalog write and retry without another DELETE', async () => {
  const f = setup();
  movies(f);
  const result = await f.scan();
  f.client.detail = async () => ({ ...f.movie, CanDelete: true });
  let sent = 0;
  f.client.removeItem = async () => { sent++; };
  const rename = io.renameSync;
  io.renameSync = (from, to) => {
    if (to === f.file) throw new Error('synthetic library disk failure');
    return rename(from, to);
  };
  try { await assert.rejects(A.deleteMedia(f.movie), /media_deleted_cache_failed/); }
  finally { io.renameSync = rename; }
  f.kept();
  assert.deepEqual(ids((await f.publish(result)).items), []);
  assert.equal(sent, 1);
});
for (const invalid of ['film', [null], [' '], ['film', 'film'], ['a-b-c-d-e', '0000000a-000b-000c-000d-00000000000e']]) {
  test('invalid deletion journal blocks publication but keeps pending edits ' + JSON.stringify(invalid), async () => {
    const f = setup();
    movies(f);
    const result = await f.scan();
    A.experience.update(s => {
      s.pending.push({ id: 'film', field: 'favorite', value: true, revision: 300, item: f.movie });
      s.catalogTracking.removedIds = invalid;
    });
    await assert.rejects(f.publish(result), /catalog_sync_state_invalid/);
    assert.equal(f.local.experience().pending.length, 1);
    assert.equal(f.local.recovered, false);
    f.kept();
  });
}
test('acknowledged toggle back to the starting value survives a stale scanned value',async()=>{
 const f=setup();movies(f,[{...fresh(f),UserData:{IsFavorite:true}}]);const result=await f.scan();
 for(const value of [true,false]){await A.edit(f.movie,true,value,true);A.experience.acknowledge('film',()=>true,'favorite');}
 assert.equal(A.experience.snapshot().pending.length,0);assert.equal(A.experience.snapshot().catalogTracking.edits[0].value,false);
 const snapshot=await f.publish(result);assert.equal(snapshot.items[0].UserData.IsFavorite,false);assert.equal(snapshot.items[0].Name,'Fresh title');assert.equal(A.experience.snapshot().catalogTracking,undefined);
});
test('acknowledged offline progress survives a scan and keeps its confirmed timestamp',async()=>{
 const f=setup();movies(f);const result=await f.scan();A.recordOfflinePosition(f.movie,23000);const stamp=A.experience.snapshot().positions[0].item.UserData.LastPlayedDate;
 A.experience.acknowledge('film',()=>true);assert.equal(A.experience.snapshot().positions.length,0);
 const snapshot=await f.publish(result);assert.equal(snapshot.items[0].UserData.PlaybackPositionTicks,230000000);assert.equal(snapshot.items[0].UserData.LastPlayedDate,stamp);
});
for(const reason of ['cancel','account','budget'])test('publisher '+reason+' while waiting for transfer cannot replace either account',async()=>{
 const f=setup();movies(f);const result=await f.scan(),gate=h.deferred(),entered=h.deferred();
 const holder=f.local.transfer(async()=>{entered.resolve();await gate.promise;});await entered.promise;const publishing=f.publish(result);
 if(reason==='cancel')f.store.cancel(RUN,201);else if(reason==='account')h.activate('b');else f.context.exhausted=()=>true;
 gate.resolve();await holder;await assert.rejects(publishing,reason==='budget'?e=>e instanceof CatalogScanDeferred:/sync_cancelled/);f.kept();assert.notEqual(f.store.snapshot().phase,'complete');
});
test('corrupted auxiliary tracking never discards the independent user-edit outbox',async()=>{
 const f=setup();movies(f);const result=await f.scan();A.experience.update(s=>{s.pending.push({id:'film',field:'favorite',value:true,revision:300,item:f.movie});s.catalogTracking={requestId:RUN,edits:'broken'};});
 assert.equal(f.local.experience().pending.length,1);assert.equal(f.local.recovered,false);await assert.rejects(f.publish(result),/catalog_sync_state_invalid/);assert.equal(f.local.experience().pending.length,1);f.kept();
});
test('an expired tracker cleanup cannot clear a newer catalog generation',()=>{
 const f=setup();A.experience.beginCatalog(NEXT);const before=fs.readFileSync(path.join(f.local.directory,'experience.json'));A.experience.endCatalog(RUN);
 assert.deepEqual(fs.readFileSync(path.join(f.local.directory,'experience.json')),before);assert.equal(A.experience.snapshot().catalogTracking.requestId,NEXT);
});
test('run leases distinguish only numeric would-block and release their owned descriptor',()=>{
 const f=setup(),lease=f.store.tryRun();assert.ok(lease);assert.equal(f.store.tryRun(),undefined);lease.release();lease.release();const next=f.store.tryRun();assert.ok(next);next.release();
 for(const code of ['13900010','13900034',201,13900005,13900043]){const open=io.openSync;io.openSync=(...args)=>{const file=open(...args);if(String(args[0]).endsWith('catalog-sync-run.lock'))file.tryLock=()=>{throw Object.assign(Error('owned SDK lock fault'),{code});};return file;};try{assert.throws(()=>f.store.tryRun(),/catalog_sync_storage_failed/);}finally{io.openSync=open;}}
});
for(const code of [13900010,13900034])test('run-lease open '+code+' cannot masquerade as lock contention',()=>{
 const f=setup(),open=io.openSync;io.openSync=(...args)=>{if(String(args[0]).endsWith('catalog-sync-run.lock'))throw Object.assign(Error('owned run-lock open fault'),{code});return open(...args);};
 try{assert.throws(()=>f.store.tryRun(),/catalog_sync_storage_failed/);f.kept();}finally{io.openSync=open;}
 const lease=f.store.tryRun();assert.ok(lease);lease.release();
});
test('closing a busy run descriptor must succeed before returning a busy outcome',()=>{
 const f=setup(),open=io.openSync,close=io.closeSync;let target;
 io.openSync=(...args)=>{const file=open(...args);if(String(args[0]).endsWith('catalog-sync-run.lock')){target=file;file.tryLock=()=>{throw Object.assign(Error('owned native busy'),{code:13900010});};}return file;};
 io.closeSync=file=>{const result=close(file);if(file===target)throw Object.assign(Error('owned run-lock close fault'),{code:13900010});return result;};
 try{assert.throws(()=>f.store.tryRun(),/catalog_sync_storage_failed/);f.kept();}finally{io.openSync=open;io.closeSync=close;}
 const lease=f.store.tryRun();assert.ok(lease);lease.release();
});
test('second-page header failure retains the preceding identity index until adoption succeeds',async()=>{
 const f=setup();let count=0;f.context.exhausted=()=>count>=1;
 f.provider(url=>{if(url.pathname.endsWith('Views'))return f.response(f.page([f.library()]));++count;return f.response(f.page([h.film(url.searchParams.get('startIndex')==='0'?'first':'second')],3));});
 await f.scan();const before=fs.readFileSync(path.join(f.local.directory,'catalog-sync.json')),rename=io.renameSync;f.context.exhausted=()=>count>=2;
 io.renameSync=(from,to)=>{if(to===path.join(f.local.directory,'catalog-sync.json'))throw Error('owned second-header fault');return rename(from,to);};
 try{await assert.rejects(f.scan(),/catalog_sync_storage_failed/);}finally{io.renameSync=rename;}
 assert.deepEqual(fs.readFileSync(path.join(f.local.directory,'catalog-sync.json')),before);assert.deepEqual(plain(f.store.readIndex(f.store.snapshot()).ids),['first']);
 // Give the next slice a fresh budget; yield immediately after adopting the orphan.
 f.context.exhausted=()=>f.store.snapshot().pageCount>=2;
 const network=f.requests.length;await f.scan();assert.equal(f.requests.length,network);assert.deepEqual(plain(f.store.readIndex(f.store.snapshot()).ids),['first','second']);f.kept();
});
test('intents pending before activation survive acknowledgement during the scan',async()=>{
 const f=setup();A.experience.endCatalog(RUN);A.experience.update(s=>{s.pending.push({id:'film',field:'favorite',value:true,revision:300,item:f.movie});});A.experience.beginCatalog(RUN);
 movies(f);const result=await f.scan();A.experience.acknowledge('film',()=>true,'favorite');A.experience.beginCatalog(RUN);
 assert.equal(A.experience.snapshot().pending.length,0);assert.equal(A.experience.snapshot().catalogTracking.edits[0].value,true);
 const snapshot=await f.publish(result);assert.equal(snapshot.items[0].UserData.IsFavorite,true);
});
test('declined experience writes and failed journal persistence cannot create a confirmed edit',()=>{
 const f=setup();const before=fs.readFileSync(path.join(f.local.directory,'experience.json'));
 A.experience.update(s=>{s.pending.push({id:'film',field:'favorite',value:true,revision:300});},()=>false);assert.deepEqual(fs.readFileSync(path.join(f.local.directory,'experience.json')),before);
 const rename=io.renameSync;io.renameSync=(from,to)=>{if(to===path.join(f.local.directory,'experience.json'))throw Error('owned experience fault');return rename(from,to);};
 try{assert.throws(()=>A.experience.update(s=>{s.pending.push({id:'film',field:'favorite',value:true,revision:300});}),/owned experience fault/);}finally{io.renameSync=rename;}
 assert.deepEqual(fs.readFileSync(path.join(f.local.directory,'experience.json')),before);assert.equal(A.experience.snapshot().catalogTracking.edits.length,0);f.kept();
});
test('independent process resumes scanning and publishes only after the killed process checkpoint',async()=>{
 const f=setup(),worker=path.join(__dirname,'catalog-resume-process-worker.cjs');
 const child=spawn(process.execPath,[worker,'warm',h.directory],{stdio:['ignore','pipe','pipe']});let errors='',deadline;child.stderr.on('data',data=>{errors+=data;});
 try{
  const ready=await new Promise((resolve,reject)=>{let data='';deadline=setTimeout(()=>reject(Error('Resume worker boundary timeout: '+errors)),30000);child.once('error',reject);child.once('exit',(code,signal)=>reject(Error('Resume worker ended: '+code+'/'+signal+' '+errors)));child.stdout.on('data',value=>{data+=value;const line=data.split('\n').find(s=>s.startsWith('READY '));if(line){clearTimeout(deadline);resolve(JSON.parse(line.slice(6)));}});});
  assert.equal(ready.pid,child.pid);assert.equal(ready.pageCount,1);f.kept();const exit=once(child,'exit');child.kill('SIGKILL');assert.deepEqual(await exit,[null,'SIGKILL']);
  const cold=spawnSync(process.execPath,[worker,'cold',h.directory],{encoding:'utf8',timeout:30000,maxBuffer:1024*1024});assert.equal(cold.status,0,cold.stderr);
  const line=cold.stdout.split('\n').find(s=>s.startsWith('COLD '));assert.ok(line);const result=JSON.parse(line.slice(5));assert.notEqual(result.pid,ready.pid);assert.equal(result.phase,'complete');assert.deepEqual(result.ids,['first','second']);
  assert.deepEqual(result.requests.map(r=>r.startIndex),['1']);assert.deepEqual(ids(f.local.snapshot().items),['first','second']);assert.equal(f.store.snapshot().phase,'complete');
 }finally{clearTimeout(deadline);if(child.exitCode===null&&child.signalCode===null){child.kill('SIGKILL');await once(child,'exit');}}
});
test('final materialization makes durable progress across fresh bounded windows',async()=>{
 const f=setup(),items=Array.from({length:600},(_,i)=>h.film('materialize-'+i));
 f.provider(url=>f.response(url.pathname.endsWith('Views')?f.page([f.library()]):f.page(items.slice(Number(url.searchParams.get('startIndex')),Number(url.searchParams.get('startIndex'))+200),600)));
 f.context.exhausted=()=>f.store.snapshot().pageCount===3;
 assert.equal((await f.scan()).snapshot,undefined);assert.equal(f.store.snapshot().pageCount,3);f.kept();
 const requests=f.requests.length,read=io.readTextSync;let pageReads=0,result;
 io.readTextSync=(file,...args)=>{const value=read(file,...args);if(typeof file==='string'&&/page-\d+\.json$/.test(file))++pageReads;return value;};
 try{
  // Each fresh execution can validate two durable pages. Recreate the store;
  // carrying a process-local accumulator cannot satisfy cold recovery.
  for(let slice=0;slice<4&&!result?.snapshot;slice++){
   pageReads=0;f.context.exhausted=()=>pageReads>=2;
   result=await Scanner.scan(f.client,new Store(h.context,f.client.session),RUN,f.context);f.kept();
  }
 }finally{io.readTextSync=read;}
 assert.ok(result?.snapshot,'confirmed page replay must advance across bounded windows instead of restarting at page0');
 assert.equal(f.requests.length,requests);assert.deepEqual(ids(result.snapshot.items),ids(items));
 f.context.exhausted=()=>false;await f.publish(result);assert.equal(f.store.snapshot().phase,'complete');
});
(async()=>{for(const[name,run]of tests){await run();console.log('PASS '+name);}console.log(`${tests.length} catalog resume regressions passed. HTTP/SDK lock fixtures and host files do not prove native OS scheduling.`);})().catch(error=>{console.error(error);process.exitCode=1;});
