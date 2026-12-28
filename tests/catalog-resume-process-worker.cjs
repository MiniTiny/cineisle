// Actual scanner/publisher and real host files; explicit HTTP, identity and SDK lock fixtures.
const fs=require('node:fs'),path=require('node:path');
const h=require('./feature-regression.test.cjs');h.reset();h.context.filesDir=process.argv[3];
const api=h.platform.get('@ohos.file.fs'),read=api.readTextSync;
api.readTextSync=(...args)=>{try{return read(...args);}catch(e){if(e.code==='ENOENT')throw Object.assign(Error('SDK missing fixture'),{code:13900002});throw e;}};
const {AppService:A}=h.load('service/AppService.ets'),{CatalogSyncStore:Store}=h.load('service/CatalogSyncStore.ets');
const {CatalogScanner:Scanner}=h.load('service/CatalogScanner.ets'),{CatalogPublisher:Publisher}=h.load('service/CatalogPublisher.ets');
const client=h.activate(),store=new Store(h.context,client.session),RUN='11111111-1111-4111-8111-111111111111';
const mode=process.argv[2],requests=[];let pages=0;
h.platform.get('@ohos.net.http').createHttp=()=>({destroy(){},async request(address){
 const url=new URL(address),start=url.searchParams.get('startIndex');requests.push({path:url.pathname,startIndex:start});
 if(url.pathname.endsWith('Views'))return{responseCode:200,result:JSON.stringify({Items:[{...h.library('library'),CollectionType:'movies'}],TotalRecordCount:1})};
 ++pages;return{responseCode:200,result:JSON.stringify({Items:[h.film(start==='0'?'first':'second')],TotalRecordCount:2})};
}});
const context={allowed:async()=>A.client===client,permit:()=>A.client===client,exhausted:()=>mode==='warm'&&pages>=1,now:()=>200,progress:()=>{}};
(async()=>{
 const result=await Scanner.scan(client,store,RUN,context);
 if(mode==='warm'){
  if(result.snapshot||result.state.pageCount!==1)throw Error('Expected one-page durable yield');
  console.log('READY '+JSON.stringify({pid:process.pid,pageCount:result.state.pageCount,requests}));setInterval(()=>{},1000);
 }else if(mode==='cold'){
  const snapshot=await Publisher.publish(A.local,store,result,context);if(!snapshot)throw Error('Expected complete cold scan');
  console.log('COLD '+JSON.stringify({pid:process.pid,phase:store.snapshot().phase,ids:snapshot.items.map(i=>i.Id),requests}));
 }else throw Error('Unknown fixture mode');
})().catch(error=>{console.error(error);process.exitCode=1;});
