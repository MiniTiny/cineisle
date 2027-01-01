// Real refresh, REST mapping and account files. HTTP and system file locks use host adapters.
const assert = require('node:assert/strict'), fs = require('node:fs'), path = require('node:path');
const h = require('./feature-regression.test.cjs');
const { AppService: A } = h.load('service/AppService.ets');
const { Favorites } = h.load('pages/Favorites.ets');
const { AppLock } = h.load('service/AppLock.ets');
const { LocalStore } = h.load('service/LocalStore.ets');
const { NetworkPolicy, NetworkOptions } = h.load('utils/NetworkOptions.ts');
const tests = [], test = (name, run) => tests.push([name, run]);
const plain = value => JSON.parse(JSON.stringify(value));
const first = '1a0759abbc3d4aa88113ceee812b5571';
const alias = '1A0759AB-BC3D-4AA8-8113-CEEE812B5571';
const second = 'a71bbceb693f40c4959e6ab160e79e4c';
const secondAlias = 'a71bbceb-693f-40c4-959e-6ab160e79e4c';
const history = { Played: false, PlayCount: 3, PlaybackPositionTicks: 4550000, LastPlayedDate: '2026-05-05T03:45:08.123Z' };
const movie = (id, favorite = true) => ({ ...h.film(id), Name: 'Remote ' + id, UserData: { IsFavorite: favorite } });
const page = (items, total = items.length) => h.response({ Items: items, TotalRecordCount: total });
const ids = items => Array.from(items, item => item.Id);
const bytes = (local, file = 'library') => fs.readFileSync(path.join(local.directory, file + '.json'), 'utf8');
const disk = () => new LocalStore(h.context, A.client.session).snapshot();
function setup(typed, missing = false) {
  h.reset(); NetworkPolicy.publish(new NetworkOptions()); NetworkPolicy.networkAvailable = undefined;
  const client = h.activate('owner');
  const one = { ...movie(first), Name: 'Cached', UserData: { IsFavorite: false, ...history } };
  if (missing) delete one.UserData;
  const items = [one, movie(second)], library = h.library('catalog');
  A.snapshot = h.snapshot(items, [library], [{ libraryId: library.Id, itemIds: ids(items) }]);
  if (typed) A.snapshot.personCache = { version: 1, catalogComplete: true, people: [], credits: [],
    fingerprints: items.map((item, i) => ({ itemId: item.Id, signature: String(i + 1).repeat(64) })) };
  A.local.saveSnapshot(A.snapshot);
  const view = Object.assign(new Favorites(), { client, visible: true, locked: false });
  return { view, client, local: A.local, initial: plain(A.snapshot), original: bytes(A.local) };
}
async function startWaiting(typed) {
  const data = setup(typed), started = h.deferred(), reply = h.deferred();
  data.client.items = async () => { started.resolve(); return reply.promise; };
  const done = data.view.refresh(); await started.promise;
  return { ...data, finish: async items => { reply.resolve({ Items: items, TotalRecordCount: items.length }); await done; } };
}

async function removeMovie(client, reject = false) {
  const target = { ...movie(first), CanDelete: true };
  client.detail = async () => target;
  client.removeItem = async () => { if (reject) throw Error('permission denied'); };
  await A.deleteMedia(target);
}

test('unsynced favorites remove the disk alias without publishing in-memory seeds or losing disk-only rows', async () => {
  const { client, local } = setup(false);
  A.snapshot.syncedAt = 0;
  const stored = plain(A.snapshot);
  stored.items = [movie(alias), movie(second), movie('only-disk')];
  stored.memberships[0].itemIds = [alias, second];
  local.saveSnapshot(stored);
  A.snapshot.items.push(movie('only-memory'));
  await removeMovie(client);
  assert.deepEqual(ids(disk().items), [second, 'only-disk']);
  assert.deepEqual(disk().memberships[0].itemIds, [second]);
  assert.deepEqual(ids(A.snapshot.items), [second, 'only-memory']);
  h.activate('owner');
  assert.deepEqual(ids(A.cachedFavorites(A.experience.snapshot())), [second, 'only-disk']);
});

test('confirmed deletions still count towards server offsets and cross-page duplicate checks', async () => {
  const { client } = setup(false), response = h.deferred();
  h.queue.push(response.promise, page([movie(first)], 2));
  const previews = [];
  const reading = A.refreshFavorites(() => true, rows => previews.push(ids(rows)));
  await removeMovie(client);
  const after = bytes(A.local);
  response.resolve(page([movie(alias)], 2));
  await assert.rejects(reading, /sync_incomplete/);
  assert.deepEqual(offsets(), ['0', '1']);
  assert.deepEqual(previews, [[]]);
  assert.equal(bytes(A.local), after);
});

test('a failed DELETE leaves in-flight favorites intact', async () => {
  const { client, view, finish } = await startWaiting(false);
  await assert.rejects(removeMovie(client, true), /permission denied/);
  await finish([movie(alias), movie(second)]);
  assert.deepEqual(ids(view.all), [alias, second]);
  assert.equal(disk().items[0].UserData.IsFavorite, true);
});

for (const restore of [false, true]) test('delete during a batch cannot re-create an undo or send a later edit, restore=' + restore, async () => {
  const { client, view } = setup(false);
  const start = h.deferred(), finish = h.deferred(), calls = [], edit = A.edit;
  h.queue.push(page([movie(alias), movie(second)]));
  view.onPageShow(); await new Promise(setImmediate);
  const rows = [movie(second), movie(alias)];
  if (restore) { view.all = []; view.undoItems = rows; }
  A.edit = async item => { calls.push(item.Id); start.resolve(); return finish.promise; };
  try {
    const running = view.batch(rows, restore);
    await start.promise; await removeMovie(client);
    finish.resolve(false); await running;
    assert.deepEqual(calls, [second]);
    assert.deepEqual(ids(view.undoItems), restore ? [] : [second]);
    assert.deepEqual(ids(view.visibleItems), restore ? [second] : []);
    assert.equal(view.busy, false);
  } finally { A.edit = edit; view.onPageHide(); view.aboutToDisappear(); }
});

for (const reason of ['return', 'switch', 'dispose']) test('deletion behind details respects page and account ownership on ' + reason, async () => {
  const { view, client } = setup(true);
  h.queue.push(page([movie(alias), movie(second)]));
  view.onPageShow(); await new Promise(setImmediate);
  view.onPageHide();
  view.undoItems = [movie(alias), movie('other')];
  if (reason === 'dispose') view.aboutToDisappear();
  await removeMovie(reason === 'switch' ? h.activate('other') : client);
  assert.deepEqual(ids(view.undoItems), reason === 'return' ? ['other'] : [alias, 'other']);
  if (reason === 'return') {
    h.queue.push(page([movie(first), movie(second)]));
    view.onPageShow(); await new Promise(setImmediate);
    assert.deepEqual(ids(view.all), [first, second]);
  }
  view.aboutToDisappear();
});

for (const typed of [false, true]) {
  const label = typed ? 'indexed' : 'flat';
  test(label + ' a late page cannot put a deleted UUID back into preview, cache or pending seeds', async () => {
    const { client, local } = setup(typed);
    A.experience.update(s => {
      s.pending = [{ id: alias, item: movie(alias), field: 'favorite', value: true, revision: 8 }];
    });
    const response = h.deferred(), previews = [];
    h.queue.push(response.promise, page([movie(second)], 2));
    const reading = A.refreshFavorites(() => true, rows => previews.push(ids(rows)));
    await removeMovie(client);
    response.resolve(page([movie(alias)], 2));
    const result = await reading;
    assert.deepEqual(previews, [[], [second]]);
    assert.deepEqual(offsets(), ['0', '1']);
    assert.deepEqual(ids(result), [second]);
    assert.deepEqual(ids(disk().items), [second]);
    assert.deepEqual(ids(A.snapshot.items), [second]);
    assert.equal(local.experience().pending.length, 1);
    h.queue.push(page([movie(first), movie(second)]));
    assert.deepEqual(ids(await A.refreshFavorites(() => true, () => {})), [first, second]);
  });

  test(label + ' returning before DELETE completes drops the card, selection and undo while keeping home subscribed', async () => {
    const { client, view } = setup(typed);
    const removed = [], listener = () => {};
    A.subscribeAccount(listener, id => removed.push(id));
    const sent = h.deferred(), release = h.deferred();
    const target = { ...movie(first), CanDelete: true };
    client.detail = async () => target;
    client.removeItem = async () => { sent.resolve(); await release.promise; };
    view.onPageHide();
    const deletion = A.deleteMedia(target);
    await sent.promise;
    h.queue.push(page([movie(alias), movie(second)]));
    view.onPageShow();
    await new Promise(setImmediate);
    assert.equal(view.busy, false);
    assert.deepEqual(ids(view.visibleItems).sort(), [alias, second].sort());
    view.selected = [alias, second]; view.undoItems = [movie(first), movie('other')];
    release.resolve(); await deletion;
    assert.deepEqual(removed, [first]);
    assert.deepEqual(ids(view.all), [second]);
    assert.deepEqual(ids(view.visibleItems), [second]);
    assert.deepEqual(Array.from(view.selected), [second]);
    assert.deepEqual(ids(view.undoItems), ['other']);
    assert.deepEqual(ids(disk().items), [second]);
    assert.deepEqual(offsets(), ['0']);
    view.onPageHide(); view.aboutToDisappear(); A.unsubscribeAccount(listener);
  });


  test(label + ' deleted favorite stays out of cold and refreshed results without losing other intent seeds', async () => {
    const { client, local } = setup(typed);
    const target = { ...movie(first), CanDelete: true };
    const other = movie('pending-new');
    A.experience.update(s => {
      s.pending = [movie(alias), other].map((item, n) => ({ id: item.Id, item, field: 'favorite', value: true, revision: 11 + n }));
    });
    const journal = plain(local.experience().pending);
    client.detail = async () => target;
    client.removeItem = async () => {};
    await A.deleteMedia(target);
    h.activate('owner');
    assert.deepEqual(ids(A.cachedFavorites(A.experience.snapshot())), [second, other.Id]);
    h.queue.push(page([movie(second)]));
    const refreshed = await A.refreshFavorites(() => true, () => {});
    assert.deepEqual(ids(refreshed), [second, other.Id]);
    assert.deepEqual(ids(A.snapshot.items), [second, other.Id]);
    assert.deepEqual(ids(disk().items), typed ? [second] : [second, other.Id]);
    assert.deepEqual(plain(local.experience().pending), journal);
  });
  for (const id of [first, alias]) test(label + ' keeps identity, metadata and play history ' + id, async () => {
    const { view, initial } = setup(typed);
    h.queue.push(page([movie(id), movie('new')]));
    await view.refresh();
    assert.equal(view.message, ''); assert.equal(view.preview, false);
    assert.equal(view.all.length, 2); assert.equal(view.all[0].Name, 'Remote ' + id);
    const stored = disk();
    assert.deepEqual(plain(stored), plain(A.snapshot));
    assert.deepEqual(ids(stored.items), typed ? [first, second] : [first, second, 'new']);
    assert.deepEqual(stored.items[0], { ...initial.items[0], UserData: { IsFavorite: true, ...history } });
    assert.equal(stored.items[1].UserData.IsFavorite, false);
    assert.deepEqual(stored.memberships, initial.memberships); assert.deepEqual(stored.personCache, initial.personCache);
    h.activate('owner'); A.experience.update(s => { s.offline = true; });
    const cold = Object.assign(new Favorites(), { client: A.client }); await cold.refresh();
    assert.deepEqual(ids(cold.all), typed ? [first] : [first, 'new']); assert.equal(h.requests.length, 1);
  });

  test(label + ' creates only the missing favorite field', async () => {
    const { view } = setup(typed, true); h.queue.push(page([movie(first)])); await view.refresh();
    assert.deepEqual(disk().items[0].UserData, { IsFavorite: true }); assert.deepEqual(ids(view.all), [first]);
  });

  for (const error of ['oversized', 'same page alias', 'later alias', 'later exact', 'total changed', 'gap']) {
    test(label + ' rejects ' + error + ' before replacing existing favorites', async () => {
      const { client, view, initial, original, local } = setup(typed);
      const full = [movie(first), ...Array.from({ length: 199 }, (_, i) => movie('m-' + i))];
      if (error === 'oversized') h.queue.push(page([...full, movie('overflow')]));
      else if (error === 'same page alias') h.queue.push(page([movie(first), movie(alias)]));
      else {
        h.queue.push(page(full, 201), page(error === 'gap' ? [] : [movie(error === 'later alias' ? alias : first)], error === 'total changed' ? 202 : 201));
      }
      const requests = h.queue.length; const previews = [];
      const load = client.items.bind(client);
      client.items = async params => { previews.push(view.visibleItems.length); return load(params); };
      await view.refresh();
      assert.equal(h.requests.length, requests); assert.equal(h.queue.length, 0);
      if (requests === 2) assert.equal(previews[1], 200);
      assert.ok(view.message); assert.equal(view.all.length, 0); assert.equal(view.visibleItems.length, 0);
      assert.deepEqual(plain(A.snapshot), initial); assert.equal(bytes(local), original);
      assert.deepEqual(plain(disk()), initial);
    });
  }

  test(label + ' includes pending additions once and excludes newer removals across ID spellings', async () => {
    const { view, local, finish } = await startWaiting(typed);
    A.experience.update(state => {
      state.pending = [
        { id: alias, field: 'favorite', value: true, revision: 6 },
        { id: first, field: 'favorite', value: false, revision: 2 },
        { id: secondAlias, field: 'favorite', value: false, revision: 7 }
      ];
    });
    const pending = bytes(local, 'experience');
    await finish([movie(second)]);
    assert.deepEqual(ids(view.all), [first]); assert.equal(view.all[0].UserData.IsFavorite, true);
    assert.deepEqual(disk().items.map(x => x.UserData.IsFavorite), [true, false]);
    assert.equal(bytes(local, 'experience'), pending);
    A.client.items = async () => ({ Items: [movie(alias)], TotalRecordCount: 1 });
    await view.refresh(); assert.equal(view.all.length, 1); assert.equal(bytes(local, 'experience'), pending);
  });

  test(label + ' reads the latest locked catalog rather than the snapshot used for the first preview', async () => {
    const { view, local, finish } = await startWaiting(typed);
    const latest = local.snapshot(); latest.items[0].UserData.PlaybackPositionTicks = 99999123;
    latest.items[0].Name = 'External edit'; latest.syncedAt = 87; local.saveCatalogSnapshot(latest);
    await finish([movie(alias)]);
    const persisted = disk();
    assert.equal(view.message, ''); assert.equal(persisted.syncedAt, 87);
    assert.equal(persisted.items[0].Name, 'External edit'); assert.equal(persisted.items[0].UserData.PlaybackPositionTicks, 99999123);
    assert.equal(persisted.items[0].UserData.IsFavorite, true); assert.deepEqual(plain(A.snapshot), plain(persisted));
  });

  test(label + ' a failed atomic replace leaves the public snapshot and original file untouched', async () => {
    const { view, initial, original, local } = setup(typed), platform = h.platform.get('@ohos.file.fs');
    const rename = platform.renameSync; let intercepted = 0;
    platform.renameSync = (src, dest) => {
      if (dest === path.join(local.directory, 'library.json')) { intercepted++; throw Error('write failed'); }
      return rename(src, dest);
    };
    try { h.queue.push(page([movie(alias)])); await view.refresh(); }
    finally { platform.renameSync = rename; }
    assert.equal(intercepted, 1); assert.ok(view.message); assert.equal(view.preview, true);
    assert.equal(bytes(local), original); assert.deepEqual(plain(A.snapshot), initial);
    h.queue.push(page([movie(alias)])); await view.refresh();
    assert.equal(view.message, ''); assert.equal(disk().items[0].UserData.IsFavorite, true);
  });
}

test('real SDK page follows actual offsets through 201 entries including a short first page', async () => {
  const { client } = setup(true);
  const { render } = require('./brand-forms.test.cjs');
  const ui = render('Favorites', { appService: A, appLock: AppLock, experienceStore: A.experience, client,
    realMediaCard: true, timerPlatform: { setTimeout, clearTimeout } });
  const rows = [movie(alias), ...Array.from({ length: 200 }, (_, i) => movie('m-' + i))];
  h.queue.push(page(rows.slice(0, 37), 201), page(rows.slice(37), 201));
  await ui.view.refresh();
  assert.equal(ui.view.all.length, 201); assert.equal(ui.view.visibleItems.length, 201); assert.equal(ui.view.message, '');
  assert.deepEqual(h.requests.map(({ url }) => {
    const q = new URL(url).searchParams; return [q.get('startIndex'), q.get('limit'), q.get('filters')];
  }), [['0', '200', 'IsFavorite'], ['37', '200', 'IsFavorite']]);
  assert.equal(disk().items[0].UserData.PlaybackPositionTicks, history.PlaybackPositionTicks);
});

const offsets = () => h.requests.map(({ url }) => new URL(url).searchParams.get('startIndex'));
for (const cause of ['hide', 'newer refresh']) test('stop paging a delayed response after ' + cause, async () => {
  const { view, local, original } = setup(true), reply = h.deferred();
  const rows = Array.from({ length: cause === 'hide' ? 200 : 37 }, (_, i) => movie('old-' + i));
  h.queue.push(reply.promise);
  const stale = view.refresh();
  await new Promise(setImmediate);
  assert.deepEqual(offsets(), ['0']);
  if (cause === 'hide') view.onPageHide();
  else {
    h.queue.push(page([movie(first)]));
    await view.refresh();
    assert.deepEqual(ids(view.all), [first]);
  }
  const saved = bytes(local);
  h.queue.push(page([movie('obsolete')], rows.length + 1));
  reply.resolve(page(rows, rows.length + 1));
  await stale;
  assert.deepEqual(offsets(), cause === 'hide' ? ['0'] : ['0', '0']);
  assert.equal(bytes(local), saved);
  assert.equal(view.message, '');
  if (cause === 'hide') assert.equal(saved, original);
  else assert.deepEqual(ids(view.all), [first]);
});

test('a canceled favorite refresh cannot start a request or continue after a preview', async () => {
  const { local, original } = setup(true);
  let current = false;
  const refresh = () => A.refreshFavorites(() => current, () => { current = false; });
  await assert.rejects(refresh(), /request_cancelled/);
  assert.deepEqual(offsets(), []);
  current = true;
  h.queue.push(page([movie(first)], 2), page([movie(second)], 2));
  await assert.rejects(refresh(), /request_cancelled/);
  assert.equal(current, false);
  assert.deepEqual(offsets(), ['0']);
  assert.equal(bytes(local), original);
});

for (const cause of ['hide', 'switch', 'newer response']) test('discard late results after ' + cause, async () => {
  const { view, local, finish, original } = await startWaiting(true);
  if (cause === 'hide') view.onPageHide();
  if (cause === 'switch') h.activate('other');
  if (cause === 'newer response') {
    A.client.items = async () => ({ Items: [], TotalRecordCount: 0 });
    await view.refresh(); assert.equal(view.message, ''); assert.equal(view.visibleItems.length, 0);
  }
  const beforeReply = bytes(local); await finish([movie(first)]);
  assert.equal(bytes(local), beforeReply);
  if (cause === 'newer response') {
    assert.notEqual(beforeReply, original); assert.equal(view.visibleItems.length, 0);
    assert.deepEqual(disk().items.map(x => x.UserData.IsFavorite), [false, false]);
  } else assert.equal(beforeReply, original);
  if (cause === 'switch') assert.equal(disk().items.length, 0);
});

const later = 'badc0ffe333344445555666677778888';
const laterAlias = 'BADC0FFE-3333-4444-5555-666677778888';
const outage = () => ({ responseCode: 503, result: '{}' });
const episode = (id, extra = {}) => ({ ...movie(id), Type: 'Episode', SeriesId: 'series', SeasonId: 'season',
  SeriesName: 'Islands', ...extra });
for (const version of ['10.8.13', '10.10.0']) test(version + ' favorite previews count raw rows but only offer linked episodes', async () => {
  const { client, view, local, original } = setup(false);
  client.api.setServerVersion(version);
  const hidden = [
    episode('no-show', { SeriesId: undefined }), episode('no-season', { SeasonId: null }),
    episode('bad', { SeasonId: 'bad/id' }), episode('self', { SeriesId: 'self' }),
    episode('same', { SeriesId: later, SeasonId: laterAlias })
  ];
  const good = episode('linked', { PlayAccess: 'None', LocationType: 'Virtual',
    UserData: { IsFavorite: true, PlaybackPositionTicks: 4560000 } });
  const next = h.deferred();
  h.queue.push(page([...hidden, good], 8), next.promise);
  const reading = view.refresh();
  await new Promise(setImmediate);
  assert.deepEqual(offsets(), ['0', '6']);
  assert.equal(view.preview, true);
  assert.deepEqual(ids(view.all), ['linked']);
  assert.equal(view.categoryCounts.get('Episode'), 1);
  assert.equal(bytes(local), original);
  view.selection = true;
  view.selectVisible();
  assert.deepEqual(plain(view.selected), ['linked']);
  next.resolve(page([movie(second), { ...movie(first), Type: 'Series' }], 8));
  await reading;
  assert.equal(view.preview, false);
  assert.deepEqual(ids(view.all), ['linked', second, first]);
  assert.equal(view.categoryCounts.get(''), 3);
  assert.equal(view.all[0].MissingEpisode, true);
  assert.equal(view.all[0].PlayAccess, 'None');
  assert.equal(view.all[0].UserData.PlaybackPositionTicks, 4560000);
  assert.deepEqual(plain(view.selected), ['linked']);
  view.category = 'Episode'; view.query = 'Islands'; view.filter(false);
  assert.deepEqual(ids(view.visibleItems), ['linked']);
  assert.equal(disk().items.find(item => item.Id === 'no-show').UserData.IsFavorite, true);
  for (const request of h.requests) {
    const q = new URL(request.url).searchParams;
    assert.deepEqual(q.getAll('includeItemTypes'), ['Movie', 'Series', 'Episode']);
    assert.equal(q.get('filters'), 'IsFavorite');
    assert.equal(q.get('recursive'), 'true');
  }
});

test('a hidden episode still participates in cross-page UUID duplicate validation', async () => {
  const { local, original } = setup(true);
  h.queue.push(page([episode(later, { SeriesId: laterAlias })], 2), page([episode(laterAlias)], 2));
  const previews = [];
  await assert.rejects(A.refreshFavorites(() => true, rows => previews.push(ids(rows))), /sync_incomplete/);
  assert.deepEqual(offsets(), ['0', '1']);
  assert.deepEqual(previews, [[]]);
  assert.equal(bytes(local), original);
});

test('an all-hidden first page still permits a later linked favorite and authoritative empty refresh', async () => {
  const { view } = setup(true);
  const head = Array.from({ length: 200 }, (_, i) => episode('orphan-' + i, { SeasonId: undefined }));
  h.queue.push(page(head, 201), page([episode(later)], 201));
  await view.refresh();
  assert.deepEqual(offsets(), ['0', '200']);
  assert.deepEqual(ids(view.all), [later]);
  view.selection = true; view.selected = [later];
  h.queue.push(page([episode(laterAlias, { SeriesId: null })]));
  await view.refresh();
  assert.equal(view.preview, false);
  assert.equal(view.message, '');
  assert.deepEqual(ids(view.all), []);
  assert.deepEqual(plain(view.selected), []);
  h.queue.push(outage()); await view.refresh();
  assert.equal(view.usingCache, true);
  assert.deepEqual(ids(view.all), []);
});

test('cold list and connection fallback retain orphan flags and pending edits without offering them for selection', async () => {
  const { view, local } = setup(false);
  const orphan = episode('orphan', { SeasonId: '' });
  A.snapshot.items.push(orphan, episode('linked'), { ...movie('season'), Type: 'Season' });
  local.saveSnapshot(A.snapshot);
  A.experience.update(s => {
    s.pending = [episode('unlinked', { SeriesId: undefined }), episode('pending')].map((item, i) =>
      ({ id: item.Id, item, field: 'favorite', value: true, revision: i + 1 }));
  });
  const edits = bytes(local, 'experience');
  h.queue.push(page([orphan, episode('linked'), movie(second)]));
  await view.refresh();
  assert.deepEqual(ids(view.all), ['linked', second, 'pending']);
  const saved = bytes(local);
  assert.equal(disk().items.find(item => item.Id === 'orphan').UserData.IsFavorite, true);
  h.queue.push(page([episode('partial')], 2), outage());
  await view.refresh();
  assert.equal(view.usingCache, true);
  assert.deepEqual(ids(view.all), [second, 'linked', 'pending']);
  assert.equal(view.categoryCounts.get('Episode'), 2);
  assert.equal(bytes(local), saved);
  assert.equal(bytes(local, 'experience'), edits);
  h.activate('owner');
  A.experience.update(s => { s.offline = true; });
  const offline = Object.assign(new Favorites(), { client: A.client, visible: true, locked: false });
  await offline.refresh();
  assert.deepEqual(ids(offline.all), [second, 'linked', 'pending']);
  assert.deepEqual(offsets(), ['0', '0', '1']);
  assert.equal(bytes(local), saved);
});

test('a restored progress item does not shadow a server favorite or pin an old position', async () => {
  const { view, local } = setup(true);
  const old = { ...movie(laterAlias, false), Name: 'Old seed' };
  A.experience.update(s => { s.positions = [{ id: laterAlias, item: old, revision: 1, ticks: 23000000 }]; });
  h.queue.push(page([movie(alias), movie(later)]));
  await view.refresh();
  assert.equal(view.all[1].UserData.PlaybackPositionTicks, 23000000);
  assert.deepEqual(ids(disk().items), [first, second]);
  const saved = bytes(local);
  view.selection = true; view.selected = [later];
  A.experience.update(s => {
    s.positions = [];
    s.pending = [{ id: laterAlias, item: old, field: 'played', value: true, revision: 2 }];
  });
  const edits = bytes(local, 'experience');
  h.queue.push(page([movie('partial')], 2), outage());
  await view.refresh();
  assert.equal(view.usingCache, true);
  assert.deepEqual(ids(view.all), [first, later]);
  assert.deepEqual(plain(view.selected), [later]);
  assert.equal(view.all[1].Name, movie(later).Name);
  assert.equal(view.all[1].UserData.Played, true);
  assert.ok(!view.all[1].UserData.PlaybackPositionTicks);
  assert.equal(bytes(local), saved); assert.equal(bytes(local, 'experience'), edits);
  A.experience.update(s => { s.pending = []; });
  h.queue.push(outage()); await view.refresh();
  assert.deepEqual(ids(view.all), [first, later]);
  assert.ok(!view.all[1].UserData.Played && !view.all[1].UserData.PlaybackPositionTicks);
});

test('server metadata wins over a pending favorite while pending-only titles expire with the edit', async () => {
  const { view } = setup(true);
  A.experience.update(s => {
    s.pending = [laterAlias, 'pending-only'].map((id, i) =>
      ({ id, item: movie(id), field: 'favorite', value: true, revision: i + 1 }));
  });
  h.queue.push(page([movie(later)]), outage(), outage());
  await view.refresh(); await view.refresh();
  assert.deepEqual(ids(view.all).sort(), [later, 'pending-only'].sort());
  assert.equal(view.all.find(i => i.Id === later).Name, movie(later).Name);
  A.experience.update(s => { s.pending = []; });
  await view.refresh();
  assert.deepEqual(ids(view.all), [later]);
});

test('replacement during index preparation cannot inherit the previous catalog extras', async () => {
  const { view, client } = setup(true);
  const realItems = client.items;
  const rows = Array.from({ length: 601 }, (_, n) => movie('remote-' + n));
  client.items = async params => {
    const start = Number(params.find(p => p.key === 'StartIndex').value);
    return { Items: rows.slice(start, start + 200), TotalRecordCount: rows.length };
  };
  let turns = 0;
  view.nextIndexTurn = async () => { if (++turns === 1) A.snapshot = disk(); };
  await view.refresh();
  assert.ok(turns > 0);
  client.items = realItems;
  h.queue.push(outage()); await view.refresh();
  assert.deepEqual(ids(view.all), []);
});

test('a failed later refresh keeps confirmed favorites outside the synced catalog until success', async () => {
  const { view, local } = setup(true);
  h.queue.push(page([movie(alias), movie(later)]));
  await view.refresh();
  const saved = bytes(local);
  assert.deepEqual(ids(view.all), [alias, later]);
  assert.deepEqual(ids(disk().items), [first, second]);
  view.selection = true; view.selected = [later, alias];
  h.queue.push(page([movie('partial')], 2), outage());
  await view.refresh();
  assert.equal(view.usingCache, true); assert.ok(view.cacheRetryRevision);
  assert.deepEqual(ids(view.all), [first, later]);
  assert.equal(view.all[0].Name, 'Cached');
  assert.deepEqual(plain(view.selected), [later, first]);
  assert.equal(bytes(local), saved);
  h.queue.push(outage()); await view.refresh();
  assert.deepEqual(ids(view.all), [first, later]);
  h.queue.push(page([movie(second)]), outage());
  await view.refresh(); await view.refresh();
  assert.deepEqual(ids(view.all), [second]);
  assert.deepEqual(plain(view.selected), []);
});
test('recovery overlays the latest changes and never reintroduces a removed favorite', async () => {
  const { view, local } = setup(true);
  h.queue.push(page([movie(later), movie('to-delete'), movie('pending-remove')]));
  await view.refresh();
  const stored = bytes(local);
  A.experience.update(s => {
    s.pending = [{ id: 'pending-remove', field: 'favorite', value: false, revision: 10 },
      { id: 'pending-add', item: movie('pending-add'), field: 'favorite', value: true, revision: 11 }];
    s.positions = [{ id: laterAlias, item: movie(laterAlias), revision: 12, ticks: 12300000 }];
  });
  const pending = bytes(local, 'experience');
  view.removeMovie('to-delete'); h.queue.push(outage());
  await view.refresh();
  assert.deepEqual(ids(view.all).sort(), [later, 'pending-add'].sort());
  assert.equal(view.all.find(i => i.Id === later).UserData.PlaybackPositionTicks, 12300000);
  assert.equal(bytes(local), stored); assert.equal(bytes(local, 'experience'), pending);
});
for (const change of ['offline', 'new page', 'replaced catalog', '403', 'broken page', 'automatic disabled', 'new account']) {
  test('confirmed extras are not reused after ' + change, async () => {
    const { view } = setup(true);
    h.queue.push(page([movie(first), movie(later)])); await view.refresh();
    assert.deepEqual(ids(view.all), [first, later]);
    if (change === 'new account') {
      h.activate('other'); view.onPageShow();
      assert.deepEqual(ids(view.all), []); assert.deepEqual(ids(view.visibleItems), []); return;
    }
    if (change === 'new page') { view.onPageHide(); view.visible = true; }
    if (change === 'replaced catalog') A.snapshot = disk();
    if (change === 'offline') { A.experience.update(s => { s.offline = true; }); await view.refresh(); }
    if (change === 'automatic disabled') {
      const next = new NetworkOptions(); next.autoCache = false; NetworkPolicy.publish(next);
      h.queue.push(outage()); await view.refresh();
      assert.deepEqual(ids(view.all), []); NetworkPolicy.publish(new NetworkOptions());
    }
    if (change === '403' || change === 'broken page') {
      h.queue.push(change === '403' ? { responseCode: 403, result: '{}' } : page([movie(first), movie(alias)]));
      await view.refresh(); assert.deepEqual(ids(view.all), []);
    }
    if (change !== 'offline') { h.queue.push(outage()); await view.refresh(); }
    assert.deepEqual(ids(view.all), change === '403' ? [] : [first]);
    assert.deepEqual(ids(disk().items), [first, second]);
  });
}
test('a superseding refresh cannot promote the previous partial preview into a confirmed list', async () => {
  const { view, client } = setup(true);
  h.queue.push(page([movie(later)])); await view.refresh();
  const entered = h.deferred(), finish = h.deferred();
  const items = client.items.bind(client);
  client.items = async params => {
    if (params.some(p => p.key === 'StartIndex' && p.value === '1')) entered.resolve();
    return items(params);
  };
  h.queue.push(page([movie('partial')], 2), finish.promise, outage());
  const old = view.refresh(); await entered.promise;
  assert.deepEqual(ids(view.all), ['partial']);
  await view.refresh();
  finish.resolve(page([movie('late')], 2)); await old;
  assert.deepEqual(ids(view.all), [later]);
  assert.equal(view.usingCache, true);
});
test('raw non-UUID IDs stay distinct, with alias validation scoped to favorites', async () => {
  const { view } = setup(false); h.queue.push(page([movie('key'), movie('KEY')]));
  await view.refresh(); assert.deepEqual(ids(view.all), ['key', 'KEY']);
  h.queue.push(page([movie(first), movie(alias)]));
  assert.deepEqual(ids(await A.allItems([{ key: 'ParentId', value: 'box' }])), [first, alias]);
});

test('A pending position and an unsynced seed survive publication without entering the complete catalog', async () => {
  const { local } = setup(true);
  const extra = movie('unsynced');
  A.experience.update(s => {
    s.positions = [{ id: alias, item: movie(alias), revision: 11, ticks: 9800000 }];
    s.pending = [{ id: extra.Id, item: extra, revision: 12, field: 'favorite', value: true }];
  });
  const next = h.activate('owner'), view = Object.assign(new Favorites(), { client: next });
  const intent = bytes(local, 'experience');
  assert.equal(A.snapshot.items[0].UserData.PlaybackPositionTicks, 9800000);
  assert.ok(A.snapshot.items.some(x => x.Id === extra.Id));
  h.queue.push(page([movie(first)])); await view.refresh();
  assert.deepEqual(ids(view.all), [first, extra.Id]);
  assert.equal(view.all[0].UserData.PlaybackPositionTicks, 9800000);
  assert.equal(A.snapshot.items[0].UserData.PlaybackPositionTicks, 9800000);
  assert.ok(A.snapshot.items.some(x => x.Id === extra.Id));
  assert.deepEqual(ids(disk().items), [first, second]);
  assert.equal(disk().items[0].UserData.PlaybackPositionTicks, history.PlaybackPositionTicks);
  assert.equal(bytes(local, 'experience'), intent);
});

test('storage errors with a numeric HTTP string do not trigger authorization recovery', async () => {
  const { view, original, local } = setup(true);
  const platform = h.platform.get('@ohos.file.fs'), rename = platform.renameSync;
  platform.renameSync = (src, dest) => {
    if (dest === path.join(local.directory, 'library.json')) throw Error('network storage 403');
    return rename(src, dest);
  };
  try { h.queue.push(page([movie(alias)])); await view.refresh(); }
  finally { platform.renameSync = rename; }
  assert.equal(view.authorizationFailed, false); assert.ok(view.message);
  assert.equal(bytes(local), original); assert.equal(view.visibleItems.length, 0);
});

test('equivalent spelling in the response retains the selection of the current row', async () => {
  const { view } = setup(true);
  view.selected = [second]; view.selection = true;
  h.queue.push(page([movie(secondAlias)])); await view.refresh();
  assert.equal(view.visibleItems.length, 1);
  assert.deepEqual(Array.from(view.selected), [view.visibleItems[0].Id]);
});

test('an invalid orphan edit cannot add an unreadable record to a flat catalog', async () => {
  const { view, local } = setup(false);
  const invalid = { ...movie('orphan'), ProductionYear: 'not-a-number', People: [null] };
  A.experience.update(s => { s.pending = [{ id: invalid.Id, item: invalid, revision: 3, field: 'favorite', value: true }]; });
  const intent = bytes(local, 'experience');
  h.queue.push(page([movie(first)])); await view.refresh();
  assert.deepEqual(ids(view.all), [first]); assert.deepEqual(ids(disk().items), [first, second]);
  assert.equal(bytes(local, 'experience'), intent);
});

// Exercise the SDK grid callbacks and real paginated refresh. Geometry is supplied by the fixture.
const favoriteRows = () => Array.from({ length: 30 }, (_, i) => ({
  ...movie(i === 18 ? first : 'film-' + i), Name: 'Movie ' + String(i).padStart(2, '0')
}));
const settleGrid = async () => { for (let i = 0; i < 8; i++) await new Promise(setImmediate); };
async function gridVisit({ compact = false, y = -17.5, index = 18, automatic = true } = {}) {
  const { client } = setup(true);
  const options = new NetworkOptions(); options.autoCache = automatic; NetworkPolicy.publish(options);
  const { render, flat } = require('./brand-forms.test.cjs');
  const rows = favoriteRows(), jumps = [], resets = [], listeners = new Set(), measured = [];
  const ui = render('Favorites', { appService: A, appLock: AppLock, experienceStore: A.experience,
    client, visible: true, locked: false, viewportWidth: compact ? 760 : 360, viewportHeight: compact ? 310 : 780,
    landscape: compact, scroller: {
      getItemRect(cell) {
        measured.push(cell);
        if (y === null) throw Error('unbound');
        return { height: 180, width: 105, y, x: 0 };
      },
      scrollTo(value) { resets.push([value.xOffset, value.yOffset]); },
      scrollToIndex(cell, smooth, align, options) {
        jumps.push([cell, smooth, align, options?.extraOffset?.value, options?.extraOffset?.unit]);
      }
    }
  });
  const p = ui.view, context = p.getUIContext();
  p.getUIContext = () => ({ ...context, getUIObserver: () => ({
    on(event, fn) { assert.equal(event, 'didLayout'); listeners.add(fn); },
    off(event, fn) { assert.equal(event, 'didLayout'); assert.ok(listeners.delete(fn)); }
  }) });
  const layout = () => { for (const fn of [...listeners]) fn(); };
  h.queue.push(page(rows)); p.onPageShow(); await settleGrid();
  assert.equal(p.busy, false); assert.deepEqual(ids(p.visibleItems), ids(rows));
  resets.length = 0;
  ui.roots.length = 0; p.gridDataChanged(); p.initialRender();
  const grid = flat(ui.roots).find(n => n.type === 'Grid');
  const position = (cell) => grid.attrs.onScrollIndex?.[0](cell, cell + 5);
  const move = () => grid.attrs.onScrollStart?.[0]();
  position(index + (compact ? 1 : 0));
  const leave = () => {
    const item = p.visibleItems[20]; p.choose(item);
    assert.equal(ui.events.at(-1)[1], 'pages/Detail');
    p.onPageHide();
  };
  const close = () => { p.onPageHide(); p.aboutToDisappear(); assert.equal(listeners.size, 0); };
  return { p, client, rows, jumps, resets, listeners, measured, position, move, leave, layout, close };
}

async function returnWithPreview(f) {
  f.leave();
  const gate = h.deferred();
  h.queue.push(page(f.rows.slice(0, 3), 30), gate.promise);
  f.p.onPageShow(); await settleGrid();
  assert.deepEqual(offsets(), ['0', '0', '3']);
  assert.equal(f.p.busy, true); assert.equal(f.p.preview, true);
  assert.deepEqual(ids(f.p.visibleItems), ids(f.rows.slice(0, 3)));
  f.position(0); f.layout(); assert.deepEqual(f.jumps, []);
  return async (tail = f.rows.slice(3)) => {
    gate.resolve(page(tail, 30)); await settleGrid();
    assert.equal(f.p.busy, false); assert.equal(f.p.message, '');
  };
}

for (const [from, to] of [[false, false], [true, true], [false, true], [true, false]]) {
  test('favorites return keeps the visible title through a short preview, compact ' + from + ' to ' + to, async () => {
    const f = await gridVisit({ compact: from, automatic: !from });
    const finish = await returnWithPreview(f);
    f.p.landscape = to; f.p.viewportHeight = to ? 310 : 780; f.p.viewportWidth = to ? 760 : 360;
    const tail = f.rows.slice(3); tail[15] = { ...tail[15], Id: alias, ProductionYear: 2026 };
    await finish(tail);
    assert.equal(f.p.visibleItems[18].ProductionYear, 2026);
    assert.deepEqual(f.jumps, []); assert.deepEqual(f.resets, []);
    assert.equal(f.listeners.size, 1, 'a shortened favorites preview must not lose the original viewport');
    f.layout(); f.layout();
    assert.deepEqual(f.measured, [from ? 19 : 18]);
    assert.deepEqual(f.jumps, [[to ? 19 : 18, false, 'start', 17.5, 'vp']]);
    assert.deepEqual(offsets(), ['0', '0', '3']); f.close();
  });
}

test('same-filter refresh follows media identity after a title moves', async () => {
  const f = await gridVisit();
  const next = [...f.rows]; next[18] = { ...next[18], Name: 'Before all others' };
  h.queue.push(page(next)); await f.p.refresh();
  assert.equal(f.p.visibleItems[0].Id, first);
  f.layout(); assert.deepEqual(f.jumps, [[0, false, 'start', 17.5, 'vp']]); f.close();
});

test('return uses the adjacent title after the former first item is removed', async () => {
  const f = await gridVisit({ y: null });
  f.leave();
  const updated = f.rows.filter((_, i) => i !== 0 && i !== 18);
  h.queue.push(page(updated)); f.p.onPageShow(); await settleGrid(); f.layout();
  assert.equal(f.p.visibleItems[17].Id, 'film-19');
  assert.deepEqual(f.jumps, [[17, false, 'start', undefined, undefined]]); f.close();
});

test('an unrelated replacement list never inherits a favorites position', async () => {
  const f = await gridVisit();
  f.leave();
  h.queue.push(page(f.rows.map((row, i) => ({ ...row, Id: 'other-' + i }))));
  f.p.onPageShow(); await settleGrid(); f.layout();
  assert.equal(f.p.visibleItems.length, 30); assert.deepEqual(f.jumps, []); f.close();
});

for (const status of [401, 403, 408]) test('no favorites position survives HTTP ' + status, async () => {
  const f = await gridVisit();
  f.leave(); h.queue.push({ responseCode: status, result: '{}' });
  f.p.onPageShow(); await settleGrid(); f.layout();
  assert.equal(f.p.visibleItems.length, 0); assert.deepEqual(f.jumps, []); f.close();
});

for (const action of ['scroll', 'filter', 'lock', 'token', 'hide', 'new refresh']) {
  test('a delayed favorites page cannot reposition after ' + action, async () => {
    const f = await gridVisit();
    const finish = await returnWithPreview(f);
    if (action === 'scroll') f.move();
    if (action === 'filter') { f.p.query = 'Movie 1'; f.p.filter(); }
    if (action === 'lock') { f.p.locked = true; f.p.lockChanged(); f.p.locked = false; }
    if (action === 'token') f.client.session.token += '-new';
    if (action === 'hide') f.p.onPageHide();
    if (action === 'new refresh') { h.queue.push(page([movie('replacement')])); await f.p.refresh(); }
    await finish(); f.layout();
    if (action === 'filter') assert.deepEqual(f.resets, [[0, 0]]);
    if (action === 'new refresh') assert.deepEqual(ids(f.p.visibleItems), ['replacement']);
    assert.deepEqual(f.jumps, []); f.close();
  });
}

for (const action of ['scroll', 'filter', 'hide', 'dispose', 'lock', 'account']) {
  test('favorites layout callback expires on ' + action, async () => {
    const f = await gridVisit();
    const finish = await returnWithPreview(f); await finish();
    assert.equal(f.listeners.size, 1); const [late] = f.listeners;
    if (action === 'scroll') f.move();
    if (action === 'filter') { f.p.query = 'Movie 1'; f.p.filter(); }
    if (action === 'hide') f.p.onPageHide();
    if (action === 'dispose') f.p.aboutToDisappear();
    if (action === 'lock') { f.p.locked = true; f.p.lockChanged(); f.p.locked = false; }
    if (action === 'account') h.activate('new');
    if (action !== 'account') assert.equal(f.listeners.size, 0);
    f.layout(); late(); assert.deepEqual(f.jumps, []); f.close();
  });
}

test('a refresh at the top does not reposition unchanged favorites', async () => {
  const f = await gridVisit({ index: 0, y: 0 });
  const finish = await returnWithPreview(f); await finish(); f.layout();
  assert.deepEqual(f.jumps, []); f.close();
});

for (const index of [18, 12]) test('offline return only restores locally present media at ' + index, async () => {
  const f = await gridVisit({ index });
  f.leave(); A.experience.update(s => { s.offline = true; });
  f.p.onPageShow(); await settleGrid(); f.layout();
  assert.deepEqual(offsets(), ['0']); assert.equal(f.p.usingCache, true);
  assert.deepEqual(ids(f.p.visibleItems), [first]);
  assert.deepEqual(f.jumps, index === 18 ? [[0, false, 'start', 17.5, 'vp']] : []);
  f.close();
});

test('a replaced session while away discards the old grid position', async () => {
  const f = await gridVisit();
  f.leave(); f.client.session.token += '-new';
  h.queue.push(page(f.rows)); f.p.onPageShow(); await settleGrid(); f.layout();
  assert.equal(f.p.visibleItems.length, 30); assert.deepEqual(f.jumps, []); f.close();
});

function warmFavorites(size = 601) {
  const { view, client } = setup(false);
  const rows = Array.from({ length: size }, (_, i) => {
    const id = String(size - i).padStart(4, '0');
    return { ...movie('cache-' + id), Name: 'Title ' + id, Genres: ['Drama'] };
  });
  A.snapshot = h.snapshot(rows);
  A.local.saveSnapshot(A.snapshot);
  const resume = h.deferred();
  let turns = 0;
  view.nextIndexTurn = async () => { if (++turns === 1) await resume.promise; };
  return { view, client, rows, resume: () => resume.resolve(), turns: () => turns };
}
test('cold entry shows the first 200 names and starts the server read before expanding the cache', async () => {
  const { view, resume, turns, client } = warmFavorites();
  const tail = h.deferred(), starts = [];
  client.items = async params => {
    const offset = Number(params.find(p => p.key === 'StartIndex').value);
    starts.push([offset, turns(), view.all.length]);
    return offset === 0 ? { Items: [movie('server-first')], TotalRecordCount: 2 } : tail.promise;
  };
  view.selection = true; view.selected = ['cache-0601'];
  const reading = view.refresh(); await settleGrid();
  assert.deepEqual(starts.map(s => s[0]), [0, 1]);
  assert.deepEqual(starts[0], [0, 0, 200]);
  assert.equal(view.preview && view.busy && view.usingCache, true);
  assert.deepEqual(ids(view.visibleItems), Array.from({ length: 200 }, (_, n) => 'cache-' + String(n + 1).padStart(4, '0')));
  assert.deepEqual(plain(view.selected), ['cache-0601']);
  view.query = 'Title 0601'; view.filter();
  assert.deepEqual(ids(view.visibleItems), []);
  resume(); await settleGrid();
  assert.equal(turns(), 4);
  assert.equal(view.preview && view.usingCache, true);
  assert.equal(view.categoryCounts.get('Movie'), 601);
  assert.deepEqual(ids(view.visibleItems), ['cache-0601']);
  tail.resolve({ Items: [{ ...movie('server-last'), Name: 'Title 0601' }], TotalRecordCount: 2 });
  await reading;
  assert.deepEqual(ids(view.visibleItems), ['server-last']);
  assert.equal(view.preview || view.usingCache || view.busy, false);
});
test('pending removals and newly added seeds affect the ordered preview before the full cache', async () => {
  const { view, resume } = warmFavorites();
  const seed = { ...movie('added'), Name: 'A local addition' };
  A.experience.update(state => { state.pending = [
    { id: 'added', item: seed, field: 'favorite', value: true, revision: 1 },
    { id: 'cache-0001', field: 'favorite', value: false, revision: 2 }
  ]; });
  const reply = h.deferred(); h.queue.push(reply.promise);
  const running = view.refresh();
  assert.equal(view.visibleItems.length, 200);
  assert.deepEqual(ids(view.visibleItems.slice(0, 2)), ['added', 'cache-0002']);
  view.removeMovie('cache-0003');
  resume(); await settleGrid();
  assert.equal(view.all.length, 600);
  assert.ok(!ids(view.all).includes('cache-0003'));
  assert.equal(view.visibleItems[0].Id, 'added');
  reply.resolve(page([])); await running;
  assert.deepEqual(ids(view.visibleItems), ['added']);
});
for (const outcome of ['success', '403', '503', 'hide', 'renew', 'account', 'lock', 'refresh']) {
  test('a late full cache cannot overwrite ' + outcome, async () => {
    const { view, client, resume, turns } = warmFavorites();
    const reply = h.deferred();
    h.queue.push(reply.promise);
    const running = view.refresh(); await settleGrid();
    assert.deepEqual(offsets(), ['0']);
    assert.equal(turns(), 1); assert.equal(view.visibleItems.length, 200);
    if (outcome === 'hide') view.onPageHide();
    if (outcome === 'renew') client.session.token += '-new';
    if (outcome === 'account') h.activate('other');
    if (outcome === 'lock') { view.locked = true; view.lockChanged(); view.locked = false; }
    if (outcome === 'refresh') {
      h.queue.push(page([movie('new')]));
      await view.refresh();
      assert.deepEqual(ids(view.visibleItems), ['new']);
    }
    reply.resolve(outcome === '403' ? { responseCode: 403, result: '{}' } :
      outcome === '503' ? outage() : page([movie('live')]));
    await running;
    if (outcome === 'success') assert.deepEqual(ids(view.visibleItems), ['live']);
    if (outcome === '403') { assert.equal(view.authorizationFailed, true); assert.equal(view.all.length, 0); }
    if (outcome === '503') { assert.ok(view.cacheRetryRevision); assert.equal(view.visibleItems.length, 601); }
    if (['hide','renew','lock','account'].includes(outcome)) assert.equal(view.visibleItems.length, 200);
    const rows = view.visibleItems, before = turns();
    resume(); await settleGrid();
    assert.equal(view.visibleItems, rows); assert.equal(turns(), before);
  });
}
test('same-page refresh retains a complete grid through a short first network page', async () => {
  const { view, rows, resume } = warmFavorites(401);
  const pages = () => [page(rows.slice(0, 200), 401), page(rows.slice(200, 400), 401), page(rows.slice(400), 401)];
  resume(); h.queue.push(...pages()); await view.refresh();
  const shown = view.visibleItems;
  assert.equal(shown.length, 401);
  view.selection = true; view.selected = ['cache-0401'];
  const gate = h.deferred();
  h.queue.push(page([movie('other')], 2), gate.promise);
  const refresh = view.refresh();
  assert.equal(view.visibleItems, shown);
  await settleGrid();
  assert.equal(view.all.length, 401);
  assert.deepEqual(plain(view.selected), ['cache-0401']);
  gate.resolve(page([rows[0]], 2)); await refresh;
  assert.deepEqual(ids(view.all), ['other', 'cache-0401']);
  assert.deepEqual(plain(view.selected), ['cache-0401']);
});
test('preview agrees with the full index for tied names, alias IDs and unordered pages', () => {
  const { FavoriteIndex } = h.load('utils/FavoriteIndex.ts');
  const rows = Array.from({ length: 1506 }, (_, n) => ({ ...movie('row-' + n), Name: ['Ö','İ','a','Å','A'][n % 5] }));
  rows[0].Id = first; rows[900].Id = alias; rows[900].Name = 'AA';
  const expected = new FavoriteIndex(rows).filter({ category: '', genre: '', query: '', order: 'name', unwatched: false });
  assert.deepEqual(ids(FavoriteIndex.cachePreview(rows)), ids(expected.slice(0, 200)));
});

function largeRefresh(size = 1506) {
  const { view, client } = setup(false);
  const rows = Array.from({ length: size }, (_, n) => movie('item-' + n));
  const starts = [];
  client.items = async params => {
    const offset = Number(params.find(p => p.key === 'StartIndex').value);
    starts.push(offset);
    return { Items: rows.slice(offset, offset + 200), TotalRecordCount: rows.length };
  };
  return { view, client, rows, starts };
}
test('eight pages publish one early preview and the reconciled favorites only', async () => {
  const { view, starts } = largeRefresh();
  const published = [], apply = view.filter.bind(view);
  view.filter = (...args) => { apply(...args); published.push([view.preview, view.visibleItems.length]); };
  let turns = 0;
  view.nextIndexTurn = async () => { ++turns; assert.equal(view.visibleItems.length, 200); };
  await view.refresh();
  assert.deepEqual(starts, [0, 200, 400, 600, 800, 1000, 1200, 1400]);
  assert.deepEqual(published, [[true, 1], [true, 200], [false, 1506]]);
  assert.ok(turns >= 7);
  assert.equal(view.categoryCounts.get('Movie'), 1506);
  const index = view.favoriteIndex;
  view.query = 'item-1505'; view.filter();
  assert.equal(view.favoriteIndex, index);
  assert.deepEqual(ids(view.visibleItems), ['item-1505']);
});
test('a single complete page has no redundant online preview', async () => {
  const { view } = largeRefresh(200), stages = [], apply = view.filter.bind(view);
  view.filter = (...args) => { apply(...args); stages.push(view.visibleItems.length); };
  await view.refresh();
  assert.deepEqual(stages, [1, 200]);
});
for (const action of ['hide', 'renewal', 'account', 'lock', 'replace', 'dispose', 'delete']) {
  test('index preparation overlaps ' + action + ' without publishing obsolete rows', async () => {
    const { view, client } = largeRefresh(601);
    const pause = h.deferred(), started = h.deferred();
    let turns = 0;
    view.nextIndexTurn = async () => {
      if (++turns === 1) { started.resolve(); await pause.promise; }
    };
    const running = view.refresh();
    await Promise.race([started.promise, running.then(() => { throw Error('did not yield'); })]);
    assert.equal(view.visibleItems.length, 200);
    if (action === 'hide') view.onPageHide();
    if (action === 'dispose') view.aboutToDisappear();
    if (action === 'renewal') client.session.token += '-changed';
    if (action === 'account') h.activate('another');
    if (action === 'lock') { view.locked = true; view.lockChanged(); view.locked = false; }
    if (action === 'replace') {
      const replacement = h.deferred();
      client.items = async () => replacement.promise;
      const newer = view.refresh();
      await settleGrid();
      assert.equal(turns, 5, 'the newer refresh finished its own four cache slices');
      replacement.resolve({ Items: [movie('replacement')], TotalRecordCount: 1 });
      await newer;
    }
    if (action === 'delete') {
      view.removeMovie('item-600');
      view.query = 'item-60'; view.filter();
    }
    const before = view.visibleItems;
    // A newer refresh builds its own cached index while the old draft is still paused.
    const atRelease = turns;
    if (action === 'replace') assert.equal(atRelease, 5);
    else assert.equal(atRelease, 1);
    pause.resolve(); await running;
    if (action === 'delete') {
      assert.equal(view.all.length, 600);
      assert.deepEqual(ids(view.visibleItems), ['item-60']);
      assert.equal(view.categoryCounts.get('Movie'), 600);
    } else {
      assert.equal(view.visibleItems, before);
      assert.equal(turns, atRelease);
      if (action === 'replace') assert.deepEqual(ids(view.all), ['replacement']);
    }
  });
}
test('large offline lists yield before publication and never start an online read', async () => {
  const { view, rows, starts } = largeRefresh(602);
  A.experience.update(state => { state.offline = true; });
  const read = A.cachedFavorites;
  let passes = 0;
  view.nextIndexTurn = async () => {
    ++passes;
    assert.equal(view.all.length, 0);
    if (passes === 1) view.query = 'item-601';
  };
  A.cachedFavorites = () => rows;
  try { await view.refresh(); } finally { A.cachedFavorites = read; }
  assert.ok(passes >= 3);
  assert.deepEqual(starts, []);
  assert.equal(view.all.length, 602);
  assert.deepEqual(ids(view.visibleItems), ['item-601']);
  assert.equal(view.usingCache, true);
});
test('sliced index matches synchronous Unicode, UUID, genre and playback ordering across boundaries', async () => {
  const { FavoriteIndex } = h.load('utils/FavoriteIndex.ts');
  const rows = Array.from({ length: 1506 }, (_, n) => ({
    ...movie(String(n)), Name: 'İstanbul ' + (n % 17), Genres: [n % 2 ? 'ΔΡΆΜΑ' : 'Drama'],
    UserData: { Played: n % 3 === 0, PlaybackPositionTicks: n % 7 === 0 ? 100 : 0 }
  }));
  rows[199].Id = first; rows[200].Id = alias;
  const index = new FavoriteIndex(rows);
  const prepared = await FavoriteIndex.prepare(rows, async () => true);
  assert.equal(prepared.count(''), 1505);
  assert.deepEqual(prepared.genres('Movie'), index.genres('Movie'));
  for (const order of ['continue', 'name', 'nameDesc']) {
    for (const genre of ['', 'Drama']) {
      const filter = { order, query: 'stanbul', category: 'Movie', genre, unwatched: !!genre };
      assert.deepEqual(ids(prepared.filter(filter)), ids(index.filter(filter)));
    }
  }
});

// A short cache must have the same read lifetime as the sliced large-cache path.
for (const count of [0, 1, 200, 201]) {
  test('a renewed session cannot commit a late second page with ' + count + ' cached favorites', async () => {
    const { view, client, local } = setup(false), reply = h.deferred();
    A.snapshot = h.snapshot(Array.from({ length: count }, (_, i) => movie('cached-' + i)));
    A.local.saveSnapshot(A.snapshot);
    const original = bytes(local), snapshot = A.snapshot;
    h.queue.push(page([movie('preview')], 2), reply.promise);
    const reading = view.refresh(true);
    await settleGrid();
    assert.deepEqual(offsets(), ['0', '1']);
    const visible = ids(view.all);
    client.session.token += '-renewed';
    reply.resolve(page([movie('stale')], 2));
    await reading;
    assert.equal(bytes(local), original, 'old response wrote to the catalog file');
    assert.equal(A.snapshot, snapshot, 'a past login must not replace the shared catalog');
    assert.deepEqual(ids(view.all), visible);
    assert.equal(view.busy || view.pulling, false);
    h.queue.push(page([movie('fresh')]));
    await view.refresh();
    assert.deepEqual(ids(view.all), ['fresh']); assert.equal(view.preview, false);
  });
}

for (const change of ['renewal', 'store', 'device', 'permit', 'dispose', 'lock cycle']) {
  test('a late first page cannot publish a preview or fetch the next page after ' + change, async () => {
    const { client, view, local, original } = setup(true);
    const reply = h.deferred();
    h.queue.push(reply.promise, page([movie('late')], 2));
    const reading = view.refresh();
    await settleGrid(); assert.deepEqual(offsets(), ['0']);
    const before = view.all;
    const owner = A.experience;
    try {
      if (change === 'renewal') client.session.token += '-new';
      if (change === 'store') A.experience = undefined;
      if (change === 'device') client.session.deviceId += '-new';
      if (change === 'permit') AppLock.locked = true;
      if (change === 'dispose') view.aboutToDisappear();
      if (change === 'lock cycle') { view.locked = true; view.lockChanged(); view.locked = false; }
      reply.resolve(page([movie('stale')], 2)); await reading;
      assert.deepEqual(offsets(), ['0']);
      assert.equal(view.all, before); assert.equal(bytes(local), original);
      assert.equal(view.message, ''); assert.equal(view.busy, false);
    } finally { AppLock.locked = false; A.experience = owner; }
  });
}

for (const status of [401, 403, 503]) {
  test('renewal discards delayed HTTP ' + status + ' without a login, retry or fallback', async () => {
    const { view, client, original, local } = setup(true), reply = h.deferred();
    let login = 0; view.reauthenticate = () => { login++; };
    h.queue.push(reply.promise);
    const reading = view.refresh();
    await settleGrid();
    const before = view.all;
    client.session.token += '-new';
    reply.resolve({ responseCode: status, result: '{}' }); await reading;
    assert.equal(view.all, before); assert.equal(view.authorizationFailed, false); assert.equal(login, 0);
    assert.equal(view.message, ''); assert.equal(view.readReport, undefined);
    assert.equal(view.cacheRetryRevision, 0); assert.equal(bytes(local), original);
  });
}

for (const action of ['hide', 'replace', 'dispose', 'lock']) {
  test('cancel the active favorite transport on ' + action + ' without closing a sibling request', async () => {
    const { view, client, local, original } = setup(true);
    const reply = h.deferred(), sibling = h.deferred(), fresh = h.deferred();
    let finished = false;
    h.queue.push(page([movie('preview')], 2), reply.promise, sibling.promise);
    const reading = view.refresh(true).then(() => { finished = true; });
    await settleGrid();
    const other = client.items(); await settleGrid();
    assert.deepEqual(offsets(), ['0', '1', null]);
    h.queue.push(fresh.promise);
    if (action === 'lock') { view.locked = true; view.lockChanged(); }
    if (action === 'hide') view.onPageHide();
    if (action === 'dispose') view.aboutToDisappear();
    const next = action === 'replace' ? view.refresh(true) : undefined;
    await settleGrid();
    const cancelled = finished;
    if (action === 'lock') { view.locked = false; view.lockChanged(); await settleGrid(); }
    reply.resolve(page([movie('late')], 2));
    sibling.resolve(page([movie('sibling')]));
    await reading;
    if (!cancelled) { fresh.resolve(page([movie('late')])); await next; }
    assert.equal(cancelled, true, 'must settle before the transport responds');
    assert.deepEqual(ids((await other).Items), ['sibling']);
    assert.equal(bytes(local), original);
    const reload = action === 'lock' || action === 'replace';
    assert.equal(view.busy, reload); assert.equal(view.pulling, action === 'replace');
    assert.deepEqual(offsets().slice(3), reload ? ['0'] : []);
    fresh.resolve(page([movie(first)])); await next; await settleGrid();
    if (reload) { assert.deepEqual(ids(view.all), [first]); assert.equal(view.preview, false); }
    assert.equal(view.busy || view.pulling, false);
  });
}
for (const restore of [false, true]) {
  for (const atStart of [true, false]) {
    test('favorite edit releases only its unfinished refresh before the write settles, restore=' + restore +
      ', first page=' + atStart, async () => {
      const { view, client, local } = setup(true);
      const late = h.deferred(), write = h.deferred(), sibling = h.deferred();
      const target = restore ? movie(first) : movie(second);
      if (restore) view.undoItems = [target];
      if (!atStart) h.queue.push(page([movie(second)], 2));
      h.queue.push(late.promise, sibling.promise, write.promise);
      let stopped = false, otherDone = false;
      const reading = view.refresh(true).then(() => { stopped = true; });
      await settleGrid();
      const other = client.items().then(result => { otherDone = true; return result; });
      await settleGrid();
      const pages = atStart ? ['0'] : ['0', '1'];
      assert.deepEqual(offsets(), [...pages, null]);
      assert.equal(view.pulling, true);
      assert.equal(stopped, false);
      const editing = view.batch([target], restore);
      await settleGrid();
      const during = { stopped, otherDone, busy: view.busy, editing: view.editing, pulling: view.pulling };
      const request = h.requests.at(-1);
      write.resolve(h.response({ IsFavorite: restore }));
      await editing;
      const saved = bytes(local), feedback = view.message;
      // Cancellation must also retire the read's unlock callback, even when the platform ignores destroy().
      view.locked = true; view.lockChanged();
      view.locked = false; view.lockChanged();
      await settleGrid();
      late.resolve(atStart ? { responseCode: 401, result: '{}' } : page([movie('stale')], 2));
      sibling.resolve(page([movie('sibling')]));
      await reading;
      assert.deepEqual(ids((await other).Items), ['sibling']);
      assert.deepEqual(during, { stopped: true, otherDone: false, busy: true, editing: true, pulling: false });
      assert.deepEqual(offsets(), [...pages, null, null]);
      assert.equal(request.options.method, restore ? 'POST' : 'DELETE');
      assert.ok(new URL(request.url).pathname.endsWith('/' + target.Id));
      assert.equal(bytes(local), saved);
      assert.equal(view.authorizationFailed, false);
      assert.equal(view.message, feedback);
      assert.equal(view.busy || view.pulling || view.editing, false);
      assert.deepEqual(ids(view.all), restore ? [second, first] : []);
      assert.deepEqual(ids(view.undoItems), restore ? [] : [second]);
      assert.equal(A.experience.snapshot().pending.length, 0);
    });
  }
}
test('an empty edit cannot interrupt an existing favorites page or its commit', async () => {
  const { view } = setup(true), late = h.deferred();
  h.queue.push(page([movie(first)], 2), late.promise);
  const reading = view.refresh();
  await settleGrid();
  await view.batch([], false); await view.batch([], true);
  assert.equal(view.busy, true);
  late.resolve(page([movie(second)], 2));
  await reading;
  assert.deepEqual(offsets(), ['0', '1']);
  assert.deepEqual(ids(view.all), [first, second]);
  assert.equal(view.preview, false);
  assert.equal(disk().items.find(item => item.Id === first).UserData.IsFavorite, true);
});
test('hiding during shared version negotiation prevents the favorite GET but leaves negotiation usable', async () => {
  const { view, client, local, original } = setup(false);
  const gate = h.deferred();
  client.versionResolved = false; client.versionRequest = undefined;
  h.queue.push(gate.promise, page([movie('other')]), page([movie('other')]));
  const reading = view.refresh();
  const other = client.items([{ key: 'SearchTerm', value: 'sibling' }]);
  await settleGrid();
  assert.equal(h.requests.length, 1);
  view.onPageHide();
  gate.resolve(h.response({ Id: client.session.serverId, ProductName: 'Jellyfin Server', Version: '10.10.0' }));
  await reading;
  assert.deepEqual(ids((await other).Items), ['other']);
  assert.equal(h.requests.length, 2);
  assert.equal(new URL(h.requests[1].url).searchParams.get('searchTerm'), 'sibling');
  assert.equal(bytes(local), original);
});


const backup = 'https://backup.invalid/alt';
const verified = () => h.response({ Id: 'server', ProductName: 'Jellyfin Server', Version: '10.10.0' });
const gateway = { responseCode: 503, result: '{}' };
for (const stage of ['first', 'second', 'negotiation']) {
  test('favorites finish all pages on verified fallback during ' + stage, async () => {
    const { client, view, local, original } = setup(true);
    client.session.addresses = [client.session.server, backup];
    if (stage === 'negotiation') client.versionResolved = false;
    const tail = h.deferred();
    if (stage !== 'second') h.queue.push(gateway, verified());
    if (stage === 'negotiation') h.queue.push(verified());
    h.queue.push(page([movie(first)], 2));
    if (stage === 'second') h.queue.push(gateway, verified());
    h.queue.push(tail.promise);
    const reading = view.refresh(); await settleGrid();
    const during = [view.preview, view.busy, bytes(local) === original, ids(view.all)];
    tail.resolve(page([movie(second)], 2)); await reading;
    assert.equal(client.session.server, backup);
    assert.deepEqual(during, [true, true, true, [first]]);
    assert.deepEqual(offsets().filter(x => x !== null), stage === 'negotiation' ? ['0', '1'] :
      stage === 'first' ? ['0', '0', '1'] : ['0', '1', '1']);
    assert.deepEqual(ids(view.all), [first, second]); assert.equal(view.preview, false);
    assert.equal(view.usingCache, false); assert.equal(view.message, '');
    assert.equal(disk().items[0].UserData.IsFavorite, true);
  });
}

for (const status of [403, 503]) test('favorites drop partial results after backup returns ' + status, async () => {
  const { client, view, original, local } = setup(true);
  client.session.addresses = [client.session.server, backup];
  h.queue.push(page([movie(first)], 2), gateway, verified(), { responseCode: status, result: '{}' });
  await view.refresh();
  assert.deepEqual(ids(view.all), status === 403 ? [] : [second]);
  assert.equal(view.authorizationFailed, status === 403); assert.equal(view.usingCache, status === 503);
  assert.equal(bytes(local), original); assert.equal(view.busy, false);
});

test('favorite grid follows a visible title through recovery on the return trip', async () => {
  const f = await gridVisit();
  f.client.session.addresses = [f.client.session.server, backup];
  f.leave();
  h.queue.push(gateway, verified(), page(f.rows));
  f.p.onPageShow(); await settleGrid(); f.layout(); f.layout();
  assert.equal(f.p.preview, false); assert.deepEqual(f.jumps, [[18, false, 'start', 17.5, 'vp']]);
  f.close();
});

for (const change of ['removed', 'token', 'new address']) test('favorites reject an obsolete backup result after ' + change, async () => {
  const { client, view, original, local } = setup(true);
  const gate = h.deferred();
  client.session.addresses = [client.session.server, backup];
  h.queue.push(gateway, verified(), gate.promise);
  const pending = view.refresh(); await settleGrid();
  if (change === 'removed') client.session.addresses = [];
  if (change === 'token') client.session.token += '-new';
  if (change === 'new address') {
    client.session.server = 'https://new.invalid'; client.session.addresses.push(client.session.server);
  }
  gate.resolve(page([movie(first)])); await pending;
  assert.equal(bytes(local), original); assert.equal(view.busy, false);
  assert.deepEqual(ids(view.all), [second]); assert.equal(view.message, '');
});

test('favorite unlock cannot restart a prior session after token renewal', async () => {
  const { client, view, original, local } = setup(true);
  const gate = h.deferred(); h.queue.push(gate.promise, page([movie(first)]));
  const pending = view.refresh(); await settleGrid();
  view.locked = true; view.lockChanged(); client.session.token += '-new';
  view.locked = false; view.lockChanged(); gate.resolve(page([movie('late')])); await pending; await settleGrid();
  assert.equal(h.requests.length, 1); assert.equal(bytes(local), original); assert.equal(view.busy, false);
});


(async () => {
  for (const [name, run] of tests) { await run(); console.log('PASS ' + name); }
  console.log(tests.length + ' favorite refresh tests passed. Host SDK and temporary files only.');
})().catch(e => { console.error(e); process.exitCode = 1; });
