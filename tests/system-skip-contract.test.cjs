const f = require('./system-skip-fixture.cjs'), { assert } = f;
const tests = [], test = (name, action) => tests.push({ name, action });
function verify(check, result, target, invoked = true) {
  check(() => { assert.equal(result.position, target); assert.equal(result.published, target); assert.equal(result.attempts.length, invoked ? 1 : 0); assert.deepEqual(result.seeks, invoked ? [target] : []); assert.deepEqual(result.errors, []); });
}
for (const kind of ['session', 'pip']) for (const direction of ['forward', 'backward']) {
  for (const [position, forward, backward] of [
    [30000, 45000, 25000], [4999, 19999, 0], [5000, 20000, 0], [5001, 20001, 1],
    [14999, 29999, 9999], [15000, 30000, 10000], [15001, 30001, 10001],
    [44999, 59999, 39999], [45000, 60000, 40000], [45001, 60000, 40001]
  ]) {
    test(`${kind} default skip ${direction} at ${position}`, async check => {
      const r = await f.rig(kind, position); await r.command(direction === 'forward' ? 'fastForward' : kind === 'session' ? 'rewind' : 'fastBackward');
      verify(check, r.snapshot(), direction === 'forward' ? forward : backward);
    });
  }
}
for (const direction of ['forward', 'backward']) for (const [label, amount, forward, backward, invoked] of [
  ['missing', undefined, 45000, 25000, true], ['null', null, 45000, 25000, true], ['zero', 0, 30000, 30000, true],
  ['14999', 14999, 44999, 15001, true], ['15000', 15000, 45000, 15000, true], ['15001', 15001, 45001, 14999, true],
  ['negative', -500, 29500, 30500, true], ['NaN', NaN, 30000, 30000, false], ['Infinity', Infinity, 30000, 30000, false], ['string', '15000', 30000, 15000, false]
]) test(`session explicit skip ${direction} ${label}`, async check => {
  const r = await f.rig('session'); await r.command(direction === 'forward' ? 'fastForward' : 'rewind', amount);
  // The original rewind callback applies unary minus before the finite check, coercing this malformed value.
  verify(check, r.snapshot(), direction === 'forward' ? forward : backward, invoked || (direction === 'backward' && label === 'string'));
});
for (const kind of ['session', 'pip']) {
  const rewind = kind === 'session' ? 'rewind' : 'fastBackward';
  test(kind + ' skip reads the engine clock before the next time event', async check => {
    const r = await f.rig(kind, 17000);
    r.player.currentTime = 20000;
    await r.command('fastForward');
    verify(check, r.snapshot(), 35000);
  });
  for (const paused of [false, true]) {
    test(kind + ' skip retains pending targets, paused=' + paused, async check => {
      const r = await f.rig(kind, 20000);
      if (paused) await r.s.pause();
      const requested = [], published = [];
      r.player.currentTime = 20000;
      r.player.seek = position => requested.push(position);
      const send = async event => { await r.command(event); published.push(r.snapshot().published); };
      await send('fastForward');
      r.player.emit('timeUpdate', 20100);
      await send('fastForward');
      r.player.emit('timeUpdate', 20300);
      await send(rewind);
      const pending = r.c.snapshot().checkpoint;
      r.player.completeSeek(45000, 31900);
      r.player.currentTime = 32200;
      await send('fastForward');
      const final = r.c.snapshot();
      check(() => {
        assert.deepEqual(requested, [35000, 50000, 45000, 47200]);
        assert.deepEqual(published, requested);
        assert.equal(pending, 20000);
        assert.equal(final.checkpoint, 31900);
        assert.equal(final.state, paused ? 'paused' : 'playing');
      });
    });
  }
  test(kind + ' a failed skip does not replace a pending target', async check => {
    const r = await f.rig(kind, 20000), accepted = [];
    r.player.seek = value => accepted.push(value);
    await r.command('fastForward');
    r.player.emit('timeUpdate', 21000);
    const submit = r.player.seek;
    r.player.seek = () => { throw Error('seek refused'); };
    await r.command('fastForward');
    r.player.seek = submit;
    await r.command('fastForward');
    check(() => {
      assert.deepEqual(accepted, [35000, 50000]);
      assert.deepEqual(r.attempts, [35000, 50000, 50000]);
      assert.equal(r.c.snapshot().checkpoint, 20000);
    });
  });
}
for (const bad of [NaN, Infinity, -1, 'failure']) {
  test('session skip falls back from clock ' + bad, async check => {
    const r = await f.rig('session', 10000);
    Object.defineProperty(r.player, 'currentTime', { get() {
      if (bad === 'failure') throw Error('clock unavailable');
      return bad;
    } });
    await r.command('fastForward');
    verify(check, r.snapshot(), 25000);
  });
}
test('session late default skip callback cannot reach the controller after disposal', async check => {
  const r = await f.rig('session'), callback = r.session.handlers.fastForward;
  let dispatched = 0;
  const skip = r.s.skip.bind(r.s);
  r.s.skip = amount => { dispatched++; skip(amount); };
  await r.s.dispose(); const before = r.snapshot(); callback(); await f.h.settle(); const after = r.snapshot();
  check(() => { assert.equal(dispatched, 0); assert.deepEqual(after.attempts, []); assert.deepEqual(after.seeks, []); assert.equal(after.position, before.position); });
});
if (require.main === module) f.run(tests).catch(e => { console.error(e); process.exitCode = 1; });
module.exports = tests;
