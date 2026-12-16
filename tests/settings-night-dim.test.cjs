// Independent fixed-phone settings contract; SDK trees and real isolated metadata do not prove native rendering.
const assert = require('node:assert/strict');
const h = require('./feature-regression.test.cjs');
const forms = require('./brand-forms.test.cjs');
const { LocalStore } = h.load('service/LocalStore.ets');
const { ExperienceStore } = h.load('service/ExperienceStore.ets');
const { playerOptions } = h.load('utils/PlayerOptions.ts');
const tests = [], test = (name, action) => tests.push([name, action]);
let serial = 0;
function store(opacity) {
  const local = new LocalStore(h.context, { serverId: 'night-settings', userId: 'user-' + ++serial });
  const value = new ExperienceStore(local);
  if (opacity !== undefined) value.update(next => { next.playerUi = playerOptions(next.playerUi); next.playerUi.dimOpacity = opacity; });
  return { value, local };
}
function settings(value, props = {}, scale = 1) {
  const options = playerOptions(value.snapshot().playerUi);
  return forms.render('Settings', { deviceVisible: true, playerUi: options, dimDraft: options.dimOpacity, experienceStore: value, ...props }, scale);
}
const slider = f => forms.flat(f.roots).find(n => n.type === 'Slider' && n.attrs.accessibilityText?.[0] === 'app.string.player_dim_opacity');
function group(f) { return forms.flat(f.roots).find(n => n.type === 'Column' && n.children.includes(slider(f))); }
const save = f => forms.flat([group(f)]).find(n => n.type === 'Button');
const plain = value => JSON.parse(JSON.stringify(value));
for (const [width, height, scale] of [[320, 640, 1], [360, 740, 2], [760, 280, 1], [760, 280, 2]]) test(`preplay native-slider contract at ${width}/${height}/${scale}`, () => {
  const { value } = store(), f = settings(value, { viewportWidth: width, viewportHeight: height }, scale), s = slider(f);
  assert.ok(s); assert.deepEqual(plain(s.args[0]), { value: 60, min: 10, max: 90, step: 5 });
  assert.equal(s.attrs.width[0], '100%'); assert.equal(s.attrs.enabled[0], true);
  assert.ok(forms.flat(forms.flat(f.roots).find(n => n.type === 'Scroll').children).includes(s));
  assert.equal(save(f).attrs.enabled[0], false); assert.equal(save(f).attrs.accessibilityText[0], 'app.string.save');
});
test('moving the settings slider is a draft until its own Save is pressed', () => {
  const { value } = store(), f = settings(value), before = plain(value.snapshot());
  slider(f).attrs.onChange[0](85); assert.equal(f.view.dimDraft, .85); assert.deepEqual(plain(value.snapshot()), before);
  save(f).attrs.onClick[0](); assert.equal(value.snapshot().playerUi.dimOpacity, .85); assert.equal(f.view.playerUi.dimOpacity, .85);
  assert.equal(save(settings(value)).attrs.enabled[0], false);
});
test('both fixed bounds are saved through the actual atomic store', () => {
  const { value } = store(), f = settings(value);
  for (const percent of [10, 90]) { slider(f).attrs.onChange[0](percent); save(f).attrs.onClick[0](); assert.equal(value.snapshot().playerUi.dimOpacity, percent / 100); }
});
test('every fixed five-percent slider option is accepted without changing other preferences', () => {
  const { value } = store(); value.update(next => { next.favoriteQuery = 'keep'; next.playerUi = playerOptions(next.playerUi); next.playerUi.back = 12000; });
  const f = settings(value), before = plain(value.snapshot());
  for (let p = 10; p <= 90; p += 5) { slider(f).attrs.onChange[0](p); save(f).attrs.onClick[0](); const actual = plain(value.snapshot()); actual.playerUi.dimOpacity = before.playerUi.dimOpacity; assert.deepEqual(actual, before); }
});
test('opening an old one-percent Player value preserves its exact stored value', () => {
  const { value, local } = store(.37), fs = require('node:fs'), path = local.directory + '/experience.json', raw = fs.readFileSync(path, 'utf8');
  const f = settings(value); assert.equal(slider(f).args[0].value, 37); assert.equal(f.view.dimDraft, .37); assert.equal(save(f).attrs.enabled[0], false);
  f.view.onPageHide(); assert.equal(fs.readFileSync(path, 'utf8'), raw);
});
test('a newly constructed local store restores the saved value and keeps it account scoped', () => {
  const { value, local } = store(), f = settings(value); slider(f).attrs.onChange[0](75); save(f).attrs.onClick[0]();
  const restored = new ExperienceStore(new LocalStore(h.context, { serverId: 'night-settings', userId: 'user-' + serial }));
  assert.equal(restored.snapshot().playerUi.dimOpacity, .75); assert.equal(settings(restored).view.dimDraft, .75);
  const other = store(); assert.equal(playerOptions(other.value.snapshot().playerUi).dimOpacity, .6); assert.notEqual(other.local.directory, local.directory);
});
test('save merges the latest durable player fields and leaves seek drafts alone', () => {
  const { value } = store(), f = settings(value, { seekBack: 'bad unfinished', seekForward: 'also unfinished' });
  slider(f).attrs.onChange[0](80); value.update(next => { next.playerUi = playerOptions(next.playerUi); next.playerUi.zoom = false; next.playerUi.forward = 27000; });
  save(f).attrs.onClick[0](); const actual = value.snapshot().playerUi;
  assert.equal(actual.zoom, false); assert.equal(actual.forward, 27000); assert.equal(actual.dimOpacity, .8); assert.equal(f.view.seekBack, 'bad unfinished'); assert.equal(f.view.seekForward, 'also unfinished');
});
test('failure of the actual atomic rename preserves the old durable value and draft for retry', () => {
  const { value, local } = store(.4), f = settings(value), fs = require('node:fs'), raw = fs.readFileSync(local.directory + '/experience.json', 'utf8');
  slider(f).attrs.onChange[0](85); const io = h.platform.get('@ohos.file.fs'), rename = io.renameSync;
  io.renameSync = (from, to) => { if (to === local.directory + '/experience.json') throw Error('injected night rename failure'); return rename(from, to); };
  try { save(f).attrs.onClick[0](); } finally { io.renameSync = rename; }
  assert.equal(fs.readFileSync(local.directory + '/experience.json', 'utf8'), raw); assert.equal(f.view.playerUi.dimOpacity, .4); assert.equal(f.view.dimDraft, .85); assert.equal(f.view.dimMessage, 'injected night rename failure');
  save(f).attrs.onClick[0](); assert.equal(value.snapshot().playerUi.dimOpacity, .85); assert.equal(f.view.dimMessage, '');
});
for (const [name, change] of [
  ['page hidden', f => f.view.onPageHide()],
  ['PIN locked', f => { f.view.locked = true; f.view.deviceLockChanged(); }],
  ['account replaced', f => { f.AppService.client = { session: { userId: 'new-user' } }; }],
  ['permit denied', f => { f.AppLock.permit = () => false; }]
]) test('stale slider and Save cannot write after ' + name, () => {
  const { value } = store(.3), f = settings(value); slider(f).attrs.onChange[0](80); change(f); const draft = f.view.dimDraft;
  slider(f).attrs.onChange[0](90); save(f).attrs.onClick[0](); assert.equal(f.view.dimDraft, draft); assert.equal(value.snapshot().playerUi.dimOpacity, .3);
  if (['page hidden', 'PIN locked'].includes(name)) assert.equal(draft, .3);
});
test('invalid external slider values and direct saves do not clamp into a durable preference', () => {
  const { value } = store(.4), f = settings(value);
  for (const percent of [NaN, Infinity, -Infinity, 0, 9, 91, 100]) { slider(f).attrs.onChange[0](percent); assert.equal(f.view.dimDraft, .4); f.view.dimDraft = percent / 100; f.view.saveDim(); assert.equal(value.snapshot().playerUi.dimOpacity, .4); f.view.dimDraft = .4; }
});
test('saving another player preference cannot accidentally commit the opacity draft', () => {
  const { value } = store(.3), f = settings(value); slider(f).attrs.onChange[0](80); f.view.savePlayer('zoom', false);
  assert.equal(value.snapshot().playerUi.dimOpacity, .3); assert.equal(value.snapshot().playerUi.zoom, false); assert.equal(f.view.dimDraft, .8);
});
test('the real next Player reads the saved opacity without activating night mode', async () => {
  const { value } = store(.75), ph = require('./player-regression.test.cjs'), previous = ph.AppService.experience;
  ph.AppService.experience = value; ph.setRoute(ph.route()); const p = new ph.Player();
  try { p.aboutToAppear(); assert.equal(p.dimOpacity, .75); assert.equal(p.night, false); }
  finally { p.aboutToDisappear(); await ph.settle(); ph.AppService.experience = previous; }
});
test('the existing Player opacity editor retains one-percent steps and legacy values', () => {
  const f = forms.render('Player', { options: true, dimOpacity: .37 }), s = forms.flat(f.roots).find(n => n.type === 'Slider' && n.attrs.accessibilityText?.[0] === 'app.string.player_dim_opacity');
  assert.ok(s); assert.deepEqual(plain(s.args[0]), { value: 37, min: 10, max: 90, step: 1 });
});
test('SDK Save props subscribe to the draft even when first mounted before page Show', () => {
  const { value } = store(), f = settings(value, { deviceVisible: false });
  const nativeButton = save(f), component = f.childViews.find(child => child.onSelect === nativeButton.attrs.onClick[0]);
  assert.equal(typeof component.paramsGenerator_, 'function');
  const observed = f.view.__dimDraft, originalGet = observed.get.bind(observed); let reads = 0;
  observed.get = () => { reads++; return originalGet(); };
  assert.equal(component.paramsGenerator_().available, false);
  assert.ok(reads > 0, 'Initial SDK child props must read the observable draft; a plain visibility short circuit loses its subscription');
  f.view.deviceVisible = true; f.view.dimDraft = .85; assert.equal(component.paramsGenerator_().available, true);
  f.view.locked = true; assert.equal(component.paramsGenerator_().available, false);
  f.view.locked = false; f.view.playerUi = { ...f.view.playerUi, dimOpacity: .85 }; assert.equal(component.paramsGenerator_().available, false);
});
if (require.main === module) (async () => { for (const [name, action] of tests) { await action(); console.log('PASS ' + name); } console.log(`${tests.length} settings night dim regressions passed. SDK and file fixtures do not prove native layout, playback or real-service acceptance.`); })().catch(e => { console.error(e); process.exitCode = 1; });
module.exports = tests;
