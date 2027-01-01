// Real Actor, account store and client. The HTTP adapter and SDK controls are host fixtures.
const f = require('./catalog-contract-fixture.cjs').make('actor-read-fallback');
const { assert, h, A, client, response, page } = f;
const { Actor } = h.load('pages/Actor.ets');
const { AppLock } = h.load('service/AppLock.ets');
const { AppFailure } = h.load('utils/Failures.ts');
const network = h.load('utils/NetworkOptions.ts');
const tests = [], test = (name, action) => tests.push({ name, action });
const person = { Id: 'person-1', Name: 'Artist' };
const work = { Id: 'movie-1', Name: 'Movie', Type: 'Movie', People: [{ ...person, Type: 'Actor' }] };
const biography = url => url.pathname.endsWith('/Items/person-1');
const ok = (url, label = 'New') => biography(url) ? response({ ...person, Type: 'Person', Overview: label }) : response(page([work]));
function setup(cached = false) {
  network.NetworkPolicy.publish(new network.NetworkOptions());
  const c = client();
  A.snapshot = h.snapshot(cached ? [work] : []);
  return Object.assign(new Actor(), { person: { ...person }, client: c, visible: true, locked: false });
}
function unavailable(p) {
  assert.ok(p.message);
  assert.equal(p.canAct(), false);
  assert.equal(p.overview, '');
  assert.equal(p.profile, undefined);
  assert.equal(p.works.length, 0);
  assert.equal(p.shown().length, 0);
}
function restored(p) {
  assert.equal(p.canAct(), true);
  assert.equal(p.authorizationFailed, false);
  assert.equal(p.message, '');
  assert.equal(p.overview, 'New');
  assert.deepEqual(Array.from(p.shown(), item => item.Id), [work.Id]);
}
function indexedPerson(complete = false) {
  const { CatalogPersonState } = h.load('model/Models.ts');
  return Object.assign(new CatalogPersonState(), {
    people: [{ ...person, Name: 'Local', Type: 'Actor' }], catalogComplete: complete
  });
}
for (const first of ['biography', 'credits']) {
  test('empty remote works keep scoped metadata when biography fails first or last: ' + first, async check => {
    const p = setup(), late = h.deferred();
    A.snapshot.personCache = indexedPerson();
    A.experience.update(s => { s.follows = [{ id: person.Id, acknowledged: ['previous'] }]; });
    const reply = isBio => isBio ? response({}, 503) : response(page([]));
    f.provider(url => biography(url) === (first === 'biography') ? reply(biography(url)) : late.promise);
    const pending = p.refresh(); await f.settle();
    const interim = [p.canAct(), p.profile?.person.Name];
    late.resolve(reply(first !== 'biography')); await pending;
    check(() => {
      assert.deepEqual(interim, [true, 'Local']);
      assert.equal(p.canAct(), true); assert.equal(p.profile?.person.Name, 'Local');
      assert.ok(p.readReport); assert.equal(p.worksReady, true); assert.equal(p.works.length, 0);
      assert.deepEqual(Array.from(A.experience.snapshot().follows[0].acknowledged), ['previous']);
      assert.equal(f.requests().length, 2);
    });
  });
}
test('empty credits use the current profile when a sync replaces the index during refresh', async check => {
  const p = setup(), late = h.deferred();
  A.snapshot.personCache = indexedPerson();
  f.provider(url => biography(url) ? response({}, 503) : late.promise);
  const pending = p.refresh(); await f.settle();
  const replacement = indexedPerson();
  replacement.people[0].Name = 'Updated';
  A.snapshot.personCache = replacement;
  late.resolve(response(page([]))); await pending;
  check(() => {
    assert.equal(p.canAct(), true); assert.equal(p.person.Name, 'Updated');
    assert.equal(p.profile.person.Name, 'Updated'); assert.equal(f.requests().length, 2);
  });
});
for (const mode of ['complete', 'disabled', 'removed', 'denied', 'invalid']) {
  test('zero-credit actor respects profile access after ' + mode, async check => {
    const p = setup(), late = h.deferred();
    A.snapshot.personCache = indexedPerson(mode === 'complete');
    if (mode === 'disabled') network.NetworkPolicy.publish({ ...new network.NetworkOptions(), autoCache: false });
    f.provider(() => late.promise);
    const pending = p.refresh(); await f.settle();
    const before = p.canAct(), action = p.ownedAction(() => p.follow());
    if (mode === 'removed') { A.snapshot.personCache = indexedPerson(true); action(); }
    late.resolve(response({}, mode === 'denied' ? 403 : mode === 'invalid' ? 404 : 503)); await pending;
    action();
    check(() => {
      assert.equal(before, !['complete', 'disabled'].includes(mode));
      unavailable(p); assert.equal(p.authorizationFailed, mode === 'denied');
      assert.equal(A.experience.snapshot().follows.length, 0); assert.equal(f.requests().length, 2);
    });
  });
}
test('following a preview acknowledges only the works actually received', async check => {
  const p = setup(), late = h.deferred();
  A.snapshot.personCache = indexedPerson();
  f.provider(url => biography(url) ? response({}, 503) : late.promise);
  const pending = p.refresh(); await f.settle(); p.follow();
  const before = A.experience.snapshot().follows[0];
  late.resolve(response(page([work]))); await pending;
  check(() => {
    assert.ok(before); assert.deepEqual(Array.from(before.acknowledged), []);
    assert.deepEqual(Array.from(A.experience.snapshot().follows[0].acknowledged), [work.Id]);
    assert.equal(p.profile.works.length, 1); assert.equal(p.shown()[0].Id, work.Id);
  });
});
test('withdrawn person cannot use an old cast row or biography as an offline identity', async check => {
  const { CatalogPeople } = h.load('utils/CatalogPeople.ts');
  const p = setup(true), people = new CatalogPeople();
  f.provider(url => ok(url, 'Prior')); await p.refresh();
  people.applyPage([{ item: work, signature: 'a'.repeat(64) }]); people.remove(person.Id);
  A.snapshot.personCache = people.snapshot([work.Id]);
  A.experience.update(s => { s.offline = true; }); await p.refresh();
  const blocked = [p.overview, p.detailLoaded, p.canAct(), p.worksReady, p.works.length, !!p.message, f.requests().length];
  A.experience.update(s => { s.offline = false; });
  f.provider(url => ok(url)); await p.retry();
  check(() => {
    assert.deepEqual(blocked, ['', false, false, false, 0, true, 1]);
    restored(p); assert.equal(f.requests().length, 3);
  });
});
for (const cached of [true, false]) {
  test('failed biography drops previous text and expanded state, cached ' + cached, async check => {
    const p = setup(cached);
    f.provider(url => ok(url, 'Prior')); await p.refresh(); p.overviewExpanded = true;
    f.provider(() => response({}, 503)); await p.refresh();
    const partial = [p.overview, p.detailLoaded, p.overviewExpanded, p.canAct(), p.works.length, !!p.readReport];
    f.provider(url => ok(url)); await p.retry();
    check(() => {
      assert.deepEqual(partial, ['', false, false, cached, cached ? 1 : 0, true]);
      restored(p);
    });
  });
}
test('a late failed biography cannot erase a newer successful read', async check => {
  const p = setup(true), late = h.deferred();
  f.provider(() => late.promise); const pending = p.refresh(); await f.settle();
  f.provider(url => ok(url)); await p.refresh(); p.overviewExpanded = true;
  late.resolve(response({}, 503)); await pending;
  check(() => { restored(p); assert.equal(p.overviewExpanded, true); assert.equal(p.readReport, undefined); });
});
for (const mode of ['automatic', 'manual']) {
  test(mode + ' offline actor keeps local works without stale biography or read error', async check => {
    const p = setup(true);
    f.provider(url => ok(url, 'Prior')); await p.refresh();
    p.overviewExpanded = true;
    if (mode === 'manual') A.experience.update(s => { s.offline = true; });
    network.NetworkPolicy.networkAvailable = () => false;
    try {
      await p.refresh();
      const local = [p.message, p.overview, p.overviewExpanded, p.detailLoaded, p.worksReady,
        p.canAct(), p.readReport, p.shown().length, f.requests().length];
      network.NetworkPolicy.networkAvailable = () => true;
      A.experience.update(s => { s.offline = false; });
      f.provider(url => ok(url)); p.onPageHide(); p.onPageShow(); await f.settle();
      check(() => {
        assert.deepEqual(local, ['', '', false, false, true, true, undefined, 1, 1]);
        restored(p); assert.equal(f.requests().length, 2);
      });
    } finally { network.NetworkPolicy.networkAvailable = undefined; }
  });
}
for (const prior of ['route only', 403, 408]) {
  test('disconnected actor cannot promote ' + prior + ' to an available profile', async check => {
    const p = setup(prior !== 'route only');
    if (prior !== 'route only') {
      f.provider(() => response({}, prior)); await p.refresh();
    }
    network.NetworkPolicy.networkAvailable = () => false;
    try {
      await p.refresh();
      check(() => {
        unavailable(p); assert.equal(f.requests().length, prior === 'route only' ? 0 : 1);
        assert.equal(p.authorizationFailed, prior === 403);
      });
    } finally { network.NetworkPolicy.networkAvailable = undefined; }
  });
}
for (const status of [404, 408, 429]) {
  test('cached works and prior biography withdrawn on ' + status + ' without erasing the snapshot', async check => {
    const p = setup(true), before = JSON.stringify(A.snapshot);
    f.provider(url => ok(url, 'Prior')); await p.refresh();
    assert.equal(p.overview, 'Prior'); assert.equal(p.works.length, 1);
    f.provider(() => response({}, status)); await p.refresh();
    p.onPageShow(); p.follow();
    unavailable(p); assert.equal(p.authorizationFailed, false);
    f.provider(url => ok(url)); await p.retry();
    check(() => {
      restored(p); assert.equal(JSON.stringify(A.snapshot), before); assert.equal(A.experience.snapshot().follows.length, 0);
      assert.equal(f.requests().length, 3); assert.ok(f.requests().every(r => biography(r.url)));
    });
  });
  for (const branch of ['biography', 'credits']) for (const first of ['success', 'failure']) {
    test(branch + ' ' + status + ' with ' + first + ' first rejects both branches until retry', async check => {
      const p = setup(), late = h.deferred(); let pending;
      f.provider(url => ok(url, 'Prior')); await p.refresh();
      assert.equal(p.overview, 'Prior'); assert.equal(p.works.length, 1);
      f.provider(url => {
        const fail = biography(url) === (branch === 'biography');
        const value = fail ? response({}, status) : ok(url, 'Partial');
        if (fail === (first === 'success')) { pending = value; return late.promise; }
        return value;
      });
      const load = p.refresh(); await f.settle(); assert.ok(pending);
      if (first === 'failure') {
        unavailable(p); assert.ok(p.busy || p.biographyLoading); await p.retry(); assert.equal(f.requests().length, 4);
      }
      late.resolve(pending); await load;
      unavailable(p); assert.equal(p.authorizationFailed, false); assert.equal(p.busy || p.biographyLoading, false);
      f.provider(url => ok(url)); await p.retry();
      check(() => {
        restored(p); assert.equal(f.requests().length, 6);
        assert.ok(f.requests().every(r => r.options.method === 'GET' && (biography(r.url) || r.url.searchParams.get('personIds') === person.Id)));
      });
    });
  }
}
for (const status of [401, 403, 503]) test('late HTTP ' + status + ' after 408 respects authorization priority', async check => {
  const p = setup(), late = h.deferred(), router = h.platform.get('@ohos.router'), push = router.pushUrl, routes = [];
  router.pushUrl = async route => { routes.push(route); };
  try {
    f.provider(url => biography(url) ? response({}, 408) : late.promise);
    const op = p.refresh(); await f.settle(); const first = p.message;
    late.resolve(response({}, status)); await op;
    check(() => {
      unavailable(p); assert.equal(p.authorizationFailed, status !== 503);
      assert.equal(routes.length, status === 401 ? 1 : 0);
      if (status === 503) assert.equal(p.message, first);
    });
  } finally { router.pushUrl = push; }
});
test('rejected biography prevents acknowledgement of late credits even after unlock and page show', async check => {
  const p = setup(), late = h.deferred();
  A.experience.update(s => { s.follows = [{ id: person.Id, acknowledged: [] }]; });
  f.provider(url => biography(url) ? response({}, 404) : late.promise);
  const op = p.refresh(); await f.settle();
  late.resolve(response(page([work]))); await op; p.lockChanged(); p.onPageShow();
  check(() => { unavailable(p); assert.equal(A.experience.snapshot().follows[0].acknowledged.length, 0); });
});
for (const kind of ['network', 'storage', 'response']) test(kind + ' failure with a timeout message uses its typed identity', async check => {
  const p = setup(true);
  p.client.detail = async () => { throw new AppFailure('network_timeout', kind); };
  await p.refresh();
  check(() => {
    assert.ok(p.message); assert.equal(p.authorizationFailed, false);
    if (kind === 'network') { assert.equal(p.canAct(), true); assert.equal(p.works.length, 1); }
    else unavailable(p);
  });
});
test('manual offline retry restores only local credits without a second request', async check => {
  const p = setup(true); p.overview = 'Prior';
  f.provider(() => response({}, 429)); await p.refresh();
  A.experience.update(s => { s.offline = true; }); await p.retry();
  check(() => {
    assert.equal(f.requests().length, 1); assert.equal(p.overview, ''); assert.equal(p.message, '');
    assert.equal(p.canAct(), true); assert.equal(p.works.length, 1);
  });
});
test('partial retry with 503 keeps content hidden until both requests recover', async check => {
  const p = setup();
  f.provider(() => response({}, 404)); await p.refresh();
  f.provider(url => biography(url) ? ok(url) : response({}, 503)); await p.retry();
  unavailable(p); f.provider(url => ok(url)); await p.retry();
  check(() => { restored(p); assert.equal(f.requests().length, 6); });
});
for (const change of ['hide', 'account', 'newer load']) test('late 408 cannot withdraw a newer view after ' + change, async check => {
  const p = setup(true), late = h.deferred();
  f.provider(() => late.promise); const op = p.refresh(); await f.settle();
  if (change === 'hide') p.onPageHide();
  if (change === 'account') h.activate('b');
  if (change === 'newer load') { f.provider(url => ok(url)); await p.refresh(); }
  p.overview = 'Current';
  late.resolve(response({}, 408)); await op;
  check(() => { assert.equal(p.message, ''); assert.equal(p.overview, 'Current'); assert.equal(p.works.length, 1); });
});
for (const change of ['retry', 'PIN', 'account', 'person', 'hide', 'revision']) {
  test('SDK error hides credits, empty hint and actions and owns retry across ' + change, async check => {
    setup();
    const { render, flat, button } = require('./brand-forms.test.cjs');
    const ui = f.trace().call('ui-render', () => render('Actor', {
      person: { ...person }, appService: A, appLock: AppLock, networkOptionsModule: network
    }, 2));
    const p = ui.view, late = h.deferred();
    const draw = () => { ui.roots.length = 0; ui.events.length = 0; p.initialRender(); };
    f.provider(url => biography(url) ? response({}, 408) : late.promise);
    const op = p.refresh(); await f.settle(); draw();
    const blocked = button(ui, 'retry').attrs.enabled[0];
    late.resolve(response(page([work]))); await op; draw();
    const retry = button(ui, 'retry'), click = retry.attrs.onClick[0];
    assert.equal(retry.attrs.enabled[0], true); assert.equal(button(ui, 'follow'), undefined);
    assert.equal(button(ui, 'all_tags'), undefined);
    assert.ok(!flat(ui.roots).some(n => n.type === 'Text' && n.args[0] === 'app.string.no_items'));
    assert.ok(!ui.events.some(e => e[0] === 'card'));
    if (change === 'PIN') p.locked = true;
    if (change === 'account') h.activate('b');
    if (change === 'person') p.person = { Id: 'other', Name: 'Other' };
    if (change === 'hide') p.onPageHide();
    if (change === 'revision') ++p.revision;
    f.provider(url => ok(url)); click(); click(); await f.settle();
    check(() => {
      assert.equal(blocked, false); assert.equal(f.requests().length, change === 'retry' ? 4 : 2);
      if (change === 'retry') restored(p);
    });
  });
}
if (require.main === module) f.run(tests).catch(error => { console.error(error); process.exitCode = 1; });
module.exports = tests;
