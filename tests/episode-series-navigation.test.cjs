// Actual SDK builders/callbacks plus the real client, detail loader and isolated LocalStore.
const f = require('./catalog-contract-fixture.cjs').make('episode-series-navigation');
const { assert, h, A, client, response, page } = f;
const { episodeSeriesTarget } = h.load('utils/DetailPresentation.ets');
const { loadDetail } = h.load('service/DetailData.ets');
const { Detail } = h.load('pages/Detail.ets');
const tests = [], test = (name, action) => tests.push({ name, action });
const episode = (extra = {}) => ({ Id: 'episode-1', Name: 'Episode', Type: 'Episode', SeriesId: 'series-1', SeriesName: 'Parent series', ...extra });
const series = { Id: 'series-1', Name: 'Parent series', Type: 'Series' };
const season = { Id: 'season-1', Name: 'Season 1', Type: 'Season', SeriesId: 'series-1', IndexNumber: 1 };
const plain = value => JSON.parse(JSON.stringify(value));
const routes = value => value.events.filter(event => event[0] === 'route');
function render(extra = {}, scale = 1) {
  const value = f.trace().call('ui-render', () => require('./brand-forms.test.cjs').render('Detail', {
    loaded: true, busy: false, item: episode(), ...extra
  }, scale));
  value.AppService.unsubscribeDownloads = handler => value.events.push(['unsubscribeDownloads', handler]);
  return value;
}
function parentButton(value) {
  return require('./brand-forms.test.cjs').flat(value.roots).find(node => node.type === 'Button' &&
    ['Parent series', 'app.string.media_series'].includes(node.attrs.accessibilityText?.[0]));
}
function actualPage(c, extra = {}) {
  return Object.assign(new Detail(), { item: episode(), loaded: true, busy: false, locked: false, pageClient: c, visible: true, ...extra });
}

test('parent target carries only the series identity and keeps episode state intact', async check => {
  const item = episode({ UserData: { Played: true, PlaybackPositionTicks: 123 }, MediaSources: [{ Id: 'episode-source' }], CanDelete: true });
  const before = plain(item), target = episodeSeriesTarget(item);
  check(() => { assert.deepEqual(target, series); assert.deepEqual(item, before); assert.notEqual(target, item); });
});
for (const id of [undefined, null, '', ' ', 'series/one', '../series', 'series?x=1', 'series#x', 'series\\one', 'series\n', '剧集', 17, {}, 'episode-1']) {
  test('invalid parent identity has no route: ' + JSON.stringify(id), async check => check(() => {
    assert.equal(episodeSeriesTarget(episode({ SeriesId: id })), undefined);
  }));
}
for (const type of ['Movie', 'Season', 'Series', 'Person', '']) {
  test('parent navigation is an Episode action, not ' + type, async check => check(() => {
    assert.equal(episodeSeriesTarget(episode({ Type: type })), undefined);
  }));
}
test('missing source item has no parent target', async check => check(() => assert.equal(episodeSeriesTarget(null), undefined)));
for (const name of [undefined, null, '', ' \t ', 17, {}]) {
  test('missing or malformed parent name retains a valid identity: ' + JSON.stringify(name), async check => check(() => {
    assert.deepEqual(episodeSeriesTarget(episode({ SeriesName: name })), { Id: 'series-1', Name: '', Type: 'Series' });
  }));
}
for (const scale of [1, 2]) test('actual SDK series button opens the parent identity at font scale ' + scale, async check => {
  const value = render({}, scale), button = parentButton(value);
  check(() => { assert.ok(button); assert.equal(button.attrs.enabled[0], true); assert.equal(button.attrs.width[0], '100%'); });
  await button.attrs.onClick[0]();
  check(() => { assert.deepEqual(plain(routes(value)), [['route', 'pages/Detail', { item: series }]]); assert.equal(value.view.busy, false); });
});
test('unnamed parent uses the existing series resource for button and route caption', async check => {
  const value = render({ item: episode({ SeriesName: undefined }) }), button = parentButton(value);
  check(() => assert.ok(button)); await button.attrs.onClick[0]();
  check(() => assert.deepEqual(plain(routes(value)[0][2].item), { Id: 'series-1', Name: 'media_series', Type: 'Series' }));
});
for (const extra of [{ Type: 'Movie' }, { Type: 'Season' }, { SeriesId: '' }, { SeriesId: 'episode-1' }]) {
  test('SDK omits an unavailable parent action: ' + JSON.stringify(extra), async check => {
    const value = render({ item: episode(extra) }); check(() => assert.equal(parentButton(value), undefined));
  });
}
for (const flag of ['busy', 'deleted']) test('SDK disables the parent action while ' + flag, async check => {
  const value = render({ [flag]: true }); check(() => assert.equal(parentButton(value).attrs.enabled[0], false));
});
test('SDK disables the parent action before detail data is loaded', async check => {
  const value = render({ loaded: false }); check(() => assert.equal(parentButton(value).attrs.enabled[0], false));
});
test('PIN page renders no parent button', async check => {
  const value = render({ locked: true }); check(() => assert.equal(parentButton(value), undefined));
});
for (const change of ['hide', 'loading', 'deleted', 'PIN', 'permit', 'account', 'owner', 'unloaded', 'parent']) {
  test('captured SDK callback rechecks current ownership after ' + change, async check => {
    const value = render(), click = parentButton(value).attrs.onClick[0]; value.view.message = 'keep feedback';
    if (change === 'hide') value.view.onPageHide();
    if (change === 'loading') value.view.busy = true;
    if (change === 'deleted') value.view.deleted = true;
    if (change === 'PIN') value.view.locked = true;
    if (change === 'permit') value.AppLock.permit = () => false;
    if (change === 'account') value.AppService.client = { session: { userId: 'other' } };
    if (change === 'owner') value.view.pageClient = undefined;
    if (change === 'unloaded') value.view.loaded = false;
    if (change === 'parent') value.view.item = episode({ SeriesId: '' });
    await click(); check(() => { assert.equal(routes(value).length, 0); assert.equal(value.view.message, 'keep feedback'); });
  });
}
test('pending router request prevents duplicate parent pushes and releases busy on completion', async check => {
  const c = client(), value = actualPage(c), router = h.platform.get('@ohos.router'), original = router.pushUrl, pending = h.deferred(); let calls = 0;
  router.pushUrl = () => { ++calls; return pending.promise; };
  try {
    const first = value.openSeries(); await value.openSeries();
    const during = { calls, busy: value.busy };
    pending.resolve(); await first;
    check(() => { assert.equal(during.calls, 1); assert.equal(during.busy, true); assert.equal(value.busy, false); });
  } finally { router.pushUrl = original; }
});
test('router failure keeps the episode and exposes feedback without leaving it busy', async check => {
  const c = client(), value = actualPage(c), router = h.platform.get('@ohos.router'), original = router.pushUrl;
  router.pushUrl = async () => { throw Error('router unavailable'); };
  try { await value.openSeries(); check(() => { assert.equal(value.item.Id, 'episode-1'); assert.equal(value.busy, false); assert.ok(value.message); }); }
  finally { router.pushUrl = original; }
});
for (const change of ['hide', 'generation', 'account']) test('late router rejection cannot overwrite a newer owner after ' + change, async check => {
  const c = client(), value = actualPage(c), router = h.platform.get('@ohos.router'), original = router.pushUrl, pending = h.deferred();
  router.pushUrl = () => pending.promise;
  try {
    const first = value.openSeries();
    if (change === 'hide') value.onPageHide();
    if (change === 'generation') ++value.generation;
    if (change === 'account') h.activate('b');
    value.message = 'new owner feedback'; value.busy = true;
    pending.reject(Error('late router error')); await first;
    check(() => { assert.equal(value.message, 'new owner feedback'); assert.equal(value.busy, true); });
  } finally { router.pushUrl = original; }
});
test('PIN during a router request suppresses late feedback but releases its current busy state', async check => {
  const c = client(), value = actualPage(c), router = h.platform.get('@ohos.router'), original = router.pushUrl, pending = h.deferred();
  router.pushUrl = () => pending.promise;
  try {
    const first = value.openSeries(); value.locked = true; value.message = 'protected'; pending.reject(Error('late router error')); await first;
    check(() => { assert.equal(value.message, 'protected'); assert.equal(value.busy, false); });
  } finally { router.pushUrl = original; }
});
for (const version of ['10.8.13', '10.10.0']) test('actual SDK target loads the parent series, scoped seasons and next-up on ' + version, async check => {
  const c = client(version);
  const itemPath = version === '10.8.13' ? '/jellyfin/Users/a/Items/series-1' : '/jellyfin/Items/series-1';
  f.provider(url => {
    if (url.pathname === itemPath) {
      assert.equal(url.searchParams.get('userId'), version === '10.8.13' ? null : 'a');
      return response(series);
    }
    if (url.pathname.endsWith('/Shows/series-1/Seasons')) return response(page([season]));
    if (url.pathname.endsWith('/Shows/NextUp')) return response(page([]));
    throw Error('Unexpected parent navigation request: ' + url.pathname);
  });
  const value = render(); await parentButton(value).attrs.onClick[0](); const target = routes(value)[0][2].item;
  const result = await loadDetail(c, target.Id);
  check(() => { assert.equal(result.item.Id, 'series-1'); assert.equal(result.item.Type, 'Series'); assert.deepEqual(Array.from(result.children, item => item.Id), ['season-1']); assert.equal(result.offline, false); assert.equal(f.requests().length, 3); assert.ok(f.requests().every(r => r.options.method === 'GET')); });
});
test('real persisted offline item retains its parent and opens cached series without HTTP', async check => {
  const c = client(); A.local.saveSnapshot(h.snapshot([episode(), series, season])); A.snapshot = A.local.snapshot();
  A.experience.update(state => { state.offline = true; });
  const stored = A.snapshot.items.find(item => item.Id === 'episode-1'), value = render({ item: stored, usingCache: true });
  await parentButton(value).attrs.onClick[0](); const result = await loadDetail(c, routes(value)[0][2].item.Id);
  check(() => { assert.equal(stored.SeriesName, 'Parent series'); assert.equal(result.item.Id, 'series-1'); assert.equal(result.offline, true); assert.deepEqual(Array.from(result.children, item => item.Id), ['season-1']); assert.equal(f.requests().length, 0); });
});
test('uncached offline parent reaches the existing explicit detail error without HTTP or fake seasons', async check => {
  client(); A.snapshot = h.snapshot([episode()]); A.experience.update(state => { state.offline = true; });
  const value = render({ usingCache: true }); await parentButton(value).attrs.onClick[0](); h.setRoute(routes(value)[0][2]);
  const destination = Object.assign(new Detail(), { locked: false }); await destination.aboutToAppear();
  check(() => { assert.equal(destination.loaded, false); assert.equal(destination.children.length, 0); assert.match(destination.message, /offline_detail_missing/); assert.equal(f.requests().length, 0); });
});
test('a forbidden parent request never becomes a successful cached parent', async check => {
  const c = client(); A.snapshot = h.snapshot([series, season]); f.provider(() => response({}, 403));
  const result = await f.observed(loadDetail(c, 'series-1'));
  check(() => { assert.equal(result.error?.message, 'permission_denied'); assert.equal(result.value, undefined); assert.equal(f.requests().length, 1); });
});
test('an old account cannot load the parent or consume a cached series after switching account', async check => {
  const c = client(); A.snapshot = h.snapshot([series, season]); h.activate('b');
  const result = await f.observed(loadDetail(c, 'series-1'));
  check(() => { assert.equal(result.error?.message, 'login_required'); assert.equal(result.value, undefined); assert.equal(f.requests().length, 0); });
});
f.run(tests).catch(error => { console.error(error); process.exitCode = 1; });
