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
    create(_id, owner, data, generate, key) {
      // The intermediate Actors tab owns a separate, empty list in this fixture.
      if (owner.tab === 3) {
        assert.equal(data, owner.actorSource);
        assert.equal(data.totalCount(), 0);
        return;
      }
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
  client.rootLibraries = async () => libraries;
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
  f.client.rootLibraries = () => wait.promise;
  const pending = f.p.load();
  assert.equal(f.total(), 0);
  f.client.rootLibraries = async () => [library(0), library(8)];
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
  f.client.rootLibraries = async () => rows;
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
function scrolled() {
  const f = fixture(), p = f.p, layouts = new Set(), context = p.getUIContext();
  A.experience.update(state => { state.tab = 4; });
  p.getUIContext = () => ({ ...context, getUIObserver: () => ({
    on(event, callback) { assert.equal(event, 'didLayout'); layouts.add(callback); },
    off(event, callback) { assert.equal(event, 'didLayout'); assert.ok(layouts.delete(callback)); }
  }) });
  f.grid().args[0].getItemRect = index => {
    assert.equal(index, 38);
    return { y: -24, height: 124 };
  };
  f.scroll()(38, 43);
  const tap = name => { f.draw(); f.click('app.string.' + name)(); };
  const layout = () => [...layouts].forEach(callback => callback());
  const moved = [...libraries.slice(10), ...libraries.slice(0, 10)];
  f.client.rootLibraries = async () => moved;
  return { ...f, moved, tap, layout };
}
function checkJump(f, cell) {
  f.layout(); f.layout();
  assert.equal(f.jumps.length, 1);
  assert.deepEqual(f.jumps[0].slice(0, 3), [cell, false, 'start']);
  assert.equal(f.jumps[0][3].extraOffset.value, 24);
}
for (const via of ['close', 'header', 'system', 'results', 'other tab']) {
  test('directory follows the first visible library after ' + via, async () => {
    const f = scrolled();
    if (via === 'other tab') {
      f.tap('tab_actors');
      f.tap('tab_more');
    } else {
      f.tap('search_hint');
      assert.ok(f.p.searchExpanded);
      if (via === 'header') f.tap('search_hint');
      if (via === 'close') f.tap('close_search');
      if (via === 'results') {
        f.p.search = 'Blue Island';
        f.p.performSearch(); await settle();
        assert.equal(f.p.mode, 'search');
      }
      if (via === 'system' || via === 'results') assert.equal(f.p.onBackPress(), true);
    }
    await settle();
    assert.equal(f.p.tab, 2);
    assert.equal(f.p.mode, '');
    assert.equal(f.p.searchExpanded, false);
    assert.equal(A.experience.snapshot().tab, 4);
    checkJump(f, via === 'header' ? 38 : 28);
  });
}
test('a cached directory counts the status row once after leaving search', async () => {
  const f = scrolled();
  f.tap('search_hint');
  A.snapshot = h.snapshot([], f.moved);
  A.experience.update(state => { state.offline = true; });
  f.tap('close_search'); await settle();
  assert.equal(f.p.usingCache, true);
  checkJump(f, 29);
});
test('a resized directory locates the same ID without a stale offset', async () => {
  const f = scrolled();
  f.tap('tab_actors'); f.p.viewportWidth = 820;
  f.tap('tab_more'); await settle(); f.layout();
  assert.deepEqual(f.jumps, [[28, false, 'start']]);
});
test('explicit Back leaves the directory and does not reopen it on the next More visit', async () => {
  const f = scrolled();
  f.tap('search_hint'); f.tap('back');
  assert.equal(f.p.tab, 4);
  f.tap('tab_actors'); f.tap('tab_more'); await settle(); f.layout();
  assert.equal(f.p.tab, 4);
  assert.deepEqual(f.jumps, []);
});
for (const change of ['removed', 'refresh', 'gesture', 'lock', 'reset', 'token', 'dispose']) {
  test('directory return drops a pending jump on ' + change, async () => {
    const f = scrolled();
    f.tap('tab_actors');
    if (change === 'removed') f.client.rootLibraries = async () => [library(80), library(81)];
    if (change === 'lock') { f.p.locked = true; f.p.catalogUpdated(); f.p.locked = false; }
    if (change === 'reset') f.p.resetAccountState();
    if (change === 'token') f.client.session.token = 'rotated';
    if (change === 'dispose') f.p.aboutToDisappear();
    f.tap('tab_more'); await settle();
    if (['lock', 'reset', 'token', 'dispose'].includes(change)) assert.equal(f.p.tab, 4);
    else assert.equal(f.p.tab, 2);
    if (change === 'refresh') await f.p.load();
    if (change === 'gesture') { f.draw(); f.grid().attrs.onScrollStart[0](); }
    f.layout();
    assert.deepEqual(f.jumps, []);
  });
}
test('a second departure before the response retains the original anchor and rejects stale events', async () => {
  const f = scrolled(), wait = h.deferred();
  const stale = f.scroll();
  f.client.rootLibraries = () => wait.promise;
  f.tap('tab_actors'); f.tap('tab_more');
  assert.equal(f.p.busy, true);
  f.tap('tab_actors');
  f.client.rootLibraries = async () => f.moved;
  f.tap('tab_more'); await settle();
  stale(0, 5);
  wait.resolve([library(2)]); await settle();
  checkJump(f, 28);
});
(async () => {
  for (const { name, run } of tests) { await run(); console.log('PASS ' + name); }
  console.log(tests.length + ' library directory checks passed');
})().catch(error => { console.error(error); process.exitCode = 1; });
