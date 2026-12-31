// Real page methods, SDK-built controls, isolated account files and the HTTP fixture.
const f = require('./home-contract-fixture.cjs');
const { assert, h, A, response, page, view, media, client, settle } = f;
const { LocalStore } = h.load('service/LocalStore.ets');
const { AppLock } = h.load('service/AppLock.ets');
const network = h.load('utils/NetworkOptions.ts');
const { NetworkPolicy, NetworkOptions } = network;
const { render, flat, button } = require('./brand-forms.test.cjs');
const tests = [], test = (name, run) => tests.push({ name, action: async check => {
  NetworkPolicy.publish(new NetworkOptions()); NetworkPolicy.networkAvailable = undefined;
  try { await run(check); } finally {
    f.strings.initializeStrings(h.context.resourceManager);
    NetworkPolicy.networkAvailable = undefined; NetworkPolicy.publish(new NetworkOptions());
  }
}});
const date = n => new Date(Date.UTC(2026, 0, n)).toISOString();
const item = (id, day, ticks = 0) => ({ ...media(id), DateCreated: date(day), UserData: {
  PlaybackPositionTicks: ticks, Played: false, LastPlayedDate: date(day) } });
const episode = (id, n, ticks = 0) => ({ ...item(id, n, ticks), Type: 'Episode',
  SeriesId: 'show', SeasonId: 'season', SeriesName: 'Show', ParentIndexNumber: 1, IndexNumber: n });
const stale = [{ id: 'resume', kind: 'resume', libraryId: '', name: '', items: [item('stale', 1, 30)] }];
const fail = () => response({}, 503);
const rows = p => Array.from(p.homeSections, s => [s.id, ...Array.from(s.items, i => i.Id)]);
const expected = [['resume', 'watch', 'started'], ['nextup', 'first'], ['library-lib', 'watch', 'show']];
const latest = id => response([item(id, 25)]);
const deletedMovie = { ...item('000000000000000000000000000000ab', 9, 9), CanDelete: true };
const alias = item('00000000-0000-0000-0000-0000000000AB', 9, 9);
const keep = item('keep', 4, 12);
const beforeDelete = [
  { ...stale[0], items: [alias] },
  { id: 'library-lib', kind: 'latest', name: 'Films', libraryId: 'lib', collectionType: 'movies',
    items: [item('first', 6), deletedMovie, keep, alias] },
  { ...stale[0], id: 'library-other', kind: 'latest', libraryId: 'other', items: [item('other', 2)] }
];
const retained = [{ ...beforeDelete[1], items: [item('first', 6), keep] }, beforeDelete[2]];
function withDeletion(home, status = 204) {
  f.provider((phase, url, options) => url.pathname.endsWith('/Items/' + deletedMovie.Id) ?
    options.method === 'DELETE' ? { responseCode: status, result: '' } : response(deletedMovie) : home(phase));
}
test('confirmed removal prunes every alias from an unsynced saved preview across cold start and 503', async check => {
  const c = client(); A.local.saveHome(beforeDelete);
  A.experience.update(s => { s.positions.push({ id: keep.Id, revision: 2, ticks: 75, item: keep }); });
  withDeletion(fail);
  await A.deleteMedia(deletedMovie);
  const cold = new LocalStore(h.context, c.session), saved = cold.home();
  const files = require('node:fs').readdirSync(cold.directory);
  h.activate('other'); h.activate('a');
  const p = h.page({ tab: 1 }); await p.load();
  const ticks = p.items.find(i => i.Id === keep.Id)?.UserData.PlaybackPositionTicks;
  const pending = cold.experience().positions;
  A.experience.acknowledge(keep.Id, () => true);
  check(() => {
    assert.deepEqual(saved, retained); assert.equal(files.includes('library.json'), false);
    assert.equal(p.usingCache, true); assert.equal(p.homeFailures.length, 3);
    assert.deepEqual(rows(p), [['library-lib', 'first', 'keep'], ['library-other', 'other']]);
    assert.equal(ticks, 75); assert.equal(pending.length, 1); assert.equal(cold.experience().positions.length, 0);
    assert.deepEqual(rows({ homeSections: cold.home() }), rows(p));
    assert.deepEqual(f.requests().map(r => r.options.method), ['GET', 'DELETE', 'GET', 'GET', 'GET']);
  });
});
for (const late of [true, false]) {
  test('confirmed removal after returning home with ' + (late ? 'an outstanding' : 'a completed') + ' response', async check => {
    const c = client(), gate = h.deferred(), p = h.page({ tab: 1, ready: false });
    A.local.saveHome(beforeDelete);
    const fresh = response(page([alias, keep]));
    withDeletion(phase => phase === 'resume' ? late ? gate.promise : fresh : response(page([])));
    p.onPageShow(); p.ready = true;
    try {
      const load = p.load(); await settle();
      const prior = rows(p);
      await A.deleteMedia(deletedMovie);
      const immediate = rows(p), cached = p.usingCache;
      gate.resolve(fresh); await load;
      const after = rows(p), saved = rows({ homeSections: new LocalStore(h.context, c.session).home() });
      withDeletion(phase => phase === 'resume' ? fresh : response(page([])));
      await p.load();
      check(() => {
        assert.deepEqual(prior, [['resume', alias.Id, ...(late ? [] : [keep.Id])]]);
        assert.deepEqual(immediate, late ? [] : [['resume', keep.Id]]); assert.equal(cached, false);
        assert.deepEqual(after, [['resume', keep.Id]]); assert.deepEqual(saved, after);
        assert.deepEqual(rows(p), [['resume', alias.Id, keep.Id]]);
        assert.deepEqual(rows({ homeSections: A.local.home() }), rows(p));
        assert.equal(f.requests().filter(r => r.phase !== 'capabilities').length, 8);
        assert.equal(f.requests().filter(r => r.phase === 'capabilities').length, 1);
      });
    } finally { p.onPageHide(); }
  });
}
for (const status of [401, 403, 503]) {
  test('unsuccessful DELETE ' + status + ' leaves the saved preview unchanged', async check => {
    client(); A.local.saveHome(beforeDelete); withDeletion(fail, status);
    const result = await f.observed(A.deleteMedia(deletedMovie));
    check(() => {
      assert.ok(result.error); assert.deepEqual(A.local.home(), beforeDelete);
      assert.deepEqual(f.requests().map(r => r.options.method), ['GET', 'DELETE']);
    });
  });
}
for (const outcome of ['confirmed', 'failed']) {
  test(outcome + ' deletion during a new checkpoint and a cold 503 on a legacy catalog', async check => {
    const c = client(), write = h.deferred(), entered = h.deferred();
    A.snapshot = h.snapshot([deletedMovie, keep], [view('lib', 'movies')],
      [{ libraryId: 'lib', itemIds: [deletedMovie.Id, keep.Id] }]);
    A.local.saveSnapshot(A.snapshot);
    f.provider((phase, url, options) => {
      if (!url.pathname.endsWith('/Items/' + deletedMovie.Id)) return fail();
      if (options.method !== 'DELETE') return response(deletedMovie);
      entered.resolve(); return write.promise;
    });
    const deletion = f.observed(A.deleteMedia(deletedMovie));
    await entered.promise;
    const pos = { id: alias.Id, ticks: 75, revision: 17, item: alias };
    A.experience.update(s => { s.positions.push(pos, { id: keep.Id, ticks: 61, revision: 18, item: keep }); });
    write.resolve({ responseCode: outcome === 'confirmed' ? 204 : 503, result: '' });
    const result = await deletion;
    h.activate('other');
    A.experience.update(s => { s.positions.push(pos); });
    h.activate('other');
    const other = A.snapshot.items.map(i => i.Id);
    h.activate('a');
    const p = h.page({ tab: 1 }); await p.load();
    const saved = new LocalStore(h.context, c.session);
    check(() => {
      assert.equal(!!result.error, outcome === 'failed');
      assert.deepEqual(other, [alias.Id]); assert.equal(saved.experience().positions.length, 2);
      assert.deepEqual(saved.experience().positions[0], pos);
      const expected = outcome === 'confirmed' ? [keep.Id] : [deletedMovie.Id, keep.Id];
      assert.deepEqual(saved.snapshot().items.map(i => i.Id), expected);
      assert.deepEqual(A.snapshot.items.map(i => i.Id), expected);
      assert.deepEqual(rows(p), [['resume', ...expected], ['library-lib', ...expected]]);
      assert.equal(p.resume.find(i => i.Id === keep.Id).UserData.PlaybackPositionTicks, 61);
      assert.equal(p.homeFailures.length, 3); assert.equal(f.requests().filter(r => r.options.method === 'DELETE').length, 1);
    });
  });
}
const pop = (version = '10.10.0', library = 'lib') => {
  const c = client(version);
  const items = [item('watch', 6, 90), { ...item('show', 1), Type: 'Series' },
    episode('started', 2, 5), episode('first', 3), episode('later', 4)];
  A.snapshot = h.snapshot(items, [view(library, 'tvshows')], [{ libraryId: library, itemIds: items.map(i => i.Id) }]);
  A.local.saveSnapshot(A.snapshot); A.local.saveHome(stale);
  return c;
};
function ui(scale = 1, pushUrl) {
  // The page renderer returns resource keys. Use the same convention in real service reports.
  f.strings.initializeStrings({ getStringByNameSync: key => key });
  const routes = [];
  const tree = render('Index', { appService: A, appLock: AppLock, networkOptionsModule: network, realMediaCard: true, ready: true,
    signedIn: true, tab: 1, discoveryVisible: true, router: { pushUrl: pushUrl ?? (async route => routes.push(route)) } }, scale);
  return { tree, p: tree.view, routes };
}
const redraw = tree => { tree.roots.length = 0; tree.view.initialRender(); return flat(tree.roots); };
function plays(tree) {
  // The fixture defers nested ListItem builders while an outer ListItem renders.
  // Revisit the actual SDK-created shelves once the outer list has unwound.
  const start = tree.childViews.length;
  redraw(tree);
  const shelves = tree.childViews.slice(start).filter(child => ['resume', 'nextup'].includes(child.section?.kind));
  tree.roots.length = 0;
  for (const shelf of shelves) shelf.initialRender();
  return flat(tree.roots).filter(n => n.type === 'Button' && n.attrs.accessibilityText?.[0] === 'app.string.play');
}
function auto(enabled) { const policy = new NetworkOptions(); policy.autoCache = enabled; NetworkPolicy.publish(policy); }

function homeSettings(tree) {
  redraw(tree);
  const control = button(tree, 'settings');
  assert.ok(control, 'home toolbar must offer settings');
  return control;
}
for (const [width, height, scale] of [[320, 640, 1], [320, 640, 2], [760, 280, 2]]) {
  test('SDK home settings, search and refresh at ' + [width, height, scale].join('/'), async check => {
    client(); const { tree, p, routes } = ui(scale);
    p.viewportWidth = width; p.viewportHeight = height; p.landscape = width > height;
    const control = homeSettings(tree);
    const all = ['settings', 'search_hint', 'refresh'].map(key => button(tree, key));
    button(tree, 'search_hint').attrs.onClick[0](); redraw(tree);
    const expanded = [p.searchExpanded, !!button(tree, 'settings'), !!button(tree, 'refresh')];
    button(tree, 'search_hint').attrs.onClick[0]();
    control.attrs.onClick[0](); await settle();
    const old = routes.length;
    homeSettings(tree).attrs.onClick[0](); await settle();
    check(() => {
      for (const target of all) {
        assert.equal(target.attrs.width[0], 44); assert.equal(target.attrs.height[0], 44);
        assert.equal(flat(target.children).filter(n => n.type === 'Image').length, 1);
      }
      assert.deepEqual(expanded, [true, false, true]); assert.equal(old, 0);
      assert.deepEqual(routes.map(r => r.url), ['pages/Settings']); assert.equal(p.tab, 1);
      assert.equal(f.requests().length, 0);
    });
  });
}
test('SDK opening settings during a slow home read returns directly into the new offline preference', async check => {
  pop(); const pending = h.deferred();
  f.provider(phase => phase === 'resume' ? pending.promise : response(page([])));
  const { tree, p, routes } = ui();
  const loading = p.load(); await settle();
  const during = p.busy;
  const open = homeSettings(tree);
  open.attrs.onClick[0](); open.attrs.onClick[0](); await settle();
  p.onPageHide(); await loading;
  A.experience.update(s => { s.offline = true; });
  p.onPageShow(); await settle();
  pending.resolve(response(page([item('late', 3, 15)]))); await settle();
  const offline = [p.offline, p.usingCache, rows(p), !!homeSettings(tree), !!button(tree, 'home_go_online')];
  open.attrs.onClick[0](); await settle(); p.onPageHide();
  check(() => {
    assert.equal(during, true); assert.equal(open.attrs.enabled[0], true);
    assert.deepEqual(routes.map(r => r.url), ['pages/Settings']);
    assert.deepEqual(offline, [true, true, expected, true, true]);
    assert.equal(p.busy, false); assert.equal(f.requests().length, 3);
  });
});
test('SDK home settings ignores stale buttons after PIN, refresh, hide, session and tab changes', async check => {
  const c = pop(); A.experience.update(s => { s.offline = true; });
  const { tree, p, routes } = ui(); await p.load();
  const old = homeSettings(tree).attrs.onClick[0];
  p.locked = true; p.catalogUpdated(); p.locked = false; p.catalogUpdated(); old(); await settle();
  const beforeLoad = homeSettings(tree).attrs.onClick[0]; await p.load(); beforeLoad(); await settle();
  const now = homeSettings(tree).attrs.onClick[0];
  for (const [key, value] of Object.entries({ locked: true, discoveryVisible: false, ready: false, signedIn: false,
    searchOnly: true, preparingPlayback: true, mode: 'search', tab: 3 })) {
    const original = p[key]; p[key] = value; now(); p[key] = original; await settle();
  }
  const user = c.session.userId; c.session.userId = 'new'; now(); c.session.userId = user; await settle();
  p.onPageHide(); now(); await settle(); p.onPageShow(); await settle();
  const saved = homeSettings(tree).attrs.onClick[0];
  const beforeSwitch = f.requests().length;
  // The visible Index legitimately reloads the new account through its account subscription.
  h.activate('other'); await settle();
  const refreshed = f.requests().map(r => r.phase);
  saved(); await settle(); p.onPageHide();
  check(() => {
    assert.deepEqual(routes, []); assert.equal(beforeSwitch, 0);
    assert.deepEqual(refreshed, ['resume', 'nextup', 'views', 'capabilities']);
    assert.deepEqual(f.requests().map(r => r.phase), refreshed);
  });
});
test('SDK settings navigation failures release the current button without touching the next visit', async check => {
  pop(); A.experience.update(s => { s.offline = true; });
  const first = h.deferred(), second = h.deferred(), requests = [];
  const { tree, p } = ui(1, route => {
    requests.push(route.url);
    return requests.length === 1 ? first.promise : second.promise;
  });
  await p.load();
  const open = homeSettings(tree).attrs.onClick[0];
  open(); open(); await settle();
  const disabled = homeSettings(tree).attrs.enabled[0];
  p.onPageHide(); p.onPageShow(); await settle();
  const current = homeSettings(tree).attrs.onClick[0]; current(); await settle();
  p.message = 'current';
  first.reject(Error('stale')); await settle(); current(); await settle();
  const intermediate = [p.message, requests.length, homeSettings(tree).attrs.enabled[0]];
  second.reject(Error('private router diagnostic')); await settle();
  const failed = [p.message, homeSettings(tree).attrs.enabled[0]];
  p.onPageHide();
  check(() => {
    assert.equal(disabled, false); assert.deepEqual(intermediate, ['current', 2, false]);
    assert.deepEqual(failed, ['read_error_unknown', true]);
    assert.deepEqual(requests, ['pages/Settings', 'pages/Settings']);
  });
});

function onlineControl(tree) {
  redraw(tree);
  const control = button(tree, 'home_go_online');
  assert.ok(control, 'manual offline home must offer a return to online mode');
  return control.attrs.onClick[0];
}
test('live home and refresh stay usable during a slow and rejected capability POST', async check => {
  client(); const gate = h.deferred(), p = h.page({ tab: 1 });
  f.provider(phase => phase === 'capabilities' ? gate.promise :
    response(page(phase === 'resume' ? [item('live', 10, 42)] : [])));
  const pending = p.load(); await settle();
  const during = [p.busy, rows(p), f.requests().map(r => r.phase)];
  gate.resolve(fail()); await pending; await settle(); await p.load();
  check(() => {
    assert.deepEqual(during, [false, [['resume', 'live']], ['resume', 'nextup', 'views', 'capabilities']]);
    assert.deepEqual(f.requests().filter(r => r.phase === 'capabilities').map(r => r.options.method), ['POST']);
    assert.deepEqual(rows(p), [['resume', 'live']]); assert.equal(p.homeError, ''); assert.equal(p.message, '');
  });
});
test('SDK empty offline home saves the account preference before refreshing once', async check => {
  const c = client(), disk = new LocalStore(h.context, c.session);
  A.experience.update(s => { s.offline = true; });
  const offlineAtRequest = [];
  f.provider(phase => {
    offlineAtRequest.push(disk.experience().offline);
    return response(page(phase === 'resume' ? [item('fresh', 8, 15)] : []));
  });
  const { tree, p } = ui(2); await p.load();
  const go = onlineControl(tree);
  go(); go(); await settle(); redraw(tree);
  check(() => {
    assert.deepEqual(offlineAtRequest, [false, false, false, false]);
    assert.deepEqual(f.requests().map(r => r.phase), ['resume', 'nextup', 'views', 'capabilities']);
    assert.deepEqual(rows(p), [['resume', 'fresh']]); assert.equal(p.offline, false);
    assert.equal(p.tab, 1); assert.equal(p.busy, false); assert.equal(button(tree, 'home_go_online'), undefined);
  });
});
test('SDK disconnected return to online keeps automatic cache and pending edits after a cold read', async check => {
  const c = pop(), pos = { id: keep.Id, ticks: 61, revision: 18, item: keep };
  NetworkPolicy.networkAvailable = () => false;
  A.experience.update(s => { s.offline = true; s.positions.push(pos); });
  const { tree, p } = ui(); await p.load(); onlineControl(tree)(); await settle();
  const disk = new LocalStore(h.context, c.session).experience();
  await p.load(); redraw(tree);
  check(() => {
    assert.equal(disk.offline, false); assert.deepEqual(disk.positions, [pos]);
    assert.equal(p.offline, false); assert.equal(p.usingCache, true); assert.deepEqual(rows(p), expected);
    assert.equal(button(tree, 'home_go_online'), undefined); assert.equal(f.requests().length, 0);
  });
});
test('SDK write failure keeps the offline home usable and retryable', async check => {
  pop(); A.experience.update(s => { s.offline = true; });
  const { tree, p } = ui(); await p.load();
  const go = onlineControl(tree), change = A.local.changeExperience;
  A.local.changeExperience = () => { throw Error('cache_write_failed'); };
  try { go(); await settle(); } finally { A.local.changeExperience = change; }
  const failed = [p.offline, A.local.experience().offline, rows(p), !!p.message, f.requests().length];
  onlineControl(tree)(); await settle();
  check(() => {
    assert.deepEqual(failed, [true, true, expected, true, 0]);
    assert.equal(A.local.experience().offline, false); assert.equal(p.message, ''); assert.deepEqual(f.requests().map(r => r.phase), ['resume', 'nextup', 'views', 'capabilities']);
  });
});
test('SDK only a current, visible and unlocked home can leave manual offline mode', async check => {
  const c = pop(); A.experience.update(s => { s.offline = true; });
  const { tree, p } = ui(); await p.load(); const stale = onlineControl(tree);
  await p.load(); stale();
  const live = onlineControl(tree);
  for (const [key, invalid] of Object.entries({ tab: 2, locked: true, searchExpanded: true, busy: true,
    preparingPlayback: true, discoveryVisible: false, signedIn: false })) {
    const previous = p[key]; p[key] = invalid; live(); p[key] = previous;
  }
  const previous = c.session.userId; c.session.userId = 'different'; live(); c.session.userId = previous;
  ++p.dataActionRevision; live();
  const old = onlineControl(tree); h.activate('other'); A.experience.update(s => { s.offline = true; });
  old(); await settle();
  check(() => {
    assert.equal(new LocalStore(h.context, c.session).experience().offline, true);
    assert.equal(A.local.experience().offline, true); assert.equal(f.requests().length, 0);
  });
});

for (const version of ['10.8.13', '10.10.0']) for (const mode of ['manual', 'disconnected', '503']) {
  test('catalog wins over a stale saved homepage ' + version + ' ' + mode, async check => {
    const c = pop(version); f.provider(fail);
    if (mode === 'manual') { auto(false); A.experience.update(s => { s.offline = true; }); }
    if (mode === 'disconnected') NetworkPolicy.networkAvailable = () => false;
    const p = h.page({ tab: 1 }); await p.load();
    const calls = f.requests().map(r => r.phase), saved = new LocalStore(h.context, c.session).home();
    check(() => {
      assert.deepEqual(rows(p), expected); assert.equal(p.usingCache, true); assert.equal(p.busy, false);
      assert.deepEqual(p.resume.map(i => i.Id), ['watch', 'started']); assert.deepEqual(saved, stale);
      assert.deepEqual(calls, mode === '503' ? ['resume', 'nextup', 'views'] : []);
      assert.deepEqual(p.homeFailures.map(r => r.id).sort(), mode === '503' ? ['libraries', 'nextup', 'resume'] : []);
    });
  });
}
test('fresh authoritative empty catalog retires a saved preview without deleting its file on error', async check => {
  const c = pop(); A.snapshot = h.snapshot([]); A.local.saveSnapshot(A.snapshot); f.provider(fail);
  const p = h.page({ tab: 1 }); await p.load();
  check(() => { assert.deepEqual(rows(p), []); assert.equal(p.usingCache, false);
    assert.deepEqual(new LocalStore(h.context, c.session).home(), stale); });
});
test('no synchronized directory keeps the last online preview as a compatibility fallback', async check => {
  client(); A.local.saveHome(stale); f.provider(fail);
  const p = h.page({ tab: 1 }); await p.load();
  check(() => { assert.deepEqual(rows(p), [['resume', 'stale']]); assert.equal(p.usingCache, true); });
});
for (const version of ['10.8.13', '10.10.0']) {
  test('online ' + version + ' reconciles stale resume and next up with explicit account progress', async check => {
    const c = client(version), started = episode('started', 1), done = episode('done', 2);
    const untouched = item('server-zero', 6), positive = episode('server-next', 3, 8);
    A.experience.update(s => {
      s.positions.push({ id: deletedMovie.Id, item: deletedMovie, ticks: 0, revision: 2 },
        { id: started.Id, item: started, ticks: 75, revision: 3 });
      s.pending.push({ id: done.Id, item: done, field: 'played', value: true, revision: 4 },
        { id: untouched.Id, item: untouched, field: 'favorite', value: true, revision: 5 });
    });
    f.provider(phase => phase === 'views' ? response(page([view('lib', 'movies')])) :
      phase === 'latest' ? response([alias, keep]) :
      response(page(phase === 'resume' ? [alias, untouched, keep] : [started, positive, done, episode('fresh', 4)])));
    const p = h.page({ tab: 1 }); await p.load();
    const disk = new LocalStore(h.context, c.session);
    check(() => {
      assert.deepEqual(rows(p), [['resume', 'server-zero', 'keep'], ['nextup', 'server-next', 'fresh'],
        ['library-lib', alias.Id, 'keep']]);
      assert.equal(p.resume[0].UserData.IsFavorite, true); assert.equal(p.items[0].UserData.PlaybackPositionTicks, 0);
      assert.deepEqual(rows({ homeSections: disk.home() }), rows(p));
      assert.equal(disk.experience().positions.length, 2); assert.equal(disk.experience().pending.length, 2);
      assert.equal(p.homeFailures.length, 0); assert.equal(p.usingCache, false);
    });
  });
}
test('SDK returning from playback hides a reset resume action and routes the remaining card', async check => {
  client(); let reads = 0;
  f.provider((phase, url) => {
    if (url.pathname.endsWith('/PlaybackInfo')) { ++reads; return response({ MediaSources: [{ Id: 'source' }] }); }
    return response(page(phase === 'resume' ? [alias, keep] : []));
  });
  const { tree, p, routes } = ui(2); await p.load();
  const previous = plays(tree)[0].attrs.onClick[0];
  p.onPageHide();
  A.experience.update(s => {
    s.positions.push({ id: deletedMovie.Id, item: deletedMovie, ticks: 80, revision: 2 });
    s.onlineProgress = [{ id: alias.Id, ticks: 0, revision: 3 }];
  });
  p.onPageShow(); await settle();
  const controls = plays(tree); previous(); await settle();
  const staleReads = reads;
  controls[0].attrs.onClick[0](); await settle();
  check(() => {
    assert.deepEqual(rows(p), [['resume', 'keep']]);
    assert.equal(controls.length, 1); assert.equal(staleReads, 0); assert.equal(reads, 1);
    assert.deepEqual(routes.map(r => r.params.item.Id), ['keep']);
    assert.equal(A.experience.snapshot().onlineProgress[0].ticks, 0);
  });
});
// In-flight responses may predate a successful stop even when the outbox is empty at publication.
for (const order of ['resume nextup latest', 'nextup latest resume', 'latest resume nextup']) {
  test('ack before delayed home responses in order ' + order, async check => {
    const c = client(), gates = { resume: h.deferred(), nextup: h.deferred(), latest: h.deferred() };
    const done = episode('done', 2, 35), started = episode('started', 1);
    f.provider(phase => phase === 'views' ? response(page([view('lib', 'tvshows')])) :
      phase === 'capabilities' ? response({}) : gates[phase].promise);
    const p = h.page({ tab: 1 }), loading = p.load(); await settle();
    const sent = f.requests().map(r => r.phase);
    for (const [row, ms] of [[deletedMovie, 3000], [started, 60000], [done, 115000]]) {
      await A.reportPlaybackStop(c, row, ms, 120000, async () => {});
    }
    const disk = new LocalStore(h.context, c.session), before = disk.experience();
    const answers = {resume: response(page([alias, started, done, keep])),
      nextup: response(page([started, done, episode('fresh', 3)])),
      latest: response([{...done, Name: 'Updated', PlayAccess: 'None'}, alias, started])};
    const partial = [];
    for (const key of order.split(' ')) {
      gates[key].resolve(answers[key]); await settle();
      partial.push(rows(p));
    }
    await loading;
    check(() => {
      assert.deepEqual(sent, ['resume', 'nextup', 'views', 'latest']);
      assert.deepEqual(before.pending, []); assert.deepEqual(before.positions, []);
      const expected = [['resume', 'started', 'keep'], ['nextup', 'fresh'], ['library-lib', 'done', alias.Id, 'started']];
      for (const [i, sections] of partial.entries()) {
        assert.equal(sections.length, i + 1);
        assert.deepEqual(sections, expected.filter(row => sections.some(s => s[0] === row[0])));
      }
      assert.deepEqual(rows(p), expected);
      assert.equal(p.resume[0].UserData.PlaybackPositionTicks, 600000000);
      assert.equal(p.items[0].UserData.Played, true);
      assert.equal(p.items[0].Name, 'Updated'); assert.equal(p.items[0].PlayAccess, 'None');
      assert.deepEqual(Array.from(p.items, i => i.UserData.PlaybackPositionTicks), [0, 0, 600000000]);
      assert.deepEqual(disk.home(), JSON.parse(JSON.stringify(p.homeSections)));
      assert.deepEqual(disk.experience(), before);
      assert.equal(A.experience.playbackReads.size, 0);
    });
  });
}

for (const source of ['preview', 'published']) test('a confirmed stop updates ' + source + ' cards during another read', async check => {
  const c = client(), gate = h.deferred();
  if (source === 'preview') A.local.saveHome([{...stale[0], items: [alias, keep]}]);
  f.provider(phase => phase === 'resume' ? source === 'preview' ? fail() : response(page([alias, keep])) :
    phase === 'nextup' ? gate.promise : response(page([])));
  const p = h.page({tab: 1}), loading = p.load(); await settle();
  const initial = rows(p);
  await A.reportPlaybackStop(c, deletedMovie, 3000, 120000, async () => {});
  gate.resolve(response(page([]))); await loading;
  check(() => {
    assert.deepEqual(initial, [['resume', alias.Id, keep.Id]]);
    assert.deepEqual(rows(p), [['resume', keep.Id]]);
    assert.equal(p.usingCache, source === 'preview');
    assert.equal(A.experience.playbackReads.size, 0);
  });
});

for (const fresh of ['retry', 'latest']) test('post-ack ' + fresh + ' can supersede a stop before an older sibling returns', async check => {
  const c = client(), gate = h.deferred(), views = h.deferred(); let retry = false;
  f.provider(phase => phase === 'views' ? views.promise : phase === 'nextup' ? gate.promise :
    phase === 'latest' ? response([keep]) : phase === 'resume' && !retry ? fail() : response(page([keep])));
  const p = h.page({tab: 1}), loading = p.load(); await settle();
  await A.reportPlaybackStop(c, keep, 52000, 120000, async () => {});
  retry = true;
  views.resolve(response(page(fresh === 'latest' ? [view('lib', 'movies')] : [])));
  if (fresh === 'retry') p.homeLoader.retry('resume');
  await settle();
  const current = () => (fresh === 'retry' ? p.resume : p.items)[0]?.UserData.PlaybackPositionTicks;
  const during = current();
  gate.resolve(response(page([]))); await loading;
  check(() => {
    assert.equal(during, 12); assert.equal(current(), 12);
    assert.equal(A.experience.playbackReads.size, 0);
  });
});

test('a queued latest shelf starts after the ACK while earlier shelves keep the stop', async check => {
  const c = client(), gate = h.deferred(), sent = [];
  const views = ['a', 'b', 'c', 'd', 'e'].map(id => view(id, 'movies'));
  f.provider((phase, url) => {
    if (phase === 'views') return response(page(views));
    if (phase !== 'latest') return response(page([]));
    const id = url.searchParams.get('parentId');
    sent.push(id);
    return id === 'e' ? response([keep]) : gate.promise;
  });
  const p = h.page({tab: 1}), loading = p.load(); await settle();
  const initial = sent.slice();
  await A.reportPlaybackStop(c, keep, 52000, 120000, async () => {});
  gate.resolve(response([keep])); await loading;
  check(() => {
    assert.deepEqual(initial, ['a', 'b', 'c', 'd']);
    assert.deepEqual(sent, [...initial, 'e']);
    assert.deepEqual(Array.from(p.homeSections, shelf => shelf.items[0].UserData.PlaybackPositionTicks),
      [520000000, 520000000, 520000000, 520000000, 12]);
    assert.deepEqual(new LocalStore(h.context, c.session).home(), JSON.parse(JSON.stringify(p.homeSections)));
    assert.equal(A.experience.playbackReads.size, 0);
  });
});

for (const update of ['live', 'new stop']) test('delayed resume honors later playback: ' + update, async check => {
  const c = client(), gate = h.deferred();
  f.provider(phase => phase === 'resume' ? gate.promise : response(page([])));
  const p = h.page({tab: 1}), loading = p.load(); await settle();
  await A.reportPlaybackStop(c, keep, 3000, 120000, async () => {});
  if (update === 'live') A.recordOnlineProgress(c, keep, 41000);
  else await A.reportPlaybackStop(c, keep, 41000, 120000, async () => {});
  gate.resolve(response(page([keep]))); await loading;
  check(() => {
    assert.deepEqual(rows(p), [['resume', keep.Id]]);
    assert.equal(p.resume[0].UserData.PlaybackPositionTicks, 410000000);
    assert.equal(A.experience.playbackReads.size, 0);
  });
});

for (const exit of ['cancel', 'authorization', 'account']) test('home confirmation tracking releases on ' + exit, async check => {
  const c = client(), store = A.experience, gate = h.deferred(), other = h.deferred();
  f.provider(phase => phase === 'resume' ? gate.promise : phase === 'nextup' ? other.promise : response(page([])));
  const p = h.page({tab: 1}), loading = p.load(); await settle();
  await A.reportPlaybackStop(c, keep, 3000, 120000, async () => {});
  if (exit === 'cancel') p.homeLoader.cancel();
  if (exit === 'authorization') other.resolve(response({}, 403));
  if (exit === 'account') { h.activate('other'); other.resolve(response(page([]))); }
  await settle(); const open = store.playbackReads.size;
  gate.resolve(response(page([keep]))); other.resolve(response(page([]))); await loading; await settle();
  check(() => {
    assert.equal(open, 0); assert.equal(store.playbackReads.size, 0);
    assert.deepEqual(rows(p), []);
    assert.deepEqual(new LocalStore(h.context, c.session).home(), []);
  });
});

test('ack between shelf responses cannot reinsert a finished title or roll back resume ticks', async check => {
  client(); const views = h.deferred();
  A.experience.update(s => {
    s.positions.push({ id: deletedMovie.Id, item: deletedMovie, ticks: 0, revision: 2 },
      { id: keep.Id, item: keep, ticks: 91, revision: 3 });
  });
  f.provider(phase => phase === 'views' ? views.promise : response(page(phase === 'resume' ? [alias, keep] : [])));
  const p = h.page({ tab: 1 }), loading = p.load(); await settle();
  const during = rows(p), busy = p.busy;
  for (const id of [deletedMovie.Id, keep.Id]) A.experience.acknowledge(id, () => true);
  views.resolve(response(page([]))); await loading;
  const after = rows(p), ticks = p.resume.at(-1).UserData.PlaybackPositionTicks, disk = A.local.home();
  await p.load();
  check(() => {
    assert.equal(busy, true); assert.deepEqual(during, [['resume', 'keep']]); assert.deepEqual(after, during);
    assert.equal(ticks, 91); assert.deepEqual(rows({ homeSections: disk }), during);
    assert.equal(disk[0].items[0].UserData.PlaybackPositionTicks, 91);
    assert.equal(A.experience.snapshot().positions.length, 0);
    assert.deepEqual(rows(p), [['resume', alias.Id, 'keep']]); assert.equal(p.resume[1].UserData.PlaybackPositionTicks, 12);
  });
});
test('retry reevaluates newer positions, suppresses an empty next up and keeps the resume action', async check => {
  client(); const ep = episode('retry', 1), retry = h.deferred(); let attempts = 0;
  f.provider(phase => phase === 'nextup' ? (++attempts === 1 ? fail() : retry.promise) :
    response(page(phase === 'resume' ? [ep] : [])));
  const p = h.page({ tab: 1 }); await p.load();
  p.homeLoader.retry('nextup'); await settle();
  A.experience.update(s => {
    s.positions.push({ id: ep.Id, item: ep, ticks: 0, revision: 2 });
    s.onlineProgress = [{ id: ep.Id, ticks: 72, revision: 3 }];
  });
  retry.resolve(response(page([ep]))); await settle();
  check(() => {
    assert.equal(attempts, 2); assert.deepEqual(rows(p), [['resume', ep.Id]]);
    assert.equal(p.homeFailures.length, 0); assert.equal(p.resume[0].UserData.PlaybackPositionTicks, 72);
    assert.equal(p.usingCache, false); assert.deepEqual(rows({ homeSections: A.local.home() }), rows(p));
  });
});
test('saved home rechecks progress and played flags without rewriting the file or consuming pending work', async check => {
  const c = client(), started = episode('started', 1), done = episode('done', 2);
  const legacy = { ...media('legacy'), UserData: undefined };
  const saved = [
    { ...stale[0], items: [alias, legacy, keep] },
    { ...stale[0], id: 'nextup', kind: 'nextup', items: [started, done, episode('untouched', 3)] },
    beforeDelete[1]
  ];
  A.local.saveHome(saved);
  A.experience.update(s => {
    s.positions.push({ id: deletedMovie.Id, item: deletedMovie, ticks: 0, revision: 2 },
      { id: started.Id, item: started, ticks: 75, revision: 3 });
    s.pending.push({ id: done.Id, item: done, field: 'played', value: true, revision: 4 });
  });
  h.activate('other'); h.activate('a'); f.provider(fail);
  const p = h.page({ tab: 1 }); await p.load();
  const cold = new LocalStore(h.context, c.session);
  check(() => {
    assert.deepEqual(rows(p), [['resume', 'legacy', 'keep'], ['nextup', 'untouched'],
      ['library-lib', 'first', deletedMovie.Id, 'keep', alias.Id]]);
    assert.equal(p.items[1].UserData.PlaybackPositionTicks, 0);
    assert.equal(p.homeLoader.isCached('resume'), true);
    assert.deepEqual(cold.home(), JSON.parse(JSON.stringify(saved)));
    assert.equal(cold.experience().positions.length, 2); assert.equal(cold.experience().pending.length, 1);
  });
});
test('live zero wins over queued progress and an empty saved shelf does not suppress the online retry', async check => {
  client(); A.local.saveHome(stale);
  const old = stale[0].items[0];
  A.experience.update(s => {
    s.positions.push({ id: old.Id, item: old, ticks: 80, revision: 2 });
    s.onlineProgress = [{ id: old.Id, ticks: 0, revision: 3 }];
  });
  f.provider(fail);
  const p = h.page({ tab: 1 }); await p.load();
  const before = [rows(p), p.usingCache, p.homeLoader.isCached('resume')];
  f.provider(() => response(page([item('live', 7, 0)])));
  p.homeLoader.retry('resume'); await settle();
  check(() => {
    assert.deepEqual(before, [[], false, false]);
    assert.deepEqual(rows(p), [['resume', 'live']]); assert.equal(p.usingCache, false);
    assert.equal(A.experience.snapshot().positions[0].ticks, 80);
    assert.equal(A.experience.snapshot().onlineProgress[0].ticks, 0);
  });
});
test('materialized progress prunes obsolete saved cards even after journal acknowledgement', async check => {
  client(); const done = episode('done', 2);
  A.local.saveHome([{ ...stale[0], items: [item('finished', 2)] },
    { ...stale[0], id: 'nextup', kind: 'nextup', items: [episode('started', 1, 40),
      { ...done, UserData: { Played: true } }] }]);
  f.provider(fail);
  const p = h.page({ tab: 1 }); await p.load();
  check(() => {
    assert.deepEqual(rows(p), []); assert.equal(p.usingCache, false);
    assert.equal(p.homeFailures.length, 3); assert.equal(A.local.home().length, 2);
  });
});
test('auto-cache off suppresses both catalog and saved previews, preserving successful online sections', async check => {
  const c = pop(); auto(false);
  f.provider(phase => phase === 'resume' ? response(page([item('online', 11, 9)])) : fail());
  const p = h.page({ tab: 1 }); await p.load();
  check(() => { assert.deepEqual(rows(p), [['resume', 'online']]); assert.equal(p.usingCache, false);
    assert.equal(p.homeFailures.length, 2); assert.deepEqual(new LocalStore(h.context, c.session).home(), stale); });
});
test('rebuilding the page from an isolated account store reselects pending rows and leaves raw records intact', async check => {
  const c = pop(), old = A.snapshot.items.find(i => i.Id === 'watch'), episode = A.snapshot.items.find(i => i.Id === 'first');
  A.experience.update(s => {
    s.offline = true;
    s.positions.push({ id: old.Id, item: old, revision: 2, ticks: 0 },
      { id: episode.Id, item: episode, revision: 3, ticks: 88, viewedAt: Date.parse(date(27)) });
  });
  h.activate('other'); h.activate('a');
  const p = h.page({ tab: 1 }); await p.load();
  const cold = new LocalStore(h.context, c.session);
  check(() => {
    assert.deepEqual(rows(p), [['resume', 'first', 'started'], ['nextup', 'later'], ['library-lib', 'watch', 'show']]);
    assert.equal(p.resume[0].UserData.PlaybackPositionTicks, 88); assert.equal(cold.experience().positions.length, 2);
    assert.equal(cold.snapshot().items.find(i => i.Id === 'watch').UserData.PlaybackPositionTicks, 90);
    assert.deepEqual(cold.home(), stale); assert.equal(f.requests().length, 0);
  });
});
test('partial results then successful retry keep the last complete file until all live results finish', async check => {
  const c = pop(); let first = true;
  f.provider(phase => phase === 'views' ? response(page([view('lib', 'tvshows')])) :
    phase === 'latest' ? latest('recent') : phase === 'resume' ? response(page([])) :
    first ? fail() : response(page([episode('new', 4)])));
  const p = h.page({ tab: 1 }); await p.load();
  const mixed = rows(p), flags = [p.usingCache, p.homeLoader.isCached('nextup'), p.homeLoader.isCached('library-lib')];
  const saved = new LocalStore(h.context, c.session).home(); first = false; p.homeLoader.retry('nextup'); await settle();
  check(() => {
    assert.deepEqual(mixed, [['nextup', 'first'], ['library-lib', 'recent']]); assert.deepEqual(flags, [true, true, false]);
    assert.deepEqual(saved, stale); assert.deepEqual(rows(p), [['nextup', 'new'], ['library-lib', 'recent']]);
    assert.equal(p.usingCache, false); assert.equal(p.homeFailures.length, 0);
    assert.deepEqual(rows({ homeSections: new LocalStore(h.context, c.session).home() }), rows(p));
    assert.equal(f.requests().filter(r => r.phase === 'nextup').length, 2);
  });
});
test('successful empty results remove cached sections and the stale online file is replaced with empty results', async check => {
  const c = pop(); f.provider(() => response(page([]))); const p = h.page({ tab: 1 }); await p.load();
  check(() => { assert.deepEqual(rows(p), []); assert.deepEqual(new LocalStore(h.context, c.session).home(), []);
    assert.equal(p.usingCache, false); assert.deepEqual(p.resume, []); });
});
test('online library UUID aliases retain the matching preview on latest failure without duplicating it', async check => {
  const id = '000000000000000000000000000000ab', online = '00000000-0000-0000-0000-0000000000AB';
  pop('10.10.0', id); f.provider(phase => phase === 'views' ? response(page([view(online, 'tvshows')])) :
    phase === 'latest' ? fail() : response(page([])));
  const p = h.page({ tab: 1 }); await p.load();
  check(() => { assert.deepEqual(rows(p), [['library-' + online, 'watch', 'show']]); assert.equal(p.usingCache, true);
    assert.equal(p.homeFailures[0].id, 'library-' + online); assert.equal(f.requests().filter(r => r.phase === 'latest').length, 1); });
});
test('current views supply a renamed library title even if its latest request fails', async check => {
  pop(); f.provider(phase => phase === 'views' ? response(page([{ ...view('lib', 'tvshows'), Name: 'Renamed' }])) :
    phase === 'latest' ? fail() : response(page([])));
  const p = h.page({ tab: 1 }); await p.load();
  check(() => { assert.deepEqual(rows(p), [['library-lib', 'watch', 'show']]); assert.equal(p.homeSections[0].name, 'Renamed');
    assert.equal(p.homeLoader.isCached('library-lib'), true); assert.equal(p.homeFailures[0].name, 'Renamed'); });
});
for (const status of [401, 403]) test(status + ' during cached preview clears the page and does not persist an unverified preview', async check => {
  const c = pop(), gate = h.deferred(), late = h.deferred();
  f.provider(phase => phase === 'resume' ? gate.promise : phase === 'nextup' ? late.promise : fail());
  const p = h.page({ tab: 1 }), op = p.load(); await settle();
  const initial = rows(p), disk = new LocalStore(h.context, c.session).home();
  gate.resolve(response({}, status)); await op; late.resolve(response(page([episode('late', 1)]))); await settle();
  check(() => { assert.deepEqual(initial, expected); assert.deepEqual(disk, stale); assert.deepEqual(rows(p), []);
    assert.equal(p.homeError, status === 401 ? 'login_expired' : 'permission_denied');
    assert.deepEqual(new LocalStore(h.context, c.session).home(), stale); assert.equal(p.usingCache, false); });
});
test('a new manual load retires old errors and a detached response cannot restore another account', async check => {
  pop(); f.provider(fail); const p = h.page({ tab: 1 }); await p.load();
  const count = p.homeFailures.length;
  A.experience.update(s => { s.offline = true; }); await p.load();
  const manual = rows(p), errors = p.homeFailures.length;
  A.experience.update(s => { s.offline = false; });
  const gate = h.deferred(); f.provider(() => gate.promise);
  const op = p.load(); await settle(); h.activate('other'); p.resetAccountState();
  gate.resolve(response(page([media('late')]))); await op;
  check(() => { assert.equal(count, 3); assert.deepEqual(manual, expected); assert.equal(errors, 0);
    assert.deepEqual(rows(p), []); assert.deepEqual(A.local.home(), []); });
});
test('SDK home view-all retains library scope and full offline browsing beyond the first twenty cards', async check => {
  pop(); const films = Array.from({ length: 32 }, (_, n) => item('movie-' + n, n + 1));
  A.snapshot = h.snapshot(films, [view('lib', 'movies')], [{ libraryId: 'lib', itemIds: films.map(i => i.Id) }]);
  A.experience.update(s => { s.offline = true; });
  const { tree, p } = ui(2); await p.load(); redraw(tree);
  const shelf = rows(p); button(tree, 'view_all').attrs.onClick[0](); await settle();
  check(() => { assert.equal(shelf[0].length, 21); assert.equal(shelf[0][1], 'movie-31');
    assert.equal(p.parentId, 'lib'); assert.equal(p.items.length, 32); assert.equal(f.requests().length, 0); });
});
test('SDK mixed home routes the live resume card online and keeps a cached episode local', async check => {
  pop(); let info = 0;
  f.provider((phase, url) => {
    if (url.pathname.endsWith('/PlaybackInfo')) { ++info; return response({ MediaSources: [{ Id: 'source' }] }); }
    if (phase === 'resume') return response(page([item('live', 18, 60)]));
    if (phase === 'views') return response(page([]));
    return fail();
  });
  const { tree, p, routes } = ui(); await p.load(); const buttons = plays(tree);
  assert.equal(buttons.length, 2);
  buttons[0].attrs.onClick[0](); await settle(); buttons[1].attrs.onClick[0](); await settle();
  check(() => { assert.equal(info, 1); assert.equal(routes.length, 1); assert.equal(routes[0].params.item.Id, 'live');
    assert.equal(p.message, 'next_not_downloaded'); assert.equal(p.usingCache, true); });
});
test('SDK quick play cannot open a route after the owning page is hidden', async check => {
  pop(); const info = h.deferred(); let requests = 0;
  f.provider((phase, url) => {
    if (url.pathname.endsWith('/PlaybackInfo')) { ++requests; return info.promise; }
    return response(page(phase === 'resume' ? [item('live', 12, 88)] : []));
  });
  const { tree, p, routes } = ui(); await p.load();
  plays(tree)[0].attrs.onClick[0](); await settle();
  p.onPageHide(); info.resolve(response({ MediaSources: [{ Id: 'source' }] })); await settle();
  check(() => { assert.equal(requests, 1); assert.deepEqual(routes, []); });
});
test('SDK cached shelf view-all resolves the library across ID spellings after a latest failure', async check => {
  const id = '000000000000000000000000000000ab', server = '00000000-0000-0000-0000-0000000000AB';
  pop('10.10.0', id);
  f.provider((phase, url) => {
    if (url.pathname.endsWith('/Items')) return fail();
    if (phase === 'views') return response(page([view(server, 'tvshows')]));
    return phase === 'latest' ? fail() : response(page([]));
  });
  const { tree, p } = ui(); await p.load(); redraw(tree);
  button(tree, 'view_all').attrs.onClick[0](); await settle();
  check(() => {
    assert.equal(p.parentId, server); assert.equal(p.usingCache, true);
    assert.equal(p.collectionType, 'tvshows'); assert.deepEqual(Array.from(p.items, i => i.Id), ['show']);
    const movie = A.local.snapshot().items.find(i => i.Id === 'watch');
    assert.equal(movie.Type, 'Movie'); assert.equal(movie.UserData.PlaybackPositionTicks, 90);
  });
});
for (const cause of ['new account', 'authorization failure', 'new generation', 'replaced section']) {
  test('stale SDK play buttons cannot reach playback after ' + cause, async check => {
    pop(); const gate = h.deferred(); let info = 0;
    f.provider((phase, url) => {
      if (url.pathname.endsWith('/PlaybackInfo')) { info++; return response({ MediaSources: [{ Id: 'source' }] }); }
      return phase === 'resume' ? gate.promise : response(page([]));
    });
    const { tree, p, routes } = ui(); const op = p.load(); await settle();
    const captured = plays(tree)[0]; assert.ok(captured);
    if (cause === 'new account') { h.activate('other'); p.resetAccountState(); }
    if (cause === 'new generation') {
      f.provider(phase => response(page(phase === 'resume' ? [item('watch', 10, 22)] : [])));
      await p.load(); assert.equal(p.resume[0].Id, 'watch');
    }
    gate.resolve(cause === 'authorization failure' ? response({}, 403) : response(page([item('other-item', 9, 90)])));
    await op; await settle();
    const before = f.requests().length, message = p.message;
    captured.attrs.onClick[0](); await settle();
    check(() => { assert.equal(f.requests().length, before); assert.equal(info, 0); assert.deepEqual(routes, []); assert.equal(p.message, message); });
  });
}
test('SDK fresh library control works while a prior generation with identical contents is inert', async check => {
  pop(); A.experience.update(s => { s.offline = true; });
  const { tree, p } = ui(); await p.load(); redraw(tree);
  const old = button(tree, 'view_all').attrs.onClick[0];
  await p.load(); redraw(tree); const live = button(tree, 'view_all').attrs.onClick[0];
  old(); await settle(); const former = [p.tab, p.parentId, p.mode];
  live(); await settle();
  check(() => { assert.deepEqual(former, [1, '', '']); assert.equal(p.parentId, 'lib');
    assert.equal(p.collectionType, 'tvshows'); assert.deepEqual(Array.from(p.items, i => i.Id), ['show']);
    assert.equal(f.requests().length, 0); });
});
test('SDK late PlaybackInfo cannot open a player after another home request denies access', async check => {
  pop(); const info = h.deferred(), next = h.deferred(); let requests = 0;
  f.provider((phase, url) => {
    if (url.pathname.endsWith('/PlaybackInfo')) { ++requests; return info.promise; }
    if (phase === 'nextup') return next.promise;
    return response(page(phase === 'resume' ? [item('live', 14, 7)] : []));
  });
  const { tree, p, routes } = ui(); const op = p.load(); await settle();
  plays(tree)[0].attrs.onClick[0](); await settle();
  next.resolve(response({}, 403)); await op; const message = p.message;
  info.resolve(response({ MediaSources: [{ Id: 'source' }] })); await settle();
  check(() => { assert.equal(requests, 1); assert.equal(p.homeError, 'permission_denied'); assert.equal(p.message, message);
    assert.deepEqual(rows(p), []); assert.deepEqual(routes, []); });
});
test('hide releases four active home requests and leaves a parallel item read alone', async check => {
  const c = client(), slow = h.deferred(), sibling = h.deferred();
  f.provider((phase, url) => url.pathname.endsWith('/Items') ? sibling.promise : phase === 'views' ?
    response(page(Array.from({ length: 6 }, (_, i) => view('lib' + i, 'movies')))) : slow.promise);
  const p = h.page({ tab: 1 }), pending = p.load(), other = c.items(); await settle();
  const active = c.transport.pending.size;
  p.onPageHide(); const busy = p.busy; await settle();
  const remaining = c.transport.pending.size;
  sibling.resolve(response(page([media('sibling')]))); slow.resolve(response(page([])));
  await pending; const result = await other; await settle();
  check(() => {
    assert.equal(active, 5); assert.equal(busy, false); assert.equal(remaining, 1);
    assert.equal(result.Items[0].Id, 'sibling'); assert.equal(f.requests().filter(r => r.phase === 'latest').length, 2);
    assert.equal(c.transport.pending.size, 0);
  });
});
test('cancelled cold home shares negotiation without starting its own data reads', async check => {
  const c = client('10.10.0', true), version = h.deferred();
  f.provider(phase => phase === 'version' ? version.promise : response(page([media('sibling')])));
  const p = h.page({ tab: 1 }), pending = p.load(), other = c.items(); await settle();
  p.aboutToDisappear(); await settle();
  version.resolve(response({ Id: 'server', ProductName: 'Jellyfin Server', Version: '10.10.0' }));
  await pending; const result = await other; await settle();
  check(() => {
    assert.equal(result.Items[0].Id, 'sibling'); assert.deepEqual(f.requests().map(r => r.phase), ['version', 'views']);
    assert.deepEqual(rows(p), []);
  });
});
test('PIN blocks initial home and resumes once after interrupting a shelf retry', async check => {
  const c = client(), slow = h.deferred(); let attempts = 0;
  f.provider(phase => phase !== 'resume' ? response(page([])) : ++attempts === 1 ? fail() :
    attempts === 2 ? slow.promise : response(page([item('fresh', 2, 10)])));
  const p = h.page({ tab: 1, discoveryVisible: true, locked: true });
  AppLock.locked = true; await p.load(); const cold = f.requests().length;
  p.locked = AppLock.locked = false; p.catalogUpdated(); await settle();
  p.homeLoader.retry('resume'); await settle(); const active = c.transport.pending.size;
  p.locked = AppLock.locked = true; p.catalogUpdated(); p.catalogUpdated(); await settle();
  const blocked = [p.busy, c.transport.pending.size];
  p.locked = AppLock.locked = false; p.catalogUpdated(); p.catalogUpdated(); await settle();
  slow.resolve(response({}, 403)); await settle();
  check(() => {
    assert.equal(cold, 0); assert.equal(active, 1); assert.deepEqual(blocked, [false, 0]);
    assert.equal(attempts, 3); assert.deepEqual(rows(p), [['resume', 'fresh']]); assert.equal(p.homeError, '');
  });
});
test('visible home switches to offline cache while its requests are pending', async check => {
  const c = pop(), slow = h.deferred(); f.provider(() => slow.promise);
  const p = h.page({ tab: 1, locked: false, ready: false }); p.onPageShow(); p.ready = true;
  const pending = p.load(); await settle();
  A.experience.update(state => { state.offline = true; }); await settle();
  const switched = [p.offline, p.busy, c.transport.pending.size, rows(p)];
  slow.resolve(response({}, 403)); await pending; await settle(); p.onPageHide();
  check(() => {
    assert.deepEqual(switched, [true, false, 0, expected]); assert.deepEqual(rows(p), expected);
    assert.equal(p.homeError, ''); assert.equal(f.requests().length, 3);
  });
});
test('authorization terminates sibling requests before their late success', async check => {
  const c = client(), slow = h.deferred(); A.local.saveHome(stale);
  f.provider(phase => phase === 'resume' ? response({}, 403) : slow.promise);
  const p = h.page({ tab: 1 }), pending = p.load(); await settle();
  const remaining = c.transport.pending.size;
  slow.resolve(response(page([]))); await pending; await settle();
  check(() => {
    assert.equal(remaining, 0); assert.equal(p.homeError, 'permission_denied'); assert.deepEqual(rows(p), []);
  });
});
for (const field of ['token', 'serverId', 'server']) test('home stops after in-place change of ' + field, async check => {
  const c = client(), slow = h.deferred(); A.local.saveHome(stale);
  f.provider(() => slow.promise);
  const p = h.page({ tab: 1 }), pending = p.load(); await settle();
  c.session[field] = field === 'server' ? 'https://changed.invalid' : 'changed';
  slow.resolve(field === 'serverId' ? response({}, 403) : response(page([item('obsolete', 2, 10)])));
  await pending; await settle();
  check(() => {
    assert.deepEqual(rows(p), [['resume', 'stale']]); assert.equal(p.homeError, '');
    assert.equal(A.local.home()[0].items[0].Id, 'stale'); assert.equal(p.busy, false);
  });
});
test('replacement home uses verified alternate address and discards late errors', async check => {
  const c = client(), old = h.deferred(), fresh = h.deferred();
  const alternate = 'https://backup.invalid';
  c.session.addresses = [c.session.server, alternate];
  f.provider(() => old.promise);
  const p = h.page({ tab: 1 }), first = p.load(); await settle();
  f.provider(phase => phase === 'resume' ? fresh.promise : response(page([])));
  const second = p.load(); await settle(); const active = c.transport.pending.size;
  c.session.server = alternate; fresh.resolve(response(page([item('fresh', 3, 10)])));
  old.resolve(response({}, 403)); await Promise.all([first, second]); await settle();
  check(() => {
    assert.equal(active, 1); assert.deepEqual(rows(p), [['resume', 'fresh']]); assert.equal(p.homeError, '');
  });
});
if (require.main === module) f.run(tests).catch(error => { console.error(error); process.exitCode = 1; });
module.exports = tests;
