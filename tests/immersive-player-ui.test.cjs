// Product ArkUI SDK compilation and registered callbacks; native geometry is a separate gate.
const assert=require('node:assert/strict');
const {render,flat,button}=require('./brand-forms.test.cjs');
const tests=[],test=(n,f)=>tests.push([n,f]);
function player(overrides={},scale=1){const calls=[];const f=render('Player',{alive:true,visible:true,locked:false,immersive:true,controlsVisible:true,state:'playing',route:{item:{Id:'e2',Name:'Episode',Type:'Episode'},sources:[]},duration:60000,surfaceWidth:400,surfaceHeight:300,controller:{setSpeed(){},setVolume:v=>{calls.push(['volume',v]);return true},seek:v=>calls.push(['seek',v])},system:{sync(){},refreshAutoPiP(){},previous:()=>calls.push(['previous']),next:()=>calls.push(['next'])},...overrides},scale);return {...f,calls};}
for(const [width,height,scale]of [[320,700,1],[320,700,2],[760,280,1],[760,280,2]])test(`full-screen ${width}×${height}/${scale}x preserves one video surface and scrolling controls`,()=>{const f=player({viewportWidth:width,viewportHeight:height,options:true},scale),nodes=flat(f.roots);assert.equal(nodes.filter(n=>n.type==='XComponent').length,1);assert.equal(nodes.filter(n=>n.type==='Scroll').length,1);assert.ok(button(f,'player_exit_fullscreen'));assert.ok(button(f,'previous_episode'));const scroll=nodes.find(n=>n.type==='Scroll');assert.equal(scroll.attrs.width[0],'100%');assert.ok(scroll.attrs.height[0]<=height*.68);assert.ok(nodes.some(n=>n.attrs.width?.[0]==='100%'&&n.attrs.height?.[0]==='100%'&&n.attrs.hitTestBehavior?.[0]===2));const pan=f.gestures.find(g=>g.type==='PanGesture');assert.equal(pan.args[0].direction,2)});
test('hidden immersive controls leave the single tap surface available',()=>{const f=player({controlsVisible:false});assert.equal(button(f,'pause'),undefined);assert.equal(button(f,'back'),undefined);assert.equal(flat(f.roots).filter(n=>n.type==='XComponent').length,1);const tap=f.gestures.find(g=>g.type==='TapGesture'&&g.args[0].count===1);tap.callbacks.onAction({});assert.equal(f.view.controlsVisible,true)});
test('back and full-screen buttons leave immersive mode before leaving the page',()=>{for(const action of ['back','player_exit_fullscreen']){const f=player();button(f,action).attrs.onClick[0]();assert.equal(f.view.immersive,false);assert.ok(!f.events.some(e=>e[0]==='back'))}});
test('normal layout retains its explicit full-screen action and one video surface',()=>{const f=player({immersive:false,viewportWidth:760,viewportHeight:280});assert.ok(button(f,'player_fullscreen'));assert.equal(flat(f.roots).filter(n=>n.type==='XComponent').length,1);button(f,'player_fullscreen').attrs.onClick[0]();assert.equal(f.view.immersive,true)});
test('previous and next native buttons invoke distinct guarded system actions',()=>{const f=player({options:true});button(f,'previous_episode').attrs.onClick[0]();button(f,'next_episode').attrs.onClick[0]();assert.deepEqual(f.calls,[['previous'],['next']])});
test('night opacity is confined to a noninteractive video overlay beneath the controls',()=>{const f=player({night:true,dimOpacity:.9,options:true}),nodes=flat(f.roots);const dim=nodes.find(n=>n.type==='Column'&&n.attrs.opacity?.[0]===.9);assert.ok(dim);assert.equal(dim.attrs.hitTestBehavior[0],1);assert.equal(flat(dim.children).filter(n=>n.type==='Button').length,0);assert.ok(button(f,'player_exit_fullscreen'));assert.equal(button(f,'player_exit_fullscreen').attrs.opacity,undefined);const toggle=nodes.find(n=>n.type==='Toggle'&&n.attrs.accessibilityText?.[0]==='app.string.player_night_mode');toggle.attrs.onChange[0](false);assert.equal(f.view.night,false)});
test('relative-volume slider adjusts AVPlayer volume and exposes the system-volume distinction',()=>{const f=player({options:true}),nodes=flat(f.roots);const slider=nodes.find(n=>n.type==='Slider'&&n.attrs.accessibilityText?.[0]==='app.string.player_relative_volume');assert.equal(slider.args[0].max,100);slider.attrs.onChange[0](25,2);assert.deepEqual(f.calls,[['volume',.25]]);assert.equal(f.view.volume,.25);assert.ok(nodes.some(n=>n.type==='Text'&&n.args[0]==='app.string.player_relative_volume_hint'))});
test('brightness slider persists only a native-acknowledged value for the current account',async()=>{const f=player({options:true,window:{setBrightness:async()=>true}});f.view.ownerClient=f.AppService.client;f.settings.playerUi={gestures:true,seek:true,zoom:true,startMaximized:false,autoPiP:false,back:5000,forward:15000,rememberBrightness:true};const slider=flat(f.roots).find(n=>n.type==='Slider'&&n.attrs.accessibilityText?.[0]==='app.string.player_window_brightness');assert.equal(slider.args[0].min,0);assert.equal(slider.args[0].max,100);await slider.attrs.onChange[0](40,2);await new Promise(setImmediate);assert.equal(f.view.windowBrightness,.4);assert.equal(f.settings.playerUi.brightness,.4)});
test('opening playback options reads fresh window brightness without changing it', () => {
  let value = 5 / 255, reads = 0;
  const f = player({ windowBrightness: .5, window: { get brightness() { reads++; return value; } } });
  const redraw = () => {
    const before = new Set(flat(f.roots));
    f.view.initialRender();
    const options = flat(f.roots).find(n => !before.has(n) && n.type === 'Button' &&
      n.attrs.accessibilityText?.[0] === 'app.string.playback_options');
    assert.ok(options);
    return options.attrs.onClick[0];
  };
  const open = button(f, 'playback_options').attrs.onClick[0];
  open();
  assert.equal(f.view.options, true);
  assert.equal(f.view.windowBrightness, 5 / 255);
  assert.equal(reads, 1);
  value = 0;
  const close = redraw();
  open();
  assert.equal(f.view.options, true);
  close();
  assert.equal(f.view.options, false);
  assert.equal(reads, 1);
  const reopen = redraw();
  open();
  assert.equal(f.view.options, false);
  assert.equal(reads, 1);
  reopen();
  assert.equal(f.view.options, true);
  assert.equal(f.view.windowBrightness, 0);
  assert.equal(reads, 2);
});
test('brightness slider zero retains a confirmed zero preference',async()=>{const calls=[],f=player({options:true,window:{setBrightness:async value=>{calls.push(value);return true;}}});f.view.ownerClient=f.AppService.client;f.settings.playerUi={gestures:true,seek:true,zoom:true,startMaximized:false,autoPiP:false,back:5000,forward:15000,rememberBrightness:true};const slider=flat(f.roots).find(n=>n.type==='Slider'&&n.attrs.accessibilityText?.[0]==='app.string.player_window_brightness');await slider.attrs.onChange[0](0,2);await new Promise(setImmediate);assert.deepEqual(calls,[0]);assert.equal(f.view.windowBrightness,0);assert.equal(f.settings.playerUi.brightness,0)});
test('night opacity native callback saves the bounded per-account preference',()=>{const f=player({options:true});f.view.ownerClient=f.AppService.client;const slider=flat(f.roots).find(n=>n.type==='Slider'&&n.attrs.accessibilityText?.[0]==='app.string.player_dim_opacity');slider.attrs.onChange[0](90,2);assert.equal(f.view.dimOpacity,.9);assert.equal(f.settings.playerUi.dimOpacity,.9)});
test('control lock retains an undimmed unlock target and hides settings',()=>{const f=player({controlsLocked:true,options:true,night:true});assert.ok(button(f,'controls_unlock'));assert.equal(button(f,'playback_options'),undefined);assert.equal(button(f,'previous_episode'),undefined);button(f,'controls_unlock').attrs.onClick[0]();assert.equal(f.view.controlsLocked,false);assert.equal(f.view.controlsVisible,true)});
test('PIN replaces the private video and all viewing controls',()=>{const f=player({locked:true,options:true,night:true});assert.equal(flat(f.roots).some(n=>n.type==='XComponent'),false);assert.equal(button(f,'player_exit_fullscreen'),undefined)});
test('vertical and brightness-memory settings have native, persisted account bindings',()=>{const f=render('Settings');f.view.ownerClient=f.AppService.client;const checkbox=key=>flat(f.roots).find(n=>n.type==='Checkbox'&&n.attrs.accessibilityText?.[0]==='app.string.'+key);checkbox('player_vertical_gesture').attrs.onChange[0](false);checkbox('player_remember_brightness').attrs.onChange[0](true);assert.equal(f.settings.playerUi.vertical,false);assert.equal(f.settings.playerUi.rememberBrightness,true);f.settings.playerUi.brightness=.3;checkbox('player_remember_brightness').attrs.onChange[0](false);assert.equal(f.settings.playerUi.brightness,-1)});
if(require.main===module)(async()=>{for(const[n,f]of tests){await f();console.log('PASS '+n)}console.log(`${tests.length} immersive player UI regressions passed. Real SDK builders with explicit callback fixtures do not prove physical gestures or native geometry.`)})().catch(e=>{console.error(e);process.exitCode=1});
