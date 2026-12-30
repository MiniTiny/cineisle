// Actual Player/Controller/generated client/account files; AV, HTTP and SDK locks are explicit fixtures.
const assert = require('node:assert/strict'), fs = require('node:fs'), path = require('node:path');
const helpers = require('./offline-progress.test.cjs'), {h} = helpers, A = h.AppService;
const {LibrarySnapshot} = h.load('model/Models.ts');
const {LocalStore} = h.load('service/LocalStore.ets');
const {JellyfinClient} = h.load('service/JellyfinClient.ets');
const {PendingSync} = h.load('service/PendingSync.ets');
const {applyPending} = h.load('utils/Experience.ts');
const io = h.platform.get('@ohos.file.fs'), originalRename = io.renameSync;
const http = h.platform.get('@ohos.net.http'), originalHttp = http.createHttp;
const tests = [], test = (name, run) => tests.push([name, run]);
const old = '2020-01-01T00:00:00.000Z', response = (status = 204) => ({responseCode: status, result: ''});
let pages = [], gates = [];
function setup(type = 'Movie', offline = false) {
  const base = helpers.setup(0), client = A.client, store = A.experience, local = A.local;
  store.update(next => { next.offline = offline; next.pending = []; next.positions = []; });
  const item = {...base.route.item, Type: type, UserData: {Played: false, IsFavorite: false, PlaybackPositionTicks: 0, LastPlayedDate: old}};
  if (type === 'Episode') { item.SeriesId = 'show'; item.SeasonId = 'season'; }
  const show = {Id: 'show', Name: 'Show', Type: 'Series', UserData: {Played: true, PlaybackPositionTicks: 17, LastPlayedDate: old}};
  const snapshot = new LibrarySnapshot();snapshot.syncedAt = 1;snapshot.items = [item, show];A.snapshot = snapshot;local.saveSnapshot(snapshot);
  A.downloads[0].item = item;local.saveDownloads(A.downloads);
  local.saveHome([{id: 'recent', kind: 'latest', name: 'Recent', libraryId: 'library', items: [item,show]}]);
  const requests = [], state = () => {const cold = new LocalStore(A.context,client.session);return {library:cold.snapshot(),experience:cold.experience(),downloads:cold.downloads(),home:cold.home()};};
  let provider = () => response();
  http.createHttp = () => ({destroy() {}, async request(address, options) {
    const url = new URL(address), row = {path:url.pathname,method:options.method,body:options.extraData?JSON.parse(options.extraData):{}};
    requests.push(row);return provider(row);
  }});
  const route = {...base.route,item,offline,url:'https://example.invalid/video',playSessionId:'history-session'};
  return {client,store,local,item,show,route,requests,state,provider: fn => {provider = fn;},
    async start() {const r=await helpers.start(route);pages.push(r.p);r.p.autoNext=false;return r;},
    direct(position=60000,duration=120000) {return A.reportPlaybackStop(client,item,position,duration,()=>client.report('Stopped',item.Id,'source','history-session',position/1000,true));}};
}
const stopped = row => row.path.endsWith('/Sessions/Playing/Stopped');
const media = (f,id=f.item.Id) => f.state().library.items.find(i=>i.Id===id);
const deferred = () => {const d=h.deferred();gates.push(d);return d;};
async function until(check) {for(let n=0;n<80;n++){if(check())return;await h.settle();}assert.fail('Actual stopped HTTP boundary was not reached');}
async function stop(f,position,duration=120000) {
  const {p,n}=await f.start();n.duration=duration;n.emit('timeUpdate',position);await h.settle();
  assert.equal(p.controller.snapshot().checkpoint,position);
  const controller=p.controller;await controller.close();await controller.reports;return {p,n,controller};
}
for (const [clock, raw, ticks, played] of [
  [60375, 60375, 603750000, false], [109200, 109200, 0, true],
  [0, 60000, 600000000, false], [59500, 60000, 600000000, false],
  [-1, 60000, 600000000, false], [NaN, 60000, 600000000, false],
  [120001, 60000, 600000000, false], ['throws', 60000, 600000000, false]
]) {
  test('online close uses a valid advancing clock for both stop and history, clock=' + clock, async () => {
    const f = setup(), {p, n} = await f.start();
    n.emit('timeUpdate', 60000);
    await p.controller.reports;
    if (clock === 'throws') Object.defineProperty(n, 'currentTime', { get() { throw Error('unavailable'); } });
    else n.currentTime = clock;
    await p.controller.close();
    await p.controller.reports;
    assert.deepEqual(f.requests.filter(stopped).map(r => r.body.PositionTicks), [raw * 10000]);
    assert.equal(media(f).UserData.PlaybackPositionTicks, ticks);
    assert.equal(media(f).UserData.Played, played);
  });
}
for (const [position,expectedTicks,expectedPlayed] of [[0,0,false],[1000,0,false],[60000,600000000,false],[108000,1080000000,false],[109200,0,true],[120000,0,true]]) {
  test('online stop materializes and confirms raw progress '+position,async()=>{
    const f=setup(),started=Date.now();let during;
    f.provider(row=>{if(stopped(row))during=f.state();return response();});
    await stop(f,position);
    assert.ok(during);const beforeReply=during.library.items.find(i=>i.Id===f.item.Id),after=media(f);
    assert.equal(beforeReply.UserData.PlaybackPositionTicks,expectedTicks);assert.equal(beforeReply.UserData.Played,expectedPlayed);
    assert.equal(during.experience.positions[0].ticks,expectedTicks);assert.equal(during.experience.pending.find(e=>e.field==='played').value,expectedPlayed);
    assert.equal(f.requests.filter(stopped).length,1);assert.equal(f.requests.find(stopped).body.PositionTicks,position*10000);
    assert.equal(after.UserData.PlaybackPositionTicks,expectedTicks);assert.equal(after.UserData.Played,expectedPlayed);
    assert.equal(f.state().experience.positions.length,0);assert.equal(f.state().experience.pending.length,0);
    if(position>0)assert.ok(Date.parse(after.UserData.LastPlayedDate)>=started&&Date.parse(after.UserData.LastPlayedDate)<=Date.now());else assert.equal(after.UserData.LastPlayedDate,old);
    assert.equal(f.state().downloads[0].item.UserData.PlaybackPositionTicks,expectedTicks);
    assert.equal(f.state().home[0].items[0].UserData.LastPlayedDate,after.UserData.LastPlayedDate);
  });
}
for (const offline of [false,true]) test('episode viewing reaches cached show and home without parent position/played intent '+offline,async()=>{
  const f=setup('Episode',offline);
  if(offline)A.recordOfflineStop(f.item,60000,120000);else await f.direct();
  const episode=media(f),show=media(f,'show');assert.notEqual(episode.UserData.LastPlayedDate,old);
  assert.equal(show.UserData.LastPlayedDate,episode.UserData.LastPlayedDate);assert.equal(show.UserData.Played,true);assert.equal(show.UserData.PlaybackPositionTicks,17);
  const saved=f.state(),homeItems=applyPending(saved.home[0].items,saved.experience.pending,saved.experience.positions);
  assert.equal(homeItems.find(i=>i.Id==='show').UserData.LastPlayedDate,show.UserData.LastPlayedDate);
  assert.equal(saved.home[0].items.find(i=>i.Id==='show').UserData.LastPlayedDate,offline?old:show.UserData.LastPlayedDate);
  assert.ok(f.state().experience.positions.every(p=>p.id!=='show'));assert.ok(f.state().experience.pending.every(p=>p.id!=='show'));
});
test('periodic zero and positive checkpoints do not manufacture a stop viewing event',()=>{
  const f=setup('Episode',true);for(const p of [0,60000])A.recordOfflinePosition(f.item,p);
  assert.equal(media(f).UserData.LastPlayedDate,old);assert.equal(media(f,'show').UserData.LastPlayedDate,old);
  assert.equal(f.state().experience.positions[0].viewedAt,undefined);
});
test('cold pending stop overlays saved home until confirmation repairs it before removing the journal',async()=>{
  const f=setup('Episode',true);A.recordOfflineStop(f.item,60000,120000);
  const saved=f.state(),position=saved.experience.positions[0],date=media(f).UserData.LastPlayedDate;
  assert.equal(saved.home[0].items.find(i=>i.Id===f.item.Id).UserData.PlaybackPositionTicks,0);
  assert.equal(saved.home[0].items.find(i=>i.Id==='show').UserData.LastPlayedDate,old);
  const home=applyPending(saved.home[0].items,saved.experience.pending,saved.experience.positions);
  assert.equal(home.find(i=>i.Id===f.item.Id).UserData.PlaybackPositionTicks,600000000);
  assert.equal(home.find(i=>i.Id==='show').UserData.LastPlayedDate,date);
  f.store.acknowledgePlayback(position,false);
  const confirmed=f.state();assert.equal(confirmed.experience.positions.length,0);assert.equal(confirmed.experience.pending.length,0);
  assert.equal(confirmed.home[0].items.find(i=>i.Id===f.item.Id).UserData.PlaybackPositionTicks,600000000);
  assert.equal(confirmed.home[0].items.find(i=>i.Id==='show').UserData.LastPlayedDate,date);
});
test('unknown duration confirms only the position and leaves an unrelated earlier played intent pending',async()=>{
  const f=setup();await A.edit(f.item,false,true,true);const revision=f.store.snapshot().pending[0].revision;
  await f.direct(60000,0);const current=f.state();assert.equal(current.experience.positions.length,0);
  assert.ok(current.experience.pending.some(p=>p.field==='played'&&p.value===true&&p.revision===revision));
  assert.equal(media(f).UserData.PlaybackPositionTicks,600000000);assert.equal(media(f).UserData.Played,true);
});
test('failed native startup cannot create a local stop or viewing time',async()=>{
  const f=setup(),n=new h.NativePlayer();n.prepare=async()=>{throw Error('synthetic codec initialization failure');};
  h.nativeQueue.push(Promise.resolve(n));h.setRoute(f.route);const p=new h.Player();pages.push(p);p.aboutToAppear();p.surfaceId='surface';await p.controller.open(f.route,'surface');await h.settle();
  await helpers.leave(p);await p.controller.reports;assert.equal(f.requests.filter(stopped).length,0);
  assert.equal(media(f).UserData.LastPlayedDate,old);assert.equal(f.state().experience.positions.length,0);
});
test('actual completion stores played zero and a viewed date before successful stopped response',async()=>{
  const f=setup(),{p,n}=await f.start();p.autoNext=false;n.change('completed');await h.settle();await p.controller.reports;
  assert.equal(media(f).UserData.Played,true);assert.equal(media(f).UserData.PlaybackPositionTicks,0);assert.notEqual(media(f).UserData.LastPlayedDate,old);
  assert.equal(f.state().experience.positions.length,0);assert.equal(f.requests.filter(stopped).length,1);
});
test('unknown transport result retains the whole local stop and never replays its original session automatically',async()=>{
  const f=setup();f.provider(row=>{if(stopped(row))throw Error('synthetic response lost after server acceptance');return response();});
  await stop(f,60000);const state=f.state();assert.equal(state.experience.positions[0].ticks,600000000);assert.equal(state.experience.pending.find(e=>e.field==='played').value,false);
  assert.notEqual(media(f).UserData.LastPlayedDate,old);await h.settle();assert.equal(f.requests.filter(stopped).length,1);
});
test('bounded existing sync uses the retained item snapshot without replaying the old play session',async()=>{
  const f=setup();let first=true;f.provider(row=>{if(stopped(row)&&first){first=false;return response(503);}return response();});
  await stop(f,60000);assert.equal(f.state().experience.positions.length,1);
  await f.local.transfer(()=>PendingSync.flush(f.client,f.store,async()=>true));
  const calls=f.requests.filter(stopped);assert.equal(calls.length,2);assert.equal(calls[0].body.PlaySessionId,'history-session');
  assert.deepEqual(calls[1].body,{ItemId:f.item.Id,PositionTicks:600000000});assert.equal(f.state().experience.positions.length,0);
});
for (const status of [401, 403, 503]) {
  test('a failed online stop preserves normalized state and schedules only eligible replay ' + status, async () => {
    const f = setup('Episode'), start = Date.now();
    f.provider(row => stopped(row) ? response(status) : response());
    await stop(f, 115000);
    const state = f.state().experience;
    assert.equal(state.syncBlocked === true, status !== 503);
    if (status === 503) assert.ok(state.syncNextAt >= start + 30000 && state.syncNextAt <= Date.now() + 30000);
    assert.equal(state.positions.length, 1);
    assert.equal(state.positions[0].ticks, 0);
    assert.equal(state.pending[0].value, true);
    assert.equal(state.positions[0].revision, state.pending[0].revision);
    assert.equal(media(f).UserData.Played, true);
    assert.equal(f.requests.filter(stopped).length, 1);
    assert.equal(f.requests.filter(stopped)[0].body.PositionTicks, 1150000000);
    f.provider(() => response());
    await A.flushPending();
    assert.deepEqual(f.requests.filter(stopped).map(row => row.body.PlaySessionId), ['history-session', undefined]);
    assert.deepEqual(f.requests.filter(stopped)[1].body, {ItemId: f.item.Id, PositionTicks: 0});
    const done = f.state().experience;
    assert.equal(done.syncBlocked, false); assert.equal(done.pending.length + done.positions.length, 0);
  });
}
for (const replacement of ['download', 'online', 'account', 'same ticks', 'watched']) {
  test('late online stop denial cannot pause a replacement ' + replacement, async () => {
    const f = setup(), gate = deferred();
    f.provider(row => stopped(row) ? gate.promise : response());
    const request = f.direct();
    await until(() => f.requests.some(stopped));
    if (replacement === 'online') A.recordOnlineProgress(f.client, f.item, 43000);
    if (replacement === 'download') A.recordOfflineStop(f.item, 77000, 120000);
    if (replacement === 'same ticks') A.recordOfflineStop(f.item, 60000, 120000);
    if (replacement === 'watched') await A.edit(f.item, false, true, true);
    if (replacement === 'account') {
      A.useClient(new JellyfinClient({...f.client.session, userId:'new-viewer'}, '10.10.0'));
      A.recordOfflineStop(f.item, 40000, 120000);
    }
    const original = f.state().experience, active = A.experience.snapshot();
    gate.resolve(response(403));
    await assert.rejects(request, /permission_denied/);
    assert.deepEqual(f.state().experience, original);
    assert.deepEqual(A.experience.snapshot(), active);
  });
}
test('a refusal pauses a durable stop even when repairing the catalog failed', async () => {
  const f = setup(), save = f.local.saveSnapshot;
  f.provider(() => response(403));
  f.local.saveSnapshot = () => { throw Error('disk_full'); };
  try { await assert.rejects(f.direct(), /permission_denied/); }
  finally { f.local.saveSnapshot = save; }
  const state = f.state().experience;
  assert.equal(state.positions.length, 1); assert.equal(state.positions[0].ticks, 600000000);
  assert.equal(state.pending[0].value, false);
  assert.equal(state.syncBlocked, true);
});
test('an unknown duration stop has no watched edit but still pauses after authorization refusal', async () => {
  const f = setup(); f.provider(() => response(401));
  await assert.rejects(f.direct(45000, 0), /login_expired/);
  const state = f.state().experience;
  assert.equal(state.pending.length, 0); assert.equal(state.positions[0].ticks, 450000000);
  assert.equal(state.syncBlocked, true);
});
test('pending-sync transfer cannot consume the intent before the original stop response',async()=>{
  const f=setup(),gate=deferred();let entered=false,workerEntered=false;
  f.provider(row=>{if(stopped(row)){entered=true;return gate.promise;}return response();});
  const result=f.direct();await until(()=>entered);assert.equal(f.state().experience.positions.length,1);
  const worker=f.local.transfer(async()=>{workerEntered=true;await PendingSync.flush(f.client,f.store,async()=>true);});
  await h.settle();assert.equal(workerEntered,false);assert.equal(f.requests.filter(stopped).length,1);
  gate.resolve(response());await result;await worker;assert.equal(workerEntered,true);assert.equal(f.requests.filter(stopped).length,1);
});
test('successful stop cannot acknowledge a concurrent favorite',async()=>{
  const f=setup(),gate=deferred();let entered=false;f.provider(row=>{if(stopped(row)){entered=true;return gate.promise;}return response();});
  const result=f.direct();await until(()=>entered);await A.edit(f.item,true,true,true);
  const favorite=f.store.snapshot().pending.find(e=>e.field==='favorite');gate.resolve(response());await result;
  assert.equal(f.state().experience.positions.length,0);assert.deepEqual(f.state().experience.pending.map(e=>[e.field,e.value,e.revision]),[['favorite',true,favorite.revision]]);
  assert.equal(media(f).UserData.IsFavorite,true);
});
test('an older stopped response cannot clear a newer position/played pair',async()=>{
  const f=setup(),gate=deferred();let entered=false;f.provider(row=>{if(stopped(row)){entered=true;return gate.promise;}return response();});
  const result=f.direct();await until(()=>entered);A.recordOfflineStop(f.item,75000,120000);const next=f.store.snapshot().positions[0];
  gate.resolve(response());await result;assert.equal(f.state().experience.positions[0].revision,next.revision);assert.equal(media(f).UserData.PlaybackPositionTicks,750000000);
  assert.equal(f.state().experience.pending.find(e=>e.field==='played').revision,next.revision);
});
test('late stop response after account replacement cannot acknowledge or overwrite either newer account state',async()=>{
  const f=setup(),gate=deferred();let entered=false;f.provider(row=>{if(stopped(row)){entered=true;return gate.promise;}return response();});
  const result=f.direct();await until(()=>entered);const other=new JellyfinClient({...f.client.session,userId:'history-other'},'10.10.0');A.useClient(other);
  A.recordOfflineStop({...f.item,UserData:{Played:false}},32000,120000);
  const file=path.join(A.local.directory,'experience.json'),bytes=fs.readFileSync(file);gate.resolve(response());await result;
  assert.deepEqual(fs.readFileSync(file),bytes);assert.equal(f.state().experience.positions[0].ticks,600000000);
  assert.equal(A.local.snapshot().items.find(i=>i.Id===f.item.Id).UserData.PlaybackPositionTicks,320000000);
});
for(const phase of ['journal','library','acknowledgment'])test('stop '+phase+' file failure keeps recoverable state and does not pretend confirmation',async()=>{
  const f=setup();let replied=false,failed=false;
  f.provider(row=>{if(stopped(row))replied=true;return response();});
  io.renameSync=(from,to)=>{
    const target=phase==='library'?'library.json':'experience.json';
    if(!failed&&path.basename(to)===target&&(phase!=='acknowledgment'||replied)) {failed=true;throw Error('synthetic '+phase+' atomic rename failure');}
    return originalRename(from,to);
  };
  await assert.rejects(f.direct(),/synthetic|sync_cache_write_failed/);assert.equal(failed,true);assert.equal(f.requests.filter(stopped).length,1);
  io.renameSync=originalRename;
  if(phase==='journal'){assert.equal(f.state().experience.positions.length,0);assert.equal(media(f).UserData.LastPlayedDate,old);}
  else {const pending=f.state().experience.positions[0];assert.equal(pending.ticks,600000000);f.store.retainPosition(f.item.Id,pending.revision);assert.equal(media(f).UserData.PlaybackPositionTicks,600000000);assert.equal(f.state().experience.positions[0].revision,pending.revision);}
});
test('future cached recency is never moved backwards by a stop or clock correction',async()=>{
  const f=setup();const snapshot=f.local.snapshot();snapshot.items[0].UserData.LastPlayedDate='2060-01-01T00:00:00.000Z';f.local.saveSnapshot(snapshot);
  await f.direct();assert.equal(media(f).UserData.LastPlayedDate,'2060-01-01T00:00:00.000Z');
});
test('a dashed stop targets the public compact ID, preserves download identity and confirms only the stopped fields', async () => {
  const f = setup(), compact = '10000000000040008000000000000001', dashed = '10000000-0000-4000-8000-000000000001';
  const movie = { ...f.item, Id: compact }, routeItem = { ...movie, Id: dashed };
  const snapshot = f.local.snapshot(); snapshot.items = [movie]; f.local.saveSnapshot(snapshot);
  A.downloads[0].id = dashed; A.downloads[0].item = routeItem; f.local.saveDownloads(A.downloads);
  f.local.saveHome([{ id: 'recent', kind: 'latest', name: 'Recent', libraryId: 'library', items: [routeItem] }]);
  f.store.update(state => { state.pending.push({ id: dashed, field: 'favorite', value: true, revision: 42, item: routeItem }); });
  let calls = 0;
  await A.reportPlaybackStop(f.client, routeItem, 78000, 120000, async () => {
    calls++;
    const before = f.state().experience;
    assert.deepEqual(Array.from(before.positions, p => p.id), [compact]);
    assert.equal(before.pending.find(p => p.field === 'played').id, compact);
  });
  const result = f.state();
  assert.equal(calls, 1);
  assert.equal(result.experience.positions.length, 0);
  assert.deepEqual(Array.from(result.experience.pending, p => [p.id, p.field, p.revision]), [[dashed, 'favorite', 42]]);
  assert.deepEqual(Array.from(result.library.items, i => i.Id), [compact]);
  assert.equal(result.downloads[0].id, dashed);
  assert.equal(result.downloads[0].item.Id, dashed);
  assert.equal(result.home[0].items[0].Id, dashed);
  for (const item of [result.library.items[0], result.downloads[0].item, result.home[0].items[0]]) {
    assert.equal(item.UserData.PlaybackPositionTicks, 780000000);
    assert.ok(Date.parse(item.UserData.LastPlayedDate) > Date.parse(old));
  }
});
for (const change of ['viewedAt', 'parent', 'played']) test('late playback confirmation preserves changed ' + change + ' even with the same revision', async () => {
  const f = setup('Episode'), gate = deferred(); let entered = false;
  const report = A.reportPlaybackStop(f.client, f.item, 60000, 120000, async () => { entered = true; await gate.promise; });
  await until(() => entered);
  f.store.update(state => {
    if (change === 'viewedAt') state.positions[0].viewedAt++;
    if (change === 'parent') state.positions[0].item.SeriesId = 'other-parent';
    if (change === 'played') state.pending.find(p => p.field === 'played').value = true;
  });
  const before = f.state().experience;
  gate.resolve(); await report;
  const after = f.state().experience;
  assert.equal(after.positions.length, 1); assert.equal(after.pending.length, 1);
  assert.deepEqual(after.positions, before.positions); assert.deepEqual(after.pending, before.pending);
});
test('background position replay cannot erase a viewing marker changed during transport', async () => {
  const f = setup('Episode'); A.recordOfflineStop(f.item, 60000, 120000);
  const gate = deferred(); let entered = false;
  f.client.played = async () => {};
  f.client.offlinePosition = async (id, ticks) => { assert.equal(ticks, 600000000); entered = true; await gate.promise; };
  const send = f.local.transfer(() => PendingSync.flush(f.client, f.store, async () => true));
  await until(() => entered);
  f.store.update(state => { state.positions[0].viewedAt++; });
  const before = f.state().experience;
  gate.resolve(); await send;
  assert.deepEqual(f.state().experience.positions, before.positions);
  assert.deepEqual(f.state().experience.pending, before.pending);
});

// Separate the time of a confirmed stop from the time the request queue drains.
function historyTest(name, run) {
  test(name, async () => {
    const clock = Date.now;
    let now = Date.parse('2026-10-12T08:00:00.120Z');
    Date.now = () => now;
    try {
      await run(() => { now += 60000; });
    } finally { Date.now = clock; }
  });
}
const { cachedItems } = h.load('utils/Browse.ts');
const iso = () => new Date(Date.now()).toISOString();
for (const waiting of ['Start', 'Progress', 'transfer']) {
  for (const status of [204, 503]) historyTest('stop history clock while waiting for ' + waiting + ' with ' + status, async advance => {
    const f = setup('Episode'), gate = deferred(), before = Date.now();
    const barrier = waiting === 'transfer' ? f.local.transfer(() => gate.promise) : undefined;
    const target = waiting === 'Start' ? '/Sessions/Playing' : '/Sessions/Playing/Progress';
    f.provider(row => {
      if (stopped(row)) return response(status);
      return !barrier && row.path.endsWith(target) ? gate.promise : response();
    });
    const { p, n } = await f.start();
    if (waiting !== 'Start') n.emit('timeUpdate', 48000);
    if (!barrier) await until(() => f.requests.some(row => row.path.endsWith(target)));
    if (waiting === 'Start') n.change('completed');
    else await p.controller.close();
    await h.settle();
    assert.equal(f.requests.filter(stopped).length, 0);
    advance(); gate.resolve(response());
    await barrier; await p.controller.reports;
    const state = f.state(), point = state.experience.positions[0], expected = new Date(before).toISOString();
    assert.deepEqual(f.requests.filter(stopped).map(r => r.body.PositionTicks), [waiting === 'Start' ? 1200000000 : 480000000]);
    for (const row of [media(f), media(f, 'show'), state.downloads[0].item]) assert.equal(row.UserData.LastPlayedDate, expected);
    if (status === 204) {
      assert.equal(point, undefined);
      assert.equal(state.home[0].items.find(row => row.Id === 'show').UserData.LastPlayedDate, expected);
    } else {
      assert.equal(point.viewedAt, before);
      assert.equal(state.experience.syncNextAt, Date.now() + 30000);
      assert.equal(point.ticks, waiting === 'Start' ? 0 : 480000000);
    }
  });
}
for (const sameSeries of [false, true]) {
  historyTest('late episode cannot outrank the next viewing, same series=' + sameSeries, async advance => {
    const f = setup('Episode'), gate = deferred(), first = iso(), calls = [];
    const parent = sameSeries ? f.show : { ...f.show, Id: 'other-show' };
    const episode = { ...f.item, Id: 'next-item', SeriesId: parent.Id };
    if (!sameSeries) A.snapshot.items.push(parent);
    A.snapshot.items.push(episode); f.local.saveSnapshot(A.snapshot);
    const delayed = A.reportPlaybackStop(f.client, f.item, 25000, 120000, async () => { calls.push('first'); }, undefined, gate.promise);
    advance(); const second = iso();
    await A.reportPlaybackStop(f.client, episode, 119000, 120000, async () => { calls.push('second'); });
    advance(); gate.resolve(); await delayed;
    assert.deepEqual(calls, ['second', 'first']);
    const library = f.state().library;
    const order = Array.from(cachedItems(library, 'library', '', '', '', 'DatePlayed', true), row => row.Id);
    assert.deepEqual(order, sameSeries ? ['show'] : ['other-show', 'show']);
    assert.equal(media(f, 'show').UserData.LastPlayedDate, sameSeries ? second : first);
    assert.equal(media(f).UserData.LastPlayedDate, first);
    assert.equal(media(f, episode.Id).UserData.LastPlayedDate, second);
    assert.equal(media(f, parent.Id).UserData.LastPlayedDate, second);
  });
}
for (const position of [0, 1, 115000]) {
  historyTest('queued stop uses raw viewing time independently of zero resume at ' + position, async advance => {
    const f = setup(), gate = deferred(), first = iso();
    const request = A.reportPlaybackStop(f.client, f.item, position, 120000, async () => {}, undefined, gate.promise);
    advance(); gate.resolve(); await request;
    const data = media(f).UserData;
    assert.equal(data.PlaybackPositionTicks, 0); assert.equal(data.Played, position > 110000);
    assert.equal(data.LastPlayedDate, position ? first : old);
  });
}

(async()=>{for(const[name,run]of tests){pages=[];gates=[];try{await run();console.log('PASS '+name);}finally{for(const gate of gates)gate.resolve(response());for(const p of pages){await helpers.leave(p);await p.controller?.reports;}io.renameSync=originalRename;http.createHttp=originalHttp;}}console.log(`${tests.length} playback stop history regressions passed. Actual temp files and explicit HTTP/AV/SDK fixtures; native playback and real Jellyfin remain separate.`);})().catch(error=>{console.error(error);process.exitCode=1});
