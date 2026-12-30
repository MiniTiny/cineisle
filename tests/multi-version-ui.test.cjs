const assert=require('node:assert/strict');
const {render,flat,button}=require('./brand-forms.test.cjs');
const tests=[],test=(n,f)=>tests.push([n,f]);
const fixtureSession=require('./feature-regression.test.cjs').session('a');
const item={Id:'same',Name:'同一部电影',Type:'Movie',CanDownload:true,MediaSources:[{Id:'a',Name:'1080p'},{Id:'b',Name:'720p'}]};
const records=['a','b'].map((source,i)=>({id:'same',item,mediaSourceId:source,sourceName:i?'720p':'1080p',path:'/account/video-'+source+'.mp4',state:'complete',progress:1,subtitleState:'ready'}));
const named=(f,name)=>flat(f.roots).find(n=>n.type==='Button'&&n.attrs.accessibilityText?.[0]===name);
for(const [width,height,scale] of [[320,640,1],[360,740,2],[760,280,1],[760,280,2]]){
 test(`cached detail selects and routes the concrete local version at ${width}/${scale}x`,async()=>{const f=render('Detail',{fixtureSession,item,records,loaded:true,busy:false,usingCache:true,viewportWidth:width,viewportHeight:height},scale);assert.ok(named(f,'1080p'));assert.ok(named(f,'720p'));named(f,'720p').attrs.onClick[0]();assert.equal(f.view.offlinePath,records[1].path);await f.view.play();assert.deepEqual(f.events.find(e=>e[0]==='detailDownloadPath'),['detailDownloadPath',records[1].path]);assert.equal(f.view.record(),records[1]);assert.equal(f.view.actionWidth(),width<400||scale>1.2?'100%':'48%');});
 test(`one Movie card keeps both versions and routes the clicked record at ${width}/${scale}x`,async()=>{const f=render('Downloads',{visible:true,records,category:'complete',viewportWidth:width,viewportHeight:height},scale);f.view.aboutToAppear();f.roots.length=0;f.view.initialRender();const nodes=flat(f.roots);assert.equal(nodes.filter(n=>n.type==='Text'&&n.args[0]==='同一部电影').length,1);assert.equal(f.view.categoryCount('complete'),1);for(const title of ['1080p','720p'])assert.ok(nodes.some(n=>n.type==='Text'&&n.args[0]===title));const plays=nodes.filter(n=>n.type==='Button'&&n.attrs.accessibilityText?.[0]==='app.string.play');assert.equal(plays.length,2);await plays[1].attrs.onClick[0]();assert.deepEqual(f.events.find(e=>e[0]==='downloadPlayback'),['downloadPlayback','same',records[1].path]);});
}
test('choosing another online source updates whether download means create or remove',()=>{const f=render('Detail',{fixtureSession,item,records:[records[0]],loaded:true,busy:false});assert.equal(f.view.record(),records[0]);named(f,'720p').attrs.onClick[0]();assert.equal(f.view.record(),undefined);assert.equal(f.view.canDownload(),true);assert.equal(f.view.downloadState,'');});
test('an incomplete session cannot switch a cached version',()=>{
 const f=render('Detail',{fixtureSession:{userId:'a'},item,records,loaded:true,busy:false,usingCache:true});
 named(f,'720p').attrs.onClick[0]();
 assert.equal(f.view.offlinePath,'');
 assert.equal(f.view.record(),records[0]);
});
test('changing a selected cached version invalidates an earlier remove confirmation',async()=>{const f=render('Detail',{fixtureSession:require('./feature-regression.test.cjs').session('a'),item,records,loaded:true,busy:false,usingCache:true});named(f,'720p').attrs.onClick[0]();f.view.download();const dialog=f.events.findLast(e=>e[0]==='customDialog')[1].data;named(f,'1080p').attrs.onClick[0]();await dialog.actions[1].action();assert.equal(f.events.some(e=>e[0]==='removeDownload'),false);});
test('cached technical metadata follows the chosen download source rather than an outdated list summary',()=>{const stale={...item,MediaSources:[item.MediaSources[0]]};const f=render('Detail',{item:stale,records,loaded:true,busy:false,usingCache:true,offlinePath:records[1].path});assert.equal(f.view.metadataItem().MediaSources.length,2);assert.equal(f.view.record().mediaSourceId,'b');assert.equal(stale.MediaSources.length,1);});
(async()=>{for(const [n,f]of tests){await f();console.log('PASS '+n)}console.log(tests.length+' multi-version UI regressions passed. SDK builders and callbacks do not prove native geometry or decoding.')})().catch(e=>{console.error(e);process.exitCode=1});
