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
  client.rootLibraries = async () => [library('b')];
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
  function tab(name) {
    draw();
    const button = flat(ui.roots).find(n => n.type === 'Button' && n.attrs.accessibilityText?.[0] === 'app.string.tab_' + name);
    assert.ok(button, name);
    button.attrs.onClick[0]();
    return loading;
  }
  return { p, client, calls, layouts, routes, data, draw, open, back, layout, ui, tab, pending: () => loading };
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
function browse(f, first = 3) {
  const lists = f.draw();
  lists[0].attrs.onScrollIndex[0](first, 3);
  for (const [list, index] of [[lists[1], 4], [lists[3], 7]]) {
    list.attrs.onScrollStart[0]();
    list.attrs.onScrollIndex[0](index, index + 2);
    list.attrs.onScrollStop[0]();
  }
}
test('bottom tabs follow the same shelf and horizontal works through a fresh load', async () => {
  const f = await fixture();
  browse(f);
  await f.tab('more');
  assert.equal(f.p.tab, 4);
  f.data.order.reverse();
  f.data.b.splice(2, 0, f.data.b.splice(7, 1)[0]);
  f.data.b[2].Name = 'Moved';
  await f.tab('home');
  assert.equal(f.p.tab, 1);
  const lists = f.draw();
  assert.equal(lists[2].args[0].initialIndex, 2);
  assert.equal(lists[1].args[0].initialIndex, 4);
  assert.equal(lists[3].args[0].initialIndex, 0);
  assert.equal(f.p.homeSections[1].items[2].Name, 'Moved');
  f.layout(); f.layout();
  assert.deepEqual(f.calls[0], ['rect', 3]);
  assert.deepEqual(f.calls[1].slice(0, 4), ['row', 2, false, 'start']);
  assert.equal(f.calls[1][4].extraOffset.value, -40);
  assert.equal(f.calls.length, 2);
  await f.tab('home');
  f.layout();
  assert.equal(f.calls.length, 2);
  assert.equal(f.draw()[1].args[0].initialIndex, 0);
});
test('switching across several tabs and refreshing elsewhere keeps the original home position', async () => {
  const f = await fixture();
  browse(f);
  await f.tab('more');
  await f.p.load();
  await f.tab('actors');
  await f.tab('home');
  f.layout();
  assert.equal(f.draw()[3].args[0].initialIndex, 7);
  assert.equal(f.calls.at(-1)[1], 3);
  assert.equal(f.calls.at(-1)[0], 'row');
});
test('home view all and return via the home button retains the shelf', async () => {
  const f = await fixture();
  browse(f);
  f.client.items = async () => ({ Items: [], TotalRecordCount: 0 });
  f.p.homeLibrary('library-b')();
  await f.pending();
  assert.equal(f.p.parentId, 'b');
  await f.tab('home');
  f.layout();
  assert.equal(f.draw()[3].args[0].initialIndex, 7);
  assert.equal(f.calls.at(-1)[0], 'row');
});
async function viewAll(f) {
  browse(f);
  f.client.items = async () => ({ Items: [h.film('full')], TotalRecordCount: 1 });
  const cards = flat(f.ui.roots).filter(n => n.type === 'Button' && n.attrs.accessibilityText?.[0] === 'app.string.view_all');
  assert.equal(cards.length, 2);
  cards[1].attrs.onClick[0]();
  await f.pending();
  assert.equal(f.p.tab, 2);
  assert.equal(f.p.parentId, 'b');
}
function libraryButton(f, name) {
  f.draw();
  const control = flat(f.ui.roots).find(n => n.type === 'Button' && n.attrs.accessibilityText?.[0] === 'app.string.' + name);
  assert.ok(control, name);
  return control.attrs.onClick[0];
}
for (const route of ['system', 'header', 'search', 'refresh']) test('view all returns directly to the refreshed home shelf via ' + route, async () => {
  const f = await fixture();
  await viewAll(f);
  if (route === 'search') {
    await libraryButton(f, 'search_hint')();
    assert.equal(f.routes[0].params.searchOnly, true);
    await f.back();
    assert.equal(f.p.parentId, 'b');
  }
  if (route === 'refresh') await f.p.load();
  f.data.order.reverse();
  f.data.b.splice(2, 0, f.data.b.splice(7, 1)[0]);
  if (route === 'system') assert.equal(f.p.onBackPress(), true);
  else libraryButton(f, 'back')();
  await f.pending();
  assert.equal(f.p.tab, 1);
  assert.equal(f.p.mode, '');
  assert.equal(f.p.parentId, '');
  assert.equal(service.experience.snapshot().tab, 1);
  assert.equal(f.draw()[2].args[0].initialIndex, 2);
  f.layout();
  assert.deepEqual(f.calls.at(-1).slice(0, 2), ['row', 2]);
  assert.equal(f.calls.at(-1)[4].extraOffset.value, -40);
  assert.equal(f.p.onBackPress(), false);
});
test('view all highlights Home and cannot divert the next directory visit', async () => {
  const f = await fixture();
  await viewAll(f);
  const highlighted = name => flat(f.ui.roots).some(n => n.type === 'Image' && n.args[0] === 'app.media.nav_' + name + '_active');
  f.draw();
  assert.ok(highlighted('home'));
  assert.ok(!highlighted('more'));
  await f.tab('more');
  libraryButton(f, 'tab_library')();
  await f.pending();
  f.p.libraryAction('b')();
  await f.pending();
  assert.equal(f.p.parentId, 'b');
  f.draw();
  assert.ok(highlighted('more'));
  assert.ok(!highlighted('home'));
  libraryButton(f, 'back')();
  await f.pending();
  assert.equal(f.p.tab, 2);
  assert.equal(f.p.mode, '');
  assert.equal(f.p.directoryTarget, 'b');
  assert.equal(f.p.onBackPress(), true);
  assert.equal(f.p.tab, 4);
});
test('back during view all discards a late response even if the catalog has not settled', async () => {
  const f = await fixture(), gate = h.deferred();
  browse(f);
  f.client.items = () => gate.promise;
  f.p.homeLibrary('library-b')();
  const pending = f.pending();
  assert.equal(f.p.busy, true);
  libraryButton(f, 'back')();
  await f.pending();
  gate.resolve({ Items: [h.film('late')], TotalRecordCount: 1 });
  await pending;
  f.layout();
  assert.equal(f.p.tab, 1);
  assert.equal(f.p.items.some(i => i.Id === 'late'), false);
  assert.deepEqual(f.calls.at(-1).slice(0, 2), ['row', 3]);
});
test('a lock clears the scroll target but keeps the home route for the same account', async () => {
  const f = await fixture();
  await viewAll(f);
  const back = libraryButton(f, 'back');
  f.p.locked = true; f.p.catalogUpdated();
  assert.equal(f.p.onBackPress(), false);
  back();
  assert.equal(f.p.parentId, 'b');
  f.p.locked = false; f.p.catalogUpdated();
  back();
  assert.equal(f.p.parentId, 'b');
  assert.equal(f.p.onBackPress(), true);
  await f.pending();
  f.layout();
  assert.equal(f.p.tab, 1);
  assert.equal(f.calls.some(c => c[0] === 'row'), false);
});
test('closing the home search form returns to the scrolled shelf', async () => {
  const f = await fixture();
  browse(f);
  f.p.toggleSearch();
  assert.equal(f.p.searchExpanded, true);
  f.p.closeSearch();
  await f.pending();
  f.layout();
  assert.equal(f.draw()[3].args[0].initialIndex, 7);
  assert.equal(f.calls.at(-1)[0], 'row');
});
test('toggling the home search header back restores the shelf without another load', async () => {
  const f = await fixture();
  browse(f);
  const current = f.p.generation;
  f.p.toggleSearch(); f.p.toggleSearch();
  f.layout();
  assert.equal(f.p.generation, current);
  assert.equal(f.draw()[3].args[0].initialIndex, 7);
  assert.deepEqual(f.calls.at(-1).slice(0, 2), ['row', 3]);
});
test('a late scroll index from the previous tab visit cannot move the new one', async () => {
  const f = await fixture();
  const old = f.draw()[0].attrs.onScrollIndex[0];
  await f.tab('more');
  await f.tab('home');
  browse(f, 2);
  old(1, 2);
  await f.tab('more');
  await f.tab('home');
  f.layout();
  assert.deepEqual(f.calls.at(-1).slice(0, 2), ['row', 2]);
});
test('a missing shelf never restores an unrelated row on tab return', async () => {
  const f = await fixture();
  browse(f);
  await f.tab('more');
  f.data.order = ['a'];
  await f.tab('home');
  f.layout();
  assert.deepEqual(f.calls, [['rect', 3]]);
  assert.equal(f.draw()[2].args[0].initialIndex, 0);
});
test('the menu at the top stays visible after a horizontal swipe and tab change', async () => {
  const f = await fixture();
  browse(f, 0);
  await f.tab('more');
  await f.tab('home');
  f.layout();
  assert.equal(f.draw()[1].args[0].initialIndex, 4);
  assert.equal(f.calls.some(c => c[0] === 'row'), false);
});
test('a delayed tab reload respects user scrolling before completion', async () => {
  const f = await fixture(), gate = h.deferred();
  browse(f);
  await f.tab('more');
  f.client.latest = id => id === 'b' ? gate.promise : Promise.resolve(f.data[id]);
  const pending = f.tab('home');
  await new Promise(setImmediate);
  assert.equal(f.p.busy, true);
  f.draw()[0].attrs.onScrollStart[0]();
  gate.resolve(f.data.b);
  await pending;
  f.layout();
  assert.deepEqual(f.calls, [['rect', 3]]);
});
test('a rapid second departure retains the pending shelf and rejects the old layout callback', async () => {
  const f = await fixture();
  browse(f);
  await f.tab('more');
  await f.tab('home');
  const [old] = f.layouts;
  await f.tab('more');
  old();
  assert.equal(f.layouts.size, 0);
  await f.tab('home');
  f.layout();
  assert.deepEqual(f.calls.map(c => c.slice(0, 2)), [['rect', 3], ['row', 3]]);
});
for (const change of ['identity', 'lock', 'dispose', 'reset']) test('discard saved home tab position on ' + change, async () => {
  const f = await fixture();
  browse(f);
  await f.tab('more');
  if (change === 'identity') f.client.session.userId = 'other';
  if (change === 'lock') {
    f.p.locked = true; f.p.catalogUpdated(); f.p.locked = false;
  }
  if (change === 'dispose') f.p.aboutToDisappear();
  if (change === 'reset') f.p.resetAccountState();
  f.p.switchTab(1);
  await f.pending();
  f.layout();
  assert.equal(f.calls.some(c => c[0] === 'row'), false);
  assert.equal(f.draw()[1].args[0].initialIndex, 0);
});
(async () => {
  for (const { name, run } of tests) {
    await run();
    console.log('ok', name);
  }
  console.log(tests.length + ' home detail return tests passed');
})().catch(error => { console.error(error); process.exitCode = 1; });
