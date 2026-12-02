// Real preference/window coordinator; explicit platform fixtures, no native color-mode claim.
const assert = require('node:assert/strict'), fs = require('node:fs'), path = require('node:path');
const h = require('./feature-regression.test.cjs');
const prefs = require('./preferences-platform.cjs').install(h.platform, h.directory);
const { AppearancePreferences: A } = h.load('service/AppearancePreferences.ets');
const { AppearanceOptions } = h.load('utils/Appearance.ts');
const { WallpaperColors } = h.load('service/WallpaperColors.ets');
const tests = [], test = (name, run) => tests.push([name, run]);
let main, calls, gate, fail;
function reset() {
  A.ticket?.cancel(); A.source.stop(); h.reset(); prefs.reset();
  fs.rmSync(path.join(h.directory, 'appearance_options.fixture.json'), { force: true });
  Object.assign(A, { context: undefined, main: undefined, epoch: 0, store: undefined, writes: Promise.resolve(), raw: '', value: new AppearanceOptions(), colors: undefined, source: new WallpaperColors(), ticket: undefined, visible: true, refreshing: false, refreshAgain: false, updateQueued: false, systemIsLight: false, systemKnown: true, themeQueued: false, appliedPalette: undefined, issue: '' });
  calls = []; gate = undefined; fail = 0;
  main = { setWindowBackgroundColor(color) { calls.push(['background', color]); }, async setWindowSystemBarProperties(value) { calls.push(['bars', value]); if (gate) await gate; if (fail-- > 0) throw Error('bars'); } };
  for (const key of ['cineIslePalette', 'cineIslePaletteStatus', 'cineIsleAmoled', 'cineIsleExtraInfo']) AppStorage.values.delete(key);
}
const value = theme => ({ amoled: true, extraInfo: true, dynamicColors: false, theme });
const ready = () => A.attach(h.context, main), tick = () => new Promise(setImmediate);
const drain = async () => { for (let i = 0; i < 4; i++) { await tick(); await A.writes; } };
const palette = () => AppStorage.values.get('cineIslePalette');
const disk = () => JSON.parse(JSON.parse(fs.readFileSync(path.join(h.directory, 'appearance_options.fixture.json'), 'utf8')).settings_v1);
test('explicit light persists before publication and retains latent AMOLED preference', async () => {
  await ready(); const pending = h.deferred(); gate = pending.promise;
  const save = A.save(value('light'), () => true); await tick();
  assert.equal(palette().light, false); assert.equal(calls.at(-1)[1].statusBarContentColor, '#17303D');
  pending.resolve(); await save;
  assert.equal(palette().light, true); assert.equal(AppStorage.values.get('cineIsleAmoled'), false);
  assert.equal(AppStorage.values.get('cineIsleExtraInfo'), true); assert.deepEqual(disk(), value('light'));
});
test('unknown actual OS mode cannot be reported as successfully applied system following', async () => {
  await ready(); A.systemKnown = false; const old = palette();
  await assert.rejects(() => A.save(value('system'), () => true), /appearance_save_failed/);
  assert.equal(palette(), old); assert.equal(A.snapshot().theme, undefined);
  A.systemChanged(false); await drain(); assert.equal(A.systemKnown, true);
  await A.save(value('system'), () => true); assert.equal(palette().light, false);
});
test('system changes alter effective light and AMOLED flags without rewriting preferences', async () => {
  await ready(); await A.save(value('system'), () => true); assert.equal(AppStorage.values.get('cineIsleAmoled'), true);
  const writes = prefs.state.calls.length;
  A.systemChanged(true); await drain(); assert.equal(palette().light, true); assert.equal(AppStorage.values.get('cineIsleAmoled'), false);
  A.systemChanged(false); await drain(); assert.equal(palette().light, false); assert.equal(AppStorage.values.get('cineIsleAmoled'), true);
  assert.equal(calls.at(-1)[1].statusBarColor, '#000000'); assert.equal(prefs.state.calls.length, writes);
});
test('explicit themes ignore OS changes without redundant native mutations', async () => {
  await ready(); await A.save(value('dark'), () => true); const count = calls.length;
  A.systemChanged(true); await drain(); assert.equal(calls.length, count); assert.equal(palette().light, false);
  await A.save(value('light'), () => true); const lightCount = calls.length;
  A.systemChanged(false); await drain(); assert.equal(calls.length, lightCount); assert.equal(palette().light, true);
});
test('cold reconstruction recovers explicit light, flags and existing record format', async () => {
  await ready(); await A.save(value('light'), () => true);
  A.store = undefined; A.value = new AppearanceOptions(); A.appliedPalette = undefined; prefs.state.instances.clear();
  await ready(); assert.deepEqual(A.snapshot(), value('light')); assert.equal(palette().light, true); assert.equal(disk().theme, 'light');
});
test('a mode change during preference flush resolves the committed system choice with the newest mode', async () => {
  await ready(); const pending = h.deferred(); prefs.state.flushWait = pending.promise;
  const save = A.save(value('system'), () => true); await tick(); A.systemChanged(true); pending.resolve();
  await save; await drain(); assert.equal(palette().light, true); assert.equal(calls.at(-1)[1].statusBarContentColor, '#17303D');
});
test('configuration bursts coalesce while an older native result remains in flight', async () => {
  await ready(); await A.save(value('system'), () => true);
  const pending = h.deferred(); gate = pending.promise; calls = [];
  A.systemChanged(true); await tick();
  for (let i = 0; i < 100; i++) A.systemChanged(i % 2 === 1);
  A.systemChanged(false); pending.resolve(); await drain();
  assert.equal(palette().light, false); assert.equal(calls.at(-1)[1].statusBarColor, '#000000'); assert.ok(calls.length <= 4);
});
test('a cancelled save restores both durable theme and actual prior native colors', async () => {
  await ready(); await A.save(value('dark'), () => true); const old = palette();
  const pending = h.deferred(); gate = pending.promise; let allowed = true;
  const save = A.save(value('light'), () => allowed); await tick(); allowed = false; pending.resolve();
  await assert.rejects(save, /appearance_cancelled/); assert.deepEqual(disk(), value('dark')); assert.equal(palette(), old);
  assert.equal(calls.at(-1)[1].statusBarColor, '#000000');
});
test('configuration failures restore confirmed old pixels and remain retryable on foreground', async () => {
  await ready(); await A.save(value('system'), () => true); const old = palette();
  fail = 1; A.systemChanged(true); await drain(); assert.equal(palette(), old); assert.equal(calls.at(-1)[1].statusBarColor, '#000000');
  assert.equal(A.issue, 'appearance_unavailable'); A.background(); A.foreground(); await drain();
  assert.equal(palette().light, true); assert.equal(A.issue, '');
});
test('a detached owner cannot publish a late system-theme response', async () => {
  await ready(); await A.save(value('system'), () => true); const old = palette();
  const pending = h.deferred(); gate = pending.promise; A.systemChanged(true); await tick(); A.detach(main); pending.resolve();
  await drain(); assert.equal(palette(), old);
});
test('background mode changes defer native writes until foreground reconciliation', async () => {
  await ready(); await A.save(value('system'), () => true); A.background(); const count = calls.length;
  A.systemChanged(true); await drain(); assert.equal(calls.length, count); A.foreground(); await drain(); assert.equal(palette().light, true);
});
(async () => { for (const [name, run] of tests) { reset(); await run(); console.log('PASS ' + name); } A.source.stop(); console.log(`${tests.length} app theme controller regressions passed. Actual OS changes and native WithTheme widgets remain separate acceptance.`); })().catch(error => { console.error(error); process.exitCode = 1; });
