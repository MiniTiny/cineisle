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
test('cached actor detail reuses the same index without enumerating unrelated people', async check => {
  const { CatalogPeople } = h.load('utils/CatalogPeople.ts');
  const { CatalogPersonState } = h.load('model/Models.ts');
  const items = credits(), p = setup(items), state = new CatalogPersonState();
  const other = Array.from({length: 240}, (_, i) => ({...person, Id: 'other' + i}));
  state.people = [...other, { ...person, Name: 'Canonical' }];
  state.credits = items.map(item => ({itemId: item.Id, itemType: item.Type, personId: person.Id}));
  state.credits.push(...other.map(a => ({itemId: items[0].Id, itemType: 'Movie', personId: a.Id})));
  A.snapshot.personCache = state;
  const before = JSON.stringify(state), expected = actorProfiles(items, [], state).find(a => a.person.Id === person.Id);
  let copies = 0, scans = 0;
  const copy = CatalogPeople.copyPerson, all = CatalogPeople.prototype.persons;
  CatalogPeople.copyPerson = function(value) { ++copies; return copy.call(this, value); };
  CatalogPeople.prototype.persons = function() { ++scans; return all.call(this); };
  try {
    await p.refresh(); const cold = copies; copies = 0;
    p.describe();
    check(() => {
      assert.equal(scans, 0); assert.ok(cold <= state.people.length + 2); assert.ok(copies <= 2);
      assert.equal(p.person.Name, 'Canonical'); assert.equal(JSON.stringify(p.profile), JSON.stringify(expected));
      assert.equal(JSON.stringify(state), before); assert.equal(f.requests().length, 0);
    });
  } finally { CatalogPeople.copyPerson = copy; CatalogPeople.prototype.persons = all; }
});

test('replacing the credit index preserves zero-work people and never revives a removed actor', async check => {
  const { CatalogPersonState } = h.load('model/Models.ts');
  const p = setup(credits()), state = new CatalogPersonState();
  state.people = [{...person, Name: 'Authoritative'}];
  A.snapshot.personCache = state; await p.refresh(); const empty = p.profile;
  A.snapshot.personCache = new CatalogPersonState(); p.describe();
  check(() => {
    assert.equal(empty.person.Name, 'Authoritative'); assert.equal(empty.works.length, 0);
    assert.equal(p.profile, undefined); assert.deepEqual(ids(p.works), []); assert.equal(f.requests().length, 0);
  });
});

test('a complete catalog withdraws the last cached credit without reviving an uncredited profile', async check => {
  const { CatalogPeople } = h.load('utils/CatalogPeople.ts');
  const film = work('one', 'Movie'), index = new CatalogPeople();
  const ui = form([film], { visible: true, locked: false }, 1);
  const p = ui.view;
  p.client = A.client;
  index.applyPage([{ item: film, signature: '1'.repeat(64) }]);
  A.snapshot.personCache = index.snapshot(['one']);
  A.experience.update(s => { s.follows = [{ id: person.Id, acknowledged: ['one'] }]; });
  await p.refresh();
  const loaded = p.profile, wasVisible = p.hasPortrait();
  index.applyPage([{ item: { ...film, People: [] }, signature: '2'.repeat(64) }]);
  A.snapshot.personCache = index.snapshot(['one']);
  p.describe();
  const hidden = p.profile, portrait = p.hasPortrait(), empty = p.works;
  p.acknowledgeWorks();
  index.applyPage([{ item: film, signature: '3'.repeat(64) }]);
  A.snapshot.personCache = index.snapshot(['one']);
  p.describe();
  check(() => {
    assert.equal(loaded.works.length, 1); assert.equal(wasVisible, true);
    assert.equal(hidden, undefined); assert.equal(portrait, false); assert.deepEqual(ids(empty), []);
    assert.equal(p.profile.followed, true); assert.equal(p.profile.newCount, 0);
    assert.deepEqual(ids(p.profile.works), ['one']);
    assert.deepEqual(Array.from(A.experience.snapshot().follows[0].acknowledged), ['one']);
    assert.equal(f.requests().length, 0);
  });
});

test('detail matches the actor list for aliases, same names, duplicate credits and follows', async check => {
  const compact = '0123456789abcdef0123456789abcdef', dashed = '01234567-89ab-cdef-0123-456789abcdef';
  const items = credits(), p = setup([], false), lead = {...person, Id: dashed.toUpperCase(), Role: 'Lead'};
  for (const item of items) item.People = [person, {...lead, Type: 'Director'}, lead, {...lead, Id: compact}];
  items.push({...items[0], UserData: {Played: true}}, {...items[1], Id: 'episode', Type: 'Episode'});
  const follows = [{id: compact, acknowledged: ['z']}, {id: dashed, acknowledged: ['a']}];
  p.person = {...lead, Id: compact}; p.works = items; p.usingCachedWorks = false;
  p.describe({...A.experience.snapshot(), follows});
  const expected = actorProfiles(items, follows).find(a => a.person.Id === lead.Id);
  check(() => {
    assert.equal(p.profile.person.Role, 'Lead'); assert.equal(p.profile.newCount, 6);
    assert.deepEqual(ids(p.profile.works), ids(credits())); assert.equal(p.profile.watched, 2);
    assert.equal(JSON.stringify(p.profile), JSON.stringify(expected)); assert.equal(f.requests().length, 0);
  });
});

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
    const selected = ids(p.shown()); assert.equal(p.currentTagLabel(), f.strings.text('actor_tag_crime'));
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
  check(() => { assert.deepEqual(ids(p.shown()), []); assert.equal(p.currentTagLabel(), f.strings.text('actor_tag_crime')); });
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
    profile: actorProfiles(items)[0], networkOptionsModule: network,
    strings: { text: (key, ...counts) => [key, ...counts].join(':') }, ...options }, scale));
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
      assert.ok(!caption.some(s => String(s).startsWith('tag_evidence:'))); assert.ok(!caption.includes('app.string.no_items'));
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
    assert.ok(labels(ui).includes('app.string.no_items')); assert.ok(labels(ui).includes('tag_evidence:4:0'));
  });
});
if (require.main === module) f.run(tests).catch(error => { console.error(error); process.exitCode = 1; });
module.exports = tests;
