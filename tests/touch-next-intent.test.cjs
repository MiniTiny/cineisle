// Fixed Android phone next-button behavior preserves play intent.
// Real page/controller/session orchestration below uses explicit platform/network fixtures.
const assert = require('node:assert/strict');
const h = require('./player-regression.test.cjs');
const { AppLock } = h.load('service/AppLock.ets');
const tests = [], test = (name, run) => tests.push([name, run]);
async function page(options, run) {
  h.reset(); AppLock.locked = false; AppLock.fault = false;
  h.setRoute(h.route(h.episode('e1', 1, 1)));
  h.AppService.client.report = async () => {};
  const originalNext = h.AppService.nextPlayback;
  let lookups = 0;
  h.AppService.nextPlayback = async () => {
    lookups++;
    return options.lookup ? options.lookup() : h.route(h.episode('e2', 1, 2));
  };
  const p = new h.Player(); p.aboutToAppear(); await h.settle(); await p.system.initialize();
  const system = p.system; p.surfaceId = 'surface'; await p.controller.open(p.route, p.surfaceId); await h.settle();
  const first = h.nativePlayers[0], session = h.systemPlatform.sessions[0], pending = [];
  try {
    await system.setBackground(true);
    if (options.paused !== false) { await system.pause(); await h.settle(); }
    p.controlsLocked = options.locked === true;
    const fire = async () => {
      if (options.origin === 'touch') pending.push(system.next());
      else await session.emit('playNext');
      await h.settle();
    };
    await run({ p, system, first, session, fire, calls: () => lookups });
  } finally {
    options.release?.();
    h.AppService.nextPlayback = originalNext;
    if (p.alive) p.aboutToDisappear();
    await system.dispose(); await h.settle(); await Promise.all(pending);
    assert.equal(h.systemPlatform.taskActive, false);
  }
}
for (const origin of ['touch', 'system']) for (const locked of [false, true]) for (const paused of [true, false]) {
  test(`${origin} next with controls${locked ? 'Locked' : 'Unlocked'} preserves ${paused ? 'pause' : 'play'}`, () => page({ origin, locked, paused }, async r => {
    await r.fire();
    const blocked = origin === 'touch' && locked;
    assert.equal(r.calls(), blocked ? 0 : 1);
    assert.equal(h.nativePlayers.length, blocked ? 1 : 2);
    assert.equal(r.p.route.item.Id, blocked ? 'e1' : 'e2');
    const engine = h.nativePlayers.at(-1);
    assert.equal(engine.state, blocked ? paused ? 'paused' : 'playing' : paused ? 'prepared' : 'playing');
    if (!blocked) assert.equal(engine.calls.filter(c => c[0] === 'play').length, paused ? 0 : 1);
    assert.equal(r.session.states.at(-1).state, paused ? 3 : 2);
    assert.equal(h.systemPlatform.taskActive, !paused);
    assert.equal(r.p.controlsLocked, locked);
  }));
}
for (const origin of ['touch', 'system']) for (const guard of ['pause', 'play', 'stop', 'client', 'page', 'route', 'privacy', 'system-owner']) for (const outcome of ['success', 'error']) {
  test(`${origin} next ${outcome} cannot publish after newer ${guard}`, async () => {
    let resolve, reject;
    const promise = new Promise((yes, no) => { resolve = yes; reject = no; });
    await page({ origin, lookup: () => promise, release: () => resolve(undefined) }, async r => {
      await r.fire(); assert.equal(r.calls(), 1);
      if (guard === 'pause') await r.system.pause();
      if (guard === 'play') await r.system.play();
      if (guard === 'stop') await r.system.stop();
      if (guard === 'client') h.AppService.client = { session: { userId: 'other' }, report: async () => {} };
      if (guard === 'page') r.p.aboutToDisappear();
      if (guard === 'route') r.p.loadRevision++;
      if (guard === 'privacy') AppLock.fault = true;
      if (guard === 'system-owner') r.p.system = undefined;
      const message = r.p.message;
      if (outcome === 'error') reject(Error('old queue query failed'));
      else resolve(h.route(h.episode('e2', 1, 2)));
      await h.settle();
      assert.equal(r.p.route.item.Id, 'e1', 'a canceled request cannot replace the current media');
      assert.equal(h.nativePlayers.length, 1);
      assert.equal(r.p.message, message, 'a canceled request cannot replace a newer message');
      assert.equal(h.systemPlatform.taskActive, guard === 'play');
      if (guard === 'play') assert.equal(r.first.state, 'playing');
    });
  });
}
for (const origin of ['touch', 'system']) test(`${origin} current lookup failure stays an error and keeps pause`, () => page({ origin, lookup: async () => { throw Error('queue failed'); } }, async r => {
  await r.fire(); assert.equal(r.calls(), 1); assert.equal(h.nativePlayers.length, 1);
  assert.equal(r.p.message, 'next_episode_failed'); assert.equal(r.first.state, 'paused');
  assert.equal(r.system.canAutoAdvance, false); assert.equal(h.systemPlatform.taskActive, false);
}));
for (const origin of ['touch', 'system']) for (const paused of [true, false]) test(`${origin} next without successor retains ${paused ? 'pause' : 'play'}`, () => page({ origin, paused, lookup: async () => undefined }, async r => {
  await r.fire(); assert.equal(r.calls(), 1); assert.equal(h.nativePlayers.length, 1);
  assert.equal(r.p.route.item.Id, 'e1'); assert.equal(r.p.message, 'queue_finished');
  assert.equal(r.first.state, paused ? 'paused' : 'playing');
  assert.equal(r.system.canAutoAdvance, !paused); assert.equal(h.systemPlatform.taskActive, !paused);
}));
for (const origin of ['touch', 'system']) test(`${origin} control lock arriving during lookup preserves entry-point permission`, async () => {
  let resolve;
  const promise = new Promise(yes => { resolve = yes; });
  await page({ origin, lookup: () => promise, release: () => resolve(undefined) }, async r => {
    await r.fire(); r.p.controlsLocked = true; resolve(h.route(h.episode('e2', 1, 2))); await h.settle();
    assert.equal(r.p.route.item.Id, origin === 'system' ? 'e2' : 'e1');
    assert.equal(h.nativePlayers.length, origin === 'system' ? 2 : 1);
    assert.equal(h.nativePlayers.at(-1).state, origin === 'system' ? 'prepared' : 'paused');
    assert.equal(h.systemPlatform.taskActive, false);
  });
});
for (const origin of ['touch', 'system']) for (const guard of ['app-lock', 'privacy', 'busy', 'client']) test(`${origin} next respects initial ${guard}`, () => page({ origin }, async r => {
  if (guard === 'app-lock') r.p.locked = true;
  if (guard === 'privacy') AppLock.fault = true;
  if (guard === 'busy') r.p.busy = true;
  if (guard === 'client') h.AppService.client = { session: { userId: 'other' }, report: async () => {} };
  await r.fire(); assert.equal(r.calls(), 0); assert.equal(h.nativePlayers.length, 1);
  assert.equal(r.first.state, 'paused'); assert.equal(h.systemPlatform.taskActive, false);
}));
(async () => {
  for (const [name, run] of tests) { await run(); console.log('PASS ' + name); }
  console.log(`${tests.length} touch-next intent regressions passed. Explicit platform/network fixtures do not prove native UI or real Jellyfin.`);
})().catch(error => { console.error(error); process.exitCode = 1; });
