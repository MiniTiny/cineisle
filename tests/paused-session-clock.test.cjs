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
    await run({ system, controller, native, session, ui, advance: ms => { now += ms; } });
    assert.deepEqual(errors, []);
  } finally {
    delete h.systemPlatform.metadataWait; await system.dispose(); Date.now = rawNow;
  }
}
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
