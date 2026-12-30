// Original services/lifecycles over isolated persistent files; SDK builders are separate from native decoding.
const assert = require('node:assert/strict'), fs = require('node:fs'), path = require('node:path');
const h = require('./feature-regression.test.cjs');
const { AppService: A } = h.load('service/AppService.ets'), data = h.load('service/DetailData.ets');
const { Detail } = h.load('pages/Detail.ets'), { AppLock } = h.load('service/AppLock.ets');
const { offlineDetailItems } = h.load('utils/OfflineDetails.ts');
const tests = [], test = (name, run) => tests.push([name, run]);
function setup() {
  h.reset(); const client = h.activate(); let requests = 0;
  const series = { Id: 'show', Name: 'Stored Show', Type: 'Series', Overview: 'Stored show overview', Genres: ['Drama'], CommunityRating: 8, UserData: { IsFavorite: false, Played: false } };
  const seasons = [1, 2].map(n => ({ Id: 'season-' + n, Name: 'Stored Season ' + n, Type: 'Season', SeriesId: 'show', SeriesName: series.Name, IndexNumber: n, Overview: 'Stored season ' + n, UserData: { IsFavorite: false, Played: false } }));
  const episodes = [[1, 1], [1, 2], [2, 1]].map(([s, n]) => ({ Id: 'episode-' + s + '-' + n, Name: 'Episode ' + s + '/' + n, Type: 'Episode', SeriesId: 'show', SeriesName: series.Name, SeasonId: 'season-' + s, ParentIndexNumber: s, IndexNumber: n,
    Overview: 'Stored episode overview', MediaSources: ['a', 'b'].map(Id => ({ Id, Name: 'Version ' + Id, Container: 'mp4' })), UserData: { Played: false, IsFavorite: false } }));
  const records = [episodes[2], episodes[1], episodes[0], episodes[0]].map((item, index) => {
    const fileId = String(index + 1).padStart(32, '0'), file = path.join(A.local.directory, 'download-' + fileId + '.mp4'), source = index === 3 ? 'b' : 'a';
    fs.writeFileSync(file, item.Id + '/' + source + ' controlled bytes');
    return { id: item.Id, item: structuredClone(item), fileId, path: file, mediaSourceId: source, sourceName: 'Version ' + source, state: 'complete', progress: 1, subtitleState: 'ready',
      parents: { series: structuredClone(series), season: structuredClone(seasons[item.ParentIndexNumber - 1]) } };
  });
  A.downloads = records; A.local.saveDownloads(records); A.experience.update(s => { s.offline = true; });
  client.detail = async id => { requests++; return structuredClone([series, ...seasons, ...episodes].find(x => x.Id === id)); };
  client.children = async () => []; client.nextUp = async () => [];
  return { client, series, seasons, episodes, records, requests: () => requests };
}
async function parent(f, item = f.series) {
  h.setRoute({ item }); const p = new Detail(); p.locked = false; await p.aboutToAppear(); assert.equal(p.loaded, true); assert.equal(p.usingCache, true); return p;
}
async function routes(run) {
  const router = h.platform.get('@ohos.router'), prior = router.pushUrl, calls = []; router.pushUrl = async value => calls.push(value);
  try { await run(); } finally { router.pushUrl = prior; } return calls;
}
const ids = values => Array.from(values, x => x.Id);
test('cold complete downloads expose real Series and Season metadata without any synchronized catalogue', async () => {
  const f = setup(), client = h.activate(); client.detail = async () => { throw Error('unexpected-network'); };
  assert.equal(A.snapshot.items.length, 0); assert.equal(A.snapshot.syncedAt, 0); assert.equal(A.downloads.length, 4);
  const show = await data.loadDetail(client, 'show'), season = await data.loadDetail(client, 'season-1');
  assert.equal(show.item.Overview, 'Stored show overview'); assert.deepEqual(ids(show.children), ['season-1', 'season-2']);
  assert.equal(season.item.Overview, 'Stored season 1'); assert.deepEqual(ids(season.children), ['episode-1-1', 'episode-1-2']);
  assert.equal(show.offline, true); assert.equal(A.snapshot.items.length, 0); assert.equal(f.requests(), 0);
  assert.ok(A.downloads.every(r => fs.existsSync(r.path))); show.item.Name = 'Route copy'; assert.equal(A.downloads[0].parents.series.Name, 'Stored Show');
});
const seasonId = '11111111222233334444555555555555';
const seasonAlias = '11111111-2222-3333-4444-555555555555';
function aliasedSeason() {
  const f = setup();
  for (const [i, record] of f.records.entries()) {
    if (record.item.ParentIndexNumber !== 1) continue;
    record.item.SeasonId = record.parents.season.Id = i === 1 ? seasonAlias : seasonId;
  }
  A.local.saveDownloads(f.records);
  return f;
}
test('a cold download-only hierarchy merges equivalent parent IDs and retains every episode and file', async () => {
  const f = aliasedSeason(), client = h.activate();
  const show = await data.loadDetail(client, 'show');
  assert.deepEqual(ids(show.children), [seasonAlias, 'season-2']);
  const part = await data.loadDetail(client, seasonId);
  assert.deepEqual(ids(part.children), ['episode-1-1', 'episode-1-2']);
  const route = data.localDetailRoute(part.children[0]);
  assert.equal(route.downloadPath, f.records[2].path);
  assert.equal(A.downloads.length, 4);
});
test('current catalog parent identity and relations outrank downloaded spellings', async () => {
  const f = aliasedSeason(), before = JSON.stringify(A.downloads);
  const current = { ...f.seasons[0], Id: seasonId, Name: 'New name', PlayAccess: 'None' };
  A.snapshot = h.snapshot([current]);
  const show = await data.loadDetail(f.client, 'show');
  assert.deepEqual(ids(show.children), [seasonId, 'season-2']);
  assert.equal(show.children[0].Name, 'New name'); assert.equal(show.children[0].PlayAccess, 'None');
  A.snapshot = h.snapshot([{ ...current, SeriesId: 'another' }]);
  assert.deepEqual(ids((await data.loadDetail(f.client, 'show')).children), ['season-2']);
  assert.equal(JSON.stringify(A.downloads), before);
});
for (const reverse of [true, false]) test('legacy catalog aliases keep the denied copy in lists and direct details ' + reverse, async () => {
  const f = aliasedSeason();
  const a = { ...f.seasons[0], Id: seasonId }, b = { ...a, Id: seasonAlias, PlayAccess: 'None' };
  A.snapshot = h.snapshot(reverse ? [b, a] : [a, b]);
  const show = await data.loadDetail(f.client, 'show');
  assert.deepEqual(ids(show.children), [seasonAlias, 'season-2']);
  assert.equal(data.localDetailRoute(a).item.PlayAccess, 'None');
  const page = await parent(f, a);
  assert.equal(page.item.PlayAccess, 'None'); assert.equal(page.canPlay(), false);
  assert.deepEqual(await routes(() => page.play()), []);
  assert.equal(f.requests(), 0);
});
test('current metadata wins parent and child ID conflicts, including changed relations', async () => {
  const f = setup(); A.snapshot = h.snapshot([{ ...f.series, Overview: 'Current show overview' }, { ...f.seasons[0], Name: 'Current Season' }, { ...f.episodes[0], Name: 'Current Episode' }, { ...f.episodes[1], SeasonId: 'different-season' }]);
  const show = await data.loadDetail(f.client, 'show'), part = await data.loadDetail(f.client, 'season-1');
  assert.equal(show.item.Overview, 'Current show overview'); assert.equal(show.children[0].Name, 'Current Season'); assert.deepEqual(ids(part.children), ['episode-1-1']); assert.equal(part.children[0].Name, 'Current Episode');
});
test('current pending flags and progress overlay both parents and downloaded children without writeback', async () => {
  const f = setup(), before = JSON.stringify(A.downloads); A.experience.update(s => { s.pending = [{ id: 'show', field: 'favorite', value: true, revision: 1 }, { id: 'season-1', field: 'played', value: true, revision: 2 }, { id: 'episode-1-1', field: 'played', value: true, revision: 3 }]; s.positions = [{ id: 'episode-1-2', ticks: 90000000, revision: 4, item: f.episodes[1] }]; });
  const show = await data.loadDetail(f.client, 'show'), part = await data.loadDetail(f.client, 'season-1'); assert.equal(show.item.UserData.IsFavorite, true); assert.equal(show.children[0].UserData.Played, true);
  assert.equal(part.children[0].UserData.Played, true); assert.equal(part.children[1].UserData.PlaybackPositionTicks, 90000000); assert.equal(JSON.stringify(A.downloads), before); assert.equal(A.snapshot.items.length, 0);
});
for (const state of ['queued', 'downloading', 'failed', 'interrupted', 'missing']) test(state + ' downloads never manufacture an offline parent detail', async () => {
  const f = setup(); A.downloads.forEach(r => { r.state = state; }); await assert.rejects(data.loadDetail(f.client, 'show'), /offline_detail_missing/); await assert.rejects(data.loadDetail(f.client, 'season-1'), /offline_detail_missing/);
});
for (const fault of ['legacy', 'wrong-show', 'wrong-season', 'wrong-season-show', 'invalid-DTO', 'wrong-episode-id']) test('parent fallback rejects ' + fault + ' evidence', async () => {
  const f = setup(); for (const r of A.downloads) {
    if (fault === 'legacy') delete r.parents; if (fault === 'wrong-show') r.parents.series.Id = 'other'; if (fault === 'wrong-season') r.parents.season.Id = 'other'; if (fault === 'wrong-season-show') r.parents.season.SeriesId = 'other'; if (fault === 'invalid-DTO') r.parents.series.Genres = [false]; if (fault === 'wrong-episode-id') r.id = 'other';
  }
  await assert.rejects(data.loadDetail(f.client, 'show'), /offline_detail_missing/); await assert.rejects(data.loadDetail(f.client, 'season-1'), /offline_detail_missing/);
});
test('legacy downloaded Episodes still supplement a genuinely cached parent without invented parent DTOs', async () => {
  const f = setup(); A.downloads.forEach(r => { delete r.parents; }); A.snapshot = h.snapshot([f.series, ...f.seasons]); const result = await data.loadDetail(f.client, 'season-1'); assert.deepEqual(ids(result.children), ['episode-1-1', 'episode-1-2']);
});
test('same numbers in another show never leak into these season or episode children', async () => {
  const f = setup(), other = structuredClone(f.records[0]); other.id = other.item.Id = 'other-episode'; other.item.SeriesId = 'other-show'; other.item.SeasonId = 'other-season'; other.parents.series.Id = 'other-show'; other.parents.season.Id = 'other-season'; other.parents.season.SeriesId = 'other-show'; A.downloads.push(other);
  assert.deepEqual(ids((await data.loadDetail(f.client, 'show')).children), ['season-1', 'season-2']); assert.deepEqual(ids((await data.loadDetail(f.client, 'season-2')).children), ['episode-2-1']);
});
test('local child route chooses a concrete current download; ordinary Episode ID fallback remains rejected', async () => {
  const f = setup(); await assert.rejects(data.loadDetail(f.client, 'episode-1-1'), /offline_detail_missing/); const route = data.localDetailRoute(f.episodes[0]); assert.equal(route.downloadPath, f.records[2].path); route.item.Name = 'Copy'; assert.equal(f.records[2].item.Name, 'Episode 1/1'); await data.loadDetail(f.client, route.item.Id, route.downloadPath);
  assert.throws(() => data.localDetailRoute({ ...f.series, Type: 'Movie' }), /offline_detail_missing/); assert.throws(() => data.localDetailRoute({ Id: 'unknown', Name: '', Type: 'Series' }), /offline_detail_missing/);
});
test('pure combined view does not mutate, replace cached metadata or count extra source versions as extra episodes', () => {
  const f = setup(), cached = [{ ...f.series, Name: 'Current' }], a = JSON.stringify(cached), b = JSON.stringify(A.downloads), values = offlineDetailItems(cached, A.downloads);
  assert.equal(values.filter(x => x.Type === 'Episode').length, 3); assert.equal(values.find(x => x.Id === 'show'), cached[0]); assert.equal(JSON.stringify(cached), a); assert.equal(JSON.stringify(A.downloads), b);
});
test('online parent remains fresh and only eligible connection errors can fall back to stored parent metadata', async () => {
  const f = setup(); A.experience.update(s => { s.offline = false; }); const fresh = await data.loadDetail(f.client, 'show'); assert.equal(fresh.offline, false); assert.equal(f.requests(), 1);
  f.client.detail = async () => { throw Error('network_failed'); }; const fallback = await data.loadDetail(f.client, 'show'); assert.equal(fallback.offline, true); assert.deepEqual(ids(fallback.children), ['season-1', 'season-2']); assert.match(fallback.warning, /network_failed/);
});
for (const error of ['http_401', 'http_403', 'permission_denied', 'api_response_invalid', 'disk_full']) test(error + ' never becomes offline parent success', async () => {
  const f = setup(); A.experience.update(s => { s.offline = false; }); f.client.detail = async () => { throw Error(error); }; await assert.rejects(data.loadDetail(f.client, 'show'), e => e.message === error);
});
test('late connection fallback cannot read replacement account parents', async () => {
  const f = setup(), gate = h.deferred(); A.experience.update(s => { s.offline = false; }); f.client.detail = () => gate.promise; const pending = data.loadDetail(f.client, 'show'); h.activate('other'); gate.reject(Error('network_failed')); await assert.rejects(pending, /login_required/); assert.equal(A.downloads.length, 0);
});
test('original lifecycle navigates Series to Season to captured Episode version and back to its real Series', async () => {
  const f = setup(), show = await parent(f), calls = await routes(() => show.openChild(show.children[0])); assert.equal(calls[0].params.item.Id, 'season-1');
  h.setRoute(calls[0].params); const part = new Detail(); part.locked = false; await part.aboutToAppear(); assert.equal(part.loaded, true); assert.deepEqual(ids(part.children), ['episode-1-1', 'episode-1-2']);
  const child = (await routes(() => part.openChild(part.children[0])))[0].params; assert.equal(child.downloadPath, f.records[2].path); h.setRoute(child); const leaf = new Detail(); leaf.locked = false; await leaf.aboutToAppear(); assert.equal(leaf.loaded, true);
  const back = await routes(() => leaf.openSeries()); assert.equal(back[0].params.item.Id, 'show'); h.setRoute(back[0].params); const restored = new Detail(); restored.locked = false; await restored.aboutToAppear(); assert.equal(restored.loaded, true); assert.equal(restored.item.Overview, 'Stored show overview'); assert.equal(f.requests(), 0);
});
test('Series and Season first-episode play resolves original real files and their independent source paths', async () => {
  const f = setup(), show = await parent(f); const first = await routes(() => show.play()); assert.equal(first[0].params.filePath, f.records[2].path); assert.equal(fs.readFileSync(first[0].params.filePath, 'utf8'), 'episode-1-1/a controlled bytes');
  const part = await parent(f, f.seasons[1]); const second = await routes(() => part.play()); assert.equal(second[0].params.filePath, f.records[0].path); assert.equal(second[0].params.item.Id, 'episode-2-1');
});
test('parent favorite and played edits survive a cold account and remain pending without library sync', async () => {
  const f = setup(), show = await parent(f); await show.setFlag(true); await show.setFlag(false); assert.equal(show.item.UserData.IsFavorite, true); assert.equal(show.item.UserData.Played, true); const client = h.activate();
  const result = await data.loadDetail(client, 'show'); assert.equal(result.item.UserData.IsFavorite, true); assert.equal(result.item.UserData.Played, true); assert.equal(A.experience.snapshot().pending.length, 2); assert.equal(A.snapshot.syncedAt, 0); assert.equal(A.snapshot.libraries.length, 0);
});
test('removing all parent evidence blocks stale child, playback and edit before creating intent', async () => {
  const f = setup(), p = await parent(f); A.downloads = []; assert.equal((await routes(() => p.openChild(p.children[0]))).length, 0); assert.match(p.message, /offline_detail_missing/); assert.equal((await routes(() => p.play())).length, 0); await p.setFlag(true); assert.equal(A.experience.snapshot().pending.length, 0);
});
test('replaced child rows cannot use old callbacks after a local refresh', async () => {
  const f = setup(), p = await parent(f), old = p.children[0], callback = p.childNavigation(old); A.downloads = A.downloads.map(r => structuredClone(r)); await p.refresh(); assert.notEqual(old, p.children[0]); assert.equal((await routes(() => callback(old))).length, 0);
});
for (const fault of ['hidden', 'PIN', 'permit', 'account', 'busy', 'deleted']) test('parent child/play/edit actions are inert after ' + fault, async () => {
  const f = setup(), p = await parent(f), permit = AppLock.permit; if (fault === 'hidden') p.onPageHide(); if (fault === 'PIN') p.locked = true; if (fault === 'permit') AppLock.permit = () => false; if (fault === 'account') h.activate('other'); if (fault === 'busy') p.busy = true; if (fault === 'deleted') p.deleted = true;
  try { assert.equal((await routes(() => p.openChild(p.children[0]))).length, 0); assert.equal((await routes(() => p.play())).length, 0); await p.setFlag(true); assert.equal(A.experience.snapshot().pending.length, 0); } finally { AppLock.permit = permit; }
});
let sdk;
for (const kind of ['Series', 'Season']) test('captured ' + kind + ' child callback admits platform-style wrapped objects by current identity', async () => {
  const f = setup(), p = await parent(f, kind === 'Series' ? f.series : f.seasons[0]), child = p.children[0], callback = p.childNavigation(child), wrapped = new Proxy(child, {}); assert.notEqual(wrapped, child);
  const calls = await routes(() => callback(wrapped)); assert.equal(calls.length, 1); assert.equal(calls[0].params.item.Id, child.Id); if (kind === 'Season') assert.equal(calls[0].params.downloadPath, f.records[2].path);
  await Promise.resolve(); const forged = { ...child, Id: 'outside-current-children' }; assert.equal((await routes(() => callback(forged))).length, 0);
});
function browser(f, extra = {}, scale = 1) { sdk = sdk || require('./brand-forms.test.cjs'); return sdk.render('Downloads', { records: A.downloads, category: 'complete', categoryChosen: true, visible: true, client: f.client, appService: A, detailData: data, ...extra }, scale); }
const detailButtons = ui => sdk.flat(ui.roots).filter(n => n.type === 'Button' && n.attrs.accessibilityText?.[0] === 'app.string.media_detail');
for (const kind of ['Series', 'Season']) test('actual SDK ' + kind + ' child keys renew on same-field replacement and new callbacks navigate', async () => {
  const f = setup(), target = kind === 'Series' ? f.series : f.seasons[0], content = await data.loadDetail(f.client, target.Id); sdk = sdk || require('./brand-forms.test.cjs');
  const ui = sdk.render('Detail', { item: content.item, children: content.children, loaded: true, usingCache: true, realMediaCard: true, appService: A, detailData: data });
  const id = content.children[0].Id, groups = () => ui.forEachKeys.filter(x => x.some(k => k.startsWith(id + ':'))), originalKeys = groups().at(-1);
  const old = ui.childViews.find(v => v.item?.Id === id && typeof v.onSelect === 'function'); assert.ok(old); A.downloads = A.downloads.map(r => structuredClone(r)); await ui.view.refresh();
  assert.notEqual(old.item, ui.view.children[0]); ui.roots.length = 0; ui.view.initialRender(); assert.notDeepEqual(groups().at(-1), originalKeys);
  await old.onSelect(old.item); assert.ok(!ui.events.some(e => e[0] === 'route')); const current = ui.childViews.findLast(v => v.item?.Id === id && typeof v.onSelect === 'function'); assert.ok(current);
  await current.onSelect(current.item); const route = ui.events.find(e => e[0] === 'route'); assert.equal(route[2].item.Id, id); if (kind === 'Season') assert.equal(route[2].downloadPath, f.records[2].path);
});
async function groupRoute(f, season = false) {
  const ui = browser(f, season ? { seriesId: 'show' } : {});
  await detailButtons(ui)[0].attrs.onClick[0]();
  return ui.events.find(e => e[0] === 'route')[2];
}
async function openDetail(params) {
  h.setRoute(params);
  const page = new Detail(); page.locked = false; await page.aboutToAppear();
  return page;
}
function partialLibrary(online) {
  const f = setup();
  A.downloads = [f.records[2], f.records[3]];
  A.experience.update(s => { s.offline = !online; });
  A.snapshot = h.snapshot([structuredClone(f.series), ...f.seasons, ...f.episodes.map(e => ({ ...e, CanDownload: true }))]);
  f.client.children = async item => {
    f.scans++;
    return item.Type === 'Series' ? structuredClone(f.seasons) : structuredClone(f.episodes.slice(0, 2));
  };
  f.scans = 0;
  f.client.nextUp = async () => [structuredClone(f.episodes[2])];
  return f;
}
for (const fault of ['removed', 'empty', 'directory']) test('season child picks a surviving version after render when the first file is ' + fault, async () => {
  const f = partialLibrary(false), [first, second] = A.downloads;
  const part = await openDetail(await groupRoute(f, true));
  assert.equal(data.localDetailRoute(part.children[0], true).downloadPath, first.path);
  if (fault === 'empty') fs.truncateSync(first.path);
  else fs.unlinkSync(first.path);
  if (fault === 'directory') fs.mkdirSync(first.path);
  try {
    const target = (await routes(() => part.openChild(part.children[0])))[0].params;
    assert.equal(target.downloadPath, second.path);
    const detail = await openDetail(target);
    const play = (await routes(() => detail.play()))[0].params;
    assert.equal(play.filePath, second.path); assert.equal(play.mediaSourceId, 'b');
    assert.equal(first.state, 'complete'); assert.equal(f.requests(), 0);
  } finally {
    if (fault === 'directory') fs.rmdirSync(first.path);
  }
});
test('a download-only season keeps metadata when all versions disappear and does not stream', async () => {
  const f = setup(), part = await parent(f, f.seasons[0]);
  for (const record of f.records.slice(2)) fs.unlinkSync(record.path);
  const target = (await routes(() => part.openChild(part.children[0])))[0].params;
  assert.equal(target.downloadPath, f.records[2].path);
  const detail = await openDetail(target);
  assert.equal(detail.loaded, true); assert.equal((await routes(() => detail.play())).length, 0);
  assert.match(detail.message, /next_not_downloaded/); assert.equal(f.requests(), 0);
});
test('a missing first version cannot turn a download-only playback denial into an allowed detail', async () => {
  const f = setup(); f.records[2].item.PlayAccess = 'None'; fs.unlinkSync(f.records[2].path);
  const part = await parent(f, f.seasons[0]);
  const detail = await openDetail((await routes(() => part.openChild(part.children[0])))[0].params);
  assert.equal(detail.loaded, true); assert.equal(detail.canPlay(), false);
  assert.equal((await routes(() => detail.play())).length, 0); assert.equal(f.requests(), 0);
});
for (const mode of ['online', 'manual offline', 'connection fallback']) test(mode + ' download groups only list completed children across both pages', async () => {
  const f = partialLibrary(mode !== 'manual offline');
  if (mode === 'connection fallback') f.client.detail = async () => { throw Error('network_failed'); };
  f.series.Name = 'Online name';
  const show = await openDetail(await groupRoute(f));
  assert.equal(show.loaded, true); assert.deepEqual(ids(show.children), ['season-1']);
  assert.equal(show.usingCache, mode !== 'online');
  assert.equal(show.item.Name, mode === 'online' ? 'Online name' : 'Stored Show');
  if (mode === 'online') {
    assert.equal(show.nextUp.Id, f.episodes[2].Id);
    const next = (await routes(() => show.openChild(show.nextUp)))[0].params;
    assert.equal(next.item.Id, f.episodes[2].Id); assert.equal(next.downloadGroup, undefined);
  }
  const seasonRoute = (await routes(() => show.openChild(show.children[0])))[0].params;
  const part = await openDetail(seasonRoute);
  assert.deepEqual(ids(part.children), ['episode-1-1']); assert.equal(part.canSelectEpisodes(), false);
  const target = (await routes(() => part.openChild(part.children[0])))[0].params;
  assert.equal(target.downloadPath, f.records[2].path); assert.equal(f.scans, 0);
  const normal = await openDetail({ item: f.series });
  assert.deepEqual(ids(normal.children), ['season-1', 'season-2']);
  assert.equal(f.scans, mode === 'online' ? 1 : 0);
});
test('download group observes completion and removal without another parent or episode request', async () => {
  const f = partialLibrary(true), page = await openDetail(await groupRoute(f, true));
  assert.deepEqual(ids(page.children), ['episode-1-1']);
  const child = page.children[0], old = page.childNavigation(child);
  const waiting = { ...f.records[1], state: 'downloading' };
  A.downloads.push(waiting); page.downloadChanged(); assert.deepEqual(ids(page.children), ['episode-1-1']);
  waiting.state = 'complete'; page.downloadChanged();
  assert.deepEqual(ids(page.children), ['episode-1-1', 'episode-1-2']);
  assert.equal((await routes(() => old(child))).length, 0);
  A.downloads = [waiting];
  assert.equal((await routes(() => page.openChild(child))).length, 0);
  page.downloadChanged(); assert.deepEqual(ids(page.children), ['episode-1-2']);
  assert.equal(f.scans, 0); assert.equal(f.requests(), 1);
});
test('unlock rechecks downloads that changed while the group was protected by PIN', async () => {
  const f = partialLibrary(true), page = await openDetail(await groupRoute(f, true));
  const first = page.children[0];
  page.locked = true; page.actionLockChanged();
  A.downloads = [f.records[1]]; page.downloadChanged();
  assert.equal((await routes(() => page.openChild(first))).length, 0);
  page.locked = false; page.actionLockChanged();
  assert.deepEqual(ids(page.children), ['episode-1-2']);
  assert.equal(f.scans, 0); assert.equal(f.requests(), 1);
});
test('switching accounts during the group read cannot publish the previous library', async () => {
  const f = partialLibrary(true), entered = h.deferred(), wait = h.deferred();
  f.client.nextUp = () => { entered.resolve(); return wait.promise; };
  const pending = openDetail(await groupRoute(f)); await entered.promise;
  h.activate('other'); wait.resolve([f.episodes[0]]);
  const page = await pending;
  assert.equal(page.loaded, false); assert.deepEqual(ids(page.children), []); assert.equal(page.nextUp, undefined);
});
test('stale list never opens a season after the last local copy was removed', async () => {
  const f = partialLibrary(true), page = await openDetail(await groupRoute(f));
  const child = page.children[0];
  A.downloads = [];
  assert.equal((await routes(() => page.openChild(child))).length, 0);
  page.downloadChanged(); assert.deepEqual(ids(page.children), []);
  assert.equal(f.scans, 0);
});
test('a different media type cannot replace the downloaded parent on refresh', async () => {
  const f = partialLibrary(true), route = await groupRoute(f);
  f.client.detail = async () => ({ ...f.seasons[0], Id: f.series.Id });
  const page = await openDetail(route);
  assert.equal(page.loaded, false); assert.deepEqual(ids(page.children), []);
});
test('downloads removed during NextUp do not escape into the final list', async () => {
  const f = partialLibrary(true), entered = h.deferred(), wait = h.deferred();
  f.client.nextUp = () => { entered.resolve(); return wait.promise; };
  const pending = openDetail(await groupRoute(f)); await entered.promise;
  A.downloads = []; wait.resolve([]);
  const page = await pending;
  assert.deepEqual(ids(page.children), []); assert.equal(f.scans, 0);
});
test('download group cannot reuse its route under another account', async () => {
  const f = partialLibrary(true), route = await groupRoute(f);
  const other = h.activate('other'); let calls = 0;
  other.detail = async () => { calls++; return f.series; };
  const page = await openDetail(route);
  assert.equal(calls, 0); assert.equal(page.loaded, false);
});
test('downloaded child lists never conceal parent authentication failure', async () => {
  const f = partialLibrary(true);
  f.client.detail = async () => { throw Error('permission_denied'); };
  const page = await openDetail(await groupRoute(f));
  assert.equal(page.authorizationFailed, true); assert.deepEqual(ids(page.children), []); assert.equal(f.scans, 0);
});
test('SDK download root and season rows open original parent details with real stored metadata', async () => {
  const f = setup(), show = browser(f); assert.equal(detailButtons(show).length, 1); await detailButtons(show)[0].attrs.onClick[0](); assert.equal(show.events.find(x => x[0] === 'route')[2].item.Id, 'show');
  const parts = browser(f, { seriesId: 'show' }); assert.equal(detailButtons(parts).length, 2); await detailButtons(parts)[0].attrs.onClick[0](); assert.equal(parts.events.find(x => x[0] === 'route')[2].item.Id, 'season-1');
});
test('SDK legacy download groups retain honest grouping without a fake parent detail action', () => {
  const f = setup(); A.downloads.forEach(r => { delete r.parents; }); assert.equal(detailButtons(browser(f)).length, 0); assert.equal(detailButtons(browser(f, { seriesId: 'show' })).length, 0);
});
for (const scale of [1, 2]) test('SDK parent detail entry remains full-width and scrollable in short landscape at font ' + scale, () => {
  const f = setup(), ui = browser(f, { viewportWidth: 760, viewportHeight: 280, landscape: true }, scale); assert.equal(detailButtons(ui).length, 1); assert.equal(detailButtons(ui)[0].attrs.width[0], '100%'); assert.ok(sdk.flat(ui.roots).some(n => n.type === 'List' && n.attrs.layoutWeight?.[0] === 1));
});
for (const stale of ['hidden', 'PIN', 'account', 'replaced', 'removed', 'busy']) test('captured SDK group detail button rejects ' + stale, async () => {
  const f = setup(), ui = browser(f), click = detailButtons(ui)[0].attrs.onClick[0]; if (stale === 'hidden') ui.view.onPageHide(); if (stale === 'PIN') ui.view.locked = true; if (stale === 'account') h.activate('other'); if (stale === 'replaced') A.downloads = A.downloads.map(r => ({ ...r })); if (stale === 'removed') A.downloads = []; if (stale === 'busy') ui.view.busy = true; await click(); assert.ok(!ui.events.some(e => e[0] === 'route'));
});
(async () => { try { for (const [name, run] of tests) { await run(); console.log('PASS ' + name); } console.log(`${tests.length} downloaded parent detail regressions passed. Real persistent services/lifecycles and SDK builders; native files/decoding and real Jellyfin remain separate.`); } finally { fs.rmSync(h.directory, { recursive: true, force: true }); } })().catch(error => { console.error(error); process.exitCode = 1; });
