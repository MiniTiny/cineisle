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
          r.first.completeSeek(0, 0);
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
async function opening(stage, paused, run) {
  h.reset();
  h.setRoute(h.route(h.episode('e2', 1, 2)));
  const reports = [];
  h.AppService.client.report = async (...args) => { reports.push(args); };
  const original = h.AppService.previousPlayback;
  let lookups = 0;
  h.AppService.previousPlayback = async () => { ++lookups; return h.route(h.episode('e1', 1, 1)); };
  const p = new h.Player();
  p.aboutToAppear(); await h.settle();
  const system = p.system;
  await system.initialize();
  const session = h.systemPlatform.sessions[0], gate = h.deferred(), first = new h.NativePlayer();
  if (stage === 'initialized') {
    first.prepare = async () => {
      await gate.promise;
      if (first.state === 'released') first.emit('stateChange', 'prepared');
      else first.change('prepared');
    };
  }
  h.nativeQueue.push(stage === 'factory' ? gate.promise : first);
  p.surfaceId = 'surface';
  const load = p.controller.open(p.route, p.surfaceId, 12000, paused);
  const finish = async () => { gate.resolve(first); await load; await h.settle(); };
  try {
    await h.settle();
    if (paused) await system.pause();
    assert.equal(first.state, stage === 'factory' ? 'idle' : 'initialized');
    const command = async (...args) => { await session.emit(...args); await h.settle(); };
    await run({ p, c: p.controller, first, system, command, finish, reports, calls: () => lookups });
  } finally {
    h.AppService.previousPlayback = original;
    await finish();
    if (p.alive) p.aboutToDisappear();
    await system.dispose(); await h.settle();
  }
}
const seeks = player => player.calls.filter(call => call[0] === 'seek').map(call => call[1]);
for (const stage of ['factory', 'initialized']) for (const paused of [false, true]) {
  for (const action of ['touch', 'system', 'skips', 'end', 'invalid']) {
    test('opening seek ' + stage + ' ' + action + ' paused=' + paused, () => opening(stage, paused, async r => {
      if (action === 'touch') await r.system.previous();
      if (action === 'system') await r.command('playPrevious');
      if (action === 'skips') {
        await r.command('fastForward', 5000);
        await r.command('rewind', 1500);
        await r.command('fastForward', 500);
      }
      if (action === 'end') await r.command('seek', 93000);
      if (action === 'invalid') { r.c.seek(NaN); r.c.seek(Infinity); }
      const target = { touch: 0, system: 0, skips: 16000, end: 60000, invalid: 12000 }[action];
      assert.equal(r.calls(), 0);
      assert.deepEqual(seeks(r.first), []);
      assert.equal(r.c.snapshot().checkpoint, undefined);
      assert.deepEqual(r.reports, []);
      await r.finish();
      assert.deepEqual(seeks(r.first), [target]);
      assert.equal(r.c.seekRevision, action === 'invalid' ? 0 : action === 'skips' ? 3 : 1);
      assert.equal(r.c.snapshot().checkpoint, target);
      assert.equal(r.first.state, paused ? 'prepared' : 'playing');
      assert.equal(r.p.route.item.Id, 'e2');
    }));
  }
}
for (const direction of ['playNext', 'playPrevious']) {
  test('opening seek supersedes pending ' + direction, () => opening('factory', false, async r => {
    const lookup = h.deferred();
    const key = direction === 'playNext' ? 'nextPlayback' : 'previousPlayback';
    const original = h.AppService[key];
    let reads = 0;
    h.AppService[key] = async () => { ++reads; return lookup.promise; };
    try {
      await r.command('seek', 2000);
      await r.command(direction);
      await r.command('seek', 19000);
      lookup.resolve(h.route(h.episode('other', 1, 3)));
      await h.settle(); await r.finish();
      assert.equal(reads, 1);
      assert.equal(r.p.route.item.Id, 'e2');
      assert.equal(r.p.busy, false);
      assert.deepEqual(seeks(r.first), [19000]);
    } finally { lookup.resolve(); h.AppService[key] = original; }
  }));
}
for (const target of [3000, 3001]) {
  test('opening seek previous boundary ' + target, () => opening('factory', true, async r => {
    await r.command('seek', target);
    await r.command('playPrevious');
    await r.finish();
    assert.equal(r.calls(), target === 3000 ? 1 : 0);
    assert.equal(r.p.route.item.Id, target === 3000 ? 'e1' : 'e2');
    assert.deepEqual(seeks(r.first), target === 3000 ? [] : [0]);
    if (target === 3000) {
      assert.equal(r.first.state, 'released');
      assert.deepEqual(seeks(h.nativePlayers.find(n => n !== r.first)), []);
    }
  }));
}
for (const action of ['replace', 'surface', 'close', 'ack', 'rejected', 'newer']) {
  test('opening seek ' + action, () => opening('initialized', true, async r => {
    await r.command('seek', 45000);
    if (action === 'replace') await r.c.open(h.route(h.episode('e1', 1, 1)), 'other', 8500, true);
    if (action === 'surface') await r.c.openSurface(r.p.route, 'new');
    if (action === 'close') await r.c.close();
    if (action === 'ack') r.first.seek = ms => r.first.calls.push(['seek', ms]);
    if (action === 'rejected') r.first.seek = () => { throw Error('engine refused'); };
    if (action === 'newer') {
      const tracks = h.deferred();
      r.first.getTrackDescription = async () => { await tracks.promise; return r.first.tracks; };
      await r.finish(); r.c.seek(17500); tracks.resolve();
    }
    await r.finish();
    if (action === 'ack') {
      assert.equal(r.c.pendingSeekTarget, 45000);
      assert.equal(r.c.snapshot().checkpoint, undefined);
      r.first.completeSeek(45000, 44800);
      assert.equal(r.c.snapshot().checkpoint, 44800);
    } else if (action === 'rejected') {
      assert.equal(r.p.state, 'error');
      assert.equal(r.c.snapshot().checkpoint, undefined);
      await r.c.retry('new'); await h.settle();
      assert.deepEqual(seeks(h.nativePlayers.at(-1)), [45000]);
    } else if (action === 'newer') {
      assert.deepEqual(seeks(r.first), [17500]);
    } else {
      assert.deepEqual(seeks(r.first), []);
      assert.equal(r.first.state, 'released');
      if (action === 'close') {
        const revision = r.c.seekRevision;
        r.c.seek(1000); assert.equal(r.c.seekRevision, revision);
      } else assert.deepEqual(seeks(h.nativePlayers.at(-1)), [action === 'surface' ? 45000 : 8500]);
    }
  }));
}

(async () => {
  for (const [name, run] of tests) { await run(); console.log('PASS ' + name); }
  console.log(`${tests.length} previous-command regressions passed. Explicit engine/network fixtures do not prove native UI or real Jellyfin.`);
})().catch(error => { console.error(error); process.exitCode = 1; });
