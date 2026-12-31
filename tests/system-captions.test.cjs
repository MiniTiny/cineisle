const assert=require('node:assert/strict');
const h=require('./feature-regression.test.cjs');
const {SystemCaptions:S}=h.load('service/SystemCaptions.ets');
const {CaptionConfig,CaptionSnapshot,captionColor,validCaptionConfig,copyCaptionConfig,sameCaptionConfig,captionRenderStyle,CAPTION_EDGES,CAPTION_FAMILIES}=h.load('utils/CaptionStyle.ts');
const fixture=h.platform.get('@ohos.accessibility').fixture;
const tests=[],test=(name,fn)=>tests.push([name,fn]),handles=[];
test('window-only colors require measured captions, transparent ARGB retains the plain path',()=>{
 const {needsCaptionRaster} = h.load('utils/CaptionStyle.ts');
 const c = target(); c.edge='none'; c.background='#00000000';
 for(const color of ['#01000000','#1ABC','#FFF',-65536,0x01000000]){
  c.window=color;
  assert.equal(needsCaptionRaster(captionRenderStyle(c)),true);
 }
 for(const color of ['#00FFFFFF','#0FFF',0]){
  c.window=color;
  assert.equal(needsCaptionRaster(captionRenderStyle(c)),false);
 }
 c.enabled=false;c.window='#FF0000FF';
 assert.equal(needsCaptionRaster(captionRenderStyle(c)),false);
});
test('unsized cue windows round each Media3 inset before doubling and stay inside the viewport',()=>{
 const {captionWindowInsetPx} = h.load('utils/CaptionStyle.ts');
 assert.equal(captionWindowInsetPx(20,80,200),6);
 assert.equal(captionWindowInsetPx(19.9,80,200),4);
 assert.equal(captionWindowInsetPx(60,80,200),16);
 assert.equal(captionWindowInsetPx(60,80,85),2);
 assert.equal(captionWindowInsetPx(60,81,80),0);
});
function observe(cb){const off=S.observe(cb);handles.push(off);return off}
function target(){return Object.assign(new CaptionConfig(),{enabled:true,fontScale:150,family:'sansSerif',foreground:'#FFFF0000',background:'#FF00FF00',window:'#00000000',edge:'uniform'})}
for(const [input,result]of [[0xffff0000,'#FFFF0000'],[-65536,'#FFFF0000'],[0,'#00000000'],['#ff0000ff','#FF0000FF'],['#f00','#F00'],['#f00f','#F00F'],['#aBcDeF','#ABCDEF']])test('native color retains channel order '+input,()=>assert.equal(captionColor(input),result));
test('invalid colors and out-of-range values never reach the renderer',()=>{for(const c of [NaN,Infinity,-2147483649,4294967296,1.2,'red','#12','#12345','#GG000000',' #FFFFFF'])assert.equal(captionColor(c),undefined)});
test('disabled system preference preserves selected media subtitles with the existing per-view default style',()=>{const c=target();c.enabled=false;const s=captionRenderStyle(c),pip=captionRenderStyle(c,'#AA000000');assert.deepEqual([s.scale,s.foreground,s.background,s.window,s.edge],[1,'#FFFFFFFF','#99000000','#00000000','none']);assert.equal(pip.background,'#AA000000')});
test('enabled configuration scales subtitle font and preserves all native colors and edge selection',()=>{const s=captionRenderStyle(target());assert.deepEqual([s.scale,s.foreground,s.background,s.window,s.family,s.edge],[1.5,'#FFFF0000','#FF00FF00','#00000000','sans-serif','uniform'])});
test('all native family and edge choices are retained in valid configurations',()=>{for(const family of CAPTION_FAMILIES)for(const edge of CAPTION_EDGES){const c=Object.assign(target(),{family,edge});assert.equal(validCaptionConfig(c),true);assert.equal(captionRenderStyle(c).edge,edge)}});
test('percentage range is finite and system-defined; malformed configuration falls back',()=>{for(const fontScale of [0,201,NaN,Infinity]){const c=Object.assign(target(),{fontScale});assert.equal(validCaptionConfig(c),false);assert.equal(captionRenderStyle(c).scale,1)}for(const fontScale of [1,100,200])assert.equal(validCaptionConfig(Object.assign(target(),{fontScale})),true)});
test('snapshot clones cannot mutate system state or another observer',()=>{const one=S.read();one.config.fontScale=3;assert.equal(S.snapshot().config.fontScale,100);const c=target();const d=copyCaptionConfig(c);d.foreground='#FF0000FF';assert.equal(c.foreground,'#FFFF0000')});
test('missing capability never accesses the deprecated native getter',()=>{h.capabilities.delete('SystemCapability.BarrierFree.Accessibility.Hearing');const s=S.read();assert.equal(s.available,false);assert.equal(fixture.calls.length,0)});
test('shared named native listeners update two views and unregister only after the last release',()=>{const a=[],b=[],offA=observe(s=>a.push(s)),offB=observe(s=>b.push(s));assert.equal(fixture.hooks.get('styleChange').size,1);assert.equal(fixture.hooks.get('enableChange').size,1);assert.deepEqual(fixture.calls.filter(x=>x[0]==='on').map(x=>x[2]),['captionStyleChanged','captionEnableChanged']);const c=target();fixture.external(true,{fontFamily:c.family,fontScale:c.fontScale,fontColor:c.foreground,backgroundColor:c.background,windowColor:c.window,fontEdgeType:c.edge});assert.equal(a.at(-1).config.fontScale,150);assert.equal(b.at(-1).config.fontScale,150);offA();assert.equal(fixture.hooks.get('styleChange').size,1);offB();offB();assert.equal(fixture.hooks.get('styleChange').size,0);assert.equal(fixture.hooks.get('enableChange').size,0)});
test('a failing retired view cannot prevent other views from receiving styles or releasing listeners',()=>{const off=observe(()=>{throw Error('retired')});let last;observe(s=>last=s);fixture.external(true,{...fixture.style,fontScale:160});assert.equal(last.config.fontScale,160);off()});
test('native getter and malformed styles fall back without disabling track selection',()=>{fixture.failGet=1;assert.equal(S.read().available,false);const off=observe(()=>{});fixture.external(true,{...fixture.style,fontScale:NaN});assert.equal(S.snapshot().available,false);assert.equal(S.snapshot().issue,'caption_invalid');off()});
test('listener registration failure is reported and a later foreground read can recover',()=>{fixture.failOn=1;observe(()=>{});assert.equal(S.snapshot().available,false);assert.equal(S.read().available,true);assert.equal(fixture.hooks.get('styleChange').size,1)});
test('partial unregistration failure retains at most one native callback and a later release cleans it',()=>{const off=observe(()=>{});fixture.failOff=1;off();assert.equal(fixture.hooks.get('styleChange').size,1);const again=observe(()=>{});assert.equal(fixture.hooks.get('styleChange').size,1);again();assert.equal(fixture.hooks.get('styleChange').size,0)});
test('unconfirmed native cleanup falls back until it can be retried without accumulating registrations',()=>{const off=observe(()=>{});fixture.failOff=5;off();const again=observe(()=>{});assert.equal(S.snapshot().available,false);assert.equal(fixture.calls.filter(x=>x[0]==='on').length,2);fixture.failOff=0;S.read();assert.equal(S.snapshot().available,true);assert.equal(fixture.hooks.get('styleChange').size,1);again()});
test('registration that throws after taking effect is cleaned before another registration attempt',()=>{const on=fixture.manager.on;let fail=true;fixture.manager.on=function(...args){on.apply(this,args);if(fail){fail=false;throw Error('after_registration')}};try{observe(()=>{});assert.equal(S.snapshot().available,false);assert.equal(fixture.hooks.get('styleChange').size,1);assert.equal(S.read().available,true);assert.equal(fixture.hooks.get('styleChange').size,1)}finally{fixture.manager.on=on}});
test('Apply changes actual system fields and returns only verified normalized readback',async()=>{const base=S.read().config,c=target();const state=await S.save(base,c);assert.equal(state.available,true);assert.equal(fixture.enabled,true);assert.equal(fixture.style.fontScale,150);assert.ok(sameCaptionConfig(state.config,c));assert.equal(fixture.calls.filter(x=>x[0]==='style').length,1)});
test('read-only observation and drafts perform no native setting writes',()=>{observe(()=>{});const c=copyCaptionConfig(S.snapshot().config);c.fontScale=150;S.read();assert.equal(fixture.calls.filter(x=>['style','enabled'].includes(x[0])).length,0)});
test('a stale editor cannot overwrite a different external system configuration',async()=>{const base=S.read().config;fixture.external(true,{...fixture.style,fontScale:175});await assert.rejects(S.save(base,target()),/caption_changed/);assert.equal(fixture.style.fontScale,175);assert.equal(fixture.calls.filter(x=>x[0]==='style').length,0)});
test('an already desired external value is an idempotent success with no write',async()=>{const base=S.read().config,c=target();fixture.external(c.enabled,{fontFamily:c.family,fontScale:c.fontScale,fontColor:c.foreground,backgroundColor:c.background,windowColor:c.window,fontEdgeType:c.edge});const result=await S.save(base,c);assert.ok(sameCaptionConfig(result.config,c));assert.equal(fixture.calls.filter(x=>x[0]==='style').length,0)});
test('invalid draft is rejected before native access or setting writes',async()=>{const base=S.read().config;fixture.calls.length=0;const c=target();c.foreground='invalid';await assert.rejects(S.save(base,c),/caption_invalid/);assert.equal(fixture.calls.length,0)});
test('style failure before mutation keeps the original confirmed configuration',async()=>{const base=S.read().config;fixture.failStyle=1;await assert.rejects(S.save(base,target()),/caption_save_failed/);assert.ok(sameCaptionConfig(S.read().config,base))});
test('style failure after mutation restores the captured original fields',async()=>{const base=S.read().config;fixture.failStyleAfter=1;await assert.rejects(S.save(base,target()),/caption_save_failed/);assert.ok(sameCaptionConfig(S.read().config,base))});
test('enable failure after style mutation restores both original fields',async()=>{const base=S.read().config;fixture.failEnabled=1;await assert.rejects(S.save(base,target()),/caption_save_failed/);assert.ok(sameCaptionConfig(S.read().config,base))});
test('failed compensation is reported as unconfirmed rather than saved or restored',async()=>{const base=S.read().config;fixture.failEnabled=2;await assert.rejects(S.save(base,target()),/caption_save_unconfirmed/)});
test('an external writer during Apply keeps ownership and is never overwritten by compensation',async()=>{const base=S.read().config;fixture.afterEnabled=()=>{fixture.afterEnabled=undefined;fixture.external(true,{...fixture.style,fontScale:180})};await assert.rejects(S.save(base,target()),/caption_save_unconfirmed/);assert.equal(fixture.style.fontScale,180);assert.equal(fixture.calls.filter(x=>x[0]==='style').length,1)});
test('serialized Apply operations validate their own expected base instead of losing earlier accepted settings',async()=>{const base=S.read().config;const first=S.save(base,target());const second=S.save(base,Object.assign(target(),{fontScale:175}));await first;await assert.rejects(second,/caption_changed/);assert.equal(fixture.style.fontScale,150)});
(async()=>{for(const[name,fn]of tests){h.reset();fixture.reset();S.listeners.clear();S.manager=undefined;S.styleHook=S.enableHook=S.reading=false;S.state=new CaptionSnapshot();S.work=Promise.resolve();h.capabilities.add('SystemCapability.BarrierFree.Accessibility.Hearing');try{await fn();console.log('PASS '+name)}finally{while(handles.length)handles.pop()();fixture.failOff=0;S.release()}}console.log(`${tests.length} system caption regressions passed. Native/OS globals and rendered text need separate acceptance.`)})().catch(e=>{console.error(e);process.exitCode=1});
