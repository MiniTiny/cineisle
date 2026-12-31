const assert=require('node:assert/strict'),{render,flat}=require('./brand-forms.test.cjs'),p=require('./player-regression.test.cjs');
const {parseSubtitles,subtitleContentAt}=p.load('utils/Playback.ts'),{PiPSubtitleController}=p.load('components/PiPSubtitle.ets');
const cue=parseSubtitles('1\n00:00 --> 00:10\n<big>A</big>B<small>C</small>\n')[0],tests=[],test=(n,f)=>tests.push([n,f]);const spans=f=>flat(f.roots).filter(n=>n.type==='Span');
for(const scale of [1,2])test('native spans use one base fp size multiplied by authored relative factor at UI scale '+scale,()=>{const f=render('RichCaption',{runs:cue.runs,fontSize:20},scale);assert.deepEqual(spans(f).map(n=>n.attrs.fontSize[0]),[25,20,16]);assert.equal(spans(f).map(n=>n.args[0]).join(''),'ABC')});
test('system caption scale uses independent vp sizes for every authored span',()=>{const f=render('RichCaption',{runs:cue.runs,fontSize:30,captionStyle:{system:true,foreground:'#FFFFFF',family:'serif',edge:'raised'}});assert.deepEqual(spans(f).map(n=>n.attrs.fontSize[0]),['37.5vp','30vp','24vp'])});
test('outlined relative sizes reach the rasterizer with system scaling independent of UI scale',()=>{
 const calls=[],f=render('RichCaption',{runs:cue.runs,fontSize:30,identifier:'relative',deviceDensity:2,
  captionStyle:{system:true,foreground:'#FFFFFF',family:'serif',edge:'uniform'},
  captionRaster:{render:q=>{calls.push(q);return new Promise(()=>{})}}},2);
 const child=f.childViews.find(n=>n.constructor.name==='NativeCaption');
 try{
  child.aboutToAppear();
  flat(f.roots).find(n=>n.attrs.id?.[0]==='relative').attrs.onAreaChange[0]({}, {width:300,height:0});
  assert.deepEqual(Array.from(calls[0].runs,r=>r.size),[75,60,48]);
  assert.equal(calls[0].outlineWidthPx,4);
 }finally{child.aboutToDisappear()}
});
test('same visible text and color produce different stable native keys when the relative size changes',()=>{const a=cue.runs[0],b={...a,sizeScale:.8},fa=render('RichCaption',{runs:[a]}),fb=render('RichCaption',{runs:[b]});assert.notEqual(fa.forEachKeys[0][0],fb.forEachKeys[0][0]);assert.equal(spans(fb)[0].attrs.fontSize[0],16)});
test('positioned cues use the same proportional component without forcing width',()=>{const c=subtitleContentAt(parseSubtitles('1\n00:00 --> 00:10\n{\\an7}<big>A</big><small>B</small>\n'),1000),f=render('PositionedCaption',{cue:c.positioned[0],canvasWidth:760,canvasHeight:280,measuredHeight:40,fontSize:20});assert.deepEqual(spans(f).map(n=>n.attrs.fontSize[0]),[25,16]);assert.equal(flat(f.roots).find(n=>n.type==='Text').attrs.width[0],undefined)});
test('PiP retains same-text size updates, reconstruction and plain/native clearing',()=>{p.reset();const c=new PiPSubtitleController(()=>{}),a=cue.runs[0],b={...a,sizeScale:.8};try{c.setText('A',[a]);let node=c.makeNode(p.systemPlatform.uiContext()).builderNode;assert.equal(node.params.runs[0].sizeScale,1.25);c.setText('A',[b]);assert.equal(node.params.runs[0].sizeScale,.8);c.aboutToDisappear();node=c.makeNode(p.systemPlatform.uiContext()).builderNode;assert.equal(node.params.runs[0].sizeScale,.8);c.setText('native');assert.equal(node.params.runs.length,0)}finally{c.dispose()}});
(async()=>{for(const[n,f]of tests){await f();console.log('PASS '+n)}console.log(`${tests.length} relative subtitle size UI regressions passed. SDK fixtures do not prove actual font scaling.`)})().catch(e=>{console.error(e);process.exitCode=1});
