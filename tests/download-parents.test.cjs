// Product parent-data boundary and actual account-owned files; HTTP/OS are explicit fixtures.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const h = require('./feature-regression.test.cjs');
const { AppService: A } = h.load('service/AppService.ets');
const { loadDownloadParents } = h.load('service/DownloadParents.ets');
const { validDownloadParents, validDownloads } = h.load('utils/Cache.ts');
const tests = [], test = (name, run) => tests.push([name, run]);
const episode = () => ({ Id: 'episode', Name: 'First episode', Type: 'Episode', SeriesId: 'show', SeasonId: 'season', ParentIndexNumber: 1, IndexNumber: 1 });
const parents = () => ({ series: { Id: 'show', Name: 'Actual show', Type: 'Series', Overview: 'Show description' }, season: { Id: 'season', Name: 'Actual season', Type: 'Season', SeriesId: 'show', IndexNumber: 1 } });
const record = directory => ({ id: 'episode', item: episode(), path: path.join(directory, 'episode.mp4'), state: 'complete', progress: 1 });
function client(value = parents()) { const calls = []; return { calls, detail: async id => { calls.push(id); return id === 'show' ? value.series : value.season; } }; }

test('loads actual show and season identities independently of library sync', async () => {
  const c = client(), result = await loadDownloadParents(c, episode(), () => true);
  assert.deepEqual(c.calls, ['show', 'season']); assert.deepEqual(result, parents());
});
test('result is a detached snapshot of the accepted server metadata', async () => {
  const value = parents(), result = await loadDownloadParents(client(value), episode(), () => true);
  value.series.Name = 'Changed'; result.season.Name = 'Local';
  assert.equal(result.series.Name, 'Actual show'); assert.equal(value.season.Name, 'Actual season');
});
for (const item of [{ Id: 'film', Name: 'Movie', Type: 'Movie' }, { ...episode(), SeriesId: undefined }, { ...episode(), SeasonId: undefined }]) test('old or unrelated metadata keeps no-parent fallback ' + JSON.stringify(item), async () => {
  const c = client(); assert.equal(await loadDownloadParents(c, item, () => true), undefined); assert.deepEqual(c.calls, []);
});
for (const changes of [{ SeriesId: '../show' }, { SeasonId: 'https://server.invalid' }, { SeriesId: 'episode' }, { SeasonId: 'episode' }, { SeasonId: 'show' }]) test('invalid parent request rejected before network ' + JSON.stringify(changes), async () => {
  const c = client(); await assert.rejects(loadDownloadParents(c, { ...episode(), ...changes }, () => true), /api_response_invalid/); assert.deepEqual(c.calls, []);
});
for (const changes of [value => value.series.Id = 'other', value => value.series.Type = 'Movie', value => value.season.Id = 'other', value => value.season.SeriesId = 'other', value => value.season.Type = 'Episode', value => value.series.Name = 3, value => value.season.IndexNumber = -1]) test('wrong parent identity, relationship or shape is not a successful cache ' + changes.toString(), async () => {
  const value = parents(); changes(value);
  assert.equal(validDownloadParents(episode(), value), false);
  await assert.rejects(loadDownloadParents(client(value), episode(), () => true), /api_response_invalid/);
});
test('ownership loss before reads prevents all requests', async () => {
  const c = client(); await assert.rejects(loadDownloadParents(c, episode(), () => false), /login_required/); assert.deepEqual(c.calls, []);
});
test('overlapping reads cannot publish after account ownership changes', async () => {
  const a = h.deferred(), b = h.deferred(); let owned = true;
  const pending = loadDownloadParents({ detail: id => id === 'show' ? a.promise : b.promise }, episode(), () => owned);
  a.resolve(parents().series); owned = false; b.resolve(parents().season);
  await assert.rejects(pending, /login_required/);
});
test('caller metadata changed during reads cannot retarget accepted parent identities', async () => {
  const a = h.deferred(), b = h.deferred(), item = episode();
  const pending = loadDownloadParents({ detail: id => id === 'show' ? a.promise : b.promise }, item, () => true);
  item.SeriesId = 'new-show'; item.SeasonId = 'new-season';
  a.resolve(parents().series); b.resolve(parents().season);
  await assert.rejects(pending, /api_response_invalid/);
});
test('remote failure propagates its identity and creates no success placeholder', async () => {
  const failure = new Error('api_forbidden'); await assert.rejects(loadDownloadParents({ detail: async () => { throw failure; } }, episode(), () => true), value => value === failure);
});
test('parent metadata survives actual file persistence and cold LocalStore reconstruction', () => {
  h.reset(); h.activate(); const local = A.local;
  const value = record(local.directory); value.parents = parents(); fs.writeFileSync(value.path, 'existing video');
  assert.equal(validDownloads([value], local.directory), true); local.saveDownloads([value]);
  h.activate(); const fresh = A.local.downloads();
  assert.deepEqual(fresh[0].parents, parents()); assert.equal(fs.readFileSync(value.path, 'utf8'), 'existing video');
});
test('old download files remain byte-identical when read without parent fields', () => {
  h.reset(); h.activate(); const local = A.local, value = record(local.directory);
  const filename = path.join(local.directory, 'downloads.json'), content = JSON.stringify([value]); fs.writeFileSync(filename, content);
  const fresh = local.downloads(); assert.equal(Object.hasOwn(fresh[0], 'parents'), false); assert.equal(fs.readFileSync(filename, 'utf8'), content);
});
for (const invalid of [null, {}, [], { series: parents().series }, { ...parents(), season: { ...parents().season, SeriesId: 'another-account-show' } }]) test('corrupt optional parents preserve video and back up the original index ' + JSON.stringify(invalid), () => {
  h.reset(); h.activate(); const local = A.local, value = record(local.directory); value.parents = invalid;
  fs.writeFileSync(value.path, 'keep video'); const filename = path.join(local.directory, 'downloads.json'); fs.writeFileSync(filename, JSON.stringify([value]));
  assert.equal(validDownloads([value], local.directory), false); assert.deepEqual(local.downloads(), []); assert.equal(local.recovered, true);
  assert.ok(fs.readdirSync(local.directory).some(name => name.startsWith('downloads.json.corrupt-'))); assert.equal(fs.readFileSync(value.path, 'utf8'), 'keep video');
});
(async () => { for (const [name, run] of tests) { await run(); console.log('PASS ' + name); } console.log(`${tests.length} download parent metadata regressions passed. Native UI, full download admission and real Jellyfin remain separate acceptance.`); })().catch(error => { console.error(error); process.exitCode = 1; });
