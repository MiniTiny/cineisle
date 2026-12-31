const assert=require('node:assert/strict'),{render,flat}=require('./brand-forms.test.cjs'),p=require('./player-regression.test.cjs');
const {parseSubtitles,subtitleContentAt}=p.load('utils/Playback.ts'),{PiPSubtitleController}=p.load('components/PiPSubtitle.ets');
const tests=[],test=(n,f)=>tests.push([n,f]),source='1\n00:00 --> 00:10\n{\\an7}<b>TOP</b>\n\n2\n00:00 --> 00:10\nDEFAULT\n\n3\n00:00 --> 00:10\n{\\an3}RIGHT\n',v=subtitleContentAt(parseSubtitles(source),1000);
const player=other=>render('Player',{alive:true,visible:true,frameReady:true,state:'paused',immersive:true,controlsVisible:true,subtitle:v.flowText,subtitleRuns:v.flowRuns,positionedSubtitles:v.positioned,surfaceWidth:760,surfaceHeight:280,viewportWidth:760,viewportHeight:280,route:{item:{Id:'movie',Name:'SRT',Type:'Movie'},sources:[]},...other});
test('explicit cues are independent content-size nodes on the surface; default flow retains controls avoidance',()=>{const f=player({options:true}),all=flat(f.roots),views=f.childViews.filter(c=>c.constructor.name==='PositionedCaption');assert.equal(views.length,2);assert.ok(views.every(c=>c.canvasWidth===760&&c.canvasHeight===280));assert.equal(all.filter(n=>n.type==='XComponent').length,1);assert.equal(all.filter(n=>n.type==='Text'&&n.args[0]==='DEFAULT').length,1);assert.ok(all.filter(n=>n.type==='Span').some(n=>n.args[0]==='TOP'));assert.ok(all.filter(n=>n.type==='Span').some(n=>n.args[0]==='RIGHT'));const columns=all.filter(n=>n.type==='Column'&&n.attrs.markAnchor);assert.deepEqual(columns.map(c=>c.attrs.markAnchor[0].x),['0%','100%']);assert.deepEqual(columns.map(c=>c.attrs.position[0].x),['8%','92%']);for(const text of all.filter(n=>n.type==='Text'&&flat(n.children).some(n=>n.type==='Span')))assert.equal(text.attrs.width[0],undefined)});
for(const props of [{pipActive:true},{locked:true},{visible:false},{alive:false},{frameReady:false},{state:'error'}])test('positioned main nodes honor '+JSON.stringify(props),()=>assert.equal(player(props).childViews.filter(c=>c.constructor.name==='PositionedCaption').length,0));
for(const edge of ['raised','uniform'])test('intrinsic measured height clamps the caption and preserves system scale for '+edge,()=>{const f=render('PositionedCaption',{cue:v.positioned[1],canvasWidth:320,canvasHeight:100,measuredHeight:90,captionStyle:{system:true,foreground:'#FF00FF00',background:'#00000000',window:'#00000000',family:'serif',edge},fontSize:30,identifier:'test'}),all=flat(f.roots),box=all.find(n=>n.attrs.markAnchor);assert.equal(box.attrs.position[0].y,2);assert.equal(box.attrs.opacity[0],1);if(edge==='raised'){assert.equal(all.find(n=>n.type==='Text').attrs.fontSize[0],'30vp');}else{
 const native=f.childViews.find(n=>n.constructor.name==='NativeCaption');
 assert.equal(native.fontSize,30);
 assert.equal(native.stretch,false);
 assert.equal(native.runs.map(r=>r.text).join(''),'RIGHT');
}box.attrs.onAreaChange[0]({}, {height:120});assert.equal(f.view.measuredHeight,120)});
test('positioned cue with visible backing uses intrinsic run bounds without an extra rectangle',()=>{
 const f=render('PositionedCaption',{cue:v.positioned[1],canvasWidth:320,canvasHeight:100,measuredHeight:90,
  captionStyle:{system:true,foreground:'#FFFFFFFF',background:'#80112233',window:'#FF445566',family:'serif',edge:'none'},fontSize:30,identifier:'pos'});
 const native=f.childViews.find(c=>c.constructor.name==='NativeCaption'),all=flat(f.roots);
 assert.equal(native.stretch,false);
 assert.equal(native.runs[0].text,'RIGHT');
 assert.equal(all.find(n=>n.attrs.id?.[0]==='pos').attrs.backgroundColor[0],'#00000000');
 assert.equal(all.find(n=>n.attrs.markAnchor).attrs.backgroundColor,undefined);
 assert.equal(native.captionStyle.window,'#FF445566');
});
test('PiP uses own resize dimensions, retains placement on reconstruction and clears on plain/native/dispose',()=>{p.reset();const c=new PiPSubtitleController(()=>{});try{c.setText(v.flowText,v.flowRuns,v.positioned);c.aboutToResize({width:240,height:160});let node=c.makeNode(p.systemPlatform.uiContext()).builderNode;assert.equal(node.params.width,240);assert.equal(node.params.height,160);assert.equal(node.params.positioned.length,2);c.aboutToDisappear();node=c.makeNode(p.systemPlatform.uiContext()).builderNode;assert.equal(node.params.positioned[0].alignment,7);c.setText('same',[],[v.positioned[1]]);assert.equal(node.params.positioned[0].alignment,3);c.setText('native');assert.equal(node.params.positioned.length,0);c.dispose();assert.equal(c.positioned.length,0)}finally{c.dispose()}});
(async()=>{for(const[n,f]of tests){await f();console.log('PASS '+n)}console.log(`${tests.length} SRT position UI regressions passed. Actual geometry requires native captures.`)})().catch(e=>{console.error(e);process.exitCode=1});
