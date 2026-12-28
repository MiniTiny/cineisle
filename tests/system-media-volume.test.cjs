// Real volume adapter and Player handlers, explicit SDK reads/events. No device-volume claim.
const assert = require('node:assert/strict');
const h = require('./player-regression.test.cjs');
const { PlaybackVolume } = h.load('service/PlaybackVolume.ets');
const { systemVolumeFraction, systemVolumeLevel } = h.load('utils/SystemVolume.ts');
const tests = [], test = (name, run) => tests.push([name, run]);
let cleanups = [];
function rig(options = {}) {
  h.systemPlatform.capabilities['SystemCapability.Multimedia.Audio.Volume'] = true;
  const audio = h.platform.get('@ohos.multimedia.audio'), before = { ...audio };
  const listeners = new Set(), requests = [], states = [], errors = [], calls = [], reads = [];
  let level = options.level ?? 7, owned = true, service;
  const group = {
    async getMinVolume(type) { calls.push(['min', type]); return options.minimum ?? 0; },
    async getMaxVolume(type) { calls.push(['max', type]); return options.maximum ?? 15; },
    async getVolume(type) { calls.push(['read', type]); const next = reads.shift(); return next ? await next() : level; }
  };
  const manager = {
    async getVolumeGroupManager(id) { calls.push(['group', id]); return options.group ? await options.group : group; },
    on(event, callback) { calls.push(['on', event]); listeners.add(callback); if (options.bindFails) throw Error('bind denied'); },
    off(event, callback) { calls.push(['off', event, listeners.has(callback)]); listeners.delete(callback); }
  };
  Object.assign(audio, { DEFAULT_VOLUME_GROUP_ID: 57, AudioVolumeType: { MEDIA: 17, RINGTONE: 23 }, AudioVolumeMode: { SYSTEM_GLOBAL: 41, APP_INDIVIDUAL: 43 },
    getAudioManager: () => ({ getVolumeManager: () => manager }) });
  const view = { state(value) { states.push(value); }, request(value) { requests.push(value); options.request?.(value, service); }, error() { errors.push('volume_failed'); } };
  service = new PlaybackVolume(() => owned, view);
  cleanups.push(() => { service.dispose(); for (const key of Object.keys(audio)) delete audio[key]; Object.assign(audio, before); });
  return { service, group, manager, view, requests, states, errors, calls, reads, listeners,
    own(value) { owned = value; }, value(value) { level = value; },
    emit(value, extra = {}) { level = value; for (const callback of [...listeners]) callback({ volumeType: 17, volume: value, volumeMode: 41, ...extra }); }
  };
}
function clock() {
  const old = { setTimeout, clearTimeout }, pending = new Map(); let id = 0, now = 0;
  global.setTimeout = (fn, delay) => { const next = ++id; pending.set(next, { fn, at: now + delay }); return next; };
  global.clearTimeout = key => pending.delete(key);
  cleanups.push(() => Object.assign(global, old));
  return { pending, async tick(ms) { now += ms; for (const [key, timer] of [...pending]) if (timer.at <= now) { pending.delete(key); timer.fn(); } await h.settle(); } };
}
test('unsupported devices make no SDK calls or fabricated volume publication', async () => {
  const f = rig(); h.systemPlatform.capabilities['SystemCapability.Multimedia.Audio.Volume'] = false;
  await f.service.initialize(); assert.deepEqual(f.calls, []); assert.deepEqual(f.states, []); assert.equal(f.service.change(.2), false);
});
test('initialization coalesces, reads native MEDIA bounds and does not change device volume', async () => {
  const f = rig(); const first = f.service.initialize(); assert.equal(first, f.service.initialize()); await first;
  assert.deepEqual(f.states, [{ minimum: 0, maximum: 15, level: 7 }]); assert.equal(f.service.ready, true);
  assert.deepEqual(f.calls, [['group', 57], ['min', 17], ['max', 17], ['on', 'volumeChange'], ['read', 17]]);
  assert.deepEqual(f.requests, []);
});
for (const options of [{ minimum: -1 }, { minimum: 15 }, { maximum: NaN }, { level: 16 }, { level: 1.5 }, { bindFails: true }]) {
  test('invalid native state fails visibly and releases its listener: ' + JSON.stringify(options), async () => {
    const f = rig(options); await f.service.initialize(); assert.equal(f.service.ready, false); assert.deepEqual(f.errors, ['volume_failed']);
    assert.equal(f.listeners.size, 0); assert.ok(!f.states.some(Boolean)); assert.ok(!f.requests.some(value => value !== undefined));
  });
}
test('a hardware event wins over a stale first read', async () => {
  const f = rig(), gate = h.deferred(); f.reads.push(() => gate.promise);
  const opening = f.service.initialize(); await h.settle(); assert.equal(f.service.ready, false); assert.equal(f.service.changeLevel(3), false);
  f.emit(9); gate.resolve(7); await opening; assert.deepEqual(f.states.map(s => s?.level), [9]);
});
test('ownership loss during deferred group lookup cannot bind or publish', async () => {
  const gate = h.deferred(), f = rig({ group: gate.promise }); const opening = f.service.initialize(); f.own(false); gate.resolve(f.group); await opening;
  assert.equal(f.listeners.size, 0); assert.deepEqual(f.calls, [['group', 57]]); assert.ok(!f.states.some(Boolean));
});
test('ownership loss during initial read removes the exact listener', async () => {
  const f = rig(), gate = h.deferred(); f.reads.push(() => gate.promise); const opening = f.service.initialize(); await h.settle();
  f.own(false); gate.resolve(7); await opening; assert.equal(f.listeners.size, 0); assert.ok(f.calls.some(c => c[0] === 'off' && c[2])); assert.ok(!f.states.some(Boolean));
});
test('a request does not pretend to be actual volume; matching native event acknowledges it', async () => {
  const time = clock(), f = rig(); await f.service.initialize(); assert.equal(f.service.change(.25), true);
  assert.deepEqual(f.requests, [3]); assert.equal(f.states.at(-1).level, 7); assert.equal(time.pending.size, 1);
  f.emit(3); assert.equal(f.states.at(-1).level, 3); assert.deepEqual(f.requests, [3, undefined]); assert.equal(time.pending.size, 0);
});
test('other streams, app volume and malformed events cannot acknowledge a system MEDIA request', async () => {
  const time = clock(), f = rig(); await f.service.initialize(); f.service.changeLevel(3);
  for (const extra of [{ volumeType: 23 }, { volumeMode: 43 }, { volume: NaN }, { volume: 16 }, { volume: 1.5 }]) f.emit(3, extra);
  assert.equal(f.states.at(-1).level, 7); assert.equal(time.pending.size, 1); assert.deepEqual(f.requests, [3]);
  f.emit(3, { volumeMode: undefined }); assert.equal(time.pending.size, 0); assert.equal(f.states.at(-1).level, 3);
});
test('rapid requests supersede the timer and returning to the confirmed level still emits intent', async () => {
  const time = clock(), f = rig(); await f.service.initialize(); f.service.changeLevel(3); f.service.changeLevel(4); f.service.changeLevel(7);
  assert.deepEqual(f.requests, [3, 4, 7]); assert.equal(time.pending.size, 1); f.emit(7); assert.equal(time.pending.size, 0);
});
test('synchronous native acknowledgement cannot leave a stray timer', async () => {
  const time = clock(); let f; f = rig({ request(level) { if (level !== undefined) f.emit(level); } }); await f.service.initialize();
  f.service.changeLevel(0); assert.equal(time.pending.size, 0); assert.equal(f.states.at(-1).level, 0);
});
test('synchronous disposal during a request releases all resources', async () => {
  const time = clock(), f = rig({ request(level, service) { if (level !== undefined) service.dispose(); } }); await f.service.initialize();
  f.service.changeLevel(3); assert.equal(time.pending.size, 0); assert.equal(f.listeners.size, 0); assert.equal(f.service.ready, false);
});
for (const observed of [3, 7]) test('bounded fallback reads actual volume once: ' + observed, async () => {
  const time = clock(), f = rig(); await f.service.initialize(); f.service.changeLevel(3); f.value(observed);
  await time.tick(1999); assert.equal(f.calls.filter(c => c[0] === 'read').length, 1);
  await time.tick(1); assert.equal(f.calls.filter(c => c[0] === 'read').length, 2); assert.equal(f.states.at(-1).level, observed);
  assert.deepEqual(f.errors, observed === 3 ? [] : ['volume_failed']); assert.equal(time.pending.size, 0);
  await time.tick(10000); assert.equal(f.calls.filter(c => c[0] === 'read').length, 2);
});
test('native fallback failure is visible without an engine-volume fallback', async () => {
  const time = clock(), f = rig(); await f.service.initialize(); f.reads.push(async () => { throw Error('denied'); }); f.service.changeLevel(2);
  await time.tick(2000); assert.deepEqual(f.errors, ['volume_failed']); assert.equal(f.states.at(-1).level, 7); assert.equal(time.pending.size, 0);
});
test('an older fallback read cannot acknowledge or overwrite the latest request', async () => {
  const time = clock(), f = rig(), gate = h.deferred(); await f.service.initialize(); f.reads.push(() => gate.promise); f.service.changeLevel(3);
  await time.tick(2000); f.service.changeLevel(5); gate.resolve(3); await h.settle(); assert.equal(f.states.at(-1).level, 7); assert.deepEqual(f.errors, []);
  assert.equal(time.pending.size, 1); f.emit(5); assert.equal(time.pending.size, 0);
});
test('a newer nonmatching hardware event invalidates the pending fallback without leaving it stuck', async () => {
  const time = clock(), f = rig(), gate = h.deferred(); await f.service.initialize(); f.reads.push(() => gate.promise); f.service.changeLevel(3);
  await time.tick(2000); f.emit(8); gate.resolve(3); await h.settle(); assert.equal(f.states.at(-1).level, 8);
  assert.deepEqual(f.errors, ['volume_failed']); assert.equal(f.requests.at(-1), undefined); assert.equal(time.pending.size, 0);
});
test('disposed listener callbacks and outstanding native reads cannot publish into a new session', async () => {
  const time = clock(), f = rig(), gate = h.deferred(); await f.service.initialize(); const callback = [...f.listeners][0];
  f.reads.push(() => gate.promise); f.service.changeLevel(3); await time.tick(2000); f.service.dispose(); const count = f.states.length;
  callback({ volumeType: 17, volume: 3 }); gate.resolve(3); await h.settle(); assert.equal(f.states.length, count); assert.equal(time.pending.size, 0);
});
test('fraction conversion clamps and truncates while preserving every exact native readback', () => {
  for (let level = 2; level <= 17; level++) { const s = { minimum: 2, maximum: 17, level }; assert.equal(systemVolumeLevel(s, systemVolumeFraction(s)), level); }
  const s = { minimum: 2, maximum: 17, level: 7 }; assert.equal(systemVolumeLevel(s, .25), 5); assert.equal(systemVolumeLevel(s, -1), 2); assert.equal(systemVolumeLevel(s, 2), 17);
  assert.equal(systemVolumeLevel(s, NaN), undefined); assert.equal(systemVolumeLevel({ ...s, maximum: 2 }, .5), undefined);
});
function player(f) {
  const p = new h.Player(); p.alive = true; p.visible = true; p.locked = false; p.ownerClient = h.AppService.client; p.route = h.route();
  const engine = []; p.controller = { setVolume(value) { engine.push(value); return true; }, setStyledSubtitleVisible() {} };
  p.syncMediaVolume(); cleanups.push(() => { p.stopMediaVolume(); p.clearHide(); }); return { p, engine };
}
test('real Player system-volume handler requests a device level and displays only actual readback', async () => {
  const time = clock(), f = rig(), { p, engine } = player(f); await h.settle(); assert.equal(p.systemVolumeState.level, 7);
  p.changeVolume(.25); assert.equal(p.systemVolumeRequest, 3); assert.equal(p.volume, 7 / 15); assert.deepEqual(engine, []);
  f.emit(3); assert.equal(p.systemVolumeRequest, undefined); assert.equal(p.systemVolumePanelLevel, 3); assert.equal(p.volume, 3 / 15); assert.equal(time.pending.size, 0);
});
for (const change of [p => { p.visible = false; }, p => { p.locked = true; }, p => { p.controlsLocked = true; }, p => { p.pipActive = true; }, p => { p.busy = true; }, p => { p.settingsBusy = true; }, p => { p.ownerClient = {}; }, p => { ++p.loadRevision; }]) {
  test('real Player rejects stale requests when its scene or owner changes: ' + change.toString(), async () => {
    clock(); const f = rig(), { p, engine } = player(f); await h.settle(); p.changeVolume(.25); const owner = p.mediaVolume;
    change(p); assert.equal(owner.changeLevel(4), false); assert.equal(p.systemVolumeRequest, undefined); assert.deepEqual(engine, []);
    assert.equal(f.listeners.size, 0); assert.equal(p.systemVolumeState, undefined);
  });
}
test('capability fallback preserves the existing relative engine-volume handler', async () => {
  const f = rig(); h.systemPlatform.capabilities['SystemCapability.Multimedia.Audio.Volume'] = false; const { p, engine } = player(f);
  p.changeVolume(.25); assert.deepEqual(engine, [.25]); assert.equal(p.volume, .25); assert.deepEqual(f.calls, []);
});
function rendered(overrides = {}, scale = 1) {
  const { render } = require('./brand-forms.test.cjs');
  const f = render('Player', { alive: true, visible: true, locked: false, options: true, state: 'paused',
    systemVolumeSupported: true, route: h.route(), controller: { setStyledSubtitleVisible() {}, pause() {} }, ...overrides }, scale);
  cleanups.push(() => { f.view.stopMediaVolume(); f.view.clearHide(); }); return f;
}
function slider(f) { return require('./brand-forms.test.cjs').flat(f.roots).findLast(n => n.type === 'Slider' && n.attrs.accessibilityText?.[0] === 'app.string.player_system_volume'); }
for (const scale of [1, 2]) test('SDK-rendered volume slider uses confirmed native integer bounds at font scale ' + scale, async () => {
  clock(); const f = rig({ minimum: 2, maximum: 17 }); await f.service.initialize();
  const ui = rendered({ systemVolumeState: f.states.at(-1), mediaVolume: f.service, volume: 5 / 15 }, scale), s = slider(ui);
  assert.deepEqual(JSON.parse(JSON.stringify(s.args[0])), { value: 7, min: 2, max: 17, step: 1 }); assert.equal(s.attrs.enabled[0], true);
  assert.ok(ui.events.some(e => e[0] === 'systemVolumePanel' && e[1] === undefined));
  s.attrs.onChange[0](9, 0); assert.deepEqual(f.requests, []); s.attrs.onChange[0](9, 1); assert.deepEqual(f.requests, [9]);
  assert.equal(ui.view.volume, 5 / 15); assert.equal(ui.view.systemVolumeState.level, 7);
});
test('SDK-rendered loading has no invented native slider or panel', () => {
  const ui = rendered(); assert.equal(slider(ui), undefined); assert.ok(!ui.events.some(e => e[0] === 'systemVolumePanel'));
  const text = require('./brand-forms.test.cjs').flat(ui.roots).filter(n => n.type === 'Text').map(n => n.args[0]); assert.ok(text.includes('app.string.loading'));
});
test('SDK-rendered retry reads a fresh native state without writing volume', async () => {
  const f = rig(), ui = rendered({ systemVolumeIssue: true });
  require('./brand-forms.test.cjs').button(ui, 'player_retry').attrs.onClick[0](); await h.settle();
  assert.equal(ui.view.systemVolumeState.level, 7); assert.equal(ui.view.systemVolumeIssue, false); assert.equal(ui.view.systemVolumeRequest, undefined);
  assert.equal(f.calls.filter(c => c[0] === 'read').length, 1);
});
for (const change of [ui => { ui.view.visible = false; }, ui => { ui.view.locked = true; }, ui => { ui.view.controlsLocked = true; }, ui => { ui.view.pipActive = true; }, ui => { ui.view.ownerClient = {}; }, ui => { ++ui.view.loadRevision; }, ui => { ui.AppLock.permit = () => false; }]) {
  test('previously rendered SDK slider rejects ownership loss: ' + change.toString(), async () => {
    clock(); const f = rig(); await f.service.initialize(); const ui = rendered({ systemVolumeState: f.states.at(-1), mediaVolume: f.service });
    const callback = slider(ui).attrs.onChange[0]; change(ui); callback(3, 2); assert.deepEqual(f.requests, []);
  });
}
test('compiled real Player bridge forwards requests to its panel and accepts only SDK readback', async () => {
  clock(); const f = rig(), ui = rendered(); ui.view.syncMediaVolume(); await h.settle();
  assert.equal(ui.view.systemVolumeState.level, 7); ui.view.changeVolume(.25);
  assert.equal(ui.view.systemVolumeRequest, 3); assert.equal(ui.view.systemVolumeState.level, 7);
  ui.view.initialRender(); assert.ok(ui.events.some(e => e[0] === 'systemVolumePanel' && e[1] === 3));
  f.emit(3); assert.equal(ui.view.systemVolumeRequest, undefined); assert.equal(ui.view.systemVolumeState.level, 3); assert.equal(ui.view.volume, .2);
  assert.equal(ui.view.systemVolumePanelLevel, 3); ui.view.initialRender();
  assert.equal(ui.events.filter(e => e[0] === 'systemVolumePanel').at(-1)[1], 3);
  f.emit(5); assert.equal(ui.view.volume, 5 / 15); assert.equal(ui.view.systemVolumePanelLevel, 3); assert.equal(ui.view.systemVolumeRequest, undefined);
  ui.view.onPageHide(); assert.equal(f.listeners.size, 0); assert.equal(ui.view.systemVolumeState, undefined); assert.equal(ui.view.systemVolumePanelLevel, undefined);
});
test('a released volume swipe follows confirmed MEDIA levels without extending its one-second window', async () => {
  const time = clock(), f = rig(), { p, engine } = player(f); await h.settle();
  Object.assign(p, { state: 'paused', surfaceWidth: 800, surfaceHeight: 1280 });
  p.beginPan(650, 640); p.updatePan(0, -320);
  assert.equal(p.systemVolumeRequest, 12);
  assert.equal(p.displayIndicator, 'volume');
  assert.equal(p.displayPercent(), 46);
  p.endPan(); await time.tick(350);
  f.emit(12); assert.equal(p.displayPercent(), 80);
  await time.tick(649); assert.equal(p.displayIndicator, 'volume');
  f.emit(9); assert.equal(p.displayPercent(), 60);
  await time.tick(1); assert.equal(p.displayIndicator, '');
  f.emit(13); assert.equal(p.displayIndicator, ''); assert.equal(p.volume, 13 / 15);
  assert.deepEqual(engine, []); assert.equal(time.pending.size, 0);
});
test('missing volume acknowledgement keeps the last known level and cannot revive a hidden indicator', async () => {
  const time = clock(), f = rig(), { p } = player(f); await h.settle();
  Object.assign(p, { state: 'paused', surfaceWidth: 800, surfaceHeight: 1280 });
  p.beginPan(650, 640); p.updatePan(0, -320); p.endPan();
  await time.tick(999); assert.equal(p.displayPercent(), 46);
  await time.tick(1); assert.equal(p.displayIndicator, '');
  await time.tick(1000); assert.equal(p.systemVolumeIssue, true);
  assert.equal(p.displayIndicator, ''); assert.equal(p.systemVolumeRequest, undefined);
});
test('MEDIA acknowledgement after a new brightness swipe never steals the indicator', async () => {
  const time = clock(), f = rig(), { p } = player(f); await h.settle();
  Object.assign(p, { state: 'paused', surfaceWidth: 800, surfaceHeight: 1280,
    window: { brightness: .5, async setBrightness() { return true; } } });
  p.beginPan(650, 640); p.updatePan(0, -320); p.endPan(); await time.tick(450);
  p.beginPan(150, 640); p.updatePan(0, -320); await h.settle();
  f.emit(12); assert.equal(p.displayIndicator, 'brightness'); assert.equal(p.displayPercent(), 87);
  await time.tick(550); assert.equal(p.displayIndicator, 'brightness');
  p.cancelGesture(); assert.equal(p.displayIndicator, ''); assert.equal(time.pending.size, 0);
});
(async () => {
  for (const [name, run] of tests) {
    h.reset(); try { await run(); await h.settle(); console.log('PASS ' + name); }
    finally { for (const cleanup of cleanups.reverse()) cleanup(); cleanups = []; }
  }
  console.log(`${tests.length} system media volume tests passed. SDK fixtures do not prove actual device volume.`);
})().catch(error => { console.error(error); process.exitCode = 1; });
