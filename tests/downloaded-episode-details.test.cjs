// Real detail, edit and playback services over isolated persistent files. SDK builders do not prove native decoding.
const assert = require('node:assert/strict'), fs = require('node:fs'), path = require('node:path');
const h = require('./feature-regression.test.cjs');
const { AppService: A } = h.load('service/AppService.ets'), data = h.load('service/DetailData.ets');
const { Detail } = h.load('pages/Detail.ets'), { AppLock } = h.load('service/AppLock.ets');
const tests = [], test = (name, run) => tests.push([name, run]);
function setup(type = 'Episode') {
  h.reset(); const client = h.activate(); let requests = 0;
  const item = { Id: 'episode', Name: 'Stored episode', Type: type, SeriesId: 'series', SeriesName: 'Stored series', SeasonId: 'season', ParentIndexNumber: 1, IndexNumber: 2,
    Overview: 'Stored episode overview', PlayAccess: 'Full', RunTimeTicks: 18000000000, UserData: { IsFavorite: false, Played: false },
    MediaSources: ['one', 'two'].map(Id => ({ Id, Name: 'Version ' + Id, Container: 'mp4', Size: 1024,
      MediaStreams: [{ Type: 'Video', Index: 0, Codec: 'h264', Width: 640, Height: 360 }, { Type: 'Audio', Index: 1, Codec: 'aac', Channels: 2 }] })) };
  const records = ['one', 'two'].map((source, index) => {
    const fileId = String(index + 1).padStart(32, '0'), file = path.join(A.local.directory, 'download-' + fileId + '.mp4');
    const subtitle = path.join(A.local.directory, 'download-' + fileId + '.subtitle-7.srt');
    fs.writeFileSync(file, source + ' controlled media'); fs.writeFileSync(subtitle, '1\n00:00:01,000 --> 00:00:02,000\n' + source + ' subtitle\n');
    return { id: item.Id, item: structuredClone(item), fileId, path: file, mediaSourceId: source, sourceName: 'Version ' + source, state: 'complete', progress: 1,
      subtitleState: 'ready', subtitles: [{ index: 7, title: 'Caption', language: 'eng', path: subtitle, state: 'ready' }] };
  });
  A.downloads = records; A.local.saveDownloads(records);
  client.detail = async () => { requests++; return { ...structuredClone(item), Overview: 'Fresh server overview' }; };
  return { client, item, records, requests: () => requests };
}
async function page(type = 'Episode') {
  const f = setup(type); A.experience.update(s => { s.offline = true; }); h.setRoute(data.downloadDetailRoute(f.records[1]));
  const p = new Detail(); p.locked = false; await p.aboutToAppear(); assert.equal(p.loaded, true); assert.equal(p.usingCache, true); return { ...f, p };
}
async function capturePlay(p) {
  const router = h.platform.get('@ohos.router'), prior = router.pushUrl, routes = []; router.pushUrl = async value => routes.push(value);
  try { await p.play(); } finally { router.pushUrl = prior; } return routes;
}
function technical(p) {
  const { detailMetadata } = h.load('utils/DetailPresentation.ets');
  const meta = detailMetadata(p.metadataItem(), p.record()?.mediaSourceId ?? '');
  return { chips: Array.from(meta.chips), size: meta.rows.find(row => row.key === 'size')?.value };
}
for (const type of ['Movie', 'Episode']) {
  test(type + ' cached file size and tracks follow the selected file, not stale catalog or expected bytes', async () => {
    const f = await page(type), { p, records: [first, second] } = f;
    fs.writeFileSync(second.path, Buffer.alloc(73));
    second.item.MediaSources[1].MediaStreams[0].Width = 1280;
    second.item.MediaSources[1].MediaStreams[0].Height = 720;
    await p.refresh();
    p.item.Overview = 'Current story';
    p.item.MediaStreams = [{ Type: 'Audio', Index: 0, Codec: 'flac' }];
    const snapshot = JSON.stringify([p.item, f.records]);
    const io = h.platform.get('@ohos.file.fs'), stat = io.statSync;
    let reads = 0;
    io.statSync = (...args) => { reads++; return stat(...args); };
    try {
      assert.equal(technical(p).size, '73 B');
      assert.ok(technical(p).chips.includes('1280×720'));
      for (let i = 0; i < 5; i++) { p.downloadChanged(); technical(p); }
      assert.equal(reads, 0, 'no file access from rendering or progress notifications');
      p.selectOfflineVersion(first);
      assert.equal(technical(p).size, fs.statSync(first.path).size + ' B');
      assert.ok(technical(p).chips.includes('640×360'));
      assert.equal(reads, 1);
      assert.equal(JSON.stringify([p.item, f.records]), snapshot);
      fs.writeFileSync(first.path, Buffer.alloc(82));
      A.downloads = [{ ...first }, second];
      p.downloadChanged();
      assert.equal(technical(p).size, '82 B');
      assert.equal(reads, 2);
      A.downloads = [second];
      p.downloadChanged();
      assert.equal(technical(p).size, undefined);
      assert.deepEqual(technical(p).chips, []);
      assert.equal(p.metadataItem().Overview, p.item.Overview);
      assert.equal(p.record(), undefined);
      assert.equal(f.requests(), 0);
    } finally { io.statSync = stat; }
  });
  test(type + ' unavailable files never display expected bytes and a refreshed file is measured again', async () => {
    const { p, records: [, second] } = await page(type);
    fs.unlinkSync(second.path);
    await p.refresh();
    assert.equal(technical(p).size, undefined);
    assert.equal(p.metadataItem().Overview, 'Stored episode overview');
    fs.writeFileSync(second.path, '');
    await p.refresh();
    assert.equal(technical(p).size, undefined);
    fs.writeFileSync(second.path, Buffer.alloc(64));
    await p.refresh();
    assert.equal(technical(p).size, '64 B');
    p.usingCache = false;
    p.updateDownload();
    assert.equal(p.metadataItem(), p.item);
    assert.equal(technical(p).size, '1024 B');
  });
  test(type + ' unidentifiable legacy version keeps local bytes without borrowing unrelated tracks', async () => {
    const { p, records: [, second] } = await page(type);
    delete second.mediaSourceId;
    second.item.MediaStreams = [{ Type: 'Audio', Index: 0, Codec: 'flac' }];
    p.downloadChanged();
    const actual = fs.statSync(second.path).size + ' B';
    assert.deepEqual(technical(p), { size: actual, chips: [] });
    second.item.MediaSources = [second.item.MediaSources[1]];
    assert.ok(technical(p).chips.includes('H264'));
    delete second.item.MediaSources;
    assert.deepEqual(technical(p), { size: actual, chips: ['FLAC'] });
    second.mediaSourceId = 'absent';
    p.downloadChanged();
    assert.deepEqual(technical(p), { size: actual, chips: [] });
  });
}
test('local byte lookup rejects foreign paths, invalid records, directories and inaccessible files', async () => {
  const { DownloadedMedia } = h.load('service/DownloadedMedia.ets');
  const { records: [first] } = setup();
  const dir = A.local.directory;
  const io = h.platform.get('@ohos.file.fs'), stat = io.statSync;
  let reads = 0;
  io.statSync = () => { reads++; throw Error('storage unavailable'); };
  try {
    assert.equal(DownloadedMedia.fileBytes(first, dir + '-other'), undefined);
    assert.equal(DownloadedMedia.fileBytes({ ...first, state: 'downloading' }, dir), undefined);
    assert.equal(DownloadedMedia.fileBytes({ ...first, id: 'different' }, dir), undefined);
    assert.equal(reads, 0);
    assert.equal(DownloadedMedia.fileBytes(first, dir), undefined);
    assert.equal(reads, 1);
  } finally { io.statSync = stat; }
  fs.unlinkSync(first.path);
  fs.mkdirSync(first.path);
  assert.equal(DownloadedMedia.fileBytes(first, dir), undefined);
  fs.rmdirSync(first.path);
});
for (const type of ['Movie', 'Episode']) {
  for (const [state, sources] of [['failed', []], ['queued', undefined], ['downloading', []], ['missing', undefined], ['interrupted', []]]) {
    test(type + ' detail plays the completed copy after ' + state + ' with no server sources', async () => {
      const f = setup(type);
      f.records[0].state = state;
      const item = { ...f.item, MediaSources: sources };
      f.client.detail = async () => item;
      let reads = 0;
      f.client.playbackInfo = async () => { reads++; throw Error('unexpected stream'); };
      h.setRoute({ item });
      const p = new Detail(); p.locked = false; await p.aboutToAppear();
      assert.equal(p.loaded, true);
      assert.equal(p.usingCache, false);
      assert.equal(p.downloadRecord(), f.records[0]);
      assert.equal(p.canPlay(), true);
      const routes = await capturePlay(p);
      assert.equal(routes.length, 1);
      const route = routes[0].params;
      assert.equal(route.filePath, f.records[1].path);
      assert.equal(route.subtitles[0].path, f.records[1].subtitles[0].path);
      assert.equal(route.mediaSourceId, 'two');
      assert.equal(route.offline, true);
      assert.equal(!!route.onlineEpisodeQueue, type === 'Episode');
      assert.equal(p.downloadRecord(), f.records[0]);
      assert.equal(reads, 0);
    });
  }
  for (const action of ['continue_play', 'start_over']) test(type + ' ' + action + ' follows a sibling completion and removal', async () => {
    const f = setup(type);
    const [retry, other] = f.records;
    retry.state = 'failed';
    other.state = 'downloading';
    const item = { ...f.item, MediaSources: [], UserData: { PlaybackPositionTicks: 370000000 } };
    const { render, button } = require('./brand-forms.test.cjs');
    const ui = render('Detail', { item, pageClient: f.client, appService: A, appLock: AppLock, busy: false, loaded: true,
      locked: false, visible: true });
    const draw = () => {
      ui.view.downloadChanged();
      ui.roots.length = 0;
      ui.view.initialRender();
      assert.equal(ui.view.downloadRecord(), retry);
      return button(ui, action).attrs;
    };
    assert.equal(draw().enabled[0], false);
    other.state = 'complete';
    const ready = draw();
    assert.equal(ready.enabled[0], true);
    await ready.onClick[0]();
    await new Promise(setImmediate);
    const routes = () => ui.events.filter(e => e[0] === 'route').map(e => e[2]);
    assert.equal(routes().length, 1);
    assert.equal(routes()[0].filePath, other.path);
    assert.equal(routes()[0].item.UserData.PlaybackPositionTicks, action === 'start_over' ? 0 : 370000000);
    A.downloads = [retry];
    await ready.onClick[0]();
    await new Promise(setImmediate);
    assert.equal(routes().length, 1);
    assert.equal(draw().enabled[0], false);
  });
  for (const reason of ['source', 'path', 'permission', 'type', 'owner', 'media']) {
    test(type + ' sibling is ineligible for ' + reason, async () => {
      const f = setup(type);
      const [first, other] = f.records;
      first.state = 'failed';
      const p = new Detail();
      Object.assign(p, { item: { ...f.item, MediaSources: [] }, pageClient: f.client, locked: false, loaded: true, busy: false });
      if (reason === 'source') p.sourceId = 'one';
      if (reason === 'path') p.downloadPath = p.offlinePath = first.path;
      if (reason === 'permission') p.item.PlayAccess = 'None';
      if (reason === 'type') other.item.Type = type === 'Movie' ? 'Episode' : 'Movie';
      if (reason === 'owner') other.id = 'foreign';
      if (reason === 'media') other.item.Id = 'foreign';
      p.updateDownload();
      assert.equal(p.canPlay(), false);
      assert.deepEqual(await capturePlay(p), []);
    });
  }
}
for (const type of ['Movie', 'Episode']) {
  test(type + ' mounted offline version list follows completed siblings without switching files', () => {
    const f = setup(type);
    const [first, second] = f.records;
    second.state = 'downloading';
    const { render, flat } = require('./brand-forms.test.cjs');
    const ui = render('Detail', { item: f.item, pageClient: f.client, appService: A, appLock: AppLock, loaded: true,
      busy: false, visible: true, locked: false, usingCache: true, offlinePath: first.path });
    const p = ui.view;
    const rendered = () => flat(ui.roots).filter(n => n.type === 'Button' && /^Version /.test(n.attrs.accessibilityText?.[0]));
    let buttons = rendered();
    const names = () => buttons.map(n => n.attrs.accessibilityText[0]);
    assert.deepEqual(names(), ['Version one']);
    p.downloadChanged();
    const updates = ui.elementUpdates.filter(u => u.dependencies.has(p.__offlineVersionRevision));
    assert.ok(updates.length, 'mounted list must observe changes beyond the selected transfer');
    const refresh = () => {
      const prior = p.offlineVersionRevision;
      p.downloadChanged();
      assert.notEqual(p.offlineVersionRevision, prior);
      // The SDK harness appends each partial update to the existing tree.
      const priorButtons = new Set(rendered());
      for (const u of updates) u.callback(1, false);
      buttons = rendered().filter(n => !priorButtons.has(n));
      return names();
    };
    const revision = p.offlineVersionRevision;
    second.progress = 0.5;
    A.downloads = [first, second, { ...first, id: 'unrelated' }];
    p.downloadChanged();
    assert.equal(p.offlineVersionRevision, revision);
    second.state = 'complete';
    assert.deepEqual(refresh(), ['Version one', 'Version two']);
    assert.equal(p.record(), first);
    const renamed = buttons[1].attrs.onClick[0];
    second.sourceName = 'Version new';
    assert.deepEqual(refresh(), ['Version one', 'Version new']);
    renamed();
    assert.equal(p.record(), first);
    const replaced = buttons[1].attrs.onClick[0];
    const replacement = { ...second };
    A.downloads = [first, replacement];
    assert.deepEqual(refresh(), ['Version one', 'Version new']);
    replaced();
    assert.equal(p.record(), first);
    buttons[1].attrs.onClick[0]();
    assert.equal(p.record(), replacement);
    A.downloads = [first];
    assert.deepEqual(refresh(), ['Version one']);
    assert.equal(p.record(), undefined);
    assert.equal(p.canDownload(), false);
    assert.equal(p.offlinePath, replacement.path);
    buttons[0].attrs.onClick[0]();
    assert.equal(p.record(), first);
    A.downloads = [];
    assert.deepEqual(refresh(), []);
    A.downloads = [replacement];
    assert.deepEqual(refresh(), ['Version new']);
  });
  test(type + ' cached detail rejects a changed item identity in a completed version', () => {
    const f = setup(type);
    const [first, second] = f.records;
    const p = new Detail();
    Object.assign(p, { item: f.item, pageClient: f.client, loaded: true, busy: false, visible: true, locked: false,
      usingCache: true, offlinePath: first.path });
    const select = p.offlineVersionAction(second);
    second.item.Id = 'different';
    select();
    assert.equal(p.record(), first);
    assert.deepEqual(p.localRecords(), [first]);
    second.item.Id = f.item.Id;
    second.item.Type = type === 'Movie' ? 'Episode' : 'Movie';
    p.selectOfflineVersion(second);
    assert.equal(p.record(), first);
    assert.deepEqual(p.localRecords(), [first]);
  });
}
test('completed Episode route captures its exact source and detaches nested metadata', () => {
  const f = setup(), r = data.downloadDetailRoute(f.records[1]); assert.equal(r.downloadPath, f.records[1].path); assert.equal(r.item.Type, 'Episode');
  r.item.Name = 'Forged'; r.item.MediaSources[0].Name = 'Changed'; assert.equal(f.records[1].item.Name, 'Stored episode'); assert.equal(f.records[1].item.MediaSources[0].Name, 'Version one');
});
test('cold download-only episode metadata works with the old format and no parent field or library sync', async () => {
  setup(); A.experience.update(s => { s.offline = true; }); const client = h.activate(); let requests = 0; client.detail = async () => { requests++; throw Error('unexpected-network'); };
  const record = A.downloads[1], result = await data.loadDetail(client, record.id, record.path); assert.equal(result.offline, true); assert.equal(result.item.Overview, 'Stored episode overview');
  assert.equal(result.item.SeriesName, 'Stored series'); assert.equal(result.item.MediaSources[1].MediaStreams[0].Width, 640); assert.equal(result.item.RunTimeTicks, 18000000000);
  assert.equal(record.parents, undefined); assert.equal(A.snapshot.items.length, 0); assert.equal(A.snapshot.syncedAt, 0); assert.equal(requests, 0);
  result.item.UserData.Played = true; assert.equal(record.item.UserData.Played, false);
});
test('ordinary ID-only offline detail still cannot invent metadata from a download', async () => {
  const f = setup(); A.experience.update(s => { s.offline = true; }); await assert.rejects(data.loadDetail(f.client, f.item.Id), /offline_detail_missing/); assert.equal(f.requests(), 0);
});
for (const invalid of ['unknown-path', 'other-id', 'removed', 'queued', 'failed', 'missing', 'mismatched-id']) test('download-only fallback rejects ' + invalid, async () => {
  const f = setup(); A.experience.update(s => { s.offline = true; }); let id = f.item.Id, file = f.records[1].path;
  if (invalid === 'unknown-path') file += '-absent'; if (invalid === 'other-id') id = 'other'; if (invalid === 'removed') A.downloads = [f.records[0]];
  if (['queued', 'failed', 'missing'].includes(invalid)) f.records[1].state = invalid; if (invalid === 'mismatched-id') f.records[1].item.Id = 'other';
  await assert.rejects(data.loadDetail(f.client, id, file), /offline_detail_missing/); assert.equal(f.requests(), 0);
});
test('a copied or foreign account record never constructs a download detail route', () => {
  const f = setup(); assert.throws(() => data.downloadDetailRoute({ ...f.records[1] }), /login_required/); h.activate('other'); assert.throws(() => data.downloadDetailRoute(f.records[1]), /login_required/);
});
test('cached metadata and pending progress/favorite/played override stale downloaded Episode data', async () => {
  const f = setup(); A.snapshot = h.snapshot([{ ...structuredClone(f.item), Overview: 'Current library overview' }]);
  A.experience.update(s => { s.offline = true; s.pending = [{ id: f.item.Id, field: 'favorite', value: true, revision: 1 }, { id: f.item.Id, field: 'played', value: true, revision: 2 }]; s.positions = [{ id: f.item.Id, ticks: 90000000, revision: 3, item: f.item }]; });
  const result = await data.loadDetail(f.client, f.item.Id, f.records[1].path); assert.equal(result.item.Overview, 'Current library overview'); assert.equal(result.item.UserData.IsFavorite, true); assert.equal(result.item.UserData.Played, true); assert.equal(result.item.UserData.PlaybackPositionTicks, 90000000); assert.equal(f.records[1].item.UserData.IsFavorite, false);
});
test('online detail stays fresh and eligible connection fallback preserves the original warning', async () => {
  const f = setup(), fresh = await data.loadDetail(f.client, f.item.Id, f.records[1].path); assert.equal(fresh.offline, false); assert.equal(fresh.item.Overview, 'Fresh server overview');
  f.client.detail = async () => { throw Error('network_failed'); }; const fallback = await data.loadDetail(f.client, f.item.Id, f.records[1].path); assert.equal(fallback.offline, true); assert.equal(fallback.item.Overview, 'Stored episode overview'); assert.match(fallback.warning, /network_failed/);
});
for (const error of ['permission_denied', 'login_expired', 'http_401', 'http_403', 'api_response_invalid', 'disk_full']) test(error + ' never becomes a downloaded Episode detail success', async () => {
  const f = setup(); f.client.detail = async () => { throw Error(error); }; await assert.rejects(data.loadDetail(f.client, f.item.Id, f.records[1].path), e => e.message === error);
});
test('late connection fallback cannot load records from the replacement account', async () => {
  const f = setup(), gate = h.deferred(); f.client.detail = () => gate.promise; const pending = data.loadDetail(f.client, f.item.Id, f.records[1].path); h.activate('other'); gate.reject(Error('network_failed')); await assert.rejects(pending, /login_required/);
});
for (const type of ['Movie', 'Episode']) test(type + ' cached detail defaults to an existing file and respects a subsequent explicit choice', async () => {
  const f = setup(type), [first, second] = f.records;
  A.snapshot = h.snapshot([f.item]); A.experience.update(s => { s.offline = true; });
  fs.unlinkSync(first.path); h.setRoute({ item: f.item });
  const p = new Detail(); p.locked = false; await p.aboutToAppear();
  assert.equal(p.loaded, true); assert.equal(p.record(), second);
  const play = (await capturePlay(p))[0].params;
  assert.equal(play.filePath, second.path); assert.equal(play.mediaSourceId, 'two');
  assert.equal(play.subtitles[0].path, second.subtitles[0].path);
  fs.writeFileSync(first.path, 'restored'); await p.refresh();
  assert.equal(p.record(), first);
  p.selectOfflineVersion(second); fs.unlinkSync(second.path); await p.refresh();
  assert.equal(p.record(), second); assert.equal((await capturePlay(p)).length, 0);
  assert.match(p.message, /next_not_downloaded/); assert.equal(f.requests(), 0);
  p.selectOfflineVersion(first);
  assert.equal(p.message, '');
  p.message = 'unrelated change pending';
  p.selectOfflineVersion(second);
  assert.equal(p.message, 'unrelated change pending');
});
test('actual Detail lifecycle renders downloaded Episode data and plays the captured source/file/subtitle', async () => {
  const f = await page(); assert.equal(f.p.item.Overview, 'Stored episode overview'); assert.equal(f.p.item.IndexNumber, 2); assert.equal(f.p.record(), f.records[1]);
  const routes = await capturePlay(f.p); assert.equal(routes.length, 1); const route = routes[0].params; assert.equal(route.filePath, f.records[1].path); assert.equal(route.mediaSourceId, 'two'); assert.equal(route.subtitles[0].path, f.records[1].subtitles[0].path); assert.equal(route.offline, true); assert.equal(f.requests(), 0);
});
test('explicitly changing offline version refreshes that same path and plays its own bytes', async () => {
  const f = await page(); f.p.selectOfflineVersion(f.records[0]); await f.p.refresh(); const routes = await capturePlay(f.p); assert.equal(routes[0].params.filePath, f.records[0].path); assert.equal(fs.readFileSync(routes[0].params.filePath, 'utf8'), 'one controlled media');
});
test('favorite and played actions persist offline intent and survive cold account preparation', async () => {
  const f = await page(); await f.p.setFlag(true); await f.p.setFlag(false); assert.equal(f.p.item.UserData.IsFavorite, true); assert.equal(f.p.item.UserData.Played, true);
  assert.deepEqual(A.experience.snapshot().pending.map(x => [x.field, x.value]).sort(), [['favorite', true], ['played', true]]); const client = h.activate();
  const result = await data.loadDetail(client, f.item.Id, A.downloads[1].path); assert.equal(result.item.UserData.IsFavorite, true); assert.equal(result.item.UserData.Played, true); assert.equal(A.snapshot.syncedAt, 0); assert.equal(A.snapshot.libraries.length, 0); assert.equal(f.requests(), 0);
});
for (const type of ['Movie', 'Episode']) test(type + ' selected record removal cannot silently play a sibling or create new flags', async () => {
  const f = await page(type); await A.removeDownload(f.records[1]); assert.equal(f.p.record(), undefined); const routes = await capturePlay(f.p); assert.equal(routes.length, 0); assert.match(f.p.message, /next_not_downloaded/);
  await f.p.setFlag(true); assert.equal(A.experience.snapshot().pending.length, 0); f.p.selectOfflineVersion(f.records[0]); const selected = await capturePlay(f.p); assert.equal(selected[0].params.filePath, f.records[0].path);
});
test('a missing selected video file fails playback while its stored metadata remains readable', async () => {
  const f = await page(); fs.unlinkSync(f.records[1].path); const result = await data.loadDetail(f.client, f.item.Id, f.records[1].path); assert.equal(result.item.Overview, 'Stored episode overview');
  const routes = await capturePlay(f.p); assert.equal(routes.length, 0); assert.match(f.p.message, /next_not_downloaded/); assert.equal(fs.existsSync(f.records[0].path), true);
});
for (const fault of ['hidden', 'PIN', 'permit', 'account', 'busy', 'deleted']) test('old detail playback and edit callbacks are inert after ' + fault, async () => {
  const f = await page(), originalPermit = AppLock.permit;
  if (fault === 'hidden') f.p.onPageHide(); if (fault === 'PIN') f.p.locked = true; if (fault === 'permit') AppLock.permit = () => false;
  if (fault === 'account') h.activate('other'); if (fault === 'busy') f.p.busy = true; if (fault === 'deleted') f.p.deleted = true;
  try { assert.equal((await capturePlay(f.p)).length, 0); await f.p.setFlag(true); await f.p.setFlag(false); assert.equal(A.experience.snapshot().pending.length, 0); assert.equal(A.snapshot.items.length, 0); } finally { AppLock.permit = originalPermit; }
});
test('PIN enabled while playback is preparing revokes the later route', async () => {
  const f = await page(), original = A.detailPlayback, gate = h.deferred(), router = h.platform.get('@ohos.router'), push = router.pushUrl, routes = []; A.detailPlayback = () => gate.promise; router.pushUrl = async x => routes.push(x);
  try { const pending = f.p.play(); f.p.locked = true; gate.resolve(A.downloadPlayback(f.records[1])); await pending; assert.equal(routes.length, 0); } finally { A.detailPlayback = original; router.pushUrl = push; }
});
test('cached PlayAccess None leaves metadata visible but never starts playback', async () => {
  const f = setup(); A.snapshot = h.snapshot([{ ...f.item, PlayAccess: 'None' }]); A.experience.update(s => { s.offline = true; }); h.setRoute(data.downloadDetailRoute(f.records[1])); const p = new Detail(); p.locked = false; await p.aboutToAppear(); assert.equal(p.loaded, true); assert.equal(p.canPlay(), false); assert.equal((await capturePlay(p)).length, 0);
});
let sdk;
function list(f, extra = {}, scale = 1) { sdk = sdk || require('./brand-forms.test.cjs'); return sdk.render('Downloads', { records: f.records, category: 'complete', categoryChosen: true, seriesId: 'series', seasonId: 'season', visible: true, client: f.client, appService: A, detailData: data, ...extra }, scale); }
const buttons = ui => sdk.flat(ui.roots).filter(n => n.type === 'Button' && n.attrs.accessibilityText?.[0] === 'app.string.media_detail');
test('actual SDK season leaf opens each Episode version through the original detail route', async () => {
  const f = setup(), ui = list(f); assert.equal(buttons(ui).length, 2); buttons(ui)[1].attrs.onClick[0](); await Promise.resolve(); const route = ui.events.find(e => e[0] === 'route'); assert.equal(route[1], 'pages/Detail'); assert.equal(route[2].downloadPath, f.records[1].path); assert.equal(route[2].item.Type, 'Episode');
});
for (const scale of [1, 2]) test('SDK episode detail buttons keep full-width scrollable short-landscape controls at font ' + scale, () => {
  const f = setup(), ui = list(f, { viewportWidth: 760, viewportHeight: 280, landscape: true }, scale); assert.equal(buttons(ui).length, 2); for (const node of buttons(ui)) assert.equal(node.attrs.width[0], '100%'); assert.ok(sdk.flat(ui.roots).some(n => n.type === 'List' && n.attrs.layoutWeight?.[0] === 1));
});
for (const stale of ['hidden', 'PIN', 'account', 'replaced', 'removed', 'busy']) test('captured SDK Episode detail button rejects ' + stale, async () => {
  const f = setup(), ui = list(f), click = buttons(ui)[1].attrs.onClick[0]; if (stale === 'hidden') ui.view.onPageHide(); if (stale === 'PIN') ui.view.locked = true; if (stale === 'account') h.activate('other'); if (stale === 'replaced') A.downloads = [{ ...f.records[1] }]; if (stale === 'removed') A.downloads = [f.records[0]]; if (stale === 'busy') ui.view.busy = true; click(); await Promise.resolve(); assert.ok(!ui.events.some(e => e[0] === 'route'));
});
(async () => { try { for (const [name, run] of tests) { await run(); console.log('PASS ' + name); } console.log(`${tests.length} downloaded episode details regressions passed. Actual persistent files/services and SDK builders; native layout, decoding and real Jellyfin remain separate.`); } finally { fs.rmSync(h.directory, { recursive: true, force: true }); } })().catch(error => { console.error(error); process.exitCode = 1; });
