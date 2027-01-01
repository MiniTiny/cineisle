// Actual SDK callbacks plus the real actor page, client, pagination and account store.
const f = require('./catalog-contract-fixture.cjs').make('actor-detail-retry');
const { assert, h, A, client, response, page } = f;
const { Actor } = h.load('pages/Actor.ets');
const tests = [], test = (name, action) => tests.push({ name, action });
const person = { Id: 'person-1', Name: 'Actor' };
const work = { Id: 'movie-1', Name: 'Movie', Type: 'Movie', People: [{ ...person, Type: 'Actor' }] };
const plain = value => JSON.parse(JSON.stringify(value));
function actor(c, extra = {}) {
  return Object.assign(new Actor(), { person: { ...person }, client: c, visible: true, locked: false,
    busy: false, biographyLoading: false, message: 'previous failure', ...extra });
}
function render(extra = {}, scale = 1) {
  return f.trace().call('ui-render', () => require('./brand-forms.test.cjs').render('Actor', {
    person, message: 'previous failure', ...extra
  }, scale));
}
const button = value => require('./brand-forms.test.cjs').flat(value.roots)
  .find(node => node.type === 'Button' && node.attrs.accessibilityText?.[0] === 'app.string.retry');
function success(url) {
  if (url.pathname === '/jellyfin/Items/person-1') return response({ ...person, Type: 'Person', Overview: 'Recovered biography' });
  if (url.pathname === '/jellyfin/Items') {
    assert.equal(url.searchParams.get('personIds'), 'person-1');
    assert.deepEqual(url.searchParams.getAll('includeItemTypes'), ['Movie', 'Series']);
    assert.equal(url.searchParams.get('userId'), 'a');
    return response(page([work]));
  }
  throw Error('Unexpected actor request: ' + url.pathname);
}
for (const scale of [1, 2]) test('SDK error contains an accessible, full-width retry action at ' + scale + 'x', async check => {
  let calls = 0; const value = render({ refresh: async () => { ++calls; } }, scale), b = button(value);
  await b.attrs.onClick[0]();
  check(() => { assert.ok(b); assert.equal(b.attrs.enabled[0], true); assert.equal(b.attrs.width[0], '100%'); assert.equal(calls, 1); });
});
test('SDK normal actor has no stale retry action', async check => {
  const value = render({ message: '' }); check(() => assert.equal(button(value), undefined));
});
test('SDK PIN gate hides private actor error and retry', async check => {
  const value = render({ locked: true }); check(() => assert.equal(button(value), undefined));
});
for (const flag of ['busy', 'biographyLoading']) test('SDK retry waits for both independent loaders: ' + flag, async check => {
  const value = render({ [flag]: true }); check(() => assert.equal(button(value).attrs.enabled[0], false));
});
for (const change of ['hide', 'PIN', 'permit', 'account', 'owner', 'busy', 'biographyLoading', 'resolved']) {
  test('captured SDK retry refuses a stale or unavailable action after ' + change, async check => {
    let calls = 0; const value = render({ refresh: async () => { ++calls; } }), click = button(value).attrs.onClick[0];
    if (change === 'hide') value.view.onPageHide();
    if (change === 'PIN') value.view.locked = true;
    if (change === 'permit') value.AppLock.permit = () => false;
    if (change === 'account') value.AppService.client = { session: { userId: 'b' } };
    if (change === 'owner') value.view.client = undefined;
    if (change === 'busy') value.view.busy = true;
    if (change === 'biographyLoading') value.view.biographyLoading = true;
    if (change === 'resolved') value.view.message = '';
    await click(); check(() => assert.equal(calls, 0));
  });
}
for (const status of [408, 503]) {
  test('PIN unlock renews the retry and error details for HTTP ' + status, async check => {
    const c = client();
    const ui = render({ appService: A, appLock: h.load('service/AppLock.ets').AppLock, client: c });
    const p = ui.view;
    const redraw = () => { ui.roots.length = 0; ui.events.length = 0; p.initialRender(); };
    f.provider(url => url.pathname.endsWith('/person-1') ? response({}, status) : success(url));
    await p.refresh(); redraw();
    assert.equal(p.works.length, status === 503 ? 1 : 0);
    const oldRetry = button(ui).attrs.onClick[0], oldDetails = p.readFailureAccess();
    assert.equal(oldDetails(), true);
    p.locked = true; p.lockChanged(); redraw();
    assert.equal(button(ui), undefined);
    p.locked = false; p.lockChanged(); redraw();
    const newRetry = button(ui).attrs.onClick[0], newDetails = p.readFailureAccess();
    const wasAllowed = oldDetails(), isAllowed = newDetails();
    f.provider(success);
    oldRetry(); await f.settle();
    const afterStale = f.requests().length;
    newRetry(); newRetry(); await f.settle();
    check(() => {
      assert.equal(afterStale, 2, 'pre-lock retry sent requests after unlocking');
      assert.equal(wasAllowed, false); assert.equal(isAllowed, true);
      assert.equal(newDetails(), false);
      assert.equal(f.requests().length, 4);
      assert.equal(p.message, ''); assert.equal(p.overview, 'Recovered biography');
      assert.deepEqual(Array.from(p.works, item => item.Id), ['movie-1']);
    });
    p.onPageHide();
  });
}
test('consecutive partial failures replace the retry control even with the same error', async check => {
  const c = client();
  const ui = render({ appService: A, appLock: h.load('service/AppLock.ets').AppLock, client: c });
  const p = ui.view;
  // A full fixture render recreates every callback. Track the key ArkUI uses to reuse the retry button.
  const renderItems = p.forEachUpdateFunction.bind(p);
  let retryKey;
  p.forEachUpdateFunction = (id, items, renderItem, key) => renderItems(id, items, (item, index) => {
    const before = button(ui);
    renderItem(item, index);
    if (!before && button(ui)) retryKey = key?.(item, index);
  }, key);
  const redraw = () => {
    ui.roots.length = 0; ui.events.length = 0; retryKey = undefined;
    p.initialRender();
    return { key: retryKey, click: button(ui).attrs.onClick[0] };
  };
  f.provider(url => url.pathname.endsWith('/person-1') ? response({}, 503) : success(url));
  await p.refresh();
  const first = redraw();
  first.click(); await f.settle();
  const second = redraw();
  assert.equal(p.works.length, 1);
  f.provider(success);
  first.click(); await f.settle();
  const beforeRetry = f.requests().length;
  second.click(); await f.settle();
  check(() => {
    assert.ok(first.key && second.key, 'partial retry needs a keyed control');
    assert.notEqual(first.key, second.key);
    assert.equal(beforeRetry, 4); assert.equal(f.requests().length, 6);
    assert.equal(p.message, ''); assert.equal(p.overview, 'Recovered biography');
  });
  p.onPageHide();
});
test('actual retry recovers biography and person-scoped credits with read-only HTTP', async check => {
  const c = client(); f.provider(success); const value = actor(c); await value.retry();
  check(() => { assert.equal(value.message, ''); assert.equal(value.overview, 'Recovered biography');
    assert.deepEqual(Array.from(value.works, item => item.Id), ['movie-1']); assert.equal(value.busy, false);
    assert.equal(value.biographyLoading, false); assert.equal(f.requests().length, 2);
    assert.ok(f.requests().every(r => r.options.method === 'GET')); });
});
test('actual failed loads can be retried after the network recovers', async check => {
  const c = client(); f.provider(() => response({}, 503)); const value = actor(c);
  await value.retry(); const failure = value.message, firstCount = f.requests().length;
  f.provider(success); await value.retry();
  check(() => { assert.ok(failure); assert.equal(firstCount, 2); assert.equal(value.message, '');
    assert.equal(value.overview, 'Recovered biography'); assert.equal(value.works.length, 1); assert.equal(f.requests().length, 4); });
});
test('retry retains cached works while a failed biography is fetched again', async check => {
  const c = client(); A.snapshot = h.snapshot([work]); let fail = true;
  f.provider(url => fail ? response({}, 503) : success(url)); const value = actor(c);
  await value.retry(); const before = value.works.map(item => item.Id); fail = false; await value.retry();
  check(() => { assert.deepEqual(Array.from(before), ['movie-1']); assert.equal(value.works.length, 1);
    assert.equal(value.overview, 'Recovered biography'); assert.equal(f.requests().length, 2); });
});
test('retry of failed credits preserves a successful biography and recovers the complete credits', async check => {
  const c = client(); let fail = true;
  f.provider(url => fail && url.pathname === '/jellyfin/Items' ? response({}, 503) : success(url));
  const value = actor(c); await value.retry(); const biography = value.overview, failure = value.message;
  fail = false; await value.retry();
  check(() => { assert.equal(biography, 'Recovered biography'); assert.ok(failure); assert.equal(value.works.length, 1); assert.equal(value.message, ''); });
});
for (const status of [401, 403]) test('authorization failure ' + status + ' clears private actor data and explicit retry still requires current ownership', async check => {
  const c = client(); A.snapshot = h.snapshot([work]); f.provider(() => response({}, status));
  const router = h.platform.get('@ohos.router'), originalPush = router.pushUrl, routes = [];
  router.pushUrl = async route => { routes.push(route); };
  try {
    const value = actor(c, { overview: 'private biography', works: [work] }); await value.retry();
    const failure = value.message; f.provider(success); await value.retry();
    check(() => { assert.ok(failure); assert.equal(value.overview, 'Recovered biography');
      assert.equal(value.works.length, 1); assert.equal(value.message, '');
      assert.equal(routes.length, status === 401 ? 1 : 0);
      if (status === 401) assert.deepEqual(plain(routes[0]), { url: 'pages/Accounts', params: { expectedServerId: 'server', reauthenticateUserId: 'a' } }); });
  } finally { router.pushUrl = originalPush; }
});
test('manual offline retry reads current-account works and sends zero HTTP', async check => {
  const c = client(); A.local.saveSnapshot(h.snapshot([work])); A.snapshot = A.local.snapshot();
  A.experience.update(state => { state.offline = true; }); const value = actor(c); await value.retry();
  check(() => { assert.deepEqual(Array.from(value.works, item => item.Id), ['movie-1']);
    assert.equal(value.busy, false); assert.equal(value.biographyLoading, false); assert.equal(f.requests().length, 0); });
});
test('duplicate retries are blocked until biography and credits have both settled', async check => {
  const c = client(), pending = h.deferred(); f.provider(url => url.pathname.endsWith('/person-1') ? pending.promise : success(url));
  const value = actor(c), first = value.retry(); await f.settle(); await value.retry();
  const during = { requests: f.requests().length, busy: value.busy, biographyLoading: value.biographyLoading };
  pending.resolve(response({ ...person, Type: 'Person', Overview: 'Recovered biography' })); await first;
  check(() => { assert.equal(during.requests, 2); assert.equal(during.busy, false); assert.equal(during.biographyLoading, true);
    assert.equal(value.overview, 'Recovered biography'); assert.equal(value.biographyLoading, false); });
});
for (const change of ['hide', 'account', 'newer-request']) test('late retry data cannot overwrite a new owner after ' + change, async check => {
  const c = client(), pending = h.deferred(); f.provider(() => pending.promise); const value = actor(c), first = value.retry();
  await f.settle();
  if (change === 'hide') value.onPageHide();
  if (change === 'account') h.activate('b');
  if (change === 'newer-request') ++value.revision;
  value.message = 'new owner feedback'; value.overview = 'new owner biography'; value.works = [];
  pending.resolve(response({ ...person, Type: 'Person', Overview: 'late private data', Items: [work], TotalRecordCount: 1 })); await first;
  check(() => { assert.equal(value.message, 'new owner feedback'); assert.equal(value.overview, 'new owner biography'); assert.equal(value.works.length, 0); });
});
for (const action of ['hide', 'dispose', 'replace']) {
  test('actor ' + action + ' releases both reads while an unrelated request continues', async check => {
    const c = client(), value = actor(c), old = h.deferred(), other = h.deferred(), next = h.deferred();
    let done = false, otherDone = false, nextDone = false;
    f.provider(url => url.pathname.endsWith('/other') ? other.promise : old.promise);
    const unrelated = c.detail('other').then(item => { otherDone = true; return item; });
    const first = value.refresh().then(() => { done = true; });
    await f.settle();
    assert.equal(f.requests().length, 3);
    f.provider(() => next.promise);
    if (action === 'hide') value.onPageHide();
    if (action === 'dispose') value.aboutToDisappear();
    const second = action === 'replace' ? value.refresh().then(() => { nextDone = true; }) : undefined;
    await f.settle();
    const early = { done, otherDone, nextDone, message: value.message };
    old.resolve(response({}, 401));
    await first;
    other.resolve(response({ Id: 'other', Type: 'Movie', Name: 'Another movie' }));
    const item = await unrelated;
    if (second) {
      next.resolve(response({ ...person, Type: 'Person', Overview: 'New visit', ...page([work]) }));
      await second;
    }
    check(() => {
      assert.deepEqual(early, { done: true, otherDone: false, nextDone: false, message: '' });
      assert.equal(item.Id, 'other');
      assert.equal(value.authorizationFailed, false);
      assert.equal(value.message, '');
      assert.equal(f.requests().length, second ? 5 : 3);
      if (second) {
        assert.equal(value.overview, 'New visit');
        assert.deepEqual(Array.from(value.works, item => item.Id), ['movie-1']);
      }
    });
  });
}
test('PIN leaves the current page active, hiding cancels page two and returning starts at zero', async check => {
  const value = actor(client()), pending = h.deferred();
  const starts = [];
  let complete = false;
  f.provider(url => {
    if (url.pathname.endsWith('/person-1')) return success(url);
    const start = url.searchParams.get('startIndex');
    starts.push(start);
    return start === '0' ? response(page([work], 3)) : pending.promise;
  });
  const first = value.refresh().then(() => { complete = true; });
  await f.settle();
  value.locked = true; value.lockChanged();
  value.locked = false; value.lockChanged();
  await f.settle();
  assert.deepEqual(starts, ['0', '1']);
  assert.equal(complete, false);
  value.onPageHide();
  await f.settle();
  const released = complete;
  f.provider(success);
  value.onPageShow();
  await f.settle();
  pending.resolve(response(page([{ ...work, Id: 'stale' }], 3)));
  await first;
  // Contract expectations run after the action, when disposal has already cleared the page.
  const { overview, message } = value;
  const ids = Array.from(value.works, item => item.Id);
  const offsets = f.requests().filter(r => r.url.pathname === '/jellyfin/Items')
    .map(r => r.url.searchParams.get('startIndex'));
  value.aboutToDisappear();
  check(() => {
    assert.equal(released, true);
    assert.equal(f.requests().length, 5);
    assert.deepEqual(offsets, ['0', '1', '0']);
    assert.equal(overview, 'Recovered biography');
    assert.deepEqual(ids, ['movie-1']);
    assert.equal(message, '');
  });
});
test('leaving during shared version negotiation suppresses both actor reads only', async check => {
  const c = client('10.10.0', true), value = actor(c), version = h.deferred();
  f.provider(url => url.pathname.endsWith('/System/Info/Public') ? version.promise :
    response({ Id: 'other', Name: 'Other', Type: 'Movie' }));
  const first = value.refresh(), other = c.detail('other');
  await f.settle();
  value.onPageHide();
  version.resolve(response({ Id: 'server', ProductName: 'Jellyfin Server', Version: '10.10.0' }));
  await first;
  const item = await other;
  check(() => {
    assert.equal(item.Id, 'other');
    assert.deepEqual(f.requests().map(r => r.url.pathname), ['/jellyfin/System/Info/Public', '/jellyfin/Items/other']);
    assert.equal(value.message, '');
  });
});
f.run(tests).catch(error => { console.error(error); process.exitCode = 1; });
