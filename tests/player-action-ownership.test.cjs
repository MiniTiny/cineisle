// SDK gesture callbacks plus the actual page, queue and playback controller with fixture transports.
const assert = require('node:assert/strict');
const h = require('./player-regression.test.cjs');
const { render } = require('./brand-forms.test.cjs');
const { JellyfinClient } = h.load('service/JellyfinClient.ets');
const tests = [], test = (name, run) => tests.push([name, run]);

async function playback(run) {
  const a = h.AppService.client, b = new JellyfinClient({ ...a.session, userId: 'fixture-b' }, '10.10.0');
  const route = h.route(), reads = [], gates = [];
  h.setRoute(route);
  for (const client of [a, b]) {
    client.report = async () => {};
    client.playbackInfo = async () => {
      reads.push(client === a ? 'a' : 'b');
      const wait = h.deferred();
      gates.push(wait);
      if (await wait.promise) throw Error('network_failed');
      return { MediaSources: route.sources };
    };
  }
  const p = new h.Player();
  p.aboutToAppear();
  await h.settle();
  const system = p.system;
  try {
    await system.initialize();
    p.surfaceId = 'video';
    await p.controller.open(route, p.surfaceId);
    await h.settle();
    const switchAccount = async () => {
      await system.dispose();
      await p.window.dispose();
      h.AppService.client = b;
    };
    const begin = async () => {
      const index = gates.length;
      const done = p.source(1);
      await h.settle();
      assert.equal(gates.length, index + 1);
      assert.equal(p.busy, true);
      return async (fail = false) => { gates[index].resolve(fail); await done; await h.settle(); };
    };
    await run({ p, begin, reads, switchAccount, system });
  } finally {
    for (const gate of gates) gate.resolve();
    p.aboutToDisappear();
    await system.dispose();
    await h.settle();
  }
}
function checkSource(p, changed, message = '') {
  assert.equal(p.route.mediaSourceId, changed ? 'source-b' : 'source-a');
  assert.equal(h.nativePlayers.length, changed ? 2 : 1);
  assert.equal(p.message, message);
  assert.equal(p.busy, false);
}
test('an old page cannot query the next account', () => playback(async ({ p, reads, switchAccount }) => {
  await switchAccount();
  await p.source(1);
  assert.deepEqual(reads, []);
  checkSource(p, false);
}));
test('disposing playback alone retires source actions', () => playback(async ({ p, system, reads }) => {
  await system.dispose();
  await p.source(1);
  assert.deepEqual(reads, []);
  checkSource(p, false);
}));
for (const fail of [false, true]) {
  test('current source result, failed=' + fail, () => playback(async ({ p, begin, reads }) => {
    const finish = await begin();
    await finish(fail);
    assert.deepEqual(reads, ['a']);
    checkSource(p, !fail, fail ? 'source_switch_failed' : '');
  }));
  test('account change while source is pending, failed=' + fail, () => playback(async ({ p, begin, reads, switchAccount }) => {
    const finish = await begin();
    await switchAccount();
    await finish(fail);
    assert.deepEqual(reads, ['a']);
    checkSource(p, false);
  }));
}
const interrupt = {
  hide(p) { p.onPageHide(); p.onPageShow(); },
  pin(p) { p.locked = true; p.windowStateChanged(); p.locked = false; p.windowStateChanged(); },
  controls(p) { p.lockControls(); p.lockControls(); }
};
for (const [action, reset] of Object.entries(interrupt)) {
  for (const oldFirst of [true, false]) {
    test(action + ' retires the old source, oldFirst=' + oldFirst, () => playback(async ({ p, begin, reads }) => {
      const old = await begin();
      reset(p);
      checkSource(p, false);
      const current = await begin();
      if (oldFirst) {
        await old();
        assert.equal(p.busy, true);
        assert.equal(p.route.mediaSourceId, 'source-a');
        assert.equal(h.nativePlayers.length, 1);
      }
      await current();
      if (!oldFirst) await old(true);
      assert.deepEqual(reads, ['a', 'a']);
      checkSource(p, true);
    }));
  }
}

function controls() {
  const calls = [];
  const ui = render('Player', {
    alive: true, visible: true, locked: false, state: 'playing', route: h.route(),
    trickplayEnabled: false, introEnabled: false, surfaceWidth: 360, surfaceHeight: 200,
    duration: 60000, playbackPosition: 20000,
    controller: {
      relativeSeekPosition: 20000, seek: target => calls.push(target), setSpeed: speed => calls.push(speed),
      async selectAudio() { calls.push('audio'); }, async selectSubtitle() { calls.push('subtitle'); },
      snapshot() { return undefined; }
    },
    system: {
      sync() {}, async pause() { calls.push('pause'); }, async queueEnded() { calls.push('end'); },
      canContinue: true, canAutoAdvance: true
    }
  });
  const p = ui.view, service = ui.AppService;
  // The isolated control renderer skips aboutToAppear. Bind the same account guard as the page.
  p.ownerClient = service.client = h.AppService.client;
  p.reportCurrent = h.AppService.capturePlaybackOwner(service.client).active;
  const action = ui.gestures.find(g => g.type === 'TapGesture' && g.args[0].count === 2).callbacks.onAction;
  const switchAccount = () => { service.client = { session: { userId: 'fixture-b' } }; };
  service.saveAutoNext = () => calls.push('preference');
  service.nextPlayback = async () => { calls.push('next'); };
  service.previousPlayback = async () => { calls.push('previous'); };
  service.playbackPreferences = {
    async load() { calls.push('load'); }, async save(value) { calls.push('save'); return value; }
  };
  service.edit = async () => { calls.push('watched'); };
  return { p, calls, service, switchAccount, action };
}
for (const state of ['current', 'switched', 'closed', 'missing']) {
  test('gesture, track, speed, settings and queue callbacks with owner ' + state, async () => {
    const { p, calls, switchAccount, action, service } = controls();
    if (state === 'switched') switchAccount();
    if (state === 'closed') p.system.isClosed = true;
    if (state === 'missing') p.ownerClient = service.client = undefined;
    for (const x of [70, 180, 300]) action({ fingerList: [{ localX: x, localY: 100 }] });
    p.changeSpeed(1.5);
    p.changeAutoNext('off');
    await p.track('a', true);
    await p.track('s', false);
    await p.savePreferences();
    await p.next();
    await p.next(false, true);
    assert.deepEqual(calls, state === 'current' ?
      [15000, 'pause', 35000, 1.5, 'preference', 'audio', 'subtitle', 'load', 'save', 'next', 'previous'] : []);
    assert.equal(p.busy, false);
    assert.equal(p.settingsBusy, false);
  });
}
test('account change during preferences load prevents a save', async () => {
  const { p, service, switchAccount, calls } = controls();
  const wait = h.deferred();
  service.playbackPreferences.load = () => wait.promise;
  const pending = p.savePreferences();
  assert.equal(p.settingsBusy, true);
  switchAccount();
  wait.resolve();
  await pending;
  assert.deepEqual(calls, []);
  assert.equal(p.settingsBusy, false);
  assert.equal(p.settingsMessage, '');
});
for (const state of ['switched', 'replaced', 'closed']) {
  test('late automatic queue result does not stop another session, ' + state, async () => {
    const { p, service, calls, switchAccount } = controls();
    const wait = h.deferred();
    service.nextPlayback = () => { calls.push('next'); return wait.promise; };
    p.autoNextReady = p.autoNext = true;
    const done = p.next(true);
    assert.deepEqual(calls, ['next']);
    if (state === 'switched') switchAccount();
    if (state === 'replaced') p.system = { ...p.system, async queueEnded() { calls.push('new end'); } };
    if (state === 'closed') p.system.isClosed = true;
    wait.resolve();
    await done;
    assert.deepEqual(calls, ['next']);
    assert.equal(p.message, '');
    assert.equal(p.busy, false);
  });
}
for (const state of ['current', 'before', 'during', 'lateFailure']) {
  test('offline completion and background advance with account change ' + state, async () => {
    const { p, calls, service, switchAccount } = controls();
    p.route.offline = true;
    p.route.item.Type = 'Episode';
    p.autoNextReady = p.autoNext = p.controlsLocked = true;
    p.visible = false;
    const wait = h.deferred();
    service.edit = async () => {
      calls.push('watched');
      await wait.promise;
      if (state === 'lateFailure') throw Error('fixture failure');
    };
    if (state === 'before') switchAccount();
    const done = p.completed();
    if (state === 'during' || state === 'lateFailure') switchAccount();
    wait.resolve();
    await done;
    assert.deepEqual(calls, state === 'current' ? ['watched', 'next', 'end'] : state === 'before' ? [] : ['watched']);
    assert.equal(p.reportMessage, '');
  });
}
(async () => {
  for (const [name, run] of tests) {
    h.reset();
    await run();
    console.log('PASS ' + name);
  }
  console.log(tests.length + ' player action ownership tests passed. SDK and service fixtures only.');
})().catch(error => { console.error(error); process.exitCode = 1; });
