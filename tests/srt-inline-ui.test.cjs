// Shared native Span component compiled by the real SDK; never a native pixel claim.
const assert=require('node:assert/strict');
const {render,flat,button}=require('./brand-forms.test.cjs'),p=require('./player-regression.test.cjs');
const {parseSubtitles}=p.load('utils/Playback.ts');
const {PiPSubtitleController}=p.load('components/PiPSubtitle.ets');
const tests=[],test=(n,f)=>tests.push([n,f]);
const source='1\n00:00 --> 02:00\n<font color="red"><b>Red</b></font> <i>italic</i> <u>under</u>\n',cue=parseSubtitles(source)[0];
const player=(overrides={},scale=1)=>render('Player',{alive:true,visible:true,frameReady:true,state:'paused',subtitle:cue.text,subtitleRuns:cue.runs,immersive:true,controlsVisible:true,route:{item:{Id:'movie',Name:'styled',Type:'Movie'},sources:[]},...overrides},scale);
const spans=f=>flat(f.roots).filter(n=>n.type==='Span');
test('shared component renders literal Span text and per-run bold/italic/underline/color',()=>{const f=player(),s=spans(f);assert.equal(s.map(n=>n.args[0]).join(''),cue.text);const red=s.find(n=>n.args[0]==='Red');assert.equal(red.attrs.fontColor[0],'#FFFF0000');assert.equal(red.attrs.fontWeight[0],700);assert.equal(s.find(n=>n.args[0]==='italic').attrs.fontStyle[0],1);assert.equal(s.find(n=>n.args[0]==='under').attrs.decoration[0].type,1);assert.equal(flat(f.roots).filter(n=>n.type==='XComponent').length,1)});
for(const scale of [1,2])test('styled captions stay before scrollable controls at '+scale+'x including options',()=>{const f=player({options:true},scale),nodes=flat(f.roots),span=spans(f)[0],scroll=nodes.find(n=>n.type==='Scroll'),flow=nodes.find(n=>n.type==='Flex'&&n.args[0]?.direction===2&&flat(n.children).includes(span)&&flat(n.children).includes(scroll)&&!flat(n.children).some(n=>n.type==='XComponent'));assert.ok(flow);assert.ok(flat(flow.children).indexOf(span)<flat(flow.children).indexOf(scroll));assert.equal(flat(scroll.children).some(n=>n.type==='Span'),false);assert.ok(button(f,'play'))});
test('uniform inline text keeps explicit colors, emphasis and decoration in the native layout', () => {
  const f=player({captionStyle:{system:true,scale:1.5,foreground:'#FFFFFFFF',family:'serif',edge:'uniform'}},2);
  const view=f.childViews.find(v=>v.constructor.name==='NativeCaption');
  assert.equal(view.fontSize,30);
  assert.equal(view.runs.find(r=>r.bold).color,'#FFFF0000');
  assert.ok(view.runs.some(r=>r.italic));
  assert.ok(view.runs.some(r=>r.underline));
  assert.equal(spans(f).length,0);
});
test('system style supplies inherited color, family, edge and size while embedded explicit fields survive',()=>{const style={system:true,scale:1.5,foreground:'#FF00FF00',background:'#80000000',window:'#00000000',family:'serif',edge:'raised'},f=player({captionStyle:style},2),s=spans(f),parent=flat(f.roots).find(n=>n.type==='Text'&&flat(n.children).includes(s[0]));assert.equal(parent.attrs.fontSize[0],'30vp');assert.equal(parent.attrs.textShadow[0].length,2);assert.equal(s.find(n=>n.args[0]==='Red').attrs.fontColor[0],'#FFFF0000');assert.equal(s.find(n=>n.args[0]==='italic').attrs.fontColor[0],'#FF00FF00');assert.equal(s.find(n=>n.args[0]==='italic').attrs.fontFamily[0],'serif')});
for(const props of [{pipActive:true},{locked:true},{visible:false},{alive:false},{frameReady:false}])test('styled Span main layer is absent for '+JSON.stringify(props),()=>assert.equal(spans(player(props)).length,0));
test('PiP receives run changes even when the visible text is identical and retains them on reconstruction',()=>{p.reset();const c=new PiPSubtitleController(()=>{});const a=parseSubtitles('1\n00:00 --> 00:01\n<font color="red">same</font>\n')[0],b=parseSubtitles('1\n00:00 --> 00:01\n<font color="blue">same</font>\n')[0];try{c.setText(a.text,a.runs);let node=c.makeNode(p.systemPlatform.uiContext()).builderNode;assert.equal(node.params.runs[0].color,'#FFFF0000');c.setText(b.text,b.runs);assert.equal(node.params.runs[0].color,'#FF0000FF');c.aboutToDisappear();node=c.makeNode(p.systemPlatform.uiContext()).builderNode;assert.equal(node.params.text,'same');assert.equal(node.params.runs[0].color,'#FF0000FF');c.setText('native');assert.equal(node.params.runs.length,0)}finally{c.dispose()}});
test('same-text style changes at a fixed index generate distinct native Span keys',()=>{const a=cue.runs[0],b={...a,color:'#FF0000FF'},fa=render('RichCaption',{runs:[a]}),fb=render('RichCaption',{runs:[b]});assert.equal(spans(fa)[0].attrs.fontColor[0],'#FFFF0000');assert.equal(spans(fb)[0].attrs.fontColor[0],'#FF0000FF');assert.notEqual(fa.forEachKeys[0][0],fb.forEachKeys[0][0])});
(async()=>{for(const[n,f]of tests){await f();console.log('PASS '+n)}console.log(`${tests.length} SRT inline UI regressions passed. Native styled text and PiP pixels require separate acceptance.`)})().catch(e=>{console.error(e);process.exitCode=1});
