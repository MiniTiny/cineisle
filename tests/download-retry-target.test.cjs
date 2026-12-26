// Real AppService, filesystem and account index. HTTP and both download APIs use fixtures.
const f = require('./download-contract-fixture.cjs');
const { A, h, assert, backend, item, record, observe, settle, fs, path } = f;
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
        assert.equal(b.local.downloads().length, 1); assert.equal(fs.existsSync(b.old.path), false);
      } else retained(b);
      if (change === 'complete') assert.equal(b.local.downloads().find(row => row.path === b.old.path).state, 'complete');
      retained(b, b.sibling, 'other');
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
f.run(tests, 'download retry identity').catch(error => { console.error(error); process.exitCode = 1; });
