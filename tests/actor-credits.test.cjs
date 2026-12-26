// Real actor page and ownership checks, with synthetic catalog changes and host SDK controls.
const f = require('./catalog-contract-fixture.cjs').make('actor-credits');
const { assert, A, h, client, response, page } = f;
const { Actor } = h.load('pages/Actor.ets');
const { actorProfiles } = h.load('utils/Experience.ts');
const network = h.load('utils/NetworkOptions.ts');
const tests = [], test = (name, action) => tests.push({ name, action });
const person = { Id: 'person', Type: 'Actor', Name: 'Artist' };
const key = 'genre:crime';
const ids = works => Array.from(works, w => w.Id);
function work(id, type, played = false, ticks = 0, tagged = false) {
  return { Id: id, Name: 'Work ' + id, Type: type, People: [person], Genres: tagged ? ['Crime'] : [],
    UserData: { Played: played, PlaybackPositionTicks: ticks } };
}
function credits(tagged = true) {
  return [work('z', 'Movie', false, 8, tagged), work('v', 'Series', false, 1, tagged),
    work('a', 'Movie', false, 8, tagged), work('b', 'Series', false, 1, tagged),
    work('c', 'Movie', true, 70), work('d', 'Series', true, 90),
    work('e', 'Movie', false, 19), work('f', 'Series', false, 3)];
}
function setup(items, offline = true) {
  network.NetworkPolicy.publish(new network.NetworkOptions());
  const c = client();
  A.snapshot = h.snapshot(items);
  A.experience.update(s => { s.offline = offline; });
  return Object.assign(new Actor(), { person: { ...person }, visible: true, locked: false, client: c });
}
function replace(p, items) {
  p.onPageHide(); A.snapshot = h.snapshot(items); p.onPageShow();
}
test('actor library and cached works use the same pending flags and live seek', async check => {
  const item = work('film', 'Movie', false, 40000000), p = setup([item]);
  A.experience.update(s => {
    s.pending = ['favorite', 'played'].map((field, i) => ({ id: item.Id, item, field, value: true, revision: i + 1 }));
    s.positions = [{ id: item.Id, item, ticks: 700000000, revision: 3 }];
    s.onlineProgress = [{ id: item.Id, ticks: 230000000, revision: 4 }];
  });
  const before = JSON.stringify(A.snapshot);
  await p.refresh();
  const ui = f.trace().call('ui-render', () => require('./brand-forms.test.cjs').render('Index', {
    appService: A, networkOptionsModule: network, ready: true, signedIn: true, locked: false, discoveryVisible: true, tab: 3
  }));
  ui.view.refreshActors(); p.unwatched = true;
  check(() => {
    assert.equal(p.works[0].UserData.PlaybackPositionTicks, 230000000);
    for (const profile of [p.profile, ui.view.profiles[0]]) {
      assert.equal(profile.watched, 1); assert.equal(profile.favorite, 1); assert.equal(profile.unplayed, 0);
      assert.equal(profile.works[0].UserData.PlaybackPositionTicks, 230000000);
    }
    assert.deepEqual(ids(p.shown()), []); assert.equal(JSON.stringify(A.snapshot), before);
    assert.equal(A.experience.snapshot().pending.length, 2); assert.equal(f.requests().length, 0);
  });
});

test('late actor credits use the current account and preserve online metadata', async check => {
  const p = setup([], false), gate = h.deferred(), item = work('film', 'Movie', false, 40000000);
  f.provider(url => url.pathname.endsWith('/Items/person') ? response({...person, Type: 'Person'}) : gate.promise);
  const loading = p.refresh(); await f.settle();
  A.experience.update(s => {
    s.positions = [{ id: item.Id, item, ticks: 700000000, revision: 3 }];
    s.onlineProgress = [{ id: item.Id, ticks: 0, revision: 4 }];
  });
  gate.resolve(response(page([item]))); await loading;
  check(() => {
    assert.equal(p.usingCachedWorks, false); assert.equal(p.works[0].Name, item.Name);
    assert.equal(p.works[0].UserData.PlaybackPositionTicks, 0); assert.equal(p.profile.works[0].UserData.PlaybackPositionTicks, 0);
    assert.equal(f.requests().length, 2); assert.equal(item.UserData.PlaybackPositionTicks, 40000000);
  });
});

test('partial biography return reads account state and matches cached credits in a single pass', async check => {
  const p = setup([], false), compact = '0123456789abcdef0123456789abcdef', dashed = '01234567-89ab-cdef-0123-456789abcdef';
  const remote = Array.from({length: 60}, (_, i) => work('m' + (899 - i), 'Movie'));
  remote.push(work(compact, 'Series'), work('unrelated', 'Movie', true, 123));
  f.provider(url => url.pathname.endsWith('/Items/person') ? response({}, 503) : response(page(remote)));
  await p.refresh(); assert.ok(p.readReport); assert.equal(p.works.length, 62);
  p.onPageHide();
  let reads = 0, visits = 0;
  const catalog = Array.from({length: 900}, (_, i) => ({ ...work('m' + i, 'Movie', true),
    get Id() { visits++; return 'm' + i; } }));
  catalog.push(work(dashed, 'Series', false, 77), work(compact, 'Series', false, 99), work('unrelated', 'Series', false, 55));
  A.snapshot = h.snapshot(catalog);
  const store = A.experience, snapshot = store.snapshot;
  store.snapshot = function() { reads++; return snapshot.call(this); };
  try { p.onPageShow(); } finally { store.snapshot = snapshot; }
  check(() => {
    assert.equal(f.requests().length, 2); assert.ok(reads <= 3, 'account reads: ' + reads);
    assert.ok(visits <= 900, 'catalog ID reads: ' + visits);
    assert.deepEqual(ids(p.works), ids(remote)); assert.equal(p.profile.watched, 61);
    assert.equal(p.works[60].Name, 'Work ' + compact); assert.equal(p.works[60].UserData.PlaybackPositionTicks, 77);
    assert.equal(p.works[61].UserData.PlaybackPositionTicks, 123);
  });
});

for (const unwatched of [false, true]) for (const clear of [false, true]) {
  test('lost and restored evidence with unwatched=' + unwatched + ' and explicit clear=' + clear, async check => {
    const p = setup(credits());
    await p.refresh(); p.tag = key; p.unwatched = unwatched;
    const selected = ids(p.shown()); assert.equal(p.currentTagLabel(), 'Crime');
    replace(p, credits(false));
    const missing = ids(p.shown()), label = p.currentTagLabel(), saved = p.tag;
    if (clear) p.clearTag();
    replace(p, credits());
    check(() => {
      assert.deepEqual(selected, ['z', 'a', 'v', 'b']);
      assert.deepEqual(missing, unwatched ? ['e', 'z', 'a', 'f', 'v', 'b'] : ['e', 'z', 'a', 'f', 'v', 'b', 'd', 'c']);
      assert.equal(saved, key); assert.equal(label, f.strings.text('all_tags'));
      assert.equal(p.tag, clear ? '' : key); assert.equal(p.unwatched, unwatched);
      assert.deepEqual(ids(p.shown()), clear ? missing : selected); assert.equal(f.requests().length, 0);
    });
  });
}
for (const type of ['Movie', 'Series']) for (const played of [true, false]) {
  test(type + ' ties follow the incoming order for played=' + played, async check => {
    const input = ['z', 'a', 'k'].map(id => work(id, type, played, 8));
    const p = setup(input); await p.refresh();
    const original = ids(p.shown()); replace(p, [input[2], input[1], input[0]]);
    check(() => {
      assert.deepEqual(original, ['z', 'a', 'k']); assert.deepEqual(ids(p.shown()), ['k', 'a', 'z']);
      assert.deepEqual(ids(A.snapshot.items), ['k', 'a', 'z']);
    });
  });
}
test('remote pagination keeps first occurrence order across page boundaries', async check => {
  const p = setup([], false);
  const items = ['z', 'r', 'a', 'c'].map(id => work(id, 'Movie'));
  const starts = [];
  f.provider(url => {
    if (url.pathname.endsWith('/Items/person')) return response({ ...person, Type: 'Person' });
    assert.equal(url.searchParams.get('personIds'), person.Id);
    const start = Number(url.searchParams.get('startIndex')); starts.push(start);
    return response(page(items.slice(start, start + 2), 4));
  });
  await p.refresh();
  check(() => { assert.deepEqual(starts, [0, 2]); assert.deepEqual(ids(p.shown()), ['z', 'r', 'a', 'c']); });
});
test('missing profile does not mask the unwatched list', async check => {
  const p = setup([]); p.works = credits(); p.tag = key; p.unwatched = true;
  check(() => { assert.deepEqual(ids(p.shown()), ['e', 'z', 'a', 'f', 'v', 'b']); assert.equal(p.tag, key); });
});
test('an existing tag with no remaining evidence still filters every work', async check => {
  const p = setup(credits()); await p.refresh(); p.tag = key;
  p.profile.tags[0].works = [];
  check(() => { assert.deepEqual(ids(p.shown()), []); assert.equal(p.currentTagLabel(), 'Crime'); });
});
test('evidence compares UUID aliases and displays the first credit once', async check => {
  const p = setup([]), compact = '0123456789abcdef0123456789abcdef', dashed = '01234567-89ab-cdef-0123-456789abcdef';
  const film = work(compact, 'Movie'), alias = work(dashed, 'Movie', false, 900);
  p.works = [film, work('other', 'Movie'), alias, work('episode', 'Episode')];
  const all = ids(p.shown());
  p.tag = key; p.profile = { tags: [{ key, works: [alias] }] };
  check(() => { assert.deepEqual(all, [compact, 'other']); assert.deepEqual(ids(p.shown()), [compact]); });
});
function form(items, options, scale) {
  const { render } = require('./brand-forms.test.cjs');
  setup(items);
  return f.trace().call('ui-render', () => render('Actor', { appService: A, person, works: items,
    profile: actorProfiles(items)[0], networkOptionsModule: network, ...options }, scale));
}
const nodes = ui => require('./brand-forms.test.cjs').flat(ui.roots);
const labels = ui => nodes(ui).filter(n => n.type === 'Text').map(n => n.args[0]);
const cards = ui => ui.events.filter(e => e[0] === 'card').map(e => e[1]);
const groupTitles = ui => labels(ui).filter(s => ['app.string.media_movie', 'app.string.media_series'].includes(s));
function redraw(ui) {
  ui.roots.length = 0; ui.events.length = 0; ui.view.initialRender();
}
for (const scale of [1, 2]) {
  test('SDK displays movies then series with a single header per nonempty section at ' + scale + 'x', async check => {
    const ui = form(credits(), {}, scale);
    check(() => {
      assert.deepEqual(groupTitles(ui), ['app.string.media_movie', 'app.string.media_series']);
      assert.deepEqual(cards(ui), ['e', 'z', 'a', 'c', 'f', 'v', 'b', 'd']);
      assert.ok(!labels(ui).includes('app.string.no_items'));
    });
  });
  test('SDK missing tag has neither a false evidence count nor a false empty state at ' + scale + 'x', async check => {
    const ui = form(credits(false), { tag: key }, scale);
    const { button } = require('./brand-forms.test.cjs');
    const caption = labels(ui), shown = cards(ui);
    button(ui, 'all_tags').attrs.onClick[0]();
    check(() => {
      assert.ok(!caption.includes('app.string.tag_evidence')); assert.ok(!caption.includes('app.string.no_items'));
      assert.equal(ui.view.tag, ''); assert.equal(shown.length, 8);
    });
  });
  for (const type of ['Movie', 'Series']) test('SDK hides an exhausted ' + type + ' group at ' + scale + 'x', async check => {
    const ui = form([work('m', 'Movie', type === 'Movie'), work('s', 'Series', type === 'Series')], {}, scale);
    nodes(ui).find(n => n.type === 'Checkbox').attrs.onChange[0](true); redraw(ui);
    check(() => {
      assert.deepEqual(groupTitles(ui), [type === 'Movie' ? 'app.string.media_series' : 'app.string.media_movie']);
      assert.deepEqual(cards(ui), [type === 'Movie' ? 's' : 'm']);
    });
  });
}
test('SDK a valid tag with only watched credits shows the genuine empty state', async check => {
  const items = credits(); items.slice(0, 4).forEach(w => { w.UserData.Played = true; });
  const ui = form(items, { tag: key, unwatched: true }, 1);
  check(() => {
    assert.deepEqual(cards(ui), []); assert.deepEqual(groupTitles(ui), []);
    assert.ok(labels(ui).includes('app.string.no_items')); assert.ok(labels(ui).includes('app.string.tag_evidence'));
  });
});
if (require.main === module) f.run(tests).catch(error => { console.error(error); process.exitCode = 1; });
module.exports = tests;
