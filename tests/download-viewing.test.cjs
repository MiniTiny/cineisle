// Compile the Downloads page with the SDK. Playback uses real routing and isolated files, with fixture media.
const assert = require('node:assert/strict'), fs = require('node:fs'), path = require('node:path');
const h = require('./feature-regression.test.cjs');
const { render, flat } = require('./brand-forms.test.cjs');
const { AppService: A } = h.load('service/AppService.ets');
const tests = [], test = (title, run) => tests.push([title, run]);

function setup(type = 'Movie', id = 'film') {
  h.reset(); h.activate();
  const item = { Id: id, Name: 'Saved title', Type: type, RunTimeTicks: 1200000000, PlayAccess: 'Full',
    UserData: { Played: false, PlaybackPositionTicks: 0 } };
  if (type === 'Episode') { Object.assign(item, { SeriesId: 'show', SeasonId: 'season', IndexNumber: 2, ParentIndexNumber: 1 }); }
  const records = ['first', 'second'].map((source, index) => {
    const fileId = String(index + 1).padStart(32, '0');
    const file = path.join(A.local.directory, 'download-' + fileId + '.mp4');
    const caption = path.join(A.local.directory, 'download-' + fileId + '.subtitle-7.srt');
    fs.writeFileSync(file, 'fixture'); fs.writeFileSync(caption, '1\n00:00:01,000 --> 00:00:02,000\nFixture');
    return { id, item: structuredClone(item), mediaSourceId: source, sourceName: source, fileId, path: file,
      state: 'complete', progress: 1, expectedSize: 100, subtitleState: 'ready',
      subtitles: [{ index: 7, title: source, language: 'eng', path: caption, state: 'ready' }] };
  });
  A.downloads = records;
  A.local.saveDownloads(records);
  return item;
}
function catalog(item, data) {
  const snapshot = h.snapshot([{ ...item, Name: 'Library title', UserData: data }]);
  A.local.saveSnapshot(snapshot); A.snapshot = snapshot;
}
function page(route = {}, scale = 1) {
  const routes = [], client = A.client;
  const params = { serverId: client.session.serverId, userId: client.session.userId, ...route };
  const f = render('Downloads', { appService: A, client, visible: true, viewportWidth: 320, viewportHeight: 300,
    strings: { text: (key, ...args) => [key, ...args].join(' '), errorText: error => error.message },
    intervals: { setInterval: () => 1, clearInterval: () => {} },
    router: { getParams: () => params, pushUrl: async r => routes.push(r.params), back: () => routes.push('back') } }, scale);
  const draw = () => { f.roots.length = 0; f.view.initialRender(); };
  f.view.aboutToAppear(); f.view.onPageShow(); draw();
  const controls = (type) => flat(f.roots).filter(node => node.type === type);
  return { view: f.view, routes, draw, controls, show() { f.view.onPageShow(); draw(); },
    buttons(label) { return controls('Button').filter(node => node.attrs.accessibilityText?.[0] === 'app.string.' + label); },
    watched() { return controls('Text').filter(node => node.args[0] === 'app.string.watched_indicator').length; },
    progress() { return controls('Progress').map(node => node.args[0].value); } };
}
const click = button => button.attrs.onClick[0]();
const episodeRoute = { seriesId: 'show', seasonId: 'season' };

for (const type of ['Movie', 'Episode']) {
  const route = type === 'Movie' ? {} : episodeRoute;
  test(type + ' returns to both versions with the catalog position and selected file', async () => {
    const item = setup(type), p = page(route, 2);
    const old = p.view.rowKey(p.view.visibleRows()[0]);
    assert.equal(p.buttons('play').length, 2);
    p.view.onPageHide(); catalog(item, { Played: false, PlaybackPositionTicks: 300000000 }); p.show();
    assert.notEqual(p.view.rowKey(p.view.visibleRows()[0]), old);
    assert.deepEqual(p.progress(), [25, 25]);
    assert.ok(p.controls('Progress').every(bar => bar.attrs.accessibilityText[0] === 'app.string.player_seek'));
    const buttons = p.buttons('continue_play');
    assert.equal(buttons.length, 2); assert.ok(buttons.every(b => b.attrs.width[0] === '100%'));
    await click(buttons[1]);
    const next = p.routes[0], selected = A.downloads[1];
    assert.equal(next.item.UserData.PlaybackPositionTicks, 300000000);
    assert.equal(next.item.Name, 'Saved title');
    assert.equal(next.offline, true); assert.equal(next.mediaSourceId, 'second');
    assert.equal(next.filePath, selected.path); assert.equal(next.subtitles[0].path, selected.subtitles[0].path);
    assert.equal(selected.item.UserData.PlaybackPositionTicks, 0);
    assert.equal(h.requests.length, 0); p.view.onPageHide();
  });
  test(type + ' returns from playback completed, resumes after replay and survives cold read', async () => {
    const item = setup(type), p = page(route);
    p.view.onPageHide(); A.recordOfflineStop(item, 117000, 120000); p.show();
    assert.equal(p.watched(), 2); assert.deepEqual(p.progress(), []); assert.equal(p.buttons('play').length, 2);
    const completed = p.view.rowKey(p.view.visibleRows()[0]);
    p.view.onPageHide(); A.recordOfflineStop(item, 60000, 120000); p.show();
    assert.notEqual(p.view.rowKey(p.view.visibleRows()[0]), completed);
    assert.deepEqual(p.progress(), [50, 50]); assert.equal(p.watched(), 0); p.view.onPageHide();
    h.activate(); const cold = page(route);
    assert.deepEqual(cold.progress(), [50, 50]); assert.equal(cold.watched(), 0);
    await click(cold.buttons('continue_play')[0]);
    assert.equal(cold.routes[0].item.UserData.PlaybackPositionTicks, 600000000);
    assert.equal(cold.routes[0].mediaSourceId, 'first'); cold.view.onPageHide();
  });
  test(type + ' explicit zero and false retire an older position and watched flag', () => {
    const item = setup(type);
    A.downloads[0].item.UserData = { Played: true, PlaybackPositionTicks: 500000000 };
    catalog(item, { Played: false, PlaybackPositionTicks: 0 });
    const p = page(route);
    assert.equal(p.watched(), 0); assert.deepEqual(p.progress(), []); assert.equal(p.buttons('play').length, 2);
    assert.equal(A.downloadPlayback(A.downloads[0]).item.UserData.PlaybackPositionTicks, 0);
    assert.equal(A.downloads[0].item.UserData.Played, true); p.view.onPageHide();
  });
  test(type + ' incoming version details retain the chosen source and the explicit restart', async () => {
    const item = setup(type);
    catalog(item, { PlaybackPositionTicks: 600000000 });
    item.UserData.PlaybackPositionTicks = 400000000;
    const path = A.downloads[1].path;
    for (const restart of [false, true]) {
      const result = await A.detailPlayback(item, '', true, restart, path);
      assert.equal(result.item.UserData.PlaybackPositionTicks, restart ? 0 : 400000000);
      assert.equal(result.filePath, path);
    }
    assert.equal(item.UserData.PlaybackPositionTicks, 400000000);
  });
}

test('a moved episode changes both groups and playback identity without replacing either file', async () => {
  const item = setup('Episode'), before = JSON.stringify(A.downloads);
  const root = page(), old = root.buttons('seasons')[0], leaf = page(episodeRoute);
  const stalePlay = leaf.buttons('play')[0], staleRemove = leaf.buttons('remove_download')[0];
  const moved = { ...item, SeriesId: 'river', SeriesName: 'River', SeasonId: 'r2', ParentIndexNumber: 2, IndexNumber: 6 };
  catalog(moved, { PlaybackPositionTicks: 120000000 });
  root.view.updateRecords(); root.draw(); leaf.view.updateRecords(); leaf.draw();
  assert.equal(root.view.visibleRows()[0].seriesId, 'river');
  assert.equal(root.view.categoryCount('complete'), 1); assert.equal(leaf.view.visibleRows().length, 0);
  await click(old); await click(stalePlay); await click(staleRemove);
  assert.deepEqual(root.routes, []); assert.deepEqual(leaf.routes, []); assert.equal(leaf.view.removalCurrent, undefined);
  const group = page({ seriesId: 'river' });
  assert.equal(group.view.browserTitle(), 'River'); assert.equal(group.view.visibleRows()[0].seasonId, 'r2');
  const next = page({ seriesId: 'river', seasonId: 'r2' }, 2);
  assert.equal(next.buttons('continue_play').length, 2);
  assert.equal(next.buttons('remove_download').length, 2);
  assert.equal(next.view.visibleRows()[0].records[1], A.downloads[1]);
  await click(next.buttons('continue_play')[1]);
  const route = next.routes[0];
  assert.equal(route.item.SeriesId, 'river'); assert.equal(route.item.ParentIndexNumber, 2);
  assert.equal(route.item.IndexNumber, 6); assert.equal(route.item.Name, 'Library title');
  assert.equal(route.filePath, A.downloads[1].path); assert.equal(route.subtitles[0].path, A.downloads[1].subtitles[0].path);
  assert.equal(JSON.stringify(A.downloads), before); assert.equal(h.requests.length, 0);
  for (const p of [root, leaf, group, next]) p.view.onPageHide();
});
test('new episode membership updates counters, order and visible groups on catalog publication', () => {
  const item = setup('Episode');
  const other = structuredClone(A.downloads[0]); other.path += '-other'; other.item.Id = other.id = 'other';
  other.item.IndexNumber = 1; A.downloads.push(other);
  const root = page(), leaf = page(episodeRoute);
  assert.equal(root.view.categoryCount('complete'), 1);
  A.snapshot = h.snapshot([{ ...item, SeasonId: 'season-b', SeriesId: 'second-show' }]);
  root.view.catalogUpdated(); leaf.view.catalogUpdated();
  assert.equal(root.view.categoryCount('complete'), 2); assert.equal(root.view.visibleRows().length, 2);
  assert.equal(leaf.view.visibleRows().length, 1);
  A.snapshot = h.snapshot([{ ...item, IndexNumber: 0 }, { ...other.item, IndexNumber: 9 }]);
  root.view.catalogUpdated(); leaf.view.catalogUpdated();
  assert.equal(root.view.categoryCount('complete'), 1);
  assert.deepEqual(Array.from(leaf.view.visibleRows(), r => r.records[0].id), ['film', 'other']);
  root.view.onPageHide(); leaf.view.onPageHide();
});
for (const fields of [{ SeasonId: undefined }, { SeriesId: 'film' }, { SeasonId: 'next', SeriesId: 'next' },
  { Type: 'Movie' }, { SeasonId: 'bad/id' }]) test('an incomplete or unrelated hierarchy keeps both saved files ' + JSON.stringify(fields), () => {
  const item = setup('Episode');
  A.snapshot = h.snapshot([{ ...item, SeriesId: 'new-series', SeasonId: 'new-season', ...fields }]);
  const p = page(episodeRoute);
  assert.equal(p.buttons('play').length, 2);
  assert.equal(p.view.visibleRows()[0].records[1], A.downloads[1]); p.view.onPageHide();
});
test('completed episodes do not mark their series or season watched', () => {
  const item = setup('Episode'); A.recordOfflineStop(item, 115000, 120000);
  for (const route of [{}, { seriesId: 'show' }]) {
    const p = page(route);
    assert.equal(p.watched(), 0); assert.deepEqual(p.progress(), []); p.view.onPageHide();
  }
});
for (const season of [false, true]) test((season ? 'season' : 'series') + ' respects its own data and newer catalog edit', () => {
  setup('Episode');
  const series = { Id: 'show', Name: 'Show', Type: 'Series', UserData: { Played: !season } };
  const part = { Id: 'season', SeriesId: 'show', Name: 'Season', Type: 'Season', UserData: { Played: season } };
  for (const record of A.downloads) { record.parents = { series, season: part }; }
  const p = page(season ? { seriesId: 'show' } : {}), key = p.view.rowKey(p.view.visibleRows()[0]);
  assert.equal(p.watched(), 1); assert.deepEqual(p.progress(), []);
  p.view.onPageHide(); catalog(season ? part : series, { Played: false }); p.show();
  assert.notEqual(p.view.rowKey(p.view.visibleRows()[0]), key);
  assert.equal(p.watched(), 0); p.view.onPageHide();
});
test('a season from a different series cannot supply the watched flag', () => {
  setup('Episode');
  catalog({ Id: 'season', SeriesId: 'other', Name: 'Wrong', Type: 'Season' }, { Played: true });
  const p = page({ seriesId: 'show' }); assert.equal(p.watched(), 0); p.view.onPageHide();
});
test('compact and dashed UUIDs match without changing the file or route identity', () => {
  const id = 'abc00000000000000000000000000000', item = setup('Movie', id);
  catalog({ ...item, Id: 'ABC00000-0000-0000-0000-000000000000' }, { PlaybackPositionTicks: 900000000 });
  const p = page(); assert.deepEqual(p.progress(), [75, 75]);
  const route = A.downloadPlayback(A.downloads[0]);
  assert.equal(route.item.Id, id); assert.equal(route.item.UserData.PlaybackPositionTicks, 900000000);
  assert.equal(route.filePath, A.downloads[0].path); p.view.onPageHide();
});
for (const other of [{ Type: 'Episode' }, { Id: 'FILM' }]) test('unrelated catalog data ignored ' + JSON.stringify(other), () => {
  const item = setup(); catalog({ ...item, ...other }, { Played: true, PlaybackPositionTicks: 900000000 });
  const p = page(); assert.equal(p.watched(), 0); assert.equal(p.buttons('play').length, 2);
  assert.equal(A.downloadPlayback(A.downloads[0]).item.UserData.PlaybackPositionTicks, 0);
  p.view.onPageHide();
});
test('missing runtime allows an actual resume without a fabricated percentage', async () => {
  setup(); const record = A.downloads[1]; delete record.item.RunTimeTicks;
  record.item.UserData.PlaybackPositionTicks = 180000000;
  const p = page(); assert.deepEqual(p.progress(), []); assert.equal(p.buttons('continue_play').length, 1);
  await click(p.buttons('continue_play')[0]); assert.equal(p.routes[0].filePath, record.path);
  assert.equal(p.routes[0].item.UserData.PlaybackPositionTicks, 180000000); p.view.onPageHide();
});
test('active transfer redraw is independent of watch state and retains its action identity', () => {
  setup(); const r = A.downloads[0]; r.state = 'downloading'; r.progress = 0.25;
  r.item.UserData = { Played: true, PlaybackPositionTicks: 600000000 };
  const p = page(), key = p.view.rowKey(p.view.visibleRows()[0]);
  assert.equal(p.watched(), 0); assert.deepEqual(p.progress(), [25]);
  r.progress = 0.75; A.notifyDownloads(); p.draw();
  assert.equal(p.view.rowKey(p.view.visibleRows()[0]), key); assert.deepEqual(p.progress(), [75]);
  assert.equal(p.buttons('continue_play').length, 0); p.view.onPageHide();
});
test('failed files have no playback controls or viewing signals', () => {
  const item = setup(); catalog(item, { Played: true, PlaybackPositionTicks: 600000000 });
  for (const record of A.downloads) { record.state = 'missing'; }
  const p = page(); assert.equal(p.watched(), 0); assert.deepEqual(p.progress(), []);
  assert.equal(p.buttons('continue_play').length, 0); p.view.onPageHide();
});
for (const reason of ['hidden', 'locked', 'account', 'removed', 'replaced', 'missing', 'catalog denial', 'record denial']) {
  test('captured resume action refuses ' + reason, async () => {
    const item = setup(); catalog(item, { PlaybackPositionTicks: 300000000 });
    const p = page(), button = p.buttons('continue_play')[1], record = A.downloads[1];
    assert.ok(button);
    if (reason === 'hidden') p.view.onPageHide();
    if (reason === 'locked') p.view.locked = true;
    if (reason === 'account') h.activate('other');
    if (reason === 'removed') A.downloads.pop();
    if (reason === 'replaced') A.downloads[1] = structuredClone(record);
    if (reason === 'missing') fs.unlinkSync(record.path);
    if (reason === 'catalog denial') A.snapshot.items.push({ ...item, PlayAccess: 'None' });
    if (reason === 'record denial') record.item.PlayAccess = 'None';
    await click(button); assert.deepEqual(p.routes, []);
    if (reason.endsWith('denial')) assert.throws(() => A.downloadPlayback(record), /play_not_allowed/);
    if (reason === 'account') { p.view.onPageShow(); assert.deepEqual(p.routes, ['back']); assert.equal(p.view.records.length, 0); }
    p.view.onPageHide();
  });
}
(async () => {
  try {
    for (const [title, run] of tests) { await run(); console.log('PASS ' + title); }
    console.log(tests.length + ' download viewing regressions passed. SDK controls and isolated files only.');
  } finally { fs.rmSync(h.directory, { recursive: true, force: true }); }
})().catch(error => { console.error(error); process.exitCode = 1; });
