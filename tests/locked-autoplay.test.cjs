// Real Player/controller/system orchestration; AVPlayer, AVSession and network are explicit fixtures.
const assert = require('node:assert/strict');
const h = require('./player-regression.test.cjs');
const { AppLock } = h.load('service/AppLock.ets');
const tests = [], test = (name, run) => tests.push([name, run]);
async function page(options, run) {
  h.reset(); h.setRoute(h.route()); h.AppService.client.report = async () => {};
  const oldNext = h.AppService.nextPlayback, oldPrevious = h.AppService.previousPlayback;
  let nextCalls = 0, previousCalls = 0;
  h.AppService.nextPlayback = async route => {
    nextCalls++;
    return options.next ? options.next(route) : h.route(h.episode('e2', 1, 2));
  };
  h.AppService.previousPlayback = async () => { previousCalls++; return h.route(h.episode('e0', 1, 0)); };
  const p = new h.Player(); p.aboutToAppear(); await h.settle(); await p.system.initialize();
  const system = p.system; p.surfaceId = 'surface'; await p.controller.open(p.route, p.surfaceId); await h.settle();
  try {
    assert.equal(p.autoNext, true); assert.equal(p.autoNextReady, true);
    p.controlsLocked = options.locked !== false; await system.setBackground(true);
    assert.equal(h.systemPlatform.taskActive, true);
    await run({ p, system, native: h.nativePlayers[0], nextCalls: () => nextCalls, previousCalls: () => previousCalls });
  } finally {
    h.AppService.nextPlayback = oldNext; h.AppService.previousPlayback = oldPrevious;
    if (p.alive) { p.aboutToDisappear(); }
    await system.dispose(); await h.settle();
    assert.equal(h.systemPlatform.taskActive, false);
  }
}
test('a control-locked episode advances automatically without unlocking controls', () => page({}, async r => {
  r.native.change('completed'); await h.settle();
  assert.equal(r.nextCalls(), 1); assert.equal(r.p.route.item.Id, 'e2');
  assert.equal(h.nativePlayers.length, 2); assert.equal(h.nativePlayers[1].state, 'playing');
  assert.equal(r.p.controlsLocked, true); assert.equal(h.systemPlatform.taskActive, true);
}));
test('a control-locked terminal episode looks up the queue and releases its background task', () => page({ next: async () => undefined }, async r => {
  r.native.change('completed'); await h.settle();
  assert.equal(r.nextCalls(), 1); assert.equal(r.p.route.item.Id, 'e1');
  assert.equal(h.nativePlayers.length, 1); assert.equal(r.native.state, 'completed');
  assert.equal(r.p.controlsLocked, true); assert.equal(h.systemPlatform.taskActive, false);
  assert.equal(r.system.canContinue, false);
}));
test('unlocked automatic continuation retains its existing behavior', () => page({ locked: false }, async r => {
  r.native.change('completed'); await h.settle();
  assert.equal(r.nextCalls(), 1); assert.equal(r.p.route.item.Id, 'e2'); assert.equal(r.p.controlsLocked, false);
}));
test('control lock never enables disabled automatic continuation', () => page({}, async r => {
  r.p.autoNext = false; r.native.change('completed'); await h.settle();
  assert.equal(r.nextCalls(), 0); assert.equal(r.p.route.item.Id, 'e1'); assert.equal(h.systemPlatform.taskActive, false);
}));
test('unconfirmed autoplay preference does not authorize a locked continuation', () => page({}, async r => {
  r.p.autoNextReady = false; r.native.change('completed'); await h.settle();
  assert.equal(r.nextCalls(), 0); assert.equal(r.p.route.item.Id, 'e1'); assert.equal(h.systemPlatform.taskActive, false);
}));
test('manual next and previous remain blocked by control lock', () => page({}, async r => {
  await r.system.next(); await r.p.next(false, true); await h.settle();
  assert.equal(r.nextCalls(), 0); assert.equal(r.previousCalls(), 0); assert.equal(r.p.route.item.Id, 'e1');
  assert.equal(h.nativePlayers.length, 1); assert.equal(r.native.state, 'playing');
}));
test('locking controls during the next-route request does not cancel automatic playback', async () => {
  const gate = h.deferred();
  await page({ locked: false, next: () => gate.promise }, async r => {
    r.native.change('completed'); await h.settle(); assert.equal(r.nextCalls(), 1);
    r.p.controlsLocked = true; gate.resolve(h.route(h.episode('e2', 1, 2))); await h.settle();
    assert.equal(r.p.route.item.Id, 'e2'); assert.equal(r.p.controlsLocked, true);
    assert.equal(h.nativePlayers[1].state, 'playing');
  });
});
test('explicit pause cancels delayed automatic continuation even when controls are locked', async () => {
  const gate = h.deferred();
  await page({ next: () => gate.promise }, async r => {
    r.native.change('completed'); await h.settle(); assert.equal(r.nextCalls(), 1);
    await r.system.pause(); gate.resolve(h.route(h.episode('e2', 1, 2))); await h.settle();
    assert.equal(r.p.route.item.Id, 'e1'); assert.equal(h.nativePlayers.length, 1); assert.equal(h.systemPlatform.taskActive, false);
  });
});
test('disabling autoplay during a locked request prevents publication of the next route', async () => {
  const gate = h.deferred();
  await page({ next: () => gate.promise }, async r => {
    r.native.change('completed'); await h.settle(); assert.equal(r.nextCalls(), 1);
    r.p.autoNext = false; gate.resolve(h.route(h.episode('e2', 1, 2))); await h.settle();
    assert.equal(r.p.route.item.Id, 'e1'); assert.equal(h.nativePlayers.length, 1); assert.equal(h.systemPlatform.taskActive, false);
  });
});
test('the app lock remains authoritative while control lock is ignored for automation', async () => {
  const gate = h.deferred();
  await page({ next: () => gate.promise }, async r => {
    r.native.change('completed'); await h.settle(); assert.equal(r.nextCalls(), 1);
    r.p.locked = true; gate.resolve(h.route(h.episode('e2', 1, 2))); await h.settle();
    assert.equal(r.p.route.item.Id, 'e1'); assert.equal(h.nativePlayers.length, 1); assert.equal(h.systemPlatform.taskActive, false);
  });
});
test('loss of privacy permission cancels a pending locked automatic request', async () => {
  const gate = h.deferred();
  await page({ next: () => gate.promise }, async r => {
    r.native.change('completed'); await h.settle(); assert.equal(r.nextCalls(), 1);
    AppLock.fault = true; gate.resolve(h.route(h.episode('e2', 1, 2))); await h.settle();
    assert.equal(r.p.route.item.Id, 'e1'); assert.equal(h.nativePlayers.length, 1); assert.equal(h.systemPlatform.taskActive, false);
  });
});
test('a superseding client rejects a pending locked continuation', async () => {
  const gate = h.deferred();
  await page({ next: () => gate.promise }, async r => {
    r.native.change('completed'); await h.settle(); assert.equal(r.nextCalls(), 1);
    h.AppService.client = { session: { userId: 'other' }, report: async () => {} };
    gate.resolve(h.route(h.episode('e2', 1, 2))); await h.settle();
    assert.equal(r.p.route.item.Id, 'e1'); assert.equal(h.nativePlayers.length, 1); assert.equal(h.systemPlatform.taskActive, false);
  });
});
test('a destroyed page cannot resume playback from a delayed locked request', async () => {
  const gate = h.deferred();
  await page({ next: () => gate.promise }, async r => {
    r.native.change('completed'); await h.settle(); assert.equal(r.nextCalls(), 1);
    r.p.aboutToDisappear(); gate.resolve(h.route(h.episode('e2', 1, 2))); await h.settle();
    assert.equal(h.nativePlayers.length, 1); assert.equal(r.native.state, 'released'); assert.equal(h.systemPlatform.taskActive, false);
  });
});
test('duplicate completion notifications create only one next player while locked', () => page({}, async r => {
  r.native.change('completed'); r.native.change('completed'); await h.settle();
  assert.equal(r.nextCalls(), 1); assert.equal(h.nativePlayers.length, 2); assert.equal(r.p.route.item.Id, 'e2');
}));
test('failed queue lookup releases the terminal task without unlocking controls', () => page({ next: async () => { throw Error('fixture queue failure'); } }, async r => {
  r.native.change('completed'); await h.settle();
  assert.equal(r.nextCalls(), 1); assert.equal(r.p.route.item.Id, 'e1'); assert.equal(r.p.message, 'next_episode_failed');
  assert.equal(r.p.controlsLocked, true); assert.equal(h.systemPlatform.taskActive, false);
}));
test('a newer route revision invalidates an outstanding locked continuation', async () => {
  const gate = h.deferred();
  await page({ next: () => gate.promise }, async r => {
    r.native.change('completed'); await h.settle(); assert.equal(r.nextCalls(), 1);
    r.p.loadRevision++; gate.resolve(h.route(h.episode('e2', 1, 2))); await h.settle();
    assert.equal(r.p.route.item.Id, 'e1'); assert.equal(h.nativePlayers.length, 1); assert.equal(h.systemPlatform.taskActive, false);
  });
});
(async () => {
  for (const [name, run] of tests) { await run(); console.log('PASS ' + name); }
  console.log(`${tests.length} locked autoplay regressions passed. Explicit platform/network fixtures do not prove native playback, OS tasks or real Jellyfin.`);
})().catch(error => { console.error(error); process.exitCode = 1; });
