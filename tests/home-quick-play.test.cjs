// SDK-built HomeShelf controls and actual playback preparation, with isolated HTTP, router and ShareKit.
const f = require('./home-contract-fixture.cjs');
const { assert, h, A, client, response, strings, settle } = f;
const { render, flat, button } = require('./brand-forms.test.cjs');
const { AppLock } = h.load('service/AppLock.ets');
const labels = new Map(require('../entry/src/main/resources/en_US/element/string.json').string.map(r => [r.name, r.value]));
const system = h.platform.get('@kit.ShareKit').systemShare;
const capability = 'SystemCapability.Collaboration.SystemShare';
const tests = [];
function test(name, run) {
  tests.push({ name, async action(check) {
    const sends = [];
    strings.initializeStrings({ getStringByNameSync(key, ...args) {
      return (labels.get(key) || key).replace(/%[ds]/g, () => String(args.shift()));
    } });
    h.capabilities.add(capability);
    system.SharedData = class { constructor(data) { this.data = data; } };
    system.ShareController = class {
      constructor(data) { this.data = data.data; }
      async show(context) { assert.ok(context); sends.push(this.data); }
    };
    try { await run(check, sends); }
    finally {
      delete system.SharedData; delete system.ShareController; h.capabilities.delete(capability);
      AppLock.locked = false; strings.initializeStrings(h.context.resourceManager);
    }
  } });
}
const ready = () => response({ MediaSources: [{ Id: 'live' }] });
const failure = () => response({ Message: 'private response /private/film' }, 503);
const expected = 'CineIsle · Error report\nPlay\nServer request failed (HTTP 503)';
function home(request, options = {}) {
  const c = client(), reads = [], routes = [];
  const first = { ...f.media('private-film'), UserData: { PlaybackPositionTicks: 80000000 } };
  const second = { ...f.media('next-episode'), Type: 'Episode', SeriesId: 'series', IndexNumber: 2 };
  const sections = [first, second].map((item, n) => {
    const id = n ? 'nextup' : 'resume';
    return { id, kind: id, name: '', libraryId: '', items: [item] };
  });
  f.provider((phase, url) => {
    if (!url.pathname.endsWith('/PlaybackInfo')) return response(f.page([]));
    reads.push(url.pathname.split('/').at(-2));
    return request(reads.length);
  });
  const router = { async pushUrl(route) {
    routes.push(route);
    if (options.push) await options.push();
  } };
  const ui = render('Index', { appService: A, appLock: AppLock, strings, router, realMediaCard: true, ready: true,
    signedIn: true, locked: false, discoveryVisible: true, tab: 1, sessionClient: c, homeSections: sections,
    viewportWidth: options.compact ? 720 : 360, viewportHeight: options.compact ? 320 : 800 }, options.compact ? 2 : 1);
  const p = ui.view;
  function draw() { ui.roots.length = 0; p.initialRender(); return flat(ui.roots); }
  function controls(expectedCount = 2) {
    // Nested SDK list builders run after their enclosing ListItem unwinds.
    const start = ui.childViews.length;
    draw();
    const shelves = ui.childViews.slice(start).filter(v => v.section?.id);
    ui.roots.length = 0;
    for (const shelf of shelves) shelf.initialRender();
    const actions = flat(ui.roots).filter(n => n.type === 'Button' && n.attrs.accessibilityText?.[0] === 'app.string.play');
    assert.equal(actions.length, expectedCount);
    return actions.map(n => n.attrs.onClick[0]);
  }
  const action = key => {
    const control = button(ui, key);
    assert.ok(control, key); return control.attrs.onClick[0];
  };
  function preview() {
    const count = ui.events.length;
    action('error_details')();
    const event = ui.events.slice(count).find(e => ['dialog', 'customDialog'].includes(e[0]));
    assert.ok(event);
    const compact = event[0] === 'customDialog', data = compact ? event[1].data : event[1];
    return { compact, message: data.message, choose: i => compact ? data.choose(i) : data.buttons[i].action() };
  }
  const loading = () => draw().filter(n => n.type === 'Text' && n.args[0] === 'app.string.playback_loading').length;
  const start = async () => { controls()[0](); await settle(); draw(); };
  return { c, p, ui, reads, routes, sections, draw, action, controls, loading, preview, start };
}
for (const index of [0, 1]) test('home keeps the stop acknowledged while preparing card ' + index, async check => {
  const gate = h.deferred(), x = home(() => gate.promise);
  x.controls()[index](); await settle();
  const item = x.sections[index].items[0];
  assert.deepEqual(x.reads, [item.Id]);
  await A.reportPlaybackStop(x.c, item, 60000, 120000, async () => {});
  const pending = A.experience.snapshot().positions;
  gate.resolve(ready()); await settle();
  check(() => {
    assert.deepEqual(pending, []);
    assert.equal(x.routes.length, 1);
    assert.equal(x.routes[0].params.item.Id, item.Id);
    assert.equal(x.routes[0].params.item.UserData.PlaybackPositionTicks, 600000000);
    assert.equal(A.experience.playbackReads.size, 0);
  });
});

function deny(x, index) {
  const sections = structuredClone(x.sections);
  sections[index].items[0].PlayAccess = 'None';
  x.p.showHome(sections);
}
const { NetworkPolicy } = h.load('utils/NetworkOptions.ts');
async function withNetwork(run) {
  const probe = NetworkPolicy.networkAvailable, policy = NetworkPolicy.snapshot();
  NetworkPolicy.networkAvailable = () => true;
  NetworkPolicy.publish({ ...policy, autoCache: true });
  try { await run(); }
  finally { NetworkPolicy.networkAvailable = probe; NetworkPolicy.publish(policy); }
}
for (const index of [0, 1]) {
  const name = index ? 'next episode' : 'resume movie';
  for (const mode of ['disconnected', 'manual']) {
    test(name + ' drops a late stream after ' + mode, check => withNetwork(async () => {
      const gate = h.deferred(), x = home(n => n === 1 ? gate.promise : ready());
      x.controls()[index](); await settle();
      assert.equal(x.reads.length, 1);
      if (mode === 'manual') A.experience.update(s => { s.offline = true; });
      else NetworkPolicy.networkAvailable = () => false;
      gate.resolve(ready()); await settle(); x.draw();
      const blocked = [x.routes.length, x.p.message, x.loading(), !!button(x.ui, 'error_details')];
      NetworkPolicy.networkAvailable = () => true;
      if (mode === 'manual') A.experience.update(s => { s.offline = false; });
      x.controls()[index](); await settle();
      check(() => {
        assert.deepEqual(blocked, [0, labels.get(mode === 'manual' ? 'offline_mode' : 'network_failed'), 0, false]);
        assert.equal(x.reads.length, 2);
        assert.equal(x.routes.length, 1);
        assert.equal(x.routes[0].params.item.Id, x.sections[index].items[0].Id);
      });
    }));
  }
  test(name + ' checks for a local file before requesting playback data when disconnected', check => withNetwork(async () => {
    const x = home(ready);
    let lookups = 0;
    x.c.playbackInfo = async () => { ++lookups; return { MediaSources: [{ Id: 'live' }] }; };
    NetworkPolicy.networkAvailable = () => false;
    x.controls()[index](); await settle(); x.draw();
    check(() => {
      assert.equal(lookups, 0); assert.equal(x.routes.length, 0);
      assert.equal(x.p.message, labels.get('next_not_downloaded'));
      assert.equal(button(x.ui, 'error_details'), undefined);
    });
  }));
}
for (const mode of ['disabled', 'unknown']) {
  test('stream remains available when automatic offline status is ' + mode, check => withNetwork(async () => {
    const x = home(ready);
    NetworkPolicy.publish({ ...NetworkPolicy.snapshot(), autoCache: mode !== 'disabled' });
    NetworkPolicy.networkAvailable = () => { if (mode === 'unknown') throw Error('probe'); return false; };
    await x.start();
    check(() => {
      assert.equal(x.reads.length, 1); assert.equal(x.routes.length, 1);
      assert.equal(x.routes[0].params.item.UserData.PlaybackPositionTicks, 80000000);
    });
  }));
}
for (const status of [401, 403]) {
  test('disconnect does not conceal playback HTTP ' + status, check => withNetwork(async () => {
    const gate = h.deferred(), x = home(() => gate.promise);
    await x.start(); NetworkPolicy.networkAvailable = () => false;
    gate.resolve(response({}, status)); await settle();
    check(() => {
      assert.equal(x.routes.length, 0); assert.equal(x.reads.length, 1);
      assert.equal(x.p.message, labels.get(status === 401 ? 'login_expired' : 'permission_denied'));
    });
  }));
}
test('switching offline during shared version negotiation skips only the stream request', async check => {
  const c = client('10.10.0', true), gate = h.deferred();
  f.provider(phase => phase === 'version' ? gate.promise : ready());
  const pending = f.observed(A.detailPlayback(f.media('cold')));
  await settle();
  A.experience.update(s => { s.offline = true; });
  gate.resolve(response({ Id: 'server', ProductName: 'Jellyfin Server', Version: '10.10.0' }));
  const result = await pending;
  const before = f.requests().map(r => r.phase);
  A.experience.update(s => { s.offline = false; });
  await c.playbackInfo('fresh');
  check(() => {
    assert.deepEqual(before, ['version']); assert.equal(result.error?.message, 'offline_mode_enabled');
    assert.equal(f.requests().length, 2);
    assert.match(f.requests()[1].url.pathname, /fresh\/PlaybackInfo$/);
  });
});
for (const [index, id] of ['resume', 'nextup'].entries()) {
  test(id + ' denies only quick play while keeping detail and the other shelf available', async check => {
    const x = home(ready, { compact: index === 1 });
    const stale = x.controls()[index], row = x.sections[index].items[0];
    deny(x, index);
    const [allowed] = x.controls(1);
    stale(); await settle();
    const before = [x.reads.length, x.routes.length, x.p.message, x.loading()];
    x.p.homeCard(id, false)(row); await settle();
    allowed(); await settle();
    check(() => {
      assert.deepEqual(before, [0, 0, '', 0]);
      assert.deepEqual(x.reads, [x.sections[1 - index].items[0].Id]);
      assert.equal(x.routes.length, 2); assert.equal(x.routes[0].url, 'pages/Detail');
      assert.equal(x.routes[0].params.item.PlayAccess, 'None');
      assert.equal(x.routes[1].url, 'pages/Player');
    });
  });
}
test('revoked next up cannot finish or clear a newer resume request', async check => {
  const old = h.deferred(), next = h.deferred(), x = home(n => n === 1 ? old.promise : next.promise);
  x.controls()[1](); await settle(); deny(x, 1);
  const released = x.loading();
  x.controls(1)[0](); await settle();
  old.resolve(ready()); await settle();
  const during = [x.loading(), x.routes.length];
  next.resolve(ready()); await settle();
  check(() => {
    assert.equal(released, 0); assert.deepEqual(during, [1, 0]);
    assert.deepEqual(x.reads, ['next-episode', 'private-film']);
    assert.equal(x.routes.length, 1); assert.equal(x.routes[0].params.item.Id, 'private-film');
  });
});
test('only the first tap starts playback across shelves, through router completion', async check => {
  const pending = h.deferred(), navigation = h.deferred();
  const x = home(() => pending.promise, { push: () => navigation.promise });
  const [one, two] = x.controls();
  one(); one(); two(); await settle();
  const before = [x.loading(), x.reads.length, x.routes.length, x.p.busy];
  pending.resolve(ready()); await settle(); two(); await settle();
  const during = [x.loading(), x.reads.length, x.routes.length];
  navigation.resolve(); await settle();
  const after = x.loading();
  two(); await settle();
  check(() => {
    assert.deepEqual(before, [1, 1, 0, false]); assert.deepEqual(during, [1, 1, 1]);
    assert.equal(after, 0); assert.deepEqual(x.reads, ['private-film', 'next-episode']);
    assert.deepEqual(x.routes.map(r => r.params.item.Id), x.reads);
    assert.equal(x.routes[0].params.item.UserData.PlaybackPositionTicks, 80000000);
  });
});
for (const compact of [false, true]) test('HTTP 503 shares exactly the preview without replay, compact=' + compact, async (check, sends) => {
  const x = home(failure, { compact });
  await x.start();
  const cancelled = x.preview();
  await cancelled.choose(0); await cancelled.choose(1); await settle();
  const dismissed = sends.length;
  const dialog = x.preview(); await dialog.choose(1); await dialog.choose(1); await settle();
  check(() => {
    assert.equal(dismissed, 0); assert.equal(dialog.compact, compact);
    assert.equal(dialog.message, expected); assert.deepEqual(sends, [{ utd: 'general.plain-text', content: expected }]);
    assert.deepEqual(x.reads, ['private-film']); assert.equal(f.requests().length, 1); assert.equal(x.routes.length, 0);
    assert.equal(x.p.message, 'Server request failed (HTTP 503)'); assert.ok(button(x.ui, 'retry'));
    assert.ok(x.ui.events.some(e => e[0] === 'scroll' && e[1].yOffset === 0));
    assert.equal(x.loading(), 0);
  });
});
test('retry uses current progress, ignores double taps and expires the first dialog', async (check, sends) => {
  const x = home(n => n === 1 ? failure() : ready()); await x.start();
  const old = x.preview(), retry = x.action('retry');
  const row = { ...x.sections[0].items[0], UserData: { PlaybackPositionTicks: 140000000 } };
  x.p.showHome([{ ...x.sections[0], items: [row] }, x.sections[1]]);
  retry(); retry(); await settle(); x.draw();
  await old.choose(1); await settle();
  check(() => {
    assert.deepEqual(x.reads, ['private-film', 'private-film']); assert.equal(sends.length, 0);
    assert.equal(x.routes.length, 1); assert.equal(x.routes[0].params.item.UserData.PlaybackPositionTicks, 140000000);
    assert.equal(x.p.message, ''); assert.equal(button(x.ui, 'error_details'), undefined);
  });
});
test('old controls stay invalid when the next failure has the same text', async (check, sends) => {
  const x = home(failure); await x.start();
  const preview = x.preview(), retry = x.action('retry'), details = x.action('error_details');
  retry(); await settle(); x.draw();
  const count = x.ui.events.length;
  retry(); details(); await preview.choose(1); await settle();
  check(() => {
    assert.equal(x.ui.events.length, count); assert.equal(sends.length, 0);
    assert.equal(x.reads.length, 2); assert.ok(button(x.ui, 'retry'));
  });
});
const changes = {
  return: x => { x.p.onPageHide(); x.p.discoveryVisible = true; },
  lock: x => { x.p.locked = true; x.p.catalogUpdated(); x.p.locked = false; },
  search: x => { x.p.toggleSearch(); x.p.toggleSearch(); },
  account: x => { h.activate('different'); },
  refresh: async x => { await x.p.load(); x.p.showHome(x.sections); },
  removal: x => { x.p.showHome([x.sections[1]]); x.p.showHome(x.sections); },
  revocation: x => { deny(x, 0); x.p.showHome(x.sections); },
  cached: x => { x.p.usingCache = true; x.p.showHome(x.sections); }
};
for (const [reason, change] of Object.entries(changes)) {
  test('late successful preparation cannot navigate after ' + reason, async check => {
    const gate = h.deferred(), x = home(() => gate.promise); await x.start();
    assert.equal(x.reads.length, 1); await change(x); gate.resolve(ready()); await settle(); x.draw();
    check(() => {
      assert.equal(x.routes.length, 0); assert.equal(x.p.message, ''); assert.equal(x.loading(), 0);
      assert.equal(button(x.ui, 'error_details'), undefined);
    });
  });
  test('expired retry and share are inert after ' + reason, async (check, sends) => {
    const x = home(failure); await x.start();
    const preview = x.preview(), retry = x.action('retry'), details = x.action('error_details');
    await change(x); await settle();
    const count = x.ui.events.length;
    retry(); details(); await preview.choose(1); await settle();
    check(() => {
      assert.equal(sends.length, 0); assert.equal(x.reads.length, 1); assert.equal(x.routes.length, 0);
      assert.equal(x.ui.events.length, count);
    });
  });
}
test('revoking a card releases its pending HTTP read before the delayed response', async check => {
  const gate = h.deferred(), x = home(() => gate.promise);
  let settled = false;
  const old = x.p.quickPlay(x.sections[0].items[0], 'resume').then(() => { settled = true; });
  await settle();
  deny(x, 0); await settle();
  const early = settled;
  gate.resolve(ready()); await old;
  check(() => {
    assert.equal(early, true); assert.deepEqual(x.reads, ['private-film']);
    assert.equal(x.routes.length, 0); assert.equal(x.p.message, ''); assert.equal(x.loading(), 0);
  });
});
test('previous failure cannot unlock or replace a newer pending request', async check => {
  const old = h.deferred(), latest = h.deferred();
  const x = home(n => n === 1 ? old.promise : latest.promise);
  const [one, two] = x.controls();
  one(); await settle(); changes.lock(x); two(); await settle();
  old.resolve(failure()); await settle(); one(); await settle();
  const during = [x.loading(), x.p.message, x.reads.length];
  latest.resolve(ready()); await settle();
  check(() => {
    assert.deepEqual(during, [1, '', 2]); assert.deepEqual(x.reads, ['private-film', 'next-episode']);
    assert.equal(x.routes.length, 1); assert.equal(x.routes[0].params.item.Id, 'next-episode');
    assert.equal(x.loading(), 0);
  });
});
test('a progressive update to a different shelf keeps the live request and busy state', async check => {
  const pending = h.deferred(), x = home(() => pending.promise);
  x.p.busy = true; x.p.usingCache = true;
  x.p.homeLoader = { isCached: id => id === 'nextup' };
  await x.start();
  x.p.showHome([structuredClone(x.sections[0])]);
  pending.resolve(ready()); await settle();
  check(() => {
    assert.equal(x.p.busy, true); assert.equal(x.p.usingCache, true);
    assert.equal(x.routes.length, 1); assert.equal(x.loading(), 0); assert.equal(x.reads.length, 1);
  });
});
test('routing failure stays local, releases the guard and never leaks the raw error', async check => {
  let calls = 0;
  const x = home(ready, { push: async () => { if (++calls === 1) throw Error('private path'); } });
  await x.start();
  const before = [x.p.message, x.loading(), !!button(x.ui, 'error_details')];
  await x.start();
  check(() => {
    assert.deepEqual(before, [labels.get('read_error_unknown'), 0, false]);
    assert.equal(calls, 2); assert.equal(x.p.message, '');
  });
});
for (const kind of ['offline', 'permission', 'unavailable', 'unknown']) {
  test(kind + ' result uses the safe matching recovery action', async check => {
    const x = home(() => response({ MediaSources: [] }));
    if (kind === 'offline') x.p.offline = true;
    if (kind === 'permission') x.c.playbackInfo = async () => { throw Error('permission_denied'); };
    if (kind === 'unknown') x.c.playbackInfo = async () => { throw Error('private raw address'); };
    await x.start();
    const summary = { offline: 'next_not_downloaded', permission: 'permission_denied',
      unavailable: 'no_media_source', unknown: 'read_error_unknown' }[kind];
    const shareable = kind === 'unknown' || kind === 'unavailable';
    const preview = shareable ? x.preview().message : '';
    check(() => {
      assert.equal(x.p.message, labels.get(summary)); assert.equal(x.routes.length, 0);
      assert.equal(x.reads.length, kind === 'unavailable' ? 1 : 0);
      assert.equal(!!button(x.ui, 'error_details'), shareable); assert.equal(!!button(x.ui, 'retry'), shareable);
      if (shareable) assert.equal(preview, 'CineIsle · Error report\nPlay\n' + labels.get(summary));
    });
  });
}
for (const status of [401, 403]) {
  test('HTTP ' + status + ' from playback keeps the access message private', async check => {
    const x = home(() => response({ Message: 'private cause' }, status));
    await x.start();
    check(() => {
      assert.equal(x.p.message, labels.get(status === 401 ? 'login_expired' : 'permission_denied'));
      assert.equal(button(x.ui, 'retry'), undefined); assert.equal(button(x.ui, 'error_details'), undefined);
      assert.deepEqual(x.reads, ['private-film']); assert.equal(x.routes.length, 0); assert.equal(x.loading(), 0);
    });
  });
}
test('playback retry leaves an independent failed shelf intact', async check => {
  const x = home(ready);
  let info = 0, next = 0;
  f.provider((phase, url) => {
    if (url.pathname.endsWith('/PlaybackInfo')) return ++info === 1 ? failure() : ready();
    if (phase === 'nextup') { ++next; return response({}, 429); }
    return response(f.page(phase === 'resume' ? x.sections[0].items : []));
  });
  await x.p.load();
  const shelf = x.p.homeFailures[0];
  x.p.homeCard('resume', true)(x.sections[0].items[0]); await settle(); x.draw();
  const first = x.preview(); await first.choose(0);
  x.action('retry')(); await settle(); x.draw();
  const second = x.preview(); await second.choose(0);
  check(() => {
    assert.equal(first.message, expected); assert.match(second.message, /HTTP 429/);
    assert.equal(x.p.homeFailures[0], shelf); assert.equal(shelf.id, 'nextup');
    assert.equal(info, 2); assert.equal(next, 1); assert.equal(x.routes.length, 1);
  });
});
f.run(tests).catch(error => { console.error(error); process.exitCode = 1; });
