// SDK-transformed Index, real store and queue. HTTP, scheduler and lifecycle use fixtures.
const assert = require('node:assert/strict');
global.AppStorage ||= {setOrCreate() {}};
const {setup, h, A} = require('./catalog-resume-fixture.cjs');
const forms = require('./brand-forms.test.cjs');
const {AppLock} = h.load('service/AppLock.ets');
const {PendingSync} = h.load('service/PendingSync.ets');
const {CatalogWork} = h.load('service/CatalogWork.ets');
const {MainTab} = h.load('utils/Navigation.ts');
const {SessionStore} = h.load('service/SessionStore.ets');
const {JellyfinClient} = h.load('service/JellyfinClient.ets');
async function screen() {
  const {client, local, movie} = setup();
  await SessionStore.save(client.session); CatalogWork.configure(h.context);
  const store = A.experience, sent = [];
  client.validateAccount = async () => {};
  client.favorite = async id => { sent.push(['favorite', id]); };
  client.played = async id => { sent.push(['played', id]); };
  client.offlinePosition = async id => { sent.push(['position', id]); };
  const {view, roots} = forms.render('Index', {appService: A, appLock: AppLock, catalogWork: CatalogWork, ready: false,
    signedIn: true, locked: false, tab: MainTab.More, sessionClient: client, syncIssue: '',
    strings: {text: (key, ...args) => [key, ...args].join('|'), errorText: e => e.message}});
  view.onPageShow(); view.ready = true; await view.load();
  const flush = () => local.transfer(() => PendingSync.flush(client, store, async () => true));
  const labels = () => {
    roots.length = 0; view.morePanel();
    const data = forms.flat(roots).findLast(n => n.type === 'Column' &&
      forms.flat(n.children).some(c => c.type === 'Text' && c.args[0] === 'app.string.menu_data'));
    assert.ok(data, 'More must display the data section');
    return forms.flat(data.children).filter(n => n.type === 'Text').map(n => n.args[0])
      .filter(x => ['app.string.pending_changes', 'app.string.sync_changes_active', 'app.string.sync_changes_done'].includes(x))
      .map(x => x.slice(11));
  };
  return {client, local, movie, view, store, sent, flush, labels};
}

const {PendingWork} = h.load('utils/Experience.ts');
const tests = [], test = (name, run) => tests.push({name, run});
const compact = 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa', dashed = 'AAAAAAAA-AAAA-AAAA-AAAA-AAAAAAAAAAAA';
function edit(id, revision, field = 'favorite') {
  return {id, field, value: true, revision, item: h.film(id)};
}
function position(id, revision) {
  return {id, revision, ticks: 123000000, item: h.film(id)};
}
test('settings count follows distinct media, including legacy UUIDs, without changing the outbox', async f => {
  f.store.update(s => {
    s.pending = [edit(compact, 1), edit(dashed, 2, 'played'), edit('film', 3), {...edit('local', 4), localOnly: true}];
    s.positions = [position(compact.toUpperCase(), 5), position(dashed, 6), position('Film', 7)];
  });
  const state = f.store.snapshot();
  assert.equal(f.view.pendingCount, 3);
  await f.view.load(); assert.equal(f.view.pendingCount, 3);
  assert.deepEqual(f.store.snapshot(), state);
  assert.equal(state.pending.length, 4); assert.equal(state.positions.length, 3);
});
test('one film with three changes counts once and still replays in order', async f => {
  await A.edit(f.movie, true, true, true);
  A.recordOfflineStop(f.movie, 33000, 120000);
  assert.equal(f.view.pendingCount, 1);
  assert.equal(f.store.snapshot().pending.length, 2);
  const load = f.view.load;
  f.view.load = () => { throw Error('unexpected menu refresh'); };
  await f.flush(); assert.equal(f.view.pendingCount, 0);
  assert.deepEqual(f.sent.map(c => c[0]), ['played', 'favorite', 'position']);
  f.view.load = load;
});
test('partial success leaves one work, retry drains it without another page load', async f => {
  f.store.update(s => { s.pending = [edit('first', 1), edit('last', 2, 'played'), edit('last', 3)]; });
  assert.equal(f.view.pendingCount, 2);
  const favorite = f.client.favorite;
  f.client.favorite = async id => { if (id === 'last') throw Error('refused'); await favorite(id); };
  await f.view.manualSyncAction()();
  assert.equal(f.view.pendingCount, 1); assert.equal(f.view.manualSyncError, 'refused');
  assert.equal(f.store.snapshot().pending.length, 2);
  f.client.favorite = favorite;
  await f.flush();
  assert.equal(f.view.pendingCount, 0); assert.equal(f.view.manualSyncError, '');
});
test('the scheduled worker updates the visible account on success', async f => {
  h.context.applicationInfo = {name: 'com.cineisle.fixture'};
  h.capabilities.add('SystemCapability.ResourceSchedule.WorkScheduler');
  PendingSync.configure(h.context, () => ({client: f.client, local: f.local, store: f.store}));
  PendingSync.interactive = false;
  try {
    await A.edit(f.movie, true, true, true);
    assert.equal(f.view.pendingCount, 1);
    await PendingSync.run();
    assert.deepEqual(f.sent, [['favorite', f.movie.Id]]);
    assert.equal(f.view.pendingCount, 0);
  } finally {
    await PendingSync.jobs; PendingSync.stop(); PendingSync.context = undefined; PendingSync.owner = undefined;
  }
});
test('old account and captured store notifications cannot overwrite the next owner', async f => {
  const old = f.store.changed;
  await A.edit(f.movie, true, true, true); const previous = f.store.snapshot();
  const next = new JellyfinClient({...f.client.session, userId: 'next-owner'}, '10.10.0');
  A.useClient(next);
  assert.equal(f.view.pendingCount, 0);
  old(previous); assert.equal(f.view.pendingCount, 0);
  f.view.tab = MainTab.More;
  A.experience.update(s => { s.pending = [edit('one', 1), edit('two', 2)]; });
  old(previous); assert.equal(f.view.pendingCount, 2);
});
test('hiding and showing again renews the subscription without retaining old responses', async f => {
  await A.edit(f.movie, true, true, true);
  f.view.onPageHide(); await f.flush(); assert.equal(f.view.pendingCount, 1);
  f.view.onPageShow(); await Promise.resolve();
  assert.equal(f.view.pendingCount, 0);
  f.store.update(s => { s.positions = [position('one', 7)]; });
  assert.equal(f.view.pendingCount, 1);
});
for (const reason of ['lock', 'PIN', 'tab', 'search', 'client']) test('no page mutation after ' + reason, async f => {
  if (reason === 'lock') f.view.locked = true;
  if (reason === 'PIN') AppLock.locked = true;
  if (reason === 'tab') f.view.tab = MainTab.Home;
  if (reason === 'search') f.view.searchExpanded = true;
  if (reason === 'client') f.view.sessionClient = undefined;
  f.store.update(s => { s.positions = [position('one', 7)]; });
  assert.equal(f.view.pendingCount, 0);
  assert.equal(PendingWork.countItems(f.store.snapshot()), 1);
});
test('failed atomic storage does not publish a speculative count', async f => {
  const save = f.local.saveExperience;
  f.local.saveExperience = () => { throw Error('write failed'); };
  try {
    assert.throws(() => f.store.update(s => { s.pending = [edit('one', 1)]; }), /write failed/);
    assert.equal(f.view.pendingCount, 0); assert.equal(f.store.snapshot().pending.length, 0);
  } finally { f.local.saveExperience = save; }
});
function hold() {
  let open;
  const wait = new Promise(resolve => { open = resolve; });
  return {open, wait};
}
const done = ['sync_changes_done'], pending = ['pending_changes'], active = ['sync_changes_active', ...pending];
test('manual upload shows the remaining count while active and completion after the server reply', async f => {
  assert.deepEqual(f.labels(), done);
  await A.edit(f.movie, true, true, true);
  assert.deepEqual(f.labels(), pending);
  const started = hold(), reply = hold();
  f.client.favorite = async () => { started.open(); await reply.wait; };
  const run = f.view.manualSyncAction()();
  await started.wait;
  try { assert.deepEqual(f.labels(), active); }
  finally { reply.open(); await run; }
  assert.equal(A.replaying, false);
  assert.deepEqual(f.labels(), done);
});
test('the background activity indicator survives a hide and return without another store write', async f => {
  h.context.applicationInfo = {name: 'com.cineisle.fixture'};
  h.capabilities.add('SystemCapability.ResourceSchedule.WorkScheduler');
  PendingSync.configure(h.context, () => ({client: f.client, local: f.local, store: f.store}));
  PendingSync.interactive = false;
  const started = hold(), reply = hold();
  try {
    await A.edit(f.movie, true, true, true);
    f.client.favorite = async () => { started.open(); await reply.wait; };
    const run = PendingSync.run();
    await started.wait;
    try {
      assert.deepEqual(f.labels(), active);
      f.view.onPageHide(); f.view.replaying = false;
      f.view.onPageShow(); await Promise.resolve();
      assert.deepEqual(f.labels(), active);
    } finally { reply.open(); await run; }
    assert.deepEqual(f.labels(), done);
  } finally {
    await PendingSync.jobs; PendingSync.stop(); PendingSync.context = undefined; PendingSync.owner = undefined;
  }
});
test('a rejected first attempt cannot clear a queued manual retry or replace its result', async f => {
  await A.edit(f.movie, true, true, true);
  const a = hold(), b = hold(), reject = hold(), complete = hold();
  let calls = 0;
  f.client.favorite = async () => {
    if (++calls === 1) { a.open(); await reject.wait; throw Error('first failed'); }
    b.open(); await complete.wait;
  };
  const click = f.view.manualSyncAction();
  const first = click(); await a.wait;
  const second = click(); reject.open();
  await first; await b.wait;
  try {
    assert.deepEqual(f.labels(), active);
    assert.equal(f.view.manualSyncError, '');
  } finally { complete.open(); await second; }
  assert.equal(calls, 2); assert.deepEqual(f.labels(), done);
});
test('after switching accounts, only the new owner can publish upload activity', async f => {
  await A.edit(f.movie, true, true, true);
  const started = hold(), reply = hold();
  f.client.favorite = async () => { started.open(); await reply.wait; };
  const run = f.view.manualSyncAction()();
  await started.wait;
  try {
    assert.deepEqual(f.labels(), active);
    A.useClient(new JellyfinClient({...f.client.session, userId: 'different-account'}, '10.10.0'));
    f.view.tab = MainTab.More;
    A.experience.update(s => { s.pending = [edit('other', 1)]; });
    assert.deepEqual(f.labels(), pending);
  } finally { reply.open(); await run; }
  assert.equal(PendingSync.replaying(f.store), false);
  assert.deepEqual(f.labels(), pending);
});
test('an error, unknown count or unfinished request never claims completion', async f => {
  f.view.manualSyncError = 'failed'; assert.deepEqual(f.labels(), []);
  f.view.manualSyncError = ''; f.view.syncIssue = 'sync_blocked'; assert.deepEqual(f.labels(), []);
  f.view.syncIssue = ''; f.view.pendingCount = f.view.pendingTotal(undefined);
  assert.deepEqual(f.labels(), []);
  f.view.pendingCount = 0;
  const release = PendingSync.beginReplay(f.store);
  try { assert.deepEqual(f.labels(), ['sync_changes_active']); }
  finally { release(); }
  assert.deepEqual(f.labels(), done);
});
let finished = 0;
process.on('beforeExit', () => { if (finished !== tests.length) process.exitCode = 1; });
(async () => {
  for (const {name, run} of tests) {
    const f = await screen();
    try { await run(f); finished++; console.log('PASS ' + name); }
    finally { AppLock.locked = false; f.view.onPageHide(); }
  }
  console.log(finished + ' pending item checks passed. File-backed account and SDK fixtures only.');
})().catch(e => { console.error(e); process.exitCode = 1; });
