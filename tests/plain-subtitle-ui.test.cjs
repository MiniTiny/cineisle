// Actual SDK-compiled Player builders; native geometry and pixels are a separate gate.
const assert=require('node:assert/strict');
const {render,flat,button}=require('./brand-forms.test.cjs');
const tests=[],test=(n,f)=>tests.push([n,f]),cue='Café & 中文 🎬\nTwo lines';
const props={route:{item:{Id:'movie',Name:'Caption fixture',Type:'Movie'},sources:[]},alive:true,visible:true,locked:false,frameReady:true,state:'paused',subtitle:cue,immersive:true,controlsVisible:true,surfaceWidth:760,surfaceHeight:280,viewportWidth:760,viewportHeight:280};
const player=(overrides={},scale=1)=>render('Player',{...props,...overrides},scale);
const caption=f=>flat(f.roots).filter(n=>n.type==='Text'&&n.args[0]===cue);
for(const [width,height,scale]of [[320,700,1],[320,700,2],[760,280,1],[760,280,2]])test(`paused ${width}x${height}/${scale}x has one caption before separate scrollable controls`,()=>{const f=player({viewportWidth:width,viewportHeight:height},scale),nodes=flat(f.roots);assert.equal(caption(f).length,1);const flow=nodes.find(n=>n.type==='Flex'&&n.args[0]?.direction===2&&flat(n.children).includes(caption(f)[0])&&flat(n.children).includes(button(f,'play'))&&!flat(n.children).some(child=>child.type==='XComponent'));assert.ok(flow,'caption and controls must share layout rather than overlap independent stacks');assert.ok(flat(flow.children).indexOf(caption(f)[0])<flat(flow.children).indexOf(button(f,'play')));const scroll=flat(flow.children).find(n=>n.type==='Scroll');assert.equal(scroll.attrs.flexShrink[0],1);assert.equal(scroll.attrs.constraintSize[0].minHeight,44);assert.equal(nodes.filter(n=>n.type==='XComponent').length,1)});
for(const state of [{pipActive:true},{visible:false},{alive:false},{frameReady:false},{state:'error'},{locked:true}])test('main caption is absent for '+JSON.stringify(state),()=>{const f=player(state);assert.equal(caption(f).length,0)});
test('runtime PIN denial hides caption even before the storage-linked lock flag changes',()=>{const f=player();f.AppLock.permit=()=>false;f.roots.length=0;f.view.initialRender();assert.equal(caption(f).length,0)});
test('retired account identity cannot render the previous account cue',()=>{const f=player();f.AppService.client={session:{userId:'other'}};f.roots.length=0;f.view.initialRender();assert.equal(caption(f).length,0)});
for(const overrides of [{controlsVisible:false,state:'playing'},{immersive:false,viewportWidth:320,viewportHeight:700},{immersive:false,viewportWidth:760,viewportHeight:280}])test('caption remains bottom-aligned when controls are outside its video region '+JSON.stringify(overrides),()=>{const f=player(overrides),nodes=flat(f.roots);assert.equal(caption(f).length,1);const overlay=nodes.find(n=>n.type==='Column'&&n.attrs.justifyContent?.[0]===3&&flat(n.children).includes(caption(f)[0]));assert.ok(overlay);assert.equal(overlay.attrs.padding[0].bottom,16);assert.equal(overlay.attrs.hitTestBehavior[0],1)});
test('control lock retains readable text and a separate unlock button',()=>{const f=player({controlsLocked:true});assert.equal(caption(f).length,1);assert.ok(button(f,'controls_unlock'));assert.equal(button(f,'play'),undefined)});
test('system caption colors, family, scale and window remain attached to the single text node',()=>{const style={system:true,scale:1.5,foreground:'#FFFF0000',background:'#0000FF00',window:'#800000FF',family:'serif',edge:'raised'},f=player({captionStyle:style},2),text=caption(f)[0];assert.equal(text.attrs.fontSize[0],'30vp');assert.equal(text.attrs.fontColor[0],style.foreground);assert.equal(text.attrs.fontFamily[0],style.family);assert.equal(text.attrs.backgroundColor[0],style.background);assert.equal(text.attrs.textShadow[0].length,2);const window=flat(f.roots).filter(n=>n.type==='Column'&&flat(n.children).includes(text)).at(-1);assert.equal(window.attrs.backgroundColor[0],style.window);assert.equal(window.attrs.hitTestBehavior[0],1)});
test('uniform main caption and preview use one native fill with the original scale and colors', () => {
  const style = {system:true,scale:1.5,foreground:'#FFFF0000',background:'#FF00FF00',window:'#800000FF',family:'serif',edge:'uniform'};
  for (const [f,id] of [[player({captionStyle:style},2),'playbackTextSubtitle'],
    [render('CaptionSettings',{preview:style,locked:false},2),'systemCaptionPreview']]) {
    const native = f.childViews.filter(v=>v.constructor.name==='NativeCaption');
    assert.equal(native.length,1);
    assert.equal(native[0].identifier,id);
    assert.equal(native[0].fontSize,30);
    assert.equal(native[0].captionStyle.family,'serif');
    assert.equal(native[0].captionStyle.foreground,style.foreground);
    assert.equal(native[0].captionStyle.background,style.background);
    assert.ok(native[0].runs[0].text);
    if (id==='playbackTextSubtitle') {
      assert.equal(native[0].runs[0].text,cue);
      assert.equal(caption(f).length,0);
      assert.ok(flat(f.roots).some(n=>n.type==='Column' && n.attrs.backgroundColor?.[0]===style.window));
    }
  }
});
for(const edge of ['none','dropShadow','raised','depressed','uniform'])test('system backing follows the text, independent of window and edge '+edge,()=>{
  const style={system:true,scale:1.5,foreground:'#FFFFFFFF',background:'#800000FF',window:'#FFAA5500',family:'serif',edge};
  for(const [view,id] of [['Player','playbackTextSubtitle'],['CaptionSettings','systemCaptionPreview']]){
    const calls=[],capture={render:q=>{calls.push(q);return new Promise(()=>{})}};
    const f=view==='Player'?player({captionStyle:style,captionRaster:capture},2):render(view,{preview:style,locked:false,captionRaster:capture},2);
    const native=f.childViews.find(v=>v.constructor.name==='NativeCaption');
    const root=flat(f.roots).find(n=>n.attrs.id?.[0]===id);
    assert.ok(native);
    assert.equal(root.attrs.backgroundColor[0],'#00000000');
    assert.ok(flat(f.roots).some(n=>n.type==='Column'&&n.attrs.backgroundColor?.[0]===style.window));
    try{
      native.aboutToAppear();
      root.attrs.onAreaChange[0]({}, {width:300,height:0});
      assert.equal(calls[0].runs[0].background,0x800000ff);
      assert.equal(calls[0].runs[0].size,30);
      assert.equal(calls[0].shadows.length,edge==='dropShadow'?1:['raised','depressed'].includes(edge)?2:0);
      if(edge==='uniform')assert.equal(calls[0].outlineWidthPx,2);
    }finally{native.aboutToDisappear()}
  }
});
const physicalDrop = [{radius:7,color:'#FF000000',offsetX:7,offsetY:7}];
const shadowValues = node => JSON.parse(JSON.stringify(node.attrs.textShadow[0]));
const dropStyle = {system:true,scale:1.5,foreground:'#FFFFFFFF',background:'#00000000',window:'#00000000',family:'serif',edge:'dropShadow'};
test('player plain caption uses window pixels at enlarged font scale', () => {
  const f = player({deviceDensity:3.5,captionStyle:dropStyle},2);
  assert.deepEqual(shadowValues(caption(f)[0]),physicalDrop);
});
test('the preview uses its own display density', () => {
  const f = render('CaptionSettings',{deviceDensity:3.5,preview:dropStyle,locked:false},2);
  const label = flat(f.roots).find(n=>n.attrs.id?.[0]==='systemCaptionPreview');
  assert.deepEqual(shadowValues(label),physicalDrop);
});
test('inline caption converts the edge once and leaves the duplicate decoration layer clear', () => {
  const f = render('RichCaption',{deviceDensity:3.5,captionStyle:dropStyle,identifier:'rich',runs:[{text:'HI',underline:true,strike:true}]},2);
  const nodes = flat(f.roots);
  assert.deepEqual(shadowValues(nodes.find(n=>n.attrs.id?.[0]==='rich')),physicalDrop);
  assert.deepEqual(shadowValues(nodes.find(n=>n.attrs.id?.[0]==='rich-decoration')),[{color:'#00000000',radius:0,offsetX:0,offsetY:0}]);
});
test('options keep the caption before their independently scrollable settings',()=>{const f=player({options:true},2);assert.equal(caption(f).length,1);const scroll=flat(f.roots).find(n=>n.type==='Scroll');assert.ok(!flat(scroll.children).includes(caption(f)[0]));assert.ok(flat(scroll.children).includes(button(f,'save_playback_preferences')))});
test('empty subtitle creates no extra caption window or control height constraint',()=>{const f=player({subtitle:''});assert.equal(flat(f.roots).some(n=>n.attrs.id?.[0]==='playbackTextSubtitle'),false);assert.ok(button(f,'play'));assert.equal(flat(f.roots).filter(n=>n.type==='XComponent').length,1)});
(async()=>{for(const[n,f]of tests){await f();console.log('PASS '+n)}console.log(`${tests.length} plain subtitle UI regressions passed. SDK trees do not prove native geometry or pixels.`)})().catch(e=>{console.error(e);process.exitCode=1});
