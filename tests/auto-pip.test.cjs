// Product playback with explicit SDK fixtures; no native PiP/window acceptance claim.
const assert=require('node:assert/strict');
const h=require('./player-regression.test.cjs'),sdk=h.systemPlatform;
const {SystemPlayback}=h.load('service/SystemPlayback.ets'),{PlaybackController}=h.load('service/PlaybackController.ets');
const {AppLock}=h.load('service/AppLock.ets');
const tests=[],test=(name,fn)=>tests.push([name,fn]),all=[];
async function rig(enabled=true,type='Episode'){
 let system;const flags={enabled,errors:[]};const route=h.route(type==='Episode'?h.episode('a',1,1):{Id:'m',Name:'Movie',Type:'Movie'});
 const controller=new PlaybackController({report:async()=>{}},{state:()=>system?.sync(true),time:()=>system?.sync(),tracks(){},subtitle(){},error:e=>flags.errors.push(e),reportError(){},complete(){},beforePlay:()=>system.permitPlay()});
 system=new SystemPlayback(sdk.context,controller,{},route,{changed:v=>flags.state=v,error:e=>flags.errors.push(e),next:async()=>{},stopped(){}},()=>flags.enabled);
 all.push(system);await system.initialize();await controller.open(route,'surface');await h.settle();return {s:system,c:controller,n:h.nativePlayers.at(-1),flags};
}
test('default disabled auto PiP does not precreate a window and pauses on background',async()=>{const r=await rig(false);assert.equal(sdk.windows.length,0);await r.s.background();await h.settle();assert.equal(sdk.windows.length,0);assert.equal(r.n.state,'paused')});
test('enabled preference prepares one controller and arms native auto enter only while playing',async()=>{const r=await rig();assert.equal(sdk.windows.length,1);assert.equal(sdk.windows[0].auto,true);assert.equal(sdk.windows[0].started,0);assert.equal(sdk.taskActive,true);await r.s.pause();await h.settle();assert.equal(sdk.windows[0].auto,false);assert.equal(sdk.taskActive,false)});
test('background preserves armed native auto entry and waits for the OS callback',async()=>{const r=await rig();const wait=r.s.background();r.s.sync(true);assert.equal(sdk.windows[0].auto,true);await sdk.windows[0].autoEnter();await wait;await h.settle();assert.equal(sdk.windows.length,1);assert.equal(sdk.windows[0].started,0);assert.equal(sdk.windows[0].autoStarted,1);assert.equal(r.flags.state.pipActive,true);assert.equal(r.n.state,'playing');assert.equal(r.s.canContinue,true)});
test('native automatic STARTED callback reuses the controller and lease',async()=>{const r=await rig();await sdk.windows[0].emit('stateChange',2);await r.s.background();await h.settle();assert.equal(sdk.windows[0].started,0);assert.equal(r.s.pipActive,true);assert.equal(r.n.state,'playing')});
test('paused media never enters automatic PiP',async()=>{const r=await rig();await r.s.pause();await r.s.background();await h.settle();assert.equal(sdk.windows[0].started,0);assert.equal(r.n.state,'paused')});
test('turning preference off disarms auto entry and releases its foreground lease',async()=>{const r=await rig();r.flags.enabled=false;r.s.refreshAutoPiP();await h.settle();assert.equal(sdk.windows[0].auto,false);assert.equal(sdk.taskActive,false);await r.s.background();assert.equal(r.n.state,'paused')});
test('control-lock policy disarms automatic entry without preventing manual controls',async()=>{const r=await rig();r.flags.enabled=false;r.s.refreshAutoPiP();await h.settle();await r.s.startPiP();assert.equal(sdk.windows[0].started,1)});
test('PIN gate blocks automatic startup and disarms an already prepared controller',async()=>{const r=await rig();AppLock.locked=true;r.s.refreshAutoPiP();await r.s.background();await h.settle();assert.equal(sdk.windows[0].auto,false);assert.equal(sdk.windows[0].started,0);assert.equal(r.n.state,'paused')});
test('unsupported PiP leaves normal playback and background pause usable',async()=>{sdk.enabled=false;const r=await rig();assert.equal(sdk.windows.length,0);await r.s.background();assert.equal(r.n.state,'paused')});
test('lease denial never enables native auto enter or hidden playback',async()=>{sdk.failTask=true;const r=await rig();assert.equal(sdk.windows[0].auto,false);await r.s.background();await h.settle();assert.equal(r.n.state,'paused');assert.equal(r.s.canContinue,false)});
test('native auto entry failure falls back to a paused player in background',async()=>{const r=await rig();const wait=r.s.background();await sdk.windows[0].emit('stateChange',6);await wait;await h.settle();assert.equal(r.flags.state.pipActive,false);assert.equal(r.n.state,'paused')});
test('missing native auto callback times out, pauses and rejects late entry',async()=>{const r=await rig();await r.s.background();assert.equal(r.n.state,'paused');assert.equal(sdk.windows[0].auto,false);await sdk.windows[0].emit('stateChange',2);await h.settle();assert.equal(r.s.pipActive,false);assert.equal(r.n.state,'paused')});
test('foreground return while awaiting auto entry cannot pause the visible player',async()=>{const r=await rig();const wait=r.s.background();r.s.foreground();await wait;assert.equal(r.n.state,'playing');assert.equal(r.s.hidden,false)});
test('exiting during automatic controller creation disables the late window',async()=>{const gate=h.deferred();sdk.createPiPWait=gate.promise;const work=rig();await h.settle();const s=all.at(-1),closing=s.dispose();gate.resolve();await work;await closing;assert.equal(sdk.windows[0].auto,false);assert.equal(sdk.windows[0].started,0);assert.equal(sdk.taskActive,false)});
test('new playback owner tears down the old armed controller before arming its own',async()=>{const one=await rig(),old=sdk.windows[0];const two=await rig();assert.equal(one.s.isClosed,true);assert.equal(old.auto,false);assert.equal(sdk.windows.at(-1).auto,true);assert.equal(two.s.isClosed,false)});
const taskEvents = () => sdk.calls.map(c => c[0]).filter(name => name === 'taskStart' || name === 'taskStop');
for (const reason of ['preference', 'PIN', 'pause']) {
  test('late auto grant is released without cooldown after ' + reason, async () => {
    const gate = h.deferred();
    sdk.taskWait = gate.promise;
    const r = await rig();
    let paused;
    try {
      assert.deepEqual(taskEvents(), ['taskStart']);
      if (reason === 'pause') { paused = r.s.pause(); }
      if (reason === 'preference') { r.flags.enabled = false; }
      if (reason === 'PIN') { AppLock.locked = true; }
      r.s.refreshAutoPiP();
      await h.settle();
    } finally {
      gate.resolve();
      await paused;
      await h.settle();
      AppLock.locked = false;
    }
    assert.deepEqual(taskEvents(), ['taskStart', 'taskStop']);
    assert.equal(sdk.windows[0].auto, false);
    assert.equal(sdk.taskActive, false);
    assert.deepEqual(r.flags.errors, []);
    r.flags.enabled = true;
    if (reason === 'pause') { await r.s.play(); }
    else { r.s.refreshAutoPiP(); }
    await h.settle();
    assert.deepEqual(taskEvents(), ['taskStart', 'taskStop', 'taskStart']);
    assert.equal(sdk.windows[0].auto, true);
    assert.equal(sdk.taskActive, true);
  });
}
test('a rejected request that has been withdrawn does not suppress the next attempt', async () => {
  const gate = h.deferred();
  sdk.taskWait = gate.promise;
  const r = await rig();
  r.flags.enabled = false;
  r.s.refreshAutoPiP();
  sdk.failTask = true;
  gate.resolve();
  await h.settle();
  assert.deepEqual(r.flags.errors, []);
  assert.equal(sdk.taskActive, false);
  sdk.failTask = false;
  r.flags.enabled = true;
  r.s.refreshAutoPiP();
  await h.settle();
  assert.deepEqual(taskEvents(), ['taskStart', 'taskStart']);
  assert.equal(sdk.windows[0].auto, true);
});
test('a real grant denial is visible and playback ticks respect retry delay', async () => {
  sdk.failTask = true;
  const r = await rig();
  for (let i = 0; i < 10; i++) { r.s.sync(true); }
  await h.settle();
  assert.deepEqual(taskEvents(), ['taskStart']);
  assert.deepEqual(r.flags.errors, ['background_unavailable', 'auto_pip_failed']);
  assert.equal(sdk.windows[0].auto, false);
});
test('revoking an in-flight auto request preserves independent audio playback', async () => {
  const gate = h.deferred();
  sdk.taskWait = gate.promise;
  const r = await rig();
  const audio = r.s.setBackground(true);
  await h.settle();
  r.flags.enabled = false;
  r.s.refreshAutoPiP();
  gate.resolve();
  await audio;
  await h.settle();
  assert.equal(sdk.windows[0].auto, false);
  assert.deepEqual(taskEvents(), ['taskStart']);
  assert.equal(r.s.canContinue, true);
  await r.s.setBackground(false);
  assert.deepEqual(taskEvents(), ['taskStart', 'taskStop']);
});
for (const phase of ['armed', 'entering', 'active']) {
  test('disabling background audio keeps the PiP task while ' + phase, async () => {
    const r = await rig();
    await r.s.setBackground(true);
    const wait = phase === 'armed' ? undefined : r.s.background();
    if (phase === 'active') { await sdk.windows[0].autoEnter(); }
    await r.s.setBackground(false);
    assert.deepEqual(taskEvents(), ['taskStart']);
    assert.equal(sdk.taskActive, true);
    if (phase !== 'active') {
      const entering = wait || r.s.background();
      await sdk.windows[0].autoEnter();
      await entering;
    }
    await wait;
    await h.settle();
    assert.equal(r.s.canContinue, true);
    assert.equal(r.flags.state.pipActive, true);
    assert.equal(r.n.state, 'playing');
    assert.deepEqual(r.flags.errors, []);
    await r.s.pause();
    assert.deepEqual(taskEvents(), ['taskStart', 'taskStop']);
  });
}
test('re-enabling auto entry during task release reclaims it once without a later tick', async () => {
  const r = await rig();
  const manager = h.platform.get('@ohos.resourceschedule.backgroundTaskManager');
  const stop = manager.stopBackgroundRunning, gate = h.deferred();
  let pending = false;
  manager.stopBackgroundRunning = async (...args) => {
    pending = true;
    await gate.promise;
    return stop.apply(manager, args);
  };
  try {
    r.flags.enabled = false;
    r.s.refreshAutoPiP();
    await h.settle();
    assert.equal(pending, true);
    r.flags.enabled = true;
    for (let i = 0; i < 10; i++) { r.s.refreshAutoPiP(); }
    assert.equal(sdk.windows[0].auto, false);
  } finally {
    gate.resolve();
    await h.settle();
    manager.stopBackgroundRunning = stop;
  }
  assert.deepEqual(taskEvents(), ['taskStart', 'taskStop', 'taskStart']);
  assert.equal(sdk.windows[0].auto, true);
  assert.equal(sdk.taskActive, true);
  assert.deepEqual(r.flags.errors, []);
});
for (const audio of [false, true]) {
  test('late native entry after cancellation respects background audio ' + audio, async () => {
    const r = await rig();
    if (audio) { await r.s.setBackground(true); }
    const window = sdk.windows[0];
    const wait = r.s.background();
    r.flags.enabled = false;
    r.s.refreshAutoPiP();
    await window.emit('stateChange', 2);
    await wait;
    await h.settle();
    assert.equal(window.stopped, 1);
    assert.equal(r.flags.state.pipActive, false);
    assert.equal(r.n.state, audio ? 'playing' : 'paused');
    assert.equal(sdk.taskActive, audio);
    assert.deepEqual(r.flags.errors, []);
  });
}
test('returning to the main window prepares the next transition without another playback tick', async () => {
  const r = await rig();
  const window = sdk.windows[0];
  const wait = r.s.background();
  await window.autoEnter();
  await wait;
  await window.emit('stateChange', 5);
  await window.emit('stateChange', 4);
  await h.settle();
  assert.equal(r.flags.state.pipActive, false);
  assert.equal(window.auto, true);
  assert.deepEqual(taskEvents(), ['taskStart']);
  const second = r.s.background();
  await window.autoEnter();
  await second;
  assert.equal(window.autoStarted, 2);
  assert.equal(r.flags.state.pipActive, true);
  assert.deepEqual(r.flags.errors, []);
});
test('gesture options change only matching commands and keep boundaries',async()=>{
 const calls=[],p=new h.Player();Object.assign(p,{alive:true,ownerClient:h.AppService.client,visible:true,locked:false,busy:false,state:'playing',surfaceWidth:400,surfaceHeight:300,duration:60000,playbackPosition:20000,controller:{seek:v=>calls.push(v),setSpeed(){}}});
 p.ui.back=12000;p.ui.forward=30000;p.doubleTap(60,100);p.doubleTap(350,100);assert.deepEqual(calls,[8000,50000]);p.ui.gestures=false;p.doubleTap(60,100);p.beginSeek(150,100);p.holdSpeed(150,100);assert.equal(calls.length,2);assert.equal(p.seekAnchor,-1);p.ui.gestures=true;p.ui.seek=false;p.beginSeek(150,100);assert.equal(p.seekAnchor,-1);p.ui.zoom=false;p.pinch(2);assert.equal(p.zoomed,false);p.ui.zoom=true;p.pinch(2);assert.equal(p.zoomed,true);
});
test('PiP control groups match episode/movie policy and never combine exclusive groups',async()=>{await rig();assert.deepEqual(sdk.windows.at(-1).config.controlGroups,[101]);await rig(true,'Movie');assert.deepEqual(sdk.windows.at(-1).config.controlGroups,[102])});
test('failed automatic precreation backs off instead of retrying on every time update',async()=>{sdk.failCreatePiP=true;const r=await rig();const count=()=>sdk.calls.filter(c=>c[0]==='pipCreate').length;assert.equal(count(),1);for(let i=0;i<20;i++)r.s.sync(true);await h.settle();assert.equal(count(),1);assert.equal(sdk.taskActive,false)});
test('player construction applies persisted default crop and the account auto PiP preference',async()=>{
 h.AppService.experience={snapshot:()=>({playerUi:{gestures:false,seek:false,zoom:false,startMaximized:true,back:10000,forward:30000,autoPiP:true}})};
 h.AppService.client={report:async()=>{}};h.setRoute(h.route({Id:'film',Name:'Film',Type:'Movie'}));const p=new h.Player();p.locked=false;p.aboutToAppear();await p.system.initialize();all.push(p.system);assert.equal(p.zoomed,true);assert.equal(p.ui.back,10000);assert.equal(p.ui.gestures,false);assert.equal(p.system.autoPiP(),true);p.controlsLocked=true;assert.equal(p.system.autoPiP(),false);p.aboutToDisappear();await h.settle();
});
if(require.main===module)(async()=>{try{for(const[name,fn]of tests){h.reset();await fn();for(const s of all.splice(0))await s.dispose();await h.settle();console.log('PASS '+name)}console.log(`${tests.length} auto PiP regressions passed. Platform fixtures do not prove native windows or OS survival.`)}finally{for(const s of all)await s.dispose()}})().catch(e=>{console.error(e);process.exitCode=1});
