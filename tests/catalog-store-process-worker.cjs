// Host process/file persistence only. HTTP, OS scheduling and native file locks are not exercised.
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const h=require('./feature-regression.test.cjs');h.reset();h.context.filesDir=process.argv[3];
const api=h.platform.get('@ohos.file.fs'),read=api.readTextSync;
api.readTextSync=(...args)=>{try{return read(...args);}catch(e){if(e.code==='ENOENT')throw Object.assign(Error('SDK missing fixture'),{code:13900002});throw e;}};
const {CatalogSyncStore:Store}=h.load('service/CatalogSyncStore.ets'),{CatalogSyncPhase:P}=h.load('utils/CatalogSync.ts');
const RUN='11111111-1111-4111-8111-111111111111',c=h.activate(),store=new Store(h.context,c.session);
const first={requestId:RUN,libraryIndex:0,startIndex:0,total:2,items:[h.film('first')]};
const header=path.join(process.argv[3],'server_a/catalog-sync.json'),library=path.join(process.argv[3],'server_a/library.json');
const sha=file=>crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
const mode=process.argv[2];
if(mode==='warm'||mode==='orphan'){
 store.request(RUN,100);store.update(RUN,state=>{state.phase=P.Running;state.initialized=true;state.libraries=[{...h.library('library'),CollectionType:'movies'}];return true;});
 if(mode==='orphan'){
  const rename=api.renameSync;api.renameSync=(from,to)=>{if(to===header)throw Error('owned header fault');return rename(from,to);};
  try{store.appendPage(first,0,110);throw Error('Expected header failure');}catch(e){if(e.message!=='catalog_sync_storage_failed')throw e;}finally{api.renameSync=rename;}
 }else store.appendPage(first,0,110);
 console.log('READY '+JSON.stringify({pid:process.pid,pageCount:store.snapshot().pageCount,phase:store.snapshot().phase,healthySha256:sha(library)}));
 setInterval(()=>{},1000);
}else if(mode==='cold'){
 let state=store.snapshot();const firstPage=store.readPage(state,0);if(!firstPage)throw Error('Durable page missing');
 if(state.pageCount===0)state=store.appendPage(firstPage,0,120);
 state=store.appendPage({...first,startIndex:1,items:[h.film('second')]},1,130);
 console.log('COLD '+JSON.stringify({pid:process.pid,pageCount:state.pageCount,processed:state.processedItems,phase:state.phase,
  ids:[store.readPage(state,0).items[0].Id,store.readPage(state,1).items[0].Id],healthySha256:sha(library)}));
}else throw Error('Unknown process fixture mode');
