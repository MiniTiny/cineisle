// Fixed Android counts unsuccessful video tasks per current server/user, not grouped works.
const assert = require('node:assert/strict'), fs = require('node:fs');
const h = require('./feature-regression.test.cjs');
const { AppService: A } = h.load('service/AppService.ets');
const { LibrarySnapshot } = h.load('model/Models.ts');
const { unfinishedDownloadCount } = h.load('utils/DownloadOverview.ts');
const tests = [], test = (name, run) => tests.push([name, run]);
const record = (state, source = state, extra = {}) => ({ id: 'movie', item: { Id: 'movie', Type: 'Movie', Name: 'Fixture' },
  mediaSourceId: source, path: '/fixture/' + source, state, progress: state === 'complete' ? 1 : .4, ...extra });
function page(records = []) {
  h.activate(); A.downloads = records;
  const p = h.page({ locked: false }); let loads = 0;
  p.load = () => { ++loads; }; p.onPageShow();
  return { p, loads: () => loads };
}
test('each unfinished video task counts once, including distinct versions of one Movie', () => {
  const records = ['queued', 'downloading', 'failed', 'interrupted'].map(s => record(s));
  const before = JSON.stringify(records);
  assert.equal(unfinishedDownloadCount(records), 4);
  assert.equal(unfinishedDownloadCount([record('failed', 'one'), record('failed', 'two')]), 2);
  assert.equal(JSON.stringify(records), before);
});
test('successful video tasks, lost files, subtitle retries and unknown states are excluded', () => {
  assert.equal(unfinishedDownloadCount([]), 0);
  const records = [record('complete'), record('complete', 'subtitle-failed', { subtitleState: 'failed' }),
    record('complete', 'subtitle-pending', { subtitleState: 'pending' }), record('missing'), record('unknown')];
  assert.equal(unfinishedDownloadCount(records), 0);
  assert.equal(unfinishedDownloadCount([...records, record('queued')]), 1);
});
test('show immediately reads restored records without waiting for a download notification', () => {
  const records = [record('queued'), record('failed')], { p } = page(records);
  assert.equal(p.homeDownloadCount, 2); assert.notEqual(p.downloads, records);
  A.downloads = [record('interrupted')]; A.notifyDownloads(); assert.equal(p.homeDownloadCount, 1);
});
test('completion, removal and retry notifications update the task count', () => {
  const { p } = page([record('failed'), record('downloading')]);
  A.downloads[0].state = 'queued'; A.notifyDownloads(); assert.equal(p.homeDownloadCount, 2);
  A.downloads[1].state = 'complete'; A.notifyDownloads(); assert.equal(p.homeDownloadCount, 1);
  A.downloads = []; A.notifyDownloads(); assert.equal(p.homeDownloadCount, 0);
});
test('public removal persists the task and updates Home through the actual service observer', async () => {
  const { p } = page(); const fileId = '00000000000000000000000000000001';
  const value = record('failed', 'remove', { fileId, path: A.local.directory + '/download-' + fileId + '.mp4' });
  A.downloads = [value]; A.local.saveDownloads(A.downloads);
  assert.equal(A.local.downloads().length, 1); assert.equal(A.local.downloads()[0].mediaSourceId, 'remove');
  A.notifyDownloads(); assert.equal(p.homeDownloadCount, 1);
  await A.removeDownload(value); assert.equal(p.homeDownloadCount, 0); assert.equal(A.local.downloads().length, 0);
});
test('hidden and old-show download listeners cannot publish into a restored visible page', () => {
  const { p } = page([record('queued')]), old = p.downloadChanged;
  p.onPageHide(); A.downloads = [record('failed'), record('interrupted')]; old();
  assert.equal(p.homeDownloadCount, 1); assert.equal(A.downloadListener, undefined);
  p.onPageShow(); assert.equal(p.homeDownloadCount, 2);
  A.downloads = []; old(); assert.equal(p.homeDownloadCount, 2);
  A.notifyDownloads(); assert.equal(p.homeDownloadCount, 0);
});
test('same-server user switching rebinds ownership and rejects the previous callback', () => {
  const { p } = page([record('failed')]), old = p.downloadChanged;
  const previous = A.client; h.activate('b');
  assert.equal(A.client.session.serverId, previous.session.serverId);
  assert.notEqual(A.client.session.userId, previous.session.userId);
  assert.equal(p.homeDownloadCount, 0);
  A.downloads = [record('queued'), record('interrupted')]; old(); assert.equal(p.homeDownloadCount, 0);
  A.notifyDownloads(); assert.equal(p.homeDownloadCount, 2);
});
test('hidden account callbacks cannot load or publish; next show restores the current user', () => {
  const f = page([record('failed')]); f.p.onPageHide(); const loads = f.loads();
  h.activate('b'); A.downloads = [record('queued'), record('failed')]; f.p.accountChanged();
  assert.equal(f.loads(), loads); assert.equal(f.p.homeDownloadCount, 1);
  f.p.onPageShow(); assert.equal(f.p.homeDownloadCount, 2);
});
test('initialization after show refreshes records and signed-out pages ignore orphan records', async () => {
  const { Index } = h.load('pages/Index.ets'), p = new Index(); p.load = () => {};
  p.onPageShow(); assert.equal(p.homeDownloadCount, 0);
  h.activate(); A.downloads = [record('interrupted')]; p.resetAccountState(); assert.equal(p.homeDownloadCount, 1);
  A.client = undefined; A.downloads = [record('queued')]; p.resetAccountState();
  assert.equal(p.homeDownloadCount, 0); assert.equal(p.downloads.length, 0);
});
test('changing tabs preserves the current account task count and offline loading does not erase it', async () => {
  const { p } = page([record('failed'), record('interrupted')]);
  p.switchTab(4); p.switchTab(1); assert.equal(p.homeDownloadCount, 2);
  A.experience.update(s => { s.offline = true; });
  const { Index } = h.load('pages/Index.ets'); await Index.prototype.load.call(p);
  assert.equal(p.homeDownloadCount, 2); assert.equal(p.message, '');
});
test('an old page hiding cannot unsubscribe a newer page download observer', () => {
  const { p: first } = page([record('failed')]), { Index } = h.load('pages/Index.ets');
  const second = new Index(); second.load = () => {}; second.ready = true; second.onPageShow();
  first.onPageHide(); A.downloads = [record('queued'), record('failed')]; A.notifyDownloads();
  assert.equal(second.homeDownloadCount, 2); assert.equal(A.downloadListener, second.downloadChanged);
});
test('PIN hides content while same-account read-only notifications remain current', () => {
  const { p } = page([record('failed')]); p.locked = true;
  A.downloads = [record('queued'), record('failed')]; A.notifyDownloads(); assert.equal(p.homeDownloadCount, 2);
});
test('all existing locale templates format a task count without new translation keys', () => {
  const dirs = fs.readdirSync('entry/src/main/resources').filter(d => fs.existsSync(`entry/src/main/resources/${d}/element/string.json`));
  assert.equal(dirs.length, 26);
  for (const dir of dirs) {
    const rows = JSON.parse(fs.readFileSync(`entry/src/main/resources/${dir}/element/string.json`)).string;
    const values = Object.fromEntries(rows.map(r => [r.name, r.value]));
    assert.equal(values.download_tab_count, '%s (%d)', dir);
    assert.ok(values.downloads); assert.equal(values.download_tab_count.replace('%s', values.downloads).replace('%d', '4'), values.downloads + ' (4)');
  }
});
test('actual SDK Home renders zero as the original resource and live counts as localized accessible text', () => {
  const { render, flat } = require('./brand-forms.test.cjs');
  const client = { session: { serverId: 'server', userId: 'a' } };
  const service = { client, snapshot: new LibrarySnapshot(), catalogState: () => undefined, downloads: [], subscribeDownloads: cb => { service.listener = cb; }, unsubscribeDownloads: cb => { if (service.listener === cb) service.listener = undefined; }, subscribeAccount: () => {}, unsubscribeAccount: () => {} };
  const text = (key, ...args) => key === 'downloads' ? 'Hämtningar' : `${args[0]} (${args[1]})`;
  const f = render('Index', { ready: true, signedIn: true, locked: false, tab: 1, sessionClient: client, appService: service, strings: { text, errorText: e => e.message } });
  f.view.load = () => {}; f.view.onPageShow();
  const redraw = () => { f.roots.length = 0; f.view.initialRender(); };
  const download = () => flat(f.roots).find(n => n.type === 'Button' && flat(n.children).some(c => c.type === 'Image' && c.args[0] === 'app.media.detail_download'));
  redraw(); assert.equal(download().attrs.accessibilityText[0], 'app.string.downloads');
  service.downloads = ['queued', 'downloading', 'failed', 'interrupted'].map(s => record(s)); service.listener(); redraw();
  assert.equal(download().attrs.accessibilityText[0], 'Hämtningar (4)');
  assert.ok(flat(download().children).some(n => n.type === 'Text' && n.args[0] === 'Hämtningar (4)'));
  const activate = download().attrs.onClick[0]; activate(); assert.equal(f.events.at(-1)[1], 'pages/Downloads');
  const routes = () => f.events.filter(e => e[0] === 'route').length;
  let before = routes(); f.view.locked = true; activate(); assert.equal(routes(), before); f.view.locked = false;
  f.AppLock.permit = () => false; activate(); assert.equal(routes(), before); f.AppLock.permit = () => true;
  f.view.onPageHide(); activate(); assert.equal(routes(), before); f.view.onPageShow();
  service.client = { session: { serverId: 'server', userId: 'b' } }; f.view.resetAccountState(); activate(); assert.equal(routes(), before);
  service.downloads = []; service.listener(); redraw(); assert.equal(download().attrs.accessibilityText[0], 'app.string.downloads');
  f.view.locked = true; redraw(); assert.equal(download(), undefined);
});
(async () => { for (const [name, run] of tests) { h.reset(); A.downloadListener = undefined; await run(); console.log('PASS ' + name); }
  console.log(`${tests.length} home download count regressions passed. SDK fixtures do not prove native layout or real downloads.`);
})().catch(e => { console.error(e); process.exitCode = 1; });
