// Real AppService/LocalStore and isolated files; native task APIs are explicit fixtures.
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const h=require('./feature-regression.test.cjs'),{AppService:A}=h.load('service/AppService.ets');
const {DownloadedMedia:D}=h.load('service/DownloadedMedia.ets'),{completedDownloads}=h.load('utils/DownloadAvailability.ts');
const io=h.platform.get('@ohos.file.fs'),api=h.platform.get('@ohos.request');
const tests=[],test=(name,run)=>tests.push([name,run]);let writes=[],publish;
function record(id='movie',fileId,source='main'){
 const r={id,item:{Id:id,Name:id,Type:id==='episode'?'Episode':'Movie'},state:'complete',progress:1,mediaSourceId:source};
 if(fileId)r.fileId=fileId;r.path=path.join(A.local.directory,fileId?'download-'+fileId+'.mp4':id+'.mp4');return r;
}
function present(r){fs.writeFileSync(r.path,'isolated availability fixture, not a decode sample');return r;}
for (const type of ['Movie', 'Episode']) {
 test(type + ' completed versions show measured sizes and independently lose and regain playback', () => {
  const { render, flat } = require('./brand-forms.test.cjs');
  const id = type === 'Movie' ? 'movie' : 'episode';
  const a = record(id, 'a'.repeat(32), 'one'), b = record(id, 'b'.repeat(32), 'two');
  for (const r of [a, b]) {
   r.subtitleState = 'ready';
   if (type === 'Episode') Object.assign(r.item, { SeriesId: 'show', SeasonId: 'season', IndexNumber: 1 });
  }
  b.expectedSize = 65536;
  fs.writeFileSync(a.path, Buffer.alloc(37));
  fs.writeFileSync(b.path, Buffer.alloc(81));
  A.local.saveDownloads([a, b]);
  refresh([a, b]);
  const ui = render('Downloads', { records: [a, b], category: 'complete', categoryChosen: true, visible: true,
   seriesId: type === 'Episode' ? 'show' : '', seasonId: type === 'Episode' ? 'season' : '', client: A.client, appService: A });
  const p = ui.view;
  const nodes = () => flat(ui.roots);
  const texts = () => nodes().filter(n => n.type === 'Text').map(n => n.args[0]);
  const buttons = key => nodes().filter(n => n.type === 'Button' && n.attrs.accessibilityText?.[0] === 'app.string.' + key);
  const play = () => buttons('play').map(n => n.attrs.enabled[0]);
  const draw = () => { ui.roots.length = 0; p.initialRender(); };
  assert.ok(texts().includes('37 B') && texts().includes('81 B'), 'each completed file has its own measured length');
  assert.ok(!texts().includes('app.string.download_size_unknown'));
  assert.deepEqual(play(), [true, true]);
  A.subscribeDownloads(p.changed);
  p.changed();
  const key = () => p.rowKey(p.visibleRows()[0]);
  const start = key(), revision = p.recordsRevision;
  fs.unlinkSync(b.path);
  A.refreshDownloadedMedia();
  assert.equal(p.recordsRevision, revision + 1);
  assert.notEqual(key(), start);
  assert.deepEqual(latest(), [id]);
  draw();
  assert.ok(texts().includes('37 B') && !texts().includes('81 B'));
  assert.equal(texts().filter(t => t === 'app.string.download_complete').length, 1);
  assert.equal(texts().filter(t => t === 'app.string.next_not_downloaded').length, 1);
  assert.deepEqual(play(), [true, false]);
  assert.equal(buttons('media_detail').length, 2);
  assert.equal(buttons('remove_download').length, 2);
  assert.deepEqual(A.local.downloads().map(r => r.state), ['complete', 'complete']);
  fs.writeFileSync(b.path, Buffer.alloc(117));
  A.refreshDownloadedMedia();
  draw();
  assert.ok(texts().includes('117 B'));
  assert.deepEqual(play(), [true, true]);
  assert.equal(p.category, 'complete');
  assert.equal(p.recordsRevision, revision + 2);
  A.refreshDownloadedMedia();
  assert.equal(p.recordsRevision, revision + 2);
  A.unsubscribeDownloads(p.changed);
 });
}
test('per-file observations share badge reads and never expose another account or invalid path', () => {
 const a = present(record()), dir = A.local.directory;
 const stat = io.statSync;
 let probes = 0, notices = 0;
 io.statSync = path => { probes++; return stat(path); };
 try {
  refresh([a]);
  assert.equal(probes, 1);
  const listener = () => notices++;
  A.subscribeDownloads(listener);
  assert.equal(probes, 2);
  assert.equal(notices, 0);
  assert.equal(D.measuredBytes(a, dir), fs.statSync(a.path).size);
  assert.notEqual(D.measuredBytes(a, dir + '-other'), fs.statSync(a.path).size);
  assert.notEqual(D.measuredBytes({ ...a, mediaSourceId: 'other' }, dir), fs.statSync(a.path).size);
  for (let i = 0; i < 8; i++) { A.notifyDownloads(); D.measuredBytes(a, dir); }
  assert.equal(probes, 2);
  assert.equal(notices, 8);
  fs.writeFileSync(a.path, Buffer.alloc(1048576));
  A.refreshDownloadedMedia();
  assert.equal(notices, 9);
  assert.equal(D.measuredBytes(a, dir), 1048576);
  fs.writeFileSync(a.path, '');
  A.refreshDownloadedMedia();
  assert.equal(D.measuredBytes(a, dir), 0);
  fs.unlinkSync(a.path);
  fs.mkdirSync(a.path);
  A.refreshDownloadedMedia();
  assert.equal(D.measuredBytes(a, dir), 0);
  fs.rmdirSync(a.path);
  present(a);
  A.refreshDownloadedMedia();
  D.unbind(publish);
  assert.equal(D.measuredBytes(a, dir), undefined);
 } finally { io.statSync = stat; }
});
function latest(){return writes.at(-1);}
function refresh(records){A.downloads=records;A.refreshDownloadedMedia();}
test('only complete records count, independently of progress and partial file presence',()=>{
 for(const state of ['queued','downloading','failed','interrupted','missing']){const r=present(record());r.state=state;r.progress=1;refresh([r]);assert.deepEqual(latest(),[],state);}
 const r=present(record());r.progress=0;refresh([r]);assert.deepEqual(latest(),['movie']);
});
test('missing paths and directories never count as downloaded videos',()=>{
 const r=record();refresh([r]);assert.deepEqual(latest(),[]);fs.mkdirSync(r.path);A.refreshDownloadedMedia();assert.deepEqual(latest(),[]);
});
test('an emptied file loses its badge and cannot play or survive a cold restore as complete',()=>{
 const r=present(record());A.local.saveDownloads([r]);refresh([r]);assert.deepEqual(latest(),['movie']);
 fs.truncateSync(r.path,0);
 assert.throws(()=>A.downloadPlayback(r),/next_not_downloaded/);
 A.refreshDownloadedMedia();assert.deepEqual(latest(),[]);
 h.activate('a');const saved=A.local.downloads()[0];
 assert.equal(saved.state,'missing');assert.equal(saved.progress,0);assert.equal(fs.statSync(r.path).size,0);
});
test('one nonempty version keeps the badge and plays independently of an empty sibling',()=>{
 const empty=record('movie','a'.repeat(32)),other=record('movie','b'.repeat(32),'other');
 fs.writeFileSync(empty.path,'');fs.writeFileSync(other.path,'x');refresh([empty,other]);
 assert.deepEqual(latest(),['movie']);assert.throws(()=>A.downloadPlayback(empty),/next_not_downloaded/);
 assert.equal(A.downloadPlayback(other).filePath,other.path);
});
test('path traversal,foreign account,wrong identity and invalid subtitle paths cannot set a badge',()=>{
 const good=present(record()),b={...A.client.session,userId:'b'},foreign=new (h.load('service/LocalStore.ets').LocalStore)(h.context,b);const other=path.join(foreign.directory,'movie.mp4');fs.writeFileSync(other,'foreign');
 for(const r of [{...good,path:other},{...good,path:A.local.directory+'/../movie.mp4'},{...good,id:'other'},{...good,subtitles:[{index:1,title:'t',language:'sv',state:'ready',path:other}]}]){refresh([r]);assert.deepEqual(latest(),[]);}
 refresh([good]);assert.deepEqual(latest(),['movie']);
});
test('series,season,collection and people cannot inherit a downloaded badge',()=>{
 const r=present(record());for(const Type of ['Series','Season','BoxSet','Person']){refresh([{...r,item:{...r.item,Type}}]);assert.deepEqual(latest(),[],Type);}
 assert.equal(completedDownloads([r],A.local.directory).length,1);
});
test('each available version is sufficient and only removing the last clears the item',async()=>{
 const a=present(record('movie','a'.repeat(32),'one')),b=present(record('movie','b'.repeat(32),'two'));refresh([a,b]);
 await A.removeDownload(a);assert.deepEqual(latest(),['movie']);assert.ok(!fs.existsSync(a.path)&&fs.existsSync(b.path));
 await A.removeDownload(b);assert.deepEqual(latest(),[]);assert.deepEqual(A.local.downloads(),[]);
});
test('completed UUID variants publish one badge without renaming either file',()=>{
 const compact='a'.repeat(32), dashed='aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa';
 const a=present(record(compact,'b'.repeat(32),'one')), b=present(record(dashed.toUpperCase(),'c'.repeat(32),'two'));
 a.item.Type=b.item.Type='Episode';
 const original=JSON.stringify([a,b]);
 refresh([a,b]);assert.deepEqual(latest(),[dashed]);assert.equal(JSON.stringify([a,b]),original);
 const count=writes.length;fs.unlinkSync(a.path);A.refreshDownloadedMedia();
 assert.equal(writes.length,count);assert.deepEqual(latest(),[dashed]);assert.ok(fs.existsSync(b.path));
 fs.unlinkSync(b.path);A.refreshDownloadedMedia();assert.deepEqual(latest(),[]);
});
test('opaque IDs stay case sensitive and mismatched raw records stay invalid',()=>{
 const a=present(record('Clip')), b=present(record('clip','d'.repeat(32),'two'));
 const invalid=present(record('a'.repeat(32)));invalid.item.Id='aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa';
 refresh([a,b,invalid]);assert.deepEqual(latest(),['Clip','clip']);
});
test('completed episodes and films deduplicate and use stable ID order',()=>{
 const a=present(record()),b=present(record('episode'));refresh([a,b]);assert.deepEqual(latest(),['episode','movie']);const count=writes.length;refresh([b,a]);assert.equal(writes.length,count);
});
test('progress and subtitle notifications do not repeatedly stat unchanged completed files',()=>{
 const r=present(record());const before=io.statSync;let calls=0;io.statSync=p=>{++calls;return before(p);};try{
 refresh([r]);assert.equal(calls,1);const waiting=record('episode');waiting.state='downloading';A.downloads.push(waiting);
 for(let i=0;i<20;i++){waiting.progress=i/20;r.subtitleState='ready';A.notifyDownloads();}
 assert.equal(calls,1);A.refreshDownloadedMedia();assert.equal(calls,2);
 }finally{io.statSync=before;}
});
test('foreground/page recheck drops an externally removed file and can recover it',()=>{
 const r=present(record());refresh([r]);fs.unlinkSync(r.path);A.subscribeDownloads(()=>{});assert.deepEqual(latest(),[]);present(r);A.refreshDownloadedMedia();assert.deepEqual(latest(),['movie']);
});
test('stat exceptions fail closed and a later force refresh recovers',()=>{
 const r=present(record());refresh([r]);const before=io.statSync;io.statSync=()=>{throw Error('file unavailable');};try{A.refreshDownloadedMedia();assert.deepEqual(latest(),[]);}finally{io.statSync=before;}
 A.refreshDownloadedMedia();assert.deepEqual(latest(),['movie']);
});
test('cold account restore reconstructs availability from the actual saved index and file',()=>{
 const r=present(record());A.local.saveDownloads([r]);D.bind(publish);h.activate('a');assert.deepEqual(latest(),['movie']);fs.unlinkSync(r.path);h.activate('a');assert.deepEqual(latest(),[]);assert.equal(A.local.downloads()[0].state,'missing');
});
test('same ID in another account cannot reuse an old file or marker',()=>{
 const r=present(record());A.local.saveDownloads([r]);refresh([r]);h.activate('b');assert.deepEqual(latest(),[]);
 const b=present(record());A.local.saveDownloads([b]);A.refreshDownloadedMedia();assert.deepEqual(latest(),[]); // no in-memory record until reconstruction
 h.activate('b');assert.deepEqual(latest(),['movie']);h.activate('a');assert.deepEqual(latest(),['movie']);
});
test('logout clears availability without deleting the owned download',async()=>{
 const r=present(record());A.local.saveDownloads([r]);refresh([r]);await A.logout();assert.deepEqual(latest(),[]);assert.ok(fs.existsSync(r.path));
});
test('download page listener replacement,unsubscribe ownership and one callback per event remain',()=>{
 const r=present(record());let first=0,second=0;const a=()=>first++,b=()=>second++;
 A.subscribeDownloads(a);A.subscribeDownloads(b);A.unsubscribeDownloads(a);A.downloads=[r];A.notifyDownloads();assert.equal(first,0);assert.equal(second,1);assert.deepEqual(latest(),['movie']);
 A.unsubscribeDownloads(b);A.notifyDownloads();assert.equal(second,1);
});
test('publisher failure cannot break persistence and can retry the same completed file',()=>{
 const r=present(record());let fail=true;const writer=ids=>{if(fail&&ids.length)throw Error('UI unavailable');writes.push([...ids]);};D.bind(writer);refresh([r]);assert.deepEqual(latest(),[]);fail=false;A.refreshDownloadedMedia();assert.deepEqual(latest(),['movie']);D.unbind(writer);
});
test('failed clear and fallback remain retryable after a publisher rebind',()=>{
 const r=present(record());refresh([r]);assert.deepEqual(latest(),['movie']);
 let blocked=true;const writer=ids=>{if(blocked)throw Error('all publication unavailable');writes.push([...ids]);};
 D.bind(writer);A.downloads=[];A.notifyDownloads();assert.deepEqual(latest(),['movie']);
 blocked=false;A.notifyDownloads();assert.deepEqual(latest(),[]);D.unbind(writer);
});
test('an old UI root cannot detach a newer publisher;headless work avoids file probes',()=>{
 const r=present(record());const newer=ids=>writes.push([...ids]);D.bind(newer);D.unbind(publish);refresh([r]);assert.deepEqual(latest(),['movie']);D.unbind(newer);
 const before=io.statSync;io.statSync=()=>{throw Error('must not probe in headless mode');};try{A.refreshDownloadedMedia();A.notifyDownloads();}finally{io.statSync=before;}
});
test('actual legacy completion publishes before the existing page callback;late old-owner events are ignored',async()=>{
 const events={};api.downloadFile=async()=>({on:(name,callback)=>events[name]=callback,delete:async()=>true});
 const item={Id:'movie',Name:'Movie',Type:'Movie',CanDownload:true};h.queue.push(h.response({MediaSources:[{Id:'source',Container:'mp4',Size:100}]}));
 const r=await A.startDownload(item,'source');let observed;A.subscribeDownloads(()=>{observed=latest();});present(r);events.progress(100,100);assert.deepEqual(latest(),[]);
 events.complete();assert.deepEqual(observed,['movie']);assert.equal(A.local.downloads()[0].state,'complete');
 h.activate('b');const count=writes.length;events.progress(50,100);events.fail(9);events.complete();assert.equal(writes.length,count);assert.deepEqual(latest(),[]);
});
(async()=>{for(const[name,run]of tests){h.reset();A.downloadListener=undefined;writes=[];publish=ids=>writes.push([...ids]);D.bind(publish);h.activate();try{await run();console.log('PASS '+name);}finally{D.publisher=undefined;D.signature='';D.ids=[];A.downloadListener=undefined;delete api.downloadFile;}}
 console.log(tests.length+' downloaded media regressions passed. Files/task fixtures;native acceptance separate.');})().catch(e=>{console.error(e);process.exitCode=1;});
