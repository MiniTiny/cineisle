// Generated Jellyfin clients, real account storage and SDK-compiled season cards with fixture responses.
const assert = require('node:assert/strict');
const h = require('./feature-regression.test.cjs');
const { render, flat } = require('./brand-forms.test.cjs');
const { AppService: A } = h.load('service/AppService.ets');
const detailData = h.load('service/DetailData.ets');
const strings = h.load('utils/Strings.ets');
const season = { Id: 'season', Name: 'Season One', Type: 'Season', IndexNumber: 1, SeriesId: 'show' };
const series = { Id: 'show', Name: 'Show', Type: 'Series' };
function episode(number, other = {}) {
  return { Id: 'e' + number, Name: 'Chapter ' + number, SeriesId: 'show', SeasonId: 'season', SeriesName: 'Show',
    ParentIndexNumber: 1, IndexNumber: number, Type: 'Episode', RunTimeTicks: 1200000000,
    Overview: 'Synopsis ' + number, UserData: { Played: false, PlaybackPositionTicks: 0 }, ...other };
}
function start() { h.reset(); return h.activate(); }
async function load(rows, item = season) {
  h.queue.push(h.response(item), h.response({ Items: rows, TotalRecordCount: rows.length }));
  return detailData.loadDetail(A.client, item.Id);
}
function draw(content, scale = 1) {
  const routes = [];
  const ui = render('Detail', { appService: A, realMediaCard: true, strings, detailData, viewportWidth: 320, viewportHeight: 290,
    router: { pushUrl: async route => routes.push(route), back: () => routes.push('back') },
    intervals: { setInterval: () => 1, clearInterval: () => {} },
    loaded: true, busy: false, visible: true, locked: false, pageClient: A.client, item: content.item, children: content.children,
    nextUp: content.nextUp, usingCache: content.offline }, scale);
  const nodes = () => flat(ui.roots);
  return { ui, routes, nodes, texts: () => nodes().filter(node => node.type === 'Text').map(node => node.args[0]) };
}

const tests = [], test = (name, run) => tests.push([name, run]);
const { JellyfinClient } = h.load('service/JellyfinClient.ets');
const { validMediaItem } = h.load('utils/Cache.ts');
const ids = rows => Array.from(rows, row => row.Id);
const partial = { Played: false, PlaybackPositionTicks: 600000000 };
const missing = 'app.string.episode_missing';
const barValues = p => p.nodes().filter(n => n.type === 'Progress').map(n => n.args[0].value);

for (const version of ['10.8.9', '10.10.0']) {
  test(version + ' season requests overview without filtering out missing episodes', async () => {
    const client = new JellyfinClient(start().session, version);
    const items = [episode(1, { LocationType: 'Virtual' }), episode(2, { MediaSources: [] })];
    h.queue.push(h.response({ Items: items }));
    const result = await client.children(season);
    const url = new URL(h.requests[0].url);
    assert.ok(url.pathname.endsWith('/Shows/show/Episodes'));
    assert.equal(url.searchParams.get('userId'), 'a'); assert.equal(url.searchParams.get('seasonId'), 'season');
    assert.deepEqual(url.searchParams.getAll('fields'), ['Overview']);
    assert.equal(url.searchParams.has('isMissing'), false); assert.equal(url.searchParams.has('startIndex'), false);
    assert.deepEqual(ids(result), ['e1', 'e2']); assert.equal(result[0].MissingEpisode, true);
    assert.equal(result[0].Overview, 'Synopsis 1'); assert.equal(result[1].MissingEpisode, undefined);
  });
  test(version + ' series and playback queue requests have independent contracts', async () => {
    const client = new JellyfinClient(start().session, version);
    h.queue.push(h.response({ Items: [season] }), h.response({ Items: [episode(1, { LocationType: 'Virtual' })], TotalRecordCount: 1 }));
    assert.deepEqual(ids(await client.children(series)), ['season']);
    const page = await client.episodePage('show', 0);
    assert.deepEqual(Array.from(page.virtualIds), ['e1']); assert.equal(page.Items[0].MissingEpisode, undefined);
    const [seasons, queue] = h.requests.map(r => new URL(r.url));
    assert.ok(seasons.pathname.endsWith('/Shows/show/Seasons')); assert.equal(seasons.searchParams.has('fields'), false);
    assert.deepEqual(queue.searchParams.getAll('fields'), ['MediaSources']); assert.equal(queue.searchParams.get('isMissing'), 'false');
  });
}
for (const location of ['FileSystem', 'Remote', 'Offline', null, undefined]) {
  test('only Virtual sets the missing indicator ' + location, async () => {
    start(); const result = await load([episode(1, { LocationType: location, MissingEpisode: true, MediaSources: [] })]);
    assert.equal(result.children.length, 1); assert.equal(result.children[0].MissingEpisode, undefined);
  });
}
for (const bad of [{ LocationType: ['Virtual'] }, { LocationType: 'unknown' }, { Overview: false }]) {
  test('malformed episode data cannot publish partial rows ' + JSON.stringify(bad), async () => {
    start(); const result = await load([episode(1), episode(2, bad)]);
    assert.equal(result.children.length, 0); assert.ok(result.warning); assert.equal(result.item.Id, 'season');
  });
}
test('cache accepts old data but rejects nonboolean missing hints', () => {
  assert.ok(validMediaItem(episode(1))); assert.ok(validMediaItem(episode(1, { MissingEpisode: true })));
  assert.equal(validMediaItem(episode(1, { MissingEpisode: 'true' })), false);
});
for (const scale of [1, 2]) test('SDK season rows retain episode identity, status, overview and tap at ' + scale + 'x', async () => {
  start(); A.recordOfflineStop(episode(1), 60000, 120000); A.recordOfflineStop(episode(2), 118000, 120000);
  const result = await load([episode(2, { LocationType: 'Virtual', CanDownload: true }),
    episode(1, { Overview: '   Updated overview   ' }), episode(3, { Overview: '   ' })]);
  assert.deepEqual(ids(result.children), ['e1', 'e2', 'e3']);
  const p = draw(result, scale);
  assert.deepEqual(barValues(p), [50]); assert.equal(p.texts().filter(s => s === missing).length, 1);
  assert.ok(p.texts().includes('Updated overview')); assert.ok(!p.texts().includes('   '));
  assert.equal(p.nodes().filter(n => n.type === 'Image' && n.attrs.accessibilityText?.[0] === 'app.string.watched_indicator').length, 1);
  assert.equal(p.nodes().find(n => n.args[0] === 'Synopsis 2').attrs.maxLines[0], 3);
  assert.deepEqual(ids(p.ui.view.downloadableEpisodes()), ['e2']);
  const row = p.nodes().find(n => n.type === 'Column' && n.attrs.onClick && flat(n.children).some(c => c.args[0] === missing));
  assert.ok(row); await row.attrs.onClick[0](); assert.equal(p.routes[0].params.item.Id, 'e2');
});
test('series Next Up reflects the local position without a season-only description', async () => {
  const client = start(); A.recordOfflineStop(episode(1), 60000, 120000);
  client.nextUp = async () => [episode(1)];
  const result = await load([season], series);
  assert.equal(result.nextUp.UserData.PlaybackPositionTicks, 600000000);
  const p = draw(result); assert.deepEqual(barValues(p), [50]); assert.ok(!p.texts().includes('Synopsis 1'));
});
test('season list uses the newest stop that arrived during the read without mutating server data', async () => {
  const client = start(), entered = h.deferred(), delayed = h.deferred();
  client.detail = async () => ({ ...season, UserData: { UnplayedItemCount: 2 } });
  const original = episode(1);
  client.children = async () => { entered.resolve(); return delayed.promise; };
  const pending = detailData.loadDetail(client, 'season'); await entered.promise;
  A.recordOfflineStop(episode(1), 60000, 120000);
  A.recordOfflineStop(episode(1), 118000, 120000); delayed.resolve([original]);
  const result = await pending;
  assert.equal(result.item.UserData.UnplayedItemCount, undefined);
  assert.equal(result.children[0].UserData.Played, true); assert.equal(result.children[0].UserData.PlaybackPositionTicks, 0);
  assert.equal(original.UserData.Played, false); assert.equal(A.experience.snapshot().positions.length, 1);
});
test('stale child response cannot read history from the newly selected account', async () => {
  const client = start(), entered = h.deferred(), delayed = h.deferred();
  client.detail = async () => season;
  client.children = async () => { entered.resolve(); return delayed.promise; };
  const pending = detailData.loadDetail(client, 'season'); await entered.promise;
  h.activate('other'); A.recordOfflineStop(episode(1), 60000, 120000); delayed.resolve([episode(1)]);
  await assert.rejects(pending, /login_required/);
});
test('offline season reads saved descriptions and progress with no request', async () => {
  start(); A.local.saveSnapshot(h.snapshot([season, episode(1, { UserData: partial })]));
  A.experience.update(state => { state.offline = true; }); h.activate();
  const result = await detailData.loadDetail(A.client, season.Id);
  assert.equal(result.offline, true); assert.equal(h.requests.length, 0);
  const p = draw(result); assert.ok(p.texts().includes('Synopsis 1')); assert.deepEqual(barValues(p), [50]);
});
test('return refresh rebinds the same card and rejects its previous action', async () => {
  const client = start();
  const p = draw(await load([episode(1, { LocationType: 'Virtual' })]));
  const previous = p.nodes().find(n => n.type === 'Column' && n.attrs.onClick && flat(n.children).some(c => c.args[0] === missing));
  assert.ok(previous);
  p.ui.view.onPageHide(); A.recordOfflineStop(episode(1), 60000, 120000);
  client.detail = async () => season; client.children = async () => [episode(1, { Overview: 'Refreshed' })];
  p.ui.view.onPageShow(); await new Promise(resolve => setImmediate(resolve));
  p.ui.roots.length = 0; p.ui.view.initialRender();
  assert.ok(p.texts().includes('Refreshed')); assert.ok(!p.texts().includes(missing)); assert.deepEqual(barValues(p), [50]);
  await previous.attrs.onClick[0](); assert.equal(p.routes.length, 0); p.ui.view.onPageHide();
});
for (const mode of ['series', 'season', 'next', 'previous', 'restart', 'delayed', 'switched']) {
  test('selected playback target uses the latest account position ' + mode, async () => {
    const client = start(), entered = h.deferred(), delayed = h.deferred();
    const target = episode(2), records = [episode(1), target, episode(3)];
    client.nextUp = async () => [target];
    client.episodePage = async () => ({ Items: [target], TotalRecordCount: 1, virtualIds: [] });
    if (mode === 'next' || mode === 'previous') {
      client.episodePage = async () => ({ Items: records, TotalRecordCount: 3, virtualIds: [] });
    }
    client.playbackInfo = async id => { entered.resolve(id); return delayed.promise; };
    A.recordOfflineStop(episode(2), 30000, 120000);
    const pending = mode === 'next' ? A.nextPlayback({ item: episode(1), offline: false }) :
      mode === 'previous' ? A.previousPlayback({ item: episode(3), offline: false }) :
      A.detailPlayback(mode === 'season' ? season : series, '', false, mode === 'restart');
    assert.equal(await entered.promise, 'e2');
    if (mode === 'delayed') A.recordOfflineStop(episode(2), 60000, 120000);
    if (mode === 'switched') h.activate('other');
    delayed.resolve({ MediaSources: [{ Id: 'chosen', Container: 'mp4' }], PlaySessionId: 'fixture' });
    if (mode === 'switched') { await assert.rejects(pending, /login_required/); return; }
    const result = await pending;
    assert.equal(result.item.Id, 'e2'); assert.equal(result.mediaSourceId, 'chosen');
    assert.equal(result.item.UserData.PlaybackPositionTicks, mode === 'restart' ? 0 : mode === 'delayed' ? 600000000 : 300000000);
    assert.equal(target.UserData.PlaybackPositionTicks, 0);
  });
}
(async () => {
  for (const [name, run] of tests) { await run(); console.log('PASS ' + name); }
  console.log(tests.length + ' season episode card regressions passed. SDK fixtures, isolated files and simulated network.');
})().catch(error => { console.error(error); process.exitCode = 1; });
