// Native SDK builders exercise grouped cards; real files/device acceptance stays separate.
const assert = require('node:assert/strict');
const { render, flat } = require('./brand-forms.test.cjs');
const { downloadRows } = require('./feature-regression.test.cjs').load('utils/DownloadOverview.ts');
const tests = [], test = (name, run) => tests.push([name, run]);
function record(source, extra = {}) {
  return { id: 'film', item: { Id: 'film', Name: 'One movie', Type: 'Movie' }, path: '/fixture/' + source,
    mediaSourceId: source, sourceName: source, state: 'complete', progress: 1, expectedSize: 100, subtitleState: 'ready', ...extra };
}
function page(records, extra = {}, scale = 1) {
  if (extra.router) { extra = { ...extra, router: { getParams: () => ({}), ...extra.router } }; }
  const events = []; let subscription;
  const client = { session: require('./feature-regression.test.cjs').session('a') };
  const service = { client, downloads: records, subscribeDownloads: cb => { subscription = cb; }, unsubscribeDownloads: () => { subscription = undefined; }, pollDownloads: () => {},
    downloadPlayback: r => { events.push(['play', r]); return { filePath: r.path, mediaSourceId: r.mediaSourceId, offline: true }; },
    removeDownload: async r => { events.push(['remove', r]); service.downloads = service.downloads.filter(x => x !== r); subscription?.(); },
    retrySubtitles: async r => { events.push(['subtitles', r]); r.subtitleState = 'ready'; subscription?.(); },
    retryDownload: async r => { events.push(['retry', r]); r.state = 'queued'; subscription?.(); } };
  const f = render('Downloads', { records, client, appService: service, visible: true,
    detailData: { downloadDetailRoute: r => { events.push(['details', r]); return { item: r.item, downloadPath: r.path }; } },
    strings: { text: (key, ...args) => [key, ...args].join(':'), errorText: e => e.message },
    intervals: { setInterval: () => 1, clearInterval: () => {} }, ...extra }, scale);
  f.view.aboutToAppear(); f.view.onPageShow();
  const redraw = () => { f.roots.length = 0; f.view.initialRender(); };
  return { ...f, service, calls: events, redraw, update: values => { service.downloads = values; subscription?.(); } };
}
const buttons = (f, label) => flat(f.roots).filter(n => n.type === 'Button' && n.attrs.accessibilityText?.[0] === 'app.string.' + label);
const click = button => button.attrs.onClick[0]();
const ids = rows => Array.from(rows, row => Array.from(row.records, r => r.mediaSourceId));
test('grouping sorts Movie titles and preserves first title, version order and record identity', () => {
  const a = record('one'), b = record('other', { id: 'other', item: { Id: 'other', Name: 'Earlier alphabetically', Type: 'Movie' } }), c = record('two', { item: { ...a.item, Name: 'Older version title' } });
  const input = [a, b, c], before = JSON.stringify(input), rows = downloadRows(input, 'complete');
  assert.deepEqual(ids(rows), [['other'], ['one', 'two']]); assert.equal(rows[0].records[0], b); assert.equal(rows[1].records[0], a); assert.equal(rows[1].records[1], c); assert.equal(rows[1].records[0].item.Name, 'One movie'); assert.equal(JSON.stringify(input), before);
});
test('SDK completed UUID aliases share one movie title but keep both independent versions', async () => {
  const values = ['AAAABBBB-CCCC-DDDD-EEEE-FFFFFFFFFFFF', 'aaaabbbbccccddddeeeeffffffffffff'].map((id, i) =>
    record('v' + i, { id, item: { Id: id, Type: 'Movie', Name: 'First movie' } }));
  assert.deepEqual(ids(downloadRows(values, 'complete')), [['v0', 'v1']]);
  const f = page(values); f.redraw();
  assert.equal(f.view.categoryCount('complete'), 1);
  assert.equal(buttons(f, 'play').length, 2);
  await click(buttons(f, 'play')[1]);
  assert.equal(f.calls.at(-1)[1], values[1]);
});
test('opaque movie IDs and failed download tasks stay distinct', () => {
  const values = ['film', 'FILM'].map((id, i) => record('v' + i, { id, item: { Id: id, Type: 'Movie', Name: 'Title' } }));
  assert.equal(downloadRows(values, 'complete').length, 2);
  assert.equal(downloadRows([record('a', {state:'failed'}), record('b', {state:'failed'})], 'failed').length, 2);
});
test('same title with different Movie ids never coalesces', () => {
  const a = record('one'), b = record('two', { id: 'other', item: { ...a.item, Id: 'other' } });
  assert.deepEqual(ids(downloadRows([a, b], 'complete')), [['one'], ['two']]);
});
test('Episode versions and unknown or mismatched Movie identities remain independent', () => {
  const input = [record('one', { item: { Id: 'film', Name: 'Episode', Type: 'Episode' } }), record('two', { item: { Id: 'film', Name: 'Episode', Type: 'Episode' } }), record('three', { id: '' }), record('four', { item: { Id: 'other', Name: 'Invalid identity', Type: 'Movie' } })];
  assert.deepEqual(ids(downloadRows(input, 'complete')), [['one'], ['two'], ['three'], ['four']]);
});
test('noncontiguous completed Movie versions do not swallow pending or failed sources', () => {
  const input = [record('one'), record('queued', { state: 'queued' }), record('failed', { state: 'failed' }), record('two'), record('active', { state: 'downloading' }), record('missing', { state: 'missing' }), record('interrupted', { state: 'interrupted' }), record('unknown', { state: 'future' })];
  assert.deepEqual(ids(downloadRows(input, 'complete')), [['one', 'two']]); assert.deepEqual(ids(downloadRows(input, 'active')), [['queued'], ['active']]); assert.deepEqual(ids(downloadRows(input, 'failed')), [['failed'], ['missing'], ['interrupted']]);
});
test('Map keys cannot alias prototype names or path and Movie prefixes', () => {
  const input = ['__proto__', 'constructor', 'record:/same'].flatMap(id => [record(id + '-1', { id, item: { Id: id, Name: id, Type: 'Movie' } }), record(id + '-2', { id, item: { Id: id, Name: id, Type: 'Movie' } })]);
  const rows = downloadRows(input, 'complete'); assert.equal(rows.length, 3); assert.ok(rows.every(r => r.records.length === 2)); assert.equal(new Set(rows.map(r => r.key)).size, 3);
});
test('two completed versions count as one movie in actual SDK page', () => {
  const f = page([record('one'), record('two')]);
  assert.equal(f.view.categoryCount('complete'), 1);
  f.redraw(); assert.equal(flat(f.roots).filter(n => n.type === 'Text' && n.args[0] === 'One movie').length, 1);
  assert.equal(buttons(f, 'play').length, 2); assert.equal(buttons(f, 'media_detail').length, 2);
});
test('each version detail and direct playback keeps its own source path', async () => {
  const records = [record('one'), record('two')], f = page(records); f.redraw();
  for (const [index, button] of buttons(f, 'media_detail').entries()) { await click(button); assert.equal(f.calls.filter(e => e[0] === 'details').at(-1)[1], records[index]); }
  for (const [index, button] of buttons(f, 'play').entries()) { await click(button); assert.equal(f.calls.filter(e => e[0] === 'play').at(-1)[1], records[index]); }
  const routes = f.events.filter(e => e[0] === 'route');
  assert.deepEqual(routes.map(e => e[2].downloadPath || e[2].filePath), records.concat(records).map(r => r.path));
});
for (const scale of [1, 2]) test('grouped controls remain full width with long version labels at ' + scale + 'x', () => {
  const f = page([record('A very long Swedish version name and resolution'), record('Another version')], { viewportWidth: 760, viewportHeight: 280, landscape: true }, scale); f.redraw();
  for (const label of ['play', 'media_detail', 'remove_download']) for (const control of buttons(f, label)) assert.equal(control.attrs.width[0], '100%');
  const items = flat(f.roots).filter(n => n.type === 'ListItem'); assert.equal(items.length, 2); // filters + one Movie
});
test('live completion, disappearance and record replacement refresh grouped keys and counts', () => {
  const first = record('one'), second = record('two', { state: 'downloading' }), f = page([first, second]); f.view.selectCategory('complete');
  const old = f.view.rowKey(f.view.visibleRows()[0]); second.state = 'complete'; f.update([first, second]);
  assert.equal(f.view.categoryCount('complete'), 1); assert.equal(f.view.categoryCount('active'), 0); assert.equal(f.view.visibleRows()[0].records.length, 2); assert.notEqual(f.view.rowKey(f.view.visibleRows()[0]), old);
  f.update([second]); const prior = f.view.rowKey(f.view.visibleRows()[0]); const replacement = { ...second }; f.update([replacement]); assert.notEqual(f.view.rowKey(f.view.visibleRows()[0]), prior); assert.equal(f.view.visibleRows()[0].records[0], replacement);
  f.update([]); assert.equal(f.view.category, 'complete'); assert.equal(f.view.categoryCount('complete'), 0); f.redraw(); assert.ok(flat(f.roots).some(n => n.type === 'Text' && n.args[0] === 'app.string.no_downloads'));
});
test('remove confirmation deletes only its version and leaves sibling actionable', async () => {
  const records = [record('one'), record('two')], f = page(records); f.redraw(); await click(buttons(f, 'remove_download')[0]);
  const dialog = f.events.find(e => e[0] === 'customDialog')[1]; assert.deepEqual(f.calls, []); await dialog.data.actions[1].action();
  assert.equal(f.calls[0][1], records[0]); assert.equal(f.service.downloads[0], records[1]); assert.equal(f.view.categoryCount('complete'), 1); f.redraw(); await click(buttons(f, 'play')[0]); assert.equal(f.calls.at(-1)[1], records[1]);
});
test('subtitle retry applies only to the selected version', async () => {
  const records = [record('one', { subtitleState: 'failed' }), record('two')], f = page(records); f.redraw(); await click(buttons(f, 'retry_subtitles')[0]);
  assert.equal(f.calls[0][1], records[0]); assert.equal(records[0].subtitleState, 'ready'); assert.equal(f.service.downloads.length, 2);
});
for (const change of ['hidden', 'hide-show', 'PIN', 'permit', 'busy', 'account', 'removed', 'replaced', 'state']) test('pending remove confirmation rejects ' + change, async () => {
  const records = [record('one'), record('two')], f = page(records); f.redraw(); await click(buttons(f, 'remove_download')[0]); const dialog = f.events.find(e => e[0] === 'customDialog')[1];
  if (change === 'hidden') f.view.onPageHide(); if (change === 'hide-show') { f.view.onPageHide(); f.view.onPageShow(); } if (change === 'PIN') f.view.locked = true; if (change === 'permit') f.AppLock.permit = () => false; if (change === 'busy') f.view.busy = true;
  if (change === 'account') f.service.client = {}; if (change === 'removed') f.service.downloads = [records[1]]; if (change === 'replaced') f.service.downloads = [{ ...records[0] }, records[1]]; if (change === 'state') records[0].state = 'queued';
  await dialog.data.actions[1].action(); assert.deepEqual(f.calls, []);
});
function deferred() { let resolve, reject; const promise = new Promise((a, b) => { resolve = a; reject = b; }); return { promise, resolve, reject }; }
for (const action of ['play', 'details', 'subtitles', 'retry', 'remove']) for (const change of ['hide-show', 'PIN', 'account']) test('late ' + action + ' failure cannot publish after ' + change, async () => {
  const request = deferred(), records = [record('one', { state: action === 'retry' ? 'failed' : 'complete' })];
  const f = page(records, { router: { pushUrl: () => request.promise, back: () => {}, getParams: () => ({}) } });
  f.service.retrySubtitles = f.service.retryDownload = f.service.removeDownload = () => request.promise;
  let pending;
  if (action === 'remove') { f.view.remove(records[0], false); pending = f.events.find(e => e[0] === 'customDialog')[1].data.actions[1].action(); }
  else pending = f.view[action === 'subtitles' ? 'retrySubtitles' : action](records[0]);
  const navigation = action === 'play' || action === 'details';
  assert.equal(f.view.busy, navigation);
  assert.equal(f.view.changing.length, navigation ? 0 : 1);
  if (change === 'hide-show') { f.view.onPageHide(); f.view.onPageShow(); } if (change === 'PIN') f.view.locked = true; if (change === 'account') f.service.client = {};
  request.reject(Error('late operation failure')); await pending; assert.equal(f.view.message, ''); assert.equal(f.view.busy, false); assert.equal(f.view.changing.length, 0);
});
test('pending playback excludes sibling actions and releases its page busy state', async () => {
  const request = deferred(), records = [record('one'), record('two')], f = page(records, { router: { pushUrl: () => request.promise } });
  const pending = f.view.play(records[0]); await f.view.play(records[1]); assert.equal(f.calls.length, 1); assert.equal(f.calls[0][1], records[0]);
  request.resolve(); await pending; await f.view.play(records[1]); assert.equal(f.calls.length, 2); assert.equal(f.calls[1][1], records[1]);
});
for (const change of ['hidden', 'PIN', 'permit', 'busy', 'account', 'same-server-user', 'removed', 'replaced', 'queued']) {
  for (const label of ['play', 'media_detail', 'retry_subtitles', 'remove_download']) test('captured ' + label + ' rejects ' + change, async () => {
    const records = [record('one', { subtitleState: 'failed' }), record('two')], f = page(records); f.redraw(); const control = buttons(f, label)[0]; assert.ok(control);
    if (change === 'hidden') f.view.onPageHide();
    if (change === 'PIN') f.view.locked = true;
    if (change === 'permit') f.AppLock.permit = () => false;
    if (change === 'busy') f.view.busy = true;
    if (change === 'account') f.service.client = { session: { serverId: 'other', userId: 'a' } };
    if (change === 'same-server-user') f.service.client = { session: { serverId: 'server', userId: 'b' } };
    if (change === 'removed') f.service.downloads = [records[1]];
    if (change === 'replaced') f.service.downloads = [{ ...records[0] }, records[1]];
    if (change === 'queued') records[0].state = 'queued';
    await click(control); assert.deepEqual(f.calls, []); assert.equal(f.events.filter(e => e[0] === 'customDialog').length, 0);
  });
}
(async () => { for (const [name, run] of tests) { await run(); console.log('PASS ' + name); } console.log(`${tests.length} downloaded movie grouping regressions passed. Native UI and real downloads remain separate acceptance.`); })().catch(error => { console.error(error); process.exitCode = 1; });
