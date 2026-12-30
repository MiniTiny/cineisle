// Real service admissions, bounded pump and isolated LocalStore; transport alone is a fixture.
const f = require('./download-contract-fixture.cjs');
const { assert, A, backend, item, settle, h, fs, io, observe } = f;
const tests = [], test = (name, action) => tests.push({ name, action });
const episode = id => item(id, { Type: 'Episode', SeriesId: 'series', ParentIndexNumber: 1, IndexNumber: Number(id.slice(1)) + 1 });
let warnings = [];
async function batch(agent, count = 5, hooks = {}, sourceId = '') {
  const b = backend(agent, { detail: episode, ...hooks });
  assert.deepEqual(await A.batchDownload(Array.from({ length: count }, (_, n) => episode('e' + n)), sourceId), []);
  assert.equal(b.made.length, Math.min(count, 4));
  return b;
}
const active = () => A.downloads.filter(r => r.state === 'downloading');
const queued = () => A.downloads.filter(r => r.state === 'queued');
function delayedRemoval(b, agent, gate) {
  if (agent) f.api.agent.remove = async id => { b.removed.push(id); return gate.promise; };
  else b.made[0].delete = async () => { b.removed.push('1'); return gate.promise; };
}
for (const agent of [true, false]) {
  const label = agent ? 'persistent' : 'legacy';
  test(label + ' queued files cannot restart automatically after removal is interrupted', async check => {
    const b = await batch(agent), row = queued()[0];
    fs.writeFileSync(row.path, 'leftover');
    const { unlinkSync } = io;
    let outcome;
    try {
      io.unlinkSync = file => {
        if (file === row.path) throw Error('busy');
        unlinkSync(file);
      };
      outcome = await observe(A.removeDownload(row));
    } finally { io.unlinkSync = unlinkSync; }
    const disk = b.local.downloads().find(r => r.path === row.path);
    await A.removeDownload(row);
    await settle();
    check(() => {
      assert.equal(outcome.error?.message, 'busy');
      assert.equal(disk?.state, 'interrupted');
      assert.equal(row.state, 'interrupted');
      assert.equal(b.removed.length, 0);
      assert.equal(b.made.length, 4);
      assert.ok(!fs.existsSync(row.path));
    });
  });
  test(label + ' successful stop with partial bytes leaves the detached callback owner unchanged', async check => {
    const b = await batch(agent), row = active()[0];
    fs.writeFileSync(row.path, 'partial');
    const original = [row.state, row.agentId, row.taskId];
    await A.removeDownload(row);
    await settle();
    check(() => {
      assert.deepEqual([row.state, row.agentId, row.taskId], original);
      assert.ok(!fs.existsSync(row.path) && !A.downloads.includes(row));
      assert.equal(b.removed.length, 1);
      assert.equal(b.made.length, 5);
    });
  });
  test(label + ' cold removal after a stop and two storage failures cannot rebind the cancelled task', async check => {
    const b = await batch(agent), first = A.downloads.find(r => r.id === 'e0');
    fs.writeFileSync(first.path, 'partial');
    const { unlinkSync, renameSync } = io;
    let outcome, blocked = false;
    try {
      io.unlinkSync = file => {
        if (file === first.path) { blocked = true; throw Error('busy'); }
        unlinkSync(file);
      };
      io.renameSync = (from, to) => {
        if (blocked && f.path.basename(to) === 'downloads.json') throw Error('index unavailable');
        renameSync(from, to);
      };
      outcome = await observe(A.removeDownload(first));
      await settle();
    } finally { Object.assign(io, { unlinkSync, renameSync }); }
    const disk = b.local.downloads().find(r => r.path === first.path);
    const kept = fs.readFileSync(first.path, 'utf8');
    const admitted = b.made.length;
    h.activate();
    const recovered = A.downloads.find(r => r.path === first.path);
    if (recovered) await A.removeDownload(recovered);
    check(() => {
      assert.ok(outcome.error);
      assert.equal(disk?.state, 'interrupted');
      assert.equal(disk.agentId, undefined);
      assert.equal(disk.taskId, undefined);
      assert.equal(recovered?.state, 'interrupted');
      assert.equal(kept, 'partial');
      assert.equal(admitted, 4);
      assert.equal(b.removed.length, 1);
      assert.equal(fs.existsSync(first.path), false);
      assert.ok(!b.local.downloads().some(r => r.path === first.path));
    });
  });
  test(label + ' cancelled platform task survives failed index commit as a removable interrupted row', async check => {
    const b = await batch(agent), first = A.downloads.find(r => r.id === 'e0');
    fs.writeFileSync(first.path, 'partial');
    const rename = io.renameSync;
    let outcome;
    try {
      io.renameSync = (from, to) => {
        if (f.path.basename(to) === 'downloads.json') throw Error('stop index unavailable');
        return rename(from, to);
      };
      outcome = await observe(A.removeDownload(first));
      await settle();
    } finally { io.renameSync = rename; }
    const retained = A.downloads.includes(first), saved = b.local.downloads().some(r => r.id === 'e0');
    const bytes = fs.existsSync(first.path) && fs.readFileSync(first.path, 'utf8');
    const before = b.made.length;
    if (agent) b.made[0].handlers.completed({ state: 64, processed: 100, sizes: [100] });
    else b.made[0].handlers.complete();
    const state = first.state;
    check(() => {
      assert.equal(outcome.error?.message, 'stop index unavailable');
      assert.ok(retained && saved);
      assert.equal(state, 'interrupted');
      assert.equal(first.agentId, undefined);
      assert.equal(first.taskId, undefined);
      assert.equal(before, 4);
      assert.equal(bytes, 'partial');
    });
    if (!retained) return;
    await A.removeDownload(first);
    await settle();
    check(() => {
      assert.equal(b.removed.length, 1);
      assert.equal(b.made.length, 5);
      assert.ok(!fs.existsSync(first.path));
      assert.ok(!b.local.downloads().some(r => r.id === 'e0'));
    });
  });
  test(label + ' successful active Stop admits the fifth without another completion or poll', async check => {
    const b = await batch(agent), first = A.downloads.find(r => r.id === 'e0');
    fs.writeFileSync(first.path, 'partial');
    await A.removeDownload(first); await settle();
    const saved = b.local.downloads();
    check(() => {
      assert.equal(b.made.length, 5); assert.equal(active().length, 4); assert.equal(queued().length, 0);
      assert.ok(active().some(r => r.id === 'e4')); assert.ok(!A.downloads.includes(first));
      assert.ok(!saved.some(r => r.id === 'e0')); assert.equal(saved.filter(r => r.state === 'downloading').length, 4);
      assert.equal(fs.existsSync(first.path), false); assert.equal(b.removed.length, 1); assert.deepEqual(warnings, []);
    });
  });
  test(label + ' Stop returns after committed removal while next metadata is still pending', async check => {
    const gate = h.deferred(); let entered = false;
    const b = await batch(agent, 5, { detail: id => id === 'e4' ? (entered = true, gate.promise) : episode(id) });
    const first = A.downloads.find(r => r.id === 'e0'); let finished = false;
    const stopping = A.removeDownload(first).then(() => { finished = true; }); await settle();
    const snapshot = { entered, finished, diskRemoved: !b.local.downloads().some(r => r.id === 'e0'), made: b.made.length, pumping: A.pumping };
    gate.resolve(episode('e4')); await stopping; await settle();
    check(() => { assert.deepEqual(snapshot, { entered: true, finished: true, diskRemoved: true, made: 4, pumping: true }); assert.equal(b.made.length, 5); assert.equal(active().length, 4); });
  });
  test(label + ' rejected platform removal preserves record and does not admit another task', async check => {
    const b = await batch(agent), first = A.downloads.find(r => r.id === 'e0'); fs.writeFileSync(first.path, 'partial');
    if (agent) f.api.agent.remove = async () => { throw Error('remove_rejected'); };
    else b.made[0].delete = async () => { throw Error('remove_rejected'); };
    const outcome = await observe(A.removeDownload(first)); await settle();
    check(() => { assert.equal(outcome.error?.message, 'remove_rejected'); assert.ok(A.downloads.includes(first)); assert.equal(fs.existsSync(first.path), true); assert.equal(b.made.length, 4); assert.equal(active().length, 4); assert.equal(queued().length, 1); assert.ok(b.local.downloads().some(r => r.id === 'e0')); });
  });
  for (const change of ['client', 'local', 'record']) test(label + ' removal cannot wake queue after ' + change + ' replacement while awaiting platform', async check => {
    const b = await batch(agent), first = A.downloads.find(r => r.id === 'e0'), gate = h.deferred();
    delayedRemoval(b, agent, gate); const stopping = observe(A.removeDownload(first)); await settle(); const saved = b.saves.length;
    if (change === 'client') A.client = {};
    if (change === 'local') A.local = { saveDownloads() { throw Error('new store must not be written'); } };
    if (change === 'record') A.downloads = A.downloads.map(r => r === first ? { ...r } : r);
    gate.resolve(true); const outcome = await stopping; await settle();
    check(() => { assert.equal(outcome.error?.message, 'login_required'); assert.equal(b.made.length, 4); assert.equal(b.saves.length, saved); assert.equal(queued().length, 1); assert.ok(b.local.downloads().some(r => r.id === 'e0')); });
  });
  test(label + ' notification switching account cannot wake the new account queue', async check => {
    const b = await batch(agent), first = A.downloads.find(r => r.id === 'e0'); let newRequests = 0;
    const replacement = { ...A.downloads.find(r => r.id === 'e4'), id: 'new-account', item: episode('new-account') };
    A.downloadListener = () => { A.downloadListener = undefined; A.client = { detail: async () => { newRequests++; throw Error('must not enter'); } }; A.local = {}; A.downloads = [replacement]; };
    const outcome = await observe(A.removeDownload(first)); await settle();
    check(() => { assert.equal(outcome.error, undefined); assert.equal(newRequests, 0); assert.deepEqual(A.downloads, [replacement]); assert.equal(replacement.state, 'queued'); assert.equal(b.made.length, 4); });
  });
  test(label + ' next metadata failure is a task failure and does not undo successful Stop', async check => {
    const b = await batch(agent, 5, { detail: id => { if (id === 'e4') throw Error('next_metadata_failed'); return episode(id); } });
    const first = A.downloads.find(r => r.id === 'e0');
    const outcome = await observe(A.removeDownload(first)); await settle();
    const failed = A.downloads.find(r => r.id === 'e4');
    check(() => { assert.equal(outcome.error, undefined); assert.equal(failed.state, 'failed'); assert.equal(failed.failure, 'next_metadata_failed'); assert.ok(!b.local.downloads().some(r => r.id === 'e0')); assert.equal(b.local.downloads().find(r => r.id === 'e4').state, 'failed'); assert.equal(b.made.length, 4); assert.equal(A.pumping, false); });
  });
  test(label + ' failed first queued metadata still allows the following queued item into the free slot', async check => {
    const b = await batch(agent, 6, { detail: id => { if (id === 'e4') throw Error('next_metadata_failed'); return episode(id); } });
    await A.removeDownload(A.downloads.find(r => r.id === 'e0')); await settle();
    check(() => { assert.equal(active().length, 4); assert.ok(active().some(r => r.id === 'e5')); assert.equal(A.downloads.find(r => r.id === 'e4').state, 'failed'); assert.equal(queued().length, 0); assert.equal(b.made.length, 5); });
  });
  test(label + ' two overlapping Stops keep FIFO and the four-active limit', async check => {
    const gate = h.deferred(); let gateNext = false, maximum = 0;
    const b = await batch(agent, 8, { detail: id => gateNext && id === 'e4' ? gate.promise : episode(id), create: () => { maximum = Math.max(maximum, active().length); } });
    gateNext = true; const first = A.downloads.find(r => r.id === 'e0'), second = A.downloads.find(r => r.id === 'e1');
    const stopping = [A.removeDownload(first), A.removeDownload(second)]; await settle();
    const before = { made: b.made.length, active: active().length, pumping: A.pumping };
    gate.resolve(episode('e4')); await Promise.all(stopping); await settle();
    check(() => { assert.deepEqual(before, { made: 4, active: 2, pumping: true }); assert.equal(b.made.length, 6); assert.equal(active().length, 4); assert.deepEqual(queued().map(r => r.id), ['e6', 'e7']); assert.deepEqual(active().filter(r => ['e4', 'e5'].includes(r.id)).map(r => r.id), ['e4', 'e5']); assert.ok(maximum <= 4); });
  });
  test(label + ' Stop overlapping completion wakes only the existing serialized pump', async check => {
    const metadata = h.deferred(), removal = h.deferred(); let gateNext = false;
    const b = await batch(agent, 8, { detail: id => gateNext && id === 'e4' ? metadata.promise : episode(id) });
    delayedRemoval(b, agent, removal); gateNext = true;
    const stopping = A.removeDownload(A.downloads.find(r => r.id === 'e0'));
    await settle(); await b.emit(b.made[1], agent ? 'completed' : 'complete', 100);
    removal.resolve(true); await stopping; await settle();
    const before = { made: b.made.length, pumping: A.pumping };
    metadata.resolve(episode('e4')); await settle();
    check(() => { assert.deepEqual(before, { made: 4, pumping: true }); assert.equal(b.made.length, 6); assert.equal(active().length, 4); assert.deepEqual(queued().map(r => r.id), ['e6', 'e7']); assert.equal(b.removed.length, 1); });
  });
  test(label + ' queued network and explicit source are preserved despite newer preferences', async check => {
    const b = await batch(agent, 5, { playbackInfo: () => ({ MediaSources: [{ Id: 'a', Name: 'A', Container: 'mp4', Size: 100 }, { Id: 'b', Name: 'B', Container: 'mp4', Size: 100 }] }) }, 'b');
    const waiting = queued()[0], network = { ...waiting.network };
    A.experience.update(next => { next.downloadMobile = true; next.downloadRoaming = true; next.sourcePreference = 'A'; });
    await A.removeDownload(A.downloads.find(r => r.id === 'e0')); await settle();
    const admitted = A.downloads.find(r => r.id === 'e4'), options = b.made[4]?.options;
    check(() => { assert.equal(admitted.state, 'downloading'); assert.equal(admitted.mediaSourceId, 'b'); assert.deepEqual(admitted.network, network); assert.ok(options.url.endsWith('/e4/b')); if (agent) assert.equal(options.network, 41); else { assert.equal(options.enableMetered, false); assert.equal(options.enableRoaming, false); } });
  });
}
test('legacy false delete result keeps existing cancellation error and does not wake queue', async check => {
  const b = await batch(false), first = A.downloads.find(r => r.id === 'e0'); b.made[0].delete = async () => false;
  const outcome = await observe(A.removeDownload(first)); await settle();
  check(() => { assert.equal(outcome.error?.message, 'cancel_download_failed'); assert.ok(A.downloads.includes(first)); assert.equal(b.made.length, 4); assert.equal(queued().length, 1); });
});
for (const state of ['queued', 'complete']) test(state + ' removal keeps its existing behavior without draining a vacant slot', async check => {
  const b = await batch(true, 6); A.accountBusy = true; await b.emit(b.made[0], 'completed', 100); A.accountBusy = false;
  const target = A.downloads.find(r => r.state === state); assert.ok(target); const before = b.made.length;
  await A.removeDownload(target); await settle();
  check(() => { assert.equal(b.made.length, before); assert.equal(active().length, 3); assert.ok(queued().length > 0); });
});
test('post-removal atomic rename failure is observable without falsely rejecting committed Stop', async check => {
  const b = await batch(true), first = A.downloads.find(r => r.id === 'e0'); let failWrites = false;
  const rename = io.renameSync, save = b.local.saveDownloads.bind(b.local);
  io.renameSync = (source, target) => { if (failWrites && f.path.basename(target) === 'downloads.json') throw Object.assign(Error('forced queue index rename failure'), { code: 'EIO' }); return rename(source, target); };
  b.local.saveDownloads = records => { save(records); if (!records.some(r => r.id === 'e0') && records.some(r => r.id === 'e4' && r.state === 'queued')) failWrites = true; };
  const outcome = await observe(A.removeDownload(first)); await settle();
  const disk = b.local.downloads();
  check(() => { assert.equal(outcome.error, undefined); assert.ok(!disk.some(r => r.id === 'e0')); assert.equal(disk.find(r => r.id === 'e4').state, 'queued'); assert.equal(A.downloads.find(r => r.id === 'e4').state, 'failed'); assert.equal(A.pumping, false); assert.deepEqual(warnings, ['download_queue_refresh_failed']); });
});
test('secondary failing notification is bounded and cannot become an unhandled cancellation rejection', async check => {
  const b = await batch(true, 5, { detail: id => { if (id === 'e4') throw Error('next_metadata_failed'); return episode(id); } });
  A.downloadListener = () => { if (A.downloads.some(r => r.id === 'e4' && r.state === 'failed')) throw Error('secondary observer failure'); };
  const outcome = await observe(A.removeDownload(A.downloads.find(r => r.id === 'e0'))); await settle();
  check(() => { assert.equal(outcome.error, undefined); assert.equal(b.local.downloads().find(r => r.id === 'e4').state, 'failed'); assert.equal(A.pumping, false); assert.deepEqual(warnings, ['download_queue_refresh_failed', 'download_queue_notification_failed']); });
});
test('notification replacing only the local store cannot admit into that replacement', async check => {
  const b = await batch(true), first = A.downloads.find(r => r.id === 'e0'); let requested = 0;
  b.client.detail = async () => { requested++; throw Error('must not enter replacement store'); };
  const replacement = { ...queued()[0] };
  A.downloadListener = () => { A.downloadListener = undefined; A.local = {}; A.downloads = [replacement]; };
  const outcome = await observe(A.removeDownload(first)); await settle();
  check(() => { assert.equal(outcome.error, undefined); assert.equal(requested, 0); assert.equal(replacement.state, 'queued'); assert.equal(b.made.length, 4); });
});
test('late secondary rejection after an observer changes account cannot notify or log into the new account', async check => {
  const b = await batch(true, 5, { detail: id => { if (id === 'e4') throw Error('next_metadata_failed'); return episode(id); } });
  const replacement = { ...queued()[0], id: 'new-account' }; let newNotifications = 0;
  A.downloadListener = () => {
    if (!A.downloads.some(r => r.id === 'e4' && r.state === 'failed')) return;
    A.client = {}; A.local = {}; A.downloads = [replacement];
    A.downloadListener = () => { newNotifications++; }; throw Error('old observer failed after account change');
  };
  const outcome = await observe(A.removeDownload(A.downloads.find(r => r.id === 'e0'))); await settle();
  check(() => { assert.equal(outcome.error, undefined); assert.deepEqual(A.downloads, [replacement]); assert.equal(replacement.state, 'queued'); assert.equal(newNotifications, 0); assert.deepEqual(warnings, []); assert.equal(b.made.length, 4); });
});
test('primary index rename failure never wakes queued admissions', async check => {
  const b = await batch(true), first = A.downloads.find(r => r.id === 'e0');
  const rename = io.renameSync;
  io.renameSync = (source, target) => { if (f.path.basename(target) === 'downloads.json') throw Object.assign(Error('forced primary Stop index failure'), { code: 'EIO' }); return rename(source, target); };
  const outcome = await observe(A.removeDownload(first)); await settle();
  check(() => { assert.ok(outcome.error instanceof Error); assert.equal(b.made.length, 4); assert.equal(queued().length, 1); assert.ok(b.local.downloads().some(r => r.id === 'e0')); assert.equal(A.pumping, false); assert.deepEqual(warnings, []); });
});
test('primary private-file unlink failure never wakes queued admissions', async check => {
  const b = await batch(true), first = A.downloads.find(r => r.id === 'e0'); fs.writeFileSync(first.path, 'partial');
  const unlink = io.unlinkSync; let outcome;
  try {
    io.unlinkSync = filename => { if (filename === first.path) throw Error('forced primary Stop unlink failure'); return unlink(filename); };
    outcome = await observe(A.removeDownload(first)); await settle();
  } finally { io.unlinkSync = unlink; }
  check(() => { assert.equal(outcome.error?.message, 'forced primary Stop unlink failure'); assert.equal(b.made.length, 4); assert.equal(queued().length, 1); assert.ok(b.local.downloads().some(r => r.id === 'e0')); assert.equal(fs.existsSync(first.path), true); assert.deepEqual(warnings, []); });
});
const warn = console.warn;
f.run(tests.map(({ name, action }) => ({ name, action: async check => {
  warnings = []; console.warn = message => warnings.push(message);
  const rejections = [], rejected = reason => rejections.push(reason);
  process.on('unhandledRejection', rejected);
  try {
    await action(check); await settle();
    check(() => assert.deepEqual(rejections, [], 'No background queue rejection may escape its owner'));
  } finally { process.removeListener('unhandledRejection', rejected); console.warn = warn; }
} })), 'download Stop queue').catch(error => { console.warn = warn; console.error(error); process.exitCode = 1; });
