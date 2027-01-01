// SDK controls and the product client, with isolated account storage and a simulated HTTP transport.
const f = require('./home-contract-fixture.cjs');
const { assert, h, A, client, media, page, response, settle } = f;
const { render, flat, button } = require('./brand-forms.test.cjs');
const { AppLock } = h.load('service/AppLock.ets');
const network = h.load('utils/NetworkOptions.ts');
const tests = [];
function test(name, run) {
  tests.push({ name, action: async check => {
    try { await run(check); } finally {
      AppLock.locked = false;
      network.NetworkPolicy.publish(new network.NetworkOptions());
    }
  } });
}
function setup({ standalone = true, scale = 1, autoCache = true, cold = false, strings } = {}) {
  const c = client('10.10.0', cold), options = new network.NetworkOptions();
  options.autoCache = autoCache;
  network.NetworkPolicy.publish(options);
  A.snapshot = h.snapshot([{ ...media('saved'), Name: 'Northern Lights' }]);
  A.experience.update(s => { s.searches = ['Older']; });
  const ui = render('Index', {
    appService: A, appLock: AppLock, strings, networkOptionsModule: network, ready: true, signedIn: true,
    discoveryVisible: true, tab: 1, searchOnly: standalone, searchExpanded: true,
    mode: 'search', search: 'Northern', searchQuery: 'Northern', searchType: 'Movie',
    viewportWidth: scale === 1 ? 320 : 760, viewportHeight: scale === 1 ? 700 : 320
  }, scale);
  const p = ui.view;
  p.sessionClient = c;
  const redraw = () => { ui.roots.length = 0; ui.events.length = 0; p.initialRender(); };
  const input = () => flat(ui.roots).find(n => n.type === 'TextInput' && n.attrs.onChange);
  return { ui, p, redraw, input };
}
const click = node => { assert.ok(node, 'expected a visible action'); node.attrs.onClick[0](); };
const queries = () => f.requests().map(r => r.url.searchParams.get('searchTerm'));
const ids = p => Array.from(p.items, x => x.Id);
const fails = () => response({}, 429);
const success = () => response(page([media('fresh')]));

for (const fault of [408, 429, 'disabled', 'unsynced', 'invalid']) {
  test('retry preserves submitted term, type, draft and pending edits after ' + fault, async check => {
    const { p, ui, redraw, input } = setup({ scale: fault === 429 ? 2 : 1, autoCache: fault !== 'disabled' });
    if (fault === 'unsynced') A.snapshot.syncedAt = 0;
    A.experience.update(s => { s.offline = true; });
    await A.edit(media('pending'), true, true);
    A.experience.update(s => { s.offline = false; });
    f.provider(() => fault === 'invalid' ? response({ Items: [], TotalRecordCount: 3 }) :
      response({}, typeof fault === 'number' ? fault : 503));
    input().attrs.onChange[0]('  Northern  ');
    click(button(ui, 'search_action')); await settle(); redraw();
    const draft = fault === 408 ? '' : 'Changed';
    input().attrs.onFocus[0]();
    input().attrs.onChange[0](draft); redraw();
    const store = JSON.stringify(A.experience.snapshot());
    const retry = button(ui, 'retry'), nodes = flat(ui.roots);
    const error = p.message;
    const deferred = h.deferred();
    f.provider(() => deferred.promise);
    click(retry); click(retry); await settle(); redraw();
    const loading = p.busy && !button(ui, 'retry');
    deferred.resolve(success()); await settle(); redraw();
    check(() => {
      assert.ok(error && loading);
      assert.equal(nodes.filter(n => n.type === 'Grid').length, 1);
      assert.ok(nodes.some(n => n.type === 'Text' && n.args[0] === 'app.string.search_results_for'));
      assert.ok(!nodes.some(n => n.type === 'Text' && n.args[0] === 'app.string.no_items'));
      assert.deepEqual(queries(), ['Northern', 'Northern']);
      const [first, second] = f.requests().map(r => r.url.searchParams);
      assert.deepEqual([...second], [...first]);
      assert.deepEqual(second.getAll('includeItemTypes'), ['Movie']);
      assert.equal(second.get('startIndex'), '0');
      assert.equal(second.get('limit'), '60');
      assert.equal(p.search, draft);
      assert.equal(p.searchFocused, false);
      assert.equal(p.message, '');
      assert.equal(p.busy, false);
      assert.equal(button(ui, 'retry'), undefined);
      assert.deepEqual(ids(p), ['fresh']);
      assert.equal(JSON.stringify(A.experience.snapshot()), store);
      assert.ok(A.experience.snapshot().pending.length);
    });
    p.onPageHide();
  });
}

for (const standalone of [true, false]) {
  test('retry describes only the submitted search after a draft edit, standalone=' + standalone, async check => {
    const strings = {
      text: (key, value) => key === 'search_results_for' ? 'Search: ' + value : key,
      errorText: e => e.message
    };
    const { ui, p, redraw, input } = setup({ standalone, strings });
    f.provider(fails); await p.load(); redraw();
    input().attrs.onChange[0]('South'); redraw();
    const first = button(ui, 'retry');
    const details = button(ui, 'error_details');
    click(first); await settle(); redraw();
    const again = button(ui, 'retry');
    click(button(ui, 'search_action')); await settle(); redraw();
    const replaced = button(ui, 'retry');
    click(first); click(again); await settle();
    check(() => {
      assert.deepEqual(queries(), ['Northern', 'Northern', 'South']);
      assert.equal(first.attrs.accessibilityText[0], 'app.string.retry');
      assert.equal(first.attrs.accessibilityDescription?.[0], 'Search: Northern');
      assert.equal(again.attrs.accessibilityDescription?.[0], 'Search: Northern');
      assert.equal(replaced.attrs.accessibilityDescription?.[0], 'Search: South');
      assert.ok(!details.attrs.accessibilityDescription?.[0]);
      assert.ok(!button(ui, 'search_action').attrs.accessibilityDescription?.[0]);
    });
    p.onPageHide();
  });
}

test('repeated failure renews the button and explicit submit still searches the draft', async check => {
  const { ui, p, redraw, input } = setup();
  f.provider(fails); await p.load(); redraw();
  const first = button(ui, 'retry');
  input().attrs.onChange[0]('South');
  click(first); await settle(); redraw();
  const second = button(ui, 'retry');
  click(first); await settle();
  f.provider(success); click(second); await settle(); redraw();
  click(button(ui, 'search_action')); await settle(); redraw();
  click(second); await settle();
  check(() => {
    assert.deepEqual(queries(), ['Northern', 'Northern', 'Northern', 'South']);
    assert.deepEqual(Array.from(A.experience.snapshot().searches), ['South', 'Older']);
    assert.equal(p.searchQuery, 'South');
    assert.equal(button(ui, 'retry'), undefined);
  });
  p.onPageHide();
});

const changes = {
  hidden: p => p.onPageHide(),
  locked: p => { p.locked = true; },
  permit: () => { AppLock.locked = true; },
  account: () => h.activate('other'),
  query: p => { p.searchQuery = 'South'; },
  type: p => { p.searchType = 'Series'; },
  embedded: p => { p.searchOnly = false; },
  generation: p => { ++p.generation; }
};
for (const [name, change] of Object.entries(changes)) {
  test('expired retry is inert after ' + name, async check => {
    const { ui, p, redraw } = setup();
    f.provider(fails); await p.load(); redraw();
    const retry = button(ui, 'retry');
    change(p); click(retry); await settle();
    check(() => assert.deepEqual(queries(), ['Northern']));
    p.onPageHide();
  });
}

test('unlock creates an actionable control without reviving the pre-lock callback', async check => {
  const { ui, p, redraw } = setup();
  f.provider(fails); await p.load(); redraw();
  const old = button(ui, 'retry');
  p.locked = true; p.catalogUpdated();
  p.locked = false; p.catalogUpdated(); redraw();
  f.provider(success); click(old); await settle();
  const count = f.requests().length;
  click(button(ui, 'retry')); await settle();
  check(() => { assert.equal(count, 1); assert.deepEqual(ids(p), ['fresh']); });
  p.onPageHide();
});

for (const tab of [1, 2]) {
  test('embedded search refresh and retry share one submitted query on tab ' + tab, async check => {
    const { ui, p, redraw, input } = setup({ standalone: false, scale: tab === 2 ? 2 : 1 });
    p.tab = tab;
    f.provider(fails); await p.load(); redraw();
    const retry = button(ui, 'retry'), refresh = button(ui, 'refresh');
    assert.ok(retry && refresh, 'embedded search must offer both retry and refresh');
    const draft = tab === 1 ? 'Another' : '';
    input().attrs.onChange[0](draft);
    const history = JSON.stringify(A.experience.snapshot());
    const pending = h.deferred();
    f.provider(() => pending.promise);
    click(retry); click(refresh); click(retry); await settle();
    const count = f.requests().length;
    pending.resolve(fails()); await settle(); redraw();
    const next = button(ui, 'refresh');
    click(refresh); click(retry); await settle();
    const countAfterStale = f.requests().length;
    f.provider(success);
    click(next); click(next); await settle(); redraw();
    check(() => {
      assert.equal(count, 2); assert.equal(countAfterStale, 2);
      assert.deepEqual(queries(), ['Northern', 'Northern', 'Northern']);
      for (const { url } of f.requests()) {
        assert.equal(url.searchParams.get('startIndex'), '0');
        assert.deepEqual(url.searchParams.getAll('includeItemTypes'), ['Movie']);
      }
      assert.equal(p.search, draft); assert.equal(p.tab, tab);
      assert.equal(JSON.stringify(A.experience.snapshot()), history);
      assert.deepEqual(ids(p), ['fresh']);
      assert.equal(button(ui, 'retry'), undefined);
      assert.ok(button(ui, 'refresh'));
    });
    p.onPageHide();
  });
}

test('embedded actions expire on lock, route change and exit', async check => {
  const { p, ui, redraw } = setup({ standalone: false });
  f.provider(fails); await p.load(); redraw();
  const old = [button(ui, 'retry'), button(ui, 'refresh')];
  p.locked = true; p.catalogUpdated();
  p.locked = false; p.catalogUpdated(); redraw();
  old.forEach(click); await settle();
  const current = [button(ui, 'retry'), button(ui, 'refresh')];
  p.searchOnly = true;
  current.forEach(click); await settle();
  p.searchOnly = false;
  p.onPageHide();
  current.forEach(click); await settle();
  check(() => assert.deepEqual(queries(), ['Northern']));
});

for (const state of ['empty', 'cached', 'empty-cache', 'offline', 'embedded', 'forbidden']) {
  test('preserves the existing recovery path for ' + state, async check => {
    const { ui, p, redraw } = setup({ standalone: state !== 'embedded' });
    if (state === 'offline') A.experience.update(s => { s.offline = true; });
    if (state === 'empty-cache') A.snapshot = h.snapshot([]);
    f.provider(() => state === 'empty' ? response(page([])) :
      response({}, state === 'forbidden' ? 403 : state === 'embedded' ? 429 : 503));
    await p.load(); redraw();
    check(() => {
      assert.equal(f.requests().length, state === 'offline' ? 0 : 1);
      assert.equal(!!button(ui, 'retry'), state === 'forbidden' || state === 'embedded');
      assert.equal(!!button(ui, 'refresh'), state === 'embedded');
      assert.equal(p.browseError, state === 'forbidden' ? 'permission_denied' : '');
      assert.equal(p.usingCache, ['cached', 'empty-cache', 'offline'].includes(state));
      assert.deepEqual(ids(p), ['cached', 'offline'].includes(state) ? ['saved'] : []);
    });
    p.onPageHide();
  });
}

test('append failure keeps the next offset and only offers load more', async check => {
  const { ui, p, redraw } = setup();
  p.items = Array.from({ length: 60 }, (_, i) => media('item-' + i));
  p.total = 61;
  f.provider(fails); await p.load(true); redraw();
  const failed = { count: p.items.length, message: p.message, retry: button(ui, 'retry') };
  f.provider(() => response({ Items: [media('last')], TotalRecordCount: 61 }));
  click(button(ui, 'load_more')); await settle();
  check(() => {
    assert.ok(failed.message && !failed.retry);
    assert.equal(failed.count, 60);
    assert.deepEqual(f.requests().map(r => r.url.searchParams.get('startIndex')), ['60', '60']);
    assert.equal(p.items.length, 61);
    assert.equal(p.items[60].Id, 'last');
  });
  p.onPageHide();
});

// Observe the native request lifecycle independently of whether the simulated server replies.
function trackConnections() {
  const http = h.platform.get('@ohos.net.http'), create = http.createHttp, closed = [];
  http.createHttp = () => {
    const connection = create(), index = closed.push(0) - 1;
    return { ...connection, destroy() { closed[index]++; connection.destroy(); } };
  };
  return { closed, restore: () => { http.createHttp = create; } };
}

async function openPendingSearch(tab) {
  const form = setup({ standalone: false });
  const { p, ui, redraw } = form;
  Object.assign(p, { tab, mode: '', searchExpanded: false, search: '', searchQuery: '', searchType: '', discover: true });
  const old = h.deferred(), next = h.deferred();
  f.provider((_, url) => url.searchParams.has('searchTerm') ? next.promise : old.promise);
  const loading = p.load();
  await settle(); redraw();
  click(button(ui, 'search_hint')); redraw();
  return { ...form, old, next, loading };
}

for (const [tab, source] of [[1, 'home'], [2, 'directory'], [0, 'discovery']]) {
  test('embedded search can replace pending ' + source, async check => {
    const connections = trackConnections();
    const { p, ui, redraw, input, old, next, loading } = await openPendingSearch(tab);
    try {
      const count = tab === 1 ? 3 : 1;
      const empty = button(ui, 'search_action').attrs.enabled[0];
      input().attrs.onChange[0](' South '); redraw();
      const field = flat(ui.roots).find(n => n.type === 'Select');
      const enabled = [button(ui, 'search_action').attrs.enabled[0], field.attrs.enabled[0]];
      field.attrs.onSelect[0](1); redraw();
      const before = [...connections.closed];
      if (tab === 1) input().attrs.onSubmit[0]();
      else click(button(ui, 'search_action'));
      input().attrs.onSubmit[0]();
      await settle();
      const closed = [...connections.closed];
      old.resolve(response({}, 401)); await loading; await settle();
      const waiting = p.busy && !p.message && !p.browseError && !p.homeError;
      next.resolve(success()); await settle();
      check(() => {
        assert.equal(empty, false);
        assert.deepEqual(enabled, [true, true]);
        assert.deepEqual(before, Array(count).fill(0));
        assert.deepEqual(closed, [...Array(count).fill(1), 0]);
        assert.equal(waiting, true);
        assert.deepEqual(queries(), [...Array(count).fill(null), 'South']);
        const request = f.requests().at(-1).url.searchParams;
        assert.deepEqual(request.getAll('includeItemTypes'), ['Movie']);
        assert.equal(request.get('startIndex'), '0');
        assert.deepEqual(ids(p), ['fresh']); assert.equal(p.busy, false);
        assert.deepEqual(Array.from(A.experience.snapshot().searches), ['South', 'Older']);
      });
    } finally {
      old.resolve(fails()); next.resolve(fails()); connections.restore(); p.onPageHide();
    }
  });
}

test('embedded search leaves directory navigation intact when a draft is dismissed', async check => {
  const { p, ui, input, redraw, old, loading } = await openPendingSearch(2);
  input().attrs.onChange[0]('Unsent'); redraw();
  flat(ui.roots).find(n => n.type === 'Select').attrs.onSelect[0](1);
  const context = p.getUIContext(), layouts = new Set();
  p.getUIContext = () => ({ ...context, getUIObserver: () => ({
    on(name, fn) { assert.equal(name, 'didLayout'); layouts.add(fn); },
    off(name, fn) { assert.equal(name, 'didLayout'); assert.ok(layouts.delete(fn)); }
  }) });
  click(button(ui, 'search_hint'));
  old.resolve(response(page([f.view('cinema', 'movies')]))); await loading;
  for (const fn of [...layouts]) fn();
  check(() => {
    assert.equal(p.searchExpanded, false); assert.equal(p.busy, false);
    assert.deepEqual(Array.from(p.libraries, x => x.Id), ['cinema']);
    assert.deepEqual(queries(), [null]);
    assert.deepEqual(Array.from(A.experience.snapshot().searches), ['Older']);
  });
  p.onPageHide();
});

test('embedded search can reuse history during a directory read without clearing it', async check => {
  const { p, ui, next, old, loading } = await openPendingSearch(2);
  const clear = button(ui, 'search_clear_history').attrs.enabled[0];
  click(flat(ui.roots).find(n => n.type === 'Button' && n.attrs.accessibilityText?.[0] === 'Older')); await settle();
  next.resolve(success()); await settle();
  old.resolve(response(page([f.view('stale', 'movies')]))); await loading;
  check(() => {
    assert.equal(clear, false); assert.deepEqual(queries(), [null, 'Older']);
    assert.deepEqual(ids(p), ['fresh']); assert.equal(p.libraries.length, 0);
  });
  p.onPageHide();
});

for (const tab of [1, 2]) test('embedded search rejects a changed session during a pending read on tab ' + tab, async check => {
  const { p, ui, input, redraw, old, next, loading } = await openPendingSearch(tab);
  input().attrs.onChange[0]('Unsent'); redraw();
  const submit = input().attrs.onSubmit[0];
  A.client.session.token = 'renewed';
  submit(); click(button(ui, 'search_action')); await settle();
  old.resolve(response(page([]))); next.resolve(success()); await loading;
  check(() => {
    assert.equal(p.searchQuery, ''); assert.equal(p.mode, '');
    assert.ok(queries().every(q => q === null));
    assert.deepEqual(Array.from(A.experience.snapshot().searches), ['Older']);
  });
  p.onPageHide();
});

for (const stage of ['first', 'retry', 'append', 'embedded', 'embedded-retry']) {
  test('a new explicit query replaces an unfinished ' + stage + ' search only', async check => {
    const { ui, p, redraw, input } = setup({ standalone: !stage.startsWith('embedded') });
    const retrying = stage === 'retry' || stage === 'embedded-retry';
    const old = h.deferred(), next = h.deferred(), sibling = h.deferred();
    if (retrying) {
      f.provider(fails); await p.load(); redraw();
    }
    if (stage === 'append') {
      p.items = Array.from({ length: 60 }, (_, i) => media('item-' + i)); p.total = 61;
    }
    const connections = trackConnections();
    try {
      f.provider((_, url) => {
        const term = url.searchParams.get('searchTerm');
        return (term === 'Northern' ? old : term === 'South' ? next : sibling).promise;
      });
      if (retrying) click(button(ui, 'retry'));
      else p.load(stage === 'append');
      await settle();
      const other = A.client.items(); await settle();
      input().attrs.onChange[0](' Northern '); redraw();
      const same = button(ui, 'search_action').attrs.enabled[0];
      input().attrs.onSubmit[0](); await settle();
      input().attrs.onChange[0](' South '); redraw();
      const before = [...connections.closed], canReplace = button(ui, 'search_action').attrs.enabled[0];
      if (stage === 'first' || stage === 'append') input().attrs.onSubmit[0]();
      else click(button(ui, 'search_action'));
      input().attrs.onSubmit[0]();
      await settle(); redraw();
      const during = { closed: [...connections.closed], busy: p.busy, term: p.searchQuery, rows: ids(p) };
      input().attrs.onChange[0]('New draft');
      next.resolve(success()); await settle();
      const early = ids(p);
      old.resolve(retrying ? response({}, 401) : response(page([media('late')])));
      sibling.resolve(response(page([media('other')]))); await settle(); redraw();
      const unrelated = await other;
      check(() => {
        assert.deepEqual(queries().slice(retrying ? 1 : 0), ['Northern', null, 'South'],
          'a different draft was lost while searching');
        assert.equal(same, false); assert.equal(canReplace, true);
        assert.deepEqual(before, [0, 0]);
        assert.deepEqual(during, { closed: [1, 0, 0], busy: true, term: 'South', rows: [] });
        assert.deepEqual(connections.closed, [1, 1, 1]);
        const params = f.requests().at(-1).url.searchParams;
        assert.equal(params.get('startIndex'), '0');
        assert.deepEqual(params.getAll('includeItemTypes'), ['Movie']);
        assert.deepEqual(early, ['fresh']); assert.deepEqual(ids(p), early);
        assert.equal(unrelated.Items[0].Id, 'other');
        assert.deepEqual(Array.from(A.experience.snapshot().searches), ['South', 'Older']);
        assert.equal(p.search, 'New draft'); assert.equal(p.searchQuery, 'South');
        assert.equal(p.message, ''); assert.equal(p.browseError, ''); assert.equal(p.busy, false);
        assert.equal(button(ui, 'retry'), undefined);
      });
    } finally {
      old.resolve(fails()); next.resolve(fails()); sibling.resolve(fails());
      connections.restore(); p.onPageHide();
    }
  });
}

test('replacement while negotiating a restored account keeps one version probe and only the latest query', async check => {
  const { p, input } = setup({ cold: true }), probe = h.deferred();
  f.provider(phase => phase === 'version' ? probe.promise : success());
  const first = p.load(); await settle();
  for (const term of ['South', 'East']) {
    input().attrs.onChange[0](term); input().attrs.onSubmit[0](); await settle();
  }
  const before = queries();
  probe.resolve(response({ Id: 'server', ProductName: 'Jellyfin Server', Version: '10.10.0' })); await first; await settle();
  check(() => {
    assert.deepEqual(before, [null]); assert.deepEqual(queries(), [null, 'East']);
    assert.deepEqual(ids(p), ['fresh']); assert.equal(p.busy, false);
    assert.deepEqual(Array.from(A.experience.snapshot().searches), ['East', 'South', 'Older']);
  });
  p.onPageHide();
});

for (const action of ['hide', 'account', 'client close']) {
  test('unfinished search is released on ' + action, async check => {
    const { p } = setup(), slow = h.deferred();
    const connections = trackConnections();
    try {
      f.provider(() => slow.promise);
      const pending = p.load(); await settle();
      if (action === 'hide') p.onPageHide();
      else if (action === 'account') { h.activate('b'); p.resetAccountState(); }
      else A.client.closeRequests(Error('closed'));
      await settle();
      const released = [...connections.closed];
      slow.resolve(success()); await pending;
      check(() => {
        assert.deepEqual(released, [1]); assert.deepEqual(connections.closed, [1]);
        assert.deepEqual(ids(p), []); assert.equal(p.busy, false);
        if (action !== 'client close') assert.equal(p.message, '');
      });
    } finally { slow.resolve(fails()); connections.restore(); p.onPageHide(); }
  });
}

test('a late failure cannot offer retry over newer results', async check => {
  const { ui, p, redraw } = setup(), delayed = h.deferred();
  f.provider(() => delayed.promise);
  const old = p.load(); await settle();
  f.provider(success); p.searchQuery = 'South'; await p.load();
  delayed.resolve(fails()); await old; redraw();
  check(() => {
    assert.deepEqual(queries(), ['Northern', 'South']);
    assert.deepEqual(ids(p), ['fresh']);
    assert.equal(p.message, '');
    assert.equal(button(ui, 'retry'), undefined);
  });
  p.onPageHide();
});

if (require.main === module) f.run(tests).catch(error => { console.error(error); process.exitCode = 1; });
module.exports = tests;
