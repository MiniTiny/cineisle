// Exercise the real detail service and HTTP mapper with isolated accounts and controlled responses.
const f = require('./catalog-contract-fixture.cjs').make('detail-cache-fallback');
const { h, A, assert, page, response, observed, settle } = f;
const sdk = require('./brand-forms.test.cjs');
const data = h.load('service/DetailData.ets');
const { NetworkOptions, NetworkPolicy } = h.load('utils/NetworkOptions.ts');
const { AppFailure } = h.load('utils/Failures.ts');
const show = { Id: 'show', Name: 'Stored show', Type: 'Series' };
const season = { Id: 'one', Name: 'Stored season', Type: 'Season', SeriesId: 'show', IndexNumber: 1 };
const episode = { Id: 'e1', Name: 'Stored episode', Type: 'Episode', SeriesId: 'show', SeasonId: 'one',
  IndexNumber: 1, ParentIndexNumber: 1, CanDownload: true };
const tests = [];
function test(name, run) {
  tests.push({ name, action: async check => {
    NetworkPolicy.publish(new NetworkOptions());
    try { await run(check); } finally { NetworkPolicy.networkAvailable = undefined; NetworkPolicy.publish(new NetworkOptions()); }
  } });
}
function setup(autoCache = true) {
  const options = new NetworkOptions();
  options.autoCache = autoCache;
  NetworkPolicy.publish(options);
  const client = f.client();
  A.snapshot = h.snapshot(structuredClone([show, season, episode]));
  return client;
}
function online(parent, children, next = () => response(page([]))) {
  f.provider(url => {
    if (url.pathname.endsWith('/Items/' + parent.Id)) return response({ ...parent, Name: 'Fresh' });
    if (url.pathname.endsWith(parent === show ? '/Seasons' : '/Episodes')) return children();
    if (url.pathname.endsWith('/NextUp')) return next();
    assert.fail('Unexpected detail request');
  });
}
const calls = () => f.requests().map(r => r.url.pathname.split('/').at(-1));
const ids = list => list.map(item => item.Id);
const load = (client, parent) => data.loadDetail(client, parent.Id);

test('season skips unlinked episodes without hiding valid siblings', async check => {
  const client = setup();
  online(season, () => response(page([
    { ...episode, Id: 'e3', IndexNumber: 3, PlayAccess: 'None' },
    { ...episode, Id: 'orphan', SeriesId: null }, { ...episode, Id: 'unknown', SeasonId: undefined },
    { ...episode, Id: 'blank', SeriesId: '' }, episode
  ])));
  const detail = await load(client, season);
  check(() => {
    assert.equal(detail.warning, '');
    assert.deepEqual(ids(detail.children), ['e1', 'e3']);
    assert.equal(detail.children[1].PlayAccess, 'None');
    assert.deepEqual(calls(), ['one', 'Episodes']);
  });
});

for (const [name, extra] of [
  ['duplicate before filtering', { Id: 'e1', SeasonId: null }],
  ['foreign season', { SeriesId: null, SeasonId: 'other' }],
  ['foreign series', { SeriesId: 'other', SeasonId: null }],
  ['wrong type', { Type: 'Movie', SeasonId: null }]
]) test('incomplete season still rejects ' + name, async check => {
  const client = setup();
  online(season, () => response(page([episode, { ...episode, Id: 'e2', ...extra }])));
  const detail = await load(client, season);
  check(() => {
    assert.ok(detail.warning);
    assert.deepEqual(detail.children, []);
  });
});

for (const [parent, child, endpoint] of [[show, season, 'Seasons'], [season, episode, 'Episodes']]) {
  const expected = parent === show ? ['show', 'Seasons', 'NextUp'] : ['one', 'Episodes'];
  for (const status of [400, 401, 403, 404, 408, 429, 499, 500, 503, 599]) {
    test(endpoint + ' HTTP ' + status, async check => {
      const client = setup();
      online(parent, () => response({}, status));
      const { value, error } = await observed(load(client, parent));
      check(() => {
        if (status === 401 || status === 403) {
          assert.equal(error?.failureCode, status === 401 ? 'login_expired' : 'permission_denied');
          assert.deepEqual(calls(), [parent.Id, endpoint]);
          return;
        }
        assert.ifError(error);
        assert.equal(value.item.Name, 'Fresh');
        assert.equal(value.offline, false);
        assert.ok(value.warning);
        assert.deepEqual(ids(value.children), status >= 500 ? [child.Id] : []);
        assert.deepEqual(calls(), expected);
      });
    });
  }
  for (const [name, fault, recover] of [
    ['transport timeout', new AppFailure('network_failed', 'network'), true],
    ['legacy connection', Error('ECONNRESET'), true],
    ['legacy response', Error('HTTP 408'), false],
    ['status-bearing error', Object.assign(Error('timeout'), { status: 408 }), false],
    ['cancel', Error('request_cancelled'), false],
    ['disk', new AppFailure('read_failed', 'storage', 'network timeout'), false],
    ['bad response', new AppFailure('invalid', 'response', 'network timeout'), false]
  ]) test(endpoint + ' ' + name, async check => {
    const client = setup();
    online(parent, () => assert.fail('unexpected request'));
    client.children = async () => { throw fault; };
    const detail = await load(client, parent);
    check(() => {
      assert.deepEqual(ids(detail.children), recover ? [child.Id] : []);
      assert.equal(detail.item.Name, 'Fresh');
      assert.ok(detail.warning);
      assert.deepEqual(calls(), expected.filter(n => n !== endpoint));
    });
  });
  for (const [name, result] of [
    ['empty', page([])], ['missing Items', {}], ['invalid DTO', page([null])],
    ['wrong parent', page([{ ...child, SeriesId: 'other' }])],
    ['repeated row', page([child, child])],
    ['repeated UUID', page([{ ...child, Id: 'abcdef01000000000000000000000001' },
      { ...child, Id: 'ABCDEF01-0000-0000-0000-000000000001' }])]
  ]) test(endpoint + ' ' + name, async check => {
    const client = setup();
    online(parent, () => response(result));
    const detail = await load(client, parent);
    check(() => {
      assert.deepEqual(ids(detail.children), []);
      assert.equal(detail.item.Name, 'Fresh');
      assert.equal(!!detail.warning, name !== 'empty');
      assert.deepEqual(calls(), expected);
    });
  });
  test(endpoint + ' disabled automatic fallback still allows manual offline', async check => {
    const client = setup(false);
    online(parent, () => response({}, 503));
    const first = await load(client, parent);
    A.experience.update(s => { s.offline = true; });
    const offline = await load(client, parent);
    check(() => {
      assert.ok(first.warning);
      assert.deepEqual(first.children, []);
      assert.deepEqual(ids(offline.children), [child.Id]);
      assert.equal(offline.offline, true);
      assert.equal(offline.warning, '');
      assert.deepEqual(calls(), expected);
    });
  });
}

for (const status of [404, 408, 429, 503]) test('parent detail HTTP ' + status, async check => {
  const client = setup();
  f.provider(() => response({}, status));
  const { value, error } = await observed(load(client, show));
  check(() => {
    if (status === 503) {
      assert.ifError(error);
      assert.ok(value.offline && value.warning);
      assert.deepEqual(ids(value.children), ['one']);
    } else {
      assert.equal(error?.status, status);
      assert.equal(value, undefined);
    }
    assert.deepEqual(calls(), ['show']);
  });
});
test('a rejected season list leaves a valid online NextUp visible', async check => {
  const client = setup();
  online(show, () => response({}, 404), () => response(page([{ ...episode, Id: 'live' }])));
  const detail = await load(client, show);
  check(() => {
    assert.deepEqual(detail.children, []);
    assert.equal(detail.nextUp.Id, 'live');
    assert.ok(detail.warning);
    assert.deepEqual(calls(), ['show', 'Seasons', 'NextUp']);
  });
});
test('connection fallback can list downloads without a synchronized catalog', async check => {
  const client = setup();
  A.snapshot.items = [];
  A.snapshot.syncedAt = 0;
  A.downloads = [{ id: episode.Id, item: episode, state: 'complete' },
    { id: 'queued', item: { ...episode, Id: 'queued' }, state: 'queued' }];
  online(season, () => response({}, 503));
  const detail = await load(client, season);
  check(() => {
    assert.deepEqual(ids(detail.children), ['e1']);
    assert.equal(detail.item.Name, 'Fresh');
    assert.ok(detail.warning);
    assert.equal(A.snapshot.items.length, 0);
  });
});
test('a cached episode from another series cannot populate the live season', async check => {
  const client = setup();
  A.snapshot.items.push({ ...episode, Id: 'sibling', SeriesId: 'other' });
  online(season, () => response({}, 503));
  const detail = await load(client, season);
  check(() => { assert.deepEqual(ids(detail.children), ['e1']); });
});
function deferred() {
  let resolve;
  const promise = new Promise(done => { resolve = done; });
  return { resolve, promise };
}
for (const code of [403, 503]) test('account switch during child HTTP ' + code, async check => {
  const client = setup(), request = deferred(), started = deferred();
  online(show, () => { started.resolve(); return request.promise; });
  const result = observed(load(client, show));
  await started.promise;
  h.activate('b');
  A.snapshot = h.snapshot([{ ...season, Id: 'private' }]);
  request.resolve(response({}, code));
  const { error, value } = await result;
  check(() => {
    assert.equal(error?.message, 'login_required');
    assert.equal(value, undefined);
    assert.deepEqual(calls(), ['show', 'Seasons']);
    assert.deepEqual(ids(A.snapshot.items), ['private']);
  });
});
async function openSeason() {
  const routes = [];
  const ui = sdk.render('Detail', { item: season, busy: false, loaded: false, realMediaCard: true,
    appService: A, detailData: data, router: { getParams: () => ({ item: season }),
      pushUrl: async route => routes.push(route), back: () => routes.push('back') } });
  await ui.view.aboutToAppear();
  ui.roots.length = 0;
  ui.view.initialRender();
  return { ui, routes, view: ui.view };
}
test('a rejected refresh invalidates the previous child action and batch selection', async check => {
  setup();
  online(season, () => response(page([episode])));
  const { ui, view, routes } = await openSeason();
  const card = ui.childViews.findLast(v => v.item?.Type === 'Episode' && typeof v.onSelect === 'function');
  assert.ok(card);
  view.selectingEpisodes = true;
  view.selectedEpisodes = [episode.Id];
  online(season, () => response({}, 408));
  await view.refresh();
  const state = { children: ids(view.children), selected: [...view.selectedEpisodes], selecting: view.selectingEpisodes,
    loaded: view.loaded, warning: !!view.message, cached: view.usingCache };
  card.onSelect(card.item);
  await settle();
  online(season, () => response(page([episode])));
  await view.refresh();
  check(() => {
    assert.deepEqual(state, { children: [], selected: [], selecting: false, loaded: true, warning: true, cached: false });
    assert.deepEqual(routes, []);
    assert.deepEqual(ids(view.children), ['e1']);
    assert.equal(view.message, '');
    assert.deepEqual([...view.selectedEpisodes], []);
  });
});
test('a late connection failure cannot replace a newer live list', async check => {
  setup();
  online(season, () => response(page([episode])));
  const { view } = await openSeason();
  const request = deferred(), started = deferred();
  online(season, () => { started.resolve(); return request.promise; });
  const late = view.refresh();
  await started.promise;
  online(season, () => response(page([{ ...episode, Id: 'new' }])));
  await view.refresh();
  request.resolve(response({}, 503));
  await late;
  check(() => {
    assert.deepEqual(ids(view.children), ['new']);
    assert.equal(view.message, '');
    assert.equal(view.busy, false);
    assert.deepEqual(calls(), ['one', 'Episodes', 'one', 'Episodes', 'one', 'Episodes']);
  });
});
for (const parent of [show, season, episode]) test('disconnected detail ' + parent.Type, async check => {
  const client = setup();
  const original = client.detail;
  let attempts = 0;
  client.detail = (...args) => { attempts++; return original.apply(client, args); };
  NetworkPolicy.networkAvailable = () => false;
  const cached = await load(client, parent);
  const before = attempts;
  NetworkPolicy.networkAvailable = () => true;
  online(parent, () => response(page([])));
  const fresh = await load(client, parent);
  check(() => {
    assert.equal(before, 0);
    assert.equal(cached.warning, '');
    assert.equal(cached.offline, true);
    assert.equal(cached.item.Name, parent.Name);
    assert.deepEqual(ids(cached.children), parent === show ? ['one'] : parent === season ? ['e1'] : []);
    assert.equal(fresh.item.Name, 'Fresh');
    assert.equal(fresh.offline, false);
    assert.equal(attempts, 1);
    assert.equal(A.experience.snapshot().offline, false);
  });
});
for (const mode of ['disabled', 'unknown', 'probe failed']) test('detail reads online when ' + mode, async check => {
  const client = setup(mode !== 'disabled');
  NetworkPolicy.networkAvailable = mode === 'unknown' ? undefined : () => {
    if (mode === 'probe failed') throw Error('no signal');
    return false;
  };
  online(season, () => response(page([])));
  const result = await load(client, season);
  check(() => {
    assert.equal(result.item.Name, 'Fresh');
    assert.deepEqual(calls(), ['one', 'Episodes']);
  });
});
test('disconnected detail miss keeps the network error and permits online recovery', async check => {
  const client = setup();
  A.snapshot = h.snapshot([]);
  NetworkPolicy.networkAvailable = () => false;
  const { error } = await observed(load(client, season));
  NetworkPolicy.networkAvailable = () => true;
  online(season, () => response(page([])));
  const result = await load(client, season);
  check(() => {
    assert.equal(error?.failureCode, 'network_failed');
    assert.equal(result.item.Name, 'Fresh');
    assert.deepEqual(calls(), ['one', 'Episodes']);
  });
});
for (const code of [401, 403]) test('disconnected detail retry keeps prior denial ' + code, async check => {
  setup();
  f.provider(() => response({}, code));
  const { view } = await openSeason();
  assert.equal(view.authorizationFailed, true);
  NetworkPolicy.networkAvailable = () => false;
  await view.refresh();
  const denied = [view.authorizationFailed, view.loaded, view.children.length, view.usingCache];
  NetworkPolicy.networkAvailable = () => true;
  online(season, () => response(page([episode])));
  await view.refresh();
  check(() => {
    assert.deepEqual(denied, [true, false, 0, false]);
    assert.equal(view.authorizationFailed, false);
    assert.equal(view.item.Name, 'Fresh');
    assert.deepEqual(calls(), ['one', 'one', 'Episodes']);
  });
});
if (require.main === module) f.run(tests).catch(error => { console.error(error); process.exitCode = 1; });
module.exports = tests;
