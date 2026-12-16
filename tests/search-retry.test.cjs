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
function setup({ standalone = true, scale = 1, autoCache = true } = {}) {
  const c = client(), options = new network.NetworkOptions();
  options.autoCache = autoCache;
  network.NetworkPolicy.publish(options);
  A.snapshot = h.snapshot([{ ...media('saved'), Name: 'Northern Lights' }]);
  A.experience.update(s => { s.searches = ['Older']; });
  const ui = render('Index', {
    appService: A, appLock: AppLock, networkOptionsModule: network, ready: true, signedIn: true,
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
      assert.equal(!!button(ui, 'retry'), state === 'forbidden');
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
