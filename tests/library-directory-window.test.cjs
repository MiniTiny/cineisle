// Compile the real Index page. Windows here specify requested cells, not a device prefetch count.
const assert = require('node:assert/strict');
const { render, flat, button } = require('./brand-forms.test.cjs');
const h = require('./feature-regression.test.cjs');
const { AppService: A } = h.load('service/AppService.ets');
const { AppLock } = h.load('service/AppLock.ets');
const tests = [];
const test = (name, run) => tests.push({ name, run });
const library = i => ({ Id: 'lib' + i, Type: 'CollectionFolder', CollectionType: i % 2 ? 'movies' : 'tvshows',
  Name: 'Library ' + i, ImageTags: { Primary: 'art-' + i } });
const libraries = Array.from({ length: 120 }, (_, i) => library(i));
const settle = () => new Promise(setImmediate);

function fixture(extra = {}, scale = 1) {
  h.reset();
  const client = h.activate();
  let first = 0, source, reloads = 0;
  const windows = [], jumps = [], calls = [];
  const listener = { onDataReloaded() { reloads++; } };
  const lazyForEach = {
    create(_id, _owner, data, generate, key) {
      if (!source) { source = data; data.registerDataChangeListener(listener); }
      assert.equal(data, source);
      const keys = [];
      for (let index = first; index < Math.min(first + 6, data.totalCount()); index++) {
        const row = data.getData(index);
        keys.push(key(row, index));
        generate(row, index);
      }
      assert.equal(new Set(keys).size, keys.length);
      windows.push(keys);
    },
    pop() {}
  };
  client.items = async params => {
    calls.push(Object.fromEntries(params.map(p => [p.key, p.value])));
    return { Items: [], TotalRecordCount: 0 };
  };
  client.libraries = async () => libraries;
  const ui = render('Index', { signedIn: true, ready: true, discoveryVisible: true, locked: false,
    appService: A, appLock: AppLock, sessionClient: client, tab: 2, libraries, lazyForEach, ...extra }, scale);
  const p = ui.view;
  const nodes = () => flat(ui.roots);
  const grid = () => nodes().find(n => n.type === 'Grid');
  const names = () => nodes().filter(n => n.type === 'Button').map(n => n.attrs.accessibilityText?.[0])
    .filter(name => String(name).startsWith('Library '));
  const click = name => nodes().find(n => n.type === 'Button' && n.attrs.accessibilityText?.[0] === name).attrs.onClick[0];
  const draw = (start = 0) => { first = start; ui.roots.length = 0; p.initialRender(); };
  const scroll = () => grid().attrs.onScrollIndex[0];
  grid().args[0].scrollToIndex = (...args) => jumps.push(args);
  return { client, p, ui, nodes, names, draw, grid, click, windows, scroll, jumps, calls,
    total: () => source.totalCount(), reloads: () => reloads };
}
for (const [width, height, scale] of [[360, 800, 1], [760, 280, 2]]) {
  test('directory exposes all rows but builds only requested artwork at ' + width + '/' + scale, () => {
    const f = fixture({ viewportWidth: width, viewportHeight: height, landscape: width > height }, scale);
    assert.equal(f.total(), 120);
    assert.equal(f.nodes().filter(n => n.type === 'GridItem').length, 6);
    assert.equal(f.ui.childViews.filter(v => typeof v.visibleArea === 'function').length, 6);
    assert.deepEqual(f.names(), ['Library 0', 'Library 1', 'Library 2', 'Library 3', 'Library 4', 'Library 5']);
    f.draw(117);
    assert.deepEqual(f.names(), ['Library 117', 'Library 118', 'Library 119']);
    f.p.items = [library(200)]; f.p.mediaItemsChanged();
    assert.equal(f.total(), 120);
  });
}
test('directory watcher republishes metadata and resolves a retained ID against the latest row', async () => {
  const f = fixture(), old = f.click('Library 1');
  const row = { ...library(1), CollectionType: 'boxsets', Name: 'Library changed', ImageTags: { Primary: 'fresh' } };
  f.p.libraries = [library(0)];
  old(); assert.equal(f.calls.length, 0);
  f.p.libraries = [library(0), row]; f.draw();
  assert.equal(f.reloads(), 2); assert.equal(f.total(), 2);
  assert.notEqual(f.windows[0][1], f.windows[1][1]);
  assert.equal(f.windows[0][0], f.windows[1][0]);
  assert.deepEqual(f.names(), ['Library 0', 'Library changed']);
  old(); await settle();
  assert.equal(f.p.sectionTitle, 'Library changed'); assert.equal(f.p.collectionType, 'boxsets');
  assert.equal(f.calls[0].ParentId, 'lib1');
});
test('a late online response cannot replace newer cards or make the old visit clickable', async () => {
  const f = fixture(), old = f.click('Library 0'), wait = h.deferred();
  f.client.libraries = () => wait.promise;
  const pending = f.p.load();
  assert.equal(f.total(), 0);
  f.client.libraries = async () => [library(0), library(8)];
  await f.p.load();
  wait.resolve([library(75)]); await pending;
  f.draw(); assert.deepEqual(f.names(), ['Library 0', 'Library 8']);
  old(); assert.deepEqual(f.calls, []);
  f.click('Library 8')(); await settle();
  assert.equal(f.calls[0].ParentId, 'lib8');
});
async function returning(cached = false, rows = [...libraries.slice(70), ...libraries.slice(0, 70)]) {
  const f = fixture();
  f.draw(16);
  const stale = f.scroll();
  f.click('Library 17')(); await settle();
  assert.equal(f.p.parentId, 'lib17'); assert.equal(f.p.mode, 'library');
  f.client.libraries = async () => rows;
  if (cached) {
    A.snapshot = h.snapshot([], rows);
    A.experience.update(s => { s.offline = true; });
    f.p.cacheMessage = 'Cached';
  }
  assert.equal(f.p.onBackPress(), true); await settle();
  assert.equal(f.p.mode, ''); assert.equal(f.total(), rows.length);
  f.draw();
  stale(0, 5);
  assert.deepEqual(f.jumps, []);
  return f;
}
for (const cached of [false, true]) test('return locates the moved ID once with cache banner ' + cached, async () => {
  const f = await returning(cached);
  const scroll = f.scroll();
  scroll(0, 5); scroll(0, 5);
  assert.deepEqual(f.jumps, [[cached ? 68 : 67, false, 'start']]);
  f.draw(67); assert.equal(f.names()[0], 'Library 17');
});
test('removed and already visible libraries do not force a jump', async () => {
  for (const rows of [[library(9)], [library(9), library(17)]]) {
    const f = await returning(false, rows);
    f.scroll()(0, 1); assert.deepEqual(f.jumps, []);
  }
});
for (const reason of ['refresh', 'lock', 'account', 'leave']) {
  test('old directory callbacks expire on ' + reason, async () => {
    const f = await returning(), old = f.click('Library 70'), scroll = f.scroll();
    if (reason === 'refresh') await f.p.load();
    if (reason === 'lock') { f.p.locked = true; f.p.catalogUpdated(); f.p.locked = false; }
    if (reason === 'account') { h.activate('other'); f.p.resetAccountState(); assert.equal(f.total(), 0); }
    if (reason === 'leave') f.p.onPageHide();
    old(); scroll(0, 5);
    assert.equal(f.p.parentId, ''); assert.deepEqual(f.jumps, []);
    assert.equal(f.calls.length, 1);
  });
}
(async () => {
  for (const { name, run } of tests) { await run(); console.log('PASS ' + name); }
  console.log(tests.length + ' library directory checks passed');
})().catch(error => { console.error(error); process.exitCode = 1; });
