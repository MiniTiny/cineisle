// Actual SDK builders opt only semantic navigation arrows into native RTL mirroring.
const assert = require('node:assert/strict');
const { render, flat, button } = require('./brand-forms.test.cjs');
const tests = [], test = (name, run) => tests.push([name, run]);
test('header navigation follows text direction while search and refresh keep their shapes', () => {
  const f = render('BrandHeader', { label: 'עברית', searchable: true, refreshable: true });
  const image = label => flat(button(f, label).children).find(n => n.type === 'Image');
  assert.deepEqual(image('back').attrs.matchTextDirection, [true]);
  for (const label of ['search_hint', 'refresh']) assert.notEqual(image(label).attrs.matchTextDirection?.[0], true);
});
test('shared actions mirror navigation and undo glyphs but preserve media and download glyphs', () => {
  for (const [name, expected] of [['menu_back', true], ['menu_chevron', true], ['detail_play', false], ['player_next', false], ['player_previous', false], ['detail_download', false]]) {
    // Resolve real product resource identity through the same compiled caller that supplies it.
    const fs = require('node:fs');
    const names = fs.readdirSync('entry/src/main/resources/base/media').filter(n => n.endsWith('.svg'));
    const index = names.indexOf(name + '.svg'); assert.ok(index >= 0, name);
    const f = render('BrandButton', { label: 'עברית', icon: { id: 10000 + index } });
    const image = flat(f.roots).find(n => n.type === 'Image');
    assert.deepEqual(image.attrs.matchTextDirection, [expected], name);
  }
});
test('player mirrors its back affordance without opting temporal playback icons into mirroring', () => {
  const f = render('Player', { route: { item: { Id: 'a', Name: 'עברית', Type: 'Movie' }, sources: [] }, alive: true, visible: true, frameReady: true, state: 'paused', duration: 120000 });
  assert.deepEqual(flat(button(f, 'back').children).find(n => n.type === 'Image').attrs.matchTextDirection, [true]);
  const images = flat(button(f, 'play').children).filter(n => n.type === 'Image'); assert.equal(images.length, 1);
  assert.notEqual(images[0].attrs.matchTextDirection?.[0], true);
});
(async () => { for (const [name, run] of tests) { await run(); console.log('PASS ' + name); }
  console.log(`${tests.length} RTL navigation regressions passed. Native glyph direction remains separate acceptance.`);
})().catch(error => { console.error(error); process.exitCode = 1; });
