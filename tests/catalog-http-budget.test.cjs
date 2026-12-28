// Real metadata transports/REST client; explicit native HTTP and deterministic clock fixtures.
const assert=require('node:assert/strict');
const h=require('./feature-regression.test.cjs'),{clock}=require('./resource-timeout-fixture.cjs');
const {NativeHttpTransport:Transport}=h.load('api/NativeHttpTransport.ets'),{JellyfinClient:Client}=h.load('service/JellyfinClient.ets');
const {NetworkPolicy,NetworkOptions}=h.load('utils/NetworkOptions.ts');
const tests=[],test=(name,run)=>tests.push([name,run]),flush=async()=>{for(let n=0;n<20;n++)await Promise.resolve();};
const observed=promise=>promise.then(value=>({value}),error=>({error}));
const session=()=>({server:'https://primary.invalid',serverId:'same',userId:'user',deviceId:'device',token:'fixture-token',addresses:['https://primary.invalid','https://backup.invalid']});
const network=()=>Object.assign(Error('SDK connection fault'),{code:2300006});
let time,calls,destroyed,provider;
function budget(remaining=80000,cap=30000){const end=time.now()+remaining;return {remainingMs:()=>end-time.now(),requestCapMs:cap,exhausted:()=>Error('owned_budget_exhausted')};}
const response=value=>({responseCode:200,result:JSON.stringify(value)});
const request=transport=>transport.request('/Items','GET',[],'');
test('saved ordinary foreground timeouts remain unchanged without an owner budget',async()=>{
 NetworkPolicy.publish({requestMs:120000,connectMs:60000,readMs:90000,autoCache:true});provider=()=>response([]);
 await request(new Transport(session()));assert.deepEqual(calls.map(c=>[c.options.connectTimeout,c.options.readTimeout]),[[60000,90000]]);assert.equal(time.scheduled[0].ms,120000);assert.equal(destroyed,1);
});
test('owner cap bounds each SDK timeout while preserving the saved preferences',async()=>{
 const saved={requestMs:120000,connectMs:60000,readMs:90000,autoCache:false};NetworkPolicy.publish(saved);provider=()=>response([]);
 await request(new Transport(session(),budget()));assert.deepEqual(calls.map(c=>[c.options.connectTimeout,c.options.readTimeout]),[[30000,30000]]);assert.equal(time.scheduled[0].ms,30000);assert.deepEqual(NetworkPolicy.snapshot(),saved);assert.equal(time.pending.size,0);
});
test('remaining budget bounds connect read and whole-request deadlines',async()=>{
 provider=()=>new Promise(()=>{});const result=observed(request(new Transport(session(),budget(125))));await flush();assert.equal(time.scheduled[0].ms,125);assert.equal(calls[0].options.connectTimeout,125);assert.equal(calls[0].options.readTimeout,125);
 time.tick(125);assert.equal((await result).error.message,'owned_budget_exhausted');assert.equal(calls.length,1);assert.equal(destroyed,1);assert.equal(time.pending.size,0);
});
test('request cap timeout is a network failure before the total slice expires',async()=>{
 const s=session();s.addresses=[s.server];provider=()=>new Promise(()=>{});const result=observed(request(new Transport(s,budget())));await flush();time.tick(30000);assert.equal((await result).error.message,'network_failed');assert.equal(destroyed,1);
});
test('shorter saved request deadline remains a network failure',async()=>{
 NetworkPolicy.publish({requestMs:1000,connectMs:6000,readMs:10000,autoCache:true});const s=session();s.addresses=[s.server];provider=()=>new Promise(()=>{});const result=observed(request(new Transport(s,budget())));await flush();time.tick(1000);
 assert.equal((await result).error.message,'network_failed');assert.equal(time.pending.size,0);
});
for(const remaining of [0,-1,0.5])test('exhausted admission '+remaining+' creates no SDK request',async()=>{
 await assert.rejects(request(new Transport(session(),budget(remaining))),/owned_budget_exhausted/);assert.equal(calls.length,0);assert.equal(destroyed,0);
});
for(const value of [NaN,Infinity,-Infinity])test('invalid budget '+value+' fails without HTTP',async()=>{
 await assert.rejects(request(new Transport(session(),{remainingMs:()=>value,requestCapMs:30000,exhausted:()=>Error('exhausted')})),/api_parameter_invalid/);assert.equal(calls.length,0);
});
for(const cap of [0,-1,1.5,NaN,Infinity])test('invalid cap '+cap+' fails without HTTP',async()=>{
 await assert.rejects(request(new Transport(session(),budget(80000,cap))),/api_parameter_invalid/);assert.equal(calls.length,0);
});
test('late successful HTTP cannot publish a result after the total deadline',async()=>{
 provider=()=>{time.tick(500);return response([]);};await assert.rejects(request(new Transport(session(),budget(500))),/owned_budget_exhausted/);assert.equal(calls.length,1);assert.equal(destroyed,1);
});
test('version discovery and metadata reads share the same owner deadline',async()=>{
 provider=url=>{if(url.pathname.endsWith('System/Info/Public')){time.tick(350);return response({Id:'same',ProductName:'Jellyfin Server',Version:'10.10.0'});}return new Promise(()=>{});};
 const result=observed(new Client(session(),'',budget(500)).libraries());await flush();assert.equal(calls.length,2);assert.equal(time.scheduled[1].ms,150);time.tick(150);assert.equal((await result).error.message,'owned_budget_exhausted');assert.equal(destroyed,2);
});
test('primary failure backup identity probe and final read consume one budget',async()=>{
 provider=url=>{if(url.origin==='https://primary.invalid'){time.tick(29000);throw network();}if(url.pathname.endsWith('System/Info/Public')){time.tick(29000);return response({Id:'same',ProductName:'Jellyfin Server',Version:'10.10.0'});}return new Promise(()=>{});};
 const s=session(),transport=new Transport(s,budget(70000)),result=observed(request(transport));await flush();assert.equal(calls.length,3);assert.deepEqual(time.scheduled.map(t=>t.ms),[30000,30000,12000]);
 assert.ok(!calls[1].options.header.Authorization.includes('fixture-token'));assert.equal(s.server,'https://backup.invalid');time.tick(12000);assert.equal((await result).error.message,'owned_budget_exhausted');assert.equal(destroyed,3);assert.equal(time.pending.size,0);
});
test('total expiry after a primary error cannot begin a recovery probe',async()=>{
 provider=()=>{time.tick(10);throw network();};await assert.rejects(request(new Transport(session(),budget(10))),/owned_budget_exhausted/);assert.equal(calls.length,1);
});
test('closing one client cancels its pending request and ignores late completion',async()=>{
 const gates=[h.deferred(),h.deferred()];provider=()=>gates[calls.length-1].promise;const reason=Error('owner_cancelled');
 const first=new Client(session(),'10.10.0',budget()),second=new Client(session(),'10.10.0');const a=observed(first.libraries()),b=observed(second.libraries());await flush();first.closeRequests(reason);
 assert.equal((await a).error,reason);assert.equal(destroyed,1);assert.equal(time.pending.size,1);gates[0].resolve(response({Items:[]}));gates[1].resolve(response({Items:[]}));assert.deepEqual((await b).value,[]);assert.equal(destroyed,2);assert.equal(time.pending.size,0);
 await assert.rejects(first.libraries(),e=>e===reason);assert.equal(calls.length,2);first.closeRequests(Error('later'));await assert.rejects(first.request('/Items'),e=>e===reason);
});
test('closing a transport also owns and cancels its anonymous backup probe',async()=>{
 const gate=h.deferred();provider=url=>{if(url.origin==='https://primary.invalid')throw network();return gate.promise;};const s=session(),transport=new Transport(s,budget()),result=observed(request(transport));await flush();assert.equal(calls.length,2);
 const reason=Error('probe_owner_cancelled');transport.close(reason);assert.equal((await result).error,reason);assert.equal(destroyed,2);assert.equal(time.pending.size,0);gate.resolve(response({Id:'same',ProductName:'Jellyfin Server',Version:'10.10.0'}));await flush();assert.equal(s.server,'https://primary.invalid');assert.equal(calls.length,2);
});
test('unknown POST outcomes remain unreplayed after verified endpoint recovery',async()=>{
 provider=url=>{if(url.origin==='https://primary.invalid')throw network();return response({Id:'same',ProductName:'Jellyfin Server',Version:'10.10.0'});};await assert.rejects(new Transport(session(),budget()).request('/Items','POST',[],''),/network_failed/);
 assert.deepEqual(calls.map(c=>[c.url.origin,c.options.method]),[['https://primary.invalid','POST'],['https://backup.invalid','GET']]);assert.equal(destroyed,2);
});
test('synchronous SDK failure releases timers and request ownership',async()=>{
 const s=session();s.addresses=[s.server];provider=()=>{throw Error('owned synchronous SDK failure');};await assert.rejects(request(new Transport(s,budget())),/owned synchronous SDK failure/);assert.equal(destroyed,1);assert.equal(time.pending.size,0);
});
test('owner admission is fresh before each request in a multi-request client operation',async()=>{
 let admissions=0;const owned=budget();owned.admit=async()=>{if(++admissions===2)throw Error('owner_revoked');};
 provider=()=>response({Id:'same',ProductName:'Jellyfin Server',Version:'10.10.0'});
 await assert.rejects(new Client(session(),'',owned).validateAccount(),/owner_revoked/);
 assert.equal(admissions,2);assert.deepEqual(calls.map(c=>c.url.pathname),['/System/Info/Public']);assert.equal(destroyed,1);assert.equal(time.pending.size,0);
});
test('anonymous recovery probes require fresh owner admission before HTTP',async()=>{
 let admissions=0;const owned=budget();owned.admit=async()=>{if(++admissions>1)throw Error('owner_revoked');};
 provider=()=>{throw network();};await assert.rejects(request(new Transport(session(),owned)),/network_failed/);
 assert.equal(admissions,2);assert.equal(calls.length,1);assert.equal(calls[0].url.origin,'https://primary.invalid');assert.equal(time.pending.size,0);
});
test('closing a transport cancels a pending owner admission without waiting for Asset',async()=>{
 const gate=h.deferred(),owned=budget();owned.admit=()=>gate.promise;const transport=new Transport(session(),owned),result=observed(request(transport));
 await flush();assert.equal(calls.length,0);const reason=Error('admission_owner_cancelled');transport.close(reason);assert.equal((await result).error,reason);assert.equal(time.pending.size,0);
 gate.resolve();await flush();assert.equal(calls.length,0);assert.equal(destroyed,0);
});
test('a late owner admission cannot open HTTP after the total deadline',async()=>{
 const gate=h.deferred(),owned=budget(125);owned.admit=()=>gate.promise;const result=observed(request(new Transport(session(),owned)));
 await flush();time.tick(125);assert.equal((await result).error.message,'owned_budget_exhausted');assert.equal(time.pending.size,0);
 gate.resolve();await flush();assert.equal(calls.length,0);assert.equal(destroyed,0);
});
test('time spent in admission reduces the following network deadline',async()=>{
 const gate=h.deferred(),owned=budget(500);owned.admit=()=>gate.promise;provider=()=>new Promise(()=>{});
 const result=observed(request(new Transport(session(),owned)));await flush();time.tick(350);gate.resolve();await flush();
 assert.equal(calls.length,1);assert.deepEqual([calls[0].options.connectTimeout,calls[0].options.readTimeout],[150,150]);assert.deepEqual(time.scheduled.map(t=>t.ms),[500,150]);
 time.tick(150);assert.equal((await result).error.message,'owned_budget_exhausted');assert.equal(destroyed,1);assert.equal(time.pending.size,0);
});
(async()=>{for(const[name,run]of tests){h.reset();NetworkPolicy.publish(new NetworkOptions());NetworkPolicy.networkAvailable=undefined;calls=[];destroyed=0;provider=()=>{throw Error('Missing explicit budget fixture');};time=clock({call:(_name,fn)=>fn()});
 h.platform.get('@ohos.net.http').createHttp=()=>({request(url,options){calls.push({url:new URL(url),options});return Promise.resolve(provider(new URL(url),options));},destroy(){destroyed++;}});
 try{await run();console.log('PASS '+name);}finally{time.restore();}}console.log(`${tests.length} catalog HTTP budget regressions passed. SDK HTTP and time are explicit fixtures; native scheduling remains separate.`);
})().catch(e=>{console.error(e);process.exitCode=1;});
