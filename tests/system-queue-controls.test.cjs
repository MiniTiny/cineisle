// Actual registered session callbacks and real page/controller orchestration; platform/network are fixtures.
// Independent contract: fixed original Android8-command native matrix in the local system-transport audit.
const assert = require('node:assert/strict');
const h = require('./player-regression.test.cjs');
const { AppLock } = h.load('service/AppLock.ets');
const tests = [], test = (name, run) => tests.push([name, run]);
async function page(options, run) {
  const deviceInfo = h.platform.get('@ohos.deviceInfo'), oldApi = deviceInfo.sdkApiVersion;
  deviceInfo.sdkApiVersion = options.api ?? 26;
  h.reset(); h.setRoute(h.route(h.episode(options.direction === 'previous' ? 'e2' : 'e1', 1, options.direction === 'previous' ? 2 : 1)));
  h.AppService.client.report = async () => {};
  const oldNext = h.AppService.nextPlayback, oldPrevious = h.AppService.previousPlayback;
  let calls = 0;
  const lookup = async () => { calls++; return options.lookup ? options.lookup() : h.route(h.episode(options.direction === 'previous' ? 'e1' : 'e2', 1, options.direction === 'previous' ? 1 : 2)); };
  h.AppService.nextPlayback = lookup; h.AppService.previousPlayback = lookup;
  const p = new h.Player(); p.aboutToAppear(); await h.settle(); await p.system.initialize();
  const system = p.system; p.surfaceId = 'surface'; await p.controller.open(p.route, p.surfaceId); await h.settle();
  const session = h.systemPlatform.sessions[0];
  try {
    if (options.background !== false) await system.setBackground(true);
    if (options.paused) { await system.pause(); await h.settle(); }
    p.controlsLocked = options.locked !== false;
    const emit = async (event = options.direction === 'previous' ? 'playPrevious' : 'playNext') => { await session.emit(event); await h.settle(); };
    await run({ p, system, session, emit, first: h.nativePlayers[0], calls: () => calls });
  } finally {
    h.AppService.nextPlayback = oldNext; h.AppService.previousPlayback = oldPrevious;
    if (p.alive) p.aboutToDisappear();
    await system.dispose(); await h.settle(); assert.equal(h.systemPlatform.taskActive, false);
    deviceInfo.sdkApiVersion = oldApi;
  }
}
for (const locked of [false, true]) for (const paused of [false, true]) for (const direction of ['next', 'previous']) {
  test(`OS ${direction} retains ${paused ? 'paused' : 'playing'} intent with controls ${locked ? 'locked' : 'unlocked'}`, () => page({ locked, paused, direction }, async r => {
    await r.emit(); assert.equal(r.calls(), 1); assert.equal(r.p.route.item.Id, direction === 'previous' ? 'e1' : 'e2');
    assert.equal(r.p.controlsLocked, locked); assert.equal(h.nativePlayers.length, 2);
    const player = h.nativePlayers[1]; assert.equal(player.calls.filter(c => c[0] === 'play').length, paused ? 0 : 1);
    assert.equal(player.state, paused ? 'prepared' : 'playing');
    assert.equal(r.session.states.at(-1).state, paused ? 3 : 2);
    assert.equal(h.systemPlatform.taskActive, !paused);
  }));
}
function revoke(r, reason) {
  if (reason === 'page lock') r.p.locked = true;
  if (reason === 'PIN') AppLock.locked = true;
  if (reason === 'account') h.AppService.client = { report: async () => {} };
}
const commands = [['seek', 5000], ['fastForward', 2000], ['rewind', 1000], ['setSpeed', 1.5], ['play']];
async function control(r, pip) {
  if (pip) {
    const window = h.systemPlatform.windows.at(-1);
    for (const action of ['fastForward', 'fastBackward', 'playbackStateChanged']) {
      await window.emit('controlPanelActionEvent', action, 1);
      await h.settle();
    }
  } else {
    for (const [name, value] of commands) {
      await r.session.emit(name, value);
      await h.settle();
    }
  }
}
for (const reason of ['account', 'PIN', 'page lock']) {
  for (const pip of [false, true]) {
    test((pip ? 'PiP' : 'session') + ' rejects play and position changes after ' + reason, () =>
      page({ paused: true }, async r => {
        if (pip) await r.system.startPiP();
        const n = r.first, start = n.calls.length, tasks = h.systemPlatform.calls.length;
        revoke(r, reason);
        await control(r, pip);
        await r.session.emit('setSpeed', -1);
        await h.settle();
        assert.equal(n.state, 'paused');
        assert.deepEqual(n.calls.slice(start), []);
        assert.equal(r.p.controller.snapshot().speed, 1);
        assert.equal(r.p.controller.snapshot().position, 0);
        assert.equal(r.p.message, '');
        assert.deepEqual(h.systemPlatform.calls.slice(tasks), []);
        assert.equal(h.systemPlatform.taskActive, false);
      }));
  }
  test('late audio grant cannot unpause or retain a task after ' + reason, () =>
    page({ paused: true }, async r => {
      const gate = h.deferred(), sdk = h.systemPlatform, start = sdk.calls.length;
      sdk.taskWait = gate.promise;
      try {
        await r.emit('play');
        assert.deepEqual(sdk.calls.slice(start).map(c => c[0]), ['taskStart']);
        revoke(r, reason);
      } finally { gate.resolve(); await h.settle(); }
      assert.equal(r.first.state, 'paused');
      assert.equal(sdk.taskActive, false);
      assert.deepEqual(sdk.calls.slice(start).map(c => c[0]), ['taskStart', 'taskStop']);
      assert.equal(r.system.canAutoAdvance, false);
    }));
  test('late hidden navigation grant leaves controller untouched after ' + reason, () =>
    page({ paused: true }, async r => {
      r.p.ui.autoPiP = false;
      r.p.visible = false;
      await r.system.background();
      await h.settle();
      const gate = h.deferred(), sdk = h.systemPlatform, start = sdk.calls.length;
      const controller = r.p.controller, hide = controller.hide.bind(controller);
      let changes = 0;
      controller.hide = (...args) => { changes++; return hide(...args); };
      sdk.taskWait = gate.promise;
      try {
        await r.emit();
        assert.deepEqual(sdk.calls.slice(start).map(c => c[0]), ['taskStart']);
        revoke(r, reason);
      } finally { gate.resolve(); await h.settle(); }
      assert.equal(changes, 0);
      assert.equal(r.calls(), 0);
      assert.equal(r.first.state, 'paused');
      assert.equal(sdk.taskActive, false);
      assert.deepEqual(sdk.calls.slice(start).map(c => c[0]), ['taskStart', 'taskStop']);
    }));
  test('in-flight native play is paused if its owner loses access, ' + reason, () =>
    page({ paused: true }, async r => {
      const gate = h.deferred(), start = r.first.calls.length;
      r.first.playWait = gate.promise;
      try {
        await r.emit('play');
        assert.equal(r.first.calls.at(-1)[0], 'play');
        revoke(r, reason);
      } finally { gate.resolve(); await h.settle(); }
      assert.deepEqual(r.first.calls.slice(start).map(c => c[0]), ['play', 'pause']);
      assert.equal(r.first.state, 'paused');
      assert.equal(h.systemPlatform.taskActive, false);
    }));
}
for (const hidden of [false, true]) {
  test('system commands work while touch controls are locked, hidden=' + hidden, () =>
    page({ paused: true, locked: true }, async r => {
      if (hidden) r.p.onPageHide();
      await control(r, false);
      assert.equal(r.p.controller.snapshot().position, 6000);
      assert.equal(r.p.controller.snapshot().speed, 1.5);
      assert.equal(r.first.state, 'playing');
      assert.equal(h.systemPlatform.taskActive, true);
      assert.equal(r.p.controlsLocked, true);
    }));
}
test('app lock leaves stop and pause available for safety and cleanup', () =>
  page({}, async r => {
    AppLock.locked = true;
    await r.emit('pause');
    assert.equal(r.first.state, 'paused');
    assert.equal(h.systemPlatform.taskActive, false);
    await r.emit('stop');
    assert.equal(r.first.state, 'released');
    assert.equal(r.session.destroyed, 1);
  }));
test('a superseded play grant cannot release a later permitted playback task', () =>
  page({ paused: true }, async r => {
    const gate = h.deferred();
    h.systemPlatform.taskWait = gate.promise;
    try {
      await r.emit('play');
      await r.emit('pause');
      await r.emit('play');
    } finally { gate.resolve(); await h.settle(); }
    assert.equal(r.first.state, 'playing');
    assert.equal(h.systemPlatform.taskActive, true);
    assert.equal(r.first.calls.filter(call => call[0] === 'play').length, 2);
  }));
for (const pip of [false, true]) {
  test('saved seek intervals follow the signed-in account with gestures disabled, PiP=' + pip, async () => {
    const storage = require('./feature-regression.test.cjs');
    const { AppService } = storage.load('service/AppService.ets');
    const { Settings } = storage.load('pages/Settings.ets');
    const { ExperienceStore } = storage.load('service/ExperienceStore.ets');
    const prior = h.AppService.experience;
    storage.reset();
    try {
      const form = new Settings();
      form.ownerClient = storage.activate('saved');
      form.seekBack = '9';
      form.seekForward = '23';
      form.savePlayer('gestures', false);
      form.savePlayer();
      for (const user of ['saved', 'other', 'saved']) {
        storage.activate(user);
        h.AppService.experience = new ExperienceStore(AppService.local);
        await page({ paused: true, locked: false }, async r => {
          assert.equal(r.p.ui.gestures, user !== 'saved');
          if (pip) await r.system.startPiP();
          const window = h.systemPlatform.windows.at(-1);
          const positions = [];
          for (const event of ['rewind', 'fastForward']) {
            r.p.controller.seek(30000);
            if (pip) await window.emit('controlPanelActionEvent', event === 'rewind' ? 'fastBackward' : event, 1);
            else await r.emit(event);
            await h.settle();
            positions.push(r.p.controller.snapshot().position);
            assert.equal(r.session.states.at(-1).position.elapsedTime, positions.at(-1));
          }
          assert.deepEqual(positions, user === 'saved' ? [21000, 53000] : [25000, 45000]);
          for (const [event, amount, expected] of [['rewind', 0, 30000], ['fastForward', 1700, 31700], ['rewind', 4000, 26000]]) {
            r.p.controller.seek(30000);
            await r.session.emit(event, amount);
            await h.settle();
            assert.equal(r.p.controller.snapshot().position, expected);
          }
          assert.equal(r.first.state, 'paused');
        });
      }
    } finally {
      h.AppService.experience = prior;
      storage.reset();
    }
  });
}
for (const [back, forward, expected] of [[1000, 300000, [29000, 60000]], [300000, 1000, [0, 31000]], [0, 23000, [25000, 45000]]]) {
  test('system seek interval bounds and invalid preferences ' + back + '/' + forward, async () => {
    const prior = h.AppService.experience;
    const { PlayerOptions } = h.load('utils/PlayerOptions.ts');
    const playerUi = { ...new PlayerOptions(), back, forward };
    h.AppService.experience = { snapshot: () => ({ playerUi }) };
    try {
      await page({}, async r => {
        const positions = [];
        for (const event of ['rewind', 'fastForward']) {
          r.p.controller.seek(30000);
          await r.emit(event);
          positions.push(r.p.controller.snapshot().position);
        }
        assert.deepEqual(positions, expected);
        assert.equal(r.first.state, 'playing');
      });
    } finally { h.AppService.experience = prior; }
  });
}
test('touch next and previous remain blocked while controls are locked', () => page({}, async r => {
  await r.system.next(); await r.system.previous(); await r.p.next(); await r.p.next(false, true); await h.settle();
  assert.equal(r.calls(), 0); assert.equal(h.nativePlayers.length, 1);
}));
for (const ready of [false, true]) test(`explicit OS navigation does not require automatic continuation preference readiness ${ready}`, () => page({ paused: true }, async r => {
  r.p.autoNextReady = ready; r.p.autoNext = false; await r.emit(); assert.equal(r.calls(), 1); assert.equal(r.p.route.item.Id, 'e2');
  assert.equal(h.nativePlayers[1].calls.some(c => c[0] === 'play'), false);
}));
for (const guard of ['app-lock', 'privacy', 'client', 'busy']) test(`${guard} still rejects OS queue commands before lookup`, () => page({}, async r => {
  if (guard === 'app-lock') r.p.locked = true;
  if (guard === 'privacy') AppLock.fault = true;
  if (guard === 'client') h.AppService.client = { session: { userId: 'other' }, report: async () => {} };
  if (guard === 'busy') r.p.busy = true;
  await r.emit(); assert.equal(r.calls(), 0); assert.equal(h.nativePlayers.length, 1);
}));
for (const guard of ['app-lock', 'privacy', 'client', 'page', 'route', 'system-owner']) test(`${guard} invalidates an OS route lookup before publication`, async () => {
  const gate = h.deferred();
  await page({ paused: true, lookup: () => gate.promise }, async r => {
    await r.emit(); assert.equal(r.calls(), 1);
    if (guard === 'app-lock') r.p.locked = true;
    if (guard === 'privacy') AppLock.fault = true;
    if (guard === 'client') h.AppService.client = { session: { userId: 'other' }, report: async () => {} };
    if (guard === 'page') r.p.aboutToDisappear();
    if (guard === 'route') r.p.loadRevision++;
    if (guard === 'system-owner') r.p.system = undefined;
    gate.resolve(h.route(h.episode('e2', 1, 2))); await h.settle(); assert.equal(h.nativePlayers.length, 1); assert.equal(r.p.route.item.Id, 'e1');
  });
});
test('locking touch controls during an OS lookup does not revoke the system command', async () => {
  const gate = h.deferred();
  await page({ paused: true, locked: false, lookup: () => gate.promise }, async r => {
    await r.emit(); r.p.controlsLocked = true; gate.resolve(h.route(h.episode('e2', 1, 2))); await h.settle();
    assert.equal(r.p.route.item.Id, 'e2'); assert.equal(r.p.controlsLocked, true); assert.equal(h.nativePlayers[1].calls.some(c => c[0] === 'play'), false);
  });
});
for (const initiallyPaused of [false, true]) test(`a newer explicit pause invalidates the OS lookup even if already paused ${initiallyPaused}`, async () => {
  const gate = h.deferred();
  await page({ paused: initiallyPaused, lookup: () => gate.promise }, async r => {
    await r.emit(); assert.equal(r.calls(), 1); await r.system.pause(); gate.resolve(h.route(h.episode('e2', 1, 2))); await h.settle();
    assert.equal(r.p.route.item.Id, 'e1'); assert.equal(h.nativePlayers.length, 1); assert.equal(h.systemPlatform.taskActive, false);
  });
});
test('a newer approved play owns its task and rejects an older paused queue lookup', async () => {
  const gate = h.deferred();
  await page({ paused: true, lookup: () => gate.promise }, async r => {
    await r.emit(); await r.system.play(); assert.equal(h.systemPlatform.taskActive, true);
    gate.resolve(h.route(h.episode('e2', 1, 2))); await h.settle();
    assert.equal(r.p.route.item.Id, 'e1'); assert.equal(h.nativePlayers.length, 1); assert.equal(r.first.state, 'playing'); assert.equal(h.systemPlatform.taskActive, true);
  });
});
test('a stopped system cannot publish a delayed OS queue response', async () => {
  const gate = h.deferred();
  await page({ lookup: () => gate.promise }, async r => {
    await r.emit(); await r.system.stop(); gate.resolve(h.route(h.episode('e2', 1, 2))); await h.settle();
    assert.equal(h.nativePlayers.length, 1); assert.equal(r.first.state, 'released'); assert.equal(h.systemPlatform.taskActive, false);
  });
});
test('duplicate OS queue commands do not supersede an already running lookup', async () => {
  const gate = h.deferred();
  await page({ paused: true, lookup: () => gate.promise }, async r => {
    await r.emit(); await r.emit(); assert.equal(r.calls(), 1); gate.resolve(h.route(h.episode('e2', 1, 2))); await h.settle();
    assert.equal(r.p.route.item.Id, 'e2'); assert.equal(h.nativePlayers.length, 2); assert.equal(h.nativePlayers[1].calls.some(c => c[0] === 'play'), false);
  });
});
for (const direction of ['next', 'previous']) for (const result of ['route', 'boundary', 'failure']) {
  test('a newer seek supersedes ' + direction + ' lookup ' + result, async () => {
    const gate = h.deferred();
    await page({ paused: true, direction, lookup: async () => {
      await gate.promise;
      if (result === 'failure') throw Error('late queue error');
      if (result === 'route') return h.route(h.episode('replacement', 1, 3));
    } }, async r => {
      const route = r.p.route;
      await r.emit();
      assert.equal(r.calls(), 1);
      await r.session.emit('seek', 9000);
      gate.resolve();
      await h.settle();
      assert.equal(r.p.controller.snapshot().position, 9000);
      assert.equal(r.p.route, route);
      assert.equal(h.nativePlayers.length, 1);
      assert.equal(r.first.state, 'paused');
      assert.equal(r.p.message, '');
      assert.equal(r.p.busy, false);
    });
  });
}
for (const pip of [false, true]) for (const forward of [false, true]) {
  test('a newer relative seek supersedes next, PiP=' + pip + ', forward=' + forward, async () => {
    const gate = h.deferred();
    await page({ locked: false, lookup: () => gate.promise }, async r => {
      if (pip) await r.system.startPiP();
      r.p.controller.seek(21000);
      await r.emit();
      assert.equal(r.calls(), 1);
      if (pip) {
        await h.systemPlatform.windows.at(-1).emit('controlPanelActionEvent', forward ? 'fastForward' : 'fastBackward', 1);
      } else {
        await r.session.emit(forward ? 'fastForward' : 'rewind', 9000);
      }
      gate.resolve(h.route(h.episode('e2', 1, 2)));
      await h.settle();
      const expected = pip ? (forward ? 36000 : 16000) : (forward ? 30000 : 12000);
      assert.equal(r.p.controller.snapshot().position, expected);
      assert.equal(r.p.route.item.Id, 'e1');
      assert.equal(r.first.state, 'playing');
      assert.equal(r.p.busy, false);
      assert.equal(h.systemPlatform.taskActive, true);
    });
  });
}
for (const resume of [false, true]) {
  test('hidden navigation after a seek retains only the current task, resume=' + resume, async () => {
    const gate = h.deferred();
    await page({ paused: true, lookup: () => gate.promise }, async r => {
      r.p.ui.autoPiP = false;
      r.p.visible = false;
      await r.system.background();
      await r.emit();
      assert.equal(r.calls(), 1);
      assert.equal(h.systemPlatform.taskActive, true);
      await r.session.emit('seek', 9000);
      if (resume) await r.system.play();
      gate.resolve(h.route(h.episode('e2', 1, 2)));
      await h.settle();
      assert.equal(r.p.route.item.Id, 'e1');
      assert.equal(r.p.controller.snapshot().position, 9000);
      assert.equal(r.first.state, resume ? 'playing' : 'paused');
      assert.equal(h.systemPlatform.taskActive, resume);
    });
  });
}
for (const reason of ['tick', 'invalid', 'rejected']) {
  test(reason + ' does not supersede an explicit episode lookup', async () => {
    const gate = h.deferred();
    await page({ lookup: () => gate.promise }, async r => {
      await r.emit();
      assert.equal(r.calls(), 1);
      if (reason === 'tick') {
        r.first.currentTime = 12500;
        await r.first.emit('timeUpdate', 12500);
        assert.equal(r.p.controller.snapshot().position, 12500);
      } else {
        if (reason === 'rejected') r.first.seek = () => { throw Error('seek rejected'); };
        await r.session.emit('seek', reason === 'invalid' ? NaN : 9000);
      }
      gate.resolve(h.route(h.episode('e2', 1, 2)));
      await h.settle();
      assert.equal(r.p.route.item.Id, 'e2');
      assert.equal(h.nativePlayers.length, 2);
      assert.equal(r.p.busy, false);
    });
  });
}
test('a forged navigation request is not an owned OS request', () => page({ locked: false }, async r => {
  await r.p.next(false, false, { paused: false, revision: 0 }); await h.settle(); assert.equal(r.calls(), 0);
}));
for (const error of [false, true]) test(`paused OS navigation keeps intent on ${error ? 'lookup failure' : 'queue boundary'}`, () => page({ paused: true, lookup: async () => { if (error) throw Error('fixture lookup failure'); } }, async r => {
  await r.emit(); assert.equal(r.calls(), 1); assert.equal(r.p.route.item.Id, 'e1'); assert.equal(h.nativePlayers.length, 1);
  assert.equal(r.first.state, 'paused'); assert.equal(h.systemPlatform.taskActive, false); assert.equal(r.p.message, error ? 'next_episode_failed' : 'queue_finished');
}));
async function conceal(r, pip = false) {
  r.p.ui.autoPiP = false;
  if (pip) await r.system.startPiP();
  r.p.visible = false;
  await r.system.background(); await h.settle();
  assert.equal(r.system.canContinue, false);
}

for (const direction of ['next', 'previous']) for (const pip of [false, true]) {
  test(`session loss cancels paused ${direction} and releases its temporary task before lookup returns, PiP=${pip}`, async () => {
    const gate = h.deferred(), sdk = h.systemPlatform;
    await page({ paused: true, direction, background: !pip, lookup: () => gate.promise }, async r => {
      await conceal(r, pip);
      const id = r.p.route.item.Id;
      await r.emit();
      assert.equal(r.calls(), 1);
      assert.equal(sdk.taskActive, true);
      r.session.lost(); await h.settle();
      assert.equal(sdk.sessions[1].active, true);
      assert.equal(sdk.taskActive, false);
      assert.equal(r.system.canContinue, false);
      gate.resolve(h.route(h.episode('late', 1, 3))); await h.settle();
      assert.equal(r.p.route.item.Id, id);
      assert.equal(h.nativePlayers.length, 1);
      assert.equal(r.first.state, 'paused');
      assert.equal(sdk.taskActive, false);
    });
  });
}
for (const action of ['play', 'playNext', 'playPrevious']) {
  test('pending ' + action + ' grant is returned even during a blocked session replacement', () =>
    page({ paused: true }, async r => {
      await conceal(r);
      const sdk = h.systemPlatform, grant = h.deferred(), creating = h.deferred();
      const start = sdk.calls.length;
      sdk.taskWait = grant.promise; sdk.sessionWait = creating.promise;
      try {
        await r.emit(action);
        assert.equal(sdk.calls[start][0], 'taskStart');
        r.session.lost(); await h.settle();
        grant.resolve(); await h.settle();
        assert.equal(sdk.taskActive, false);
        assert.equal(sdk.calls.slice(start).filter(c => c[0] === 'taskStop').length, 1);
        assert.equal(r.calls(), 0);
        assert.equal(r.first.state, 'paused');
      } finally { grant.resolve(); creating.resolve(); await h.settle(); }
      assert.equal(sdk.sessions[1].active, true);
      assert.equal(sdk.taskActive, false);
    }));
}
for (const replay of [false, true]) {
  test('late audio grant cannot revive an old play or cancel the replacement play, replay=' + replay, () =>
    page({ paused: true }, async r => {
      await conceal(r);
      const sdk = h.systemPlatform, grant = h.deferred();
      sdk.taskWait = grant.promise;
      try {
        await r.emit('play');
        r.session.lost(); await h.settle();
        if (replay) { await sdk.sessions[1].emit('play'); await h.settle(); }
      } finally { grant.resolve(); await h.settle(); }
      assert.equal(r.first.calls.filter(c => c[0] === 'play').length, replay ? 2 : 1);
      assert.equal(r.first.state, replay ? 'playing' : 'paused');
      assert.equal(sdk.taskActive, replay);
    }));
}
test('new session play keeps its task after a cancelled lookup completes', async () => {
  const gate = h.deferred(), sdk = h.systemPlatform;
  await page({ paused: true, lookup: () => gate.promise }, async r => {
    await conceal(r); await r.emit(); assert.equal(r.calls(), 1);
    r.session.lost(); await h.settle();
    await sdk.sessions[1].emit('play'); await h.settle();
    gate.resolve(h.route(h.episode('late', 1, 2))); await h.settle();
    assert.equal(r.p.route.item.Id, 'e1');
    assert.equal(r.first.state, 'playing'); assert.equal(r.system.canContinue, true);
  });
});
test('loss during playing navigation retains uninterrupted background audio on the original episode', async () => {
  const gate = h.deferred(), sdk = h.systemPlatform;
  await page({ lookup: () => gate.promise }, async r => {
    r.p.visible = false; await r.system.background(); await h.settle();
    const start = sdk.calls.length;
    await r.emit(); assert.equal(r.calls(), 1);
    r.session.lost(); await h.settle();
    gate.resolve(h.route(h.episode('late', 1, 2))); await h.settle();
    assert.equal(r.p.route.item.Id, 'e1');
    assert.equal(r.first.state, 'playing'); assert.equal(r.system.canContinue, true);
    assert.equal(sdk.calls.slice(start).some(c => c[0] === 'taskStop'), false);
  });
});
test('a native pause failure still stops hidden playback across a session replacement', () =>
  page({}, async r => {
    r.p.visible = false; await r.system.background(); await h.settle();
    const gate = h.deferred();
    r.first.pause = async () => { await gate.promise; throw Error('pause rejected'); };
    await r.emit('pause');
    r.session.lost(); await h.settle();
    gate.resolve(); await h.settle();
    assert.equal(r.system.isClosed, true);
    assert.equal(h.systemPlatform.taskActive, false);
    assert.equal(r.first.state, 'released');
  }));
test('a late native play failure releases its audio task even if the system controls were replaced', () =>
  page({ paused: true }, async r => {
    await conceal(r);
    const gate = h.deferred();
    let started = false;
    r.first.play = async () => { started = true; await gate.promise; throw Error('play rejected'); };
    await r.emit('play');
    assert.equal(started, true);
    r.session.lost(); await h.settle();
    gate.resolve(); await h.settle();
    assert.equal(r.first.state, 'paused');
    assert.equal(h.systemPlatform.taskActive, false);
  }));
test('access revoked before native play completes is respected after session replacement', () =>
  page({ paused: true }, async r => {
    const gate = h.deferred();
    r.first.playWait = gate.promise;
    await r.emit('play');
    assert.equal(r.first.calls.at(-1)[0], 'play');
    r.session.lost(); await h.settle();
    r.p.locked = true;
    gate.resolve(); await h.settle();
    assert.equal(r.first.state, 'paused');
    assert.equal(h.systemPlatform.taskActive, false);
  }));


test('a failed stop during recovery reports the error without authorizing hidden playback', async () => {
  const gate = h.deferred(), sdk = h.systemPlatform;
  await page({ paused: true, lookup: () => gate.promise }, async r => {
    await conceal(r); await r.emit();
    sdk.failStopTask = true;
    try {
      r.session.lost(); await h.settle();
      assert.equal(sdk.sessions[1].active, true);
      assert.equal(sdk.taskActive, true);
      assert.equal(r.p.message, 'background_stop_failed');
      assert.equal(r.system.canContinue, false);
    } finally { sdk.failStopTask = false; gate.resolve(); await h.settle(); }
    await r.system.pause(); await h.settle();
    assert.equal(sdk.taskActive, false);
  });
});

test('hidden paused navigation with background preference loads paused and releases the temporary task', () => page({ paused: true }, async r => {
  r.p.ui.autoPiP = false; r.p.visible = false; await r.system.background(); await h.settle();
  await r.emit(); assert.equal(r.p.route.item.Id, 'e2'); assert.equal(h.nativePlayers[1].calls.some(c => c[0] === 'play'), false); assert.equal(h.systemPlatform.taskActive, false);
}));
for (const denied of [false, true]) test(`hidden OS commands respect ${denied ? 'denied background grant' : 'disabled background preference'}`, () => page({ paused: true, background: denied }, async r => {
  r.p.ui.autoPiP = false; r.p.visible = false; await r.system.background(); await h.settle();
  if (denied) h.systemPlatform.failTask = true;
  await r.emit(); assert.equal(r.calls(), 0); assert.equal(h.nativePlayers.length, 1); assert.equal(h.systemPlatform.taskActive, false);
}));
for (const api of [12, 16, 17, 26]) test(`prepared first-frame strategy uses its actual SDK API17 gate on API${api}`, () => page({ paused: true, api }, async r => {
  await r.emit(); const player = h.nativePlayers[1];
  assert.deepEqual(player.calls.filter(c => c[0] === 'strategy'), api >= 17 ? [['strategy', { showFirstFrameOnPrepare: true, mutedMediaType: 0 }]] : []);
  assert.deepEqual(player.calls.filter(c => c[0] === 'muted'), api >= 17 ? [['muted', 0, false]] : []);
  assert.equal(player.calls.some(c => c[0] === 'play'), false); assert.equal(r.session.states.at(-1).state, 3);
}));
for (const guard of ['app-lock', 'privacy', 'client']) test(`${guard} denies paused preparation frames after asynchronous engine creation`, async () => {
  const gate = h.deferred(), player = new h.NativePlayer();
  await page({ paused: true }, async r => {
    h.nativeQueue.push(gate.promise); await r.emit();
    if (guard === 'app-lock') r.p.locked = true;
    if (guard === 'privacy') AppLock.fault = true;
    if (guard === 'client') h.AppService.client = { session: { userId: 'other' }, report: async () => {} };
    gate.resolve(player); await h.settle(); assert.equal(player.calls.some(c => c[0] === 'strategy'), false); assert.equal(player.calls.some(c => c[0] === 'play'), false);
    assert.equal(player.calls.some(c => c[0] === 'seek'), false);
  });
});
test('release while the SDK strategy is pending does not prepare a stale player', async () => {
  const gate = h.deferred(), player = new h.NativePlayer(); player.strategyWait = gate.promise;
  await page({ paused: true }, async r => {
    h.nativeQueue.push(Promise.resolve(player)); await r.emit(); assert.equal(player.calls.some(c => c[0] === 'strategy'), true);
    r.p.aboutToDisappear(); await h.settle(); gate.resolve(); await h.settle();
    assert.equal(player.calls.some(c => c[0] === 'prepare'), false); assert.equal(player.calls.some(c => c[0] === 'play'), false); assert.equal(player.state, 'released');
  });
});
test('a paused prepared frame is published only after audio restoration finishes', async () => {
  const gate = h.deferred(), player = new h.NativePlayer(); player.muteWait = gate.promise;
  await page({ paused: true }, async r => {
    h.nativeQueue.push(Promise.resolve(player)); await r.emit(); assert.equal(r.p.frameReady, false);
    const playing = r.system.play(); await h.settle(); assert.equal(player.calls.some(c => c[0] === 'play'), false);
    gate.resolve(); await playing; await h.settle();
    assert.equal(player.state, 'playing'); assert.equal(r.p.frameReady, true);
    assert.ok(player.calls.findIndex(c => c[0] === 'muted') < player.calls.findIndex(c => c[0] === 'play'));
  });
});
test('a prepared first frame does not confirm placeholder zero progress or perform an initial zero seek', () => page({ paused: true }, async r => {
  await r.emit(); const player = h.nativePlayers[1];
  assert.equal(r.p.frameReady, true); assert.equal(r.p.controller.snapshot().checkpoint, undefined);
  assert.equal(player.calls.some(c => c[0] === 'seek'), false); assert.equal(player.calls.some(c => c[0] === 'play'), false);
}));
test('a newer pause cancels explicit play waiting for audio restoration', async () => {
  const gate = h.deferred(), player = new h.NativePlayer(); player.muteWait = gate.promise;
  await page({ paused: true }, async r => {
    h.nativeQueue.push(Promise.resolve(player)); await r.emit(); const playing = r.system.play(); await h.settle();
    await r.system.pause(); gate.resolve(); await playing; await h.settle();
    assert.equal(player.calls.some(c => c[0] === 'play'), false); assert.equal(r.session.states.at(-1).state, 3); assert.equal(h.systemPlatform.taskActive, false);
  });
});
test('privacy revoked during audio restoration cannot expose a prepared frame or resume', async () => {
  const gate = h.deferred(), player = new h.NativePlayer(); player.muteWait = gate.promise;
  await page({ paused: true }, async r => {
    h.nativeQueue.push(Promise.resolve(player)); await r.emit(); const playing = r.system.play(); await h.settle();
    AppLock.fault = true; gate.resolve(); await playing; await h.settle();
    assert.equal(r.p.frameReady, false); assert.equal(player.calls.some(c => c[0] === 'play'), false);
  });
});
test('disposal during audio restoration rejects a late frame and queued play', async () => {
  const gate = h.deferred(), player = new h.NativePlayer(); player.muteWait = gate.promise;
  await page({ paused: true }, async r => {
    h.nativeQueue.push(Promise.resolve(player)); await r.emit(); const playing = r.system.play(); await h.settle();
    r.p.aboutToDisappear(); await h.settle(); gate.resolve(); await playing; await h.settle();
    assert.equal(player.state, 'released'); assert.equal(r.p.frameReady, false); assert.equal(player.calls.some(c => c[0] === 'play'), false);
  });
});
test('failed audio restoration fails the new player without publishing a frame or playing', async () => {
  const player = new h.NativePlayer(); player.failMute = true;
  await page({ paused: true }, async r => {
    h.nativeQueue.push(Promise.resolve(player)); await r.emit(); await h.settle();
    assert.equal(r.p.state, 'error'); assert.equal(player.state, 'released'); assert.equal(r.p.frameReady, false);
    assert.equal(player.calls.some(c => c[0] === 'play'), false); assert.equal(h.systemPlatform.taskActive, false);
  });
});
test('a detached preparation cannot clear the replacement player preparation or publish its frame', async () => {
  const oldGate = h.deferred(), newGate = h.deferred(), oldPlayer = new h.NativePlayer(), newPlayer = new h.NativePlayer();
  oldPlayer.muteWait = oldGate.promise; newPlayer.muteWait = newGate.promise;
  await page({ paused: true }, async r => {
    h.nativeQueue.push(Promise.resolve(oldPlayer)); await r.emit();
    h.nativeQueue.push(Promise.resolve(newPlayer)); await r.p.controller.open(h.route(h.episode('e3', 1, 3)), 'surface', 0, true); await h.settle();
    oldGate.resolve(); await h.settle(); assert.equal(r.p.frameReady, false); assert.equal(oldPlayer.state, 'released');
    const playing = r.p.controller.play(); await h.settle(); assert.equal(newPlayer.calls.some(c => c[0] === 'play'), false);
    newGate.resolve(); assert.equal(await playing, true); await h.settle(); assert.equal(newPlayer.state, 'playing');
    assert.equal(oldPlayer.calls.some(c => c[0] === 'play'), false);
  });
});
for (const action of ['play', 'pause', 'lock', 'replace', 'fail']) {
  test('opening explicit play during track discovery respects ' + action, () => page({ paused: true }, async r => {
    const gate = h.deferred(), native = new h.NativePlayer();
    native.getTrackDescription = async () => {
      await gate.promise;
      if (action === 'fail') throw Error('unavailable');
      return native.tracks;
    };
    h.nativeQueue.push(native); await r.emit();
    assert.equal(native.state, 'prepared');
    const command = r.system.play(); await h.settle();
    const early = native.calls.filter(c => c[0] === 'play').length;
    if (action === 'pause') await r.system.pause();
    if (action === 'lock') AppLock.fault = true;
    if (action === 'replace') await r.p.controller.open(h.route(h.episode('e3', 1, 3)), 'other', 0, true);
    try {
      gate.resolve(); await command; await h.settle();
      assert.equal(early, 0);
      assert.equal(native.calls.filter(c => c[0] === 'play').length, action === 'play' ? 1 : 0);
      if (action === 'fail') assert.equal(r.p.state, 'error');
      if (action === 'replace') assert.equal(h.nativePlayers.at(-1).state, 'prepared');
    } finally { AppLock.fault = false; }
  }));
}
test('opening repeated play during actual native startup only starts the engine once', async () => {
  const gate = h.deferred(), native = new h.NativePlayer(); native.playWait = gate.promise;
  await page({}, async r => {
    h.nativeQueue.push(native); await r.emit();
    const command = r.system.play(); await h.settle();
    gate.resolve(); await command; await h.settle();
    assert.equal(native.calls.filter(c => c[0] === 'play').length, 1);
    assert.equal(native.state, 'playing');
  });
});


(async () => {
  for (const [name, run] of tests) { await run(); console.log('PASS ' + name); }
  console.log(`${tests.length} system queue controls regressions passed. Explicit platform/network fixtures do not prove native playback or real Jellyfin.`);
})().catch(error => { console.error(error); process.exitCode = 1; });
