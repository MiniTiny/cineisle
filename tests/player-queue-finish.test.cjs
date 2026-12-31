// Exercise the real controller completion callback with fixture media, sessions and page navigation.
const assert = require('node:assert/strict');
const h = require('./player-regression.test.cjs');
const { AppService: service, systemPlatform: sdk } = h;
const router = h.platform.get('@ohos.router');
const tests = [], test = (name, run) => tests.push([name, run]);
const settle = async () => { for (let i = 0; i < 3; ++i) await h.settle(); };

async function playback(run, { episode = false, auto = async () => true, next = async () => undefined } = {}) {
  const route = episode ? h.route() : h.route({ Id: 'film', Name: 'Film', Type: 'Movie' });
  const original = service.nextPlayback, load = service.loadAutoNext, back = router.back;
  const calls = [];
  service.loadAutoNext = auto;
  service.nextPlayback = async from => { calls.push('next'); return next(from); };
  router.back = () => calls.push('back');
  service.client.report = async () => {};
  h.setRoute(route);
  const p = new h.Player();
  p.aboutToAppear();
  const system = p.system;
  try {
    await system.initialize();
    p.surfaceId = '123';
    await p.controller.open(route, '123');
    await settle();
    const n = h.nativePlayers[0];
    assert.equal(n.state, 'playing');
    const finish = async () => { n.change('completed'); await settle(); };
    await run({ p, n, system, calls, finish });
  } finally {
    router.back = back;
    service.nextPlayback = original;
    service.loadAutoNext = load;
    sdk.failStopPiP = false;
    p.aboutToDisappear();
    await system.dispose();
    await settle();
  }
}
for (const mode of ['movie', 'autoplay off', 'last episode', 'immersive', 'touch locked']) {
  test('only one return on natural end of ' + mode, () => playback(async ({ p, calls, finish }) => {
    p.immersive = mode === 'immersive';
    p.controlsLocked = mode === 'touch locked';
    await finish();
    await finish();
    p.goBack();
    assert.deepEqual(calls, mode === 'last episode' ? ['next', 'back'] : ['back']);
    assert.equal(sdk.taskActive, false);
  }, { episode: ['autoplay off', 'last episode'].includes(mode), auto: async () => mode !== 'autoplay off' }));
}
test('a playable next item opens without returning and only the final item returns', () => playback(
  async ({ p, calls, finish }) => {
    await finish();
    assert.deepEqual(calls, ['next']);
    assert.equal(p.route.item.Id, 'e2');
    assert.equal(h.nativePlayers[1].state, 'playing');
    h.nativePlayers[1].change('completed');
    await settle();
    assert.deepEqual(calls, ['next', 'next', 'back']);
  }, { episode: true, next: async route => route.item.Id === 'e1' ? h.route(h.episode('e2', 1, 2)) : undefined }));
async function holdTrack(p, n, audio) {
  const gate = h.deferred();
  let entered = false;
  const delayed = async () => {
    entered = true;
    if (await gate.promise) throw Error('fixture');
    return '1\n00:00:00,000 --> 00:00:01,000\nold';
  };
  if (audio) n.selectTrack = delayed;
  else service.client.subtitle = delayed;
  const pending = p.track(audio ? 'native:8' : 'server:20', audio);
  await settle();
  assert.equal(entered, true);
  assert.equal(p.busy, audio);
  assert.equal(p.loadingSubtitle, audio ? '' : 'server:20');
  return async (fail = false) => {
    gate.resolve(fail);
    await pending;
    await settle();
  };
}
for (const kind of ['subtitle', 'audio']) {
  for (const mode of ['movie', 'off', 'last', 'next']) {
    test('natural end during ' + kind + ' selection, ' + mode, () => playback(async ({ p, n, calls, finish }) => {
      const release = await holdTrack(p, n, kind === 'audio');
      await finish();
      const expected = mode === 'next' ? ['next'] : mode === 'last' ? ['next', 'back'] : ['back'];
      assert.deepEqual(calls, expected);
      assert.equal(p.busy, false);
      assert.equal(p.loadingSubtitle, '');
      await release();
      assert.deepEqual(calls, expected);
      if (mode === 'next') {
        assert.equal(p.route.item.Id, 'e2');
        assert.equal(p.state, 'playing');
        assert.equal(p.subtitleKey, '');
        assert.equal(p.audioKey, 'native:5');
      }
    }, { episode: mode !== 'movie', auto: async () => mode !== 'off',
      next: async () => mode === 'next' ? h.route(h.episode('e2', 1, 2)) : undefined }));
  }
  for (const timing of ['during lookup', 'after open']) {
    test('late ' + kind + ' failure ' + timing + ' does not affect the next episode', () => {
      const gate = h.deferred();
      return playback(async ({ p, n, calls, finish }) => {
        const reject = await holdTrack(p, n, kind === 'audio');
        await finish();
        assert.deepEqual(calls, ['next']);
        if (timing === 'during lookup') {
          await reject(true);
          assert.equal(p.busy, true);
        }
        gate.resolve(h.route(h.episode('e2', 1, 2)));
        await settle();
        assert.equal(p.route.item.Id, 'e2');
        if (timing === 'after open') {
          const fresh = await holdTrack(p, h.nativePlayers[1], false);
          await reject(true);
          assert.equal(p.busy, false);
          assert.equal(p.loadingSubtitle, 'server:20');
          await fresh();
          assert.equal(p.subtitleKey, 'server:20');
        }
        assert.equal(p.busy, false);
        assert.equal(p.message, '');
        assert.deepEqual(calls, ['next']);
      }, { episode: true, next: () => gate.promise });
    });
  }
}
test('synthetic completion cannot free a track selection on a playing item', () => playback(async ({ p, n, calls }) => {
  const release = await holdTrack(p, n, false);
  await p.completed();
  assert.equal(p.busy, false);
  assert.equal(p.loadingSubtitle, 'server:20');
  assert.equal(p.finished, false);
  assert.deepEqual(calls, []);
  await release();
  assert.equal(p.subtitleKey, 'server:20');
}, { episode: true }));
test('a pending source switch still owns its wait at completion', () => playback(async ({ p, calls, finish }) => {
  const gate = h.deferred(), original = service.playback;
  service.playback = () => gate.promise;
  try {
    const pending = p.source(1);
    await settle();
    assert.equal(p.busy, true);
    await finish();
    assert.equal(p.busy, true);
    assert.deepEqual(calls, []);
    gate.resolve(h.route(p.route.item, 'source-b'));
    await pending;
    assert.equal(p.route.mediaSourceId, 'source-b');
  } finally { service.playback = original; }
}, { episode: true }));
test('manual next at the end reports the queue boundary and keeps playing', () => playback(
  async ({ system, p, calls }) => {
    await system.next();
    await settle();
    assert.deepEqual(calls, ['next']);
    assert.equal(p.message, 'queue_finished');
    assert.equal(p.state, 'playing');
  }, { episode: true }));
test('a failed queue lookup keeps the retry path', () => {
  let requests = 0;
  return playback(async ({ system, calls, p, finish }) => {
    await finish();
    assert.deepEqual(calls, ['next']);
    assert.equal(p.message, 'next_episode_failed');
    await system.next();
    assert.deepEqual(calls, ['next', 'next']);
    assert.equal(p.route.item.Id, 'e2');
  }, { episode: true, next: async () => {
    if (!requests++) throw Error('unavailable');
    return h.route(h.episode('e2', 1, 2));
  } });
});
for (const mode of ['pending', 'rejected']) {
  test('an ' + mode + ' autoplay preference is not confirmed off', () => {
    const gate = h.deferred();
    return playback(async ({ p, calls, finish }) => {
      await finish();
      gate.resolve(false);
      await settle();
      assert.deepEqual(calls, []);
      if (mode === 'rejected') assert.equal(p.settingsMessage, 'auto_next_load_failed');
    }, { episode: true, auto: async () => {
      if (mode === 'rejected') throw Error('unavailable');
      return gate.promise;
    } });
  });
}
test('a synthetic callback without a completed player cannot pop the page', () => playback(async ({ calls, p }) => {
  await p.completed();
  assert.deepEqual(calls, []);
}));
test('ordinary background completion does not dismiss the currently visible page on return', () =>
  playback(async ({ p, system, calls, finish }) => {
    await system.setBackground(true);
    p.onPageHide();
    await settle();
    await finish();
    assert.equal(sdk.taskActive, false);
    p.onPageShow();
    await settle();
    assert.deepEqual(calls, []);
  }));
for (const mode of ['foreground', 'background', 'stop failed']) {
  test('terminal PiP playback, ' + mode, () => playback(async ({ p, system, calls, finish }) => {
    await system.startPiP();
    assert.equal(p.pipActive, true);
    if (mode !== 'foreground') p.onPageHide();
    sdk.failStopPiP = mode === 'stop failed';
    await finish();
    assert.equal(p.pipActive, sdk.failStopPiP);
    assert.deepEqual(calls, mode === 'foreground' ? ['back'] : []);
    if (sdk.failStopPiP) assert.equal(p.message, 'pip_failed');
    else assert.equal(sdk.windows[0].stopped, 1);
  }));
}
test('automatic next in PiP keeps the same window open', () => playback(async ({ p, system, calls, finish }) => {
  await system.startPiP();
  p.onPageHide();
  await finish();
  assert.deepEqual(calls, ['next']);
  assert.equal(p.pipActive, true);
  assert.equal(p.route.item.Id, 'e2');
  assert.equal(sdk.windows[0].stopped, 0);
}, { episode: true, next: async () => h.route(h.episode('e2', 1, 2)) }));

const interrupts = {
  account(r) { service.client = { session: { userId: 'b' } }; },
  route(r) { r.p.route = h.route(h.episode('replacement', 1, 2)); },
  pin({ p }) { p.locked = true; p.windowStateChanged(); p.locked = false; p.windowStateChanged(); },
  hidden({ p }) { p.onPageHide(); p.onPageShow(); },
  back({ p }) { p.immersive = false; p.goBack(); },
  seek({ p }) { p.controller.seek(25000); },
  async stopped({ system }) { await system.dispose(); },
  async replay({ system }) { await system.play(); }
};
for (const [mode, interrupt] of Object.entries(interrupts)) {
  test('queue teardown cannot navigate after ' + mode, () => playback(async r => {
    const gate = h.deferred(), end = r.system.queueEnded.bind(r.system);
    let waiting = false;
    r.system.queueEnded = async () => { await end(); waiting = true; await gate.promise; };
    await r.finish();
    assert.equal(waiting, true);
    assert.deepEqual(r.calls, []);
    await interrupt(r);
    gate.resolve();
    await settle();
    assert.deepEqual(r.calls, mode === 'back' ? ['back'] : []);
    if (mode === 'replay') {
      assert.equal(r.n.state, 'playing');
      await r.finish();
      assert.deepEqual(r.calls, ['back']);
    }
  }));
}
test('replaying while the next episode is resolving cancels that automatic transition', () => {
  const gate = h.deferred();
  return playback(async ({ p, calls, system, finish }) => {
    await finish();
    assert.equal(p.busy, true);
    await system.play();
    gate.resolve(h.route(h.episode('e2', 1, 2)));
    await settle();
    assert.deepEqual(calls, ['next']);
    assert.equal(p.route.item.Id, 'e1');
    assert.equal(p.busy, false);
    assert.equal(p.state, 'playing');
  }, { episode: true, next: () => gate.promise });
});
for (const mode of ['switched', 'failed', 'revision', 'replay']) {
  test('revoked autoplay releases only its own completed task, ' + mode, () => {
    const gate = h.deferred();
    return playback(async ({ p, system, calls, finish }) => {
      p.controlsLocked = true;
      await system.setBackground(true);
      await finish();
      assert.equal(sdk.taskActive, true);
      assert.deepEqual(calls, ['next']);
      if (mode === 'switched' || mode === 'failed') service.client = { session: { userId: 'other' } };
      if (mode === 'revision') ++p.loadRevision;
      if (mode === 'replay') await system.play();
      gate.resolve();
      await settle();
      assert.deepEqual(calls, ['next']);
      assert.equal(p.route.item.Id, 'e1');
      assert.equal(p.state, mode === 'replay' ? 'playing' : 'completed');
      assert.equal(sdk.taskActive, mode === 'replay');
    }, { episode: true, next: async () => {
      await gate.promise;
      if (mode === 'failed') throw Error('fixture');
      return h.route(h.episode('e2', 1, 2));
    } });
  });
}
test('title back cancels a pending autoplay read and rejects the late episode', () => {
  const gate = h.deferred();
  return playback(async ({ p, calls, finish }) => {
    let cancelled = 0;
    service.nextPlayback = async (_, read) => {
      read.cancel = () => { cancelled++; };
      return gate.promise;
    };
    await finish();
    assert.equal(p.busy, true);
    assert.equal(p.immersive, true);
    p.goBack();
    assert.deepEqual(calls, ['back']);
    p.goBack();
    gate.resolve(h.route(h.episode('e2', 1, 2)));
    await settle();
    assert.equal(cancelled, 1);
    assert.deepEqual(calls, ['back']);
    assert.equal(p.route.item.Id, 'e1');
    assert.equal(h.nativePlayers.length, 1);
  }, { episode: true });
});
test('title back commits the offline position before navigation and teardown cannot overwrite it', async () => {
  const local = require('./offline-progress.test.cjs');
  const { route } = local.setup(), { p, n } = await local.start(route);
  const back = router.back, seen = [];
  try {
    router.back = () => seen.push(local.ticks());
    n.emit('timeUpdate', 23000);
    n.currentTime = 24300;
    assert.equal(p.immersive, true);
    p.goBack();
    assert.equal(seen.length, 1);
    p.goBack();
    assert.deepEqual(seen, [[243000000, 243000000, 243000000]]);
    n.emit('timeUpdate', 57000);
  } finally {
    router.back = back;
    await local.leave(p);
  }
  assert.deepEqual(local.ticks(), [243000000, 243000000, 243000000]);
});

test('offline completion is durable before navigation, including an observed route wrapper', async () => {
  const local = require('./offline-progress.test.cjs');
  const { route } = local.setup();
  const { p, n } = await local.start(route);
  p.route = { ...route, item: { ...route.item } };
  const seen = [], back = router.back;
  try {
    router.back = () => seen.push([local.cold().library.items[0].UserData.Played, ...local.ticks()]);
    n.change('completed');
    await settle();
    assert.deepEqual(seen, [[true, 0, 0, 0]]);
  } finally {
    router.back = back;
    await local.leave(p);
  }
  assert.deepEqual(local.ticks(), [0, 0, 0]);
});
test('offline save errors remain on the page', async () => {
  const local = require('./offline-progress.test.cjs');
  const { route } = local.setup(), { p, n } = await local.start(route);
  const back = router.back, stop = service.recordOfflineStop, calls = [];
  try {
    router.back = () => calls.push('back');
    const before = local.ticks();
    service.recordOfflineStop = () => { throw Error('disk_full'); };
    n.change('completed');
    await settle();
    assert.deepEqual(calls, []);
    assert.equal(p.reportMessage, 'progress_not_saved');
    assert.deepEqual(local.ticks(), before);
    assert.equal(local.cold().pending.pending.some(edit => edit.field === 'played'), false);
  } finally {
    router.back = back;
    service.recordOfflineStop = stop;
    await local.leave(p);
  }
});
(async () => {
  for (const [name, run] of tests) {
    h.reset();
    await run();
    console.log('PASS', name);
  }
  console.log(tests.length + ' natural playback return tests passed. SDK, session and router fixtures only.');
})().catch(error => { console.error(error); process.exitCode = 1; });
