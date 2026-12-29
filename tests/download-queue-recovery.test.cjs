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

function finishWithoutWriting(task, agent) {
  if (agent) task.handlers.completed({ state: 64, processed: 100, sizes: [100] });
  else task.handlers.complete();
}

for (const agent of [false, true]) {
  const name = agent ? 'agent' : 'legacy';
  for (const source of ['event', 'poll']) for (const destination of ['absent', 'directory', 'empty', 'unreadable']) {
    test(name + ' completed ' + source + ' with ' + destination + ' video releases one slot', async check => {
      const b = await batch(agent, terminal(true), 6);
      const first = byId('m0'), task = b.made[0];
      const stat = f.io.statSync;
      if (destination === 'directory') fs.mkdirSync(first.path);
      if (destination === 'empty') fs.writeFileSync(first.path, '');
      if (destination === 'unreadable') {
        fs.writeFileSync(first.path, 'keep');
        f.io.statSync = path => {
          if (path === first.path) throw Error('private storage diagnostics');
          return stat(path);
        };
      }
      try {
        if (source === 'event') finishWithoutWriting(task, agent);
        else await A.pollDownloads();
        await settle();
      } finally { f.io.statSync = stat; }
      await b.emit(task, 'progress', 80);
      const saved = b.local.downloads().find(row => row.id === first.id);
      const expected = destination === 'unreadable' ? 'failed' : 'missing';
      check(() => {
        checkNext(b, expected);
        assert.equal(byId('m5').state, 'queued');
        assert.equal(saved.state, expected); assert.equal(first.progress, 0); assert.equal(saved.progress, 0);
        assert.equal(saved.activity, undefined); assert.equal(saved.mediaSourceId, 'source');
        assert.equal(saved.failureKind, destination === 'unreadable' ? 'storage' : undefined);
        assert.ok(!JSON.stringify(saved).includes('private storage diagnostics'));
        assert.throws(() => A.downloadPlayback(first), /next_not_downloaded/);
        if (destination === 'unreadable') assert.equal(fs.readFileSync(first.path, 'utf8'), 'keep');
        if (destination === 'directory') assert.ok(fs.statSync(first.path).isDirectory());
        if (destination === 'empty') assert.equal(fs.statSync(first.path).size, 0);
      });
    });
  }
  test(name + ' failed completion index write keeps the slot until the next successful poll', async check => {
    const b = await batch(agent, terminal(true));
    const first = byId('m0'), task = b.made[0], before = JSON.stringify(first);
    const save = b.local.saveDownloads;
    b.local.saveDownloads = () => { throw Error('disk_full'); };
    try { finishWithoutWriting(task, agent); } finally { b.local.saveDownloads = save; }
    await settle();
    const after = [JSON.stringify(first), byId('m4').state, b.made.length];
    await A.pollDownloads(); await settle();
    check(() => {
      assert.deepEqual(after, [before, 'queued', 4]);
      checkNext(b, 'missing');
      assert.equal(b.local.downloads().find(r => r.id === first.id).state, 'missing');
    });
  });
  test(name + ' a failed error callback write can settle on a later status read', async check => {
    const b = await batch(agent, terminal(false));
    const task = b.made[0], save = b.local.saveDownloads;
    b.local.saveDownloads = () => { throw Error('disk_full'); };
    try { await b.emit(task, agent ? 'failed' : 'fail'); } finally { b.local.saveDownloads = save; }
    const before = [byId('m0').state, byId('m4').state, b.made.length];
    await A.pollDownloads(); await settle();
    check(() => { assert.deepEqual(before, ['downloading', 'queued', 4]); checkNext(b, 'failed'); });
  });
  test(name + ' completion listener failure cannot strand the next transfer', async check => {
    const b = await batch(agent);
    const listener = () => {
      if (byId('m0')?.state !== 'missing') return;
      A.unsubscribeDownloads(listener);
      throw Error('page already disposed');
    };
    A.subscribeDownloads(listener);
    try { finishWithoutWriting(b.made[0], agent); await settle(); }
    finally { A.unsubscribeDownloads(listener); }
    check(() => { checkNext(b, 'missing'); });
  });
  test(name + ' completion listener changing account cannot wake its replacement queue', async check => {
    const b = await batch(agent);
    let reads = 0;
    const listener = () => {
      if (byId('m0')?.state !== 'missing') return;
      A.unsubscribeDownloads(listener);
      const next = h.activate('other');
      next.detail = async id => { reads++; return item(id); };
      A.downloads = [f.record({ id: 'other', item: item('other'), state: 'queued' })];
    };
    A.subscribeDownloads(listener);
    try { finishWithoutWriting(b.made[0], agent); await settle(); }
    finally { A.unsubscribeDownloads(listener); }
    check(() => {
      assert.equal(reads, 0); assert.equal(byId('other').state, 'queued');
      assert.equal(b.made.length, 4); assert.equal(b.local.downloads().find(r => r.id === 'm0').state, 'missing');
    });
  });
  test(name + ' cold completed path replaced by a directory is retryable without touching its contents', async check => {
    const b = backend(agent);
    await A.download(item());
    const original = byId('movie');
    await b.emit(b.made[0], agent ? 'completed' : 'complete');
    const path = original.path;
    fs.unlinkSync(path); fs.mkdirSync(path); fs.writeFileSync(path + '/other', 'keep');
    const playback = await f.observe(A.playback(item(), 'source', true));
    const client = h.activate();
    Object.assign(client, { detail: b.client.detail, playbackInfo: b.client.playbackInfo, stream: b.client.stream });
    const cold = byId('movie'), stored = A.local.downloads()[0];
    const result = await f.observe(A.retryDownload(cold));
    check(() => {
      assert.equal(playback.error?.message, 'next_not_downloaded');
      assert.equal(stored.state, 'missing'); assert.equal(stored.progress, 0);
      assert.equal(result.error, undefined); assert.equal(b.made.length, 2);
      assert.equal(A.downloads.length, 1); assert.equal(byId('movie').state, 'downloading');
      assert.equal(byId('movie').mediaSourceId, 'source'); assert.notEqual(byId('movie').path, path);
      assert.equal(fs.readFileSync(path + '/other', 'utf8'), 'keep');
    });
  });
}
test('cold agent success checks the destination before the queue resumes', async check => {
  const b = await batch(true, terminal(true));
  fs.mkdirSync(byId('m0').path);
  const client = h.activate();
  Object.assign(client, { detail: b.client.detail, playbackInfo: b.client.playbackInfo, stream: b.client.stream });
  await A.restoreDownloads(); await A.pumpDownloads(); await settle();
  check(() => { checkNext(b, 'missing'); assert.equal(byId('m0').progress, 0); });
});

for (const agent of [false, true]) {
  const name = agent ? 'agent' : 'legacy';
  for (const complete of [true, false]) test(name + ' terminal poll fills the slot without another event ' + complete, async check => {
    const b = await batch(agent, terminal(complete), 6);
    if (complete) fs.writeFileSync(byId('m0').path, 'video');
    await A.pollDownloads(); await settle();
    const started = b.made.length;
    await b.emit(b.made[0], 'progress', 10, 32);
    const afterLateProgress = byId('m0').state;
    await A.pollDownloads(); await settle();
    check(() => {
      assert.equal(started, 5); assert.equal(afterLateProgress, complete ? 'complete' : 'failed');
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
    const before = { created: b.made.length, queued: b.local.downloads().find(r => r.id === 'm4').state,
      active: active(), warning: A.downloadRefreshFailed, first: byId('m0').state };
    await A.pollDownloads(); await settle();
    check(() => {
      assert.deepEqual(before, { created: 4, queued: 'queued', active: 4, warning: true, first: 'downloading' });
      checkNext(b, 'failed');
      assert.equal(A.downloadRefreshFailed, false);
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
async function coldBatch(hooks) {
  const b = await batch(true, { ...hooks, getTask: async id => {
    await hooks.getTask?.(id);
    return b.made.find(task => task.tid === id);
  } });
  const client = h.activate();
  Object.assign(client, { detail: b.client.detail, playbackInfo: b.client.playbackInfo, stream: b.client.stream });
  const first = byId('m0');
  fs.writeFileSync(first.path, 'partial');
  await A.restoreDownloads(); await A.pumpDownloads();
  return { ...b, first, local: A.local };
}
function unavailable() { return Object.assign(Error('service unavailable'), { code: 13400003 }); }
for (const lookup of ['show', 'getTask']) {
  test('cold ' + lookup + ' can reconnect without releasing capacity or restarting the transfer', async check => {
    f.expectFailure(lookup === 'show' ? 'agent-show' : 'agent-getTask');
    let available = false, binds = 0;
    const b = await coldBatch({
      show: id => { if (!available && lookup === 'show' && id === '1') throw unavailable(); return running; },
      getTask: id => {
        if (id !== '1') return;
        if (!available && lookup === 'getTask') throw unavailable();
        binds++;
      }
    });
    const snapshot = () => [byId('m0').state, byId('m0').agentId, byId('m4').state, active(), b.made.length, A.downloadRefreshFailed];
    const first = snapshot(), cold = b.local.downloads().find(r => r.id === 'm0');
    await A.pollDownloads(); await settle();
    const second = snapshot(), bytes = fs.readFileSync(b.first.path, 'utf8');
    available = true;
    await A.pollDownloads(); await A.pollDownloads();
    const reconnected = snapshot();
    await b.emit(b.made[0], 'completed', 100);
    const final = snapshot();
    check(() => {
      assert.deepEqual(first, ['downloading', '1', 'queued', 4, 4, true]);
      assert.deepEqual(second, first); assert.equal(cold.state, 'downloading'); assert.equal(cold.agentId, '1');
      assert.equal(bytes, 'partial'); assert.equal(binds, 1);
      assert.deepEqual(reconnected, ['downloading', '1', 'queued', 4, 4, false]);
      assert.deepEqual(final, ['complete', '1', 'downloading', 4, 5, false]);
      assert.equal(b.events.filter(e => e === 'start').length, 5); assert.deepEqual(b.removed, []);
    });
  });
}
for (const missing of [false, true]) test('recovery refresh settles a previously unavailable transfer once ' + missing, async check => {
  f.expectFailure('agent-show');
  let first = true;
  const b = await coldBatch({ show: id => {
    if (id !== '1') return running;
    if (first) { first = false; throw unavailable(); }
    if (missing) throw Object.assign(Error('removed'), { code: 21900006 });
    return terminal(false).show(id);
  } });
  const before = b.made.length;
  await A.pollDownloads(); await settle(); await A.pollDownloads();
  check(() => {
    assert.equal(before, 4); checkNext(b, missing ? 'interrupted' : 'failed');
    assert.equal(A.downloadRefreshFailed, false);
    assert.equal(byId('m0').agentId, missing ? undefined : '1');
    assert.equal(fs.readFileSync(b.first.path, 'utf8'), 'partial');
  });
});
test('unavailable binding belongs only to the exact active store and task', async check => {
  f.expectFailure('agent-show');
  const b = await coldBatch({ show: id => { if (id === '1') throw unavailable(); return running; } });
  const activeWarning = A.downloadRefreshFailed;
  A.local = new f.LocalStore(h.context, A.client.session);
  const replaced = A.downloadRefreshFailed;
  A.local = b.local;
  b.first.agentId = 'another';
  check(() => { assert.equal(activeWarning, true); assert.equal(replaced, false); assert.equal(A.downloadRefreshFailed, false); });
});
test('unwritable reconnect keeps a missing task retryable until the index is saved', async check => {
  f.expectFailure('agent-show');
  let restoring = true;
  const b = await coldBatch({ show: id => {
    if (id !== '1') return running;
    if (restoring) throw unavailable();
    throw Object.assign(Error('removed'), { code: 21900006 });
  } });
  restoring = false;
  const save = b.local.saveDownloads;
  b.local.saveDownloads = () => { throw Error('disk_full'); };
  try { await A.pollDownloads(); } finally { b.local.saveDownloads = save; }
  const before = [byId('m0').state, byId('m0').agentId, b.made.length, A.downloadRefreshFailed];
  await A.pollDownloads(); await settle();
  check(() => {
    assert.deepEqual(before, ['downloading', '1', 4, true]);
    checkNext(b, 'interrupted'); assert.equal(A.downloadRefreshFailed, false);
    assert.equal(b.local.downloads().find(r => r.id === 'm0').agentId, undefined);
  });
});
for (const change of ['remove', 'account']) test('late reconnect never binds after ' + change, async check => {
  const gate = h.deferred();
  f.expectFailure('agent-getTask');
  let initial = true, entered = false;
  const b = await coldBatch({ getTask: async id => {
    if (id !== '1') return;
    if (initial) throw unavailable();
    entered = true; await gate.promise;
  } });
  initial = false;
  const poll = A.pollDownloads(); await settle();
  if (change === 'remove') await A.removeDownload(b.first);
  else h.activate('other');
  await settle();
  const disk = b.local.downloads(), binds = b.events.length;
  gate.resolve(); await poll; await settle();
  check(() => {
    assert.equal(entered, true); assert.equal(A.downloadRefreshFailed, false);
    assert.equal(b.events.length, binds); assert.deepEqual(b.local.downloads(), disk);
    if (change === 'remove') {
      assert.equal(byId('m0'), undefined); assert.equal(byId('m4').state, 'downloading');
      assert.deepEqual(b.removed, ['1']);
    } else {
      assert.equal(A.downloads.length, 0); assert.equal(b.made.length, 4);
    }
  });
});
f.run(tests, 'download queue recovery').catch(error => { console.error(error); process.exitCode = 1; });
