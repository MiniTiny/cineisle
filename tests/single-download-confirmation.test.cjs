// Actual SDK callbacks, AppService and file-backed LocalStore. Network and transfer APIs are fixtures.
const fixture = require('./download-contract-fixture.cjs');
const { assert, fs, path, h, A, backend, item, strings, settle } = fixture;
const { render, flat, button } = require('./brand-forms.test.cjs');
const { AppLock } = h.load('service/AppLock.ets');
const tests = [];
function test(name, action) { tests.push({ name, action }); }
const values = dir => JSON.parse(fs.readFileSync(path.join(dir, 'element/string.json'), 'utf8')).string;
const root = path.resolve(__dirname, '../entry/src/main/resources');
const base = values(path.join(root, 'base'));
const key = res => base[res?.id - 1]?.name;
const wifi = { mobile: false, roaming: false };
const mobile = { mobile: true, roaming: false };
const roaming = { mobile: true, roaming: true };
function policy(network) {
  A.experience.update(s => { s.downloadMobile = network.mobile; s.downloadRoaming = network.roaming; });
}
function page(agent, mode, lookup) {
  const sources = (mode === 'single' ? ['A'] : ['A', 'B']).map(Id => ({
    Id, Name: 'Version ' + Id, Container: 'mp4', Size: 100, MediaStreams: []
  }));
  const multi = mode === 'chooser';
  const media = item(multi ? 'episode' : 'movie', { MediaSources: sources, ...(multi ? {
    Type: 'Episode', SeriesId: 'series', SeasonId: 'season', ParentIndexNumber: 1, IndexNumber: 2
  } : {}) });
  const transfers = backend(agent, {
    detail: id => id === 'series' ? { Id: id, Name: 'Series', Type: 'Series' } :
      id === 'season' ? { Id: id, Name: 'Season', Type: 'Season', SeriesId: 'series', IndexNumber: 1 } : media,
    playbackInfo: async id => { if (lookup) await lookup(id); return { MediaSources: sources }; }
  });
  A.experience.update(s => { s.rememberDownloadSource = mode !== 'chooser'; s.sourcePreference = mode === 'remembered' ? 'Version B' : ''; });
  const ui = render('Detail', { appService: A, appLock: AppLock, strings, loaded: true, visible: true, locked: false,
    busy: false, pageClient: A.client, item: media, downloadSources: sources, sourceId: mode === 'manual' ? 'B' : '' });
  const view = ui.view;
  view.updateDownload();
  function open() {
    ui.roots.length = 0;
    view.initialRender();
    const count = ui.events.filter(e => e[0] === 'customDialog').length;
    button(ui, 'download').attrs.onClick[0]();
    const dialogs = ui.events.filter(e => e[0] === 'customDialog');
    assert.equal(dialogs.length, count + 1);
    const data = dialogs.at(-1)[1].data;
    if (multi) {
      const dialog = ui.events.findLast(e => e[0] === 'downloadVersionDialog')[1];
      return { message: key(data.notice), confirm: () => dialog.onSelect('B'), cancel: dialog.onCancel, data };
    }
    return { message: key(data.message), title: key(data.title), confirm: data.actions[1].action, cancel: data.actions[0].action, data };
  }
  return { ui, view, transfers, agent, mode, open };
}
function admitted(p, network) {
  const records = p.transfers.local.downloads();
  assert.equal(records.length, 1);
  assert.equal(records[0].mediaSourceId, p.mode === 'single' ? 'A' : 'B');
  assert.deepEqual(records[0].network, network);
  assert.equal(p.transfers.made.length, 1);
  const o = p.transfers.made[0].options;
  if (p.agent) {
    assert.equal(o.network, network.mobile ? 37 : 41);
    assert.equal(o.metered, network.mobile);
    assert.equal(o.roaming, network.roaming);
  } else {
    assert.equal(o.enableMetered, network.mobile);
    assert.equal(o.enableRoaming, network.roaming);
  }
}
for (const agent of [true, false]) {
  const type = agent ? 'persistent' : 'legacy';
  for (const mode of ['single', 'chooser']) {
    const prefix = type + ' ' + mode + ' ';
    for (const [network, notice] of [[wifi, 'download_confirm'], [mobile, 'download_mobile_confirm'], [roaming, 'download_roaming_confirm']]) {
      test(prefix + notice + ' matches disk and platform options', async check => {
        const p = page(agent, mode);
        policy(network);
        const d = p.open();
        if (mode === 'chooser') { d.data.choose(1); await settle(); }
        else await d.confirm();
        await settle();
        check(() => {
          assert.equal(d.message, notice);
          if (mode === 'single') assert.equal(d.title, network.mobile ? 'download' : 'download_wifi');
          admitted(p, network);
          assert.equal(p.view.sourceId, '');
        });
      });
    }
    for (const [label, mutate] of [
      ['cancellation', (p, d) => d.cancel()],
      ['changed metering', () => policy(mobile)],
      ['changed roaming', () => policy(roaming)],
      ['tighter policy', () => policy(wifi)],
      ['changed target', p => { p.view.item = { ...p.view.item, Id: 'another' }; }],
      ['revoked permission', p => { p.view.item.CanDownload = false; }],
      ['authorization failure', p => { p.view.authorizationFailed = true; }],
      ['session switch', () => h.activate('other')],
      ['credential renewal', () => { A.client.session.token = 'renewed'; }],
      ['replacement session', () => { A.client.session = { ...A.client.session }; }],
      ['device change', () => { A.client.session.deviceId = 'replacement'; }],
      ['changed address', () => { A.client.session.server = 'https://other.invalid'; }],
      ['system dismissal', (p, d) => d.data.release()],
      ['background without PIN', () => { AppLock.background(); AppLock.foreground(); }],
      ['leaving the page', p => p.view.onPageHide()],
      ['PIN lock', p => { p.view.locked = true; }],
      ['lock then unlock', p => { p.view.locked = true; p.view.actionLockChanged(); p.view.locked = false; }],
      ['superseded prompt', p => p.open()]
    ]) test(prefix + 'rejects stale confirmation after ' + label, async check => {
      const p = page(agent, mode);
      policy(label === 'tighter policy' ? roaming : label === 'changed roaming' ? mobile : wifi);
      const d = p.open();
      mutate(p, d);
      await d.confirm();
      policy(wifi);
      p.view.locked = false;
      await d.confirm();
      await settle();
      check(() => {
        assert.equal(p.transfers.made.length, 0);
        assert.deepEqual(p.transfers.local.downloads(), []);
        assert.equal(p.transfers.saves.length, 0);
        assert.equal(p.view.downloadChoiceId, '');
      });
    });
    test(prefix + 'background while native close is pending drops the selection', async check => {
      const p = page(agent, mode);
      const d = p.open();
      d.data.choose(1);
      AppLock.background(); AppLock.foreground();
      await settle();
      check(() => {
        assert.deepEqual(p.transfers.made, []);
        assert.deepEqual(p.transfers.local.downloads(), []);
        assert.equal(p.view.downloadChoiceId, '');
        assert.equal(p.ui.events.filter(e => e[0] === 'closeCustomDialog').length, 1);
      });
    });
    for (const [before, after] of [[wifi, roaming], [roaming, wifi]]) {
      test(prefix + 'retains confirmed network while PlaybackInfo waits, mobile=' + before.mobile, async check => {
        const gate = h.deferred();
        let requests = 0;
        const p = page(agent, mode, async () => { requests++; await gate.promise; });
        policy(before);
        const d = p.open(), first = d.confirm();
        await settle();
        const waiting = [requests, p.transfers.made.length, p.view.busy];
        policy(after);
        const again = d.confirm();
        gate.resolve();
        await Promise.all([first, again]);
        await settle();
        check(() => {
          assert.deepEqual(waiting, [1, 0, true]);
          assert.equal(requests, 1);
          admitted(p, before);
          assert.equal(p.view.busy, false);
        });
      });
    }
    test(prefix + 'disabled mobile normalizes an unused roaming flag', async check => {
      const p = page(agent, mode);
      policy(wifi);
      const d = p.open();
      policy({ mobile: false, roaming: true });
      await d.confirm();
      check(() => admitted(p, wifi));
    });
  }
  for (const mode of ['remembered', 'manual']) test(type + ' ' + mode + ' targets exact version without a second prompt', async check => {
    const p = page(agent, mode);
    policy(mobile);
    const d = p.open();
    await d.confirm();
    check(() => {
      assert.equal(d.message, 'download_mobile_confirm');
      admitted(p, mobile);
      assert.equal(p.view.sourceId, mode === 'manual' ? 'B' : '');
    });
  });
  for (const mode of ['remembered', 'chooser']) {
    test(type + ' ' + mode + ' adds B beside A with no detail sources', async check => {
      const p = page(agent, mode);
      const media = { ...p.view.item, MediaSources: [] };
      await A.download(media, 'A');
      await settle();
      const first = p.transfers.local.downloads()[0];
      const sources = p.view.downloadSources.slice().reverse();
      A.experience.update(s => { s.sourcePreference = mode === 'remembered' ? 'Version B' : ''; });
      policy(wifi);
      const ui = render('Detail', { appService: A, appLock: AppLock, strings, loaded: true, visible: true,
        locked: false, busy: false, pageClient: A.client, item: media, downloadSources: sources });
      ui.view.updateDownload();
      ui.roots.length = 0;
      ui.view.initialRender();
      const entry = button(ui, 'download');
      const before = ui.view.downloadRecord();
      check(() => {
        assert.equal(first.mediaSourceId, 'A');
        assert.equal(before, undefined);
        assert.ok(entry);
      });
      entry.attrs.onClick[0]();
      if (mode === 'chooser') {
        const picker = ui.events.find(e => e[0] === 'downloadVersionDialog')[1];
        await picker.onSelect('B');
      } else {
        const dialog = ui.events.find(e => e[0] === 'customDialog')[1].data;
        await dialog.actions[1].action();
      }
      await settle();
      const saved = p.transfers.local.downloads();
      check(() => {
        assert.deepEqual(saved.map(v => v.mediaSourceId).sort(), ['A', 'B']);
        assert.deepEqual(saved.find(v => v.mediaSourceId === 'A'), first);
        assert.deepEqual(saved.find(v => v.mediaSourceId === 'B').network, wifi);
        assert.deepEqual(p.transfers.removed, []);
        assert.equal(p.transfers.made.length, 2);
        assert.ok(p.transfers.made[1].options.url.endsWith('/B'));
        assert.equal(ui.view.downloadRecord().mediaSourceId, 'B');
        assert.equal(ui.view.sourceId, '');
      });
    });
  }
  for (const [mode, source] of [['single', 'A'], ['chooser', 'B']]) {
    test(type + ' re-download from an expired ' + mode + ' file route can stop the new task', async check => {
      const p = page(agent, mode);
      const previous = '/fixture/removed.mp4';
      p.view.downloadPath = previous;
      p.view.offlinePath = previous;
      p.view.sourceId = source;
      p.view.updateDownload();
      p.ui.roots.length = 0; p.view.initialRender();
      button(p.ui, 'download').attrs.onClick[0]();
      const prompt = p.ui.events.findLast(e => e[0] === 'customDialog')[1].data;
      await prompt.actions[1].action();
      await settle();
      const admitted = A.downloads[0];
      const routed = [p.view.downloadPath, p.view.offlinePath, p.view.downloadRecord()];
      p.ui.roots.length = 0; p.view.initialRender();
      button(p.ui, 'stop_download').attrs.onClick[0]();
      const stop = p.ui.events.findLast(e => e[0] === 'customDialog')[1].data;
      await stop.actions[1].action();
      await settle();
      check(() => {
        assert.notEqual(admitted.path, previous);
        assert.deepEqual(routed, [admitted.path, admitted.path, admitted]);
        assert.equal(admitted.mediaSourceId, source);
        assert.equal(p.transfers.made.length, 1);
        assert.equal(p.transfers.removed.length, 1);
        assert.deepEqual(p.transfers.local.downloads(), []);
      });
    });
  }
  test(type + ' queued direct admission retains the policy displayed before the slot opened', async check => {
    const gate = h.deferred();
    let blocked = false;
    const p = page(agent, 'single', async id => { if (id === 'other') { blocked = true; await gate.promise; } });
    policy(wifi);
    const other = A.download(item('other'), 'A');
    await settle();
    const pending = p.open().confirm();
    await settle();
    const state = [blocked, p.view.busy, p.transfers.made.length];
    policy(roaming);
    gate.resolve();
    await Promise.all([other, pending]);
    check(() => {
      assert.deepEqual(state, [true, true, 0]);
      assert.equal(p.transfers.made.length, 2);
      assert.deepEqual(p.transfers.local.downloads().find(r => r.id === 'movie').network, wifi);
    });
  });
}
for (const [reason, change] of [
  ['another movie', p => { p.view.item = { ...p.view.item, Id: 'other' }; }],
  ['return to detail', p => { p.view.onPageHide(); p.view.visible = true; }],
  ['new session', () => { A.client.session = { ...A.client.session }; }],
  ['renewed credential', () => { A.client.session.token = 'renewed'; }],
  ['changed source', p => { p.view.sourceId = 'A'; }]
]) {
  test('preserved download button cannot open a prompt after ' + reason, async check => {
    const p = page(true, 'manual');
    p.ui.roots.length = 0;
    p.view.initialRender();
    const stale = button(p.ui, 'download').attrs.onClick[0];
    change(p);
    p.view.updateDownload();
    stale();
    const previous = p.ui.events.filter(e => ['dialog', 'customDialog'].includes(e[0]));
    p.open().cancel();
    check(() => {
      assert.deepEqual(previous, []);
      assert.deepEqual(p.transfers.made, []);
    });
  });
}
function failedDetail(agent, mode, state = 'failed') {
  const p = page(agent, mode);
  const media = p.view.item;
  const fileId = 'a'.repeat(32);
  const old = fixture.record({ id: media.Id, item: media, state, mediaSourceId: 'B', fileId,
    path: path.join(A.local.directory, 'download-' + fileId + '.mp4') });
  A.downloads = [old];
  A.local.saveDownloads(A.downloads);
  p.view.sourceId = 'B';
  p.view.downloadPath = old.path;
  p.view.offlinePath = old.path;
  const draw = () => {
    p.view.updateDownload();
    p.ui.roots.length = 0;
    p.view.initialRender();
    return button(p.ui, 'retry');
  };
  return { ...p, old, draw };
}
function retryDialog(p) {
  const retry = p.draw();
  assert.ok(retry && button(p.ui, 'remove_download'));
  retry.attrs.onClick[0]();
  return p.ui.events.findLast(e => e[0] === 'customDialog')[1].data;
}
for (const agent of [false, true]) {
  for (const [mode, state, network, notice] of [
    ['manual', 'failed', wifi, 'download_confirm'],
    ['chooser', 'missing', mobile, 'download_mobile_confirm'],
    ['chooser', 'interrupted', roaming, 'download_roaming_confirm']
  ]) test('detail retries the original version once ' + [agent, mode, state], async check => {
    const p = failedDetail(agent, mode, state);
    policy(network);
    const d = retryDialog(p);
    const confirm = d.actions[1].action;
    await Promise.all([confirm(), confirm()]);
    await settle();
    check(() => {
      assert.equal(key(d.message), notice);
      admitted(p, network);
      assert.notEqual(p.view.downloadPath, p.old.path);
      assert.equal(p.view.downloadPath, A.downloads[0].path);
      assert.equal(p.view.downloadRecord(), A.downloads[0]);
      assert.equal(p.draw(), undefined);
      assert.ok(button(p.ui, 'stop_download'));
    });
  });
}
for (const [reason, change] of [
  ['cancel', (p, d) => d.actions[0].action()],
  ['change network', () => policy(roaming)],
  ['revoke permission', p => { p.view.item.CanDownload = false; }],
  ['switch version', p => { p.view.sourceId = 'A'; }],
  ['cache', p => { p.view.usingCache = true; }],
  ['lock', p => { p.view.locked = true; }],
  ['replace credential', () => { A.client.session.token = 'updated'; }],
  ['replace transfer', p => { A.downloads = [{ ...p.old }]; }],
  ['complete', p => { p.old.state = 'complete'; }],
  ['leave', p => p.view.onPageHide()]
]) test('detail retry confirmation expires on ' + reason, async check => {
  const p = failedDetail(true, 'manual');
  policy(wifi);
  const d = retryDialog(p);
  change(p, d);
  await d.actions[1].action();
  check(() => {
    assert.deepEqual(p.transfers.made, []);
    assert.equal(A.downloads[0].path, p.old.path);
  });
});
test('retry button follows permission and cannot act on an identical replacement', async check => {
  const p = failedDetail(true, 'manual');
  const retry = p.draw().attrs.onClick[0];
  A.downloads = [{ ...p.old }];
  p.draw();
  retry();
  p.view.item.CanDownload = false;
  const forbidden = p.draw();
  p.view.item.CanDownload = true;
  p.view.usingCache = true;
  const cached = p.draw();
  check(() => {
    assert.equal(forbidden, undefined);
    assert.equal(cached, undefined);
    assert.ok(button(p.ui, 'remove_download'));
    assert.equal(p.ui.events.some(e => e[0] === 'customDialog'), false);
  });
});
for (const cancel of [false, true]) test('removal is independent of network preferences, cancelled=' + cancel, async check => {
  const media = item('movie', { MediaSources: [{ Id: 'source', Name: 'HD' }] });
  const record = { id: media.Id, item: media, state: 'complete', mediaSourceId: 'source', path: '/fixture/complete' };
  const ui = render('Detail', { fixtureSession: h.session('a'), item: media, records: [record], loaded: true, busy: false });
  const removed = [];
  ui.AppService.removeDownload = async r => removed.push(r);
  ui.view.download();
  const dialog = ui.events.find(e => e[0] === 'customDialog')[1].data;
  ui.settings.downloadMobile = true;
  if (cancel) dialog.actions[0].action();
  await dialog.actions[1].action();
  check(() => {
    assert.equal(key(dialog.message), 'remove_download_confirm');
    assert.deepEqual(removed, cancel ? [] : [record]);
  });
});
test('version chooser keeps the network notice inside the large-font short-window scroll', async check => {
  const p = page(true, 'chooser');
  policy(roaming);
  const data = p.open().data;
  const ui = render('DownloadVersionDialog', { data: { ...data, width: 760, height: 280 } }, 2);
  const scroll = flat(ui.roots).find(n => n.attrs.id?.[0] === 'CineIsleDownloadVersionDialog');
  const texts = flat(scroll.children).filter(n => n.type === 'Text');
  check(() => {
    const notice = texts.find(n => n.args[0] === 'app.string.download_roaming_confirm');
    assert.ok(notice);
    assert.equal(notice.attrs.maxLines, undefined);
    assert.ok(texts.some(n => n.args[0] === 'app.string.cancel'));
  });
});
test('all language packs have separate original-video warnings for each effective network', async check => {
  const dirs = fs.readdirSync(root).map(d => path.join(root, d)).filter(d => fs.existsSync(path.join(d, 'element/string.json')));
  check(() => {
    assert.equal(dirs.length, 26);
    for (const dir of dirs) {
      const map = new Map(values(dir).map(r => [r.name, r.value]));
      const texts = ['download_confirm', 'download_mobile_confirm', 'download_roaming_confirm'].map(k => map.get(k));
      assert.equal(new Set(texts).size, 3, dir);
      assert.ok(texts.every(s => s.trim() && !s.includes('%')), dir);
    }
  });
});
module.exports = tests;
if (require.main === module) fixture.run(tests, 'individual download confirmation').catch(e => { console.error(e); process.exitCode = 1; });
