const f=require('./catalog-contract-fixture.cjs').make('sync-catalog');
const {assert,h,A,catalogClient:client,catalogProvider:provider,response,observed}=f;
const {uuid,movie,page,library}=require('./catalog-wire-fixture.cjs');
const {JellyfinClient}=h.load('service/JellyfinClient.ets'),{CatalogSyncStore}=h.load('service/CatalogSyncStore.ets');
const tests=[],test=(name,action)=>tests.push({name,action}),ids=values=>values.map(v=>v.Id);
const lib=(type,label='library')=>({...library(),Id:uuid(label),CollectionType:type});
for(const count of [0,99,100,101,199,200,201])test('sync catalog actual '+count,async check=>{
 const c=await client(),values=Array.from({length:count},(_,i)=>movie(i)),progress=[];
 f.fileTargets((n,phase)=>/^page-\d+\.json(?:\.tmp)?$/.test(n)||phase==='file-lock');
 provider(url=>{if(url.pathname.endsWith('Views'))return response(page([lib('movies')]));const start=Number(url.searchParams.get('startIndex'));return response(page(values.slice(start,start+100),count,start));});
 const result=await observed(A.sync(message=>progress.push({message,files:f.trace().calls['file-rename']||0})));
 check(()=>{
  const pages=Math.max(1,Math.ceil(count/100));assert.ifError(result.error);assert.deepEqual(ids(A.snapshot.items),ids(values));assert.deepEqual(A.snapshot.memberships,[{libraryId:uuid('library'),itemIds:ids(values)}]);
  const queries=f.requests().filter(r=>r.url.searchParams.has('limit'));assert.deepEqual(queries.map(r=>r.url.searchParams.get('limit')),Array(pages).fill('100'));assert.deepEqual(queries.map(r=>r.url.searchParams.get('startIndex')),Array.from({length:pages},(_,i)=>String(i*100)));
  for(const {url}of queries){assert.deepEqual(url.searchParams.getAll('includeItemTypes'),['Movie']);assert.deepEqual(url.searchParams.getAll('fields'),['People','Genres','Overview','DateCreated']);assert.equal(url.searchParams.get('sortBy'),'SortName');assert.equal(url.searchParams.get('sortOrder'),'Ascending');assert.equal(url.searchParams.get('parentId'),uuid('library'));}
  assert.deepEqual(progress.map(p=>p.files),count?Array.from({length:pages+1},(_,i)=>i):[1]);assert.equal(progress.at(-1).message,'sync_complete:'+count+',0');assert.equal(A.syncing,false);assert.deepEqual(ids(A.local.snapshot().items),ids(values));const state=new CatalogSyncStore(h.context,c.session).snapshot();assert.equal(state.version,2);assert.equal(state.phase,'complete');assert.equal(state.pageCount,pages);
 });
});
for(const [type,allowed]of [[undefined,false],['',false],['movies',true],['tvshows',true],['boxsets',false],['music',false]])test('sync catalog library '+String(type),async check=>{
 await client();provider(url=>response(url.pathname.endsWith('Views')?page([lib(type)]):page([])));const result=await observed(A.sync(()=>{}));
 check(()=>{assert.ifError(result.error);assert.equal(f.requests().length,allowed?(type==='tvshows'?6:4):3);assert.deepEqual(ids(A.snapshot.libraries),allowed?[uuid('library')]:[]);});
});
test('sync catalog unique scopes and exact offsets',async check=>{
 await client();const values=Array.from({length:101},(_,i)=>movie('unique-'+i));provider(url=>{if(url.pathname.endsWith('Views'))return response(page([lib('movies'),lib('tvshows')]));const start=Number(url.searchParams.get('startIndex'));return response(page(values.slice(start,start+100),101,start));});
 const progress=[],result=await observed(A.sync(p=>progress.push(p)));
 check(()=>{assert.ifError(result.error);assert.deepEqual(ids(A.snapshot.items),ids(values));assert.equal(A.snapshot.libraries.length,1);assert.deepEqual(f.requests().filter(r=>r.phase==='request'&&r.url.searchParams.has('startIndex')).map(r=>r.url.searchParams.get('startIndex')),['0','100']);assert.equal(progress.length,3);});
});
const first=Array.from({length:100},(_,i)=>movie('first-'+i));
const bad=[['gap',[page([],1)]],['overflow',[page(first,99)]],['overflow-short',[page([movie('a')],0)]],['duplicate',[page([movie('a'),movie('a')],2)]],['cross-duplicate',[page(first,101),page([first[0]],101,100)]],['total-drift',[page(first,200),page(Array.from({length:100},(_,i)=>movie('later-'+i)),201,100)]],['nonfinal-short',[page([movie('a')],2)]],['invalid-item',[page([null],1)]],['invalid-total',[page([],NaN)]],['missing-total',[{Items:[]}]]];
for(const [name,pages]of bad)test('sync catalog independent '+name,async check=>{
 await client();let calls=0,progress=0;provider(url=>response(page([lib('movies')])));
 // Explicit domain responses isolate business pagination checks; positive cases use
 // actual generated HTTP and DTO decoding. These framed inputs are digest fixtures,
 // not a claim that domain JSON can reconstruct an original SDK fingerprint.
 const original=JellyfinClient.prototype.catalogPage;
 JellyfinClient.prototype.catalogPage=async()=>f.trace().call('domain',()=>{const value=pages[calls++]||page([],-1);return {...value,fingerprintInputs:(value.Items||[]).map(()=> 'jellyfin-sdk1.4.6-typed-v1\n{}')};});
 let result;try{result=await observed(A.sync(()=>{++progress;}));}finally{JellyfinClient.prototype.catalogPage=original;}
 check(()=>{assert.equal(result.error?.message,'sync_incomplete');assert.ok(calls<=pages.length);assert.equal(progress,pages.length-1);});
});
test('sync catalog callback rejection precedes checkpoint',async check=>{
 const c=await client();f.fileTargets((n,phase)=>/^page-\d+\.json(?:\.tmp)?$/.test(n)||phase==='file-lock');provider(url=>response(page(url.pathname.endsWith('Views')?[lib('movies')]:[movie('a')])));const error=Error('user progress failure'),old=A.snapshot,result=await observed(A.sync(()=>{throw error;}));
 check(()=>{assert.strictEqual(result.error,error);assert.strictEqual(A.snapshot,old);assert.equal(f.trace().calls['file-open']||0,0);assert.equal(A.syncing,false);assert.equal(new CatalogSyncStore(h.context,c.session).snapshot().phase,'queued');});
});
test('sync catalog switched account cancels before checkpoint',async check=>{
 await client();const gate=h.deferred();f.fileTargets((n,phase)=>/^page-\d+\.json(?:\.tmp)?$/.test(n)||phase==='file-lock');provider(url=>url.pathname.endsWith('Views')?response(page([lib('movies')])):gate.promise);const pending=observed(A.sync(()=>{}));await f.settle();h.activate('b');const next=A.snapshot;gate.resolve(response(page([movie('old')])));const result=await pending;
 check(()=>{assert.equal(result.error?.message,'sync_cancelled');assert.strictEqual(A.snapshot,next);assert.equal(f.trace().calls['file-open']||0,0);assert.equal(A.syncing,false);});
});
if(require.main===module)f.run(tests).catch(error=>{console.error(error);process.exitCode=1;});module.exports=tests;
