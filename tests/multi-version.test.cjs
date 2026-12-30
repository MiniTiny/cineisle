// Actual download/storage/playback services over real temp files. Transfer/HTTP are explicit platform fixtures.
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const h=require('./feature-regression.test.cjs');
const {AppService:A}=h.load('service/AppService.ets'),{validDownloads}=h.load('utils/Cache.ts');
const {downloadKey}=h.load('utils/DownloadIdentity.ts');
const tests=[],test=(n,f)=>tests.push([n,f]),M=1024*1024;
const sources=[{Id:'a',Name:'1080p',Container:'mp4',Size:1024,MediaStreams:[{Type:'Subtitle',Index:7,IsExternal:true,Codec:'srt'}]},{Id:'b',Name:'720p',Container:'mp4',Size:2048,MediaStreams:[{Type:'Subtitle',Index:7,IsExternal:true,Codec:'srt'}]}];
const item=(id='movie')=>({...h.film(id),CanDownload:true,MediaSources:sources});
let made=[],client;
const wait=()=>new Promise(setImmediate);
function setup(){h.reset();require('./download-platform.cjs').install(h.platform);made=[];client=h.activate();client.detail=async id=>item(id);client.playbackInfo=async()=>({MediaSources:sources});client.subtitle=async(_id,source)=>`1\n00:00:01,000 --> 00:00:02,000\n${source} subtitle\n`;client.stream=(id,source)=>`https://example.invalid/${id}/${source}`;Object.assign(h.platform.get('@ohos.request'),{SESSION_SUCCESSFUL:8,SESSION_FAILED:9,downloadFile:async(_context,options)=>{const task={options,handlers:{},deleted:false,on(n,f){this.handlers[n]=f},async delete(){this.deleted=true;return true},async getTaskInfo(){return {downloadId:1,downloadedBytes:3,downloadTotalBytes:10,status:0}}};fs.writeFileSync(options.filePath,options.url);made.push(task);return task}});}
const find=(source,id='movie')=>A.downloads.find(r=>r.id===id&&r.mediaSourceId===source);
const task=r=>made.find(t=>t.options.filePath===r.path);
const complete=r=>task(r).handlers.complete();
async function pair(){await Promise.all([A.download(item(),'a'),A.download(item(),'b')]);return [find('a'),find('b')];}
function legacy(source){const r={id:'movie',item:item(),mediaSourceId:source,path:path.join(A.local.directory,'movie.mp4'),state:'complete',progress:1,subtitles:[{index:7,title:'old',language:'',path:path.join(A.local.directory,'movie.subtitle-7.srt'),state:'ready'}]};fs.writeFileSync(r.path,'legacy');fs.writeFileSync(r.subtitles[0].path,'1\n00:00:01,000 --> 00:00:02,000\nlegacy\n');A.downloads=[r];A.local.saveDownloads([r]);return r;}
test('concurrent versions own separate video, same-index subtitle, task and persisted identities',async()=>{const [a,b]=await pair();assert.equal(A.downloads.length,2);assert.notEqual(a.path,b.path);assert.notEqual(a.subtitles[0].path,b.subtitles[0].path);assert.notEqual(downloadKey(a),downloadKey(b));assert.equal(A.tasks.size,2);assert.match(fs.readFileSync(a.subtitles[0].path,'utf8'),/a subtitle/);assert.match(fs.readFileSync(b.subtitles[0].path,'utf8'),/b subtitle/);assert.equal(validDownloads(A.local.downloads(),A.local.directory),true);assert.ok(!fs.readFileSync(path.join(A.local.directory,'downloads.json'),'utf8').includes('https://'));});
test('the same source is admitted only once under concurrent requests',async()=>{const results=await Promise.allSettled([A.download(item(),'a'),A.download(item(),'a')]);assert.equal(results.filter(v=>v.status==='fulfilled').length,1);assert.match(results.find(v=>v.status==='rejected').reason.message,/download_exists/);assert.equal(made.length,1);assert.equal(A.downloads.length,1);});
test('source progress, completion and failure cannot update a sibling version',async()=>{const [a,b]=await pair();task(a).handlers.progress(80,100);assert.equal(a.progress,.8);assert.equal(b.progress,0);task(a).handlers.fail(4);assert.equal(a.state,'failed');assert.equal(b.state,'downloading');complete(b);assert.equal(b.state,'complete');assert.equal(A.tasks.size,0);});
test('removing one version preserves its sibling files, subtitle, record and active task',async()=>{const [a,b]=await pair(),old=task(a);await A.removeDownload(a);assert.equal(fs.existsSync(a.path),false);assert.equal(fs.existsSync(a.subtitles[0].path),false);assert.equal(fs.existsSync(b.path),true);assert.equal(fs.existsSync(b.subtitles[0].path),true);assert.equal(A.tasks.get(downloadKey(b)),task(b));old.handlers.complete();old.handlers.fail(3);old.handlers.progress(100,100);assert.deepEqual(A.downloads,[b]);assert.equal(b.state,'downloading');assert.equal(A.local.downloads().length,1);});
test('explicit offline source and the clicked download route select the corresponding bytes and subtitle',async()=>{const [a,b]=await pair();complete(a);complete(b);client.playbackInfo=async()=>{throw Error('unexpected HTTP')};const route=await A.playback(item(),'b',true);assert.equal(route.filePath,b.path);assert.equal(route.mediaSourceId,'b');assert.equal(route.subtitles[0].path,b.subtitles[0].path);assert.equal(A.downloadPlayback(a).filePath,a.path);assert.equal((await A.playback(item(),'',true)).filePath,a.path);await assert.rejects(A.playback(item(),'absent',true),/next_not_downloaded/);});
test('legacy source-less files remain playable and independently removable beside a new version',async()=>{const old=legacy(undefined);await A.download(item(),'b');const b=find('b');complete(b);assert.equal(validDownloads(A.local.downloads(),A.local.directory),true);assert.equal(A.downloadPlayback(old).filePath,old.path);assert.equal(fs.readFileSync(old.path,'utf8'),'legacy');await A.removeDownload(b);assert.equal(fs.existsSync(old.path),true);assert.equal(fs.existsSync(old.subtitles[0].path),true);});
test('legacy records with a known source still deduplicate that source without moving files',async()=>{const old=legacy('a');await assert.rejects(A.download(item(),'a'),/download_exists/);assert.equal(made.length,0);assert.equal(A.local.downloads()[0].path,old.path);});
test('cold account preparation retains both complete versions and source-specific sidecars',async()=>{const [a,b]=await pair();complete(a);complete(b);const expected=[a.path,b.path];h.activate();assert.deepEqual(A.downloads.map(r=>r.path),expected);assert.equal(A.downloads[1].sourceName,'720p');assert.equal((await A.playback(item(),'b',true)).subtitles[0].path,b.subtitles[0].path);});
test('stale records cannot play or remove another account download',async()=>{const [a]=await pair();complete(a);h.activate('other');assert.throws(()=>A.downloadPlayback(a),/login_required/);await assert.rejects(A.removeDownload(a),/login_required/);assert.equal(fs.existsSync(a.path),true);});
test('failed cancellation retains both versions and their files',async()=>{const [a,b]=await pair();task(a).delete=async()=>false;await assert.rejects(A.removeDownload(a),/cancel_download_failed/);assert.equal(A.downloads.length,2);assert.equal(fs.existsSync(a.path),true);assert.equal(A.tasks.get(downloadKey(b)),task(b));});
test('retry creates only the failed source with fresh paths and ignores callbacks of its old task',async()=>{const [a,b]=await pair(),old=task(a);old.handlers.fail(1);complete(b);await A.retryDownload(a);const next=find('a');assert.notEqual(next.path,a.path);assert.equal(find('b'),b);assert.equal(fs.existsSync(b.path),true);old.handlers.complete();old.handlers.fail(4);assert.equal(next.state,'downloading');assert.equal(A.tasks.get(downloadKey(next)),task(next));});
test('a removed selected source fails retry without deleting or replacing it with another version',async()=>{const [a,b]=await pair();task(a).handlers.fail(1);client.detail=async()=>({...item(),MediaSources:[sources[1]]});client.playbackInfo=async()=>({MediaSources:[sources[1]]});await assert.rejects(A.retryDownload(a),/no_download_source/);assert.equal(find('a'),a);assert.equal(find('b'),b);assert.equal(fs.existsSync(a.path),true);});
test('a failed retry admission restores its failed record even when a sibling version exists',async()=>{const [a,b]=await pair();task(a).handlers.fail(1);client.playbackInfo=async()=>{throw Error('network_failed')};await assert.rejects(A.retryDownload(a),/network_failed/);assert.equal(find('a'),a);assert.equal(a.state,'failed');assert.equal(find('b'),b);});
test('capacity reservation counts other active sources of the same media',async()=>{client.playbackInfo=async()=>({MediaSources:sources.map(s=>({...s,Size:20*M,MediaStreams:[]}))});h.platform.get('@ohos.file.statvfs').getFreeSize=async()=>35*M;await A.download(item(),'a');await assert.rejects(A.download(item(),'b'),/download_space_insufficient/);
 assert.equal(A.downloads.length,2);assert.equal(made.length,1);assert.equal(find('a').state,'downloading');
 assert.equal(find('b').state,'failed');assert.equal(find('b').failure,'download_space_insufficient');
 assert.equal(A.local.downloads().find(r=>r.mediaSourceId==='b').path,find('b').path);});
test('queued second versions wait for a slot without replacing an existing source',async()=>{for(const id of ['movie','two','three','four'])await A.download(item(id),'a');await A.batchDownload([item()],'b');assert.equal(A.downloads.filter(r=>r.state==='queued').length,1);complete(find('a'));for(let i=0;i<12&&find('b')?.state!=='downloading';i++)await wait();assert.equal(find('a').state,'complete');assert.equal(find('b').state,'downloading');assert.equal(A.downloads.length,5);assert.equal(validDownloads(A.local.downloads(),A.local.directory),true);});
test('video polling updates each path-owned task independently',async()=>{const [a,b]=await pair();task(a).getTaskInfo=async()=>({downloadId:3,downloadedBytes:10,downloadTotalBytes:10,status:8});await A.pollDownloads();assert.equal(a.state,'complete');assert.equal(b.state,'downloading');assert.equal(b.progress,.3);assert.equal(A.tasks.has(downloadKey(a)),false);assert.equal(A.tasks.has(downloadKey(b)),true);});
test('reused file identity is rejected before transfer rather than overwriting a sibling',async()=>{const util=h.platform.get('@ohos.util'),native=util.generateRandomUUID;util.generateRandomUUID=()=> '12345678-1234-1234-1234-123456789abc';try{await A.download(item(),'a');await assert.rejects(A.download(item(),'b'),/download_create_failed/);assert.equal(made.length,1);}finally{util.generateRandomUUID=native;}});
test('cache validator rejects duplicate sources, aliased file IDs and sibling subtitle paths',async()=>{const [a,b]=await pair();const copy=v=>JSON.parse(JSON.stringify(v));for(const mutate of [r=>r[1].mediaSourceId='a',r=>r[1].fileId=r[0].fileId,r=>r[1].path=r[0].path,r=>r[1].subtitles[0].path=r[0].subtitles[0].path,r=>r[1].path='/tmp/outside.mp4']){const values=copy([a,b]);mutate(values);assert.equal(validDownloads(values,A.local.directory),false);}assert.equal(validDownloads([a,b],A.local.directory),true);});
test('offline detail selects a concrete local record, including legacy source-less identity',async()=>{const old=legacy(undefined);await A.download(item(),'b');const b=find('b');complete(b);const route=await A.detailPlayback(item(),'',true,false,b.path);assert.equal(route.filePath,b.path);const legacyRoute=await A.detailPlayback(item(),'',true,false,old.path);assert.equal(legacyRoute.filePath,old.path);await assert.rejects(A.detailPlayback(item(),'',true,false,'not-a-current-path'),/next_not_downloaded/);});
test('offline episode continuation prefers the same version name without requiring equal source IDs',async()=>{const ep=n=>({...item('ep-'+n),Type:'Episode',SeriesId:'series',SeasonId:'season',IndexNumber:n,ParentIndexNumber:1});const originalDetail=client.detail;client.detail=async id=>id==='series'?{Id:'series',Name:'Series',Type:'Series'}:id==='season'?{Id:'season',Name:'Season',Type:'Season',SeriesId:'series',IndexNumber:1}:originalDetail(id);for(const n of [1,2]){client.playbackInfo=async()=>({MediaSources:sources.map(s=>({...s,Id:n===2?s.Id+'2':s.Id}))});for(const source of ['a','b']){const selected=n===2?source+'2':source;await A.download(ep(n),selected);complete(find(selected,'ep-'+n));}}A.snapshot=h.snapshot([ep(1),ep(2)]);const current=A.downloadPlayback(find('b','ep-1'));const next=await A.nextPlayback(current);assert.equal(next.filePath,find('b2','ep-2').path);assert.equal(next.mediaSourceId,'b2');});
test('current media playback permissions still block a matching downloaded source',async()=>{const [a]=await pair();complete(a);await assert.rejects(A.playback({...item(),PlayAccess:'None'},'a',true),/play_not_allowed/);});
test('native agent tasks and cold restoration preserve independent version identities',async()=>{const request=h.platform.get('@ohos.request'),created=[],removed=[],State={RUNNING:1,COMPLETED:2,FAILED:3,STOPPED:4,REMOVED:5};h.capabilities.add('SystemCapability.Request.FileTransferAgent');request.agent={State,Action:{DOWNLOAD:1},Mode:{BACKGROUND:1},Network:{ANY:1,WIFI:2},async create(_context,options){const task={tid:String(created.length+1),handlers:{},options,on(n,f){this.handlers[n]=f},async start(){}};fs.writeFileSync(options.saveas,'native synthetic');created.push(task);return task},async show(id){return {progress:{state:State.RUNNING,sizes:[100],processed:Number(id)*10}}},async getTask(_context,id){return created.find(t=>t.tid===id)},async remove(id){removed.push(id)}};const [a,b]=await pair();assert.notEqual(a.agentId,b.agentId);h.activate();await A.restoreDownloads();assert.deepEqual(A.downloads.map(r=>r.progress),[.1,.2]);const restoredB=find('b');created[1].handlers.completed({state:State.COMPLETED,sizes:[100],processed:100});assert.equal(restoredB.state,'complete');await A.removeDownload(find('a'));assert.deepEqual(removed,['1']);assert.equal(fs.existsSync(restoredB.path),true);});
// Last-source eviction is per account and per media identity, never per filename prefix.
const { IntroRepository } = h.load('service/IntroRepository.ets');
const { TrickplayRepository } = h.load('service/TrickplayRepository.ets');
const { bif } = require('./bif-fixture.cjs');
const io = h.platform.get('@ohos.file.fs');
const segment = { start: 10000, end: 30000, show: 5000, hide: 25000 };
const preview = (local, id) => path.join(local.directory, 'trickplay-v1', id + '.bif');
function seed(local, ids) {
  fs.mkdirSync(path.dirname(preview(local, ids[0])), { recursive: true });
  for (const id of ids) fs.writeFileSync(preview(local, id), Buffer.from(bif()));
  local.saveIntros(ids.map((id, i) => ({ id, touched: 100 + i, segment })));
}
function cached(local, ids) {
  assert.deepEqual(Array.from(local.intros(), entry => entry.id), ids);
  for (const id of ids) assert.deepEqual(fs.readFileSync(preview(local, id)), Buffer.from(bif()));
}
function repositories() {
  require('./poster-platform.cjs').install(h);
  A.intros = new IntroRepository();
  A.trickplays = new TrickplayRepository();
}
test('only the last source retires account-local intro and BIF, including equivalent UUID spellings', async () => {
  repositories();
  const id = 'deadbeef000040008000000000000001', alias = 'DEADBEEF-0000-4000-8000-000000000001';
  const other = 'deadbeef000040008000000000000002';
  await A.download(item(id), 'a');
  await A.download(item(alias), 'b');
  const a = find('a', id), b = find('b', alias);
  complete(a); complete(b);
  const local = A.local, ids = [id, alias, other];
  seed(local, ids);
  const files = [id + '.bif.old', other + '.part', 'unrelated.txt'];
  const dir = path.dirname(preview(local, id));
  for (const name of [...files, alias + '.part']) fs.writeFileSync(path.join(dir, name), 'partial');
  const second = A.prepareClient(new (h.load('service/JellyfinClient.ets').JellyfinClient)(
    { ...client.session, userId: 'other' }, '10.10.0')).local;
  seed(second, ids);
  await A.removeDownload(a);
  cached(local, ids);
  assert.ok(fs.existsSync(b.path));
  assert.ok(await A.intros.load(client, local, id, true, () => true).result);
  assert.ok(await A.trickplay(alias, true, () => true).result);
  await A.removeDownload(b);
  h.activate();
  assert.equal(A.downloads.length, 0);
  cached(A.local, [other]);
  cached(second, ids);
  for (const key of [id, alias]) assert.ok(!fs.existsSync(preview(A.local, key)));
  assert.ok(!fs.existsSync(path.join(dir, alias + '.part')));
  for (const name of files) assert.equal(fs.readFileSync(path.join(dir, name), 'utf8'), 'partial');
  assert.equal(await A.trickplay(id, true, () => true).result, undefined);
  assert.equal(await A.intros.load(A.client, A.local, alias, true, () => true).result, undefined);
});
for (const fault of ['short write', 'fsync', 'rename']) test('failed index ' + fault + ' preserves both versions and subtitles on disk and in memory', async () => {
  const [a, b] = await pair();
  complete(a); complete(b);
  repositories();
  seed(A.local, ['movie']);
  b.item.Name = '海岛 · Å';
  A.local.saveDownloads(A.downloads);
  const files = [a.path, b.path, a.subtitles[0].path, b.subtitles[0].path, path.join(A.local.directory, 'downloads.json')];
  const bytes = files.map(p => fs.readFileSync(p));
  const { writeSync, fsyncSync, renameSync } = io;
  const reject = () => { throw Object.assign(Error('file failure in a private path'), { code: 13900005 }); };
  try {
    if (fault === 'short write') io.writeSync = fd => writeSync(fd, '[');
    if (fault === 'fsync') io.fsyncSync = reject;
    if (fault === 'rename') io.renameSync = reject;
    await assert.rejects(A.removeDownload(a), { message: 'sync_cache_write_failed',
      failureCode: 'sync_cache_write_failed', category: 'storage' });
  } finally { Object.assign(io, { writeSync, fsyncSync, renameSync }); }
  assert.ok(A.downloads.includes(a) && A.downloads.includes(b));
  assert.deepEqual(files.map(p => fs.readFileSync(p)), bytes);
  cached(A.local, ['movie']);
  h.activate();
  assert.equal(A.downloads.length, 2);
  await A.removeDownload(find('a'));
  assert.equal(A.local.downloads()[0].item.Name, '海岛 · Å');
  assert.ok(!fs.existsSync(a.path) && !fs.existsSync(a.subtitles[0].path));
  cached(A.local, ['movie']);
});
for (const failure of ['video', 'subtitle', 'final index']) {
  test('removal can resume after losing all further index writes at ' + failure, async () => {
    const [a, b] = await pair();
    complete(a); complete(b);
    const subtitle = a.subtitles[0].path, sibling = [b.path, b.subtitles[0].path];
    const before = sibling.map(file => fs.readFileSync(file));
    const index = path.join(A.local.directory, 'downloads.json');
    const { unlinkSync, renameSync } = io;
    let atUnlink, blocked = false;
    const unavailable = () => { throw Object.assign(Error('private storage unavailable'), { code: 13900005 }); };
    try {
      io.unlinkSync = file => {
        if (file === a.path) {
          atUnlink = JSON.parse(fs.readFileSync(index, 'utf8'));
          blocked = true;
          if (failure === 'video') unavailable();
        }
        if (file === subtitle && failure === 'subtitle') unavailable();
        unlinkSync(file);
      };
      io.renameSync = (from, to) => {
        if (blocked && to === index) unavailable();
        renameSync(from, to);
      };
      await assert.rejects(A.removeDownload(a), { failureCode: 'sync_cache_write_failed', category: 'storage' });
    } finally { Object.assign(io, { unlinkSync, renameSync }); }
    assert.ok(atUnlink.some(r => r.path === a.path && r.subtitles[0].path === subtitle));
    assert.equal(a.state, failure === 'video' ? 'complete' : 'missing');
    assert.equal(fs.existsSync(a.path), failure === 'video');
    assert.equal(fs.existsSync(subtitle), failure !== 'final index');
    h.activate('other');
    assert.equal(A.downloads.length, 0);
    h.activate();
    const recovered = find('a');
    assert.equal(recovered.path, a.path);
    assert.equal(recovered.state, a.state);
    assert.equal(recovered.subtitles[0].path, subtitle);
    assert.equal(fs.existsSync(subtitle), failure !== 'final index');
    await A.removeDownload(recovered);
    assert.ok(!fs.existsSync(a.path) && !fs.existsSync(subtitle));
    assert.deepEqual(Array.from(A.local.downloads(), r => r.path), [b.path]);
    assert.deepEqual(sibling.map(file => fs.readFileSync(file)), before);
  });
}
test('legacy records release only exact opaque media names after a recoverable unlink error', async () => {
  repositories();
  const r = legacy(undefined);
  // Some hosts alias filenames that differ only by case. Seed one file spelling and both metadata keys.
  seed(A.local, ['Movie', 'movie2']);
  A.local.saveIntros([...A.local.intros(), { id: 'movie', touched: 102, segment }]);
  const unlink = io.unlinkSync;
  try {
    io.unlinkSync = file => { if (file === r.path) throw Error('video busy'); unlink(file); };
    await assert.rejects(A.removeDownload(r), /video busy/);
  } finally { io.unlinkSync = unlink; }
  assert.ok(A.downloads.includes(r));
  assert.equal(A.local.downloads()[0].path, r.path);
  assert.ok(fs.existsSync(r.path));
  assert.ok(fs.existsSync(r.subtitles[0].path));
  assert.deepEqual(Array.from(A.local.intros(), entry => entry.id), ['Movie', 'movie2', 'movie']);
  await A.removeDownload(r);
  cached(A.local, ['Movie', 'movie2']);
  assert.deepEqual(fs.readdirSync(path.dirname(preview(A.local, 'movie'))).sort(), ['Movie.bif', 'movie2.bif']);
});
test('a delayed BIF save cannot republish a retired download after disk cleanup', async () => {
  repositories();
  const r = legacy('a'), local = A.local;
  const gate = h.deferred(), entered = h.deferred(), rename = io.rename;
  client.trickplay = () => ({ result: Promise.resolve(bif()), cancel() {} });
  const stillOwned = () => A.downloads.includes(r);
  io.rename = async (...args) => { entered.resolve(); await gate.promise; return rename(...args); };
  try {
    const ticket = A.trickplays.load(client, local, 'movie', false, stillOwned, work => work());
    await Promise.race([entered.promise, ticket.result.then(() => { throw Error('BIF never reached disk rename'); })]);
    const removal = A.removeDownload(r);
    await wait();
    gate.resolve();
    await Promise.all([ticket.result, removal]);
    assert.ok(!fs.existsSync(preview(local, 'movie')));
    assert.equal(A.local.downloads().length, 0);
  } finally { gate.resolve(); io.rename = rename; }
});
test('an intervening new source keeps the shared preview during delayed eviction', async () => {
  repositories();
  const r = legacy('a'), local = A.local, gate = h.deferred(), entered = h.deferred();
  seed(local, ['movie']);
  const listFile = io.listFile;
  io.listFile = async dir => { const names = await listFile(dir); entered.resolve(); await gate.promise; return names; };
  try {
    const removal = A.removeDownload(r);
    await Promise.race([entered.promise, removal.then(() => { throw Error('preview cleanup did not inspect the cache'); })]);
    const replacement = { ...r, mediaSourceId: 'b' };
    A.downloads = [replacement];
    local.saveDownloads([replacement]);
    seed(local, ['movie']);
    gate.resolve();
    await removal;
    cached(local, ['movie']);
    assert.equal(local.downloads()[0].mediaSourceId, 'b');
  } finally { gate.resolve(); io.listFile = listFile; }
});
test('a sidecar unlink failure keeps a missing row instead of advertising a deleted video', async () => {
  repositories();
  const r = legacy('a'), file = r.subtitles[0].path, unlink = io.unlinkSync;
  seed(A.local, ['movie']);
  try {
    io.unlinkSync = p => { if (p === file) throw Error('subtitle busy'); unlink(p); };
    await assert.rejects(A.removeDownload(r), /subtitle busy/);
  } finally { io.unlinkSync = unlink; }
  assert.equal(r.state, 'missing');
  assert.equal(A.local.downloads()[0].state, 'missing');
  assert.ok(!fs.existsSync(r.path) && fs.existsSync(file));
  cached(A.local, ['movie']);
  h.activate();
  await A.removeDownload(A.downloads[0]);
  assert.equal(A.local.downloads().length, 0);
  assert.ok(!fs.existsSync(file));
});
test('changing accounts while preview eviction is pending cannot touch the new owner', async () => {
  repositories();
  const r = legacy('a'), local = A.local;
  seed(local, ['movie']);
  const gate = h.deferred(), entered = h.deferred(), list = io.listFile;
  io.listFile = async dir => { const names = await list(dir); entered.resolve(); await gate.promise; return names; };
  try {
    const removal = A.removeDownload(r);
    await Promise.race([entered.promise, removal.then(() => { throw Error('missing preview cleanup'); })]);
    h.activate('second');
    const sibling = legacy('a');
    seed(A.local, ['movie']);
    gate.resolve();
    await removal;
    assert.deepEqual(A.downloads, [sibling]);
    assert.ok(fs.existsSync(sibling.path));
    cached(A.local, ['movie']);
    assert.ok(fs.existsSync(preview(local, 'movie')));
  } finally { gate.resolve(); io.listFile = list; }
});
test('an optional BIF unlink failure does not undo removal and unrelated previews remain intact', async () => {
  repositories();
  const r = legacy('a'), unlink = io.unlink;
  seed(A.local, ['movie', 'other']);
  const warnings = [], warn = console.warn;
  try {
    console.warn = s => warnings.push(s);
    io.unlink = async p => { if (p === preview(A.local, 'movie')) throw Error('locked'); await unlink(p); };
    await A.removeDownload(r);
  } finally { io.unlink = unlink; console.warn = warn; }
  assert.deepEqual(warnings, ['trickplay_cache_cleanup_failed']);
  assert.equal(A.local.downloads().length, 0);
  assert.ok(!fs.existsSync(r.path));
  cached(A.local, ['other']);
});
test('replacing a failed source keeps the shared intro and BIF while the replacement is active', async () => {
  repositories();
  const r = legacy('a');
  r.state = 'failed';
  A.local.saveDownloads([r]);
  seed(A.local, ['movie']);
  await A.retryDownload(r);
  assert.equal(find('a').state, 'downloading');
  assert.notEqual(find('a').path, r.path);
  assert.ok(!fs.existsSync(r.path));
  cached(A.local, ['movie']);
});
test('throwing intro storage does not suppress preview cleanup or reject a committed removal', async () => {
  repositories();
  const r = legacy('a'), local = A.local;
  seed(local, ['movie', 'movie2']);
  local.saveIntros = () => { throw Error('optional cache full'); };
  const warnings = [], warn = console.warn;
  try {
    console.warn = s => warnings.push(s);
    await A.removeDownload(r);
  } finally { console.warn = warn; }
  assert.deepEqual(warnings, ['intro_cache_cleanup_failed']);
  assert.equal(local.downloads().length, 0);
  assert.equal(fs.existsSync(r.path), false);
  assert.equal(fs.existsSync(preview(local, 'movie')), false);
  assert.deepEqual(Array.from(local.intros(), entry => entry.id), ['movie', 'movie2']);
  assert.ok(fs.existsSync(preview(local, 'movie2')));
});
(async()=>{try{for(const [name,fn] of tests){setup();await fn();console.log('PASS '+name)}console.log(tests.length+' multi-version regressions passed. Native transfers, HTTP and file URI APIs are fixtures; no real decode or Jellyfin acceptance.')}finally{fs.rmSync(h.directory,{recursive:true,force:true})}})().catch(e=>{console.error(e);process.exitCode=1});
