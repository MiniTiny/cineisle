// Actual detail services with isolated persistent files; SDK builders and native geometry remain distinct.
const assert = require('node:assert/strict'), fs = require('node:fs'), path = require('node:path');
const h = require('./feature-regression.test.cjs');
const { AppService } = h.load('service/AppService.ets');
const data = h.load('service/DetailData.ets');
const tests = [], test = (name, run) => tests.push([name, run]);
function setup() {
  h.reset(); const client = h.activate('a');
  const item = { Id: 'film', Name: 'Downloaded film', Type: 'Movie', Overview: 'Download-only synopsis', PlayAccess: 'Full', MediaSources: [{ Id: 'one', Name: 'One' }, { Id: 'two', Name: 'Two' }] };
  const records = ['one', 'two'].map((source, index) => {
    const fileId = String(index + 1).padStart(32, '0');
    const file = path.join(AppService.local.directory, 'download-' + fileId + '.mp4'); fs.writeFileSync(file, 'controlled fixture bytes');
    return { id: 'film', item: structuredClone(item), fileId, path: file, mediaSourceId: source, sourceName: source, state: 'complete', progress: 1, subtitleState: 'ready' };
  });
  AppService.downloads = records; AppService.local.saveDownloads(records); assert.equal(AppService.local.downloads().length, 2);
  let calls = 0; client.detail = async () => { calls++; return { ...item, Overview: 'Fresh server synopsis' }; };
  return { client, item, records, calls: () => calls };
}
test('download-only metadata loads offline without full snapshot or HTTP', async () => {
  const f = setup(); AppService.experience.update(s => { s.offline = true; });
  const result = await data.loadDetail(f.client, 'film', f.records[1].path);
  assert.equal(result.item.Overview, 'Download-only synopsis'); assert.equal(result.offline, true);
  assert.equal(f.calls(), 0); assert.equal(AppService.snapshot.items.length, 0);
  result.item.Name = 'UI copy'; assert.equal(f.records[1].item.Name, 'Downloaded film');
});
test('ordinary item-only offline detail retains missing-snapshot behavior', async () => {
  const f = setup(); AppService.experience.update(s => { s.offline = true; });
  await assert.rejects(data.loadDetail(f.client, 'film'), /offline_detail_missing/);
});
test('route constructor uses current owned completed Movie and clones metadata', () => {
  const f = setup(), route = data.downloadDetailRoute(f.records[1]);
  assert.equal(route.downloadPath, f.records[1].path); assert.equal(route.item.Id, 'film');
  route.item.Name = 'Route copy'; assert.equal(f.records[1].item.Name, 'Downloaded film');
});
for (const change of ['removed', 'old-account', 'queued', 'missing', 'Series', 'mismatched-id']) test('route rejects ' + change + ' record', () => {
  const f = setup(), record = f.records[0];
  if (change === 'removed') AppService.downloads = [];
  if (change === 'old-account') h.activate('b');
  if (change === 'queued' || change === 'missing') record.state = change;
  if (change === 'Series') record.item.Type = 'Series';
  if (change === 'mismatched-id') record.item.Id = 'another';
  assert.throws(() => data.downloadDetailRoute(record), /login_required|offline_detail_missing/);
});
for (const fault of ['unknown-path', 'other-item', 'queued', 'missing', 'Series', 'mismatched-id']) test('download metadata fallback rejects ' + fault, async () => {
  const f = setup(); AppService.experience.update(s => { s.offline = true; }); let id = 'film', file = f.records[0].path;
  if (fault === 'unknown-path') file = path.join(AppService.local.directory, 'unknown.mp4');
  if (fault === 'other-item') id = 'other';
  if (fault === 'queued' || fault === 'missing') f.records[0].state = fault;
  if (fault === 'Series') f.records[0].item.Type = 'Series';
  if (fault === 'mismatched-id') f.records[0].item.Id = 'other';
  await assert.rejects(data.loadDetail(f.client, id, file), /offline_detail_missing/);
});
test('online metadata stays fresh even when a download route exists', async () => {
  const f = setup(), result = await data.loadDetail(f.client, 'film', f.records[0].path);
  assert.equal(result.offline, false); assert.equal(result.item.Overview, 'Fresh server synopsis'); assert.equal(f.calls(), 1);
});
for (const failure of ['permission_denied', 'login_expired', 'http_401', 'http_403', 'api_response_invalid', 'disk_full']) test(failure + ' never becomes cached download success', async () => {
  const f = setup(); f.client.detail = async () => { throw Error(failure); };
  await assert.rejects(data.loadDetail(f.client, 'film', f.records[0].path), e => e.message === failure);
});
test('eligible connection fallback keeps its warning and uses current download metadata', async () => {
  const f = setup(); f.client.detail = async () => { throw Error('network_failed'); };
  const result = await data.loadDetail(f.client, 'film', f.records[0].path);
  assert.equal(result.offline, true); assert.equal(result.item.Overview, 'Download-only synopsis'); assert.match(result.warning, /network_failed/);
});
test('late connection failure cannot read the replacement account downloads', async () => {
  const f = setup(), request = h.deferred(); f.client.detail = () => request.promise;
  const pending = data.loadDetail(f.client, 'film', f.records[0].path); h.activate('b'); request.reject(Error('network_failed'));
  await assert.rejects(pending, /login_required/);
});
test('late fallback cannot use a removed download record', async () => {
  const f = setup(), request = h.deferred(); f.client.detail = () => request.promise;
  const pending = data.loadDetail(f.client, 'film', f.records[0].path); AppService.downloads = []; request.reject(Error('network_failed'));
  await assert.rejects(pending, /network_failed/);
});
test('current library snapshot remains preferred over older download metadata', async () => {
  const f = setup(); AppService.snapshot.items = [{ ...f.item, Overview: 'Newer library snapshot' }]; AppService.experience.update(s => { s.offline = true; });
  const result = await data.loadDetail(f.client, 'film', f.records[0].path); assert.equal(result.item.Overview, 'Newer library snapshot');
});
test('fallback overlays current pending edits and position without changing stored metadata', async () => {
  const f = setup(); AppService.experience.update(s => {
    s.offline = true; s.pending = [{ id: 'film', field: 'favorite', value: true, revision: 1 }];
    s.positions = [{ id: 'film', ticks: 90000000, revision: 2, item: f.item }];
  });
  const result = await data.loadDetail(f.client, 'film', f.records[1].path);
  assert.equal(result.item.UserData.IsFavorite, true); assert.equal(result.item.UserData.PlaybackPositionTicks, 90000000);
  assert.equal(f.records[1].item.UserData, undefined); assert.equal(AppService.snapshot.items.length, 0);
});
async function detailPage() {
  const f = setup(); AppService.experience.update(s => { s.offline = true; });
  h.setRoute(data.downloadDetailRoute(f.records[1]));
  const { Detail } = h.load('pages/Detail.ets'), p = new Detail(); p.locked = false; await p.aboutToAppear();
  assert.equal(p.loaded, true); assert.equal(p.usingCache, true); return { ...f, p };
}
// A fresh online detail may omit the selected file's source. The download row still owns the action.
for (const index of [0, 1]) for (const variant of ['absent', 'other', 'both', 'legacy']) {
  test('online detail preserves downloaded file ' + index + ' with sources ' + variant, async () => {
    const f = setup(), picked = f.records[index], sibling = f.records[1 - index];
    const sources = f.item.MediaSources;
    if (variant === 'legacy') {
      delete picked.mediaSourceId;
      picked.sourceName = '';
      AppService.local.saveDownloads(f.records);
      AppService.downloads = AppService.local.downloads();
    }
    const current = AppService.downloads.find(v => v.path === picked.path);
    AppService.experience.update(s => { s.offline = false; s.sourcePreference = sources[1 - index].Name; });
    f.client.detail = async () => ({ ...f.item, Name: 'New title', CanDownload: true,
      MediaSources: variant === 'absent' ? [] : variant === 'other' ? [sources[1 - index]] : sources });
    f.client.playbackInfo = async () => ({ MediaSources: sources });
    h.setRoute(data.downloadDetailRoute(current));
    const { Detail } = h.load('pages/Detail.ets'), p = new Detail();
    p.locked = false;
    await p.aboutToAppear();
    await p.refresh();
    assert.equal(p.usingCache, false);
    assert.equal(p.item.Name, 'New title');
    assert.equal(p.downloadRecord(), current);
    assert.equal(p.record(), current);
    const router = h.platform.get('@ohos.router'), previous = router.pushUrl, routes = [];
    router.pushUrl = async route => { routes.push(route); };
    try { await p.play(); } finally { router.pushUrl = previous; }
    assert.equal(routes.length, 1);
    assert.equal(routes[0].params.filePath, picked.path);
    assert.equal(routes[0].params.offline, true);
    assert.notEqual(routes[0].params.filePath, sibling.path);
    assert.equal(AppService.experience.snapshot().sourcePreference, sources[1 - index].Name);
  });
}
test('a different offline selection remains selected when the server comes back', async () => {
  const f = await detailPage();
  f.p.selectOfflineVersion(f.records[0]);
  AppService.experience.update(s => { s.offline = false; s.sourcePreference = 'Two'; });
  f.client.detail = async () => ({ ...f.item, CanDownload: true, MediaSources: [] });
  f.client.playbackInfo = async () => ({ MediaSources: f.item.MediaSources });
  await f.p.refresh();
  assert.equal(f.p.usingCache, false);
  assert.equal(f.p.downloadRecord(), f.records[0]);
  assert.equal(f.p.record(), f.records[0]);
});
test('actual Detail lifecycle consumes selected download source and plays that path', async () => {
  const f = await detailPage(); assert.equal(f.p.record().mediaSourceId, 'two'); assert.equal(f.p.offlinePath, f.records[1].path);
  const router = h.platform.get('@ohos.router'), previous = router.pushUrl, routes = [];
  router.pushUrl = async value => { routes.push(value); };
  try { await f.p.play(); } finally { router.pushUrl = previous; }
  assert.equal(routes.length, 1); assert.equal(routes[0].url, 'pages/Player');
  assert.equal(routes[0].params.filePath, f.records[1].path); assert.equal(routes[0].params.mediaSourceId, 'two'); assert.equal(routes[0].params.offline, true);
});
test('offline source selection also updates explicit detail fallback context', async () => {
  const f = await detailPage(); f.p.selectOfflineVersion(f.records[0]);
  assert.equal(f.p.offlinePath, f.records[0].path); assert.equal(f.p.downloadPath, f.records[0].path);
  AppService.downloads = [f.records[0]]; await f.p.refresh();
  assert.equal(f.p.loaded, true); assert.equal(f.p.record().mediaSourceId, 'one'); assert.equal(f.p.message, '');
});
test('metadata details remain readable while PlayAccess None keeps playback disabled', async () => {
  const f = setup(); f.records[1].item.PlayAccess = 'None'; AppService.experience.update(s => { s.offline = true; });
  h.setRoute(data.downloadDetailRoute(f.records[1])); const { Detail } = h.load('pages/Detail.ets'), p = new Detail(); await p.aboutToAppear();
  assert.equal(p.loaded, true); assert.equal(p.canPlay(), false);
});
for (const change of ['busy', 'hidden', 'PIN', 'account', 'removed', 'deleted', 'online']) test('offline selection rejects captured control after ' + change, async () => {
  const f = await detailPage();
  if (change === 'busy') f.p.busy = true;
  if (change === 'hidden') f.p.onPageHide();
  if (change === 'PIN') f.p.locked = true;
  if (change === 'account') h.activate('b');
  if (change === 'removed') AppService.downloads = [f.records[1]];
  if (change === 'deleted') f.p.deleted = true;
  if (change === 'online') f.p.usingCache = false;
  f.p.selectOfflineVersion(f.records[0]); assert.equal(f.p.offlinePath, f.records[1].path); assert.equal(f.p.downloadPath, f.records[1].path);
});
for (const invalid of [17, {}]) test('Detail route rejects non-string download context ' + typeof invalid, async () => {
  const f = setup(); h.setRoute({ item: f.item, downloadPath: invalid });
  const { Detail } = h.load('pages/Detail.ets'), p = new Detail(); await p.aboutToAppear(); assert.equal(p.loaded, false); assert.equal(f.calls(), 0);
});
let sdk;
function list(f, extra = {}, scale = 1) {
  sdk = sdk || require('./brand-forms.test.cjs');
  return sdk.render('Downloads', { records: f.records, category: 'complete', categoryChosen: true, visible: true, client: f.client, appService: AppService, detailData: data, ...extra }, scale);
}
function detailButtons(f) { return sdk.flat(f.roots).filter(n => n.type === 'Button' && n.attrs.accessibilityText?.[0] === 'app.string.media_detail'); }
test('actual SDK detail button routes the second source through the real detail use case', async () => {
  const f = setup(), ui = list(f); assert.equal(detailButtons(ui).length, 2);
  detailButtons(ui)[1].attrs.onClick[0](); await Promise.resolve();
  const route = ui.events.find(e => e[0] === 'route'); assert.equal(route[1], 'pages/Detail'); assert.equal(route[2].downloadPath, f.records[1].path);
  assert.equal(route[2].item.Name, 'Downloaded film');
});
for (const scale of [1, 2]) test('detail action keeps existing full-width shared-button layout at ' + scale + 'x', () => {
  const f = setup(), ui = list(f, {}, scale);
  for (const b of detailButtons(ui)) { assert.equal(b.attrs.width[0], '100%'); assert.ok(sdk.flat(b.children).some(n => n.type === 'Image')); }
});
for (const [state, type, category] of [['complete', 'Series', 'complete'], ['queued', 'Movie', 'active'], ['failed', 'Movie', 'failed'], ['missing', 'Movie', 'failed']]) test(state + '/' + type + ' does not gain a Movie detail action', () => {
  const f = setup(); f.records.forEach(r => { r.state = state; r.item.Type = type; }); const ui = list(f, { category }); assert.equal(detailButtons(ui).length, 0);
});
for (const change of ['busy', 'hidden', 'PIN', 'permit', 'account', 'removed']) test('SDK detail callback rejects ' + change + ' state', async () => {
  const f = setup(), ui = list(f), click = detailButtons(ui)[0].attrs.onClick[0];
  if (change === 'busy') ui.view.busy = true;
  if (change === 'hidden') ui.view.onPageHide();
  if (change === 'PIN') ui.view.locked = true;
  if (change === 'permit') ui.AppLock.permit = () => false;
  if (change === 'account') h.activate('b');
  if (change === 'removed') AppService.downloads = [];
  click(); await Promise.resolve(); assert.ok(!ui.events.some(e => e[0] === 'route'));
});
for (const change of ['hidden', 'PIN', 'account']) test('late route failure after ' + change + ' does not publish feedback', async () => {
  const f = setup(), deferred = h.deferred(); let calls = 0;
  const ui = list(f, { router: { pushUrl: () => { calls++; return deferred.promise; } } });
  const pending = ui.view.details(f.records[0]); assert.equal(ui.view.busy, true); await ui.view.details(f.records[0]); assert.equal(calls, 1);
  if (change === 'hidden') ui.view.visible = false;
  if (change === 'PIN') ui.view.locked = true;
  if (change === 'account') h.activate('b');
  deferred.reject(Error('navigation failure')); await pending; assert.equal(ui.view.message, ''); assert.equal(ui.view.busy, false);
});
for (const code of [401, 403]) test('actual HTTP ' + code + ' does not fall back to download metadata', async () => {
  const f = setup(); delete f.client.detail; h.queue.push({ responseCode: code, result: '' });
  await assert.rejects(data.loadDetail(f.client, 'film', f.records[0].path)); assert.equal(h.requests.length, 1);
});
test('actual SDK offline version button updates selected source and download context', () => {
  const f = setup(); sdk = sdk || require('./brand-forms.test.cjs');
  const ui = sdk.render('Detail', { item: f.item, loaded: true, busy: false, usingCache: true, offlinePath: f.records[1].path, downloadPath: f.records[1].path, appService: AppService, detailData: data });
  const button = sdk.flat(ui.roots).find(n => n.type === 'Button' && n.attrs.accessibilityText?.[0] === 'one'); assert.ok(button);
  button.attrs.onClick[0](); assert.equal(ui.view.record().mediaSourceId, 'one'); assert.equal(ui.view.downloadPath, f.records[0].path);
});
test('persisted download-only account restoration supports explicit offline details', async () => {
  const f = setup(); AppService.experience.update(s => { s.offline = true; });
  const { JellyfinClient } = h.load('service/JellyfinClient.ets'), restored = new JellyfinClient({ ...f.client.session }, '10.10.0');
  AppService.useClient(restored); assert.equal(AppService.snapshot.items.length, 0); assert.equal(AppService.downloads.length, 2);
  const record = AppService.downloads[1], result = await data.loadDetail(restored, record.id, record.path);
  assert.equal(result.offline, true); assert.equal(result.item.Overview, 'Download-only synopsis');
});
test('disabling automatic cache fallback still exposes connection failure', async () => {
  const f = setup(), { NetworkPolicy } = h.load('utils/NetworkOptions.ts'), before = NetworkPolicy.snapshot();
  NetworkPolicy.publish({ ...before, autoCache: false }); f.client.detail = async () => { throw Error('network_failed'); };
  try { await assert.rejects(data.loadDetail(f.client, 'film', f.records[0].path), /network_failed/); } finally { NetworkPolicy.publish(before); }
});
test('wrong fresh response identity cannot become downloaded metadata success', async () => {
  const f = setup(); f.client.detail = async () => ({ ...f.item, Id: 'other' });
  await assert.rejects(data.loadDetail(f.client, 'film', f.records[0].path), /api_response_invalid/);
});
test('late online success cannot publish under a replacement account', async () => {
  const f = setup(), request = h.deferred(); f.client.detail = () => request.promise;
  const pending = data.loadDetail(f.client, 'film', f.records[0].path); h.activate('b'); request.resolve(f.item);
  await assert.rejects(pending, /login_required/);
});
(async () => { for (const [name, run] of tests) { await run(); console.log('PASS ' + name); } h.reset(); console.log(`${tests.length} downloaded movie details regressions passed. Native navigation, actual playback and real Jellyfin remain separate.`); })().catch(error => { console.error(error); process.exitCode = 1; });
