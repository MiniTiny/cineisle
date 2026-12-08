// Actual SDK-compiled Player and callbacks. Native RTL positions remain separate acceptance.
// Fixed Media3 DefaultTimeBar keeps the same physical axis and touch target in LTR/RTL.
const assert = require('node:assert/strict');
const { render, flat } = require('./brand-forms.test.cjs');
const tests = [], test = (name, run) => tests.push([name, run]);
const props = { route: { item: { Id: 'movie', Name: 'RTL fixture', Type: 'Movie' }, sources: [] },
  alive: true, visible: true, locked: false, frameReady: true, state: 'paused', busy: false, settingsBusy: false,
  immersive: true, controlsVisible: true, duration: 100000, playbackPosition: 25000,
  surfaceWidth: 760, surfaceHeight: 280, viewportWidth: 760, viewportHeight: 280 };
const seekSlider = f => flat(f.roots).find(n => n.type === 'Slider' && n.attrs.accessibilityText?.[0] === 'app.string.player_seek');
test('media timeline preserves physical LTR axis independently of the surrounding interface direction', () => {
  const slider = seekSlider(render('Player', props)); assert.ok(slider);
  assert.deepEqual(slider.attrs.direction, [0]); // API7 Direction.Ltr; native Android reference resolves RTL but retains this axis.
  assert.equal(slider.args[0].min, 0); assert.equal(slider.args[0].max, 100000);
  assert.equal(slider.args[0].value, 25000);
});
test('actual slider preview and click pass increasing media time without a second RTL inversion', () => {
  const calls = [], f = render('Player', { ...props, controller: { seek: value => calls.push(value) } });
  const change = seekSlider(f).attrs.onChange[0];
  change(75000, 0); assert.equal(f.view.sliderPreview, 75000); assert.equal(calls.length, 0);
  change(75000, 3); assert.deepEqual(calls, [75000]); assert.equal(f.view.sliderPreview, -1);
});
test('late physical seek callbacks retain control-lock and account ownership gates', () => {
  const calls = [], f = render('Player', { ...props, controller: { seek: value => calls.push(value) } });
  const change = seekSlider(f).attrs.onChange[0]; f.view.controlsLocked = true; change(75000, 3);
  f.view.controlsLocked = false; f.AppService.client = { session: { userId: 'other' } }; change(75000, 3);
  assert.deepEqual(calls, []);
});
(async () => { let failed = 0; for (const [name, run] of tests) { try { await run(); console.log('PASS ' + name); }
  catch (error) { failed++; console.error('FAIL ' + name + '\n' + error.stack); } }
  if (failed) throw Error(`${failed}/${tests.length} RTL axis regressions failed`);
  console.log(`${tests.length} RTL playback axis regressions passed. SDK trees do not prove native RTL geometry or touch.`);
})().catch(error => { console.error(error); process.exitCode = 1; });
