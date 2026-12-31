// Actual controller and SDK-compiled Surface callback; AVPlayer/IO are explicit fixtures.
const assert = require('node:assert/strict');
const h = require('./player-regression.test.cjs');
const { render, flat } = require('./brand-forms.test.cjs');
const tests = [], owners = [], test = (name, run) => tests.push([name, run]);
function rig() { const r = h.rig(); owners.push(r.c); return r; }
function item(start = 1600) { return h.route(h.episode('e1', 1, 1, { UserData: { PlaybackPositionTicks: start * 10000 } })); }
function seeks(player) { return player.calls.filter(x => x[0] === 'seek').map(x => x[1]); }
function plays(player) { return player.calls.filter(x => x[0] === 'play').length; }
async function loaded(route = item()) { const r = rig(); await r.c.open(route, 'original'); await h.settle(); return { ...r, route, native: h.nativePlayers.at(-1) }; }

test('the actual Surface onLoad keeps the current confirmed position and privacy pause instead of route metadata', async () => {
  const r = await loaded(); r.native.emit('timeUpdate', 31000); await r.c.pausePlayback();
  const f = render('Player', { alive: true, locked: false, state: 'paused', route: r.route, controller: r.c });
  f.view.surface.getXComponentSurfaceId = () => 'unlocked-surface';
  flat(f.roots).find(n => n.type === 'XComponent').attrs.onLoad[0](); await h.settle();
  const native = h.nativePlayers.at(-1);
  assert.deepEqual(seeks(native), [31000]); assert.equal(plays(native), 0);
  assert.equal(native.surfaceId, 'unlocked-surface'); assert.equal(r.c.snapshot().position, 31000);
});
test('the first Surface still uses the saved media position and normal play default', async () => {
  const r = rig(); await r.c.openSurface(item(7000), 'initial'); await h.settle();
  assert.deepEqual(seeks(h.nativePlayers[0]), [7000]); assert.equal(plays(h.nativePlayers[0]), 1);
});
test('a playing Surface rebind keeps the current position and playing intent', async () => {
  const r = await loaded(); r.native.emit('timeUpdate', 33000);
  await r.c.openSurface(r.route, 'recreated'); await h.settle();
  assert.deepEqual(seeks(h.nativePlayers.at(-1)), [33000]); assert.equal(plays(h.nativePlayers.at(-1)), 1);
});
test('a pause requested before its native acknowledgement still prevents playback after a Surface rebuild', async () => {
  const r = await loaded(), gate = h.deferred(); r.native.emit('timeUpdate', 31000);
  r.native.pause = async () => { r.native.calls.push(['pause']); await gate.promise; r.native.change('paused'); };
  const pausing = r.c.pausePlayback();
  try {
    await r.c.openSurface(r.route, 'new'); await h.settle(); assert.equal(plays(h.nativePlayers.at(-1)), 0);
  } finally { gate.resolve(); await pausing; }
});
for (const recovery of ['surface', 'retry']) {
  for (const clock of [33500, -1, NaN, Infinity, 29000, 60001, 'unavailable', 'paused', 'pending seek']) {
    test('live recovery clock ' + recovery + ' ' + clock, async () => {
      const r = await loaded();
      r.native.emit('timeUpdate', 31000);
      if (clock === 'paused') await r.c.pausePlayback();
      if (clock === 'pending seek') {
        r.native.seek = ms => r.native.calls.push(['seek', ms]);
        r.c.seek(43000);
      }
      if (clock === 'unavailable') {
        Object.defineProperty(r.native, 'currentTime', { get() { throw Error('not ready'); } });
      } else {
        r.native.currentTime = typeof clock === 'number' ? clock : 35000;
      }
      if (recovery === 'retry') {
        r.native.emit('error');
        await h.settle();
        assert.equal(r.c.snapshot().state, 'error');
        await r.c.retry('replacement');
      } else {
        const f = render('Player', { alive: true, locked: false, state: r.values.state, route: r.route, controller: r.c });
        f.view.surface.getXComponentSurfaceId = () => 'replacement';
        flat(f.roots).find(n => n.type === 'XComponent').attrs.onLoad[0]();
      }
      await h.settle();
      const next = h.nativePlayers.at(-1);
      const confirmed = clock === 33500 ? 33500 : 31000;
      assert.equal(next.surfaceId, 'replacement');
      assert.deepEqual(seeks(next), [clock === 'pending seek' ? 43000 : confirmed]);
      assert.equal(plays(next), recovery === 'surface' && clock === 'paused' ? 0 : 1);
      await r.c.reports;
      assert.deepEqual(r.values.reports.filter(x => x[0] === 'Stopped').map(x => x[4]), [confirmed / 1000]);
    });
  }
}
test('live recovery clock skips a player already in native error', async () => {
  const r = await loaded();
  r.native.emit('timeUpdate', 31000);
  let reads = 0;
  Object.defineProperty(r.native, 'currentTime', { get() { ++reads; return 35000; } });
  r.native.change('error');
  await r.c.retry('replacement');
  await h.settle();
  assert.equal(reads, 0);
  assert.deepEqual(seeks(h.nativePlayers.at(-1)), [31000]);
});
for (const action of ['pause', 'play', 'pause again']) {
  test('live recovery clock with pending pause then ' + action, async () => {
    const r = await loaded(), gate = h.deferred();
    r.native.emit('timeUpdate', 31000);
    r.native.pause = async () => { await gate.promise; r.native.change('paused'); };
    const commands = [r.c.pausePlayback()];
    if (action !== 'pause') commands.push(r.c.play());
    if (action === 'pause again') commands.push(r.c.pausePlayback());
    r.native.currentTime = 33800;
    try {
      await r.c.openSurface(r.route, 'replacement');
      await h.settle();
      const next = h.nativePlayers.at(-1);
      assert.equal(plays(next), action === 'play' ? 1 : 0);
      assert.deepEqual(seeks(next), [33800]);
      gate.resolve();
      await Promise.all(commands);
      assert.equal(next.state, action === 'play' ? 'playing' : 'prepared');
    } finally { gate.resolve(); }
  });
}
for (const repeat of [false, true]) {
  test('live recovery clock keeps a rewind after completion until confirmed, repeat=' + repeat, async () => {
    const r = await loaded();
    r.native.change('completed');
    r.native.seek = ms => r.native.calls.push(['seek', ms]);
    r.c.seek(30000);
    r.c.seek(24000);
    r.native.emit('timeUpdate', 59900);
    const next = new h.NativePlayer();
    next.seek = ms => next.calls.push(['seek', ms]);
    h.nativeQueue.push(next);
    await r.c.openSurface(r.route, 'replacement');
    await h.settle();
    assert.deepEqual(seeks(next), [24000]);
    assert.equal(plays(next), 0);
    assert.equal(r.c.snapshot().checkpointCompleted, true);
    assert.equal(r.c.snapshot().checkpoint, 60000);
    if (repeat) {
      await r.c.openSurface(r.route, 'latest');
      await h.settle();
      assert.deepEqual(seeks(h.nativePlayers.at(-1)), [24000]);
    }
    next.completeSeek(24000, 23800);
    assert.equal(r.c.snapshot().checkpoint, repeat ? 24000 : 23800);
    assert.equal(r.c.snapshot().checkpointCompleted, false);
  });
}
test('a pending seek remains the requested target while a new Surface is prepared', async () => {
  const r = await loaded(); r.native.emit('timeUpdate', 31000);
  r.native.seek = ms => r.native.calls.push(['seek', ms]); r.c.seek(44000);
  assert.equal(r.c.snapshot().checkpoint, 31000);
  await r.c.openSurface(r.route, 'new'); await h.settle();
  assert.deepEqual(seeks(h.nativePlayers.at(-1)), [44000]); assert.equal(r.c.snapshot().checkpoint, 44000);
});
for (const paused of [false, true]) for (const target of [0, 44000]) {
  test('Surface restores pending ' + target + 'ms after an old tick, paused=' + paused, async () => {
    const r = await loaded();
    r.native.emit('timeUpdate', 17000);
    if (paused) await r.c.pausePlayback();
    r.native.seek = ms => r.native.calls.push(['seek', ms]);
    r.c.seek(30000);
    r.c.seek(target);
    r.native.emit('timeUpdate', 17100);
    assert.equal(r.c.snapshot().checkpoint, 17000);
    await r.c.openSurface(r.route, 'replacement');
    await h.settle();
    const player = h.nativePlayers.at(-1);
    r.native.emit('seekDone', 30000);
    r.native.emit('timeUpdate', 17200);
    assert.deepEqual(seeks(player), target === 0 ? [] : [target]);
    assert.equal(plays(player), paused ? 0 : 1);
    assert.equal(r.c.snapshot().position, target);
    assert.equal(r.c.snapshot().state, paused ? 'prepared' : 'playing');
  });
}
test('Surface prefers the acknowledged landing point over the requested target', async () => {
  const r = await loaded();
  r.native.seek = ms => r.native.calls.push(['seek', ms]);
  r.c.seek(44000);
  r.native.emit('timeUpdate', 17100);
  r.native.completeSeek(44000, 43800);
  await r.c.openSurface(r.route, 'confirmed');
  await h.settle();
  assert.deepEqual(seeks(h.nativePlayers.at(-1)), [43800]);
});
test('a new route with the same item ID never inherits an unconfirmed seek', async () => {
  const r = await loaded();
  r.native.seek = ms => r.native.calls.push(['seek', ms]);
  r.c.seek(44000);
  r.native.emit('timeUpdate', 17100);
  await r.c.openSurface(item(9000), 'other');
  await h.settle();
  assert.deepEqual(seeks(h.nativePlayers.at(-1)), [9000]);
});
test('an unconfirmed initial resume survives a second Surface while the first factory is pending', async () => {
  const r = rig(), route = item(23000), gate = h.deferred(), late = new h.NativePlayer(); h.nativeQueue.push(gate.promise);
  const initial = r.c.openSurface(route, 'first'); await h.settle();
  try {
    await r.c.openSurface(route, 'second'); await h.settle();
    const active = h.nativePlayers.find(p => p.surfaceId === 'second'); assert.ok(active);
    assert.deepEqual(seeks(active), [23000]); assert.equal(plays(active), 1);
  } finally { gate.resolve(late); await initial; }
  assert.equal(late.calls.filter(x => x[0] === 'release').length, 1);
});
test('a pending paused load retains its target and pause across a Surface replacement', async () => {
  const r = rig(), route = item(), gate = h.deferred(), late = new h.NativePlayer(); h.nativeQueue.push(gate.promise);
  const initial = r.c.open(route, 'first', 23000, true); await h.settle();
  try {
    await r.c.openSurface(route, 'second'); await h.settle();
    const active = h.nativePlayers.find(p => p.surfaceId === 'second'); assert.deepEqual(seeks(active), [23000]); assert.equal(plays(active), 0);
  } finally { gate.resolve(late); await initial; }
});
test('a new item or a new route object keeps its own explicit entry position', async () => {
  for (const sameIds of [false, true]) {
    const r = await loaded(); r.native.emit('timeUpdate', 31000); await r.c.pausePlayback();
    const target = sameIds ? item(9000) : h.route(h.episode('e2', 1, 2, { UserData: { PlaybackPositionTicks: 90000000 } }));
    await r.c.openSurface(target, 'other'); await h.settle();
    assert.deepEqual(seeks(h.nativePlayers.at(-1)), [9000]); assert.equal(plays(h.nativePlayers.at(-1)), 1); await r.c.close();
  }
});
test('Surface readiness never retries an errored owner but the explicit retry still works', async () => {
  const r = await loaded(); r.native.emit('timeUpdate', 31000); r.native.change('error'); await h.settle();
  const before = h.nativePlayers.length; await r.c.openSurface(r.route, 'automatic'); await h.settle();
  assert.equal(h.nativePlayers.length, before); assert.equal(r.c.snapshot().state, 'error');
  await r.c.retry('explicit'); await h.settle(); assert.deepEqual(seeks(h.nativePlayers.at(-1)), [31000]);
});
test('a finalized owner cannot be revived by a late same-route Surface callback', async () => {
  const r = await loaded(); await r.c.close(); const count = h.nativePlayers.length;
  await r.c.openSurface(r.route, 'late'); await h.settle(); assert.equal(h.nativePlayers.length, count);
  await r.c.open(r.route, 'explicit-replay'); await h.settle(); assert.deepEqual(seeks(h.nativePlayers.at(-1)), [1600]);
});
test('a completed Surface is prepared paused while its completed checkpoint stays durable', async () => {
  const r = await loaded(); r.native.change('completed'); await h.settle();
  await r.c.openSurface(r.route, 'completed-surface'); await h.settle();
  assert.equal(plays(h.nativePlayers.at(-1)), 0); assert.equal(r.c.snapshot().checkpoint, 60000);
  assert.equal(r.c.snapshot().checkpointCompleted, true);
  await r.c.play(); await h.settle(); assert.equal(r.c.snapshot().checkpointCompleted, true);
  h.nativePlayers.at(-1).emit('timeUpdate', 1000); assert.equal(r.c.snapshot().checkpointCompleted, false);
});
test('overlapping Surface replacements preserve playing intent and publish only the newest Surface', async () => {
  const r = await loaded(), gate = h.deferred(); r.native.emit('timeUpdate', 31000); r.native.releaseWait = gate.promise;
  const first = r.c.openSurface(r.route, 'superseded'), second = r.c.openSurface(r.route, 'latest');
  gate.resolve(); await Promise.all([first, second]); await h.settle();
  assert.equal(h.nativePlayers.filter(p => p.surfaceId === 'superseded').length, 0);
  const active = h.nativePlayers.find(p => p.surfaceId === 'latest'); assert.deepEqual(seeks(active), [31000]); assert.equal(plays(active), 1);
});
test('a new pause while the prior engine releases wins over the captured playing state', async () => {
  const r = await loaded(), gate = h.deferred(); r.native.emit('timeUpdate', 31000); r.native.releaseWait = gate.promise;
  const reopening = r.c.openSurface(r.route, 'latest'); await r.c.pausePlayback(); gate.resolve(); await reopening; await h.settle();
  assert.deepEqual(seeks(h.nativePlayers.at(-1)), [31000]); assert.equal(plays(h.nativePlayers.at(-1)), 0);
});
test('a final close cancels a Surface replacement already waiting for release', async () => {
  const r = await loaded(), gate = h.deferred(); r.native.releaseWait = gate.promise;
  const reopening = r.c.openSurface(r.route, 'cancelled'), closing = r.c.close(); gate.resolve();
  await Promise.all([reopening, closing]); await h.settle(); assert.equal(h.nativePlayers.length, 1); assert.equal(r.c.snapshot().state, 'released');
});
test('old media stop reports keep the old identity during a pending new-route load', async () => {
  const r = await loaded(), gate = h.deferred(); r.native.emit('timeUpdate', 31000); r.native.releaseWait = gate.promise;
  const next = h.route(h.episode('e2', 1, 2)), opening = r.c.openSurface(next, 'next');
  assert.equal(r.c.snapshot().route.item.Id, 'e2'); assert.equal(r.c.snapshot().position, 0); assert.equal(r.c.snapshot().checkpoint, undefined);
  gate.resolve(); await opening; await h.settle();
  const stops = r.values.reports.filter(x => x[0] === 'Stopped'); assert.equal(stops.length, 1);
  assert.equal(stops[0][1], 'e1'); assert.equal(stops[0][2], 'source-a'); assert.equal(stops[0][4], 31);
});
test('an audio-interrupted Surface stays paused and a late gain cannot start its replacement', async () => {
  const audio = h.platform.get('@ohos.multimedia.audio');
  Object.assign(audio, { InterruptType: { INTERRUPT_TYPE_BEGIN: 1, INTERRUPT_TYPE_END: 2 }, InterruptForceType: { INTERRUPT_FORCE: 0, INTERRUPT_SHARE: 1 } });
  const r = await loaded(); r.native.emit('timeUpdate', 31000); r.native.change('paused');
  r.native.emit('audioInterrupt', { eventType: 1, forceType: 0, hintType: 2 }); await h.settle();
  await r.c.openSurface(r.route, 'after-interruption'); await h.settle();
  const replacement = h.nativePlayers.at(-1); assert.equal(plays(replacement), 0); assert.deepEqual(seeks(replacement), [31000]);
  r.native.emit('audioInterrupt', { eventType: 2, forceType: 1, hintType: 1 }); await h.settle(); assert.equal(plays(replacement), 0);
});

async function opening(paused, start = 23000) {
  const r = rig(), route = item(start), gate = h.deferred(), native = new h.NativePlayer();
  native.getTrackDescription = async () => { await gate.promise; return native.tracks; };
  native.getSelectedTracks = async () => { native.calls.push(['selected']); return native.selected; };
  h.nativeQueue.push(native);
  await r.c.open(route, 'first', -1, paused); await h.settle();
  assert.equal(native.state, 'prepared');
  return { ...r, route, native, finish: async () => { gate.resolve(); await h.settle(); } };
}
for (const paused of [true, false]) for (const target of [0, 42000]) for (const confirmed of [false, true]) {
  test('opening manual seek wins, paused=' + paused + ', target=' + target + ', confirmed=' + confirmed, async () => {
    const r = await opening(paused);
    const landing = target === 0 ? 0 : 41830;
    r.native.seek = ms => r.native.calls.push(['seek', ms]);
    r.c.seek(31000); r.c.seek(target);
    if (confirmed) r.native.completeSeek(target, landing);
    else r.native.emit('timeUpdate', 126);
    await r.finish();
    assert.deepEqual(seeks(r.native), [31000, target]);
    assert.equal(plays(r.native), paused ? 0 : 1);
    assert.equal(r.c.snapshot().checkpoint, confirmed ? landing : undefined);
    assert.equal(r.c.pendingSeekTarget, confirmed ? undefined : target);
    if (confirmed) assert.equal(r.values.position, landing);
    else r.native.completeSeek(target, landing);
    assert.equal(r.c.snapshot().checkpoint, landing);
    assert.equal(r.c.seekRevision, 2);
  });
}
test('opening rejected seek leaves the saved resume and its revision intact', async () => {
  const r = await opening(false), seek = r.native.seek;
  r.native.seek = () => { throw Error('rejected'); };
  r.c.seek(42000); r.native.seek = seek;
  await r.finish();
  assert.deepEqual(seeks(r.native), [23000]); assert.equal(plays(r.native), 1);
  assert.equal(r.c.seekRevision, 0); assert.deepEqual(r.values.errors, ['play_error']);
});
for (const recovery of ['surface', 'retry']) for (const manual of [false, true]) {
  test('opening clock cannot replace the ' + recovery + ' target, manual=' + manual, async () => {
    const r = await opening(true);
    if (manual) r.c.seek(0);
    r.native.emit('timeUpdate', 126);
    const target = manual ? 0 : 23000;
    if (recovery === 'retry') { r.native.change('error'); await h.settle(); await r.c.retry('recover'); }
    else await r.c.openSurface(r.route, 'recover');
    await r.finish();
    const fresh = h.nativePlayers.at(-1);
    assert.deepEqual(seeks(fresh), target ? [target] : []);
    assert.equal(plays(fresh), recovery === 'retry' ? 1 : 0);
    assert.equal(r.native.calls.some(c => c[0] === 'selected'), false);
  });
}
test('opening relative skip starts at requested resume despite an early native sample', async () => {
  const r = await opening(false);
  r.native.emit('timeUpdate', 113);
  const before = r.c.snapshot().checkpoint;
  r.c.seek(r.c.relativeSeekPosition + 5000); await r.finish();
  assert.equal(before, undefined); assert.deepEqual(seeks(r.native), [28000]);
  assert.equal(r.c.snapshot().checkpoint, 28000); assert.equal(r.values.position, 28000);
});
test('opening media replacement never inherits the departing seek', async () => {
  const r = await opening(false);
  r.c.seek(42000);
  await r.c.open(item(7000), 'new'); await r.finish();
  const fresh = h.nativePlayers.at(-1);
  assert.deepEqual(seeks(fresh), [7000]); assert.equal(plays(fresh), 1);
  assert.equal(plays(r.native), 0); assert.equal(r.native.calls.some(c => c[0] === 'selected'), false);
});


(async () => {
  for (const [name, run] of tests) {
    h.reset();
    try { await run(); await h.settle(); console.log('PASS ' + name); }
    finally { for (const owner of owners.splice(0)) await owner.close(); await h.settle(); }
  }
  console.log(`${tests.length} Surface resume regressions passed. SDK/platform fixtures do not prove native position, rendering or PiP.`);
})().catch(error => { console.error(error); process.exitCode = 1; });
