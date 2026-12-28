// Real SDK builders/callbacks. Layout geometry and touch are separate native checks.
const assert = require('node:assert/strict');
const { render, flat, button } = require('./brand-forms.test.cjs');
const tests = [], test = (name, fn) => tests.push([name, fn]);
const items = [{ Id: 'e', Name: 'Island', Type: 'Episode' }, { Id: 'm', Name: 'Island', Type: 'Movie' }, { Id: 's', Name: 'Island', Type: 'Series' }];
const page = (props = {}, scale = 1) => render('Index', { ready: true, signedIn: true, mode: 'search', searchExpanded: true, searchQuery: 'Island', items, total: 80, ...props }, scale);
for (const [width, height, scale] of [[320, 700, 1], [320, 700, 2], [760, 360, 1], [760, 360, 2]]) test(`search ${width}x${height}vp/${scale}x uses one scrolling grid with nonempty type headings`, () => {
  const f = page({ viewportWidth: width, viewportHeight: height }, scale); const nodes = flat(f.roots);
  assert.equal(nodes.filter(n => n.type === 'Grid').length, 1);
  assert.equal(nodes.filter(n => n.type === 'Scroll').length, 0);
  assert.deepEqual(f.events.filter(e => e[0] === 'card').map(e => e[1]), ['m', 's', 'e']);
  assert.equal(nodes.filter(n => n.type === 'Text' && n.args[0] === 'app.string.search_group_count').length, 3);
  assert.ok(nodes.some(n => n.type === 'Text' && n.args[0] === 'app.string.search_group_partial'));
  assert.ok(button(f, 'load_more'));
});
const episode = { Id: 'part', Type: 'Episode', Name: 'Storm', SeriesId: 'show', SeriesName: 'Lighthouse',
  ParentIndexNumber: 2, IndexNumber: 3, IndexNumberEnd: 4, ImageTags: { Primary: 'still' },
  RunTimeTicks: 400, UserData: { PlaybackPositionTicks: 100 } };
const strings = { text: (key, ...args) => key.startsWith('episode_') ? [key, ...args].join('/') : key };
for (const [viewportWidth, viewportHeight, scale, slots] of [
  [320, 640, 1, [[0, 1], [0, 1], [0, 1]]], [320, 640, 2, [[0, 0], [0, 0], [0, 0]]],
  [600, 320, 1, [[0, 1], [2, 4], [0, 1]]], [760, 280, 1, [[0, 1], [2, 3], [4, 5]]],
  [760, 280, 2, [[0, 2], [0, 2], [0, 2]]]
]) test('episode search stills and detail target at ' + viewportWidth + '/' + scale, () => {
  const routes = [], episodes = [episode, { ...episode, Id: 'two', ImageTags: undefined }, { ...episode, Id: 'three' }];
  const f = page({ viewportWidth, viewportHeight, items: [items[1], ...episodes, items[2]], realMediaCard: true,
    usingCache: scale === 2, router: { pushUrl: route => routes.push(route) }, strings }, scale);
  const images = f.childViews.filter(v => typeof v.visibleArea === 'function');
  assert.deepEqual(images.map(v => [v.imageId, v.tag, v.pixelWidth, v.backdrop]), [
    ['m', '', 480, false], ['s', '', 480, false], ['part', 'still', 1280, false],
    ['two', '', 1280, false], ['three', 'still', 1280, false]
  ]);
  const nodes = flat(f.roots), cells = nodes.filter(n => n.type === 'GridItem' &&
    flat(n.children).some(t => t.type === 'Text' && t.args[0] === 'Lighthouse'));
  assert.deepEqual(cells.map(n => [n.attrs.columnStart[0], n.attrs.columnEnd[0]]), slots);
  assert.equal(nodes.filter(n => n.type === 'Text' && n.args[0] === 'episode_range_label/2/3/4/Storm').length, 3);
  assert.deepEqual(nodes.filter(n => n.type === 'Progress').map(n => n.args[0].value), [25, 25, 25]);
  assert.equal(button(f, 'play'), undefined);
  assert.ok(button(f, 'load_more'));
  flat(cells[1].children).find(n => n.type === 'Column' && n.attrs.onClick).attrs.onClick[0]();
  assert.equal(routes.length, 1); assert.equal(routes[0].url, 'pages/Detail');
  assert.equal(routes[0].params.item.Id, 'two');
});
function cardPage(mode, item) {
  const routes = [];
  const f = page({ tab: 2, mode, searchExpanded: mode === 'search', searchQuery: mode === 'search' ? 'Island' : '',
    items: [item], realMediaCard: true, router: { pushUrl: route => routes.push(route) } });
  function click() {
    const card = flat(f.roots).find(n => n.type === 'Column' && n.attrs.onClick &&
      flat(n.children).some(t => t.type === 'Text' && t.args[0] === item.Name));
    assert.ok(card, mode); return card.attrs.onClick[0];
  }
  return { ...f, routes, click };
}
for (const mode of ['search', 'library', 'offline-library']) {
  const item = mode === 'search' ? { ...items[0], SeriesName: 'Beacon' } : { ...items[1], Type: mode === 'library' ? 'BoxSet' : 'Movie' };
  test(mode + ' cards reject removed, mismatched and unauthorized items', () => {
    const f = cardPage(mode, item), tap = f.click(), p = f.view;
    p.items = []; tap();
    p.items = [{ ...item, Type: 'Series' }]; tap();
    p.items = [item]; p.browseError = 'permission_denied'; tap();
    p.browseError = ''; p.discoveryVisible = false; tap();
    p.discoveryVisible = true; p.locked = true; tap();
    p.locked = false; f.AppService.client = {}; tap();
    assert.equal(f.routes.length, 0);
  });
  test(mode + ' cards keep the current row through append and expire across a PIN cycle', () => {
    const f = cardPage(mode, item), tap = f.click(), p = f.view;
    if (mode === 'search') p.search = 'Unsubmitted';
    p.generation++;
    p.items = [{ ...item, Name: 'Current' }, items[2]];
    tap();
    assert.deepEqual(f.routes.map(r => [r.url, r.params.item.Name]), [[mode === 'library' ? 'pages/Collection' : 'pages/Detail', 'Current']]);
    p.items = [item]; p.locked = true; p.catalogUpdated(); p.locked = false; tap();
    assert.equal(f.routes.length, 1);
    f.roots.length = 0; p.mediaItemsChanged(); p.initialRender(); f.click()();
    assert.equal(f.routes.length, 2); assert.equal(f.routes[1].params.item.Id, item.Id);
  });
}
test('same ID from a different submitted search never opens under the prior result', () => {
  const f = cardPage('search', items[1]), tap = f.click();
  f.view.searchQuery = 'Different'; tap();
  assert.equal(f.routes.length, 0);
});
test('native type selector binds a new server query instead of filtering the loaded page', async () => {
  let calls = 0; const f = page({ load: () => calls++ });
  const select = flat(f.roots).find(n => n.type === 'Select' && n.attrs.accessibilityText?.[0] === 'app.string.search_type');
  assert.equal(select.args[0].length, 4); await select.attrs.onSelect[0](3);
  assert.equal(f.view.searchType, 'Episode'); assert.equal(calls, 1); assert.equal(f.view.searchQuery, 'Island');
});
test('busy type selector is disabled and cannot change type', () => {
  const f = page({ busy: true }); const select = flat(f.roots).find(n => n.type === 'Select' && n.attrs.accessibilityText?.[0] === 'app.string.search_type');
  assert.equal(select.attrs.enabled[0], false); select.attrs.onSelect[0](3); assert.equal(f.view.searchType, '');
});
test('only nonempty groups render, complete pages hide partial note and load-more', () => {
  const f = page({ items: [items[0]], total: 1 }); const nodes = flat(f.roots);
  assert.equal(nodes.filter(n => n.type === 'Text' && n.args[0] === 'app.string.search_group_count').length, 1);
  assert.ok(!nodes.some(n => n.type === 'Text' && n.args[0] === 'app.string.search_group_partial'));
  assert.equal(button(f, 'load_more'), undefined);
});
test('network/auth error does not render an empty-success state', () => {
  for (const props of [{ message: 'permission_denied' }, { busy: true }]) {
    const f = page({ items: [], total: 0, ...props });
    assert.ok(!flat(f.roots).some(n => n.type === 'Text' && n.args[0] === 'app.string.no_items'));
    assert.ok(!flat(f.roots).some(n => n.type === 'Text' && n.args[0] === 'app.string.search_loaded_count'));
  }
  assert.ok(flat(page({ items: [], total: 0 }).roots).some(n => n.type === 'Text' && n.args[0] === 'app.string.no_items'));
});
test('a fully removed prefix with more results is not an empty result', () => {
  const f = page({ items: [], total: 1 });
  assert.ok(button(f, 'load_more'));
  assert.ok(!flat(f.roots).some(n => n.type === 'Text' && n.args[0] === 'app.string.no_items'));
});
test('offline counts explicitly refer to account cache and never imply server totals', () => {
  const f = page({ usingCache: true, total: 3 }); const nodes = flat(f.roots);
  assert.ok(nodes.some(n => n.type === 'Text' && n.args[0] === 'app.string.search_cached_count'));
  assert.ok(!nodes.some(n => n.type === 'Text' && n.args[0] === 'app.string.search_loaded_count'));
});
test('submission freezes the query while preserving the selected type and history flow', () => {
  let submitted, saved; const f = page({ search: ' Ocean ', searchType: 'Episode', load() { submitted = this.searchQuery; } });
  f.AppService.experience.search = v => { saved = v; };
  button(f, 'search_action').attrs.onClick[0]();
  assert.equal(submitted, 'Ocean'); assert.equal(saved, ' Ocean '); assert.equal(f.view.searchType, 'Episode');
  f.view.search = 'Unsubmitted'; assert.equal(f.view.searchQuery, 'Ocean');
});
(async () => { for (const [name, fn] of tests) { await fn(); console.log('PASS ' + name); }
  console.log(`${tests.length} search section UI regressions passed. SDK builder fixtures do not prove native geometry or real-server behavior.`);
})().catch(e => { console.error(e); process.exitCode = 1; });
