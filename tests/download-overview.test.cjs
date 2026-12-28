// Actual SDK page callbacks and localized resource contracts; runtime geometry remains separate.
const assert = require('node:assert/strict'), fs = require('node:fs');
const { render, flat } = require('./brand-forms.test.cjs');
const tests = [], test = (name, run) => tests.push([name, run]);
const item = { Id: 'film', Name: 'Fixture film', Type: 'Movie' };
const record = (state, sourceId = state) => ({ id: item.Id, mediaSourceId: sourceId, path: '/fixture/' + sourceId, item, state, progress: .4 });
const captions = { active: 'download_active', complete: 'download_completed', failed: 'download_failed' };
function page(records = [], extra = {}, scale = 1) {
  let subscription; const timers = [], cleared = [];
  const client = { session: { serverId: 'server', userId: 'a' } };
  const service = { client, downloads: records, subscribeDownloads: cb => { subscription = cb; }, unsubscribeDownloads: cb => { if (subscription === cb) subscription = undefined; }, pollDownloads: () => {} };
  const f = render('Downloads', { records, client, appService: service, visible: true,
    strings: { text: (key, ...args) => [key, ...args].join(':'), errorText: e => e.message },
    intervals: { setInterval: fn => { timers.push(fn); return timers.length; }, clearInterval: id => cleared.push(id) }, ...extra }, scale);
  f.view.aboutToAppear(); f.view.onPageShow();
  const redraw = () => { f.roots.length = 0; f.view.initialRender(); };
  return { ...f, service, timers, cleared, redraw, update: values => { service.downloads = values; subscription?.(); }, callback: () => subscription };
}
const categoryButton = (f, category) => flat(f.roots).find(x => x.type === 'Button' && x.attrs.accessibilityText?.[0] === 'download_tab_count:' + captions[category] + ':' + f.view.categoryCount(category));
for (const [states, expected] of [[[], 'complete'], [['complete'], 'complete'], [['failed'], 'failed'], [['interrupted', 'complete'], 'failed'], [['missing', 'complete'], 'failed'], [['queued', 'failed'], 'active'], [['downloading', 'complete'], 'active'], [['complete', 'failed', 'queued'], 'active']]) test('initial category ' + states.join(',') + ' -> ' + expected, () => {
  const f = page(states.map(s => record(s))); assert.equal(f.view.category, expected);
});
test('category counts group completed Movie sources and retain active and failed task counts', () => {
  const f = page(['queued', 'downloading', 'complete', 'complete', 'failed', 'interrupted', 'missing'].map((s, i) => record(s, String(i))));
  assert.equal(f.view.categoryCount('active'), 2); assert.equal(f.view.categoryCount('complete'), 1); assert.equal(f.view.categoryCount('failed'), 3);
  for (const category of ['active', 'complete', 'failed']) { f.view.selectCategory(category); assert.equal(f.view.visibleRows().length, f.view.categoryCount(category)); }
});
for (const scale of [1, 2]) test('actual SDK category captions include current counts at ' + scale + 'x', () => {
  const f = page([record('queued'), record('complete'), record('failed')], {}, scale); f.redraw();
  for (const category of ['active', 'complete', 'failed']) { const b = categoryButton(f, category); assert.ok(b); assert.equal(b.attrs.width[0], '100%'); b.attrs.onClick[0](); assert.equal(f.view.category, category); }
});
test('tab counters never read or sort titles and publish a single snapshot per update', () => {
  let titles = 0, states = 0;
  const values = Array.from({ length: 4000 }, (_, i) => {
    const id = String(i % 2000);
    return { id, path: '/fixture/' + i, mediaSourceId: String(i), progress: 1,
      get state() { states++; return 'complete'; },
      item: { Id: id, Type: 'Movie', get Name() { titles++; return 'Title ' + id; } } };
  });
  const f = page([record('queued')]); f.update(values);
  const scanned = states;
  for (let i = 0; i < 10; i++) {
    assert.deepEqual(['active', 'complete', 'failed'].map(c => f.view.categoryCount(c)), [0, 2000, 0]);
  }
  assert.equal(titles, 0);
  assert.equal(states, scanned); assert.equal(scanned, values.length);
  f.redraw(); assert.ok(categoryButton(f, 'complete')); assert.equal(titles, 0);
});
test('counts follow active sources, UUID groups and ungrouped episodes through in-place updates', () => {
  const a = 'AAAABBBB-CCCC-DDDD-EEEE-FFFFFFFFFFFF', b = 'aaaabbbbccccddddeeeeffffffffffff';
  const film = (id, version) => ({ ...record('complete', version), id, item: { ...item, Id: id } });
  const episode = (id, series) => ({ ...record('complete', id), id,
    item: { Id: id, Type: 'Episode', SeriesId: series, SeasonId: 'season', Name: id } });
  const values = [film(a, 'one'), film(b, 'two'), episode('e1', a), episode('e2', b),
    episode('orphan', undefined), episode('season', 'show'), record('future'), record('missing')];
  values[3].item.SeasonId = 'season-two';
  const f = page(values);
  function verify(expected) {
    const keys = ['active', 'complete', 'failed'];
    assert.deepEqual(keys.map(c => f.view.categoryCount(c)), expected);
    for (const category of keys) {
      f.view.selectCategory(category);
      assert.equal(f.view.visibleRows().length, f.view.categoryCount(category));
    }
  }
  verify([0, 4, 1]);
  values[0].state = 'queued'; values[2].state = 'failed'; f.update(values); verify([1, 4, 2]);
  values[1].state = 'downloading'; values[3].state = 'interrupted'; f.update(values); verify([2, 2, 3]);
  f.update([]); verify([0, 0, 0]);
});
test('manual empty category survives poll updates and a page hide/show', () => {
  const f = page([record('queued')]); f.redraw(); categoryButton(f, 'complete').attrs.onClick[0](); f.update([record('failed')]); assert.equal(f.view.category, 'complete');
  f.view.onPageHide(); f.view.onPageShow(); assert.equal(f.view.category, 'complete'); assert.equal(f.view.categoryCount('failed'), 1);
});
test('initial choice does not jump when tasks finish or new work arrives', () => {
  const f = page([record('queued')]); f.update([record('complete')]); assert.equal(f.view.category, 'active');
  const empty = page(); empty.update([record('queued')]); assert.equal(empty.view.category, 'complete');
});
test('new page computes a fresh category instead of saving a global preference', () => {
  const a = page([record('complete')]); a.view.selectCategory('active'); const b = page([record('failed')]); assert.equal(b.view.category, 'failed'); assert.equal(a.view.category, 'active');
});
for (const change of ['hidden', 'PIN', 'permit', 'account', 'same-server-user']) test('captured category control cannot change selection after ' + change, () => {
  const f = page([record('queued')]); f.redraw(); const choose = categoryButton(f, 'complete').attrs.onClick[0];
  if (change === 'hidden') f.view.onPageHide();
  if (change === 'PIN') f.view.locked = true;
  if (change === 'permit') f.AppLock.permit = () => false;
  if (change === 'account') f.service.client = { session: { serverId: 'other', userId: 'a' } };
  if (change === 'same-server-user') f.service.client = { session: { serverId: 'server', userId: 'b' } };
  choose(); assert.equal(f.view.category, 'active');
});
test('a visible PIN-covered page keeps receiving current account counts for unlock', () => {
  const f = page([record('complete')]); f.view.locked = true; f.AppLock.permit = () => false;
  f.update([record('complete'), record('complete', 'second-source')]);
  assert.equal(f.view.categoryCount('complete'), 1); assert.equal(f.view.category, 'complete');
  f.view.locked = false; f.redraw(); assert.ok(categoryButton(f, 'complete'));
});
test('late captured download notification after hide cannot update rows', () => {
  const f = page([record('queued')]), notify = f.callback(); f.view.onPageHide(); f.service.downloads = [record('failed')]; notify(); assert.equal(f.view.categoryCount('active'), 1); assert.equal(f.view.categoryCount('failed'), 0);
});
test('late notification from the old account cannot publish new account rows', () => {
  const f = page([record('queued')]), notify = f.callback(); f.service.client = { session: { serverId: 'server', userId: 'b' } }; f.service.downloads = [record('failed')]; notify(); assert.equal(f.view.categoryCount('active'), 1); f.view.onPageShow(); assert.equal(f.view.records.length, 0); assert.ok(f.events.some(e => e[0] === 'back'));
});
test('category formatting contains no new words and preserves localized status labels in all26 packs', () => {
  const root = 'entry/src/main/resources'; const dirs = fs.readdirSync(root).filter(n => fs.existsSync(root + '/' + n + '/element/string.json')); assert.equal(dirs.length, 26);
  for (const dir of dirs) { const entries = JSON.parse(fs.readFileSync(root + '/' + dir + '/element/string.json')).string; const rows = Object.fromEntries(entries.map(x => [x.name, x.value])); assert.equal(rows.download_tab_count, '%s (%d)', dir); assert.ok(rows.download_active && rows.download_completed && rows.download_failed, dir); }
});
(async () => { for (const [name, run] of tests) { await run(); console.log('PASS ' + name); } console.log(`${tests.length} download overview regressions passed. Native layout and actual persistent downloads remain separate acceptance.`); })().catch(error => { console.error(error); process.exitCode = 1; });
