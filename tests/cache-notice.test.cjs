// DevEco-transformed pages and child controls. Native layout is checked separately.
const assert = require('node:assert/strict');
const { render, flat, button } = require('./brand-forms.test.cjs');
const h = require('./feature-regression.test.cjs');
const cases = [];
const test = (name, run) => cases.push({ name, run });
const movie = { Id: 'film', Name: 'Birch', Type: 'Movie', RunTimeTicks: 40000000,
  UserData: { PlaybackPositionTicks: 20000000 } };
const routes = {
  home: { tab: 1, offline: true },
  root: { tab: 2, libraries: [h.library('lib')] },
  library: { tab: 2, mode: 'library', parentId: 'lib', items: [movie], total: 1 },
  search: { tab: 1, mode: 'search', searchQuery: 'Birch', searchOnly: true, items: [movie], total: 1 },
  discovery: { tab: 0, discover: true },
  rewatch: { tab: 0, discover: false },
  detail: { loaded: true, item: movie }
};
function page(name, extra = {}, scale = 1) {
  return render(name === 'detail' ? 'Detail' : 'Index', {
    fixtureSession: h.session('a'), ready: true, signedIn: true, usingCache: true,
    viewportWidth: scale === 1 ? 360 : 740, viewportHeight: scale === 1 ? 780 : 280,
    ...routes[name], ...extra
  }, scale);
}
function redraw(f) {
  f.roots.length = 0;
  f.view.initialRender();
}
const labels = f => flat(f.roots).filter(n => n.type === 'Text').map(n => n.args[0]);
function dismiss(f) {
  const b = button(f, 'ok');
  assert.ok(b, 'cache notice has its own dismiss action');
  // The fixture resource manager resolves string IDs to their keys.
  assert.equal(b.attrs.accessibilityDescription[0], 'offline_cache');
  return b.attrs.onClick[0];
}
for (const name of Object.keys(routes)) {
  test(name + ' dismisses only the current notice and preserves the cached route', () => {
    const f = page(name), v = f.view;
    assert.equal(labels(f).filter(k => k === 'app.string.offline_cache').length, 1);
    const close = dismiss(f);
    const items = v.items, item = v.item, session = f.AppService.client;
    close(); close(); redraw(f);
    assert.equal(labels(f).includes('app.string.offline_cache'), false);
    assert.equal(button(f, 'ok'), undefined);
    assert.equal(v.usingCache, true);
    assert.equal(v.items, items);
    assert.equal(v.item, item);
    assert.equal(f.AppService.client, session);
    if (name === 'home') {
      assert.equal(v.homeRow(0), 2);
      assert.ok(labels(f).includes('app.string.offline_mode'));
    }
    if (name === 'library') assert.equal(v.gridCardCell(0), 1);
    if (name === 'search') assert.ok(labels(f).includes('app.string.search_cached_count'));
    if (name === 'detail') assert.equal(v.item.UserData.PlaybackPositionTicks, 20000000);
    if (name === 'detail') v.readVisit++; else v.browseVisit++;
    redraw(f);
    close(); redraw(f);
    assert.ok(labels(f).includes('app.string.offline_cache'));
    dismiss(f)(); redraw(f);
    assert.equal(button(f, 'ok'), undefined);
  });
}
for (const name of ['home', 'detail']) {
  test(name + ' lock, hidden page and another account reject retained dismissals', () => {
    const f = page(name), v = f.view, close = dismiss(f);
    const visible = name === 'home' ? 'discoveryVisible' : 'visible';
    v.locked = true; close(); v.locked = false;
    v[visible] = false; close(); v[visible] = true;
    const original = f.AppService.client;
    f.AppService.client = { session: h.session('b') };
    close(); f.AppService.client = original; redraw(f);
    assert.ok(labels(f).includes('app.string.offline_cache'));
    v.usingCache = false; redraw(f);
    assert.equal(button(f, 'ok'), undefined);
  });
  test(name + ' keeps independent warnings in a short window at double font scale', () => {
    const f = page(name, { message: 'read warning', cacheMessage: 'write warning' }, 2);
    dismiss(f)(); redraw(f);
    assert.ok(labels(f).includes('read warning'));
    if (name === 'home') {
      assert.ok(labels(f).includes('write warning'));
      assert.equal(f.view.homeRow(0), 3);
    }
  });
}
for (const { name, run } of cases) {
  run();
  console.log('PASS ' + name);
}
console.log(cases.length + ' cache notice UI checks passed. Host SDK fixtures only.');
