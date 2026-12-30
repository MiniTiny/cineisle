// SDK-generated DetailMetadataPanel and CachedImage builders, with a controlled viewport.
const assert = require('node:assert/strict');
const { render, flat } = require('./brand-forms.test.cjs');
const tests = [];
const test = (name, run) => tests.push({ name, run });
const actor = i => ({ Id: 'p' + i, Name: 'Cast ' + i, Role: 'Role ' + i, Type: 'Actor', PrimaryImageTag: 'tag' + i });
const people = () => Array.from({ length: 100 }, (_, i) => actor(i));

function panel(type = 'Movie', scale = 1, width = 360, height = 740) {
  const item = { Id: 'title', Type: type, Name: 'Film', People: people() };
  item.People.splice(2, 0, { Id: 'd', Type: 'Director', Name: 'Director only' },
    { Id: 'w', Type: 'Writer', Name: 'Writer only' });
  let start = 0, source, keys, reloads = 0;
  const listener = { onDataReloaded() { reloads++; } };
  const lazyForEach = {
    create(_id, _owner, data, generate, key) {
      source?.unregisterDataChangeListener(listener);
      source = data;
      source.registerDataChangeListener(listener);
      keys = [];
      for (let i = start; i < Math.min(start + 4, source.totalCount()); ++i) {
        const person = data.getData(i);
        keys.push(key(person, i));
        generate(person, i);
      }
      assert.equal(new Set(keys).size, keys.length);
    },
    pop() {}
  };
  const selected = [];
  const ui = render('DetailMetadataPanel', { item, viewportWidth: width, viewportHeight: height,
    lazyForEach, onPerson: p => selected.push(p) }, scale);
  const nodes = () => flat(ui.roots);
  const titles = () => nodes().filter(n => n.type === 'Button').map(n => n.attrs.accessibilityText[0]);
  const images = () => ui.childViews.filter(v => typeof v.visibleArea === 'function');
  function draw(first = start) {
    start = first;
    ui.roots.length = ui.childViews.length = 0;
    ui.view.initialRender();
    return titles();
  }
  function replace(People) {
    ui.view.updateStateVars({ item: { ...item, People }, sourceId: '', stacked: false,
      viewportWidth: width, viewportHeight: height });
  }
  return { ui, nodes, titles, selected, draw, replace, images, count: () => source.totalCount(),
    reloads: () => reloads, keys: () => keys, buttons: () => nodes().filter(n => n.type === 'Button') };
}
for (const type of ['Movie', 'Series']) test(type + ' limits portraits to requested actors, leaving crew in metadata', () => {
  const f = panel(type);
  assert.equal(f.count(), 100);
  assert.deepEqual(f.titles(), ['Cast 0', 'Cast 1', 'Cast 2', 'Cast 3']);
  for (const crew of ['Director only', 'Writer only']) assert.ok(f.nodes().some(n => n.type === 'Text' && n.args[0] === crew));
  assert.equal(f.images().length, 4);
  assert.deepEqual(f.draw(50), ['Cast 50', 'Cast 51', 'Cast 52', 'Cast 53']);
  assert.deepEqual(f.draw(98), ['Cast 98', 'Cast 99']);
  assert.deepEqual(f.images().map(v => [v.imageId, v.tag, v.pixelWidth]), [['p98', 'tag98', 160], ['p99', 'tag99', 160]]);
  f.buttons()[1].attrs.onClick[0]();
  assert.equal(f.selected[0].Id, 'p99');
  assert.equal(f.selected[0].Role, 'Role 99');
});
test('refresh rebinds same ID with a new role and portrait, dropping old clicks', () => {
  const f = panel();
  const keys = f.keys(), old = f.buttons()[0].attrs.onClick[0];
  f.replace([{ ...actor(0), Role: 'New role', PrimaryImageTag: 'updated' }, actor(88)]);
  assert.equal(f.reloads(), 1);
  assert.deepEqual(f.draw(), ['Cast 0', 'Cast 88']);
  assert.notEqual(f.keys()[0], keys[0]);
  assert.equal(f.images()[0].tag, 'updated');
  assert.equal(f.buttons()[0].attrs.accessibilityDescription[0], 'New role');
  old();
  assert.deepEqual(f.selected, []);
  f.buttons()[0].attrs.onClick[0]();
  assert.equal(f.selected[0].Role, 'New role');
});
test('same actor in multiple roles keeps each entry, including absent role', () => {
  const f = panel();
  f.replace([actor(2), { ...actor(2), Role: 'Narrator' }, { ...actor(2), Role: undefined }]);
  assert.deepEqual(f.draw(), ['Cast 2', 'Cast 2', 'Cast 2']);
  assert.deepEqual(f.buttons().map(b => b.attrs.accessibilityDescription[0]), ['Role 2', 'Narrator', '']);
  f.buttons()[1].attrs.onClick[0]();
  assert.equal(f.selected[0].Role, 'Narrator');
});
test('empty and restored lists withdraw the old actions, as does disappearance', () => {
  const f = panel(), old = f.buttons()[2].attrs.onClick[0];
  f.replace([]);
  assert.equal(f.count(), 0);
  assert.deepEqual(f.draw(), []);
  assert.ok(!f.nodes().some(n => n.type === 'List' || n.args[0] === 'app.string.cast'));
  f.replace([actor(2)]);
  assert.deepEqual(f.draw(), ['Cast 2']);
  old();
  f.ui.view.aboutToDisappear();
  f.buttons()[0].attrs.onClick[0]();
  assert.deepEqual(f.selected, []);
});
for (const [width, height, scale] of [[320, 640, 1], [360, 740, 2], [760, 280, 1], [760, 280, 2]]) {
  test('cast button fits ' + width + 'x' + height + ' at ' + scale + 'x', () => {
    const f = panel('Movie', scale, width, height);
    const list = f.nodes().find(n => n.type === 'List');
    assert.ok(list.attrs.height[0] <= height - 48 * scale);
    const entries = list.children.filter(n => n.type === 'ListItem');
    assert.equal(entries.length, 4);
    for (const entry of entries) {
      assert.ok(entry.attrs.width[0] <= width - 64);
      const b = flat(entry.children).find(n => n.type === 'Button');
      assert.equal(b.attrs.height[0], list.attrs.height[0]);
      assert.ok(flat(b.children).some(n => n.type === 'Text' && n.args[0] === b.attrs.accessibilityDescription[0]));
    }
  });
}
test('page blocks retained person taps while locked, hidden, deleted, or after account change', () => {
  const ui = render('Detail', { item: { Id: 'movie', Type: 'Movie', Name: 'Film', People: [actor(5)] },
    loaded: true, busy: false, locked: false });
  const tap = flat(ui.roots).find(n => n.type === 'Button' && n.attrs.accessibilityText?.[0] === 'Cast 5').attrs.onClick[0];
  const p = ui.view;
  p.locked = true; tap(); p.locked = false;
  p.visible = false; tap(); p.visible = true;
  p.deleted = true; tap(); p.deleted = false;
  p.pageClient = {}; tap();
  assert.equal(ui.events.filter(e => e[0] === 'route').length, 0);
});
for (const { name, run } of tests) {
  run();
  console.log('PASS ' + name);
}
console.log(tests.length + ' detail cast window checks passed');
