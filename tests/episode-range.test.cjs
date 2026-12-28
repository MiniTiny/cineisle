// Real mapping,store and presentation rules;OS UI/decoder acceptance remains separate.
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const h=require('./feature-regression.test.cjs');
const {mediaItem}=h.load('api/DomainMapping.ets'),{validMediaItem}=h.load('utils/Cache.ts');
const {episodeTitle}=h.load('utils/MediaPresentation.ts'),{LocalStore}=h.load('service/LocalStore.ets');
const {AppService}=h.load('service/AppService.ets');
const fixture={Id:'combined-episode',Name:'Combined episode',Type:'Episode',SeriesId:'series',SeasonId:'season',ParentIndexNumber:1,IndexNumber:1,IndexNumberEnd:2};
const en={episode_label:'Season %d · Episode %d · %s',episode_range_label:'Season %d · Episode %d-%d · %s'};
function format(resources=en){return (key,...args)=>{let i=0;assert.ok(resources[key],key);return resources[key].replace(/%[ds]/g,()=>String(args[i++]));};}
const tests=[],test=(name,fn)=>tests.push([name,fn]);
for(const version of ['10.8.13','10.10.0'])test(version+' actual generated detail client preserves ending episode index',async()=>{
 const {JellyfinClient}=h.load('service/JellyfinClient.ets');const client=new JellyfinClient(h.activate().session,version);h.queue.push(h.response(fixture));const result=await client.detail(fixture.Id);
 assert.equal(result.IndexNumberEnd,2);assert.equal(result.IndexNumber,1);assert.equal(result.Id,fixture.Id);assert.equal(episodeTitle(result,format()),'Season 1 · Episode 1-2 · Combined episode');
});
test('direct DTO mapping preserves zero and nullable/missing end remains optional',()=>{
 assert.equal(mediaItem({...fixture,ParentIndexNumber:0,IndexNumber:0,IndexNumberEnd:0}).IndexNumberEnd,0);
 for(const input of [{...fixture,IndexNumberEnd:null},(({IndexNumberEnd,...rest})=>rest)(fixture)]){
  const item=mediaItem(input);assert.equal(item.IndexNumberEnd,undefined);assert.ok(validMediaItem(item));assert.equal(episodeTitle(item,format()),'Season 1 · Episode 1 · Combined episode');
 }
});
for(const end of [-1,1.5,'2',true,{},[],NaN,Infinity,9007199254740992])test('malformed known ending index is rejected: '+String(end),()=>{
 assert.equal(validMediaItem({...fixture,IndexNumberEnd:end}),false);assert.throws(()=>mediaItem({...fixture,IndexNumberEnd:end}),/api_response_invalid/);
});
test('valid ending metadata follows existing integer admission and does not add an ordering policy',()=>{
 for(const end of [0,1,2,2147483647,Number.MAX_SAFE_INTEGER])assert.equal(validMediaItem({...fixture,IndexNumberEnd:end}),true);
 assert.equal(episodeTitle({...fixture,IndexNumberEnd:1},format()),'Season 1 · Episode 1-1 · Combined episode');
});
test('legacy cached items with no range retain the existing localized single-episode format',()=>{
 const {IndexNumberEnd,...legacy}=fixture;assert.ok(validMediaItem(legacy));assert.equal(episodeTitle(legacy,format()),'Season 1 · Episode 1 · Combined episode');
});
test('library and home metadata survive fresh store reconstruction without a schema migration',()=>{
 const client=h.activate(),store=new LocalStore(h.context,client.session);store.saveSnapshot(h.snapshot([mediaItem(fixture)]));
 store.saveHome([{id:'resume',kind:'resume',name:'Continue',libraryId:'',items:[mediaItem(fixture)]}]);
 const rebuilt=new LocalStore(h.context,client.session);assert.equal(rebuilt.snapshot().items[0].IndexNumberEnd,2);assert.equal(rebuilt.home()[0].items[0].IndexNumberEnd,2);assert.equal(rebuilt.recovered,false);
});
test('completed download metadata and actual offline route preserve the range and media identity',()=>{
 const client=h.activate(),store=new LocalStore(h.context,client.session);const file=path.join(store.directory,fixture.Id+'.mp4');fs.writeFileSync(file,'isolated video fixture');
 const record={id:fixture.Id,item:mediaItem(fixture),path:file,state:'complete',progress:1,mediaSourceId:'source'};store.saveDownloads([record]);
 AppService.downloads=new LocalStore(h.context,client.session).downloads();assert.equal(AppService.downloads[0].item.IndexNumberEnd,2);
 const route=AppService.downloadPlayback(AppService.downloads[0]);assert.equal(route.item.IndexNumberEnd,2);assert.equal(route.item.Id,fixture.Id);assert.equal(route.filePath,file);assert.equal(route.offline,true);assert.equal(route.mediaSourceId,'source');
});
test('legacy persisted library and downloads remain readable without synthesized ending metadata',()=>{
 const {IndexNumberEnd,...legacy}=fixture;const client=h.activate(),store=new LocalStore(h.context,client.session);store.saveSnapshot(h.snapshot([legacy]));
 store.saveDownloads([{id:fixture.Id,item:legacy,path:path.join(store.directory,fixture.Id+'.mp4'),state:'complete',progress:1}]);
 const rebuilt=new LocalStore(h.context,client.session);assert.equal(rebuilt.snapshot().items[0].IndexNumberEnd,undefined);assert.equal(rebuilt.downloads()[0].item.IndexNumberEnd,undefined);assert.equal(rebuilt.recovered,false);
});
test('presentation cannot change IDs,queue ordering or the stored item name',()=>{
 const item={...fixture,IndexNumberEnd:99},before=JSON.stringify(item),next={...fixture,Id:'next',IndexNumber:3,IndexNumberEnd:4};
 assert.equal(episodeTitle(item,format()),'Season 1 · Episode 1-99 · Combined episode');assert.equal(JSON.stringify(item),before);
 const {followingEpisode}=h.load('utils/Playback.ts');assert.equal(followingEpisode(item,[next,item]).Id,'next');
});
for(const item of [{...fixture,Type:'Movie'},{...fixture,Type:'Series'},{...fixture,ParentIndexNumber:undefined},{...fixture,IndexNumber:undefined},{...fixture,ParentIndexNumber:-1}])test('non-numbered or non-episode display keeps its original name: '+JSON.stringify([item.Type,item.ParentIndexNumber,item.IndexNumber]),()=>{
 assert.equal(episodeTitle(item,()=>{throw Error('Unexpected formatting');}),fixture.Name);
});
test('all26 shipped locales have a complete resource with the independent4-argument signature',()=>{
 const root=path.resolve(__dirname,'../entry/src/main/resources');let count=0;
 for(const locale of fs.readdirSync(root)){
  const file=path.join(root,locale,'element/string.json');if(!fs.existsSync(file))continue;
  const strings=Object.fromEntries(JSON.parse(fs.readFileSync(file,'utf8')).string.map(v=>[v.name,v.value]));
  assert.deepEqual(strings.episode_range_label.match(/%[ds]/g),['%d','%d','%d','%s'],locale);
  assert.ok(episodeTitle(fixture,format(strings)).includes('1-2'),locale);count++;
 }
 assert.equal(count,26);
});
test('Chinese,English and Swedish display exact localized ranges without rewriting names',()=>{
 const expected={base:'第 1 季 · 第 1-2 集 · Combined episode',en_US:'Season 1 · Episode 1-2 · Combined episode',sv_SE:'Säsong 1 · Avsnitt 1-2 · Combined episode'};
 for(const[locale,value]of Object.entries(expected)){
  const strings=Object.fromEntries(JSON.parse(fs.readFileSync(path.join(__dirname,'../entry/src/main/resources',locale,'element/string.json'),'utf8')).string.map(v=>[v.name,v.value]));assert.equal(episodeTitle(fixture,format(strings)),value);
 }
});
(async()=>{try{for(const[name,fn]of tests){h.reset();try{await fn();}catch(e){e.message=name+': '+e.message;throw e;}}console.log(tests.length+' episode range regressions passed. Actual mapping/store;synthetic HTTP/platform boundaries.');}finally{h.reset();fs.rmSync(h.directory,{recursive:true,force:true});}})().catch(e=>{console.error(e);process.exitCode=1;});
