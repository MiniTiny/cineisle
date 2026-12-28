// Real scanner/publisher/client and isolated files; HTTP and SDK lock APIs are explicit fixtures.
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const {setup,h,A,io}=require('./catalog-resume-fixture.cjs');
const {LocalStore}=h.load('service/LocalStore.ets'),{ExperienceStore}=h.load('service/ExperienceStore.ets');
const {CatalogScanDeferred}=h.load('utils/CatalogSync.ts');
const {AppFailure,failureCode}=h.load('utils/Failures.ts');
const tests=[],test=(name,run)=>tests.push([name,run]);
const old='2020-01-01T00:00:00.000Z',recent='2026-01-01T00:00:00.000Z',future='2060-01-01T00:00:00.000Z';
function fixture(version='10.10.0',date=recent,remote=old){
  const f=setup(version);f.movie.UserData.LastPlayedDate=date;A.snapshot=h.snapshot([f.movie]);f.local.saveSnapshot(A.snapshot);
  const item={...f.movie,Name:'Fresh metadata',Overview:'Current overview',UserData:{...f.movie.UserData}};
  if(remote===null)delete item.UserData.LastPlayedDate;else item.UserData.LastPlayedDate=remote;
  const rows=[];
  f.provider((url,options)=>{
    rows.push({path:url.pathname,query:Object.fromEntries([...new Set(url.searchParams.keys())].map(k=>[k,url.searchParams.getAll(k)]))});
    if(url.pathname.endsWith('/Views')||url.pathname.endsWith('/UserViews'))return f.response(f.page([f.library()]));
    if(url.pathname.endsWith('/Sessions/Playing/Stopped'))return f.response('',204);
    assert.ok(url.pathname.endsWith('/Items'));assert.equal(url.searchParams.get('parentId'),'library');return f.response(f.page([item]));
  });
  return Object.assign(f,{item,rows,cold:()=>new LocalStore(h.context,f.client.session).snapshot()});
}
for(const version of ['10.8.9','10.10.0'])for(const remote of [old,null,future])test('publish MAX date and retain fresh server metadata '+version+'/'+remote,async()=>{
  const f=fixture(version,recent,remote),result=await f.scan();await f.publish(result);
  const current=f.cold().items[0];assert.equal(current.UserData.LastPlayedDate,remote===future?future:recent);
  assert.equal(current.Name,'Fresh metadata');assert.equal(current.Overview,'Current overview');assert.equal(current.UserData.Played,false);
  assert.equal(f.store.snapshot().phase,'complete');assert.equal(f.cold().libraries[0].Id,'library');
});
test('newer durable state written after scanning is read at publication, not taken from an earlier UI snapshot',async()=>{
  const f=fixture(),result=await f.scan(),snapshot=f.local.snapshot();snapshot.items[0].UserData.LastPlayedDate=future;f.local.saveSnapshot(snapshot);
  assert.equal(A.snapshot.items[0].UserData.LastPlayedDate,recent);await f.publish(result);assert.equal(f.cold().items[0].UserData.LastPlayedDate,future);
});
test('an online stop acknowledged during a scan retains viewed time even after its pending pair is removed',async()=>{
  const f=fixture('10.10.0',old),result=await f.scan();
  await A.reportPlaybackStop(f.client,f.movie,60000,120000,()=>f.client.report('Stopped','film','source','catalog-history-session',60,true));
  assert.equal(A.experience.snapshot().positions.length,0);assert.equal(A.experience.snapshot().pending.length,0);
  const date=f.local.snapshot().items[0].UserData.LastPlayedDate;assert.notEqual(date,old);
  await f.publish(result);const item=f.cold().items[0];assert.equal(item.UserData.LastPlayedDate,date);assert.equal(item.UserData.PlaybackPositionTicks,600000000);
  assert.equal(f.rows.filter(x=>x.path.endsWith('/Sessions/Playing/Stopped')).length,1);
});
test('overlapping publication waits for a stopped response and publishes the confirmed cache history',async()=>{
  const f=fixture('10.10.0',old),result=await f.scan(),gate=h.deferred();let entered=false,published=false;
  const stop=A.reportPlaybackStop(f.client,f.movie,60000,120000,async()=>{entered=true;await gate.promise;});
  for(let i=0;i<30&&!entered;i++)await new Promise(setImmediate);assert.equal(entered,true);
  const publishing=f.publish(result).then(value=>{published=true;return value;});
  await new Promise(setImmediate);assert.equal(published,false);const date=f.local.snapshot().items[0].UserData.LastPlayedDate;
  gate.resolve();await stop;await publishing;assert.equal(f.cold().items[0].UserData.LastPlayedDate,date);assert.equal(f.store.snapshot().phase,'complete');
});
test('a late positive stop immediately before publication is included under the final account lock',async()=>{
  const f=fixture('10.10.0',old),result=await f.scan(),gate=h.deferred();let checking=false;
  f.context.allowed=async()=>{checking=true;await gate.promise;return true;};
  const publishing=f.publish(result);for(let i=0;i<30&&!checking;i++)await new Promise(setImmediate);assert.equal(checking,true);
  A.recordOfflineStop(f.movie,60000,120000);const date=f.local.snapshot().items[0].UserData.LastPlayedDate;
  gate.resolve();await publishing;assert.equal(f.cold().items[0].UserData.LastPlayedDate,date);assert.equal(f.cold().items[0].UserData.PlaybackPositionTicks,600000000);
});
test('episode markers survive acknowledged tracking and update only series viewing time in a fresh catalog',async()=>{
  const f=fixture('10.10.0',old),show={Id:'show',Name:'Show',Type:'Series',UserData:{Played:true,PlaybackPositionTicks:17,LastPlayedDate:old}},season={Id:'season',Name:'Season',Type:'Season',SeriesId:'show'},episode={Id:'episode',Name:'Episode',Type:'Episode',SeriesId:'show',SeasonId:'season',UserData:{Played:false,LastPlayedDate:old}};
  A.snapshot=h.snapshot([show,season,episode]);f.local.saveSnapshot(A.snapshot);
  f.provider(url=>f.response(f.page(url.pathname.endsWith('/Views')||url.pathname.endsWith('/UserViews')?[f.library('tvshows')]:[show,season,episode])));
  const result=await f.scan();A.recordOfflineStop(episode,60000,120000);const position=A.experience.snapshot().positions[0];
  new ExperienceStore(f.local).acknowledgePlayback(position,false);assert.equal(A.experience.snapshot().positions.length,0);
  const date=f.local.snapshot().items.find(i=>i.Id==='show').UserData.LastPlayedDate;assert.notEqual(date,old);
  await f.publish(result);const parent=f.cold().items.find(i=>i.Id==='show');assert.equal(parent.UserData.LastPlayedDate,date);assert.equal(parent.UserData.Played,true);assert.equal(parent.UserData.PlaybackPositionTicks,17);
  assert.ok(A.experience.snapshot().pending.every(x=>x.id!=='show'));
});
test('a prior account with a later date cannot influence current account publication',async()=>{
  const f=fixture('10.10.0',old),foreign=new LocalStore(h.context,{...f.client.session,userId:'foreign-history'});
  foreign.saveSnapshot(h.snapshot([{...f.movie,UserData:{LastPlayedDate:future}}]));const bytes=fs.readFileSync(path.join(foreign.directory,'library.json'));
  const result=await f.scan();await f.publish(result);assert.equal(f.cold().items[0].UserData.LastPlayedDate,old);assert.deepEqual(fs.readFileSync(path.join(foreign.directory,'library.json')),bytes);
});
test('final account experience lock conflict preserves the previous cache and incomplete job',async()=>{
  const f=fixture(),result=await f.scan(),file=path.join(f.local.directory,'library.json'),bytes=fs.readFileSync(file);
  const lock=io.openSync(path.join(f.local.directory,'experience.lock'),io.OpenMode.CREATE|io.OpenMode.READ_WRITE);lock.tryLock(true);
  try{await assert.rejects(f.publish(result),error=>error instanceof CatalogScanDeferred);}finally{io.closeSync(lock);}
  assert.deepEqual(fs.readFileSync(file),bytes);assert.notEqual(f.store.snapshot().phase,'complete');
  await f.publish(result);assert.equal(f.cold().items[0].UserData.LastPlayedDate,recent);
});
for(const code of [13900010,13900034,13900005,'13900010'])test('only declared numeric account-lock busy identities defer '+code+'/'+typeof code,async()=>{
  const f=fixture(),result=await f.scan(),open=io.openSync,file=path.join(f.local.directory,'library.json'),bytes=fs.readFileSync(file);
  io.openSync=(name,...args)=>{const value=open(name,...args);if(name.endsWith('/experience.lock'))value.tryLock=()=>{throw Object.assign(Error('explicit SDK lock failure'),{code});};return value;};
  const busy=typeof code==='number'&&[13900010,13900034].includes(code);
  try{await assert.rejects(f.publish(result),error=>busy?error instanceof CatalogScanDeferred:error instanceof AppFailure&&failureCode(error)==='sync_cache_write_failed'&&error.category==='storage');}finally{io.openSync=open;}
  assert.deepEqual(fs.readFileSync(file),bytes);assert.notEqual(f.store.snapshot().phase,'complete');await f.publish(result);assert.equal(f.cold().items[0].UserData.LastPlayedDate,recent);
});
test('snapshot atomic rename failure cannot claim completion and a later publish retains recency',async()=>{
  const f=fixture(),result=await f.scan(),rename=io.renameSync,file=path.join(f.local.directory,'library.json'),bytes=fs.readFileSync(file);
  io.renameSync=(from,to)=>{if(to===file)throw Error('synthetic history publication disk failure');return rename(from,to);};
  try{await assert.rejects(f.publish(result),error=>error instanceof AppFailure&&failureCode(error)==='catalog_sync_storage_failed'&&error.category==='storage');}finally{io.renameSync=rename;}
  assert.deepEqual(fs.readFileSync(file),bytes);assert.notEqual(f.store.snapshot().phase,'complete');await f.publish(result);assert.equal(f.cold().items[0].UserData.LastPlayedDate,recent);
});
for (const version of ['10.8.9', '10.10.0']) test('typed TV resync keeps authorized cast removal and an acknowledged aliased episode stop ' + version, async () => {
  const f = setup(version);
  const id = n => n.toString(16).padStart(32, '0');
  const alias = n => id(n).replace(/^(........)(....)(....)(....)(............)$/, '$1-$2-$3-$4-$5');
  const person = { Id: id(8), Name: 'Cast', Type: 'Actor', Role: 'Guide' };
  const series = { Id: id(1), Type: 'Series', Name: 'Series', People: [person],
    UserData: { PlayCount: 1, IsFavorite: false, Played: true, PlaybackPositionTicks: 17, LastPlayedDate: old } };
  const season = { Id: id(2), Type: 'Season', SeriesId: id(1), Name: 'Season' };
  const episode = { Id: id(3), Type: 'Episode', SeriesId: id(1), SeasonId: id(2), Name: 'Chapter',
    UserData: { PlayCount: 1, IsFavorite: false, Played: false, PlaybackPositionTicks: 0, LastPlayedDate: old } };
  const library = { Id: id(9), Name: 'TV', Type: 'CollectionFolder', CollectionType: 'tvshows' };
  const calls = [];
  f.provider(url => {
    if (url.pathname.endsWith('Views')) return f.response({ Items: [library], TotalRecordCount: 1, StartIndex: 0 });
    const kind = url.searchParams.get('includeItemTypes');
    assert.equal(url.searchParams.get('limit'), '100');
    calls.push(kind);
    return f.response({ Items: [series, season, episode].filter(item => item.Type === kind), TotalRecordCount: 1, StartIndex: 0 });
  });
  const scan = async () => {
    f.store.prepareTyped(f.RUN, 110, () => true);
    return f.scan();
  };
  await f.publish(await scan());
  const first = f.local.snapshot();
  assert.equal(first.personCache.credits.length, 1);
  await A.removeActorCache(alias(8));
  const removed = f.local.snapshot();
  assert.equal(removed.personCache.credits.length, 0);
  assert.equal(removed.personCache.people.length, 0);
  const { CatalogSyncPhase } = h.load('utils/CatalogSync.ts');
  f.store.request(f.NEXT, 250);
  f.store.update(f.NEXT, state => { state.phase = CatalogSyncPhase.Running; return true; });
  f.store.prepareTyped(f.NEXT, 260, () => true);
  A.experience.beginCatalog(f.NEXT);
  const { Scanner } = require('./catalog-resume-fixture.cjs');
  const staged = await Scanner.scan(f.client, f.store, f.NEXT, f.context);
  const routed = { ...episode, Id: alias(3), SeriesId: alias(1), SeasonId: alias(2) };
  await A.reportPlaybackStop(f.client, routed, 78000, 120000, async () => {
    assert.equal(f.local.experience().positions[0].id, id(3));
  });
  assert.equal(f.local.experience().positions.length, 0);
  const stop = f.local.snapshot().items.find(i => i.Id === id(3)).UserData.LastPlayedDate;
  assert.ok(Date.parse(stop) > Date.parse(old));
  await f.publish(staged);
  const cold = new LocalStore(h.context, f.client.session).snapshot();
  assert.deepEqual(calls, ['Series', 'Season', 'Episode', 'Series', 'Season', 'Episode']);
  assert.equal(cold.personCache.credits.length, 0);
  assert.equal(cold.personCache.people.length, 0);
  assert.deepEqual(cold.personCache.fingerprints, first.personCache.fingerprints);
  assert.deepEqual(Array.from(cold.memberships[0].itemIds), [id(1), id(2), id(3)]);
  const [parent, middle, child] = cold.items;
  assert.equal(parent.People[0].Role, 'Guide');
  assert.equal(parent.UserData.Played, true);
  assert.equal(parent.UserData.PlaybackPositionTicks, 17);
  assert.equal(parent.UserData.LastPlayedDate, stop);
  assert.equal(middle.UserData?.LastPlayedDate, undefined);
  assert.equal(child.UserData.PlaybackPositionTicks, 780000000);
  assert.equal(child.UserData.LastPlayedDate, stop);
  assert.equal(f.local.experience().pending.length, 0);
});
(async()=>{for(const[name,run]of tests){await run();console.log('PASS '+name);}console.log(`${tests.length} catalog playback history regressions passed. Real isolated files with HTTP/SDK fixtures; native cross-process locking and real Jellyfin remain separate.`);})().catch(error=>{console.error(error);process.exitCode=1});
