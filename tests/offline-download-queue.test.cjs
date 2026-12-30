// Actual playback services and isolated persisted files; platform/HTTP are fixtures.
const assert = require('node:assert/strict'), fs = require('node:fs'), path = require('node:path'), crypto = require('node:crypto');
const h = require('./feature-regression.test.cjs');
const { AppService: A } = h.load('service/AppService.ets');
const { offlineEpisodes } = h.load('utils/OfflineEpisodes.ts');
const tests = [], test = (name, action) => tests.push([name, action]);
const episode = (number, extra = {}) => ({ Id: 'ep' + number, Name: 'Episode ' + number, Type: 'Episode', SeriesId: 'series', SeasonId: 'season', ParentIndexNumber: 1, IndexNumber: number, ...extra });
let requests;
function setup() {
  h.reset(); requests = 0; const client = h.activate();
  client.episodePage = client.playbackInfo = async () => { requests++; throw Error('unexpected-network'); };
}
function add(number, version = 'A', extra = {}, state = 'complete') {
  const item = episode(number, extra), fileId = crypto.randomUUID().replace(/-/g, '');
  const file = path.join(A.local.directory, 'download-' + fileId + '.mp4');
  const subtitle = path.join(A.local.directory, 'download-' + fileId + '.subtitle-7.srt');
  fs.writeFileSync(file, item.Id + ':' + version); fs.writeFileSync(subtitle, '1\n00:00:01,000 --> 00:00:02,000\n' + item.Id + ':' + version + '\n');
  const record = { id: item.Id, item, fileId, path: file, mediaSourceId: version.toLowerCase() + number, sourceName: 'Version ' + version, state, progress: 1,
    subtitles: [{ index: 7, title: 'Test', language: 'eng', path: subtitle, state: 'ready' }], subtitleState: 'ready' };
  A.downloads.push(record); return record;
}
function cold() { A.local.saveDownloads(A.downloads); h.activate(); assert.equal(A.snapshot.items.length, 0); }
const find = (number, version) => A.downloads.find(r => r.id === 'ep' + number && r.sourceName === 'Version ' + version);
function checkRoute(route, number, version) {
  const record = find(number, version); assert.equal(route.item.Id, 'ep' + number); assert.equal(route.offline, true);
  assert.equal(route.filePath, record.path); assert.equal(route.mediaSourceId, version.toLowerCase() + number);
  assert.equal(fs.readFileSync(route.filePath, 'utf8'), 'ep' + number + ':' + version);
  assert.equal(route.subtitles[0].path, record.subtitles[0].path); assert.match(fs.readFileSync(route.subtitles[0].path, 'utf8'), new RegExp('ep' + number + ':' + version));
}
for (const direction of ['nextPlayback', 'previousPlayback']) {
  test('cold ' + direction + ' skips a catalog placeholder even with stale files, keeping the target version', async () => {
    for (const n of [1, 2, 3]) for (const version of ['A', 'B']) add(n, version);
    A.local.saveDownloads(A.downloads);
    A.local.saveSnapshot(h.snapshot([episode(2, { MissingEpisode: true })]));
    h.activate();
    assert.equal(A.snapshot.items[0].MissingEpisode, true);
    const forward = direction === 'nextPlayback';
    checkRoute(await A[direction](A.downloadPlayback(find(forward ? 1 : 3, 'B'))), forward ? 3 : 1, 'B');
    assert.equal(A.snapshot.items.length, 1);
    assert.equal(A.downloads.length, 6);
  });
  test(direction + ' uses the updated position of a playing file now marked virtual', async () => {
    const current = add(5);
    add(1); add(3);
    A.snapshot = h.snapshot([episode(5, { MissingEpisode: true, IndexNumber: 2 })]);
    checkRoute(await A[direction](A.downloadPlayback(current)), direction === 'nextPlayback' ? 3 : 1, 'A');
  });
  test(direction + ' stops at a real unavailable episode beyond a placeholder', async () => {
    const forward = direction === 'nextPlayback';
    const current = add(forward ? 1 : 4);
    add(forward ? 4 : 1);
    A.snapshot = h.snapshot([episode(forward ? 2 : 3, { MissingEpisode: true }),
      episode(forward ? 3 : 2, { MediaSources: [], PlayAccess: 'None' })]);
    await assert.rejects(A[direction](A.downloadPlayback(current)), /play_not_allowed/);
    A.snapshot.items[1].PlayAccess = 'Full';
    await assert.rejects(A[direction](A.downloadPlayback(current)), /next_not_downloaded/);
  });
}
for (const direction of ['nextPlayback', 'previousPlayback']) {
  test('cold ' + direction + ' ignores an unlinked catalog row even with an old file', async () => {
    for (const n of [1, 2, 3]) for (const version of ['A', 'B']) add(n, version);
    A.local.saveDownloads(A.downloads);
    A.local.saveSnapshot(h.snapshot([episode(2, { SeasonId: undefined })]));
    h.activate();
    const before = JSON.stringify([A.snapshot, A.downloads]);
    const forward = direction === 'nextPlayback';
    const route = A.downloadPlayback(find(forward ? 1 : 3, 'B'));
    checkRoute(await A[direction](route), forward ? 3 : 1, 'B');
    assert.equal(JSON.stringify([A.snapshot, A.downloads]), before);
    checkRoute(A.downloadPlayback(find(2, 'B')), 2, 'B');
  });
  test(direction + ' keeps the real barrier after an unlinked episode', async () => {
    const forward = direction === 'nextPlayback';
    const current = add(forward ? 1 : 4);
    add(forward ? 4 : 1);
    const unlinked = episode(forward ? 2 : 3, { SeasonId: 'series' });
    const blocked = episode(forward ? 3 : 2, { PlayAccess: 'None' });
    A.snapshot = h.snapshot([unlinked, blocked]);
    await assert.rejects(A[direction](A.downloadPlayback(current)), /play_not_allowed/);
    blocked.PlayAccess = 'Full';
    await assert.rejects(A[direction](A.downloadPlayback(current)), /next_not_downloaded/);
  });
}
test('unlinked downloaded episodes stay directly playable without becoming series starts', async () => {
  add(1, 'A', { SeasonId: undefined });
  add(2, 'A', { SeasonId: 'ep2' });
  add(3);
  cold();
  checkRoute(A.downloadPlayback(find(1, 'A')), 1, 'A');
  checkRoute(await A.detailPlayback({ Id: 'series', Name: 'Show', Type: 'Series' }, '', true), 3, 'A');
});

for (const complete of [true, false]) test('restored playback positions respect catalog membership complete=' + complete, async () => {
  const { loadDetail, localDetailRoute } = h.load('service/DetailData.ets');
  const parent = { Id: 'season', Type: 'Season', SeriesId: 'series', Name: 'Season' };
  const items = [parent, episode(1), episode(3)];
  const snapshot = h.snapshot(items);
  snapshot.personCache = { version: 1, people: [], credits: [], catalogComplete: complete,
    fingerprints: items.map(item => ({ itemId: item.Id, signature: 'a'.repeat(64) })) };
  A.local.saveSnapshot(snapshot);
  add(1); add(3);
  A.local.saveDownloads(A.downloads);
  A.experience.update(state => {
    state.offline = true;
    state.positions.push({ id: 'ep2', ticks: 45000000, revision: 1, item: episode(2) });
  });
  const client = h.activate();
  assert.ok(A.snapshot.items.some(item => item.Id === 'ep2'));
  const state = JSON.stringify(A.experience.snapshot().positions);
  const detail = await loadDetail(client, parent.Id);
  assert.deepEqual(detail.children.map(item => item.Id), complete ? ['ep1', 'ep3'] : ['ep1', 'ep2', 'ep3']);
  const start = A.downloadPlayback(find(1, 'A'));
  if (complete) {
    assert.throws(() => localDetailRoute(episode(2)), /offline_detail_missing/);
    checkRoute(await A.nextPlayback(start), 3, 'A');
    checkRoute(await A.previousPlayback(A.downloadPlayback(find(3, 'A'))), 1, 'A');
    add(2);
    checkRoute(await A.nextPlayback(start), 2, 'A');
    assert.equal((await loadDetail(client, parent.Id)).children[1].UserData.PlaybackPositionTicks, 45000000);
  } else {
    await assert.rejects(A.nextPlayback(start), /next_not_downloaded/);
  }
  assert.equal(JSON.stringify(A.experience.snapshot().positions), state);
  assert.deepEqual(A.local.snapshot().items.map(item => item.Id), ['season', 'ep1', 'ep3']);
});

test('virtual tail ends the offline queue without creating a missing download', async () => {
  const first = add(1); A.snapshot = h.snapshot([episode(2, { MissingEpisode: true })]);
  assert.equal(await A.nextPlayback(A.downloadPlayback(first)), undefined);
});
for (const type of ['Series', 'Season']) test(type + ' start ignores unnumbered virtual entries but preserves real order checks', async () => {
  const parent = { Id: type === 'Series' ? 'series' : 'season', Name: type, Type: type, SeriesId: 'series' };
  add(2);
  A.snapshot = h.snapshot([episode(1, { MissingEpisode: true, IndexNumber: undefined })]);
  checkRoute(await A.detailPlayback(parent, '', true), 2, 'A');
  A.snapshot.items[0].MissingEpisode = false;
  if (type === 'Season') await assert.rejects(A.detailPlayback(parent, '', true), /episode_order_unknown/);
  else await assert.rejects(A.detailPlayback(parent, '', true), /next_not_downloaded/);
});
test('cold empty catalog continues each version to its independently persisted next file and subtitle', async () => {
  for (const number of [1, 2]) for (const version of ['A', 'B']) add(number, version);
  cold(); const disk = fs.readFileSync(path.join(A.local.directory, 'downloads.json'), 'utf8');
  for (const version of ['A', 'B']) checkRoute(await A.nextPlayback(A.downloadPlayback(find(1, version))), 2, version);
  assert.equal(A.snapshot.items.length, 0); assert.equal(A.snapshot.syncedAt, 0); assert.equal(A.snapshot.libraries.length, 0);
  assert.equal(fs.readFileSync(path.join(A.local.directory, 'downloads.json'), 'utf8'), disk);
});
test('cold empty catalog previous resolves its own version with different source IDs', async () => {
  for (const number of [1, 2]) for (const version of ['A', 'B']) add(number, version);
  cold(); for (const version of ['A', 'B']) checkRoute(await A.previousPlayback(A.downloadPlayback(find(2, version))), 1, version);
});
test('one downloaded episode has no invented previous or next', async () => {
  const only = add(1); assert.equal(await A.nextPlayback(A.downloadPlayback(only)), undefined); assert.equal(await A.previousPlayback(A.downloadPlayback(only)), undefined);
});
test('download insertion order and duplicate versions cannot replace episode order or mutate inputs', async () => {
  add(3); add(2, 'B'); add(1, 'B'); add(2); add(1); const before = JSON.stringify(A.downloads);
  checkRoute(await A.nextPlayback(A.downloadPlayback(find(1, 'B'))), 2, 'B'); assert.equal(JSON.stringify(A.downloads), before);
  assert.deepEqual(offlineEpisodes([], A.downloads).map(x => x.Id), ['ep3', 'ep2', 'ep1']);
});
test('cached order, title and user progress remain authoritative over stale download metadata', async () => {
  const one = add(1, 'B'); add(2, 'B', { IndexNumber: 90 }); add(3, 'B');
  const cached = episode(2, { Name: 'Current title', UserData: { PlaybackPositionTicks: 350000000 } }); A.snapshot = h.snapshot([cached]);
  const before = JSON.stringify(A.snapshot); const route = await A.nextPlayback(A.downloadPlayback(one)); checkRoute(route, 2, 'B');
  assert.equal(route.item, cached); assert.equal(route.item.Name, 'Current title'); assert.equal(route.item.UserData.PlaybackPositionTicks, 350000000); assert.equal(JSON.stringify(A.snapshot), before);
});
for (const direction of ['nextPlayback', 'previousPlayback']) test('cached denial blocks matching same-name file on ' + direction, async () => {
  const one = add(1, 'B'), two = add(2, 'B'), target = direction === 'nextPlayback' ? one : two;
  A.snapshot = h.snapshot([episode(direction === 'nextPlayback' ? 2 : 1, { PlayAccess: 'None' })]);
  await assert.rejects(A[direction](A.downloadPlayback(target)), /play_not_allowed/);
});
test('download-only denial still blocks its file when no catalog exists', async () => {
  const one = add(1, 'B'); add(2, 'B', { PlayAccess: 'None' }); await assert.rejects(A.nextPlayback(A.downloadPlayback(one)), /play_not_allowed/);
});
for (const direction of ['nextPlayback', 'previousPlayback']) test('known undownloaded cached neighbor remains a barrier on ' + direction, async () => {
  const one = add(1), three = add(3); A.snapshot = h.snapshot([episode(2)]);
  await assert.rejects(A[direction](A.downloadPlayback(direction === 'nextPlayback' ? one : three)), /next_not_downloaded/);
});
test('completed next record with missing bytes is not skipped or streamed', async () => {
  const one = add(1, 'B'), two = add(2, 'B'); add(3, 'B'); fs.unlinkSync(two.path);
  await assert.rejects(A.nextPlayback(A.downloadPlayback(one)), /next_not_downloaded/);
});
for (const state of ['queued', 'downloading', 'failed', 'interrupted', 'missing']) test(state + ' task does not become an uncached playable episode', async () => {
  const one = add(1); add(2, 'A', {}, state); assert.equal(await A.nextPlayback(A.downloadPlayback(one)), undefined);
});
test('known cached failed neighbor still yields the normal unavailable-download error', async () => {
  const one = add(1); add(2, 'A', {}, 'failed'); A.snapshot = h.snapshot([episode(2)]);
  await assert.rejects(A.nextPlayback(A.downloadPlayback(one)), /next_not_downloaded/);
});
test('different series never enters the local continuation queue', async () => {
  const one = add(1); add(2, 'A', { SeriesId: 'other' }); assert.equal(await A.nextPlayback(A.downloadPlayback(one)), undefined);
});
test('existing cross-season order remains usable without a catalog', async () => {
  const one = add(1, 'B'), two = add(2, 'B', { SeasonId: 'season-two', ParentIndexNumber: 2, IndexNumber: 1 });
  checkRoute(await A.nextPlayback(A.downloadPlayback(one)), 2, 'B'); checkRoute(await A.previousPlayback(A.downloadPlayback(two)), 1, 'B');
});
test('unknown season numbers still restrict continuation to the known same season', async () => {
  const one = add(1, 'A', { ParentIndexNumber: undefined }); add(2, 'A', { ParentIndexNumber: undefined, SeasonId: 'other-season' });
  assert.equal(await A.nextPlayback(A.downloadPlayback(one)), undefined); add(3, 'A', { ParentIndexNumber: undefined }); checkRoute(await A.nextPlayback(A.downloadPlayback(one)), 3, 'A');
});
for (const type of ['Series', 'Season']) test('offline ' + type + ' first-episode selection uses the same downloaded identities', async () => {
  add(3); add(1); add(2, 'A', { SeasonId: 'season-two', ParentIndexNumber: 2 }); cold();
  const item = type === 'Series' ? { Id: 'series', Name: 'Series', Type: type } : { Id: 'season-two', Name: 'Season two', Type: type, SeriesId: 'series' };
  checkRoute(await A.detailPlayback(item, '', true), type === 'Series' ? 1 : 2, 'A');
});
test('offline first-episode cached denial is not replaced by a downloaded success', async () => {
  add(1); A.snapshot = h.snapshot([episode(1, { PlayAccess: 'None' })]);
  await assert.rejects(A.detailPlayback({ Id: 'series', Name: 'Series', Type: 'Series' }, '', true), /play_not_allowed/);
});
test('missing same-name next version falls back to an existing independent local source', async () => {
  const one = add(1, 'B'); add(2); checkRoute(await A.nextPlayback(A.downloadPlayback(one)), 2, 'A');
});
test('movie and mismatched record identities cannot supplement episode candidates', async () => {
  const one = add(1); add(2, 'A', { Type: 'Movie' }); const mismatch = add(3); mismatch.id = 'wrong';
  assert.equal(await A.nextPlayback(A.downloadPlayback(one)), undefined);
});
test('account preparation cannot reuse the previous account downloaded queue', async () => {
  const one = add(1); add(2); A.local.saveDownloads(A.downloads); const old = A.downloadPlayback(one); h.activate('other');
  assert.equal(A.downloads.length, 0); assert.equal(await A.nextPlayback(old), undefined);
});
const showId = '1c30901463354511ae94e45e6df724a4';
const showAlias = '1C309014-6335-4511-AE94-E45E6DF724A4';
const episodeId = 'a446096426b64fdcbb702729696414dd';
const episodeAlias = 'A4460964-26B6-4FDC-BB70-2729696414DD';
const seasonId = '0bea04b10f324476a835bf6ee31c300b';
const seasonAlias = '0BEA04B1-0F32-4476-A835-BF6EE31C300B';
for (const direction of ['nextPlayback', 'previousPlayback']) {
  const forward = direction === 'nextPlayback';
  test('current catalog identity moves the playing download before series filtering on ' + direction, async () => {
    const original = add(2, 'B', { Id: episodeId });
    add(forward ? 3 : 1, 'B');
    const destination = { SeriesId: showAlias, SeasonId: seasonId, ParentIndexNumber: forward ? 3 : 1 };
    add(8, 'A', destination); const chosen = add(8, 'B', destination);
    cold();
    const route = A.downloadPlayback(A.downloads.find(r => r.path === original.path));
    const anchor = episode(2, { Id: episodeAlias, SeriesId: showId, SeasonId: 'middle', ParentIndexNumber: 2 });
    A.snapshot = h.snapshot([anchor]);
    const before = JSON.stringify([route, A.snapshot, A.downloads]);
    const result = await A[direction](route);
    assert.equal(result.item.Id, 'ep8'); assert.equal(result.filePath, chosen.path);
    assert.equal(result.subtitles[0].path, chosen.subtitles[0].path);
    assert.equal(JSON.stringify([route, A.snapshot, A.downloads]), before);
    A.snapshot = h.snapshot([anchor, { ...chosen.item, PlayAccess: 'None' }]);
    await assert.rejects(A[direction](route), /play_not_allowed/);
    A.snapshot = h.snapshot([anchor]); A.downloads = A.downloads.filter(r => r.id !== 'ep8');
    assert.equal(await A[direction](route), undefined);
  });
  test('a legacy download without series can use the current catalog on ' + direction, async () => {
    const start = add(2, 'A', { SeriesId: undefined });
    const expected = add(forward ? 3 : 1);
    const route = A.downloadPlayback(start);
    assert.equal(await A[direction](route), undefined);
    A.snapshot = h.snapshot([episode(2)]);
    assert.equal((await A[direction](route)).filePath, expected.path);
  });
}
for (const fault of ['wrong type', 'wrong item']) test('a cached episode cannot use a same-name file with ' + fault, async () => {
  const start = add(1, 'B'), stale = add(2, 'B');
  if (fault === 'wrong type') stale.item.Type = 'Movie';
  else stale.item.Id = 'other';
  const target = episode(2); A.snapshot = h.snapshot([target]);
  const route = A.downloadPlayback(start);
  await assert.rejects(A.nextPlayback(route), /next_not_downloaded/);
  await assert.rejects(A.detailPlayback(target, '', true, false, stale.path), /next_not_downloaded/);
  const valid = add(2, 'A');
  assert.equal((await A.nextPlayback(route)).filePath, valid.path);
  assert.equal((await A.playback(target, '', true)).filePath, valid.path);
});
for (const direction of ['nextPlayback', 'previousPlayback']) {
  const forward = direction === 'nextPlayback';
  test('cold alias retains catalog ordering, version and subtitles on ' + direction, async () => {
    const start = add(forward ? 1 : 3, 'B', { SeriesId: showId, SeasonId: seasonId, ParentIndexNumber: undefined });
    add(2, 'A', { Id: episodeId, IndexNumber: 8, SeriesId: showId });
    const matching = add(2, 'B', { Id: episodeId, IndexNumber: 8, SeriesId: showId });
    cold();
    const cached = episode(2, { Id: episodeAlias, SeriesId: showAlias, SeasonId: seasonAlias, ParentIndexNumber: undefined,
      UserData: { PlaybackPositionTicks: 34000000 } });
    A.snapshot = h.snapshot([cached]);
    const before = JSON.stringify([A.snapshot, A.downloads]);
    const route = await A[direction](A.downloadPlayback(A.downloads.find(record => record.path === start.path)));
    assert.equal(route.item, cached);
    assert.equal(route.filePath, matching.path);
    assert.equal(route.mediaSourceId, 'b2');
    assert.equal(route.subtitles[0].path, matching.subtitles[0].path);
    assert.equal(fs.readFileSync(route.filePath, 'utf8'), episodeId + ':B');
    assert.ok(fs.readFileSync(route.subtitles[0].path, 'utf8').includes(episodeId + ':B'));
    assert.equal(offlineEpisodes(A.snapshot.items, A.downloads).length, 2);
    assert.equal(JSON.stringify([A.snapshot, A.downloads]), before);
  });
  test('stale downloaded order cannot bypass catalog denial on ' + direction, async () => {
    const start = add(forward ? 1 : 3, 'B');
    add(2, 'B', { Id: episodeId });
    A.snapshot = h.snapshot([episode(forward ? 8 : 0, { Id: episodeAlias, PlayAccess: 'None' })]);
    await assert.rejects(A[direction](A.downloadPlayback(start)), /play_not_allowed/);
  });
}
for (const type of ['Series', 'Season']) test('a later denial in a legacy parent alias prevents offline ' + type + ' playback', async () => {
  const parent = { Id: showId, Type: type, Name: 'Parent', SeriesId: type === 'Season' ? 'series' : undefined };
  add(1, 'A', type === 'Season' ? { SeasonId: showAlias } : { SeriesId: showAlias });
  A.snapshot = h.snapshot([parent, { ...parent, Id: showAlias, PlayAccess: 'None' }]);
  await assert.rejects(A.detailPlayback(parent, '', true), /play_not_allowed/);
});
test('next-up selection cannot drop an offline denial on a second UUID spelling', async () => {
  add(1, 'A', { Id: episodeId, SeriesId: showId });
  const first = episode(1, { Id: episodeId, SeriesId: showId });
  A.snapshot = h.snapshot([first, { ...first, Id: episodeAlias, PlayAccess: 'None' }]);
  assert.ok(A.snapshot.syncedAt);
  await assert.rejects(A.detailPlayback({ Id: showId, Type: 'Series', Name: 'Show' }, '', true), /play_not_allowed/);
});
test('a conflicting legacy catalog alias cannot erase a denial', async () => {
  const start = add(1);
  add(2, 'A', { Id: episodeId });
  A.snapshot = h.snapshot([episode(2, { Id: episodeId }), episode(2, { Id: episodeAlias, PlayAccess: 'None' })]);
  await assert.rejects(A.nextPlayback(A.downloadPlayback(start)), /play_not_allowed/);
});
test('season start never prefers a stale downloaded identity over a forbidden catalog episode', async () => {
  add(1, 'A', { Id: episodeId });
  A.snapshot = h.snapshot([episode(3, { Id: episodeAlias, PlayAccess: 'None' })]);
  await assert.rejects(A.detailPlayback({ Id: 'season', SeriesId: 'series', Name: 'Season', Type: 'Season' }, '', true), /play_not_allowed/);
});
test('online episode with the same UUID uses its completed file without a network lookup', async () => {
  const record = add(2, 'B', { Id: episodeId });
  const item = episode(2, { Id: episodeAlias });
  const route = await A.playback(item, 'b2');
  assert.equal(route.filePath, record.path);
  assert.equal(route.item, item);
  await assert.rejects(A.playback(item, 'B2', true), /next_not_downloaded/);
});
(async () => { try { for (const [name, action] of tests) { setup(); await action(); assert.equal(requests, 0, 'offline selection must not request remote episodes or media'); console.log('PASS ' + name); }
  console.log(tests.length + ' offline-download-queue regressions passed. Actual file persistence/services; HTTP and platform APIs are fixtures, no native decode claim.');
} finally { fs.rmSync(h.directory, { recursive: true, force: true }); } })().catch(error => { console.error(error); process.exitCode = 1; });
