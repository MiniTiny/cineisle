// Real adapter, independent SDK tuples and async bridge fixture. Device audio is separate.
const assert = require('node:assert/strict');
const { rig, settle } = require('./mpv-engine.test.cjs');
const cases = [], test = (name, run) => cases.push([name, run]);
const deferred = () => { let resolve; const promise = new Promise(r => { resolve = r; }); return { promise, resolve }; };
const interrupts = r => r.events.filter(e => e[0] === 'interrupt').map(e => e[1]);
async function deliver(r, p, ...events) {
  r.value.paused = true; r.value.audioInterrupts = events; await p.refresh(); await settle();
}
for (const forced of [true, false]) test('temporary renderer pause retains focus and forwards one shared resume: ' + forced, async () => {
  const r = rig(), p = await r.open(); await p.play(); r.events.length = 0;
  const pauses = r.calls.filter(c => c[0] === 'pause').length;
  await deliver(r, p, { hint: 'pause', forced });
  assert.equal(p.state, 'paused'); assert.equal(r.session.active, true);
  assert.deepEqual(JSON.parse(JSON.stringify(interrupts(r))), [{ eventType: 1, forceType: forced ? 0 : 1, hintType: 2, handled: true }]);
  assert.equal(r.calls.filter(c => c[0] === 'pause').length, pauses, 'native core already paused');
  await deliver(r, p, { hint: 'resume', forced: false });
  await deliver(r, p, { hint: 'resume', forced: false });
  assert.equal(interrupts(r).length, 2); assert.equal(interrupts(r)[1].eventType, 2);
  assert.equal(interrupts(r)[1].forceType, 1); assert.equal(interrupts(r)[1].hintType, 1);
  assert.equal(p.state, 'paused', 'controller must approve resume before play');
  await p.play(); assert.equal(p.state, 'playing'); await p.release();
});
for (const cancel of ['pause', 'stop', 'session']) test('explicit/permanent cancellation prevents later renderer resume: ' + cancel, async () => {
  const r = rig(), p = await r.open(); await p.play();
  await deliver(r, p, { hint: 'pause', forced: true });
  if (cancel === 'pause') await p.pause();
  else if (cancel === 'stop') await deliver(r, p, { hint: 'stop', forced: true });
  else { r.session.interrupt(); await settle(); }
  const count = interrupts(r).length;
  await deliver(r, p, { hint: 'resume', forced: false });
  assert.equal(interrupts(r).length, count); assert.equal(r.session.active, false);
  assert.equal(p.state, 'paused');
  if (cancel !== 'pause') assert.equal(interrupts(r).at(-1).hintType, 3);
  await p.release();
});
test('second pause after a resume invalidates the old recovery and permits one new resume', async () => {
  const r = rig(), p = await r.open(); await p.play();
  await deliver(r, p, { hint: 'pause', forced: true }, { hint: 'resume', forced: false },
    { hint: 'pause', forced: true }, { hint: 'resume', forced: false });
  assert.deepEqual(interrupts(r).map(e => e.hintType), [2, 1, 2, 1]);
  assert.equal(r.session.active, true); assert.equal(p.state, 'paused'); await p.release();
});
test('STOP following PAUSE and RESUME revokes recovery before an awaiting controller can play', async () => {
  const r = rig(), p = await r.open(); await p.play();
  await deliver(r, p, { hint: 'pause', forced: true }, { hint: 'resume', forced: false }, { hint: 'stop', forced: false });
  assert.deepEqual(interrupts(r).map(e => e.hintType), [2, 1, 3]);
  assert.equal(r.session.active, false); assert.equal(p.state, 'paused'); await p.release();
});
test('renderer resume without owned prior pause is ignored', async () => {
  const r = rig(), p = await r.open();
  await deliver(r, p, { hint: 'resume', forced: false });
  assert.equal(interrupts(r).length, 0); assert.equal(p.state, 'prepared'); assert.equal(r.session.active, false); await p.release();
});
test('renderer pause before playback cannot create automatic playback intent', async () => {
  const r = rig(), p = await r.open();
  await deliver(r, p, { hint: 'pause', forced: true }, { hint: 'resume', forced: false });
  assert.equal(interrupts(r).length, 0); assert.equal(p.state, 'prepared'); await p.release();
});
test('renderer pause cancels a pending first focus grant without unpausing', async () => {
  const r = rig(), p = await r.open(), gate = deferred();
  r.session.activateAudioSession = async () => { await gate.promise; r.session.active = true; };
  const play = p.play(); await settle();
  await deliver(r, p, { hint: 'pause', forced: true }, { hint: 'resume', forced: false });
  gate.resolve(); await play; await settle();
  assert.equal(interrupts(r).length, 1); assert.equal(interrupts(r)[0].hintType, 3);
  assert.equal(r.calls.some(c => c[0] === 'pause' && c[1] === 0), false);
  assert.equal(r.session.active, false); await p.release();
});
test('a delayed interruption snapshot cannot cancel a newer explicit play', async () => {
  const r = rig(), p = await r.open(); await p.play(); const gate = deferred();
  const old = { ...structuredClone(r.value), paused: true, audioInterrupts: [{ hint: 'stop', forced: true }] };
  r.pending.push(gate.promise); const poll = p.refresh(); await settle();
  const play = p.play(); await settle(); gate.resolve(old); await poll; await play;
  assert.equal(interrupts(r).length, 0); assert.equal(p.state, 'playing'); assert.equal(r.session.active, true); await p.release();
});
test('late interruption after release cannot publish or reacquire focus', async () => {
  const r = rig(), p = await r.open(); await p.play(); const gate = deferred();
  const old = { ...structuredClone(r.value), audioInterrupts: [{ hint: 'pause', forced: true }, { hint: 'resume', forced: false }] };
  r.pending.push(gate.promise); const poll = p.refresh(); await settle(); const close = p.release();
  gate.resolve(old); await poll; await close;
  assert.equal(interrupts(r).length, 0); assert.equal(r.session.active, false); assert.equal(p.state, 'released');
});
for (const events of [undefined, null, {}, [null], [{ hint: 'duck', forced: true }], [{ hint: 'pause', forced: 0 }],
  [{ hint: 'resume', forced: true }], Array.from({ length: 129 }, () => ({ hint: 'pause', forced: true }))]) {
  test('malformed or overflowing bridge interruption metadata fails closed: ' + JSON.stringify(events)?.slice(0, 75), async () => {
    const r = rig(), p = await r.open(); await p.play(); r.value.audioInterrupts = events; await p.refresh();
    assert.equal(p.state, 'error'); assert.equal(r.events.filter(e => e[0] === 'error').length, 1);
    assert.equal(interrupts(r).length, 0); await p.release();
  });
}
test('128 renderer events fit the existing per-snapshot budget and are not replayed', async () => {
  const r = rig(), p = await r.open(); await p.play();
  await deliver(r, p, ...Array.from({ length: 128 }, () => ({ hint: 'pause', forced: true })));
  assert.equal(p.state, 'paused'); assert.equal(interrupts(r).length, 128);
  await p.refresh(); assert.equal(interrupts(r).length, 128); await p.release();
});
(async () => { for (const [name, run] of cases) { await run(); console.log('PASS ' + name); }
  console.log(`${cases.length} MPV interruption regressions passed. Async bridge fixtures; native audio acceptance remains separate.`);
})().catch(error => { console.error(error); process.exitCode = 1; });
