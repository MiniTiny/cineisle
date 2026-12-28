// Actual service serialization and isolated store; platform/transport alone are fixtures.
const f = require('./download-contract-fixture.cjs');
const { A, h, item, backend, settle, assert, observe } = f;
const tests = [], test = (name, action) => tests.push({ name, action });
const episode = id => item(id, { Type: 'Episode', SeriesId: 'series', ParentIndexNumber: 1, IndexNumber: Number(id.slice(1)) + 1 });
const active = () => A.downloads.filter(r => r.state === 'downloading');
const queued = () => A.downloads.filter(r => r.state === 'queued');
const info = () => ({ MediaSources: [{ Id: 'a', Name: 'A', Container: 'mp4', Size: 100 }, { Id: 'b', Name: 'B', Container: 'mp4', Size: 100 }] });
async function pending(agent, hooks = {}, count = 5) {
  const metadata = h.deferred(); let entered = false;
  const b = backend(agent, { ...hooks, detail: id => id === 'e4' ? (entered = true, metadata.promise) : episode(id) });
  assert.deepEqual(await A.batchDownload(Array.from({ length: count }, (_, n) => episode('e' + n)), 'b'), []);
  await b.emit(b.made[0], agent ? 'completed' : 'complete', 100);
  assert.equal(entered, true); assert.equal(active().length, 3); assert.equal(b.made.length, 4);
  return { ...b, metadata, waiting: queued()[0] };
}
for (const agent of [true, false]) {
  const label = agent ? 'persistent' : 'legacy';
  for (const phase of ['source', 'create']) {
    for (const cancel of [false, true]) test(label + ' waiting for ' + phase + (cancel ? ' allows cancellation' : ' survives overlapping saves'), async check => {
      const gate = h.deferred(); let entered = false;
      const wait = async () => { entered = true; await gate.promise; };
      const b = backend(agent, {
        detail: episode,
        playbackInfo: async id => { if (id === 'e1' && phase === 'source') await wait(); return info(); },
        create: async options => { if (options.url.includes('/e1/') && phase === 'create') await wait(); }
      });
      const pending = observe(A.batchDownload([episode('e0'), episode('e1')], 'b'));
      await settle();
      const waiting = queued().find(r => r.id === 'e1');
      await b.emit(b.made[0], agent ? 'completed' : 'complete', 100);
      const disk = b.local.downloads().find(r => r.id === 'e1');
      if (cancel && waiting) await A.removeDownload(waiting);
      if (!cancel) await A.batchDownload([episode('e1')], 'b');
      const stillWaiting = queued().find(r => r.id === 'e1');
      gate.resolve();
      const result = await pending;
      const final = b.local.downloads().filter(r => r.id === 'e1');
      check(() => {
        assert.ok(entered); assert.equal(result.error, undefined);
        assert.equal(disk?.state, 'queued'); assert.ok(waiting); assert.equal(waiting.path, disk.path);
        assert.equal(stillWaiting, cancel ? undefined : waiting);
        assert.deepEqual(final.map(r => [r.mediaSourceId, r.state]), cancel ? [] : [['b', 'downloading']]);
        assert.equal(b.made.length, cancel && phase === 'source' ? 1 : 2);
        assert.equal(b.removed.length, cancel && phase === 'create' ? 1 : 0);
        assert.equal(A.downloads.length, cancel ? 1 : 2);
      });
    });
  }
  for (const failure of agent ? ['save', 'start'] : ['save']) {
    test(label + ' failed ' + failure + ' during handoff keeps one retryable failure', async check => {
      let injected = false;
      const b = backend(agent, { detail: episode, playbackInfo: info, start: async () => {
        if (!injected && failure === 'start') { injected = true; throw Error('rejected'); }
      } });
      if (failure === 'start') f.expectFailure('agent-start');
      const save = b.local.saveDownloads;
      b.local.saveDownloads = records => {
        if (!injected && failure === 'save' && records.some(r => r.state === 'downloading')) {
          injected = true; throw Error('disk_full');
        }
        save(records);
      };
      const submit = () => A.batchDownload([episode('e0')], 'b');
      const failed = await submit(), disk = b.local.downloads();
      const retried = await submit();
      check(() => {
        assert.ok(injected); assert.deepEqual(failed, ['e0']);
        assert.deepEqual(disk.map(r => [r.id, r.state, r.agentId]), [['e0', 'failed', undefined]]);
        assert.equal(b.saves[0][0].path, disk[0].path);
        assert.deepEqual(retried, []); assert.equal(b.made.length, 2); assert.deepEqual(b.removed, ['1']);
        assert.deepEqual(b.local.downloads().map(r => [r.id, r.state]), [['e0', 'downloading']]);
      });
    });
  }
  test(label + ' late metadata error cannot revive a cancelled job', async check => {
    const b = await pending(agent, { playbackInfo: info });
    await A.removeDownload(b.waiting);
    b.metadata.reject(Error('offline')); await settle();
    check(() => {
      assert.ok(!b.local.downloads().some(r => r.id === 'e4'));
      assert.equal(A.downloads.length, 4); assert.equal(b.made.length, 4);
    });
  });
  test(label + ' queued promotion uses the free slot when no direct admission overlaps', async check => {
    const b = await pending(agent, { playbackInfo: info }); b.metadata.resolve(episode('e4')); await settle();
    check(() => { assert.equal(active().length, 4); assert.equal(queued().length, 0); assert.equal(b.made.length, 5); assert.equal(active().find(r => r.id === 'e4').mediaSourceId, 'b'); });
  });
  test(label + ' direct fourth during metadata wait keeps queued item intact until next completion', async check => {
    const b = await pending(agent, { playbackInfo: info }); const network = { ...b.waiting.network };
    await A.download(item('direct'), 'a');
    A.experience.update(next => { next.downloadMobile = true; next.downloadRoaming = true; next.sourcePreference = 'A'; });
    b.metadata.resolve(episode('e4')); await settle();
    const delayed = { active: active().length, made: b.made.length, waiting: queued()[0], disk: b.local.downloads().find(r => r.id === 'e4'), pumping: A.pumping };
    await b.emit(b.made[1], agent ? 'completed' : 'complete', 100);
    const admitted = active().find(r => r.id === 'e4');
    check(() => {
      assert.equal(delayed.active, 4); assert.equal(delayed.made, 5); assert.equal(delayed.waiting, b.waiting); assert.equal(delayed.disk.state, 'queued'); assert.equal(delayed.pumping, false);
      assert.equal(active().length, 4); assert.equal(queued().length, 0); assert.equal(b.made.length, 6);
      assert.equal(admitted.mediaSourceId, 'b'); assert.deepEqual(admitted.network, network);
      assert.ok(b.made[5].options.url.endsWith('/e4/b'));
      if (agent) assert.equal(b.made[5].options.network, 41);
      else { assert.equal(b.made[5].options.enableMetered, false); assert.equal(b.made[5].options.enableRoaming, false); }
      assert.equal(b.local.downloads().filter(r => r.state === 'downloading').length, 4);
    });
  });
  test(label + ' queued item waits for direct admission lock before checking capacity', async check => {
    const playback = h.deferred(); let directEntered = false;
    const b = await pending(agent, { playbackInfo: id => id === 'direct' ? (directEntered = true, playback.promise) : info() });
    const direct = A.download(item('direct'), 'a'); await settle();
    b.metadata.resolve(episode('e4')); await settle();
    const during = { directEntered, waiting: queued()[0], disk: b.local.downloads().find(r => r.id === 'e4'), made: b.made.length };
    playback.resolve(info()); await direct; await settle();
    check(() => { assert.equal(during.directEntered, true); assert.equal(during.waiting, b.waiting); assert.equal(during.disk.state, 'queued'); assert.equal(during.made, 4); assert.equal(active().length, 4); assert.equal(queued()[0], b.waiting); assert.equal(b.made.length, 5); });
  });
  test(label + ' failed direct admission releases the slot for the queued item', async check => {
    const playback = h.deferred();
    const b = await pending(agent, { playbackInfo: id => id === 'direct' ? playback.promise : info() });
    const direct = observe(A.download(item('direct'), 'a')); await settle(); b.metadata.resolve(episode('e4')); await settle();
    playback.reject(Error('direct_metadata_failed')); const result = await direct; await settle();
    check(() => { assert.equal(result.error?.message, 'direct_metadata_failed'); assert.equal(active().length, 4); assert.equal(queued().length, 0); assert.equal(b.made.length, 5); assert.ok(active().some(r => r.id === 'e4')); });
  });
  for (const change of ['remove', 'state']) test(label + ' queued ' + change + ' while admission lock waits is rechecked before creating a task', async check => {
    const playback = h.deferred();
    const b = await pending(agent, { playbackInfo: id => id === 'direct' ? playback.promise : info() });
    const direct = observe(A.download(item('direct'), 'a')); await settle(); b.metadata.resolve(episode('e4')); await settle();
    if (change === 'remove') await A.removeDownload(b.waiting);
    else { b.waiting.state = 'failed'; b.waiting.failure = 'existing_failure'; b.local.saveDownloads(A.downloads); }
    playback.reject(Error('direct_metadata_failed')); await direct; await settle();
    check(() => { assert.equal(active().length, 3); assert.equal(b.made.length, 4); assert.equal(queued().length, 0); if (change === 'remove') { assert.ok(!A.downloads.includes(b.waiting)); assert.ok(!b.local.downloads().some(r => r.id === 'e4')); } else { assert.equal(b.waiting.state, 'failed'); assert.equal(b.waiting.failure, 'existing_failure'); } });
  });
  for (const owner of ['client', 'local']) test(label + ' stale ' + owner + ' after metadata wait cannot admit or write another owner', async check => {
    const b = await pending(agent, { playbackInfo: info }); const saves = b.saves.length; let writes = 0;
    if (owner === 'client') A.client = {};
    else A.local = { saveDownloads() { writes++; } };
    b.metadata.resolve(episode('e4')); await settle();
    check(() => { assert.equal(active().length, 3); assert.equal(queued()[0], b.waiting); assert.equal(b.made.length, 4); assert.equal(b.saves.length, saves); assert.equal(writes, 0); assert.equal(A.pumping, false); });
  });
  test(label + ' later free slots retain queued FIFO after a direct admission wins', async check => {
    const b = await pending(agent, { playbackInfo: info }, 7);
    await A.download(item('direct'), 'a'); b.metadata.resolve(episode('e4')); await settle();
    const before = queued().map(r => r.id);
    await b.emit(b.made[1], agent ? 'completed' : 'complete', 100);
    await b.emit(b.made[2], agent ? 'completed' : 'complete', 100);
    check(() => { assert.deepEqual(before, ['e4', 'e5', 'e6']); assert.equal(active().length, 4); assert.deepEqual(queued().map(r => r.id), ['e6']); assert.deepEqual(b.made.slice(5).map(t => t.options.url.split('/').slice(-2).join('/')), ['e4/b', 'e5/b']); });
  });
  test(label + ' restored preparation failure retries with the chosen source and rechecks permission', async check => {
    let state = 'network';
    const b = backend(agent, { playbackInfo: info, detail: id => {
      if (state === 'network') throw Error('network_error');
      return state === 'other' ? episode('e8') : { ...episode(id), CanDownload: state === 'ok' };
    } });
    const retry = () => A.batchDownload([episode('e0')], 'b');
    const initial = await retry();
    A.downloads = b.local.downloads();
    state = 'denied';
    const denied = await retry(), failure = b.local.downloads()[0].failure;
    state = 'other';
    const other = await retry(), created = b.made.length;
    state = 'ok';
    const done = await retry();
    check(() => {
      assert.deepEqual(initial, ['e0']); assert.deepEqual(denied, ['e0']);
      assert.equal(failure, 'download_not_allowed');
      assert.deepEqual(other, ['e0']); assert.equal(created, 0);
      assert.deepEqual(done, []); assert.equal(b.made.length, 1);
      assert.deepEqual(b.local.downloads().map(r => [r.id, r.mediaSourceId, r.state]), [['e0', 'b', 'downloading']]);
    });
  });
  test(label + ' failed requeue write preserves the failed entry in memory and on disk', async check => {
    let calls = 0;
    const b = backend(agent, { detail: id => { if (!calls++) throw Error('offline'); return episode(id); } });
    const submit = () => A.batchDownload([episode('e0')]);
    await submit();
    const prior = A.downloads[0], before = b.local.downloads(), save = b.local.saveDownloads;
    b.local.saveDownloads = () => { throw Error('disk_full'); };
    const failed = await observe(submit());
    b.local.saveDownloads = save;
    const memory = A.downloads[0], disk = b.local.downloads();
    const result = await submit();
    check(() => {
      assert.equal(failed.error?.message, 'disk_full');
      assert.equal(memory, prior); assert.equal(prior.state, 'failed'); assert.deepEqual(disk, before);
      assert.deepEqual(result, []); assert.equal(calls, 2); assert.equal(b.made.length, 1);
    });
  });
  test(label + ' a failed transfer or a queue record with bytes needs an individual retry', async check => {
    const b = backend(agent, { detail: id => { if (id === 'e1') throw Error('offline'); return episode(id); } });
    const submit = () => A.batchDownload([episode('e0'), episode('e1')]);
    await submit();
    await b.emit(b.made[0], agent ? 'failed' : 'fail');
    const path = A.downloads.find(r => r.id === 'e1').path;
    f.fs.writeFileSync(path, 'keep');
    const before = b.local.downloads(), failed = await submit();
    check(() => {
      assert.deepEqual(failed.sort(), ['e0', 'e1']); assert.deepEqual(b.local.downloads(), before);
      assert.equal(b.made.length, 1); assert.equal(b.removed.length, 0);
      assert.equal(f.fs.readFileSync(path, 'utf8'), 'keep');
    });
  });
  test(label + ' confirmed retry waits behind active transfers and remains unique', async check => {
    let first = true;
    const b = backend(agent, { detail: id => { if (first) { first = false; throw Error('offline'); } return episode(id); } });
    const retry = () => A.batchDownload([episode('e9')]);
    await retry();
    await A.batchDownload([0, 1, 2, 3].map(i => episode('e' + i)));
    const result = await Promise.all([retry(), retry()]);
    const waiting = b.local.downloads().filter(r => r.state === 'queued').map(r => r.id);
    await b.emit(b.made[0], agent ? 'completed' : 'complete');
    check(() => {
      assert.deepEqual(result, [[], []]); assert.deepEqual(waiting, ['e9']);
      assert.equal(active().length, 4); assert.equal(b.made.length, 5);
      assert.equal(active().filter(r => r.id === 'e9').length, 1);
    });
  });
  test(label + ' explicit direct fifth remains allowed while an automatic queue is waiting', async check => {
    const b = backend(agent, { detail: episode, playbackInfo: info }); await A.batchDownload(Array.from({ length: 5 }, (_, n) => episode('e' + n)), 'b');
    await A.download(item('direct'), 'a'); await A.pumpDownloads();
    check(() => { assert.equal(active().length, 5); assert.equal(queued().length, 1); assert.equal(b.made.length, 5); assert.equal(queued()[0].id, 'e4'); assert.equal(active().find(r => r.id === 'direct').mediaSourceId, 'a'); });
  });
}
f.run(tests, 'download queue admission').catch(error => { console.error(error); process.exitCode = 1; });
