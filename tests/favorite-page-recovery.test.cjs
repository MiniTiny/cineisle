// Actual Favorites page, paged requests and isolated account files with controlled platform responses.
const assert = require('node:assert/strict'), fs = require('node:fs'), path = require('node:path');
const h = require('./feature-regression.test.cjs');
const { AppService: A } = h.load('service/AppService.ets');
const { AppLock } = h.load('service/AppLock.ets');
const { Favorites } = h.load('pages/Favorites.ets');
const { AppFailure } = h.load('utils/Failures.ts');
const { NetworkPolicy, NetworkOptions } = h.load('utils/NetworkOptions.ts');
const { render, flat } = require('./brand-forms.test.cjs');
const tests = [], test = (name, run) => tests.push([name, run]);
const id = '111111112222333344445555555555ab';
const alias = '11111111-2222-3333-4444-5555555555AB';
const film = (key, name = key, genre = 'Drama') => ({
  ...h.film(key), Name: name, Genres: [genre], UserData: { IsFavorite: true, Played: false }
});
const stored = () => film(id, 'Stored');
const first = () => film('first', 'First', 'Action');
const page = (items, total = items.length) => h.response({ Items: items, TotalRecordCount: total });
const failed = code => ({ responseCode: code, result: '{}' });
const ids = items => Array.from(items, row => row.Id);
const selected = view => Array.from(view.selected);
const offsets = () => h.requests.map(r => new URL(r.url).searchParams.get('startIndex'));
function policy(autoCache) {
  const next = new NetworkOptions();
  next.autoCache = autoCache;
  NetworkPolicy.publish(next);
}
function setup(automatic = true, items = [stored()]) {
  h.reset();
  NetworkPolicy.networkAvailable = undefined;
  policy(automatic);
  const client = h.activate('reader');
  A.snapshot = h.snapshot(items);
  A.local.saveSnapshot(A.snapshot);
  const file = path.join(A.local.directory, 'library.json');
  const bytes = () => fs.readFileSync(file, 'utf8');
  const view = Object.assign(new Favorites(), { visible: true, client, locked: false, selection: true, selected: [id] });
  return { client, view, bytes, original: bytes(), snapshot: JSON.stringify(A.snapshot) };
}
async function pauseSecond(view, client) {
  const started = h.deferred(), reply = h.deferred();
  const request = client.items.bind(client);
  client.items = async params => {
    if (params.some(p => p.key === 'StartIndex' && p.value === '1')) started.resolve();
    return request(params);
  };
  h.queue.push(page([first()], 2), reply.promise);
  const work = view.refresh();
  await started.promise;
  assert.equal(view.busy, true);
  assert.equal(view.preview, true);
  assert.deepEqual(ids(view.visibleItems), ['first']);
  return async response => { reply.resolve(response); await work; };
}

for (const automatic of [true, false]) {
  for (const step of [1, 2]) {
    for (const status of [403, 404, 408, 429, 500, 503, 599]) {
      test('auto ' + automatic + ' page ' + step + ' HTTP ' + status, async () => {
        const { view, original, bytes, snapshot } = setup(automatic);
        if (step === 2) h.queue.push(page([first()], 2));
        h.queue.push(failed(status));
        await view.refresh();
        const recover = automatic && status >= 500;
        assert.equal(view.busy, false);
        assert.ok(view.message);
        assert.equal(view.authorizationFailed, status === 403);
        assert.deepEqual(ids(view.all), recover ? [id] : []);
        assert.deepEqual(ids(view.visibleItems), recover ? [id] : []);
        assert.deepEqual(selected(view), recover ? [id] : []);
        assert.deepEqual(Array.from(view.genres), recover ? ['Drama'] : []);
        assert.equal(bytes(), original);
        assert.equal(JSON.stringify(A.snapshot), snapshot);
        assert.deepEqual(offsets(), step === 2 ? ['0', '1'] : ['0']);
        assert.equal(h.queue.length, 0);
      });
    }
  }
  test('auto ' + automatic + ' selection survives an incomplete page and maps to the final UUID', async () => {
    const { view, client } = setup(automatic);
    const finish = await pauseSecond(view, client);
    view.selectVisible();
    view.hold(first());
    await finish(page([film(alias, 'Last')], 2));
    assert.deepEqual(selected(view), [alias]);
    assert.deepEqual(ids(view.visibleItems), ['first', alias]);
    assert.equal(view.preview, false);
    assert.equal(view.message, '');
    assert.deepEqual(offsets(), ['0', '1']);
  });
  test('auto ' + automatic + ' preference is read again when the second page fails', async () => {
    const { view, client } = setup(automatic);
    const finish = await pauseSecond(view, client);
    policy(!automatic);
    await finish(failed(503));
    assert.deepEqual(ids(view.visibleItems), automatic ? [] : [id]);
    assert.deepEqual(selected(view), automatic ? [] : [id]);
  });
}
for (const [name, error, recover] of [
  ['no response', new AppFailure('network_failed', 'network'), true],
  ['legacy HTTP 408', Error('HTTP 408'), false],
  ['status on Error', Object.assign(Error('timeout'), { status: 408 }), false],
  ['malformed data', new AppFailure('invalid', 'response', 'timeout'), false],
  ['disk error', new AppFailure('disk_error', 'storage', 'network'), false],
  ['cancel', Error('request_cancelled'), false]
]) test('failed second request with ' + name, async () => {
  const { view, client, bytes, original } = setup();
  const load = client.items.bind(client);
  client.items = async params => {
    if (params.some(p => p.key === 'StartIndex' && p.value === '1')) throw error;
    return load(params);
  };
  h.queue.push(page([first()], 2));
  await view.refresh();
  assert.ok(view.message);
  assert.deepEqual(ids(view.visibleItems), recover ? [id] : []);
  assert.deepEqual(selected(view), recover ? [id] : []);
  assert.equal(bytes(), original);
});
test('a full page of 200 cannot replace the last local favorite when item 201 fails', async () => {
  const { view, bytes, original } = setup();
  h.queue.push(page(Array.from({ length: 200 }, (_, n) => film('r' + n)), 201), failed(503));
  await view.refresh();
  assert.deepEqual(offsets(), ['0', '200']);
  assert.deepEqual(ids(view.all), [id]);
  assert.deepEqual(selected(view), [id]);
  assert.equal(bytes(), original);
});
test('fallback takes the latest local state, including pending additions and removals', async () => {
  const { view, client } = setup();
  const finish = await pauseSecond(view, client);
  const extra = film('added');
  A.snapshot = h.snapshot([stored(), film('fresh')]);
  A.experience.update(s => {
    s.pending = [{ id: alias, field: 'favorite', value: false, revision: 7 },
      { id: 'added', field: 'favorite', value: true, item: extra, revision: 8 }];
  });
  const pending = JSON.stringify(A.experience.snapshot()), snapshot = JSON.stringify(A.snapshot);
  await finish(failed(503));
  assert.deepEqual(ids(view.visibleItems), ['added', 'fresh']);
  assert.deepEqual(selected(view), []);
  assert.equal(JSON.stringify(A.experience.snapshot()), pending);
  assert.equal(JSON.stringify(A.snapshot), snapshot);
});
test('manual offline uses the whole catalog even with automatic fallback disabled', async () => {
  const items = Array.from({ length: 209 }, (_, n) => film('cached' + n));
  items.push(stored());
  const { view } = setup(false, items);
  A.experience.update(s => { s.offline = true; });
  await view.refresh();
  assert.equal(view.all.length, 210);
  assert.equal(view.preview, false);
  assert.deepEqual(selected(view), [id]);
  assert.equal(view.message, '');
  assert.deepEqual(offsets(), []);
});
test('a completed catalog excludes stale records and non-favorite media types', async () => {
  const { view } = setup();
  A.snapshot.items.push(film('removed'), { ...film('season'), Type: 'Season', SeriesId: 'show' });
  A.snapshot.personCache = { version: 1, catalogComplete: true, people: [], credits: [],
    fingerprints: [id, 'season'].map(itemId => ({ itemId, signature: '1'.repeat(64) })) };
  h.queue.push(failed(503));
  await view.refresh();
  assert.deepEqual(ids(view.all), [id]);
});
test('when the server returns no rows the previous selection and cached favorite disappear', async () => {
  const { view } = setup();
  h.queue.push(page([]));
  await view.refresh();
  assert.deepEqual(ids(view.all), []);
  assert.deepEqual(selected(view), []);
  assert.equal(A.snapshot.items[0].UserData.IsFavorite, false);
  assert.equal(view.preview, false);
});
test('a failed authorization retry cannot surface any local or partial list', async () => {
  const { view } = setup();
  h.queue.push(failed(403));
  await view.refresh();
  h.queue.push(page([first()], 2), failed(503));
  await view.refresh();
  assert.equal(view.authorizationFailed, true);
  assert.deepEqual(ids(view.visibleItems), []);
  assert.deepEqual(selected(view), []);
  assert.deepEqual(offsets(), ['0', '0', '1']);
  h.queue.push(page([stored()]));
  await view.refresh();
  assert.equal(view.authorizationFailed, false);
  assert.deepEqual(ids(view.visibleItems), [id]);
});
for (const outcome of ['success', 'fallback']) test('an SDK filter change during preview stays effective on ' + outcome, async () => {
  const { client } = setup();
  const ui = render('Favorites', { appService: A, appLock: AppLock, experienceStore: A.experience,
    networkOptionsModule: { NetworkPolicy, NetworkOptions }, client, selection: true, selected: [id], realMediaCard: true });
  const finish = await pauseSecond(ui.view, client);
  const search = flat(ui.roots).find(n => n.type === 'TextInput');
  search.attrs.onChange[0]('Stored');
  assert.deepEqual(selected(ui.view), []);
  await finish(outcome === 'success' ? page([film(alias, 'Stored')], 2) : failed(503));
  assert.equal(ui.view.query, 'Stored');
  assert.equal(A.experience.snapshot().favoriteQuery, '');
  search.attrs.onSubmit[0]();
  assert.deepEqual(selected(ui.view), []);
  assert.deepEqual(ids(ui.view.visibleItems), outcome === 'success' ? [alias] : [id]);
  assert.equal(A.experience.snapshot().favoriteQuery, 'Stored');
});
test('a superseded error cannot roll back a newer successful refresh', async () => {
  const { view, client } = setup();
  const finish = await pauseSecond(view, client);
  h.queue.push(page([film('fresh')]));
  await view.refresh();
  await finish(failed(503));
  assert.deepEqual(ids(view.visibleItems), ['fresh']);
  assert.equal(view.message, '');
  assert.equal(view.busy, false);
});
test('the previous account cannot load a replacement account on a stale refresh', async () => {
  const { view } = setup();
  h.activate('other');
  A.snapshot = h.snapshot([film('private')]);
  A.experience.update(s => { s.offline = true; });
  await view.refresh();
  assert.deepEqual(view.all, []);
  assert.deepEqual(offsets(), []);
});

for (const offline of [false, true]) test('a local list missing the selected genre does not broaden the filter ' + offline, async () => {
  const { view } = setup();
  view.genre = 'Mystery';
  if (offline) A.experience.update(s => { s.offline = true; });
  else h.queue.push(page([first()], 2), failed(503));
  await view.refresh();
  assert.equal(view.genre, 'Mystery');
  assert.ok(view.genres.includes('Mystery'));
  assert.deepEqual(ids(view.visibleItems), []);
  assert.deepEqual(selected(view), []);
  assert.deepEqual(offsets(), offline ? [] : ['0', '1']);
});
test('a failed local read during connection recovery discards the partial page', async () => {
  const { view, client, bytes, original } = setup();
  const finish = await pauseSecond(view, client);
  const store = A.experience, snapshot = store.snapshot;
  store.snapshot = () => { throw new AppFailure('cache_write_failed', 'storage'); };
  try { await finish(failed(503)); } finally { store.snapshot = snapshot; }
  assert.equal(view.busy, false);
  assert.ok(view.message);
  assert.deepEqual(ids(view.visibleItems), []);
  assert.deepEqual(ids(view.all), []);
  assert.deepEqual(selected(view), []);
  assert.equal(bytes(), original);
});
test('local recovery rejects unvalidated pending items without changing their journal', async () => {
  const { view } = setup();
  const extra = { ...film('invalid'), ProductionYear: 'unknown', People: [null] };
  A.experience.update(s => { s.pending = [{ id: extra.Id, item: extra, field: 'favorite', value: true, revision: 9 }]; });
  const intent = JSON.stringify(A.experience.snapshot());
  h.queue.push(failed(503));
  await view.refresh();
  assert.deepEqual(ids(view.all), [id]);
  assert.equal(JSON.stringify(A.experience.snapshot()), intent);
});

(async () => {
  for (const [name, run] of tests) { await run(); console.log('PASS ' + name); }
  console.log(tests.length + ' favorite page recovery tests passed. SDK host fixtures with isolated files.');
})().catch(e => { console.error(e); process.exitCode = 1; });
