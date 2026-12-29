// Original page/store over isolated real files; HTTP, PIN and lifecycle are explicit fixtures.
const assert = require('node:assert/strict'), fs = require('node:fs'), path = require('node:path');
const h = require('./feature-regression.test.cjs');
const { AppService: A } = h.load('service/AppService.ets');
const { AppLock } = h.load('service/AppLock.ets');
const { Actor } = h.load('pages/Actor.ets');
const { actorProfiles } = h.load('utils/Experience.ts');
const tests = [], test = (name, run) => tests.push([name, run]);
const plain = value => JSON.parse(JSON.stringify(value));
const person = { Id: 'person', Name: 'Actor', Type: 'Actor' };
const work = (id, type = 'Movie') => ({ Id: id, Name: id, Type: type, People: [person] });
const settle = async () => { for (let n = 0; n < 5; ++n) await new Promise(setImmediate); };
function seed(offline = true, items = [work('old'), work('new', 'Series')]) {
  const client = h.activate(); A.snapshot = h.snapshot(items); A.local.saveSnapshot(A.snapshot);
  A.experience.update(s => { s.offline = offline; s.follows = [{ id: person.Id, acknowledged: ['old'] }]; });
  let remoteCalls = 0;
  client.detail = async () => { ++remoteCalls; if (offline) throw Error('offline HTTP'); return { ...person, Type: 'Person', Overview: 'Biography' }; };
  client.items = async () => { ++remoteCalls; throw Error('unnecessary catalog request'); };
  const page = Object.assign(new Actor(), { person: { ...person }, client, locked: false });
  return { client, page, remoteCalls: () => remoteCalls };
}
const ack = () => plain(A.experience.snapshot().follows.find(f => f.id === person.Id)?.acknowledged);
const bytes = () => { const file = path.join(A.local.directory, 'experience.json'); return fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : undefined; };
async function open(page) { await page.refresh(); page.onPageShow(); }
test('manual offline viewing acknowledges all distinct movie/series credits and survives cold reconstruction', async () => {
  const f = seed(true, [work('old'), work('new', 'Series'), work('new', 'Series'), work('episode', 'Episode')]);
  await open(f.page); assert.deepEqual(ack(), ['old', 'new']);
  assert.equal(actorProfiles(A.snapshot.items, A.experience.snapshot().follows)[0].newCount, 0);
  assert.equal(f.remoteCalls(), 0); f.page.onPageHide(); h.activate(); assert.deepEqual(ack(), ['old', 'new']);
});
test('loaded credits are not acknowledged until the page is shown', async () => {
  const f = seed(); await f.page.refresh(); assert.deepEqual(ack(), ['old']);
  f.page.onPageShow(); assert.deepEqual(ack(), ['old', 'new']);
});
test('PIN gated credits wait for the actual unlock watcher', async () => {
  const f = seed(); f.page.locked = true; AppLock.locked = true;
  await open(f.page); assert.deepEqual(ack(), ['old']);
  AppLock.locked = false; f.page.locked = false; f.page.lockChanged(); assert.deepEqual(ack(), ['old', 'new']);
});
test('a delayed storage-link update cannot bypass the real PIN permit', async () => {
  const f = seed(); AppLock.locked = true; await open(f.page); assert.deepEqual(ack(), ['old']);
  AppLock.locked = false; f.page.lockChanged(); assert.deepEqual(ack(), ['old', 'new']);
});
test('a page belonging to a previous client cannot acknowledge the replacement account', async () => {
  const f = seed(); await f.page.refresh(); const old = A.local;
  h.activate('other'); const next = bytes(); f.page.onPageShow();
  assert.equal(bytes(), next); assert.equal(old.experience().follows[0].acknowledged.length, 1);
});
test('unwatched and tag filters do not hide works from the view acknowledgement', async () => {
  const watched = ['old', 'second', 'third'].map(id => ({ ...work(id), Genres: ['Crime'], UserData: { Played: true } }));
  const f = seed(true, [...watched, work('new')]);
  f.page.unwatched = true; f.page.tag = 'genre:crime'; await open(f.page);
  const strings = h.load('utils/Strings.ets');
  assert.equal(f.page.currentTagLabel(), strings.text('actor_tag_crime')); assert.equal(f.page.shown().length, 0);
  assert.deepEqual(ack(), ['old', 'second', 'third', 'new']);
  f.page.clearTag(); assert.deepEqual(Array.from(f.page.shown(), item => item.Id), ['new']);
});
for (const kind of ['empty', 'episode-only']) test(kind + ' cache does not erase historical acknowledged IDs', async () => {
  const f = seed(true, kind === 'empty' ? [] : [work('episode', 'Episode')]);
  const before = bytes(); await open(f.page); assert.equal(bytes(), before); assert.deepEqual(ack(), ['old']);
});
test('unfollowed actors and unchanged viewed-ID sets do not write or schedule background work', async () => {
  const f = seed(); A.experience.update(s => { s.follows = []; }); let writes = 0;
  A.experience.changed = () => ++writes; await open(f.page); assert.equal(writes, 0);
  A.experience.update(s => { s.follows = [{ id: person.Id, acknowledged: ['new', 'old'] }]; }); writes = 0;
  const before = bytes(); await f.page.refresh(); f.page.onPageShow(); f.page.lockChanged();
  assert.equal(writes, 0); assert.equal(bytes(), before);
});
for (const fault of ['openSync', 'writeSync', 'fsyncSync', 'renameSync']) test('atomic ' + fault + ' failure retains new-title IDs, and offline retry recovers', async () => {
  const f = seed(), before = bytes(), api = h.platform.get('@ohos.file.fs'), original = api[fault];
  f.page.visible = true; api[fault] = () => { throw Error('controlled storage fault'); };
  try { await f.page.refresh(); } finally { api[fault] = original; }
  assert.equal(bytes(), before); assert.deepEqual(ack(), ['old']);
  assert.match(f.page.acknowledgementMessage, /sync_cache_write_failed/);
  await f.page.retry(); assert.equal(f.page.acknowledgementMessage, ''); assert.deepEqual(ack(), ['old', 'new']);
  assert.equal(f.remoteCalls(), 0); h.activate(); assert.deepEqual(ack(), ['old', 'new']);
});
test('acknowledgement retry preserves an independent biography failure', async () => {
  const f = seed(false), pending = h.deferred(), api = h.platform.get('@ohos.file.fs'), original = api.renameSync;
  f.client.detail = () => pending.promise; f.page.visible = true;
  api.renameSync = () => { throw Error('controlled storage fault'); };
  const loading = f.page.refresh(); await settle(); api.renameSync = original;
  pending.reject(Error('network_failed')); await loading;
  assert.match(f.page.message, /network_failed/); assert.match(f.page.acknowledgementMessage, /sync_cache_write_failed/);
  f.page.acknowledgeWorks(); assert.equal(f.page.acknowledgementMessage, '');
  assert.match(f.page.message, /network_failed/); assert.deepEqual(ack(), ['old', 'new']);
});
for (const reason of ['hide', 'PIN', 'account', 'newer-load']) test('late online credits do not acknowledge after ' + reason, async () => {
  const f = seed(false, []), pending = h.deferred(); f.client.items = () => pending.promise;
  f.page.visible = true; const loading = f.page.refresh(); await settle(); const old = A.local;
  if (reason === 'hide') f.page.onPageHide();
  if (reason === 'PIN') { f.page.locked = true; f.page.lockChanged(); }
  if (reason === 'account') h.activate('other');
  if (reason === 'newer-load') ++f.page.revision;
  pending.resolve({ Items: [work('old'), work('new')], TotalRecordCount: 2 }); await loading;
  assert.deepEqual(plain(old.experience().follows[0].acknowledged), ['old']);
  if (reason === 'account') assert.equal(A.experience.snapshot().follows.length, 0);
  if (reason === 'PIN') { f.page.locked = false; f.page.lockChanged(); assert.deepEqual(ack(), ['old', 'new']); }
});
test('a failed online credits request does not acknowledge old follow history', async () => {
  const f = seed(false, []); f.page.visible = true; await f.page.refresh();
  assert.deepEqual(ack(), ['old']); assert.ok(f.page.message); assert.equal(f.page.worksReady, false);
});
test('store acknowledgement preserves every unrelated experience field and account', () => {
  seed(); A.experience.update(s => { s.searches = ['keep']; s.follows.push({ id: 'other-actor', acknowledged: ['other-work'] });
    s.pending = [{ id: 'old', field: 'played', value: true, revision: 5, item: work('old') }];
    s.positions = [{ id: 'old', ticks: 700, revision: 9, item: work('old') }]; });
  const local = A.local, store = A.experience, before = plain(store.snapshot()); h.activate('other'); const other = bytes();
  assert.equal(store.acknowledgeActorWorks('person', ['old', 'new', 'new']), true);
  const after = plain(local.experience()); before.follows[0].acknowledged = ['old', 'new']; assert.deepEqual(after, before);
  assert.equal(bytes(), other);
});
test('store rechecks follow ownership after acquiring the existing file lock', () => {
  seed(); const store = A.experience, file = path.join(A.local.directory, 'experience.json'), api = h.platform.get('@ohos.file.fs'), original = api.openSync;
  let injected = false; api.openSync = (name, flags) => {
    if (!injected && name.endsWith('/experience.lock')) { injected = true; const latest = JSON.parse(fs.readFileSync(file));
      latest.follows = []; latest.searches = ['concurrent-search']; fs.writeFileSync(file, JSON.stringify(latest)); }
    return original(name, flags);
  };
  try { assert.equal(store.acknowledgeActorWorks('person', ['old', 'new']), false); }
  finally { api.openSync = original; }
  assert.equal(injected, true); assert.equal(store.snapshot().follows.length, 0); assert.deepEqual(plain(store.snapshot().searches), ['concurrent-search']);
});
test('unchanged sets, duplicate inputs, missing follow and empty viewed IDs are safe no-ops', () => {
  seed(); const store = A.experience; assert.equal(store.acknowledgeActorWorks('person', ['old', 'old']), false);
  assert.equal(store.acknowledgeActorWorks('unknown', ['new']), false); assert.equal(store.acknowledgeActorWorks('person', []), false);
  assert.equal(store.acknowledgeActorWorks(' ', ['new']), false); assert.equal(store.acknowledgeActorWorks('person', [' ']), false);
  assert.deepEqual(ack(), ['old']); assert.equal(store.acknowledgeActorWorks('person', ['old', 'new', 'new']), true);
  assert.deepEqual(ack(), ['old', 'new']);
});
test('legacy duplicate acknowledgements cannot hide a distinct newly viewed work', () => {
  seed(); A.experience.update(s => { s.follows[0].acknowledged = ['old', 'old']; });
  assert.equal(A.experience.acknowledgeActorWorks('person', ['old', 'new']), true); assert.deepEqual(ack(), ['old', 'new']);
});
for (const action of ['acknowledge', 'follow']) for (const reason of ['PIN', 'account']) test(action + ' rechecks ' + reason + ' after waiting for the account lock', async () => {
  const f = seed();
  if (action === 'follow') A.experience.update(s => { s.follows = []; });
  f.page.visible = true; const local = A.local, before = bytes(), api = h.platform.get('@ohos.file.fs'), original = api.openSync;
  let injected = false; api.openSync = (name, flags) => {
    if (!injected && name.endsWith('/experience.lock')) {
      injected = true; if (reason === 'PIN') AppLock.locked = true; else h.activate('other');
    }
    return original(name, flags);
  };
  try { if (action === 'acknowledge') await f.page.refresh(); else f.page.follow(); }
  finally { api.openSync = original; }
  assert.equal(injected, true); assert.equal(fs.readFileSync(path.join(local.directory, 'experience.json'), 'utf8'), before);
  if (reason === 'account') { assert.equal(A.experience.snapshot().follows.length, 0); assert.equal(bytes(), undefined); }
});
test('an unconfirmed rename is read back on retry without repeating the already committed write', async () => {
  const f = seed(), api = h.platform.get('@ohos.file.fs'), original = api.renameSync; let renames = 0;
  f.page.visible = true; api.renameSync = (...args) => { ++renames; original(...args); throw Error('unconfirmed rename result'); };
  try { await f.page.refresh(); } finally { api.renameSync = original; }
  assert.match(f.page.acknowledgementMessage, /sync_cache_write_failed/); assert.deepEqual(ack(), ['old', 'new']);
  api.renameSync = (...args) => { ++renames; return original(...args); };
  try { await f.page.retry(); } finally { api.renameSync = original; }
  assert.equal(renames, 1); assert.equal(f.page.acknowledgementMessage, ''); assert.equal(f.page.profile.newCount, 0);
});
for (const reason of ['current', 'hide', 'account']) test('navigation failure feedback belongs only to its visible owner: ' + reason, async () => {
  const f = seed(), router = h.platform.get('@ohos.router'), push = router.pushUrl, pending = h.deferred();
  await open(f.page); router.pushUrl = () => pending.promise;
  const navigation = f.page.openWork(f.page.works[0]);
  if (reason === 'hide') f.page.onPageHide(); if (reason === 'account') h.activate('other');
  f.page.message = 'current owner message'; pending.reject(Error('controlled navigation failure'));
  try { await navigation; } finally { router.pushUrl = push; }
  assert.equal(f.page.message, reason === 'current' ? 'controlled navigation failure' : 'current owner message');
});
for (const timing of ['hidden', 'earlier response', 'later response', 'not confirmed']) {
  test('return resolves confirmed deletion against actor credits: ' + timing, async () => {
    const first = '8ff714da916145949856ff67549a9910', alias = '8FF714DA-9161-4594-9856-FF67549A9910';
    const { page: p, client } = seed(false, []), before = A.removalListeners.size;
    const sent = h.deferred(), write = h.deferred(), reply = h.deferred();
    const values = items => ({ Items: items, TotalRecordCount: items.length });
    const target = { ...work(first), CanDelete: true };
    const readPerson = client.detail;
    client.detail = id => id === person.Id ? readPerson(id) : Promise.resolve(target);
    let reads = 0, writes = 0;
    client.items = async () => ++reads === 1 ? values([work('old')]) : reply.promise;
    client.removeItem = async (id, check) => { check(); ++writes; sent.resolve(); return write.promise; };
    await open(p);
    try {
      p.onPageHide();
      const removal = A.deleteMedia(target); await sent.promise;
      if (timing === 'hidden') { write.resolve(); await removal; }
      p.onPageShow(); p.onPageShow(); await settle();
      assert.equal(reads, 2); assert.deepEqual(ack(), ['old']);
      const finish = async () => { reply.resolve(values([work(alias), work('keep', 'Series')])); await settle(); };
      if (timing === 'earlier response') await finish();
      if (timing === 'not confirmed') {
        write.reject(Error('permission_denied')); await assert.rejects(removal, /permission_denied/);
      } else if (timing !== 'hidden') { write.resolve(); await removal; }
      if (timing !== 'earlier response') await finish();
      const expected = timing === 'not confirmed' ? [alias, 'keep'] : ['keep'];
      assert.deepEqual(Array.from(p.works, item => item.Id), expected);
      assert.deepEqual(Array.from(p.profile.works, item => item.Id).sort(), expected.slice().sort());
      assert.deepEqual(ack(), expected); assert.equal(writes, 1);
      assert.equal(A.removalListeners.size, before + 1);
    } finally { p.aboutToDisappear(); }
    assert.equal(A.removalListeners.size, before);
  });
}
test('deleting while another page is due keeps the original offset and invalidates the old card', async () => {
  const { page: p, client } = seed(false, []), tail = h.deferred(), offsets = [];
  const target = { ...work('gone'), CanDelete: true }, readPerson = client.detail;
  client.detail = id => id === person.Id ? readPerson(id) : Promise.resolve(target);
  client.removeItem = async () => {};
  client.items = async params => {
    const offset = params.find(x => x.key === 'StartIndex').value; offsets.push(offset);
    return offset === '0' ? { Items: [target], TotalRecordCount: 2 } : tail.promise;
  };
  const pending = p.refresh(); p.onPageShow(); await settle();
  try {
    await A.deleteMedia(target); assert.deepEqual(ack(), ['old']);
    tail.resolve({ Items: [work('tail')], TotalRecordCount: 2 }); await pending;
    assert.deepEqual(offsets, ['0', '1']); assert.deepEqual(Array.from(p.works, i => i.Id), ['tail']);
    assert.deepEqual(ack(), ['tail']);
    const router = h.platform.get('@ohos.router'), push = router.pushUrl, routes = [];
    router.pushUrl = async value => routes.push(value);
    try { await p.openWork(target); await p.openWork(p.works[0]); } finally { router.pushUrl = push; }
    assert.deepEqual(routes.map(r => r.params.item.Id), ['tail']);
  } finally { p.aboutToDisappear(); }
});
test('return while PIN locked waits for unlock and does not acknowledge stale credits', async () => {
  const { page: p, client } = seed(false, []);
  let reads = 0;
  client.items = async () => ({ Items: [work(++reads === 1 ? 'old' : 'fresh')], TotalRecordCount: 1 });
  await open(p);
  try {
    p.onPageHide(); p.locked = true; p.lockChanged(); p.onPageShow(); await settle();
    assert.equal(reads, 1); assert.deepEqual(ack(), ['old']);
    p.locked = false; p.lockChanged(); await settle();
    assert.equal(reads, 2); assert.deepEqual(ack(), ['fresh']);
  } finally { p.aboutToDisappear(); }
});
(async () => { for (const [name, run] of tests) { h.reset(); await run(); console.log('PASS ' + name); }
  console.log(`${tests.length} actor view acknowledgement regressions passed. Native UI and real-server acceptance are separate.`);
})().catch(error => { console.error(error); process.exitCode = 1; });
