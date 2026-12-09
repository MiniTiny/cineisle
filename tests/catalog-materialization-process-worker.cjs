// Real host process/files. SDK HTTP, identity and locks remain explicit fixtures.
const fs=require('node:fs'),path=require('node:path');
const h=require('./feature-regression.test.cjs');h.reset();h.context.filesDir=process.argv[3];
const api=h.platform.get('@ohos.file.fs'),original=api.readTextSync,seenPages=[];
api.readTextSync=(file,...args)=>{
 let value;try{value=original(file,...args);}catch(e){if(e.code==='ENOENT')throw Object.assign(Error('SDK missing fixture'),{code:13900002});throw e;}
 if(typeof file==='string'&&/page-\d+\.json$/.test(file))seenPages.push(path.basename(file));return value;
};
const {AppService:A}=h.load('service/AppService.ets'),{CatalogSyncStore:Store}=h.load('service/CatalogSyncStore.ets');
const {CatalogScanner:Scanner}=h.load('service/CatalogScanner.ets'),{CatalogPublisher:Publisher}=h.load('service/CatalogPublisher.ets');
const client=h.activate(),store=new Store(h.context,client.session),RUN='11111111-1111-4111-8111-111111111111',mode=process.argv[2];
let requests=0;const apiHttp=h.platform.get('@ohos.net.http');
apiHttp.createHttp=()=>({destroy(){},async request(){++requests;throw Error('Confirmed HTTP pages must not be requested again');}});
const context={allowed:async()=>A.client===client,permit:()=>A.client===client,exhausted:()=>mode==='warm'&&seenPages.length>=2,now:()=>200,progress:()=>{}};
(async()=>{
 const result=await Scanner.scan(client,store,RUN,context);
 if(mode==='warm'){
  if(result.snapshot)throw Error('Expected bounded materialization yield');
  const materialized=store.readMaterialization(store.snapshot()).cursor.pageCount;
  console.log('READY '+JSON.stringify({pid:process.pid,materialized,seenPages,requests}));setInterval(()=>{},1000);
 }else if(mode==='cold'){
  const snapshot=await Publisher.publish(A.local,store,result,context);if(!snapshot)throw Error('Expected cold publication');
  console.log('COLD '+JSON.stringify({pid:process.pid,phase:store.snapshot().phase,ids:snapshot.items.map(i=>i.Id),seenPages,requests}));
 }else throw Error('Unknown materialization process mode');
})().catch(e=>{console.error(e);process.exitCode=1});
