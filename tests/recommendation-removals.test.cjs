// Real Index lifecycle, account events and local catalog. Only the HTTP replies are controlled.
const assert = require('node:assert/strict');
const h = require('./feature-regression.test.cjs');
const { render } = require('./brand-forms.test.cjs');
const { AppService: A } = h.load('service/AppService.ets');
const { AppLock } = h.load('service/AppLock.ets');
const first = '1a0759abbc3d4aa88113ceee812b5571';
const alias = '1A0759AB-BC3D-4AA8-8113-CEEE812B5571';
const second = 'a71bbceb693f40c4959e6ab160e79e4c';
const movie = (id, played = false) => ({ ...h.film(id), CommunityRating: 8.7, UserData: { Played: played } });
const ids = items => Array.from(items, item => item.Id);
const tick = () => new Promise(setImmediate);
const tests = [], test = (name, run) => tests.push([name, run]);

function setup(discover) {
  h.reset();
  const client = h.activate('owner');
  A.snapshot = h.snapshot([movie(first, !discover), movie(second, !discover)]);
  A.local.saveSnapshot(A.snapshot);
  const { view, events } = render('Index', { appService: A, appLock: AppLock, ready: true,
    signedIn: true, discoveryVisible: true, tab: 0, mode: '', discover, locked: false });
  view.sessionClient = client;
  const target = { ...movie(first), CanDelete: true };
  const sending = h.deferred(), reply = h.deferred();
  const calls = [];
  client.detail = async () => target;
  client.removeItem = async (id, check) => {
    check(); assert.equal(id, first); calls.push('delete'); await sending.promise;
  };
  client.recommend = async () => { calls.push('rewatch'); return reply.promise; };
  client.discoveryCandidates = async () => { calls.push('discover'); return reply.promise; };
  return { view, events, target, client, calls, sending, reply };
}

function checkFeed(view, expected) {
  assert.deepEqual(ids(view.items).sort(), [...expected].sort());
  assert.equal(view.total, expected.length);
  assert.deepEqual(Array.from(view.discoveries, reason => reason.item.Id), view.discover ? ids(view.items) : []);
  assert.equal(view.busy, false);
}

for (const discover of [true, false]) {
  const mode = discover ? 'discover' : 'rewatch';
  for (const order of ['reply first', 'delete first', 'delete fails']) {
    test(mode + ' returning from detail, ' + order, async () => {
      const { view, events, target, calls, sending, reply } = setup(discover);
      view.onPageHide();
      const deletion = A.deleteMedia(target);
      await tick();
      assert.deepEqual(calls, ['delete']);
      view.onPageShow();
      assert.deepEqual(calls, ['delete', mode]);
      const stale = movie(alias);
      const publish = async () => {
        reply.resolve([stale, movie(second)]);
        await tick();
      };
      if (order === 'reply first') {
        await publish();
        checkFeed(view, [alias, second]);
      }
      const failed = order === 'delete fails';
      if (failed) {
        sending.reject(new Error('denied'));
        await assert.rejects(deletion, /denied/);
      } else {
        sending.resolve(); await deletion;
      }
      if (order !== 'reply first') await publish();
      checkFeed(view, failed ? [alias, second] : [second]);
      assert.deepEqual(ids(A.local.snapshot().items), failed ? [first, second] : [second]);
      assert.deepEqual(calls, ['delete', mode]);
      events.length = 0;
      const act = item => { view.openRecommendation(item); view.reason(item); };
      if (!failed) act(stale);
      const current = view.items[0];
      view.locked = true; act(current); view.locked = false;
      assert.equal(events.length, 0);
      act(current);
      assert.deepEqual(events.map(event => event[0]), ['route', 'dialog']);
      assert.equal(events[0][2].item.Id, current.Id);
      view.onPageHide();
      act(current);
      assert.equal(events.length, 2);
    });
  }

  test(mode + ' hides stale cache aliases only for the affected load', async () => {
    const { view, client, target, sending, reply } = setup(discover);
    view.onPageShow();
    sending.resolve();
    await A.deleteMedia(target);
    reply.resolve([]);
    await tick();
    A.snapshot = h.snapshot([movie(alias, !discover), movie(second, !discover)]);
    view.useCache();
    checkFeed(view, [second]);
    client.discoveryCandidates = client.recommend = async () => [movie(alias), movie(second)];
    await view.load();
    checkFeed(view, [alias, second]);
    view.onPageHide();
  });

  test(mode + ' late response after leaving cannot block the next request', async () => {
    const { view, calls, reply, client } = setup(discover);
    view.onPageShow(); view.onPageHide();
    assert.equal(view.busy, false);
    client.discoveryCandidates = client.recommend = async () => { calls.push('fresh'); return [movie(second)]; };
    view.onPageShow();
    await tick();
    reply.resolve([movie(first)]);
    await tick();
    assert.deepEqual(calls, [mode, 'fresh']);
    checkFeed(view, [second]);
    view.onPageHide();
  });
}

test('switching from discovery clears explanations even if rewatch fails', async () => {
  const { view, reply, client } = setup(true);
  reply.resolve([movie(first)]);
  await view.load();
  checkFeed(view, [first]);
  const pending = h.deferred();
  client.recommend = () => pending.promise;
  view.discover = false;
  const loading = view.load();
  assert.equal(view.discoveries.length, 0);
  pending.reject(new Error('denied'));
  await loading;
  checkFeed(view, []);
  view.onPageHide();
});

(async () => {
  for (const [name, run] of tests) { await run(); console.log('PASS ' + name); }
  console.log(tests.length + ' recommendation removal tests passed. SDK host and temporary catalog only.');
})().catch(error => { console.error(error); process.exitCode = 1; });
