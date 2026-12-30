// SDK-built home, real progressive loader and deterministic data, layout and router boundaries.
const assert = require('node:assert/strict');
const { render, flat } = require('./brand-forms.test.cjs');
const h = require('./feature-regression.test.cjs');
const { AppService: service } = h.load('service/AppService.ets');
const { AppLock } = h.load('service/AppLock.ets');
const strings = h.load('utils/Strings.ets');
const tests = [];
const test = (name, run) => tests.push({ name, run });
const rows = prefix => Array.from({ length: 10 }, (_, i) => h.film(prefix + i));
const library = id => ({ ...h.library(id), CollectionType: 'movies' });
async function fixture() {
  h.reset();
  strings.initializeStrings(h.context.resourceManager);
  const client = h.activate(), calls = [], layouts = new Set(), routes = [];
  const data = { resume: rows('r'), a: rows('a'), b: rows('b'), order: ['a', 'b'] };
  client.resume = async () => data.resume;
  client.nextUp = async () => [];
  client.libraries = async () => data.order.map(library);
  client.latest = async id => data[id];
  const ui = render('Index', { appService: service, appLock: AppLock, strings,
    router: { async pushUrl(route) { if (data.error) throw data.error; routes.push(route); } },
    signedIn: true, ready: true, locked: false, discoveryVisible: true, tab: 1, sessionClient: client });
  const p = ui.view, context = p.getUIContext();
  p.getUIContext = () => ({ ...context, getUIObserver: () => ({
    on(name, callback) { assert.equal(name, 'didLayout'); layouts.add(callback); },
    off(name, callback) { assert.equal(name, 'didLayout'); assert.ok(layouts.delete(callback)); }
  }) });
  p.homeScroller = {
    getItemRect(index) { calls.push(['rect', index]); return { x: 0, y: 48, height: 260, width: 360 }; },
    scrollToIndex(...args) { calls.push(['row', ...args]); },
    scrollTo(opts) { calls.push(['top', opts]); }
  };
  const load = p.load.bind(p);
  let loading;
  p.load = (...args) => (loading = load(...args));
  await p.load();
  function draw() {
    ui.roots.length = ui.childViews.length = 0;
    p.initialRender();
    return flat(ui.roots).filter(n => n.type === 'List');
  }
  function open(id, index) {
    const item = p.homeSections.find(s => s.id === id).items[index];
    p.homeCard(id, false)(item);
  }
  function back() { p.onPageHide(); p.onPageShow(); return loading; }
  function layout() { [...layouts].forEach(fn => fn()); }
  return { p, client, calls, layouts, routes, data, draw, open, back, layout, ui };
}
test('selected shelf follows a moved title and independent horizontal windows survive', async () => {
  const f = await fixture();
  const lists = f.draw();
  assert.equal(lists.length, 4);
  for (const [list, first] of [[lists[1], 5], [lists[3], 7]]) {
    list.attrs.onScrollStart[0]();
    list.attrs.onScrollIndex[0](first, first + 2);
    list.attrs.onScrollStop[0]();
  }
  f.open('library-b', 9);
  assert.equal(f.routes[0].params.item.Id, 'b9');
  f.data.order.reverse();
  f.data.b.splice(4, 0, f.data.b.pop());
  f.data.b[4].Name = 'Fresh title';
  await f.back();
  assert.equal(f.layouts.size, 1);
  const refreshed = f.draw();
  assert.equal(refreshed[1].args[0].initialIndex, 5);
  assert.equal(refreshed[2].args[0].initialIndex, 4);
  assert.equal(refreshed[3].args[0].initialIndex, 0);
  f.layout();
  assert.equal(f.layouts.size, 0);
  assert.deepEqual(f.calls[0], ['rect', 3]);
  assert.deepEqual(f.calls[1].slice(0, 4), ['row', 2, false, 'start']);
  assert.equal(f.calls[1][4].extraOffset.value, -40);
  f.open('library-b', 4);
  assert.equal(f.routes[1].params.item.Name, 'Fresh title');
});
test('an immediate request failure cannot finish the batch before views are scheduled', async () => {
  const f = await fixture();
  const gate = h.deferred();
  f.client.resume = () => { throw new Error('temporary'); };
  f.client.libraries = () => gate.promise;
  f.open('library-b', 7);
  let done = false;
  const pending = f.back().then(() => { done = true; });
  await new Promise(setImmediate);
  assert.equal(done, false);
  assert.equal(f.p.busy, true);
  gate.resolve([library('b')]);
  await pending;
  assert.equal(f.p.homeFailures.length, 1);
  f.layout();
  assert.equal(f.calls.at(-1)[0], 'row');
});
test('waits for late shelves before restoring, with no jump after a user scroll', async () => {
  const f = await fixture();
  let release;
  const waiting = new Promise(resolve => { release = resolve; });
  f.client.latest = id => id === 'a' ? waiting : Promise.resolve(f.data[id]);
  f.open('resume', 9);
  const pending = f.back();
  await new Promise(setImmediate);
  assert.equal(f.p.busy, true);
  assert.equal(f.layouts.size, 0);
  const lists = f.draw();
  assert.equal(lists[1].args[0].initialIndex, 9);
  lists[0].attrs.onScrollStart[0]();
  release(f.data.a);
  await pending;
  f.layout();
  assert.equal(f.layouts.size, 0);
  assert.equal(f.calls.length, 1);
});
test('removed shelf and removed title never select an unrelated card', async () => {
  const f = await fixture();
  f.open('library-a', 7);
  f.data.order = ['b'];
  await f.back();
  f.layout();
  assert.equal(f.calls.length, 1);
  f.open('resume', 9);
  f.data.resume = f.data.resume.slice(0, 8);
  await f.back();
  f.layout();
  assert.equal(f.draw()[1].args[0].initialIndex, 0);
});
test('a detached list falls back to the current row, including a status row', async () => {
  const f = await fixture();
  f.p.homeScroller.getItemRect = () => { throw new Error('detached'); };
  f.open('resume', 7);
  await f.back();
  f.p.cacheMessage = 'warning';
  f.layout();
  assert.deepEqual(f.calls, [['row', 2, false, 'start']]);
});
test('manual reload cancels even a queued layout callback and clears positions', async () => {
  const f = await fixture();
  f.open('resume', 6);
  await f.back();
  const [late] = f.layouts;
  await f.p.load();
  assert.equal(f.layouts.size, 0);
  late();
  assert.equal(f.calls.length, 1);
  assert.equal(f.draw()[1].args[0].initialIndex, 0);
});
test('new identity, locked page or disappearing page cannot restore the old layout', async () => {
  for (const change of [f => { f.client.session.userId = 'another'; },
    f => { f.p.locked = true; }, f => f.p.aboutToDisappear()]) {
    const f = await fixture();
    f.open('resume', 8);
    await f.back();
    assert.equal(f.layouts.size, 1);
    change(f);
    f.layout();
    assert.equal(f.layouts.size, 0);
    assert.equal(f.calls.length, 1);
  }
});
test('failed route and authorization failure do not leave an active return', async () => {
  const f = await fixture();
  f.data.error = new Error('push');
  f.open('resume', 5);
  await new Promise(setImmediate);
  assert.equal(f.p.homeReturn, undefined);
  f.data.error = undefined;
  f.open('resume', 7);
  f.client.libraries = async () => { throw new Error('http_401'); };
  await f.back();
  assert.equal(f.layouts.size, 0);
  assert.equal(f.p.homeSections.length, 0);
});
(async () => {
  for (const { name, run } of tests) {
    await run();
    console.log('ok', name);
  }
  console.log(tests.length + ' home detail return tests passed');
})().catch(error => { console.error(error); process.exitCode = 1; });
