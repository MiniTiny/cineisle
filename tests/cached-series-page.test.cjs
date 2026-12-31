// Actual SDK Detail and MediaCard callbacks over an isolated account store and real temporary files.
const fs = require('node:fs'), path = require('node:path');
const f = require('./catalog-contract-fixture.cjs').make('cached-series-page');
const { h, A, assert, settle, response, page } = f;
const sdk = require('./brand-forms.test.cjs');
const data = h.load('service/DetailData.ets');
const { LocalStore } = h.load('service/LocalStore.ets');
const { NetworkOptions, NetworkPolicy } = h.load('utils/NetworkOptions.ts');
const tests = [], test = (name, action) => tests.push({ name, action });
const show = { Id: 'series', Name: 'Show', Type: 'Series' };
const season = { Id: 'one', Name: 'Season 1', Type: 'Season', SeriesId: show.Id, IndexNumber: 1 };
function setup() {
  NetworkPolicy.publish(new NetworkOptions()); NetworkPolicy.networkAvailable = undefined;
  const c = f.client();
  const episodes = [1, 2, 3, 4].map(n => ({ Id: 'episode-' + n, Name: 'Episode ' + n, Type: 'Episode',
    SeriesId: show.Id, SeasonId: season.Id, ParentIndexNumber: 1, IndexNumber: n,
    UserData: { Played: n === 1, PlaybackPositionTicks: n === 2 ? 90 : 0 } }));
  A.snapshot = h.snapshot([show, season, ...episodes]); A.local.saveSnapshot(A.snapshot);
  const records = episodes.map((item, i) => {
    const fileId = (i + 1).toString().padStart(32, '0');
    const file = path.join(A.local.directory, 'download-' + fileId + '.mp4');
    fs.writeFileSync(file, 'isolated ' + item.Id);
    return { id: item.Id, item: structuredClone(item), fileId, path: file, state: 'complete', progress: 1,
      mediaSourceId: 'source-' + i, subtitleState: 'ready' };
  });
  A.downloads = records; A.local.saveDownloads(records); A.experience.update(s => { s.offline = true; });
  return { c, episodes, records };
}
function redraw(ui) { ui.roots.length = 0; ui.view.initialRender(); }
async function open(item = show, scale = 1, downloadPath = '') {
  const params = { item: { Id: item.Id, Type: item.Type, Name: item.Name } };
  if (downloadPath) params.downloadPath = downloadPath;
  const routes = [];
  const ui = sdk.render('Detail', { item: params.item, busy: false, loaded: false, realMediaCard: true, appService: A, detailData: data,
    viewportWidth: scale === 1 ? 360 : 760, viewportHeight: scale === 1 ? 740 : 280,
    router: { getParams: () => params, pushUrl: async route => routes.push(route), back: () => routes.push('back') } }, scale);
  await ui.view.aboutToAppear(); redraw(ui);
  return { ui, routes, p: ui.view };
}
const card = ui => ui.childViews.findLast(v => v.item?.Type === 'Episode' && typeof v.onSelect === 'function');
const play = ui => sdk.button(ui, 'play_next_episode').attrs.onClick[0];
for (const scale of [1, 2]) test('cold account at ' + scale + 'x opens the card and plays its matching file', async check => {
  const { records } = setup();
  h.activate('other'); h.activate('a');
  const { ui, p, routes } = await open(show, scale);
  assert.equal(p.loaded, true); assert.equal(p.nextUp.Id, 'episode-3');
  const current = card(ui), oldPlay = play(ui); assert.ok(current);
  current.onSelect(current.item); await settle();
  p.onPageHide();
  const params = routes[0].params, child = await open(params.item, scale, params.downloadPath);
  await sdk.button(child.ui, 'play').attrs.onClick[0](); await settle();
  child.p.aboutToDisappear();
  p.onPageShow(); await settle(); redraw(ui);
  await oldPlay(); await settle();
  const routesBeforeFreshPlay = routes.length;
  await play(ui)(); await settle();
  p.aboutToDisappear();
  check(() => {
    assert.equal(routesBeforeFreshPlay, 1);
    assert.equal(current.item.Id, 'episode-3'); assert.equal(current.wide, true);
    assert.equal(routes[0].url, 'pages/Detail'); assert.equal(params.item.Id, 'episode-3'); assert.equal(params.downloadPath, records[2].path);
    assert.equal(child.routes[0].params.filePath, records[2].path); assert.equal(routes[1].url, 'pages/Player');
    assert.equal(routes[1].params.filePath, records[2].path); assert.equal(routes[1].params.item.Id, 'episode-3');
    assert.equal(routes[1].params.offline, true); assert.equal(f.requests().length, 0);
  });
});
test('cold unacknowledged position changes card and primary playback without rewriting the catalog', async check => {
  const { c, episodes, records } = setup();
  A.experience.update(s => { s.positions.push({ id: episodes[2].Id, item: episodes[2], revision: 7, ticks: 100 }); });
  h.activate('other'); h.activate('a');
  const { ui, p, routes } = await open(); play(ui)(); await settle();
  const disk = new LocalStore(h.context, c.session);
  check(() => { assert.equal(p.nextUp.Id, 'episode-4'); assert.equal(routes[0].params.filePath, records[3].path);
    assert.equal(disk.snapshot().items.find(i => i.Id === 'episode-3').UserData.PlaybackPositionTicks, 0);
    assert.equal(disk.experience().positions[0].ticks, 100); assert.equal(f.requests().length, 0); });
});
test('same-id refresh detaches the old SDK card and wires its replacement', async check => {
  const { records } = setup(); const { ui, p, routes } = await open();
  const first = card(ui), revision = p.childrenRevision; assert.ok(first);
  A.snapshot = structuredClone(A.snapshot); await p.refresh(); redraw(ui);
  const last = card(ui); assert.notEqual(first, last);
  first.onSelect(first.item); await settle(); const oldCount = routes.length;
  last.onSelect(last.item); await settle();
  check(() => { assert.ok(p.childrenRevision > revision); assert.equal(oldCount, 0); assert.equal(routes.length, 1);
    assert.equal(routes[0].params.downloadPath, records[2].path); assert.equal(f.requests().length, 0); });
});
for (const reason of ['account', 'hidden', 'PIN', 'removed']) test('captured SDK card and play action reject ' + reason, async check => {
  setup(); const { ui, p, routes } = await open();
  const next = card(ui), tap = play(ui); assert.ok(next);
  if (reason === 'account') h.activate('other');
  if (reason === 'hidden') p.onPageHide();
  if (reason === 'PIN') p.locked = true;
  if (reason === 'removed') { A.downloads = []; A.snapshot = h.snapshot([]); }
  next.onSelect(next.item); await settle(); tap(); await settle();
  check(() => { assert.deepEqual(routes, []); assert.equal(f.requests().length, 0); });
});
test('late 403 while refreshing a prior cached page clears the next card and disables old actions', async check => {
  setup(); const { ui, p, routes } = await open();
  const first = card(ui), tap = play(ui), gate = h.deferred();
  A.experience.update(s => { s.offline = false; });
  f.provider(url => url.pathname.endsWith('/NextUp') ? gate.promise :
    url.pathname.endsWith('/Seasons') ? response(page([season])) : response(show));
  const job = p.refresh(); await settle(); assert.ok(f.requests().at(-1).url.pathname.endsWith('/NextUp'));
  gate.resolve(response({}, 403)); await job; const count = f.requests().length;
  first.onSelect(first.item); await settle(); tap(); await settle();
  check(() => { assert.equal(p.authorizationFailed, true); assert.equal(p.nextUp, undefined); assert.equal(p.loaded, false);
    assert.equal(routes.length, 0); assert.equal(f.requests().length, count); });
});
test('a missing file stays on the detail screen without starting a different download or stream', async check => {
  const { records } = setup(); const { ui, p, routes } = await open();
  fs.unlinkSync(records[2].path); play(ui)(); await settle();
  check(() => { assert.equal(p.nextUp.Id, 'episode-3'); assert.ok(p.message); assert.equal(p.busy, false);
    assert.deepEqual(routes, []); assert.equal(f.requests().length, 0); });
});
test('cached play rechecks a changed series permission before using a previously offered episode', async check => {
  setup(); const { ui, p, routes } = await open(); const tap = play(ui);
  A.snapshot = h.snapshot(A.snapshot.items.map(i => i.Type === 'Series' ? { ...i, PlayAccess: 'None' } : i));
  tap(); await settle();
  check(() => { assert.deepEqual(routes, []); assert.ok(p.message); assert.equal(f.requests().length, 0); });
});
if (require.main === module) f.run(tests).catch(error => { console.error(error); process.exitCode = 1; });
module.exports = tests;
