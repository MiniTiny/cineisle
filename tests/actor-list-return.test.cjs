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
    router: { getParams: () => data.result, async pushUrl(route) { routes.push(route); await data.gate; } },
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
const copy = v => JSON.parse(JSON.stringify(v));
const bookmark = { firstId: 'work-2', offset: 19, tag: '', unwatched: true, expanded: true };
const person = { Id: id, Type: 'Actor', Name: 'Indigo' };
const works = () => Array.from({ length: 10 }, (_, i) => ({
  Id: 'work-' + i, Name: 'Film ' + i, Type: i < 7 ? 'Movie' : 'Series', People: [person],
  Genres: ['Crime'], UserData: { Played: i === 0 }
}));
function profile(params, rows = works(), delay) {
  h.reset(); strings.initializeStrings(h.context.resourceManager);
  const client = h.activate(), pushed = [], backs = [], jumps = [], layouts = new Set();
  client.detail = async () => {
    if (delay) await delay;
    return { Id: id, Name: 'Indigo', Type: 'Person', Overview: 'Biography '.repeat(55) };
  };
  service.snapshot = h.snapshot(rows);
  const ui = render('Actor', { appService: service, appLock: AppLock, strings, client, locked: false,
    router: { getParams: () => copy(params), pushUrl: async r => pushed.push(copy(r)), back: r => backs.push(r) } });
  const p = ui.view, context = p.getUIContext();
  p.visible = false;
  p.getUIContext = () => ({ ...context, getUIObserver: () => ({
    on: (name, fn) => layouts.add(fn), off: (name, fn) => layouts.delete(fn)
  }) });
  p.creditScroller = {
    getItemRect: () => ({ y: -19, height: 160 }),
    scrollToIndex: (i, smooth, align, extra) => jumps.push([i, extra?.extraOffset.value])
  };
  p.aboutToAppear(); p.onPageShow();
  function draw() { ui.roots.length = 0; p.initialRender(); return flat(ui.roots); }
  function control(label) {
    return draw().find(n => n.type === 'Button' && n.attrs.accessibilityText?.[0] === 'app.string.' + label)?.attrs.onClick[0];
  }
  return { p, client, draw, control, backs, pushed, jumps, layouts, layout() { [...layouts].forEach(fn => fn()); } };
}
function actorRoute(actor, offset) {
  return { personId: id, personName: person.Name, navigation: { origin: 3, visit: 9, actor, offset } };
}
test('profile tab reads the actual filter, biography and visible credit once', async () => {
  const f = profile(actorRoute()); await tick();
  const checkbox = f.draw().find(n => n.type === 'Checkbox');
  checkbox.attrs.onChange[0](true);
  f.control('actor_overview_expand')();
  f.draw().find(n => n.type === 'List').attrs.onScrollIndex[0](2);
  const leave = f.control('tab_home');
  leave(); leave();
  assert.deepEqual(copy(f.backs), [{ url: 'pages/Index', params: { target: 1, visit: 9, actor: bookmark } }]);
  f.p.aboutToDisappear();
});
test('a fresh profile resolves credit identity after reorder and keeps only unwatched items', async () => {
  const rows = works(); rows.splice(5, 0, rows.splice(2, 1)[0]);
  const f = profile(actorRoute(bookmark), rows); await tick();
  assert.equal(f.p.overviewExpanded, true);
  assert.equal(f.p.unwatched, true);
  assert.equal(f.p.creditCount, 9);
  f.layout(); f.layout();
  assert.deepEqual(f.jumps, [[5, 19]]);
  f.p.aboutToDisappear();
});
test('a nested work restores its own offset, then Back restores the filtered credits once', async () => {
  const saved = { ...bookmark, tag: 'genre:crime', workId: 'work-8', workType: 'Series' };
  const f = profile(actorRoute(saved, 220)); await tick();
  assert.equal(f.pushed.length, 1);
  const d = f.pushed[0];
  assert.equal(d.url, 'pages/Detail'); assert.equal(d.params.item.Id, 'work-8');
  assert.equal(d.params.navigation.offset, 220);
  assert.deepEqual(d.params.navigation.actor, saved);
  f.p.onPageHide(); f.p.onPageShow(); await tick(); f.layout();
  assert.equal(f.pushed.length, 1); assert.equal(f.p.tag, 'genre:crime');
  assert.deepEqual(f.jumps, [[2, 19]]);
  f.p.aboutToDisappear();
});
for (const change of ['missing', 'type', 'watched', 'missing tag', 'drag', 'pin', 'hide', 'session', 'store']) {
  test('a delayed profile cannot reopen an invalid work after ' + change, async () => {
    const rows = works(), gate = h.deferred();
    const saved = { ...bookmark, workId: 'work-3', workType: 'Movie' };
    if (change === 'missing') rows.splice(3, 1);
    if (change === 'type') rows[3].Type = 'Series';
    if (change === 'watched') rows[3].UserData.Played = true;
    if (change === 'missing tag') saved.tag = 'genre:missing';
    const f = profile(actorRoute(saved, 35), rows, gate.promise);
    if (change === 'drag') f.draw().find(n => n.type === 'List').attrs.onScrollStart[0]();
    if (change === 'pin') { f.p.locked = true; f.p.lockChanged(); f.p.locked = false; }
    if (change === 'hide') f.p.onPageHide();
    if (change === 'session') f.client.session.token = 'changed';
    if (change === 'store') service.experience = Object.create(service.experience);
    gate.resolve(); await tick(); f.layout();
    assert.deepEqual(f.pushed, []);
    if (['drag', 'pin', 'hide', 'session', 'store'].includes(change)) assert.deepEqual(f.jumps, []);
    f.p.aboutToDisappear();
  });
}
for (const loss of ['lock', 'hidden', 'session', 'offline', 'released']) {
  test('actor navigation ignores a captured control on ' + loss, async () => {
    const f = profile(actorRoute()); await tick();
    const leave = f.control('tab_recommend');
    if (loss === 'lock') { f.p.locked = true; f.p.lockChanged(); f.p.locked = false; }
    if (loss === 'hidden') f.p.onPageHide();
    if (loss === 'session') f.client.session.token = 'changed';
    if (loss === 'offline') service.experience.update(s => { s.offline = true; });
    if (loss === 'released') f.p.aboutToDisappear();
    leave(); assert.equal(f.backs.length, 0); f.p.aboutToDisappear();
  });
}
for (const loss of ['valid', 'removed', 'query', 'account', 'lock', 'stale', 'malformed']) {
  test('actors tab resolves the current person on return after ' + loss, async () => {
    const f = await setup(); f.tap();
    const first = f.routes[0].params.navigation;
    assert.equal(first.origin, 3);
    f.data.result = { target: 4, visit: first.visit, actor: bookmark };
    if (loss === 'stale') f.data.result.visit++;
    if (loss === 'malformed') f.data.result.actor = { ...bookmark, offset: Infinity };
    await f.back();
    if (loss === 'stale' || loss === 'malformed') {
      assert.equal(f.p.tab, 3); assert.equal(f.routes.length, 1); return;
    }
    assert.equal(f.p.tab, 4);
    service.snapshot = h.snapshot([credit('other', 'Indigo', 8),
      credit(loss === 'removed' ? 'new' : alias, 'Violet', 6)]);
    if (loss === 'query') f.p.actorQuery = 'violet';
    if (loss === 'account') f.client.session.token = 'new';
    if (loss === 'lock') f.p.clearTabPositions();
    f.tap('app.string.tab_actors');
    await tick();
    if (loss !== 'valid') { assert.equal(f.routes.length, 1); return; }
    const second = f.routes[1].params;
    assert.equal(second.personId, alias); assert.equal(second.personName, 'Violet');
    assert.notEqual(first.visit, second.navigation.visit);
    assert.deepEqual(copy(second.navigation.actor), bookmark);
    await f.back(); f.layout();
    assert.equal(f.p.tab, 3); assert.equal(f.routes.length, 2);
    assert.equal(f.calls.at(-1)[4].extraOffset.value, -52);
  });
}
test('cast links and invalid roots preserve their caller without actor-tab controls', async () => {
  for (const navigation of [undefined, { origin: 1, visit: 2 }, { origin: 3, visit: 0 }]) {
    const f = profile({ personId: id, personName: 'Indigo', navigation }); await tick();
    assert.equal(f.control('tab_home'), undefined); f.p.aboutToDisappear();
  }
});
for (const target of ['tab_actors', 'tab_more']) test('a work opened from a profile handles ' + target, async () => {
  const f = profile(actorRoute()); await tick(); await f.p.openWork(f.p.works[1]);
  const backs = [], params = f.pushed[0].params;
  const ui = render('Detail', { ...params, loaded: true, busy: false, appService: service, appLock: AppLock, strings,
    router: { back: r => backs.push(r) }, detailScroller: { currentOffset: () => ({ yOffset: 301 }) } });
  const tap = flat(ui.roots).find(n => n.type === 'Button' && n.attrs.accessibilityText?.[0] === 'app.string.' + target).attrs.onClick[0];
  tap(); tap(); assert.equal(backs.length, 1);
  if (target === 'tab_actors') assert.equal(backs[0], undefined);
  else {
    assert.equal(backs[0].params.actor.workId, 'work-1');
    assert.equal(backs[0].params.offset, 301); assert.equal(backs[0].params.target, 4);
  }
  f.p.aboutToDisappear();
});

const castMovie = { Id: 'source', Name: 'Before', Type: 'Movie', People: [person] };
const castStep = { parent: 'source', type: 'Movie', id, offset: 220 };
function stackFor(p, pages = []) {
  const ctx = p.getUIContext(), jumps = [];
  p.getUIContext = () => ({ ...ctx, getRouter: () => ({
    getState: () => ({ index: pages.length + 1 }),
    getStateByIndex: index => ({ index, params: pages[index - 1] }),
    back: index => jumps.push(index)
  }) });
  return jumps;
}
async function castDetail(navigation, item = castMovie, options = {}) {
  h.reset(); strings.initializeStrings(h.context.resourceManager); h.activate();
  const pushed = [], backs = [], scrolls = [], layouts = new Set();
  const { view: p } = render('Detail', { item, appService: service, appLock: AppLock, strings,
    loaded: false, locked: false, busy: false,
    router: { getParams: () => copy({ item, navigation, seriesDepth: options.depth }),
      pushUrl: async r => { if (options.reject) throw Error('route'); pushed.push(copy(r)); }, back: r => backs.push(r) },
    detailData: { loadDetail: async () => ({ item, children: options.children ?? [], warning: '', offline: !!options.cache }) }
  });
  const ctx = p.getUIContext();
  p.getUIContext = () => ({ ...ctx, getUIObserver: () => ({
    on: (e, fn) => layouts.add(fn), off: (e, fn) => layouts.delete(fn)
  }) });
  const jumps = stackFor(p, options.stack);
  p.detailScroller = { currentOffset: () => ({ yOffset: 220 }), scrollTo: v => scrolls.push(v.yOffset) };
  const ready = p.aboutToAppear(); p.onPageShow(); await ready; await tick();
  return { p, pushed, backs, jumps, scrolls, layout: () => [...layouts].forEach(fn => fn()) };
}
const home = { origin: 1, visit: 9 };
const creditPosition = { ...bookmark, workId: 'work-3', workType: 'Movie' };
for (const origin of [0, 1, 4]) test('cast tab from ' + origin + ' preserves the profile and pops to its own work', async () => {
  const a = await castDetail({ ...home, origin });
  await a.p.openPerson({ ...person, Id: alias, Name: 'stale' }); await a.p.openPerson(person);
  assert.equal(a.pushed.length, 1);
  const params = a.pushed[0].params;
  assert.equal(params.personName, 'Indigo');
  assert.deepEqual(params.navigation.cast, [castStep]);
  a.p.aboutToDisappear();
  const b = profile(params); await tick();
  b.draw().find(n => n.type === 'Checkbox').attrs.onChange[0](true);
  b.control('actor_overview_expand')();
  b.draw().find(n => n.type === 'List').attrs.onScrollIndex[0](2);
  const leave = b.control(origin === 4 ? 'tab_home' : 'tab_more'); leave(); leave();
  assert.equal(b.backs.length, 1);
  const result = copy(b.backs[0].params);
  assert.deepEqual(result.cast, [{ ...castStep, position: bookmark }]);
  assert.equal(result.actor, undefined);
  b.p.aboutToDisappear();
  const c = await castDetail({ ...home, origin, cast: result.cast });
  assert.equal(c.pushed.length, 1); c.p.aboutToDisappear();
  const d = profile(c.pushed[0].params); await tick(); d.layout();
  assert.equal(d.p.unwatched, true); assert.equal(d.p.overviewExpanded, true);
  assert.deepEqual(d.jumps, [[2, 19]]);
  d.p.tabAction()(origin); assert.deepEqual(d.backs, [undefined]); d.p.aboutToDisappear();
});
test('cast credit preserves the root actor and separates the two reading positions', async () => {
  const root = { ...bookmark, workId: 'source', workType: 'Movie' };
  const route = { origin: 3, visit: 9, actor: root };
  const a = await castDetail(route); await a.p.openPerson(person); a.p.aboutToDisappear();
  const b = profile(a.pushed[0].params); await tick(); stackFor(b.p, [{ navigation: route, item: castMovie }]);
  await b.p.openWork(b.p.works[3]); assert.equal(b.pushed.length, 1);
  const { navigation, item } = b.pushed[0].params; b.p.aboutToDisappear();
  assert.deepEqual(navigation.actor, root);
  assert.equal(navigation.cast[0].position.workId, item.Id);
  assert.equal(navigation.castDepth, 1);
  const c = await castDetail(navigation, item);
  c.p.detailScroller.currentOffset = () => ({ yOffset: 910 });
  c.p.tabAction()(4);
  const result = copy(c.backs[0].params); c.p.aboutToDisappear();
  assert.equal(result.offset, 910); assert.equal(result.cast[0].offset, 220);
  const d = await castDetail({ ...route, cast: result.cast, offset: result.offset });
  const e = profile(d.pushed[0].params); await tick(); d.p.aboutToDisappear();
  assert.equal(e.pushed[0].params.navigation.offset, 910);
  assert.deepEqual(e.pushed[0].params.navigation.actor, root);
  assert.equal(e.pushed[0].params.item.Id, item.Id); e.p.aboutToDisappear();
});
for (const change of ['removed', 'role', 'id', 'type', 'cache', 'reject']) {
  test('cast restore consumes the request once on ' + change, async () => {
    const item = copy(castMovie);
    if (change === 'removed') item.People = [];
    if (change === 'role') item.People[0].Type = 'Director';
    if (change === 'id') item.Id = 'changed';
    if (change === 'type') item.Type = 'Series';
    const f = await castDetail({ ...home, cast: [castStep] }, item, { cache: change === 'cache', reject: change === 'reject' });
    f.layout(); assert.equal(f.pushed.length, 0);
    assert.equal(f.p.leavingTab, false); assert.equal(f.p.pendingCast, undefined);
    f.p.tabAction()(4); assert.equal(f.backs[0].params.cast, undefined); f.p.aboutToDisappear();
  });
}
test('a parent season is resolved before its cast and Back never replays the person', async () => {
  const item = { ...castMovie, Id: 'season', Type: 'Season', SeriesId: 'show' };
  const series = [{ parent: 'show', id: 'season', kind: 'Season', width: 360, height: 800, scale: 1 }];
  const path = { ...home, cast: [{ ...castStep, parent: 'season', type: 'Season', series, position: creditPosition }], offset: 430 };
  const a = await castDetail(path, { Id: 'show', Name: 'Coast', Type: 'Series' }, { children: [item] });
  assert.equal(a.pushed[0].url, 'pages/Detail'); a.p.aboutToDisappear();
  const b = await castDetail(a.pushed[0].params.navigation, item, { depth: 1 });
  assert.equal(b.pushed[0].url, 'pages/Actor'); assert.equal(b.pushed[0].params.navigation.offset, 430);
  b.p.onPageHide(); b.p.onPageShow(); await tick(); assert.equal(b.pushed.length, 1); b.p.aboutToDisappear();
});
test('same-visit person and work ancestors are reused', async () => {
  const parent = { navigation: home, item: works()[1] };
  const params = { personId: id, personName: person.Name, navigation: { ...home, castDepth: 0,
    cast: [{ ...castStep, parent: parent.item.Id }] } };
  const a = profile(params); await tick();
  const jumps = stackFor(a.p, [parent]); await a.p.openWork(parent.item);
  assert.deepEqual(jumps, [1]); assert.equal(a.pushed.length, 0); a.p.aboutToDisappear();
  const route = { ...home, castDepth: 1, cast: [{ ...castStep, position: creditPosition }] };
  const b = await castDetail(route, works()[3], { stack: [parent, params] });
  await b.p.openPerson(person); assert.deepEqual(b.jumps, [2]); assert.equal(b.pushed.length, 0); b.p.aboutToDisappear();
  const c = await castDetail(route, works()[3], { stack: [{ ...params, navigation: { ...home, visit: 8 } }] });
  await c.p.openPerson(person); assert.deepEqual(c.jumps, []); assert.equal(c.pushed.length, 1); c.p.aboutToDisappear();
});
test('a second actor keeps the first credit and drops the missing final work', async () => {
  const previous = { ...castStep, id: 'first-actor', position: creditPosition };
  const route = { ...home, cast: [previous], castDepth: 1 };
  const a = await castDetail(route, works()[3]);
  await a.p.openPerson(person);
  const params = a.pushed[0].params;
  assert.equal(params.navigation.castDepth, 1);
  assert.deepEqual(params.navigation.cast[0], previous);
  a.p.aboutToDisappear();
  params.navigation.cast[1].position = { ...bookmark, workId: 'gone', workType: 'Movie' };
  const b = profile(params); await tick(); b.layout();
  assert.equal(b.pushed.length, 0); assert.deepEqual(b.jumps, [[2, 19]]);
  b.control('tab_more')();
  const saved = copy(b.backs[0].params);
  assert.deepEqual(saved.cast[0], previous); assert.equal(saved.cast[1].position.workId, undefined);
  b.p.aboutToDisappear();
});
test('a cast action cannot leave after replacement of the session or a page hide', async () => {
  const a = await castDetail(home);
  service.client.session.userId = 'other';
  await a.p.openPerson(person); assert.equal(a.pushed.length, 0);
  a.p.onPageHide(); await a.p.openPerson(person); assert.equal(a.pushed.length, 0);
  a.p.aboutToDisappear();
});
test('invalid cast paths cannot activate profile controls', async () => {
  for (const cast of [[{ ...castStep, id: 'other' }], [castStep, castStep], [null],
    [{ ...castStep, position: { ...bookmark, offset: Infinity } }], Array(5).fill({ ...castStep, position: creditPosition })]) {
    const f = profile({ personId: id, personName: person.Name, navigation: { ...home, cast, castDepth: 0 } });
    await tick(); assert.equal(f.control('tab_home'), undefined); f.p.aboutToDisappear();
  }
});

(async () => {
  for (const [name, run] of tests) {
    await run();
    console.log('PASS', name);
  }
  console.log(tests.length + ' actor list return tests passed.');
})().catch(error => { console.error(error); process.exitCode = 1; });
