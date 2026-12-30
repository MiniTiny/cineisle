// Real generated clients and account store. Network replies and media contents are fixtures.
const fs = require('node:fs'), path = require('node:path');
const f = require('./catalog-contract-fixture.cjs').make('series-resume-queue');
const { A, h, assert, response, page, observed } = f;
const tests = [], test = (name, action) => tests.push({ name, action });
const series = { Id: 'show', Name: 'Show', Type: 'Series' };
const ep = (n, more = {}) => ({
  Id: 'e' + n, Name: 'Episode ' + n, Type: 'Episode', IndexNumber: n, SeriesId: series.Id,
  SeasonId: 'one', ParentIndexNumber: 1, RunTimeTicks: 1200000000, ...more
});
const empty = ep(2, { MediaSources: [] });
const missing = ep(2, { LocationType: 'Virtual', MediaSources: [{ Id: 'ghost' }] });
const ready = ep(3, { MediaSources: [{ Id: 'movie' }] });
const play = () => A.detailPlayback(series);
const streams = () => f.requests().filter(r => r.url.pathname.endsWith('/PlaybackInfo')).map(r => r.url.pathname.split('/').at(-2));
const calls = name => f.requests().filter(r => r.url.pathname.endsWith('/' + name));
function setup(rows, { version, anchor = ep(2), mode, server = true, batch = 1, queue, preference } = {}) {
  const c = f.client(version);
  if (mode) A.saveAutoNext(mode);
  f.provider(url => {
    if (url.pathname.endsWith('/Items/e2')) return response(anchor);
    if (url.pathname.endsWith('/Resume')) return response(page([anchor]));
    if (url.pathname.endsWith('/NextUp')) return response(page([anchor]));
    if (url.pathname.endsWith('/Episodes')) {
      const offset = Number(url.searchParams.get('startIndex'));
      return queue ? queue(offset) : response(page(rows.slice(offset, offset + batch), rows.length));
    }
    if (url.pathname.endsWith('/Users/Me')) {
      return preference ? preference() : response({ Id: c.session.userId, Configuration: { EnableNextEpisodeAutoPlay: server } });
    }
    if (url.pathname.endsWith('/PlaybackInfo')) return response({ MediaSources: [{ Id: 'stream' }] });
    assert.fail('Unexpected HTTP operation');
  });
}
for (const version of ['10.8.9', '10.10.0']) for (const entry of ['detail', 'resume']) {
  test(version + ' ' + entry + ' rechecks a virtual episode before streaming its same-season successor', async check => {
    setup([missing, ready], { version, anchor: missing });
    const item = entry === 'detail' ? await A.client.detail('e2') : (await A.client.resume())[0];
    const route = await A.detailPlayback(item);
    check(() => {
      assert.equal(item.MissingEpisode, true);
      assert.equal(route.item.Id, 'e3');
      assert.deepEqual(streams(), ['e3']);
      assert.equal(calls('NextUp').length, 0);
      assert.equal(calls('Me').length, 1);
      assert.deepEqual(calls('Episodes').map(r => ['seasonId', 'startItemId', 'startIndex'].map(k =>
        r.url.searchParams.get(k))), [['one', 'e2', '0'], ['one', 'e2', '1']]);
    });
  });
}
for (const [name, options, rows, expected, source = ''] of [
  ['server preference off', {server: false}, [missing, ready], 'no_playable_episode'],
  ['local preference off', {mode: 'off'}, [missing, ready], 'no_playable_episode'],
  ['specific source', {mode: 'on'}, [missing, ready], 'no_playable_episode', 'ghost'],
  ['no series', {anchor: {...missing, SeriesId: undefined}}, [missing, ready], 'episode_order_unknown'],
  ['no season', {anchor: {...missing, SeasonId: undefined}}, [missing, ready], 'episode_order_unknown'],
  ['anchor absent', {}, [ready], 'episode_queue_failed'],
  ['origin denied', {}, [{...missing, PlayAccess: 'None'}, ready], 'play_not_allowed'],
  ['target denied', {}, [missing, {...ready, PlayAccess: 'None'}, ep(4)], 'play_not_allowed'],
  ['another season', {}, [missing, {...ready, SeasonId: 'two'}], 'episode_queue_failed'],
  ['late authorization failure', {queue: n => n ? response({}, 403) : response(page([missing], 2))}, [], 'permission_denied']
]) test('virtual episode direct start refuses ' + name, async check => {
  setup(rows, { anchor: missing, ...options });
  const item = await A.client.detail('e2');
  const {error} = await observed(A.detailPlayback(item, source));
  check(() => {
    assert.equal(error?.message, expected);
    assert.deepEqual(streams(), []);
    if (source || options.mode || !item.SeriesId || !item.SeasonId) assert.equal(calls('Me').length, 0);
    if (!item.SeriesId || !item.SeasonId) assert.equal(calls('Episodes').length, 0);
  });
});
test('a refreshed real episode retains its own playback position and honors restart', async check => {
  setup([ep(2, {UserData: {PlaybackPositionTicks: 510000000}}), ready], {anchor: missing});
  const item = await A.client.detail('e2');
  const resumed = await A.detailPlayback(item), restart = await A.detailPlayback(item, '', false, true);
  check(() => {
    assert.equal(resumed.item.UserData.PlaybackPositionTicks, 510000000);
    assert.equal(restart.item.UserData.PlaybackPositionTicks, 0);
    assert.deepEqual(streams(), ['e2', 'e2']);
    assert.equal(calls('Me').length, 0);
  });
});
test('explicit local copy and offline direct episode stay pinned despite a virtual marker', async check => {
  setup([missing, ready], { anchor: missing });
  const item = await A.client.detail('e2');
  const file = path.join(A.local.directory, 'e2.mp4');
  fs.writeFileSync(file, 'episode');
  A.downloads = [{ id: 'e2', item: ep(2), mediaSourceId: 'v1', state: 'complete', path: file }];
  const explicit = await A.detailPlayback(item, 'v1', false, false, file);
  const local = await A.detailPlayback(item, '', true);
  fs.unlinkSync(file);
  const lost = await observed(A.detailPlayback(item, 'v1', false, false, file));
  check(() => {
    assert.equal(explicit.filePath, file);
    assert.equal(local.filePath, file);
    assert.equal(lost.error?.message, 'next_not_downloaded');
    assert.equal(f.requests().length, 1);
  });
});
test('a normal episode ignores a spoofed domain flag without fetching a queue', async check => {
  setup([], {anchor: ep(2, {MissingEpisode: true, MediaSources: []})});
  const item = await A.client.detail('e2');
  const route = await A.detailPlayback(item);
  check(() => {
    assert.equal(item.MissingEpisode, undefined);
    assert.equal(route.item.Id, 'e2');
    assert.deepEqual(streams(), ['e2']);
    assert.equal(calls('Episodes').length, 0);
  });
});
for (const version of ['10.8.9', '10.10.0']) {
  for (const [kind, first] of [['missing', missing], ['empty', empty]]) {
    test(version + ' starts at the confirmed season anchor and skips ' + kind, async check => {
      setup([first, ready, ep(4)], { version });
      const route = await play();
      check(() => {
        assert.equal(route.item.Id, 'e3');
        assert.deepEqual(streams(), ['e3']);
        assert.equal(calls('Me').length, 1);
        const pages = calls('Episodes').map(r => r.url);
        assert.deepEqual(pages.map(u => u.searchParams.get('startIndex')), ['0', '1', '2']);
        for (const url of pages) {
          assert.ok(url.pathname.endsWith('/Shows/show/Episodes'));
          const query = url.searchParams;
          assert.equal(query.get('seasonId'), 'one'); assert.equal(query.get('startItemId'), 'e2');
          assert.equal(query.get('userId'), 'a'); assert.equal(query.get('limit'), '200');
          assert.deepEqual(query.getAll('fields'), ['MediaSources']); assert.equal(query.has('isMissing'), false);
        }
      });
    });
  }
  test(version + ' uses a later confirmed position and tolerates a server returning earlier rows', async check => {
    setup([ep(1), ep(2, { UserData: { PlaybackPositionTicks: 370000000 } }), ready], {version});
    const route = await play();
    check(() => {
      assert.equal(route.item.UserData.PlaybackPositionTicks, 370000000);
      assert.deepEqual(streams(), ['e2']); assert.equal(calls('Me').length, 0);
    });
  });
  test(version + ' preserves NextUp user data when omitted and honors restart', async check => {
    setup([ep(2)], {version, anchor: ep(2, { UserData: { PlaybackPositionTicks: 140000000 } })});
    const keep = await play(), restart = await A.detailPlayback(series, '', false, true);
    check(() => {
      assert.equal(keep.item.UserData.PlaybackPositionTicks, 140000000);
      assert.equal(restart.item.UserData.PlaybackPositionTicks, 0);
    });
  });
}
for (const [name, opts, allowed] of [
  ['server off', {server: false}, false], ['local off', {mode: 'off'}, false],
  ['local on', {mode: 'on', server: false}, true]
]) test('skipping a placeholder respects ' + name, async check => {
  setup([missing, ready], opts);
  const {value, error} = await observed(play());
  check(() => {
    assert.equal(calls('Me').length, opts.mode ? 0 : 1);
    if (allowed) { assert.ifError(error); assert.equal(value.item.Id, 'e3'); }
    else assert.equal(error?.message, 'no_playable_episode');
    assert.deepEqual(streams(), allowed ? ['e3'] : []);
  });
});
for (const [name, rows, expected, options] of [
  ['anchor unavailable', [], 'no_playable_episode'],
  ['only virtual', [missing], 'no_playable_episode'],
  ['lost anchor', [ready], 'episode_queue_failed'],
  ['wrong season', [empty, ep(3, { SeasonId: 'two' })], 'episode_queue_failed'],
  ['wrong series', [empty, ep(3, { SeriesId: 'other' })], 'episode_queue_failed'],
  ['no confirmed season', [ep(2, {SeasonId: undefined, MediaSources: []}), ready], 'no_playable_episode', {anchor: ep(2, {SeasonId: undefined})}],
  ['duplicate after playable target', [empty, ready, ep(2)], 'episode_queue_failed'],
  ['restricted starting row', [ep(2, { PlayAccess: 'None', MediaSources: [] }), ready], 'play_not_allowed'],
  ['restricted later row', [missing, ep(3, { PlayAccess: 'None' }), ep(4)], 'play_not_allowed'],
  ['HTTP 403 after a valid first page', [], 'permission_denied', {queue: n => n ? response({}, 403) : response(page([ep(2)], 2))}],
  ['invalid location', [ep(2, { LocationType: 'unknown' })], 'api_response_invalid'],
  ['authentication while reading preference', [empty, ready], 'login_expired', {preference: () => response({}, 401)}]
]) test('no substitute or playback request after ' + name, async check => {
  setup(rows, options);
  const r = await observed(play());
  check(() => { assert.equal(r.error?.message, expected); assert.deepEqual(streams(), []); });
});
test('UUID aliases retain the refreshed identity, the local file and its subtitles', async check => {
  const id = 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa', alias = 'AAAAAAAA-AAAA-AAAA-AAAA-AAAAAAAAAAAA';
  setup([ep(2, {Id: alias, MediaSources: []}), ready], { anchor: ep(2, {Id: id}) });
  const file = path.join(A.local.directory, 'current.mp4');
  fs.writeFileSync(file, 'fixture');
  A.downloads = [{id, path: file, state: 'complete', item: ep(2, {Id: id}), mediaSourceId: 'local',
    subtitles: [{path: 'current.srt'}]}];
  const route = await play();
  check(() => {
    assert.equal(route.item.Id, alias); assert.equal(route.mediaSourceId, 'local');
    assert.equal(route.filePath, file); assert.equal(route.subtitles[0].path, 'current.srt');
    assert.equal(calls('Me').length, 0); assert.deepEqual(streams(), []);
  });
});
for (const step of ['page', 'preference']) test('changing accounts cancels the delayed ' + step, async check => {
  const wait = h.deferred(), entered = h.deferred();
  const hold = () => { entered.resolve(); return wait.promise; };
  setup([empty, ready], step === 'page' ? {queue: hold} : {preference: hold});
  const run = observed(play()); await entered.promise;
  h.activate('other');
  wait.resolve(response(step === 'page' ? page([ep(2)], 2) : {Id: 'a', Configuration: {EnableNextEpisodeAutoPlay: true}}));
  const {error} = await run;
  check(() => {
    assert.equal(error?.message, 'login_required'); assert.deepEqual(streams(), []);
    assert.equal(calls('Episodes').length, step === 'page' ? 1 : 2);
    assert.equal(A.experience.snapshot().serverAutoNext, undefined);
  });
});

for (const phase of ['NextUp', 'Episodes', 'Me', 'PlaybackInfo']) {
  for (const change of ['token', 'store', 'visit']) test(phase + ' drops retired ' + change + ' before continuing', async check => {
    const c = f.client(), wait = h.deferred(), entered = h.deferred();
    let active = true;
    const visit = { current: () => active };
    f.provider(url => {
      const name = url.pathname.split('/').at(-1);
      const result = { NextUp: page([empty]), Episodes: page([empty, ready]),
        Me: { Id: c.session.userId, Configuration: { EnableNextEpisodeAutoPlay: true } },
        PlaybackInfo: { MediaSources: [{ Id: 'stream' }] } }[name];
      if (name === phase) { entered.resolve(response(result)); return wait.promise; }
      return response(result);
    });
    const old = A.experience;
    const task = observed(A.detailPlayback(series, '', false, false, '', visit));
    const reply = await entered.promise;
    if (change === 'token') c.session.token += '-changed';
    else if (change === 'store') A.experience = undefined;
    else active = false;
    wait.resolve(reply);
    const { error, value } = await task;
    A.experience = old;
    const phases = ['NextUp', 'Episodes', 'Me', 'PlaybackInfo'];
    check(() => {
      assert.equal(value, undefined); assert.ok(error);
      assert.deepEqual(f.requests().map(r => r.url.pathname.split('/').at(-1)), phases.slice(0, phases.indexOf(phase) + 1));
      assert.equal(old.snapshot().serverAutoNext, phase === 'PlaybackInfo' ? true : undefined);
    });
  });
}
for (const direction of ['nextPlayback', 'previousPlayback']) {
  test(direction + ' does not page or fallback after the session changes', async check => {
    const c = f.client(), wait = h.deferred(), entered = h.deferred();
    f.provider(url => {
      if (url.pathname.endsWith('/PlaybackInfo')) return response({ MediaSources: [{ Id: 'stream' }] });
      if (url.searchParams.get('startIndex') === '0') { entered.resolve(); return wait.promise; }
      return response(page([ready], 3));
    });
    const task = observed(A[direction]({ item: ep(2), offline: false }));
    await entered.promise; c.session.deviceId += '-new';
    wait.resolve(response(page([ep(1), ep(2)], 3)));
    const { error } = await task;
    check(() => {
      assert.equal(error?.message, 'login_required'); assert.equal(calls('Episodes').length, 1);
      assert.deepEqual(streams(), []);
    });
  });
}
test('cancelling a cold source leaves shared negotiation available to a new episode', async check => {
  f.client('', true);
  const wait = h.deferred(), entered = h.deferred(), visit = { current: () => true };
  f.provider(url => {
    if (url.pathname.endsWith('/System/Info/Public')) { entered.resolve(); return wait.promise; }
    return response({ MediaSources: [{ Id: 'stream' }] });
  });
  const old = observed(A.playback(ep(1), 'stream', false, [{ Id: 'stream' }], visit));
  await entered.promise;
  const fresh = A.detailPlayback(ready);
  visit.cancel?.();
  wait.resolve(response({ Id: 'server', ProductName: 'Jellyfin Server', Version: '10.10.0' }));
  const { error } = await old, route = await fresh;
  check(() => {
    assert.ok(error); assert.equal(calls('Public').length, 1);
    assert.equal(route.item.Id, 'e3'); assert.deepEqual(streams(), ['e3']);
  });
});
test('one cancelled page settles while a second reader and the old native response are pending', async check => {
  f.client();
  const gates = [h.deferred(), h.deferred()], started = [h.deferred(), h.deferred()];
  let i = 0;
  f.provider(url => {
    if (url.pathname.endsWith('/PlaybackInfo')) return response({ MediaSources: [{ Id: 'stream' }] });
    const n = i++; started[n].resolve(); return gates[n].promise;
  });
  const visit = { current: () => true }, from = { item: ep(2), offline: false };
  let firstDone = false, secondDone = false;
  const old = observed(A.nextPlayback(from, visit)).then(v => { firstDone = true; return v; });
  await started[0].promise;
  const fresh = observed(A.previousPlayback(from)).then(v => { secondDone = true; return v; });
  await started[1].promise;
  visit.cancel?.(); await new Promise(setImmediate);
  const early = [firstDone, secondDone];
  gates.forEach(g => g.resolve(response(page([ep(1), ep(2), ready]))));
  const first = await old, second = await fresh;
  check(() => {
    assert.deepEqual(early, [true, false]); assert.ok(first.error);
    assert.equal(second.value.item.Id, 'e1'); assert.deepEqual(streams(), ['e1']);
  });
});
for (const retire of [true, false]) test('backup identity probe, retired=' + retire, async check => {
  const c = f.client(), wait = h.deferred(), entered = h.deferred();
  const primary = c.session.server, backup = 'https://backup.invalid';
  c.session.addresses = [primary, backup];
  f.provider(url => {
    if (url.pathname.endsWith('/System/Info/Public')) { entered.resolve(); return wait.promise; }
    if (url.origin !== backup) return response({}, 503);
    return response({ MediaSources: [{ Id: 'stream' }] });
  });
  const task = observed(A.detailPlayback(ready));
  await entered.promise;
  if (retire) c.session.userId = 'replacement';
  wait.resolve(response({ Id: c.session.serverId, ProductName: 'Jellyfin Server', Version: '10.10.0' }));
  const result = await task;
  check(() => {
    assert.equal(c.session.server, retire ? primary : backup); assert.equal(streams().length, retire ? 1 : 2);
    if (retire) assert.ok(result.error);
    else assert.equal(result.value.mediaSourceId, 'stream');
  });
});

if (require.main === module) f.run(tests).catch(error => { console.error(error); process.exitCode = 1; });
module.exports = tests;
