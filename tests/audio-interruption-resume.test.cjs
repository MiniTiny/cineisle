// Expectations use independently observed SDK events: BEGIN/FORCE/PAUSE and END/SHARE/RESUME.
// Executes the actual controller; these fixtures do not prove OS audio or rendering behavior.
const assert=require('node:assert/strict');
const p=require('./player-regression.test.cjs');
const audio=p.platform.get('@ohos.multimedia.audio');
Object.assign(audio,{InterruptType:{INTERRUPT_TYPE_BEGIN:1,INTERRUPT_TYPE_END:2},InterruptForceType:{INTERRUPT_FORCE:0,INTERRUPT_SHARE:1}});
const tests=[],test=(name,run)=>tests.push([name,run]);
const pause={eventType:1,forceType:0,hintType:2},resume={eventType:2,forceType:1,hintType:1},stop={eventType:1,forceType:0,hintType:3};
const plays=n=>n.calls.filter(x=>x[0]==='play').length;
async function open(paused=false){const r=p.rig();await r.c.open(p.route(),'surface',0,paused);await p.settle();return{...r,n:p.nativePlayers.at(-1)};}
function forced(r,event=pause){r.n.change('paused');r.n.emit('audioInterrupt',event);}
async function gain(r,event=resume){r.n.emit('audioInterrupt',event);await p.settle();}
async function runCase(body,paused=false){p.reset();const r=await open(paused);try{await body(r);}finally{await r.c.close();}}
// Public SDK InterruptHint 4/5. Media3 1.2.1 AudioFocusManager with movie attributes
// reported 1 -> .2 -> .2 -> 1 for GAIN, MAY_DUCK, MAY_DUCK, GAIN on Android API 34.
Object.assign(audio.InterruptHint, { INTERRUPT_HINT_DUCK: 4, INTERRUPT_HINT_UNDUCK: 5 });
const duck = { eventType: 1, forceType: 1, hintType: 4 };
const restore = { eventType: 2, forceType: 1, hintType: 5 };
const emitFocus = (r, event) => r.n.emit('audioInterrupt', event);
const volumes = r => r.n.calls.filter(c => c[0] === 'volume').map(c => c[1]);

test('shared duck is idempotent and never pauses, resumes, reports or changes user gain', () => runCase(async r => {
  let interruptions = 0;
  r.c.view.interrupted = () => ++interruptions;
  const reports = r.values.reports.length;
  for (const event of [restore, duck, duck, restore, restore]) emitFocus(r, event);
  await p.settle();
  assert.deepEqual(volumes(r), [.2, 1]);
  assert.equal(r.c.relativeVolume, 1);
  assert.equal(plays(r.n), 1);
  assert.equal(r.n.state, 'playing');
  assert.equal(interruptions, 0);
  assert.equal(r.values.reports.length, reports);
}));
for (const level of [0, .25, .5, 1]) {
  test('volume while ducked uses the latest accepted relative gain ' + level, () => runCase(async r => {
    assert.equal(r.c.setVolume(.5), true);
    emitFocus(r, duck);
    assert.equal(r.n.volume, .1);
    assert.equal(r.c.setVolume(level), true);
    assert.equal(r.c.relativeVolume, level);
    assert.ok(Math.abs(r.n.volume - level / 5) < 1e-7);
    r.n.failVolume = true;
    assert.equal(r.c.setVolume(.6), false);
    r.n.failVolume = false;
    emitFocus(r, restore);
    assert.equal(r.n.volume, level);
    assert.equal(r.c.relativeVolume, level);
  }));
}
test('forced or engine-owned duck and invalid event directions never double-attenuate', () => runCase(async r => {
  for (const event of [{ ...duck, forceType: 0 }, { ...duck, handled: true }, { ...duck, eventType: 2 },
    { ...duck, forceType: 3 }, { ...duck, hintType: '4' }, { ...restore, eventType: 1 }]) emitFocus(r, event);
  assert.deepEqual(volumes(r), []);
  emitFocus(r, duck);
  for (const event of [{ ...restore, forceType: 0 }, { ...restore, handled: true }, { ...restore, eventType: 1 }]) emitFocus(r, event);
  assert.deepEqual(volumes(r), [.2]);
  emitFocus(r, restore);
  assert.deepEqual(volumes(r), [.2, 1]);
}));
for (const event of [pause, stop]) {
  test('focus loss takes over from duck without granting new playback ' + event.hintType, () => runCase(async r => {
    emitFocus(r, duck);
    forced(r, event);
    assert.deepEqual(volumes(r), [.2, 1]);
    emitFocus(r, restore);
    assert.equal(r.n.state, 'paused');
    await gain(r);
    assert.equal(r.n.state, event === pause ? 'playing' : 'paused');
  }));
}
test('manual pause and muted audio remain in effect after unduck', () => runCase(async r => {
  await r.c.selectAudio('');
  emitFocus(r, duck);
  await r.c.pausePlayback();
  emitFocus(r, restore);
  assert.deepEqual(volumes(r), [.2, 1]);
  assert.equal(r.n.state, 'paused');
  assert.equal(plays(r.n), 1);
  assert.equal(r.values.audioKey, '');
  assert.equal(r.n.calls.filter(call => call[0] === 'muted').at(-1)[2], true);
}));
test('completion restores full gain without replaying and ignores late duck', () => runCase(async r => {
  emitFocus(r, duck);
  r.n.change('completed');
  emitFocus(r, duck);
  assert.deepEqual(volumes(r), [.2, 1]);
  assert.equal(r.n.state, 'completed');
  assert.equal(plays(r.n), 1);
}));
test('replacement inherits user volume only and stale callbacks affect neither player', () => runCase(async r => {
  r.c.setVolume(.5);
  emitFocus(r, duck);
  await r.c.open(p.route(p.episode('next-audio-owner', 1, 2)), 'next');
  await p.settle();
  const next = p.nativePlayers.at(-1);
  emitFocus(r, restore);
  emitFocus(r, duck);
  assert.deepEqual(volumes(r), [.5, .1]);
  assert.equal(next.volume, .5);
  assert.equal(r.c.relativeVolume, .5);
  next.emit('audioInterrupt', duck);
  await r.c.close();
  next.emit('audioInterrupt', restore);
  assert.deepEqual(volumes({ n: next }), [.5, .1]);
}));
test('native duck or restore rejection permits retry and keeps user gain independent', () => runCase(async r => {
  r.n.failVolume = true;
  emitFocus(r, duck);
  assert.equal(r.values.errors.at(-1), 'volume_failed');
  r.n.failVolume = false;
  emitFocus(r, duck);
  assert.equal(r.n.volume, .2);
  r.n.failVolume = true;
  emitFocus(r, restore);
  assert.equal(r.values.errors.filter(e => e === 'volume_failed').length, 2);
  r.n.failVolume = false;
  r.c.setVolume(.5);
  assert.equal(r.n.volume, .5);
  assert.equal(r.c.relativeVolume, .5);
  emitFocus(r, restore);
  assert.deepEqual(volumes(r), [.2, .5]);
}));

test('replay retries failed gain restoration without waiting for another focus notification', () => runCase(async r => {
  assert.equal(r.c.setVolume(.5), true);
  emitFocus(r, duck);
  r.n.failVolume = true;
  r.n.change('completed');
  assert.equal(r.values.errors.at(-1), 'volume_failed');
  r.n.failVolume = false;
  assert.equal(await r.c.play(), true);
  assert.equal(r.n.volume, .5);
  assert.equal(r.c.relativeVolume, .5);
  assert.deepEqual(volumes(r), [.5, .1, .5]);
}));
test('a short shared duck overlapping a pending play grant never consumes that grant', () => runCase(async r => {
  const permit = p.deferred();
  r.c.view.beforePlay = () => permit.promise;
  forced(r);
  emitFocus(r, resume);
  await p.settle();
  emitFocus(r, duck);
  permit.resolve(true);
  await p.settle();
  assert.equal(r.n.state, 'playing');
  assert.equal(r.n.volume, .2);
  emitFocus(r, restore);
  assert.deepEqual(volumes(r), [.2, 1]);
  assert.equal(plays(r.n), 2);
}));

test('forced pause delivered after paused state resumes once without a duplicate native pause',()=>runCase(async r=>{forced(r);assert.equal(r.n.calls.filter(x=>x[0]==='pause').length,0);await gain(r);assert.equal(r.n.state,'playing');assert.equal(plays(r.n),2);}));
test('forced pause delivered before paused state retains the prior play request',()=>runCase(async r=>{r.n.emit('audioInterrupt',pause);r.n.change('paused');await gain(r);assert.equal(r.n.state,'playing');assert.equal(plays(r.n),2);}));
test('shared pause is applied by the controller and remains eligible for matching resume',()=>runCase(async r=>{r.n.emit('audioInterrupt',{...pause,forceType:1});await p.settle();assert.equal(r.n.state,'paused');assert.equal(r.n.calls.filter(x=>x[0]==='pause').length,1);await gain(r);assert.equal(r.n.state,'playing');}));
test('an engine-owned pause is not issued again as an explicit user pause',()=>runCase(async r=>{forced(r,{...pause,forceType:1,handled:true});await gain(r);assert.equal(r.n.calls.filter(x=>x[0]==='pause').length,0);assert.equal(r.n.state,'playing');}));
test('duplicate pause and resume notifications do not duplicate native play',()=>runCase(async r=>{forced(r);r.n.emit('audioInterrupt',pause);r.n.emit('audioInterrupt',resume);r.n.emit('audioInterrupt',resume);await p.settle();assert.equal(r.n.state,'playing');assert.equal(plays(r.n),2);}));
test('explicit pause while already interrupted cancels the pending automatic resume',()=>runCase(async r=>{forced(r);await r.c.pausePlayback();await gain(r);assert.equal(r.n.state,'paused');assert.equal(plays(r.n),1);}));
test('page hide without background permission cancels resume even after show',()=>runCase(async r=>{forced(r);await r.c.hide(false);r.c.show();await gain(r);assert.equal(r.n.state,'paused');assert.equal(plays(r.n),1);}));
test('allowed background continuation retains the same play intent and checks permission',()=>runCase(async r=>{let gates=0;r.c.view.beforePlay=async()=>{gates++;return true;};forced(r);await r.c.hide(true);await gain(r);assert.equal(r.n.state,'playing');assert.equal(gates,1);}));
test('permanent stop upgrades a temporary pause and cannot be undone by resume',()=>runCase(async r=>{forced(r);r.n.emit('audioInterrupt',stop);await gain(r);assert.equal(r.n.state,'paused');assert.equal(plays(r.n),1);}));
test('permanent stop alone never records an automatic resume request',()=>runCase(async r=>{forced(r,stop);await gain(r);assert.equal(r.n.state,'paused');assert.equal(plays(r.n),1);}));
test('resume without a preceding temporary pause does not replay or call play again',()=>runCase(async r=>{await gain(r);assert.equal(plays(r.n),1);}));
test('a never-started paused route cannot be started by interruption notifications',()=>runCase(async r=>{forced(r);await gain(r);assert.equal(plays(r.n),0);assert.equal(r.n.state,'paused');},true));
test('permission rejection consumes this resume event and leaves explicit play available',()=>runCase(async r=>{let permitted=false;r.c.view.beforePlay=async()=>permitted;forced(r);await gain(r);assert.equal(r.n.state,'paused');permitted=true;await gain(r);assert.equal(plays(r.n),1);await r.c.play();assert.equal(r.n.state,'playing');}));
test('user pause wins while the resume permission check is awaiting',()=>runCase(async r=>{const gate=p.deferred();r.c.view.beforePlay=()=>gate.promise;forced(r);r.n.emit('audioInterrupt',resume);await p.settle();await r.c.pausePlayback();gate.resolve(true);await p.settle();assert.equal(r.n.state,'paused');assert.equal(plays(r.n),1);}));
test('close wins while the resume permission check is awaiting',()=>runCase(async r=>{const gate=p.deferred();r.c.view.beforePlay=()=>gate.promise;forced(r);r.n.emit('audioInterrupt',resume);await p.settle();await r.c.close();gate.resolve(true);await p.settle();assert.equal(r.n.state,'released');assert.equal(plays(r.n),1);}));
test('late permission and callbacks cannot resume the replacement route',()=>runCase(async r=>{const gate=p.deferred();r.c.view.beforePlay=()=>gate.promise;forced(r);r.n.emit('audioInterrupt',resume);await p.settle();r.c.view.beforePlay=async()=>true;await r.c.open(p.route(p.episode('replacement',1,2)),'next');await p.settle();const next=p.nativePlayers.at(-1);gate.resolve(true);r.n.emit('audioInterrupt',resume);await p.settle();assert.equal(plays(r.n),1);assert.equal(plays(next),1);assert.equal(r.c.snapshot().route.item.Id,'replacement');}));
test('a late native play completion cannot undo an explicit user pause',()=>runCase(async r=>{const gate=p.deferred();r.n.playWait=gate.promise;forced(r);r.n.emit('audioInterrupt',resume);await p.settle();await r.c.pausePlayback();gate.resolve();await p.settle();assert.equal(r.n.state,'paused');assert.equal(r.c.snapshot().state,'paused');}));
test('a seek during interruption keeps its new position after automatic resume',()=>runCase(async r=>{forced(r);r.c.seek(22000);await gain(r);assert.equal(r.c.snapshot().position,22000);assert.equal(r.n.state,'playing');assert.deepEqual(r.n.calls.filter(x=>x[0]==='seek'),[['seek',22000]]);}));
test('completion cancels interruption ownership and never triggers replay from zero',()=>runCase(async r=>{forced(r);r.n.change('completed');await gain(r);assert.equal(r.n.state,'completed');assert.equal(plays(r.n),1);}));
test('engine failure cancels interruption ownership and ignores late resume',()=>runCase(async r=>{forced(r);r.n.emit('error',{});await p.settle();await gain(r);assert.equal(plays(r.n),1);assert.equal(r.c.snapshot().state,'error');}));
test('malformed resume force and end-of-pause hints cannot grant play permission',()=>runCase(async r=>{forced(r);await gain(r,{...resume,forceType:0});assert.equal(r.n.state,'paused');await gain(r);assert.equal(r.n.state,'playing');}));
test('an end event carrying PAUSE cannot create a resume request',()=>runCase(async r=>{r.n.change('paused');r.n.emit('audioInterrupt',{...pause,eventType:2});await gain(r);assert.equal(r.n.state,'paused');assert.equal(plays(r.n),1);}));
test('explicit play during interruption consumes ownership before a late gain',()=>runCase(async r=>{forced(r);await r.c.play();await gain(r);assert.equal(r.n.state,'playing');assert.equal(plays(r.n),2);}));
test('a second interruption invalidates the first pending resume permission',()=>runCase(async r=>{const gate=p.deferred();let checks=0;r.c.view.beforePlay=()=>++checks===1?gate.promise:Promise.resolve(true);forced(r);r.n.emit('audioInterrupt',resume);await p.settle();r.n.emit('audioInterrupt',pause);gate.resolve(true);await p.settle();assert.equal(r.n.state,'paused');await gain(r);assert.equal(r.n.state,'playing');assert.equal(plays(r.n),2);}));

function delayedSharedPause(r){let resolve,reject;const gate={promise:new Promise((r,j)=>{resolve=r;reject=j;}),resolve:()=>resolve(),reject:error=>reject(error)};r.n.pause=async()=>{r.n.calls.push(['pause']);await gate.promise;r.n.change('paused');};r.n.emit('audioInterrupt',{...pause,forceType:1});return gate;}
test('matching gain waits for an application-owned shared pause acknowledgement',()=>runCase(async r=>{const gate=delayedSharedPause(r);r.n.emit('audioInterrupt',resume);await p.settle();assert.equal(plays(r.n),1);gate.resolve();await p.settle();assert.equal(r.n.state,'playing');assert.equal(plays(r.n),2);}));
test('duplicate shared pauses reuse the same pending application pause',()=>runCase(async r=>{const gate=delayedSharedPause(r);r.n.emit('audioInterrupt',{...pause,forceType:1});r.n.emit('audioInterrupt',resume);await p.settle();assert.equal(r.n.calls.filter(x=>x[0]==='pause').length,1);gate.resolve();await p.settle();assert.equal(r.n.state,'playing');assert.equal(plays(r.n),2);}));
test('manual pause during an application-owned pause cancels recovery and waits without duplicating pause',()=>runCase(async r=>{const gate=delayedSharedPause(r);r.n.emit('audioInterrupt',resume);let settled=false;const manual=r.c.pausePlayback().then(value=>{settled=true;return value;});await p.settle();assert.equal(settled,false);assert.equal(r.n.calls.filter(x=>x[0]==='pause').length,1);gate.resolve();assert.equal(await manual,true);await p.settle();assert.equal(r.n.state,'paused');assert.equal(plays(r.n),1);}));
test('explicit play during a pending shared pause waits for its acknowledgement and wins over late gain',()=>runCase(async r=>{const gate=delayedSharedPause(r);let settled=false;const play=r.c.play().then(value=>{settled=true;return value;});await p.settle();assert.equal(settled,false);gate.resolve();assert.equal(await play,true);await gain(r);assert.equal(r.n.state,'playing');assert.equal(plays(r.n),2);}));
test('close during the shared pause acknowledgement cannot start an old player',()=>runCase(async r=>{const gate=delayedSharedPause(r);r.n.emit('audioInterrupt',resume);await p.settle();await r.c.close();gate.resolve();await p.settle();assert.equal(r.c.snapshot().state,'released');assert.equal(plays(r.n),1);}));
test('replacement during shared pause acknowledgement ignores late old gain',()=>runCase(async r=>{const gate=delayedSharedPause(r);r.n.emit('audioInterrupt',resume);await p.settle();await r.c.open(p.route(p.episode('new-shared-owner',1,2)),'replacement');await p.settle();const next=p.nativePlayers.at(-1);gate.resolve();await p.settle();assert.equal(r.c.snapshot().route.item.Id,'new-shared-owner');assert.equal(plays(r.n),1);assert.equal(plays(next),1);}));
test('permission is checked after pending shared pause applies and can still reject recovery',()=>runCase(async r=>{const gate=delayedSharedPause(r);let checks=0;r.c.view.beforePlay=async()=>{checks++;return false;};r.n.emit('audioInterrupt',resume);await p.settle();assert.equal(checks,0);gate.resolve();await p.settle();assert.equal(checks,1);assert.equal(r.n.state,'paused');assert.equal(plays(r.n),1);}));
test('permanent STOP while a shared pause is pending revokes recovery without duplicate pause',()=>runCase(async r=>{const gate=delayedSharedPause(r);r.n.emit('audioInterrupt',stop);r.n.emit('audioInterrupt',resume);await p.settle();assert.equal(r.n.calls.filter(x=>x[0]==='pause').length,1);gate.resolve();await p.settle();assert.equal(r.n.state,'paused');assert.equal(plays(r.n),1);}));
test('failed shared pause releases its owner and rejects late automatic recovery',()=>runCase(async r=>{const gate=delayedSharedPause(r);r.n.emit('audioInterrupt',resume);await p.settle();gate.reject(new Error('shared pause fixture'));await p.settle();await gain(r);assert.equal(r.c.snapshot().state,'error');assert.equal(plays(r.n),1);assert.equal(r.n.calls.filter(x=>x[0]==='release').length,1);}));
test('explicit play after shared pause cannot bypass a rejected permission recheck',()=>runCase(async r=>{const gate=delayedSharedPause(r);r.c.view.beforePlay=async()=>false;const play=r.c.play();await p.settle();gate.resolve();assert.equal(await play,false);assert.equal(r.n.state,'paused');assert.equal(plays(r.n),1);}));
test('new manual pause overrides an explicit-play permission recheck after shared pause acknowledgement',()=>runCase(async r=>{const gate=delayedSharedPause(r),permit=p.deferred();r.c.view.beforePlay=()=>permit.promise;const play=r.c.play();await p.settle();gate.resolve();await p.settle();await r.c.pausePlayback();permit.resolve(true);assert.equal(await play,false);assert.equal(r.n.state,'paused');assert.equal(plays(r.n),1);}));
// The audioInterrupt and AVPlayer state streams need not reach the controller together.
function quickFocus(r) {
  r.n.emit('audioInterrupt', pause);
  r.n.emit('audioInterrupt', resume);
}
test('early focus gain waits for the forced pause and resumes from the latest seek once', () => runCase(async r => {
  let checks = 0;
  r.c.view.beforePlay = async () => { ++checks; return true; };
  quickFocus(r);
  await gain(r);
  assert.equal(checks, 0);
  assert.equal(plays(r.n), 1);
  assert.equal(r.n.calls.some(call => call[0] === 'pause'), false);
  r.c.seek(14000);
  r.n.change('paused');
  await p.settle();
  await gain(r);
  assert.equal(r.n.state, 'playing');
  assert.equal(checks, 1);
  assert.equal(plays(r.n), 2);
  assert.equal(r.c.snapshot().position, 14000);
}));
test('permission is evaluated at the delayed pause even if unavailable on gain', () => runCase(async r => {
  let allowed = false;
  r.c.view.beforePlay = async () => allowed;
  quickFocus(r);
  await p.settle();
  allowed = true;
  r.n.change('paused');
  await p.settle();
  assert.equal(r.n.state, 'playing');
  assert.equal(plays(r.n), 2);
}));
test('a second loss invalidates early gain until a new matching resume', () => runCase(async r => {
  quickFocus(r);
  await p.settle();
  r.n.emit('audioInterrupt', pause);
  r.n.change('paused');
  await p.settle();
  assert.equal(plays(r.n), 1);
  await gain(r);
  assert.equal(plays(r.n), 2);
}));
for (const reason of ['manual', 'stop', 'hide', 'completion', 'failure', 'replacement', 'close']) {
  test('early gain cannot replay after ' + reason, () => runCase(async r => {
    let checks = 0;
    r.c.view.beforePlay = async () => { ++checks; return true; };
    quickFocus(r);
    await p.settle();
    if (reason === 'manual') await r.c.pausePlayback();
    if (reason === 'stop') r.n.emit('audioInterrupt', stop);
    if (reason === 'hide') { await r.c.hide(false, true); r.c.show(); assert.equal(r.c.resumeOnReturn, false); }
    if (reason === 'completion') r.n.change('completed');
    if (reason === 'failure') r.n.emit('error', {});
    if (reason === 'replacement') await r.c.open(p.route(p.episode('other', 1, 3)), 'other', 0, true);
    if (reason === 'close') await r.c.close();
    r.n.change('paused');
    await gain(r);
    assert.equal(plays(r.n), 1);
    assert.equal(checks, 0);
    if (reason === 'replacement') assert.equal(plays(p.nativePlayers.at(-1)), 0);
  }));
}
test('permission pending after late pause cannot outlive manual pause or be duplicated', () => runCase(async r => {
  let checks = 0;
  const gate = p.deferred();
  r.c.view.beforePlay = () => { ++checks; return gate.promise; };
  quickFocus(r);
  await p.settle();
  assert.equal(checks, 0);
  r.n.change('paused');
  r.n.change('paused');
  await gain(r);
  assert.equal(checks, 1);
  await r.c.pausePlayback();
  gate.resolve(true);
  await p.settle();
  assert.equal(plays(r.n), 1);
  assert.equal(r.n.state, 'paused');
}));
test('permission denied at the delayed pause consumes gain without retrying', () => runCase(async r => {
  let allowed = true;
  const checks = [];
  r.c.view.beforePlay = async () => { checks.push(allowed); return allowed; };
  quickFocus(r);
  await p.settle();
  allowed = false;
  r.n.change('paused');
  await p.settle();
  allowed = true;
  await gain(r);
  assert.deepEqual(checks, [false]);
  assert.equal(plays(r.n), 1);
  assert.equal(await r.c.play(), true);
}));

(async()=>{for(const[name,run]of tests){await run();console.log('PASS '+name);}console.log(tests.length+' audio interruption resume regressions passed. Controller fixtures; actual platform and both-engine validation remain separate.');})().catch(e=>{console.error(e);process.exitCode=1;});
