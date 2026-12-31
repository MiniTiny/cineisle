// Real SDK builders/callbacks. Layout geometry and touch are separate native checks.
const assert = require('node:assert/strict');
const { render, flat, button } = require('./brand-forms.test.cjs');
const tests = [], test = (name, fn) => tests.push([name, fn]);
async function tabResults({ tab = 1, first = 31, type = '', expanded = false } = {}) {
  const jumps = [], measured = [];
  const grid = await resultGrid(false, type, {
    tab, searchExpanded: expanded, searchScroller: {
      getItemRect(index) { measured.push(index); return { y: -19, height: 210 }; },
      scrollToIndex(index, smooth, align, options) { jumps.push([index, smooth, align, options?.extraOffset.value]); },
      scrollTo() {}
    }
  });
  const { p, ui, redraw } = grid;
  const events = observeSearchGrid(p, ui);
  searchService.experience.update(s => { s.searches = ['Previous']; });
  p.refreshSearchHistory();
  searchHost.queue.push(resultPage(60, 60, 121, type));
  await p.load(true); redraw();
  const old = events.scroll(), oldFooter = grid.footer();
  old(first, first + 5);
  const tap = label => { redraw(); button(ui, label).attrs.onClick[0](); };
  const resume = () => tap(['tab_recommend', 'tab_home', 'tab_more', 'tab_actors', 'tab_more'][tab]);
  tap(tab === 3 ? 'tab_more' : 'tab_actors');
  assert.equal(p.mode, '');
  assert.equal(p.search, '');
  return { ...grid, ...events, jumps, measured, tap, resume, old, oldFooter };
}

for (const [tab, first, raw, type] of [[1, 31, 84, ''], [2, 47, 10, ''], [4, 112, 83, ''],
  [0, 78, 75, 'Series'], [3, 69, 66, 'Episode'], [1, 43, 1, '']]) {
  test('tab ' + tab + ' restores the submitted search at grouped cell ' + first, async () => {
    const f = await tabResults({ tab, first, type });
    const start = raw < 60 ? 0 : 60;
    const page = resultPage(start, 60, 121, type), data = JSON.parse(page.result);
    data.Items[raw - start].Name = 'Updated';
    searchHost.queue.push(searchHost.response(data), resultPage(120, 1, 121, type));
    f.resume(); await settleSearch();
    assert.equal(f.p.mode, 'search');
    assert.equal(f.p.tab, tab); assert.equal(f.p.searchQuery, 'Island'); assert.equal(f.p.searchType, type);
    assert.equal(f.p.search, 'Draft'); assert.equal(f.p.searchExpanded, false);
    assert.deepEqual(offsets(), [0, 60, start]);
    assert.equal(searchHost.requests[2].url, searchHost.requests[start === 60 ? 1 : 0].url);
    assert.equal(f.p.items[raw].Name, 'Updated');
    f.old(0, 1); f.oldFooter.tap(); f.layout(); f.layout();
    assert.deepEqual(f.jumps, [[first, false, 'start', 27]]);
    f.redraw(); f.footer().tap(); await settleSearch();
    assert.deepEqual(offsets(), [0, 60, start, 120]);
    assert.deepEqual(Array.from(searchService.experience.snapshot().searches), ['Previous']);
    f.p.aboutToDisappear();
  });
}
test('one header tap brings the recycled editor back to the top of resumed results', async () => {
  const f = await tabResults({ tab: 2 });
  searchHost.queue.push(resultPage(60, 60, 121));
  f.resume(); await settleSearch(); f.layout();
  f.tap('search_hint');
  assert.deepEqual(f.jumps, [[31, false, 'start', 27], [0, false, 'start', undefined]]);
  assert.equal(f.p.searchExpanded, true);
  assert.equal(f.p.searchFocusVisit, f.p.searchRevision);
  assert.equal(f.p.search, 'Draft'); assert.equal(f.p.searchQuery, 'Island');
  assert.deepEqual(offsets(), [0, 60, 60]); f.p.aboutToDisappear();
});
test('an open draft follows the submitted query without replaying history or focusing the field', async () => {
  const f = await tabResults({ first: 32, expanded: true });
  searchService.experience.update(s => { s.searches = []; });
  searchHost.queue.push(resultPage(60, 60, 121));
  f.resume(); await settleSearch(); f.layout(); f.redraw();
  assert.equal(f.p.searchExpanded, true); assert.equal(f.p.search, 'Draft');
  assert.equal(f.p.searchQuery, 'Island'); assert.equal(f.p.searchFocusVisit, undefined);
  assert.deepEqual(f.measured, [32]); assert.deepEqual(f.jumps, [[31, false, 'start', 27]]);
  assert.equal(new URL(searchHost.requests.at(-1).url).searchParams.get('searchTerm'), 'Island');
  assert.deepEqual(Array.from(searchService.experience.snapshot().searches), []);
  searchHost.queue.push(resultPage(0, 2, 2));
  button(f.ui, 'search_action').attrs.onClick[0](); await settleSearch();
  assert.equal(new URL(searchHost.requests.at(-1).url).searchParams.get('searchTerm'), 'Draft');
  assert.deepEqual(Array.from(searchService.experience.snapshot().searches), ['Draft']);
  assert.equal(f.p.items.length, 2); f.p.aboutToDisappear();
});
for (const loss of ['lock', 'session', 'account', 'dispose', 'store']) {
  test('suspended search expires on ' + loss, async () => {
    const f = await tabResults({ tab: 4 });
    if (loss === 'lock') { f.p.locked = true; f.p.catalogUpdated(); f.p.locked = false; }
    if (loss === 'session') f.c.session.token = 'renewed';
    if (loss === 'account') { searchHost.activate('next'); f.p.resetAccountState(); }
    if (loss === 'dispose') f.p.aboutToDisappear();
    if (loss === 'store') searchService.experience = Object.create(searchService.experience);
    f.resume(); await settleSearch(); f.layout();
    assert.equal(f.p.tab, 4); assert.equal(f.p.mode, ''); assert.equal(f.p.searchQuery, '');
    assert.deepEqual(offsets(), [0, 60]); assert.deepEqual(f.jumps, []);
  });
}
for (const phase of ['read', 'layout', 'drag']) {
  test('a returning tab handles another departure or gesture during ' + phase, async () => {
    const f = await tabResults(), gate = searchHost.deferred();
    searchHost.queue.push(phase === 'layout' ? resultPage(60, 60, 121) : gate.promise);
    f.resume(); await settleSearch();
    if (phase === 'drag') { f.redraw(); dragGrid(f.ui)(); }
    else {
      f.tap('tab_actors');
      searchHost.queue.push(resultPage(60, 60, 121));
      f.resume(); await settleSearch();
    }
    gate.resolve(phase === 'drag' ? resultPage(60, 60, 121) : { responseCode: 401, result: '' });
    await settleSearch(); f.layout();
    assert.equal(f.p.items.length, 120); assert.equal(f.p.browseError, '');
    assert.deepEqual(offsets(), phase === 'drag' ? [0, 60, 60] : [0, 60, 60, 60]);
    assert.deepEqual(f.jumps, phase === 'drag' ? [] : [[31, false, 'start', 27]]);
    f.p.aboutToDisappear();
  });
}
for (const change of ['shift', 'delete', 'forbidden']) {
  test('tab search drops an invalid prefix after ' + change, async () => {
    const f = await tabResults();
    if (change === 'delete') {
      const removed = { ...searchHost.film('hit-3'), CanDelete: true };
      f.c.detail = async () => removed; f.c.removeItem = async () => {};
      await searchService.deleteMedia(removed);
    }
    if (change === 'shift') searchHost.queue.push(resultPage(60, 1, 61));
    searchHost.queue.push(change === 'forbidden' ? { responseCode: 403, result: '' } : resultPage(0, 8, 8, 'Movie'));
    f.resume(); await settleSearch(); f.layout();
    assert.deepEqual(offsets(), change === 'shift' ? [0, 60, 60, 0] : [0, 60, change === 'delete' ? 0 : 60]);
    assert.equal(f.p.items.length, change === 'delete' ? 7 : change === 'shift' ? 8 : 0);
    if (change === 'forbidden') assert.ok(f.p.browseError);
    assert.deepEqual(f.jumps, []); f.p.aboutToDisappear();
  });
}
test('explicitly exiting the resumed directory search leaves the directory, then More', async () => {
  const f = await tabResults({ tab: 2 });
  f.c.rootLibraries = async () => [{ ...searchHost.library('coast'), CollectionType: 'movies' }];
  searchHost.queue.push(resultPage(60, 60, 121));
  f.resume(); await settleSearch(); f.layout();
  assert.equal(f.p.onBackPress(), true); await settleSearch();
  assert.equal(f.p.mode, ''); assert.equal(f.p.tab, 2);
  assert.equal(f.p.libraries[0].Id, 'coast');
  f.p.onBackPress(); f.tap('tab_actors'); f.tap('tab_more'); await settleSearch();
  assert.equal(f.p.tab, 4); assert.equal(f.p.mode, '');
  assert.deepEqual(offsets(), [0, 60, 60]); f.p.aboutToDisappear();
});
test('a cached search tab follows a renamed work across group changes', async () => {
  const jumps = [];
  const f = await resultGrid(false, '', { searchExpanded: false, searchScroller: {
    getItemRect: () => ({ y: 23, height: 190 }),
    scrollToIndex: (index, smooth, align, options) => jumps.push([index, options.extraOffset.value])
  } });
  const events = observeSearchGrid(f.p, f.ui);
  searchService.experience.update(s => { s.offline = true; });
  searchService.snapshot = searchHost.snapshot(cacheRows);
  await f.p.load(); f.redraw();
  events.scroll()(6, 8);
  f.p.switchTab(3);
  searchService.snapshot = searchHost.snapshot([hit('first', 'A', 'Series'), hit(aliasId, 'Z', 'Series')]);
  f.p.switchTab(1); await settleSearch(); events.layout();
  assert.equal(f.p.mode, 'search'); assert.equal(f.p.usingCache, true);
  assert.deepEqual(jumps, [[4, -15]]); assert.deepEqual(offsets(), [0]);
  f.p.aboutToDisappear();
});

const items = [{ Id: 'e', Name: 'Island', Type: 'Episode' }, { Id: 'm', Name: 'Island', Type: 'Movie' }, { Id: 's', Name: 'Island', Type: 'Series' }];
const page = (props = {}, scale = 1) => render('Index', { ready: true, signedIn: true, mode: 'search', searchExpanded: true, searchQuery: 'Island', items, total: 80, ...props }, scale);
for (const [searchOnly, width, height, scale, via] of [
  [false, 320, 700, 1, 'keyboard'], [true, 760, 320, 2, 'button'], [false, 320, 700, 2, 'history']
]) test('submitted results precede all history until editing resumes via ' + via, () => {
  const history = Array.from({ length: 20 }, (_, i) => 'Find ' + i);
  const queries = [], writes = [], scrolls = [];
  const f = page({ mode: '', searchOnly, viewportWidth: width, viewportHeight: height, search: 'Find 19',
    searchType: 'Movie', recentSearches: history, searchScroller: { scrollTo: v => scrolls.push([v.xOffset, v.yOffset]) },
    load() { queries.push([this.searchQuery, this.searchType]); } }, scale);
  f.AppService.experience.search = v => writes.push(v);
  f.AppService.experience.snapshot = () => ({ searches: history });
  const draw = () => { f.roots.length = 0; f.view.initialRender(); };
  const field = () => flat(f.roots).find(n => n.type === 'TextInput').attrs;
  const chip = () => flat(f.roots).find(n => n.type === 'Button' && n.attrs.accessibilityText?.[0] === 'Find 19');
  const oldClear = button(f, 'search_clear_history').attrs.onClick[0];
  const oldChip = chip().attrs.onClick[0];
  if (via === 'keyboard') field().onSubmit[0]();
  else if (via === 'button') button(f, 'search_action').attrs.onClick[0]();
  else oldChip();
  draw();
  assert.equal(!!chip(), false, 'submitted search still inserts history before the first result');
  assert.equal(button(f, 'search_clear_history'), undefined);
  assert.equal(button(f, 'close_search'), undefined);
  assert.ok(button(f, 'search_action'));
  assert.ok(flat(f.roots).some(n => n.type === 'Select'));
  assert.ok(flat(f.roots).some(n => n.type === 'Text' && n.args[0] === 'app.string.search_results_for'));
  assert.deepEqual(scrolls, [[0, 0]]);
  const edit = button(f, 'search_hint').attrs.onClick[0];
  if (via === 'keyboard') field().onFocus[0]();
  else { edit(); assert.deepEqual(scrolls, [[0, 0], [0, 0]]); }
  draw();
  assert.ok(chip()); assert.ok(button(f, 'search_clear_history'));
  field().onChange[0]('Draft');
  f.AppService.experience.clearSearches = () => assert.fail('retired history action');
  oldClear(); oldChip();
  assert.equal(f.view.search, 'Draft'); assert.equal(f.view.searchQuery, 'Find 19');
  assert.deepEqual(queries, [['Find 19', 'Movie']]); assert.deepEqual(writes, ['Find 19']);
  const before = scrolls.length;
  f.view.locked = true; edit();
  assert.equal(scrolls.length, before);
});
for (const [width, height, scale] of [[320, 700, 1], [320, 700, 2], [760, 360, 1], [760, 360, 2]]) test(`search ${width}x${height}vp/${scale}x uses one scrolling grid with nonempty type headings`, () => {
  const f = page({ viewportWidth: width, viewportHeight: height }, scale); const nodes = flat(f.roots);
  assert.equal(nodes.filter(n => n.type === 'Grid').length, 1);
  assert.equal(nodes.filter(n => n.type === 'Scroll').length, 0);
  assert.deepEqual(f.events.filter(e => e[0] === 'card').map(e => e[1]), ['m', 's', 'e']);
  assert.equal(nodes.filter(n => n.type === 'Text' && n.args[0] === 'app.string.search_group_count').length, 3);
  assert.ok(nodes.some(n => n.type === 'Text' && n.args[0] === 'app.string.search_group_partial'));
  assert.ok(button(f, 'load_more'));
});
const episode = { Id: 'part', Type: 'Episode', Name: 'Storm', SeriesId: 'show', SeriesName: 'Lighthouse',
  ParentIndexNumber: 2, IndexNumber: 3, IndexNumberEnd: 4, ImageTags: { Primary: 'still' },
  RunTimeTicks: 400, UserData: { PlaybackPositionTicks: 100 } };
const strings = { text: (key, ...args) => key.startsWith('episode_') ? [key, ...args].join('/') : key };
for (const [viewportWidth, viewportHeight, scale, slots] of [
  [320, 640, 1, [[0, 1], [0, 1], [0, 1]]], [320, 640, 2, [[0, 0], [0, 0], [0, 0]]],
  [600, 320, 1, [[0, 1], [2, 4], [0, 1]]], [760, 280, 1, [[0, 1], [2, 3], [4, 5]]],
  [760, 280, 2, [[0, 2], [0, 2], [0, 2]]]
]) test('episode search stills and detail target at ' + viewportWidth + '/' + scale, () => {
  const routes = [], episodes = [episode, { ...episode, Id: 'two', ImageTags: undefined }, { ...episode, Id: 'three' }];
  const f = page({ viewportWidth, viewportHeight, items: [items[1], ...episodes, items[2]], realMediaCard: true,
    usingCache: scale === 2, router: { pushUrl: route => routes.push(route) }, strings }, scale);
  const images = f.childViews.filter(v => typeof v.visibleArea === 'function');
  assert.deepEqual(images.map(v => [v.imageId, v.tag, v.pixelWidth, v.backdrop]), [
    ['m', '', 480, false], ['s', '', 480, false], ['part', 'still', 1280, false],
    ['two', '', 1280, false], ['three', 'still', 1280, false]
  ]);
  const nodes = flat(f.roots), cells = nodes.filter(n => n.type === 'GridItem' &&
    flat(n.children).some(t => t.type === 'Text' && t.args[0] === 'Lighthouse'));
  assert.deepEqual(cells.map(n => [n.attrs.columnStart[0], n.attrs.columnEnd[0]]), slots);
  assert.equal(nodes.filter(n => n.type === 'Text' && n.args[0] === 'episode_range_label/2/3/4/Storm').length, 3);
  assert.deepEqual(nodes.filter(n => n.type === 'Progress').map(n => n.args[0].value), [25, 25, 25]);
  assert.equal(button(f, 'play'), undefined);
  assert.ok(button(f, 'load_more'));
  flat(cells[1].children).find(n => n.type === 'Column' && n.attrs.onClick).attrs.onClick[0]();
  assert.equal(routes.length, 1); assert.equal(routes[0].url, 'pages/Detail');
  assert.equal(routes[0].params.item.Id, 'two');
});
function cardPage(mode, item) {
  const routes = [];
  const f = page({ tab: 2, mode, searchExpanded: mode === 'search', searchQuery: mode === 'search' ? 'Island' : '',
    items: [item], realMediaCard: true, router: { pushUrl: route => routes.push(route) } });
  function click() {
    const card = flat(f.roots).find(n => n.type === 'Column' && n.attrs.onClick &&
      flat(n.children).some(t => t.type === 'Text' && t.args[0] === item.Name));
    assert.ok(card, mode); return card.attrs.onClick[0];
  }
  return { ...f, routes, click };
}
for (const mode of ['search', 'library', 'offline-library']) {
  const item = mode === 'search' ? { ...items[0], SeriesName: 'Beacon' } : { ...items[1], Type: mode === 'library' ? 'BoxSet' : 'Movie' };
  test(mode + ' cards reject removed, mismatched and unauthorized items', () => {
    const f = cardPage(mode, item), tap = f.click(), p = f.view;
    p.items = []; tap();
    p.items = [{ ...item, Type: 'Series' }]; tap();
    p.items = [item]; p.browseError = 'permission_denied'; tap();
    p.browseError = ''; p.discoveryVisible = false; tap();
    p.discoveryVisible = true; p.locked = true; tap();
    p.locked = false; f.AppService.client = {}; tap();
    assert.equal(f.routes.length, 0);
  });
  test(mode + ' cards keep the current row through append and expire across a PIN cycle', () => {
    const f = cardPage(mode, item), tap = f.click(), p = f.view;
    if (mode === 'search') p.search = 'Unsubmitted';
    p.generation++;
    p.items = [{ ...item, Name: 'Current' }, items[2]];
    tap();
    assert.deepEqual(f.routes.map(r => [r.url, r.params.item.Name]), [[mode === 'library' ? 'pages/Collection' : 'pages/Detail', 'Current']]);
    p.items = [item]; p.locked = true; p.catalogUpdated(); p.locked = false; tap();
    assert.equal(f.routes.length, 1);
    f.roots.length = 0; p.mediaItemsChanged(); p.initialRender(); f.click()();
    assert.equal(f.routes.length, 2); assert.equal(f.routes[1].params.item.Id, item.Id);
  });
}
test('same ID from a different submitted search never opens under the prior result', () => {
  const f = cardPage('search', items[1]), tap = f.click();
  f.view.searchQuery = 'Different'; tap();
  assert.equal(f.routes.length, 0);
});
test('native type selector binds a new server query instead of filtering the loaded page', async () => {
  let calls = 0; const f = page({ load: () => calls++ });
  const select = flat(f.roots).find(n => n.type === 'Select' && n.attrs.accessibilityText?.[0] === 'app.string.search_type');
  assert.equal(select.args[0].length, 4); await select.attrs.onSelect[0](3);
  assert.equal(f.view.searchType, 'Episode'); assert.equal(calls, 1); assert.equal(f.view.searchQuery, 'Island');
});
test('busy type selector is disabled and cannot change type', () => {
  const f = page({ busy: true }); const select = flat(f.roots).find(n => n.type === 'Select' && n.attrs.accessibilityText?.[0] === 'app.string.search_type');
  assert.equal(select.attrs.enabled[0], false); select.attrs.onSelect[0](3); assert.equal(f.view.searchType, '');
});
test('only nonempty groups render, complete pages hide partial note and load-more', () => {
  const f = page({ items: [items[0]], total: 1 }); const nodes = flat(f.roots);
  assert.equal(nodes.filter(n => n.type === 'Text' && n.args[0] === 'app.string.search_group_count').length, 1);
  assert.ok(!nodes.some(n => n.type === 'Text' && n.args[0] === 'app.string.search_group_partial'));
  assert.equal(button(f, 'load_more'), undefined);
});
test('network/auth error does not render an empty-success state', () => {
  for (const props of [{ message: 'permission_denied' }, { busy: true }]) {
    const f = page({ items: [], total: 0, ...props });
    assert.ok(!flat(f.roots).some(n => n.type === 'Text' && n.args[0] === 'app.string.no_items'));
    assert.ok(!flat(f.roots).some(n => n.type === 'Text' && n.args[0] === 'app.string.search_loaded_count'));
  }
  assert.ok(flat(page({ items: [], total: 0 }).roots).some(n => n.type === 'Text' && n.args[0] === 'app.string.no_items'));
});
test('a fully removed prefix with more results is not an empty result', () => {
  const f = page({ items: [], total: 1 });
  assert.ok(button(f, 'load_more'));
  assert.ok(!flat(f.roots).some(n => n.type === 'Text' && n.args[0] === 'app.string.no_items'));
});
test('offline counts explicitly refer to account cache and never imply server totals', () => {
  const f = page({ usingCache: true, total: 3 }); const nodes = flat(f.roots);
  assert.ok(nodes.some(n => n.type === 'Text' && n.args[0] === 'app.string.search_cached_count'));
  assert.ok(!nodes.some(n => n.type === 'Text' && n.args[0] === 'app.string.search_loaded_count'));
});
test('submission freezes the query while preserving the selected type and history flow', () => {
  let submitted, saved; const f = page({ search: ' Ocean ', searchType: 'Episode', load() { submitted = this.searchQuery; } });
  f.AppService.experience.search = v => { saved = v; };
  button(f, 'search_action').attrs.onClick[0]();
  assert.equal(submitted, 'Ocean'); assert.equal(saved, ' Ocean '); assert.equal(f.view.searchType, 'Episode');
  f.view.search = 'Unsubmitted'; assert.equal(f.view.searchQuery, 'Ocean');
});
// Keep the actual SDK grid and REST query path in the same test. Only the transport is simulated.
const searchHost = require('./feature-regression.test.cjs');
const searchService = searchHost.load('service/AppService.ets').AppService;
const settleSearch = async () => { for (let i = 0; i < 8; i++) await new Promise(setImmediate); };
const resultPage = (start, count, total, type = '') => searchHost.response({
  StartIndex: start, TotalRecordCount: total, Items: Array.from({ length: count }, (_, i) => ({
    ...searchHost.film('hit-' + (i + start)), Type: type || ['Movie', 'Series', 'Episode'][i % 3],
    ...((type === 'Episode' || (!type && i % 3 === 2)) ? { SeriesId: 'show', SeasonId: 'season' } : {})
  }))
});
const offsets = () => searchHost.requests.map(r => Number(new URL(r.url).searchParams.get('startIndex')));
async function resultGrid(standalone = false, type = '', options = {}, initialType = type) {
  searchHost.reset();
  const c = searchHost.activate();
  c.api.setServerVersion(standalone ? '10.8.13' : '10.10.0');
  const ui = page({ appService: searchService, appLock: searchHost.load('service/AppLock.ets').AppLock,
    sessionClient: c, tab: 1, searchOnly: standalone, searchType: type, search: 'Draft',
    discoveryVisible: true, items: [], total: 0, locked: false, viewportWidth: standalone ? 760 : 320,
    viewportHeight: standalone ? 320 : 700, recentSearches: ['Previous'], ...options }, standalone ? 2 : 1);
  const p = ui.view;
  const redraw = () => { ui.roots.length = 0; p.mediaItemsChanged(); p.initialRender(); };
  const footer = () => {
    const cells = flat(ui.roots).filter(v => v.type === 'GridItem');
    const last = cells.at(-1);
    assert.ok(last && button(ui, 'load_more'));
    const observation = last.attrs.onVisibleAreaChange;
    assert.equal(typeof observation?.[1], 'function', 'Visible search footer must request the next server page');
    assert.deepEqual(Array.from(observation[0]), [0]);
    return { visible: observation[1], tap: button(ui, 'load_more').attrs.onClick[0] };
  };
  searchHost.queue.push(resultPage(0, 60, 121, initialType));
  await p.load(); redraw();
  assert.equal(p.items.length, 60);
  return { p, ui, c, redraw, footer };
}

for (const [standalone, type] of [[false, ''], [true, 'Episode'], [false, 'Series'], [true, 'Movie']]) {
  test('visible search footer continues the submitted query once for ' + (type || 'all groups'), async () => {
    const { p, ui, footer, redraw } = await resultGrid(standalone, type);
    const old = footer(), pending = searchHost.deferred();
    const history = Array.from(searchService.experience.snapshot().searches);
    searchHost.queue.push(pending.promise, resultPage(120, 1, 121, type));
    for (const ratio of [0, -1, NaN, Infinity, 1.1]) old.visible(true, ratio);
    old.visible(false, 0.3); await settleSearch(); assert.deepEqual(offsets(), [0]);
    old.visible(true, 0.1); old.visible(true, 1); old.tap(); await settleSearch();
    assert.ok(p.busy); assert.deepEqual(offsets(), [0, 60]);
    assert.equal(p.items.length, 60);
    pending.resolve(resultPage(60, 60, 121, type)); await settleSearch(); redraw();
    assert.equal(p.items.length, 120); old.visible(true, 1); old.tap(); await settleSearch();
    assert.deepEqual(offsets(), [0, 60]);
    const next = footer(); next.visible(true, 1); await settleSearch(); redraw();
    assert.equal(button(ui, 'load_more'), undefined);
    next.visible(true, 1); next.tap(); await settleSearch();
    assert.deepEqual(offsets(), [0, 60, 120]);
    assert.deepEqual(Array.from(p.items, v => v.Id), Array.from({ length: 121 }, (_, i) => 'hit-' + i));
    assert.equal(p.search, 'Draft');
    assert.deepEqual(Array.from(searchService.experience.snapshot().searches), history);
    for (const request of searchHost.requests) {
      const q = new URL(request.url).searchParams;
      assert.deepEqual([q.get('searchTerm'), q.get('limit')], ['Island', '60']);
      assert.deepEqual(q.getAll('includeItemTypes'), type ? [type] : ['Movie', 'Series', 'Episode']);
    }
    p.onPageHide();
  });
}

for (const status of [401, 403, 503, 'duplicate']) {
  test('search append waits for an explicit same-offset retry after ' + status, async () => {
    const { p, ui, footer, redraw } = await resultGrid();
    searchHost.queue.push(status === 'duplicate' ? resultPage(0, 60, 121) : { responseCode: status, result: '{}' }, resultPage(60, 60, 121));
    footer().visible(true, 0.5); await settleSearch(); redraw();
    assert.equal(p.items.length, 60); assert.ok(p.message); assert.equal(p.usingCache, false);
    const retry = footer();
    retry.visible(false, 0); retry.visible(true, 1); await settleSearch(); assert.deepEqual(offsets(), [0, 60]);
    assert.equal(button(ui, 'retry'), undefined);
    retry.tap(); retry.tap(); await settleSearch(); redraw();
    assert.deepEqual(offsets(), [0, 60, 60]); assert.equal(p.items.length, 120); assert.equal(p.message, '');
    p.onPageHide();
  });
}

test('stale search footers cannot request under another query, session or offline view', async () => {
  const { p, c, footer } = await resultGrid();
  const { visible, tap } = footer();
  for (const [field, value] of [['locked', true], ['searchQuery', 'Other'], ['searchType', 'Series'], ['usingCache', true],
    ['offline', true], ['signedIn', false], ['discoveryVisible', false], ['searchOnly', true], ['mode', 'library'],
    ['searchRevision', p.searchRevision + 1], ['browseVisit', p.browseVisit + 1]]) {
    const saved = p[field]; p[field] = value; visible(true, 1); tap(); await settleSearch(); p[field] = saved;
    assert.deepEqual(offsets(), [0], field);
  }
  c.session.token += '-changed'; visible(true, 1); tap(); await settleSearch();
  assert.deepEqual(offsets(), [0]); p.onPageHide();
});

test('offline change stops automatic search paging and an explicit tap reads only this account cache', async () => {
  const { p, footer } = await resultGrid();
  const { visible, tap } = footer();
  searchService.snapshot = searchHost.snapshot([{ ...searchHost.film('saved'), Name: 'Island' }]);
  searchService.experience.update(s => { s.offline = true; });
  visible(true, 1); await settleSearch();
  assert.equal(p.items.length, 60); assert.deepEqual(offsets(), [0]);
  tap(); await settleSearch();
  assert.equal(p.usingCache, true); assert.deepEqual(Array.from(p.items, v => v.Id), ['saved']);
  assert.deepEqual(offsets(), [0]); p.onPageHide();
});

for (const action of ['hide', 'session', 'replace']) {
  test('search footer cannot publish a late response after ' + action, async () => {
    const { p, c, footer } = await resultGrid(true);
    const pending = searchHost.deferred();
    searchHost.queue.push(pending.promise);
    footer().visible(true, 1); await settleSearch(); assert.deepEqual(offsets(), [0, 60]);
    if (action === 'hide') p.onPageHide();
    if (action === 'session') c.session.token += '-changed';
    if (action === 'replace') {
      searchHost.queue.push(resultPage(0, 1, 1)); p.searchQuery = 'New'; await p.load();
    }
    pending.resolve(resultPage(60, 60, 121)); await settleSearch();
    assert.equal(p.items.length, action === 'replace' ? 1 : 60); assert.equal(p.busy, false);
    assert.equal(p.message, ''); p.onPageHide();
  });
}

function observeSearchGrid(p, ui) {
  const listeners = new Set(), context = p.getUIContext();
  p.getUIContext = () => ({ ...context, getUIObserver: () => ({
    on(name, callback) { assert.equal(name, 'didLayout'); listeners.add(callback); },
    off(name, callback) { assert.equal(name, 'didLayout'); assert.ok(listeners.delete(callback)); }
  }) });
  const layout = () => { for (const fn of [...listeners]) fn(); };
  const scroll = () => flat(ui.roots).find(n => n.type === 'Grid').attrs.onScrollIndex[0];
  return { listeners, layout, scroll };
}

async function appendGrid({ standalone = false, history = true, initialType = '', y = -31 } = {}) {
  const jumps = [], measured = [];
  const grid = await resultGrid(standalone, '', {
    recentSearches: history ? ['Previous'] : [],
    searchScroller: {
      getItemRect(index) {
        measured.push(index);
        if (y === null) throw new Error('controller detached');
        return { x: 0, y, height: 200, width: 120 };
      },
      scrollToIndex(index, smooth, align, options) {
        jumps.push([index, smooth, align, options?.extraOffset?.value, options?.extraOffset?.unit]);
      }
    }
  }, initialType);
  return { ...grid, ...observeSearchGrid(grid.p, grid.ui), jumps, measured };
}

// With history, cells 0..2 are the form, history and summary. The first page has
// headers at 3, 24 and 45, with 20 items each. New cards precede later groups.
for (const { name, first, target, history, initialType, standalone, y = -31, offset = 39 } of [
  { name: 'a partial episode', first: 63, target: 103 },
  { name: 'an episode aligned with the top inset', first: 64, target: 104, y: 8, offset: 0 },
  { name: 'the series heading', first: 24, target: 44, standalone: true },
  { name: 'a series without history', first: 26, target: 46, history: false },
  { name: 'the episode heading without history', first: 44, target: 84, history: false, standalone: true },
  { name: 'two newly inserted groups', first: 61, target: 103, initialType: 'Episode' },
  { name: 'a newly inserted movie group', first: 62, target: 83, initialType: 'Series' },
]) test('search append retains ' + name, async () => {
  const { p, footer, redraw, scroll, layout, listeners, jumps, measured } =
    await appendGrid({ standalone, history, initialType, y });
  scroll()(first, first + 2);
  searchHost.queue.push(resultPage(60, 60, 121));
  footer().visible(true, 0.25); await settleSearch(); redraw();
  assert.deepEqual(offsets(), [0, 60]); assert.equal(p.items.length, 120);
  assert.deepEqual(jumps, []); assert.equal(listeners.size, 1, 'mixed append must restore the visible section after layout');
  assert.deepEqual(measured, [first]);
  layout(); layout();
  assert.deepEqual(jumps, [[target, false, 'start', offset, 'vp']]);
  assert.equal(listeners.size, 0); assert.deepEqual(offsets(), [0, 60]);
  p.onPageHide();
});

test('search append follows a move back to series while the page is pending', async () => {
  const { p, footer, redraw, scroll, layout, jumps, measured } = await appendGrid({ y: -6 });
  const gate = searchHost.deferred(), old = scroll();
  old(62, 66);
  searchHost.queue.push(gate.promise);
  footer().visible(true, 1); await settleSearch(); redraw();
  assert.equal(p.busy, true);
  scroll()(32, 36); old(62, 66);
  gate.resolve(resultPage(60, 60, 121)); await settleSearch(); redraw(); layout();
  assert.deepEqual(offsets(), [0, 60]); assert.deepEqual(measured, [32]);
  assert.deepEqual(jumps, [[52, false, 'start', 14, 'vp']]); p.onPageHide();
});

for (const [first, incoming] of [[0, 'Movie'], [2, 'Series'], [12, 'Movie'], [39, 'Episode'], [60, 'Episode']]) {
  test('no forced scroll for unchanged search cell ' + first, async () => {
    const { p, footer, scroll, layout, jumps, listeners, measured } = await appendGrid();
    scroll()(first, first + 4);
    searchHost.queue.push(resultPage(60, 60, 121, incoming));
    footer().tap(); await settleSearch(); layout();
    assert.equal(p.items.length, 120);
    assert.equal(listeners.size, 0); assert.deepEqual(jumps, []); assert.deepEqual(measured, []); p.onPageHide();
  });
}

test('failed append leaves position intact and manual retry uses the new position', async () => {
  const { p, footer, redraw, scroll, layout, jumps, listeners } = await appendGrid();
  scroll()(58, 62);
  searchHost.queue.push({ responseCode: 503, result: '{}' }, resultPage(60, 60, 121, 'Movie'));
  footer().visible(true, 1); await settleSearch(); redraw();
  assert.equal(p.browseAppendFailed, true); assert.equal(listeners.size, 0);
  scroll()(33, 37);
  footer().tap(); await settleSearch(); redraw(); layout();
  assert.deepEqual(offsets(), [0, 60, 60]);
  assert.deepEqual(jumps, [[93, false, 'start', 39, 'vp']]); p.onPageHide();
});

for (const y of [null, NaN]) test('search append restores the row when measurement fails with ' + y, async () => {
  const { p, footer, scroll, layout, jumps } = await appendGrid({ y });
  scroll()(59, 63);
  searchHost.queue.push(resultPage(60, 60, 121));
  footer().tap(); await settleSearch(); layout();
  assert.equal(p.items.length, 120); assert.equal(p.message, '');
  assert.deepEqual(jumps, [[99, false, 'start', undefined, undefined]]); p.onPageHide();
});

for (const action of ['hide', 'lock', 'token', 'reload', 'dispose']) {
  test('pending append cannot reposition search after ' + action, async () => {
    const { p, c, footer, scroll, layout, jumps, listeners } = await appendGrid();
    scroll()(58, 62); searchHost.queue.push(resultPage(60, 60, 121));
    footer().tap(); await settleSearch();
    assert.equal(listeners.size, 1);
    const [late] = listeners;
    if (action === 'hide') p.onPageHide();
    if (action === 'lock') { p.locked = true; p.catalogUpdated(); }
    if (action === 'token') c.session.token += '-changed';
    if (action === 'reload') { searchHost.queue.push(resultPage(0, 1, 1)); await p.load(); }
    if (action === 'dispose') p.aboutToDisappear();
    layout(); late();
    assert.equal(listeners.size, 0); assert.deepEqual(jumps, []); p.onPageHide();
  });
}

for (const standalone of [false, true]) test('an unlinked first page preserves the next raw offset and detail return ' + standalone, async () => {
  const routes = [];
  const { p, ui, redraw, footer } = await resultGrid(standalone, 'Episode', {
    router: { pushUrl: async route => { routes.push(route); } }
  });
  const head = JSON.parse(resultPage(0, 60, 61, 'Episode').result);
  for (const row of head.Items) delete row.SeasonId;
  const tail = resultPage(60, 1, 61, 'Episode');
  searchHost.queue.push(searchHost.response(head), tail);
  await p.load(); redraw();
  assert.equal(p.items.length, 0); assert.equal(p.total, 1);
  assert.ok(!flat(ui.roots).some(v => v.type === 'Text' && v.args[0] === 'app.string.no_items'));
  footer().visible(true, 1); await settleSearch(); redraw();
  assert.deepEqual(offsets(), [0, 0, 60]);
  assert.equal(p.items.length, 1); assert.equal(p.items[0].Id, 'hit-60');
  assert.equal(p.total, 1); assert.equal(button(ui, 'load_more'), undefined);
  p.browseCard(p.items[0])(); await settleSearch();
  assert.equal(routes[0].params.item.Id, 'hit-60');
  p.onPageHide();
  const edited = JSON.parse(tail.result);
  edited.Items[0].Name = 'Updated';
  searchHost.queue.push(searchHost.response(edited));
  p.onPageShow(); await settleSearch(); redraw();
  assert.deepEqual(offsets(), [0, 0, 60, 60]);
  assert.equal(p.total, 1); assert.equal(p.items.length, 1); assert.equal(p.items[0].Name, 'Updated');
  p.browseCard(p.items[0])(); await settleSearch(); p.onPageHide();
  delete edited.Items[0].SeriesId;
  searchHost.queue.push(searchHost.response(edited), resultPage(0, 1, 1, 'Episode'));
  p.onPageShow(); await settleSearch();
  assert.deepEqual(offsets(), [0, 0, 60, 60, 60, 0]);
  assert.equal(p.items.length, 1); assert.equal(p.items[0].Id, 'hit-0');
  p.onPageHide();
});

// The selected REST index and the first visible grid cell can be in different orders.
async function leaveResults({ standalone = false, type = '', selected = 80, first = 108, history = true, expanded = true, y } = {}) {
  const jumps = [], routes = [];
  const grid = await resultGrid(standalone, type, {
    searchExpanded: expanded,
    searchScroller: { getItemRect: () => ({ y, height: 200 }), scrollToIndex: (...args) => jumps.push(args) },
    router: { pushUrl: async route => { routes.push(route); } }
  });
  const { p, ui, redraw } = grid;
  const { listeners, layout, scroll } = observeSearchGrid(p, ui);
  searchService.experience.update(s => { s.searches = history ? ['Previous'] : []; });
  p.refreshSearchHistory();
  searchHost.queue.push(resultPage(60, 60, 121, type));
  await p.load(true); redraw();
  const old = scroll(), oldFooter = grid.footer();
  old?.(first, first + 6);
  const open = p.browseCard(p.items[selected]);
  open(); await settleSearch();
  assert.equal(routes.length, 1); assert.equal(routes[0].params.item.Id, 'hit-' + selected);
  p.onPageHide();
  return { ...grid, jumps, routes, scroll, old, oldFooter, open, listeners, layout };
}

for (const opts of [
  { selected: 80, first: 108, name: 'episode in mixed results' },
  { selected: 99, first: 35, standalone: true, name: 'movie above its raw page' },
  { selected: 49, first: 57, name: 'series in the first server page' },
  { selected: 97, first: 96, type: 'Series', history: false, standalone: true, name: 'filtered series' }
]) test('detail return restores the grouped search position for ' + opts.name, async () => {
  const { p, redraw, scroll, old, oldFooter, footer, jumps, open, routes, layout, listeners } = await leaveResults(opts);
  const start = opts.selected < 60 ? 0 : 60;
  const latest = resultPage(start, 60, 121, opts.type);
  const data = JSON.parse(latest.result);
  data.Items[opts.selected - start].Name = 'Updated';
  const gate = searchHost.deferred();
  searchHost.queue.push(gate.promise, resultPage(120, 1, 121, opts.type));
  p.onPageShow(); await settleSearch();
  assert.deepEqual(offsets(), [0, 60, start], 'return must recheck the selected search page');
  assert.equal(p.items.length, 0); assert.equal(p.busy, true);
  gate.resolve(searchHost.response(data)); await settleSearch(); redraw();
  assert.equal(p.items.length, 120); assert.equal(p.items[opts.selected].Name, 'Updated');
  assert.equal(p.search, 'Draft'); assert.equal(p.searchQuery, 'Island');
  assert.deepEqual(Array.from(searchService.experience.snapshot().searches), opts.history === false ? [] : ['Previous']);
  old(0, 1); oldFooter.visible(true, 1); oldFooter.tap(); open(); await settleSearch();
  assert.equal(routes.length, 1); assert.deepEqual(jumps, []); assert.deepEqual(offsets(), [0, 60, start]);
  assert.equal(listeners.size, 1);
  layout(); layout(); assert.equal(listeners.size, 0);
  scroll()(opts.first, opts.first + 6); scroll()(0, 1);
  assert.deepEqual(jumps, [[opts.first, false, 'start']]);
  footer().visible(true, 1); await settleSearch();
  assert.deepEqual(offsets(), [0, 60, start, 120]); assert.equal(p.items.length, 121);
  for (const r of searchHost.requests) {
    const q = new URL(r.url).searchParams;
    assert.deepEqual([q.get('searchTerm'), q.get('limit')], ['Island', '60']);
    assert.deepEqual(q.getAll('includeItemTypes'), opts.type ? [opts.type] : ['Movie', 'Series', 'Episode']);
  }
  p.onPageHide();
});

for (const history of [true, false]) test('search position follows an optional history row, initially ' + history, async () => {
  const { p, redraw, layout, jumps } = await leaveResults({ history });
  searchService.experience.update(s => { s.searches = history ? [] : ['New']; });
  searchHost.queue.push(resultPage(60, 60, 121));
  p.onPageShow(); await settleSearch(); redraw(); layout();
  assert.deepEqual(jumps, [[history ? 107 : 109, false, 'start']]); p.onPageHide();
});

for (const history of [true, false]) test('hidden history cannot shift compact results on detail return, initially ' + history, async () => {
  const { p, redraw, layout, jumps } = await leaveResults({ history, expanded: false, standalone: true });
  searchService.experience.update(s => { s.searches = history ? [] : ['New']; });
  searchHost.queue.push(resultPage(60, 60, 121));
  p.onPageShow(); await settleSearch(); redraw(); layout();
  assert.deepEqual(jumps, [[108, false, 'start']]);
  assert.equal(p.searchExpanded, false);
  p.onPageHide();
});

for (const action of ['hide', 'reload', 'lock', 'dispose']) test('pending search layout is cancelled on ' + action, async () => {
  const { p, listeners, jumps } = await leaveResults();
  searchHost.queue.push(resultPage(60, 60, 121));
  p.onPageShow(); await settleSearch();
  assert.equal(listeners.size, 1);
  const [late] = listeners;
  if (action === 'hide') p.onPageHide();
  if (action === 'dispose') p.aboutToDisappear();
  if (action === 'lock') { p.locked = true; p.catalogUpdated(); }
  if (action === 'reload') { searchHost.queue.push(resultPage(0, 1, 1)); await p.load(); }
  assert.equal(listeners.size, 0); late(); assert.deepEqual(jumps, []); p.onPageHide();
});

for (const change of ['order', 'total', 'type']) test('search return restarts once after a change in ' + change, async () => {
  const { p, jumps } = await leaveResults();
  const data = JSON.parse(resultPage(60, 60, 121).result);
  if (change === 'order') data.Items.reverse();
  if (change === 'total') data.TotalRecordCount++;
  if (change === 'type') data.Items[20].Type = 'Series';
  searchHost.queue.push(searchHost.response(data), resultPage(0, 1, 1));
  p.onPageShow(); await settleSearch();
  assert.deepEqual(offsets(), [0, 60, 60, 0]); assert.equal(p.items.length, 1);
  assert.deepEqual(jumps, []); p.onPageHide();
});

for (const change of ['query', 'type', 'entry', 'token', 'offline']) {
  test('search return does not reuse a different ' + change, async () => {
    const { p, c, jumps } = await leaveResults();
    if (change === 'query') p.searchQuery = 'Other';
    if (change === 'type') p.searchType = 'Movie';
    if (change === 'entry') p.searchOnly = true;
    if (change === 'token') c.session.token += '-next';
    if (change === 'offline') searchService.experience.update(s => { s.offline = true; });
    else searchHost.queue.push(resultPage(0, 1, 1));
    p.onPageShow(); await settleSearch();
    assert.deepEqual(offsets(), change === 'offline' ? [0, 60] : [0, 60, 0]);
    assert.ok(p.items.length <= 1); assert.deepEqual(jumps, []); p.onPageHide();
  });
}

for (const status of [401, 403]) test('search return clears old results after HTTP ' + status, async () => {
  const { p, jumps, routes } = await leaveResults({ standalone: true });
  searchHost.queue.push({ responseCode: status, result: '{}' });
  p.onPageShow(); await settleSearch();
  assert.deepEqual(offsets(), [0, 60, 60]); assert.equal(p.total, 0); assert.equal(p.items.length, 0);
  assert.equal(p.browseError, status === 401 ? 'login_expired' : 'permission_denied');
  assert.equal(p.usingCache, false); assert.equal(routes.length, status === 401 ? 2 : 1);
  assert.deepEqual(jumps, []); p.onPageHide();
});

test('search return excludes a confirmed deletion while the detail was open', async () => {
  const { c, p, jumps } = await leaveResults({ selected: 99, first: 35 });
  const deleted = { ...searchHost.film('hit-99'), CanDelete: true };
  c.detail = async () => deleted; c.removeItem = async () => {};
  await searchService.deleteMedia(deleted);
  searchHost.queue.push(searchHost.response({ Items: [deleted, searchHost.film('keep')], TotalRecordCount: 2 }));
  p.onPageShow(); await settleSearch();
  assert.deepEqual(offsets(), [0, 60, 0]); assert.deepEqual(Array.from(p.items, v => v.Id), ['keep']);
  assert.equal(p.total, 1); assert.deepEqual(jumps, []); p.onPageHide();
});

for (const action of ['lock', 'replace', 'hide', 'token']) test('no stale search restoration after ' + action, async () => {
  const { c, p, jumps } = await leaveResults();
  const gate = searchHost.deferred();
  searchHost.queue.push(gate.promise);
  p.onPageShow(); await settleSearch(); assert.deepEqual(offsets(), [0, 60, 60]);
  if (action === 'lock') { p.locked = true; p.catalogUpdated(); }
  if (action === 'hide') p.onPageHide();
  if (action === 'token') c.session.token += '-new';
  if (action === 'replace') {
    searchHost.queue.push(resultPage(0, 1, 1)); p.searchQuery = 'New'; await p.load();
  }
  gate.resolve(resultPage(60, 60, 121)); await settleSearch();
  assert.equal(p.items.length, action === 'replace' ? 1 : 0); assert.deepEqual(jumps, []);
  assert.equal(p.message, ''); p.onPageHide();
});

// The cache is ordered by title, while the rendered grid groups movies, shows and episodes.
const focusId = 'ab124f69-1e40-4b64-9c83-7617478aedaa';
const aliasId = focusId.replaceAll('-', '').toUpperCase();
const hit = (Id, name, Type = 'Movie') => ({ ...searchHost.film(Id), Name: 'Island ' + name, Type,
  ...(Type === 'Episode' ? { SeriesId: 'show', SeasonId: 'season' } : {}) });
const cacheRows = [hit('next', 'D', 'Series'), hit('movie', 'F'), hit('previous', 'A', 'Series'),
  hit('episode', 'C', 'Episode'), hit(focusId, 'B', 'Series')];
const dragGrid = ui => flat(ui.roots).find(n => n.type === 'Grid').attrs.onScrollStart[0];
async function leaveCache({ fallback = false, type = '', selected = focusId } = {}) {
  const jumps = [], measured = [], routes = [];
  const grid = await resultGrid(fallback, type, {
    searchScroller: {
      getItemRect(index) { measured.push(index); return { y: 58, height: 200 }; },
      scrollToIndex(index, smooth, align, options) { jumps.push([index, smooth, align, options?.extraOffset.value]); }
    },
    router: { pushUrl: async route => { routes.push(route); } }
  });
  const { p, redraw, ui } = grid;
  const events = observeSearchGrid(p, ui);
  searchService.experience.update(state => { state.offline = !fallback; state.searches = ['Previous']; });
  searchService.snapshot = searchHost.snapshot(cacheRows);
  if (fallback) searchHost.queue.push({ responseCode: 503, result: '' });
  await p.load(); redraw();
  assert.equal(p.usingCache, true);
  p.browseCard(p.items.find(v => v.Id === selected))(); await settleSearch();
  assert.equal(routes[0].params.item.Id, selected);
  p.onPageHide();
  async function back(rows = cacheRows) {
    searchService.snapshot = searchHost.snapshot(rows);
    p.onPageShow(); await settleSearch(); redraw();
  }
  return { ...grid, ...events, back, measured, jumps };
}

for (const fallback of [false, true]) test('cached search returns to a renamed show after grouping, fallback=' + fallback, async () => {
  const f = await leaveCache({ fallback });
  searchService.experience.update(state => { state.searches = []; });
  if (fallback) searchHost.queue.push({ responseCode: 503, result: '' });
  await f.back([hit('episode', 'A', 'Episode'), hit('new', 'E'), hit(aliasId, 'B', 'Series'),
    hit('movie', 'C'), hit('show', 'F', 'Series')]);
  assert.equal(f.listeners.size, 1); assert.deepEqual(f.jumps, []);
  f.layout(); f.layout();
  // Originally form, history, summary, movie heading, movie, shows heading, previous, selected.
  assert.deepEqual(f.measured, [7]);
  assert.deepEqual(f.jumps, [[6, false, 'start', -50]]);
  assert.deepEqual(offsets(), fallback ? [0, 0, 0] : [0]);
  assert.equal(f.p.search, 'Draft'); assert.equal(f.p.searchQuery, 'Island');
  f.p.onPageHide();
});

for (const [change, rows, target] of [
  ['next show before episode', [hit('episode', 'C', 'Episode'), hit('next', 'D', 'Series'), hit('previous', 'A', 'Series')], 5],
  ['previous show', [hit('previous', 'A', 'Series')], 4],
  ['changed type', [hit(focusId, 'A')], undefined],
  ['unrelated', [hit('new', 'A')], undefined],
  ['empty', [], undefined]
]) test('cached search handles removal and ' + change, async () => {
  const f = await leaveCache();
  await f.back(rows); f.layout();
  assert.deepEqual(f.jumps, target === undefined ? [] : [[target, false, 'start', -50]]);
  f.p.onPageHide();
});

for (const change of ['resize', 'font', 'drag', 'lock', 'hide', 'token', 'query', 'type', 'entry']) {
  test('filtered cached episode return after ' + change, async () => {
    const f = await leaveCache({ type: 'Episode', selected: 'episode' });
    await f.back([hit('before', 'A', 'Episode'), ...cacheRows]);
    const [late] = f.listeners;
    assert.equal(typeof late, 'function');
    if (change === 'resize') f.p.viewportWidth += 100;
    if (change === 'font') f.p.fontScale = 2;
    if (change === 'drag') dragGrid(f.ui)();
    if (change === 'lock') { f.p.locked = true; f.p.catalogUpdated(); }
    if (change === 'hide') f.p.onPageHide();
    if (change === 'token') f.c.session.token += '-changed';
    if (change === 'query') f.p.searchQuery = 'Elsewhere';
    if (change === 'type') f.p.searchType = 'Movie';
    if (change === 'entry') f.p.searchOnly = true;
    late(); f.layout();
    assert.equal(f.listeners.size, 0); assert.deepEqual(f.measured, [4]);
    assert.deepEqual(f.jumps, ['resize', 'font'].includes(change) ? [[5, false, 'start', undefined]] : []);
    f.p.onPageHide();
  });
}
for (const code of [200, 401, 403]) test('cached search cannot seed server pages, HTTP ' + code, async () => {
  const f = await leaveCache({ fallback: true });
  searchHost.queue.push(code === 200 ? resultPage(0, 1, 1) : { responseCode: code, result: '{}' });
  await f.back(); f.layout();
  assert.deepEqual(offsets(), [0, 0, 0]); assert.deepEqual(f.jumps, []);
  assert.equal(f.p.usingCache, false);
  assert.deepEqual(Array.from(f.p.items, row => row.Id), code === 200 ? ['hit-0'] : []);
  f.p.onPageHide();
});

for (const change of ['history', 'resize', 'drag during read', 'drag after read']) {
  test('online detail return preserves measured first row unless superseded by ' + change, async () => {
    const { p, ui, redraw, layout, jumps } = await leaveResults({ y: -19 });
    searchService.experience.update(s => { s.searches = []; });
    const gate = searchHost.deferred();
    searchHost.queue.push(gate.promise);
    p.onPageShow(); await settleSearch(); redraw();
    if (change === 'drag during read') dragGrid(ui)();
    gate.resolve(resultPage(60, 60, 121)); await settleSearch(); redraw();
    if (change === 'drag after read') dragGrid(ui)();
    if (change === 'resize') p.viewportHeight += 20;
    layout(); layout();
    assert.deepEqual(offsets(), [0, 60, 60]); assert.equal(p.items.length, 120);
    if (change.startsWith('drag')) assert.deepEqual(jumps, []);
    else if (change === 'resize') assert.deepEqual(jumps, [[107, false, 'start']]);
    else {
      assert.deepEqual(jumps[0].slice(0, 3), [107, false, 'start']);
      assert.equal(jumps[0][3].extraOffset.value, 27);
    }
    p.onPageHide();
  });
}


(async () => { for (const [name, fn] of tests) { await fn(); console.log('PASS ' + name); }
  console.log(`${tests.length} search section UI regressions passed. SDK builder fixtures do not prove native geometry or real-server behavior.`);
})().catch(e => { console.error(e); process.exitCode = 1; });
