// The SDK compiles Index. Only navigation, viewport geometry and server responses are controlled.
const assert = require('node:assert/strict');
const { render, flat } = require('./brand-forms.test.cjs');
const h = require('./feature-regression.test.cjs');
const { AppService: service } = h.load('service/AppService.ets');
const { AppLock } = h.load('service/AppLock.ets');
const strings = h.load('utils/Strings.ets');
const tests = [];
const test = (name, run) => tests.push({ name, run });

const id = '1a0759abbc3d4aa88113ceee812b5571';
const alias = '1A0759AB-BC3D-4AA8-8113-CEEE812B5571';
const movie = key => ({ ...h.film(key), CommunityRating: 8.5, UserData: { Played: false } });
const tick = () => new Promise(setImmediate);

async function fixture(discover = false) {
  h.reset();
  strings.initializeStrings(h.context.resourceManager);
  const client = h.activate(), calls = [], layouts = new Set(), routes = [];
  const data = { rows: ['a', 'b', 'c', 'd', id, 'f', 'g'].map(movie), reads: 0 };
  client.discoveryCandidates = client.recommend = async () => { data.reads++; return data.rows; };
  const ui = render('Index', { appService: service, appLock: AppLock, strings,
    router: { async pushUrl(route) { if (data.error) throw data.error; routes.push(route); } },
    signedIn: true, ready: true, locked: false, discoveryVisible: true, tab: 0, discover, sessionClient: client });
  const p = ui.view, context = p.getUIContext();
  p.getUIContext = () => ({ ...context, getUIObserver: () => ({
    on(name, callback) { assert.equal(name, 'didLayout'); layouts.add(callback); },
    off(name, callback) { assert.equal(name, 'didLayout'); assert.ok(layouts.delete(callback)); }
  }) });
  p.libraryScroller = {
    getItemRect(index) { calls.push(['rect', index]); return { x: 0, y: 48, height: 260, width: 360 }; },
    scrollToIndex(...args) { calls.push(['row', ...args]); },
    scrollTo(opts) { calls.push(['top', opts]); }
  };
  const load = p.load.bind(p);
  let loading;
  p.load = (...args) => (loading = load(...args));
  await p.load();
  function open(key = id) {
    const item = p.items.find(row => row.Id === key);
    assert.ok(item);
    p.openRecommendation(item);
    return item;
  }
  function back() { p.onPageHide(); p.onPageShow(); return loading; }
  function layout() { [...layouts].forEach(fn => fn()); }
  function scroll() {
    ui.roots.length = 0;
    p.initialRender();
    flat(ui.roots).find(node => node.type === 'Grid').attrs.onScrollStart[0]();
  }
  return { p, calls, layouts, routes, client, data, open, back, layout, scroll };
}

for (const discover of [false, true]) {
  test((discover ? 'discover' : 'rewatch') + ' rechecks identity after loading and uses refreshed titles', async () => {
    const f = await fixture(discover);
    const first = f.p.items.findIndex(row => row.Id === id);
    const stale = f.open();
    assert.equal(f.routes[0].params.item.Id, id);
    const gate = h.deferred();
    f.client.recommend = f.client.discoveryCandidates = () => gate.promise;
    const loading = f.back();
    assert.equal(f.p.busy, true);
    assert.equal(f.layouts.size, 0);
    gate.resolve([movie('m'), { ...movie(alias), Name: 'New' }, movie('n')]);
    await loading;
    assert.equal(f.layouts.size, 1);
    assert.equal(f.p.discoveries.length, discover ? 3 : 0);
    f.layout();
    assert.equal(f.layouts.size, 0);
    assert.deepEqual(f.calls[0], ['rect', first + 1]);
    assert.deepEqual(f.calls[1].slice(0, 4), ['row', f.p.items.findIndex(row => row.Id === alias) + 1, false, 'start']);
    assert.equal(f.calls[1][4].extraOffset.value, -48);
    f.p.openRecommendation(stale);
    assert.equal(f.routes.length, 1);
    f.open(alias);
    assert.equal(f.routes[1].params.item.Name, 'New');
  });
}
test('removed or type-changed entries fall forward then backward, with no unrelated jump', async () => {
  const f = await fixture();
  f.open();
  f.data.rows = [movie('d'), { ...movie(alias), Type: 'Series' }, movie('f')];
  await f.back();
  f.layout();
  assert.equal(f.calls.at(-1)[1], 3);
  f.open('f');
  f.data.rows = [movie('m'), movie('d')];
  await f.back();
  f.layout();
  assert.equal(f.calls.at(-1)[1], 2);
  f.open('d');
  f.data.rows = [movie('z')];
  await f.back();
  f.layout();
  assert.deepEqual(f.calls.map(c => c[0]), ['rect', 'row', 'rect', 'row', 'rect']);
});
test('a smaller viewport or new font scale discards the old vertical offset', async () => {
  const f = await fixture();
  f.open();
  await f.back();
  f.p.viewportHeight = 320;
  f.p.viewportWidth = 720;
  f.layout();
  assert.deepEqual(f.calls.at(-1), ['row', 5, false, 'start']);
  f.open();
  await f.back();
  f.p.fontScale = 2;
  f.layout();
  assert.deepEqual(f.calls.at(-1), ['row', 5, false, 'start']);
});
test('a cache banner counts once and a detached grid can still restore the identity', async () => {
  const f = await fixture();
  f.p.usingCache = true;
  f.p.libraryScroller.getItemRect = index => { f.calls.push(['rect', index]); throw new Error('detached'); };
  f.open();
  await f.back();
  f.p.cacheMessage = 'warning';
  f.p.usingCache = true;
  f.layout();
  assert.deepEqual(f.calls, [['rect', 6], ['row', 6, false, 'start']]);
});
test('scroll takes priority at both the network and layout boundaries', async () => {
  const f = await fixture();
  const gate = h.deferred();
  f.client.recommend = () => gate.promise;
  f.open();
  const loading = f.back();
  f.scroll();
  gate.resolve(f.data.rows);
  await loading;
  assert.equal(f.layouts.size, 0);
  f.open();
  await f.back();
  const [late] = f.layouts;
  f.scroll();
  assert.equal(f.layouts.size, 0);
  late();
  assert.deepEqual(f.calls.map(c => c[0]), ['rect', 'rect']);
});
test('a queued return cannot override a manual reload or the next visit', async () => {
  const f = await fixture();
  f.open();
  await f.back();
  const [late] = f.layouts;
  await f.p.load();
  assert.equal(f.layouts.size, 0);
  f.open('c');
  await f.back();
  late();
  assert.equal(f.layouts.size, 1);
  f.layout();
  assert.equal(f.data.reads, 4);
  assert.deepEqual(f.calls.map(c => c[0]), ['rect', 'rect', 'row']);
  assert.equal(f.calls[2][1], 3);
});
test('a different mode, account, locked or hidden page cannot claim a pending layout', async () => {
  for (const change of [f => { f.p.discover = true; }, f => { f.client.session.userId = 'other'; },
    f => { f.p.locked = true; f.p.catalogUpdated(); }, f => f.p.onPageHide()]) {
    const f = await fixture();
    f.open();
    await f.back();
    assert.equal(f.layouts.size, 1);
    change(f);
    f.layout();
    assert.equal(f.layouts.size, 0);
    assert.equal(f.calls.length, 1);
  }
});
test('no restoration on route rejection or authorization failure', async () => {
  const f = await fixture();
  f.data.error = new Error('push');
  f.open();
  await tick();
  assert.equal(f.p.browseReturn, undefined);
  f.data.error = undefined;
  f.open();
  f.client.recommend = async () => { throw new Error('http_401'); };
  await f.back();
  assert.equal(f.layouts.size, 0);
  assert.equal(f.p.items.length, 0);
});
(async () => {
  for (const { name, run } of tests) {
    await run();
    console.log('PASS', name);
  }
  console.log(tests.length + ' recommendation detail return tests passed.');
})().catch(error => { console.error(error); process.exitCode = 1; });
