// Fixed Android Media3 1.2.1 and original24 native observations define this contract.
// Runs real page/controller/session orchestration with explicit engine/network fixtures; no native UI claim.
const assert = require('node:assert/strict');
const h = require('./player-regression.test.cjs');
const { AppLock } = h.load('service/AppLock.ets');
const tests = [], test = (name, run) => tests.push([name, run]);
async function page(options, run) {
  h.reset();
  const episode = options.episode ?? 1, position = options.position ?? 1400;
  h.setRoute(h.route(h.episode(episode === 1 ? 'e1' : 'e2', 1, episode)));
  h.AppService.client.report = async () => {};
  const oldPrevious = h.AppService.previousPlayback;
  let lookups = 0;
  h.AppService.previousPlayback = async () => {
    lookups++;
    return options.lookup ? options.lookup() : episode === 2 ? h.route(h.episode('e1', 1, 1)) : undefined;
  };
  const p = new h.Player(); p.aboutToAppear(); await h.settle(); await p.system.initialize();
  const system = p.system; p.surfaceId = 'surface'; await p.controller.open(p.route, p.surfaceId); await h.settle();
  const first = h.nativePlayers[0], session = h.systemPlatform.sessions[0], pending = [];
  const nativeSeek = first.seek.bind(first);
  // Model the native engine's actual currentTime independently of cached controller events.
  first.currentTime = position;
  first.seek = value => { first.currentTime = value; nativeSeek(value); };
  first.emit('timeUpdate', position); await h.settle();
  try {
    await system.setBackground(true);
    if (options.paused !== false) { await system.pause(); await h.settle(); }
    p.controlsLocked = options.locked === true;
    const mark = first.calls.length;
    const fire = async () => {
      if (options.origin === 'touch') pending.push(system.previous());
      else await session.emit('playPrevious');
      await h.settle();
    };
    await run({ p, system, session, first, fire, calls: () => lookups, since: () => first.calls.slice(mark) });
  } finally {
    h.AppService.previousPlayback = oldPrevious;
    if (p.alive) p.aboutToDisappear();
    await system.dispose(); await h.settle(); await Promise.all(pending);
    assert.equal(h.systemPlatform.taskActive, false);
  }
}
for (const [origin, locked] of [['system', false], ['system', true], ['touch', false]]) {
  for (const paused of [true, false]) for (const episode of [1, 2]) for (const position of [1400, 0, 2999, 3000, 3001, 10000]) {
    test(`${origin}/${locked ? 'locked' : 'unlocked'} previous episode${episode} at${position}ms preserves ${paused ? 'pause' : 'play'}`, () => page({ origin, locked, paused, episode, position }, async r => {
      await r.fire();
      const changesEpisode = episode === 2 && position <= 3000;
      assert.equal(r.calls(), position > 3000 ? 0 : 1);
      assert.equal(h.nativePlayers.length, changesEpisode ? 2 : 1);
      assert.equal(r.p.route.item.Id, changesEpisode ? 'e1' : episode === 1 ? 'e1' : 'e2');
      if (changesEpisode) {
        const current = h.nativePlayers[1];
        assert.equal(current.state, paused ? 'prepared' : 'playing');
        assert.equal(current.calls.filter(c => c[0] === 'play').length, paused ? 0 : 1);
      } else {
        assert.deepEqual(r.since().filter(c => c[0] === 'seek'), [['seek', 0]]);
        assert.equal(r.since().some(c => c[0] === 'play'), false);
        assert.equal(r.first.state, paused ? 'paused' : 'playing');
        assert.equal(r.p.controller.snapshot().checkpoint, 0, 'an actual seekDone can confirm zero progress');
      }
      assert.equal(r.p.message, '');
      assert.equal(r.p.controlsLocked, locked);
      assert.equal(r.session.states.at(-1).state, paused ? 3 : 2);
      assert.equal(h.systemPlatform.taskActive, !paused);
    }));
  }
}
for (const origin of ['system', 'touch']) for (const guard of ['app-lock', 'privacy', 'client', 'busy']) {
  test(`${origin} long-position restart respects ${guard}`, () => page({ origin, position: 10000 }, async r => {
    if (guard === 'app-lock') r.p.locked = true;
    if (guard === 'privacy') AppLock.fault = true;
    if (guard === 'client') h.AppService.client = { session: { userId: 'other' }, report: async () => {} };
    if (guard === 'busy') r.p.busy = true;
    await r.fire(); assert.equal(r.calls(), 0); assert.equal(r.since().some(c => c[0] === 'seek'), false);
  }));
}
for (const position of [1400, 10000]) test(`touch lock blocks previous at${position}ms`, () => page({ origin: 'touch', locked: true, position }, async r => {
  await r.fire(); assert.equal(r.calls(), 0); assert.equal(r.since().some(c => c[0] === 'seek'), false);
}));
for (const origin of ['system', 'touch']) for (const guard of ['pause', 'play', 'client', 'page', 'route', 'system-owner']) {
  test(`${origin} first-item fallback cannot restart after newer ${guard}`, async () => {
    const gate = h.deferred();
    await page({ origin, lookup: () => gate.promise }, async r => {
      await r.fire(); assert.equal(r.calls(), 1);
      if (guard === 'pause') await r.system.pause();
      if (guard === 'play') await r.system.play();
      if (guard === 'client') h.AppService.client = { session: { userId: 'other' }, report: async () => {} };
      if (guard === 'page') r.p.aboutToDisappear();
      if (guard === 'route') r.p.loadRevision++;
      if (guard === 'system-owner') r.p.system = undefined;
      gate.resolve(undefined); await h.settle();
      assert.equal(r.since().some(c => c[0] === 'seek'), false);
      assert.equal(h.nativePlayers.length, 1);
      assert.equal(h.systemPlatform.taskActive, guard === 'play');
    });
  });
}
for (const origin of ['system', 'touch']) test(`${origin} lookup failure does not pretend to be a first-item boundary`, () => page({ origin, lookup: async () => { throw Error('lookup failed'); } }, async r => {
  await r.fire(); assert.equal(r.calls(), 1); assert.equal(r.since().some(c => c[0] === 'seek'), false);
  assert.equal(r.p.message, 'previous_episode_failed'); assert.equal(r.first.state, 'paused');
}));
for (const origin of ['system', 'touch']) test(`${origin} touch lock arriving during lookup only revokes the touch request`, async () => {
  const gate = h.deferred();
  await page({ origin, lookup: () => gate.promise }, async r => {
    await r.fire(); r.p.controlsLocked = true; gate.resolve(undefined); await h.settle();
    assert.equal(r.since().some(c => c[0] === 'seek'), origin === 'system');
  });
});
for (const [cached, actual, lookups] of [[1400, 10000, 0], [10000, 2999, 1]]) test(`previous uses engine${actual}ms ahead of cached${cached}ms`, () => page({ episode: 2, position: cached }, async r => {
  r.first.currentTime = actual; await r.fire(); assert.equal(r.calls(), lookups);
  assert.equal(h.nativePlayers.length, lookups ? 2 : 1);
}));
for (const invalid of [NaN, -1, 'throws']) test(`invalid currentTime ${invalid} preserves the last known playhead`, () => page({ position: 10000, episode: 2 }, async r => {
  if (invalid === 'throws') Object.defineProperty(r.first, 'currentTime', { get() { throw Error('native unavailable'); }, set() {}, configurable: true });
  else r.first.currentTime = invalid;
  await r.fire(); assert.equal(r.calls(), 0); assert.deepEqual(r.since().filter(c => c[0] === 'seek'), [['seek', 0]]);
}));
test('an in-flight seek owns its optimistic position until native seekDone', () => page({ episode: 2, position: 10000 }, async r => {
  r.first.seek = value => r.first.calls.push(['seek', value]);
  r.p.controller.seek(1400);
  assert.equal(r.p.controller.snapshot().checkpoint, 10000);
  await r.fire(); assert.equal(r.calls(), 1); assert.equal(r.p.route.item.Id, 'e1');
}));
for (const origin of ['system', 'touch']) for (const paused of [false, true]) {
  for (const [position, target, changeEpisode] of [[18000, 3000, true], [1100, 3001, false]]) {
    test(origin + ' previous keeps pending ' + target + 'ms after a stale tick, paused=' + paused, () =>
      page({ origin, episode: 2, position, paused }, async r => {
        const requests = [];
        r.first.seek = value => requests.push(value);
        r.p.controller.seek(target);
        r.first.emit('timeUpdate', position + 10);
        assert.equal(r.p.controller.snapshot().checkpoint, position);
        await r.fire();
        assert.equal(r.calls(), changeEpisode ? 1 : 0);
        assert.equal(r.p.route.item.Id, changeEpisode ? 'e1' : 'e2');
        assert.deepEqual(requests, changeEpisode ? [target] : [target, 0]);
        assert.equal(h.nativePlayers.length, changeEpisode ? 2 : 1);
        assert.equal(h.systemPlatform.taskActive, !paused);
        if (!changeEpisode) {
          assert.equal(r.p.controller.snapshot().checkpoint, position);
          r.first.emit('seekDone', 0);
          assert.equal(r.p.controller.snapshot().checkpoint, 0);
        }
      }));
  }
}
test('forged previous request cannot seek at a first-item boundary', () => page({}, async r => {
  await r.p.next(false, true, { paused: true, revision: 0, fromSession: true }); await h.settle();
  assert.equal(r.calls(), 0); assert.equal(r.since().some(c => c[0] === 'seek'), false);
}));
for (const origin of ['system', 'touch']) for (const guard of ['pause', 'play', 'privacy', 'system-owner']) {
  test(`${origin} a late lookup error cannot publish after newer ${guard}`, async () => {
    let reject;
    const pending = new Promise((resolve, rejectLookup) => { reject = rejectLookup; });
    await page({ origin, lookup: () => pending }, async r => {
      await r.fire(); assert.equal(r.calls(), 1);
      if (guard === 'pause') await r.system.pause();
      if (guard === 'play') await r.system.play();
      if (guard === 'privacy') AppLock.fault = true;
      if (guard === 'system-owner') r.p.system = undefined;
      reject(Error('old lookup failed')); await h.settle();
      assert.equal(r.p.message, '', 'a canceled owner cannot publish an old failure');
      assert.equal(r.since().some(c => c[0] === 'seek'), false);
      assert.equal(h.systemPlatform.taskActive, guard === 'play');
    });
  });
}
(async () => {
  for (const [name, run] of tests) { await run(); console.log('PASS ' + name); }
  console.log(`${tests.length} previous-command regressions passed. Explicit engine/network fixtures do not prove native UI or real Jellyfin.`);
})().catch(error => { console.error(error); process.exitCode = 1; });
