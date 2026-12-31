// Execute the SDK-generated Detail and MediaCard builders with a controlled horizontal window.
const assert = require('node:assert/strict');
const { render, flat } = require('./brand-forms.test.cjs');
const h = require('./feature-regression.test.cjs');
const { AppService } = h.load('service/AppService.ets');
const strings = h.load('utils/Strings.ets');
const tests = [];
const test = (name, run) => tests.push({ name, run });
const season = i => ({ Id: 's' + i, Type: 'Season', Name: 'Volume ' + i, SeriesId: 'show', IndexNumber: i });

function fixture(scale = 1) {
  h.reset();
  strings.initializeStrings(h.context.resourceManager);
  h.activate();
  const result = { item: { Id: 'show', Name: 'Fixture show', Type: 'Series' },
    children: Array.from({ length: 60 }, (_, i) => season(i)), offline: false, warning: '' };
  let source, first = 0, keys, reloads = 0;
  const routes = [];
  const listener = { onDataReloaded() { reloads++; } };
  const lazyForEach = {
    create(_id, _owner, data, generate, key) {
      source?.unregisterDataChangeListener(listener);
      source = data;
      source.registerDataChangeListener(listener);
      keys = [];
      for (let i = first; i < Math.min(first + 4, data.totalCount()); i++) {
        const child = data.getData(i);
        keys.push(key(child, i));
        generate(child, i);
      }
      assert.equal(new Set(keys).size, keys.length);
    },
    pop() {}
  };
  const ui = render('Detail', { realMediaCard: true, appService: AppService, strings, lazyForEach,
    detailData: { loadDetail: async () => { if (result.error) throw result.error; return result; },
      localDetailRoute: (item, downloaded) => ({ item, downloaded, offline: true }) },
    router: { pushUrl: async route => { if (result.rejectRoute) throw Error('route_failed'); routes.push(route); }, back: () => routes.push('back') },
    loaded: true, busy: false, locked: false, item: result.item, children: result.children,
    viewportWidth: scale === 1 ? 320 : 720, viewportHeight: scale === 1 ? 750 : 290 }, scale);
  const view = ui.view, nodes = () => flat(ui.roots);
  const titles = () => nodes().filter(n => n.type === 'Text' && /^Volume /.test(n.args[0])).map(n => n.args[0]);
  function draw(start = first) {
    first = start;
    ui.roots.length = 0;
    view.initialRender();
    return titles();
  }
  function card(title) {
    const column = nodes().find(n => n.type === 'Column' && n.attrs.onClick &&
      flat(n.children).some(c => c.type === 'Text' && c.args[0] === title));
    assert.ok(column, title);
    return column.attrs.onClick[0];
  }
  return { view, result, draw, titles, card, nodes, routes, count: () => source.totalCount(),
    keys: () => keys, reloads: () => reloads };
}

for (const scale of [1, 2]) test('only requested seasons render and the last opens at ' + scale + 'x', async () => {
  const f = fixture(scale);
  assert.deepEqual(f.titles(), ['Volume 0', 'Volume 1', 'Volume 2', 'Volume 3']);
  assert.equal(f.count(), 60);
  assert.deepEqual(f.draw(30), ['Volume 30', 'Volume 31', 'Volume 32', 'Volume 33']);
  assert.deepEqual(f.draw(58), ['Volume 58', 'Volume 59']);
  await f.card('Volume 59')();
  assert.equal(f.routes.length, 1);
  assert.equal(f.routes[0].url, 'pages/Detail');
  assert.equal(f.routes[0].params.item.Id, 's59');
  assert.equal(f.routes[0].params.offline, undefined);
  assert.deepEqual(f.draw(0), ['Volume 0', 'Volume 1', 'Volume 2', 'Volume 3']);
});
test('same ID after refresh gets a new callback and reordered season metadata', async () => {
  const f = fixture();
  f.draw(58);
  const old = f.card('Volume 59'), keys = f.keys();
  f.result.children = [{ ...season(59), Name: 'Volume renamed' }, season(1)];
  await f.view.refresh();
  assert.equal(f.reloads(), 1);
  assert.equal(f.count(), 2);
  assert.deepEqual(f.draw(0), ['Volume renamed', 'Volume 1']);
  assert.notDeepEqual(f.keys(), keys);
  await old();
  assert.deepEqual(f.routes, []);
  await f.card('Volume renamed')();
  assert.equal(f.routes[0].params.item.Name, 'Volume renamed');
});
test('identical season records occupy distinct slots and replacements rebind both', async () => {
  const f = fixture();
  f.result.children = [season(5), season(5)];
  await f.view.refresh();
  assert.deepEqual(f.draw(), ['Volume 5', 'Volume 5']);
  const keys = f.keys(), old = f.card('Volume 5');
  await f.view.refresh();
  f.draw();
  assert.ok(f.keys().every(key => !keys.includes(key)));
  await old();
  assert.deepEqual(f.routes, []);
});
for (const downloaded of [false, true]) test('local season route retains downloaded scope ' + downloaded, async () => {
  const f = fixture();
  f.view.fromDownloads = downloaded;
  f.result.offline = !downloaded;
  f.result.children = [season(32)];
  await f.view.refresh();
  assert.deepEqual(f.draw(), ['Volume 32']);
  await f.card('Volume 32')();
  const params = f.routes[0].params;
  assert.equal(params.item.Id, 's32');
  assert.equal(params.offline, true);
  assert.equal(params.downloaded, downloaded);
});
test('empty response withdraws the list, later data restores it', async () => {
  const f = fixture(), old = f.card('Volume 0');
  f.result.children = [];
  await f.view.refresh();
  assert.equal(f.count(), 0);
  assert.deepEqual(f.draw(), []);
  await old();
  assert.deepEqual(f.routes, []);
  f.result.children = [season(4)];
  await f.view.refresh();
  assert.deepEqual(f.draw(), ['Volume 4']);
});
test('authorization failure clears visible and offscreen seasons', async () => {
  const f = fixture(), old = f.card('Volume 2');
  f.result.error = Error('http_401');
  await f.view.refresh();
  assert.equal(f.view.authorizationFailed, true);
  assert.equal(f.count(), 0);
  await old();
  assert.deepEqual(f.routes, []);
});
test('lock and account change reject stale navigation and drop old data', async () => {
  const f = fixture(), old = f.card('Volume 3');
  f.view.locked = true;
  await old();
  assert.deepEqual(f.routes, []);
  f.view.locked = false;
  h.activate('other');
  f.view.onPageShow();
  await old();
  assert.equal(f.count(), 0);
  assert.deepEqual(f.routes, ['back']);
});
for (const mode of ['online', 'downloaded', 'reflow', 'old scroll', 'rejected route']) {
  test('return to a season tracks its horizontal slot after reorder, ' + mode, async () => {
    const f = fixture(), v = f.view, jumps = [], layouts = new Set();
    v.fromDownloads = mode === 'downloaded';
    f.draw(30);
    const list = f.nodes().find(n => n.type === 'List');
    const scroller = list.args[0]?.scroller;
    assert.ok(scroller);
    scroller.getItemRect = i => { assert.equal(i, 31); return { x: 84.5, y: 10, width: 120, height: 200 }; };
    scroller.scrollToIndex = (...args) => jumps.push(structuredClone(args));
    const context = v.getUIContext();
    v.getUIContext = () => ({ ...context, getUIObserver: () => ({
      on(_, fn) { layouts.add(fn); }, off(_, fn) { layouts.delete(fn); }
    }) });
    f.result.rejectRoute = mode === 'rejected route';
    await f.card('Volume 31')();
    if (f.result.rejectRoute) assert.deepEqual(f.routes, []);
    else assert.equal(f.routes[0].params.item.Id, 's31');
    v.onPageHide();
    f.result.children = [season(77), ...f.result.children];
    v.onPageShow(); await new Promise(setImmediate);
    if (mode === 'reflow') v.fontScale = 2;
    if (mode === 'old scroll') list.attrs.onScrollStart[0]();
    for (const fn of [...layouts]) fn();
    assert.equal(layouts.size, 0);
    const jump = [32, false, 'start'];
    if (mode !== 'reflow') jump.push({ extraOffset: { value: -84.5, unit: 'vp' } });
    assert.deepEqual(jumps, f.result.rejectRoute ? [] : [jump]);
    v.aboutToDisappear();
  });
}
(async () => {
  for (const { name, run } of tests) {
    await run();
    console.log('PASS ' + name);
  }
  console.log(tests.length + ' series season window checks passed');
})().catch(error => { console.error(error); process.exitCode = 1; });
