// Independent downloaded hierarchy fixtures through actual product rules and SDK-compiled page builders.
const assert = require('node:assert/strict');
const { render, flat } = require('./brand-forms.test.cjs');
const { downloadRows, downloadedSeasons, downloadedEpisodes } = require('./feature-regression.test.cjs').load('utils/DownloadOverview.ts');
const tests = [], test = (name, run) => tests.push([name, run]);
function episode(id, season, index, source = 'a', extra = {}) {
  return { id, path: `/fixture/${id}-${source}.mp4`, mediaSourceId: source, sourceName: source, state: 'complete', progress: 1, subtitleState: 'ready', expectedSize: 100,
    item: { Id: id, Name: `Episode ${index}`, Type: 'Episode', SeriesId: 'show', SeriesName: 'Saved Show', SeasonId: season, ParentIndexNumber: season === 'specials' ? 0 : season === 's1' ? 1 : 2, IndexNumber: index }, ...extra };
}
function page(records, route = {}, extra = {}, scale = 1) {
  const calls = [], events = []; let subscription;
  const client = { session: require('./feature-regression.test.cjs').session('a') };
  const service = { client, downloads: records, subscribeDownloads: cb => { subscription = cb; }, unsubscribeDownloads: () => { subscription = undefined; }, pollDownloads() {},
    downloadPlayback: record => { calls.push(['play', record]); return { filePath: record.path, mediaSourceId: record.mediaSourceId, offline: true }; },
    retrySubtitles: async record => { calls.push(['subtitles', record]); record.subtitleState = 'ready'; subscription?.(); },
    removeDownload: async record => { calls.push(['remove', record]); service.downloads = service.downloads.filter(value => value !== record); subscription?.(); } };
  const context = route.seriesId || route.seasonId ? { serverId: 'server', userId: 'a', ...route } : route;
  const f = render('Downloads', { client, appService: service, visible: true,
    router: { getParams: () => context, back: () => events.push(['back']), pushUrl: async value => events.push(['route', value.url, value.params]) },
    strings: { text: (key, ...args) => [key, ...args].join(':'), errorText: error => error.message },
    intervals: { setInterval: () => 1, clearInterval() {} }, ...extra }, scale);
  f.view.aboutToAppear(); f.view.onPageShow();
  return { ...f, calls, routeEvents: events, service, update: values => { service.downloads = values; subscription?.(); }, redraw: () => { f.roots.length = 0; f.view.initialRender(); } };
}
const buttons = (f, label) => flat(f.roots).filter(node => node.type === 'Button' && node.attrs.accessibilityText?.[0] === 'app.string.' + label);
const click = node => node.attrs.onClick[0]();
const rows = values => Array.from(values, row => Array.from(row.records, record => record.path));

const showId = 'aaaaaaaabbbbccccddddeeeeeeeeeeee', showAlias = 'AAAAAAAA-BBBB-CCCC-DDDD-EEEEEEEEEEEE';
const seasonId = '11111111222233334444555555555555', seasonAlias = '11111111-2222-3333-4444-555555555555';
const id = '0123456789abcdef0123456789abcdef', alias = '01234567-89AB-CDEF-0123-456789ABCDEF';
function versions() {
  const a = episode(id, seasonId, 1), b = episode(alias, seasonAlias, 1, 'b');
  a.item.SeriesId = showId; b.item.SeriesId = showAlias;
  a.parents = { series: { Id: showAlias, Type: 'Series', Name: 'Stored series' },
    season: { Id: seasonAlias, SeriesId: showAlias, Type: 'Season', Name: 'Stored season' } };
  return [a, b];
}
function movie(id, name, source = 'main') {
  const value = episode(id, '', 0, source);
  value.item = { Id: id, Name: name, Type: 'Movie' };
  return value;
}
test('completed downloads concatenate movies then shows even when a show was saved first', () => {
  const [show, version] = versions(), other = episode('other', 's1', 1);
  other.item.SeriesName = 'Amber';
  const z = movie('z', 'Zulu'), second = movie('z', 'Another title', 'second'), b = movie('b', 'Beta');
  const records = [show, z, other, version, b, second], before = JSON.stringify(records);
  assert.deepEqual(rows(downloadRows(records, 'complete')), [[b.path], [z.path, second.path], [other.path], [show.path, version.path]]);
  assert.equal(JSON.stringify(records), before);
});
test('standalone files keep their positions between grouped works and ties stay stable within type', () => {
  const detached = episode('detached', '', 1), a = episode('a', 's1', 1), b = episode('b', 's2', 1);
  b.item.SeriesId = 'next';
  const m = movie('m', 'Saved Show'), n = movie('n', 'Saved Show');
  const records = [b, detached, n, a, m];
  assert.deepEqual(rows(downloadRows(records, 'complete')), [[n.path], [detached.path], [m.path], [b.path], [a.path]]);
});
test('SDK completing a movie before a listed show keeps both actions on the displayed targets', async () => {
  const [show] = versions(), film = movie('film', 'Zulu'), pending = { ...film, state: 'downloading' };
  const f = page([show, pending]); f.view.selectCategory('complete'); f.redraw();
  assert.equal(f.view.categoryCount('complete'), 1);
  f.update([show, film]); f.redraw();
  const titles = () => flat(f.roots).filter(n => n.type === 'Text' && ['Zulu', 'Stored series'].includes(n.args[0])).map(n => n.args[0]);
  assert.deepEqual(titles(), ['Zulu', 'Stored series']);
  assert.equal(f.view.categoryCount('complete'), 2);
  await click(buttons(f, 'play')[0]); assert.equal(f.calls.at(-1)[1], film);
  await click(buttons(f, 'seasons')[0]); assert.equal(f.routeEvents.at(-1)[2].seriesId, showId);
  f.update([show]); f.redraw(); assert.deepEqual(titles(), ['Stored series']);
});
test('UUID aliases group through three levels without replacing a file or its identity', () => {
  const records = versions(), before = JSON.stringify(records);
  for (const list of [downloadRows(records, 'complete'), downloadedSeasons(records, showAlias),
    downloadedEpisodes(records, showId, seasonAlias)]) {
    assert.deepEqual(rows(list), [records.map(r => r.path)]);
    assert.equal(list[0].records[0], records[0]); assert.equal(list[0].records[1], records[1]);
  }
  assert.equal(JSON.stringify(records), before);
});
test('aliases cannot turn an episode or its series into its own parent', () => {
  const [a, b] = versions(); a.item.SeriesId = alias; b.item.SeasonId = showId;
  assert.deepEqual(Array.from(downloadRows([a, b], 'complete'), r => r.key), ['record:' + a.path, 'record:' + b.path]);
  assert.equal(downloadedSeasons([a, b], showAlias).length, 0);
});
test('SDK parent actions accept validated parent UUID aliases and preserve real metadata', async () => {
  const [record] = versions(), extra = { detailData: { localDetailRoute: item => ({ item }) } };
  for (const [params, key] of [[{}, 'series'], [{ seriesId: showAlias }, 'season']]) {
    const f = page([record], params, extra); f.redraw();
    assert.equal(buttons(f, 'media_detail').length, 1);
    await click(buttons(f, 'media_detail')[0]);
    assert.equal(f.routeEvents[0][2].item.Id, record.parents[key].Id);
    assert.equal(f.routeEvents[0][2].item.Name, record.parents[key].Name);
  }
});
test('SDK mixed spelling routes survive version removal and preserve the selected file', async () => {
  const records = versions();
  const root = page(records); root.redraw();
  assert.equal(root.view.categoryCount('complete'), 1); await click(buttons(root, 'seasons')[0]);
  const route = root.routeEvents[0][2]; assert.equal(route.seriesId, showId);
  const series = page(records, { ...route, seriesId: showAlias }); series.redraw();
  assert.equal(series.view.browserTitle(), 'Stored series');
  assert.equal(buttons(series, 'episodes').length, 1); await click(buttons(series, 'episodes')[0]);
  const season = page(records, { ...series.routeEvents[0][2], seriesId: showId, seasonId: seasonAlias }); season.redraw();
  assert.equal(season.view.browserTitle(), 'Stored season');
  assert.equal(buttons(season, 'play').length, 2);
  await click(buttons(season, 'play')[1]); assert.equal(season.routeEvents.at(-1)[2].filePath, records[1].path);
  await click(buttons(season, 'remove_download')[0]);
  await season.events.find(e => e[0] === 'customDialog')[1].data.actions[1].action();
  season.redraw();
  assert.equal(buttons(season, 'play').length, 1);
  await click(buttons(season, 'play')[0]); assert.equal(season.calls.at(-1)[1], records[1]);
});
test('one downloaded show owns two seasons, two episodes and three independent source versions', () => {
  const records = [episode('e2', 's2', 1), episode('e1', 's1', 2, 'a'), episode('e1', 's1', 2, 'b')], before = JSON.stringify(records);
  assert.equal(downloadRows(records, 'complete').length, 1);
  assert.deepEqual(Array.from(downloadedSeasons(records, 'show'), row => row.seasonId), ['s1', 's2']);
  assert.deepEqual(rows(downloadedEpisodes(records, 'show', 's1')), [[records[1].path, records[2].path]]);
  assert.equal(downloadedEpisodes(records, 'show', 's1')[0].records[0], records[1]); assert.equal(JSON.stringify(records), before);
});
test('same title, season and episode indices across different shows never merge', () => {
  const a = episode('e1', 's1', 1), b = episode('e2', 'other-season', 1); b.item.SeriesId = 'another-show';
  const grouped = downloadRows([a, b], 'complete'); assert.equal(grouped.length, 2);
  assert.deepEqual(rows(downloadedEpisodes([a, b], 'show', 's1')), [[a.path]]); assert.equal(downloadedSeasons([a, b], 'another-show').length, 1);
});
test('specials precede numbered seasons; unknown indices stay after known seasons', () => {
  const unknown = episode('unknown', 'unknown-season', 1); delete unknown.item.ParentIndexNumber;
  assert.deepEqual(Array.from(downloadedSeasons([episode('e2', 's2', 1), unknown, episode('special', 'specials', 1), episode('e1', 's1', 1)], 'show'), row => row.seasonId), ['specials', 's1', 's2', 'unknown-season']);
});
test('episode order uses numeric index and retains all versions and ties stably', () => {
  const unknown = episode('unknown', 's1', 0); delete unknown.item.IndexNumber;
  const records = [episode('ten', 's1', 10), unknown, episode('two', 's1', 2), episode('tie', 's1', 2), episode('two', 's1', 2, 'b')];
  assert.deepEqual(Array.from(downloadedEpisodes(records, 'show', 's1'), row => row.records[0].id), ['two', 'tie', 'ten', 'unknown']);
});
test('unfinished and file-missing records remain per-source tasks outside completed hierarchy', () => {
  const done = episode('done', 's1', 1), active = episode('active', 's2', 2, 'a', { state: 'downloading' }), failed = episode('failed', 's2', 3, 'a', { state: 'failed' }), missing = episode('missing', 's2', 4, 'a', { state: 'missing' });
  const records = [done, active, failed, missing]; assert.deepEqual(rows(downloadRows(records, 'complete')), [[done.path]]); assert.deepEqual(rows(downloadRows(records, 'active')), [[active.path]]); assert.deepEqual(rows(downloadRows(records, 'failed')), [[failed.path], [missing.path]]); assert.equal(downloadedSeasons(records, 'show').length, 1);
});
test('legacy episodes without both valid parent identities keep independent direct rows', () => {
  const a = episode('e1', 's1', 1), b = episode('e2', 's1', 2), c = episode('e3', 's1', 3); delete a.item.SeriesId; b.item.SeasonId = '../bad'; c.item.SeriesId = 'e3';
  assert.deepEqual(Array.from(downloadRows([a, b, c], 'complete'), row => row.key), [`record:${a.path}`, `record:${b.path}`, `record:${c.path}`]);
});
test('SDK root counts a show once and opens its local season route with captured account identity', async () => {
  const f = page([episode('e1', 's1', 1), episode('e1', 's1', 1, 'b'), episode('e2', 's2', 2)]); f.redraw();
  assert.equal(f.view.categoryCount('complete'), 1); assert.equal(buttons(f, 'seasons').length, 1); assert.equal(buttons(f, 'play').length, 0);
  await click(buttons(f, 'seasons')[0]); assert.deepEqual(JSON.parse(JSON.stringify(f.routeEvents[0])), ['route', 'pages/Downloads', { seriesId: 'show', serverId: 'server', userId: 'a' }]);
});
test('SDK show page lists local seasons in order and carries the exact season identity', async () => {
  const f = page([episode('e2', 's2', 1), episode('e1', 's1', 1)], { seriesId: 'show' }); f.redraw();
  assert.equal(buttons(f, 'episodes').length, 2); assert.equal(buttons(f, 'play').length, 0); assert.equal(f.view.category, 'complete');
  await click(buttons(f, 'episodes')[0]); assert.equal(f.routeEvents[0][2].seasonId, 's1'); assert.equal(f.routeEvents[0][2].seriesId, 'show');
});
test('SDK season page exposes each version playback, subtitle retry and removal independently', async () => {
  const records = [episode('e1', 's1', 1, 'a', { subtitleState: 'failed' }), episode('e1', 's1', 1, 'b')], f = page(records, { seriesId: 'show', seasonId: 's1' }); f.redraw();
  assert.equal(buttons(f, 'play').length, 2); assert.equal(buttons(f, 'remove_download').length, 2); assert.equal(buttons(f, 'retry_subtitles').length, 1);
  await click(buttons(f, 'play')[1]); assert.equal(f.calls.at(-1)[1], records[1]); assert.equal(f.routeEvents.at(-1)[2].filePath, records[1].path);
  await click(buttons(f, 'retry_subtitles')[0]); assert.equal(f.calls.at(-1)[1], records[0]);
  await click(buttons(f, 'remove_download')[0]); const dialog = f.events.find(event => event[0] === 'customDialog')[1]; await dialog.data.actions[1].action();
  assert.equal(f.calls.at(-1)[1], records[0]); assert.equal(f.service.downloads[0], records[1]); f.redraw(); assert.equal(buttons(f, 'play').length, 1);
});
test('saved parent names and descriptions come from actual parent metadata, not synthetic episode details', () => {
  const value = episode('e1', 's1', 1); value.parents = { series: { Id: 'show', Name: 'Server Show Title', Type: 'Series', Overview: 'Saved show description' }, season: { Id: 's1', Name: 'Server Season Title', Type: 'Season', SeriesId: 'show', IndexNumber: 1, Overview: 'Saved season description' } };
  const show = page([value], { seriesId: 'show' }), season = page([value], { seriesId: 'show', seasonId: 's1' });
  assert.equal(show.view.browserTitle(), 'Server Show Title'); assert.equal(show.view.browserOverview(), 'Saved show description'); assert.equal(season.view.browserTitle(), 'Server Season Title'); assert.equal(season.view.browserOverview(), 'Saved season description');
});
test('leaf headings retain the actual season, episode number and multi-episode range formatter', () => {
  const one = episode('e1', 's1', 1), range = episode('e2', 's1', 2); range.item.IndexNumberEnd = 4;
  const f = page([one, range], { seriesId: 'show', seasonId: 's1' }); f.redraw();
  const labels = flat(f.roots).filter(node => node.type === 'Text').map(node => node.args[0]);
  assert.ok(labels.includes('episode_label:1:1:Episode 1')); assert.ok(labels.includes('episode_range_label:1:2:4:Episode 2'));
});
for (const route of [{ seriesId: 'show', userId: 'other' }, { seriesId: 'show', serverId: 'other' }, { seriesId: '../show' }, { seasonId: 's1' }]) test('invalid or foreign account route cannot reveal or operate downloaded records ' + JSON.stringify(route), () => {
  const f = page([episode('e1', 's1', 1)], route); f.redraw(); assert.equal(f.view.visibleRows().length, 0); assert.equal(buttons(f, 'play').length, 0); assert.equal(buttons(f, 'episodes').length, 0); assert.equal(f.view.currentPage(), false);
});
for (const stale of ['hidden', 'locked', 'account', 'replaced', 'removed', 'category']) test('captured show callback is inert after ' + stale, async () => {
  const value = episode('e1', 's1', 1), f = page([value]); f.redraw(); const control = buttons(f, 'seasons')[0];
  if (stale === 'hidden') f.view.onPageHide(); if (stale === 'locked') f.view.locked = true; if (stale === 'account') f.service.client = { ...f.service.client };
  if (stale === 'replaced') f.update([{ ...value }]); if (stale === 'removed') f.update([]); if (stale === 'category') f.view.selectCategory('active');
  await click(control); assert.deepEqual(f.routeEvents, []);
});
for (const scale of [1, 2]) test('hierarchy controls remain full width in short landscape at font ' + scale, () => {
  for (const route of [{}, { seriesId: 'show' }, { seriesId: 'show', seasonId: 's1' }]) {
    const f = page([episode('e1', 's1', 1)], route, { viewportWidth: 760, viewportHeight: 280, landscape: true }, scale); f.redraw();
    for (const label of ['seasons', 'episodes', 'play', 'remove_download']) for (const control of buttons(f, label)) assert.equal(control.attrs.width[0], '100%');
    assert.ok(flat(f.roots).some(node => node.type === 'List' && node.attrs.layoutWeight?.[0] === 1));
  }
});
(async () => { for (const [name, run] of tests) { await run(); console.log('PASS ' + name); } console.log(`${tests.length} downloaded series UI and rule regressions passed. SDK builders do not prove native layout, file decoding or real Jellyfin.`); })().catch(error => { console.error(error); process.exitCode = 1; });
