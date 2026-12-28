// Real SDK-compiled Player/PlayerChoice builders; native menu/PCM acceptance is separate.
const assert = require('node:assert/strict');
const { render, flat } = require('./brand-forms.test.cjs');
const audio = [{ key: 'native:5', index: 5, label: 'English' }, { key: 'native:8', index: 8, label: 'Japanese' }];
const tests = [], test = (name, run) => tests.push([name, run]);
function page(extra = {}, scale = 1) {
  const calls = [], f = render('Player', { options: true, audio, audioKey: 'native:5', state: 'playing',
    route: { offline: true, sources: [], item: { Id: 'movie', Type: 'Movie' } },
    track: (key, isAudio) => calls.push([key, isAudio]), ...extra }, scale);
  return { ...f, calls, select: key => flat(f.roots).find(n => n.type === 'Select' && n.attrs.accessibilityText?.[0] === 'app.string.' + key) };
}
test('audio menu prepends off while preserving each real track identity', () => {
  const f = page(), s = f.select('audio_track');
  assert.deepEqual(Array.from(s.args[0], x => x.value), ['audio_off', 'English', 'Japanese']);
  assert.equal(s.attrs.selected[0], 1);
  for (const i of [0, 1, 2]) s.attrs.onSelect[0](i);
  assert.deepEqual(f.calls, [['', true], ['native:5', true], ['native:8', true]]);
});
test('confirmed off is displayed without inventing a backend track index', () => {
  const f = page({ audioKey: '' }), s = f.select('audio_track');
  assert.equal(s.attrs.selected[0], 0); assert.equal(s.attrs.value[0], 'audio_off');
});
test('invalid menu indices never reach the page selection callback', () => {
  const f = page(), s = f.select('audio_track');
  for (const value of [-1, .5, 3, NaN, Infinity]) s.attrs.onSelect[0](value);
  assert.deepEqual(f.calls, []);
});
for (const extra of [{ busy: true }, { settingsBusy: true }]) test('busy audio selection stays disabled: ' + JSON.stringify(extra), () => {
  const f = page(extra), s = f.select('audio_track'); assert.equal(s.attrs.enabled[0], false);
  s.attrs.onSelect[0](0); assert.deepEqual(f.calls, []);
});
test('no audio tracks retains the existing empty state without a fake off track', () => {
  const f = page({ audio: [] }); assert.equal(f.select('audio_track'), undefined);
  assert.ok(flat(f.roots).some(n => n.type === 'Text' && n.args[0] === 'app.string.no_audio_tracks'));
});
test('subtitle off continues to use its original independent selection path', () => {
  const f = page({ subtitles: [{ key: 'native:12', label: 'Captions' }], subtitleKey: '' }), s = f.select('subtitle_track');
  s.attrs.onSelect[0](0); s.attrs.onSelect[0](1);
  assert.deepEqual(f.calls, [['', false], ['native:12', false]]);
});
test('large-font audio selection keeps the shared full-width accessible target', () => {
  const f = page({}, 2), s = f.select('audio_track');
  assert.equal(s.attrs.width[0], '100%'); assert.equal(s.attrs.constraintSize[0].minHeight, 80);
});
(async () => { for (const [name, run] of tests) { await run(); console.log('PASS ' + name); }
  console.log(`${tests.length} audio-off UI regressions passed. SDK tree fixtures do not prove native menu geometry or audio.`);
})().catch(error => { console.error(error); process.exitCode = 1; });
