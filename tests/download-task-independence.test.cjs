// Original SDK callbacks -> unchanged AppService -> real isolated LocalStore files.
// Native request/HTTP and clocks are explicit fixtures; device overlap is separate acceptance.
const f = require('./download-contract-fixture.cjs');
const { assert, h, A, fs, item, backend, settle, LocalStore } = f;
const { AppLock } = h.load('service/AppLock.ets');
const detailData = h.load('service/DetailData.ets');
const { render, flat } = require('./brand-forms.test.cjs');
const tests = [], test = (name, action) => tests.push({ name, action });
const info = () => ({ MediaSources: ['one', 'two'].map(Id => ({ Id, Name: 'Version ' + Id, Container: 'mp4', Size: 100 })) });
const title = id => item(id, { Name: 'Harbor ' + id.toUpperCase() });
function page(category = 'failed', scale = 1, extra = {}) {
  const ui = render('Downloads', { appService: A, appLock: AppLock, detailData, records: A.downloads, category,
    locked: false, visible: true, categoryChosen: true, strings: { text: (key, ...args) => [key, ...args].join(':'), errorText: e => e.message }, ...extra }, scale);
  ui.view.client = A.client; ui.view.onPageShow(); return ui;
}
function redraw(ui) { ui.roots.length = 0; ui.view.initialRender(); return ui; }
function action(ui, label, id, source = 'one') {
  const row = flat(ui.roots).find(n => n.type === 'ListItem' && flat(n.children).some(v => v.type === 'Text' && v.args[0] === 'Harbor ' + id.toUpperCase()) && flat(n.children).some(v => v.type === 'Text' && v.args[0] === 'Version ' + source));
  assert.ok(row, id); const nodes = flat(row.children);
  const version = nodes.filter(n => n.type === 'Column' && flat(n.children).some(v => v.type === 'Text' && v.args[0] === 'Version ' + source) && flat(n.children).some(v => v.type === 'Button' && v.attrs.accessibilityText?.[0] === 'app.string.' + label)).at(-1);
  assert.ok(version, source); const button = flat(version.children).find(n => n.type === 'Button' && n.attrs.accessibilityText?.[0] === 'app.string.' + label);
  assert.ok(button, label); return button;
}
function confirm(ui) { const dialog = ui.events.filter(e => e[0] === 'customDialog').at(-1); assert.ok(dialog); return dialog[1].data.actions[1].action; }
const invoke = button => button.attrs.onClick[0]();
async function create(b, id, source = 'one', state = 'failed') {
  await A.download(title(id), source); const r = A.downloads.find(r => r.id === id && r.mediaSourceId === source);
  if (state !== 'downloading') await b.emit(b.made.at(-1), state === 'complete' ? b.agent ? 'completed' : 'complete' : b.agent ? 'failed' : 'fail');
  return r;
}
function rig(agent, hooks = {}) { const b = backend(agent, { detail: title, playbackInfo: info, ...hooks }); b.agent = agent; return b; }
const cold = b => new LocalStore(h.context, b.client.session).downloads();
for (const agent of [false, true]) {
  const label = agent ? 'persistent' : 'legacy';
  test(label + ' removed retry target cannot publish a login error', async check => {
    const gate = h.deferred();
    const b = rig(agent, {detail: () => gate.promise});
    const rec = await create(b, 'a');
    const ui = page(), pending = invoke(action(ui, 'retry', 'a')); await settle();
    await A.removeDownload(rec);
    ui.view.message = 'Current feedback';
    gate.resolve(title('a')); await pending;
    const message = ui.view.message;
    ui.view.onPageHide();
    check(() => { assert.equal(A.downloads.length, 0); assert.equal(message, 'Current feedback'); });
  });
  for (const change of ['removed', 'replaced', 'complete', 'current']) {
    test(label + ' pending retry feedback belongs to the same task after ' + change, async check => {
      const gate = h.deferred();
      const b = rig(agent, {detail: () => gate.promise});
      const rec = await create(b, 'a');
      const ui = page(), pending = invoke(action(ui, 'retry', 'a')); await settle();
      if (change === 'removed') await A.removeDownload(rec);
      if (change === 'replaced') A.downloads = [{ ...rec }];
      if (change === 'complete') rec.state = 'complete';
      ui.view.message = 'New feedback';
      gate.reject(Error('network_failed')); await pending;
      const message = ui.view.message;
      ui.view.onPageHide();
      check(() => { assert.equal(message, change === 'current' ? 'network_failed' : 'New feedback'); });
    });
  }
  for (const removed of [false, true]) test(label + ' subtitle retry feedback after removal=' + removed, async check => {
    const gate = h.deferred();
    const b = rig(agent);
    const rec = await create(b, 'a', 'one', 'complete');
    rec.subtitleState = 'failed'; b.local.saveDownloads(A.downloads);
    b.client.playbackInfo = () => gate.promise;
    const ui = page('complete'), pending = invoke(action(ui, 'retry_subtitles', 'a')); await settle();
    if (removed) await A.removeDownload(rec);
    ui.view.message = 'New feedback';
    gate.reject(Error('network_failed')); await pending;
    const message = ui.view.message;
    ui.view.onPageHide();
    check(() => { assert.equal(message, removed ? 'New feedback' : 'network_failed'); });
  });
  test(label + ' pending retry keeps another active task stop available and durable', async check => {
    const gate = h.deferred(); let reads = 0;
    const b = rig(agent, { detail: id => { reads++; return id === 'a' ? gate.promise : title(id); } });
    const a = await create(b, 'a'), other = await create(b, 'b', 'one', 'downloading');
    const ui = page(), pending = invoke(action(ui, 'retry', 'a')); await settle();
    ui.view.selectCategory('active'); redraw(ui); const stop = action(ui, 'stop_download', 'b');
    const enabled = stop.attrs.enabled[0]; invoke(stop); const dialogs = ui.events.filter(e => e[0] === 'customDialog').length;
    if (dialogs) await confirm(ui)(); const during = cold(b).map(r => r.id);
    gate.resolve(title('a')); await pending; ui.view.onPageHide();
    check(() => { assert.equal(enabled, true); assert.equal(dialogs, 1); assert.deepEqual(during, ['a']); assert.equal(reads, 1); assert.ok(!A.downloads.includes(other)); assert.ok(!A.downloads.includes(a)); assert.equal(A.downloads.length, 1); assert.equal(A.downloads[0].id, 'a'); assert.equal(A.downloads[0].state, 'downloading'); });
  });
  test(label + ' distinct versions retry independently and first settlement does not unlock the other', async check => {
    const gates = [h.deferred(), h.deferred()]; let reads = 0;
    const b = rig(agent, { detail: () => gates[reads++].promise });
    await create(b, 'a'); await create(b, 'a', 'two'); const ui = page();
    const first = invoke(action(ui, 'retry', 'a')); await settle(); redraw(ui);
    const sameDisabled = action(ui, 'retry', 'a').attrs.enabled[0]; await invoke(action(ui, 'retry', 'a'));
    const secondEnabled = action(ui, 'retry', 'a', 'two').attrs.enabled[0]; const second = invoke(action(ui, 'retry', 'a', 'two')); await settle();
    gates[1].resolve(title('a')); await second; ui.view.selectCategory('failed'); redraw(ui); const firstStillDisabled = action(ui, 'retry', 'a').attrs.enabled[0];
    gates[0].resolve(title('a')); await first; const disk = cold(b); ui.view.onPageHide();
    check(() => { assert.equal(sameDisabled, false); assert.equal(secondEnabled, true); assert.equal(firstStillDisabled, false); assert.equal(reads, 2); assert.deepEqual(disk.map(r => r.mediaSourceId).sort(), ['one', 'two']); assert.ok(disk.every(r => r.state === 'downloading')); assert.equal(b.made.length, 4); });
  });
  test(label + ' slow stop allows another stop and cannot be duplicated', async check => {
    const gate = h.deferred(); let stops = 0;
    const b = rig(agent, { remove: async id => { stops++; if (id === '1') await gate.promise; } });
    const a = await create(b, 'a', 'one', 'downloading'); await create(b, 'b', 'one', 'downloading');
    if (!agent) b.made.forEach(t => { t.delete = async () => { stops++; if (t.tid === '1') await gate.promise; return true; }; });
    const ui = page('active'); invoke(action(ui, 'stop_download', 'a')); const first = confirm(ui)(); await settle(); redraw(ui);
    const sameDisabled = action(ui, 'stop_download', 'a').attrs.enabled[0]; const dialogs = ui.events.filter(e => e[0] === 'customDialog').length; invoke(action(ui, 'stop_download', 'a')); const duplicateDialogs = ui.events.filter(e => e[0] === 'customDialog').length;
    const otherEnabled = action(ui, 'stop_download', 'b').attrs.enabled[0]; invoke(action(ui, 'stop_download', 'b')); await confirm(ui)(); redraw(ui); const stillDisabled = action(ui, 'stop_download', 'a').attrs.enabled[0]; const during = cold(b).map(r => r.id);
    gate.resolve(); await first; ui.view.onPageHide();
    check(() => { assert.equal(sameDisabled, false); assert.equal(otherEnabled, true); assert.equal(stillDisabled, false); assert.equal(duplicateDialogs, dialogs); assert.deepEqual(during, ['a']); assert.equal(stops, 2); assert.equal(A.downloads.length, 0); assert.equal(cold(b).length, 0); assert.ok(!fs.existsSync(a.path)); });
  });
  test(label + ' subtitle-only retry leaves another completed version removable', async check => {
    const gate = h.deferred(); let hold = false;
    const b = rig(agent, { playbackInfo: id => hold && id === 'a' ? gate.promise : info() });
    const a = await create(b, 'a', 'one', 'complete'); const other = await create(b, 'b', 'one', 'complete'); a.subtitleState = 'failed'; b.local.saveDownloads(A.downloads); hold = true;
    const ui = page('complete'), pending = invoke(action(ui, 'retry_subtitles', 'a')); await settle(); redraw(ui);
    const sameDisabled = action(ui, 'remove_download', 'a').attrs.enabled[0], otherEnabled = action(ui, 'remove_download', 'b').attrs.enabled[0];
    invoke(action(ui, 'remove_download', 'b')); if (otherEnabled) await confirm(ui)(); gate.resolve(info()); await pending;
    // A response that omitted the list cannot clear the failure. An explicit empty list can.
    const before = [a.subtitleState, cold(b)[0].subtitleState];
    const confirmed = info(); confirmed.MediaSources[0].MediaStreams = [];
    b.client.playbackInfo = async () => confirmed;
    redraw(ui); const retry = action(ui, 'retry_subtitles', 'a');
    await invoke(retry); ui.view.onPageHide();
    check(() => {
      assert.equal(sameDisabled, false); assert.equal(otherEnabled, true); assert.ok(fs.existsSync(a.path)); assert.ok(!fs.existsSync(other.path));
      assert.deepEqual(cold(b).map(r => r.id), ['a']); assert.deepEqual(before, ['failed', 'failed']); assert.equal(retry.attrs.enabled[0], true);
      assert.equal(a.subtitleState, 'ready'); assert.equal(cold(b)[0].subtitleState, 'ready');
    });
  });
}

for (const agent of [false, true]) {
  const label = agent ? 'persistent' : 'legacy';
  for (const tab of ['failed', 'complete', 'active']) test(label + ' retry keeps selected tab ' + tab, async check => {
    const gate = h.deferred();
    const b = rig(agent, { detail: id => id === 'a' ? gate.promise : title(id) });
    await create(b, 'a'); await create(b, 'b'); await create(b, 'c', 'one', 'complete');
    const ui = page(), pending = invoke(action(ui, 'retry', 'a'));
    await settle();
    if (tab !== 'failed') ui.view.selectCategory(tab);
    gate.resolve(title('a')); await pending; redraw(ui);
    const ids = ui.view.visibleRows().map(row => row.records[0].id);
    const counts = ['active', 'failed', 'complete'].map(c => ui.view.categoryCount(c));
    ui.view.onPageHide();
    check(() => {
      assert.equal(ui.view.category, tab);
      assert.deepEqual(ids, [tab === 'failed' ? 'b' : tab === 'complete' ? 'c' : 'a']);
      assert.deepEqual(counts, [1, 1, 1]);
      assert.equal(cold(b).find(r => r.id === 'a').state, 'downloading');
    });
  });
  test(label + ' late retry error respects newer tab feedback', async check => {
    const gate = h.deferred();
    const b = rig(agent, { detail: () => gate.promise });
    await create(b, 'a'); const ui = page(), pending = invoke(action(ui, 'retry', 'a'));
    await settle(); ui.view.selectCategory('complete'); ui.view.message = 'New feedback';
    gate.reject(Error('network_failed')); await pending; ui.view.onPageHide();
    check(() => {
      assert.equal(ui.view.message, 'New feedback'); assert.equal(ui.view.category, 'complete');
      assert.equal(ui.view.changing.length, 0); assert.equal(cold(b)[0].state, 'failed');
    });
  });
  for (const change of ['other tab', 'return to tab', 'page return', 'relock', 'task replaced']) test(label + ' retry button expires after ' + change, async check => {
    let reads = 0;
    const b = rig(agent, { detail: id => { reads++; return title(id); } });
    const r = await create(b, 'a'), ui = page(), retry = action(ui, 'retry', 'a');
    const key = ui.view.rowKey(ui.view.visibleRows()[0]);
    if (change === 'page return') { ui.view.onPageHide(); ui.view.onPageShow(); }
    else if (change === 'relock') { ui.view.locked = true; ui.view.invalidateTaskActions(); ui.view.locked = false; }
    else if (change === 'task replaced') {
      if (agent) r.agentId = '200'; else r.taskId = 200;
      A.notifyDownloads();
    } else {
      ui.view.selectCategory('complete');
      if (change === 'return to tab') ui.view.selectCategory('failed');
    }
    await invoke(retry);
    const stale = [reads, b.made.length, r.state];
    if (change === 'other tab') ui.view.selectCategory('failed');
    const fresh = ui.view.visibleRows()[0];
    const updated = fresh && ui.view.rowKey(fresh);
    if (fresh) await invoke(action(redraw(ui), 'retry', 'a'));
    ui.view.onPageHide();
    check(() => {
      assert.deepEqual(stale, [0, 1, 'failed']);
      assert.notEqual(updated, key);
      assert.equal(reads, 1); assert.equal(b.made.length, 2);
      assert.equal(cold(b)[0].state, 'downloading');
    });
  });
  for (const fault of ['hidden', 'PIN', 'permit', 'account']) test(label + ' pending retry cannot publish late page feedback after ' + fault, async check => {
    const gate = h.deferred(); const b = rig(agent, { detail: () => gate.promise }); await create(b, 'a'); const ui = page(), op = invoke(action(ui, 'retry', 'a'));
    await settle(); if (fault === 'hidden') ui.view.onPageHide(); if (fault === 'PIN') ui.view.locked = true; if (fault === 'permit') AppLock.locked = true;
    const oldBytes = fs.readFileSync(b.local.directory + '/downloads.json', 'utf8'); if (fault === 'account') h.activate('other');
    ui.view.message = 'Current feedback'; gate.reject(Error('network_failed')); await op; const message = ui.view.message, category = ui.view.category;
    const unchanged = fs.readFileSync(b.local.directory + '/downloads.json', 'utf8') === oldBytes; AppLock.locked = false; ui.view.onPageHide();
    check(() => { assert.equal(message, 'Current feedback'); assert.equal(category, 'failed'); assert.equal(unchanged, true); if (fault === 'account') assert.equal(A.downloads.length, 0); });
  });
  for (const fault of ['hidden', 'PIN', 'permit', 'account', 'removed', 'navigation-busy']) test(label + ' captured task callback rejects ' + fault + ' without starting metadata', async check => {
    let reads = 0; const b = rig(agent, { detail: id => { reads++; return title(id); } }); const a = await create(b, 'a'); const ui = page(), callback = action(ui, 'retry', 'a');
    if (fault === 'hidden') ui.view.onPageHide(); if (fault === 'PIN') ui.view.locked = true; if (fault === 'permit') AppLock.locked = true;
    if (fault === 'account') h.activate('other'); if (fault === 'removed') A.downloads = []; if (fault === 'navigation-busy') ui.view.busy = true;
    await invoke(callback); const made = b.made.length; AppLock.locked = false; ui.view.onPageHide();
    check(() => { assert.equal(reads, 0); assert.equal(made, 1); assert.equal(ui.view.message, ''); assert.equal(a.state, 'failed'); });
  });
  test(label + ' hide and return retain only the pending task exclusion until it settles', async check => {
    const gate = h.deferred(); let reads = 0; const b = rig(agent, { detail: id => { reads++; return id === 'a' ? gate.promise : title(id); } });
    await create(b, 'a'); await create(b, 'b'); const ui = page(), op = invoke(action(ui, 'retry', 'a')); await settle(); ui.view.onPageHide(); ui.view.onPageShow(); redraw(ui);
    const held = action(ui, 'retry', 'a').attrs.enabled[0], other = action(ui, 'retry', 'b').attrs.enabled[0]; await invoke(action(ui, 'retry', 'a'));
    gate.reject(Error('network_failed')); await op; redraw(ui); const released = action(ui, 'retry', 'a').attrs.enabled[0], message = ui.view.message; ui.view.onPageHide();
    check(() => { assert.equal(held, false); assert.equal(other, true); assert.equal(reads, 1); assert.equal(released, true); assert.equal(message, ''); });
  });
  test(label + ' task settlement cannot release an unrelated pending navigation', async check => {
    const metadata = h.deferred(), navigation = h.deferred(); let navigations = 0;
    const b = rig(agent, { detail: id => id === 'a' ? metadata.promise : title(id) }); await create(b, 'a'); await create(b, 'b', 'one', 'complete');
    const ui = page('failed', 1, { router: { getParams: () => ({}), back() {}, pushUrl: async () => { navigations++; await navigation.promise; } } });
    const retry = invoke(action(ui, 'retry', 'a')); await settle(); ui.view.selectCategory('complete'); redraw(ui); const enabled = action(ui, 'media_detail', 'b').attrs.enabled[0]; const route = invoke(action(ui, 'media_detail', 'b')); await settle();
    metadata.resolve(title('a')); await retry; const held = ui.view.busy; navigation.resolve(); await route; const released = ui.view.busy; ui.view.onPageHide();
    check(() => { assert.equal(enabled, true); assert.equal(navigations, 1); assert.equal(held, true); assert.equal(released, false); });
  });
  test(label + ' one retry failure releases itself and leaves the other task excluded', async check => {
    const gates = [h.deferred(), h.deferred()]; let reads = 0; const b = rig(agent, { detail: () => gates[reads++].promise });
    await create(b, 'a'); await create(b, 'b'); const ui = page(), first = invoke(action(ui, 'retry', 'a')); await settle(); redraw(ui); const second = invoke(action(ui, 'retry', 'b')); await settle();
    gates[0].reject(Error('network_failed')); await first; redraw(ui); const firstEnabled = action(ui, 'retry', 'a').attrs.enabled[0], secondEnabled = action(ui, 'retry', 'b').attrs.enabled[0], failure = ui.view.message;
    gates[1].resolve(title('b')); await second; ui.view.onPageHide();
    check(() => { assert.equal(firstEnabled, true); assert.equal(secondEnabled, false); assert.equal(failure, 'network_failed'); assert.equal(reads, 2); assert.equal(cold(b).find(r => r.id === 'a').state, 'failed'); assert.equal(cold(b).find(r => r.id === 'b').state, 'downloading'); });
  });
  test(label + ' failed stop cannot release another task or delete its own file', async check => {
    const gate = h.deferred(); const b = rig(agent, { remove: async id => { if (id === '1') throw Error('cancel_download_failed'); await gate.promise; } });
    const a = await create(b, 'a', 'one', 'downloading'); await create(b, 'b', 'one', 'downloading'); fs.writeFileSync(a.path, 'partial bytes');
    if (!agent) b.made.forEach(t => { t.delete = async () => { if (t.tid === '1') return false; await gate.promise; return true; }; });
    const ui = page('active'); invoke(action(ui, 'stop_download', 'b')); const pending = confirm(ui)(); await settle(); redraw(ui);
    invoke(action(ui, 'stop_download', 'a')); await confirm(ui)(); redraw(ui); const first = action(ui, 'stop_download', 'a').attrs.enabled[0], other = action(ui, 'stop_download', 'b').attrs.enabled[0], message = ui.view.message;
    gate.resolve(); await pending; ui.view.onPageHide();
    check(() => { assert.equal(first, true); assert.equal(other, false); assert.equal(message, 'cancel_download_failed'); assert.ok(fs.existsSync(a.path)); assert.deepEqual(cold(b).map(r => r.id), ['a']); });
  });
}
test('persistent replacement file for the same version stays excluded until retry task creation settles', async check => {
  const created = h.deferred(), gate = h.deferred(); let held = false;
  const b = rig(true, {
    create: async () => { if (held) await created.promise; },
    start: async () => { if (held) await gate.promise; }
  });
  const old = await create(b, 'a'); await create(b, 'b'); const ui = page(); held = true; const pending = invoke(action(ui, 'retry', 'a')); await settle();
  // Before create returns, even unrelated saves and a page restart must retain the original row.
  assert.equal(A.downloads.find(r => r.id === 'a'), old);
  assert.equal(cold(b).find(r => r.id === 'a').path, old.path);
  ui.view.onPageHide(); ui.view.onPageShow(); ui.view.selectCategory('failed'); redraw(ui);
  assert.equal(action(ui, 'retry', 'a').attrs.enabled[0], false);
  assert.equal(action(ui, 'retry', 'b').attrs.enabled[0], true);
  created.resolve(); await settle();
  // Once the platform ID is saved, the replacement stays protected until start returns.
  const replacement = A.downloads.find(r => r.id === 'a'); assert.ok(replacement && replacement !== old && replacement.path !== old.path);
  ui.view.onPageHide(); ui.view.onPageShow(); ui.view.selectCategory('active'); redraw(ui); const sameEnabled = action(ui, 'stop_download', 'a').attrs.enabled[0], dialogs = ui.events.length; invoke(action(ui, 'stop_download', 'a')); const afterDialogs = ui.events.length;
  ui.view.selectCategory('failed'); redraw(ui); const otherEnabled = action(ui, 'retry', 'b').attrs.enabled[0]; gate.resolve(); await pending; ui.view.selectCategory('active'); redraw(ui); const released = action(ui, 'stop_download', 'a').attrs.enabled[0]; ui.view.onPageHide();
  check(() => { assert.equal(sameEnabled, false); assert.equal(afterDialogs, dialogs); assert.equal(otherEnabled, true); assert.equal(released, true); assert.equal(b.made.length, 3); assert.equal(cold(b).find(r => r.id === 'a').path, replacement.path); });
});


for (const agent of [false, true]) {
  const label = agent ? 'persistent' : 'legacy';
  test(label + ' progress refresh preserves row action identity and updates the original status builder', async check => {
    const b = rig(agent); const record = await create(b, 'a', 'one', 'downloading'); const ui = page('active'); const key = ui.view.rowKey(ui.view.visibleRows()[0]), stop = action(ui, 'stop_download', 'a');
    const clock = Date.now, now = clock(); Date.now = () => now + 5000;
    try { await b.emit(b.made[0], 'progress', 50); } finally { Date.now = clock; }
    const updatedKey = ui.view.rowKey(ui.view.visibleRows()[0]); redraw(ui); const progress = flat(ui.roots).find(n => n.type === 'Progress').args[0].value;
    invoke(stop); const dialogs = ui.events.filter(e => e[0] === 'customDialog').length; if (dialogs) await confirm(ui)(); ui.view.onPageHide();
    check(() => { assert.equal(updatedKey, key); assert.equal(progress, 50); assert.equal(dialogs, 1); assert.equal(A.downloads.length, 0); assert.equal(cold(b).length, 0); assert.equal(ui.view.recordOwners.size, 0); assert.equal(ui.view.recordVersions.size, 0); });
  });
  test(label + ' identical restored record renews the action owner while stale events and callbacks stay inert', async check => {
    const b = rig(agent); const original = await create(b, 'a', 'one', 'downloading'); const ui = page('active'), old = action(ui, 'stop_download', 'a'), oldKey = ui.view.rowKey(ui.view.visibleRows()[0]);
    const restored = { ...original }; A.downloads = [restored]; b.local.saveDownloads(A.downloads); A.notifyDownloads(); const freshKey = ui.view.rowKey(ui.view.visibleRows()[0]); invoke(old); const staleDialogs = ui.events.filter(e => e[0] === 'customDialog').length;
    await b.emit(b.made[0], 'progress', 75); const unchanged = cold(b)[0].progress; redraw(ui); invoke(action(ui, 'stop_download', 'a')); await confirm(ui)(); ui.view.onPageHide();
    check(() => { assert.notEqual(freshKey, oldKey); assert.equal(staleDialogs, 0); assert.equal(unchanged, 0); assert.equal(A.downloads.length, 0); assert.equal(cold(b).length, 0); });
  });
}

f.run(tests, 'download task independence').catch(error => { console.error(error); process.exitCode = 1; });
