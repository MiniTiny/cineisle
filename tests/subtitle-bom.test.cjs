// Independent Android raw bytes; real services and isolated files, HTTP/system tasks are fixtures.
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const h=require('./feature-regression.test.cjs');
const {SubtitleTransfer}=h.load('service/SubtitleTransfer.ets');
const {parseTextSubtitle}=h.load('utils/TextSubtitle.ts');
const matrix=require('./fixtures/subtitle-bom-android.json').cases;
const tests=[],test=(name,fn)=>tests.push([name,fn]);
const raw=f=>{const b=Buffer.from(f.base64,'base64');return b.buffer.slice(b.byteOffset,b.byteOffset+b.byteLength);};
function textOf(s,format){try{if(format==='ass')return s.includes('Svenska åäö · 中文 😀');return parseTextSubtitle(s,format).some(c=>c.text==='Svenska åäö · 中文 😀');}catch{return false;}}
for(const f of matrix){
 test('online '+f.id,async()=>{
  const client=h.activate();h.queue.push({responseCode:200,result:f.format==='vtt'?Buffer.from(f.base64,'base64').toString('utf8'):raw(f)});
  const result=await client.subtitle('movie','source',2,undefined,f.format);
  assert.equal(textOf(result,f.format),f.android.valid);if(f.encoding==='utf-8'&&f.format!=='vtt')assert.equal(result,Buffer.from(f.base64,'base64').toString('utf8'));assert.equal(h.requests.at(-1).options.expectDataType,f.format==='vtt'?'STRING':'ARRAY_BUFFER');
 });
 for(const agent of [false,true])test((agent?'agent ':'legacy ')+f.id,async()=>{
  const client=h.activate(),api=h.platform.get('@ohos.request'),handlers={},events=[];
  const filename=path.join(h.directory,'encoded.'+f.format),bytes=Buffer.from(f.base64,'base64');
  const task={tid:'bom-task',on:(name,fn)=>handlers[name]=fn,start:async()=>{fs.writeFileSync(filename+'.fetch',bytes);handlers.completed();},delete:async()=>{events.push('remove');return true;}};
  if(agent){h.capabilities.add('SystemCapability.Request.FileTransferAgent');api.agent={Action:{DOWNLOAD:1},Mode:{FOREGROUND:1},Network:{WIFI:1},create:async()=>task,remove:async()=>events.push('remove')};}
  else{h.capabilities.delete('SystemCapability.Request.FileTransferAgent');api.downloadFile=async()=>{setImmediate(()=>{fs.writeFileSync(filename+'.fetch',bytes);handlers.complete();});return task;};}
  const transfer=new SubtitleTransfer(client.subtitleTransport(),h.context,filename,{mobile:false,roaming:false},()=>true);
  const result=await client.subtitle('movie','source',2,transfer,f.format);
  assert.equal(textOf(result,f.format),f.android.valid);if(f.encoding==='utf-8'&&f.format!=='vtt')assert.equal(result,Buffer.from(f.base64,'base64').toString('utf8'));assert.deepEqual(events,['remove']);assert.equal(fs.existsSync(filename+'.fetch'),false);
 });
}

for(const agent of [false,true])for(const behavior of ['short','zero','throw','grow'])test(`${agent?'agent':'legacy'} ${behavior} file read closes and cleans`,async()=>{
 const client=h.activate(),api=h.platform.get('@ohos.request'),fileApi=h.platform.get('@ohos.file.fs');
 const fixture=matrix.find(f=>f.id==='srt-utf-16-le-bom'),filename=path.join(h.directory,'reads.srt'),handlers={},events=[];
 const task={tid:'read-task',on:(n,fn)=>handlers[n]=fn,start:async()=>{fs.writeFileSync(filename+'.fetch',Buffer.from(fixture.base64,'base64'));handlers.completed();},delete:async()=>{events.push('remove');return true;}};
 if(agent){h.capabilities.add('SystemCapability.Request.FileTransferAgent');api.agent={Action:{DOWNLOAD:1},Mode:{FOREGROUND:1},Network:{WIFI:1},create:async()=>task,remove:async()=>events.push('remove')};}
 else{api.downloadFile=async()=>{setImmediate(()=>{fs.writeFileSync(filename+'.fetch',Buffer.from(fixture.base64,'base64'));handlers.complete();});return task;};}
 const originalRead=fileApi.readSync,originalClose=fileApi.closeSync;let reads=0,closes=0;
 fileApi.readSync=(fd,buffer,options)=>{reads++;if(behavior==='grow'&&reads===2)fs.appendFileSync(filename+'.fetch','unexpected');if(behavior==='zero'&&reads===2)return 0;if(behavior==='throw'&&reads===2)throw Error('injected read failure');return originalRead(fd,buffer,{length:Math.min(7,options.length)});};
 fileApi.closeSync=file=>{closes++;return originalClose(file);};
 try{
  const work=client.subtitle('movie','source',2,new SubtitleTransfer(client.subtitleTransport(),h.context,filename,{mobile:false,roaming:false},()=>true));
  if(behavior==='short')assert.ok(textOf(await work,'srt'));else await assert.rejects(work,/offline_subtitle_failed/);
 }finally{fileApi.readSync=originalRead;fileApi.closeSync=originalClose;}
 assert.ok(reads>=2);assert.equal(closes,1);assert.deepEqual(events,['remove']);assert.equal(fs.existsSync(filename+'.fetch'),false);
});
for(const [status,error]of [[401,'login_expired'],[403,'permission_denied'],[500,'http_failed']])test('encoded subtitle HTTP '+status+' keeps failure identity',async()=>{
 const client=h.activate();h.queue.push({responseCode:status,result:raw(matrix[0])});await assert.rejects(client.subtitle('movie','source',2),e=>e.failureCode===error);
});
test('encoded subtitle wire byte limit rejects before parsing',async()=>{
 const client=h.activate();h.queue.push({responseCode:200,result:new ArrayBuffer(4194305)});await assert.rejects(client.subtitle('movie','source',2),/subtitle_failed/);
});
test('UTF16 HTML error response retains classification',async()=>{
 const client=h.activate(),bytes=Buffer.concat([Buffer.from([255,254]),Buffer.from('<html>gateway</html>','utf16le')]);h.queue.push({responseCode:200,result:bytes.buffer.slice(bytes.byteOffset,bytes.byteOffset+bytes.byteLength)});await assert.rejects(client.subtitle('movie','source',2),/html_response/);
});

(async()=>{const selected=process.argv[2]?tests.filter(t=>t[0]===process.argv[2]):tests;assert.ok(selected.length);for(const [name,fn]of selected){h.reset();await fn();console.log('PASS '+name);}console.log(`${selected.length} subtitle BOM tests passed. HTTP and OS task boundaries are fixtures.`);})().catch(e=>{console.error(e);process.exitCode=1;});
