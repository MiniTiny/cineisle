// Exercise the real account queue and persistence with the two platform transfer adapters.
const f = require('./download-contract-fixture.cjs');
const { A, h, fs, assert, backend, item, settle } = f;
const tests = [], test = (name, action) => tests.push({ name, action });
const byId = id => A.downloads.find(r => r.id === id);
const active = () => A.downloads.filter(r => r.state === 'downloading').length;
const running = { progress: { state: 32, processed: 50, sizes: [100] } };
async function batch(agent, hooks = {}, count = 5) {
  const b = backend(agent, hooks);
  await A.batchDownload(Array.from({ length: count }, (_, i) => item('m' + i)));
  assert.equal(b.made.length, 4);
  assert.equal(byId('m4').state, 'queued');
  return b;
}
function terminal(complete) {
  return {
    show: id => id === '1' ? { progress: { state: complete ? 64 : 65, processed: 100, sizes: [100] } } : running,
    info: task => ({ status: task.tid === '1' ? (complete ? 8 : 9) : 0,
      downloadedBytes: 100, downloadTotalBytes: 100, downloadId: Number(task.tid) })
  };
}
function checkNext(b, state) {
  assert.equal(byId('m0').state, state);
  assert.equal(active(), 4);
  assert.equal(b.made.length, 5);
  assert.equal(byId('m4').state, 'downloading');
  assert.equal(b.local.downloads().find(r => r.id === 'm4').state, 'downloading');
}

for (const agent of [false, true]) {
  const name = agent ? 'agent' : 'legacy';
  for (const complete of [true, false]) test(name + ' terminal poll fills the slot without another event ' + complete, async check => {
    const b = await batch(agent, terminal(complete), 6);
    if (complete) fs.writeFileSync(byId('m0').path, 'video');
    await A.pollDownloads(); await settle();
    const started = b.made.length;
    await b.emit(b.made[0], 'progress', 10, 32);
    await A.pollDownloads(); await settle();
    check(() => {
      assert.equal(started, 5);
      checkNext(b, complete ? 'complete' : 'failed');
      assert.equal(byId('m5').state, 'queued');
    });
  });
  test(name + ' two slots use FIFO without waiting for the next lookup', async check => {
    const pending = h.deferred(), requests = [];
    const b = await batch(agent, {
      show: id => Number(id) <= 2 ? terminal(false).show('1') : running,
      info: task => terminal(false).info(Number(task.tid) <= 2 ? { tid: '1' } : task),
      detail: id => { requests.push(id); return id === 'm4' ? pending.promise : item(id); }
    }, 7);
    let done = false;
    const poll = A.pollDownloads().then(() => { done = true; });
    await settle();
    const before = { done, reads: requests.slice(4), active: active() };
    pending.resolve(item('m4')); await poll; await settle();
    check(() => {
      assert.deepEqual(before, { done: true, reads: ['m4'], active: 2 });
      assert.deepEqual(requests.slice(4), ['m4', 'm5']);
      assert.equal(active(), 4); assert.equal(b.made.length, 6);
      assert.equal(byId('m6').state, 'queued');
    });
  });
  test(name + ' newer task event wins over a delayed terminal poll', async check => {
    const gate = h.deferred();
    const b = await batch(agent, {
      show: id => id === '1' ? gate.promise : running,
      info: task => task.tid === '1' ? gate.promise : terminal(false).info(task)
    });
    const poll = A.pollDownloads(); await settle();
    await b.emit(b.made[0], 'progress', 65, 32);
    gate.resolve(agent ? terminal(false).show('1') : terminal(false).info(b.made[0]));
    await poll; await settle();
    check(() => {
      assert.equal(byId('m0').state, 'downloading'); assert.equal(byId('m0').progress, 0.65);
      assert.equal(byId('m4').state, 'queued'); assert.equal(b.made.length, 4);
    });
  });
  test(name + ' a failed terminal save does not publish a newly started task', async check => {
    const b = await batch(agent, terminal(false));
    const save = b.local.saveDownloads;
    b.local.saveDownloads = () => { throw Error('disk_full'); };
    try { await A.pollDownloads(); } finally { b.local.saveDownloads = save; }
    await settle();
    check(() => {
      assert.equal(b.made.length, 4);
      assert.equal(b.local.downloads().find(r => r.id === 'm4').state, 'queued');
    });
  });
  test(name + ' account change during the terminal notification cannot wake a foreign queue', async check => {
    const b = await batch(agent, terminal(false));
    let calls = 0;
    const listener = () => {
      if (byId('m0')?.state !== 'failed') return;
      A.unsubscribeDownloads(listener);
      const next = h.activate('other');
      next.detail = async id => { calls++; return item(id); };
      A.downloads = [{ id: 'other', item: item('other'), state: 'queued', path: 'owned-by-other' }];
    };
    A.subscribeDownloads(listener);
    try { await A.pollDownloads(); await settle(); } finally { A.unsubscribeDownloads(listener); }
    check(() => {
      assert.equal(A.client.session.userId, 'other'); assert.equal(calls, 0);
      assert.equal(byId('other').state, 'queued'); assert.equal(b.made.length, 4);
    });
  });
}

for (const complete of [true, false]) test('restored event fills exactly one slot ' + complete, async check => {
  const b = await batch(true, {}, 6);
  A.downloads = b.local.downloads();
  await A.restoreDownloads(); await A.pumpDownloads();
  const task = b.made.find(t => t.tid === byId('m0').agentId);
  await b.emit(task, complete ? 'completed' : 'failed', 100);
  await b.emit(task, 'progress', 20, 32);
  check(() => { checkNext(b, complete ? 'complete' : 'failed'); assert.equal(byId('m5').state, 'queued'); });
});
for (const missing of [true, false]) test('only a confirmed missing agent task releases its slot ' + missing, async check => {
  const b = await batch(true, { show: id => {
    if (id === '1') throw Object.assign(Error('status'), { code: missing ? 21900006 : 13400003 });
    return running;
  } });
  f.expectFailure('agent-show');
  await A.pollDownloads(); await settle();
  check(() => {
    if (missing) checkNext(b, 'interrupted');
    else {
      assert.equal(b.made.length, 4); assert.equal(byId('m0').state, 'downloading');
      assert.equal(byId('m4').state, 'queued'); assert.equal(A.downloadRefreshFailed, true);
    }
  });
});
f.run(tests, 'download queue recovery').catch(error => { console.error(error); process.exitCode = 1; });
