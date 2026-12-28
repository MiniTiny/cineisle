// Real service/REST adapter/journal/local files. HTTP, Asset and SDK locks remain explicit fixtures.
const fs=require('node:fs'),path=require('node:path');
const h=require('./feature-regression.test.cjs');
const {AppService:A}=h.load('service/AppService.ets'),{JellyfinClient}=h.load('service/JellyfinClient.ets');
const {CatalogSyncStore:Store}=h.load('service/CatalogSyncStore.ets');
const {CatalogScanner:Scanner}=h.load('service/CatalogScanner.ets'),{CatalogPublisher:Publisher}=h.load('service/CatalogPublisher.ets');
const {CatalogSyncPhase:P}=h.load('utils/CatalogSync.ts');
const io=h.platform.get('@ohos.file.fs'),read=io.readTextSync,open=io.openSync;
io.readTextSync=(...args)=>{try{return read(...args);}catch(e){if(e.code==='ENOENT')throw Object.assign(Error('SDK missing fixture'),{code:13900002});throw e;}};
// API26 returned13900010 for the independently observed native cross-process conflict.
io.openSync=(...args)=>{const file=open(...args),lock=file.tryLock?.bind(file);if(lock)file.tryLock=(...values)=>{try{return lock(...values);}catch(e){if(e.message==='file_locked')throw Object.assign(Error('SDK lock contention fixture'),{code:13900010});throw e;}};return file;};
const RUN='11111111-1111-4111-8111-111111111111',NEXT='22222222-2222-4222-8222-222222222222';
function setup(version='10.10.0'){
 h.reset();const current=h.activate(),client=new JellyfinClient({...current.session},version);A.useClient(client);
 const local=A.local,store=new Store(h.context,client.session),movie={...h.film('film'),Name:'Old title',UserData:{IsFavorite:false,Played:false,PlaybackPositionTicks:0}};
 A.snapshot=h.snapshot([movie]);local.saveSnapshot(A.snapshot);const file=path.join(local.directory,'library.json'),healthy=fs.readFileSync(file);
 store.request(RUN,100);store.update(RUN,state=>{state.phase=P.Running;return true;});A.experience.beginCatalog(RUN);
 const requests=[],progress=[];let provider;
 h.platform.get('@ohos.net.http').createHttp=()=>({destroy(){},async request(address,options){const url=new URL(address);requests.push({url,options});if(!provider)throw Error('Missing resume HTTP fixture');return provider(url,options);}});
 const context={allowed:async()=>A.client===client,permit:()=>A.client===client,exhausted:()=>false,now:()=>200,
  progress:(library,current,total)=>progress.push({library:library.Id,current,total})};
 return {h,A,client,local,store,movie,file,healthy,requests,progress,context,RUN,NEXT,
  provider:value=>{provider=value;},response:(value,status=200)=>({responseCode:status,result:JSON.stringify(value)}),
  page:(items,total=items.length)=>({Items:items,TotalRecordCount:total}),library:(type='movies',id='library')=>({...h.library(id),CollectionType:type}),
  scan:()=>Scanner.scan(client,store,RUN,context),publish:result=>Publisher.publish(local,store,result,context),
  kept:()=>require('node:assert/strict').deepEqual(fs.readFileSync(file),healthy)};
}
module.exports={setup,h,A,Store,Scanner,Publisher,P,RUN,NEXT,io};
