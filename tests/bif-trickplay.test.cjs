// Real parser, transport, async cache and decoder orchestration; native graphics are a separate gate.
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const h=require('./feature-regression.test.cjs'),{bif}=require('./bif-fixture.cjs');
const adapter=require('./poster-platform.cjs').install(h),{AppService:A}=h.load('service/AppService.ets');
const {parseBif,bifFrame,bifWidth,BIF_LIMIT}=h.load('utils/Bif.ts');
const {TrickplayRepository}=h.load('service/TrickplayRepository.ets'),{TrickplayPreview}=h.load('service/TrickplayPreview.ets');
const {NetworkPolicy,NetworkOptions}=h.load('utils/NetworkOptions.ts');
const {playerOptions,validPlayerOptions}=h.load('utils/PlayerOptions.ts');
const tests=[],test=(n,f)=>tests.push([n,f]),immediate=()=>new Promise(setImmediate),ticket=bytes=>({result:Promise.resolve(bytes),cancel(){}});
let client,repo;const originalHttp=h.platform.get('@ohos.net.http').createHttp;
function reset(){h.reset();adapter.reset();h.platform.get('@ohos.net.http').createHttp=originalHttp;NetworkPolicy.publish(new NetworkOptions());NetworkPolicy.networkAvailable=undefined;client=h.activate();repo=new TrickplayRepository();h.platform.get('@ohos.file.statvfs').getFreeSize=async()=>1024**4;}
const load=(offline=false,allowed=()=>true,id='movie',local=A.local)=>repo.load(client,local,id,offline,allowed,work=>work());
function wire(responses){let calls=[],destroyed=0;h.platform.get('@ohos.net.http').createHttp=()=>({request(url,options){calls.push({url,options});const result=responses.shift();if(result===undefined)throw Error('unexpected HTTP');return result instanceof Promise?result:Promise.resolve(result)},destroy(){destroyed++}});return{calls,destroyed:()=>destroyed};}
const manifest=()=>({responseCode:200,result:JSON.stringify({Version:'1',WidthResolutions:[160,320,640,1280]})});
test('initialization installs the optional repository',async()=>{h.reset();await A.initialize(h.context);assert.ok(A.trickplays instanceof TrickplayRepository)});
test('legacy player preferences default enabled and reject a nonboolean flag',()=>{assert.equal(playerOptions().trickplay,true);assert.equal(playerOptions({...playerOptions(),trickplay:false}).trickplay,false);assert.equal(validPlayerOptions({...playerOptions(),trickplay:'yes'}),false)});
test('manifest chooses bounded advertised width and handles an above-cap minimum',()=>{assert.equal(bifWidth(manifest().result),640);assert.equal(bifWidth('{"Version":"1","WidthResolutions":[960,1280]}'),960)});
for(const [name,value]of Object.entries({html:'<html>',empty:'{}',array:'[]',noWidth:'{"Version":"1","WidthResolutions":[]}',badWidth:'{"Version":"1","WidthResolutions":[0]}',textWidth:'{"Version":"1","WidthResolutions":["320"]}',oversize:' '.repeat(16385)}))test('manifest ignores '+name,()=>assert.equal(bifWidth(value),undefined));
test('BIF indexes actual LE timestamps with multiplier and terminal or EOF forms',()=>{for(const terminal of [true,false]){const data=parseBif(bif(undefined,undefined,10000,terminal));assert.deepEqual(data.frames.map(f=>f.time),[0,30000,60000]);assert.equal(bifFrame(data,59000,90000).time,30000);assert.equal(bifFrame(data,90000,90000).time,60000);for(const pos of [-1,NaN,90001])assert.equal(bifFrame(data,pos,90000),undefined);assert.equal(bifFrame(data,1,0),undefined)}assert.deepEqual(parseBif(bif(undefined,[0,30,60],0)).frames.map(f=>f.time),[0,30000,60000])});
test('positions before first indexed frame do not use a future thumbnail',()=>assert.equal(bifFrame(parseBif(bif(undefined,[1,3,6])),500,90000),undefined));
for(const [name,mutate]of [
 ['magic',b=>b[0]=0],['version',b=>b.writeUInt32LE(1,8)],['zero count',b=>b.writeUInt32LE(0,12)],['excess count',b=>b.writeUInt32LE(4097,12)],
 ['truncated table',b=>b.writeUInt32LE(4000,12)],['reversed timestamps',b=>b.writeUInt32LE(0,72)],['extreme timestamp',b=>b.writeUInt32LE(0xfffffffe,64)],
 ['header offset',b=>b.writeUInt32LE(1,68)],['overlap',b=>b.writeUInt32LE(b.readUInt32LE(68),76)],['past EOF',b=>b.writeUInt32LE(99999,76)],
 ['terminal length',b=>b.writeUInt32LE(1,92)],['JPEG start',b=>b[b.readUInt32LE(68)]=0],['JPEG end',b=>b[b.length-1]=0]
])test('malformed BIF ignores '+name,()=>{const bytes=bif(),b=Buffer.from(bytes);mutate(b);assert.equal(parseBif(bytes),undefined)});
test('oversized BIF/frame and short header fail closed',()=>{assert.equal(parseBif(new ArrayBuffer(BIF_LIMIT+1)),undefined);assert.equal(parseBif(new ArrayBuffer(64)),undefined);const frame=Buffer.alloc(524289);frame[0]=255;frame[1]=216;frame[frame.length-2]=255;frame[frame.length-1]=217;assert.equal(parseBif(bif([frame],[0])),undefined)});
test('transport requests exact plugin routes and uses header authentication with bounded binary transfer',async()=>{const f=wire([manifest(),{responseCode:200,result:bif()}]);assert.ok(await client.trickplay('movie-1',()=>true).result);assert.deepEqual(f.calls.map(r=>r.url),['https://example.invalid/jellyfin/Trickplay/movie-1/GetManifest','https://example.invalid/jellyfin/Trickplay/movie-1/640/GetBIF']);assert.match(f.calls[0].options.header.Authorization,/Token=/);assert.equal(f.calls[0].options.maxLimit,16384);assert.equal(f.calls[1].options.maxLimit,BIF_LIMIT);assert.equal(f.calls[1].options.usingCache,false);assert.equal(f.destroyed(),2)});
for(const status of [401,403,404,500])test('optional status '+status+' performs no BIF fetch or retry',async()=>{const f=wire([{responseCode:status,result:'missing'}]);assert.equal(await client.trickplay('movie',()=>true).result,undefined);assert.equal(f.calls.length,1);assert.equal(f.destroyed(),1)});
test('invalid identity, owner refusal and known unavailable network do zero HTTP',async()=>{const f=wire([]);assert.equal(await client.trickplay('../x',()=>true).result,undefined);assert.equal(await client.trickplay('movie',()=>false).result,undefined);NetworkPolicy.networkAvailable=()=>false;assert.equal(await client.trickplay('movie',()=>true).result,undefined);assert.equal(f.calls.length,0)});
test('cancelling binary transfer destroys both connections once and ignores late results',async()=>{const gate=h.deferred(),f=wire([manifest(),gate.promise]),request=client.trickplay('movie',()=>true);await immediate();request.cancel();assert.equal(await request.result,undefined);gate.resolve({responseCode:200,result:bif()});await immediate();request.cancel();assert.equal(f.destroyed(),2)});
test('shorter configured deadline cancels manifest and discards late response',async()=>{const nativeSet=global.setTimeout,nativeClear=global.clearTimeout,gate=h.deferred(),f=wire([gate.promise]);let timer;global.setTimeout=(fn,ms)=>{timer={fn,ms};return 77};global.clearTimeout=()=>{};try{NetworkPolicy.publish({...new NetworkOptions(),requestMs:1000});const request=client.trickplay('movie',()=>true);assert.equal(timer.ms,1000);timer.fn();assert.equal(await request.result,undefined);gate.resolve(manifest());await immediate();assert.equal(f.calls.length,1);assert.equal(f.destroyed(),1)}finally{global.setTimeout=nativeSet;global.clearTimeout=nativeClear}});
test('account or endpoint mutation invalidates a late manifest',async()=>{const gate=h.deferred(),f=wire([gate.promise]),request=client.trickplay('movie',()=>true);client.session.server='https://other.invalid';gate.resolve(manifest());assert.equal(await request.result,undefined);assert.equal(f.calls.length,1)});
const compactId = 'deadbeef000040008000000000000001';
const dashedId = 'deadbeef-0000-4000-8000-000000000001';
const shortId = 'DEADBEEF-0-4000-8000-1';
test('offline BIF finds a legacy UUID after a cold start without network or extra copies', async () => {
  const root = path.join(A.local.directory, 'trickplay-v1');
  fs.mkdirSync(root);
  fs.writeFileSync(path.join(root, shortId + '.bif'), Buffer.from(bif()));
  client = h.activate(); repo = new TrickplayRepository();
  const calls = [];
  client.trickplay = id => { calls.push(id); return ticket(undefined); };
  assert.equal((await load(true, () => true, compactId).result)?.frames.length, 3);
  assert.ok(await load(false, () => true, dashedId.toUpperCase()).result);
  assert.deepEqual(calls, []);
  assert.deepEqual(fs.readdirSync(root), [shortId + '.bif']);
  await repo.remove(A.local, compactId, () => true);
  assert.deepEqual(fs.readdirSync(root), []);
});
test('BIF caches one UUID spelling but keeps the original server request and account', async () => {
  const calls = [];
  client.trickplay = id => { calls.push(id); return ticket(bif()); };
  assert.ok(await load(false, () => true, compactId).result);
  assert.ok(await load(false, () => true, shortId).result);
  assert.deepEqual(calls, [compactId]);
  assert.deepEqual(fs.readdirSync(path.join(A.local.directory, 'trickplay-v1')), [dashedId + '.bif']);
  client = h.activate('another');
  assert.equal(await load(true, () => true, dashedId).result, undefined);
});
test('broken canonical BIF falls back to a valid alias and ignores partial and unrelated files', async () => {
  const root = path.join(A.local.directory, 'trickplay-v1');
  fs.mkdirSync(root);
  fs.writeFileSync(path.join(root, dashedId + '.bif'), 'bad');
  for (const name of [compactId + '.bif', shortId + '.part', 'other.bif']) {
    fs.writeFileSync(path.join(root, name), Buffer.from(bif()));
  }
  assert.ok(await load(true, () => true, dashedId).result);
  assert.equal(fs.existsSync(path.join(root, dashedId + '.bif')), false);
  await repo.remove(A.local, dashedId, () => true);
  assert.deepEqual(fs.readdirSync(root), ['other.bif']);
});
test('BIF owner lost during alias discovery cannot delete the old file or trigger a fetch', async () => {
  const root = path.join(A.local.directory, 'trickplay-v1');
  fs.mkdirSync(root);
  const file = path.join(root, shortId + '.bif');
  fs.writeFileSync(file, 'invalid');
  const api = h.platform.get('@ohos.file.fs'), list = api.listFile;
  let active = true, calls = 0;
  api.listFile = async dir => { const names = await list(dir); active = false; return names; };
  client.trickplay = () => { calls++; return ticket(bif()); };
  try {
    assert.equal(await load(false, () => active, compactId).result, undefined);
    assert.equal(active, false); assert.equal(calls, 0);
    assert.equal(fs.readFileSync(file, 'utf8'), 'invalid');
  } finally { api.listFile = list; }
});
test('disk survives repository reconstruction and offline never calls plugin',async()=>{let calls=0;client.trickplay=()=>{calls++;return ticket(bif())};adapter.state.partial=3;assert.ok(await load().result);repo=new TrickplayRepository();client.trickplay=()=>{throw Error('offline request')};assert.ok(await load(true).result);assert.equal(calls,1);assert.deepEqual(fs.readdirSync(path.join(A.local.directory,'trickplay-v1')),['movie.bif'])});
test('account cache isolation and missing offline preview return no frame',async()=>{client.trickplay=()=>ticket(bif());await load().result;client=h.activate('another');assert.equal(await load(true).result,undefined)});
test('corrupt cached file is removed and can be fetched again online',async()=>{client.trickplay=()=>ticket(bif());await load().result;const file=path.join(A.local.directory,'trickplay-v1/movie.bif');fs.writeFileSync(file,'bad');assert.equal(await load(true).result,undefined);assert.equal(fs.existsSync(file),false);assert.ok(await load().result)});
test('cancelled or changed ownership cannot publish or persist a late BIF',async()=>{for(const cancel of [true,false]){let owned=true;const gate=h.deferred();client.trickplay=()=>({result:gate.promise,cancel(){}});const request=load(false,()=>owned,'late');await immediate();if(cancel)request.cancel();else owned=false;gate.resolve(bif());assert.equal(await request.result,undefined);assert.equal(fs.existsSync(path.join(A.local.directory,'trickplay-v1/late.bif')),false)}});
test('bad plugin binary and failed cache writes preserve ordinary optional fallback',async()=>{client.trickplay=()=>ticket(new ArrayBuffer(64));assert.equal(await load().result,undefined);client.trickplay=()=>ticket(bif());adapter.state.failWrite=1;assert.ok(await load().result);assert.deepEqual(fs.readdirSync(path.join(A.local.directory,'trickplay-v1')),[])});
test('cache quota evicts only owned oldest BIFs and preserves video and foreign files',async()=>{client.trickplay=()=>ticket(bif());const root=path.join(A.local.directory,'trickplay-v1');fs.mkdirSync(root);for(let i=0;i<16;i++){const file=path.join(root,'old'+i+'.bif');fs.writeFileSync(file,Buffer.from(bif()));fs.utimesSync(file,new Date(1000+i*1000),new Date(1000+i*1000))}fs.writeFileSync(path.join(root,'leave.txt'),'untouched');fs.writeFileSync(path.join(root,'abandoned.part'),'partial');fs.writeFileSync(path.join(A.local.directory,'video.mp4'),'video');assert.ok(await load().result);assert.equal(fs.existsSync(path.join(root,'old0.bif')),false);assert.equal(fs.readdirSync(root).filter(n=>n.endsWith('.bif')).length,16);assert.equal(fs.readFileSync(path.join(root,'leave.txt'),'utf8'),'untouched');assert.equal(fs.readFileSync(path.join(A.local.directory,'video.mp4'),'utf8'),'video');assert.equal(fs.existsSync(path.join(root,'abandoned.part')),false)});
test('two active jobs and eight queued tickets bound transport memory; cancelled queue does not fetch',async()=>{const gates=[],calls=[];client.trickplay=id=>{calls.push(id);const gate=h.deferred();gates.push(gate);return{result:gate.promise,cancel(){gate.resolve(undefined)}}};const requests=Array.from({length:11},(_,i)=>load(false,()=>true,'id'+i,undefined));await immediate();await immediate();assert.equal(calls.length,2);assert.equal(await requests[10].result,undefined);requests[2].cancel();gates.slice().forEach(g=>g.resolve(undefined));await immediate();assert.ok(!calls.includes('id2'));for(const request of requests)request.cancel();await Promise.all(requests.map(r=>r.result))});
test('optional disk admission reserves active video and subtitle space; denial still allows in-memory preview',async()=>{A.trickplays=repo;client.trickplay=()=>ticket(bif());const base=fs.statSync;A.downloads=[{id:'active',path:'/missing',state:'downloading',expectedSize:20*1048576,subtitleState:'pending',subtitles:[{path:'/subtitle-missing'}]}];h.platform.get('@ohos.file.statvfs').getFreeSize=async()=>40*1048576;assert.ok(await A.trickplay('movie',false,()=>true).result);assert.equal(fs.existsSync(path.join(A.local.directory,'trickplay-v1/movie.bif')),false);h.platform.get('@ohos.file.statvfs').getFreeSize=async()=>50*1048576;assert.ok(await A.trickplay('movie',false,()=>true).result);assert.equal(fs.existsSync(path.join(A.local.directory,'trickplay-v1/movie.bif')),true)});
test('preview decodes one requested JPEG and holds retired maps until render acknowledgement',async()=>{const published=[],preview=new TrickplayPreview((map,time)=>published.push({map,time}));preview.set(parseBif(bif()));preview.request(35000,90000);await immediate();assert.equal(published.at(-1).time,30000);assert.equal(adapter.imageState.created,1);preview.rendered();preview.request(65000,90000);await immediate();assert.equal(published.at(-1).time,60000);assert.equal(adapter.imageState.bitmapReleases,0);preview.rendered();assert.equal(adapter.imageState.bitmapReleases,1);preview.clear();assert.equal(adapter.imageState.bitmapReleases,2);assert.equal(published.at(-1).map,undefined)});
test('rapid scrubs coalesce and never publish the stale in-flight frame',async()=>{const gate=h.deferred(),published=[],preview=new TrickplayPreview((map,time)=>{if(map)published.push(time)});adapter.imageState.defer=gate.promise;preview.set(parseBif(bif()));preview.request(0,90000);await immediate();for(let i=1;i<100;i++)preview.request(i%2?35000:65000,90000);preview.request(65000,90000);gate.resolve();await immediate();await immediate();assert.deepEqual(published,[60000]);assert.equal(adapter.imageState.created,2);assert.equal(adapter.imageState.bitmapReleases,1);preview.clear()});
test('hide while decoding releases late pixels and never publishes the old media',async()=>{const gate=h.deferred(),published=[],preview=new TrickplayPreview((map,time)=>{if(map)published.push(time)});adapter.imageState.defer=gate.promise;preview.set(parseBif(bif()));preview.request(0,90000);await immediate();preview.clear();gate.resolve();await immediate();assert.deepEqual(published,[]);assert.equal(adapter.imageState.bitmapReleases,1)});
test('invalid native dimensions and decode failures produce no frame',async()=>{const published=[],preview=new TrickplayPreview(map=>{if(map)published.push(map)});preview.set(parseBif(bif()));adapter.imageState.info={size:{width:16000,height:16000}};preview.request(0,90000);await immediate();assert.equal(adapter.imageState.decoded.length,0);adapter.imageState.fail=true;preview.request(30000,90000);await immediate();assert.deepEqual(published,[]);preview.clear()});
test('cache byte quota removes an old owned file before admitting a new BIF',async()=>{client.trickplay=()=>ticket(bif());const root=path.join(A.local.directory,'trickplay-v1');fs.mkdirSync(root);fs.writeFileSync(path.join(root,'one.bif'),Buffer.alloc(16*1048576));fs.writeFileSync(path.join(root,'two.bif'),Buffer.alloc(16*1048576));fs.utimesSync(path.join(root,'one.bif'),new Date(1000),new Date(1000));assert.ok(await load().result);assert.equal(fs.existsSync(path.join(root,'one.bif')),false);assert.ok(fs.readdirSync(root).reduce((n,name)=>n+fs.statSync(path.join(root,name)).size,0)<=32*1048576)});
test('loss of ownership during a partial disk write removes temporary data without publishing',async()=>{let owned=true;client.trickplay=()=>ticket(bif());const api=h.platform.get('@ohos.file.fs'),write=api.write;api.write=async(...args)=>{const n=await write(...args);owned=false;return n};try{assert.equal(await load(false,()=>owned).result,undefined);assert.deepEqual(fs.readdirSync(path.join(A.local.directory,'trickplay-v1')),[])}finally{api.write=write}});
test('owner watchdog cancels an in-flight request before its response arrives',async()=>{const nativeSet=global.setInterval,nativeClear=global.clearInterval,gate=h.deferred(),f=wire([gate.promise]);let tick,owned=true;global.setInterval=fn=>{tick=fn;return 12};global.clearInterval=()=>{};try{const request=client.trickplay('movie',()=>owned);owned=false;tick();assert.equal(await request.result,undefined);assert.equal(f.destroyed(),1);gate.resolve(manifest());await immediate();assert.equal(f.calls.length,1)}finally{global.setInterval=nativeSet;global.clearInterval=nativeClear}});
test('download network guard fails closed on metered Wi-Fi and unknown roaming state',()=>{const {TrickplayNetwork}=h.load('service/TrickplayNetwork.ets'),api=h.platform.get('@ohos.net.connection'),caps=api.getNetCapabilitiesSync,metered=api.isDefaultNetMeteredSync;try{api.getNetCapabilitiesSync=()=>({bearerTypes:[0]});assert.equal(TrickplayNetwork.allowed({mobile:false,roaming:false}),false);assert.equal(TrickplayNetwork.allowed({mobile:true,roaming:false}),false);assert.equal(TrickplayNetwork.allowed({mobile:true,roaming:true}),true);api.getNetCapabilitiesSync=()=>({bearerTypes:[1]});api.isDefaultNetMeteredSync=()=>true;assert.equal(TrickplayNetwork.allowed({mobile:false,roaming:false}),false);api.isDefaultNetMeteredSync=()=>false;assert.equal(TrickplayNetwork.allowed({mobile:false,roaming:false}),true)}finally{api.getNetCapabilitiesSync=caps;api.isDefaultNetMeteredSync=metered}});
test('download prefetch runs with playback preference off, while forbidden networks fetch nothing',async()=>{const start=A.startDownload,subs=A.cacheSubtitles,api=h.platform.get('@ohos.net.connection'),caps=api.getNetCapabilitiesSync;const record={id:'movie',item:{Id:'movie',Type:'Movie',MediaSources:[{Id:'source',Name:'HD'}]},mediaSourceId:'source',state:'complete',network:{mobile:false,roaming:false}};let calls=0;A.trickplays=repo;client.trickplay=()=>{calls++;return ticket(bif())};A.experience.update(state=>{state.playerUi={...playerOptions(),trickplay:false}});A.startDownload=async()=>{A.downloads.push(record);return record};A.cacheSubtitles=async()=>{};try{api.getNetCapabilitiesSync=()=>({bearerTypes:[0]});await A.download({Id:'movie',Type:'Movie'});assert.equal(calls,0);api.getNetCapabilitiesSync=()=>({bearerTypes:[1]});await A.download({Id:'movie',Type:'Movie'});assert.equal(calls,1);assert.ok(await load(true).result)}finally{A.startDownload=start;A.cacheSubtitles=subs;api.getNetCapabilitiesSync=caps}});
test('cancelled ownership before cache listing cannot evict previous offline previews',async()=>{let owned=true;client.trickplay=()=>ticket(bif());const root=path.join(A.local.directory,'trickplay-v1');fs.mkdirSync(root);for(let i=0;i<16;i++)fs.writeFileSync(path.join(root,'keep'+i+'.bif'),Buffer.from(bif()));const api=h.platform.get('@ohos.file.fs'),list=api.listFile;api.listFile=async(...args)=>{const names=await list(...args);owned=false;return names};try{assert.equal(await load(false,()=>owned).result,undefined);assert.equal(fs.readdirSync(root).filter(n=>n.endsWith('.bif')).length,16);assert.equal(fs.existsSync(path.join(root,'movie.bif')),false)}finally{api.listFile=list}});
module.exports={tests,bif};
if(require.main===module)(async()=>{for(const[n,f]of tests){reset();await f();console.log('PASS '+n)}console.log(`${tests.length} BIF trickplay regressions passed. HTTP/image fixtures do not prove a real Jellyscrub server or device pixels.`)})().catch(e=>{console.error(e);process.exitCode=1});
