// Actual SDK builders and callbacks. The consumer supplies a viewport, not device geometry.
const assert = require('node:assert/strict');
const { render, flat, button } = require('./brand-forms.test.cjs');
const h = require('./feature-regression.test.cjs');
const { AppService: A } = h.load('service/AppService.ets');
const strings = h.load('utils/Strings.ets');
const tests = [];
const test = (name, run) => tests.push({ name, run });
const season = { Id: 'season', Type: 'Season', Name: 'Fixture season', SeriesId: 'show', IndexNumber: 1 };
const episode = i => ({ Id: 'e' + i, Type: 'Episode', Name: 'Chapter ' + i, SeasonId: 'season', SeriesId: 'show',
  ParentIndexNumber: 1, IndexNumber: i + 1, Overview: 'Plot ' + i, CanDownload: i !== 1 });
function fixture(scale = 1, count = 240) {
  h.reset();
  strings.initializeStrings(h.context.resourceManager);
  const client = h.activate();
  const result = { item: season, children: Array.from({ length: count }, (_, i) => episode(i)), offline: false, warning: '' };
  const routes = [], windows = [];
  let first = 0, source, reloads = 0;
  const listener = { onDataReloaded() { reloads++; } };
  const lazyForEach = {
    create(_id, _owner, data, generate, key) {
      source?.unregisterDataChangeListener(listener);
      source = data;
      source.registerDataChangeListener(listener);
      const keys = [];
      for (let i = first; i < Math.min(first + 5, source.totalCount()); i++) {
        const child = source.getData(i);
        keys.push(key(child, i));
        generate(child, i);
      }
      assert.equal(keys.length, new Set(keys).size);
      windows.push(keys);
    },
    pop() {}
  };
  const ui = render('Detail', { realMediaCard: true, appService: A, strings, lazyForEach,
    detailData: { loadDetail: async () => { if (result.failure) throw result.failure; return result; }, localDetailRoute: item => ({ item, offline: true }) },
    router: { pushUrl: async route => routes.push(route), back: () => routes.push('back') },
    viewportWidth: scale === 1 ? 360 : 720, viewportHeight: scale === 1 ? 800 : 290,
    loaded: true, busy: false, locked: false, item: season, children: result.children }, scale);
  const view = ui.view, nodes = () => flat(ui.roots);
  function draw(start = first) {
    first = start;
    ui.roots.length = 0;
    view.initialRender();
    return nodes().filter(n => n.type === 'Text' && String(n.args[0]).startsWith('Plot ')).map(n => n.args[0]);
  }
  function click(label) {
    const control = button(ui, label);
    assert.ok(control, label);
    control.attrs.onClick[0]();
  }
  const boxes = () => nodes().filter(n => n.type === 'Checkbox');
  const card = text => nodes().find(n => n.type === 'Column' && n.attrs.onClick &&
    flat(n.children).some(c => c.type === 'Text' && c.args[0] === text)).attrs.onClick[0];
  return { ui, view, result, client, routes, draw, nodes, click, boxes, card, windows,
    total: () => source.totalCount(), reloads: () => reloads, ids: () => Array.from(view.selectedEpisodes) };
}
for (const scale of [1, 2]) test('season header and visible episodes share a single list at ' + scale + 'x', () => {
  const f = fixture(scale);
  f.click('batch_download');
  for (const start of [0, 116, 238, 0]) {
    const plots = f.draw(start);
    const expected = Array.from({ length: Math.min(5, 240 - start) }, (_, i) => 'Plot ' + (start + i));
    assert.deepEqual(plots, expected);
    assert.equal(f.total(), 240);
    assert.equal(f.boxes().length, expected.length);
    const list = f.nodes().find(n => n.type === 'List');
    const items = list.children.filter(n => n.type === 'ListItem');
    assert.equal(items.length, 1 + expected.length);
    assert.ok(flat(items[0].children).some(n => n.type === 'Text' && n.args[0] === 'Fixture season'));
    assert.ok(!f.nodes().some(n => n.type === 'Scroll' && flat(n.children).includes(list)));
    items.slice(1).forEach((row, i) => assert.ok(flat(row.children).some(n => n.args[0] === expected[i])));
  }
});
test('recreated rows reflect offscreen selections and full-season confirmation', () => {
  const f = fixture();
  f.click('batch_download'); f.draw(237);
  f.boxes()[2].attrs.onChange[0](true);
  f.draw(0);
  assert.equal(f.boxes()[1].attrs.enabled[0], false);
  f.boxes()[1].attrs.onChange[0](true);
  f.boxes()[0].attrs.onChange[0](true);
  f.draw(239);
  assert.equal(f.boxes()[0].attrs.select[0], true);
  assert.deepEqual(f.ids(), ['e239', 'e0']);
  f.click('select_all'); f.draw(0);
  assert.deepEqual(f.ids(), Array.from({ length: 240 }, (_, i) => 'e' + i).filter(id => id !== 'e1'));
  f.click('download');
  const prompt = f.ui.events.findLast(e => e[0] === 'customDialog')[1].data;
  assert.equal(prompt.message, 'batch_download_confirm:239');
  prompt.actions[0].action();
  f.click('select_none'); f.draw(239);
  assert.deepEqual(f.ids(), []); assert.equal(f.boxes()[0].attrs.select[0], false);
});
test('refresh renews item keys, navigation and selection even when only metadata changes', async () => {
  const f = fixture();
  f.click('batch_download'); f.draw(120);
  const old = f.card('Plot 121'), mark = f.boxes()[0].attrs.onChange[0], keys = f.windows.at(-1);
  mark(true);
  f.result.children = f.result.children.map(e => e.Id === 'e121' ? { ...e, Overview: 'Plot updated' } : e);
  await f.view.refresh();
  assert.equal(f.reloads(), 1);
  assert.ok(f.draw().includes('Plot updated'));
  assert.notDeepEqual(keys, f.windows.at(-1));
  mark(false); await old();
  assert.deepEqual(f.ids(), ['e120']); assert.deepEqual(f.routes, []);
  await f.card('Plot updated')();
  assert.equal(f.routes[0].params.item.Id, 'e121');
});
test('offline reload drops selection and revoked entries, then clears across accounts', async () => {
  const f = fixture();
  f.click('batch_download'); f.draw(239); const old = f.boxes()[0].attrs.onChange[0];
  f.result.children = [episode(10)]; f.result.offline = true;
  await f.view.refresh(); old(true);
  assert.deepEqual(f.draw(0), ['Plot 10']); assert.deepEqual(f.ids(), []);
  assert.equal(f.total(), 1); assert.equal(f.boxes().length, 0); assert.ok(!button(f.ui, 'batch_download'));
  await f.card('Plot 10')();
  assert.equal(f.routes[0].params.item.Id, 'e10'); assert.equal(f.routes[0].params.offline, true);
  h.activate('other'); f.view.onPageShow();
  assert.equal(f.total(), 0); assert.equal(f.routes.at(-1), 'back');
});
test('a failed authorization clears the source and invalidates old actions', async () => {
  const f = fixture();
  f.click('batch_download'); f.draw(80);
  const card = f.card('Plot 80'), select = f.boxes()[0].attrs.onChange[0];
  f.result.failure = Error('http_401');
  await f.view.refresh();
  assert.equal(f.view.authorizationFailed, true);
  assert.equal(f.total(), 0); select(true); await card();
  assert.deepEqual(f.ids(), []); assert.deepEqual(f.routes, []);
});
test('empty season has its message and no batch controls', () => {
  const f = fixture(1, 0);
  assert.equal(f.total(), 0); assert.ok(!button(f.ui, 'batch_download'));
  assert.ok(f.nodes().some(n => n.args[0] === 'app.string.no_episodes'));
});
(async () => {
  for (const { name, run } of tests) {
    await run();
    console.log('PASS ' + name);
  }
  console.log(tests.length + ' season list window checks passed');
})().catch(e => { console.error(e); process.exitCode = 1; });
