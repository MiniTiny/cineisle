// Exercise real account files and both queue implementations. Only time, platform and server are fixtures.
const f = require('./download-contract-fixture.cjs');
const { h, A, item, backend, settle, assert, fs, observe } = f;
const { AppFailure } = h.load('utils/Failures.ts');
const { AppLock } = h.load('service/AppLock.ets');
const tests = [];
const episode = id => item(id, { Type: 'Episode', SeasonId: 's', SeriesId: 'show', IndexNumber: 1 });
const detail = id => id === 'show' ? { Id: id, Type: 'Series', Name: id } :
  id === 's' ? { Id: id, Type: 'Season', SeriesId: 'show', Name: id } : episode(id);
const media = () => ({ MediaSources: ['a', 'b'].map(Id => ({ Id, Name: Id, Container: 'mp4', Size: 100 })) });
const unavailable = () => new AppFailure('network_failed', 'network');
const submit = (...ids) => A.batchDownload(ids.map(episode), 'b', 's');
const head = () => A.local.downloads()[0];
async function reload(b) {
  const client = h.activate();
  for (const key of ['detail', 'playbackInfo', 'stream']) client[key] = b.client[key];
  await A.restoreDownloads();
  await A.pumpDownloads();
}
function test(name, run) {
  tests.push({ name, async action(check) {
    const original = { setTimeout, clearTimeout }, pending = new Map();
    let now = 1710000000000, id = 0;
    Date.now = () => now;
    global.setTimeout = (fn, delay) => { pending.set(++id, { fn, due: now + delay }); return id; };
    global.clearTimeout = key => pending.delete(key);
    const clock = {
      delays: () => Array.from(pending.values(), t => t.due - now),
      callback: () => Array.from(pending.values())[0]?.fn,
      async tick(ms) {
        now += ms;
        for (const [key, t] of [...pending]) if (t.due <= now && pending.delete(key)) t.fn();
        await settle();
      }
    };
    try { await run(check, clock); }
    finally { A.cancelSeasonWake?.(); Object.assign(global, original); Date.now = f.originalNow; }
  } });
}
for (const agent of [true, false]) {
  const label = agent ? 'persistent ' : 'legacy ';
  for (const [choice, preferred, explicit, expected] of [
    ['saved second version', 'b', '', 'b'], ['unavailable version', 'removed', '', 'a'],
    ['case-sensitive version', 'B', '', 'a'], ['explicit version', 'b', 'a', 'a']
  ]) test(label + 'season with interactive defaults disabled chooses ' + choice, async check => {
    const b = backend(agent, { detail, playbackInfo: media });
    A.experience.update(s => { s.rememberDownloadSource = false; s.sourcePreference = preferred; });
    const failed = await A.batchDownload([episode('e0')], explicit, 's');
    check(() => {
      assert.deepEqual(failed, []); assert.equal(head().mediaSourceId, expected);
      assert.equal(b.made.length, 1); assert.ok(b.made[0].options.url.endsWith('/e0/' + expected));
      assert.equal(A.local.experience().rememberDownloadSource, false);
      assert.equal(A.local.experience().sourcePreference, expected);
    });
  });
  test(label + 'season captures each episode choice before reading its sources', async check => {
    const entered = h.deferred(), resume = h.deferred();
    const b = backend(agent, { detail, playbackInfo: async id => {
      if (id === 'e0') { entered.resolve(); await resume.promise; }
      return { MediaSources: [{ Id: id + '-a', Name: 'a' }, { Id: id + '-b', Name: 'b' }] };
    } });
    A.experience.update(s => { s.rememberDownloadSource = false; s.sourcePreference = 'b'; });
    const run = A.batchDownload([episode('e0'), episode('e1')], '', 's');
    await entered.promise;
    A.experience.update(s => { s.sourcePreference = 'a'; });
    resume.resolve(); const failed = await run;
    check(() => {
      assert.deepEqual(failed, []);
      assert.deepEqual(A.local.downloads().map(r => r.mediaSourceId), ['e0-b', 'e1-b']);
      assert.equal(b.made.length, 2);
    });
  });
  test(label + 'cold season retry reads the latest account choice without prompting', async (check, clock) => {
    let reads = 0;
    const b = backend(agent, { detail, playbackInfo: () => { if (++reads === 1) throw unavailable(); return media(); } });
    A.experience.update(s => { s.rememberDownloadSource = false; s.sourcePreference = 'a'; });
    await A.batchDownload([episode('e0')], '', 's');
    const attempt = head().seasonPreparation?.attempt;
    A.experience.update(s => { s.sourcePreference = 'b'; });
    await reload(b); await clock.tick(30000);
    check(() => {
      assert.equal(attempt, 1); assert.equal(reads, 2); assert.equal(b.made.length, 1);
      assert.equal(head().mediaSourceId, 'b'); assert.equal(head().state, 'downloading');
      assert.equal(A.experience.snapshot().rememberDownloadSource, false);
    });
  });
  test(label + 'five exponential retries survive reload and stop', async (check, clock) => {
    let reads = 0;
    const b = backend(agent, { detail() { reads++; throw unavailable(); } });
    const failed = await submit('e0'), history = [];
    for (const delay of [30000, 60000, 120000, 240000, 480000]) {
      const plan = head().seasonPreparation;
      history.push([plan?.attempt, plan?.readyAt - Date.now(), clock.delays()]);
      await clock.tick(delay - 1);
      await reload(b);
      history.push([reads, clock.delays()]);
      await clock.tick(1);
    }
    await reload(b); await clock.tick(1000000);
    check(() => {
      assert.deepEqual(failed, []);
      assert.deepEqual(history, [30000, 60000, 120000, 240000, 480000].flatMap((ms, i) =>
        [[i + 1, ms, [ms]], [i + 1, [1]]]));
      assert.equal(reads, 6); assert.equal(head().state, 'failed');
      assert.equal(head().seasonPreparation, undefined); assert.deepEqual(clock.delays(), []);
      assert.equal(b.made.length, 0);
    });
  });
  test(label + 'source and parent retries retain consent across selection and network changes', async (check, clock) => {
    let sources = 0, parents = 0;
    const b = backend(agent, {
      detail(id) { if (id === 'show' && ++parents === 1) throw unavailable(); return detail(id); },
      playbackInfo(id) { if (id === 'e0' && ++sources === 1) throw unavailable(); return media(); }
    });
    await submit('e0');
    A.experience.update(s => { s.downloadMobile = true; s.downloadRoaming = true; });
    await clock.tick(30000);
    await submit('e1');
    const waiting = A.local.downloads().find(r => r.id === 'e0');
    await clock.tick(60000);
    const rows = A.local.downloads();
    check(() => {
      assert.equal(waiting.state, 'queued'); assert.equal(waiting.batchSeasonId, undefined);
      assert.equal(sources, 3); assert.equal(b.made.length, 2);
      assert.deepEqual(rows.map(r => [r.id, r.mediaSourceId, r.network.mobile, r.network.roaming, r.state]),
        [['e1', 'b', true, true, 'downloading'], ['e0', 'b', false, false, 'downloading']]);
      assert.ok(rows.every(r => !r.seasonPreparation)); assert.deepEqual(clock.delays(), []);
    });
  });
  test(label + 'delayed episodes do not block siblings or bypass four slots', async (check, clock) => {
    const seen = new Set();
    const b = backend(agent, { playbackInfo: media, detail(id) {
      if (['e0', 'e1'].includes(id) && !seen.has(id)) { seen.add(id); throw unavailable(); }
      return detail(id);
    } });
    await submit('e0', 'e1');
    const alarms = clock.delays();
    await submit('e2', 'e3', 'e4', 'e5');
    await clock.tick(30000);
    const blocked = [clock.delays(), b.made.length];
    await b.emit(b.made[0], agent ? 'completed' : 'complete', 100);
    const one = b.made.length;
    await b.emit(b.made[1], agent ? 'completed' : 'complete', 100);
    check(() => {
      assert.deepEqual(alarms, [30000]); assert.deepEqual(blocked, [[], 4]); assert.equal(one, 5);
      assert.equal(b.made.length, 6); assert.equal(A.downloads.filter(r => r.state === 'downloading').length, 4);
      assert.deepEqual(A.downloads.slice(-2).map(r => r.id), ['e0', 'e1']);
    });
  });
  test(label + 'concurrent wake, cancellation and late metadata cannot recreate a download', async (check, clock) => {
    const gate = h.deferred(); let reads = 0;
    const b = backend(agent, { playbackInfo: media, detail() { if (++reads === 1) throw unavailable(); return gate.promise; } });
    await submit('e0');
    const replay = clock.callback();
    await clock.tick(30000); replay();
    await Promise.all([submit('e0'), A.pumpDownloads()]);
    await A.removeDownload(A.downloads[0]);
    gate.resolve(episode('e0')); await settle(); await clock.tick(60000);
    check(() => {
      assert.equal(reads, 2); assert.equal(b.made.length, 0);
      assert.deepEqual(A.local.downloads(), []); assert.deepEqual(clock.delays(), []);
    });
  });
  for (const phase of ['detail', 'source', 'parent']) for (const pause of ['offline', 'PIN']) {
    test(label + pause + ' preserves due work after a late ' + phase + ' connection failure', async (check, clock) => {
      const entered = h.deferred(), gate = h.deferred();
      let waiting = true;
      const held = () => { waiting = false; entered.resolve(); return gate.promise; };
      const b = backend(agent, {
        detail(id) {
          if (waiting && ((phase === 'detail' && id === 'e0') || (phase === 'parent' && id === 'show'))) return held();
          return detail(id);
        },
        playbackInfo() { return waiting && phase === 'source' ? held() : media(); }
      });
      const run = submit('e0');
      await entered.promise;
      const before = head(), saves = b.saves.length;
      if (pause === 'offline') A.experience.update(s => { s.offline = true; });
      else AppLock.locked = true;
      gate.reject(unavailable());
      const failed = await run;
      const paused = [head(), clock.delays(), b.saves.length, b.made.length];
      if (pause === 'offline') {
        await reload(b);
        A.experience.update(s => { s.offline = false; });
      } else AppLock.locked = false;
      A.scheduleSeasonDownloads(); await clock.tick(0);
      check(() => {
        assert.deepEqual(failed, []); assert.deepEqual(paused, [before, [], saves, 0]);
        assert.equal(head().state, 'downloading'); assert.equal(b.made.length, 1);
        assert.equal(head().mediaSourceId, 'b'); assert.deepEqual(clock.delays(), []);
      });
    });
  }
  test(label + 'offline on the last metadata retry does not exhaust the season plan', async (check, clock) => {
    const gate = h.deferred();
    let reads = 0;
    const b = backend(agent, { playbackInfo: media, detail(id) {
      if (id === 'e0' && ++reads <= 5) throw unavailable();
      if (id === 'e0' && reads === 6) return gate.promise;
      return detail(id);
    } });
    await submit('e0');
    for (const delay of [30000, 60000, 120000, 240000, 480000]) await clock.tick(delay);
    const due = head();
    A.experience.update(s => { s.offline = true; });
    gate.reject(unavailable()); await settle();
    const paused = head();
    A.experience.update(s => { s.offline = false; });
    A.scheduleSeasonDownloads(); await clock.tick(0);
    check(() => {
      assert.equal(due.seasonPreparation.attempt, 5); assert.deepEqual(paused, due);
      assert.equal(reads, 7); assert.equal(b.made.length, 1); assert.equal(head().state, 'downloading');
    });
  });
  for (const phase of ['denied', 'create']) test(label + 'offline never replays ' + phase, async (check, clock) => {
    const hold = () => A.experience.update(s => { s.offline = true; });
    if (phase === 'create') f.expectFailure(agent ? 'agent-create' : 'legacy-create');
    let reads = 0;
    const b = backend(agent, {
      detail(id) {
        ++reads;
        if (phase === 'denied') { hold(); throw new AppFailure('permission_denied', 'authorization'); }
        return detail(id);
      },
      playbackInfo: media,
      create() { hold(); throw unavailable(); }
    });
    const failed = await submit('e0'), count = reads;
    A.experience.update(s => { s.offline = false; });
    A.scheduleSeasonDownloads(); await clock.tick(60000);
    check(() => {
      assert.deepEqual(failed, ['e0']); assert.equal(head().state, 'failed'); assert.equal(head().seasonPreparation, undefined);
      assert.equal(reads, count); assert.equal(b.events.filter(e => e === 'create').length, phase === 'create' ? 1 : 0);
    });
  });
  for (const phase of ['create', 'metadata']) test(label + phase + ' text cannot discard a queued episode as a duplicate', async (check, clock) => {
    if (phase === 'create') f.expectFailure(agent ? 'agent-create' : 'legacy-create');
    const b = backend(agent, {
      detail(id) { if (phase === 'metadata') throw Error('download_exists'); return detail(id); },
      playbackInfo: media,
      create() { throw Error('download_exists'); }
    });
    const failed = await submit('e0');
    await reload(b); await clock.tick(60000);
    check(() => {
      assert.deepEqual(failed, ['e0']); assert.equal(head().state, 'failed'); assert.equal(head().mediaSourceId, 'b');
      assert.equal(head().seasonPreparation, undefined); assert.deepEqual(clock.delays(), []);
      if (phase === 'create') assert.equal(head().failure, 'download_create_failed');
      assert.equal(b.events.filter(e => e === 'create').length, phase === 'create' ? 1 : 0);
    });
  });
  test(label + 'confirmed duplicate removes only its queued placeholder', async check => {
    const entered = h.deferred(), resume = h.deferred();
    const b = backend(agent, { playbackInfo: media, detail(id) {
      if (id !== 'e0') return detail(id);
      entered.resolve(); return resume.promise;
    } });
    const batch = A.batchDownload([episode('e0')], '', 's');
    await entered.promise;
    await A.download(episode('e0'), 'a');
    const active = A.downloads.find(row => row.state === 'downloading');
    resume.resolve(episode('e0'));
    const failed = await batch;
    check(() => {
      assert.deepEqual(failed, []); assert.equal(b.made.length, 1); assert.equal(b.removed.length, 0);
      assert.equal(A.downloads.length, 1); assert.equal(A.downloads[0], active);
      assert.equal(head().path, active.path); assert.equal(head().mediaSourceId, 'a');
    });
  });
  test(label + 'no automatic replay after a platform creation error', async (check, clock) => {
    f.expectFailure(agent ? 'agent-create' : 'legacy-create');
    const b = backend(agent, { detail, playbackInfo: media, create() { throw unavailable(); } });
    const failed = await submit('e0');
    await reload(b); await clock.tick(30000);
    check(() => {
      assert.deepEqual(failed, ['e0']); assert.equal(head().state, 'failed');
      assert.equal(b.events.filter(e => e === 'create').length, 1); assert.deepEqual(clock.delays(), []);
    });
  });
}
test('late duplicate gone during native cancellation leaves a retryable episode', async check => {
  const b = backend(false, { detail, playbackInfo: media });
  const create = f.api.downloadFile;
  const fileId = 'e'.repeat(32);
  const sibling = f.record({ id: 'e0', item: episode('e0'), mediaSourceId: 'a', fileId, state: 'complete',
    path: f.path.join(b.local.directory, 'download-' + fileId + '.mp4') });
  f.api.downloadFile = async (...args) => {
    const task = await create(...args);
    fs.writeFileSync(sibling.path, 'video');
    A.downloads.push(sibling); b.local.saveDownloads(A.downloads);
    const cancel = task.delete;
    task.delete = async () => { await A.removeDownload(sibling); return cancel(); };
    return task;
  };
  try {
    const failed = await A.batchDownload([episode('e0')], '', 's');
    check(() => {
      assert.equal(b.made.length, 1); assert.deepEqual(b.removed, ['1']); assert.equal(fs.existsSync(sibling.path), false);
      assert.deepEqual(failed, ['e0']); assert.equal(head().state, 'failed');
      assert.equal(head().failure, 'download_create_failed'); assert.equal(head().seasonPreparation, undefined);
    });
  } finally { f.api.downloadFile = create; }
});
for (const status of [401, 403, 404, 408, 429, 500, 503, 599]) {
  test('native HTTP adapter classifies ' + status, async (check, clock) => {
    const b = backend(true, { playbackInfo: media });
    delete b.client.detail;
    h.queue.push({ responseCode: status, result: '' });
    const failed = await submit('e0');
    const before = [head().state, clock.delays(), h.requests.length];
    b.client.detail = async id => detail(id);
    await clock.tick(30000);
    check(() => {
      const retry = status >= 500;
      assert.deepEqual(failed, retry ? [] : ['e0']);
      assert.deepEqual(before, retry ? ['queued', [30000], 1] : ['failed', [], 1]);
      assert.equal(b.made.length, retry ? 1 : 0);
    });
  });
}
for (const change of ['permission', 'identity', 'season', 'residual file', 'missing source']) {
  test('reject changed ' + change + ' at retry', async (check, clock) => {
    let reads = 0;
    const b = backend(true, { playbackInfo: () => change === 'missing source' ? { MediaSources: [] } : media(),
      detail(id) {
        if (++reads === 1) throw unavailable();
        const row = detail(id);
        if (change === 'permission') row.CanDownload = false;
        if (change === 'identity') row.Id = 'other';
        if (change === 'season') row.SeasonId = 'other';
        return row;
      }
    });
    await submit('e0');
    if (change === 'residual file') fs.writeFileSync(head().path, 'keep');
    await clock.tick(30000);
    check(() => {
      assert.equal(head().state, 'failed'); assert.deepEqual(clock.delays(), []); assert.equal(b.made.length, 0);
      if (change === 'residual file') { assert.equal(reads, 1); assert.equal(fs.readFileSync(head().path, 'utf8'), 'keep'); }
    });
  });
}
test('offline and lock suspend due work and recheck before platform admission', async (check, clock) => {
  const gate = h.deferred(); let reads = 0, sources = 0;
  const b = backend(true, { detail(id) { if (++reads === 1) throw unavailable(); return detail(id); },
    playbackInfo() { return ++sources === 1 ? gate.promise : media(); } });
  await submit('e0');
  A.experience.update(s => { s.offline = true; });
  await clock.tick(30000);
  AppLock.locked = true;
  A.experience.update(s => { s.offline = false; });
  await A.pumpDownloads();
  const disabled = [reads, clock.delays()];
  AppLock.locked = false; A.scheduleSeasonDownloads(); await clock.tick(0);
  AppLock.locked = true; gate.resolve(media()); await settle();
  const stopped = [sources, b.made.length, head().state, clock.delays()];
  AppLock.locked = false; A.scheduleSeasonDownloads(); await clock.tick(0);
  check(() => {
    assert.deepEqual(disabled, [1, []]); assert.deepEqual(stopped, [1, 0, 'queued', []]);
    assert.equal(b.made.length, 1); assert.equal(sources, 2);
  });
});
test('late alarm cannot act on a different account or a removed queue entry', async (check, clock) => {
  let reads = 0;
  const b = backend(true, { detail() { reads++; throw unavailable(); } });
  await submit('e0');
  const stale = clock.callback();
  const other = h.activate('b');
  other.detail = async () => { reads++; throw unavailable(); };
  stale(); await settle();
  const afterSwitch = [clock.delays(), A.local.downloads()];
  await reload(b);
  const cancelled = clock.callback();
  await A.removeDownload(A.downloads[0]);
  cancelled(); await clock.tick(30000);
  check(() => {
    assert.deepEqual(afterSwitch, [[], []]); assert.equal(reads, 1);
    assert.deepEqual(A.local.downloads(), []); assert.deepEqual(clock.delays(), []);
  });
});
test('a corrupted plan never starts work or discards siblings', async (check, clock) => {
  let reads = 0;
  const b = backend(false, { detail() { reads++; throw unavailable(); } });
  await submit('e0', 'e1', 'e2', 'e3', 'e4');
  const rows = A.local.downloads();
  rows[0].seasonPreparation.attempt = 6;
  rows[1].seasonPreparation.readyAt = 'immediate';
  rows[2].seasonPreparation.seasonId = 'other';
  rows[3].seasonPreparation = null;
  A.local.saveDownloads(rows);
  await reload(b); await clock.tick(30000);
  const alarms = clock.delays();
  check(() => {
    assert.equal(reads, 6);
    assert.deepEqual(A.local.downloads().map(r => r.state), ['failed', 'failed', 'failed', 'failed', 'queued']);
    assert.deepEqual(alarms, [60000]);
  });
});
test('a failed retry index write cannot schedule an unsaved timer', async (check, clock) => {
  let reads = 0;
  const b = backend(false, { detail() { reads++; throw unavailable(); } });
  const save = b.local.saveDownloads.bind(b.local);
  b.local.saveDownloads = rows => {
    if (rows[0]?.seasonPreparation?.attempt === 1) throw Error('write failed');
    save(rows);
  };
  const result = await observe(submit('e0'));
  await reload(b); await clock.tick(30000);
  check(() => {
    assert.equal(result.error?.message, 'write failed'); assert.equal(reads, 1);
    assert.equal(A.downloads[0].state, 'failed'); assert.deepEqual(clock.delays(), []);
  });
});
test('generic batches and older failed records stay manual', async (check, clock) => {
  let reads = 0;
  const b = backend(false, { detail() { reads++; throw unavailable(); } });
  const failed = await A.batchDownload([episode('e0')]);
  await reload(b); await clock.tick(30000);
  check(() => {
    assert.deepEqual(failed, ['e0']); assert.equal(reads, 1);
    assert.equal(head().state, 'failed'); assert.deepEqual(clock.delays(), []);
  });
});
test('removing the first alarm preserves the later deadline', async (check, clock) => {
  const reads = [];
  backend(true, { detail(id) { reads.push(id); throw unavailable(); } });
  await submit('e0'); await clock.tick(10000); await submit('e1');
  const old = clock.callback(), first = clock.delays();
  await A.removeDownload(A.downloads.find(r => r.id === 'e0'));
  const second = clock.delays();
  await clock.tick(20000); old(); await settle();
  const before = [...reads];
  await clock.tick(10000);
  check(() => {
    assert.deepEqual(first, [20000]); assert.deepEqual(second, [30000]);
    assert.deepEqual(before, ['e0', 'e1']); assert.deepEqual(reads, ['e0', 'e1', 'e1']);
  });
});
test('old in-flight retry has no authority after account replacement', async (check, clock) => {
  const gate = h.deferred(); let reads = 0;
  const b = backend(true, { detail() { if (++reads === 1) throw unavailable(); return gate.promise; }, playbackInfo: media });
  await submit('e0'); await clock.tick(30000);
  h.activate('b'); gate.resolve(episode('e0')); await settle();
  check(() => {
    assert.equal(reads, 2); assert.equal(b.made.length, 0); assert.deepEqual(A.local.downloads(), []);
    assert.equal(b.local.downloads()[0].state, 'queued'); assert.deepEqual(clock.delays(), []);
  });
});
test('one stop cancels only this selection and preserves the earlier alarm', async (check, clock) => {
  const reads = [];
  const b = backend(false, { detail(id) { reads.push(id); throw unavailable(); } });
  await submit('e0'); await clock.tick(10000);
  await submit('e1', 'e2');
  const snapshot = [...A.downloads];
  const saves = b.saves.length;
  A.stopSeasonPreparation('s', snapshot);
  const remaining = head().id, alarms = clock.delays(), stopped = b.saves.length - saves;
  await clock.tick(30000);
  check(() => {
    assert.equal(stopped, 1); assert.equal(remaining, 'e0'); assert.deepEqual(alarms, [20000]);
    assert.deepEqual(reads, ['e0', 'e1', 'e2', 'e0']); assert.equal(b.made.length, 0);
  });
});
test('stop excludes another season, a replacement for the same episode and an unrelated queue', async (check, clock) => {
  backend(true, { detail() { throw unavailable(); } });
  await submit('e0', 'e1');
  const snapshot = [...A.downloads];
  await A.removeDownload(snapshot[0]);
  await submit('e0', 'e1');
  await A.batchDownload([{ ...episode('e2'), SeasonId: 'other' }], 'b', 'other');
  A.stopSeasonPreparation('s', [...snapshot, A.downloads.find(r => r.id === 'e2')]);
  const remaining = A.local.downloads().map(r => r.id);
  const alarms = clock.delays();
  check(() => {
    assert.deepEqual(remaining, ['e0', 'e2']); assert.deepEqual(alarms, [30000]);
    assert.notEqual(A.downloads[0].fileId, snapshot[0].fileId);
  });
});
test('a residual file prevents the entire batch stop without unlink or partial save', async (check, clock) => {
  const b = backend(true, { detail() { throw unavailable(); } });
  await submit('e0', 'e1');
  const path = A.downloads[1].path, saves = b.saves.length;
  fs.writeFileSync(path, 'precious');
  const result = await observe(Promise.resolve().then(() => A.stopSeasonPreparation('s', A.downloads)));
  const alarms = clock.delays();
  check(() => {
    assert.equal(result.error?.message, 'cancel_download_failed'); assert.equal(fs.readFileSync(path, 'utf8'), 'precious');
    assert.equal(A.local.downloads().length, 2); assert.equal(A.downloads.length, 2);
    assert.equal(b.saves.length, saves); assert.deepEqual(alarms, [30000]);
  });
});
f.run(tests, 'season download retry').catch(error => { console.error(error); process.exitCode = 1; });
