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
const copy = value => JSON.parse(JSON.stringify(value));
const show = { Id: 'show', Type: 'Series', Name: 'North Shore' };
const ep = k => ({ Id: 'e' + k, Type: 'Episode', Name: 'Breaker ' + k, SeriesId: 'show', SeasonId: 's3' });
const first = { parent: 'show', id: 's3', kind: 'Season', scroll: 360, card: -73, width: 360, height: 800, scale: 1 };
const second = { parent: 's3', id: 'e7', kind: 'Episode', card: 18, width: 360, height: 800, scale: 1 };
const next = { ...first, id: 'e7', kind: 'NextUp', card: undefined };
const nav = (series, offset) => ({ origin: 1, visit: 9, series, offset });
const tick = () => new Promise(setImmediate);
function mounted(params, children, options = {}) {
  const routes = [], backs = [], jumps = [], scrolls = [], layouts = new Set();
  let calls = 0;
  const ui = render('Detail', { appService: AppService, strings, locked: false, loaded: false, busy: false,
    item: params.item, viewportWidth: 360, viewportHeight: 800, fontScale: 1,
    router: { getParams: () => copy(params), pushUrl: async r => routes.push(copy(r)), back: v => backs.push(v) },
    detailData: { loadDetail: async () => {
      ++calls;
      if (options.wait) await options.wait;
      if (options.error) throw options.error;
      return { item: params.item, children, nextUp: options.next, warning: '', offline: !!options.offline };
    } }
  });
  const p = ui.view, ctx = p.getUIContext();
  p.getUIContext = () => ({ ...ctx, getUIObserver: () => ({
    on: (event, fn) => layouts.add(fn), off: (event, fn) => layouts.delete(fn)
  }) });
  p.childScroller = {
    getItemRect: () => ({ width: 88, height: 140, x: 73, y: -18 }),
    scrollToIndex: (index, _smooth, _align, extra) => jumps.push([index, extra?.extraOffset.value]),
    currentOffset: () => ({ yOffset: 765 }), scrollTo: v => scrolls.push(v.yOffset)
  };
  p.detailScroller = { currentOffset: () => ({ yOffset: 360 }), scrollTo: v => scrolls.push(v.yOffset) };
  const ready = p.aboutToAppear();
  p.onPageShow();
  return { p, routes, backs, jumps, scrolls, ready, calls: () => calls,
    layout() { for (const fn of [...layouts]) fn(); },
    tab(target) {
      ui.roots.length = 0; p.initialRender();
      const button = flat(ui.roots).find(n => n.type === 'Button' && n.attrs.accessibilityText?.[0] === 'app.string.tab_' + target);
      assert.ok(button, target);
      return button.attrs.onClick[0];
    }
  };
}
function start() {
  h.reset(); strings.initializeStrings(h.context.resourceManager); return h.activate();
}
test('SDK season card keeps its own horizontal and parent reading offset, without child metadata', async () => {
  const f = fixture();
  f.view.navigation = nav(); f.draw(30);
  f.view.detailScroller.currentOffset = () => ({ yOffset: 362 });
  f.view.childScroller.getItemRect = () => ({ x: 80, width: 120 });
  await f.card('Volume 31')();
  const route = f.routes[0].params;
  assert.equal(route.seriesDepth, 1);
  assert.deepEqual(copy(route.navigation.series), [{ ...first, id: 's31', scroll: 362, card: -80, width: 320, height: 750 }]);
  f.view.aboutToDisappear();
});
test('series, season and episode round trip rechecks both parents and restores each reading position once', async () => {
  start();
  const a = mounted({ item: show, navigation: nav() }, [season(3)]);
  await a.ready; await a.p.openChild(a.p.children[0], undefined, 0); a.p.onPageHide();
  const b = mounted(a.routes[0].params, [ep(7)]);
  await b.ready; await b.p.openChild(b.p.children[0], undefined, 0); b.p.onPageHide();
  const c = mounted(b.routes[0].params, []);
  await c.ready;
  const tap = c.tab('more'); tap(); tap();
  assert.equal(c.backs.length, 1);
  const returned = copy(c.backs[0].params);
  assert.deepEqual(returned.series, [first, second]);
  assert.equal(returned.offset, 360);
  for (const f of [a,b,c]) f.p.aboutToDisappear();
  const root = mounted({ item: show, navigation: nav(returned.series, returned.offset) }, [season(1), season(3)]);
  await root.ready; root.p.onPageHide();
  const parent = mounted(root.routes[0].params, [ep(1), ep(5), { ...ep(7), Name: 'Fresh' }]);
  await parent.ready; parent.p.onPageHide();
  assert.equal(parent.routes[0].params.item.Name, 'Fresh');
  const leaf = mounted(parent.routes[0].params, []);
  await leaf.ready; leaf.layout(); leaf.layout();
  assert.deepEqual(leaf.scrolls, [360]);
  leaf.tab('home')(); assert.deepEqual(leaf.backs, [undefined]); leaf.p.aboutToDisappear();
  parent.p.onPageShow(); await tick(); parent.layout();
  assert.deepEqual(parent.jumps, [[3,18]]);
  assert.equal(parent.routes.length, 1);
  parent.tab('home')(); assert.deepEqual(parent.backs, [undefined]); parent.p.aboutToDisappear();
  root.p.onPageShow(); await tick(); root.layout();
  assert.deepEqual(root.jumps, [[1,-73]]); assert.deepEqual(root.scrolls, [360]);
  assert.equal(root.routes.length, 1); assert.equal(root.calls(), 2); root.p.aboutToDisappear();
});
test('return to a season itself restores its vertical offset without opening a child', async () => {
  start();
  const f = mounted({ item: show, navigation: nav([first], 765) }, [season(3)]);
  await f.ready;
  const g = mounted(f.routes[0].params, [ep(7)]); await g.ready; g.layout();
  assert.deepEqual(g.scrolls, [765]); assert.equal(g.routes.length, 0);
  g.tab('more')(); assert.equal(g.backs[0].params.offset, 765);
  f.p.aboutToDisappear(); g.p.aboutToDisappear();
});
for (const choice of ['same','changed','missing','other series']) test('Next Up revalidation, ' + choice, async () => {
  start();
  const v = choice === 'same' ? ep(7) : choice === 'changed' ? ep(8) : choice === 'missing' ? undefined : { ...ep(7), SeriesId: 'other' };
  const f = mounted({ item: show, navigation: nav([next], 295) }, [season(3)], { next: v });
  await f.ready; f.layout();
  if (choice === 'same') {
    assert.equal(f.routes[0].params.item.Id, 'e7'); assert.equal(f.routes[0].params.navigation.offset, 295);
    f.p.onPageHide(); f.p.onPageShow(); await tick(); f.layout();
  } else assert.equal(f.routes.length, 0);
  assert.deepEqual(f.scrolls, [360]); f.p.aboutToDisappear();
});
for (const reason of ['removed','type','parent','session','pin','hide','replaced','scroll','offline','error','tab']) {
  test('no late or stale season navigation on ' + reason, async () => {
    const client = start(), gate = h.deferred();
    const rows = reason === 'removed' ? [] : reason === 'type' ? [{ ...season(3), Type: 'Episode' }] :
      reason === 'parent' ? [{ ...season(3), SeriesId: 'other' }] : [season(3)];
    const f = mounted({ item: show, navigation: nav([first, second], 190) }, rows,
      { wait: gate.promise, offline: reason === 'offline', error: reason === 'error' ? Error('http_403') : undefined });
    if (reason === 'session') client.session.token += '-new';
    if (reason === 'pin') { f.p.locked = true; f.p.actionLockChanged(); }
    if (reason === 'hide') f.p.onPageHide();
    if (reason === 'replaced') h.activate('another');
    if (reason === 'scroll') f.p.detailScrollStart(f.p.readVisit)();
    if (reason === 'tab') f.p.tabAction()(4);
    gate.resolve(); await f.ready; f.layout();
    assert.equal(f.routes.length, 0); assert.ok(!f.scrolls.includes(190));
    f.p.aboutToDisappear();
  });
}
test('changed episode parent stops on season and removes the consumed path from a later tab action', async () => {
  start();
  const f = mounted({ item: season(3), navigation: nav([first,second], 450), seriesDepth: 1 }, [{ ...ep(7), SeasonId: 's8' }]);
  await f.ready; f.layout(); assert.equal(f.routes.length, 0);
  f.tab('more')(); assert.deepEqual(copy(f.backs[0].params.series), [first]); f.p.aboutToDisappear();
});
for (const action of ['shelf', 'next', 'replaced']) test('keep the scrolled season row across ' + action, async () => {
  start();
  const a = mounted({ item: show, navigation: nav() }, [season(1),season(3)], { next: ep(7) });
  await a.ready; a.p.firstSeason = 1;
  let navigation;
  if (action === 'shelf') {
    a.tab('more')();
    navigation = nav(a.backs[0].params.series, 360);
    assert.equal(navigation.series[0].kind, 'Shelf');
  } else {
    await a.p.openChild(a.p.nextUp);
    navigation = a.routes[0].params.navigation;
    assert.equal(navigation.series[0].shelf, 's3');
  }
  a.p.aboutToDisappear();
  const b = mounted({ item: show, navigation }, [season(0),season(1),season(3)], { next: ep(action === 'replaced' ? 8 : 7) });
  await b.ready;
  if (action === 'next') {
    assert.equal(b.routes[0].params.item.Id, 'e7');
    b.p.onPageHide(); b.p.onPageShow(); await tick();
  } else assert.equal(b.routes.length, 0);
  b.layout(); assert.deepEqual(b.jumps, [[2,-73]]);
  assert.deepEqual(b.scrolls, [360]);
  b.p.aboutToDisappear();
});
test('series routes reject invalid paths, extra depths and non-finite geometry', () => {
  const { detailNavigation } = h.load('utils/Navigation.ts');
  for (const path of [[first,first], [first,second,second], [next,second], [first,{ ...second, parent: 'x' }],
    [{ ...first, kind: 'Series' }], [{ ...first, card: NaN }], [{ ...second, height: 0 }]]) {
    assert.equal(detailNavigation(nav(path)), undefined);
  }
  assert.deepEqual(copy(detailNavigation(nav([{ ...first, privateField: 'omit' },second])).series), [first,second]);
});

(async () => {
  for (const { name, run } of tests) {
    await run();
    console.log('PASS ' + name);
  }
  console.log(tests.length + ' series season window checks passed');
})().catch(error => { console.error(error); process.exitCode = 1; });
