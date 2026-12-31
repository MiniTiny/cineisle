// SDK-compiled actor rows and page lifecycle with controlled navigation and layout.
const assert = require('node:assert/strict');
const { render, flat } = require('./brand-forms.test.cjs');
const h = require('./feature-regression.test.cjs');
const { AppService: service } = h.load('service/AppService.ets');
const { AppLock } = h.load('service/AppLock.ets');
const strings = h.load('utils/Strings.ets');
const tests = [];
const test = (name, run) => tests.push([name, run]);
const id = '1a0759abbc3d4aa88113ceee812b5571';
const alias = '1A0759AB-BC3D-4AA8-8113-CEEE812B5571';
const tick = () => new Promise(setImmediate);
const credit = (key, name, count) => ({
  ...h.film('film-' + key, [{ Id: key, Name: name, Type: 'Actor' }]),
  UserData: { Played: true, PlayCount: count }
});

async function setup() {
  h.reset();
  strings.initializeStrings(h.context.resourceManager);
  const client = h.activate();
  const routes = [], calls = [], layouts = new Set(), data = {};
  service.snapshot = h.snapshot([credit('a', 'Amber', 6), credit('b', 'Bronze', 5),
    credit('j', 'Jade', 4), credit(id, 'Indigo', 2), credit('s', 'Silver', 1)]);
  const ui = render('Index', { appService: service, appLock: AppLock, strings, sessionClient: client,
    router: { async pushUrl(route) { routes.push(route); await data.gate; } },
    tab: 3, signedIn: true, ready: true, discoveryVisible: true, locked: false });
  const p = ui.view, context = p.getUIContext();
  p.getUIContext = () => ({ ...context, getUIObserver: () => ({
    on(name, callback) { assert.equal(name, 'didLayout'); layouts.add(callback); },
    off(name, callback) { assert.equal(name, 'didLayout'); assert.ok(layouts.delete(callback)); }
  }) });
  p.actorScroller = {
    getItemRect(index) { calls.push(['rect', index]); return { x: 0, y: 52, height: 144, width: 360 }; },
    scrollToIndex(...args) { calls.push(['row', ...args]); }
  };
  await p.load();
  function draw() {
    p.actorProfilesChanged();
    ui.roots.length = 0;
    p.initialRender();
    return flat(ui.roots);
  }
  function tap(name = 'Indigo') {
    const control = draw().find(n => n.type === 'Button' && n.attrs.accessibilityText?.[0] === name);
    assert.ok(control, name);
    control.attrs.onClick[0]();
    return control.attrs.onClick[0];
  }
  async function back() { p.onPageHide(); p.onPageShow(); await tick(); }
  function layout() { [...layouts].forEach(fn => fn()); }
  function visible(first) {
    draw().find(n => n.type === 'List').attrs.onScrollIndex[0](first, p.profiles.length);
  }
  return { p, client, routes, data, draw, calls, tap, layouts, back, layout, visible };
}

test('after a rank and name change only the matching person is restored and can reopen', async () => {
  const f = await setup();
  const stale = f.tap();
  assert.equal(f.routes[0].params.personId, id);
  service.snapshot = h.snapshot([credit('different', 'Indigo', 9), credit(alias, 'Violet', 8),
    credit('s', 'Silver', 4), credit('j', 'Jade', 2)]);
  await f.back();
  assert.equal(f.layouts.size, 1);
  assert.deepEqual(f.calls, [['rect', 4]]);
  f.layout();
  assert.equal(f.layouts.size, 0);
  assert.deepEqual(f.calls[1].slice(0, 4), ['row', 2, false, 'start']);
  assert.equal(f.calls[1][4].extraOffset.value, -52);
  stale();
  assert.equal(f.routes.length, 1);
  f.tap('Violet');
  assert.equal(f.routes[1].params.personId, alias);
  assert.equal(f.routes[1].params.personName, 'Violet');
});
test('a same-name replacement never receives a removed actor position', async () => {
  const f = await setup();
  f.tap();
  service.snapshot = h.snapshot([credit('other', 'Indigo', 4)]);
  await f.back();
  f.layout();
  assert.deepEqual(f.calls, [['rect', 4]]);
});
test('follow-only filter and search keep their meaning after unfollowing in detail', async () => {
  const f = await setup();
  service.experience.update(s => { s.follows = [{ id, acknowledged: [] }, { id: 's', acknowledged: [] }]; });
  f.p.followedOnly = true;
  f.p.actorQuery = 'i';
  await f.p.load();
  f.tap();
  service.experience.update(s => { s.follows = [{ id: 's', acknowledged: [] }]; });
  await f.back();
  f.layout();
  assert.deepEqual(Array.from(f.p.profiles, row => row.person.Id), ['s']);
  assert.equal(f.p.actorQuery, 'i');
  assert.equal(f.p.followedOnly, true);
  assert.deepEqual(f.calls, [['rect', 1]]);
});
test('a short landscape or larger font uses the new row without stale offsets', async () => {
  const f = await setup();
  f.tap();
  await f.back();
  f.p.viewportWidth = 760;
  f.p.viewportHeight = 280;
  f.layout();
  assert.deepEqual(f.calls[1], ['row', 4, false, 'start']);
  f.tap();
  await f.back();
  f.p.fontScale = 2;
  f.layout();
  assert.deepEqual(f.calls[3], ['row', 4, false, 'start']);
});
test('a detached scroller falls back to identity and counts a status row once', async () => {
  const f = await setup();
  f.p.cacheMessage = 'cache';
  f.p.actorScroller.getItemRect = index => { f.calls.push(['rect', index]); throw new Error('detached'); };
  f.tap();
  await f.back();
  f.p.message = 'banner';
  f.layout();
  assert.deepEqual(f.calls, [['rect', 5], ['row', 5, false, 'start']]);
});
test('manual scrolling, filtering and refreshing cancel a queued layout jump', async () => {
  const f = await setup();
  for (const cancel of [() => f.draw().find(n => n.type === 'List').attrs.onScrollStart[0](),
    () => f.p.refreshActors(true), () => f.p.load()]) {
    f.tap();
    await f.back();
    const [late] = f.layouts;
    await cancel();
    assert.equal(f.layouts.size, 0);
    late();
  }
  assert.deepEqual(f.calls.map(c => c[0]), ['rect', 'rect', 'rect']);
});
test('lock, hide, account replacement and filter changes during layout suppress the old callback', async () => {
  for (const change of [f => { f.p.locked = true; f.p.catalogUpdated(); }, f => f.p.onPageHide(),
    f => { f.client.session.userId = 'other'; }, f => { f.p.actorOrder = 'name'; },
    f => { f.p.actorTag = 'genre:comedy'; }]) {
    const f = await setup();
    f.tap();
    await f.back();
    assert.equal(f.layouts.size, 1);
    change(f);
    f.layout();
    assert.equal(f.layouts.size, 0);
    assert.deepEqual(f.calls, [['rect', 4]]);
  }
});
test('a failed push is cleared, and its late rejection cannot cancel a later visit', async () => {
  const f = await setup();
  const gate = h.deferred();
  f.data.gate = gate.promise;
  f.tap();
  f.data.gate = undefined;
  f.tap('Silver');
  gate.reject(new Error('old navigation'));
  await tick();
  assert.equal(f.p.message, '');
  await f.back();
  f.layout();
  assert.equal(f.calls.at(-1)[1], 5);
  f.data.gate = Promise.reject(new Error('new navigation'));
  f.tap();
  await tick();
  assert.equal(f.p.actorReturn, undefined);
  await f.back();
  assert.equal(f.layouts.size, 0);
});
test('tab return restores the same person after rank, name and UUID spelling change', async () => {
  const f = await setup();
  f.visible(4);
  f.tap('app.string.tab_more');
  service.snapshot = h.snapshot([credit('other', 'Indigo', 10), credit(alias, 'Violet', 9), credit('s', 'Silver', 5)]);
  f.tap('app.string.tab_actors');
  f.layout(); f.layout();
  assert.deepEqual(f.calls.map(c => c.slice(0, 2)), [['rect', 4], ['row', 2]]);
  assert.equal(f.calls[1][4].extraOffset.value, -52);
  f.tap('Violet');
  assert.equal(f.routes[0].params.personId, alias);
});
test('actor query and followed only filter survive navigation without a same-name replacement', async () => {
  const f = await setup();
  service.experience.update(s => { s.follows = [{ id, acknowledged: [] }, { id: 's', acknowledged: [] }]; });
  f.p.actorQuery = 'i'; f.p.followedOnly = true;
  await f.p.load();
  f.visible(1);
  f.tap('app.string.tab_more');
  service.snapshot = h.snapshot([credit('other', 'Indigo', 10), credit('s', 'Silver', 4)]);
  f.tap('app.string.tab_actors');
  f.layout();
  assert.equal(f.p.actorQuery, 'i');
  assert.equal(f.p.followedOnly, true);
  assert.deepEqual(Array.from(f.p.profiles, row => row.person.Id), ['s']);
  assert.deepEqual(f.calls, [['rect', 1]]);
});
for (const query of ['i', 'indigo']) test('rebuilding an actor query only cancels positioning for a real edit: ' + query, async () => {
  const f = await setup();
  f.p.actorQuery = 'i';
  await f.p.load();
  f.visible(1);
  f.tap('app.string.tab_more');
  f.tap('app.string.tab_actors');
  const input = f.draw().find(n => n.type === 'TextInput');
  assert.equal(input.args[0].text, 'i');
  input.attrs.onChange[0](query);
  f.layout();
  assert.equal(f.p.actorQuery, query);
  assert.deepEqual(f.calls.map(c => c.slice(0, 2)), query === 'i' ? [['rect', 1], ['row', 1]] : [['rect', 1]]);
});
test('an echoed query still refreshes a replaced catalog before positioning', async () => {
  const f = await setup();
  f.p.actorQuery = 'i';
  await f.p.load();
  f.visible(1);
  f.tap('app.string.tab_more');
  f.tap('app.string.tab_actors');
  const input = f.draw().find(n => n.type === 'TextInput');
  service.snapshot = h.snapshot([credit('x', 'Iris', 8)]);
  input.attrs.onChange[0]('i');
  f.layout();
  assert.deepEqual(Array.from(f.p.profiles, row => row.person.Id), ['x']);
  assert.deepEqual(f.calls, [['rect', 1]]);
});
test('actor navigation and recommendation navigation preserve distinct anchors', async () => {
  const f = await setup();
  f.client.recommend = async () => [h.film('first'), h.film('second')];
  f.p.discover = false;
  f.p.libraryScroller = {
    getItemRect(i) { f.calls.push(['card', i]); return { y: 7, height: 108 }; },
    scrollToIndex(i) { f.calls.push(['grid', i]); }
  };
  f.visible(4);
  f.tap('app.string.tab_recommend');
  await tick();
  f.draw().find(n => n.type === 'Grid').attrs.onScrollIndex[0](2, 2);
  f.tap('app.string.tab_actors');
  f.layout();
  f.tap('app.string.tab_recommend');
  await tick();
  f.layout();
  assert.deepEqual(f.calls.map(c => c.slice(0, 2)), [['rect', 4], ['card', 2], ['row', 4], ['grid', 2]]);
});
test('actor search can close via the header without reloading or losing position', async () => {
  const f = await setup();
  f.visible(4);
  const generation = f.p.generation;
  f.p.toggleSearch(); f.p.toggleSearch();
  f.layout();
  assert.equal(f.p.generation, generation);
  assert.deepEqual(f.calls.map(c => c.slice(0, 2)), [['rect', 4], ['row', 4]]);
});
for (const change of ['query', 'tag', 'order', 'account', 'lock', 'gesture', 'reload']) test('actor tab restoration expires on ' + change, async () => {
  const f = await setup();
  f.visible(4);
  f.tap('app.string.tab_more');
  if (change === 'account') f.client.session.userId = 'other';
  if (change === 'query') f.p.actorQuery = 'i';
  if (change === 'tag') f.p.actorTag = 'genre:comedy';
  if (change === 'order') f.p.actorOrder = 'name';
  if (change === 'lock') { f.p.locked = true; f.p.catalogUpdated(); f.p.locked = false; }
  f.tap('app.string.tab_actors');
  if (change === 'gesture') f.draw().find(n => n.type === 'List').attrs.onScrollStart[0]();
  if (change === 'reload') await f.p.load();
  f.layout();
  assert.deepEqual(f.calls, [['rect', 4]]);
});
(async () => {
  for (const [name, run] of tests) {
    await run();
    console.log('PASS', name);
  }
  console.log(tests.length + ' actor list return tests passed.');
})().catch(error => { console.error(error); process.exitCode = 1; });
