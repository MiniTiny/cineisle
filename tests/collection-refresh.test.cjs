// Exercise the page lifecycle, confirmed DELETE and real local catalog with controlled server replies.
const assert = require('node:assert/strict');
const h = require('./feature-regression.test.cjs');
const { Collection } = h.load('pages/Collection.ets');
const { AppService: A } = h.load('service/AppService.ets');
const { AppLock } = h.load('service/AppLock.ets');
const router = h.platform.get('@ohos.router');
const tests = [], test = (name, run) => tests.push([name, run]);
const first = '86eb84388c97421e97d313c91374868e', alias = '86EB8438-8C97-421E-97D3-13C91374868E';
const box = { Id: 'box', Type: 'BoxSet', Name: 'Harbor' };
const movie = id => ({ ...h.film(id), CanDelete: true });
const ids = items => Array.from(items, item => item.Id);
const page = (items, total = items.length) => ({ Items: items, TotalRecordCount: total });
const initial = () => page([movie(alias), movie('keep')]);
const tick = async () => { for (let i = 0; i < 6; ++i) await new Promise(setImmediate); };
function setup() {
  h.reset();
  const client = h.activate('owner'), local = A.local;
  A.snapshot = h.snapshot([movie(alias), movie('keep')], [h.library('lib')], [{ libraryId: 'lib', itemIds: [alias, 'keep'] }]);
  local.saveSnapshot(A.snapshot);
  const p = new Collection(), calls = [], routes = [];
  p.locked = false;
  const run = { p, client, local, calls, routes, read: initial, writes: 0, send: async () => {} };
  router.pushUrl = value => { routes.push(value); return Promise.resolve(); };
  router.back = () => routes.push('back');
  h.setRoute({ item: box });
  client.items = async params => {
    const query = Object.fromEntries(params.map(param => [param.key, param.value]));
    calls.push(query);
    return run.read(query);
  };
  client.detail = async id => movie(id);
  client.removeItem = async (id, check) => { check(); ++run.writes; await run.send(id); };
  return run;
}
async function enter(r, calls = 1) {
  r.p.aboutToAppear(); r.p.onPageShow(); await tick();
  assert.equal(r.calls.length, calls);
}
const episode = (id, extra = {}) => ({ Id: id, Name: id, Type: 'Episode', SeriesId: 'show', SeasonId: 'season', ...extra });
const unsupported = id => ({ Id: id, Name: id, Type: 'MusicVideo' });

test('a collection omits incomplete episodes and preserves the linked episode target', async r => {
  const valid = episode('episode', { UserData: { PlaybackPositionTicks: 45000000 }, PlayAccess: 'None' });
  const invalid = [
    episode('no-series', { SeriesId: undefined }), episode('no-season', { SeasonId: '' }),
    episode('path', { SeasonId: 'bad/id' }), episode('same', { SeasonId: 'show' }),
    episode(first, { SeriesId: alias }), episode('self', { SeasonId: 'self' })
  ];
  r.read = () => page([...invalid, valid, movie('last')]);
  await enter(r);
  assert.deepEqual(ids(r.p.items), ['episode', 'last']);
  assert.equal(r.p.items[0].UserData.PlaybackPositionTicks, 45000000);
  assert.equal(r.p.items[0].PlayAccess, 'None');
  r.p.open(invalid[0]);
  assert.deepEqual(r.routes, []);
  r.p.open(r.p.items[0]);
  assert.equal(r.routes[0].params.item.Id, 'episode');
});

test('non-displayable first page counts toward the raw offset without publishing partial membership', async r => {
  const tail = h.deferred();
  const head = Array.from({ length: 200 }, (_, i) => unsupported('skip-' + i));
  r.read = q => q.StartIndex === '0' ? page(head, 204) : tail.promise;
  await enter(r, 2);
  assert.deepEqual(r.calls.map(q => q.StartIndex), ['0', '200']);
  assert.equal(r.p.loaded, false);
  assert.deepEqual(ids(r.p.items), []);
  tail.resolve(page([movie('z'), { ...box, Id: 'nested' }, movie('a'), episode('next')], 204));
  await tick();
  assert.equal(r.p.loaded, true);
  assert.deepEqual(ids(r.p.items), ['z', 'a', 'next']);
});

test('a complete collection with no supported members is empty', async r => {
  r.read = () => page([unsupported('video'), { ...box, Id: 'inner' }, episode('bad', { SeasonId: null })]);
  await enter(r);
  assert.equal(r.p.loaded, true);
  assert.deepEqual(ids(r.p.items), []);
  assert.equal(r.p.message, '');
});

for (const [name, row] of [
  ['duplicate hidden identity', movie(alias)],
  ['parent in its own members', box],
  ['malformed hidden member', unsupported('bad/id')]
]) test(name + ' still invalidates the entire collection', async r => {
  r.read = q => q.StartIndex === '0' ? page([unsupported(first), movie('good')], 3) : page([row], 3);
  await enter(r, 2);
  assert.equal(r.p.loaded, false);
  assert.deepEqual(ids(r.p.items), []);
  assert.ok(r.p.readReport);
});

test('returning to a collection uses the live seek even when an older offline stop is queued', async r => {
  const { p, client } = r, gate = h.deferred();
  await enter(r);
  p.onPageHide();
  A.recordOfflinePosition(movie(first), 70000);
  r.read = () => gate.promise; p.onPageShow(); await tick();
  A.recordOnlineProgress(client, movie(first), 23000);
  const fresh = { ...movie(alias), Name: 'New title', UserData: { PlaybackPositionTicks: 40000000 } };
  gate.resolve(page([fresh, movie('keep')])); await tick();
  assert.deepEqual(ids(p.items), [alias, 'keep']); assert.equal(p.items[0].Name, 'New title');
  assert.equal(p.items[0].UserData.PlaybackPositionTicks, 230000000);
  assert.equal(fresh.UserData.PlaybackPositionTicks, 40000000);
  assert.equal(A.experience.snapshot().positions[0].ticks, 700000000);
  assert.equal(A.experience.snapshot().onlineProgress[0].ticks, 230000000);
});

test('initial appearance reads once, returning reads new members and the current library sort once', async r => {
  const { p, calls } = r;
  await enter(r); assert.deepEqual(ids(p.items), [alias, 'keep']);
  p.onPageHide(); A.experience.update(s => { s.librarySort = 'CommunityRating'; s.libraryDescending = true; });
  r.read = () => page([{ Id: 'series', Type: 'Series', Name: 'Show' }, movie('new')]);
  p.onPageShow(); p.onPageShow(); await tick();
  assert.deepEqual(ids(p.items), ['series', 'new']); assert.equal(calls.length, 2);
  assert.deepEqual(calls[1], { ParentId: 'box', Recursive: 'false',
    SortBy: 'CommunityRating', SortOrder: 'Descending', StartIndex: '0', Limit: '200' });
});
for (const order of ['hidden', 'delete-first', 'read-first', 'rejected']) {
  test('confirmed movie removal and stale collection response, ' + order, async r => {
    const { p, calls, local } = r, writing = h.deferred(), sent = h.deferred(), reading = h.deferred();
    await enter(r);
    const stale = p.items[0];
    p.onPageHide(); r.send = () => { sent.resolve(); return writing.promise; };
    const deletion = A.deleteMedia(movie(first)); await sent.promise;
    if (order === 'hidden') { writing.resolve(); await deletion; }
    r.read = () => reading.promise; p.onPageShow(); await tick();
    assert.equal(calls.length, 2); assert.equal(p.busy, true); assert.deepEqual(ids(p.items), []);
    if (order === 'read-first') { reading.resolve(initial()); await tick(); assert.deepEqual(ids(p.items), [alias, 'keep']); }
    if (order === 'rejected') { writing.reject(Error('permission_denied')); await assert.rejects(deletion, /permission_denied/); }
    else if (order !== 'hidden') { writing.resolve(); await deletion; }
    if (order !== 'read-first') { reading.resolve(initial()); await tick(); }
    const expected = order === 'rejected' ? [alias, 'keep'] : ['keep'];
    assert.deepEqual(ids(p.items), expected); assert.deepEqual(ids(local.snapshot().items), expected);
    assert.equal(r.writes, 1); assert.equal(calls.length, 2); assert.equal(p.loaded, true);
    p.open(stale); assert.deepEqual(r.routes, []);
    p.open(p.items.at(-1)); assert.equal(r.routes[0].params.item.Id, 'keep');
    r.read = initial; await p.load(); assert.deepEqual(ids(p.items), [alias, 'keep']);
  });
}
test('raw positions include the removed first-page UUID and publish the tail only after the last page', async r => {
  const tail = h.deferred();
  r.read = q => q.StartIndex === '0' ? page([movie(alias)], 2) : tail.promise;
  await enter(r, 2);
  assert.deepEqual(r.calls.map(q => q.StartIndex), ['0', '1']);
  await A.deleteMedia(movie(first));
  assert.equal(r.p.loaded, false); assert.deepEqual(ids(r.p.items), []);
  tail.resolve(page([movie('last')], 2)); await tick();
  assert.deepEqual(ids(r.p.items), ['last']); assert.equal(r.p.loaded, true);
});
test('a deletion does not turn a duplicate UUID on the next page into a complete collection', async r => {
  const tail = h.deferred();
  r.read = q => q.StartIndex === '0' ? page([movie(alias)], 2) : tail.promise;
  await enter(r, 2); await A.deleteMedia(movie(first)); tail.resolve(page([movie(first)], 2)); await tick();
  assert.equal(r.p.loaded, false); assert.ok(r.p.readReport); assert.deepEqual(ids(r.p.items), []);
});
test('return uses the latest pending progress for a surviving member without altering the catalog', async r => {
  const next = h.deferred(), { p } = r;
  await enter(r); p.onPageHide(); r.read = () => next.promise; p.onPageShow();
  A.experience.update(s => { s.positions = [{ id: 'keep', item: movie('keep'), revision: 11, ticks: 9800000 }]; });
  await A.deleteMedia(movie(first)); next.resolve(initial()); await tick();
  assert.deepEqual(ids(p.items), ['keep']); assert.equal(p.items[0].UserData.PlaybackPositionTicks, 9800000);
  assert.equal(A.experience.snapshot().positions[0].ticks, 9800000);
  assert.notEqual(r.local.snapshot().items[0].UserData?.PlaybackPositionTicks, 9800000);
});
test('a confirmed deletion still removes the card when an independent cache write fails', async r => {
  await enter(r);
  r.local.removeHomeItem = () => { throw Error('disk failure'); };
  await assert.rejects(A.deleteMedia(movie(first)), /media_deleted_cache_failed/);
  assert.equal(r.writes, 1); assert.deepEqual(ids(r.p.items), ['keep']);
});
test('oversized page fails before a second request or display', async r => {
  r.read = () => page(Array.from({ length: 201 }, (_, i) => movie('row-' + i)));
  await enter(r); assert.equal(r.p.loaded, false); assert.ok(r.p.readReport); assert.deepEqual(ids(r.p.items), []);
});
test('only remaining member deleted while hidden, failed reload and retry produce a complete empty view', async r => {
  r.read = () => page([movie(alias)]); await enter(r);
  const { p } = r; p.onPageHide(); await A.deleteMedia(movie(first));
  r.read = async () => { throw Error('network_failed'); };
  p.onPageShow(); await tick(); assert.ok(p.readReport); assert.equal(p.loaded, false);
  r.read = () => page([movie(alias)]); await p.load();
  assert.equal(p.loaded, true); assert.deepEqual(ids(p.items), []); assert.equal(p.readReport, undefined);
});
for (const cause of ['hide', 'close', 'account', 'PIN', 'permit', 'different box', 'newer load']) {
  test('an old first page cannot request the tail after ' + cause, async r => {
    const part = h.deferred(), { p } = r;
    r.read = () => part.promise; await enter(r);
    if (cause === 'hide') p.onPageHide();
    if (cause === 'close') p.aboutToDisappear();
    if (cause === 'account') h.activate('other');
    if (cause === 'PIN') { p.locked = true; p.lockChanged(); }
    if (cause === 'permit') AppLock.locked = true;
    if (cause === 'different box') p.item = { ...box, Id: 'different' };
    if (cause === 'newer load') { r.read = () => page([movie('fresh')]); await p.load(); }
    const before = r.calls.length;
    part.resolve(page([movie('old')], 2)); await tick();
    assert.equal(r.calls.length, before); assert.deepEqual(r.routes, []);
    assert.deepEqual(ids(p.items), cause === 'newer load' ? ['fresh'] : []);
    assert.equal(p.readReport, undefined);
  });
}
for (const failure of ['success', 'login_expired', 'permission_denied', 'network_failed']) {
  test('return supersedes old ' + failure + ' without clearing busy or routing', async r => {
    const old = h.deferred(), fresh = h.deferred(), { p } = r;
    r.read = () => old.promise; await enter(r);
    p.onPageHide(); r.read = () => fresh.promise; p.onPageShow(); await tick();
    if (failure === 'success') old.resolve(initial()); else old.reject(Error(failure));
    await tick(); assert.equal(p.busy, true); assert.equal(p.authorizationFailed, false);
    assert.equal(p.readReport, undefined); assert.deepEqual(ids(p.items), []); assert.deepEqual(r.routes, []);
    fresh.resolve(page([movie('fresh')])); await tick();
    assert.deepEqual(ids(p.items), ['fresh']); assert.equal(p.busy, false);
  });
}
test('locked return defers the read until unlock, including offline policy', async r => {
  await enter(r); const { p } = r;
  p.onPageHide(); p.locked = true; p.lockChanged(); p.onPageShow(); await tick();
  assert.equal(r.calls.length, 1); A.experience.update(s => { s.offline = true; });
  p.locked = false; p.lockChanged(); await tick();
  assert.equal(r.calls.length, 1); assert.equal(p.message, 'collection_online_required'); assert.deepEqual(ids(p.items), []);
});
test('unlock restarts an interrupted visit only once and ignores the earlier reply', async r => {
  const old = h.deferred(), { p } = r; r.read = () => old.promise;
  await enter(r); p.locked = true; p.lockChanged(); old.resolve(initial()); await tick();
  assert.deepEqual(ids(p.items), []); assert.equal(p.busy, false);
  r.read = () => page([movie('fresh')]); p.locked = false; p.lockChanged(); await tick();
  assert.equal(r.calls.length, 2); assert.deepEqual(ids(p.items), ['fresh']);
});
test('return from a rejected login does not redirect again and manual retry still works', async r => {
  r.read = async () => { throw Error('login_expired'); }; await enter(r);
  const { p } = r; assert.equal(p.authorizationFailed, true); assert.equal(r.routes.length, 1);
  p.onPageHide(); p.onPageShow(); await tick();
  assert.equal(r.calls.length, 1); assert.equal(r.routes.length, 1);
  r.read = initial; p.retryAuthorization()(); await tick(); assert.deepEqual(ids(p.items), [alias, 'keep']);
});
test('old owner cannot load or navigate, and return to a different account detaches the page', async r => {
  await enter(r); const { p } = r, card = p.items[0];
  p.onPageHide(); p.open(card); await p.load(); assert.equal(r.calls.length, 1); assert.deepEqual(r.routes, []);
  h.activate('other'); p.onPageShow(); p.open(card); await tick();
  assert.deepEqual(r.routes, ['back']); assert.equal(p.alive, false); assert.deepEqual(ids(p.items), []);
});
test('repeated shows subscribe once and leaving permanently removes the observer', async r => {
  const before = A.removalListeners.size;
  await enter(r); r.p.onPageShow(); r.p.onPageHide(); r.p.onPageShow(); await tick();
  assert.equal(A.removalListeners.size, before + 1);
  r.p.aboutToDisappear(); assert.equal(A.removalListeners.size, before);
  r.p.onPageShow(); await tick(); assert.equal(A.removalListeners.size, before); assert.equal(r.calls.length, 2);
});
function useTransport(r) {
  delete r.client.items;
  Object.assign(r.p, { owner: r.client, alive: true, visible: true, item: box });
}
const backup = 'https://backup.invalid/alt';
const info = () => h.response({ Id: 'server', ProductName: 'Jellyfin Server', Version: '10.10.0' });
const gateway = { responseCode: 503, result: '{}' };
for (const loss of ['hide', 'dispose', 'lock', 'refresh']) {
  test('collection cancels only its own second page on ' + loss, async r => {
    useTransport(r);
    const slow = h.deferred(), other = h.deferred(), fresh = h.deferred();
    h.queue.push(h.response(page([movie('first')], 2)), slow.promise, other.promise, fresh.promise);
    let finished = false;
    const pending = r.p.load().then(() => { finished = true; }); await tick();
    const sibling = r.client.items(); await tick();
    assert.equal(h.requests.length, 3);
    if (loss === 'hide') r.p.onPageHide();
    if (loss === 'dispose') r.p.aboutToDisappear();
    if (loss === 'lock') { r.p.locked = true; r.p.lockChanged(); }
    if (loss === 'refresh') r.p.load();
    await tick();
    const released = finished;
    if (loss === 'lock') { r.p.locked = false; r.p.lockChanged(); }
    slow.resolve({ responseCode: 401, result: '{}' }); other.resolve(h.response(page([movie('sibling')])));
    await pending; assert.deepEqual(ids((await sibling).Items), ['sibling']);
    fresh.resolve(h.response(page([movie('fresh')]))); await tick();
    assert.equal(released, true); assert.deepEqual(r.routes, []);
    assert.deepEqual(ids(r.p.items), ['refresh', 'lock'].includes(loss) ? ['fresh'] : []);
    assert.equal(r.p.busy, false);
  });
}

for (const change of ['token', 'deviceId', 'serverId', 'server', 'store', 'removed address']) {
  test('collection rejects the old first page after ' + change, async r => {
    useTransport(r);
    const gate = h.deferred(), store = A.experience;
    r.client.session.addresses = [r.client.session.server, backup];
    h.queue.push(gate.promise, h.response(page([movie('tail')], 2)));
    const pending = r.p.load(); await tick();
    if (change === 'store') A.experience = Object.create(store);
    else if (change === 'removed address') {
      r.client.session.server = backup; r.client.session.addresses = [];
    } else r.client.session[change] += '-changed';
    try {
      gate.resolve(h.response(page([movie('obsolete')], 2))); await pending;
      assert.equal(h.requests.length, 1); assert.deepEqual(ids(r.p.items), []);
      assert.equal(r.p.loaded, false); assert.equal(r.p.busy, false); assert.equal(r.p.message, '');
    } finally { A.experience = store; }
  });
}

for (const status of [401, 403, 503]) {
  test('renewal suppresses stale collection error ' + status, async r => {
    useTransport(r);
    const gate = h.deferred(); h.queue.push(gate.promise);
    const pending = r.p.load(); await tick(); r.client.session.token += '-new';
    gate.resolve({ responseCode: status, result: '{}' }); await pending;
    assert.deepEqual(r.routes, []); assert.equal(r.p.authorizationFailed, false);
    assert.equal(r.p.readReport, undefined); assert.equal(r.p.message, ''); assert.equal(r.p.busy, false);
  });
}

test('collection disposal keeps cold negotiation shared and skips the abandoned read', async r => {
  useTransport(r);
  r.client.versionResolved = false;
  const gate = h.deferred(); h.queue.push(gate.promise, h.response(page([movie('sibling')])), h.response(initial()));
  const pending = r.p.load(), sibling = r.client.items([{ key: 'SearchTerm', value: 'other' }]);
  await tick(); r.p.aboutToDisappear(); gate.resolve(info()); await pending;
  const rows = (await sibling).Items;
  assert.equal(h.requests.length, 2); assert.deepEqual(ids(rows), ['sibling']);
  assert.equal(new URL(h.requests[1].url).searchParams.get('searchTerm'), 'other');
});

test('collection hide cancels the anonymous backup probe before any replay', async r => {
  useTransport(r);
  r.client.session.addresses = [r.client.session.server, backup];
  const gate = h.deferred(); h.queue.push(gateway, gate.promise, h.response(initial()));
  let finished = false;
  const pending = r.p.load().then(() => { finished = true; }); await tick();
  assert.equal(h.requests.length, 2); r.p.onPageHide(); await tick(); const released = finished;
  gate.resolve(info()); await pending;
  assert.equal(released, true); assert.equal(h.requests.length, 2); assert.notEqual(r.client.session.server, backup);
});

test('collection recovers a later page using raw offsets across verified addresses', async r => {
  useTransport(r); r.client.session.addresses = [r.client.session.server, backup];
  h.queue.push(h.response(page([unsupported('hidden'), movie('head')], 3)), gateway, info(),
    h.response(page([movie('tail')], 3)));
  await r.p.load();
  assert.deepEqual(ids(r.p.items), ['head', 'tail']); assert.equal(r.p.loaded, true);
  assert.deepEqual(h.requests.map(v => new URL(v.url).searchParams.get('startIndex')), ['0', '2', null, '2']);
  assert.equal(r.client.session.server, backup);
});

test('collection unlock does not replay an interrupted read for a renewed session', async r => {
  const old = h.deferred(); r.read = () => old.promise;
  await enter(r); r.p.locked = true; r.p.lockChanged();
  r.client.session.token += '-new'; r.read = initial;
  r.p.locked = false; r.p.lockChanged(); await tick(); old.resolve(initial()); await tick();
  assert.equal(r.calls.length, 1); assert.equal(r.p.busy, false); assert.deepEqual(ids(r.p.items), []);
});


global.ScrollAlign = { START: 'start' };
function track(r, y = 85) {
  const { p } = r, measured = [], jumps = [], listeners = new Set();
  p.scroller.getItemRect = index => { measured.push(index); return { height: 138, y }; };
  p.scroller.scrollToIndex = (...args) => jumps.push(args);
  const observer = {
    on(name, fn) { assert.equal(name, 'didLayout'); listeners.add(fn); },
    off(name, fn) { assert.equal(name, 'didLayout'); assert.ok(listeners.delete(fn)); }
  };
  p.getUIContext = () => ({ getUIObserver: () => observer });
  return { measured, jumps, listeners, layout() { for (const fn of [...listeners]) fn(); } };
}
async function leave(r, y) {
  const probe = track(r, y);
  r.read = () => page([episode('ep'), movie('before'), movie(alias), movie('after')]);
  await enter(r);
  r.p.open(r.p.items[2]); assert.equal(r.routes[0].params.item.Id, alias);
  r.p.onPageHide();
  return probe;
}

test('member return measures the grouped card and follows its alias past a new row after layout', async r => {
  const probe = await leave(r, -12.5);
  r.read = () => page([movie('new'), episode('ep'), movie('after'), movie(first)]);
  r.p.onPageShow(); await tick();
  assert.deepEqual(probe.measured, [2]); assert.equal(r.calls.length, 2);
  assert.deepEqual(probe.jumps, []); probe.layout(); probe.layout();
  assert.deepEqual(probe.jumps, [[3, false, 'start', { extraOffset: { value: 12.5, unit: 'vp' } }]]);
  assert.equal(probe.listeners.size, 0);
  await r.p.load(); probe.layout(); assert.equal(probe.jumps.length, 1);
});
test('episode return counts only current headings and discards the old offset after reflow', async r => {
  const probe = track(r);
  r.read = () => page([episode('ep'), { Id: 'series', Name: 'series', Type: 'Series' }, movie('film')]);
  await enter(r); r.p.open(r.p.items[0]); r.p.onPageHide();
  r.read = () => page([episode('ep'), movie('film')]);
  r.p.onPageShow(); await tick(); r.p.fontScale = 1.4; probe.layout();
  assert.deepEqual(probe.measured, [5]); assert.deepEqual(probe.jumps, [[3, false, 'start']]);
});
for (const [scenario, remaining, index] of [
  ['next', ['before', 'new', 'after'], 3], ['previous', ['before', 'new'], 1], ['none', ['new'], undefined]
]) {
  test('missing member restores a surviving neighbor in previous display order, ' + scenario, async r => {
    const probe = await leave(r);
    r.read = () => page(remaining.map(movie)); r.p.onPageShow(); await tick(); probe.layout();
    assert.deepEqual(probe.jumps, index === undefined ? [] : [[index, false, 'start', { extraOffset: { value: -85, unit: 'vp' } }]]);
  });
}
for (const reason of ['refresh', 'scroll', 'hide', 'release', 'lock', 'token', 'offline', 'sort', 'collection']) {
  test('pending member restore drops stale layout on ' + reason, async r => {
    const { p } = r, probe = await leave(r);
    p.onPageShow(); await tick();
    const [late] = probe.listeners;
    assert.equal(typeof late, 'function');
    if (reason === 'refresh') await p.load();
    if (reason === 'scroll') p.memberScrollStart(p.readVisit)();
    if (reason === 'hide') p.onPageHide();
    if (reason === 'release') p.aboutToDisappear();
    if (reason === 'lock') { p.locked = true; p.lockChanged(); }
    if (reason === 'token') r.client.session.token += '-new';
    if (reason === 'offline') A.experience.update(s => { s.offline = true; });
    if (reason === 'sort') A.experience.update(s => { s.libraryDescending = !s.libraryDescending; });
    if (reason === 'collection') p.item = { ...box, Id: 'other' };
    late(); assert.deepEqual(probe.jumps, []); assert.equal(probe.listeners.size, 0);
  });
}
test('a scroll during the return read wins without cancelling fresh members', async r => {
  const probe = await leave(r), gate = h.deferred();
  r.read = () => gate.promise; r.p.onPageShow(); r.p.memberScrollStart(r.p.readVisit)();
  gate.resolve(initial()); await tick(); probe.layout();
  assert.deepEqual(probe.jumps, []); assert.deepEqual(ids(r.p.items), [alias, 'keep']);
});
test('late scroll and layout callbacks cannot consume a newer navigation', async r => {
  const probe = await leave(r), p = r.p;
  p.onPageShow(); await tick();
  const [late] = probe.listeners, scroll = p.memberScrollStart(p.readVisit);
  p.open(p.items[1]); p.onPageHide(); p.onPageShow(); await tick();
  late(); scroll(); probe.layout();
  assert.deepEqual(probe.jumps, [[1, false, 'start', { extraOffset: { value: -85, unit: 'vp' } }]]);
});
test('a rejected detail route leaves no anchor for a later foreground read', async r => {
  const probe = track(r); await enter(r);
  router.pushUrl = () => Promise.reject(new Error('route_failed'));
  r.p.open(r.p.items[0]); await tick(); r.p.onPageHide(); r.p.onPageShow(); await tick();
  probe.layout(); assert.deepEqual(probe.jumps, []);
});

const { render, button } = require('./brand-forms.test.cjs');
const strings = h.load('utils/Strings.ets');
const { detailNavigation } = h.load('utils/Navigation.ts');
const position = { id: first, type: 'Movie', detail: true, sort: 'SortName', descending: false,
  width: 360, height: 800, scale: 1, offset: 12 };
function setTab(r, collection, origin = 1) {
  h.setRoute({ item: box, navigation: { visit: 9, origin, collection, offset: 304 } });
  router.back = v => r.routes.push(v);
  return track(r);
}
for (const target of ['tab_home', 'tab_more']) test('SDK collection bar handles ' + target + ' once', async r => {
  strings.initializeStrings(h.context.resourceManager);
  const backs = [], nav = { origin: 1, visit: 5 };
  const ui = render('Collection', { appService: A, appLock: AppLock, strings, item: box, locked: false,
    navigation: nav, owner: r.client, alive: true, visible: true, ownsList: () => true,
    router: { back: value => backs.push(value) } });
  const tap = button(ui, target).attrs.onClick[0];
  tap(); tap(); assert.equal(backs.length, 1);
  if (target === 'tab_home') assert.equal(backs[0], undefined);
  else { assert.equal(backs[0].url, 'pages/Index'); assert.equal(backs[0].params.target, 4); }
  assert.equal(button(render('Collection', { locked: false, item: box }), target), undefined);
});
test('grid bookmark uses the first card after a group heading and follows it across reordering', async r => {
  setTab(r); r.read = () => page([episode('end'), movie('movie')]); await enter(r);
  r.p.firstCell = 2; r.p.tabAction()(4);
  const state = r.routes[0].params.collection;
  assert.equal(state.id, 'end'); assert.equal(state.type, 'Episode'); assert.equal(state.detail, false);
  assert.equal(state.offset, -85);
  r.p.aboutToDisappear(); r.p = new Collection(); r.p.locked = false;
  const probe = setTab(r, state);
  r.read = () => page([movie('movie'), movie('more'), episode('end')]);
  await enter(r, 2); assert.equal(r.routes.length, 1);
  probe.layout(); probe.layout();
  assert.deepEqual(probe.jumps, [[4, false, 'start', { extraOffset: { value: -85, unit: 'vp' } }]]);
});
for (const type of ['Movie', 'Series', 'Episode']) test('fresh ' + type + ' opens once and returns to its card', async r => {
  const probe = setTab(r, { ...position, type }, 4);
  r.read = () => page([type === 'Episode' ? episode(alias) : { ...movie(alias), Type: type }]);
  await enter(r);
  assert.equal(r.routes.length, 1);
  const { item, navigation } = r.routes[0].params;
  assert.equal(item.Id, alias); assert.equal(navigation.offset, 304);
  assert.equal(navigation.origin, 4); assert.equal(navigation.collection.id, alias);
  r.p.onPageHide(); r.p.onPageShow(); await tick(); probe.layout();
  assert.deepEqual(probe.jumps, [[1, false, 'start', { extraOffset: { value: 12, unit: 'vp' } }]]);
  assert.equal(r.routes.length, 1); assert.equal(r.calls.length, 2);
  r.p.open(r.p.items[0]); assert.equal(r.routes[1].params.navigation.offset, undefined);
});
for (const target of ['tab_home', 'tab_more']) test('member detail handles ' + target + ' once', async r => {
  setTab(r); await enter(r); r.p.open(r.p.items[0]);
  const params = r.routes[0].params, backs = [];
  const ui = render('Detail', { ...params, loaded: true, busy: false, appService: A, appLock: AppLock, strings,
    router: { back: v => backs.push(v) }, detailScroller: { currentOffset: () => ({ yOffset: 419 }) } });
  const tap = button(ui, target).attrs.onClick[0]; tap(); tap(); assert.equal(backs.length, 1);
  if (target === 'tab_home') assert.equal(backs[0], undefined);
  else {
    assert.equal(backs[0].params.collection.id, alias);
    assert.equal(backs[0].params.offset, 419); assert.equal(backs[0].params.collection.offset, -85);
  }
});
for (const reason of ['removed', 'type', 'sort', 'hidden', 'locked', 'session', 'scroll', 'failure']) {
  test('resuming a collection never opens a stale detail after ' + reason, async r => {
    const gate = h.deferred(), probe = setTab(r, position);
    r.read = () => gate.promise; r.p.aboutToAppear(); r.p.onPageShow(); await tick();
    assert.equal(r.routes.length, 0);
    if (reason === 'sort') A.experience.update(s => { s.libraryDescending = true; });
    if (reason === 'hidden') r.p.onPageHide();
    if (reason === 'locked') { r.p.locked = true; r.p.lockChanged(); }
    if (reason === 'session') r.client.session.token += '-new';
    if (reason === 'scroll') r.p.memberScrollStart(r.p.readVisit)();
    if (reason === 'failure') gate.reject(new Error('network_error'));
    else gate.resolve(reason === 'removed' ? page([movie('other')]) : reason === 'type' ? page([episode(alias)]) : initial());
    await tick(); probe.layout();
    assert.equal(r.routes.length, 0); assert.equal(probe.jumps.length, 0);
  });
}
for (const reason of ['hidden', 'locked', 'session', 'offline', 'reload']) {
  test('old collection tab callback ignores ' + reason, async r => {
    setTab(r); await enter(r); const tap = r.p.tabAction();
    if (reason === 'hidden') r.p.onPageHide();
    if (reason === 'locked') { r.p.locked = true; r.p.lockChanged(); }
    if (reason === 'session') r.client.session.token += '-new';
    if (reason === 'offline') A.experience.update(s => { s.offline = true; });
    if (reason === 'reload') await r.p.load();
    tap(0); assert.equal(r.routes.length, 0);
  });
}
test('collection navigation rejects malformed bookmarks and drops unrelated fields', () => {
  const nav = { origin: 1, visit: 5 };
  for (const bad of [{ id: '' }, { type: 'BoxSet' }, { scale: 0 }, { detail: 1 }, { offset: Infinity }]) {
    assert.equal(detailNavigation({ ...nav, collection: { ...position, ...bad } }), undefined);
  }
  assert.equal(detailNavigation({ ...nav, origin: 3, collection: position }), undefined);
  const result = detailNavigation({ ...nav, collection: { ...position, path: 'private' } });
  assert.equal(result.collection.path, undefined);
});
test('root stores collection only for its own visit and issues a fresh visit on return', async r => {
  const root = h.page({ sessionClient: r.client, signedIn: true, discoveryVisible: true, locked: false, tab: 1 });
  root.load = async () => {};
  await root.open(box); const route = r.routes[0];
  assert.equal(route.url, 'pages/Collection');
  const visit = route.params.navigation.visit;
  h.setRoute({ visit, target: 4, collection: position, offset: 89 });
  assert.equal(root.returnFromDetail(), true); assert.equal(root.tab, 4);
  root.switchTab(1); await tick();
  const reopened = r.routes[1].params.navigation;
  assert.notEqual(reopened.visit, visit); assert.equal(reopened.collection.id, first);
  assert.equal(reopened.offset, 89); assert.equal(root.returnFromDetail(), false);
  root.resetAccountState();
});

(async () => {
  for (const [name, run] of tests) {
    const { pushUrl, back } = router, r = setup();
    try { await run(r); console.log('PASS ' + name); }
    finally { r.p.aboutToDisappear(); AppLock.locked = false; Object.assign(router, { pushUrl, back }); }
  }
  console.log(tests.length + ' collection refresh tests passed. Host lifecycle, HTTP doubles and isolated local files only.');
})().catch(e => { console.error(e); process.exitCode = 1; });
