// Actual SDK-transformed product builders and real account files. HTTP/router/lock are explicit fixtures.
const assert = require('node:assert/strict');
const h = require('./feature-regression.test.cjs');
const { AppService: A } = h.load('service/AppService.ets');
const { ExperienceStore } = h.load('service/ExperienceStore.ets');
const { LocalStore } = h.load('service/LocalStore.ets');
const ui = require('./brand-forms.test.cjs');
const tests = [], test = (name, action) => tests.push([name, action]);
const plain = value => JSON.parse(JSON.stringify(value));
const index = props => ui.render('Index', { ready: true, signedIn: true, searchExpanded: true, ...props });
const source = (name, props = {}) => {
  const client = { session: { serverId: 'server', userId: 'a' } };
  const appService = props.appService || {
    client, snapshot: { items: [], actors: [], syncedAt: 0 }, downloads: [],
    experience: { snapshot: () => ({ offline: true, searches: [], pending: [], positions: [] }) },
    observeMediaRemovals: A.observeMediaRemovals,
    subscribeDownloads() {}, unsubscribeDownloads() {}, pollDownloads: async () => {},
  };
  return { ...ui.render(name, { client, visible: true, ...props, appService }), AppService: appService };
};
const click = (f, key) => { const button = ui.button(f, key); assert.ok(button, key); return button.attrs.onClick[0](); };
function focusProbe(f) {
  const requests = [], context = f.view.getUIContext();
  const controller = { ...context.getFocusController(), requestFocus(id) { requests.push(id); } };
  f.view.getUIContext = () => ({ ...context, getFocusController: () => controller });
  const draw = () => {
    f.roots.length = 0; f.view.initialRender();
    const input = ui.flat(f.roots).find(n => n.type === 'TextInput').attrs;
    assert.ok(input.id?.[0] && input.enableKeyboardOnFocus?.[0], 'search input must enable keyboard focus');
    return { id: input.id[0], layout: input.onAreaChange[0], focus: input.onFocus[0], blur: input.onBlur[0],
      preferred: input.defaultFocus[0] };
  };
  return { requests, draw, controller };
}
for (const entry of ['main', 'standalone', 'results', 'standalone results']) {
  test('explicit search opening requests keyboard focus once, without submitting or stealing focus after Back: ' + entry, async () => {
    const { store, before } = seeded(), standalone = entry.startsWith('standalone'), results = entry.endsWith('results');
    const f = index({ appService: A, tab: 4, searchOnly: standalone, searchExpanded: false,
      router: { getParams: () => ({ searchOnly: standalone }) }, mode: results ? 'search' : '',
      search: results ? 'Draft' : '', searchQuery: results ? 'Ocean' : '', load() { assert.fail('unexpected search'); } });
    const p = f.view, { draw, requests } = focusProbe(f);
    if (entry === 'standalone') {
      const init = A.initialize;
      A.initialize = async () => {};
      p.load = async () => {};
      try { await p.aboutToAppear(); } finally { A.initialize = init; }
    } else click(f, 'search_hint');
    const field = draw();
    assert.equal(field.preferred, standalone);
    field.layout(); field.layout();
    assert.deepEqual(requests, [field.id]);
    assert.equal(p.searchFocused, false, 'only native focus can confirm keyboard ownership');
    field.focus(); assert.equal(p.searchFocused, true);
    assert.equal(p.onBackPress(), true); field.blur(); field.layout();
    assert.equal(p.searchFocused, false); assert.deepEqual(requests, [field.id]);
    assert.equal(p.search, results ? 'Draft' : ''); assert.equal(p.searchQuery, results ? 'Ocean' : '');
    assert.deepEqual(store.snapshot(), before); assert.equal(h.requests.length, 0);
  });
}
for (const loss of ['hide', 'account']) {
  test('standalone search loses initial focus intent during startup on ' + loss, async () => {
    seeded();
    const gate = h.deferred(), init = A.initialize;
    const f = index({ appService: A, router: { getParams: () => ({ searchOnly: true }) }, load() {} });
    const { draw, requests } = focusProbe(f);
    A.initialize = () => gate.promise;
    try {
      const startup = f.view.aboutToAppear();
      if (loss === 'account') h.activate('b');
      else { f.view.onPageHide(); f.view.onPageShow(); }
      gate.resolve(); await startup;
      const field = draw();
      assert.equal(field.preferred, false); field.layout(); assert.deepEqual(requests, []);
    } finally { A.initialize = init; f.view.onPageHide(); }
  });
}
for (const loss of ['reopen', 'hide', 'lock', 'account', 'permission', 'submit', 'manual focus', 'dispose', 'failure']) {
  test('late search focus cannot override ' + loss, () => {
    seeded();
    const f = index({ appService: A, tab: 4, searchExpanded: false, search: 'Ocean', load() {} });
    const p = f.view, { draw, requests, controller } = focusProbe(f);
    click(f, 'search_hint'); const field = draw();
    if (loss === 'reopen') { p.toggleSearch(); p.toggleSearch(); }
    if (loss === 'hide') { p.onPageHide(); p.onPageShow(); }
    if (loss === 'lock') { p.locked = true; p.catalogUpdated(); p.locked = false; }
    if (loss === 'account') h.activate('b');
    if (loss === 'permission') f.AppLock.permit = () => false;
    if (loss === 'submit') p.performSearch();
    if (loss === 'manual focus') { field.focus(); field.blur(); }
    if (loss === 'dispose') p.aboutToDisappear();
    if (loss === 'failure') controller.requestFocus = id => { requests.push(id); throw Error('not on tree'); };
    field.layout(); field.layout();
    assert.deepEqual(requests, loss === 'failure' ? [field.id] : []);
    assert.equal(p.searchFocused, false);
    if (loss === 'reopen') {
      const fresh = draw(); fresh.layout(); assert.deepEqual(requests, [fresh.id]);
    }
  });
}
for (const [width, height, scale] of [[320, 700, 1], [320, 700, 2], [760, 360, 1], [760, 360, 2]]) {
  test(`More ${width}x${height}/${scale} exposes existing global search and keeps main tabs`, () => {
    const f = ui.render('Index', { ready: true, signedIn: true, tab: 4, viewportWidth: width, viewportHeight: height }, scale);
    click(f, 'search_hint'); assert.equal(f.view.searchExpanded, true);
    assert.ok(ui.button(f, 'tab_home')); assert.ok(ui.button(f, 'tab_more'));
    click(f, 'search_hint'); assert.equal(f.view.searchExpanded, false);
  });
  test(`standalone ${width}x${height}/${scale} exposes one form with no main tabs`, () => {
    const f = ui.render('Index', { ready: true, signedIn: true, searchOnly: true, searchExpanded: true,
      viewportWidth: width, viewportHeight: height, recentSearches: ['Ocean'] }, scale);
    assert.equal(ui.flat(f.roots).filter(n => n.type === 'TextInput').length, 1);
    for (const key of ['tab_home', 'tab_actors', 'tab_more', 'tab_recommend']) assert.equal(ui.button(f, key), undefined);
    assert.ok(ui.button(f, 'search_action')); assert.ok(ui.button(f, 'search_clear_history'));
    click(f, 'close_search'); assert.equal(f.events.filter(e => e[0] === 'back').length, 1);
  });
}
for (const authorizationFailed of [false, true]) test(`Favorites authFailure=${authorizationFailed} routes global search without changing its local filter`, async () => {
  const f = source('Favorites', { authorizationFailed, category: 'Movie', genre: 'Drama', query: 'Local', unwatched: true,
    selection: true, selected: ['one'] });
  await click(f, 'search_hint');
  assert.deepEqual(plain(f.events.find(e => e[0] === 'route')), ['route', 'pages/Index', { searchOnly: true }]);
  assert.equal(f.view.query, 'Local'); assert.equal(f.view.genre, 'Drama'); assert.equal(f.view.category, 'Movie');
  assert.equal(f.view.unwatched, true); assert.deepEqual(Array.from(f.view.selected), ['one']);
  assert.equal(f.events.filter(e => e[0] === 'scroll').length, 0);
});
for (const props of [{}, { seriesId: 'series' }, { seriesId: 'series', seasonId: 'season' }]) test(`Downloads ${JSON.stringify(props)} exposes global search without changing category or browser`, async () => {
  const f = source('Downloads', { category: 'complete', categoryChosen: true, ...props });
  await click(f, 'search_hint');
  assert.deepEqual(plain(f.events.find(e => e[0] === 'route')), ['route', 'pages/Index', { searchOnly: true }]);
  assert.equal(f.view.category, 'complete'); assert.equal(f.view.categoryChosen, true);
  assert.equal(f.view.seriesId, props.seriesId || ''); assert.equal(f.view.seasonId, props.seasonId || '');
});
test('invalid scoped download browser does not expose or accept global-search action', async () => {
  const f = source('Downloads', { invalidBrowser: true });
  assert.equal(ui.button(f, 'search_hint'), undefined); await f.view.searchAction()();
  assert.equal(f.events.some(e => e[0] === 'route'), false);
});
for (const name of ['Favorites', 'Downloads']) {
  test(`${name} suppresses duplicate pushes and permits retry after routing rejection`, async () => {
    let calls = 0; const gate = h.deferred(), f = source(name, { router: { pushUrl: () => { ++calls; return gate.promise; } } });
    const action = f.view.searchAction(), first = action(); await action(); assert.equal(calls, 1);
    gate.reject(Error('route fixture failure')); await first; assert.equal(f.view.message, 'route fixture failure');
    await f.view.searchAction()(); assert.equal(calls, 2); assert.equal(f.view.searchOpening, false);
  });
  for (const lost of ['hidden', 'client', 'locked', 'permit', 'revision']) test(`${name} rejects old search callbacks after ${lost}`, async () => {
    const f = source(name), action = f.view.searchAction();
    if (lost === 'hidden') f.view.onPageHide();
    if (lost === 'client') f.AppService.client = { session: { userId: 'other' } };
    if (lost === 'locked') f.view.locked = true;
    if (lost === 'permit') f.AppLock.permit = () => false;
    if (lost === 'revision') ++f.view.searchRevision;
    await action(); assert.equal(f.events.some(e => e[0] === 'route'), false);
  });
  test(`${name} late rejected push cannot publish into a replacement page session`, async () => {
    const gate = h.deferred(), f = source(name, { router: { pushUrl: () => gate.promise } });
    const pending = f.view.searchAction()(); f.view.onPageHide();
    f.view.visible = true; f.view.message = 'new page'; f.view.searchOpening = true;
    gate.reject(Error('old route rejection')); await pending;
    assert.equal(f.view.message, 'new page'); assert.equal(f.view.searchOpening, true);
    f.view.busy = true; f.view.onPageShow(); assert.equal(f.view.searchOpening, false);
    f.view.onPageHide();
    if (name === 'Favorites') f.view.aboutToDisappear();
  });
}
test('history action remains usable after an ordinary query request generation changes', () => {
  const { store } = seeded(); const f = index({ appService: A, recentSearches: ['Ocean', 'Island'] });
  ++f.view.generation; click(f, 'search_clear_history'); assert.deepEqual(store.snapshot().searches, []);
});
test('Favorites global search stays usable when only the list refresh revision changes', async () => {
  const f = source('Favorites'), action = f.view.searchAction(); ++f.view.revision;
  await action(); assert.ok(f.events.some(e => e[0] === 'route'));
});
for (const name of ['Favorites', 'Downloads']) test(`${name} scope keys renew constructor callbacks after returning to the page`, async () => {
  const f = source(name, { searchRevision: 4 }), old = f.view.searchAction();
  assert.ok(f.forEachKeys.some(keys => JSON.stringify(keys) === '["4"]'));
  f.view.onPageHide(); f.view.visible = true; assert.equal(f.view.searchRevision, 5);
  await old(); assert.equal(f.events.some(e => e[0] === 'route'), false);
  await f.view.searchAction()(); assert.ok(f.events.some(e => e[0] === 'route'));
});
test('standalone back first releases keyboard focus then delegates page pop without persisting the main tab', () => {
  const f = index({ searchOnly: true, searchFocused: true, tab: 2 });
  assert.equal(f.view.onBackPress(), true); assert.equal(f.view.searchFocused, false);
  assert.equal(f.view.onBackPress(), false); assert.equal(f.events.some(e => e[0] === 'save'), false);
  click(f, 'back'); assert.equal(f.events.filter(e => e[0] === 'back').length, 1);
});
test('ordinary main search still closes into its current main tab', () => {
  const f = index({ tab: 4 }); let tab; f.view.switchTab = value => { tab = value; };
  click(f, 'close_search'); assert.equal(tab, 4);
  assert.equal(f.events.some(e => e[0] === 'back'), false);
});
for (const flag of [true, false, 'true', 1, null, undefined]) test(`entry flag ${String(flag)} requires strict boolean and is captured before initialization`, async () => {
  h.activate(); const gate = h.deferred(), original = A.initialize; let current = { searchOnly: flag };
  const f = index({ appService: A, router: { getParams: () => current } });
  A.initialize = () => gate.promise;
  try {
    const startup = f.view.aboutToAppear(); current = { searchOnly: !flag };
    // Non-search startup follows the already existing main load; isolate that call explicitly.
    const loaded = []; if (flag !== true) f.view.load = () => loaded.push('main');
    gate.resolve(); await startup;
    assert.equal(f.view.searchOnly, flag === true); assert.equal(f.view.searchExpanded, flag === true);
    assert.equal(h.requests.length, 0); assert.deepEqual(loaded, flag === true ? [] : ['main']);
  } finally { A.initialize = original; f.view.onPageHide(); }
});
test('legacy actor redirect remains accepted with the new search flag decoder', async () => {
  h.activate(); const original = A.initialize; let route;
  const params = { personId: 'person', personName: 'Actor' }, f = index({ appService: A,
    router: { getParams: () => params, replaceUrl: value => { route = value; } } });
  A.initialize = async () => {};
  try { await f.view.aboutToAppear(); assert.equal(route.url, 'pages/Actor'); assert.deepEqual(route.params, params); }
  finally { A.initialize = original; f.view.onPageHide(); }
});
test('fresh standalone entry show/re-show performs no blank or home request', async () => {
  h.activate(); A.experience.search('Ocean'); const f = h.page({ searchOnly: true, discoveryVisible: true });
  f.resetAccountState(); assert.equal(f.searchExpanded, true); assert.deepEqual(f.recentSearches, ['Ocean']);
  await f.load(); f.onPageShow(); await new Promise(setImmediate);
  assert.deepEqual(h.requests, []); assert.equal(f.busy, false); assert.equal(f.searchQuery, ''); f.onPageHide();
});
test('standalone account change resets history and form for the new current account', () => {
  h.activate(); A.experience.search('A only'); const f = h.page({ searchOnly: true });
  h.activate('b'); A.experience.search('B only'); f.resetAccountState();
  assert.deepEqual(f.recentSearches, ['B only']); assert.equal(f.searchExpanded, true); assert.equal(f.searchOnly, true);
});
test('standalone online search preserves server term, type and paging query', async () => {
  h.activate(); const f = h.page({ searchOnly: true, mode: 'search', searchQuery: 'Ocean', searchType: 'Episode' });
  h.queue.push(h.response({ Items: [{ ...h.film('first'), Type: 'Episode', SeriesId: 'show', SeasonId: 'season' }], TotalRecordCount: 2 })); await f.load();
  h.queue.push(h.response({ Items: [{ ...h.film('second'), Type: 'Episode', SeriesId: 'show', SeasonId: 'season' }], TotalRecordCount: 2 })); await f.load(true);
  assert.deepEqual(f.items.map(i => i.Id), ['first', 'second']); assert.equal(f.total, 2);
  const [one, two] = h.requests.map(r => new URL(r.url).searchParams);
  assert.equal(one.get('searchTerm'), 'Ocean'); assert.equal(one.get('includeItemTypes'), 'Episode');
  assert.equal(one.get('startIndex'), '0'); assert.equal(two.get('startIndex'), '1');
});
test('standalone offline search uses only the active account cache with existing type filtering', async () => {
  h.activate(); A.experience.update(state => { state.offline = true; }); A.snapshot = h.snapshot([{ ...h.film('movie'), Name: 'Ocean' }, { Id: 'episode', Type: 'Episode', Name: 'Ocean', SeriesId: 'show', SeasonId: 'season' }]);
  const f = h.page({ searchOnly: true, mode: 'search', searchQuery: 'Ocean', searchType: 'Episode', offline: true });
  await f.load(); assert.deepEqual(f.items.map(i => i.Id), ['episode']); assert.equal(f.usingCache, true); assert.equal(h.requests.length, 0);
});
function seeded() {
  const client = h.activate(); const store = A.experience;
  store.update(state => { state.searches = ['Ocean', 'Island']; state.favoriteQuery = 'keep'; state.offline = true;
    state.pending = [{ id: 'movie', field: 'favorite', value: true, revision: 17, item: h.film('movie') }];
    state.positions = [{ id: 'movie', ticks: 40000000, revision: 18, item: h.film('movie') }]; });
  return { client, store, before: store.snapshot() };
}
function searchForm(f) {
  const nodes = ui.flat(f.roots);
  const input = nodes.find(n => n.type === 'TextInput').attrs;
  const choice = nodes.find(n => n.type === 'Select').attrs;
  return { change: input.onChange[0], enter: input.onSubmit[0], focus: input.onFocus[0], blur: input.onBlur[0],
    type: choice.onSelect[0], submit: ui.button(f, 'search_action').attrs.onClick[0],
    close: ui.button(f, 'close_search').attrs.onClick[0] };
}
function completions(f) {
  return ui.flat(f.roots).filter(n => n.type === 'Button' && n.attrs.id?.[0]?.startsWith('searchCompletion-'));
}
test('history completion edits the focused draft without changing results or writing the account until submit', () => {
  const { before, store } = seeded(), loads = [];
  const f = index({ appService: A, searchFocused: true, recentSearches: before.searches, search: 'isl',
    searchOnly: true, searchType: 'Movie', mode: 'search', searchQuery: 'Ocean',
    load() { loads.push([this.searchQuery, this.searchType]); } });
  const options = completions(f);
  assert.deepEqual(options.map(n => n.attrs.accessibilityText[0]), ['Island']);
  options[0].attrs.onClick[0]();
  assert.equal(f.view.search, 'Island'); assert.equal(f.view.searchFocused, true);
  assert.equal(f.view.searchQuery, 'Ocean'); assert.deepEqual(loads, []);
  assert.deepEqual(store.snapshot(), before); assert.equal(h.requests.length, 0);
  const form = searchForm(f);
  form.change('Island Light'); form.enter();
  assert.deepEqual(loads, [['Island Light', 'Movie']]); assert.equal(f.view.searchFocused, false);
  assert.deepEqual(Array.from(store.snapshot().searches), ['Island Light', 'Ocean', 'Island']);
});
test('history suggestions match the whole prefix or a space-delimited word prefix in recent order', () => {
  const { searchSuggestions } = h.load('utils/SearchHistory.ts');
  const terms = ['Blue Island Light', 'Island Light', 'Isle', 'Mist', 'ISLE', '深海 天空', 'På ÖN', '  '];
  assert.deepEqual(Array.from(searchSuggestions(terms, 'iS')), terms.slice(0, 3));
  assert.deepEqual(Array.from(searchSuggestions(terms, 'island l')), ['Island Light']);
  assert.deepEqual(Array.from(searchSuggestions(terms, 'land')), []);
  assert.deepEqual(Array.from(searchSuggestions(terms, '天')), ['深海 天空']);
  assert.deepEqual(Array.from(searchSuggestions(terms, 'ö')), ['På ÖN']);
  const many = Array.from({ length: 20 }, (_, i) => 'Movie ' + i);
  assert.deepEqual(Array.from(searchSuggestions(many, '')), many.slice(0, 10));
  assert.deepEqual(Array.from(searchSuggestions(many, '19')), ['Movie 19']);
  assert.deepEqual(Array.from(searchSuggestions(terms, '')), [...terms.slice(0, 4), ...terms.slice(5, 7)]);
});
for (const loss of ['blur', 'typing', 'clear', 'account', 'lock', 'reopen', 'removal']) {
  test('history completion discards stale action after ' + loss, () => {
    const { before } = seeded();
    const f = index({ appService: A, recentSearches: before.searches, searchFocused: true, search: 'o' });
    const item = completions(f)[0], form = searchForm(f), p = f.view;
    if (loss === 'blur') form.blur();
    if (loss === 'typing') form.change('oc');
    if (loss === 'clear') { click(f, 'search_clear_history'); p.recentSearches = before.searches; }
    if (loss === 'account') h.activate('b');
    if (loss === 'lock') f.AppLock.permit = () => false;
    if (loss === 'reopen') { p.toggleSearch(); p.toggleSearch(); p.searchFocused = true; }
    if (loss === 'removal') p.recentSearches = ['Island'];
    const draft = p.search;
    item.attrs.onClick[0]();
    assert.equal(p.search, draft); assert.equal(h.requests.length, 0);
  });
}
for (const loss of ['account', 'PIN cycle', 'reopened', 'returned', 'permission', 'authorization']) {
  test('old search controls cannot write, submit, refocus or dismiss after ' + loss, () => {
    const { before, store } = seeded(), loads = [];
    const f = index({ appService: A, searchOnly: loss !== 'reopened', search: 'previous', mode: 'search',
      searchQuery: 'previous', items: [h.film('one')], total: 2, load(more) { loads.push([this.searchQuery, more]); } });
    const old = searchForm(f), more = ui.button(f, 'load_more').attrs.onClick[0], p = f.view;
    const back = f.view.searchOnly ? ui.button(f, 'back').attrs.onClick[0] : undefined;
    if (loss === 'account') { h.activate('b'); A.experience.search('Only B'); p.resetAccountState(); }
    if (loss === 'PIN cycle') { p.locked = true; p.catalogUpdated(); p.locked = false; }
    if (loss === 'reopened') { p.toggleSearch(); p.toggleSearch(); }
    if (loss === 'returned') { p.onPageHide(); p.onPageShow(); }
    if (loss === 'permission') f.AppLock.permit = () => false;
    if (loss === 'authorization') p.browseError = 'permission_denied';
    loads.length = 0; f.events.length = 0;
    p.search = 'draft'; p.searchFocused = true; p.searchQuery = 'current'; p.mode = 'search';
    p.searchExpanded = true; p.items = [h.film('current')]; p.total = 3;
    const second = A.experience.snapshot();
    old.change('former'); old.blur();
    assert.equal(p.search, 'draft'); assert.equal(p.searchFocused, true);
    p.searchFocused = false; old.focus(); old.enter(); old.submit(); old.type(2); more(); old.close();
    if (back && loss !== 'authorization') back();
    assert.equal(p.searchFocused, false); assert.equal(p.searchQuery, 'current'); assert.equal(p.searchType, '');
    assert.equal(p.searchExpanded, true); assert.deepEqual(loads, []);
    assert.deepEqual(A.experience.snapshot(), second); assert.deepEqual(store.snapshot(), before);
    assert.ok(!f.events.some(e => ['back', 'clearFocus'].includes(e[0])));
    if (loss !== 'account') return;
    f.roots.length = 0; f.view.initialRender();
    const current = searchForm(f);
    current.focus(); assert.equal(p.searchFocused, true);
    current.change('New owner'); current.enter();
    assert.deepEqual(A.experience.snapshot().searches, ['New owner', 'Only B']);
    assert.deepEqual(loads, [['New owner', undefined]]); assert.deepEqual(store.snapshot(), before);
    current.type(2); assert.equal(p.searchType, 'Series'); assert.equal(loads.length, 2);
    current.close(); assert.equal(f.events.filter(e => e[0] === 'back').length, 1);
  });
}
test('history clear renews the chips but keeps the active search draft and input usable', () => {
  const { store } = seeded();
  const f = index({ appService: A, search: 'draft', searchFocused: true, recentSearches: ['Ocean', 'Island'], load() {} });
  const active = searchForm(f), oldChip = historyClick(f, 'Island');
  click(f, 'search_clear_history');
  oldChip(); assert.equal(f.view.search, 'draft'); assert.equal(f.view.searchFocused, true);
  active.change('Fresh'); active.submit();
  assert.deepEqual(store.snapshot().searches, ['Fresh']); assert.equal(f.view.searchQuery, 'Fresh');
});
test('an old load more cannot append to a replaced result set', () => {
  seeded(); const loads = [];
  const f = index({ appService: A, mode: 'search', search: 'Ocean', searchQuery: 'Ocean',
    items: [h.film('one')], total: 4, load(more) { loads.push(more); } });
  const more = ui.button(f, 'load_more').attrs.onClick[0];
  ++f.view.browseVisit; f.view.searchQuery = 'Other'; more();
  assert.deepEqual(loads, []);
  f.roots.length = 0; f.view.initialRender();
  click(f, 'load_more'); assert.deepEqual(loads, [true]);
});
test('clear is durable across cold store reconstruction and preserves every non-history field', () => {
  const { client, store, before } = seeded(); let changes = 0; store.changed = () => ++changes; store.clearSearches();
  const after = new ExperienceStore(new LocalStore(h.context, client.session)).snapshot();
  assert.deepEqual(after, { ...before, searches: [] }); assert.equal(changes, 1);
});
test('clearing current account does not change a second account or server history', () => {
  const { store: first } = seeded(); const b = h.activate('b'); A.experience.search('B'); const second = A.experience;
  const third = new ExperienceStore(new LocalStore(h.context, { ...b.session, serverId: 'server-two' })); third.search('other server');
  second.clearSearches(); assert.deepEqual(first.snapshot().searches, ['Ocean', 'Island']);
  assert.deepEqual(second.snapshot().searches, []); assert.deepEqual(third.snapshot().searches, ['other server']);
});
test('cancelled history mutations preserve durable state and do not publish a change', () => {
  const { store, before } = seeded(); let changes = 0; store.changed = () => ++changes;
  store.clearSearches(() => false); store.search('new', () => false);
  assert.deepEqual(store.snapshot(), before); assert.equal(changes, 0);
});
for (const method of ['readTextSync', 'writeSync', 'renameSync']) test(`clear ${method} failure preserves old history and supports retry`, () => {
  const { store, before } = seeded(), io = h.platform.get('@ohos.file.fs'), original = io[method];
  io[method] = () => { throw Object.assign(Error('history I/O fixture failure'), { code: 'EIO' }); };
  try { assert.throws(() => store.clearSearches(), /history I\/O fixture failure/); }
  finally { io[method] = original; }
  assert.deepEqual(store.snapshot(), before); store.clearSearches(); assert.deepEqual(store.snapshot(), { ...before, searches: [] });
});
test('clear rechecks ownership after the locked file read before writing', () => {
  const { store, before } = seeded(), io = h.platform.get('@ohos.file.fs'), original = io.readTextSync; let allowed = true;
  io.readTextSync = (...args) => { const value = original(...args); allowed = false; return value; };
  try { store.clearSearches(() => allowed); } finally { io.readTextSync = original; }
  assert.deepEqual(store.snapshot(), before);
});
test('clear button removes chips while retaining draft, submitted query, result type and loaded results', () => {
  seeded(); const items = [h.film('result')], f = index({ appService: A, search: 'Unsubmitted', searchQuery: 'Ocean',
    mode: 'search', searchType: 'Movie', items, total: 1, recentSearches: ['Ocean', 'Island'] });
  click(f, 'search_clear_history');
  assert.deepEqual(A.experience.snapshot().searches, []); assert.deepEqual(Array.from(f.view.recentSearches), []);
  assert.equal(f.view.search, 'Unsubmitted'); assert.equal(f.view.searchQuery, 'Ocean'); assert.equal(f.view.searchType, 'Movie');
  assert.deepEqual(plain(f.view.items), items); assert.equal(f.view.mode, 'search'); assert.equal(h.requests.length, 0);
});
for (const props of [{ busy: true, recentSearches: ['Ocean'] }, { recentSearches: [] }]) test(`clear availability ${JSON.stringify(props)}`, () => {
  const f = index(props); assert.equal(ui.button(f, 'search_clear_history').attrs.enabled[0], false);
});
test('clear UI I/O failure retains history and visible error until a successful retry', () => {
  seeded(); const f = index({ appService: A, recentSearches: ['Ocean', 'Island'], search: 'draft' });
  const io = h.platform.get('@ohos.file.fs'), original = io.renameSync;
  io.renameSync = () => { throw Error('history rename fixture failure'); };
  try { click(f, 'search_clear_history'); } finally { io.renameSync = original; }
  assert.equal(f.view.searchHistoryError, 'history rename fixture failure'); assert.deepEqual(Array.from(f.view.recentSearches), ['Ocean', 'Island']);
  click(f, 'search_clear_history'); assert.deepEqual(Array.from(f.view.recentSearches), []); assert.equal(f.view.search, 'draft'); assert.equal(f.view.searchHistoryError, '');
});
for (const loss of ['hidden', 'client', 'locked', 'permit', 'signedOut']) test(`history clear and search submission reject ${loss} ownership`, () => {
  const { store, before } = seeded(), f = index({ appService: A, search: 'new', recentSearches: ['Ocean', 'Island'] });
  if (loss === 'hidden') f.view.onPageHide();
  if (loss === 'client') h.activate('b');
  if (loss === 'locked') f.view.locked = true;
  if (loss === 'permit') f.AppLock.permit = () => false;
  if (loss === 'signedOut') f.view.signedIn = false;
  click(f, 'search_clear_history'); f.view.performSearch();
  assert.deepEqual(store.snapshot(), before); assert.deepEqual(Array.from(f.view.recentSearches), ['Ocean', 'Island']);
  assert.equal(h.requests.length, 0);
});
test('clearing history preserves an independent server search error', () => {
  seeded(); const f = index({ appService: A, mode: 'search', message: 'network fixture error', recentSearches: ['Ocean', 'Island'] });
  click(f, 'search_clear_history'); assert.equal(f.view.message, 'network fixture error'); assert.equal(f.view.searchHistoryError, '');
});
test('a clear callback captured before account reset cannot erase the new account history', () => {
  seeded(); const f = index({ appService: A, recentSearches: ['Ocean', 'Island'] }); const action = ui.button(f, 'search_clear_history').attrs.onClick[0];
  h.activate('b'); A.experience.search('B only'); f.view.resetAccountState(); action();
  assert.deepEqual(A.experience.snapshot().searches, ['B only']); assert.deepEqual(Array.from(f.view.recentSearches), ['B only']);
});
test('a durable clear finishing after account replacement cannot publish old chips to the new page', () => {
  const { store } = seeded(); const f = index({ appService: A, recentSearches: ['Ocean', 'Island'] });
  store.changed = () => { h.activate('b'); A.experience.search('B only'); f.view.resetAccountState(); };
  click(f, 'search_clear_history'); assert.deepEqual(store.snapshot().searches, []);
  assert.deepEqual(A.experience.snapshot().searches, ['B only']); assert.deepEqual(Array.from(f.view.recentSearches), ['B only']);
});
function historyClick(f, term) {
  const row = ui.flat(f.roots).find(n => n.type === 'Button' && n.attrs.accessibilityText?.[0] === term);
  assert.ok(row, term);
  return row.attrs.onClick[0];
}
for (const [searchOnly, width, height, scale] of [[true, 320, 700, 1], [false, 760, 320, 2]]) {
  test(`old history item cannot submit into a new account even for a shared label at ${width}/${scale}`, () => {
    const { store, before } = seeded(), loads = [];
    const f = ui.render('Index', { appService: A, ready: true, signedIn: true, searchOnly, searchExpanded: true,
      viewportWidth: width, viewportHeight: height, recentSearches: ['Ocean', 'Island'],
      load() { loads.push(this.searchQuery); } }, scale);
    const old = historyClick(f, 'Island');
    const oldKeys = f.forEachKeys.find(keys => keys.length === 2 && keys.some(k => k.includes('Island')));
    h.activate('b');
    A.experience.search('Island'); A.experience.search('New');
    const second = A.experience.snapshot();
    f.view.resetAccountState();
    if (!searchOnly) { f.view.toggleSearch(); }
    f.view.search = 'draft';
    f.roots.length = 0; f.forEachKeys.length = 0; f.view.initialRender();
    const current = historyClick(f, 'Island');
    old();
    assert.equal(f.view.search, 'draft'); assert.equal(f.view.searchQuery, '');
    assert.deepEqual(store.snapshot(), before); assert.deepEqual(A.experience.snapshot(), second);
    assert.deepEqual(loads, []); assert.ok(!f.events.some(e => e[0] === 'clearFocus'));
    const newKeys = f.forEachKeys.find(keys => keys.length === 2 && keys.some(k => k.includes('Island')));
    assert.ok(oldKeys && newKeys && !newKeys.some(key => oldKeys.includes(key)));
    ++f.view.generation;
    current();
    assert.deepEqual(loads, ['Island']); assert.equal(f.view.search, 'Island');
    assert.deepEqual(A.experience.snapshot(), { ...second, searches: ['Island', 'New'] });
    assert.deepEqual(store.snapshot(), before);
  });
}
for (const loss of ['clear', 'cleared then readded', 'removed', 'reopened', 'closed', 'error panel', 'hidden', 'returned', 'PIN cycle', 'permission', 'store']) {
  test(`history item rejects a queued click after ${loss} before changing the draft or focus`, () => {
    const { store, client } = seeded(), loads = [];
    const f = index({ appService: A, recentSearches: ['Ocean', 'Island'], load() { loads.push(this.searchQuery); } });
    const old = historyClick(f, 'Island'), p = f.view;
    if (loss.startsWith('clear')) { click(f, 'search_clear_history'); }
    if (loss === 'cleared then readded') { p.search = 'Island'; p.performSearch(); }
    if (loss === 'removed') { p.recentSearches = ['Ocean']; }
    if (loss === 'reopened') { p.toggleSearch(); p.toggleSearch(); }
    if (loss === 'closed') { click(f, 'close_search'); p.toggleSearch(); }
    if (loss === 'error panel') { p.mode = 'search'; p.browseError = 'authorization required'; }
    if (loss === 'hidden' || loss === 'returned') { p.onPageHide(); }
    if (loss === 'returned') { p.onPageShow(); }
    if (loss === 'PIN cycle') { p.locked = true; p.catalogUpdated(); p.locked = false; p.catalogUpdated(); }
    if (loss === 'permission') { f.AppLock.permit = () => false; }
    if (loss === 'store') { A.experience = new ExperienceStore(new LocalStore(h.context, client.session)); }
    loads.length = 0; f.events.length = 0;
    p.search = 'draft'; p.searchFocused = true;
    const before = store.snapshot(), query = p.searchQuery;
    old();
    assert.equal(p.search, 'draft'); assert.equal(p.searchQuery, query); assert.equal(p.searchFocused, true);
    assert.deepEqual(loads, []); assert.deepEqual(store.snapshot(), before);
    assert.ok(!f.events.some(e => e[0] === 'clearFocus'));
  });
}
test('history selection starts one request and another queued chip cannot overwrite a new draft during that request', async () => {
  const { store, client } = seeded();
  store.update(s => { s.offline = false; });
  const f = index({ appService: A, recentSearches: ['Ocean', 'Island'], searchOnly: true, searchType: 'Movie' });
  const gate = h.deferred(), calls = [];
  let pending;
  client.items = params => { calls.push(plain(params)); return gate.promise; };
  const load = f.view.load.bind(f.view);
  f.view.load = () => (pending = load());
  const second = historyClick(f, 'Ocean');
  historyClick(f, 'Island')();
  assert.equal(f.view.busy, true);
  f.view.search = 'next draft';
  second();
  gate.resolve({ Items: [h.film('found')], TotalRecordCount: 1 }); await pending;
  assert.equal(f.view.search, 'next draft'); assert.equal(f.view.searchQuery, 'Island');
  assert.equal(calls.length, 1); assert.ok(calls[0].some(p => p.value === 'Island'));
  assert.deepEqual(store.snapshot().searches, ['Island', 'Ocean']);
  assert.deepEqual(Array.from(f.view.items, item => item.Id), ['found']);
});
for (const visible of [false, true]) {
  test(`main page refreshes history modified by standalone search, already visible=${visible}`, () => {
    const { store, before } = seeded();
    const main = index({ appService: A, searchExpanded: visible, search: 'draft', recentSearches: ['Ocean', 'Island'], load() {} });
    main.view.onPageHide();
    const other = index({ appService: A, searchOnly: true, recentSearches: ['Ocean', 'Island'], load() {} });
    click(other, 'search_clear_history');
    if (visible) { other.view.search = 'Coast'; other.view.performSearch(); }
    main.view.onPageShow();
    if (!visible) { click(main, 'search_hint'); }
    const expected = visible ? ['Coast'] : [];
    assert.deepEqual(Array.from(main.view.recentSearches), expected); assert.equal(main.view.search, 'draft');
    assert.deepEqual(store.snapshot(), { ...before, searches: expected }); assert.equal(h.requests.length, 0);
  });
}
test('cannot expose retained history when refreshing it fails, and reopening retries without rewriting the store', () => {
  const { store, before } = seeded();
  const f = index({ appService: A, searchExpanded: false, recentSearches: ['Old'], search: 'draft' });
  const read = store.snapshot;
  store.snapshot = () => { throw Error('history read failure'); };
  try { click(f, 'search_hint'); } finally { store.snapshot = read; }
  assert.deepEqual(Array.from(f.view.recentSearches), []);
  assert.equal(f.view.searchHistoryError, 'history read failure');
  f.view.toggleSearch(); f.view.toggleSearch();
  assert.deepEqual(Array.from(f.view.recentSearches), before.searches);
  assert.equal(f.view.searchHistoryError, ''); assert.equal(f.view.search, 'draft');
  assert.deepEqual(store.snapshot(), before);
});
test('a history refresh finishing across an account reset cannot publish the former list', () => {
  const { store, before } = seeded(), f = index({ appService: A, searchOnly: true, load() {} });
  f.view.onPageHide();
  const read = store.snapshot;
  store.snapshot = () => {
    h.activate('b'); A.experience.search('New'); f.view.resetAccountState();
    return before;
  };
  try { f.view.onPageShow(); } finally { store.snapshot = read; }
  assert.deepEqual(Array.from(f.view.recentSearches), ['New']);
  assert.deepEqual(store.snapshot(), before);
});
if (require.main === module) (async () => {
  for (const [name, action] of tests) { h.reset(); await action(); console.log('PASS ' + name); }
  h.reset(); console.log(`${tests.length} global search entry regressions passed. SDK/file/router fixtures do not prove native geometry, real Jellyfin or system survival.`);
})().catch(error => { console.error(error); process.exitCode = 1; });
module.exports = tests;
