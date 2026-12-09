// Fixed Android LibrarySynchronizer rejects unexpected kinds, missing parents and oversized pages.
// Run the actual service + REST adapter + LocalStore with explicit HTTP/platform fixtures.
const fs = require('node:fs'), path = require('node:path');
const f = require('./catalog-contract-fixture.cjs').make('catalog-ingestion-validation');
const {assert,h,A,catalogClient:client,catalogProvider:provider,response,page,observed,movie} = f;
const {LibrarySnapshot} = h.load('model/Models.ts');
const {LocalStore} = h.load('service/LocalStore.ets');
const {CatalogSyncStore}=h.load('service/CatalogSyncStore.ets');
const tests = [], test = (name,action) => tests.push({name,action});
const ids = items => Array.from(items,item=>item.Id);
const item = (type,extra={}) => movie('candidate',{Type:type,...extra});
const library = type => ({...h.library('library'),...(type===undefined?{}:{CollectionType:type})});
function seed(c,type) {
  // A completed empty outbox flush normalizes these existing retry fields before scanning.
  A.experience.update(next=>{next.syncAttempts=0;next.syncNextAt=0;next.syncBlocked=false;});
  const old = Object.assign(new LibrarySnapshot(),{syncedAt:1,items:[movie('healthy')],
    libraries:[library(type)],memberships:[{libraryId:'library',itemIds:['healthy']}]});
  A.local.saveSnapshot(old); A.snapshot=old;
  const target = path.join(A.local.directory,'library.json');
  const media = path.join(A.local.directory,'owned-video.bin');
  fs.writeFileSync(media,Buffer.from([0,17,128,255]));
  const before = fs.readFileSync(target), intent = JSON.stringify(A.experience.snapshot());
  return {old,target,before,media,intent,c};
}
function retained(saved) {
  assert.strictEqual(A.snapshot,saved.old);
  assert.deepEqual(fs.readFileSync(saved.target),saved.before);
  assert.deepEqual(ids(new LocalStore(h.context,saved.c.session).snapshot().items),['healthy']);
  assert.deepEqual(fs.readFileSync(saved.media),Buffer.from([0,17,128,255]));
  const experience=A.experience.snapshot(),tracking=experience.catalogTracking;delete experience.catalogTracking;
  assert.equal(JSON.stringify(experience),saved.intent);
  // Only the task-scoped auxiliary journal is new; independent user intents are unchanged.
  assert.equal(tracking.requestId,new CatalogSyncStore(h.context,saved.c.session).snapshot().requestId);
  assert.equal(A.syncing,false);
}
const invalid = [
  {name:'movie library BoxSet',type:'movies',items:[item('BoxSet')]},
  {name:'movie library Series',type:'movies',items:[item('Series')]},
  {name:'movie library Season',type:'movies',items:[item('Season',{SeriesId:'series'})]},
  {name:'movie library Episode',type:'movies',items:[item('Episode',{SeriesId:'series',SeasonId:'season'})]},
  {name:'television library Movie',type:'tvshows',items:[item('Movie')]},
  {name:'unknown item kind in legacy library',items:[item('Audio')]},
  {name:'case sensitive item kind',type:'movies',items:[item('movie')]},
  {name:'season absent series',type:'tvshows',items:[item('Season')]},
  {name:'season null series',type:'tvshows',items:[item('Season',{SeriesId:null})]},
  {name:'season empty series',type:'tvshows',items:[item('Season',{SeriesId:''})]},
  {name:'season malformed series',type:'tvshows',items:[item('Season',{SeriesId:'../series'})]},
  {name:'episode absent series',type:'tvshows',items:[item('Episode',{SeasonId:'season'})]},
  {name:'episode absent season',type:'tvshows',items:[item('Episode',{SeriesId:'series'})]},
  {name:'episode null series',type:'tvshows',items:[item('Episode',{SeriesId:null,SeasonId:'season'})]},
  {name:'episode null season',type:'tvshows',items:[item('Episode',{SeriesId:'series',SeasonId:null})]},
  {name:'episode empty series',type:'tvshows',items:[item('Episode',{SeriesId:'',SeasonId:'season'})]},
  {name:'episode empty season',type:'tvshows',items:[item('Episode',{SeriesId:'series',SeasonId:''})]},
  {name:'episode malformed season',type:'tvshows',items:[item('Episode',{SeriesId:'series',SeasonId:'../season'})]},
  {name:'legacy library still requires episode parents',items:[item('Episode')]},
  {name:'oversized page',type:'movies',items:Array.from({length:201},(_,i)=>movie('film-'+i))},
  {name:'second page orphan',type:'tvshows',first:[movie('series',{Type:'Series'})],items:[item('Episode',{SeriesId:'series'})]},
  {name:'second library wrong type',type:'movies',firstLibrary:true,items:[item('Series')]}
];
for(const version of ['10.8.13','10.10.0']) {
  for(const s of invalid) test(version+' rejects '+s.name+' without replacing healthy catalog',async check=>{
    const c=await client(version),saved=seed(c,s.type),progress=[];
    provider(url=>{
      if(url.pathname.endsWith('Views')) return response(page(s.firstLibrary?[{...h.library('first-library'),CollectionType:'movies'},library(s.type)]:[library(s.type)]));
      if(url.searchParams.get('parentId')==='first-library') return response(page([movie('first-library-film')]));
      const start=Number(url.searchParams.get('startIndex'));
      return response(page(s.first&&start===0?s.first:s.items,s.items.length+(s.first?.length||0)));
    },version);
    const result=await observed(A.sync(message=>progress.push(message)));
    check(()=>{
      assert.equal(result.error?.message,'sync_incomplete'); retained(saved);
      assert.equal(progress.some(message=>message.startsWith('sync_complete:')),false);
      const queries=f.requests().filter(r=>r.url.searchParams.has('limit'));
      assert.equal(queries.length,s.first||s.firstLibrary?2:1);
      for(const {url} of queries) assert.equal(url.searchParams.get('limit'),'200');
      const store=new CatalogSyncStore(h.context,c.session),state=store.snapshot();
      assert.equal(state.phase,'failed');assert.equal(state.issue,'data');
      if(!s.first&&!s.firstLibrary) assert.equal(state.pageCount,0);
      else {assert.equal(state.pageCount,1);assert.deepEqual(ids(store.readPage(state,0).items),[s.first?'series':'first-library-film']);}
    });
  });
  const valid = [
    {name:'movie library',type:'movies',items:[item('Movie')]},
    {name:'exact 200 item page',type:'movies',items:Array.from({length:200},(_,i)=>movie('film-'+i))},
    {name:'children sorted before parents',type:'tvshows',items:[item('Episode',{SeriesId:'series',SeasonId:'season'}),movie('season',{Type:'Season',SeriesId:'series'}),movie('series',{Type:'Series'})]},
    {name:'parents on later page',type:'tvshows',first:[item('Episode',{SeriesId:'series',SeasonId:'season'})],items:[movie('season',{Type:'Season',SeriesId:'series'}),movie('series',{Type:'Series'})]},
    {name:'legacy absent library type mixed kinds',items:[item('Movie'),movie('series',{Type:'Series'}),movie('season',{Type:'Season',SeriesId:'series'}),movie('episode',{Type:'Episode',SeriesId:'series',SeasonId:'season'})]},
    {name:'legacy empty library type',type:'',items:[item('Movie')]},
    {name:'short complete pages',type:'movies',first:[movie('first')],items:[item('Movie')]},
    {name:'empty completed library',type:'movies',items:[]}
  ];
  for(const s of valid) test(version+' preserves '+s.name,async check=>{
    const c=await client(version); seed(c,s.type);
    provider(url=>url.pathname.endsWith('Views')?response(page([library(s.type)])):response(page(s.first&&Number(url.searchParams.get('startIndex'))===0?s.first:s.items,s.items.length+(s.first?.length||0))),version);
    const result=await observed(A.sync(()=>{})),expected=[...(s.first||[]),...s.items].map(v=>v.Id);
    check(()=>{
      assert.ifError(result.error);assert.deepEqual(ids(A.snapshot.items),expected);
      assert.deepEqual(A.snapshot.memberships,[{libraryId:'library',itemIds:expected}]);
      assert.deepEqual(ids(new LocalStore(h.context,c.session).snapshot().items),expected);
      const queries=f.requests().filter(r=>r.url.searchParams.has('limit'));
      assert.deepEqual(queries.map(r=>r.url.searchParams.get('startIndex')),s.first?['0',String(s.first.length)]:['0']);
      for(const {url} of queries){assert.equal(url.searchParams.get('limit'),'200');assert.equal(url.searchParams.get('sortBy'),'SortName');assert.equal(url.searchParams.get('sortOrder'),'Ascending');assert.deepEqual(url.searchParams.getAll('includeItemTypes'),['Movie','Series','Season','Episode']);}
      assert.equal(A.syncing,false);
    });
  });
}
for(const status of [401,403,500,503]) test('HTTP '+status+' retains healthy catalog and original failure',async check=>{
  const c=await client(),saved=seed(c,'movies');
  provider(url=>url.pathname.endsWith('Views')?response(page([library('movies')])):response({Message:'fixture response'},status));
  const result=await observed(A.sync(()=>{}));
  check(()=>{assert.ok(result.error);assert.notEqual(result.error.message,'sync_incomplete');retained(saved);});
});
test('cancel delayed catalog scan before validation publication',async check=>{
  const c=await client(),saved=seed(c,'movies'),gate=h.deferred();
  provider(url=>url.pathname.endsWith('Views')?response(page([library('movies')])):gate.promise);
  const pending=observed(A.sync(()=>{}));await f.settle();A.cancelSync();gate.resolve(response(page([item('Movie')])));
  const result=await pending;
  check(()=>{assert.equal(result.error?.message,'sync_cancelled');retained(saved);const state=new CatalogSyncStore(h.context,c.session).snapshot();assert.equal(state.phase,'cancelled');assert.equal(state.pageCount,0);});
});
test('account switch during delayed catalog response cannot write either account',async check=>{
  const c=await client(),saved=seed(c,'movies'),gate=h.deferred(),oldDirectory=A.local.directory;
  provider(url=>url.pathname.endsWith('Views')?response(page([library('movies')])):gate.promise);
  const pending=observed(A.sync(()=>{}));await f.settle();h.activate('b');const next=A.snapshot,nextDirectory=A.local.directory;
  gate.resolve(response(page([item('Movie')])));const result=await pending;
  check(()=>{assert.equal(result.error?.message,'sync_cancelled');assert.strictEqual(A.snapshot,next);assert.deepEqual(fs.readFileSync(saved.target),saved.before);const oldState=new CatalogSyncStore(h.context,c.session).snapshot();assert.equal(oldState.pageCount,0);assert.equal(fs.existsSync(path.join(oldDirectory,'catalog-sync-'+oldState.requestId,'page-0.json')),false);assert.equal(fs.existsSync(path.join(nextDirectory,'catalog-sync.json')),false);assert.equal(A.syncing,false);});
});
test('legacy flat snapshot remains readable without ingestion migration',async check=>{
  const c=await client(),saved=seed(c,'movies');
  const legacy={syncedAt:1,items:[item('Episode')],actors:[]};
  fs.writeFileSync(saved.target,JSON.stringify(legacy));const before=fs.readFileSync(saved.target);
  const store=new LocalStore(h.context,c.session),cold=store.snapshot();
  check(()=>{assert.deepEqual(ids(cold.items),['candidate']);assert.deepEqual(cold.libraries,[]);assert.deepEqual(cold.memberships,[]);assert.deepEqual(fs.readFileSync(saved.target),before);assert.equal(store.recovered,false);});
});
if(require.main===module) f.run(tests).catch(error=>{console.error(error);process.exitCode=1;});
module.exports=tests;
