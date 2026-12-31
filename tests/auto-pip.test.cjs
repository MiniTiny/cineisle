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
// SDK STOPPED (4) and ERROR (6) can arrive before automatic entry ever reaches STARTED.
for (const terminal of [4, 6]) {
  for (const audio of [false, true]) {
    test('automatic entry ends before STARTED, event ' + terminal + ', independent audio ' + audio, async () => {
      const { s, c, n, flags } = await rig();
      if (audio) await s.setBackground(true);
      const win = sdk.windows[0];
      const leaving = s.background(true);
      await s.background();
      await win.emit('stateChange', terminal);
      await leaving;
      await h.settle();
      assert.equal(n.state, audio ? 'playing' : 'paused');
      assert.equal(c.resumeOnReturn, !audio);
      assert.equal(sdk.taskActive, audio);
      assert.equal(flags.state.pipActive, false);
      assert.equal(win.auto, false);
      assert.deepEqual(flags.errors, terminal === 6 ? ['auto_pip_failed'] : []);
      const errors = flags.errors.slice();
      // A repeated terminal notification and a delayed start must not consume the return.
      await win.emit('stateChange', 6);
      await win.emit('stateChange', 2);
      await h.settle();
      assert.equal(win.stopped, 1);
      assert.equal(flags.state.pipActive, false);
      assert.deepEqual(flags.errors, errors);
      assert.equal(n.state, audio ? 'playing' : 'paused');
      s.foreground();
      await h.settle();
      assert.equal(n.state, audio ? 'playing' : 'paused');
      s.foreground(true);
      await h.settle();
      assert.equal(n.state, 'playing');
      assert.equal(n.calls.filter(x => x[0] === 'play').length, audio ? 1 : 2);
      assert.equal(win.auto, true);
      assert.deepEqual(taskEvents(), audio ? ['taskStart'] : ['taskStart', 'taskStop', 'taskStart']);
    });
  }
  test('fast return after automatic terminal event preserves the visible player ' + terminal, async () => {
    const { s, n } = await rig();
    const leaving = s.background();
    const event = sdk.windows[0].emit('stateChange', terminal);
    s.foreground();
    await Promise.all([leaving, event]);
    await h.settle();
    assert.equal(n.state, 'playing');
    assert.equal(n.calls.some(x => x[0] === 'pause'), false);
    assert.equal(sdk.windows[0].auto, true);
    assert.equal(sdk.taskActive, true);
  });
  test('closing a confirmed automatic window still pauses and never restores ' + terminal, async () => {
    const { s, n, c } = await rig();
    await s.setBackground(true);
    const leaving = s.background();
    await sdk.windows[0].autoEnter();
    await leaving;
    await sdk.windows[0].emit('stateChange', terminal);
    await h.settle();
    s.foreground();
    await h.settle();
    assert.equal(c.resumeOnReturn, false);
    assert.equal(n.state, 'paused');
    assert.equal(sdk.taskActive, false);
  });
}
for (const action of ['pause', 'lock', 'focus', 'exit']) {
  test('a failed auto entry cannot restore after ' + action, async () => {
    const { s, c, n } = await rig();
    const leaving = s.background();
    await sdk.windows[0].emit('stateChange', 6);
    await leaving;
    await h.settle();
    assert.equal(c.resumeOnReturn, true);
    try {
      if (action === 'pause') await s.pause();
      if (action === 'lock') AppLock.locked = true;
      if (action === 'focus') n.emit('audioInterrupt', { eventType: 1, forceType: 0, hintType: 2 });
      if (action === 'exit') await s.dispose();
      s.foreground();
      await h.settle();
      assert.equal(n.calls.filter(x => x[0] === 'play').length, 1);
      assert.equal(n.state, action === 'exit' ? 'released' : 'paused');
      assert.equal(sdk.taskActive, false);
    } finally { AppLock.locked = false; }
  });
}
test('automatic error during cancellation cannot override background audio or report a failure', async () => {
  const { s, flags, n } = await rig();
  await s.setBackground(true);
  const leaving = s.background();
  flags.enabled = false;
  s.refreshAutoPiP();
  await sdk.windows[0].emit('stateChange', 6);
  await leaving;
  await h.settle();
  assert.deepEqual(flags.errors, []);
  assert.equal(n.state, 'playing');
  assert.equal(s.canContinue, true);
});
test('early automatic STARTED must recheck eligibility even before the page hides', async () => {
  const { flags, n } = await rig();
  flags.enabled = false;
  const win = sdk.windows[0];
  await win.emit('stateChange', 2);
  await h.settle();
  assert.equal(flags.state.pipActive, false);
  assert.equal(win.stopped, 1);
  assert.equal(win.auto, false);
  assert.equal(sdk.taskActive, false);
  assert.equal(n.state, 'playing');
});
test('an abandoned window error cannot pause audio after the main window has returned', async () => {
  const { s, n, flags } = await rig();
  const leaving = s.background();
  s.foreground();
  await leaving;
  await sdk.windows[0].emit('stateChange', 6);
  await h.settle();
  assert.deepEqual(flags.errors, []);
  assert.deepEqual(taskEvents(), ['taskStart']);
  assert.equal(n.state, 'playing');
  assert.equal(sdk.windows[0].auto, true);
});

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
for (const prior of ['idle', 'restored']) {
  test('page disposal while only waiting for automatic entry releases the next player ' + prior, async () => {
    const { s, flags } = await rig();
    const win = sdk.windows[0];
    if (prior === 'restored') {
      await win.autoEnter();
      await win.emit('stateChange', 5);
      await win.emit('stateChange', 4);
      await h.settle();
    }
    assert.equal(win.auto, true);
    let stops = 0;
    win.stopPiP = async () => {
      stops++;
      throw Object.assign(Error('no native window'), { code: 1300012 });
    };
    const hide = s.background();
    await Promise.all([s.dispose(), hide]);
    assert.equal(stops, 0, 'an armed controller has no window to stop');
    assert.equal(win.auto, false);
    assert.equal(SystemPlayback.current, undefined);
    assert.equal(sdk.taskActive, false);
    assert.deepEqual(flags.errors, []);
    const next = await rig();
    assert.equal(SystemPlayback.current, next.s);
    assert.equal(next.flags.state.ready, true);
    assert.equal(sdk.windows.at(-1).auto, true);
  });
}
for (const phase of [1, 2]) {
  for (const late of [false, true]) {
    test('native auto entry during page teardown still needs stop confirmation ' + [phase, late], async () => {
      const { s, flags } = await rig();
      const win = sdk.windows[0];
      const gate = h.deferred();
      s.pipWork = s.pipWork.then(() => gate.promise);
      const hide = s.background();
      if (!late) await win.emit('stateChange', phase);
      const exit = s.dispose();
      if (late) await win.emit('stateChange', phase);
      gate.resolve();
      await Promise.all([hide, exit]);
      assert.equal(win.stopped, 1);
      assert.equal(SystemPlayback.current, undefined);
      assert.equal(sdk.taskActive, false);
      assert.deepEqual(flags.errors, []);
    });
  }
}
test('a real automatic window stop failure retains ownership until a successful retry', async () => {
  const { s, flags } = await rig();
  const win = sdk.windows[0];
  await win.autoEnter();
  const stop = win.stopPiP.bind(win);
  win.stopPiP = async () => { throw Object.assign(Error('abnormal active window'), { code: 1300012 }); };
  await s.dispose();
  assert.equal(SystemPlayback.current, s);
  assert.ok(flags.errors.includes('system_playback_cleanup_failed'));
  win.stopPiP = stop;
  await s.dispose();
  assert.equal(win.stopped, 1);
  assert.equal(SystemPlayback.current, undefined);
});

test('PiP control groups match episode/movie policy and never combine exclusive groups',async()=>{await rig();assert.deepEqual(sdk.windows.at(-1).config.controlGroups,[101]);await rig(true,'Movie');assert.deepEqual(sdk.windows.at(-1).config.controlGroups,[102])});
test('failed automatic precreation backs off instead of retrying on every time update',async()=>{sdk.failCreatePiP=true;const r=await rig();const count=()=>sdk.calls.filter(c=>c[0]==='pipCreate').length;assert.equal(count(),1);for(let i=0;i<20;i++)r.s.sync(true);await h.settle();assert.equal(count(),1);assert.equal(sdk.taskActive,false)});
test('player construction applies persisted default crop and the account auto PiP preference',async()=>{
 h.AppService.experience={snapshot:()=>({playerUi:{gestures:false,seek:false,zoom:false,startMaximized:true,back:10000,forward:30000,autoPiP:true}})};
 h.AppService.client={report:async()=>{}};h.setRoute(h.route({Id:'film',Name:'Film',Type:'Movie'}));const p=new h.Player();p.locked=false;p.aboutToAppear();await p.system.initialize();all.push(p.system);assert.equal(p.zoomed,true);assert.equal(p.ui.back,10000);assert.equal(p.ui.gestures,false);assert.equal(p.system.autoPiP(),true);p.controlsLocked=true;assert.equal(p.system.autoPiP(),false);p.aboutToDisappear();await h.settle();
});
if(require.main===module)(async()=>{try{for(const[name,fn]of tests){h.reset();await fn();for(const s of all.splice(0))await s.dispose();await h.settle();console.log('PASS '+name)}console.log(`${tests.length} auto PiP regressions passed. Platform fixtures do not prove native windows or OS survival.`)}finally{for(const s of all)await s.dispose()}})().catch(e=>{console.error(e);process.exitCode=1});
