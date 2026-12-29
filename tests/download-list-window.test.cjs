// Actual SDK page builders with an explicit viewport. Native geometry and caching are separate.
const assert = require('node:assert/strict');
const { render, flat, button } = require('./brand-forms.test.cjs');
const { session } = require('./feature-regression.test.cjs');
const tests = [];
function test(name, run) { tests.push({ name, run }); }
const title = i => 'Transfer ' + String(i).padStart(3, '0');
function task(i, state = 'downloading', version = 'a') {
  const id = 'film-' + i;
  return { id, mediaSourceId: version, path: '/fixture/' + id + '-' + version, state, progress: .25,
    expectedSize: 100, subtitleState: 'ready', item: { Id: id, Type: 'Movie', Name: title(i) } };
}
function page(records, first = 0, route = {}, scale = 1) {
  let current, changed, reloads = 0;
  const client = { session: session('a') }, played = [], routes = [];
  const service = { client, downloads: records, subscribeDownloads: fn => { changed = fn; },
    unsubscribeDownloads: () => { changed = undefined; }, pollDownloads() {},
    downloadPlayback: record => { played.push(record); return { filePath: record.path, offline: true }; } };
  const listener = { onDataReloaded() { reloads++; } };
  const lazy = {
    create(_id, _owner, source, generate, key) {
      current?.source.unregisterDataChangeListener(listener);
      source.registerDataChangeListener(listener);
      current = { source, keys: [] };
      for (let i = first; i < Math.min(first + 6, source.totalCount()); i++) {
        const row = source.getData(i);
        current.keys.push(key(row, i));
        generate(row, i);
      }
      assert.equal(new Set(current.keys).size, current.keys.length);
    },
    pop() {}
  };
  const ui = render('Downloads', { appService: service, client, lazyForEach: lazy,
    viewportWidth: scale === 1 ? 360 : 684, viewportHeight: scale === 1 ? 800 : 320, landscape: scale > 1,
    router: { getParams: () => ({ serverId: 'server', userId: 'a', ...route }), back() {}, pushUrl: async r => routes.push(r) }
  }, scale);
  const p = ui.view;
  p.aboutToAppear();
  p.onPageShow();
  function draw(start = first) {
    first = start;
    ui.roots.length = 0;
    p.initialRender();
    return flat(ui.roots).filter(n => n.type === 'Text').map(n => n.args[0]).filter(t => String(t).startsWith('Transfer '));
  }
  draw();
  function update(values = service.downloads) {
    const before = reloads;
    service.downloads = values;
    changed();
    assert.equal(reloads, before + 1);
  }
  return { p, ui, service, routes, played, draw, update, keys: () => current.keys,
    count: () => current.source.totalCount(), actions: label => flat(ui.roots).filter(n => n.type === 'Button' &&
      n.attrs.accessibilityText?.[0] === 'app.string.' + label).map(n => n.attrs.onClick[0]) };
}
for (const scale of [1, 2]) test('bounded first, middle and last windows at ' + scale + 'x', () => {
  const records = Array.from({ length: 240 }, (_, i) => task(i));
  const f = page(records, 0, {}, scale);
  for (const start of [0, 131, 237, 0]) {
    const expected = records.slice(start, start + 6).map(r => r.item.Name);
    const visible = f.draw(start);
    assert.equal(visible.length, expected.length, 'built task titles outside the requested window');
    assert.deepEqual(visible, expected);
    assert.equal(f.count(), 240);
    const rows = flat(f.ui.roots).filter(n => n.type === 'ListItem' && flat(n.children).some(c =>
      c.type === 'Text' && expected.includes(c.args[0])));
    assert.equal(rows.length, expected.length);
    assert.deepEqual(rows.map(row => flat(row.children).filter(n => n.type === 'Text' && expected.includes(n.args[0]))
      .map(n => n.args[0])), expected.map(value => [value]));
    assert.equal(f.actions('stop_download').length, expected.length);
    assert.equal(f.p.categoryCount('active'), 240);
  }
});
test('task progress keeps action keys, restored objects renew them and reject old actions', () => {
  const records = Array.from({ length: 100 }, (_, i) => task(i));
  const f = page(records, 70), keys = f.keys(), old = f.actions('stop_download')[0];
  records[70].progress = .75;
  f.update(); f.draw();
  assert.deepEqual(f.keys(), keys);
  assert.equal(flat(f.ui.roots).find(n => n.type === 'Progress').args[0].value, 75);
  records[70] = { ...records[70] };
  f.update(); f.draw();
  assert.notEqual(f.keys()[0], keys[0]);
  assert.deepEqual(f.keys().slice(1), keys.slice(1));
  old();
  assert.ok(!f.ui.events.some(e => e[0] === 'customDialog'));
  f.actions('stop_download')[0]();
  assert.ok(f.ui.events.some(e => e[0] === 'customDialog'));
});
test('only changing categories returns the list to its heading', () => {
  const f = page(Array.from({ length: 90 }, (_, i) => task(i)).concat(task(100, 'failed')), 48);
  const list = flat(f.ui.roots).find(n => n.type === 'List');
  assert.equal(list.args[0].scroller, f.p.scroller);
  const scrolls = () => f.ui.events.filter(e => e[0] === 'scroll').map(e => [e[1].xOffset, e[1].yOffset]);
  f.service.downloads[48].progress = .6;
  f.update(); f.p.selectCategory('active');
  assert.deepEqual(scrolls(), []);
  f.p.selectCategory('failed'); f.update();
  assert.deepEqual(scrolls(), [[0, 0]]);
  assert.deepEqual(f.draw(0), [title(100)]);
  f.p.selectCategory('active');
  assert.deepEqual(scrolls(), [[0, 0], [0, 0]]);
});
test('active, failed and completed transitions and empty states', () => {
  const r = task(1), f = page([r]);
  r.state = 'failed'; f.update();
  assert.deepEqual(f.draw(), []); assert.equal(f.count(), 0);
  assert.ok(flat(f.ui.roots).some(n => n.args[0] === 'app.string.no_downloads'));
  f.p.selectCategory('failed');
  assert.deepEqual(f.draw(), [title(1)]); assert.ok(button(f.ui, 'retry'));
  r.state = 'complete'; f.update(); assert.deepEqual(f.draw(), []);
  f.p.selectCategory('complete');
  assert.deepEqual(f.draw(), [title(1)]); assert.ok(button(f.ui, 'play'));
  f.update([]); assert.deepEqual(f.draw(), []); assert.equal(f.count(), 0);
});
test('sorted multi-version rows keep both file actions in a later window', async () => {
  const records = Array.from({ length: 64 }, (_, i) => task(63 - i, 'complete'));
  const other = task(44, 'complete', 'b');
  const f = page([...records, other], 44);
  assert.equal(f.count(), 64);
  assert.deepEqual(f.draw(), [44,45,46,47,48,49].map(title));
  const play = f.actions('play'); assert.equal(play.length, 7);
  await play[1](); await play[0]();
  assert.equal(f.played[0], other);
  assert.equal(f.played[1], records[19]);
});
test('series, seasons and episodes use the same window and preserve local routes', async () => {
  const records = Array.from({ length: 40 }, (_, i) => {
    const r = task(i, 'complete');
    Object.assign(r.item, { Type: 'Episode', SeriesId: 'show', SeriesName: 'Fixture show',
      SeasonId: 's' + Math.floor(i / 10), ParentIndexNumber: Math.floor(i / 10), IndexNumber: i + 1 });
    return r;
  });
  const root = page(records);
  assert.equal(root.count(), 1); await root.actions('seasons')[0]();
  const seasons = page(records, 0, root.routes[0].params);
  assert.equal(seasons.count(), 4); await seasons.actions('episodes')[2]();
  assert.equal(seasons.routes[0].params.seasonId, 's2');
  const episodes = page(records, 7, seasons.routes[0].params);
  assert.equal(episodes.count(), 10);
  await episodes.actions('play')[1]();
  assert.equal(episodes.played[0], records[28]);
});
test('lock and changed account protect recycled callbacks and clear the old source', async () => {
  const f = page([task(1, 'complete')]);
  const play = f.actions('play')[0];
  f.p.locked = true; f.p.lockChanged(); await play();
  f.p.onPageHide(); f.p.locked = false;
  f.service.client = { session: session('b') };
  f.p.onPageShow(); await play();
  assert.equal(f.count(), 0); assert.deepEqual(f.played, []); assert.deepEqual(f.draw(), []);
});
(async () => {
  for (const { name, run } of tests) {
    await run();
    console.log('PASS ' + name);
  }
  console.log(tests.length + ' download list window checks passed');
})().catch(e => { console.error(e); process.exitCode = 1; });
