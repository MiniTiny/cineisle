// Independent Android API34 SQLite reference; SDK cases cover routes, not native pixels or files.
const assert = require('node:assert/strict');
const fixture = require('./fixtures/downloaded-movie-name-order-android.json');
const { downloadRows } = require('./feature-regression.test.cjs').load('utils/DownloadOverview.ts');
const tests = [], test = (name, run) => tests.push([name, run]);
const record = (id, name, source = id, extra = {}) => ({ id, item: { Id: id, Name: name, Type: 'Movie' },
  mediaSourceId: source, sourceName: source, path: '/fixture/' + source, state: 'complete', progress: 1, ...extra });
const rowIds = records => Array.from(downloadRows(records, 'complete'), row => row.records[0].id);
test('completed Movies match actual Android SQLite ordering across all25 reference names', () => {
  const records = fixture.names.map((name, i) => record('m' + i, name));
  assert.deepEqual(rowIds(records), fixture.orderedIds.map(id => 'm' + id));
});
test('ordering preserves every input name, record identity and per-version order', () => {
  const records = fixture.names.map((name, i) => record('m' + i, name));
  const extra = record('m0', 'Different later title', 'version-two'); records.push(extra);
  const before = JSON.stringify(records), rows = downloadRows(records, 'complete');
  assert.equal(JSON.stringify(records), before);
  for (const row of rows) for (const value of row.records) assert.ok(records.includes(value));
  const first = rows.find(row => row.records[0].id === 'm0');
  assert.equal(first.records[0], records[0]); assert.equal(first.records[1], extra); assert.equal(first.records[0].item.Name, 'Zebra');
});
test('same-name Movie identities stay separate and ties retain first-record position', () => {
  const b = record('b', 'Same'), a = record('a', 'Same'), c = record('c', 'Same');
  const later = record('a', 'AAA later title', 'a-two');
  const rows = downloadRows([b, a, later, c], 'complete');
  assert.deepEqual(Array.from(rows, row => row.records[0].id), ['b', 'a', 'c']);
  assert.deepEqual(Array.from(rows[1].records, r => r.mediaSourceId), ['a', 'a-two']);
});
test('download ordering uses Name and preserves SQL case, normalization and numeric semantics', () => {
  const names = ['movie 2', 'movie 10', 'alpha', 'Beta', 'Å', 'A\u030a'];
  const records = names.map((name, i) => record(String(i), name));
  assert.deepEqual(rowIds(records), ['5', '3', '2', '1', '0', '4']);
  const z = record('z', 'Zebra'), a = record('a', 'Alfa');
  z.item.SortName = 'Alfa'; a.item.SortName = 'Zebra'; assert.deepEqual(rowIds([z, a]), ['a', 'z']);
});
test('non-Movie slots and malformed grouping identities retain their current positions', () => {
  const z = record('z', 'Zebra'), a = record('a', 'Alfa');
  const episode = record('ep', 'Episode', 'ep', { item: { Id: 'ep', Name: 'Episode', Type: 'Episode' } });
  const unknown = record('', 'Unknown');
  const rows = downloadRows([z, episode, a, unknown], 'complete');
  assert.equal(rows[0].records[0], a); assert.equal(rows[1].records[0], episode); assert.equal(rows[2].records[0], z); assert.equal(rows[3].records[0], unknown);
});
test('active and failed categories retain task order and never coalesce versions', () => {
  const records = ['queued', 'failed', 'downloading', 'interrupted', 'missing'].map((state, i) => record('one', String(9 - i), String(i), { state }));
  assert.deepEqual(Array.from(downloadRows(records, 'active'), row => row.records[0].mediaSourceId), ['0', '2']);
  assert.deepEqual(Array.from(downloadRows(records, 'failed'), row => row.records[0].mediaSourceId), ['1', '3', '4']);
});
test('empty and one-group lists retain their identities and no locale option is introduced', () => {
  assert.deepEqual(rowIds([]), []); const a = record('a', 'One'), b = record('a', 'Later title', 'second');
  const rows = downloadRows([a, b], 'complete'); assert.equal(rows.length, 1); assert.equal(rows[0].records[0], a); assert.equal(rows[0].records[1], b);
});
test('actual SDK sorted cards keep playback, detail and removal bound to the displayed record', async () => {
  const { render, flat } = require('./brand-forms.test.cjs');
  const z = record('z', 'Zebra'), a = record('a', 'Alfa'), calls = [], client = { session: require('./feature-regression.test.cjs').session('a') };
  const service = { client, downloads: [z, a], subscribeDownloads: cb => { service.listener = cb; }, unsubscribeDownloads: cb => { if (service.listener === cb) service.listener = undefined; }, pollDownloads: () => {},
    downloadPlayback: value => { calls.push(['play', value]); return { filePath: value.path, mediaSourceId: value.mediaSourceId, offline: true }; },
    removeDownload: async value => { calls.push(['remove', value]); service.downloads = service.downloads.filter(r => r !== value); service.listener?.(); } };
  const f = render('Downloads', { client, visible: true, records: service.downloads, appService: service,
    intervals: { setInterval: () => 1, clearInterval: () => {} },
    detailData: { downloadDetailRoute: value => { calls.push(['details', value]); return { item: value.item, downloadPath: value.path }; } } });
  f.view.aboutToAppear(); f.view.onPageShow(); const redraw = () => { f.roots.length = 0; f.view.initialRender(); }; redraw();
  const buttons = label => flat(f.roots).filter(n => n.type === 'Button' && n.attrs.accessibilityText?.[0] === 'app.string.' + label);
  assert.deepEqual(flat(f.roots).filter(n => n.type === 'Text' && ['Alfa', 'Zebra'].includes(n.args[0])).map(n => n.args[0]), ['Alfa', 'Zebra']);
  await buttons('play')[0].attrs.onClick[0](); assert.equal(calls.at(-1)[1], a);
  await buttons('media_detail')[0].attrs.onClick[0](); assert.equal(calls.at(-1)[1], a);
  buttons('remove_download')[0].attrs.onClick[0](); const dialog = f.events.find(e => e[0] === 'customDialog')[1]; await dialog.data.actions[1].action();
  assert.equal(calls.at(-1)[1], a); assert.equal(service.downloads[0], z); assert.equal(f.view.categoryCount('complete'), 1); redraw();
  assert.equal(flat(f.roots).filter(n => n.type === 'Text' && n.args[0] === 'Zebra').length, 1); assert.equal(flat(f.roots).filter(n => n.type === 'Text' && n.args[0] === 'Alfa').length, 0);
});
(async () => { for (const [name, run] of tests) { await run(); console.log('PASS ' + name); }
  console.log(`${tests.length} downloaded Movie ordering regressions passed. Android SQLite query reference and SDK construction do not prove Harmony native layout or real downloads.`);
})().catch(error => { console.error(error); process.exitCode = 1; });
