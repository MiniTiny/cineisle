// Original SDK page controls -> original DetailData/JellyfinClient -> isolated real files.
const f = require('./home-contract-fixture.cjs');
const { assert, h, A, response, page, media, client, settle } = f;
const { render, flat, button } = require('./brand-forms.test.cjs');
const { AppLock } = h.load('service/AppLock.ets');
const detailData = h.load('service/DetailData.ets');
const { SessionStore } = h.load('service/SessionStore.ets');
const { LocalStore } = h.load('service/LocalStore.ets');
const { NetworkPolicy, NetworkOptions } = h.load('utils/NetworkOptions.ts');
const fs = require('node:fs'), path = require('node:path');
const tests = [], test = (name, action) => tests.push({ name, action });
const invoke = node => { assert.ok(node, 'original SDK action exists'); return node.attrs.onClick[0](); };
const redraw = r => { r.ui.roots.length = 0; r.p.initialRender(); };
const files = directory => new Map(fs.readdirSync(directory).filter(n => n.endsWith('.json')).map(n => [n, fs.readFileSync(path.join(directory, n), 'utf8')]));
const source = { Id: 'source', Name: 'Private source', MediaStreams: [{ Type: 'Video', Index: 0, Codec: 'h264' }] };
function item(type, download = false) {
  return { ...media(type.toLowerCase()), Type: type, Name: 'Northern Harbor', OriginalTitle: 'Private original title', Overview: 'Private synopsis',
    SeriesId: type === 'Season' || type === 'Episode' ? 'series' : undefined, SeasonId: type === 'Episode' ? 'season' : undefined,
    CanDownload: download, CanDelete: type === 'Movie', MediaSources: type === 'Movie' || type === 'Episode' ? [source] : undefined,
    People: [{ Id: 'person', Name: 'Private performer', Type: 'Actor' }] };
}
function kind(url) {
  if (url.pathname.endsWith('/PlaybackInfo')) return 'sources';
  if (url.pathname.endsWith('/Seasons') || url.pathname.endsWith('/Episodes')) return 'children';
  if (url.pathname.endsWith('/NextUp')) return 'nextup';
  return url.searchParams.get('parentId') === 'box' ? 'collection' : 'detail';
}
function rig(type = 'Movie', target = 'detail', status = 403) {
  NetworkPolicy.publish(new NetworkOptions()); const c = client(), routes = [], value = type === 'Collection' ? { Id: 'box', Name: 'Harbor Collection', Type: 'BoxSet' } : item(type, target === 'sources');
  const router = { pushUrl: async route => { routes.push(route); } };
  const ui = render(type === 'Collection' ? 'Collection' : 'Detail', { appService: A, appLock: AppLock, detailData, item: value, busy: false,
    ...(type === 'Collection' ? { owner: c, alive: true, visible: true } : {}),
    router });
  const r = { c, ui, p: ui.view, routes, router, value, type, target, status, stage: 'normal', deferred: undefined };
  r.close = () => r.type === 'Collection' ? r.p.aboutToDisappear() : r.p.onPageHide();
  r.load = () => { redraw(r); return invoke(button(ui, 'refresh')); };
  r.normal = url => {
    const part = kind(url);
    if (part === 'sources') return response({ MediaSources: [source] });
    if (part === 'collection') return response({ Items: [media(url.searchParams.get('startIndex') === '0' ? 'collection-first' : 'collection-last')], TotalRecordCount: 2 });
    if (part === 'children') return response(page([type === 'Series' ? { ...item('Season'), Id: 'child-season', SeriesId: value.Id } : { ...item('Episode'), Id: 'child-episode', SeriesId: value.SeriesId, SeasonId: value.Id }]));
    if (part === 'nextup') return response(page([{ ...item('Episode'), Id: 'next-episode', SeriesId: value.Id }]));
    return response(value);
  };
  f.provider((_phase, url) => {
    const part = kind(url), atTarget = part === target && (target !== 'collection' || !r.latePage || url.searchParams.get('startIndex') === '1');
    if (atTarget && r.stage === 'pending') return r.deferred.promise;
    if (atTarget && r.stage === 'denied') return response({}, r.status);
    return r.normal(url);
  }); return r;
}
async function durable(r) {
  await SessionStore.save(r.c.session);
  A.local.saveHome([{ id: 'resume', kind: 'resume', name: '', libraryId: '', items: [media('kept-home')] }]);
  A.experience.update(s => { s.offline = true; s.searches = ['kept search']; });
  await A.edit(media('kept-favorite'), true, true); A.experience.update(s => { s.offline = false; });
  return { local: A.local, directory: A.local.directory, files: files(A.local.directory), pending: JSON.stringify(A.experience.snapshot().pending) };
}
function snapshot(r) {
  redraw(r); const nodes = flat(r.ui.roots);
  return { failed: r.p.authorizationFailed, loaded: r.p.loaded, cached: r.p.usingCache, message: r.p.message,
    private: nodes.some(n => n.type === 'Text' && ['Private original title', 'Private synopsis', 'Private performer'].includes(n.args[0])),
    play: ['play', 'play_next_episode', 'continue_play'].some(label => !!button(r.ui, label)), empty: nodes.some(n => n.type === 'Text' && ['app.string.collection_empty', 'app.string.no_seasons', 'app.string.no_episodes'].includes(n.args[0])) };
}
const detailOrigins = [['Movie', 'detail'], ['Episode', 'detail'], ['Series', 'detail'], ['Season', 'detail'],
  ['Series', 'children'], ['Season', 'children'], ['Series', 'nextup'], ['Movie', 'sources'], ['Episode', 'sources']];
for (const [type, target] of detailOrigins) for (const status of [401, 403]) for (const previous of [false, true]) {
  test(type + '/' + target + '/' + status + '/' + (previous ? 'previously loaded' : 'initial') + ' revokes private detail and recovers the original target', async check => {
    const r = rig(type, target, status), saved = await durable(r);
    if (previous) { await r.load(); assert.equal(r.p.loaded, true); assert.equal(r.p.canPlay(), true); }
    r.stage = 'denied'; await r.load(); const error = snapshot(r), routes = JSON.parse(JSON.stringify(r.routes));
    const failed = f.requests().findLast(v => kind(v.url) === target), before = f.requests().length, retry = button(r.ui, 'retry');
    const playable = r.p.canPlay(), children = r.p.children.length, next = r.p.nextUp, selected = r.p.selectedEpisodes.length;
    r.stage = 'normal'; invoke(retry); invoke(retry); await settle(); redraw(r);
    const recovered = f.requests().slice(before), session = await SessionStore.load();
    check(() => {
      assert.equal(error.failed, true); assert.equal(error.loaded, false); assert.equal(error.cached, false); assert.equal(error.private, false); assert.equal(error.play, false); assert.equal(error.empty, false);
      assert.equal(error.message, status === 401 ? 'login_expired' : 'permission_denied'); assert.equal(playable, false); assert.equal(children, 0); assert.equal(next, undefined); assert.equal(selected, 0);
      assert.equal(routes.length, status === 401 ? 1 : 0);
      if (status === 401) assert.deepEqual(routes[0], { url: 'pages/Accounts', params: { expectedServerId: 'server', reauthenticateUserId: 'a' } });
      const phases = type === 'Series' ? ['detail', 'children', 'nextup'] : type === 'Season' ? ['detail', 'children'] : target === 'sources' ? ['detail', 'sources'] : ['detail'];
      assert.deepEqual(recovered.map(v => kind(v.url)), phases); const same = recovered.find(v => kind(v.url) === target);
      assert.equal(same.url.pathname, failed.url.pathname); assert.deepEqual(Array.from(same.url.searchParams), Array.from(failed.url.searchParams));
      assert.equal(r.p.authorizationFailed, false); assert.equal(r.p.loaded, true); assert.equal(r.p.canPlay(), true); assert.equal(r.p.busy, false); assert.equal(r.p.message, '');
      assert.equal(r.p.item.Id, r.value.Id); assert.equal(button(r.ui, 'retry'), undefined);
      assert.deepEqual(files(saved.directory), saved.files); assert.equal(JSON.stringify(A.experience.snapshot().pending), saved.pending);
      assert.deepEqual(A.experience.snapshot().searches, ['kept search']); assert.equal(session.token, r.c.session.token); assert.ok(new LocalStore(h.context, r.c.session).home().length);
    }); r.close();
  });
}
for (const status of [401, 403]) for (const previous of [false, true]) for (const latePage of [false, true]) test('Collection/' + status + '/' + previous + '/latePage=' + latePage + ' hides partial data and retries the full same query', async check => {
  const r = rig('Collection', 'collection', status), saved = await durable(r); r.latePage = latePage;
  if (previous) { await r.load(); assert.equal(r.p.items.length, 2); }
  r.stage = 'denied'; await r.load(); const error = snapshot(r), count = r.p.items.length, routes = JSON.parse(JSON.stringify(r.routes)), retry = button(r.ui, 'retry'), before = f.requests().length;
  r.stage = 'normal'; invoke(retry); invoke(retry); await settle(); redraw(r); const rows = f.requests().slice(before), recoveredIds = Array.from(r.p.items, v => v.Id);
  // The contract runner evaluates check() after close() has already disposed the collection.
  const recovered = { loaded: r.p.loaded, failed: r.p.authorizationFailed, busy: r.p.busy, message: r.p.message };
  check(() => {
    assert.equal(error.failed, true); assert.equal(error.loaded, false); assert.equal(error.empty, false); assert.equal(count, 0); assert.equal(routes.length, status === 401 ? 1 : 0);
    if (status === 401) assert.deepEqual(routes[0], { url: 'pages/Accounts', params: { expectedServerId: 'server', reauthenticateUserId: 'a' } });
    assert.equal(error.message, status === 401 ? 'login_expired' : 'permission_denied'); assert.deepEqual(rows.map(v => v.url.searchParams.get('startIndex')), ['0', '1']);
    assert.ok(rows.every(v => v.url.searchParams.get('limit') === '200' && v.url.searchParams.get('parentId') === 'box' && v.url.searchParams.get('recursive') === 'false'));
    assert.deepEqual(recovered, { loaded: true, failed: false, busy: false, message: '' });
    assert.deepEqual(recoveredIds, ['collection-first', 'collection-last']);
    assert.equal(r.p.alive, false); assert.equal(r.p.loaded, false); assert.equal(r.p.items.length, 0);
    assert.deepEqual(files(saved.directory), saved.files); assert.equal(JSON.stringify(A.experience.snapshot().pending), saved.pending);
  }); r.close();
});
function invalidate(r, change) {
  if (change === 'hidden') r.p.onPageHide();
  if (change === 'PIN') r.p.locked = true;
  if (change === 'permit') AppLock.locked = true;
  if (change === 'account') h.activate('other');
  if (change === 'no-client') A.client = undefined;
  if (change === 'item') r.p.item = { ...r.p.item, Id: 'other' };
  if (change === 'generation') r.type === 'Collection' ? ++r.p.revision : ++r.p.generation;
  if (change === 'closed') r.type === 'Collection' ? r.p.alive = false : r.p.deleted = true;
}
for (const type of ['Movie', 'Collection']) for (const change of ['hidden', 'PIN', 'permit', 'account', 'no-client', 'item', 'generation', 'closed']) test(type + ' captured authorization retry is inert after ' + change, async check => {
  const r = rig(type, type === 'Collection' ? 'collection' : 'detail'); r.stage = 'denied'; await r.load(); redraw(r); const retry = button(r.ui, 'retry'), before = f.requests().length;
  invalidate(r, change); invoke(retry); await settle(); AppLock.locked = false;
  check(() => assert.equal(f.requests().length, before)); r.close();
});
for (const type of ['Movie', 'Collection']) for (const change of ['hidden', 'PIN', 'permit', 'account', 'no-client', 'generation', 'closed']) test(type + ' late401 cannot open login after ' + change, async check => {
  const r = rig(type, type === 'Collection' ? 'collection' : 'detail', 401); r.stage = 'pending'; r.deferred = h.deferred(); const op = r.load(); await settle();
  invalidate(r, change); r.deferred.resolve(response({}, 401)); await op; await settle(); AppLock.locked = false;
  check(() => assert.equal(r.routes.length, 0)); r.close();
});
for (const type of ['Movie', 'Collection']) test(type + ' recovery keeps old content hidden throughout the new request', async check => {
  const r = rig(type, type === 'Collection' ? 'collection' : 'detail'); await r.load(); r.stage = 'denied'; await r.load(); redraw(r);
  const retry = button(r.ui, 'retry'), before = f.requests().length; r.stage = 'pending'; r.deferred = h.deferred(); invoke(retry); await settle(); const during = snapshot(r), waiting = f.requests().length; invoke(retry);
  r.stage = 'normal'; r.deferred.resolve(r.normal(f.requests().at(-1).url)); await settle();
  const recovered = { loaded: r.p.loaded, failed: r.p.authorizationFailed };
  check(() => {
    assert.equal(during.failed, true); assert.equal(during.private, false); assert.equal(during.play, false);
    assert.equal(during.loaded, false); assert.equal(waiting, before + 1);
    assert.deepEqual(recovered, { loaded: true, failed: false });
  }); r.close();
});
for (const type of ['Movie', 'Series', 'Season']) test(type + ' previous private control callbacks cannot act after authorization failure', async check => {
  const r = rig(type); await r.load(); redraw(r); const actions = [type === 'Series' ? 'play_next_episode' : 'play', 'favorite', 'mark_played'].map(label => button(r.ui, label)).filter(Boolean);
  assert.ok(actions.length >= 3); r.stage = 'denied'; await r.load(); const before = f.requests().length, routeCount = r.routes.length;
  for (const node of actions) invoke(node); r.p.openPerson({ Id: 'person', Name: 'Private performer' }); r.p.batchEpisodes(); await settle();
  check(() => { assert.equal(f.requests().length, before); assert.equal(r.routes.length, routeCount); assert.equal(r.ui.events.some(e => e[0] === 'dialog'), false); assert.equal(r.ui.events.some(e => e[0] === 'customDialog'), false); }); r.close();
});
test('old collection card callback cannot navigate after authorization failure', async check => {
  const r = rig('Collection', 'collection'); await r.load(); const old = r.p.items[0]; r.stage = 'denied'; await r.load(); r.p.open(old);
  check(() => assert.equal(r.routes.length, 0)); r.close();
});
for (const autoCache of [true, false]) test('ordinary movie503 preserves auto-cache=' + autoCache, async check => {
  const r = rig(), options = new NetworkOptions(); options.autoCache = autoCache; NetworkPolicy.publish(options); A.snapshot = h.snapshot([r.value]); r.status = 503; r.stage = 'denied'; await r.load();
  check(() => { assert.equal(r.p.authorizationFailed, false); assert.equal(r.p.loaded, autoCache); assert.equal(r.p.usingCache, autoCache); assert.equal(r.routes.length, 0); }); r.close(); NetworkPolicy.publish(new NetworkOptions());
});
for (const type of ['Series', 'Season']) test(type + ' non-authorization child failure remains a partial warning', async check => {
  const r = rig(type, 'children', 500); r.stage = 'denied'; await r.load();
  check(() => { assert.equal(r.p.authorizationFailed, false); assert.equal(r.p.loaded, true); assert.equal(r.p.canPlay(), true); assert.ok(r.p.message); assert.equal(r.routes.length, 0); }); r.close();
});
test('successful empty collection retains its original empty state', async check => {
  const r = rig('Collection', 'collection'); f.provider(() => response(page([]))); await r.load(); const value = snapshot(r);
  check(() => { assert.equal(value.failed, false); assert.equal(value.loaded, true); assert.equal(value.empty, true); assert.equal(button(r.ui, 'retry'), undefined); }); r.close();
});
for (const type of ['Movie', 'Collection']) test(type + ' failed recovery stays private until a successful read', async check => {
  const r = rig(type, type === 'Collection' ? 'collection' : 'detail'); await r.load(); r.stage = 'denied'; await r.load(); const options = new NetworkOptions(); options.autoCache = false; NetworkPolicy.publish(options);
  r.status = 503; redraw(r); invoke(button(r.ui, 'retry')); await settle(); const value = snapshot(r);
  check(() => { assert.equal(value.failed, true); assert.equal(value.private, false); assert.equal(value.loaded, false); assert.ok(button(r.ui, 'retry')); assert.equal(r.routes.length, 0); }); r.close(); NetworkPolicy.publish(new NetworkOptions());
});
for (const type of ['Movie', 'Collection']) for (const hidden of [false, true]) test(type + ' failed login navigation only updates its active owner; hidden=' + hidden, async check => {
  const r = rig(type, type === 'Collection' ? 'collection' : 'detail', 401), navigation = h.deferred();
  r.router.pushUrl = route => { r.routes.push(route); return navigation.promise; }; r.stage = 'denied'; await r.load(); const before = r.p.message;
  if (hidden) r.p.onPageHide(); navigation.reject(new Error('navigation_failed')); await settle(); const after = r.p.message;
  check(() => { assert.equal(r.routes.length, 1); assert.equal(after, hidden ? before : 'navigation_failed'); }); r.close();
});

// Exercise the page and real HTTP adapter with a late response at each read boundary.
function visit(type = 'Series', cold = false) {
  NetworkPolicy.publish(new NetworkOptions());
  const c = client('10.10.0', cold), value = item(type, type === 'Movie' || type === 'Episode');
  const p = Object.assign(new (h.load('pages/Detail.ets').Detail)(), {
    item: value, pageClient: c, visible: true, locked: false, busy: false
  });
  const normal = part => {
    if (part === 'children') return response(page([item(type === 'Series' ? 'Season' : 'Episode')]));
    if (part === 'nextup') return response(page([item('Episode')]));
    if (part === 'sources') return response({ MediaSources: [source] });
    return response({ ...value, Name: 'Fresh' });
  };
  return { c, p, normal };
}
for (const [type, target] of [['Series', 'detail'], ['Series', 'children'], ['Season', 'children'],
  ['Series', 'nextup'], ['Movie', 'sources'], ['Episode', 'sources']]) {
  test(`detail visit hide and resume ${type} ${target}`, async check => {
    const { c, p, normal } = visit(type), gate = h.deferred(), sibling = h.deferred(), parts = [];
    let held = false;
    f.provider((_, url) => {
      if (url.pathname.endsWith('/Items')) return sibling.promise;
      const part = kind(url); parts.push(part);
      if (!held && part === target) { held = true; return gate.promise; }
      return normal(part);
    });
    const other = c.items(), pending = p.refresh(); await settle();
    p.onPageHide(); await settle();
    const outstanding = c.transport.pending.size, atHide = parts.slice();
    gate.resolve(normal(target)); sibling.resolve(response(page([media('other')])));
    await pending; const result = await other;
    const late = parts.slice(), hidden = p.loaded;
    p.onPageShow(); await settle(); p.onPageHide();
    check(() => {
      assert.equal(atHide.at(-1), target); assert.equal(outstanding, 1); assert.equal(result.Items[0].Id, 'other');
      assert.deepEqual(late, atHide); assert.equal(hidden, false); assert.equal(p.item.Name, 'Fresh');
      assert.equal(parts.filter(v => v === 'detail').length, 2); assert.ok(p.loaded);
      if (target === 'sources') assert.equal(p.downloadSources[0].Id, 'source');
      if (type === 'Series') assert.equal(p.nextUp.Id, 'episode');
    });
  });
}
for (const [field, status] of [['token', 200], ['deviceId', 401], ['server', 403], ['store', 503], ['item', 200]]) {
  test(`detail visit discards late ${field} response ${status}`, async check => {
    const { c, p, normal } = visit(), gate = h.deferred(), parts = [];
    f.provider((_, url) => {
      const part = kind(url); parts.push(part); return part === 'children' ? gate.promise : normal(part);
    });
    const pending = p.refresh(); await settle();
    if (field === 'store') A.experience = undefined;
    else if (field === 'item') p.item = item('Movie');
    else c.session[field] = field === 'server' ? 'https://unrelated.invalid' : 'changed';
    gate.resolve(status === 200 ? normal('children') : response({}, status)); await pending;
    check(() => {
      assert.deepEqual(parts, ['detail', 'children']); assert.equal(p.busy, false); assert.equal(p.loaded, false);
      assert.equal(p.authorizationFailed, false); assert.equal(p.message, ''); assert.equal(p.children.length, 0);
    });
  });
}
for (const action of ['replace', 'unlock', 'changed', 'dispose']) {
  test('detail visit pending request ' + action, async check => {
    const { c, p, normal } = visit(), gate = h.deferred(), parts = [];
    f.provider((_, url) => {
      const part = kind(url); parts.push(part); return parts.length === 1 ? gate.promise : normal(part);
    });
    const pending = p.refresh(); await settle();
    if (action === 'replace') await p.refresh();
    else if (action === 'dispose') p.aboutToDisappear();
    else {
      AppLock.locked = p.locked = true; p.actionLockChanged(); p.onPageHide(); p.onPageShow(); await settle();
      assert.equal(parts.length, 1);
      if (action === 'changed') c.session.token = 'changed';
      AppLock.locked = p.locked = false; p.actionLockChanged(); p.actionLockChanged(); await settle();
    }
    await settle();
    const outstanding = c.transport.pending.size;
    gate.resolve(response({}, 401)); await pending;
    check(() => {
      const renewed = action === 'replace' || action === 'unlock';
      assert.equal(outstanding, 0); assert.equal(p.loaded, renewed); assert.equal(p.authorizationFailed, false);
      assert.deepEqual(parts, renewed ? ['detail', 'detail', 'children', 'nextup'] : ['detail']);
    });
    p.onPageHide();
  });
}
test('detail visit waits for initial PIN unlock', async check => {
  const { p, normal } = visit(); f.provider((_, url) => normal(kind(url)));
  AppLock.locked = p.locked = true; await p.refresh(); const before = f.requests().length;
  AppLock.locked = p.locked = false; p.actionLockChanged(); await settle();
  check(() => { assert.equal(before, 0); assert.equal(f.requests().length, 3); assert.equal(p.loaded, true); });
  p.onPageHide();
});
test('detail visit leaves shared version negotiation alive', async check => {
  const { p, c, normal } = visit('Series', true), gate = h.deferred();
  f.provider((phase, url) => phase === 'version' ? gate.promise :
    url.pathname.endsWith('/Items') ? response(page([])) : normal(kind(url)));
  const pending = p.refresh(), sibling = c.items(); await settle(); p.onPageHide();
  gate.resolve(response({ Id: c.session.serverId, ProductName: 'Jellyfin Server', Version: '10.10.0' }));
  await Promise.all([pending, sibling]);
  check(() => { assert.equal(f.requests().length, 2); assert.equal(p.loaded, false); });
});
test('detail visit continues after verified address switch', async check => {
  const { p, c, normal } = visit(), backup = 'https://backup.invalid/alt';
  c.session.addresses = [c.session.server, backup];
  f.provider((phase, url) => {
    if (phase === 'version') return response({ Id: c.session.serverId, ProductName: 'Jellyfin Server', Version: '10.10.0' });
    return kind(url) === 'children' && url.hostname !== 'backup.invalid' ? response({}, 503) : normal(kind(url));
  });
  await p.refresh();
  check(() => {
    assert.equal(c.session.server, backup); assert.equal(p.children[0].Id, 'season'); assert.equal(p.nextUp.Id, 'episode');
    assert.equal(f.requests().at(-1).url.hostname, 'backup.invalid');
  });
});

if (require.main === module) f.run(tests).catch(error => { console.error(error); process.exitCode = 1; });
module.exports = tests;
