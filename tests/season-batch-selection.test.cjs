// Real ArkUI builders, AppService and local queue. Only the platform and Jellyfin are simulated.
const fixture = require('./download-contract-fixture.cjs');
const { assert, h, A, backend, item, settle, strings, fs, path } = fixture;
const { render, flat, button } = require('./brand-forms.test.cjs');
const { AppLock } = h.load('service/AppLock.ets');
const season = { Id: 'season', Type: 'Season', Name: 'Season', SeriesId: 'series', IndexNumber: 1 };
const episode = (id, extra = {}) => item(id, { Type: 'Episode', SeriesId: 'series', SeasonId: 'season',
  ParentIndexNumber: 1, IndexNumber: Number(id.slice(1)) + 1, CanDownload: id !== 'e1', ...extra });
const tests = [];
function test(name, action) { tests.push({ name, action }); }
function page(agent, children = ['e0', 'e1', 'e2'].map(id => episode(id)), hooks = {}) {
  const transfers = backend(agent, { detail: id => id === 'series' ? { Id: id, Name: 'Series', Type: 'Series' } :
    id === 'season' ? season : episode(id), ...hooks });
  const result = { item: season, children, offline: false, warning: '' };
  const ui = render('Detail', { appService: A, appLock: AppLock, strings, detailData: { loadDetail: async () => result },
    loaded: true, visible: true, busy: false, locked: false, pageClient: A.client, item: season, children });
  const view = ui.view;
  function draw() { ui.roots.length = 0; ui.events.length = 0; view.initialRender(); }
  function click(name) {
    const target = button(ui, name);
    assert.ok(target, name);
    target.attrs.onClick[0]();
    draw();
  }
  function confirm() {
    button(ui, 'download').attrs.onClick[0]();
    const dialog = ui.events.filter(e => e[0] === 'dialog').at(-1)?.[1];
    assert.ok(dialog);
    return dialog;
  }
  function all() { click('batch_download'); click('select_all'); }
  const boxes = () => flat(ui.roots).filter(n => n.type === 'Checkbox');
  const ids = () => Array.from(view.selectedEpisodes);
  const saved = () => transfers.local.downloads().map(r => ({ id: r.id, network: r.network }));
  return { ui, view, result, draw, click, confirm, all, boxes, ids, saved, transfers };
}
function policy(mobile, roaming) {
  A.experience.update(s => { s.downloadMobile = mobile; s.downloadRoaming = roaming; });
}
test('hide batch entry when all rows are denied, unrelated or outside the season', async check => {
  const p = page(true, [episode('e1'), episode('e2', { SeasonId: 'other' }), item('movie')]);
  check(() => assert.equal(button(p.ui, 'batch_download'), undefined));
});
test('partial selection, all, none and cancel preserve disabled rows and empty state', async check => {
  const p = page(true);
  p.click('batch_download');
  const disabled = button(p.ui, 'download').attrs.enabled[0];
  const boxes = p.boxes();
  boxes[1].attrs.onChange[0](true);
  boxes[2].attrs.onChange[0](true);
  const partial = p.ids();
  p.draw(); p.click('select_all');
  const all = p.ids();
  p.click('select_none');
  const empty = p.ids(), enabled = button(p.ui, 'download').attrs.enabled[0];
  p.click('select_all'); p.click('cancel');
  boxes[0].attrs.onChange[0](true);
  check(() => {
    assert.equal(disabled, false);
    assert.equal(boxes[1].attrs.enabled[0], false);
    assert.deepEqual(partial, ['e2']);
    assert.deepEqual(all, ['e0', 'e2']);
    assert.deepEqual(empty, []);
    assert.equal(enabled, false);
    assert.equal(p.view.selectingEpisodes, false);
    assert.deepEqual(p.ids(), []);
  });
});
test('all individual checks offer deselection and one unchecked row restores select all', async check => {
  const p = page(true);
  p.click('batch_download');
  for (const i of [2, 0]) p.boxes()[i].attrs.onChange[0](true);
  p.draw();
  const clear = !!button(p.ui, 'select_none');
  p.boxes()[2].attrs.onChange[0](false);
  p.draw();
  check(() => { assert.ok(clear); assert.ok(button(p.ui, 'select_all')); assert.deepEqual(p.ids(), ['e0']); });
});
test('large seasons keep more than 100 eligible episodes and ignore duplicate media IDs', async check => {
  const rows = Array.from({ length: 104 }, (_, i) => episode('e' + i));
  rows.push(episode('e2'), episode('e7', { SeasonId: 'other' }));
  const p = page(true, rows);
  p.all();
  const dialog = p.confirm();
  dialog.primaryButton.action();
  check(() => {
    assert.deepEqual(p.ids(), rows.slice(0, 104).filter(e => e.Id !== 'e1').map(e => e.Id));
    assert.equal(dialog.message, 'batch_download_confirm:103');
  });
});
test('refresh prunes revoked episodes, ignores old checkbox and exits on cached detail', async check => {
  const p = page(true);
  p.all();
  const old = p.boxes()[0].attrs.onChange[0];
  p.result.children = [episode('e0'), episode('e2', { CanDownload: false })];
  await p.view.refresh();
  old(false);
  const kept = p.ids();
  p.result.offline = true;
  await p.view.refresh(); p.draw();
  check(() => {
    assert.deepEqual(kept, ['e0']);
    assert.equal(p.view.selectingEpisodes, false);
    assert.deepEqual(p.ids(), []);
    assert.equal(button(p.ui, 'batch_download'), undefined);
  });
});
for (const agent of [true, false]) {
  const type = agent ? 'agent' : 'legacy';
  test(type + ' a new selection rejects queued controls from the cancelled selection', async check => {
    const p = page(agent);
    const oldStart = button(p.ui, 'batch_download').attrs.onClick[0];
    p.click('batch_download');
    const oldChange = p.boxes()[0].attrs.onChange[0];
    const oldAll = button(p.ui, 'select_all').attrs.onClick[0];
    const oldCancel = button(p.ui, 'cancel').attrs.onClick[0];
    p.click('select_all');
    const oldDownload = button(p.ui, 'download').attrs.onClick[0];
    p.click('cancel'); p.click('batch_download');
    oldChange(true);
    p.draw();
    const afterChange = p.ids(), enabled = button(p.ui, 'download').attrs.enabled[0];
    p.boxes()[2].attrs.onChange[0](true);
    p.draw();
    oldDownload();
    const opened = p.ui.events.some(e => e[0] === 'dialog');
    oldAll();
    const afterAll = p.ids();
    oldCancel();
    const stillSelecting = p.view.selectingEpisodes;
    oldStart();
    check(() => {
      assert.deepEqual(afterChange, []); assert.equal(enabled, false);
      assert.equal(opened, false); assert.deepEqual(afterAll, ['e2']);
      assert.equal(stillSelecting, true); assert.equal(p.view.selectingEpisodes, true);
      assert.deepEqual(p.ids(), ['e2']); assert.deepEqual(p.saved(), []);
      assert.equal(p.transfers.made.length, 0);
    });
  });
  test(type + ' stale deselection cannot invalidate the new confirmation for the same episode', async check => {
    const p = page(agent);
    p.click('batch_download');
    const old = p.boxes()[0].attrs.onChange[0];
    old(true); p.draw();
    const first = p.confirm();
    p.click('cancel'); p.click('batch_download');
    p.boxes()[0].attrs.onChange[0](true); p.draw();
    const second = p.confirm();
    old(false);
    await first.secondaryButton.action();
    const before = p.saved();
    await second.secondaryButton.action(); await settle();
    check(() => {
      assert.deepEqual(before, []);
      assert.deepEqual(p.saved().map(row => row.id), ['e0']);
      assert.equal(p.transfers.made.length, 1); assert.deepEqual(p.ids(), []);
    });
  });
  for (const boundary of ['PIN cycle', 'page visit', 'list refresh']) {
    test(type + ' ' + boundary + ' expires old controls and rebinds the current ones', async check => {
      const p = page(agent);
      p.click('batch_download');
      const previous = p.boxes()[0].attrs.onChange[0];
      const all = button(p.ui, 'select_all').attrs.onClick[0];
      const cancel = button(p.ui, 'cancel').attrs.onClick[0];
      if (boundary === 'PIN cycle') {
        p.view.locked = true; p.view.actionLockChanged();
        p.view.locked = false; p.view.actionLockChanged();
      } else if (boundary === 'page visit') {
        p.view.onPageHide(); p.view.visible = true;
      } else { await p.view.refresh(); }
      p.draw();
      previous(true); all();
      const stale = p.ids();
      cancel();
      const selecting = p.view.selectingEpisodes;
      p.boxes()[2].attrs.onChange[0](true);
      const current = p.ids();
      p.draw(); p.click('select_all');
      const selected = p.ids();
      p.click('cancel');
      check(() => {
        assert.deepEqual(stale, []); assert.equal(selecting, true);
        assert.deepEqual(current, ['e2']); assert.deepEqual(selected, ['e0', 'e2']);
        assert.equal(p.view.selectingEpisodes, false); assert.deepEqual(p.ids(), []);
        assert.deepEqual(p.saved(), []);
      });
    });
  }
  for (const boundary of ['account', 'season']) {
    test(type + ' same episode IDs cannot carry old actions to a replacement ' + boundary, async check => {
      const p = page(agent);
      p.all();
      const remove = p.boxes()[0].attrs.onChange[0];
      const download = button(p.ui, 'download').attrs.onClick[0];
      if (boundary === 'account') {
        h.activate('other'); p.view.pageClient = A.client;
      } else {
        p.view.item = { ...season, Id: 'new-season' };
        p.view.children = p.result.children.map(row => ({ ...row, SeasonId: 'new-season' }));
      }
      p.view.selectedEpisodes = ['e0'];
      download(); remove(false);
      check(() => {
        assert.deepEqual(p.ids(), ['e0']);
        assert.equal(p.ui.events.some(e => e[0] === 'dialog'), false);
        assert.deepEqual(p.saved(), []); assert.equal(p.transfers.made.length, 0);
      });
    });
  }
  test(type + ' clicks while the current admission is waiting cannot change the selection or open another dialog', async check => {
    const gate = h.deferred();
    const p = page(agent, undefined, { playbackInfo: () => gate.promise });
    p.click('batch_download');
    p.boxes()[0].attrs.onChange[0](true); p.draw();
    const pending = p.confirm().secondaryButton.action();
    await settle();
    const busy = p.view.busy;
    p.boxes()[2].attrs.onChange[0](true);
    for (const label of ['select_all', 'cancel', 'download']) { button(p.ui, label).attrs.onClick[0](); }
    const during = p.ids(), dialogs = p.ui.events.filter(e => e[0] === 'dialog').length;
    gate.resolve({ MediaSources: [{ Id: 'source', Name: 'HD', Container: 'mp4', Size: 100 }] });
    await pending; await settle();
    check(() => {
      assert.equal(busy, true); assert.deepEqual(during, ['e0']); assert.equal(dialogs, 1);
      assert.deepEqual(p.saved().map(row => row.id), ['e0']); assert.equal(p.transfers.made.length, 1);
      assert.equal(p.view.busy, false);
    });
  });
  for (const [mobile, roaming, key] of [
    [false, false, 'batch_download_confirm'], [false, true, 'batch_download_confirm'],
    [true, false, 'batch_download_mobile_confirm'], [true, true, 'batch_download_roaming_confirm']
  ]) {
    test(type + ' confirms and queues the effective network ' + mobile + '/' + roaming, async check => {
      const p = page(agent);
      policy(mobile, roaming);
      p.all();
      const dialog = p.confirm();
      await dialog.secondaryButton.action();
      await settle();
      check(() => {
        assert.equal(dialog.message, key + ':2');
        assert.deepEqual(p.saved(), ['e0', 'e2'].map(id => ({ id, network: { mobile, roaming: mobile && roaming } })));
        assert.equal(p.transfers.made.length, 2);
        assert.deepEqual(p.ids(), []);
      });
    });
  }
  for (const [name, invalidate] of [
    ['cancel', (p, dialog) => dialog.primaryButton.action()],
    ['replaced dialog', p => p.confirm()],
    ['page hide', p => p.view.onPageHide()],
    ['account switch', () => h.activate('other')],
    ['PIN gate', p => { p.view.locked = true; }],
    ['lock service', () => { AppLock.locked = true; }],
    ['lock then unlock', p => { p.view.locked = true; p.view.actionLockChanged(); p.view.locked = false; }],
    ['revoked permission', p => { p.view.children[0].CanDownload = false; }],
    ['changed episode', p => { p.view.children[0] = episode('e3'); p.view.selectedEpisodes = ['e3', 'e2']; }],
    ['changed selection', p => { p.view.selectedEpisodes = ['e2']; }],
    ['restored selection', p => { p.click('select_none'); p.click('select_all'); }],
    ['changed network', () => policy(true, false)],
    ['changed roaming', () => policy(true, true)],
    ['cached fallback', p => { p.view.usingCache = true; }],
    ['authorization failure', p => { p.view.authorizationFailed = true; }],
    ['refresh', p => p.view.refresh()]
  ]) {
    test(type + ' discards an obsolete confirmation after ' + name, async check => {
      const p = page(agent);
      if (name === 'changed roaming') policy(true, false);
      p.all();
      const dialog = p.confirm();
      try {
        await invalidate(p, dialog);
        await dialog.secondaryButton.action();
        await settle();
        check(() => {
          assert.equal(p.transfers.made.length, 0);
          assert.deepEqual(p.saved(), []);
          assert.equal(p.transfers.saves.length, 0);
        });
      } finally { AppLock.locked = false; p.view.onPageHide(); }
    });
  }
  test(type + ' duplicate confirmation during admission and after completion starts one transfer', async check => {
    const gate = h.deferred();
    const p = page(agent, [episode('e0')], { playbackInfo: async () => gate.promise });
    p.all();
    const action = p.confirm().secondaryButton.action;
    const pending = action();
    await settle();
    const busy = p.view.busy;
    const again = action();
    gate.resolve({ MediaSources: [{ Id: 'source', Name: 'HD', Container: 'mp4', Size: 100 }] });
    await Promise.all([pending, again]);
    const saves = p.transfers.saves.length;
    await action();
    check(() => {
      assert.equal(busy, true);
      assert.equal(p.transfers.made.length, 1);
      assert.equal(p.transfers.saves.length, saves);
      assert.equal(p.view.busy, false);
    });
  });
  test(type + ' failed episode stays selected while a successful episode retains its original network', async check => {
    let fail = true;
    const reads = [];
    const p = page(agent, undefined, { playbackInfo: async id => {
      reads.push(id);
      if (fail && id === 'e2') throw Error('network_error');
      return { MediaSources: [{ Id: 'source', Name: 'HD', Container: 'mp4', Size: 100 }] };
    } });
    p.all();
    await p.confirm().secondaryButton.action();
    await settle();
    const failed = p.ids();
    fail = false;
    policy(true, true);
    p.draw(); p.click('select_all');
    await p.confirm().secondaryButton.action();
    check(() => {
      assert.deepEqual(failed, ['e2']);
      assert.deepEqual(reads, ['e0', 'e2', 'e2']);
      assert.equal(p.transfers.made.length, 2);
      assert.deepEqual(p.ids(), []);
      assert.equal(p.saved().length, 2);
      assert.deepEqual(p.saved().find(r => r.id === 'e2').network, { mobile: true, roaming: true });
      assert.deepEqual(p.saved().find(r => r.id === 'e0').network, { mobile: false, roaming: false });
    });
  });
}
test('all language packs distinguish deselection and the three network choices with one count', async check => {
  const root = path.join(__dirname, '../entry/src/main/resources');
  const files = fs.readdirSync(root).map(name => path.join(root, name, 'element/string.json')).filter(p => fs.existsSync(p));
  check(() => {
    assert.equal(files.length, 26);
    for (const file of files) {
      const map = new Map(JSON.parse(fs.readFileSync(file, 'utf8')).string.map(r => [r.name, r.value]));
      assert.ok(map.get('select_none')?.trim(), file);
      assert.notEqual(map.get('select_none'), map.get('select_all'), file);
      const messages = ['batch_download_confirm', 'batch_download_mobile_confirm', 'batch_download_roaming_confirm'].map(k => map.get(k));
      assert.equal(new Set(messages).size, 3, file);
      for (const message of messages) assert.deepEqual(message.match(/%[a-z]/g), ['%d'], file);
    }
  });
});
module.exports = tests;
if (require.main === module) fixture.run(tests, 'season batch selection').catch(error => { console.error(error); process.exitCode = 1; });
