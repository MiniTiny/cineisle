// The SDK generates both LazyForEach bindings. This consumer chooses explicit windows on each axis.
const assert = require('node:assert/strict');
const { render, flat } = require('./brand-forms.test.cjs');
const tests = [];
const test = (name, run) => tests.push({ name, run });
function section(n, count = 10) {
  return { id: 'library-' + n, kind: 'latest', libraryId: 'lib-' + n, name: 'Library ' + n, collectionType: 'movies',
    items: Array.from({ length: count }, (_, i) => ({ Id: n + '-' + i, Type: 'Movie', Name: 'Film ' + n + '-' + i })) };
}
const sections = Array.from({ length: 24 }, (_, i) => section(i));
function fixture(initial = sections, scale = 1) {
  const opened = [], played = [], visits = [];
  const horizontal = new Map();
  let top = 0, source, reloads = 0, windows = [], rowKeys = [];
  const listener = { onDataReloaded() { reloads++; } };
  const lazyForEach = {
    create(_id, owner, data, generate, key) {
      const shelf = owner.section;
      if (!shelf) {
        if (source !== data) {
          source?.unregisterDataChangeListener(listener);
          source = data;
          source.registerDataChangeListener(listener);
        }
      }
      const start = shelf ? horizontal.get(shelf.id) ?? 0 : top;
      const keys = [], ids = [];
      for (let i = start; i < Math.min(start + (shelf ? 3 : 2), data.totalCount()); i++) {
        const row = data.getData(i);
        keys.push(key(row, i)); ids.push(shelf ? row.Id : row.id);
        generate(row, i);
      }
      assert.equal(keys.length, new Set(keys).size);
      if (shelf) windows.push({ id: shelf.id, count: data.totalCount(), ids, keys, data, shelf: owner });
      else rowKeys = keys;
    },
    pop() {}
  };
  const ui = render('Index', { signedIn: true, ready: true, locked: false, discoveryVisible: true,
    tab: 1, homeSections: initial, lazyForEach, viewportWidth: scale === 2 ? 760 : 360,
    viewportHeight: scale === 2 ? 280 : 800, landscape: scale === 2,
    open: item => opened.push(item), quickPlay: (item, id) => played.push([item, id]),
    openLibrary: row => visits.push(row) }, scale);
  const p = ui.view;
  function draw(first = top) {
    top = first; windows = []; rowKeys = [];
    ui.events.length = 0; ui.roots.length = 0; ui.childViews.length = 0;
    p.initialRender();
  }
  const cards = () => ui.events.filter(e => e[0] === 'card').map(e => e[1]);
  const action = id => ui.childViews.find(v => v.props?.item?.Id === id).props;
  const all = () => flat(ui.roots).filter(n => n.type === 'Button' &&
    n.attrs.accessibilityText?.[0] === 'app.string.view_all').map(n => n.attrs.onClick[0]);
  return { p, ui, draw, cards, action, all, horizontal, opened, played, visits, windows: () => windows,
    rowKeys: () => rowKeys, total: () => source.totalCount(), reloads: () => reloads };
}
for (const scale of [1, 2]) test('two independent windows reach every shelf and film at ' + scale + 'x', () => {
  const f = fixture(sections, scale);
  assert.equal(f.total(), 24);
  assert.deepEqual(f.windows().map(w => [w.id, w.count]), [['library-0', 10], ['library-1', 10]]);
  assert.notEqual(f.windows()[0].data, f.windows()[1].data);
  assert.deepEqual(f.cards(), ['0-0', '0-1', '0-2', '1-0', '1-1', '1-2']);
  f.horizontal.set('library-0', 8); f.draw();
  assert.deepEqual(f.cards(), ['0-8', '0-9', '1-0', '1-1', '1-2']);
  f.horizontal.set('library-23', 9); f.draw(23);
  assert.deepEqual(f.cards(), ['23-9']);
  const card = f.action('23-9');
  card.onSelect(card.item); f.all()[0]();
  assert.deepEqual(f.opened.map(item => item.Name), ['Film 23-9']);
  assert.deepEqual(f.visits.map(row => row.libraryId), ['lib-23']);
});
test('an initially empty feed inserts a late shelf and preserves the other shelf identities', () => {
  const f = fixture([]);
  assert.equal(f.total(), 0); assert.deepEqual(f.cards(), []);
  f.p.showHome([section(1)]); assert.equal(f.total(), 1); f.draw();
  const key = f.rowKeys()[0], old = f.action('1-0'), viewAll = f.all()[0];
  f.p.showHome([section(0), section(1)]); f.draw();
  assert.equal(f.rowKeys()[1], key);
  const replacement = section(1); replacement.name = 'Updated'; replacement.items[0].Name = 'Updated film';
  f.p.showHome([section(0), replacement]); f.draw();
  assert.notEqual(f.rowKeys()[1], key);
  old.onSelect(old.item); viewAll();
  assert.equal(f.opened[0].Name, 'Updated film'); assert.equal(f.visits[0].name, 'Updated');
  f.p.showHome([section(0)]); f.draw();
  old.onSelect(old.item); viewAll();
  assert.equal(f.opened.length, 1); assert.equal(f.visits.length, 1);
  assert.equal(f.total(), 1); assert.ok(f.reloads() >= 4);
});
test('a mounted horizontal list publishes changed metadata, removals and an empty replacement', () => {
  const f = fixture([section(3)]), row = f.windows()[0];
  const seen = [];
  const listener = { onDataReloaded() { seen.push(row.data.totalCount()); } };
  row.data.registerDataChangeListener(listener);
  const changed = section(3, 2); changed.items[1].Name = 'Fresh';
  row.shelf.section = changed;
  assert.equal(row.data.getData(1).Name, 'Fresh');
  row.shelf.section = section(3, 0);
  assert.deepEqual(seen, [2, 0]);
  row.data.unregisterDataChangeListener(listener);
  row.shelf.section = section(3, 1);
  assert.deepEqual(seen, [2, 0]);
});
test('continue watching and next up keep separate quick play owners for the same episode', () => {
  const episode = { Id: 'shared', Type: 'Episode', Name: 'Episode', SeriesName: 'Show' };
  const rows = ['resume', 'nextup'].map(id => ({ id, kind: id, name: '', libraryId: '', items: [episode] }));
  const f = fixture(rows);
  assert.deepEqual(f.cards(), ['shared', 'shared']); assert.equal(f.all().length, 0);
  const actions = f.ui.childViews.filter(v => v.props?.item?.Id === 'shared').map(v => v.props);
  assert.equal(actions.length, 2);
  f.p.showHome([rows[1]]);
  actions.forEach(a => a.onPlay(a.item));
  assert.deepEqual(f.played.map(pair => pair[1]), ['nextup']);
});
for (const reason of ['refresh', 'account', 'lock', 'authorization', 'leave']) {
  test('retained shelf and card actions are inert after ' + reason, () => {
    const f = fixture(), card = f.action('0-1'), all = f.all()[0];
    if (reason === 'refresh') {
      const key = f.rowKeys()[0];
      ++f.p.generation; f.draw();
      assert.notEqual(f.rowKeys()[0], key);
      f.all()[0](); assert.equal(f.visits.length, 1); f.visits.length = 0;
    }
    if (reason === 'account') f.ui.AppService.client = {};
    if (reason === 'lock') f.p.locked = true;
    if (reason === 'authorization') {
      f.p.homeError = 'permission_denied'; f.p.homeSections = [];
      assert.equal(f.total(), 0);
    }
    if (reason === 'leave') {
      let removed;
      f.ui.AppService.unsubscribeAccount = listener => { removed = listener; };
      f.p.onPageHide();
      assert.equal(typeof removed, 'function');
      assert.equal(removed, f.p.accountChanged);
    }
    card.onSelect(card.item); card.onPlay(card.item); all();
    assert.deepEqual([f.opened, f.played, f.visits], [[], [], []]);
  });
}
(async () => {
  for (const { name, run } of tests) { await run(); console.log('PASS ' + name); }
  console.log(tests.length + ' home shelf window checks passed');
})().catch(error => { console.error(error); process.exitCode = 1; });
