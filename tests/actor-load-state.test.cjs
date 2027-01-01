// SDK-rendered Actor with the real client and account store. HTTP and the system UI are fixtures.
const f = require('./catalog-contract-fixture.cjs').make('actor-load-state');
const { assert, A, h, client, response, page } = f;
const { render, flat, button } = require('./brand-forms.test.cjs');
const { AppLock } = h.load('service/AppLock.ets');
const network = h.load('utils/NetworkOptions.ts');
const tests = [], test = (name, action) => tests.push({ name, action });
const person = { Id: 'artist', Name: 'Juniper' };
const work = { Id: 'film', Name: 'Echo', Type: 'Movie', People: [{ ...person, Type: 'Actor' }], UserData: { Played: true } };
const bio = url => url.pathname.endsWith('/Items/artist');
const profile = () => response({ ...person, Type: 'Person', Overview: 'Biography' });
const unavailable = () => response({}, 503);
function form(scale = 1, cached = false) {
  network.NetworkPolicy.publish(new network.NetworkOptions());
  client();
  A.snapshot = h.snapshot(cached ? [work] : []);
  return f.trace().call('ui-render', () => render('Actor', {
    appService: A, appLock: AppLock, networkOptionsModule: network, person: { ...person }, locked: false
  }, scale));
}
function draw(ui) {
  ui.roots.length = 0; ui.events.length = 0; ui.view.initialRender();
  const labels = flat(ui.roots).filter(n => n.type === 'Text').map(n => n.args[0]);
  return {
    follow: !!button(ui, 'follow'), filters: flat(ui.roots).some(n => n.type === 'Checkbox'),
    empty: labels.includes('app.string.no_items'), retry: button(ui, 'retry')?.attrs.enabled[0],
    cards: ui.events.filter(e => e[0] === 'card').map(e => e[1])
  };
}
const missing = retry => ({ follow: false, filters: false, empty: false, retry, cards: [] });
const partial = cards => ({ follow: true, filters: true, empty: false, retry: true, cards });
for (const first of ['biography', 'credits']) {
  test('an indexed actor is available before either response and survives two outages, first ' + first, async check => {
    const ui = form(first === 'biography' ? 1 : 2), p = ui.view;
    const { CatalogPersonState } = h.load('model/Models.ts');
    A.snapshot.personCache = Object.assign(new CatalogPersonState(), {
      people: [{ ...person, Type: 'Actor', Name: 'Indexed' }]
    });
    const early = h.deferred(), late = h.deferred();
    f.provider(url => bio(url) === (first === 'biography') ? early.promise : late.promise);
    const pending = p.refresh(); await f.settle();
    const loading = draw(ui), name = p.person.Name, roles = !!button(ui, 'actor_roles');
    const labels = flat(ui.roots).filter(n => n.type === 'Text').map(n => n.args[0]);
    early.resolve(unavailable()); await f.settle();
    const waiting = draw(ui); await p.retry();
    late.resolve(unavailable()); await pending;
    const failed = draw(ui), cached = !!button(ui, 'ok');
    f.provider(url => bio(url) ? profile() : response(page([work]))); await p.retry();
    const recovered = draw(ui);
    check(() => {
      assert.equal(name, 'Indexed'); assert.equal(roles, true);
      assert.ok(labels.includes('app.string.loading')); assert.ok(!labels.includes('app.string.biography_loading'));
      assert.deepEqual(loading, { ...partial([]), retry: undefined });
      assert.deepEqual(waiting, { ...partial([]), retry: false });
      assert.deepEqual(failed, partial([])); assert.equal(cached, true);
      assert.deepEqual(recovered.cards, ['film']); assert.equal(recovered.retry, undefined);
      assert.equal(p.overview, 'Biography'); assert.ok(!button(ui, 'ok'));
      assert.equal(f.requests().length, 4);
    });
  });
}
test('manual offline route without an account profile offers only retry until local credits appear', async check => {
  const ui = form(), p = ui.view;
  A.experience.update(s => { s.offline = true; });
  await p.refresh();
  const first = draw(ui);
  p.follow(); await p.retry();
  const repeated = draw(ui);
  A.snapshot = h.snapshot([work]); await p.retry();
  const recovered = draw(ui);
  check(() => {
    assert.deepEqual(first, missing(true)); assert.deepEqual(repeated, missing(true));
    assert.equal(A.experience.snapshot().follows.length, 0); assert.equal(f.requests().length, 0);
    assert.equal(recovered.follow, true); assert.deepEqual(recovered.cards, ['film']);
    assert.equal(recovered.retry, undefined); assert.ok(button(ui, 'ok'));
  });
});
for (const mode of ['manual', 'automatic', 'failure']) {
  test(mode + ' cache notice belongs to one read and dismissal preserves works and retry', async check => {
    const ui = form(2, true), p = ui.view;
    f.provider(() => profile()); await p.refresh(); draw(ui);
    const online = !!button(ui, 'ok');
    if (mode === 'manual') A.experience.update(s => { s.offline = true; });
    if (mode === 'automatic') network.NetworkPolicy.networkAvailable = () => false;
    f.provider(() => unavailable());
    try {
      await p.refresh(); draw(ui);
      const old = button(ui, 'ok')?.attrs.onClick[0];
      await p.refresh(); old?.();
      const before = draw(ui);
      const close = button(ui, 'ok')?.attrs.onClick[0];
      close?.();
      const after = draw(ui);
      check(() => {
        assert.equal(online, false); assert.ok(old); assert.ok(close); assert.equal(button(ui, 'ok'), undefined);
        assert.deepEqual(before.cards, ['film']); assert.equal(before.follow, true);
        assert.equal(before.retry, mode === 'failure' ? true : undefined);
        assert.deepEqual(after, before); assert.equal(f.requests().length, mode === 'failure' ? 3 : 1);
      });
    } finally { network.NetworkPolicy.networkAvailable = undefined; }
  });
}
for (const scale of [1, 2]) for (const first of ['biography', 'credits']) {
  test('no profile actions or follow writes before or after two failures, first ' + first + ' at ' + scale, async check => {
    const ui = form(scale), p = ui.view, early = h.deferred(), late = h.deferred();
    f.provider(url => bio(url) === (first === 'biography') ? early.promise : late.promise);
    const pending = p.refresh(); await f.settle();
    const start = draw(ui); p.follow();
    const before = A.experience.snapshot().follows.length;
    early.resolve(unavailable()); await f.settle();
    const waiting = draw(ui); await p.retry();
    late.resolve(unavailable()); await pending;
    p.onPageHide(); p.onPageShow();
    const done = draw(ui); p.follow();
    check(() => {
      assert.deepEqual(start, missing(undefined)); assert.equal(before, 0);
      assert.deepEqual(waiting, missing(false)); assert.deepEqual(done, missing(true));
      assert.ok(p.readReport); assert.equal(p.canAct(), false);
      assert.equal(A.experience.snapshot().follows.length, 0); assert.equal(f.requests().length, 2);
    });
  });
}
for (const result of ['empty', 'success', 'failure']) {
  test('empty credits wait for the person response ' + result, async check => {
    const ui = form(), late = h.deferred();
    f.provider(url => bio(url) ? late.promise : response(page([])));
    const pending = ui.view.refresh(); await f.settle();
    const waiting = draw(ui);
    late.resolve(result === 'failure' ? unavailable() : result === 'empty' ? response({ ...person, Type: 'Person' }) : profile());
    await pending;
    const done = draw(ui);
    check(() => {
      assert.deepEqual(waiting, missing(undefined));
      assert.deepEqual(done, result === 'failure' ? missing(true) :
        { follow: true, filters: true, empty: true, retry: undefined, cards: [] });
    });
  });
}
for (const source of ['biography', 'credits', 'cache']) {
  test('keeps the usable ' + source + ' without a spurious empty result', async check => {
    const ui = form(1, source === 'cache');
    f.provider(url => bio(url) ? (source === 'biography' ? profile() : unavailable()) :
      (source === 'credits' ? response(page([work])) : unavailable()));
    await ui.view.refresh();
    const done = draw(ui);
    check(() => {
      assert.deepEqual(done, partial(source === 'biography' ? [] : ['film']));
      assert.equal(ui.view.overview, source === 'biography' ? 'Biography' : '');
      assert.equal(f.requests().length, source === 'cache' ? 1 : 2);
    });
  });
}
for (const outcome of ['failure', 'empty', 'sparse', 'tagged']) {
  test('tag guidance waits for credits when the biography arrives first, ' + outcome, async check => {
    const ui = form(), late = h.deferred();
    const state = () => {
      draw(ui);
      const labels = flat(ui.roots).filter(n => n.type === 'Text').map(n => n.args[0]);
      return [labels.includes('app.string.actor_insufficient'), labels.includes('app.string.actor_tag_summary'),
        !!button(ui, 'all_tags'), !!button(ui, 'retry')];
    };
    f.provider(url => bio(url) ? profile() : late.promise);
    const pending = ui.view.refresh();
    await f.settle();
    const first = state(), name = ui.view.overview;
    const items = ['maple', 'pine', 'lime'].map(Id => ({ ...work, Id, Genres: ['Crime'] }));
    late.resolve(outcome === 'failure' ? unavailable() :
      response(page(outcome === 'empty' ? [] : outcome === 'sparse' ? items.slice(0, 2) : items)));
    await pending;
    const last = state();
    check(() => {
      assert.equal(name, 'Biography');
      assert.deepEqual(first, [false, false, false, false]);
      assert.deepEqual(last, [outcome === 'empty' || outcome === 'sparse', outcome === 'tagged', false, outcome === 'failure']);
    });
  });
}
for (const recovered of ['biography', 'credits']) {
  test('repeated retry accepts recovered ' + recovered + ' then full success, rejecting stale taps', async check => {
    const ui = form(2), p = ui.view;
    f.provider(unavailable); await p.refresh(); draw(ui);
    const stale = button(ui, 'retry').attrs.onClick[0];
    stale(); await f.settle(); const again = draw(ui);
    f.provider(url => bio(url) === (recovered === 'biography') ?
      (bio(url) ? profile() : response(page([work]))) : unavailable());
    stale(); await f.settle(); const afterStale = f.requests().length;
    button(ui, 'retry').attrs.onClick[0](); await f.settle();
    const some = draw(ui);
    f.provider(url => bio(url) ? profile() : response(page([work])));
    button(ui, 'retry').attrs.onClick[0](); await f.settle();
    const all = draw(ui);
    const unwatched = flat(ui.roots).find(node => node.type === 'Checkbox');
    unwatched.attrs.onChange[0](true);
    const filtered = draw(ui);
    button(ui, 'follow').attrs.onClick[0]();
    check(() => {
      assert.deepEqual(again, missing(true)); assert.equal(afterStale, 4);
      assert.deepEqual(some, partial(recovered === 'biography' ? [] : ['film']));
      assert.deepEqual(all, { follow: true, filters: true, empty: false, retry: undefined, cards: ['film'] });
      assert.equal(filtered.empty, true); assert.equal(p.readReport, undefined);
      assert.deepEqual(Array.from(A.experience.snapshot().follows[0].acknowledged), ['film']);
      assert.equal(f.requests().length, 8); assert.ok(f.requests().every(r => r.options.method === 'GET'));
    });
  });
}
test('a non-connection error supersedes an earlier outage and still requires both responses', async check => {
  const ui = form(), p = ui.view;
  f.provider(unavailable); await p.refresh();
  f.provider(url => bio(url) ? response({}, 404) : response(page([work]))); await p.retry();
  f.provider(url => bio(url) ? profile() : unavailable()); await p.retry();
  const blocked = draw(ui);
  f.provider(url => bio(url) ? profile() : response(page([work]))); await p.retry();
  const recovered = draw(ui);
  check(() => {
    assert.deepEqual(blocked, missing(true)); assert.deepEqual(recovered.cards, ['film']);
    assert.equal(recovered.retry, undefined); assert.equal(f.requests().length, 8);
  });
});
for (const first of ['neither', 'empty', 'credits error', 'biography error']) {
  test('return during a cold load restarts once, ignoring the old ' + first + ' result', async check => {
    const ui = form(), p = ui.view, prior = h.deferred(), current = h.deferred();
    f.provider(url => {
      if (!bio(url) && first === 'empty') return response(page([]));
      if (first === (bio(url) ? 'biography error' : 'credits error')) return unavailable();
      return prior.promise;
    });
    const original = p.refresh(); await f.settle();
    p.onPageHide();
    f.provider(url => current.promise.then(() => bio(url) ? profile() : response(page([work]))));
    p.onPageShow(); p.onPageShow(); await f.settle();
    const waiting = draw(ui); p.follow();
    current.resolve(); await f.settle();
    prior.resolve(response({}, 403)); await original;
    const done = draw(ui);
    const resumedCount = f.requests().length;
    p.onPageHide();
    f.provider(url => bio(url) ? profile() : response(page([{ ...work, Id: 'replacement' }])));
    p.onPageShow(); p.onPageShow(); await f.settle();
    const returned = draw(ui);
    check(() => {
      assert.deepEqual(waiting, missing(undefined));
      assert.equal(A.experience.snapshot().follows.length, 0);
      assert.deepEqual(done, { follow: true, filters: true, empty: false, retry: undefined, cards: ['film'] });
      assert.equal(p.overview, 'Biography'); assert.equal(p.message, '');
      assert.equal(resumedCount, 4); assert.equal(f.requests().length, 6);
      assert.deepEqual(returned.cards, ['replacement']);
    });
  });
}
const offsets = () => f.requests().filter(({ url }) => !bio(url)).map(({ url }) => url.searchParams.get('startIndex'));
for (const resume of [false, true]) {
  test('stop an unfinished credit list on ' + (resume ? 'immediate return' : 'exit'), async check => {
    const p = form().view, pending = h.deferred();
    const old = { ...work, Id: 'old' };
    f.provider(url => {
      if (bio(url)) return profile();
      const offset = url.searchParams.get('startIndex');
      if (resume && offset === '0') return response(page([old], 3));
      return offset === (resume ? '1' : '0') ? pending.promise : response(page([work], 3));
    });
    const original = p.refresh(); await f.settle();
    const started = offsets();
    p.onPageHide();
    if (resume) {
      f.provider(url => bio(url) ? profile() : response(page([work])));
      p.onPageShow(); await f.settle();
    }
    pending.resolve(response(page([{ ...work, Id: 'late' }], 3))); await original;
    check(() => {
      assert.deepEqual(started, resume ? ['0', '1'] : ['0']);
      assert.deepEqual(offsets(), resume ? ['0', '1', '0'] : ['0']);
      assert.deepEqual(Array.from(p.works, item => item.Id), resume ? ['film'] : []);
      assert.equal(p.message, ''); assert.equal(p.worksReady, resume);
    });
  });
}
for (const status of [403, 408, 503]) {
  test('biography HTTP ' + status + ' controls further credit requests', async check => {
    const p = form().view, pending = h.deferred();
    f.provider(url => {
      if (bio(url)) return response({}, status);
      return url.searchParams.get('startIndex') === '0' ? pending.promise : response(page([{ ...work, Id: 'last' }], 2));
    });
    const original = p.refresh(); await f.settle();
    const started = offsets();
    pending.resolve(response(page([work], 2))); await original;
    const beforeRetry = { offsets: offsets(), ids: Array.from(p.works, item => item.Id), denied: p.authorizationFailed,
      failed: p.readFailed, message: p.message };
    f.provider(url => bio(url) ? profile() : response(page([work])));
    await p.retry();
    check(() => {
      assert.deepEqual(started, ['0']);
      assert.deepEqual(beforeRetry.offsets, status === 503 ? ['0', '1'] : ['0']);
      assert.deepEqual(beforeRetry.ids, status === 503 ? ['film', 'last'] : []);
      assert.equal(beforeRetry.denied, status === 403);
      assert.equal(beforeRetry.failed, status === 408);
      assert.ok(beforeRetry.message);
      assert.deepEqual(offsets(), [...beforeRetry.offsets, '0']);
      assert.equal(p.message, ''); assert.equal(p.overview, 'Biography');
      assert.deepEqual(Array.from(p.works, item => item.Id), ['film']);
    });
  });
}
for (const change of ['PIN', 'account', 'denied', 'offline']) {
  test('interrupted request respects ' + change + ' on return', async check => {
    const ui = form(), p = ui.view, prior = h.deferred();
    f.provider(url => change === 'denied' && bio(url) ? response({}, 404) : prior.promise);
    const original = p.refresh(); await f.settle(); p.onPageHide();
    if (change === 'PIN') { p.locked = true; p.lockChanged(); }
    if (change === 'account') h.activate('other');
    if (change === 'offline') {
      A.snapshot = h.snapshot([work]);
      A.experience.update(s => { s.offline = true; });
    }
    f.provider(url => bio(url) ? profile() : response(page([work])));
    p.onPageShow(); await f.settle();
    const beforeUnlock = f.requests().length;
    prior.resolve(response({}, 403)); await original;
    if (change === 'PIN') { p.locked = false; p.lockChanged(); await f.settle(); }
    check(() => {
      assert.equal(beforeUnlock, 2); assert.equal(f.requests().length, change === 'PIN' ? 4 : 2);
      assert.equal(p.overview, change === 'PIN' ? 'Biography' : '');
      assert.equal(p.works.length, change === 'PIN' || change === 'offline' ? 1 : 0);
      if (change === 'denied') assert.deepEqual(draw(ui), missing(true));
      if (change === 'account') assert.equal(p.canAct(), false);
    });
  });
}
if (require.main === module) f.run(tests).catch(error => { console.error(error); process.exitCode = 1; });
module.exports = tests;
