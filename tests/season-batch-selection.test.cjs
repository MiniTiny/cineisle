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
function prompt(ui) {
  const data = ui.events.findLast(e => e[0] === 'customDialog')?.[1].data;
  assert.ok(data);
  assert.equal(data.actions.length, 2);
  return { data, primaryButton: data.actions[0], secondaryButton: data.actions[1], message: data.message };
}
function page(agent, children = ['e0', 'e1', 'e2'].map(id => episode(id)), hooks = {}) {
  const transfers = backend(agent, { detail: id => id === 'series' ? { Id: id, Name: 'Series', Type: 'Series' } :
    id === 'season' ? season : episode(id), ...hooks });
  const result = { item: season, children, offline: false, warning: '' };
  const timers = new Map(); let timer = 0;
  const intervals = { setInterval(fn) { timers.set(++timer, fn); return timer; }, clearInterval(id) { timers.delete(id); } };
  const ui = render('Detail', { intervals, appService: A, appLock: AppLock, strings, detailData: { loadDetail: async () => result },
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
    return prompt(ui);
  }
  function all() { click('batch_download'); click('select_all'); }
  const boxes = () => flat(ui.roots).filter(n => n.type === 'Checkbox');
  const ids = () => Array.from(view.selectedEpisodes);
  const saved = () => transfers.local.downloads().map(r => ({ id: r.id, network: r.network }));
  return { ui, view, result, timers, draw, click, confirm, all, boxes, ids, saved, transfers };
}
function counts(waiting, active, complete, failed) {
  return [['waiting', waiting], ['active', active], ['completed', complete], ['failed', failed]]
    .filter(([, n]) => n).map(([key, n]) => 'download_tab_count:download_' + key + ':,' + n).sort();
}
function status(p) {
  p.draw();
  return flat(p.ui.roots).filter(n => n.type === 'Text').map(n => n.args[0])
    .filter(s => typeof s === 'string' && /^download_tab_count:download_(waiting|active|completed|failed):,/.test(s)).sort();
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
function stopDialog(p) {
  p.draw();
  const stop = button(p.ui, 'stop_download');
  assert.ok(stop, 'waiting season action');
  stop.attrs.onClick[0]();
  return prompt(p.ui);
}
const seven = () => [0, 2, 3, 4, 5, 6, 7].map(n => episode('e' + n));
for (const agent of [true, false]) {
  const type = agent ? 'agent' : 'legacy';
  for (const action of ['download', 'stop']) {
    for (const [change, replace] of [
      ['credential renewal', () => { A.client.session.token = 'renewed'; }],
      ['session replacement', () => { A.client.session = { ...A.client.session }; }],
      ['new server address', () => { A.client.session.server = 'https://other.invalid'; }],
      ['new device', () => { A.client.session.deviceId = 'new-device'; }],
      ['new user', () => { A.client.session.userId = 'other'; }],
      ['new server identity', () => { A.client.session.serverId = 'other'; }],
      ['local store replacement', () => { A.local = Object.create(A.local); }]
    ]) {
      test(type + ' season ' + action + ' discards confirmation after ' + change, async check => {
        const p = page(agent, seven());
        p.view.onPageShow(); await settle(); p.draw(); p.all();
        if (action === 'stop') { await p.confirm().secondaryButton.action(); await settle(); }
        const before = p.saved(), selected = p.ids(), saves = p.transfers.saves.length;
        const old = action === 'stop' ? stopDialog(p) : p.confirm();
        const session = A.client.session, values = { ...session }, local = A.local;
        try {
          old.data.choose(1);
          replace();
          await settle();
        } finally {
          A.local = local;
          A.client.session = session;
          Object.assign(session, values);
        }
        await old.secondaryButton.action();
        await settle();
        const saved = p.saved(), after = p.transfers.saves.length, ids = p.ids(), started = p.transfers.made.length;
        p.view.onPageHide();
        check(() => {
          assert.equal(after, saves);
          assert.deepEqual(saved, before);
          assert.deepEqual(ids, selected);
          assert.equal(started, action === 'stop' ? 4 : 0);
        });
      });
    }
    test(type + ' ' + action + ' cannot outlive a pending close when the app is hidden', async check => {
      const p = page(agent, seven());
      p.view.onPageShow(); await settle(); p.draw(); p.all();
      if (action === 'stop') { p.confirm().data.choose(1); await settle(); }
      const before = p.saved(), selected = p.ids(), saves = p.transfers.saves.length;
      const d = action === 'stop' ? stopDialog(p) : p.confirm();
      d.data.choose(1);
      AppLock.background(); AppLock.foreground();
      await settle();
      await d.secondaryButton.action();
      check(() => {
        assert.equal(p.ui.events.filter(e => e[0] === 'closeCustomDialog').length, 1);
        assert.equal(p.transfers.saves.length, saves);
        assert.deepEqual(p.saved(), before);
        assert.deepEqual(p.ids(), selected);
        assert.equal(p.transfers.made.length, action === 'stop' ? 4 : 0);
      });
      p.view.onPageHide();
    });
  }
  test(type + ' fresh season confirmations work after renewal and ignore the retired actions', async check => {
    const p = page(agent, seven());
    p.view.onPageShow(); await settle(); p.draw(); p.all();
    const old = p.confirm();
    A.client.session.token = 'renewed';
    await old.secondaryButton.action();
    const before = p.saved();
    p.draw();
    await p.confirm().secondaryButton.action();
    await settle();
    const stop = stopDialog(p);
    A.client.session.token = 'next';
    stop.secondaryButton.action();
    const waiting = p.saved().length;
    const fresh = stopDialog(p);
    await old.secondaryButton.action();
    stop.secondaryButton.action();
    fresh.secondaryButton.action();
    await settle();
    const after = p.saved().length;
    p.view.onPageHide();
    check(() => {
      assert.deepEqual(before, []);
      assert.equal(waiting, 7);
      assert.equal(after, 4);
      assert.equal(p.transfers.made.length, 4);
    });
  });
  test(type + ' a late batch result cannot clear selection after session renewal', async check => {
    const gate = h.deferred();
    const p = page(agent, [episode('e0')], { playbackInfo: () => gate.promise });
    p.all();
    const pending = p.confirm().secondaryButton.action();
    await settle();
    A.client.session.token = 'renewed';
    gate.resolve({ MediaSources: [{ Id: 'source', Name: 'HD', Container: 'mp4', Size: 100 }] });
    await pending;
    const selected = p.ids();
    p.view.onPageHide();
    check(() => {
      assert.deepEqual(selected, ['e0']);
      assert.equal(p.transfers.made.length, 1);
      assert.equal(p.saved().length, 1);
    });
  });
  test(type + ' stop dialog closes when the last waiting episode starts', async check => {
    const p = page(agent, seven().slice(0, 5));
    p.view.onPageShow(); await settle(); p.draw(); p.all();
    await p.confirm().secondaryButton.action(); await settle();
    const d = stopDialog(p);
    await p.transfers.emit(p.transfers.made[0], agent ? 'completed' : 'complete', 100);
    await settle();
    const saves = p.transfers.saves.length;
    d.secondaryButton.action(); await settle();
    const closes = p.ui.events.filter(e => e[0] === 'closeCustomDialog').length;
    const after = status(p);
    check(() => {
      assert.equal(closes, 1);
      assert.equal(p.transfers.saves.length, saves);
      assert.equal(p.transfers.made.length, 5);
      assert.deepEqual(p.transfers.removed, []);
      assert.deepEqual(after, counts(0, 4, 1, 0));
    });
    p.view.onPageHide();
  });
  test(type + ' stop waiting preserves completed and newly admitted transfers', async check => {
    const p = page(agent, seven());
    p.view.onPageShow(); await settle(); p.draw(); p.all();
    await p.confirm().secondaryButton.action();
    const dialog = stopDialog(p);
    await p.transfers.emit(p.transfers.made[0], agent ? 'completed' : 'complete', 100);
    const before = status(p), saves = p.transfers.saves.length;
    dialog.secondaryButton.action(); dialog.secondaryButton.action();
    const after = status(p), stop = button(p.ui, 'stop_download'), saved = p.transfers.local.downloads();
    p.view.onPageHide();
    check(() => {
      assert.equal(dialog.primaryButton.defaultFocus, true);
      assert.equal(dialog.message, 'download_tab_count:download_waiting:,3');
      assert.deepEqual(before, counts(2, 4, 1, 0)); assert.deepEqual(after, counts(0, 4, 1, 0));
      assert.equal(p.transfers.saves.length, saves + 1); assert.equal(stop, undefined);
      assert.deepEqual(saved.map(r => r.id), ['e0', 'e2', 'e3', 'e4', 'e5']);
      assert.equal(fs.readFileSync(saved[0].path, 'utf8'), 'video');
      assert.deepEqual(p.transfers.removed, []); assert.equal(p.transfers.made.length, 5);
    });
  });
  for (const phase of ['read', 'create']) {
    test(type + ' stop waiting during ' + phase + ' prevents late publication', async check => {
      const gate = h.deferred(); let entered = false;
      const wait = async () => { entered = true; await gate.promise; };
      const p = page(agent, undefined, phase === 'create' ? { create: wait } :
        { playbackInfo: async () => { await wait(); return { MediaSources: [{ Id: 'hd', Container: 'mp4' }] }; } });
      p.view.onPageShow(); await settle(); p.draw(); p.all();
      const pending = p.confirm().secondaryButton.action();
      await settle();
      const loading = p.view.busy;
      try { stopDialog(p).secondaryButton.action(); }
      finally { gate.resolve(); await pending; await settle(); }
      const after = status(p);
      p.view.onPageHide();
      check(() => {
        assert.ok(entered && loading); assert.deepEqual(after, []); assert.equal(p.view.batchError, '');
        assert.deepEqual(A.downloads, []); assert.deepEqual(p.transfers.local.downloads(), []);
        assert.deepEqual(p.transfers.removed, phase === 'create' ? ['1'] : []);
        assert.equal(p.transfers.events.includes('start'), false);
      });
    });
  }
}
test('stop confirmation expires on dismissal, supersession, lock, hide, season or account change', async check => {
  const p = page(true, seven());
  p.view.onPageShow(); await settle(); p.draw(); p.all(); await p.confirm().secondaryButton.action();
  const before = p.transfers.saves.length;
  const cancelled = stopDialog(p);
  cancelled.primaryButton.action(); cancelled.secondaryButton.action();
  const old = stopDialog(p), newer = stopDialog(p);
  old.secondaryButton.action();
  p.view.locked = true; p.view.actionLockChanged(); p.view.locked = false; p.view.actionLockChanged();
  newer.secondaryButton.action();
  const hidden = stopDialog(p);
  p.view.onPageHide(); p.view.visible = true; hidden.secondaryButton.action();
  p.view.updateDownload();
  const other = stopDialog(p); p.view.item = { ...season, Id: 'other' }; other.secondaryButton.action();
  p.view.item = season;
  const changed = stopDialog(p); h.activate('b'); changed.secondaryButton.action();
  p.view.onPageHide();
  check(() => {
    assert.equal(p.transfers.saves.length, before);
    assert.equal(p.transfers.local.downloads().filter(r => r.state === 'queued').length, 3);
    assert.deepEqual(A.downloads, []);
  });
});
test('failed stop write keeps queue and allows another confirmation', async check => {
  const p = page(true, seven());
  p.view.onPageShow(); await settle(); p.draw(); p.all(); await p.confirm().secondaryButton.action();
  const save = A.local.saveDownloads;
  A.local.saveDownloads = () => { throw Error('disk_full'); };
  try { stopDialog(p).secondaryButton.action(); }
  finally { A.local.saveDownloads = save; }
  const after = status(p), problem = p.view.batchError, saved = p.transfers.local.downloads();
  stopDialog(p).secondaryButton.action();
  const final = status(p); p.view.onPageHide();
  check(() => {
    assert.equal(problem, 'disk_full:'); assert.deepEqual(after, counts(3, 4, 0, 0)); assert.equal(saved.length, 7);
    assert.deepEqual(final, counts(0, 4, 0, 0)); assert.equal(p.view.batchError, '');
  });
});
for (const agent of [true, false]) {
  const type = agent ? 'agent' : 'legacy';
  test(type + ' observes a queued batch when other transfers occupy every slot', async check => {
    let reads = 0;
    const p = page(agent, [episode('e5')], {
      show: id => { reads++; return { progress: { state: id === '1' ? 65 : 32, processed: 50, sizes: [100] } }; },
      info: task => { reads++; return { status: task.tid === '1' ? 9 : 0, downloadId: Number(task.tid), downloadedBytes: 50, downloadTotalBytes: 100 }; }
    });
    for (const n of [0, 2, 3, 4]) await A.download(episode('e' + n));
    p.view.onPageShow(); await settle(); p.draw(); p.all();
    await p.confirm().secondaryButton.action();
    const before = status(p);
    const tick = [...p.timers.values()][0];
    if (tick) tick();
    await settle();
    const after = status(p);
    await p.transfers.emit(p.transfers.made[4], agent ? 'completed' : 'complete', 100);
    const complete = status(p), timers = p.timers.size;
    await A.removeDownload(A.downloads.find(r => r.id === 'e5'));
    const removed = status(p);
    p.view.onPageHide();
    check(() => {
      assert.deepEqual(before, counts(1, 0, 0, 0)); assert.ok(reads >= 4);
      assert.deepEqual(after, counts(0, 1, 0, 0)); assert.deepEqual(complete, counts(0, 0, 1, 0));
      assert.equal(timers, 0); assert.deepEqual(removed, []);
    });
  });
  test(type + ' retry wait is visible until a single actual transfer starts', async check => {
    const { AppFailure } = h.load('utils/Failures.ts');
    let reads = 0, now = 1710000000000;
    Date.now = () => now;
    const p = page(agent, [episode('e0')], { playbackInfo: () => {
      if (++reads === 1) throw new AppFailure('network_failed', 'network');
      return { MediaSources: [{ Id: 'hd', Container: 'mp4' }] };
    } });
    p.view.onPageShow(); await settle(); p.draw(); p.all();
    await p.confirm().secondaryButton.action(); await settle();
    const waiting = status(p), selected = p.ids(), transfers = p.transfers.made.length;
    now += 30000;
    await A.pumpDownloads(); await settle();
    const active = status(p);
    p.view.onPageHide();
    check(() => {
      assert.deepEqual(waiting, counts(1, 0, 0, 0)); assert.deepEqual(selected, []);
      assert.equal(transfers, 0); assert.deepEqual(active, counts(0, 1, 0, 0));
      assert.equal(reads, 2); assert.equal(p.transfers.made.length, 1);
    });
  });
  test(type + ' rejects a conflicting season when metadata initially omits it', async check => {
    const p = page(agent, [episode('e0', { SeasonId: undefined })], {
      detail: id => episode(id, { SeasonId: 'wrong' })
    });
    p.all(); await p.confirm().secondaryButton.action();
    const failed = status(p);
    check(() => {
      assert.deepEqual(failed, counts(0, 0, 0, 1)); assert.deepEqual(p.ids(), ['e0']);
      assert.equal(p.transfers.made.length, 0); assert.equal(p.transfers.local.downloads()[0].failure, 'api_response_invalid');
    });
  });
  test(type + ' batch status follows deferred failure and actual disk reload', async check => {
    const rows = [0, 2, 3, 4, 5].map(n => episode('e' + n));
    const p = page(agent, rows, { playbackInfo: id => {
      if (id === 'e5') throw Error('offline');
      return { MediaSources: [{ Id: 'hd', Container: 'mp4' }] };
    } });
    p.view.onPageShow(); await settle(); p.draw(); p.all();
    await p.confirm().secondaryButton.action(); await settle();
    p.ui.elementUpdates.length = 0;
    const initial = status(p), jobs = p.timers.size;
    const mounted = p.ui.elementUpdates.filter(u => u.kind === 'Text' && u.dependencies.has(p.view.__batchStatus));
    p.view.message = 'separate notice';
    await p.transfers.emit(p.transfers.made[0], agent ? 'completed' : 'complete', 100);
    // Re-run the SDK's mounted text updates before any full redraw of the page.
    p.ui.roots.length = 0;
    for (const update of mounted) p.ui.updateText(update);
    const updated = flat(p.ui.roots).map(n => n.args[0]);
    const later = status(p), message = p.view.message;
    p.view.onPageHide();
    const hidden = p.timers.size;
    p.view.onPageShow(); await settle();
    const returned = status(p);
    p.view.aboutToDisappear();
    const cold = page(agent, rows);
    cold.result.offline = true;
    await cold.view.refresh();
    const restored = status(cold);
    check(() => {
      assert.deepEqual(initial, counts(1, 4, 0, 0)); assert.equal(jobs, 1);
      assert.ok(updated.includes('download_tab_count:download_active:,3'));
      assert.ok(!updated.includes('download_tab_count:download_active:,4'));
      assert.deepEqual(later, counts(0, 3, 1, 1)); assert.equal(message, 'separate notice');
      assert.equal(hidden, 0); assert.deepEqual(returned, later);
      assert.deepEqual(restored, agent ? later : counts(0, 0, 1, 4));
      assert.deepEqual(cold.ids(), []); assert.equal(button(cold.ui, 'batch_download'), undefined);
      assert.equal(cold.transfers.made.length, 0);
    });
  });
  test(type + ' summary replaces only this season and rolls back on save failure', async check => {
    const p = page(agent);
    const detail = p.transfers.client.detail;
    p.transfers.client.detail = async id => id === 'second' ? { ...season, Id: 'second' } :
      id === 'e7' ? episode(id, { SeasonId: 'second' }) : detail(id);
    await A.download(episode('e3'));
    p.all();
    await p.confirm().secondaryButton.action();
    const first = status(p);
    p.click('select_all');
    p.boxes()[0].attrs.onChange[0](false); p.draw();
    const save = A.local.saveDownloads;
    A.local.saveDownloads = () => { throw Error('disk_full'); };
    await p.confirm().secondaryButton.action();
    A.local.saveDownloads = save;
    const afterError = status(p), error = p.view.batchError;
    await p.confirm().secondaryButton.action();
    const latest = status(p), cleared = p.view.batchError;
    await A.batchDownload([episode('e7', { SeasonId: 'second' })], '', 'second');
    await p.view.refresh();
    const other = status(p);
    const cold = page(agent);
    await cold.view.refresh();
    const restored = status(cold);
    check(() => {
      assert.equal(error, 'disk_full:'); assert.equal(cleared, '');
      assert.deepEqual(first, counts(0, 2, 0, 0)); assert.deepEqual(afterError, first);
      assert.deepEqual(latest, counts(0, 1, 0, 0)); assert.deepEqual(other, latest);
      assert.deepEqual(restored, agent ? latest : counts(0, 0, 0, 1));
      assert.equal(p.transfers.made.length, 4);
    });
  });
  test(type + ' season observer stops on lock and ignores a late notification for a different account', async check => {
    const p = page(agent);
    p.view.onPageShow(); await settle(); p.draw(); p.all();
    await p.confirm().secondaryButton.action();
    const before = status(p), listener = A.downloadListener;
    const tick = [...p.timers.values()][0];
    p.view.locked = true; p.view.actionLockChanged();
    const locked = p.timers.size;
    p.view.locked = false; p.view.actionLockChanged();
    const resumed = p.timers.size;
    h.activate('another'); listener();
    if (tick) tick();
    const switched = status(p);
    p.view.onPageHide();
    check(() => {
      assert.deepEqual(before, counts(0, 2, 0, 0));
      assert.equal(locked, 0); assert.equal(resumed, 1);
      assert.deepEqual(switched, []); assert.equal(p.timers.size, 0);
      assert.equal(A.downloads.length, 0);
    });
  });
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
    const opened = p.ui.events.some(e => ['dialog', 'customDialog'].includes(e[0]));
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
        assert.equal(p.ui.events.some(e => ['dialog', 'customDialog'].includes(e[0])), false);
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
    const during = p.ids(), dialogs = p.ui.events.filter(e => ['dialog', 'customDialog'].includes(e[0])).length;
    gate.resolve({ MediaSources: [{ Id: 'source', Name: 'HD', Container: 'mp4', Size: 100 }] });
    await pending; await settle();
    check(() => {
      assert.equal(busy, true); assert.deepEqual(during, ['e0']); assert.equal(dialogs, 1);
      assert.deepEqual(p.saved().map(row => row.id), ['e0']); assert.equal(p.transfers.made.length, 1);
      assert.equal(p.view.busy, false);
    });
  });
  test(type + ' keeps the confirmed network for every new episode when preferences change at enqueue', async check => {
    const p = page(agent);
    policy(false, false);
    p.all();
    const dialog = p.confirm();
    const enqueue = A.batchDownload;
    A.batchDownload = (...args) => {
      policy(true, true);
      return enqueue.apply(A, args);
    };
    try { await dialog.secondaryButton.action(); await settle(); }
    finally { A.batchDownload = enqueue; }
    check(() => {
      assert.equal(dialog.message, 'batch_download_confirm:2');
      assert.equal(A.experience.snapshot().downloadRoaming, true);
      assert.deepEqual(p.saved(), ['e0', 'e2'].map(id => ({ id, network: { mobile: false, roaming: false } })));
      assert.equal(p.transfers.made.length, 2);
      for (const { options } of p.transfers.made) {
        assert.equal(agent ? options.metered : options.enableMetered, false);
        assert.equal(agent ? options.roaming : options.enableRoaming, false);
      }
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
    ['system dismissal', (p, dialog) => dialog.data.release()],
    ['background without PIN', () => { AppLock.background(); AppLock.foreground(); }],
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
test('batch selection during platform start supersedes the old result even if start fails', async check => {
  const gate = h.deferred(); let entered = false;
  const p = page(true, undefined, { start: async task => {
    if (task.tid === '1') { entered = true; await gate.promise; throw Error('start rejected'); }
  } });
  fixture.expectFailure('agent-start');
  const first = A.batchDownload([episode('e0')], '', 'season');
  await settle();
  await A.batchDownload([episode('e2')], '', 'season');
  gate.resolve(); await first; await settle();
  await p.view.refresh();
  const latest = status(p);
  const disk = p.transfers.local.downloads();
  check(() => {
    assert.ok(entered); assert.deepEqual(latest, counts(0, 1, 0, 0));
    assert.equal(disk.find(r => r.id === 'e0').state, 'failed');
    assert.equal(disk.find(r => r.id === 'e0').batchSeasonId, undefined);
    assert.equal(disk.find(r => r.id === 'e2').batchSeasonId, 'season');
  });
});
test('two existing versions and an alternate episode UUID count once and retain the failure', async check => {
  const id = 'abcdefab-cdef-abcd-efab-cdefabcdefab';
  const alias = id.replace(/-/g, '').toUpperCase();
  const selected = episode(alias, { IndexNumber: 1 });
  const p = page(true, [selected], { playbackInfo: () => ({
    MediaSources: ['a', 'b'].map(Id => ({ Id, Container: 'mp4' }))
  }) });
  await A.download(episode(id, { IndexNumber: 1 }), 'a');
  await A.download(episode(id, { IndexNumber: 1 }), 'b');
  p.all(); await p.confirm().secondaryButton.action();
  const active = status(p);
  await p.transfers.emit(p.transfers.made[1], 'failed');
  await p.view.refresh();
  const failed = status(p);
  check(() => {
    assert.deepEqual(active, counts(0, 1, 0, 0));
    assert.deepEqual(failed, counts(0, 0, 0, 1)); assert.equal(p.transfers.made.length, 2);
  });
});
test('malformed or unrelated hints do not discard old downloads or invent season membership', async check => {
  const p = page(true);
  for (const n of [0, 2, 3, 4]) await A.download(episode('e' + n));
  const records = A.local.downloads();
  records[0].batchSeasonId = { name: 'unexpected' };
  records[1].batchSeasonId = 'wrong';
  records[2].batchSeasonId = '../not-a-season';
  A.local.saveDownloads(records);
  const cold = page(true);
  await cold.view.refresh();
  const visible = status(cold);
  const disk = cold.transfers.local.downloads();
  check(() => {
    assert.equal(disk.length, 4); assert.ok(disk.every(r => r.batchSeasonId === undefined));
    assert.deepEqual(visible, []); assert.equal(p.transfers.made.length, 4);
  });
});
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
