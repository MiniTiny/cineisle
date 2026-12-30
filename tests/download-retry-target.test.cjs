// Real AppService, filesystem and account index. HTTP and both download APIs use fixtures.
const f = require('./download-contract-fixture.cjs');
const { A, h, assert, backend, item, record, observe, settle, fs, path } = f;
const { NetworkPolicy } = h.load('utils/NetworkOptions.ts');
const tests = [], test = (name, action) => tests.push({ name, action });
const info = () => ({ MediaSources: [{ Id: 'other' }, { Id: 'source', Container: 'mp4', Size: 210 }] });
const episode = { Type: 'Episode', SeriesId: 'series', SeasonId: 'first' };
function setup(agent, hooks = {}, original = item()) {
  let reads = 0;
  const b = backend(agent, {
    ...hooks, playbackInfo: async id => { ++reads; return hooks.playbackInfo ? hooks.playbackInfo(id) : info(); }
  });
  const d = b.local.directory;
  const entry = (fileId, source, state, title) => {
    const stem = path.join(d, 'download-' + fileId);
    const r = record({ id: original.Id, item: original, fileId, path: stem + '.mp4', state, mediaSourceId: source,
      subtitles: [{ path: stem + '.subtitle-7.srt', index: 7, title: 'S', language: '', state: 'ready' }] });
    fs.writeFileSync(r.path, title); fs.writeFileSync(r.subtitles[0].path, title + ' subtitles');
    return r;
  };
  const old = entry('a'.repeat(32), 'source', 'failed', 'old');
  const sibling = entry('b'.repeat(32), 'other', 'complete', 'other');
  if (agent) old.agentId = '99';
  A.downloads = [old, sibling]; b.local.saveDownloads(A.downloads);
  return { ...b, old, sibling, reads: () => reads };
}
function retained(b, r = b.old, title = 'old') {
  const saved = b.local.downloads().find(row => row.path === r.path);
  assert.ok(saved); assert.equal(saved.mediaSourceId, r.mediaSourceId);
  assert.equal(fs.readFileSync(saved.path, 'utf8'), title);
  assert.equal(fs.readFileSync(saved.subtitles[0].path, 'utf8'), title + ' subtitles');
}
function replaced(b) {
  const rows = b.local.downloads();
  assert.equal(rows.length, 2);
  const next = rows.find(r => r.mediaSourceId === 'source');
  assert.equal(next.id, b.old.id); assert.equal(next.state, 'downloading');
  assert.notEqual(next.path, b.old.path); assert.equal(fs.existsSync(b.old.path), false);
  assert.equal(fs.existsSync(b.old.subtitles[0].path), false);
  retained(b, b.sibling, 'other');
}
for (const agent of [false, true]) {
  const label = agent ? 'agent ' : 'legacy ';
  for (const blocked of ['video', 'subtitle']) test(label + 'accepted retry completes new subtitles and recovers busy old ' + blocked, async check => {
    const b = setup(agent, { playbackInfo: () => ({ MediaSources: [{ Id: 'source', Container: 'mp4', Size: 210,
      MediaStreams: [{ Index: 7, Type: 'Subtitle', IsExternal: true, Codec: 'srt' }] }] }) });
    b.client.subtitle = async () => '1\n00:00:00,000 --> 00:00:01,000\nnew subtitle\n';
    const sub = b.old.subtitles[0].path, busy = blocked === 'video' ? b.old.path : sub;
    const backup = sub.replace('.srt', '.ass.previous');
    fs.writeFileSync(backup, 'old copy');
    const { unlinkSync } = f.io;
    let result, durable;
    try {
      f.io.unlinkSync = file => {
        if (file === busy) {
          durable = b.local.downloads().find(r => r.mediaSourceId === 'source');
          throw Error('private file busy');
        }
        unlinkSync(file);
      };
      result = await observe(A.retryDownload(b.old));
    } finally { f.io.unlinkSync = unlinkSync; }
    const next = A.downloads.find(r => r.mediaSourceId === 'source');
    const pending = fs.existsSync(busy);
    const track = next.subtitles?.[0];
    h.activate('unrelated');
    const isolated = fs.existsSync(busy);
    h.activate();
    check(() => {
      assert.ifError(result.error);
      assert.equal(result.value.admittedPath, next.path);
      assert.equal(durable?.replacedFiles?.accepted, true);
      assert.ok(pending && isolated);
      assert.equal(track?.state, 'ready');
      assert.match(fs.readFileSync(track.path, 'utf8'), /new subtitle/);
      assert.equal(b.made.length, 1);
      assert.ok(![b.old.path, sub, backup].some(p => fs.existsSync(p)));
      assert.equal(A.local.downloads().find(r => r.path === next.path)?.replacedFiles, undefined);
      retained(b, b.sibling, 'other');
    });
  });
  test(label + 'another retry cannot drop a busy legacy file or cancel the current task early', async check => {
    const b = setup(agent), { unlinkSync } = f.io;
    const old = b.old;
    const legacyPath = path.join(b.local.directory, 'movie.mkv'), sub = path.join(b.local.directory, 'movie.subtitle-7.srt');
    fs.renameSync(old.path, legacyPath);
    fs.renameSync(old.subtitles[0].path, sub);
    old.path = legacyPath;
    old.fileId = undefined;
    old.subtitles[0].path = sub;
    b.local.saveDownloads(A.downloads);
    let again, before, current;
    try {
      f.io.unlinkSync = file => { if (file === legacyPath) throw Error('busy'); unlinkSync(file); };
      await A.retryDownload(old);
      current = A.downloads.find(r => r.mediaSourceId === 'source');
      current.state = 'failed';
      fs.writeFileSync(current.path, 'partial');
      b.local.saveDownloads(A.downloads);
      const priorStops = b.removed.length;
      again = await observe(A.retryDownload(current));
      before = [b.made.length, b.removed.length - priorStops, fs.existsSync(legacyPath), fs.existsSync(current.path),
        b.local.downloads().find(r => r.path === current.path)?.replacedFiles?.extension];
    } finally { f.io.unlinkSync = unlinkSync; }
    await A.retryDownload(current);
    check(() => {
      assert.equal(again.error?.failureCode, 'sync_cache_write_failed');
      assert.deepEqual(before, [1, 0, true, true, 'mkv']);
      assert.equal(b.made.length, 2);
      assert.ok(![legacyPath, sub, current.path].some(p => fs.existsSync(p)));
      retained(b, b.sibling, 'other');
    });
  });
  test(label + 'explicit removal cleans a previous retry even if the replacement has no files', async check => {
    const b = setup(agent), { unlinkSync } = f.io;
    let outcome;
    try {
      f.io.unlinkSync = file => { if (file === b.old.path) throw Error('busy'); unlinkSync(file); };
      outcome = await observe(A.retryDownload(b.old));
    } finally { f.io.unlinkSync = unlinkSync; }
    const current = A.downloads.find(r => r.mediaSourceId === 'source');
    await A.removeDownload(current);
    check(() => {
      assert.ifError(outcome.error);
      assert.ok(!fs.existsSync(b.old.path) && !fs.existsSync(b.old.subtitles[0].path));
      assert.equal(A.local.downloads().length, 1);
      retained(b, b.sibling, 'other');
    });
  });
  for (const [phase, before, after, expected] of [
    ['detail', [false, false], [true, true], [false, false]],
    ['sources', [true, false], [true, true], [true, false]],
    ['space', [true, true], [false, false], [false, false]],
    ['retire', [true, true], [true, false], [true, false]]
  ]) test(label + 'retry cannot gain network permissions during ' + phase, async check => {
    const gate = h.deferred(), entered = h.deferred();
    const wait = async value => { entered.resolve(); await gate.promise; return value; };
    const b = setup(agent, {
      detail: id => phase === 'detail' ? wait(item(id)) : item(id),
      playbackInfo: () => phase === 'sources' ? wait(info()) : info(),
      remove: () => phase === 'retire' ? wait() : undefined
    });
    if (!agent && phase === 'retire') A.tasks.set(b.old.path, { delete: () => wait(true) });
    const saved = f.D.check;
    if (phase === 'space') f.D.check = async (...args) => { await saved.apply(f.D, args); await wait(); };
    const update = ([mobile, roaming]) => A.experience.update(s => { s.downloadMobile = mobile; s.downloadRoaming = roaming; });
    // The failed task's policy must not override the user's new retry choice.
    b.old.network = { mobile: !expected[0], roaming: false };
    b.local.saveDownloads(A.downloads);
    try {
      update(before);
      const pending = observe(A.retryDownload(b.old));
      await Promise.race([entered.promise, pending.then(() => { throw Error('did not reach ' + phase); })]);
      update(after); gate.resolve();
      const { error } = await pending;
      check(() => {
        assert.equal(error, undefined);
        assert.equal(b.made.length, 1);
        const o = b.made[0].options;
        assert.deepEqual(agent ? [o.metered, o.roaming] : [o.enableMetered, o.enableRoaming], expected);
        if (agent) assert.equal(o.network, expected[0] ? 37 : 41);
        const next = b.local.downloads().find(row => row.mediaSourceId === 'source');
        assert.deepEqual(next.network, { mobile: expected[0], roaming: expected[1] });
        replaced(b);
      });
    } finally { gate.resolve(); f.D.check = saved; }
  });
  if (!agent) test('legacy restricted retry keeps the old handle until a permitted retry', async check => {
    const b = setup(false), net = h.platform.get('@ohos.net.connection');
    let deleted = 0;
    const original = { delete: async () => { ++deleted; return true; } };
    A.tasks.set(b.old.path, original);
    net.isDefaultNetMeteredSync = () => true;
    const { error } = await observe(A.retryDownload(b.old));
    const before = [deleted, b.made.length, A.tasks.get(b.old.path) === original, b.local.downloads()[0].failure];
    retained(b);
    A.experience.update(s => { s.downloadMobile = true; });
    await A.retryDownload(b.old);
    check(() => {
      assert.equal(error?.message, 'download_network_restricted');
      assert.deepEqual(before, [0, 0, true, 'download_network_restricted']);
      assert.equal(deleted, 1); assert.equal(b.made.length, 1);
      assert.equal(b.made[0].options.enableMetered, true);
      replaced(b);
    });
  });
  for (const [name, mismatch] of [
    ['different item', { Id: 'elsewhere' }], ['different type', { Type: 'Movie' }],
    ['different show', { SeriesId: 'another' }], ['different season', { SeasonId: 'other' }],
    ['missing season', { SeasonId: undefined }], ['permission revoked', { CanDownload: false }]
  ]) test(label + name + ' leaves both versions and their subtitles intact', async check => {
    const b = setup(agent, {detail: async id => item(id, {...episode, ...mismatch})}, item('episode', episode));
    const {error} = await observe(A.retryDownload(b.old));
    check(() => {
      assert.equal(error?.message, mismatch.CanDownload === false ? 'download_not_allowed' : 'api_response_invalid');
      assert.equal(b.reads(), 0); assert.equal(b.made.length, 0); assert.equal(b.removed.length, 0);
      retained(b); retained(b, b.sibling, 'other');
    });
  });
  for (const mode of ['direct', 'retry']) test(label + mode + ' hides platform diagnostics when creation is rejected', async check => {
    f.expectFailure(agent ? 'agent-create' : 'legacy-create');
    const b = setup(agent, { create() { throw Error('opaque platform diagnostic'); } });
    const { error } = await observe(mode === 'retry' ? A.retryDownload(b.old) : A.download(item('second'), 'source'));
    const rows = b.local.downloads();
    check(() => {
      assert.equal(error?.message, 'download_create_failed');
      assert.equal(rows.length, 2); assert.equal(A.downloads.length, 2);
      assert.equal(b.made.length, 0);
      assert.ok(!JSON.stringify(b.saves).includes('opaque platform diagnostic'));
      if (mode === 'retry') assert.equal(rows.find(row => row.path === b.old.path).failure, 'download_create_failed');
      retained(b); retained(b, b.sibling, 'other');
    });
  });
  for (const failure of ['source', 'space', 'create', 'save', ...(agent ? ['start'] : [])]) {
    test(label + 'retains the old files after ' + failure + ' failure, then replaces only the requested version', async check => {
      let failing = true;
      const b = setup(agent, {
        playbackInfo: () => failing && failure === 'source' ? {MediaSources: [{Id: 'other'}]} : info(),
        create: async () => { if (failing && failure === 'create') throw Error('creation rejected'); },
        start: async () => { if (failing && failure === 'start') throw Error('start rejected'); }
      });
      if (failure === 'create') f.expectFailure(agent ? 'agent-create' : 'legacy-create');
      if (failure === 'start') f.expectFailure('agent-start');
      if (failure === 'space') f.env().free = 1;
      const save = b.local.saveDownloads;
      b.local.saveDownloads = rows => {
        if (failure === 'save' && failing && rows.some(r => r.state === 'downloading')) throw Error('index full');
        save(rows);
      };
      const {error} = await observe(A.retryDownload(b.old));
      assert.ok(error);
      assert.ok(A.downloads.includes(b.old));
      retained(b); retained(b, b.sibling, 'other');
      if (failure === 'source' || failure === 'space') assert.equal(b.removed.length, 0);
      failing = false; f.env().free = 1024 ** 4;
      await A.retryDownload(b.old);
      check(() => { assert.equal(b.reads(), 2); replaced(b); });
    });
  }
  for (const [mode, reason] of [['manual', 'offline_mode'], ['auto', 'network_failed']]) {
    test(label + mode + ' offline blocks manual retry and new admission before metadata', async check => {
      let calls = 0;
      const b = setup(agent, { detail: async id => { ++calls; return item(id); } });
      const network = NetworkPolicy.networkAvailable;
      try {
        if (mode === 'manual') A.experience.update(s => { s.offline = true; });
        else NetworkPolicy.networkAvailable = () => false;
        const retry = await observe(A.retryDownload(b.old)), direct = await observe(A.download(item('new')));
        check(() => {
          assert.equal(retry.error?.message, reason); assert.equal(direct.error?.message, reason);
          assert.equal(calls, 0); assert.equal(b.reads(), 0); assert.equal(b.made.length, 0);
          assert.equal(b.removed.length, 0); retained(b); retained(b, b.sibling, 'other');
        });
      } finally { NetworkPolicy.networkAvailable = network; }
    });
  }
  test(label + 'auto cache disabled allows preparation and offline does not revoke accepted tasks', async check => {
    const b = setup(agent);
    const network = NetworkPolicy.networkAvailable, options = NetworkPolicy.snapshot();
    try {
      NetworkPolicy.publish({ ...options, autoCache: false }); NetworkPolicy.networkAvailable = () => false;
      await A.retryDownload(b.old);
      A.experience.update(s => { s.offline = true; });
      await b.emit(b.made[0], agent ? 'completed' : 'complete', 100);
      check(() => {
        assert.equal(b.made.length, 1);
        assert.equal(b.local.downloads().find(row => row.mediaSourceId === 'source').state, 'complete');
        retained(b, b.sibling, 'other');
      });
    } finally { NetworkPolicy.networkAvailable = network; NetworkPolicy.publish(options); }
  });
  for (const phase of ['detail', 'sources', 'space']) {
    test(label + 'offline during ' + phase + ' keeps the failed record and permits a later retry', async check => {
      const gate = h.deferred(), entered = h.deferred();
      const wait = async result => { entered.resolve(); await gate.promise; return result; };
      const b = setup(agent, {
        detail: async id => phase === 'detail' ? wait(item(id)) : item(id),
        playbackInfo: async () => phase === 'sources' ? wait(info()) : info()
      });
      b.old.failure = 'original failure'; b.local.saveDownloads(A.downloads);
      const previous = b.local.downloads(), saved = f.D.check;
      if (phase === 'space') f.D.check = async (...args) => { await saved.apply(f.D, args); await wait(); };
      try {
        const pending = observe(A.retryDownload(b.old));
        await Promise.race([entered.promise, pending.then(() => { throw Error('preparation did not reach ' + phase); })]);
        A.experience.update(s => { s.offline = true; }); gate.resolve();
        const { error } = await pending;
        const after = b.local.downloads(), made = b.made.length, removed = b.removed.length, reads = b.reads();
        const contents = fs.existsSync(b.old.path) && fs.readFileSync(b.old.path, 'utf8');
        A.experience.update(s => { s.offline = false; });
        const later = await observe(A.retryDownload(b.old));
        check(() => {
          assert.equal(error?.message, 'offline_mode'); assert.deepEqual(after, previous);
          assert.equal(made, 0); assert.equal(removed, 0); assert.equal(contents, 'old');
          assert.equal(reads, phase === 'detail' ? 0 : 1); assert.equal(later.error, undefined);
          assert.equal(b.made.length, 1); replaced(b);
        });
      } finally { gate.resolve(); f.D.check = saved; }
    });
  }
  test(label + 'manual offline while waiting for admission never creates the new task', async check => {
    const b = setup(agent), held = h.deferred();
    const lock = A.mutation('download-admission', () => held.promise);
    const pending = observe(A.download(item('new')));
    A.experience.update(s => { s.offline = true; }); held.resolve(); await lock;
    const { error } = await pending;
    check(() => {
      assert.equal(error?.message, 'offline_mode'); assert.equal(b.reads(), 0); assert.equal(b.made.length, 0);
      retained(b); retained(b, b.sibling, 'other');
    });
  });
  const choices = [{ Id: 'first', Name: 'Original' }, { Id: 'later', Name: 'Remembered' }];
  function oldTask(id, sources = choices) {
    const b = setup(agent, { playbackInfo: async () => ({ MediaSources: sources }) });
    b.old.mediaSourceId = id;
    b.local.saveDownloads(A.downloads);
    A.downloads = b.local.downloads();
    A.experience.update(s => { s.rememberDownloadSource = true; s.sourcePreference = 'Remembered'; });
    return { ...b, old: A.downloads.find(row => row.path === b.old.path) };
  }
  for (const [name, id] of [['missing', undefined], ['empty', ''], ['whitespace', ' \t\u00a0\u001c\u3000']]) {
    test(label + name + ' source retries the first server version despite a newer preference', async check => {
      const b = oldTask(id);
      await A.retryDownload(b.old);
      check(() => {
        assert.equal(b.made.length, 1); assert.ok(b.made[0].options.url.endsWith('/movie/first'));
        assert.equal(A.experience.snapshot().sourcePreference, 'Original');
        assert.equal(b.local.downloads().find(row => row.state === 'downloading').mediaSourceId, 'first');
        assert.equal(fs.existsSync(b.old.path), false); retained(b, b.sibling, 'other');
      });
    });
  }
  test(label + 'retry preserves significant spaces in a nonblank source', async check => {
    const b = oldTask(' first ', [...choices, { Id: ' first ', Name: 'Exact' }]);
    await A.retryDownload(b.old);
    check(() => {
      assert.equal(b.local.downloads().find(row => row.state === 'downloading').mediaSourceId, ' first ');
      assert.equal(A.experience.snapshot().sourcePreference, 'Exact'); retained(b, b.sibling, 'other');
    });
  });
  for (const [name, list, reason] of [['unavailable', [], 'no_download_source'],
    ['already downloaded', [{ Id: 'other' }, ...choices], 'download_exists']]) {
    test(label + 'blank source keeps the old files when the first version is ' + name, async check => {
      const b = oldTask('', list);
      const { error } = await observe(A.retryDownload(b.old));
      check(() => {
        assert.equal(error?.message, reason); assert.equal(b.made.length, 0); assert.equal(b.removed.length, 0);
        assert.equal(A.experience.snapshot().sourcePreference, 'Remembered');
        retained(b); retained(b, b.sibling, 'other');
      });
    });
  }
  const compact = 'a'.repeat(32), alias = 'AAAAAAAA-AAAA-AAAA-AAAA-AAAAAAAAAAAA';
  test(label + 'UUID alias cannot duplicate a completed source', async check => {
    const b = setup(agent, {}, item(compact));
    const { error } = await observe(A.download(item(alias), 'other'));
    check(() => {
      assert.equal(error?.message, 'download_exists');
      assert.equal(b.made.length, 0); assert.equal(b.removed.length, 0);
      retained(b); retained(b, b.sibling, 'other');
    });
  });
  test(label + 'retry respects a completed alias of the same source', async check => {
    const b = setup(agent, {}, item(compact));
    b.sibling.id = alias; b.sibling.item = item(alias); b.sibling.mediaSourceId = 'source';
    b.local.saveDownloads(A.downloads);
    const { error } = await observe(A.retryDownload(b.old));
    check(() => {
      assert.equal(error?.message, 'download_exists');
      assert.equal(b.made.length, 0); assert.equal(b.removed.length, 0);
      retained(b); retained(b, b.sibling, 'other');
    });
  });
  test(label + 'source IDs remain case sensitive across item aliases', async check => {
    const b = setup(agent, { playbackInfo: async () => ({ MediaSources: [{ Id: 'OTHER' }] }) }, item(compact));
    await A.download(item(alias), 'OTHER');
    check(() => {
      assert.equal(b.made.length, 1); assert.ok(b.made[0].options.url.endsWith('/' + alias + '/OTHER'));
      retained(b); retained(b, b.sibling, 'other');
    });
  });
  test(label + 'default movie playback resolves an existing file across UUID aliases', async check => {
    const b = setup(agent, {}, item(compact));
    const route = await A.playback(item(alias), 'other');
    check(() => {
      assert.equal(route.filePath, b.sibling.path); assert.equal(b.reads(), 0);
    });
  });
  test(label + 'UUID alias keeps the original account key and version', async check => {
    const alias = 'AAAAAAAA-AAAA-AAAA-AAAA-AAAAAAAAAAAA';
    const b = setup(agent, { detail: async () => item(alias) }, item('a'.repeat(32)));
    await A.retryDownload(b.old);
    check(() => {
      assert.equal(b.reads(), 1);
      assert.ok(b.made[0].options.url.endsWith('/' + b.old.id + '/source'));
      replaced(b);
    });
  });
  for (const change of ['complete', 'remove', 'switch']) test(label + 'late replacement after ' + change, async check => {
    const barrier = h.deferred(), entered = h.deferred();
    const b = setup(agent, {create: async () => { entered.resolve(); await barrier.promise; }});
    const run = observe(A.retryDownload(b.old));
    await entered.promise;
    retained(b);
    if (change === 'complete') { b.old.state = 'complete'; b.local.saveDownloads(A.downloads); }
    if (change === 'remove') await A.removeDownload(b.old);
    if (change === 'switch') h.activate('another');
    barrier.resolve();
    const {error} = await run;
    check(() => {
      assert.ok(error); assert.ok(b.removed.includes('1'));
      if (change === 'switch') assert.equal(A.downloads.length, 0);
      if (change === 'remove') {
        if (agent) assert.deepEqual(b.removed, ['99', '1']);
        assert.equal(b.local.downloads().length, 1); assert.equal(fs.existsSync(b.old.path), false);
      } else retained(b);
      if (change === 'complete') assert.equal(b.local.downloads().find(row => row.path === b.old.path).state, 'complete');
      retained(b, b.sibling, 'other');
    });
  });
  test(label + 'second retry cannot overtake a pending detail check', async check => {
    let details = 0;
    const gate = h.deferred();
    const b = setup(agent, {detail: id => ++details === 1 ? gate.promise : item(id)});
    const first = observe(A.retryDownload(b.old));
    const duplicate = observe(A.retryDownload(b.old));
    await settle();
    const during = [details, b.reads(), b.made.length];
    gate.resolve(item('movie', {CanDownload: false}));
    const [denied, skipped] = await Promise.all([first, duplicate]);
    check(() => {
      assert.deepEqual(during, [1, 0, 0]);
      assert.equal(denied.error?.message, 'download_not_allowed');
      assert.equal(skipped.error?.message, 'download_exists');
      assert.equal(b.made.length, 0); retained(b); retained(b, b.sibling, 'other');
    });
  });
  test(label + 'overlapping retries cannot replay a failed request and a fresh retry is allowed', async check => {
    let details = 0;
    const gate = h.deferred(), entered = h.deferred();
    const b = setup(agent, {
      detail: id => { ++details; return item(id); },
      playbackInfo: () => { entered.resolve(); return b.reads() === 1 ? gate.promise : info(); }
    });
    const first = observe(A.retryDownload(b.old));
    await entered.promise;
    const duplicate = observe(A.retryDownload(b.old));
    gate.resolve({ MediaSources: [] });
    const outcomes = await Promise.all([first, duplicate]);
    const before = [details, b.reads(), b.made.length, b.removed.length];
    const fresh = await observe(A.retryDownload(b.old));
    check(() => {
      assert.deepEqual(outcomes.map(r => r.error?.message), ['no_download_source', 'download_exists']);
      assert.deepEqual(before, [1, 1, 0, 0]);
      assert.equal(fresh.error, undefined); assert.equal(details, 2);
      assert.equal(b.reads(), 2); assert.equal(b.made.length, 1); replaced(b);
    });
  });
  for (const first of ['remove', 'retry']) test(label + first + ' owns a pending platform cancellation', async check => {
    const gate = h.deferred(), entered = h.deferred();
    let stops = 0, details = 0;
    const stop = async () => { ++stops; entered.resolve(); await gate.promise; return true; };
    const b = setup(agent, {remove: stop, detail: id => { ++details; return item(id); }});
    if (!agent) A.tasks.set(b.old.path, {delete: stop});
    const owner = observe(first === 'remove' ? A.removeDownload(b.old) : A.retryDownload(b.old));
    await entered.promise;
    const remove = observe(A.removeDownload(b.old)), retry = observe(A.retryDownload(b.old));
    await settle();
    const during = [stops, details, b.reads(), b.made.length];
    retained(b); retained(b, b.sibling, 'other');
    gate.resolve();
    const [winner, skippedRemove, skippedRetry] = await Promise.all([owner, remove, retry]);
    check(() => {
      assert.deepEqual(during, first === 'remove' ? [1, 0, 0, 0] : [1, 1, 1, 0]);
      assert.equal(winner.error, undefined);
      assert.equal(skippedRemove.error?.message, 'cancel_download_failed');
      assert.equal(skippedRetry.error?.message, 'download_exists');
      assert.equal(stops, 1); assert.equal(fs.existsSync(b.old.path), false);
      if (first === 'retry') replaced(b);
      else { assert.equal(b.local.downloads().length, 1); retained(b, b.sibling, 'other'); }
    });
  });
  test(label + 'removal invalidates pending retry even when cancellation fails', async check => {
    const gate = h.deferred(), entered = h.deferred();
    let stops = 0, details = 0;
    const stop = async () => { if (++stops === 1) throw Error('cancel_download_failed'); return true; };
    const b = setup(agent, {
      remove: stop, detail: id => { ++details; entered.resolve(); return details === 1 ? gate.promise : item(id); }
    });
    if (!agent) A.tasks.set(b.old.path, {delete: stop});
    const old = observe(A.retryDownload(b.old));
    await entered.promise;
    const removal = await observe(A.removeDownload(b.old));
    retained(b);
    gate.resolve(item());
    const late = await old;
    const before = [b.reads(), b.made.length, stops];
    const next = await observe(A.retryDownload(b.old));
    check(() => {
      assert.equal(removal.error?.message, 'cancel_download_failed');
      assert.equal(late.error?.message, 'download_exists'); assert.deepEqual(before, [0, 0, 1]);
      assert.equal(next.error, undefined); assert.equal(stops, 2); replaced(b);
    });
  });
  test(label + 'removal of another version proceeds during a retry', async check => {
    const gate = h.deferred(), entered = h.deferred();
    const b = setup(agent, {detail: () => { entered.resolve(); return gate.promise; }});
    const pending = observe(A.retryDownload(b.old));
    await entered.promise;
    await A.removeDownload(b.sibling);
    const remaining = b.local.downloads().map(row => row.mediaSourceId);
    gate.resolve(item());
    const outcome = await pending;
    check(() => {
      assert.deepEqual(remaining, ['source']); assert.equal(outcome.error, undefined);
      assert.equal(b.made.length, 1); assert.equal(b.local.downloads().length, 1);
      assert.equal(fs.existsSync(b.sibling.path), false);
    });
  });
  test(label + 'overlapping retries leave one live replacement and a single source query', async check => {
    const gate = h.deferred();
    const b = setup(agent, {playbackInfo: () => gate.promise});
    const tasks = [observe(A.retryDownload(b.old)), observe(A.retryDownload(b.old))];
    await settle(); gate.resolve(info());
    const outcomes = await Promise.all(tasks);
    check(() => {
      assert.equal(outcomes.filter(r => !r.error).length, 1); assert.equal(b.made.length, 1);
      assert.equal(b.reads(), 1); replaced(b);
    });
  });
  test(label + 'switching accounts at publication cannot submit a transfer to the new account', async check => {
    const b = setup(agent);
    let changed = false;
    A.downloadListener = () => {
      if (!A.downloads.includes(b.old)) {
        changed = true; A.downloadListener = undefined;
        const next = h.activate('new-owner');
        next.playbackInfo = () => { throw Error('wrong-owner'); };
      }
    };
    const {error} = await observe(A.retryDownload(b.old));
    check(() => {
      assert.equal(changed, true); assert.equal(error?.message, 'login_required');
      assert.equal(b.made.length, 1); assert.equal(A.downloads.length, 0);
      assert.equal(A.local.downloads().length, 0); replaced(b);
    });
  });
}
test('cleanup never interprets an account index as an old video', async check => {
  const b = setup(false);
  const file = path.join(b.local.directory, 'library.json');
  const owner = { ...b.old, id: 'library', item: item('library'),
    replacedFiles: { extension: 'json', tracks: [], accepted: true } };
  b.local.saveSnapshot(h.snapshot([item('keep')]));
  const before = fs.readFileSync(file);
  b.local.saveDownloads([owner, b.sibling]);
  h.activate();
  check(() => {
    assert.deepEqual(fs.readFileSync(file), before);
    assert.equal(A.local.downloads()[0].replacedFiles, undefined);
    retained(b, b.sibling, 'other');
  });
});
test('pending agent start cannot retire the prior files on cold account activation', async check => {
  const gate = h.deferred(), entered = h.deferred();
  const b = setup(true, { start: async () => { entered.resolve(); await gate.promise; } });
  const action = observe(A.retryDownload(b.old));
  await Promise.race([entered.promise, action.then(() => { throw Error('start skipped'); })]);
  const published = b.local.downloads().find(r => r.mediaSourceId === 'source');
  h.activate();
  gate.resolve();
  const stale = await action;
  const kept = fs.existsSync(b.old.path) && fs.existsSync(b.old.subtitles[0].path);
  const row = A.downloads.find(r => r.path === published.path);
  fs.writeFileSync(row.path, 'accepted');
  row.state = 'complete';
  A.local.saveDownloads(A.downloads);
  h.activate();
  check(() => {
    assert.equal(stale.error?.message, 'login_required');
    assert.equal(published.replacedFiles?.accepted, false);
    assert.ok(kept);
    assert.ok(!fs.existsSync(b.old.path) && !fs.existsSync(b.old.subtitles[0].path));
    assert.equal(fs.readFileSync(row.path, 'utf8'), 'accepted');
    retained(b, b.sibling, 'other');
  });
});
test('cold retry cleanup ignores malformed, active, legacy metadata and traversal targets', async check => {
  const b = setup(false);
  const sub = b.old.subtitles[0].path;
  const video = fs.readFileSync(b.old.path);
  const neighbor = path.join(b.local.directory, 'outside.mp4');
  fs.writeFileSync(neighbor, 'keep');
  const base = { fileId: b.old.fileId, extension: 'mp4', tracks: [7], accepted: true };
  const candidates = [null, {...base, tracks: [7, -1]}, {...base, tracks: '7'}, {...base, fileId: '../outside'},
    {...base, extension: '../outside.mp4'}, {...base, accepted: 1}, {...base, fileId: b.sibling.fileId},
    {...base, fileId: undefined, extension: 'json'}];
  for (const value of candidates) {
    const r = { ...b.old, fileId: 'c'.repeat(32), path: path.join(b.local.directory, 'download-' + 'c'.repeat(32) + '.mp4'),
      subtitles: [], replacedFiles: value };
    b.local.saveDownloads([r, b.sibling]);
    h.activate();
    const rows = A.local.downloads();
    check(() => {
      assert.equal(rows.length, 2);
      assert.equal(rows[0].replacedFiles, undefined);
      assert.equal(A.local.recovered, false);
    });
  }
  check(() => {
    assert.deepEqual(fs.readFileSync(b.old.path), video);
    assert.ok(fs.existsSync(sub));
    assert.equal(fs.readFileSync(neighbor, 'utf8'), 'keep');
    retained(b, b.sibling, 'other');
  });
});
f.run(tests, 'download retry identity').catch(error => { console.error(error); process.exitCode = 1; });
