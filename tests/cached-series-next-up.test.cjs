// Exercise the actual detail, catalog and playback entry points. File contents are fixtures, not decodable media.
const fs = require('node:fs'), path = require('node:path');
const f = require('./catalog-contract-fixture.cjs').make('cached-series-next-up');
const { h, A, assert, response, page, observed } = f;
const { loadDetail } = h.load('service/DetailData.ets');
const { cachedHome } = h.load('service/HomeFeed.ets');
const { NetworkPolicy, NetworkOptions } = h.load('utils/NetworkOptions.ts');
const { AppFailure } = h.load('utils/Failures.ts');
const tests = [], test = (name, run) => tests.push({ name, action: async check => {
  NetworkPolicy.publish(new NetworkOptions()); NetworkPolicy.networkAvailable = undefined;
  try { await run(check); } finally { NetworkPolicy.networkAvailable = undefined; NetworkPolicy.publish(new NetworkOptions()); }
}});
const show = { Id: 'show', Name: 'Series', Type: 'Series' };
const season = { Id: 'one', Name: 'Season one', Type: 'Season', SeriesId: show.Id, IndexNumber: 1 };
const date = time => new Date(Date.UTC(2025, 0, 1, 0, 0, time)).toISOString();
const ep = (n, extra = {}) => ({ Id: 'e' + n, Name: 'Episode ' + n, Type: 'Episode', SeriesId: show.Id,
  SeasonId: season.Id, ParentIndexNumber: 1, IndexNumber: n, DateCreated: date(n),
  UserData: { Played: false, PlaybackPositionTicks: 0 }, ...extra });
const watched = () => ep(1, { UserData: { Played: true } });
const started = () => ep(2, { UserData: { Played: false, PlaybackPositionTicks: 39 } });
const initial = () => [watched(), started(), ep(3), ep(4)];
function catalog(episodes = initial(), offline = true, version = '10.10.0', parent = show) {
  const c = f.client(version);
  A.snapshot = h.snapshot([parent, season, ...episodes]);
  if (offline) A.experience.update(s => { s.offline = true; });
  return c;
}
function local(item, source = 'main', state = 'complete') {
  const file = path.join(A.local.directory, item.Id + '-' + source + '.mp4');
  fs.writeFileSync(file, item.Id);
  const record = { id: item.Id, path: file, mediaSourceId: source, item, state, progress: 1 };
  A.downloads.push(record); return record;
}
function online(next) {
  f.provider(url => {
    if (url.pathname.endsWith('/Items/show')) return response({ ...show, Name: 'Live' });
    if (url.pathname.endsWith('/Seasons')) return response(page([season]));
    if (url.pathname.endsWith('/NextUp')) return next(url);
    if (url.pathname.endsWith('/Episodes')) {
      assert.equal(url.searchParams.get('seasonId'), season.Id);
      assert.equal(url.searchParams.get('startItemId'), 'e7');
      return response(page([ep(7)]));
    }
    if (url.pathname.endsWith('/PlaybackInfo')) return response({ MediaSources: [{ Id: 'live' }] });
    assert.fail('unexpected HTTP path ' + url.pathname);
  });
}
const nextId = async c => (await loadDetail(c, show.Id)).nextUp?.Id;
const requests = () => f.requests().map(r => r.url.pathname.split('/').pop());
test('detail suppresses a just-finished series card before a stale response is acknowledged', async check => {
  const c = catalog(initial(), false);
  A.recordOfflineStop(ep(6), 118000, 120000);
  online(() => response(page([ep(6), ep(7)])));
  const detail = await loadDetail(c, show.Id);
  check(() => {
    assert.equal(detail.nextUp?.Id, 'e7'); assert.equal(detail.warning, '');
    assert.deepEqual(requests(), ['show', 'Seasons', 'NextUp']);
  });
});
for (const version of ['10.8.13', '10.10.0']) {
  test(version + ' skips a completed local stop before choosing a series card and queue anchor', async check => {
    const c = catalog(initial(), false, version);
    const done = ep(6, { Id: '000000000000000000000000000000ab' });
    A.recordOfflineStop(done, 119000, 120000);
    const before = A.experience.snapshot();
    online(() => response(page([ep(6, { Id: '00000000-0000-0000-0000-0000000000AB' }), ep(7), ep(2)])));
    const detail = await loadDetail(c, show.Id);
    const route = await observed(A.detailPlayback(show));
    check(() => {
      assert.equal(detail.nextUp?.Id, 'e7'); assert.equal(detail.warning, '');
      assert.ifError(route.error); assert.equal(route.value.item.Id, 'e7');
      assert.deepEqual(requests(), ['show', 'Seasons', 'NextUp', 'NextUp', 'Episodes', 'PlaybackInfo']);
      assert.deepEqual(A.experience.snapshot().pending, before.pending);
      assert.deepEqual(A.experience.snapshot().positions, before.positions);
    });
  });
  test(version + ' a completed-only list cannot replay the first episode or a cached download', async check => {
    const c = catalog(initial(), false, version);
    local(ep(3)); local(ep(7)); A.recordOfflineStop(ep(7), 120000, 120000);
    online(() => response(page([ep(7)])));
    const detail = await loadDetail(c, show.Id), route = await observed(A.detailPlayback(show));
    const calls = requests();
    const explicit = await A.detailPlayback(ep(7), '', false, true);
    check(() => {
      assert.equal(detail.nextUp, undefined); assert.equal(detail.warning, '');
      assert.equal(route.error?.message, 'no_playable_episode');
      assert.deepEqual(calls, ['show', 'Seasons', 'NextUp', 'NextUp']);
      assert.equal(explicit.item.Id, 'e7'); assert.equal(explicit.item.UserData.PlaybackPositionTicks, 0);
    });
  });
}
for (const kind of ['live replay', 'download replay', 'partly watched', 'unplayed', 'favorite only']) {
  test('series keeps a resumable candidate with ' + kind, async check => {
    const c = catalog(initial(), false);
    const row = ep(7);
    if (kind === 'partly watched') A.recordOfflineStop(row, 50000, 120000);
    else if (kind === 'favorite only') {
      A.experience.update(s => s.pending.push({ id: row.Id, item: row, field: 'favorite', value: true, revision: 1 }));
    } else {
      A.recordOfflineStop(row, 119000, 120000);
      if (kind === 'live replay') A.recordOnlineProgress(c, row, 50000);
      else if (kind === 'download replay') A.recordOfflinePosition(row, 50000, false, true);
      else A.recordOfflineStop(row, 0, 120000);
    }
    online(() => response(page([row, ep(2)])));
    const detail = await loadDetail(c, show.Id), route = await A.detailPlayback(show);
    check(() => {
      assert.equal(detail.nextUp.Id, row.Id); assert.equal(route.item.Id, row.Id);
      const ticks = ['unplayed', 'favorite only'].includes(kind) ? 0 : 500000000;
      assert.equal(detail.nextUp.UserData.PlaybackPositionTicks, ticks);
      assert.equal(route.item.UserData.PlaybackPositionTicks, ticks);
    });
  });
}
test('a local completion never bypasses a denied anchor or masks a later foreign candidate', async check => {
  const c = catalog(initial(), false); A.recordOfflineStop(ep(6), 119000, 120000);
  online(() => response(page([ep(6, { PlayAccess: 'None' }), ep(7)])));
  const denied = await observed(A.detailPlayback(show));
  online(() => response(page([ep(6), ep(7), ep(8, { SeriesId: 'another' })])));
  const detail = await loadDetail(c, show.Id), invalid = await observed(A.detailPlayback(show));
  check(() => {
    assert.equal(denied.error?.message, 'play_not_allowed'); assert.ok(detail.warning);
    assert.equal(detail.nextUp, undefined); assert.equal(invalid.error?.message, 'episode_queue_failed');
    assert.deepEqual(requests(), ['NextUp', 'show', 'Seasons', 'NextUp', 'NextUp']);
  });
});
for (const phase of ['detail', 'NextUp', 'Episodes', 'PlaybackInfo', 'fallback']) {
  test('same account finishes the series anchor while waiting for ' + phase, async check => {
    const c = catalog(initial(), false), gate = h.deferred(), entered = h.deferred();
    if (phase === 'fallback') local(ep(7));
    const wait = phase === 'detail' ? 'NextUp' : phase === 'fallback' ? 'Episodes' : phase;
    const early = wait === 'NextUp';
    f.provider(url => {
      const endpoint = url.pathname.split('/').pop();
      if (endpoint === wait) { entered.resolve(); return gate.promise; }
      if (endpoint === 'show') return response(show);
      if (endpoint === 'Seasons') return response(page([season]));
      if (endpoint === 'NextUp' || endpoint === 'Episodes') return response(page([ep(7)]));
      if (endpoint === 'PlaybackInfo') return response({ MediaSources: [{ Id: 'live' }] });
      assert.fail('unexpected request ' + endpoint);
    });
    const task = observed(phase === 'detail' ? loadDetail(c, show.Id) : A.detailPlayback(show));
    await entered.promise;
    A.recordOfflineStop(ep(7), 119000, 120000);
    gate.resolve(phase === 'fallback' ? response({}, 503) : phase === 'PlaybackInfo' ?
      response({ MediaSources: [{ Id: 'live' }] }) : response(page([ep(7)])));
    const outcome = await task;
    check(() => {
      if (phase === 'detail') {
        assert.ifError(outcome.error); assert.equal(outcome.value.nextUp, undefined);
      } else assert.equal(outcome.error?.message, 'no_playable_episode');
      assert.equal(requests().includes('Episodes'), !early);
      assert.equal(requests().includes('PlaybackInfo'), phase === 'PlaybackInfo');
    });
  });
}
test('unusable episode parents cannot win cached home, series or first playback', async check => {
  const rows = [ep(1, { SeasonId: 'show' }), ep(2, { SeasonId: 'e2' }), ep(3, { SeasonId: 'bad/path' }), ep(4)];
  const c = catalog(rows);
  const saved = local(ep(4));
  const home = cachedHome(A.snapshot).find(section => section.id === 'nextup');
  const detail = await nextId(c);
  const candidate = await observed(A.detailPlayback(show, '', true));
  rows[3].UserData.Played = true;
  const fallback = await observed(A.detailPlayback(show, '', true));
  check(() => {
    assert.deepEqual(home.items.map(item => item.Id), ['e4']);
    assert.equal(detail, 'e4');
    for (const result of [candidate, fallback]) {
      assert.ifError(result.error);
      assert.equal(result.value.filePath, saved.path);
    }
    assert.deepEqual(requests(), []);
  });
});
for (const version of ['10.8.13', '10.10.0']) {
  test(version + ' skips unusable season links before choosing a resume anchor', async check => {
    const c = catalog(initial(), false, version);
    online(() => response(page([ep(1, { SeasonId: 'show' }), ep(2, { SeasonId: 'e2' }),
      ep(3, { SeasonId: 'bad/path' }), ep(7)])));
    const detail = await loadDetail(c, show.Id);
    const play = await observed(A.detailPlayback(show));
    check(() => {
      assert.equal(detail.nextUp?.Id, 'e7');
      assert.ifError(play.error);
      assert.equal(play.value.item.Id, 'e7');
      assert.deepEqual(requests(), ['show', 'Seasons', 'NextUp', 'NextUp', 'Episodes', 'PlaybackInfo']);
    });
  });
}
test('cached home, series and offline playback agree while the season retains the placeholder', async check => {
  const c = catalog([ep(1, { MissingEpisode: true }), ep(2)]);
  local(ep(2));
  const detail = await loadDetail(c, season.Id);
  const id = await nextId(c);
  const home = cachedHome(A.snapshot).find(r => r.id === 'nextup').items;
  const route = await A.detailPlayback(show, '', true);
  check(() => {
    assert.deepEqual(Array.from(detail.children, x => x.Id), ['e1', 'e2']);
    assert.equal(detail.children[0].MissingEpisode, true);
    assert.equal(id, 'e2');
    assert.equal(home[0].Id, 'e2');
    assert.equal(route.item.Id, 'e2');
    assert.deepEqual(requests(), []);
  });
});
for (const size of [199, 200, 201]) test('scope series before limiting ' + size + ' episodes', async check => {
  const episodes = Array.from({ length: size }, (_, i) => ep(size - i, { DateCreated: date(500 - i) }));
  const other = Array.from({ length: 220 }, (_, i) => ep(i + 900, { SeriesId: 'other', SeasonId: 'other-season' }));
  const c = catalog([...other, ...episodes]);
  const home = cachedHome(A.snapshot).find(r => r.id === 'nextup').items;
  const id = await nextId(c);
  check(() => { assert.deepEqual(home.map(i => i.SeriesId), ['other']); assert.equal(id, size === 201 ? 'e2' : 'e1');
    assert.deepEqual(requests(), []); });
});
test('played episodes are filtered before the window, in-progress and unmappable episodes still occupy slots', async check => {
  const eps = Array.from({ length: 199 }, (_, i) => ep(i + 10, { UserData: { PlaybackPositionTicks: 1 } }));
  const broken = ep(9, { SeasonId: undefined });
  const c = catalog([...eps, broken, ep(1)]);
  const before = await nextId(c); broken.UserData.Played = true; const after = await nextId(c);
  check(() => { assert.equal(before, undefined); assert.equal(after, 'e1'); });
});
test('stable date and canonical ID order break ties after season and episode numbers', async check => {
  const tie = n => ep(n, { IndexNumber: 5, DateCreated: date(5) });
  const c = catalog([tie(3), tie(2), ep(1, { ParentIndexNumber: 2 }), ep(4, { IndexNumber: 5, DateCreated: date(4) })]);
  const id = await nextId(c); check(() => assert.equal(id, 'e2'));
});
test('a removed fingerprint cannot supply a candidate, including through the play button', async check => {
  const c = catalog();
  A.snapshot.personCache = { version: 1, catalogComplete: true, people: [], credits: [],
    fingerprints: [show.Id, 'one', 'e1', 'e2', 'e4'].map(itemId => ({ itemId, signature: 'a'.repeat(64) })) };
  local(ep(3)); local(ep(4));
  const id = await nextId(c), route = await A.detailPlayback(show, '', true);
  check(() => { assert.equal(id, 'e4'); assert.equal(route.item.Id, id); assert.deepEqual(requests(), []); });
});
test('watched and pending positions are applied before selection, a later click rereads current edits', async check => {
  const c = catalog(); local(ep(3)); local(ep(4));
  const before = JSON.stringify(A.snapshot), first = await nextId(c);
  A.experience.update(s => { s.positions.push({ id: 'e3', item: ep(3), revision: 2, ticks: 300 }); });
  const route = await A.detailPlayback(show, '', true), later = await nextId(c);
  A.experience.update(s => {
    s.pending.push({ id: 'e4', item: ep(4), field: 'played', value: true, revision: 3 });
    s.positions.push({ id: 'e2', item: started(), revision: 4, ticks: 0 });
  });
  const changed = await nextId(c);
  check(() => { assert.equal(first, 'e3'); assert.equal(route.item.Id, 'e4'); assert.equal(later, 'e4');
    assert.equal(changed, 'e2'); assert.equal(JSON.stringify(A.snapshot), before); assert.deepEqual(requests(), []); });
});
test('alias spellings select the same series and owned local file, retaining catalog metadata', async check => {
  const parent = { ...show, Id: '00000000-0000-0000-0000-0000000000AB' };
  const item = ep(3, { Id: '00000000-0000-0000-0000-0000000000CD', SeriesId: '000000000000000000000000000000ab' });
  const c = catalog([item], true, '10.10.0', parent);
  const file = local({ ...item, Id: '000000000000000000000000000000cd', Name: 'Old' });
  const detail = await loadDetail(c, item.SeriesId), route = await A.detailPlayback(parent, '', true);
  check(() => { assert.equal(detail.nextUp.Id, item.Id); assert.equal(route.item.Name, item.Name);
    assert.equal(route.filePath, file.path); assert.equal(route.offline, true); assert.deepEqual(requests(), []); });
});
test('no untouched episode leaves no card and retains the existing first-episode action', async check => {
  const c = catalog([started(), watched()]); local(started()); local(watched());
  const id = await nextId(c), route = await A.detailPlayback(show, '', true);
  check(() => { assert.equal(id, undefined); assert.equal(route.item.Id, 'e1'); assert.deepEqual(requests(), []); });
});
test('season playback remains scoped to the season and starts with its first episode', async check => {
  const c = catalog(); local(watched()); local(ep(3));
  const detail = await loadDetail(c, season.Id), route = await A.detailPlayback(season, '', true);
  check(() => { assert.equal(detail.nextUp, undefined); assert.equal(route.item.Id, 'e1'); assert.deepEqual(requests(), []); });
});
test('download metadata without a synchronized catalog supplies no next-up card', async check => {
  const c = f.client(); A.experience.update(s => { s.offline = true; });
  const record = local(ep(4)); record.parents = { series: show, season };
  const detail = await loadDetail(c, show.Id), route = await A.detailPlayback(show, '', true);
  check(() => { assert.equal(detail.nextUp, undefined); assert.equal(route.item.Id, 'e4');
    assert.equal(A.snapshot.syncedAt, 0); assert.deepEqual(requests(), []); });
});
for (const cause of ['absent', 'queued', 'removed file', 'catalog denies', 'download denies']) {
  test('do not substitute a different episode when ' + cause, async check => {
    const items = initial();
    if (cause === 'catalog denies') items[2].PlayAccess = 'None';
    const c = catalog(items); local(watched()); local(ep(4));
    if (cause !== 'absent') {
      const r = local(cause === 'download denies' ? ep(3, { PlayAccess: 'None' }) : ep(3),
        'main', cause === 'queued' ? 'queued' : 'complete');
      if (cause === 'removed file') fs.unlinkSync(r.path);
    }
    const id = await nextId(c), route = await observed(A.detailPlayback(show, '', true));
    check(() => { assert.equal(id, 'e3'); assert.equal(route.error?.message,
      cause.endsWith('denies') ? 'play_not_allowed' : 'next_not_downloaded'); assert.deepEqual(requests(), []); });
  });
}
test('a requested version and restart apply to the selected episode only', async check => {
  catalog(); local(ep(3), 'a'); const chosen = local(ep(3), 'b'); local(watched(), 'b');
  const route = await A.detailPlayback(show, 'b', true, true);
  const wrong = await observed(A.detailPlayback(show, '', true, false, A.downloads.at(-1).path));
  check(() => { assert.equal(route.filePath, chosen.path); assert.equal(route.mediaSourceId, 'b');
    assert.equal(wrong.error?.message, 'next_not_downloaded'); assert.deepEqual(requests(), []); });
});
for (const version of ['10.8.13', '10.10.0']) {
  for (const position of [3, 9]) test(version + ' series uses first complete NextUp at position ' + position, async check => {
    const c = catalog(initial(), false, version);
    const incomplete = Array.from({ length: position - 1 }, (_, i) =>
      ep(10 + i, i % 2 ? { SeriesId: null } : { SeasonId: undefined }));
    const candidates = [...incomplete, ep(7), ep(1)];
    online(url => response(page(candidates.slice(0, Number(url.searchParams.get('limit'))))));
    const detail = await loadDetail(c, show.Id);
    const play = await observed(A.detailPlayback(show));
    check(() => {
      assert.equal(detail.nextUp?.Id, 'e7');
      assert.equal(detail.warning, '');
      assert.ifError(play.error);
      assert.equal(play.value.item.Id, 'e7');
      assert.deepEqual(requests(), ['show', 'Seasons', 'NextUp', 'NextUp', 'Episodes', 'PlaybackInfo']);
    });
  });
  test(version + ' incomplete NextUp relationships yield no card or cached substitute', async check => {
    const c = catalog(initial(), false, version);
    online(() => response(page([ep(8, { SeriesId: undefined }), ep(9, { SeasonId: null })])));
    const detail = await loadDetail(c, show.Id), play = await observed(A.detailPlayback(show));
    check(() => {
      assert.equal(detail.nextUp, undefined);
      assert.equal(detail.warning, '');
      assert.equal(play.error?.message, 'no_playable_episode');
      assert.deepEqual(requests(), ['show', 'Seasons', 'NextUp', 'NextUp']);
    });
  });
  for (const [name, invalid] of [['foreign series', { SeriesId: 'foreign' }], ['wrong type', { Type: 'Movie' }]]) {
    test(version + ' rejects a later NextUp with ' + name, async check => {
      const c = catalog(initial(), false, version);
      online(() => response(page([ep(7), ep(8, invalid)])));
      const detail = await loadDetail(c, show.Id), play = await observed(A.detailPlayback(show));
      check(() => {
        assert.ok(detail.warning);
        assert.equal(detail.nextUp, undefined);
        assert.equal(play.error?.message, 'episode_queue_failed');
        assert.deepEqual(requests(), ['show', 'Seasons', 'NextUp', 'NextUp']);
      });
    });
  }
  test(version + ' cannot skip a denied NextUp in favor of a later episode', async check => {
    catalog(initial(), false, version);
    online(() => response(page([ep(6, { PlayAccess: 'None' }), ep(7)])));
    const play = await observed(A.detailPlayback(show));
    check(() => {
      assert.equal(play.error?.message, 'play_not_allowed');
      assert.deepEqual(requests(), ['NextUp']);
    });
  });
  test(version + ' live NextUp outranks cached rows and requests nine candidates', async check => {
    const c = catalog(initial(), false, version); local(ep(3)); online(() => response(page([ep(7)])));
    const detail = await loadDetail(c, 'show'), route = await A.detailPlayback(detail.item);
    const calls = f.requests().filter(r => r.url.pathname.endsWith('/NextUp'));
    check(() => { assert.equal(detail.nextUp.Id, 'e7'); assert.equal(detail.offline, false); assert.equal(route.item.Id, 'e7');
      assert.equal(route.mediaSourceId, 'live'); assert.equal(calls.length, 2);
      for (const { url } of calls) { assert.equal(url.searchParams.get('seriesId'), 'show'); assert.equal(url.searchParams.get('limit'), '9'); }
    });
  });
  test(version + ' offline detail on 503 exposes the cached target and the warning', async check => {
    const c = catalog(initial(), false, version); local(ep(3)); f.provider(() => response({}, 503));
    const detail = await loadDetail(c, 'show'), route = await A.detailPlayback(detail.item, '', detail.offline);
    check(() => { assert.equal(detail.offline, true); assert.ok(detail.warning); assert.equal(detail.nextUp.Id, 'e3');
      assert.equal(route.item.Id, 'e3'); assert.equal(route.offline, true); assert.deepEqual(requests(), ['show']); });
  });
  test(version + ' failing NextUp only preserves live metadata and plays locally', async check => {
    const c = catalog(initial(), false, version); local(ep(3)); online(() => response({}, 503));
    const detail = await loadDetail(c, 'show'), route = await A.detailPlayback(detail.item);
    check(() => { assert.equal(detail.offline, false); assert.equal(detail.item.Name, 'Live'); assert.ok(detail.warning);
      assert.equal(detail.children[0].Id, season.Id); assert.equal(detail.nextUp.Id, 'e3'); assert.equal(route.item.Id, 'e3');
      assert.equal(route.offline, true); assert.deepEqual(requests(), ['show', 'Seasons', 'NextUp', 'NextUp']); });
  });
}
for (const status of [401, 403, 404, 429]) test('no cached NextUp or playback after HTTP ' + status, async check => {
  const c = catalog(initial(), false); local(ep(3)); online(() => response({}, status));
  const detail = await observed(loadDetail(c, 'show')), route = await observed(A.detailPlayback(show));
  check(() => {
    if (status === 401 || status === 403) assert.equal(detail.error?.message, status === 401 ? 'login_expired' : 'permission_denied');
    else { assert.ok(detail.value.warning); assert.equal(detail.value.nextUp, undefined); }
    assert.ok(route.error); assert.deepEqual(requests(), ['show', 'Seasons', 'NextUp', 'NextUp']);
  });
});
test('a successful empty NextUp does not bring back old episodes', async check => {
  const c = catalog(initial(), false); online(() => response(page([])));
  const detail = await loadDetail(c, 'show');
  check(() => { assert.equal(detail.nextUp, undefined); assert.equal(detail.warning, ''); });
});
for (const code of ['storage', 'response']) test('typed ' + code + ' errors mentioning network never load cached NextUp', async check => {
  const c = catalog(initial(), false); local(ep(3)); online(() => response(page([])));
  c.nextUp = async () => { throw new AppFailure('invalid', code, 'network error'); };
  const detail = await loadDetail(c, 'show'), route = await observed(A.detailPlayback(show));
  check(() => { assert.equal(detail.nextUp, undefined); assert.ok(detail.warning); assert.equal(route.error.category, code); });
});
test('auto-cache preference gates fallback but never stops manual offline selection', async check => {
  const c = catalog(initial(), false); local(ep(3)); const options = new NetworkOptions(); options.autoCache = false;
  NetworkPolicy.publish(options); online(() => response({}, 503));
  const detail = await loadDetail(c, 'show'), route = await observed(A.detailPlayback(show));
  A.experience.update(s => { s.offline = true; });
  const cached = await loadDetail(c, 'show'), play = await A.detailPlayback(show);
  check(() => { assert.equal(detail.nextUp, undefined); assert.ok(route.error); assert.equal(cached.nextUp.Id, 'e3');
    assert.equal(play.item.Id, 'e3'); assert.deepEqual(requests(), ['show', 'Seasons', 'NextUp', 'NextUp']); });
});
test('confirmed network loss makes no HTTP request', async check => {
  const c = catalog(initial(), false); local(ep(3)); NetworkPolicy.networkAvailable = () => false;
  const detail = await loadDetail(c, 'show'), route = await A.detailPlayback(show);
  check(() => { assert.equal(detail.nextUp.Id, 'e3'); assert.equal(route.item.Id, 'e3'); assert.deepEqual(requests(), []); });
});
for (const action of ['detail', 'play']) for (const late of ['success', 'failure']) {
  test(action + ' rejects late NextUp ' + late + ' after switching account', async check => {
    const c = catalog(initial(), false), gate = h.deferred(); online(() => gate.promise);
    const task = observed(action === 'detail' ? loadDetail(c, 'show') : A.detailPlayback(show)); await f.settle();
    assert.equal(requests().at(-1), 'NextUp');
    h.activate('other'); A.snapshot = h.snapshot([show, ep(9)]); local(ep(9));
    gate.resolve(late === 'success' ? response(page([ep(3)])) : response({}, 503));
    const result = await task;
    check(() => { assert.equal(result.error?.message, 'login_required'); assert.equal(A.snapshot.items[1].Id, 'e9');
      assert.equal(requests().filter(name => name === 'NextUp').length, 1); });
  });
}
test('a concrete 408 response is not a connection timeout for scoped NextUp', async check => {
  const c = catalog(initial(), false); local(ep(3)); online(() => response({}, 408));
  const detail = await loadDetail(c, 'show'), route = await observed(A.detailPlayback(show));
  check(() => { assert.ok(detail.warning); assert.equal(detail.nextUp, undefined); assert.equal(route.error?.status, 408); });
});
test('transport timeout without an HTTP response can recover the scoped candidate', async check => {
  const c = catalog(initial(), false); local(ep(3)); online(() => response(page([])));
  c.nextUp = async () => { throw new AppFailure('network_failed', 'network'); };
  const detail = await loadDetail(c, 'show'), route = await A.detailPlayback(show);
  check(() => { assert.ok(detail.warning); assert.equal(detail.nextUp.Id, 'e3'); assert.equal(route.item.Id, 'e3');
    assert.equal(route.offline, true); assert.deepEqual(requests(), ['show', 'Seasons']); });
});
// Stop after NextUp when connectivity drops. Do not consult a second live endpoint or
// substitute the cached recommendation for an explicit server answer.
for (const version of ['10.8.13', '10.10.0']) {
  for (const mode of ['live', 'restart', 'empty', 'outage', 'outage connected']) {
    test(version + ' series reconnects after NextUp ' + mode, async check => {
      catalog(initial(), false, version);
      const first = local(ep(1)), cached = local(ep(3));
      local(ep(4));
      const live = local(ep(4), 'cut');
      live.subtitles = [{ index: 3, state: 'ready', path: live.path + '.srt' }];
      const gate = h.deferred();
      f.provider(url => url.pathname.endsWith('/NextUp') ? gate.promise : response({}, 403));
      const outage = mode.startsWith('outage');
      const expected = outage ? cached : mode === 'empty' ? first : live;
      const task = observed(A.detailPlayback(show, expected.mediaSourceId, false, mode === 'restart'));
      await f.settle();
      assert.deepEqual(requests(), ['NextUp']);
      NetworkPolicy.networkAvailable = () => mode === 'outage connected';
      gate.resolve(outage ? response({}, 503) : response(page(mode === 'empty' ? [] :
        [ep(4, { UserData: { PlaybackPositionTicks: 777 } })])));
      const start = await task, before = requests();
      NetworkPolicy.networkAvailable = () => true;
      f.provider(url => url.pathname.endsWith('/Episodes') ? response(page([expected.item, ep(5)])) :
        response({ MediaSources: [{ Id: 'live-next' }] }));
      const next = start.value && await observed(A.nextPlayback(start.value));
      check(() => {
        assert.deepEqual(before, ['NextUp']);
        assert.ifError(start.error);
        assert.equal(start.value.offline, true);
        assert.equal(start.value.item.Id, expected.item.Id);
        assert.equal(start.value.filePath, expected.path);
        assert.equal(start.value.mediaSourceId, expected.mediaSourceId);
        if (expected === live) {
          assert.equal(start.value.subtitles[0].path, live.path + '.srt');
          assert.equal(start.value.item.UserData.PlaybackPositionTicks, mode === 'restart' ? 0 : 777);
        }
        assert.equal(start.value.onlineEpisodeQueue, true);
        assert.ifError(next.error);
        assert.equal(next.value.item.Id, 'e5');
        assert.equal(next.value.mediaSourceId, 'live-next');
        assert.deepEqual(requests(), ['NextUp', 'Episodes', 'PlaybackInfo']);
      });
    });
  }
}
for (const [mode, message] of [
  ['denied', 'play_not_allowed'], ['cache denied', 'play_not_allowed'], ['parent denied', 'play_not_allowed'],
  // An unavailable fallback must preserve the catalog read failure.
  ['file denied', 'play_not_allowed'], ['absent', 'network_failed'], ['moved', 'network_failed'],
  ['virtual', 'network_failed'], ['version', 'network_failed'], ['empty gap', 'network_failed'],
  ['wrong path', 'network_failed'], ['manual', 'offline_mode_enabled'], ['manual outage', 'offline_mode_enabled'],
  ['expired', 'playback_cancelled'], ['renewed', 'login_required']
]) test('NextUp disconnect refuses ' + mode, async check => {
  const rows = initial();
  if (mode === 'cache denied') rows[3].PlayAccess = 'None';
  if (mode === 'moved') rows[3].SeasonId = 'another';
  const c = catalog(rows, false, '10.10.0', mode === 'parent denied' ? { ...show, PlayAccess: 'None' } : show);
  const other = local(ep(3));
  const file = local(ep(4, mode === 'file denied' ? { PlayAccess: 'None' } : {}));
  let current = true;
  const gate = h.deferred();
  f.provider(url => url.pathname.endsWith('/NextUp') ? gate.promise : response({}, 403));
  const task = observed(A.detailPlayback(show, mode === 'version' ? 'cut' : '', false, false,
    mode === 'wrong path' ? other.path : '', { current: () => current }));
  await f.settle();
  NetworkPolicy.networkAvailable = () => false;
  if (mode === 'absent') fs.unlinkSync(file.path);
  if (mode === 'expired') current = false;
  if (mode === 'renewed') c.session.token = 'renewed';
  if (mode.startsWith('manual')) A.experience.update(s => { s.offline = true; });
  const target = ep(4);
  if (mode === 'denied') target.PlayAccess = 'None';
  if (mode === 'virtual') target.LocationType = 'Virtual';
  gate.resolve(mode === 'manual outage' ? response({}, 503) : response(page(mode === 'empty gap' ? [] : [target])));
  const result = await task;
  check(() => {
    assert.deepEqual(requests(), ['NextUp']);
    assert.equal(result.value, undefined);
    assert.equal(result.error?.message, message);
  });
});
for (const mode of ['cached page', 'manual', 'already disconnected']) test(mode + ' series entry stays local', async check => {
  catalog(initial(), mode === 'manual'); local(ep(3));
  NetworkPolicy.networkAvailable = () => mode !== 'already disconnected';
  const start = await A.detailPlayback(show, '', mode === 'cached page');
  A.experience.update(s => { s.offline = false; });
  NetworkPolicy.networkAvailable = () => true;
  const next = await observed(A.nextPlayback(start));
  check(() => {
    assert.equal(start.item.Id, 'e3');
    assert.equal(start.offline, true);
    assert.notEqual(start.onlineEpisodeQueue, true);
    assert.equal(next.error?.message, 'next_not_downloaded');
    assert.deepEqual(requests(), []);
  });
});
for (const direction of ['nextPlayback', 'previousPlayback']) {
  test('cached NextUp keeps the queue through a second local file and ' + direction, async check => {
    catalog(initial(), false);
    const forward = direction === 'nextPlayback';
    local(ep(3));
    const neighbor = local(ep(forward ? 4 : 2));
    f.provider(() => response({}, 503));
    const start = await A.detailPlayback(show);
    NetworkPolicy.networkAvailable = () => false;
    const middle = await A[direction](start);
    const before = requests();
    NetworkPolicy.networkAvailable = () => true;
    const remote = ep(forward ? 5 : 1);
    f.provider(url => url.pathname.endsWith('/Episodes') ? response(page([neighbor.item, remote])) :
      response({ MediaSources: [{ Id: 'online' }] }));
    const last = await observed(A[direction](middle));
    check(() => {
      assert.deepEqual(before, ['NextUp']);
      assert.equal(middle.filePath, neighbor.path);
      assert.equal(middle.onlineEpisodeQueue, true);
      assert.ifError(last.error);
      assert.equal(last.value.item.Id, remote.Id);
      assert.equal(last.value.offline, false);
      assert.deepEqual(requests(), ['NextUp', 'Episodes', 'PlaybackInfo']);
    });
  });
}
function outage(next = [], status = 503) {
  f.provider(url => {
    if (url.pathname.endsWith('/NextUp')) return response(page(next));
    assert.ok(url.pathname.endsWith('/Episodes'));
    return response({}, status);
  });
}
for (const version of ['10.8.13', '10.10.0']) {
  test(version + ' live NextUp survives first page failure with its own local version and position', async check => {
    catalog(initial(), false, version); local(ep(3)); local(ep(4));
    const chosen = local(ep(4), 'cut');
    outage([ep(4, { UserData: { PlaybackPositionTicks: 123 } })]);
    const route = await A.detailPlayback(show, 'cut'), restart = await A.detailPlayback(show, 'cut', false, true);
    check(() => {
      assert.equal(route.item.Id, 'e4'); assert.equal(route.filePath, chosen.path);
      assert.equal(route.offline, true); assert.equal(route.onlineEpisodeQueue, true);
      assert.equal(route.item.UserData.PlaybackPositionTicks, 123); assert.equal(restart.item.UserData.PlaybackPositionTicks, 0);
      assert.deepEqual(requests(), ['NextUp', 'Episodes', 'NextUp', 'Episodes']);
    });
  });
  test(version + ' empty live NextUp starts at the beginning even with a cached recommendation', async check => {
    catalog(initial(), false, version); local(ep(3)); const first = local(ep(1)); outage();
    const route = await A.detailPlayback(show);
    check(() => { assert.equal(route.filePath, first.path); assert.deepEqual(requests(), ['NextUp', 'Episodes']); });
  });
  test(version + ' season starts with its own first file without a prior sync', async check => {
    catalog([], false, version); A.snapshot.syncedAt = 0;
    local(ep(1, { SeasonId: 'other' })); local(ep(3)); const first = local(ep(2)); outage();
    const route = await A.detailPlayback(season);
    check(() => {
      assert.equal(route.filePath, first.path); assert.equal(route.onlineEpisodeQueue, true);
      assert.deepEqual(requests(), ['Episodes']); assert.equal(f.requests()[0].url.searchParams.get('seasonId'), season.Id);
    });
  });
}
for (const status of [401, 403, 404, 408, 429]) test('episode HTTP ' + status + ' cannot start a local route', async check => {
  catalog(initial(), false); local(ep(1)); outage([], status);
  const result = await observed(A.detailPlayback(season));
  check(() => {
    if (status === 401 || status === 403) assert.equal(result.error?.message, status === 401 ? 'login_expired' : 'permission_denied');
    else assert.equal(result.error?.status, status);
    assert.deepEqual(requests(), ['Episodes']);
  });
});
for (const reason of ['disabled', 'missing file', 'wrong source', 'later file', 'moved season', 'foreign file',
  'virtual live', 'virtual cache', 'partial page', 'manual offline', 'expired visit']) {
  test('first page fallback refuses ' + reason, async check => {
    const rows = initial();
    if (reason === 'moved season') rows[3].SeasonId = 'other';
    if (reason === 'virtual cache') rows[3].MissingEpisode = true;
    catalog(rows, false); local(ep(3));
    const record = local(ep(4, reason === 'foreign file' ? { SeriesId: 'other' } : {}));
    if (reason === 'missing file') fs.unlinkSync(record.path);
    if (reason === 'disabled') NetworkPolicy.publish({ ...new NetworkOptions(), autoCache: false });
    let active = true, calls = 0;
    f.provider(url => {
      if (url.pathname.endsWith('/NextUp')) return response(page(reason === 'later file' ? [] :
        [ep(4, reason === 'virtual live' ? { LocationType: 'Virtual' } : {})]));
      assert.ok(url.pathname.endsWith('/Episodes')); calls++;
      if (reason === 'partial page' && calls === 1) return response(page([ep(4)], 2));
      if (reason === 'manual offline') A.experience.update(s => { s.offline = true; });
      if (reason === 'expired visit') active = false;
      return response({}, 503);
    });
    const result = await observed(A.detailPlayback(show, reason === 'wrong source' ? 'cut' : '', false, false, '',
      { current: () => active }));
    check(() => {
      assert.ok(result.error); assert.equal(calls, reason === 'partial page' ? 2 : 1);
      if (reason !== 'manual offline' && reason !== 'expired visit') assert.equal(result.error.status, 503);
    });
  });
}
for (const denied of ['parent', 'cache', 'file', 'live']) test('catalog outage respects denial on ' + denied, async check => {
  const rows = initial();
  if (denied === 'cache') rows[3].PlayAccess = 'None';
  catalog(rows, false, '10.10.0', denied === 'parent' ? { ...show, PlayAccess: 'None' } : show);
  local(ep(4, denied === 'file' ? { PlayAccess: 'None' } : {}));
  outage([ep(4, denied === 'live' ? { PlayAccess: 'None' } : {})]);
  const result = await observed(A.detailPlayback(show));
  check(() => { assert.equal(result.error?.message, 'play_not_allowed'); });
});
if (require.main === module) f.run(tests).catch(error => { console.error(error); process.exitCode = 1; });
module.exports = tests;
