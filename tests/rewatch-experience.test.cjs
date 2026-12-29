const contract = require('./catalog-contract-fixture.cjs').make('rewatch-experience');
const { assert, h, A, client, response, page, movie } = contract;
const { render, flat, button } = require('./brand-forms.test.cjs');
const tests = [], test = (name, fn) => tests.push({ name, action: async check => check(fn) });
const film = { Id: 'movie', Name: 'Selected movie', Type: 'Movie', UserData: { Played: true } };
function index(props = {}, scale = 1) {
  const ui = render('Index', { ready: true, signedIn: true, tab: 0, discoveryVisible: true,
    realMediaCard: true, items: [{ ...film }], load: () => {}, ...props }, scale);
  ui.view.sessionClient = ui.AppService.client; return ui;
}
const dialogs = ui => ui.events.flatMap(value => value[0] === 'dialog' ? [{ kind: 'native', ...value[1] }]
  : value[0] === 'customDialog' ? [{ kind: 'compact', data: value[1].data, title: value[1].data.title, message: value[1].data.message, confirm: value[1].data.actions[0] }] : []);
function longPress(ui) {
  const gestures = ui.gestures.filter(value => value.type === 'LongPressGesture');
  assert.equal(gestures.length, 1); gestures[0].callbacks.onAction(); return dialogs(ui).at(-1);
}
for (const [width, height, scale, landscape] of [[320, 640, 1, false], [360, 740, 2, false], [760, 280, 1, true], [760, 280, 2, true]]) {
  test('rewatch real card long press explains current movie ' + width + '/' + scale, () => {
    const ui = index({ discover: false, viewportWidth: width, viewportHeight: height, landscape }, scale), dialog = longPress(ui);
    assert.ok(dialog, 'Actual MediaCard long press must open rewatch explanation');
    assert.equal(dialog.title, 'Selected movie'); assert.equal(ui.normalize(dialog.message), 'app.string.rewatch');
    assert.equal(ui.normalize(dialog.confirm.value), 'app.string.ok');
    if (dialog.kind === 'native') { assert.equal(ui.normalize(dialog.backgroundColor), 'app.color.brand_surface_raised'); }
    else {
      const compact = render('CompactDialog', { data: dialog.data }, scale);
      const surfaces = flat(compact.roots).filter(n => n.attrs.id?.[0] === 'CineIsleCompactDialog');
      assert.equal(surfaces.length, 1);
      assert.equal(surfaces[0].attrs.backgroundColor[0], 'app.color.brand_surface_raised');
      assert.ok(flat(surfaces[0].children).some(n => n.type === 'Text' && n.args[0] === 'Selected movie'));
      const locked = render('CompactDialog', { data: dialog.data, locked: true }, scale);
      assert.ok(!flat(locked.roots).some(n => n.type === 'Text' || n.type === 'Button'));
    }
    assert.equal(ui.events.filter(value => ['route', 'playback', 'edit', 'save'].includes(value[0])).length, 0);
  });
}
test('new recommendation page defaults to rewatch with its existing mode hint', () => {
  const ui = index(); assert.equal(ui.view.discover, false);
  assert.equal(button(ui, 'rewatch').attrs.backgroundColor[0], 'app.color.brand_action');
  assert.notEqual(button(ui, 'discover').attrs.backgroundColor[0], 'app.color.brand_action');
  assert.ok(flat(ui.roots).some(value => value.type === 'Text' && value.args[0] === 'app.string.recommend_hint'));
});
test('explicit mode switches and tab navigation retain page-local choice without a new preference', () => {
  let loads = 0; const ui = index({ load: () => ++loads });
  button(ui, 'discover').attrs.onClick[0](); assert.equal(ui.view.discover, true);
  ui.view.switchTab(1); ui.view.switchTab(0); assert.equal(ui.view.discover, true);
  button(ui, 'rewatch').attrs.onClick[0](); assert.equal(ui.view.discover, false); assert.equal(loads, 4);
  assert.equal('discover' in ui.settings, false); assert.equal('rewatch' in ui.settings, false);
});
test('rewatch explanation uses the currently listed title rather than a stale card object', () => {
  const ui = index({ discover: false }); ui.view.items = [{ ...film, Name: 'Fresh current title' }];
  assert.equal(longPress(ui).title, 'Fresh current title');
});
test('retained rewatch long press follows a UUID alias while navigation stays bound to its card', () => {
  const compact = '10000000000040008000000000000001', dashed = '10000000-0000-4000-8000-000000000001';
  const old = {...film, Id: compact}, ui = index({discover: false, items: [old]});
  ui.view.items = [{...film, Id: dashed, Name: 'Updated movie'}];
  ui.view.openRecommendation(old);
  assert.equal(ui.events.some(event => event[0] === 'route'), false);
  assert.equal(longPress(ui).title, 'Updated movie');
});
for (const [name, replace] of [
  ['same ID in another account', ui => {
    ui.AppService.client = {session: {userId: 'other'}};
    ui.view.sessionClient = ui.AppService.client;
    ui.view.items = [{...film, Name: 'Other account'}];
  }],
  ['different media type', ui => { ui.view.items = [{...film, Type: 'Series'}]; }],
  ['discovery mode on the same card', ui => {
    ui.view.discover = true;
    ui.view.discoveries = [{item: ui.view.items[0], actors: ['Actor'], genres: []}];
  }]
]) test('retained rewatch gesture refuses ' + name, () => {
  const ui = index({discover: false}); replace(ui); longPress(ui);
  assert.deepEqual(dialogs(ui), []);
});
const baseStrings = Object.fromEntries(require('../entry/src/main/resources/base/element/string.json').string.map(row => [row.name, row.value]));
const strings = { text: (key, value) => baseStrings[key]?.replace('%s', () => value) ?? key };
for (const [name, actors, genres, expected] of [
  ['no matches or date', [], [], '发现未看作品'],
  ['actors only', ['A', 'B'], [], '发现未看作品\n关注演员: A, B'],
  ['repeated genres', [], ['Crime', 'Crime', 'Drama'], '发现未看作品\nCrime, Crime, Drama'],
  ['both groups', ['Li, Sun', '100%'], ['Crime', 'Drama'], '发现未看作品\n关注演员: Li, Sun, 100%\nCrime, Drama']
]) for (const compact of [false, true]) test('discovery long press names the title and separates ' + name + (compact ? ' in compact dialog' : ''), () => {
  const item = { Id: 'series', Name: 'Selected show', Type: 'Series' };
  const ui = index({ discover: true, items: [item], strings, discoveries: [
    { item: film, actors: ['Other actor'], genres: ['Other genre'] }, { item, actors, genres }
  ], viewportWidth: compact ? 760 : 360, viewportHeight: compact ? 280 : 740, landscape: compact }, compact ? 2 : 1);
  const dialog = longPress(ui);
  assert.equal(dialog.kind, compact ? 'compact' : 'native');
  assert.equal(dialog.title, 'Selected show');
  assert.equal(dialog.message, expected);
  assert.equal(ui.normalize(dialog.confirm.value), 'app.string.ok');
  assert.ok(!ui.events.some(event => ['route', 'playback', 'edit', 'save'].includes(event[0])));
});
test('discovery long press cannot attach replacement evidence to an old card with the same ID', () => {
  const ui = index({ discover: true, items: [film], strings, discoveries: [{ item: film, actors: ['Old'], genres: [] }] });
  const replacement = { ...film, Name: 'Replacement' };
  ui.view.items = [replacement];
  ui.view.discoveries = [{ item: replacement, actors: ['New'], genres: ['Drama'] }];
  longPress(ui); assert.deepEqual(dialogs(ui), []);
});
test('discovery card without matching current explanation does not invent a reason', () => {
  const ui = index({ discover: true, discoveries: [] }); longPress(ui); assert.deepEqual(dialogs(ui), []);
});
for (const [name, change] of [
  ['page hidden', ui => { ui.view.discoveryVisible = false; }],
  ['PIN locked', ui => { ui.view.locked = true; }],
  ['search opened', ui => { ui.view.mode = 'search'; }],
  ['different tab', ui => { ui.view.tab = 1; }],
  ['account replaced', ui => { ui.AppService.client = { session: { userId: 'b' } }; }],
  ['card removed', ui => { ui.view.items = []; }],
  ['privacy permit revoked', ui => { ui.AppLock.permit = () => false; }],
  ['client detached', ui => { ui.view.sessionClient = undefined; }]
]) test('retained card callback cannot open explanation after ' + name, () => {
  const ui = index({ discover: false }); change(ui); longPress(ui); assert.deepEqual(dialogs(ui), []);
});
for (const props of [{ tab: 2, mode: 'library' }, { tab: 0, mode: 'search', discover: false }, { tab: 0, mode: 'search', discover: true }]) {
  test('non-recommendation cards have no reason action ' + JSON.stringify(props), () => {
    const ui = index(props); longPress(ui); assert.deepEqual(dialogs(ui), []);
  });
}
for (const version of ['10.8.9', '10.10.0']) for (const fallback of [false, true]) {
  tests.push({ name: 'cold recommendation default uses actual rewatch REST ' + version + '/' + fallback,
    action: async check => {
      client(version); const watched = movie('watched', { UserData: { Played: true } });
      contract.provider(url => url.pathname.endsWith('/Movies/Recommendations')
        ? response(fallback ? [] : [{ Items: [watched] }]) : response(page(url.searchParams.has('parentId') ? [watched] : [{ Id: 'rewatch-library', Name: 'Library', Type: 'CollectionFolder', CollectionType: 'movies' }])));
      const current = h.page({ tab: 0 }); await current.load();
      check(() => {
        assert.equal(current.discover, false); assert.deepEqual(current.items.map(value => value.Id), ['watched']);
        assert.ok(contract.requests()[0].url.pathname.endsWith('/Movies/Recommendations'));
        assert.equal(contract.requests().length, fallback ? 3 : 1);
        if (fallback) { const query = contract.requests()[2].url.searchParams; assert.equal(query.get('isPlayed'), null); assert.equal(query.get('parentId'), 'rewatch-library'); assert.equal(query.get('startIndex'), '1'); assert.equal(query.get('sortBy'), 'DatePlayed'); }
        assert.equal(current.message, ''); assert.equal(current.busy, false);
      });
    } });
}

function cachedIndex(discover, initial = {}) {
  const ui = render('Index', { ready: true, signedIn: true, tab: 0, discoveryVisible: true,
    realMediaCard: true, discover, items: [], appService: A, ...initial });
  ui.view.sessionClient = A.client;
  return ui;
}
test('SDK actual cached discovery publishes its new card and matching long-press reasons', () => {
  client();
  const favorite = movie('favorite', { UserData: { Played: true, IsFavorite: true }, Genres: ['Crime'] });
  const candidate = movie('candidate', { Name: 'Cached candidate', Genres: ['Crime'], People: [{ Id: 'actor', Name: 'Payload actor', Type: 'Actor' }] });
  A.snapshot = h.snapshot([favorite, candidate]);
  A.snapshot.actors = [{ person: { Id: 'actor', Name: 'Current actor', Type: 'Actor' }, itemCount: 1, playCount: 0 }];
  A.experience.update(next => { next.follows = [{ id: 'actor', name: 'Actor', acknowledged: [] }]; });
  const ui = cachedIndex(true, { strings, discoveries: [{ item: candidate, actors: ['Stale reason'], genres: [], score: 4 }] });
  ui.view.useCache(); ui.view.mediaItemsChanged(); ui.view.initialRender();
  assert.deepEqual(Array.from(ui.view.items, value => value.Id), ['candidate']);
  const dialog = longPress(ui); assert.ok(dialog); assert.equal(dialog.message, '发现未看作品\n关注演员: Current actor\nCrime');
  assert.equal(dialog.title, 'Cached candidate');
  assert.equal(ui.view.discoveries[0].score, 6);
});
test('SDK actual cached rewatch clears old discovery reasons and explains the current title', () => {
  client(); A.snapshot = h.snapshot([{ ...film, Name: 'Fresh cached movie' }]);
  const ui = cachedIndex(false, { discoveries: [{ item: film, actors: ['Stale reason'], genres: [], score: 4 }] });
  ui.view.useCache(); ui.view.mediaItemsChanged(); ui.view.initialRender();
  assert.equal(ui.view.items.length, 1); assert.equal(ui.view.discoveries.length, 0);
  const dialog = longPress(ui); assert.ok(dialog); assert.equal(dialog.title, 'Fresh cached movie');
  assert.equal(ui.normalize(dialog.message), 'app.string.rewatch');
});
test('SDK retained card cannot open old reasons after an unavailable cache clears the feed', () => {
  client(); A.snapshot = h.snapshot([]); A.snapshot.syncedAt = 0;
  const ui = cachedIndex(true, { items: [film], discoveries: [{ item: film, actors: ['Old actor'], genres: [], score: 4 }] });
  const retained = ui.gestures.find(value => value.type === 'LongPressGesture'); assert.ok(retained);
  ui.view.useCache(); retained.callbacks.onAction();
  assert.equal(ui.view.items.length, 0); assert.equal(ui.view.discoveries.length, 0); assert.deepEqual(dialogs(ui), []);
});

if (require.main === module) contract.run(tests).catch(error => { console.error(error); process.exitCode = 1; });
module.exports = tests;
