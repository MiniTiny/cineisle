const assert=require('node:assert/strict'),{rasterFixture,frame}=require('./caption-raster-fixture.cjs'),{metricFixture}=require('./subtitle-metrics-fixture.cjs'),p=require('./player-regression.test.cjs');
const {parseSubtitles}=p.load('utils/Playback.ts'),{CaptionRenderStyle}=p.load('utils/CaptionStyle.ts'),tests=[],test=(n,f)=>tests.push([n,f]);
const plain=v=>JSON.parse(JSON.stringify(v)),settle=async()=>{for(let i=0;i<8;i++)await Promise.resolve();await new Promise(resolve=>setImmediate(resolve))},deferred=()=>{let resolve,reject;const promise=new Promise((a,b)=>{resolve=a;reject=b});return {promise,resolve,reject}};
const runs=t=>parseSubtitles('1\n00:00 --> 00:10\n'+t+'\n')[0].runs;
const request=(body='<sup>A</sup>',scale=1,system=false)=>{const f=rasterFixture(),{SubtitleMetrics}=metricFixture(),style=new CaptionRenderStyle();style.system=system;return f.captionRequest(runs(body),style,20,300,2,false,{fp2px:v=>v*scale,vp2px:v=>v},new SubtitleMetrics())};
test('request preserves closed metric span order,size and complete independent run styles',()=>{const f=rasterFixture(),{SubtitleMetrics}=metricFixture(),v=f.captionRequest(runs('<big><sup>A</sup></big><sup><big>B</big></sup>'),new CaptionRenderStyle(),20,200,2,false,{fp2px:v=>v,vp2px:v=>v},new SubtitleMetrics());assert.deepEqual(plain(v.runs.map(x=>[x.size,x.baseline])),[[25,9],[25,11]]);assert.equal(v.width,200);assert.equal(v.maxLines,2);assert.equal(v.intrinsic,false)});
test('owning-window fp applies once and independent system vp is retained',()=>{const a=request('<sup>A</sup>',2),b=request('<sup>A</sup>',2,true);assert.equal(a.runs[0].size,40);assert.equal(a.runs[0].baseline,18);assert.equal(b.runs[0].size,20);assert.equal(b.runs[0].baseline,9)});
test('ARGB normalization preserves native alpha and short forms without CSS channel reordering',()=>{const {captionArgb}=rasterFixture();for(const [a,b]of [['#123',0xff112233],['#8123',0x88112233],['#80112233',0x80112233],[-1,0xffffffff],['#00000000',0]])assert.equal(captionArgb(a),b)});
test('system text background fills only unstyled runs and preserves explicit transparency', () => {
  const {captionRequest} = rasterFixture(), {SubtitleMetrics} = metricFixture();
  const style = Object.assign(new CaptionRenderStyle(), {system:true, background:'#8123', window:'#FFFF00FF'});
  const input = [{text:'A',background:''}, {text:'B',background:'#00000000'}, {text:'C',background:'#FFFF0000'}];
  const make = () => captionRequest(input,style,20,300,2,false,{vp2px:v=>v},new SubtitleMetrics(),1);
  assert.deepEqual(plain(make().runs.map(r=>r.background)), [0x88112233,0,0xffff0000]);
  style.background = -16711936;
  assert.equal(make().runs[0].background,0xff00ff00);
  style.system = false;
  assert.deepEqual(plain(make().runs.map(r=>r.background)), [0,0,0xffff0000]);
  assert.equal(input[0].background,'');
});
test('uniform edge sends one physical stroke and retains run styling without shadow copies', () => {
  const {captionRequest} = rasterFixture(), {SubtitleMetrics} = metricFixture();
  const style = Object.assign(new CaptionRenderStyle(), {system:true, edge:'uniform'});
  const make = density => captionRequest(runs('<font color="red"><u>HI</u></font>'), style, 20, 10, 2, false,
    {vp2px:v=>v*density}, new SubtitleMetrics(), 2);
  const request = make(3.5);
  assert.equal(request.outlineWidthPx,7);
  assert.deepEqual(plain(request.shadows),[]);
  assert.equal(request.runs[0].color,0xffff0000);
  assert.equal(request.runs[0].underline,true);
  assert.equal(make(2.25).outlineWidthPx,5);
  assert.equal(make(64).outlineWidthPx,128);
  for (const density of [0,64.5,Infinity,NaN]) assert.throws(()=>make(density),/subtitle_failed/);
  style.edge='raised';
  assert.equal(make(3.5).outlineWidthPx,undefined);
});
// Media3 1.2.1 SubtitlePainter rounds 2dp once, then halves the result for relief.
for (const [edge, shadows] of [
  ['none', []],
  ['dropShadow', [{color:0xff000000,x:5,y:5,radius:5}]],
  ['raised', [{color:0xffffffff,x:-2.5,y:-2.5,radius:5},{color:0xff000000,x:2.5,y:2.5,radius:5}]],
  ['depressed', [{color:0xff000000,x:-2.5,y:-2.5,radius:5},{color:0xffffffff,x:2.5,y:2.5,radius:5}]]
]) {
  test('native ' + edge + ' uses physical pixels independent of font scale', () => {
    const {captionRequest} = rasterFixture(), {SubtitleMetrics} = metricFixture();
    const style = Object.assign(new CaptionRenderStyle(), {system:true, edge});
    const context = {vp2px:v=>v*2.25, fp2px:()=>assert.fail('no font conversion')};
    for (const scale of [1, 2]) {
      const actual = captionRequest(runs('<u>Hi</u>'), style, 20, 240, 3, false, context, new SubtitleMetrics(), scale);
      assert.deepEqual(plain(actual.shadows), shadows);
    }
  });
}
test('colors,font family,emphasis,double decoration and caption shadows reach native renderer',()=>{const f=rasterFixture(),{SubtitleMetrics}=metricFixture(),style=new CaptionRenderStyle();style.edge='dropShadow';style.family='serif';const v=f.captionRequest(runs('<font color="red" face="monospace"><u><s><b><i><sub>A</sub></i></b></s></u></font>'),style,20,300,2,true,{fp2px:v=>v,vp2px:v=>v*2},new SubtitleMetrics());const r=v.runs[0];assert.ok(r.bold&&r.italic&&r.underline&&r.strike);assert.equal(r.family,'monospace');assert.equal(r.color,0xffff0000);assert.deepEqual(plain(v.shadows),[{color:0xff000000,x:4,y:4,radius:4}]);assert.equal(v.intrinsic,true)});
test('invalid viewport,size and line budgets fail explicitly before native submission',()=>{const {captionRequest}=rasterFixture(),{SubtitleMetrics}=metricFixture(),ctx={fp2px:v=>v,vp2px:v=>v};for(const [size,width,limit]of [[0,100,2],[20,NaN,2],[20,100,0],[20,100,1001],[20,100,1.2]])assert.throws(()=>captionRequest(runs('<sup>A</sup>'),new CaptionRenderStyle(),size,width,limit,false,ctx,new SubtitleMetrics()),/subtitle_failed/)});
test('identical requests reuse published picture without redundant native work',async()=>{let renders=0;const values=[],{CaptionRasterizer}=rasterFixture({render:async()=>{renders++;return frame()}}),r=new CaptionRasterizer(v=>values.push(v),()=>assert.fail());const a=request();r.request(a);await settle();r.request(request());await settle();assert.equal(renders,1);assert.equal(values.filter(Boolean).length,1);r.close()});
test('queued requests coalesce and a stale native result is never decoded or published',async()=>{const a=deferred(),b=deferred(),calls=[],events=[],values=[],{CaptionRasterizer}=rasterFixture({render:q=>{calls.push(q);return calls.length===1?a.promise:b.promise}},events),r=new CaptionRasterizer(v=>values.push(v),()=>assert.fail());r.request(request('<sup>A</sup>'));r.request(request('<sup>B</sup>'));r.request(request('<sub>C</sub>'));assert.equal(calls.length,1);a.resolve(frame(10));await settle();assert.equal(calls.length,2);assert.equal(calls[1].runs[0].text,'C');assert.equal(events.length,0);b.resolve(frame(30));await settle();assert.equal(values.filter(Boolean).length,1);assert.equal(values.filter(Boolean)[0].layoutWidth,30);r.close()});
test('late decoding releases only unpublished maps while ArkUI-owned pictures remain valid',async()=>{const a=deferred(),values=[];let decoded=0,discarded=0,publishedReleased=0;const {CaptionRasterizer}=rasterFixture({render:async()=>frame(),decode:()=>++decoded===1?a.promise:Promise.resolve({release:async()=>publishedReleased++})}),r=new CaptionRasterizer(v=>values.push(v),()=>assert.fail());r.request(request('<sup>A</sup>'));await settle();r.request(request('<sub>B</sub>'));a.resolve({release:async()=>discarded++});await settle();assert.equal(discarded,1);assert.equal(values.filter(Boolean).length,1);r.clear();r.close();assert.equal(publishedReleased,0)});
test('close prevents a queued request,late frame and error from reviving the view',async()=>{const wait=deferred(),values=[];let calls=0,errors=0;const {CaptionRasterizer}=rasterFixture({render:()=>{calls++;return wait.promise}}),r=new CaptionRasterizer(v=>values.push(v),()=>errors++);r.request(request('<sup>A</sup>'));r.request(request('<sub>B</sub>'));r.close();wait.reject(Error('closed native'));await settle();assert.equal(calls,1);assert.equal(errors,0);assert.equal(values.filter(Boolean).length,0)});
test('native failures remain deduplicated until selection revision changes or the renderer is cleared',async()=>{let calls=0,errors=0;const values=[],{CaptionRasterizer}=rasterFixture({render:async()=>{if(++calls===1)throw Error('native');return frame()}}),r=new CaptionRasterizer(v=>values.push(v),()=>errors++);r.request(request());await settle();assert.equal(errors,1);r.request(request());await settle();assert.equal(calls,1);assert.equal(values.filter(Boolean).length,0);const retry=request();retry.revision='new-selection';r.request(retry);await settle();assert.equal(calls,2);assert.equal(values.filter(Boolean).length,1);r.clear();r.request(retry);await settle();assert.equal(calls,3);r.close()});
test('malformed frame sizes,halo and pixel buffers fail before PixelMap decoding',async()=>{for(const bad of [{...frame(),halo:-1},{...frame(),layoutWidth:99},{...frame(),rgba:new ArrayBuffer(4)},{...frame(),width:2000,height:2000,layoutWidth:1996,layoutHeight:1996}]){let errors=0,decoded=0;const {CaptionRasterizer}=rasterFixture({render:async()=>bad,decode:async()=>{decoded++;return {}}}),r=new CaptionRasterizer(()=>{},()=>errors++);r.request(request());await settle();assert.equal(errors,1);assert.equal(decoded,0);r.close()}});
test('main and PiP jobs keep independent widths,scale and cancellation revisions',async()=>{const a=deferred(),b=deferred(),main=[],pip=[];const {CaptionRasterizer}=rasterFixture({render:q=>q.width===300?a.promise:b.promise});const m=new CaptionRasterizer(v=>main.push(v),()=>assert.fail()),p=new CaptionRasterizer(v=>pip.push(v),()=>assert.fail());m.request(request());const q=request('<sub>A</sub>',2);q.width=120;p.request(q);m.close();a.resolve(frame(300));b.resolve(frame(120));await settle();assert.equal(main.filter(Boolean).length,0);assert.equal(pip.filter(Boolean)[0].layoutWidth,120);p.close()});
test('observed application font scale works while the window fp converter still reports the old configuration',()=>{const {captionRequest}=rasterFixture(),{SubtitleMetrics}=metricFixture(),ctx={fp2px:v=>v*3.5,vp2px:v=>v*3.5},style=new CaptionRenderStyle();const a=captionRequest(runs('<sup>A</sup>'),style,20,200,2,false,ctx,new SubtitleMetrics(),2);assert.equal(a.runs[0].size,140);assert.equal(a.runs[0].baseline,63);style.system=true;const b=captionRequest(runs('<sup>A</sup>'),style,20,200,2,false,ctx,new SubtitleMetrics(),2);assert.equal(b.runs[0].size,70);assert.equal(b.runs[0].baseline,31)});
test('absolute pixel runs retain their size under fp/vp scaling and reject native-boundary overflow',()=>{const f=rasterFixture(),{SubtitleMetrics}=metricFixture(),style=new CaptionRenderStyle(),ctx={fp2px:v=>v*4,vp2px:v=>v*2},r=runs('<b>A</b>');r[0].sizePx=24;const q=()=>f.captionRequest(r,style,20,200,2,false,ctx,new SubtitleMetrics(),2,'',[],'start');assert.equal(q().runs[0].size,24);assert.equal(q().alignment,'start');for(const size of [.0099,0,-1,NaN,Infinity,8192.01]){r[0].sizePx=size;assert.throws(q,/subtitle_failed/)}for(const size of [.01,8192]){r[0].sizePx=size;assert.equal(q().runs[0].size,size)}});
test('malformed optional native layout metrics fail before PixelMap decoding',async()=>{for(const extra of [{firstLineHeight:NaN},{firstLineHeight:-1},{longestLineWidth:Infinity},{longestLineWidth:-1}]){let failed=0,decoded=0;const {CaptionRasterizer}=rasterFixture({render:async()=>({...frame(),...extra}),decode:async()=>{decoded++;return {}}}),r=new CaptionRasterizer(()=>{},()=>failed++);r.request(request());await settle();assert.equal(failed,1);assert.equal(decoded,0);r.close()}});
test('native premultiplied pixels reach PixelMap as straight RGBA without changing their source', async () => {
  const original = [100, 50, 25, 128, 7, 11, 19, 255, 0, 0, 0, 0];
  const source = Uint8Array.from(original), nativeFrame = { ...frame(3, 1, 0), rgba: source.buffer };
  let received, outputOptions;
  const { CaptionRasterizer } = rasterFixture({ render: async () => nativeFrame,
    decode: async (bytes, options) => { received = Array.from(new Uint8Array(bytes)); outputOptions = options; return { release: async () => {} }; } });
  const values = [], raster = new CaptionRasterizer(value => values.push(value), () => assert.fail());
  raster.request(request()); await settle();
  assert.deepEqual(received, [199, 100, 50, 128, 7, 11, 19, 255, 0, 0, 0, 0]);
  assert.deepEqual(Array.from(source), original); assert.equal(outputOptions.alphaType, 1);
  assert.equal(values.filter(Boolean).length, 1); raster.close();
});
(async()=>{for(const[n,f]of tests){await f();console.log('PASS '+n)}console.log(`${tests.length} caption rasterizer regressions passed. Explicit native fixtures do not prove rendered pixels.`)})().catch(e=>{console.error(e);process.exitCode=1});
