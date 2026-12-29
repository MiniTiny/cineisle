// The actual SDK builder consumes a bounded window here. Native visibility is checked separately.
const assert = require('node:assert/strict');
const { render, flat, button } = require('./brand-forms.test.cjs');
const h = require('./feature-regression.test.cjs');
const { AppService: A } = h.load('service/AppService.ets');
const { actorProfiles } = h.load('utils/Experience.ts');
const tests = [];
function test(name, run) { tests.push({ name, run }); }
const person = { Id: 'person', Name: 'Actor', Type: 'Actor' };
const work = i => ({ Id: 'work' + i, Name: 'Credit ' + i, Type: i % 2 ? 'Series' : 'Movie',
  People: [{ ...person, Role: 'Role ' + i }], UserData: { Played: false } });
function fixture(scale = 1, items = Array.from({ length: 240 }, (_, i) => work(i))) {
  h.reset();
  h.activate();
  const strings = h.load('utils/Strings.ets');
  strings.initializeStrings(h.context.resourceManager);
  A.snapshot = h.snapshot(items);
  A.experience.update(s => { s.offline = true; });
  let first = 0, source, reloads = 0;
  const windows = [], routes = [], scrolls = [], callbacks = new Set();
  const listener = { onDataReloaded() { reloads++; } };
  const lazyForEach = {
    create(_id, _owner, data, generate, key) {
      source?.unregisterDataChangeListener(listener);
      source = data;
      data.registerDataChangeListener(listener);
      const keys = [];
      for (let i = first; i < Math.min(first + 4, data.totalCount()); i++) {
        const item = data.getData(i);
        keys.push(key(item, i));
        generate(item, i);
      }
      assert.equal(keys.length, new Set(keys).size);
      windows.push(keys);
    },
    pop() {}
  };
  const ui = render('Actor', { appService: A, realMediaCard: true, lazyForEach,
    person, works: items, worksReady: true, profile: actorProfiles(items)[0],
    strings,
    viewportWidth: scale === 1 ? 360 : 720, viewportHeight: scale === 1 ? 800 : 290,
    router: { pushUrl: async route => routes.push(route), back: () => routes.push('back') }
  }, scale);
  const view = ui.view, nodes = () => flat(ui.roots);
  const list = () => nodes().find(n => n.type === 'List');
  const labels = () => nodes().filter(n => n.type === 'Text').map(n => n.args[0]);
  const names = () => labels().filter(value => /^Credit /.test(value));
  const headings = () => labels().filter(value => /^app.string.media_(movie|series)$/.test(value));
  const card = text => nodes().find(n => n.type === 'Column' && n.attrs.onClick &&
    flat(n.children).some(c => c.type === 'Text' && c.args[0] === text)).attrs.onClick[0];
  const filter = () => nodes().find(n => n.type === 'Checkbox').attrs.onChange[0](true);
  const draw = start => { first = start; ui.roots.length = 0; view.initialRender(); };
  const observer = {
    on(event, fn) { assert.equal(event, 'didLayout'); callbacks.add(fn); },
    off(event, fn) { assert.equal(event, 'didLayout'); assert.ok(callbacks.delete(fn)); }
  };
  view.getUIContext = () => ({ getUIObserver: () => observer });
  list().args[0].scroller.scrollToIndex = (...args) => scrolls.push(args);
  const scroll = index => list().attrs.onScrollIndex[0](index, index + 3, index + 1);
  return { view, ui, nodes, labels, names, headings, draw, card, routes, scroll, scrolls, callbacks,
    windows, filter, total: () => source.totalCount(), reloads: () => reloads };
}
for (const scale of [1, 2]) test('single list with viewport across both groups at ' + scale + 'x', () => {
  const f = fixture(scale);
  assert.equal(f.nodes().filter(n => n.type === 'List').length, 1);
  assert.equal(f.nodes().filter(n => n.type === 'ListItem').length, 5);
  assert.equal(f.total(), 240);
  assert.deepEqual(f.names(), ['Credit 0', 'Credit 2', 'Credit 4', 'Credit 6']);
  assert.deepEqual(f.headings(), ['app.string.media_movie']);
  f.draw(118);
  assert.deepEqual(f.names(), ['Credit 236', 'Credit 238', 'Credit 1', 'Credit 3']);
  assert.deepEqual(f.headings(), ['app.string.media_series']);
  assert.ok(f.labels().includes('app.string.credit_role'));
  f.card('Credit 1')();
  assert.equal(f.routes[0].params.item.Id, 'work1');
  f.draw(238);
  assert.deepEqual(f.names(), ['Credit 237', 'Credit 239']);
  assert.deepEqual(f.headings(), []);
  button(f.ui, 'follow').attrs.onClick[0]();
  assert.equal(A.experience.snapshot().follows[0].acknowledged.length, 240);
});
test('filter and removal notify the existing list, retire hidden actions and move headings', () => {
  const items = [work(0), work(1), work(2), work(3)];
  items[0].UserData.Played = true;
  const f = fixture(1, items);
  const hidden = f.card('Credit 0'), removed = f.card('Credit 1');
  f.filter();
  assert.equal(f.total(), 3);
  assert.ok(f.reloads() > 0);
  f.draw(0);
  assert.deepEqual(f.names(), ['Credit 2', 'Credit 1', 'Credit 3']);
  f.view.removeWork('work1');
  hidden(); removed();
  assert.deepEqual(f.routes, []);
  assert.equal(f.total(), 2);
  f.draw(0);
  assert.deepEqual(f.headings(), ['app.string.media_movie', 'app.string.media_series']);
  assert.deepEqual(f.names(), ['Credit 2', 'Credit 3']);
  assert.notEqual(f.windows[1][2], f.windows[2][1]);
  f.view.removeWork('work2'); f.view.removeWork('work3');
  f.draw(0);
  assert.deepEqual(f.headings(), []);
  assert.ok(f.labels().includes('app.string.no_items'));
});
test('return locates the same first visible work after reordering, including the profile row', () => {
  const f = fixture();
  f.scroll(4);
  f.view.onPageHide();
  A.snapshot = h.snapshot([work(0), work(6), work(2), work(4)]);
  f.view.onPageShow();
  assert.equal(f.total(), 4);
  assert.equal(f.callbacks.size, 1);
  const restore = [...f.callbacks][0];
  restore(); restore();
  assert.deepEqual(f.scrolls, [[2, false, 'start']]);
  assert.equal(f.callbacks.size, 0);
});
for (const reason of ['lock', 'hidden', 'account', 'removed', 'denied']) {
  test('pending layout and previous card cannot act after ' + reason, () => {
    const f = fixture(1, [work(0), work(2), work(4)]);
    const click = f.card('Credit 2');
    f.scroll(2); f.view.onPageHide(); f.view.onPageShow();
    assert.equal(f.callbacks.size, 1);
    const restore = [...f.callbacks][0];
    if (reason === 'lock') { f.view.locked = true; f.view.lockChanged(); }
    if (reason === 'hidden') f.view.onPageHide();
    if (reason === 'account') h.activate('other');
    if (reason === 'removed') f.view.removeWork('work2');
    if (reason === 'denied') { f.view.authorizationError(new Error('forbidden')); assert.equal(f.total(), 0); }
    click(); restore();
    assert.equal(f.callbacks.size, 0);
    assert.deepEqual(f.routes, []); assert.deepEqual(f.scrolls, []);
  });
}
(async () => {
  for (const { name, run } of tests) { await run(); console.log('PASS ' + name); }
  console.log(tests.length + ' actor window checks passed');
})().catch(e => { console.error(e); process.exitCode = 1; });
