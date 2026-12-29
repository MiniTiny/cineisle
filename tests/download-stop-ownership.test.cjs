// SDK dialog callbacks and original AppService, with isolated disk and simulated transfer APIs.
const f = require('./download-contract-fixture.cjs');
const { assert, h, A, fs, item, backend, settle, LocalStore } = f;
const { render, button } = require('./brand-forms.test.cjs');
const { AppLock } = h.load('service/AppLock.ets');
const base = require('../entry/src/main/resources/base/element/string.json').string;
const key = res => base[res?.id - 1]?.name;
const tests = [], test = (name, action) => tests.push({ name, action });
const media = id => item(id, { MediaSources: [{ Id: 'source', Name: 'HD', Size: 100 }] });
function page(name, record) {
  const ui = render(name, { appService: A, appLock: AppLock, records: A.downloads, downloads: A.downloads,
    mode: 'downloads', category: 'active', visible: true, locked: false, loaded: true, ready: true, signedIn: true,
    busy: false, pageClient: A.client, client: A.client, item: media(record.id), downloadSources: media(record.id).MediaSources,
    sourceId: 'source' });
  if (name === 'Downloads') ui.view.client = A.client;
  return ui;
}
function open(ui, label = 'stop_download') {
  const control = button(ui, label);
  assert.ok(control, label);
  control.attrs.onClick[0]();
  const [kind, dialog] = ui.events.findLast(e => e[0] === 'dialog' || e[0] === 'customDialog');
  assert.equal(kind, 'customDialog');
  const { title, actions } = dialog.data;
  return { title, primaryButton: actions[0], secondaryButton: actions[1], data: dialog.data };
}
async function create(agent) {
  const b = backend(agent);
  await A.download(media('demo'), 'source');
  const rec = A.downloads[0], task = b.made[0];
  const finish = () => b.emit(task, agent ? 'completed' : 'complete', 100);
  return { b, rec, task, finish };
}
const cold = b => new LocalStore(h.context, b.client.session).downloads();
function preserved(b, rec) {
  assert.ok(A.downloads.includes(rec));
  assert.equal(rec.state, 'complete');
  assert.equal(cold(b).find(r => r.path === rec.path)?.state, 'complete');
  assert.equal(fs.readFileSync(rec.path, 'utf8'), 'video');
}
for (const agent of [false, true]) {
  const label = agent ? 'persistent ' : 'legacy ';
  for (const name of ['Detail', 'Downloads', 'Index']) {
    test(label + name + ' completion before confirmation preserves the file and cold record', async check => {
      const { b, rec, finish } = await create(agent);
      const ui = page(name, rec), prompt = open(ui);
      await finish();
      await prompt.secondaryButton.action();
      await settle();
      check(() => {
        assert.equal(key(prompt.title), 'stop_download');
        assert.equal(key(prompt.secondaryButton.value), 'stop_download');
        assert.equal(key(prompt.primaryButton.value), 'cancel');
        assert.equal(b.removed.length, 0);
        preserved(b, rec);
      });
    });
    test(label + name + ' cancellation invalidates late approval', async check => {
      const { b, rec } = await create(agent);
      const prompt = open(page(name, rec));
      prompt.primaryButton.action();
      await prompt.secondaryButton.action();
      check(() => { assert.ok(A.downloads.includes(rec)); assert.equal(b.removed.length, 0); assert.equal(cold(b).length, 1); });
    });
    test(label + name + ' ordinary progress still permits exactly one stop', async check => {
      const { b, rec, task } = await create(agent);
      const prompt = open(page(name, rec));
      await b.emit(task, 'progress', 35);
      await A.pollDownloads();
      await prompt.secondaryButton.action();
      await prompt.secondaryButton.action();
      check(() => { assert.equal(b.removed.length, 1); assert.equal(A.downloads.length, 0); assert.equal(cold(b).length, 0); });
    });
  }
  for (const name of ['Downloads', 'Index']) {
    test(label + name + ' retires a stop prompt on completion but not progress', async check => {
      const { b, rec, task, finish } = await create(agent);
      const ui = page(name, rec);
      if (name === 'Index') { ui.view.discoveryVisible = true; ui.view.observeDownloads(); }
      const update = () => name === 'Index' ? ui.view.downloadChanged() : ui.view.updateRecords();
      const closed = () => ui.events.filter(e => e[0] === 'closeCustomDialog').length;
      const stale = button(ui, 'stop_download').attrs.onClick[0], prompt = open(ui);
      await b.emit(task, 'progress', 35); await A.pollDownloads(); update(); await settle();
      const progress = closed();
      await finish(); update(); await settle(); stale(); await prompt.secondaryButton.action();
      check(() => {
        assert.equal(progress, 0); assert.equal(closed(), 1);
        assert.equal(ui.events.filter(e => e[0] === 'customDialog').length, 1);
        preserved(b, rec);
      });
    });
  }
  test(label + ' old stop control cannot open a removal prompt after completion', async check => {
    const { b, rec, finish } = await create(agent);
    const ui = page('Detail', rec);
    const stale = button(ui, 'stop_download').attrs.onClick[0];
    await finish();
    ui.view.updateDownload();
    stale();
    check(() => {
      assert.equal(ui.events.some(e => e[0] === 'customDialog' || e[0] === 'dialog'), false);
      preserved(b, rec);
    });
  });
  test(label + ' replacement with identical fields needs a new stop control', async check => {
    const { b, rec } = await create(agent);
    const ui = page('Detail', rec);
    const stale = button(ui, 'stop_download').attrs.onClick[0];
    A.downloads = [{ ...rec }];
    ui.view.updateDownload();
    stale();
    const stalePrompt = ui.events.some(e => e[0] === 'customDialog' || e[0] === 'dialog');
    ui.roots.length = 0; ui.view.initialRender();
    open(ui).primaryButton.action();
    check(() => {
      assert.equal(stalePrompt, false);
      assert.equal(b.removed.length, 0);
      assert.equal(cold(b).length, 1);
    });
  });
  for (const name of ['Detail', 'Downloads', 'Index']) for (const action of ['stop_download', 'remove_download']) {
    for (const reason of ['renewal', 'background', 'outside', 'closing']) test(label + name + ' ' + action + ' rejects ' + reason, async check => {
      const { b, rec, finish } = await create(agent);
      if (action === 'remove_download') await finish();
      const ui = page(name, rec);
      if (action === 'remove_download' && name === 'Downloads') {
        ui.view.selectCategory('complete');
        ui.roots.length = 0; ui.view.initialRender();
      }
      const prompt = open(ui, action);
      if (reason === 'renewal') A.client.session.token = 'renewed';
      if (reason === 'outside') prompt.data.release();
      if (reason === 'closing') prompt.data.choose(1);
      if (reason === 'background' || reason === 'closing') { AppLock.background(); AppLock.foreground(); }
      await settle();
      await prompt.secondaryButton.action();
      check(() => {
        if (reason === 'background' || reason === 'closing') {
          assert.equal(ui.events.filter(e => e[0] === 'closeCustomDialog').length, 1);
        }
        assert.equal(b.removed.length, 0);
        assert.equal(cold(b).length, 1);
        if (action === 'remove_download') preserved(b, rec);
      });
    });
  }
  test(label + ' completion while waiting for cancellation preserves video and companion file', async check => {
    const { b, rec, task, finish } = await create(agent);
    const gate = h.deferred(), started = h.deferred();
    const pending = () => { started.resolve(); return gate.promise; };
    if (agent) f.api.agent.remove = pending;
    else task.delete = pending;
    const action = open(page('Detail', rec)).secondaryButton.action();
    await started.promise;
    await finish();
    const path = rec.path + '.srt';
    fs.writeFileSync(path, 'subtitle');
    rec.subtitles = [{ path, index: 1, state: 'ready' }];
    gate.resolve(true);
    await action;
    check(() => { preserved(b, rec); assert.equal(fs.readFileSync(path, 'utf8'), 'subtitle'); });
  });
  test(label + ' confirmation after completion explicitly removes the finished download', async check => {
    const { b, rec, finish } = await create(agent);
    const ui = page('Detail', rec), stale = open(ui);
    await finish();
    ui.view.updateDownload();
    ui.roots.length = 0; ui.view.initialRender();
    const fresh = open(ui, 'remove_download');
    await stale.secondaryButton.action();
    const exists = fs.existsSync(rec.path);
    await fresh.secondaryButton.action();
    check(() => {
      assert.ok(exists); assert.equal(key(fresh.title), 'remove_download'); assert.equal(key(fresh.secondaryButton.value), 'remove');
      assert.equal(fs.existsSync(rec.path), false); assert.equal(cold(b).length, 0); assert.equal(A.downloads.length, 0);
    });
  });
  for (const field of ['path', 'mediaSourceId', 'fileId', agent ? 'agentId' : 'taskId']) {
    test(label + ' changed ' + field + ' cannot inherit permission', async check => {
      const { b, rec } = await create(agent);
      if (!agent) await A.pollDownloads();
      const prompt = open(page('Detail', rec));
      const original = rec[field];
      rec[field] = field === 'taskId' ? 123 : original + '2';
      await prompt.secondaryButton.action();
      rec[field] = original;
      check(() => { assert.equal(b.removed.length, 0); assert.ok(A.downloads.includes(rec)); assert.equal(cold(b).length, 1); });
    });
  }
  for (const reason of ['replacement', 'lock', 'category']) {
    test(label + ' download list invalidates old dialog on ' + reason, async check => {
      const { b, rec } = await create(agent);
      const ui = page('Downloads', rec), prompt = open(ui);
      if (reason === 'replacement') open(ui);
      if (reason === 'lock') { ui.view.locked = true; ui.view.invalidateRemoval(); ui.view.locked = false; }
      if (reason === 'category') { ui.view.selectCategory('failed'); ui.view.selectCategory('active'); }
      await prompt.secondaryButton.action();
      check(() => { assert.equal(b.removed.length, 0); assert.ok(A.downloads.includes(rec)); });
    });
  }
  test(label + ' queued confirmation cannot cancel newly admitted transfer', async check => {
    const b = backend(agent);
    await A.batchDownload(Array.from({ length: 5 }, (_, i) => media('demo' + i)), 'source');
    const queued = A.downloads.find(r => r.state === 'queued');
    const prompt = open(page('Detail', queued));
    await A.removeDownload(A.downloads.find(r => r.state === 'downloading'));
    await settle();
    await prompt.secondaryButton.action();
    check(() => {
      assert.equal(b.removed.length, 1); assert.equal(b.made.length, 5);
      assert.equal(A.downloads.find(r => r.id === queued.id).state, 'downloading');
    });
  });
  test(label + ' replacement during platform cancellation retains new task ownership', async check => {
    const { b, rec, task } = await create(agent), gate = h.deferred();
    if (agent) f.api.agent.remove = () => gate.promise;
    else task.delete = () => gate.promise;
    const action = A.removeDownload(rec);
    const replacement = { ...task };
    if (agent) rec.agentId = 'replacement';
    else A.tasks.set(rec.path, replacement);
    gate.resolve(true);
    const error = await action.then(() => undefined, e => e.message);
    check(() => {
      assert.equal(error, 'cancel_download_failed'); assert.ok(A.downloads.includes(rec));
      if (!agent) assert.equal(A.tasks.get(rec.path), replacement);
    });
  });
  for (const fail of [false, true]) test(label + ' retry cannot replace a completed record on metadata ' + (fail ? 'failure' : 'success'), async check => {
    const { b, rec } = await create(agent);
    rec.state = 'failed';
    const gate = h.deferred();
    b.client.playbackInfo = () => gate.promise;
    const pending = A.retryDownload(rec).then(() => undefined, e => e.message);
    await settle();
    rec.state = 'complete'; fs.writeFileSync(rec.path, 'video'); b.local.saveDownloads(A.downloads);
    if (fail) gate.reject(new Error('metadata_failure'));
    else gate.resolve(media('demo'));
    const error = await pending;
    check(() => { assert.equal(error, fail ? 'metadata_failure' : 'download_exists'); preserved(b, rec); assert.equal(b.made.length, 1); });
  });
}
f.run(tests, 'download stop ownership').catch(error => { console.error(error); process.exitCode = 1; });
