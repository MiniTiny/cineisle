// Fixed Android decision table, real ArkTS services/files, and SDK-generated dialog callbacks.
// Native rendering and real transfer acceptance are recorded separately in .local.
const assert = require('node:assert/strict'), fs = require('node:fs');
const h = require('./feature-regression.test.cjs'), ui = require('./brand-forms.test.cjs');
const reference = require('./fixtures/download-choice-android.json');
const { AppService: A } = h.load('service/AppService.ets');
const { needsDownloadVersionChoice: needsChoice } = h.load('utils/DownloadSource.ts');
const tests = [], test = (name, fn) => tests.push([name, fn]);
const sources = () => [{ Id: 'A', Name: 'Original 4K', Container: 'mp4', Size: 100, MediaStreams: [] }, { Id: 'B', Name: 'Compatible 1080p', Container: 'mp4', Size: 100, MediaStreams: [] }];
const item = () => ({ ...h.film('choice-film'), CanDownload: true, MediaSources: sources() });
const settle = async () => { for (let i = 0; i < 12; i++) await new Promise(setImmediate); };
function page(props = {}) {
  const r = ui.render('Detail', { fixtureSession: h.session('a'), item: item(), loaded: true, busy: false, downloadSources: sources(), ...props });
  r.settings.sourcePreference = props.preferredDownloadName ?? '';
  r.settings.rememberDownloadSource = props.useDownloadDefaults ?? true;
  r.view.updateDownload(); return r;
}
const chooser = r => r.events.findLast(e => e[0] === 'downloadVersionDialog')?.[1];
const content = r => r.events.findLast(e => e[0] === 'customDialog')?.[1];
const writes = r => r.events.filter(e => ['download', 'removeDownload'].includes(e[0]));
for (const c of reference.cases) test('Android independent choice contract: ' + c.name, () => {
  const list = sources().slice(0, c.count);
  assert.equal(needsChoice(list, '', c.enabled, c.preference), c.choose);
  const r = page({ downloadSources: list, useDownloadDefaults: c.enabled, preferredDownloadName: c.preference });
  r.view.download(); assert.equal(!!chooser(r), c.choose); assert.equal(writes(r).length, 0);
  assert.equal(!!content(r), true);
  assert.equal(!!content(r).data.actions, !c.choose);
});
test('shared manual selection and legacy container matching retain compatibility', () => {
  assert.equal(needsChoice(sources(), 'B', false, ''), false);
  assert.equal(needsChoice([{ Id: 'A', Container: 'mkv' }, { Id: 'B', Container: 'mp4' }], '', true, 'mp4'), false);
  const r = page({ sourceId: 'B', useDownloadDefaults: false }); r.view.download();
  assert.equal(chooser(r), undefined); assert.equal(content(r).data.actions.length, 2);
});
test('choice closes first, downloads exact B once, and leaves playback selection unchanged', async () => {
  const r = page(); r.view.download(); const d = content(r); assert.ok(d);
  d.data.choose(1); d.data.choose(0); assert.equal(writes(r).length, 0); await settle();
  assert.deepEqual(writes(r), [['download', 'choice-film', 'B']]);
  assert.ok(r.events.findIndex(e => e[0] === 'closeCustomDialog') < r.events.findIndex(e => e[0] === 'download'));
  assert.equal(r.view.sourceId, ''); assert.equal(r.view.downloadChoiceId, 'B');
  await r.view.play(true); assert.equal(r.events.find(e => e[0] === 'detailPlayback')[2], '');
});
test('cancel is inert and invalidates even a retained selection callback', async () => {
  const r = page(); r.view.download(); const options = chooser(r); content(r).data.choose(-1); await settle();
  await options.onSelect('B'); assert.equal(writes(r).length, 0); assert.equal(r.view.downloadChoiceId, '');
});
for (const [name, change] of [
  ['hidden', r => r.view.onPageHide()], ['PIN', r => { r.view.locked = true; }],
  ['permission', r => { r.AppLock.permit = () => false; }], ['account', r => { r.AppService.client = {}; }],
  ['shared source changed', r => { r.view.sourceId = 'A'; }], ['catalog removed', r => { r.view.downloadSources = []; }],
  ['busy', r => { r.view.busy = true; }], ['deleted', r => { r.view.deleted = true; }]
]) test('pending version choice cannot write after ' + name, async () => {
  const r = page(); r.view.download(); const old = chooser(r); change(r); await old.onSelect('B'); assert.equal(writes(r).length, 0);
});
test('a newer presentation invalidates the old choice', async () => {
  const r = page(); r.view.download(); const old = chooser(r); r.view.download(); await old.onSelect('B');
  assert.equal(writes(r).length, 0); await chooser(r).onSelect('A'); assert.deepEqual(writes(r), [['download', 'choice-film', 'A']]);
});
test('record arriving during version choice cannot be duplicated or deleted', async () => {
  const r = page(); r.view.download(); r.AppService.downloads = [{ id: 'choice-film', item: item(), mediaSourceId: 'B', sourceName: 'Compatible 1080p', path: '/fixture/B', state: 'complete' }];
  await chooser(r).onSelect('B'); assert.equal(writes(r).length, 0); assert.equal(r.view.message, 'download_exists');
});
const compact = 'a'.repeat(32), alias = 'AAAAAAAA-AAAA-AAAA-AAAA-AAAAAAAAAAAA';
const saved = id => ({ id, item: { ...item(), Id: id }, mediaSourceId: 'B', path: '/fixture/' + id, state: 'complete' });
test('online detail finds a downloaded UUID alias and keeps source IDs exact', () => {
  const b = saved(compact);
  const r = page({ item: saved(alias).item, records: [b], sourceId: 'B' });
  assert.equal(r.view.record(), b); assert.equal(r.view.downloadRecord(), b);
  r.view.sourceId = 'A';
  assert.equal(r.view.record(), undefined); assert.equal(r.view.downloadRecord(), undefined);
});
test('a selected file takes precedence over an older duplicate with the same source', () => {
  const b = saved(compact), other = saved(alias);
  const r = page({ item: other.item, records: [other, b], sourceId: 'B', downloadPath: b.path, offlinePath: b.path });
  assert.equal(r.view.record(), b); assert.equal(r.view.downloadRecord(), b);
  assert.equal(r.view.playbackFilePath(), b.path);
  r.AppService.downloads = [other];
  assert.equal(r.view.downloadRecord(), undefined); assert.equal(r.view.playbackFilePath(), b.path);
});
test('pending actions lock only the same item and source across UUID aliases', () => {
  const b = saved(compact), other = saved(alias);
  const { view } = ui.render('Downloads', { visible: true, busy: false, records: [b, other] });
  const key = view.beginRecord(b);
  assert.equal(view.recordBusy(other), true);
  assert.equal(view.recordBusy({ ...other, mediaSourceId: 'b' }), false);
  view.finishRecord(key); assert.equal(view.recordBusy(other), false);
  const opaque = view.beginRecord(saved('Title'));
  assert.equal(view.recordBusy(saved('title')), false); view.finishRecord(opaque);
});
test('disabled reuse still targets the saved existing B record after reopening', () => {
  const b = { id: 'choice-film', item: item(), mediaSourceId: 'B', sourceName: 'Compatible 1080p', path: '/fixture/B', state: 'complete' };
  const r = page({ records: [b], useDownloadDefaults: false, preferredDownloadName: 'Compatible 1080p' });
  assert.equal(r.view.downloadRecord(), b); r.view.download(); assert.equal(chooser(r), undefined);
  r.AppService.downloads = []; r.view.updateDownload(); r.view.download(); assert.ok(chooser(r));
});
test('a partial success reports preference failure without suggesting task creation failed', async () => {
  const r = page(); r.AppService.download = async () => ({ preferenceSaved: false }); r.view.download(); await chooser(r).onSelect('B');
  assert.equal(r.view.message, 'download_choice_save_failed'); assert.equal(r.view.busy, false);
});
function nativeDialog(extra = {}) {
  const timers = [], events = [], contents = [], toasts = []; let closeFailure = extra.closeFailure;
  const prompt = { async openCustomDialog(c) { events.push('open'); if (extra.openGate) await extra.openGate.promise; if (extra.openFailure) throw Error('open failed'); },
    async closeCustomDialog(c) { events.push('close'); if (extra.closeGate) await extra.closeGate.promise; if (closeFailure) { closeFailure = false; throw Error('close failed'); } events.push('closed'); },
    showToast(v) { toasts.push(v.message); } };
  const platform = { context: { fp2px: v => v, vp2px: v => v, px2vp: v => v, getPromptAction: () => prompt },
    ComponentContent: class { constructor(c, builder, data) { this.data = data; this.disposed = 0; contents.push(this); builder(data); } dispose() { this.disposed++; } },
    setTimeout(fn) { timers.push(fn); return timers.length; } };
  const r = ui.render('Detail', { item: item(), loaded: true, downloadSources: sources(), dialogPlatform: platform });
  const choices = sources().map(s => ({ id: s.Id, label: s.Name, ordinal: s.Id })); let canceled = 0;
  const options = { owner: extra.owner, choices, onSelect: async id => events.push('select:' + id), onCancel: () => { canceled++; } };
  r.showDownloadVersionDialog(() => platform.context, options, 360, 740);
  return { ...r, choices, options, events, contents, toasts, canceled: () => canceled, flush() { while (timers.length) timers.shift()(); } };
}
test('SDK dialog snapshots values and callback; selection waits for native close and disposes once', async () => {
  const gate = h.deferred(), r = nativeDialog({ closeGate: gate }), d = r.contents[0];
  r.choices[1].id = 'changed'; r.options.onSelect = async () => assert.fail('replaced callback');
  d.data.choose(1); d.data.choose(-1); d.data.release(); assert.equal(r.events.some(e => e.startsWith('select:')), false);
  gate.resolve(); await settle(); d.data.release(); d.data.choose(0); r.flush();
  assert.deepEqual(r.events, ['open', 'close', 'closed', 'select:B']); assert.equal(d.disposed, 1); assert.equal(r.canceled(), 0);
});
test('owned chooser closes only after a late open and discards a retired selection', async () => {
  const owner = {}, openGate = h.deferred(), r = nativeDialog({ owner, openGate });
  const d = r.contents[0];
  owner.dismiss(); d.data.choose(1);
  assert.equal(owner.dismiss, undefined); assert.deepEqual(r.events, ['open']);
  openGate.resolve(); await settle(); r.flush();
  assert.deepEqual(r.events, ['open', 'close', 'closed']);
  assert.equal(d.disposed, 1); assert.equal(r.canceled(), 1);
});
test('retiring a chooser while native close fails retries cleanup without executing the action', async () => {
  const owner = {}, closeGate = h.deferred(), r = nativeDialog({ owner, closeGate, closeFailure: true });
  const d = r.contents[0];
  d.data.choose(1); owner.dismiss(); closeGate.resolve(); await settle(); r.flush();
  assert.deepEqual(r.events, ['open', 'close', 'close', 'closed']);
  assert.deepEqual(r.toasts, []); assert.equal(d.disposed, 1); assert.equal(r.canceled(), 1);
  assert.equal(owner.dismiss, undefined);
});
test('SDK outside dismissal cancels once and retained choice cannot execute', async () => {
  const r = nativeDialog(), d = r.contents[0]; d.data.release(); d.data.release(); d.data.choose(1); r.flush(); await settle();
  assert.equal(r.canceled(), 1); assert.equal(d.disposed, 1); assert.deepEqual(r.events, ['open']);
});
test('SDK close failure preserves an actionable dialog and does not execute a task', async () => {
  const r = nativeDialog({ closeFailure: true }), d = r.contents[0]; d.data.choose(1); await settle();
  assert.deepEqual(r.events, ['open', 'close']); assert.deepEqual(r.toasts, ['close failed']); assert.equal(d.disposed, 0);
  d.data.choose(1); await settle(); r.flush(); assert.deepEqual(r.events, ['open', 'close', 'close', 'closed', 'select:B']); assert.equal(d.disposed, 1);
});
test('SDK open failure cancels, releases, and retains the real platform error', async () => {
  const r = nativeDialog({ openFailure: true }); await settle(); r.flush();
  assert.deepEqual(r.toasts, ['open failed']); assert.equal(r.canceled(), 1); assert.equal(r.contents[0].disposed, 1);
});
for (const [width, height, scale] of [[320, 640, 1], [360, 740, 2], [760, 280, 1], [760, 280, 2]]) test(`SDK choices including cancel remain scrollable ${width}/${height}/${scale}`, () => {
  const choices = Array.from({ length: 30 }, (_, i) => ({ id: '' + i, label: 'A long version name '.repeat(12), ordinal: 'Version ' + (i + 1) }));
  const r = ui.render('DownloadVersionDialog', { data: { choices, width, height, choose() {}, release() {} } }, scale), nodes = ui.flat(r.roots);
  const scroll = nodes.find(n => n.attrs.id?.[0] === 'CineIsleDownloadVersionDialog'); assert.equal(scroll.type, 'Scroll');
  const descendants = ui.flat(scroll.children), buttons = descendants.filter(n => n.type === 'Button'); assert.equal(buttons.length, 31);
  assert.ok(buttons.slice(0, 30).every(n => n.attrs.constraintSize[0].minHeight >= 40));
  for (const n of descendants.filter(n => n.type === 'Text' && n.args[0] === choices[0].label)) assert.equal(n.attrs.maxLines, undefined);
  assert.ok(descendants.some(n => n.type === 'Text' && n.args[0] === 'app.string.cancel'));
});
for (const agent of [false, true]) for (const enabled of [false, true]) test(`real service always saves admitted B agent=${agent} reuse=${enabled}`, async () => {
  const b = service(agent, enabled); const outcome = await A.download(item(), 'B');
  assert.equal(outcome.preferenceSaved, true); assert.equal(A.experience.snapshot().sourcePreference, 'Compatible 1080p');
  assert.equal(A.local.experience().rememberDownloadSource, enabled); assert.equal(A.local.downloads()[0].mediaSourceId, 'B');
  assert.equal(b.made.length, 1);
});
function service(agent = false, enabled = false, hooks = {}) {
  h.reset(); require('./download-platform.cjs').install(h.platform);
  const f = require('./download-contract-fixture.cjs');
  const b = f.backend(agent, { playbackInfo: async () => ({ MediaSources: sources() }), ...hooks });
  A.experience.update(s => { s.rememberDownloadSource = enabled; s.sourcePreference = 'Original 4K'; }); return b;
}
for (const agent of [false, true]) test('real preference rename failure keeps admitted task and terminal callbacks agent=' + agent, async () => {
  const b = service(agent), io = h.platform.get('@ohos.file.fs'), rename = io.renameSync;
  let outcome; io.renameSync = (a, dest) => { if (dest.endsWith('/experience.json')) throw Error('preference disk unavailable'); return rename(a, dest); };
  try { outcome = await A.download(item(), 'B'); } finally { io.renameSync = rename; }
  assert.equal(outcome.preferenceSaved, false); assert.equal(A.experience.snapshot().sourcePreference, 'Original 4K');
  assert.equal(b.made.length, 1); assert.deepEqual(Object.keys(b.made[0].handlers), agent ? ['progress', 'completed', 'failed', 'pause', 'resume', 'wait'] : ['progress', 'complete', 'pause', 'fail']);
  await b.emit(b.made[0], agent ? 'completed' : 'complete', 100);
  assert.equal(A.downloads[0].state, 'complete'); assert.equal(A.local.downloads()[0].state, 'complete'); assert.ok(fs.existsSync(A.downloads[0].path));
});
test('full successful source name is retained even when record label is capped', async () => {
  const longName = 'Version '.repeat(70), b = service(false, false, { playbackInfo: async () => ({ MediaSources: [{ ...sources()[1], Name: longName }] }) });
  await A.download(item(), 'B'); assert.equal(A.experience.snapshot().sourcePreference, longName); assert.equal(A.downloads[0].sourceName.length, 256); assert.equal(b.made.length, 1);
});
for (const phase of ['permission', 'source', 'native']) test('rejected admission does not save choice: ' + phase, async () => {
  const b = service(false, false, phase === 'native' ? { create: async () => { throw Error('native create failed'); } } : {});
  await assert.rejects(A.download({ ...item(), CanDownload: phase !== 'permission' }, phase === 'source' ? 'missing' : 'B'));
  assert.equal(A.experience.snapshot().sourcePreference, 'Original 4K'); assert.equal(A.downloads.length, 0); assert.equal(b.made.length, 0);
});
test('old disabled-reuse file reads unchanged and exposes saved choice', () => {
  service(); const file = A.local.directory + '/experience.json', before = fs.readFileSync(file, 'utf8');
  const { ExperienceStore } = h.load('service/ExperienceStore.ets'), cold = new ExperienceStore(A.local);
  assert.equal(cold.snapshot().rememberDownloadSource, false); assert.equal(cold.snapshot().sourcePreference, 'Original 4K'); assert.equal(fs.readFileSync(file, 'utf8'), before);
});
function setting(r, key) {
  return ui.flat(r.roots).find(n => n.type === 'Checkbox' && n.attrs.accessibilityText?.[0] === 'app.string.' + key).attrs.onChange[0];
}
function redrawSettings(r) { r.roots.length = 0; r.view.initialRender(); }
function clearSource(r) { ui.button(r, 'clear_source_preference').attrs.onClick[0](); }
test('settings toggle, offline save, and clear change only their own fields from the latest store', () => {
  const r = ui.render('Settings', { deviceVisible: true, preference: 'stale A', fixtureSession: h.session('a') });
  Object.assign(r.settings, { sourcePreference: 'new B', offline: false, rememberDownloadSource: true, downloadMobile: true });
  setting(r, 'remember_source')(false); redrawSettings(r); assert.equal(r.settings.sourcePreference, 'new B'); assert.equal(r.view.preference, 'new B'); assert.equal(r.settings.offline, false);
  setting(r, 'offline_mode')(true); assert.equal(r.settings.offline, true); assert.equal(r.settings.sourcePreference, 'new B'); assert.equal(r.settings.rememberDownloadSource, false);
  clearSource(r); assert.equal(r.settings.sourcePreference, ''); assert.equal(r.settings.rememberDownloadSource, false); assert.equal(r.settings.downloadMobile, true);
});
for (const [name, change] of [['hidden', r => { r.view.deviceVisible = false; }], ['PIN', r => { r.view.locked = true; }], ['permit', r => { r.AppLock.permit = () => false; }], ['account', r => { r.AppService.client = {}; }]]) test('stale settings cannot write download preferences: ' + name, () => {
  const r = ui.render('Settings', { deviceVisible: true, fixtureSession: h.session('a') });
  const toggle = setting(r, 'offline_mode'), before = JSON.stringify(r.settings); change(r);
  setting(r, 'remember_source')(false); clearSource(r); toggle(true); assert.equal(JSON.stringify(r.settings), before);
});
test('failed settings write restores the toggle and preserves clear choice state', () => {
  const r = ui.render('Settings', { deviceVisible: true, remember: true, preference: 'B', fixtureSession: h.session('a') });
  r.settings.sourcePreference = 'B';
  r.AppService.experience.update = () => { throw Error('disk failed'); };
  setting(r, 'remember_source')(false); assert.equal(r.view.remember, true); assert.equal(r.view.downloadMessage, 'disk failed');
  redrawSettings(r);
  clearSource(r); assert.equal(r.view.preference, 'B'); assert.equal(r.view.downloadMessage, 'disk failed');
});
if (require.main === module) (async () => { for (const [name, fn] of tests) { await fn(); console.log('PASS ' + name); } console.log(`${tests.length} download choice flow regressions passed. SDK/file fixtures; native UI and real Jellyfin remain separate.`); })().catch(e => { console.error(e); process.exitCode = 1; });
module.exports = tests;
