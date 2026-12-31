// Real Favorites controls, Jellyfin pagination and isolated per-account stores.
const f = require('./home-contract-fixture.cjs');
const { h, assert, A, client, page, response, settle } = f;
const { render, flat, button } = require('./brand-forms.test.cjs');
const { AppLock } = h.load('service/AppLock.ets');
const { NetworkPolicy, NetworkOptions } = h.load('utils/NetworkOptions.ts');
const favorite = (id, name = id) => ({ ...h.film(id), Name: name, Genres: ['Drama'], UserData: { IsFavorite: true, Played: false } });
function setup(items = [], autoCache = true, compact = false) {
  const owner = client();
  const options = new NetworkOptions();
  options.autoCache = autoCache;
  NetworkPolicy.publish(options);
  A.snapshot = h.snapshot(items, [h.library('movies')], [{ libraryId: 'movies', itemIds: items.map(i => i.Id) }]);
  const ui = render('Favorites', { appService: A, appLock: AppLock, timerPlatform: { setTimeout, clearTimeout },
    networkOptionsModule: { NetworkPolicy, NetworkOptions },
    viewportWidth: compact ? 760 : 360, viewportHeight: compact ? 320 : 800, landscape: compact }, compact ? 2 : 1);
  const p = ui.view;
  const redraw = () => { ui.roots.length = 0; p.initialRender(); };
  const load = async (status = 503, values = []) => {
    f.provider(() => response(page(values), status));
    await p.refresh(); await settle(); redraw();
  };
  return { owner, ui, p, load, redraw };
}
const texts = ui => flat(ui.roots).filter(n => n.type === 'Text').map(n => n.args[0]);
const ids = p => Array.from(p.visibleItems, i => i.Id);
const has = (ui, key) => texts(ui).includes('app.string.' + key);
const click = node => { assert.ok(node); return node.attrs.onClick[0](); };
const retry = ui => button(ui, 'favorites_refresh_retry');
const offsets = () => f.requests().map(r => r.url.searchParams.get('startIndex'));
const tests = [];
function test(name, run) {
  tests.push({ name, action: async check => {
    try { await run(check); }
    finally { AppLock.locked = false; NetworkPolicy.networkAvailable = undefined; NetworkPolicy.publish(new NetworkOptions()); }
  } });
}

for (const status of [500, 503, 599]) {
  for (const compact of [false, true]) test('usable cached list ' + status + ' compact=' + compact, async check => {
    const { ui, p, load } = setup([favorite('a'), h.film('other')], true, compact);
    await load(status);
    const action = retry(ui);
    const rows = texts(ui);
    check(() => {
      assert.deepEqual(ids(p), ['a']);
      assert.ok(action && action.attrs.enabled[0]);
      assert.ok(has(ui, 'favorites_cached_count'));
      assert.ok(rows.indexOf('app.string.favorites_cached_count') < rows.indexOf('app.string.favorite_filters'));
      assert.ok(!has(ui, 'favorites_count') && !has(ui, 'favorites_loaded'));
      assert.ok(!button(ui, 'error_details') && !has(ui, 'no_favorites'));
      assert.deepEqual(offsets(), ['0']);
    });
  });
  for (const seed of ['cold', 'non-favorite']) test('no cached favorites ' + seed + ' ' + status, async check => {
    const { p, ui, load, redraw } = setup(seed === 'cold' ? [] : [h.film('other')]);
    await load(status);
    const refresh = button(ui, 'retry');
    assert.ok(button(ui, 'error_details') && !retry(ui));
    assert.ok(!has(ui, 'no_favorites') && !has(ui, 'favorite_filters') && !has(ui, 'favorites_cached_count'));
    f.provider(() => response(page([])));
    click(refresh); click(refresh); await settle(); redraw();
    check(() => {
      assert.deepEqual(offsets(), ['0', '0']);
      assert.ok(has(ui, 'no_favorites') && has(ui, 'favorites_count'));
      assert.ok(!button(ui, 'retry') && !button(ui, 'error_details'));
      assert.equal(p.message, '');
    });
  });
}
for (const code of [401, 403, 404, 408, 429, 503]) test('non-cache recovery ' + code, async check => {
  const { p, ui, load } = setup([favorite('a')], code !== 503);
  await load(code);
  check(() => {
    assert.deepEqual(ids(p), []);
    assert.ok(!retry(ui) && !has(ui, 'favorites_cached_count'));
    assert.ok(button(ui, 'retry'));
    assert.equal(p.authorizationFailed, code === 401 || code === 403);
    assert.equal(!!button(ui, 'error_details'), !p.authorizationFailed);
  });
});
for (const automatic of [false, true]) test('manual offline, automatic cache=' + automatic, async check => {
  const { ui, p, load } = setup([favorite('a')], automatic);
  A.experience.update(s => { s.offline = true; });
  await load();
  check(() => {
    assert.ok(has(ui, 'favorites_cached_count') && !retry(ui));
    assert.deepEqual(ids(p), ['a']);
    assert.deepEqual(offsets(), []);
  });
});
test('failed refresh of an accepted empty list keeps filters without claiming a fresh empty result', async check => {
  const { ui, load } = setup();
  await load(200);
  assert.ok(has(ui, 'no_favorites'));
  await load();
  check(() => {
    assert.ok(retry(ui) && has(ui, 'favorite_filters') && has(ui, 'favorites_cached_count'));
    assert.ok(!has(ui, 'no_favorites') && !button(ui, 'error_details'));
  });
});
test('matching counts and retry survive narrowing filters to zero results', async check => {
  const { p, ui, load, redraw } = setup([favorite('a')]);
  await load();
  const input = flat(ui.roots).find(n => n.type === 'TextInput');
  input.attrs.onChange[0]('Harbor'); input.attrs.onSubmit[0](); await settle(); redraw();
  assert.ok(has(ui, 'no_matches') && has(ui, 'favorites_cached_count'));
  f.provider(() => response(page([favorite('b', 'Harbor'), favorite('c', 'Forest')])));
  click(retry(ui)); await settle(); redraw();
  check(() => {
    assert.deepEqual(ids(p), ['b']);
    assert.equal(p.query, 'Harbor');
    assert.ok(!retry(ui) && !has(ui, 'favorites_cached_count') && has(ui, 'favorites_count'));
    assert.deepEqual(offsets(), ['0', '0']);
  });
});
for (const code of [401, 403]) test('authorization on retry hides previous cached content ' + code, async check => {
  const { ui, p, load, redraw } = setup([favorite('a')]);
  await load();
  const action = retry(ui);
  f.provider(() => response({}, code)); click(action); await settle(); redraw();
  assert.ok(p.authorizationFailed && !retry(ui));
  f.provider(() => response({}, 503)); click(button(ui, 'retry')); await settle(); redraw();
  click(action); await settle();
  check(() => {
    assert.ok(p.authorizationFailed && !retry(ui) && !has(ui, 'favorites_cached_count'));
    assert.ok(button(ui, 'retry') && !has(ui, 'favorite_filters'));
    assert.deepEqual(ids(p), []);
    assert.deepEqual(offsets(), ['0', '0', '0']);
  });
});
for (const reason of ['hide', 'lock', 'permit', 'generation', 'account', 'busy', 'no client', 'unlock']) {
  test('captured retry after ' + reason + ' is inert', async check => {
    const { ui, p, load } = setup([favorite('a')]);
    await load();
    const action = retry(ui);
    if (reason === 'hide') p.onPageHide();
    if (reason === 'lock') p.locked = true;
    if (reason === 'permit') AppLock.locked = true;
    if (reason === 'generation') ++p.revision;
    if (reason === 'account') h.activate('other');
    if (reason === 'busy') p.busy = true;
    if (reason === 'no client') A.client = undefined;
    if (reason === 'unlock') { p.locked = true; p.lockChanged(); p.locked = false; }
    click(action); await settle();
    check(() => assert.deepEqual(offsets(), ['0']));
  });
}
test('retry stays available after an edit on the recovered cache', async check => {
  const { ui, p, load, redraw } = setup([favorite('a'), favorite('b')]);
  await load();
  const action = retry(ui), write = h.deferred(), edit = A.edit;
  try {
    A.edit = () => write.promise;
    const editing = p.batch([p.all[0]], false);
    click(action); await settle();
    assert.deepEqual(offsets(), ['0']);
    write.resolve(false); await editing;
    assert.deepEqual(ids(p), ['b']);
    f.provider(() => response(page([favorite('fresh')])));
    click(action); await settle(); redraw();
    check(() => {
      assert.deepEqual(offsets(), ['0', '0']);
      assert.deepEqual(ids(p), ['fresh']);
      assert.ok(!retry(ui));
    });
  } finally { A.edit = edit; }
});
test('a fresh retry after a repeated failure replaces the old callback', async check => {
  const { ui, p, load, redraw } = setup([favorite('a')]);
  await load();
  const first = retry(ui);
  click(first); click(first); await settle(); redraw();
  assert.deepEqual(offsets(), ['0', '0']);
  const replacement = retry(ui);
  f.provider(() => response(page([favorite('new')])));
  click(first); await settle(); assert.deepEqual(offsets(), ['0', '0']);
  click(replacement); await settle(); redraw();
  check(() => {
    assert.deepEqual(ids(p), ['new']);
    assert.ok(!retry(ui) && !has(ui, 'favorites_cached_count'));
    assert.deepEqual(offsets(), ['0', '0', '0']);
  });
});
test('retry after partial refresh starts at zero and retains only valid selections', async check => {
  const { ui, p, redraw } = setup([favorite('last', 'Harbor'), favorite('removed')]);
  p.selection = true; p.selected = ['last', 'removed']; p.genre = 'Drama';
  const gate = h.deferred();
  f.provider((_, url) => url.searchParams.get('startIndex') === '0' ?
    response({ Items: [favorite('preview')], TotalRecordCount: 2 }) : gate.promise);
  const loading = p.refresh(); await settle(); redraw();
  assert.deepEqual(ids(p), ['preview']);
  assert.ok(has(ui, 'favorites_loaded') && !has(ui, 'favorites_cached_count') && !retry(ui));
  gate.resolve(response({}, 503)); await loading; redraw();
  assert.deepEqual(ids(p).sort(), ['last', 'removed']);
  assert.deepEqual(Array.from(p.selected), ['last', 'removed']);
  const action = retry(ui), again = h.deferred();
  f.provider((_, url) => url.searchParams.get('startIndex') === '0' ?
    response({ Items: [favorite('new')], TotalRecordCount: 2 }) : again.promise);
  click(action); click(action); await settle(); redraw();
  assert.ok(p.busy && !retry(ui));
  assert.deepEqual(ids(p), ['new']);
  again.resolve(response({ Items: [favorite('last')], TotalRecordCount: 2, StartIndex: 1 }));
  await settle(); redraw();
  check(() => {
    assert.deepEqual(offsets(), ['0', '1', '0', '1']);
    assert.deepEqual(ids(p).sort(), ['last', 'new']);
    assert.deepEqual(Array.from(p.selected), ['last']);
    assert.ok(p.selection && !p.busy && !retry(ui));
    assert.equal(p.genre, 'Drama');
    for (const r of f.requests()) {
      assert.equal(r.url.searchParams.get('filters'), 'IsFavorite');
      assert.equal(r.url.searchParams.get('limit'), '200');
    }
  });
});
test('cached preview, pending edits and a late failure after replacement stay isolated', async check => {
  const { ui, p, redraw } = setup([favorite('old')]);
  const gate = h.deferred();
  f.provider(() => gate.promise);
  const first = p.refresh(); await settle(); redraw();
  assert.deepEqual(ids(p), ['old']);
  assert.ok(has(ui, 'favorites_cached_count') && !retry(ui) && !has(ui, 'favorites_count'));
  A.experience.update(s => {
    s.pending = [{ id: 'old', field: 'favorite', value: false, revision: 5 },
      { id: 'local', field: 'favorite', value: true, item: favorite('local'), revision: 6 }];
  });
  const pending = JSON.stringify(A.experience.snapshot().pending);
  f.provider(() => response({}, 503)); await p.refresh(); redraw();
  assert.deepEqual(ids(p), ['local']);
  const action = retry(ui);
  gate.resolve(response({}, 403)); await first;
  assert.ok(!p.authorizationFailed);
  f.provider(() => response(page([favorite('old'), favorite('fresh')])));
  click(action); await settle(); redraw();
  check(() => {
    assert.deepEqual(ids(p).sort(), ['fresh', 'local']);
    assert.equal(JSON.stringify(A.experience.snapshot().pending), pending);
    assert.ok(!retry(ui) && !p.authorizationFailed);
    assert.ok(f.requests().every(r => r.url.pathname.endsWith('/Items')));
  });
});
for (const count of [1, 0, 650]) test('disconnected favorite list ' + count, async check => {
  const rows = Array.from({ length: count }, (_, i) => favorite('stored-' + i));
  const { ui, p, load } = setup([...rows, h.film('not-a-favorite')]);
  NetworkPolicy.networkAvailable = () => false;
  const original = A.refreshFavorites;
  let attempts = 0;
  A.refreshFavorites = (...args) => { attempts++; return original.apply(A, args); };
  try {
    await load();
    const cached = [attempts, p.message, p.all.length, p.preview, has(ui, 'favorites_cached_count'),
      !!retry(ui), !!button(ui, 'error_details'), has(ui, 'no_favorites')];
    NetworkPolicy.networkAvailable = () => true;
    await load(200, [favorite('live')]);
    check(() => {
      assert.deepEqual(cached, [0, '', count, false, true, false, false, count === 0]);
      assert.equal(attempts, 1);
      assert.deepEqual(offsets(), ['0']);
      assert.deepEqual(ids(p), ['live']);
      assert.equal(A.experience.snapshot().offline, false);
      assert.ok(!has(ui, 'favorites_cached_count') && !retry(ui));
    });
  } finally { A.refreshFavorites = original; }
});
test('disconnected unsynced favorites are not an accepted empty list', async check => {
  const { ui, load } = setup();
  A.snapshot.syncedAt = 0;
  NetworkPolicy.networkAvailable = () => false;
  await load();
  check(() => {
    assert.ok(button(ui, 'error_details') && !has(ui, 'no_favorites'));
    assert.deepEqual(offsets(), []);
  });
});
test('disconnected favorites retain confirmed extras and retire the previous retry', async check => {
  const { ui, p, load } = setup([favorite('a')]);
  await load(200, [favorite('extra')]);
  await load(503);
  const stale = retry(ui);
  assert.ok(stale);
  NetworkPolicy.networkAvailable = () => false;
  await load();
  NetworkPolicy.networkAvailable = () => true;
  click(stale); await settle();
  check(() => {
    assert.deepEqual(ids(p), ['extra']);
    assert.equal(p.message, '');
    assert.ok(!retry(ui) && has(ui, 'favorites_cached_count'));
    assert.deepEqual(offsets(), ['0', '0']);
  });
});
for (const code of [401, 403]) test('disconnected favorite retry keeps prior denial ' + code, async check => {
  const { ui, p, load } = setup([favorite('private')]);
  await load(code);
  NetworkPolicy.networkAvailable = () => false;
  await load();
  check(() => {
    assert.ok(p.authorizationFailed && button(ui, 'retry'));
    assert.ok(!has(ui, 'favorites_cached_count'));
    assert.deepEqual(ids(p), []);
    assert.deepEqual(offsets(), ['0']);
  });
});
test('disconnected favorites still request online data with automatic cache disabled', async check => {
  const { p, load } = setup([favorite('stored')], false);
  NetworkPolicy.networkAvailable = () => false;
  await load(200, [favorite('live')]);
  check(() => { assert.deepEqual(ids(p), ['live']); assert.deepEqual(offsets(), ['0']); });
});
if (require.main === module) f.run(tests).catch(error => { console.error(error); process.exitCode = 1; });
module.exports = tests;
