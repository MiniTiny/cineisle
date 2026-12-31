// Page methods and PiP BuilderNode parameters; SDK/OS/rendering are explicit fixtures, never pixel acceptance.
const assert=require('node:assert/strict');
const f=require('./feature-regression.test.cjs'),p=require('./player-regression.test.cjs');
const {CaptionSettings}=f.load('pages/CaptionSettings.ets'),{SystemCaptions:S}=f.load('service/SystemCaptions.ets');
const {CaptionSnapshot,copyCaptionConfig,sameCaptionConfig}=f.load('utils/CaptionStyle.ts');
const {SystemCaptions:PS}=p.load('service/SystemCaptions.ets'),{CaptionSnapshot:PSnapshot}=p.load('utils/CaptionStyle.ts');
const {PiPSubtitleController}=p.load('components/PiPSubtitle.ets');
const cf=f.platform.get('@ohos.accessibility').fixture,pf=p.platform.get('@ohos.accessibility').fixture;
const tests=[],test=(name,fn)=>tests.push([name,fn]),views=[],nodes=[];
function resetService(service,fixture,Snapshot){service.listeners.clear();fixture.failOff=0;service.release();fixture.reset();service.manager=undefined;service.styleHook=service.enableHook=service.reading=false;service.state=new Snapshot();service.work=Promise.resolve()}
function editor(){f.reset();resetService(S,cf,CaptionSnapshot);f.capabilities.add('SystemCapability.BarrierFree.Accessibility.Hearing');const page=new CaptionSettings();page.locked=false;page.onPageShow();views.push(page);return page}
function nativeStyle(scale=150){return {fontFamily:'sansSerif',fontScale:scale,fontColor:'#FFFF0000',fontEdgeType:'uniform',backgroundColor:'#FF00FF00',windowColor:'#00000000'}}
function player(){p.reset();resetService(PS,pf,PSnapshot);p.setRoute(p.route());const page=new p.Player();page.aboutToAppear();views.push(page);return page}
test('editor reads system configuration without writing and a preset changes only the preview draft',()=>{const page=editor();assert.equal(page.state.available,true);assert.equal(page.dirty,false);page.preset(true);assert.equal(page.preview.foreground,'#FFFFFF00');assert.equal(page.preview.system,true);assert.equal(page.dirty,true);assert.equal(cf.enabled,false);assert.equal(cf.calls.filter(x=>['style','enabled'].includes(x[0])).length,0)});
test('explicit Apply persists verified global values and clears the draft only after readback',async()=>{const page=editor();page.preset(true);page.edit('scale','150');await page.apply();assert.equal(cf.enabled,true);assert.equal(cf.style.fontScale,150);assert.equal(cf.style.fontColor,'#FFFFFF00');assert.equal(page.message,'caption_saved');assert.equal(page.dirty,false);assert.ok(sameCaptionConfig(page.base,S.snapshot().config))});
test('leaving an unsubmitted draft changes no system value and retires every caption listener',()=>{const page=editor();page.preset(true);page.onPageHide();page.edit('scale','175');page.preset(false);assert.equal(page.scaleDraft,'100');assert.equal(cf.enabled,false);assert.equal(S.listeners.size,0);assert.equal(cf.hooks.get('styleChange').size,0)});
test('invalid percentage or color keeps the draft visible and performs no system write',async()=>{const page=editor();page.preset(false);page.edit('scale','201');await page.apply();assert.equal(page.valid,false);assert.equal(page.message,'caption_invalid');page.edit('scale','150');page.edit('foreground','not a color');await page.apply();assert.equal(page.message,'caption_invalid');assert.equal(cf.calls.filter(x=>['style','enabled'].includes(x[0])).length,0)});
test('custom foreground/background/window alpha and all edge/family choices persist as native values',async()=>{const page=editor();page.preset(false);page.edit('foreground','#80ff0000');page.edit('background','#4000ff00');page.edit('window','#100000ff');page.edit('family',5);page.edit('edge',4);await page.apply();assert.equal(cf.style.fontColor,'#80FF0000');assert.equal(cf.style.backgroundColor,'#4000FF00');assert.equal(cf.style.windowColor,'#100000FF');assert.equal(cf.style.fontFamily,'casual');assert.equal(cf.style.fontEdgeType,'dropShadow')});
test('native selection indices outside the offered options do not corrupt or dirty the draft',()=>{const page=editor();page.edit('family',-1);page.edit('family',99);page.edit('edge',NaN);page.edit('edge',1.5);assert.equal(page.family,0);assert.equal(page.edge,0);assert.equal(page.dirty,false)});
test('programmatic selection/readback with the same value does not create an unsaved draft',()=>{const page=editor();page.edit('enabled',false);page.edit('scale','100');page.edit('family',0);page.edit('foreground',page.foreground);assert.equal(page.dirty,false)});
test('external system changes refresh an idle editor and its confirmed base',()=>{const page=editor();cf.external(true,nativeStyle(175));assert.equal(page.scaleDraft,'175');assert.equal(page.preview.scale,1.75);assert.equal(page.dirty,false);assert.equal(page.base.fontScale,175)});
test('external changes preserve unsaved user input and require explicit reload before applying it',async()=>{const page=editor();page.preset(true);page.edit('scale','150');cf.external(true,nativeStyle(175));assert.equal(page.scaleDraft,'150');assert.equal(page.message,'caption_changed');await page.apply();assert.equal(page.message,'caption_changed');assert.equal(cf.style.fontScale,175);page.reload();assert.equal(page.scaleDraft,'175');assert.equal(page.dirty,false)});
test('locking retires observers and rejects stale input and Apply; unlocking rereads system state',async()=>{const page=editor();page.locked=true;page.lockChanged();page.preset(true);page.edit('scale','150');await page.apply();assert.equal(S.listeners.size,0);assert.equal(cf.enabled,false);cf.external(true,nativeStyle(175));page.locked=false;page.lockChanged();assert.equal(page.scaleDraft,'175');assert.equal(page.dirty,false)});
test('an in-flight explicitly applied global change may finish after leaving without publishing into the retired page',async()=>{const page=editor();page.preset(true);cf.afterStyle=()=>{cf.afterStyle=undefined;page.onPageHide()};await page.apply();assert.equal(cf.enabled,true);assert.notEqual(page.message,'caption_saved');assert.equal(S.listeners.size,0)});
test('a failed system write never reports saved and the confirmed base remains unchanged',async()=>{const page=editor(),base=copyCaptionConfig(page.base);page.preset(true);cf.failStyle=1;await page.apply();assert.equal(page.message,'caption_save_failed');assert.equal(page.dirty,true);assert.ok(sameCaptionConfig(page.base,base));assert.equal(cf.enabled,false)});
test('missing caption capability exposes a real unavailable state and disables all Apply paths',async()=>{const page=editor();f.capabilities.delete('SystemCapability.BarrierFree.Accessibility.Hearing');page.reload();assert.equal(page.state.available,false);page.preset(true);await page.apply();assert.equal(cf.calls.filter(x=>['style','enabled'].includes(x[0])).length,0)});
test('a system caption preference survives a Jellyfin account change without becoming account-private data',async()=>{const page=editor();page.preset(true);await page.apply();f.activate('other');assert.equal(S.read().config.foreground,'#FFFFFF00');assert.equal(f.load('service/AppService.ets').AppService.experience.snapshot().captionStyle,undefined)});
test('the actual Player follows global scale/colors while keeping media subtitle selection independent',()=>{const page=player();page.subtitle='Live cue';pf.external(true,nativeStyle());assert.equal(page.captionStyle.scale,1.5);assert.equal(page.captionStyle.foreground,'#FFFF0000');assert.equal(page.subtitle,'Live cue');pf.external(false,nativeStyle());assert.equal(page.captionStyle.system,false);assert.equal(page.captionStyle.foreground,'#FFFFFFFF');assert.equal(page.subtitle,'Live cue')});
test('the hidden Player retires its watcher and rereads the current system style on return',()=>{const page=player();page.onPageHide();assert.equal(PS.listeners.size,0);pf.external(true,nativeStyle(175));assert.equal(page.captionStyle.system,false);page.onPageShow();assert.equal(page.captionStyle.scale,1.75)});
test('PiP switches between plain and outlined text without losing the cue or an authored run', () => {
  player().onPageHide();
  const c = new PiPSubtitleController(()=>assert.fail('PiP failed'));
  nodes.push(c);
  c.setText('cue');
  const node = c.makeNode(p.systemPlatform.uiContext()).builderNode;
  pf.external(true,nativeStyle());
  assert.equal(node.params.runs.length,1);
  assert.equal(node.params.runs[0].text,'cue');
  assert.equal(node.params.style.edge,'uniform');
  pf.external(true,{...nativeStyle(),fontEdgeType:'none'});
  assert.equal(node.params.runs.length,0);
  assert.equal(node.params.text,'cue');
  c.setText('cue',[{text:'cue',bold:true}]);
  pf.external(true,nativeStyle());
  assert.equal(node.params.runs[0].bold,true);
  c.setText('');
  assert.equal(node.params.runs.length,0);
});
test('PiP recomputes physical shadow geometry when the owning window changes', () => {
  player().onPageHide();
  const c = new PiPSubtitleController(()=>assert.fail('unexpected PiP failure'));
  nodes.push(c);
  c.setText('same');
  const build = density => c.makeNode({...p.systemPlatform.uiContext(),vp2px:v=>density*v}).builderNode;
  const first = build(1.5);
  pf.external(true,{...nativeStyle(),fontEdgeType:'dropShadow'});
  const shadows = node => JSON.parse(JSON.stringify(node.params.shadows));
  assert.deepEqual(shadows(first),[{color:'#FF000000',radius:3,offsetX:3,offsetY:3}]);
  const next = build(2.25);
  assert.equal(first.disposed,1);
  assert.deepEqual(shadows(next),[{color:'#FF000000',radius:5,offsetX:5,offsetY:5}]);
  pf.external(true,{...nativeStyle(200),fontEdgeType:'depressed'});
  assert.deepEqual(shadows(next),[{color:'#FF000000',radius:5,offsetX:-2.5,offsetY:-2.5},{color:'#FFFFFFFF',radius:5,offsetX:2.5,offsetY:2.5}]);
  assert.equal(next.params.text,'same');
});
test('PiP uses its own UIContext and follows global style changes without replacing caption text',()=>{player().onPageHide();const c=new PiPSubtitleController(()=>{});nodes.push(c);c.setText('Two lines\n字幕');const frame=c.makeNode(p.systemPlatform.uiContext());c.aboutToResize({width:280,height:180});const baseline=frame.builderNode.params.fontSize;pf.external(true,nativeStyle());assert.equal(frame.builderNode.params.fontSize,baseline*1.5);assert.equal(frame.builderNode.params.style.foreground,'#FFFF0000');assert.equal(frame.builderNode.params.text,'Two lines\n字幕');assert.ok(frame.builderNode.params.maxLines<=4)});
test('small PiP retains two enlarged lines when they fit inside its actual height',()=>{player().onPageHide();const c=new PiPSubtitleController(()=>{});nodes.push(c);c.setText('Native Bold Italic Green 字幕');const node=c.makeNode(p.systemPlatform.uiContext()).builderNode;c.aboutToResize({width:160,height:90});pf.external(true,nativeStyle(200));assert.equal(node.params.fontSize,20);assert.equal(node.params.maxLines,2);assert.equal(node.params.text,'Native Bold Italic Green 字幕');assert.ok(node.params.maxLines*node.params.fontSize*1.4+node.params.bottom+10<=90)});
test('enlarged PiP captions still respect a genuinely shorter viewport and recover after resize',()=>{player().onPageHide();const c=new PiPSubtitleController(()=>{});nodes.push(c);c.setText('First\nSecond');const node=c.makeNode(p.systemPlatform.uiContext()).builderNode;pf.external(true,nativeStyle(200));c.aboutToResize({width:160,height:50});assert.equal(node.params.maxLines,1);c.aboutToResize({width:160,height:90});assert.equal(node.params.maxLines,2);pf.external(false,nativeStyle(200));assert.equal(node.params.fontSize,10);assert.equal(node.params.maxLines,2);assert.equal(node.params.text,'First\nSecond')});
test('PiP caption observer remains active after the main page hides and releases on container disappearance',()=>{const page=player(),c=new PiPSubtitleController(()=>{});nodes.push(c);c.setText('cue');const frame=c.makeNode(p.systemPlatform.uiContext());page.onPageHide();assert.equal(PS.listeners.size,1);pf.external(true,nativeStyle(175));assert.equal(frame.builderNode.params.style.scale,1.75);c.aboutToDisappear();assert.equal(PS.listeners.size,0);assert.equal(pf.hooks.get('styleChange').size,0)});
test('PiP rebuild seeds current text and style and retains at most one observer per live container',()=>{player().onPageHide();const c=new PiPSubtitleController(()=>{});nodes.push(c);c.setText('cue');const old=c.makeNode(p.systemPlatform.uiContext()).builderNode;pf.external(true,nativeStyle());c.aboutToDisappear();pf.external(true,nativeStyle(175));const next=c.makeNode(p.systemPlatform.uiContext()).builderNode;assert.equal(old.disposed,1);assert.equal(next.params.style.scale,1.75);assert.equal(next.params.text,'cue');assert.equal(PS.listeners.size,1)});
test('failed PiP node release does not retain a native caption subscription',()=>{player().onPageHide();const c=new PiPSubtitleController(()=>{});nodes.push(c);const frame=c.makeNode(p.systemPlatform.uiContext());try{p.systemPlatform.failNodeDispose=true;c.dispose();assert.equal(c.isReleased,false);assert.equal(PS.listeners.size,0);}finally{p.systemPlatform.failNodeDispose=false;c.dispose();}assert.equal(frame.builderNode.disposed,1)});
(async()=>{for(const[name,fn]of tests){try{await fn();console.log('PASS '+name)}finally{while(views.length){const v=views.pop();if(v.aboutToDisappear)v.aboutToDisappear();}while(nodes.length)nodes.pop().dispose();cf.failOff=pf.failOff=0;S.release();PS.release();await p.settle()}}console.log(`${tests.length} caption page/player/PiP regressions passed. Page methods and BuilderNode fixtures do not prove native pixels.`)})().catch(e=>{console.error(e);process.exitCode=1});
