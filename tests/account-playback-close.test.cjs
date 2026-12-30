// Use the real ability callback with the account and playback harnesses' isolated SDK fixtures.
const assert = require('node:assert/strict');
const accounts = require('./feature-regression.test.cjs');
const player = require('./player-regression.test.cjs');
const windows = require('./window-platform.cjs');
const { AppService } = accounts.load('service/AppService.ets');
const { SessionStore } = accounts.load('service/SessionStore.ets');
const { JellyfinClient } = accounts.load('service/JellyfinClient.ets');
const { SystemPlayback } = player.load('service/SystemPlayback.ets');
const { PlaybackWindow } = player.load('service/PlaybackWindow.ets');
const EntryAbility = player.load('entryability/EntryAbility.ets').default;
const sdk = player.systemPlatform;
const tests = [];
const test = (name, run) => tests.push([name, run]);
const bytes = () => Array.from(accounts.assets, ([key, value]) => [key, Buffer.from(value)]);

async function setup() {
  accounts.reset();
  player.reset();
  windows.reset();
  const ability = new EntryAbility();
  ability.context = sdk.context;
  ability.onWindowStageCreate({ loadContent() {} });
  AppService.closePlayback = player.AppService.closePlayback;
  assert.equal(typeof AppService.closePlayback, 'function');
  const owner = accounts.activate();
  const target = accounts.session('b');
  const prepared = AppService.prepareClient(new JellyfinClient(target, '10.10.0'));
  prepared.experience.update(state => { state.offline = true; });
  await SessionStore.save(target);
  await SessionStore.save(owner.session);
  const row = (await SessionStore.list()).find(value => !value.active);
  const before = bytes();
  return {
    logout: () => AppService.logout(),
    switch: () => AppService.switchAccount(row.key, () => true, row),
    unchanged() {
      assert.equal(AppService.client, owner);
      assert.deepEqual(bytes(), before);
      assert.equal(AppService.accountBusy, false);
    }
  };
}

async function play() {
  player.setRoute(player.route());
  const page = new player.Player();
  page.aboutToAppear();
  await page.system.initialize();
  await page.controller.open(page.route, 'synthetic-surface');
  await player.settle();
  assert.equal(SystemPlayback.current, page.system);
  assert.equal(PlaybackWindow.current, page.window);
  const native = player.nativePlayers.at(-1);
  assert.equal(native.state, 'playing');
  return { page, native, session: sdk.sessions.at(-1) };
}

for (const action of ['logout', 'switch']) {
  for (const failure of ['session', 'task', 'pip', 'window']) {
    test(action + ' waits for successful ' + failure + ' cleanup on retry', async account => {
      const { page, native, session } = await play();
      try {
        if (failure === 'session') sdk.failDestroySession = true;
        if (failure === 'task') {
          await page.system.setBackground(true);
          assert.ok(sdk.taskActive);
          sdk.failStopTask = true;
        }
        if (failure === 'pip') {
          await page.system.startPiP();
          assert.ok(page.pipActive);
          sdk.failStopPiP = true;
        }
        if (failure === 'window') {
          await page.window.setBrightness(0.7);
          assert.equal(windows.main.props.brightness, 0.7);
          windows.failures.add('brightness');
        }
        await assert.rejects(account[action](), /system_playback_cleanup_failed/);
        account.unchanged();
        assert.equal(native.state, 'released');
        if (failure === 'window') assert.equal(PlaybackWindow.current, page.window);
        else assert.equal(SystemPlayback.current, page.system);
        clearFailures();
        await account[action]();
        assert.equal(SystemPlayback.current, undefined);
        assert.equal(PlaybackWindow.current, undefined);
        assert.equal(session.destroyed, 1);
        assert.equal(native.calls.filter(call => call[0] === 'release').length, 1);
        assert.equal(sdk.taskActive, false);
        assert.equal(windows.main.props.brightness, -1);
        const saved = await SessionStore.list();
        if (action === 'switch') {
          assert.equal(AppService.client.session.userId, 'b');
          assert.equal((await SessionStore.load()).userId, 'b');
          assert.equal(saved.length, 2);
        } else {
          assert.equal(AppService.client, undefined);
          assert.equal(await SessionStore.load(), undefined);
          assert.equal(saved.length, 1);
          assert.equal(saved[0].userName, accounts.session('b').userName);
        }
      } finally {
        clearFailures();
        page.aboutToDisappear();
      }
    });
  }
}

test('a successor window survives a delayed session destroy', async account => {
  const { page, session } = await play();
  const gate = accounts.deferred(), started = accounts.deferred();
  const destroy = session.destroy.bind(session);
  session.destroy = async () => { started.resolve(); await gate.promise; await destroy(); };
  try {
    const closing = account.logout();
    await started.promise;
    const successor = new PlaybackWindow(sdk.context, () => {});
    gate.resolve();
    await assert.rejects(closing, /system_playback_cleanup_failed/);
    account.unchanged();
    assert.equal(PlaybackWindow.current, successor);
    assert.equal(await successor.setBrightness(0.6), false); // Not visible yet.
    await successor.update({ visible: true, playing: true, immersive: false, locked: false, pip: false });
    assert.equal(windows.main.props.brightness, 0.6);
  } finally {
    gate.resolve();
    page.aboutToDisappear();
  }
});

test('session acquired during window restoration prevents committing a switch', async account => {
  const { page } = await play();
  const gate = accounts.deferred();
  try {
    await page.window.setBrightness(0.7);
    windows.waits.set('brightness', gate.promise);
    const closing = account.switch();
    await player.settle();
    assert.equal(SystemPlayback.current, undefined);
    assert.equal(PlaybackWindow.current, page.window);
    const successor = { dispose: async () => assert.fail('successor session must stay alive') };
    SystemPlayback.current = successor;
    gate.resolve();
    await assert.rejects(closing, /system_playback_cleanup_failed/);
    account.unchanged();
    assert.equal(SystemPlayback.current, successor);
  } finally {
    gate.resolve();
    windows.waits.clear();
    SystemPlayback.current = undefined;
    page.aboutToDisappear();
  }
});

function clearFailures() {
  sdk.failDestroySession = sdk.failStopTask = sdk.failStopPiP = false;
  windows.failures.clear();
}

(async () => {
  global.AppStorage = { setOrCreate() {} };
  const failed = [];
  for (const [name, run] of tests) {
    try {
      await run(await setup());
      console.log('PASS', name);
    } catch (error) {
      failed.push(name);
      console.error('FAIL', name, error.message, error.stack.split('\n')[1]);
    } finally {
      clearFailures();
      await SystemPlayback.current?.dispose();
      await PlaybackWindow.current?.dispose();
      await player.settle();
    }
  }
  assert.deepEqual(failed, []);
  console.log(tests.length + ' account playback close checks passed. SDK, AVPlayer and Asset are fixtures.');
})().catch(error => { console.error(error); process.exitCode = 1; });
