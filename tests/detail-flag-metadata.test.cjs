// Actual Detail actions, generated requests with a queue-backed HTTP adapter, and isolated account files.
const assert = require('node:assert/strict');
const h = require('./feature-regression.test.cjs');
const { render, flat, button } = require('./brand-forms.test.cjs');
const { AppService: A } = h.load('service/AppService.ets');
const { AppLock } = h.load('service/AppLock.ets');
const { Detail } = h.load('pages/Detail.ets');
const detailData = h.load('service/DetailData.ets');
const strings = h.load('utils/Strings.ets');
const tests = [], test = (label, run) => tests.push([label, run]);
const compact = '12345678901234567890123456789012';
const dashed = '12345678-9012-3456-7890-123456789012';
function setup({allow = true, type = 'Movie', selected = false, alias = false} = {}) {
  h.reset();
  const client = h.activate();
  const item = {...h.film(alias ? dashed : 'film'), Type: type, Name: 'Current', Overview: 'Current synopsis',
    CanDelete: allow, CanDownload: allow, PlayAccess: allow ? 'Full' : 'None',
    People: [{Id: 'actor', Name: 'Current cast', Type: 'Actor'}],
    MediaSources: [{Id: 'one', Name: 'Cinema'}, {Id: 'two', Name: 'Director cut'}],
    UserData: {IsFavorite: selected, Played: selected, PlaybackPositionTicks: 370000000, PlayCount: 9,
      LastPlayedDate: '2026-02-03T10:15:00.000Z'}};
  if (type === 'Episode' || type === 'Season') item.SeriesId = 'show';
  if (type === 'Episode') item.SeasonId = 'season';
  if (type === 'Series' || type === 'Season') item.UserData.UnplayedItemCount = 5;
  const old = {...h.film(alias ? compact : 'film'), Type: type, Name: 'Catalog', CanDownload: !allow, CanDelete: !allow,
    PlayAccess: allow ? 'None' : 'Full', MediaSources: [{Id: 'old'}],
    UserData: {IsFavorite: !selected, Played: !selected, PlaybackPositionTicks: 0, PlayCount: 1}};
  A.snapshot = h.snapshot([old]); A.local.saveSnapshot(A.snapshot);
  const props = {item, loaded: true, busy: false, locked: false, visible: true, pageClient: client,
    sourceId: 'two', deletePermissionStale: !allow};
  return {client, item, props, view: Object.assign(new Detail(), props)};
}
function preserved(view, allow, position = 370000000) {
  assert.equal(view.item.Name, 'Current'); assert.equal(view.item.Overview, 'Current synopsis');
  assert.equal(view.item.People[0].Name, 'Current cast');
  assert.deepEqual(Array.from(view.item.MediaSources, s => s.Id), ['one', 'two']);
  assert.equal(view.sourceId, 'two'); assert.equal(view.item.UserData.PlaybackPositionTicks, position);
  assert.equal(view.item.UserData.PlayCount, 9);
  assert.equal(view.item.PlayAccess, allow ? 'Full' : 'None');
  assert.equal(view.item.CanDownload, allow); assert.equal(view.item.CanDelete, allow);
}
for (const allow of [true, false]) for (const selected of [true, false]) for (const favorite of [true, false]) {
  test('current permissions ' + allow + ', previous flags ' + selected + ', favorite action ' + favorite, async () => {
    const {view, item} = setup({allow, selected});
    const before = JSON.stringify(item);
    h.queue.push(h.response({})); await view.setFlag(favorite);
    assert.deepEqual(h.requests.map(r => r.options.method), [selected ? 'DELETE' : 'POST']);
    assert.equal(A.experience.snapshot().pending.length, 0);
    assert.equal(view.item.UserData.IsFavorite, favorite ? !selected : selected);
    assert.equal(view.item.UserData.Played, favorite ? selected : !selected);
    assert.equal(view.item.UserData.LastPlayedDate, item.UserData.LastPlayedDate);
    assert.equal(JSON.stringify(item), before); preserved(view, allow);
    assert.equal(view.canPlay(), allow); assert.equal(view.canDeleteMovie(), allow); assert.equal(view.canDownload(), allow);
    assert.equal(A.local.snapshot().items[0].Name, 'Catalog');
  });
}
for (const allow of [true, false]) test('SDK actions keep version, permission buttons and actual playback target, allowed=' + allow, async () => {
  const {props, item} = setup({allow});
  const ui = render('Detail', {...props, item: h.film(item.Id), sourceId: '', appService: A, appLock: AppLock, detailData, strings,
    viewportWidth: 360, viewportHeight: 740, extraInfo: true}, 2);
  const refresh = () => { ui.roots.length = 0; ui.view.initialRender(); };
  h.queue.push(h.response(item));
  if (allow) h.queue.push(h.response({MediaSources: item.MediaSources}));
  await ui.view.refresh(); refresh();
  const version = () => flat(ui.roots).find(n => n.type === 'Button' && n.attrs.accessibilityText?.[0] === 'Director cut');
  version().attrs.onClick[0](); refresh();
  const active = version().attrs.backgroundColor[0];
  h.queue.push(h.response({IsFavorite: true})); await button(ui, 'favorite').attrs.onClick[0](); refresh();
  assert.ok(button(ui, 'unfavorite')); assert.ok(button(ui, 'mark_played'));
  assert.equal(version().attrs.backgroundColor[0], active);
  assert.equal(Boolean(button(ui, 'server_delete')), allow); assert.equal(Boolean(button(ui, 'download')), allow);
  assert.equal(button(ui, 'continue_play').attrs.enabled[0], allow);
  const requests = h.requests.length;
  if (allow) h.queue.push(h.response({MediaSources: item.MediaSources}));
  const routes = [], prepare = A.detailPlayback;
  A.detailPlayback = async (...args) => { const route = await prepare.apply(A, args); routes.push(route); return route; };
  try { await button(ui, 'continue_play').attrs.onClick[0](); } finally { A.detailPlayback = prepare; }
  assert.equal(h.requests.length, requests + Number(allow)); assert.equal(routes.length, Number(allow));
  if (allow) { assert.equal(routes[0].mediaSourceId, 'two'); assert.equal(routes[0].item.UserData.PlaybackPositionTicks, 370000000); }
});
for (const type of ['Movie', 'Episode', 'Series', 'Season']) test(type + ' retains labels while changing consecutive fields across UUID spellings', async () => {
  const {view} = setup({type, alias: true});
  h.queue.push(h.response({}), h.response({})); await view.setFlag(true);
  if (type === 'Series' || type === 'Season') assert.equal(view.item.UserData.UnplayedItemCount, 5);
  await view.setFlag(false); preserved(view, true); assert.equal(view.item.Id, dashed);
  assert.equal(view.item.UserData.Played, true); assert.equal(view.item.UserData.IsFavorite, true);
  assert.equal(view.item.UserData.UnplayedItemCount, undefined);
  assert.equal(A.local.snapshot().items.length, 1); assert.equal(h.requests.length, 2);
});
for (const mode of ['offline', 'network_failed', 'permission_denied']) test(mode + ' keeps pending intent without granting access', async () => {
  const {client, view} = setup({allow: false});
  let requests = 0;
  view.usingCache = mode === 'offline';
  client.favorite = async () => { requests++; throw Error(mode); };
  await view.setFlag(true);
  assert.equal(requests, Number(mode !== 'offline')); preserved(view, false);
  const state = A.experience.snapshot();
  assert.equal(state.pending.length, 1); assert.equal(state.pending[0].value, true);
  assert.equal(state.syncBlocked, mode === 'permission_denied');
  assert.equal(view.item.UserData.IsFavorite, true); assert.equal(view.item.UserData.Played, false);
  assert.ok(view.message); assert.equal(view.canPlay(), false);
});
for (const mode of ['online', 'download', 'stop', 'new flag', 'hide', 'account']) test('in-flight acknowledgement with ' + mode, async () => {
  const {client, view, item} = setup();
  const entered = h.deferred(), done = h.deferred();
  client.played = () => { entered.resolve(); return done.promise; };
  const pending = view.setFlag(false); await entered.promise;
  if (mode === 'online') A.recordOnlineProgress(client, item, 45000);
  if (mode === 'download') A.recordOfflinePosition(item, 45000);
  if (mode === 'stop') A.recordOfflineStop(item, 45000, 100000);
  if (mode === 'new flag') await A.edit(item, false, false, true);
  if (mode === 'hide') view.onPageHide();
  if (mode === 'account') h.activate('other');
  done.resolve(); await pending;
  if (mode === 'account' || mode === 'hide') {
    assert.equal(view.item, item); assert.equal(view.item.UserData.Played, false); return;
  }
  preserved(view, true, mode === 'new flag' ? 370000000 : 450000000);
  assert.equal(view.item.UserData.Played, !['stop', 'new flag'].includes(mode));
  assert.equal(view.item.UserData.IsFavorite, false);
});
for (const type of ['Movie', 'Episode']) for (const selected of [false, true]) {
  test('offline ' + type + ' toggles watched from ' + selected + ' with a stale catalog alias', async () => {
    const {view, item, client} = setup({type, selected, alias: true});
    view.usingCache = true;
    const before = JSON.stringify(item);
    await view.setFlag(false);
    const ticks = selected ? 370000000 : 0;
    preserved(view, true, ticks);
    assert.equal(view.item.UserData.Played, !selected);
    assert.equal(view.item.UserData.LastPlayedDate, item.UserData.LastPlayedDate);
    assert.equal(JSON.stringify(item), before);
    const state = A.experience.snapshot();
    assert.deepEqual(state.positions.map(p => [p.id, p.ticks, p.viewedAt]), [[compact, ticks, undefined]]);
    assert.equal(state.pending[0].revision, state.positions[0].revision);
    assert.equal(A.local.snapshot().items[0].UserData.PlaybackPositionTicks, ticks);
    assert.equal(h.requests.length, 0);
    A.useClient(client);
    assert.equal(A.snapshot.items[0].UserData.PlaybackPositionTicks, ticks);
    assert.equal(A.snapshot.items[0].UserData.Played, !selected);
  });
}
test('failed local write keeps the displayed item and never calls the server', async () => {
  const {view, item} = setup(), store = A.experience, update = store.update;
  store.update = () => { throw Error('cache_write_failed'); };
  try { await view.setFlag(true); } finally { store.update = update; }
  assert.equal(view.item, item); assert.equal(h.requests.length, 0); assert.equal(view.busy, false); assert.ok(view.message);
});
const rejectedDetail = status => ({ responseCode: status, result: '{}' });
for (const type of ['Movie', 'Episode']) for (const mode of ['offline', 'online', 'completed']) {
  test(type + ' return retains current metadata and applies ' + mode + ' on HTTP 429', async () => {
    const {client, view, item} = setup({type, alias: true});
    view.downloadPath = '/local/selected.mp4';
    const played = {...item, Id: compact};
    const before = JSON.stringify(item);
    if (mode === 'online') A.recordOnlineProgress(client, played, 45000);
    if (mode === 'offline') A.recordOfflinePosition(played, 45000);
    if (mode === 'completed') A.recordOfflineStop(played, 99000, 100000);
    h.queue.push(rejectedDetail(429));
    await view.refresh();
    assert.ok(view.loaded && !view.readReport && view.message && !view.usingCache && !view.busy);
    assert.equal(view.item.UserData.Played, mode === 'completed');
    preserved(view, true, mode === 'completed' ? 0 : 450000000);
    assert.equal(JSON.stringify(item), before);
    assert.equal(h.requests.length, 1);
  });
}
test('ordinary online refresh failure still hides actions behind the retry panel', async () => {
  const {view, item} = setup();
  A.recordOfflinePosition(item, 45000);
  h.queue.push(rejectedDetail(429));
  await view.refresh();
  assert.ok(view.readReport && !view.canAct());
  assert.equal(view.item, item);
});
test('download refresh with no pending state keeps server metadata despite a stale catalog', async () => {
  const {view, item} = setup();
  view.downloadPath = '/local/selected.mp4';
  h.queue.push(rejectedDetail(408));
  await view.refresh();
  assert.ok(view.message && !view.readReport);
  assert.equal(view.item, item);
  preserved(view, true);
});
for (const mode of ['denial', 'initial', 'account', 'hidden', 'superseded']) {
  test('failed detail does not project retained progress after ' + mode, async () => {
    const {client, view, item} = setup();
    A.recordOfflinePosition(item, 45000);
    view.downloadPath = '/local/selected.mp4';
    if (mode === 'initial') view.loaded = false;
    const done = h.deferred();
    client.detail = () => done.promise;
    const task = view.refresh();
    if (mode === 'account') h.activate('other');
    if (mode === 'hidden') view.onPageHide();
    if (mode === 'superseded') {
      client.detail = async () => ({...item, Name: 'New', CanDownload: false});
      await view.refresh();
    }
    done.reject(Error(mode === 'denial' ? 'permission_denied' : 'http_429'));
    await task;
    if (mode === 'superseded') {
      assert.equal(view.item.Name, 'New'); assert.equal(view.message, '');
    } else assert.equal(view.item, item);
    if (mode === 'denial') assert.ok(view.authorizationFailed && !view.loaded);
  });
}
test('an unreadable local store cannot reject the download detail error handler', async () => {
  const {client, view, item} = setup();
  view.downloadPath = '/local/selected.mp4';
  const store = A.experience, snapshot = store.snapshot;
  client.detail = async () => {
    store.snapshot = () => { throw Error('cache_read_failed'); };
    throw Error('http_429');
  };
  try { await view.refresh(); } finally { store.snapshot = snapshot; }
  assert.equal(view.item, item);
  assert.ok(view.message && !view.busy && !view.readReport);
});
let ran = 0;
process.on('beforeExit', () => { if (ran !== tests.length) process.exitCode = 1; });
(async () => {
  for (const [name, run] of tests) { await run(); ran++; console.log('PASS ' + name); }
  console.log(ran + ' detail flag metadata checks passed. SDK and HTTP fixtures with isolated account files.');
})().catch(e => { console.error(e); process.exitCode = 1; });
