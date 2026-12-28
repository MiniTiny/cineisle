// Compile the real ArkUI screens. Only the server and system share service are fixtures.
const f = require('./home-contract-fixture.cjs');
const { assert, h, A, client, page, response, strings, settle } = f;
const { render, flat, button } = require('./brand-forms.test.cjs');
const { AppLock } = h.load('service/AppLock.ets');
const detailData = h.load('service/DetailData.ets');
const network = h.load('utils/NetworkOptions.ts');
const cases = {
  home: ['Index', { tab: 1 }],
  libraries: ['Index', { tab: 2 }],
  library: ['Index', { tab: 2, mode: 'library', parentId: 'private-library' }],
  favorites: ['Favorites', {}],
  collection: ['Collection', { alive: true, item: { Id: 'private-set', Type: 'BoxSet', Name: 'Secret set' } }],
  actor: ['Actor', { person: { Id: 'private-actor', Name: 'Secret actor' } }],
  movie: ['Detail', { item: { Id: 'private-movie', Name: 'Secret film', Type: 'Movie' } }],
  series: ['Detail', { item: { Id: 'private-show', Name: 'Secret series', Type: 'Series' } }],
  season: ['Detail', { item: { Id: 'private-season', Name: 'Secret season', SeriesId: 'private-show', Type: 'Season' } }]
};
function setup(kind, compact = false, autoCache = false) {
  const c = client(), options = new network.NetworkOptions();
  options.autoCache = autoCache; network.NetworkPolicy.publish(options);
  const [name, params] = cases[kind];
  const ui = render(name, { ...structuredClone(params), appService: A, appLock: AppLock, detailData,
    owner: c, visible: true, ready: true, signedIn: true, networkOptionsModule: network,
    viewportWidth: compact ? 760 : 360, viewportHeight: compact ? 320 : 800 }, compact ? 2 : 1);
  const p = ui.view;
  const redraw = () => { ui.roots.length = 0; p.initialRender(); };
  const load = async (status = 429) => {
    f.provider(phase => kind === 'home' && phase !== 'resume' ? response(page([])) :
      response({ Message: 'Private response' }, status));
    if (name === 'Index' || name === 'Collection') await p.load();
    else await p.refresh();
    await settle(); redraw();
  };
  return { p, ui, c, redraw, load };
}
const { AppFailure, ReadFailure } = h.load('utils/Failures.ts');
const { ReadErrorReport } = h.load('utils/ReadErrorReport.ets');
const labels = new Map(require('../entry/src/main/resources/en_US/element/string.json').string.map(r => [r.name, r.value]));
const capability = 'SystemCapability.Collaboration.SystemShare';
const system = h.platform.get('@kit.ShareKit').systemShare;
const names = { home: 'Continue watching', libraries: 'Library', library: 'My library', favorites: 'Favorites',
  collection: 'Collection', actor: 'Actors', movie: 'Movie', series: 'Series', season: 'Season' };
const tests = [];
function test(name, action) {
  tests.push({ name, action: async check => {
    const sends = [];
    strings.initializeStrings({ getStringByNameSync(id, ...values) {
      return (labels.get(id) || id).replace(/%[ds]/g, () => String(values.shift()));
    } });
    h.capabilities.add(capability);
    system.SharedData = class { constructor(data) { this.data = data; } };
    system.ShareController = class {
      constructor(payload) { this.data = payload.data; }
      async show(context) { assert.ok(context); sends.push(this.data); }
    };
    try { await action(check, sends); } finally {
      h.capabilities.delete(capability);
      delete system.SharedData; delete system.ShareController;
      AppLock.locked = false;
      network.NetworkPolicy.publish(new network.NetworkOptions());
      strings.initializeStrings(h.context.resourceManager);
    }
  } });
}
const click = control => { assert.ok(control); control.attrs.onClick[0](); };
const buttons = (ui, key) => flat(ui.roots).filter(n => n.type === 'Button' &&
  n.attrs.accessibilityText?.[0] === 'app.string.' + key);
function open(ui, index = 0) {
  const count = ui.events.length;
  click(buttons(ui, 'error_details')[index]);
  const event = ui.events.slice(count).find(e => ['dialog', 'customDialog'].includes(e[0]));
  assert.ok(event, 'a visible error preview');
  const compact = event[0] === 'customDialog';
  const data = compact ? event[1].data : event[1];
  return { compact, message: data.message, choose: i => compact ? data.choose(i) : data.buttons[i].action() };
}
const expected = (name, status = 429) => 'CineIsle · Error report\n' + name + '\nServer request failed (HTTP ' + status + ')';
const calls = () => f.requests().map(r => r.url.pathname + r.url.search);
for (const [kind, name] of Object.entries(names)) {
  for (const compact of [false, true]) test(kind + ' localized preview and explicit share, compact=' + compact, async (check, sends) => {
    const { ui, load } = setup(kind, compact);
    await load();
    const before = calls(), state = JSON.stringify(A.experience.snapshot());
    const dismissed = open(ui);
    await dismissed.choose(0); await dismissed.choose(1); await settle();
    assert.equal(sends.length, 0);
    const dialog = open(ui);
    await dialog.choose(1); await dialog.choose(1); await settle();
    check(() => {
      assert.equal(dialog.compact, compact);
      const screen = flat(ui.roots);
      const text = screen.filter(n => n.type === 'Text').map(n => n.args[0]);
      if (kind === 'home') {
        assert.ok(!text.includes('app.string.no_items'));
      } else {
        assert.ok(screen.some(n => n.type === 'Scroll'), 'whole read errors scroll at large font sizes');
        assert.equal(screen.some(n => ['Grid', 'Select', 'TextInput'].includes(n.type)), false);
        // Collection and actor retain their route title in the page header only.
        const titles = kind === 'collection' ? ['Secret set'] : kind === 'actor' ? ['Secret actor'] : [];
        assert.deepEqual(text.filter(v => typeof v === 'string' && v.startsWith('Secret ')), titles);
        const panel = flat(screen.filter(n => n.type === 'Scroll'));
        assert.ok(!panel.some(n => n.type === 'Text' && titles.includes(n.args[0])));
      }
      assert.equal(dialog.message, expected(name));
      assert.deepEqual(sends, [{ utd: 'general.plain-text', content: expected(name) }]);
      assert.deepEqual(calls(), before);
      assert.equal(JSON.stringify(A.experience.snapshot()), state);
      assert.equal(buttons(ui, 'retry').length, 1);
    });
  });
  test(kind + ' repeated retry keeps scope and expires old controls', async (check, sends) => {
    const { ui, load, redraw } = setup(kind);
    await load();
    const before = calls();
    const retry = button(ui, 'retry'), details = button(ui, 'error_details');
    const old = open(ui);
    f.provider(() => response({}, 502));
    click(retry); click(retry); await settle(); redraw();
    const eventCount = ui.events.length;
    click(details); await old.choose(1); await settle();
    assert.equal(ui.events.length, eventCount);
    const fresh = open(ui);
    check(() => {
      assert.deepEqual(calls().slice(before.length), kind === 'home' ? before.filter(x => x.includes('/Resume')) : before);
      assert.equal(fresh.message, expected(name, 502));
      assert.equal(sends.length, 0);
    });
  });
  test(kind + ' authorization recovery stays separate', async (check, sends) => {
    const { ui, load } = setup(kind);
    await load(403);
    check(() => {
      assert.equal(button(ui, 'error_details'), undefined);
      assert.ok(button(ui, 'retry'));
      assert.equal(sends.length, 0);
    });
  });
}
for (const kind of ['home', 'library', 'favorites', 'collection', 'actor', 'movie']) {
  for (const [reason, change] of Object.entries({
    lock: () => { AppLock.locked = true; },
    hidden: p => { p.onPageHide(); },
    account: () => h.activate('other')
  })) test(kind + ' previous actions expire on ' + reason, async (check, sends) => {
    const { p, ui, load } = setup(kind);
    await load();
    const old = open(ui), before = calls();
    change(p);
    const eventCount = ui.events.length;
    click(button(ui, 'error_details')); click(button(ui, 'retry')); await old.choose(1); await settle();
    check(() => {
      assert.equal(ui.events.length, eventCount);
      assert.deepEqual(calls(), before); assert.equal(sends.length, 0);
    });
  });
}
for (const kind of ['libraries', 'library', 'favorites']) {
  test(kind + ' cache recovery and offline state suppress read actions', async check => {
    const { ui, p, load } = setup(kind, false, true);
    const local = { ...h.film('local'), UserData: { IsFavorite: true } };
    A.snapshot = h.snapshot([local], [h.library('private-library')], [{ libraryId: 'private-library', itemIds: ['local'] }]);
    await load(503);
    assert.ok(p.usingCache);
    if (kind === 'favorites') assert.deepEqual(Array.from(p.visibleItems, item => item.Id), ['local']);
    assert.equal(button(ui, 'error_details'), undefined);
    const before = calls();
    A.experience.update(s => { s.offline = true; });
    await load(429);
    check(() => {
      assert.deepEqual(calls(), before);
      assert.equal(button(ui, 'error_details'), undefined);
    });
  });
}
test('concurrent home errors keep separate previews and retry only the chosen shelf', async (check, sends) => {
  const { p, ui, redraw } = setup('home');
  f.provider(phase => phase === 'views' ? response(page([{ ...f.view('private', 'movies'), Name: 'Secret library' }])) :
    phase === 'resume' ? response(page([])) : response({}, phase === 'nextup' ? 408 : 503));
  await p.load(); await settle(); redraw();
  assert.equal(buttons(ui, 'retry').length, 2);
  const index = p.homeFailures.findIndex(x => x.id === 'library-private');
  assert.ok(index >= 0);
  const shelf = open(ui, index);
  await shelf.choose(1); await settle();
  const next = open(ui, 1 - index);
  const before = calls().length;
  f.provider(() => response([]));
  click(buttons(ui, 'retry')[index]); await settle(); redraw();
  check(() => {
    assert.equal(next.message, expected('Next up', 408));
    assert.deepEqual(sends, [{ utd: 'general.plain-text', content: expected('Recently added', 503) }]);
    assert.deepEqual(f.requests().slice(before).map(r => r.phase), ['latest']);
    assert.equal(p.homeFailures.length, 1); assert.equal(p.homeFailures[0].id, 'nextup');
    assert.equal(buttons(ui, 'error_details').length, 1);
  });
});
test('failed share and dismissal keep retry available without another request', async check => {
  const { ui, load } = setup('collection');
  await load();
  const before = calls();
  h.capabilities.delete(capability);
  await open(ui).choose(1); await settle();
  const component = ui.childViews.find(x => x.report && typeof x.preview === 'function');
  assert.ok(component); component.initialRender();
  check(() => {
    assert.ok(flat(ui.roots).some(n => n.type === 'Text' && n.args[0] === 'app.string.share_open_failed'));
    assert.deepEqual(calls(), before); assert.ok(button(ui, 'retry'));
  });
});
test('replaced attempts reject late share failures', async check => {
  const { ui, load } = setup('libraries');
  await load();
  const deferred = h.deferred();
  system.ShareController = class { show() { return deferred.promise; } };
  const sending = open(ui).choose(1); await settle();
  const component = ui.childViews.find(x => x.report && typeof x.preview === 'function');
  assert.ok(component);
  await load(502);
  deferred.reject(Error('private')); await sending; await settle();
  check(() => {
    assert.equal(component.failed, false);
    assert.equal(open(ui).message, expected('Library', 502));
  });
});
test('append failure keeps existing library items and page offset', async check => {
  const { ui, p, redraw } = setup('library');
  f.provider(() => response({ Items: [h.film('first')], TotalRecordCount: 2 }));
  await p.load();
  f.provider(() => response({}, 429));
  await p.load(true); redraw();
  check(() => {
    assert.equal(button(ui, 'error_details'), undefined);
    assert.equal(p.items[0].Id, 'first'); assert.equal(p.total, 2);
    assert.equal(f.requests().at(-1).url.searchParams.get('startIndex'), '1');
  });
});
for (const [name, error, summary] of [
  ['network', new AppFailure('network_failed', 'network', 'private'), 'Network connection failed. Please retry later.'],
  ['untrusted', Object.assign(Error('private'), { status: 501 }), 'Loading failed for an unknown reason.'],
  ['storage', new AppFailure('private', 'storage', 'private'), 'Loading failed for an unknown reason.'],
  ['invalid', new AppFailure('http_failed', 'response', 'private', ['private'], 599.5), 'Loading failed for an unknown reason.']
]) test(name + ' cannot inject server text or item metadata', check => {
  const report = ReadErrorReport.detail(error, 'private');
  const reason = new ReadFailure(error);
  check(() => {
    assert.equal(report.content, 'CineIsle · Error report\nMedia details\n' + summary);
    assert.equal(JSON.stringify([reason, report]).includes('private'), false);
  });
});
for (const kind of ['favorites', 'collection', 'movie']) {
  test(kind + ' keeps the content hidden while a retry is pending and restores it on success', async check => {
    const { p, ui, load, redraw } = setup(kind);
    await load();
    const gate = h.deferred(), before = calls().length;
    f.provider(() => gate.promise);
    const old = button(ui, 'retry');
    click(old); click(old); await settle(); redraw();
    const pending = flat(ui.roots);
    assert.ok(p.busy);
    assert.equal(button(ui, 'error_details'), undefined);
    assert.equal(pending.some(n => ['Grid', 'Select', 'TextInput'].includes(n.type)), false);
    assert.equal(pending.some(n => n.type === 'Text' && n.args[0] === 'Secret film'), false);
    gate.resolve(response(kind === 'movie' ? { ...h.film('private-movie'), CanDownload: false } : page([])));
    await settle(); redraw();
    click(old); await settle();
    check(() => {
      assert.equal(calls().length, before + 1);
      assert.equal(p.busy, false);
      assert.equal(button(ui, 'error_details'), undefined);
      assert.equal(button(ui, 'retry'), undefined);
      if (kind === 'movie') assert.ok(p.loaded);
      else assert.ok(flat(ui.roots).some(n => n.type === 'Grid'));
    });
  });
}
for (const kind of ['favorites', 'collection', 'movie']) {
  test(kind + ' does not let a local store failure escape during error recovery', async check => {
    const { p, ui, redraw } = setup(kind);
    const store = A.experience, snapshot = store.snapshot;
    const before = calls();
    store.snapshot = () => { throw new AppFailure('cache_write_failed', 'storage', 'private'); };
    try {
      if (kind === 'collection') await p.load();
      else await p.refresh();
    } finally { store.snapshot = snapshot; }
    redraw();
    check(() => {
      assert.equal(p.busy, false);
      assert.ok(p.message);
      assert.deepEqual(calls(), before);
      assert.equal(button(ui, 'error_details'), undefined);
    });
  });
}
test('a late share failure after leaving a page has no effect', async check => {
  const { p, ui, load } = setup('actor');
  await load();
  const gate = h.deferred();
  system.ShareController = class { show() { return gate.promise; } };
  const sending = open(ui).choose(1); await settle();
  const component = ui.childViews.find(x => x.report && typeof x.preview === 'function');
  assert.ok(component);
  p.onPageHide(); gate.reject(Error('private')); await sending; await settle();
  check(() => assert.equal(component.failed, false));
});
test('a second error while retrying renews the controls even with the same status', async (check, sends) => {
  const { ui, redraw, load } = setup('favorites');
  await load();
  const first = open(ui);
  click(button(ui, 'retry')); await settle(); redraw();
  await first.choose(1); await settle();
  assert.equal(sends.length, 0);
  await open(ui).choose(1); await settle();
  check(() => {
    assert.equal(calls().length, 2);
    assert.deepEqual(sends, [{ utd: 'general.plain-text', content: expected('Favorites') }]);
  });
});
if (require.main === module) f.run(tests).catch(error => { console.error(error); process.exitCode = 1; });
module.exports = tests;
