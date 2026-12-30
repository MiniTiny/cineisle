// DevEco-transformed Downloads and CachedImage. Test accounts, file paths and image bytes are fixtures.
const assert = require('node:assert/strict');
const { render, flat } = require('./brand-forms.test.cjs');
const h = require('./feature-regression.test.cjs');
const { AppService: app } = h.load('service/AppService.ets');
const tests = [], test = (name, run) => tests.push({ name, run });
const film = '501ded773be64091a6faeee6b3cb006c';
const alias = '501DED77-3BE6-4091-A6FA-EEE6B3CB006C';
const show = '44444444444444444444444444444444', season = '55555555555555555555555555555555';
const episodeId = '77777777777777777777777777777777';
const serial = { seriesId: show }, episodes = { seriesId: show, seasonId: season };
const media = (Id, Type, Name, Primary) => ({ Id, Name, Type, ImageTags: { Primary } });
function record(type, source = 'A', id = type === 'Movie' ? film : episodeId) {
  const item = media(id, type, type === 'Movie' ? 'Coral' : 'Arrival', 'saved-' + type);
  const rec = { id, item, mediaSourceId: source, sourceName: source, state: 'complete', subtitleState: 'ready',
    path: '/fixture/' + id + '-' + source + '.mp4', expectedSize: 200, progress: 1 };
  if (type === 'Episode') {
    Object.assign(item, { SeriesId: show, SeasonId: season, ParentIndexNumber: 1, IndexNumber: 2, SeriesName: 'Cove' });
    rec.parents = { series: media(show, 'Series', 'Cove', 'saved-Series'),
      season: { ...media(season, 'Season', 'Summer', 'saved-Season'), SeriesId: show } };
  }
  return rec;
}
function setup(records, route = {}, catalog = [], scale = 1, width = 320) {
  h.reset(); const client = h.activate(), routes = [], calls = [];
  app.snapshot = h.snapshot(catalog);
  app.downloads = records;
  const params = { serverId: client.session.serverId, userId: client.session.userId, ...route };
  const f = render('Downloads', { appService: app, client, visible: true, viewportWidth: width, viewportHeight: 390,
    landscape: width > 390, strings: { text: (key, ...args) => [key, ...args].join(' '), errorText: e => e.message },
    detailData: h.load('service/DetailData.ets'),
    posterCache: { cancelAll() {}, request(account, target, fetch, online, allowed) {
      calls.push({ account, target, online, allowed });
      return { result: Promise.resolve({ key: 'fixture', bytes: new ArrayBuffer(8) }), cancel() {} };
    } },
    intervals: { setInterval: () => 1, clearInterval: () => {} },
    router: { getParams: () => params, pushUrl: async r => routes.push(r), back: () => routes.push('back') }
  }, scale);
  app.posters = f.view.posterCache;
  const draw = () => { f.roots.length = 0; f.childViews.length = 0; f.view.initialRender(); };
  f.view.aboutToAppear(); f.view.onPageShow(); draw();
  const nodes = type => flat(f.roots).filter(n => n.type === type);
  const pictures = () => f.childViews.filter(v => typeof v.visibleArea === 'function');
  const headers = () => nodes('Row').filter(r => r.attrs.onClick && flat(r.children).some(n => n.attrs.onVisibleAreaChange));
  const buttons = name => nodes('Button').filter(n => n.attrs.accessibilityText?.[0] === 'app.string.' + name);
  return { ...f, calls, routes, draw, nodes, pictures, headers, buttons };
}
const click = node => node.attrs.onClick[0]();
for (const [type, route, id] of [['Movie', {}, film], ['Series', {}, show], ['Season', serial, season], ['Episode', episodes, episodeId]]) {
  const kind = type === 'Movie' ? 'Movie' : 'Episode';
  for (const [scale, width] of [[1, 320], [2, 740]]) {
    test(type + ' primary, title and action at ' + width + 'vp', async () => {
      const records = [record(kind), record(kind, 'B')];
      const f = setup(records, route, [], scale, width);
      assert.equal(f.pictures().length, 1);
      const [picture] = f.pictures();
      assert.equal(picture.imageId, id);
      assert.equal(picture.tag, 'saved-' + type);
      assert.equal(picture.backdrop, false);
      assert.equal(picture.pixelWidth, 480);
      assert.equal(f.headers().length, 1);
      const header = f.headers()[0], row = f.view.visibleRows()[0];
      assert.equal(header.attrs.accessibilityText[0], f.view.rowTitle(row));
      const label = flat(header.children).find(n => n.type === 'Text');
      assert.equal(label.attrs.layoutWeight[0], 1);
      const layout = flat(header.children).find(n => n.attrs.aspectRatio);
      assert.equal(layout.attrs.aspectRatio[0], type === 'Episode' ? 16 / 9 : 2 / 3);
      await click(header);
      assert.equal(f.routes.length, 1, f.view.message);
      if (type === 'Movie' || type === 'Episode') {
        assert.equal(f.routes[0].url, 'pages/Detail');
        assert.equal(f.routes[0].params.downloadPath, records[0].path);
        assert.equal(f.buttons('play').length, 2);
        assert.equal(f.buttons('remove_download').length, 2);
        await click(f.buttons('media_detail')[1]);
        assert.equal(f.routes[1].params.downloadPath, records[1].path);
      } else {
        assert.equal(f.routes[0].url, 'pages/Downloads');
        assert.equal(f.routes[0].params.seriesId, show);
        assert.equal(f.routes[0].params.seasonId, type === 'Season' ? season : undefined);
        assert.equal(f.routes[0].params.userId, app.client.session.userId);
      }
    });
  }
}
test('movie aliases coalesce, prefer catalog artwork, and update only for a new image', () => {
  const records = [record('Movie'), record('Movie', 'B', alias)];
  const f = setup(records, {}, [media(alias, 'Movie', 'Other', 'fresh'), media(film, 'Series', 'Other', 'wrong')]);
  assert.equal(f.pictures().length, 1);
  const key = () => f.view.rowKey(f.view.visibleRows()[0]);
  const before = key();
  assert.equal(f.pictures()[0].tag, 'fresh');
  assert.equal(f.pictures()[0].imageId, film);
  f.view.updateRecords();
  assert.equal(key(), before);
  app.snapshot = h.snapshot([media(alias, 'Movie', 'Other', 'next')]);
  f.view.updateRecords(); f.draw();
  assert.notEqual(key(), before);
  assert.equal(f.pictures()[0].tag, 'next');
  assert.equal(records[0].item.ImageTags.Primary, 'saved-Movie');
});
test('catalog reassignment uses current parent titles, covers, overview and detail routes', async () => {
  const entry = record('Episode');
  const series = { ...media('river', 'Series', 'River', 'new-series'), Overview: 'New show' };
  const part = { ...media('winter', 'Season', 'Winter', 'new-season'), SeriesId: 'river', IndexNumber: 4, Overview: 'New season' };
  const moved = { ...entry.item, SeriesId: 'river', SeasonId: 'winter', ParentIndexNumber: 4, ImageTags: { Primary: 'new-episode' } };
  const catalog = [series, part, moved];
  const root = setup([entry], {}, catalog);
  assert.equal(root.pictures()[0].imageId, 'river'); assert.equal(root.pictures()[0].tag, 'new-series');
  await click(root.buttons('media_detail')[0]); assert.equal(root.routes[0].params.item.Id, 'river');
  const middle = setup([entry], { seriesId: 'river' }, catalog);
  assert.equal(middle.view.browserTitle(), 'River'); assert.equal(middle.view.browserOverview(), 'New show');
  assert.equal(middle.pictures()[0].tag, 'new-season');
  await click(middle.buttons('media_detail')[0]); assert.equal(middle.routes[0].params.item.Id, 'winter');
  const leaf = setup([entry], { seriesId: 'river', seasonId: 'winter' }, catalog);
  assert.equal(leaf.view.browserTitle(), 'Winter'); assert.equal(leaf.view.browserOverview(), 'New season');
  assert.equal(leaf.pictures()[0].tag, 'new-episode');
  await click(leaf.buttons('media_detail')[0]); assert.equal(leaf.routes[0].params.downloadPath, entry.path);
  assert.equal(entry.item.SeriesId, show);
});
test('a conflicting season or episode parent cannot select the wrong catalog image', () => {
  const episode = record('Episode');
  const catalog = [{ ...episode.parents.season, SeriesId: 'other', ImageTags: { Primary: 'wrong' } },
    { ...episode.item, SeasonId: 'other', ImageTags: { Primary: 'also-wrong' } }];
  const f = setup([episode], serial, [catalog[0]]);
  assert.equal(f.pictures()[0].tag, 'saved-Season');
  const old = f.view.visibleRows()[0];
  app.snapshot = h.snapshot(catalog); f.view.catalogUpdated(); f.draw();
  assert.equal(f.view.viewing.artwork(old).tag, 'saved-Season');
  assert.equal(f.view.viewing.artwork({ records: [episode] }).tag, 'saved-Episode');
  assert.equal(f.pictures()[0].imageId, 'other');
  assert.equal(f.pictures()[0].tag, '');
  assert.equal(f.buttons('media_detail').length, 0);
});
test('older downloads without parent metadata still use the exact parent ID', () => {
  const item = record('Episode');
  delete item.parents;
  const f = setup([item], serial);
  assert.equal(f.pictures()[0].imageId, season);
  assert.equal(f.pictures()[0].tag, '');
  assert.equal(f.buttons('media_detail').length, 0);
  assert.equal(f.buttons('episodes').length, 1);
});
test('noncompleted tasks keep progress and actions without creating image requests', () => {
  const f = setup(['downloading','queued','failed','missing','interrupted'].map((state, i) =>
    ({ ...record('Movie', String(i)), state, progress: 0.3 })));
  assert.equal(f.pictures().length, 0);
  assert.equal(f.buttons('stop_download').length, 2);
  f.view.selectCategory('failed'); f.draw();
  assert.equal(f.pictures().length, 0);
  assert.equal(f.buttons('retry').length, 3);
  assert.equal(f.headers().length, 0);
});
test('manual offline passes an account-specific disk-only request when visible', async () => {
  const f = setup([record('Movie')]);
  app.experience.update(s => { s.offline = true; });
  const ui = f.pictures()[0];
  ui.aboutToAppear();
  assert.equal(f.calls.length, 0);
  ui.visibleArea(true);
  assert.equal(f.calls.length, 1);
  const [request] = f.calls;
  assert.equal(request.account, app.client.session.serverId + '\0' + app.client.session.userId);
  assert.equal(request.target.id, film);
  assert.equal(request.online(), false);
  assert.equal(request.allowed(), true);
  h.activate('another');
  assert.equal(request.allowed(), false);
  ui.aboutToDisappear();
});
for (const action of ['hide', 'lock', 'tab', 'owner', 'replace', 'busy', 'search', 'in-flight']) {
  test('captured poster ignores ' + action, async () => {
    const f = setup([record('Movie')]);
    const old = f.headers()[0];
    if (action === 'hide') { f.view.onPageHide(); f.view.onPageShow(); }
    if (action === 'lock') { f.view.locked = true; f.view.invalidateTaskActions(); f.view.locked = false; }
    if (action === 'tab') { f.view.selectCategory('failed'); f.view.selectCategory('complete'); }
    if (action === 'owner') h.activate('other');
    if (action === 'replace') { app.downloads = [record('Movie')]; f.view.updateRecords(); }
    if (action === 'busy') f.view.busy = true;
    if (action === 'search') f.view.searchOpening = true;
    if (action === 'in-flight') f.view.beginRecord(app.downloads[0]);
    await click(old);
    assert.equal(f.routes.length, 0);
    if (['hide', 'lock', 'tab', 'replace'].includes(action)) {
      f.draw(); await click(f.headers()[0]); assert.equal(f.routes.length, 1);
    }
  });
}
(async () => {
  for (const { name, run } of tests) {
    try { await run(); console.log('PASS', name); }
    catch (error) { console.error('FAIL', name, error); process.exitCode = 1; }
  }
  if (!process.exitCode) console.log(tests.length + ' download artwork regressions passed. SDK trees with fixture paths and image data.');
})().catch(error => { console.error(error); process.exitCode = 1; });
