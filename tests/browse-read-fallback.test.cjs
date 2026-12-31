// Index and JellyfinClient use real request/error mapping. The transport and ArkUI host are fixtures.
const f = require('./catalog-contract-fixture.cjs').make('browse-read-fallback');
const { assert, h, A, client, response, page, movie } = f;
const { render, flat } = require('./brand-forms.test.cjs');
const { NetworkPolicy, NetworkOptions } = h.load('utils/NetworkOptions.ts');
const { AppFailure } = h.load('utils/Failures.ts');
const { AppLock } = h.load('service/AppLock.ets');

const tests = [];
function policy(enabled) {
  const options = new NetworkOptions();
  options.autoCache = enabled;
  NetworkPolicy.publish(options);
}
function test(name, run) {
  tests.push({ name, action: async check => {
    NetworkPolicy.networkAvailable = undefined;
    policy(true);
    try { await run(check); } finally {
      NetworkPolicy.networkAvailable = undefined;
      policy(true);
    }
  } });
}

const routes = {
  root: { tab: 2, mode: '' },
  library: { tab: 2, mode: 'library', parentId: 'lib' },
  search: { tab: 1, mode: 'search', searchQuery: 'Harbor', searchOnly: true },
  discovery: { tab: 0, mode: '', discover: true },
  rewatch: { tab: 0, mode: '', discover: false }
};
function setup(entry) {
  const c = client();
  const local = movie('local', { Name: 'Harbor', UserData: { Played: entry === 'rewatch' } });
  A.snapshot = h.snapshot([local], [h.library('lib')], [{ libraryId: 'lib', itemIds: ['local'] }]);
  return c;
}
const ids = items => Array.from(items, item => item.Id);
const visible = (p, entry) => ids(entry === 'root' ? p.libraries : p.items);
const offsets = () => f.requests().map(r => r.url.searchParams.get('startIndex'));

function browsePage(c, route) {
  const ui = render('Index', { ...route, ready: true, signedIn: true, appService: A, appLock: AppLock,
    networkOptionsModule: { NetworkOptions, NetworkPolicy }, discoveryVisible: true });
  const p = ui.view;
  p.sessionClient = c;
  function redraw() {
    ui.roots.length = 0;
    p.initialRender();
    return flat(ui.roots).filter(n => n.type === 'Text').map(n => n.args[0]);
  }
  return { p, redraw };
}

const offlineRoutes = { home: { tab: 1, mode: '' }, root: routes.root, library: routes.library, search: routes.search };
for (const [entry, route] of Object.entries(offlineRoutes)) {
  test(entry + ' manual offline shows one cache notice without an error', async check => {
    const c = setup(entry);
    A.experience.update(state => { state.offline = true; });
    const { p, redraw } = browsePage(c, route);
    await p.load();
    const labels = redraw();
    check(() => {
      assert.equal(f.requests().length, 0);
      assert.equal(p.usingCache, true);
      assert.equal(p.message, '');
      assert.equal(labels.filter(text => text === 'app.string.offline_cache').length, 1);
    });
  });
}

for (const [entry, route] of Object.entries(routes)) {
  test(entry + ' confirmed disconnection reads the catalog without a failed request', async check => {
    const c = setup(entry), { p, redraw } = browsePage(c, route);
    NetworkPolicy.networkAvailable = () => false;
    const before = JSON.stringify(A.snapshot);
    await p.load();
    const labels = redraw();
    check(() => {
      assert.equal(p.message, ''); assert.equal(p.usingCache, true);
      assert.equal(p.offline, false); assert.equal(A.experience.snapshot().offline, false);
      assert.deepEqual(visible(p, entry), [entry === 'root' ? 'lib' : 'local']);
      assert.equal(labels.filter(text => text === 'app.string.offline_cache').length, 1);
      assert.equal(p.busy, false); assert.equal(f.requests().length, 0);
      assert.equal(JSON.stringify(A.snapshot), before);
    });
  });
}
test('a disconnected embedded search projects pending edits then refreshes online', async check => {
  setup('search');
  const p = h.page({ ...routes.search, searchOnly: false, search: 'draft' });
  A.experience.update(s => { s.pending.push({ id: 'local', revision: 1, field: 'played', value: true }); });
  NetworkPolicy.networkAvailable = () => false;
  await p.load();
  const cached = p.items[0], message = p.message;
  NetworkPolicy.networkAvailable = () => true;
  f.provider(() => response(page([movie('fresh')])));
  await p.load();
  check(() => {
    assert.equal(message, ''); assert.equal(cached.UserData.Played, true);
    assert.equal(A.snapshot.items[0].UserData.Played, false);
    assert.equal(f.requests().length, 1); assert.equal(f.requests()[0].url.searchParams.get('searchTerm'), 'Harbor');
    assert.equal(p.usingCache, false); assert.deepEqual(ids(p.items), ['fresh']);
  });
});
test('confirmed disconnection distinguishes an empty search from missing catalog data', async check => {
  setup('search');
  NetworkPolicy.networkAvailable = () => false;
  const p = h.page({ ...routes.search, searchQuery: 'not found' });
  await p.load();
  const empty = [p.message, p.usingCache, p.total];
  A.snapshot.syncedAt = 0;
  await p.load();
  check(() => {
    assert.deepEqual(empty, ['', true, 0]); assert.ok(p.message);
    assert.equal(p.usingCache, false); assert.equal(f.requests().length, 0);
  });
});
test('disabled automatic cache still attempts the online search', async check => {
  setup('search'); policy(false);
  NetworkPolicy.networkAvailable = () => false;
  f.provider(() => response({}, 503));
  const p = h.page(routes.search);
  await p.load();
  check(() => {
    assert.equal(f.requests().length, 1); assert.ok(p.message.includes('503'));
    assert.equal(p.usingCache, false); assert.deepEqual(ids(p.items), []);
  });
});
for (const entry of ['library', 'search']) {
  test(entry + ' confirmed disconnection during append keeps the online page for retry', async check => {
    setup(entry);
    const items = Array.from({ length: 60 }, (_, i) => movie('existing-' + i));
    const p = h.page({ ...routes[entry], items: items.slice(), total: 61 });
    NetworkPolicy.networkAvailable = () => false;
    await p.load(true);
    const first = [p.usingCache, p.browseAppendFailed, p.total, ids(p.items)];
    NetworkPolicy.networkAvailable = () => true;
    f.provider(() => response(page([movie('last')], 61)));
    await p.load(true);
    check(() => {
      assert.deepEqual(first, [false, true, 61, ids(items)]);
      assert.deepEqual(offsets(), ['60']); assert.deepEqual(ids(p.items), [...ids(items), 'last']);
    });
  });
}

test('online search clears the fallback notice and error but keeps the storage warning', async check => {
  const { p, redraw } = browsePage(setup('search'), routes.search);
  p.cacheMessage = 'Storage warning';
  f.provider(() => response({}, 503));
  await p.load();
  const error = p.message;
  const cached = redraw();
  f.provider(() => response(page([movie('fresh')])));
  await p.load();
  const online = redraw();
  check(() => {
    assert.deepEqual(offsets(), ['0', '0']);
    assert.ok(error.includes('503') && cached.includes(error));
    assert.ok(cached.includes('app.string.offline_cache'));
    assert.ok(cached.includes('Storage warning') && online.includes('Storage warning'));
    assert.equal(online.includes(error), false);
    assert.equal(online.includes('app.string.offline_cache'), false);
    assert.deepEqual(ids(p.items), ['fresh']);
  });
});

for (const [entry, route] of Object.entries(routes)) {
  for (const fault of [408, 429, 503, 'timeout', 'disabled', 'unsynced']) {
    test(entry + ' first read ' + fault, async check => {
      const c = setup(entry);
      if (fault === 'disabled') { policy(false); }
      if (fault === 'unsynced') { A.snapshot.syncedAt = 0; }
      if (fault === 'timeout') {
        const method = { root: 'rootLibraries', library: 'items', search: 'items', discovery: 'discoveryCandidates', rewatch: 'recommend' }[entry];
        c[method] = async () => { throw new AppFailure('network_timeout', 'network'); };
      }
      const before = JSON.stringify(A.snapshot);
      f.provider(() => response({}, typeof fault === 'number' ? fault : 503));
      const p = h.page({ ...route, items: [movie('old')], libraries: [h.library('old')], usingCache: true });
      await p.load();
      const cached = fault === 503 || fault === 'timeout';
      check(() => {
        assert.equal(p.busy, false);
        assert.ok(p.message);
        if (typeof fault === 'number') { assert.ok(p.message.includes(String(fault))); }
        assert.equal(p.usingCache, cached);
        assert.deepEqual(visible(p, entry), cached ? [entry === 'root' ? 'lib' : 'local'] : []);
        assert.equal(p.total, cached && entry !== 'root' ? 1 : 0);
        assert.equal(JSON.stringify(A.snapshot), before);
        assert.equal(f.requests().length, fault === 'timeout' ? 0 : entry === 'rewatch' ? 2 : 1);
      });
    });
  }
  test(entry + ' shows a failed read separately from a valid empty cache', async check => {
    const c = setup(entry);
    const { p, redraw } = browsePage(c, route);
    policy(false);
    f.provider(() => response({}, 408));
    await p.load();
    const error = p.message, failed = redraw();
    policy(true);
    A.snapshot = h.snapshot([], [h.library('lib')], [{ libraryId: 'lib', itemIds: [] }]);
    if (entry === 'root') { A.snapshot = h.snapshot([]); }
    f.provider(() => response({}, 503));
    await p.load();
    const empty = redraw();
    check(() => {
      assert.ok(error.includes('408') && failed.includes(error));
      assert.equal(f.requests().length, entry === 'rewatch' ? 4 : 2);
      assert.ok(p.message.includes('503'));
      assert.equal(failed.includes('app.string.no_items'), false);
      assert.equal(p.usingCache, true);
      assert.equal(failed.includes('app.string.offline_cache'), false);
      assert.ok(empty.includes(p.message));
      assert.equal(empty.filter(text => text === 'app.string.offline_cache').length, 1);
      assert.ok(empty.includes('app.string.no_items'));
    });
  });
}

for (const entry of ['library', 'search']) {
  for (const status of [408, 503]) {
    test(entry + ' append retains the offset on ' + status, async check => {
      setup(entry);
      const existing = Array.from({ length: 60 }, (_, i) => movie('existing-' + i));
      const p = h.page({ ...routes[entry], items: existing.slice(), total: 61 });
      let request = 0;
      f.provider(() => ++request === 1 ? response({}, status) : response(page([movie('last')], 61)));
      await p.load(true);
      const failed = { items: ids(p.items), total: p.total, cached: p.usingCache, message: p.message };
      await p.load(true);
      check(() => {
        assert.ok(failed.message);
        assert.equal(failed.cached, false);
        assert.equal(failed.total, 61);
        assert.deepEqual(failed.items, ids(existing));
        assert.deepEqual(offsets(), ['60', '60']);
        assert.deepEqual(ids(p.items), [...ids(existing), 'last']);
        assert.equal(p.message, '');
      });
    });
    test(entry + ' late ' + status + ' cannot replace a successful refresh', async check => {
      setup(entry);
      const p = h.page(routes[entry]), waiting = h.deferred();
      let request = 0;
      f.provider(() => ++request === 1 ? waiting.promise : response(page([movie('fresh')])));
      const previous = p.load();
      await f.settle();
      await p.load();
      waiting.resolve(response({}, status));
      await previous;
      check(() => {
        assert.deepEqual(offsets(), ['0', '0']);
        assert.deepEqual(ids(p.items), ['fresh']);
        assert.equal(p.usingCache, false);
        assert.equal(p.message, '');
      });
    });
  }
  for (const [status, enable] of [[503, false], [503, true], [408, true]]) {
    test(entry + ' automatic cache changed to ' + enable + ' before ' + status, async check => {
      setup(entry);
      policy(!enable);
      const waiting = h.deferred(), p = h.page(routes[entry]);
      f.provider(() => waiting.promise);
      const pending = p.load();
      await f.settle();
      policy(enable);
      waiting.resolve(response({}, status));
      await pending;
      check(() => {
        assert.deepEqual(offsets(), ['0']);
        assert.equal(p.usingCache, enable && status === 503);
        assert.deepEqual(ids(p.items), enable && status === 503 ? ['local'] : []);
      });
    });
  }
}
test('optional recommendation HTTP 408 still permits fresh watched results', async check => {
  setup('rewatch');
  const watched = movie('watched', { UserData: { Played: true } });
  f.provider(url => {
    if (url.pathname.endsWith('/Recommendations')) { return response({}, 408); }
    if (!url.searchParams.has('parentId')) { return response(page([{ ...h.library('lib'), CollectionType: 'movies' }])); }
    return response(page([watched], 2));
  });
  const p = h.page(routes.rewatch);
  await p.load();
  check(() => {
    assert.deepEqual(f.requests().map(r => r.url.pathname.split('/').pop()), ['Recommendations', 'Items', 'Items']);
    assert.deepEqual(ids(p.items), ['watched']);
    assert.equal(p.usingCache, false);
    assert.equal(p.message, '');
  });
});

if (require.main === module) f.run(tests).catch(error => { console.error(error); process.exitCode = 1; });
module.exports = tests;
