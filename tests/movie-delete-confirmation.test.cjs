// ArkUI callbacks, AppService, generated Jellyfin routes and real isolated LocalStore files.
// feature-regression supplies a queue-backed HTTP adapter. No network or server media is used.
const assert = require('node:assert/strict');
const h = require('./feature-regression.test.cjs');
const { render, button } = require('./brand-forms.test.cjs');
const { AppService: A } = h.load('service/AppService.ets');
const { AppLock } = h.load('service/AppLock.ets');
const strings = h.load('utils/Strings.ets');
const detailData = h.load('service/DetailData.ets');
const settle = () => new Promise(resolve => setImmediate(resolve));
const movie = () => ({ ...h.film('movie'), CanDelete: true, CanDownload: true, MediaSources: [{ Id: 'one' }] });
const removed = { responseCode: 204, result: '' };
const methods = () => h.requests.map(r => r.options.method);
const ids = snapshot => Array.from(snapshot.items, item => item.Id);
const tests = [];
function test(name, action) { tests.push({ name, action }); }

function page() {
  const ui = render('Detail', { appService: A, appLock: AppLock, strings, detailData, item: movie(), loaded: true,
    busy: false, locked: false, pageClient: A.client, viewportWidth: 400, viewportHeight: 800 });
  const view = ui.view;
  const dialogs = () => ui.events.filter(e => e[0] === 'dialog' || e[0] === 'customDialog');
  const open = () => {
    ui.roots.length = 0;
    view.initialRender();
    const count = dialogs().length;
    button(ui, 'server_delete').attrs.onClick[0]();
    assert.equal(dialogs().length, count + 1);
    const [kind, dialog] = dialogs().at(-1);
    assert.equal(kind, 'customDialog');
    const data = dialog.data;
    return { data, confirm: data.actions[1].action, cancel: data.actions[0].action };
  };
  return { ui, view, open, dialogs, back: () => ui.events.filter(e => e[0] === 'back').length };
}
function sameCatalog(local) {
  assert.deepEqual(ids(local.snapshot()), ['movie', 'other']);
}
function lockCycle(p) {
  p.view.locked = true;
  p.view.actionLockChanged();
  p.view.locked = false;
}
const sessionChanges = [
  ['credential renewal', () => { A.client.session.token = 'renewed'; }],
  ['replacement session', () => { A.client.session = { ...A.client.session }; }],
  ['new server address', () => { A.client.session.server = 'https://other.invalid'; }],
  ['new device', () => { A.client.session.deviceId = 'other-device'; }]
];
const background = () => { AppLock.background(); AppLock.foreground(); };
for (const [name, change] of [
  ...sessionChanges,
  ['another deletable movie', p => { p.view.item = { ...movie(), Id: 'other' }; }],
  ['refreshed detail', p => { p.view.childrenRevision++; }],
  ['page resumed', p => { p.view.onPageHide(); p.view.visible = true; }],
  ['unlock', lockCycle]
]) {
  test('retired delete button cannot open a new prompt, ' + name, async p => {
    const tap = button(p.ui, 'server_delete').attrs.onClick[0];
    change(p);
    tap();
    assert.equal(p.dialogs().length, 0);
    p.open().cancel();
    assert.deepEqual(methods(), []);
  });
}
test('system dismissal retires the pending confirmation', async p => {
  const d = p.open();
  d.data.release();
  await d.confirm();
  assert.deepEqual(methods(), []);
});
test('concealment during dialog close consumes the choice before dispatch', async p => {
  const d = p.open();
  d.data.choose(1);
  background();
  await settle();
  assert.deepEqual(methods(), []);
  assert.equal(p.back(), 0);
});
const interrupted = [...sessionChanges, ['background then resume', background]];
const invalidate = [
  ...interrupted,
  ['hide', p => p.view.onPageHide()],
  ['hide then show again', p => { p.view.onPageHide(); p.view.visible = true; }],
  ['app lock', p => { p.view.locked = true; }],
  ['lock then unlock', lockCycle],
  ['service lock', () => { AppLock.locked = true; }],
  ['another movie', p => { p.view.item = h.film('other'); }],
  ['in-place id change', p => { p.view.item.Id = 'other'; }],
  ['in-place type change', p => { p.view.item.Type = 'Episode'; }],
  ['cached detail', p => { p.view.usingCache = true; }],
  ['permission revoked', p => { p.view.item.CanDelete = false; }],
  ['authorization failure', p => { p.view.authorizationFailed = true; }],
  ['unloaded', p => { p.view.loaded = false; }],
  ['account replacement', () => { h.activate('other'); }],
  ['store replacement', () => { A.local = undefined; }]
];
for (const [name, change] of invalidate) {
  test('expired prompt before confirmation, ' + name, async (p, local) => {
    const d = p.open();
    change(p);
    h.queue.push(h.response(movie()), removed);
    await d.confirm();
    assert.deepEqual(methods(), []);
    assert.equal(p.back(), 0);
    assert.equal(p.view.deleted, false);
    sameCatalog(local);
  });
  test('expired while rechecking permissions, ' + name, async (p, local) => {
    const gate = h.deferred();
    h.queue.push(gate.promise, removed);
    const pending = p.open().confirm();
    await settle();
    assert.deepEqual(methods(), ['GET']);
    change(p);
    p.view.message = 'new state';
    gate.resolve(h.response(movie()));
    await pending;
    assert.deepEqual(methods(), ['GET']);
    assert.equal(p.back(), 0);
    assert.equal(p.view.deleted, false);
    assert.equal(p.view.message, 'new state');
    sameCatalog(local);
  });
}
for (const [name, change, enabled] of [
  ['hidden', p => p.view.onPageHide(), false],
  ['page resumed', p => { p.view.onPageHide(); p.view.visible = true; }, true],
  ['locked', p => { p.view.locked = true; }, false],
  ['unlocked', lockCycle, true],
  ['lock service denied', () => { AppLock.locked = true; }, false]
]) {
  test('new confirmation eligibility, ' + name, async p => {
    change(p);
    if (enabled) { p.open().cancel(); }
    else {
      p.view.deleteMedia();
      assert.equal(p.dialogs().length, 0);
    }
    assert.deepEqual(methods(), []);
  });
}
test('cancel, late callbacks and replacement are isolated from a new dialog', async (p, local) => {
  const canceled = p.open();
  canceled.cancel();
  h.queue.push(h.response(movie()), removed);
  await canceled.confirm();
  assert.deepEqual(methods(), []);
  const old = p.open(), next = p.open();
  old.cancel();
  await old.confirm();
  assert.deepEqual(methods(), []);
  sameCatalog(local);
  await next.confirm();
  assert.deepEqual(methods(), ['GET', 'DELETE']);
  assert.equal(p.back(), 1);
});
test('a newer download prompt supersedes deletion', async p => {
  const d = p.open();
  button(p.ui, 'download').attrs.onClick[0]();
  assert.equal(p.dialogs().length, 2);
  h.queue.push(h.response(movie()), removed);
  await d.confirm();
  assert.deepEqual(methods(), []);
});
test('only the confirmed movie is removed and the page returns once', async (p, local) => {
  h.queue.push(h.response(movie()), removed);
  const d = p.open();
  await Promise.all([d.confirm(), d.confirm()]);
  await d.confirm();
  assert.deepEqual(methods(), ['GET', 'DELETE']);
  assert.deepEqual(h.requests.map(r => new URL(r.url).pathname), ['/jellyfin/Items/movie', '/jellyfin/Items/movie']);
  assert.deepEqual(ids(local.snapshot()), ['other']);
  assert.equal(p.back(), 1);
  assert.equal(p.view.deleted, true);
  assert.equal(p.view.busy, false);
});
for (const [name, response, expected = 'delete_not_allowed:'] of [
  ['revoked', { CanDelete: false }], ['missing', { CanDelete: undefined }],
  ['wrong permission type', { CanDelete: 'true' }, 'api_response_invalid:'], ['wrong target', { Id: 'other' }], ['wrong kind', { Type: 'Episode' }]
]) {
  test('server permission response, ' + name, async (p, local) => {
    h.queue.push(h.response({ ...movie(), ...response }), removed);
    const d = p.open();
    await d.confirm();
    await d.confirm();
    assert.deepEqual(methods(), ['GET']);
    assert.equal(p.view.message, expected);
    expectDeleteHidden(p);
    assert.equal(p.view.deleted, false);
    sameCatalog(local);
  });
}
function expectDeleteHidden(p) {
  const before = p.dialogs().length;
  // A callback retained by the previous render must also stop opening prompts.
  button(p.ui, 'server_delete')?.attrs.onClick[0]();
  p.view.deleteMedia();
  assert.equal(p.dialogs().length, before);
  p.ui.roots.length = 0;
  p.view.initialRender();
  assert.equal(button(p.ui, 'server_delete'), undefined);
  assert.ok(button(p.ui, 'download'));
  assert.equal(p.view.deleted, false);
  assert.equal(p.view.busy, false);
  assert.equal(p.back(), 0);
}
for (const stage of ['read', 'write']) {
  for (const status of [401, 403]) {
    test(stage + ' rejected with ' + status + ' invalidates the displayed grant', async (p, local) => {
      if (stage === 'write') h.queue.push(h.response(movie()));
      h.queue.push({ responseCode: status, result: '' });
      await p.open().confirm();
      assert.equal(p.view.message, status === 401 ? 'login_expired:' : 'permission_denied:');
      expectDeleteHidden(p);
      assert.deepEqual(methods(), stage === 'write' ? ['GET', 'DELETE'] : ['GET']);
      sameCatalog(local);
    });
  }
}
for (const stage of ['read', 'write']) {
  for (const status of [404, 410]) {
    test(stage + ' missing movie ' + status + ' requires a new online grant', async (p, local) => {
      const original = p.open();
      if (stage === 'write') h.queue.push(h.response(movie()));
      h.queue.push({ responseCode: status, result: '' });
      await original.confirm();
      const expected = stage === 'read' ? ['GET'] : ['GET', 'DELETE'];
      assert.deepEqual(methods(), expected);
      assert.equal(p.view.message, 'http_failed:' + status);
      expectDeleteHidden(p);
      sameCatalog(local);
      h.queue.push(h.response({ ...movie(), CanDownload: false }));
      await p.view.refresh();
      await original.confirm();
      assert.deepEqual(methods(), [...expected, 'GET']);
      sameCatalog(local);
      h.queue.push(h.response(movie()), removed);
      await p.open().confirm();
      assert.deepEqual(methods(), [...expected, 'GET', 'GET', 'DELETE']);
      assert.equal(p.back(), 1);
      assert.deepEqual(ids(local.snapshot()), ['other']);
    });
  }
}
test('only an online grant restores deletion and the original prompt stays consumed', async (p, local) => {
  const original = p.open();
  h.queue.push(h.response({ ...movie(), CanDelete: false }));
  await original.confirm();
  expectDeleteHidden(p);
  assert.equal(A.snapshot.items[0].CanDelete, true);
  A.experience.update(s => { s.offline = true; });
  await p.view.refresh();
  assert.equal(p.view.usingCache, true);
  assert.deepEqual(methods(), ['GET']);
  A.experience.update(s => { s.offline = false; });
  h.queue.push(h.response({ ...movie(), CanDelete: false }), h.response({ MediaSources: movie().MediaSources }));
  await p.view.refresh();
  assert.equal(p.view.usingCache, false);
  assert.equal(p.view.item.CanDelete, false);
  // Favorite changes reuse the catalog, which still has the old permission.
  h.queue.push(h.response({ IsFavorite: true }));
  await p.view.setFlag(true);
  assert.equal(p.view.item.UserData.IsFavorite, true);
  expectDeleteHidden(p);
  h.queue.push(h.response({ ...movie(), CanDownload: false }));
  await p.view.refresh();
  p.ui.roots.length = 0;
  p.view.initialRender();
  await original.confirm();
  assert.deepEqual(methods(), ['GET', 'GET', 'GET', 'POST', 'GET']);
  sameCatalog(local);
  h.queue.push(h.response(movie()), removed);
  await p.open().confirm();
  assert.deepEqual(methods().slice(-2), ['GET', 'DELETE']);
  assert.equal(p.back(), 1);
});
test('a late rejection cannot suppress a newer permission grant', async p => {
  const pendingWrite = h.deferred();
  h.queue.push(h.response(movie()), pendingWrite.promise);
  const pending = p.open().confirm();
  await settle();
  assert.deepEqual(methods(), ['GET', 'DELETE']);
  p.view.onPageHide();
  p.view.visible = true;
  h.queue.push(h.response({ ...movie(), CanDownload: false }));
  await p.view.refresh();
  pendingWrite.resolve({ responseCode: 403, result: '' });
  await pending;
  assert.equal(p.view.message, '');
  p.open().cancel();
  assert.deepEqual(methods(), ['GET', 'DELETE', 'GET']);
});
test('a transport message mentioning 404 cannot invalidate a grant', async (p, local) => {
  h.queue.push(new Error('network request 404 timed out'));
  await p.open().confirm();
  p.open().cancel();
  assert.deepEqual(methods(), ['GET']);
  sameCatalog(local);
});
test('a temporary HTTP failure keeps manual retry available without replay', async (p, local) => {
  h.queue.push(h.response(movie()), { responseCode: 503, result: '' });
  await p.open().confirm();
  assert.equal(p.view.message, 'http_failed:503');
  p.open().cancel();
  assert.deepEqual(methods(), ['GET', 'DELETE']);
  sameCatalog(local);
});
for (const stage of ['read', 'write']) {
  test('no replay on uncertain ' + stage + ', fresh confirmation can retry', async (p, local) => {
    const d = p.open();
    if (stage === 'write') h.queue.push(h.response(movie()));
    h.queue.push(new Error('offline'), h.response(movie()), removed);
    await d.confirm();
    assert.ok(p.view.message);
    await d.confirm();
    const expected = stage === 'write' ? ['GET', 'DELETE'] : ['GET'];
    assert.deepEqual(methods(), expected);
    sameCatalog(local);
    assert.equal(p.back(), 0);
    await p.open().confirm();
    assert.deepEqual(methods(), [...expected, 'GET', 'DELETE']);
    assert.equal(p.back(), 1);
  });
}
for (const [name, change] of [...interrupted, ['lock cycle', lockCycle], ['hide', p => p.view.onPageHide()], ['account switch', () => h.activate('other')]]) {
  test('last check after client readiness, ' + name, async (p, local, client) => {
    const gate = h.deferred();
    const ready = client.ready.bind(client);
    let waits = 0;
    client.ready = async () => { await ready(); if (++waits === 2) await gate.promise; };
    h.queue.push(h.response(movie()), removed);
    const pending = p.open().confirm();
    await settle();
    assert.equal(waits, 2);
    assert.deepEqual(methods(), ['GET']);
    change(p);
    gate.resolve();
    await pending;
    assert.deepEqual(methods(), ['GET']);
    sameCatalog(local);
    assert.equal(p.back(), 0);
  });
}
test('overlapping pages cannot enqueue a second deletion or switch account mid-write', async p => {
  const other = page(), gate = h.deferred();
  h.queue.push(h.response(movie()), gate.promise, h.response(movie()), removed);
  const pending = p.open().confirm();
  await settle();
  assert.deepEqual(methods(), ['GET', 'DELETE']);
  const second = other.open().confirm();
  await settle();
  const switching = A.logout().then(() => '', e => e.message);
  const failure = await switching;
  gate.resolve(removed);
  await Promise.all([pending, second]);
  assert.equal(failure, 'tasks_active');
  assert.deepEqual(methods(), ['GET', 'DELETE']);
  assert.equal(p.back(), 1);
  assert.equal(other.back(), 0);
  assert.equal(other.view.deleted, false);
  assert.equal(other.view.busy, false);
  assert.equal(A.mutations.size, 0);
});
for (const [name, change] of [...interrupted, ['lock', lockCycle], ['leave', p => p.view.onPageHide()], ['replace movie', p => { p.view.item = h.film('other'); }]]) {
  test('write already sent before ' + name + ' cleans the original catalog without navigation', async (p, local) => {
    const gate = h.deferred();
    h.queue.push(h.response(movie()), gate.promise);
    const pending = p.open().confirm();
    await settle();
    assert.deepEqual(methods(), ['GET', 'DELETE']);
    change(p);
    gate.resolve(removed);
    await pending;
    assert.deepEqual(ids(local.snapshot()), ['other']);
    assert.equal(p.back(), 0);
    assert.equal(p.view.deleted, name === 'lock' || change === background);
    assert.equal(p.view.busy, false);
  });
}
test('confirmed removal with failed cache write is terminal and reported once', async (p, local) => {
  local.saveHome([{ id: 'resume', kind: 'resume', name: '', libraryId: '', items: [movie()] }]);
  local.removeSnapshotItem = () => { throw new Error('disk'); };
  h.queue.push(h.response(movie()), removed);
  const d = p.open();
  await d.confirm();
  await d.confirm();
  p.view.deleteMedia();
  assert.deepEqual(methods(), ['GET', 'DELETE']);
  assert.equal(p.dialogs().length, 1);
  assert.equal(p.view.deleted, true);
  assert.match(p.view.message, /media_deleted_cache_failed/);
  assert.deepEqual(local.home(), []);
  assert.equal(p.back(), 0);
});

test('a failed preview replacement still updates the catalog and never repeats DELETE', async (p, local) => {
  const cached = [{ id: 'resume', kind: 'resume', name: '', libraryId: '', items: [movie()] }];
  local.saveHome(cached);
  local.saveHome = () => { throw new Error('disk'); };
  h.queue.push(h.response(movie()), removed);
  const d = p.open();
  await d.confirm(); await d.confirm();
  assert.equal(p.view.deleted, true); assert.match(p.view.message, /media_deleted_cache_failed/);
  assert.deepEqual(ids(local.snapshot()), ['other']); assert.deepEqual(local.home(), cached);
  assert.deepEqual(methods(), ['GET', 'DELETE']); assert.equal(p.back(), 0);
});
for (const state of ['absent', 'unrelated', 'malformed']) {
  test('no replacement home file when the preview is ' + state, async (p, local) => {
    const fs = require('node:fs'), path = local.directory + '/home.json';
    const other = [{ id: 'resume', kind: 'resume', name: '', libraryId: '', items: [h.film('other')] }];
    if (state === 'unrelated') local.saveHome(other);
    if (state === 'malformed') fs.writeFileSync(path, '{');
    local.saveHome = () => { throw new Error('unnecessary rewrite'); };
    h.queue.push(h.response(movie()), removed);
    await p.open().confirm();
    assert.equal(p.back(), 1); assert.deepEqual(ids(local.snapshot()), ['other']);
    assert.equal(fs.existsSync(path), state === 'unrelated');
    if (state === 'unrelated') assert.deepEqual(local.home(), other);
    if (state === 'malformed') assert.ok(fs.readdirSync(local.directory).some(n => n.startsWith('home.json.corrupt-')));
  });
}

test('a late success never updates a replacement account catalog', async (p, local) => {
  const gate = h.deferred();
  h.queue.push(h.response(movie()), gate.promise);
  const pending = p.open().confirm();
  await settle();
  assert.deepEqual(methods(), ['GET', 'DELETE']);
  h.activate('other');
  A.snapshot = h.snapshot([movie(), h.film('other')]);
  A.local.saveSnapshot(A.snapshot);
  assert.notEqual(A.local, local);
  const cached = [{ id: 'resume', kind: 'resume', name: '', libraryId: '', items: [movie()] }];
  A.local.saveHome(cached);
  gate.resolve(removed);
  await pending;
  sameCatalog(A.local);
  assert.deepEqual(A.local.home(), cached);
  assert.equal(p.back(), 0);
  assert.equal(p.view.deleted, false);
});
test('in-place changes after dispatch cannot redirect cache removal', async (p, local) => {
  const gate = h.deferred();
  h.queue.push(h.response(movie()), gate.promise);
  const pending = p.open().confirm();
  await settle();
  assert.deepEqual(methods(), ['GET', 'DELETE']);
  p.view.item.Id = 'other';
  gate.resolve(removed);
  await pending;
  assert.deepEqual(ids(local.snapshot()), ['other']);
  assert.equal(p.back(), 0);
  assert.equal(p.view.deleted, false);
});
test('stale permission failures cannot overwrite new page feedback', async p => {
  const gate = h.deferred();
  h.queue.push(gate.promise);
  const pending = p.open().confirm();
  await settle();
  assert.deepEqual(methods(), ['GET']);
  lockCycle(p);
  p.view.message = 'new feedback';
  gate.resolve({ responseCode: 403, result: '' });
  await pending;
  assert.equal(p.view.message, 'new feedback');
  p.open().cancel();
  assert.equal(p.view.busy, false);
  assert.equal(p.back(), 0);
});

const compact = '0000000000004000abcd000000000034';
const dashed = '00000000-0000-4000-abcd-000000000034';
const target = Id => ({ ...movie(), Id });
for (const [id, grant] of [[compact, dashed], [dashed, compact], [dashed, dashed.toUpperCase()]]) {
  test('permission for the same UUID preserves the confirmed request id ' + id + ' / ' + grant, async (p, local) => {
    p.view.item = target(id);
    const keep = h.film('other');
    A.snapshot = h.snapshot([target(grant), keep], [h.library('films')], [{ libraryId: 'films', itemIds: [grant, 'other'] }]);
    local.saveSnapshot(A.snapshot);
    local.saveHome([{ id: 'resume', kind: 'resume', name: '', libraryId: '', items: [target(grant), keep] }]);
    const events = [], stop = A.observeMediaRemovals(value => events.push(value));
    try {
      h.queue.push(h.response(target(grant)), removed);
      const d = p.open();
      await d.confirm(); await d.confirm();
      assert.deepEqual(methods(), ['GET', 'DELETE']);
      assert.deepEqual(h.requests.map(r => new URL(r.url).pathname), Array(2).fill('/jellyfin/Items/' + id));
      assert.deepEqual(events, [id]);
      assert.equal(p.back(), 1);
      assert.deepEqual(ids(A.snapshot), ['other']);
      assert.deepEqual(ids(local.snapshot()), ['other']);
      assert.deepEqual(local.snapshot().memberships[0].itemIds, ['other']);
      assert.deepEqual(ids(local.home()[0]), ['other']);
    } finally { stop(); }
  });
}
for (const [label, id, response] of [
  ['different UUID', compact, target(dashed.slice(0, -1) + '5')],
  ['mismatched opaque ids', 'movie', target('MOVIE')],
  ['compact uppercase is cache-only', dashed, target(compact.toUpperCase())],
  ['malformed UUID', compact, target(dashed + ' ')],
  ['wrong type for same UUID', compact, { ...target(dashed), Type: 'Episode' }],
  ['revoked for same UUID', compact, { ...target(dashed), CanDelete: false }]
]) {
  test('permission does not transfer from ' + label, async (p, local) => {
    p.view.item = target(id);
    h.queue.push(h.response(response), removed);
    await p.open().confirm();
    assert.deepEqual(methods(), ['GET']);
    expectDeleteHidden(p);
    sameCatalog(local);
  });
}
test('two spellings of a movie share a single in-flight deletion', async p => {
  const gate = h.deferred();
  p.view.item = target(compact);
  h.queue.push(gate.promise, removed);
  const pending = p.open().confirm();
  await settle();
  try { await assert.rejects(A.deleteMedia(target(dashed)), /tasks_active/); }
  finally { gate.resolve(h.response(target(dashed))); await pending; }
  assert.deepEqual(methods(), ['GET', 'DELETE']);
  assert.equal(p.back(), 1);
});
for (const stage of ['before confirmation', 'read readiness', 'permission response', 'write readiness']) {
  test('manual offline mode blocks new requests at ' + stage, async (p, local, client) => {
    const gate = h.deferred(), original = client.ready.bind(client);
    let calls = 0;
    client.ready = async () => {
      await original();
      if (++calls === (stage === 'read readiness' ? 1 : stage === 'write readiness' ? 2 : 0)) await gate.promise;
    };
    const offline = value => A.experience.update(s => { s.offline = value; });
    const d = p.open();
    h.queue.push(stage === 'permission response' ? gate.promise : h.response(movie()), removed);
    if (stage === 'before confirmation') offline(true);
    const pending = d.confirm();
    await settle();
    if (stage !== 'before confirmation') offline(true);
    gate.resolve(h.response(movie()));
    await pending;
    const expected = stage === 'before confirmation' || stage === 'read readiness' ? [] : ['GET'];
    assert.deepEqual(methods(), expected);
    assert.equal(p.view.message, 'offline_mode_enabled:');
    assert.equal(p.back(), 0);
    sameCatalog(local);
    offline(false);
    await d.confirm();
    assert.deepEqual(methods(), expected);
    h.queue.length = 0;
    h.queue.push(h.response(movie()), removed);
    await p.open().confirm();
    assert.deepEqual(methods(), [...expected, 'GET', 'DELETE']);
    assert.equal(p.back(), 1);
  });
}
test('manual offline after DELETE still reconciles a confirmed removal', async (p, local) => {
  const gate = h.deferred();
  h.queue.push(h.response(movie()), gate.promise);
  const pending = p.open().confirm();
  await settle();
  assert.deepEqual(methods(), ['GET', 'DELETE']);
  A.experience.update(s => { s.offline = true; });
  gate.resolve(removed);
  await pending;
  assert.deepEqual(ids(local.snapshot()), ['other']);
  assert.equal(p.back(), 1);
  assert.equal(A.experience.snapshot().offline, true);
});

async function main() {
  strings.initializeStrings(h.context.resourceManager);
  for (const { name, action } of tests) {
    h.reset();
    const client = h.activate(), local = A.local;
    A.snapshot = h.snapshot([movie(), h.film('other')]);
    local.saveSnapshot(A.snapshot);
    const p = page();
    try {
      await action(p, local, client);
      console.log('PASS ' + name);
    } finally {
      p.view.onPageHide();
      await settle();
    }
  }
  console.log(tests.length + ' movie delete confirmation tests passed. Network, lock and device behavior are fixtures.');
}
main().catch(error => { console.error(error); process.exitCode = 1; });
