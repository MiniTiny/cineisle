// Actual controller/system publication with explicit AVPlayer and AVSession fixtures.
const assert = require('node:assert/strict');
const h = require('./player-regression.test.cjs');
const { SystemPlayback } = h.load('service/SystemPlayback.ets');
const { PlaybackController } = h.load('service/PlaybackController.ets');
const tests = [], test = (name, run) => tests.push([name, run]);
async function rig(run) {
  h.reset(); let system, now = 100000;
  const rawNow = Date.now; Date.now = () => now;
  const native = new h.NativePlayer(); native.duration = 6600000; h.nativeQueue.push(native);
  const ui = [], errors = [];
  const controller = new PlaybackController({ report: async () => {} }, {
    state: () => system?.sync(true), time: position => { ui.push(position); system?.sync(); },
    tracks() {}, subtitle() {}, error: value => errors.push(value), reportError() {}, complete() {},
    beforePlay: () => system.permitPlay(), interrupted: () => system.interrupted()
  });
  system = new SystemPlayback(h.systemPlatform.context, controller, {}, h.route(),
    { changed() {}, error: value => errors.push(value), next: async () => {}, stopped() {} });
  try {
    await system.initialize(); await controller.open(h.route(), 'surface'); await h.settle();
    const session = h.systemPlatform.sessions.at(-1);
    await run({ system, controller, native, session, ui, errors, advance: ms => { now += ms; } });
    assert.deepEqual(errors, []);
  } finally {
    delete h.systemPlatform.metadataWait; await system.dispose(); Date.now = rawNow;
  }
}
for (const paused of [false, true]) {
  test('outgoing ticks cannot move the timeline before seekDone, paused=' + paused, () => rig(async r => {
    r.native.emit('timeUpdate', 17000);
    if (paused) await r.system.pause();
    await h.settle();
    const publications = r.session.states.length, times = r.ui.length;
    r.native.seek = () => {};
    r.controller.seek(40000);
    r.advance(1200);
    r.native.emit('timeUpdate', 17100);
    r.controller.seek(0);
    r.native.completeSeek(40000, 39600);
    r.native.emit('timeUpdate', 39600);
    await h.settle();
    assert.equal(r.ui.at(-1), 17000);
    assert.equal(r.ui.length, times);
    assert.equal(r.session.states.length, publications);
    assert.equal(r.controller.snapshot().position, 0);
    assert.equal(r.controller.snapshot().checkpoint, 17000);
    r.native.completeSeek(0, 0);
    await h.settle();
    assert.equal(r.ui.at(-1), 0);
    assert.equal(r.controller.snapshot().checkpoint, 0);
    assert.equal(r.session.states.at(-1).position.elapsedTime, 0);
  }));
}
test('a synchronous tick inside a refused native seek cannot publish the rejected position', () => rig(async r => {
  r.native.emit('timeUpdate', 9000);
  r.native.seek = () => { r.native.handlers.timeUpdate(46000); throw Error('refused'); };
  r.controller.seek(46000);
  assert.deepEqual(r.errors.splice(0), ['play_error']);
  assert.equal(r.ui.at(-1), 9000);
  assert.equal(r.controller.snapshot().position, 9000);
  r.native.emit('timeUpdate', 9200);
  assert.equal(r.ui.at(-1), 9200);
}));
for (const [actual, stale] of [[0, 47000], [31800, 1200], [9200, 31800]]) {
  test('paused buffering callback respects the current native frame at ' + actual, () => rig(async r => {
    r.native.emit('timeUpdate', actual);
    await r.system.pause();
    r.advance(1200);
    // Deliver a queued callback without changing the frame held by AVPlayer.
    r.native.handlers.timeUpdate(stale);
    await h.settle();
    assert.equal(r.ui.at(-1), actual);
    assert.equal(r.controller.snapshot().checkpoint, actual);
    assert.equal(r.session.states.at(-1).position.elapsedTime, actual);
  }));
}
for (const invalid of [-1, NaN, Infinity, 6600001, 'throws']) {
  test('paused valid update survives an unreadable frame clock ' + invalid, () => rig(async r => {
    await r.system.pause();
    if (invalid === 'throws') Object.defineProperty(r.native, 'currentTime', { get() { throw Error('unavailable'); } });
    else r.native.currentTime = invalid;
    r.native.handlers.timeUpdate(41000);
    assert.equal(r.ui.at(-1), 41000);
    assert.equal(r.controller.snapshot().checkpoint, 41000);
  }));
}
test('playing updates at 1.5x do not sample the paused frame clock', () => rig(async r => {
  assert.equal(r.controller.setSpeed(1.5), true);
  let reads = 0;
  Object.defineProperty(r.native, 'currentTime', { get() { reads++; return 8200; }, configurable: true });
  try {
    r.native.handlers.timeUpdate(7100);
    assert.equal(r.controller.snapshot().checkpoint, 7100);
    assert.equal(reads, 0);
  } finally { delete r.native.currentTime; }
}));

test('AVPlayer seekDone identifies the request while currentTime supplies the landing point', () => rig(async r => {
  await r.system.pause();
  r.native.seek = () => {};
  r.controller.seek(97000);
  r.native.currentTime = 96500;
  r.native.emit('seekDone', 97000);
  await h.settle();
  assert.equal(r.controller.snapshot().checkpoint, 96500);
  assert.equal(r.ui.at(-1), 96500);
  assert.equal(r.session.states.at(-1).position.elapsedTime, 96500);
}));
for (const target of [0, 42000]) {
  test('old and repeated AVPlayer acknowledgements cannot replace the latest seek to ' + target, () => rig(async r => {
    r.native.emit('timeUpdate', 17000);
    await r.system.pause();
    r.native.seek = () => {};
    r.controller.seek(25000);
    r.controller.seek(target);
    r.native.currentTime = 24500;
    r.native.emit('seekDone', 25000);
    assert.equal(r.controller.snapshot().checkpoint, 17000);
    assert.equal(r.controller.relativeSeekPosition, target);
    const landed = target === 0 ? 0 : 41500;
    r.native.currentTime = landed;
    r.native.emit('seekDone', target);
    r.native.currentTime = 24500;
    r.native.emit('seekDone', 25000);
    r.native.emit('seekDone', target);
    await h.settle();
    assert.equal(r.ui.at(-1), landed);
    assert.equal(r.controller.snapshot().checkpoint, landed);
    assert.equal(r.session.states.at(-1).position.elapsedTime, landed);
  }));
}
for (const invalid of [-1, NaN, Infinity, 'throws']) {
  test('an unavailable native clock waits for a valid position after seekDone ' + invalid, () => rig(async r => {
    r.native.emit('timeUpdate', 17000);
    await r.system.pause();
    r.native.seek = () => {};
    r.controller.seek(40000);
    if (invalid === 'throws') Object.defineProperty(r.native, 'currentTime', { get() { throw Error('unavailable'); } });
    else r.native.currentTime = invalid;
    r.native.emit('seekDone', 40000);
    r.native.emit('timeUpdate', -1);
    assert.equal(r.controller.snapshot().checkpoint, 17000);
    r.native.emit('timeUpdate', 39500);
    await h.settle();
    assert.equal(r.controller.snapshot().checkpoint, 39500);
    assert.equal(r.session.states.at(-1).position.elapsedTime, 39500);
  }));
}
test('a rejected replacement keeps the earlier accepted native seek', () => rig(async r => {
  await r.system.pause();
  r.native.seek = () => {};
  r.controller.seek(17000);
  r.native.seek = () => { throw Error('refused'); };
  r.controller.seek(35000);
  assert.deepEqual(r.errors.splice(0), ['play_error']);
  r.native.currentTime = 16800;
  r.native.emit('seekDone', 17000);
  assert.equal(r.controller.snapshot().checkpoint, 16800);
}));
test('a new request supersedes an acknowledgement still waiting for its clock', () => rig(async r => {
  r.native.emit('timeUpdate', 17000);
  await r.system.pause();
  r.native.seek = () => {};
  r.controller.seek(5000);
  r.native.currentTime = -1;
  r.native.emit('seekDone', 5000);
  r.controller.seek(27000);
  r.native.emit('timeUpdate', 4950);
  assert.equal(r.controller.snapshot().checkpoint, 17000);
  r.native.currentTime = 26750;
  r.native.emit('seekDone', 27000);
  assert.equal(r.controller.snapshot().checkpoint, 26750);
}));
test('rapid paused forward and backward seeks publish each confirmed millisecond position', () => rig(async r => {
  await r.system.pause(); await h.settle();
  for (const target of [5415000, 85000, 10000, 5415123]) {
    r.advance(100); r.controller.seek(target); await h.settle();
    assert.equal(r.ui.at(-1), target); assert.equal(r.controller.snapshot().position, target);
    assert.equal(r.session.states.at(-1).state, 3);
    assert.equal(r.session.states.at(-1).position.elapsedTime, target);
  }
}));
test('overlapping paused publication retains the newest seek while older metadata is pending', () => rig(async r => {
  await r.system.pause(); await h.settle();
  const gate = h.deferred(); h.systemPlatform.metadataWait = gate.promise;
  try {
    for (const target of [12000, 5415000, 85000]) { r.advance(100); r.controller.seek(target); }
  } finally { delete h.systemPlatform.metadataWait; gate.resolve(); }
  await h.settle();
  assert.equal(r.session.states.at(-1).position.elapsedTime, 85000);
  assert.equal(r.session.states.at(-1).state, 3); assert.equal(r.ui.at(-1), 85000);
}));
test('normal playing ticks retain the existing one-second publication throttle', () => rig(async r => {
  const before = r.session.states.length;
  r.advance(100); r.native.emit('timeUpdate', 1000); await h.settle();
  assert.equal(r.session.states.length, before);
  r.advance(1000); r.native.emit('timeUpdate', 2000); await h.settle();
  assert.equal(r.session.states.at(-1).position.elapsedTime, 2000);
}));
test('duplicate paused position events do not bypass publication throttling', () => rig(async r => {
  await r.system.pause(); await h.settle(); const before = r.session.states.length;
  for (let i = 0; i < 3; i++) { r.advance(100); r.native.emit('timeUpdate', 0); await h.settle(); }
  assert.equal(r.session.states.length, before);
}));
test('completion publishes the final position after the completed state observation', () => rig(async r => {
  r.advance(1100); r.controller.seek(12000); await h.settle();
  r.advance(100); r.native.change('completed'); await h.settle();
  assert.equal(r.session.states.at(-1).state, 7);
  assert.equal(r.session.states.at(-1).position.elapsedTime, 6600000);
}));
test('disposed sessions cannot receive late position events', () => rig(async r => {
  await r.system.dispose(); const before = r.session.states.length;
  r.advance(100); r.native.emit('timeUpdate', 85000); r.system.sync(); await h.settle();
  assert.equal(r.session.states.length, before); assert.equal(r.session.destroyed, 1);
}));
(async () => {
  for (const [name, run] of tests) { await run(); console.log('PASS ' + name); }
  console.log(`${tests.length} paused session clock regressions passed. Platform fixtures do not prove native system controls or decoding.`);
})().catch(error => { console.error(error); process.exitCode = 1; });
