// Fixed Android225: supported kinds, UUID/DTO validation,100-item pages and parent requirements.
// Actual AppService/generated REST/LocalStore stay real; HTTP/platform are explicit fixtures.
const fs=require('node:fs'),path=require('node:path');
const f=require('./catalog-contract-fixture.cjs').make('catalog-ingestion-validation');
const {assert,h,A,catalogClient:client,catalogProvider:provider,response,observed}=f;
const {uuid,movie,page,library:wireLibrary}=require('./catalog-wire-fixture.cjs');
const {LibrarySnapshot}=h.load('model/Models.ts'),{LocalStore}=h.load('service/LocalStore.ets'),{CatalogSyncStore}=h.load('service/CatalogSyncStore.ets');
const tests=[],test=(name,action)=>tests.push({name,action}),ids=items=>Array.from(items,item=>item.Id);
const item=(type,extra={})=>movie('candidate',{Type:type,...extra}),library=type=>({...wireLibrary(),CollectionType:type});
const series=movie('series',{Type:'Series'}),season=movie('season',{Type:'Season',SeriesId:uuid('series')}),episode=label=>movie(label,{Type:'Episode',SeriesId:uuid('series'),SeasonId:uuid('season')});
function seed(c,type){
 A.experience.update(next=>{next.syncAttempts=0;next.syncNextAt=0;next.syncBlocked=false;});
 const old=Object.assign(new LibrarySnapshot(),{syncedAt:1,items:[movie('healthy')],libraries:[library(type)],memberships:[{libraryId:uuid('library'),itemIds:[uuid('healthy')]}]});A.local.saveSnapshot(old);A.snapshot=old;
 const target=path.join(A.local.directory,'library.json'),media=path.join(A.local.directory,'owned-video.bin');fs.writeFileSync(media,Buffer.from([0,17,128,255]));return {old,target,before:fs.readFileSync(target),media,intent:JSON.stringify(A.experience.snapshot()),c};
}
function retained(saved){
 assert.strictEqual(A.snapshot,saved.old);assert.deepEqual(fs.readFileSync(saved.target),saved.before);assert.deepEqual(ids(new LocalStore(h.context,saved.c.session).snapshot().items),[uuid('healthy')]);assert.deepEqual(fs.readFileSync(saved.media),Buffer.from([0,17,128,255]));
 const experience=A.experience.snapshot(),tracking=experience.catalogTracking;delete experience.catalogTracking;assert.equal(JSON.stringify(experience),saved.intent);assert.equal(tracking.requestId,new CatalogSyncStore(h.context,saved.c.session).snapshot().requestId);assert.equal(A.syncing,false);
}
const invalid=[
 {name:'movie library BoxSet',type:'movies',items:[item('BoxSet')]},
 {name:'movie library Series',type:'movies',items:[item('Series')]},
 {name:'movie library Season',type:'movies',items:[item('Season',{SeriesId:uuid('series')})]},
 {name:'movie library Episode',type:'movies',items:[episode('candidate')]},
 {name:'television library Movie',type:'tvshows',kind:'Series',items:[item('Movie')]},
 {name:'unknown item kind in supported library',type:'movies',items:[item('Audio')]},
 {name:'case sensitive item kind',type:'movies',error:'api_response_invalid',items:[item('movie')]},
 {name:'season absent series',type:'tvshows',items:[item('Season')]},
 {name:'season null series',type:'tvshows',items:[item('Season',{SeriesId:null})]},
 {name:'season empty series',type:'tvshows',error:'api_response_invalid',items:[item('Season',{SeriesId:''})]},
 {name:'season malformed series',type:'tvshows',error:'api_response_invalid',items:[item('Season',{SeriesId:'../series'})]},
 {name:'episode absent series',type:'tvshows',items:[item('Episode',{SeasonId:uuid('season')})]},
 {name:'episode absent season',type:'tvshows',items:[item('Episode',{SeriesId:uuid('series')})]},
 {name:'episode null series',type:'tvshows',items:[item('Episode',{SeriesId:null,SeasonId:uuid('season')})]},
 {name:'episode null season',type:'tvshows',items:[item('Episode',{SeriesId:uuid('series'),SeasonId:null})]},
 {name:'episode empty series',type:'tvshows',error:'api_response_invalid',items:[item('Episode',{SeriesId:'',SeasonId:uuid('season')})]},
 {name:'episode empty season',type:'tvshows',error:'api_response_invalid',items:[item('Episode',{SeriesId:uuid('series'),SeasonId:''})]},
 {name:'episode malformed season',type:'tvshows',error:'api_response_invalid',items:[item('Episode',{SeriesId:uuid('series'),SeasonId:'../season'})]},
 {name:'episode missing both parents',type:'tvshows',items:[item('Episode')]},
 {name:'oversized page101',type:'movies',items:Array.from({length:101},(_,i)=>movie('film-'+i))},
 {name:'oversized legacy201 page',type:'movies',items:Array.from({length:201},(_,i)=>movie('film-'+i))},
 {name:'second page orphan',type:'tvshows',kind:'Episode',first:Array.from({length:100},(_,i)=>episode('valid-'+i)),items:[item('Episode',{SeriesId:uuid('series')})]},
 {name:'second library wrong type',type:'movies',firstLibrary:true,items:[item('Series')]}
];
for(const version of ['10.8.13','10.10.0']){
 for(const s of invalid)test(version+' rejects '+s.name+' without replacing healthy catalog',async check=>{
  const c=await client(version),saved=seed(c,s.type),progress=[],kind=s.kind||(s.type==='tvshows'?s.items[0].Type:'Movie'),beforeKinds=s.type==='tvshows'?['Series','Season','Episode'].indexOf(kind):0;
  provider(url=>{
   if(url.pathname.endsWith('Views'))return response(page(s.firstLibrary?[wireLibrary('movies','first-library'),library(s.type)]:[library(s.type)]));
   if(url.searchParams.get('parentId')===uuid('first-library'))return response(page([movie('first-library-film')]));
   if(url.searchParams.get('includeItemTypes')!==kind)return response(page([]));
   const start=Number(url.searchParams.get('startIndex'));return response(page(s.first&&start===0?s.first:s.items,s.items.length+(s.first?.length||0),start));
  },version);
  const result=await observed(A.sync(message=>progress.push(message)));
  check(()=>{
   assert.equal(result.error?.message,s.error||'sync_incomplete');retained(saved);assert.equal(progress.some(m=>m.startsWith('sync_complete:')),false);
   const queries=f.requests().filter(r=>r.url.searchParams.has('limit')),expected=beforeKinds+(s.first?2:1)+(s.firstLibrary?1:0);assert.equal(queries.length,expected);for(const {url}of queries)assert.equal(url.searchParams.get('limit'),'100');
   const store=new CatalogSyncStore(h.context,c.session),state=store.snapshot();assert.equal(state.phase,'failed');assert.equal(state.issue,'data');assert.equal(state.pageCount,expected-1);
   if(s.firstLibrary)assert.deepEqual(ids(store.readPage(state,0).items),[uuid('first-library-film')]);
   else if(s.first)assert.deepEqual(ids(store.readPage(state,beforeKinds).items),ids(s.first));
   else for(let n=0;n<beforeKinds;n++)assert.deepEqual(store.readPage(state,n).items,[]);
  });
 });
 const valid=[
  {name:'movie library',type:'movies',items:[item('Movie')]},
  {name:'exact200 catalog in100 pages',type:'movies',items:Array.from({length:200},(_,i)=>movie('film-'+i))},
  {name:'children supplied before parents',type:'tvshows',items:[episode('candidate'),season,series]},
  {name:'parents on later typed pages',type:'tvshows',items:[episode('candidate'),...Array.from({length:101},(_,i)=>movie('season-'+i,{Type:'Season',SeriesId:uuid('series')})),series]},
  {name:'ignored absent library type mixed kinds',items:[item('Movie'),series,season,episode('episode')]},
  {name:'ignored empty library type',type:'',items:[item('Movie')]},
  {name:'short final page',type:'movies',items:Array.from({length:101},(_,i)=>movie('short-'+i))},
  {name:'empty completed library',type:'movies',items:[]}
 ];
 for(const s of valid)test(version+' preserves '+s.name,async check=>{
  const c=await client(version);seed(c,s.type);const kinds=s.type==='movies'?['Movie']:s.type==='tvshows'?['Series','Season','Episode']:[],expected=kinds.flatMap(kind=>s.items.filter(i=>i.Type===kind));
  provider(url=>{if(url.pathname.endsWith('Views'))return response(page([library(s.type)]));const values=s.items.filter(i=>i.Type===url.searchParams.get('includeItemTypes')),start=Number(url.searchParams.get('startIndex'));return response(page(values.slice(start,start+100),values.length,start));},version);
  const result=await observed(A.sync(()=>{}));check(()=>{
   assert.ifError(result.error);assert.deepEqual(ids(A.snapshot.items),ids(expected));assert.deepEqual(A.snapshot.memberships,kinds.length?[{libraryId:uuid('library'),itemIds:ids(expected)}]:[]);assert.deepEqual(ids(new LocalStore(h.context,c.session).snapshot().items),ids(expected));
   const queries=f.requests().filter(r=>r.url.searchParams.has('limit')),wanted=kinds.flatMap(kind=>Array.from({length:Math.max(1,Math.ceil(s.items.filter(i=>i.Type===kind).length/100))},(_,i)=>({kind,start:String(i*100)})));
   assert.deepEqual(queries.map(r=>({kind:r.url.searchParams.get('includeItemTypes'),start:r.url.searchParams.get('startIndex')})),wanted);
   for(const {url}of queries){assert.equal(url.searchParams.get('limit'),'100');assert.equal(url.searchParams.get('sortBy'),'SortName');assert.equal(url.searchParams.get('sortOrder'),'Ascending');assert.deepEqual(url.searchParams.getAll('fields'),['People','Genres','Overview','DateCreated']);}assert.equal(A.syncing,false);
  });
 });
}
for(const status of [401,403,500,503])test('HTTP '+status+' retains healthy catalog and original failure',async check=>{
 const c=await client(),saved=seed(c,'movies');provider(url=>url.pathname.endsWith('Views')?response(page([library('movies')])):response({Message:'fixture response'},status));const result=await observed(A.sync(()=>{}));check(()=>{assert.ok(result.error);assert.notEqual(result.error.message,'sync_incomplete');retained(saved);});
});
test('cancel delayed catalog scan before validation publication',async check=>{
 const c=await client(),saved=seed(c,'movies'),gate=h.deferred();provider(url=>url.pathname.endsWith('Views')?response(page([library('movies')])):gate.promise);const pending=observed(A.sync(()=>{}));await f.settle();A.cancelSync();gate.resolve(response(page([item('Movie')])));const result=await pending;
 check(()=>{assert.equal(result.error?.message,'sync_cancelled');retained(saved);const state=new CatalogSyncStore(h.context,c.session).snapshot();assert.equal(state.phase,'cancelled');assert.equal(state.pageCount,0);});
});
test('account switch during delayed catalog response cannot write either account',async check=>{
 const c=await client(),saved=seed(c,'movies'),gate=h.deferred(),oldDirectory=A.local.directory;provider(url=>url.pathname.endsWith('Views')?response(page([library('movies')])):gate.promise);const pending=observed(A.sync(()=>{}));await f.settle();h.activate('b');const next=A.snapshot,nextDirectory=A.local.directory;gate.resolve(response(page([item('Movie')])));const result=await pending;
 check(()=>{assert.equal(result.error?.message,'sync_cancelled');assert.strictEqual(A.snapshot,next);assert.deepEqual(fs.readFileSync(saved.target),saved.before);const oldState=new CatalogSyncStore(h.context,c.session).snapshot();assert.equal(oldState.pageCount,0);assert.equal(fs.existsSync(path.join(oldDirectory,'catalog-sync-'+oldState.requestId+'-typed-v2','page-0.json')),false);assert.equal(fs.existsSync(path.join(nextDirectory,'catalog-sync.json')),false);assert.equal(A.syncing,false);});
});
test('legacy flat snapshot remains readable without ingestion migration',async check=>{
 const c=await client(),saved=seed(c,'movies'),legacy={syncedAt:1,items:[item('Episode')],actors:[]};fs.writeFileSync(saved.target,JSON.stringify(legacy));const before=fs.readFileSync(saved.target),store=new LocalStore(h.context,c.session),cold=store.snapshot();
 check(()=>{assert.deepEqual(ids(cold.items),[uuid('candidate')]);assert.deepEqual(cold.libraries,[]);assert.deepEqual(cold.memberships,[]);assert.deepEqual(fs.readFileSync(saved.target),before);assert.equal(store.recovered,false);});
});
if(require.main===module)f.run(tests).catch(error=>{console.error(error);process.exitCode=1;});module.exports=tests;
