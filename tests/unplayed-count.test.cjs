// Actual client,mapping,atomic stores and intent mirrors;device UI remains separate.
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const h=require('./feature-regression.test.cjs');
const {mediaItem}=h.load('api/DomainMapping.ets'),{validMediaItem}=h.load('utils/Cache.ts');
const {unplayedCount}=h.load('utils/MediaPresentation.ts'),{applyPending}=h.load('utils/Experience.ts');
const {LocalStore}=h.load('service/LocalStore.ets'),{ExperienceStore}=h.load('service/ExperienceStore.ets');
const {AppService}=h.load('service/AppService.ets');
const series={Id:'series',Name:'Fixture series',Type:'Series',UserData:{UnplayedItemCount:12,Played:false,IsFavorite:true,PlaybackPositionTicks:20}};
const season={Id:'season',Name:'Season one',Type:'Season',SeriesId:'series',UserData:{UnplayedItemCount:3}};
const episode={Id:'episode',Name:'Episode',Type:'Episode',SeriesId:'series',SeasonId:'season',UserData:{Played:false}};
const copy=v=>JSON.parse(JSON.stringify(v)),tests=[],test=(name,fn)=>tests.push([name,fn]);
const played=(item,value=true)=>({id:item.Id,field:'played',value,revision:100,item:copy(item)});
for(const version of ['10.8.13','10.10.0'])test(version+' generated client retains server aggregate',async()=>{
 const {JellyfinClient}=h.load('service/JellyfinClient.ets'),client=new JellyfinClient(h.activate().session,version);
 h.queue.push(h.response(series));const item=await client.detail(series.Id);assert.equal(item.UserData.UnplayedItemCount,12);assert.equal(unplayedCount(item),12);
});
for(const count of[-1,1.5,'3',true,{},[],NaN,Infinity,9007199254740992])test('malformed aggregate rejected at transport and storage: '+String(count),()=>{
 const item={...series,UserData:{UnplayedItemCount:count}};assert.equal(validMediaItem(item),false);assert.throws(()=>mediaItem(item),/api_response_invalid/);assert.equal(unplayedCount(item),0);
});
test('zero,null and missing aggregate keep old records readable and hide badge',()=>{
 for(const data of[{UnplayedItemCount:0},{UnplayedItemCount:null},{},undefined]){const item=mediaItem({...series,UserData:data});assert.ok(validMediaItem(item));assert.equal(unplayedCount(item),0);}
});
test('only Series and Season display a positive server count without changing metadata',()=>{
 for(const Type of['Series','Season','Movie','Episode','BoxSet','CollectionFolder']){const item={...series,Type},before=JSON.stringify(item);assert.equal(unplayedCount(item),['Series','Season'].includes(Type)?12:0);assert.equal(JSON.stringify(item),before);}
 assert.equal(unplayedCount({...series,UserData:{UnplayedItemCount:Number.MAX_SAFE_INTEGER}}),Number.MAX_SAFE_INTEGER);
});
test('real store reconstruction preserves server counts and legacy records without migration',()=>{
 const client=h.activate(),store=new LocalStore(h.context,client.session);store.saveSnapshot(h.snapshot([mediaItem(series),mediaItem(season),episode]));store.saveHome([{id:'cached',kind:'cached',name:'Saved',libraryId:'',items:[mediaItem(series)]}]);
 store.saveDownloads([{id:episode.Id,item:episode,path:path.join(store.directory,'episode.mp4'),state:'complete',progress:1}]);
 const restored=new LocalStore(h.context,client.session);assert.equal(restored.snapshot().items[0].UserData.UnplayedItemCount,12);assert.equal(restored.snapshot().items[1].UserData.UnplayedItemCount,3);assert.equal(restored.home()[0].items[0].UserData.UnplayedItemCount,12);assert.equal(restored.downloads()[0].item.UserData.UnplayedItemCount,undefined);assert.equal(restored.recovered,false);
});
test('server aggregates remain account isolated',()=>{
 const a=new LocalStore(h.context,h.activate('a').session);a.saveSnapshot(h.snapshot([series]));const b=new LocalStore(h.context,h.activate('b').session);assert.equal(b.snapshot().items.length,0);assert.equal(new LocalStore(h.context,h.activate('a').session).snapshot().items[0].UserData.UnplayedItemCount,12);
});
test('episode played intent invalidates known parents without inventing totals or mutating inputs',()=>{
 const other={...series,Id:'other'},items=copy([series,season,episode,other]),before=JSON.stringify(items);const result=applyPending(items,[played(episode)]);
 assert.equal(result[0].UserData.UnplayedItemCount,undefined);assert.equal(result[1].UserData.UnplayedItemCount,undefined);assert.equal(result[2].UserData.Played,true);assert.equal(result[3].UserData.UnplayedItemCount,12);assert.equal(result[0].UserData.IsFavorite,true);assert.equal(result[0].UserData.PlaybackPositionTicks,20);assert.equal(JSON.stringify(items),before);
});
test('season edit invalidates its parent but preserves sibling season counts',()=>{
 const sibling={...season,Id:'season-two'};const result=applyPending([series,season,sibling],[played(season,false)]);assert.equal(result[0].UserData.UnplayedItemCount,undefined);assert.equal(result[1].UserData.UnplayedItemCount,undefined);assert.equal(result[2].UserData.UnplayedItemCount,3);
});
test('whole-series edit invalidates its cached seasons and leaves other series untouched',()=>{
 const other={...season,Id:'other-season',SeriesId:'other'};const result=applyPending([series,season,other],[played(series)]);assert.equal(result[0].UserData.UnplayedItemCount,undefined);assert.equal(result[1].UserData.UnplayedItemCount,undefined);assert.equal(result[2].UserData.UnplayedItemCount,3);
});
test('legacy played edits resolve parents in one catalog pass even for missing items', () => {
  const size = 2000;
  let reads = 0;
  const rows = Array.from({ length: size }, (_, i) => ({
    ...episode, get Id() { reads++; return 'child-' + i; }
  }));
  const pending = Array.from({ length: 200 }, (_, i) => ({
    id: 'child-' + (size + 99 - i), field: 'played', value: true, revision: i
  }));
  const result = applyPending([series, season, ...rows], pending);
  assert.ok(reads <= 3 * size, 'unexpected media ID reads ' + reads);
  assert.equal(result[0].UserData.UnplayedItemCount, undefined);
  assert.equal(result[1].UserData.UnplayedItemCount, undefined);
  assert.equal(result.filter(item => item.UserData?.Played).length, 100);
  assert.ok(rows.every(row => !row.UserData.Played));
});
test('legacy lookups retain first UUID match and explicit parent information', () => {
  const a = 'AAAABBBB-CCCC-DDDD-EEEE-FFFFFFFFFFFF', b = 'aaaabbbbccccddddeeeeffffffffffff';
  const other = { ...series, Id: 'other' };
  const first = { ...episode, Id: a }, second = { ...episode, Id: b, SeriesId: 'other' };
  const input = [series, other, first, second];
  const legacy = { id: b, field: 'played', value: true, revision: 2 };
  const one = applyPending(input, [legacy]);
  assert.equal(one[0].UserData.UnplayedItemCount, undefined);
  assert.equal(one[1], other);
  assert.equal(one[2].UserData.Played, true); assert.equal(one[3].UserData.Played, true);
  const both = applyPending(input, [legacy, { ...played(second, false), revision: 1 }]);
  assert.equal(both[0].UserData.UnplayedItemCount, undefined);
  assert.equal(both[1].UserData.UnplayedItemCount, undefined);
  assert.equal(both[3].UserData.Played, true);
  const explicit = applyPending(input, [played(second)]);
  assert.equal(explicit[0], series);
  assert.equal(explicit[1].UserData.UnplayedItemCount, undefined);
});
test('empty intent lists copy only the list and preserve the original media objects', () => {
  let reads = 0;
  const source = [{ ...episode, get Id() { reads++; return episode.Id; } }];
  const result = applyPending(source, []);
  assert.notEqual(result, source); assert.equal(result[0], source[0]);
  assert.equal(reads, 0);
  result.pop(); assert.equal(source.length, 1);
});
test('legacy intent without an item resolves known ancestry from the current items',()=>{
 const edit=played(episode);delete edit.item;const result=applyPending([series,season,episode],[edit]);assert.equal(result[0].UserData.UnplayedItemCount,undefined);assert.equal(result[1].UserData.UnplayedItemCount,undefined);
});
test('favorite and position changes retain server aggregate and existing field ownership',()=>{
 const result=applyPending([series],[{id:'series',field:'favorite',value:false,revision:1,item:series}],[{id:'series',ticks:45,revision:2,item:series}])[0];assert.equal(result.UserData.UnplayedItemCount,12);assert.equal(result.UserData.IsFavorite,false);assert.equal(result.UserData.PlaybackPositionTicks,45);assert.equal(result.UserData.Played,false);
});
for(const acknowledge of[true,false])test('actual '+(acknowledge?'acknowledgement':'retention')+' persists count invalidation before intent removal',()=>{
 const client=h.activate(),local=new LocalStore(h.context,client.session),store=new ExperienceStore(local);local.saveSnapshot(h.snapshot([series,season,episode]));local.saveHome([{id:'cached',kind:'cached',name:'Saved',libraryId:'',items:[series,season]}]);
 local.saveDownloads([{id:'episode',item:episode,path:path.join(local.directory,'episode.mp4'),state:'complete',progress:1}]);store.update(next=>next.pending.push(played(episode)));
 if(acknowledge)store.acknowledge('episode',()=>true,'played');else store.retain('episode','played',100);
 const restored=new LocalStore(h.context,client.session);assert.equal(restored.snapshot().items[0].UserData.UnplayedItemCount,undefined);assert.equal(restored.snapshot().items[1].UserData.UnplayedItemCount,undefined);assert.equal(restored.home()[0].items[0].UserData.UnplayedItemCount,undefined);assert.equal(restored.downloads()[0].item.UserData.Played,true);assert.equal(restored.experience().pending.length,acknowledge?0:1);
});
test('fresh server aggregate restores display after a completed local edit',()=>{
 const invalid=applyPending([series],[played(series)])[0];assert.equal(unplayedCount(invalid),0);assert.equal(unplayedCount(mediaItem({...series,UserData:{UnplayedItemCount:8}})),8);
});
test('mirror write failure retains durable intent and retry completes count invalidation',()=>{
 const client=h.activate(),local=new LocalStore(h.context,client.session),store=new ExperienceStore(local);local.saveSnapshot(h.snapshot([series,season,episode]));local.saveHome([{id:'cached',kind:'cached',name:'Saved',libraryId:'',items:[series]}]);store.update(next=>next.pending.push(played(episode)));
 const save=local.saveHome;local.saveHome=()=>{throw Error('injected disk failure');};assert.throws(()=>store.acknowledge('episode',()=>true,'played'),/sync_cache_write_failed/);assert.equal(new LocalStore(h.context,client.session).experience().pending.length,1);
 local.saveHome=save;store.acknowledge('episode',()=>true,'played');const restored=new LocalStore(h.context,client.session);assert.equal(restored.experience().pending.length,0);assert.equal(restored.home()[0].items[0].UserData.UnplayedItemCount,undefined);
});
test('actual online edit invalidates parent mirrors without extra aggregate requests',async()=>{
 h.activate();AppService.local.saveSnapshot(h.snapshot([series,season,episode]));AppService.snapshot=AppService.local.snapshot();h.queue.push(h.response({Played:true}));assert.equal(await AppService.edit(episode,false,true,false),false);assert.equal(h.requests.length,1);assert.equal(AppService.local.snapshot().items[0].UserData.UnplayedItemCount,undefined);assert.equal(AppService.local.snapshot().items[1].UserData.UnplayedItemCount,undefined);assert.equal(AppService.experience.snapshot().pending.length,0);
});
test('all26 locales include one numeric accessibility parameter and preserve unique keys',()=>{
  const root=path.join(__dirname,'../entry/src/main/resources');let count=0;for(const locale of fs.readdirSync(root)){const p=path.join(root,locale,'element/string.json');if(!fs.existsSync(p))continue;const rows=JSON.parse(fs.readFileSync(p,'utf8')).string;assert.equal(rows.length,679);assert.equal(new Set(rows.map(x=>x.name)).size,679);assert.deepEqual(rows.find(x=>x.name==='unplayed_episode_count').value.match(/%[ds]/g),['%d']);count++;}assert.equal(count,26);
});
(async()=>{try{for(const[name,fn]of tests){h.reset();try{await fn();}catch(e){e.message=name+': '+e.message;throw e;}}console.log(tests.length+' unplayed count regressions passed. Real client/store;synthetic HTTP and platform boundaries.');}finally{h.reset();fs.rmSync(h.directory,{recursive:true,force:true});}})().catch(e=>{console.error(e);process.exitCode=1;});
