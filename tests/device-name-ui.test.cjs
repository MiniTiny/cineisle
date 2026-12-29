const assert = require('node:assert/strict');
const fs = require('node:fs'), h = require('./feature-regression.test.cjs');
const { render, flat, button } = require('./brand-forms.test.cjs');
const tests = [], test = (name, fn) => tests.push([name, fn]);
function page(props = {}, scale = 1) {
  const f = render('Settings', { fixtureSession: { ...h.session('settings'), deviceId: 'device' }, deviceVisible: true, deviceLoaded: true, deviceSaved: 'Old room', deviceDraft: 'New room', ...props }, scale);
  f.view.ownerClient = f.AppService.client; return f;
}
const field = f => flat(f.roots).find(n => n.type === 'TextInput' && n.attrs.accessibilityText?.[0] === 'app.string.device_name_label');
for (const [width, height, scale] of [[320, 700, 1], [320, 700, 2], [760, 360, 1], [760, 360, 2]]) test(`device settings ${width}x${height}vp/${scale}x scroll with existing settings`, () => {
  const f = page({ viewportWidth: width, viewportHeight: height }, scale); const nodes = flat(f.roots);
  assert.equal(nodes.filter(n => n.type === 'Scroll').length, 1); assert.equal(field(f).attrs.maxLength[0], 64); assert.equal(field(f).attrs.type[0], 0);
  for (const key of ['device_name_refresh', 'device_name_save', 'lock_save', 'player_save_steps']) assert.ok(button(f, key));
  assert.ok(nodes.some(n => n.type === 'Text' && n.args[0] === 'app.string.device_name_label'));
});
test('save callback runs guarded POST then confirmation without saving account preferences', async () => {
  const f = page(); const calls = [];
  f.AppService.client.updateDeviceName = async (name, admit) => { assert.equal(admit(), true); calls.push(['POST', name]); };
  f.AppService.client.deviceName = async admit => { assert.equal(admit(), true); calls.push(['GET']); return 'New room'; };
  await button(f, 'device_name_save').attrs.onClick[0](); assert.deepEqual(calls, [['POST', 'New room'], ['GET']]);
  assert.equal(f.view.deviceLoaded, true); assert.equal(f.view.deviceSaved, 'New room'); assert.equal(f.view.deviceMessage, 'device_name_saved');
  assert.ok(!f.events.some(e => e[0] === 'save'));
});
test('refresh callback replaces the draft only with a confirmed remote value', async () => {
  const f = page({ deviceLoaded: false }); f.AppService.client.deviceName = async () => 'Remote room';
  await button(f, 'device_name_refresh').attrs.onClick[0](); assert.equal(f.view.deviceDraft, 'Remote room'); assert.equal(f.view.deviceLoaded, true);
});
for (const props of [{ deviceBusy: true }, { offline: true }, { deviceLoaded: false }]) test('write and input are disabled for ' + JSON.stringify(props), () => {
  const f = page(props); assert.equal(field(f).attrs.enabled[0], false); assert.equal(button(f, 'device_name_save').attrs.enabled[0], false);
});
test('a failed or unconfirmed request never presents a confirmed-current-name label', () => {
  const f = page({ deviceLoaded: false, deviceMessage: 'permission_denied' }); const nodes = flat(f.roots);
  assert.ok(nodes.some(n => n.type === 'Text' && n.args[0] === 'app.string.device_name_unknown'));
  assert.ok(!nodes.some(n => n.type === 'Text' && n.args[0] === 'app.string.device_name_current'));
  assert.equal(button(f, 'device_name_refresh').attrs.enabled[0], true);
});
test('offline preference callback invalidates a pending device response', () => {
  const f = page({ deviceBusy: true }); const revision = f.view.deviceRevision;
  flat(f.roots).find(n => n.type === 'Checkbox' && n.attrs.accessibilityText[0] === 'app.string.offline_mode').attrs.onChange[0](true);
  assert.equal(f.view.deviceLoaded, false); assert.equal(f.view.deviceBusy, false); assert.ok(f.view.deviceRevision > revision);
});
const offlineBox = f => flat(f.roots).find(n => n.type === 'Checkbox' &&
  n.attrs.accessibilityText?.[0] === 'app.string.offline_mode');
function redraw(f) {
  f.roots.length = 0;
  f.view.initialRender();
  return offlineBox(f);
}
const { LocalStore } = h.load('service/LocalStore.ets');
const { ExperienceStore } = h.load('service/ExperienceStore.ets');
let serial = 0;
function account(offline = false) {
  const session = h.session('offline-' + ++serial);
  const local = new LocalStore(h.context, session), store = new ExperienceStore(local);
  store.update(state => {
    state.offline = offline;
    state.sourcePreference = '原画 🎞️';
    state.pending.push({ id: 'film', field: 'favorite', value: true, revision: 500, item: h.film('film') });
  });
  const f = page({ fixtureSession: session, experienceStore: store, offline, locked: false });
  const cold = () => new ExperienceStore(new LocalStore(h.context, session)).snapshot();
  return Object.assign(f, { local, store, cold });
}
for (const previous of [false, true]) for (const failure of ['rename', 'short write']) {
  test('offline preference preserves the account file and supports retry after ' + failure + ' from ' + previous, () => {
    const f = account(previous), path = f.local.directory + '/experience.json';
    const raw = fs.readFileSync(path), revision = f.view.deviceRevision;
    const io = h.platform.get('@ohos.file.fs'), rename = io.renameSync, write = io.writeSync;
    const saved = [];
    f.store.changed = next => saved.push(next.offline);
    assert.equal(f.cold().pending.length, 1);
    if (failure === 'rename') {
      io.renameSync = (src, dst) => { if (dst === path) throw Error('offline rename failed'); return rename(src, dst); };
    } else {
      io.writeSync = (fd, data) => write(fd, Buffer.from(data).subarray(0, -1));
    }
    const old = offlineBox(f).attrs.onChange[0];
    try { old(!previous); } finally { io.renameSync = rename; io.writeSync = write; }
    assert.deepEqual(fs.readFileSync(path), raw, 'incomplete account write must not replace the file');
    assert.equal(f.view.offline, previous, 'offline display must follow the committed value');
    assert.equal(f.view.deviceRevision, revision);
    assert.deepEqual(saved, []);
    const fresh = redraw(f);
    assert.equal(fresh.attrs.select[0], previous);
    const message = failure === 'rename' ? 'offline rename failed' : 'sync_cache_write_failed';
    assert.ok(flat(f.roots).some(n => n.type === 'Text' && n.args[0] === message));
    fresh.attrs.onChange[0](!previous);
    assert.equal(redraw(f).attrs.select[0], !previous);
    assert.ok(!flat(f.roots).some(n => n.type === 'Text' && n.args[0] === message));
    assert.deepEqual(saved, [!previous]);
    assert.deepEqual(JSON.parse(JSON.stringify(f.cold())), { ...JSON.parse(raw), offline: !previous });
  });
}
for (const [name, invalidate] of [
  ['hidden', f => f.view.onPageHide()],
  ['returned', f => { f.view.onPageHide(); f.view.deviceVisible = true; }],
  ['PIN round trip', f => { f.view.locked = true; f.view.deviceLockChanged(); f.view.locked = false; f.view.deviceLockChanged(); }],
  ['permission', f => { f.AppLock.permit = () => false; }],
  ['session replacement', f => { f.AppService.client.session = { ...f.AppService.client.session }; }],
  ['new token', f => { f.AppService.client.session.token += 'x'; }],
  ['new server', f => { f.AppService.client.session.server = 'https://another.invalid'; }],
  ['store replacement', f => { f.AppService.experience = account().store; }]
]) test('old offline control is inert after ' + name, () => {
  const f = account(), toggle = offlineBox(f).attrs.onChange[0];
  invalidate(f);
  const revision = f.view.deviceRevision;
  toggle(true);
  assert.equal(f.store.snapshot().offline, false);
  assert.equal(f.AppService.experience.snapshot().offline, false);
  assert.equal(f.view.offline, false);
  assert.equal(f.view.deviceRevision, revision);
});
test('a completed offline round trip rejects the first control even when the saved value matches again', () => {
  const f = account(), first = offlineBox(f).attrs.onChange[0];
  first(true);
  assert.equal(f.cold().offline, true);
  redraw(f).attrs.onChange[0](false);
  first(true);
  assert.equal(f.cold().offline, false);
  assert.equal(f.view.offline, false);
});
test('a different locked snapshot wins without a duplicate write or pending edit loss', () => {
  const f = account(), old = offlineBox(f).attrs.onChange[0];
  f.store.update(next => { next.offline = true; next.favoriteQuery = 'changed from another page'; });
  const revision = f.local.experienceRevision;
  old(true);
  assert.equal(f.view.offline, true);
  assert.equal(f.local.experienceRevision, revision);
  assert.equal(f.cold().favoriteQuery, 'changed from another page');
  assert.equal(f.cold().pending.length, 1);
});
test('going offline invalidates the pending device read even after returning online', async () => {
  const f = account(), pending = h.deferred();
  f.AppService.client.deviceName = () => pending.promise;
  const read = button(f, 'device_name_refresh').attrs.onClick[0]();
  assert.equal(f.view.deviceBusy, true);
  offlineBox(f).attrs.onChange[0](true);
  assert.equal(redraw(f).attrs.select[0], true);
  assert.equal(field(f).attrs.enabled[0], false);
  redraw(f).attrs.onChange[0](false);
  pending.resolve('Expired name'); await read;
  assert.notEqual(f.view.deviceSaved, 'Expired name');
  assert.equal(f.view.deviceLoaded, false);
  f.AppService.client.deviceName = async () => 'Current name';
  await button(f, 'device_name_refresh').attrs.onClick[0]();
  assert.equal(f.view.deviceSaved, 'Current name');
});
test('a file lock close error after commit leaves the checkbox on the value seen at cold start', () => {
  const f = account(), io = h.platform.get('@ohos.file.fs'), close = io.closeSync, rename = io.renameSync;
  let renamed = false;
  io.renameSync = (src, dst) => {
    rename(src, dst);
    if (dst === f.local.directory + '/experience.json') renamed = true;
  };
  io.closeSync = file => {
    close(file);
    if (renamed) throw Error('lock close failed after rename');
  };
  try { offlineBox(f).attrs.onChange[0](true); }
  finally { io.closeSync = close; io.renameSync = rename; }
  assert.equal(renamed, true);
  assert.equal(f.cold().offline, true);
  assert.equal(redraw(f).attrs.select[0], true);
  assert.ok(flat(f.roots).some(n => n.type === 'Text' && n.args[0] === 'lock close failed after rename'));
});
test('returning to Settings reads the account before deciding whether to contact the server', async () => {
  const f = account(), first = offlineBox(f).attrs.onChange[0], requests = [];
  for (const other of ['loadAppearance','loadLanguage','loadMediaLanguages','loadNetworkDraft','loadPosters','loadEngine']) {
    f.view[other] = () => {};
  }
  f.AppService.client.deviceName = async () => { requests.push('GET'); return 'Reconnected'; };
  f.view.onPageHide(); f.store.update(s => { s.offline = true; });
  f.view.onPageShow();
  assert.equal(redraw(f).attrs.select[0], true);
  assert.deepEqual(requests, []);
  f.view.onPageHide(); f.store.update(s => { s.offline = false; });
  f.view.onPageShow(); await Promise.resolve();
  assert.equal(redraw(f).attrs.select[0], false);
  assert.deepEqual(requests, ['GET']);
  first(true); assert.equal(f.cold().offline, false);
});
(async () => { for (const [name, fn] of tests) { await fn(); console.log('PASS ' + name); }
  console.log(`${tests.length} device name UI regressions passed. SDK callbacks do not prove native layout or actual server authorization.`);
})().catch(e => { console.error(e); process.exitCode = 1; });
