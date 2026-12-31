const assert=require('node:assert/strict');
const {render,flat,button}=require('./brand-forms.test.cjs');
const tests=[],test=(n,f)=>tests.push([n,f]),intro={start:10000,end:30000,show:5000,hide:25000};
function player(props={},scale=1){const calls=[],controller={seek:ms=>calls.push(['seek',ms]),snapshot:()=>({position:30000})};const f=render('Player',{route:{item:{Id:'episode',Name:'回归媒体',Type:'Episode'},sources:[],offline:false},alive:true,visible:true,state:'playing',duration:60000,playbackPosition:6000,intro,introEnabled:true,immersive:true,controlsVisible:true,controller,...props},scale);f.calls=calls;return f;}
for(const [width,height,scale]of [[320,640,1],[360,740,2],[760,280,1],[760,280,2]])test(`valid prompt is a real scrollable action at ${width}/${scale}x`,()=>{const f=player({viewportWidth:width,viewportHeight:height},scale),b=button(f,'player_skip_intro');assert.ok(b);assert.equal(b.attrs.constraintSize[0].minHeight,scale>1?80:52);const scroll=flat(f.roots).find(n=>n.type==='Scroll');assert.ok(flat(scroll.children).includes(b));b.attrs.onClick[0]();assert.deepEqual(f.calls,[['seek',30000]]);});
test('auto-hidden controls leave one independent, bounded prompt overlay',()=>{const f=player({controlsVisible:false,viewportWidth:760}),b=button(f,'player_skip_intro'),nodes=flat(f.roots);assert.ok(b);assert.equal(nodes.some(n=>n.type==='Scroll'),false);assert.ok(nodes.some(n=>n.type==='Column'&&n.attrs.hitTestBehavior?.[0]===2&&flat(n.children).includes(b)));});
for(const props of [{intro:undefined},{playbackPosition:5000},{playbackPosition:25000},{duration:30000},{pipActive:true},{controlsLocked:true},{options:true},{locked:true}])test('invalid or unavailable prompt has no visible action: '+JSON.stringify(props),()=>{assert.equal(button(player(props),'player_skip_intro'),undefined)});
for (const controlsVisible of [true, false]) {
  test('pending jump hides the intro button with controls visible=' + controlsVisible, () => {
    const f = player({ controlsVisible, seekPending: true });
    assert.equal(button(f, 'player_skip_intro'), undefined);
  });
  for (const change of ['route', 'reload', 'clock', 'pending']) {
    test('captured intro click expires after ' + change + ', visible=' + controlsVisible, () => {
      const f = player({ controlsVisible });
      const click = button(f, 'player_skip_intro').attrs.onClick[0];
      if (change === 'route') f.view.route = { ...f.view.route, item: { Id: 'episode2', Type: 'Episode' } };
      if (change === 'reload') { f.view.clearIntro(); f.view.intro = { ...intro, end: 32000 }; }
      if (change === 'clock') f.view.controller.relativeSeekPosition = 36000;
      if (change === 'pending') f.view.seekPending = true;
      click();
      assert.deepEqual(f.calls, []);
    });
  }
}
test('player preference saves the account setting and failure retains the previous value',()=>{const f=player({options:true}),checkbox=flat(f.roots).find(n=>n.type==='Checkbox'&&n.attrs.accessibilityText?.[0]==='app.string.player_intro_skipper');checkbox.attrs.onChange[0](false);assert.equal(f.settings.playerUi.introSkipper,false);assert.equal(f.view.introEnabled,false);f.AppService.experience.update=()=>{throw Error('disk full')};checkbox.attrs.onChange[0](true);assert.equal(f.view.introEnabled,false);assert.equal(f.view.settingsMessage,'player_intro_save_failed');});
test('application settings retain an enabled default and persist the same preference',()=>{const f=render('Settings');f.view.ownerClient=f.AppService.client;const checkbox=flat(f.roots).find(n=>n.type==='Checkbox'&&n.attrs.accessibilityText?.[0]==='app.string.player_intro_skipper');assert.equal(checkbox.attrs.select[0],true);checkbox.attrs.onChange[0](false);assert.equal(f.settings.playerUi.introSkipper,false);});
(async()=>{for(const[n,fn]of tests){await fn();console.log('PASS '+n)}console.log(tests.length+' intro skipper UI regressions passed. SDK builders and callbacks do not prove native seek or geometry.')})().catch(e=>{console.error(e);process.exitCode=1});
