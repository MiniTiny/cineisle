// Real optional transport/cache/page methods, real temp files; HTTP/player/window are explicit fixtures.
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const h=require('./feature-regression.test.cjs'),p=require('./player-regression.test.cjs');
const {AppService:A}=h.load('service/AppService.ets'),{IntroRepository}=h.load('service/IntroRepository.ets');
const {IntroTransport}=h.load('api/IntroTransport.ets'),{introFromJson,validIntro,validIntroEntries,introTarget}=h.load('utils/Intro.ts');
const {NetworkPolicy,NetworkOptions}=h.load('utils/NetworkOptions.ts'),{playerOptions,validPlayerOptions}=h.load('utils/PlayerOptions.ts');
const tests=[],test=(name,fn)=>tests.push([name,fn]),segment={start:10000,end:30000,show:5000,hide:25000};
const wire=extra=>JSON.stringify({IntroStart:10,IntroEnd:30,ShowSkipPromptAt:5,HideSkipPromptAt:25,...extra});
let client,repo;const originalHttp=h.platform.get('@ohos.net.http').createHttp;
function reset(){h.reset();p.reset();NetworkPolicy.publish(new NetworkOptions());NetworkPolicy.networkAvailable=undefined;h.platform.get('@ohos.net.http').createHttp=originalHttp;client=h.activate();repo=new IntroRepository();}
function mockHttp(result){let destroyed=0,requests=[];h.platform.get('@ohos.net.http').createHttp=()=>({request(url,options){requests.push({url,options});return result instanceof Promise?result:Promise.resolve(result)},destroy(){destroyed++}});return {requests,destroyed:()=>destroyed};}
const ticket=value=>({result:Promise.resolve(value),cancel(){}});
const load=(offline=false,allowed=()=>true,id='episode')=>repo.load(client,A.local,id,offline,allowed);
async function page(value=segment,type='Episode'){p.AppService.intros={load:()=>ticket(value)};const view=new p.Player();view.locked=false;const route=p.route();route.item.Type=type;p.setRoute(route);view.aboutToAppear();await p.settle();view.surfaceId='surface';await view.controller.open(view.route,'surface');await p.settle();p.nativePlayers.at(-1).emit('timeUpdate',6000);return view;}
async function close(view){view.aboutToDisappear();await p.settle();}
test('normal application initialization installs the optional repository',async()=>{h.reset();await A.initialize(h.context);assert.ok(A.intros instanceof IntroRepository);});
test('plugin seconds are parsed into bounded millisecond segments including fractions',()=>{assert.deepEqual(introFromJson(wire()),segment);assert.equal(introFromJson(wire({IntroEnd:30.125})).end,30125);});
for(const [name,source]of [['null','null'],['array','[]'],['HTML','<html>gateway</html>'],['missing','{}'],['negative',wire({IntroStart:-1})],['non-number',wire({IntroEnd:'30'})],['nonfinite',wire({IntroEnd:1e300})],['reversed',wire({IntroEnd:5})],['empty window',wire({HideSkipPromptAt:5})],['late show',wire({ShowSkipPromptAt:40,HideSkipPromptAt:50})],['oversize',' '.repeat(17000)+wire()]])test('optional malformed timestamps are ignored: '+name,()=>assert.equal(introFromJson(source),undefined));
test('prompt uses strict plugin window, forward-only target and actual media duration',()=>{for(const time of [0,5000,25000,30000,NaN])assert.equal(introTarget(segment,time,60000),undefined);assert.equal(introTarget(segment,5001,60000),30000);for(const duration of [0,20000,30000,NaN])assert.equal(introTarget(segment,6000,duration),undefined);assert.equal(introTarget({...segment,hide:40000},31000,60000),undefined);});
test('cache entries require unique episode IDs and valid bounded data',()=>{const entry={id:'episode',segment,touched:1};assert.equal(validIntroEntries([entry]),true);for(const value of [[entry,entry],[{...entry,id:'../x'}],[{...entry,segment:{...segment,end:Infinity}}],Array(513).fill(entry)])assert.equal(validIntroEntries(value),false);});
test('transport uses the exact plugin route, header auth and conservative network bounds without a token URL',async()=>{const f=mockHttp({responseCode:200,result:wire()});assert.deepEqual(await client.intro('episode-1',()=>true).result,segment);const r=f.requests[0];assert.equal(r.url,'https://example.invalid/jellyfin/Episode/episode-1/IntroTimestamps/v1');assert.match(r.options.header.Authorization,/Token=/);assert.equal(r.options.usingCache,false);assert.equal(r.options.maxLimit,16384);assert.equal(r.options.connectTimeout,2000);assert.equal(r.options.readTimeout,2000);assert.equal(f.destroyed(),1);});
for(const status of [401,403,404,500])test('optional HTTP '+status+' returns no prompt and does not retry',async()=>{const f=mockHttp({responseCode:status,result:wire()});assert.equal(await client.intro('episode',()=>true).result,undefined);assert.equal(f.requests.length,1);assert.equal(f.destroyed(),1);});
test('invalid identity, cancelled ownership and known no-network do zero HTTP',async()=>{const f=mockHttp({responseCode:200,result:wire()});assert.equal(await client.intro('../episode',()=>true).result,undefined);assert.equal(await client.intro('episode',()=>false).result,undefined);NetworkPolicy.networkAvailable=()=>false;assert.equal(await client.intro('episode',()=>true).result,undefined);assert.equal(f.requests.length,0);});
test('cancellation destroys once and discards late successful responses',async()=>{const gate=h.deferred(),f=mockHttp(gate.promise),request=client.intro('episode',()=>true);request.cancel();assert.equal(await request.result,undefined);gate.resolve({responseCode:200,result:wire()});await new Promise(setImmediate);request.cancel();assert.equal(f.destroyed(),1);});
test('optional total deadline respects a shorter user timeout, destroys once and ignores late success',async()=>{const gate=h.deferred(),f=mockHttp(gate.promise),nativeSet=global.setTimeout,nativeClear=global.clearTimeout;let timer;global.setTimeout=(fn,ms)=>{timer={fn,ms};return 77};global.clearTimeout=()=>{};try{NetworkPolicy.publish({...new NetworkOptions(),requestMs:1000});const request=client.intro('episode',()=>true);assert.equal(timer.ms,1000);timer.fn();assert.equal(await request.result,undefined);gate.resolve({responseCode:200,result:wire()});await new Promise(setImmediate);assert.equal(f.destroyed(),1);}finally{global.setTimeout=nativeSet;global.clearTimeout=nativeClear;}});
test('a changed token or account identity cannot publish the old endpoint response',async()=>{const gate=h.deferred(),f=mockHttp(gate.promise),request=client.intro('episode',()=>true);client.session.token='changed';gate.resolve({responseCode:200,result:wire()});assert.equal(await request.result,undefined);assert.equal(f.destroyed(),1);});
const compactId = 'deadbeef000040008000000000000001';
const dashedId = 'deadbeef-0000-4000-8000-000000000001';
const shortId = 'DEADBEEF-0-4000-8000-1';
test('offline intro finds the same UUID after a cold start and merges only its aliases', async () => {
  const recent = { ...segment, end: 35000 };
  A.local.saveIntros([{ id: compactId, segment, touched: 9 },
    { id: shortId, segment: recent, touched: 12 }, { id: 'movie', segment, touched: 10 }]);
  client = h.activate();
  const calls = [];
  client.intro = id => { calls.push(id); return ticket(undefined); };
  assert.deepEqual(await load(true, () => true, dashedId).result, recent);
  assert.deepEqual(await load(false, () => true, compactId.toUpperCase()).result, recent);
  assert.deepEqual(calls, []);
  assert.deepEqual(A.local.intros().map(row => row.id), [dashedId, 'movie']);
  assert.deepEqual(A.local.intros()[1], { id: 'movie', segment, touched: 10 });
  repo.remove(A.local, shortId);
  assert.deepEqual(A.local.intros().map(row => row.id), ['movie']);
});
test('intro lookup keeps the original server spelling, isolates accounts and distinguishes opaque IDs', async () => {
  const calls = [];
  client.intro = id => { calls.push(id); return ticket(segment); };
  assert.deepEqual(await load(false, () => true, compactId).result, segment);
  assert.deepEqual(await load(false, () => true, dashedId.toUpperCase()).result, segment);
  assert.deepEqual(calls, [compactId]);
  assert.equal(A.local.intros()[0].id, dashedId);
  await load(false, () => true, 'Movie').result;
  assert.equal(await load(true, () => true, 'movie').result, undefined);
  client = h.activate('another');
  assert.equal(await load(true, () => true, shortId).result, undefined);
});
test('retired intro reads cannot touch the matching legacy UUID', async () => {
  const original = [{ id: compactId, segment, touched: 123 }];
  A.local.saveIntros(original);
  const read = A.local.intros.bind(A.local);
  let active = true;
  A.local.intros = () => { active = false; return read(); };
  assert.equal(await load(true, () => active, dashedId).result, undefined);
  assert.deepEqual(read(), original);
});
test('successful timestamps survive cold LocalStore reconstruction and offline does zero requests',async()=>{let calls=0;client.intro=()=>{calls++;return ticket(segment)};assert.deepEqual(await load().result,segment);const file=path.join(A.local.directory,'intros.json');assert.ok(!fs.readFileSync(file,'utf8').includes('token'));const next=h.activate();assert.deepEqual(await repo.load(next,A.local,'episode',true,()=>true).result,segment);assert.equal(calls,1);});
test('another account cannot read or reuse this account intro cache',async()=>{client.intro=()=>ticket(segment);await load().result;const other=h.activate('other');assert.equal(await repo.load(other,A.local,'episode',true,()=>true).result,undefined);});
test('a late response after account switch cannot save to either account',async()=>{const gate=h.deferred(),local=A.local;client.intro=()=>({result:gate.promise,cancel(){}});const request=load(false,()=>client===A.client);h.activate('other');gate.resolve(segment);assert.equal(await request.result,undefined);assert.deepEqual(local.intros(),[]);assert.deepEqual(A.local.intros(),[]);});
test('repository ticket cancellation invalidates a transfer even if its callback does not cooperate',async()=>{const gate=h.deferred();let cancelled=0;client.intro=()=>({result:gate.promise,cancel(){cancelled++}});const request=load();request.cancel();gate.resolve(segment);assert.equal(await request.result,undefined);assert.equal(cancelled,1);assert.deepEqual(A.local.intros(),[]);});
test('missing plugin and cache IO failure do not become player or download errors',async()=>{client.intro=()=>ticket(undefined);assert.equal(await load().result,undefined);A.local.intros=()=>{throw Error('read failed')};A.local.saveIntros=()=>{throw Error('write failed')};client.intro=()=>ticket(segment);assert.deepEqual(await load().result,segment);});
test('corrupt optional metadata is preserved for recovery rather than interpreted as valid timestamps',()=>{const file=path.join(A.local.directory,'intros.json');fs.writeFileSync(file,'{"bad":true}');assert.deepEqual(A.local.intros(),[]);assert.ok(fs.readdirSync(A.local.directory).some(n=>n.startsWith('intros.json.corrupt-')));});
test('cache is bounded to 512 and recently read timestamps are retained',async()=>{A.local.saveIntros(Array.from({length:512},(_,i)=>({id:'ep-'+i,segment,touched:i})));await load(true,()=>true,'ep-0').result;client.intro=()=>ticket(segment);await load(false,()=>true,'new-episode').result;const rows=A.local.intros();assert.equal(rows.length,512);assert.ok(rows.some(r=>r.id==='ep-0'));assert.ok(!rows.some(r=>r.id==='ep-1'));});
for(const type of ['Episode','Movie'])test('download admission starts video before optional lookup and caches '+type+' even when prompting is disabled',async()=>{A.intros=repo;A.experience.update(s=>{s.playerUi=playerOptions();s.playerUi.introSkipper=false});const gate=h.deferred();client.intro=()=>({result:gate.promise,cancel(){}});client.playbackInfo=async()=>({MediaSources:[{Id:'source',Container:'mp4'}]});h.platform.get('@ohos.request').downloadFile=async()=>({on(){},async delete(){return true}});const item={...h.film('episode'),Type:type,CanDownload:true};const pending=A.download(item);await new Promise(setImmediate);assert.equal(A.downloads[0].state,'downloading');gate.resolve(segment);await pending;assert.equal(A.local.intros()[0].id,'episode');});
test('older player preferences default to enabled and the account toggle survives storage',()=>{assert.equal(playerOptions().introSkipper,true);assert.equal(validPlayerOptions({...playerOptions(),introSkipper:'yes'}),false);A.experience.update(s=>{s.playerUi={...playerOptions(),introSkipper:false}});h.activate();assert.equal(playerOptions(A.experience.snapshot().playerUi).introSkipper,false);});
test('a movie also uses valid plugin timestamps rather than being excluded by the endpoint name',async()=>{const view=await page(segment,'Movie');assert.equal(view.canSkipIntro(),true);await close(view);});
for (const paused of [false, true]) for (const target of [0, 12000, 48000]) {
  test('pending jump cannot be replaced by the old intro, paused=' + paused + ', target=' + target, async () => {
    const view = await page(), native = p.nativePlayers.at(-1), requests = [];
    try {
      if (paused) await view.controller.pausePlayback();
      native.seek = ms => requests.push(ms);
      view.controller.seek(target);
      assert.equal(view.canSkipIntro(), false, 'prompt active during a pending jump');
      assert.equal(view.seekPending, true);
      native.emit('timeUpdate', 6500);
      view.skipIntro();
      assert.deepEqual(requests, [target]);
      assert.equal(view.controller.pendingSeekTarget, target);
      assert.equal(view.controller.snapshot().checkpoint, 6000);
      native.completeSeek(target, target);
      assert.equal(view.seekPending, false);
      assert.equal(view.canSkipIntro(), target === 12000);
      assert.equal(native.state, paused ? 'paused' : 'playing');
    } finally { await close(view); }
  });
}
for (const clock of [0, 5000, 25000, 31000, 59999]) {
  test('intro cannot jump from a stale page time when the live clock is ' + clock, async () => {
    const view = await page(), native = p.nativePlayers.at(-1), requests = [];
    try {
      native.seek = ms => requests.push(ms);
      native.currentTime = clock;
      assert.equal(view.playbackPosition, 6000);
      view.skipIntro();
      assert.deepEqual(requests, []);
    } finally { await close(view); }
  });
}
test('only the latest accepted seek can restore a prompt after stale frames and a rejected jump', async () => {
  const view = await page(), native = p.nativePlayers.at(-1), requests = [];
  try {
    native.seek = ms => requests.push(ms);
    view.controller.seek(43000);
    view.controller.seek(8000);
    native.completeSeek(43000, 43000);
    native.emit('timeUpdate', 6000);
    native.seek = () => { throw Error('seek rejected'); };
    view.controller.seek(30000);
    assert.equal(view.canSkipIntro(), false);
    assert.equal(view.seekPending, true);
    native.completeSeek(8000, 6000);
    assert.equal(view.canSkipIntro(), true);
    view.skipIntro();
    assert.equal(view.seekPending, false);
    assert.equal(view.canSkipIntro(), true);
    native.seek = ms => requests.push(ms);
    view.skipIntro();
    native.emit('timeUpdate', 6200);
    view.skipIntro();
    assert.deepEqual(requests, [43000, 8000, 30000]);
    native.completeSeek(30000, 30000);
    assert.equal(view.canSkipIntro(), false);
  } finally { await close(view); }
});
test('an expired seek and its late confirmation do not hide the next episode prompt', async () => {
  const view = await page(), old = p.nativePlayers.at(-1), original = p.AppService.nextPlayback;
  try {
    old.seek = () => {};
    view.controller.seek(50000);
    p.AppService.nextPlayback = async () => p.route(p.episode('e2', 1, 2));
    await view.next();
    await p.settle();
    const next = p.nativePlayers.at(-1);
    assert.notEqual(next, old);
    next.emit('timeUpdate', 6000);
    old.completeSeek(50000, 50000);
    assert.equal(view.seekPending, false);
    assert.equal(view.canSkipIntro(), true);
    view.skipIntro();
    assert.equal(next.currentTime, 30000);
  } finally { p.AppService.nextPlayback = original; await close(view); }
});
test('manual skip seeks to the validated end and a paused player stays paused',async()=>{const view=await page();const native=p.nativePlayers.at(-1);await native.pause();const plays=native.calls.filter(c=>c[0]==='play').length;assert.equal(view.canSkipIntro(),true);view.skipIntro();assert.ok(native.calls.some(c=>c[0]==='seek'&&c[1]===30000));assert.equal(view.playbackPosition,30000);assert.equal(native.state,'paused');assert.equal(native.calls.filter(c=>c[0]==='play').length,plays);assert.equal(view.canSkipIntro(),false);await close(view);});
for(const [key,value]of [['locked',true],['controlsLocked',true],['busy',true],['settingsBusy',true],['options',true],['pipActive',true],['visible',false],['introEnabled',false]])test('skip cannot seek while '+key+'='+value,async()=>{const view=await page();view[key]=value;const native=p.nativePlayers.at(-1),before=native.calls.length;view.skipIntro();assert.equal(native.calls.slice(before).some(c=>c[0]==='seek'),false);await close(view);});
for(const kind of ['hide','exit','PIN','account','PiP'])test('late intro data is discarded after '+kind,async()=>{const gate=p.deferred();p.AppService.intros={load:()=>({result:gate.promise,cancel(){}})};const view=new p.Player();view.locked=false;p.setRoute(p.route());view.aboutToAppear();await p.settle();if(kind==='hide')view.onPageHide();if(kind==='exit')view.aboutToDisappear();if(kind==='PIN'){view.locked=true;view.windowStateChanged()}if(kind==='account')p.AppService.client={};if(kind==='PiP')view.pipActive=true;gate.resolve(segment);await p.settle();assert.equal(view.intro,undefined);if(kind!=='exit')await close(view);});
test('next episode clears the old prompt before route resolution and loads the new episode timestamps',async()=>{const view=await page(),gate=h.deferred(),original=p.AppService.nextPlayback,newSegment={...segment,end:40000,hide:35000};p.AppService.intros={load:(_client,_local,id)=>ticket(id==='e2'?newSegment:segment)};p.AppService.nextPlayback=()=>gate.promise;try{const next=view.next();assert.equal(view.intro,undefined);gate.resolve(p.route(p.episode('e2',1,2)));await next;await p.settle();assert.equal(view.route.item.Id,'e2');assert.equal(view.intro.end,40000);}finally{p.AppService.nextPlayback=original;await close(view);}});
test('source transition invalidates the old intro before fetching the replacement route',async()=>{const gate=p.deferred(),switching=h.deferred();let cancelled=0,loads=0;p.AppService.intros={load:()=>++loads===1?{result:gate.promise,cancel(){cancelled++}}:ticket(undefined)};const old=p.AppService.playback;const view=new p.Player();view.locked=false;p.setRoute(p.route());view.aboutToAppear();p.AppService.playback=()=>switching.promise;try{const pending=view.source(1);assert.equal(cancelled,1);gate.resolve(segment);await p.settle();assert.equal(view.intro,undefined);switching.reject(Error('network_failed'));await pending;assert.equal(view.intro,undefined);}finally{p.AppService.playback=old;await close(view);}});
(async()=>{try{for(const[n,fn]of tests){reset();await fn();console.log('PASS '+n)}console.log(tests.length+' intro skipper regressions passed. Platform fixtures do not prove native seek, actual plugins or device survival.')}finally{fs.rmSync(h.directory,{recursive:true,force:true});fs.rmSync(p.directory,{recursive:true,force:true})}})().catch(e=>{console.error(e);process.exitCode=1});
