// Real SDK controls and account store, with a counted local catalogue. No wall-clock thresholds.
const assert = require('node:assert/strict');
const h = require('./feature-regression.test.cjs');
const { render, flat, button } = require('./brand-forms.test.cjs');
const { AppService: service } = h.load('service/AppService.ets');
const { CatalogPersonState } = h.load('model/Models.ts');
const tests = [];
function test(name, run) { tests.push([name, run]); }
const person = (Id, Name) => ({ Id, Name, Type: 'Actor' });
const amber = person('a', 'Amber'), jade = person('j', 'Jade');
function setup() {
  h.reset();
  h.activate();
  const works = Array.from({ length: 4 }, (_, i) => ({
    ...h.film('movie' + i, i < 3 ? [amber] : [jade]), Genres: [i < 3 ? 'Crime' : 'Drama'],
    UserData: { PlayCount: i === 3 ? 3 : 0, Played: i === 3 }
  }));
  let visits = 0, reads = 0;
  service.snapshot = h.snapshot(new Proxy(works, {
    get(target, key) {
      if (typeof key === 'string' && /^[0-9]+$/.test(key)) ++visits;
      return Reflect.get(target, key);
    }
  }));
  service.experience.update(state => {
    state.offline = true;
    state.follows = [{ id: 'j', acknowledged: [] }];
  });
  const store = service.experience, snapshot = store.snapshot.bind(store);
  store.snapshot = () => { ++reads; return snapshot(); };
  const ui = render('Index', { appService: service, sessionClient: service.client, tab: 3, ready: true,
    signedIn: true, locked: false, discoveryVisible: true });
  const view = ui.view;
  view.onPageShow();
  assert.equal(view.message, '');
  assert.ok(visits >= works.length && reads > 0);
  const controls = type => flat(ui.roots).filter(n => n.type === type);
  const input = controls('TextInput');
  assert.equal(input.length, 1);
  const query = input[0].attrs.onChange[0];
  const ids = () => Array.from(view.profiles, p => p.person.Id);
  assert.deepEqual(ids(), ['j', 'a']);
  function redraw() {
    // The SDK harness does not schedule @Watch. Run the production listener before rebuilding the lazy list.
    view.actorProfilesChanged();
    ui.roots.length = 0;
    view.initialRender();
  }
  visits = reads = 0;
  return { view, ui, works, ids, query, controls, redraw, io: () => [visits, reads] };
}

test('search starts from the complete list on every edit, without rereading works or account state', f => {
  for (const [term, ids] of [[' Am ', ['a']], ['amB', ['a']], ['absent', []], ['J', ['j']], ['', ['j', 'a']]]) {
    f.query(term);
    assert.equal(f.view.actorQuery, term);
    assert.deepEqual(f.ids(), ids);
    assert.equal(f.view.hasActorProfiles, true);
  }
  assert.deepEqual(f.io(), [0, 0]);
});
test('all seven sorts and persistent filters reuse the list and preserve preference writes', f => {
  const select = f.controls('Select')[0].attrs.onSelect[0];
  for (const [i, order] of ['playCount', 'watched', 'unplayed', 'works', 'recent', 'name', 'recommended'].entries()) {
    select(i);
    assert.equal(service.experience.snapshot().actorOrder, order);
    if (order === 'name' || order === 'works') assert.deepEqual(f.ids(), ['a', 'j']);
    if (order === 'watched' || order === 'playCount') assert.deepEqual(f.ids(), ['j', 'a']);
  }
  const [follow, show] = f.controls('Checkbox').map(n => n.attrs.onChange[0]);
  follow(true); show(false);
  assert.deepEqual(f.ids(), ['j']);
  assert.equal(service.experience.snapshot().followedOnly, true);
  assert.equal(service.experience.snapshot().showTags, false);
  f.query('amber'); assert.deepEqual(f.ids(), []);
  f.redraw();
  button(f.ui, 'clear_filters').attrs.onClick[0]();
  assert.equal(f.ids().length, 2);
  assert.equal(service.experience.snapshot().followedOnly, false);
  assert.equal(f.io()[0], 0);
});
test('tag confirmation and clear use the same source, including when no names match', f => {
  f.redraw();
  const tag = f.controls('Button').find(n => n.attrs.accessibilityText?.[0] === 'actor_tag_crime');
  assert.ok(tag);
  tag.attrs.onClick[0]();
  f.ui.events.filter(e => e[0] === 'dialog').at(-1)[1].nativeOptions.buttons[1].action();
  assert.deepEqual(f.ids(), ['a']);
  f.query('Jade'); assert.deepEqual(f.ids(), []);
  f.redraw();
  button(f.ui, 'actor_clear_filter').attrs.onClick[0]();
  assert.deepEqual(f.ids(), ['j']);
  assert.deepEqual(f.io(), [0, 0]);
});
test('committed follow changes and acknowledgements invalidate even when pending count stays zero', f => {
  service.experience.update(s => { s.follows = [{ id: 'a', acknowledged: [] }]; });
  f.query('amber');
  assert.equal(f.view.profiles[0].followed, true);
  assert.equal(f.view.profiles[0].newCount, 3);
  service.experience.update(s => { s.follows[0].acknowledged = ['movie0', 'movie1']; });
  f.query('am');
  assert.equal(f.view.profiles[0].newCount, 1);
  service.experience.update(s => { s.follows = []; });
  f.query('a');
  assert.ok(f.view.profiles.every(p => !p.followed));
});
test('replacing an edit without changing journal size recomputes watched counts only once', f => {
  for (const played of [true, false]) {
    service.experience.update(s => {
      s.pending = [{ id: 'movie0', field: 'played', value: played, revision: played ? 1 : 2 }];
    });
    f.query('amber');
    assert.equal(f.view.profiles[0].watched, played ? 1 : 0);
    const afterEdit = f.io();
    f.query('am');
    assert.deepEqual(f.io(), afterEdit);
  }
});
test('pending positions and newer live checkpoints refresh projected works', f => {
  service.experience.update(s => {
    s.positions = [{ id: 'movie0', item: f.works[0], ticks: 500, revision: 1, viewedAt: 1737454000000 }];
  });
  f.query('amber');
  const ticks = () => f.view.profiles[0].works.find(work => work.Id === 'movie0').UserData.PlaybackPositionTicks;
  assert.equal(ticks(), 500);
  service.experience.update(s => { s.onlineProgress = [{ id: 'movie0', ticks: 620, revision: 2 }]; });
  f.query('am');
  assert.equal(ticks(), 620);
});
test('a real online progress save replaces a work inside the same catalog array', f => {
  const original = service.snapshot.items;
  service.recordOnlineProgress(service.client, original[0], 1234);
  assert.strictEqual(service.snapshot.items, original);
  f.query('amber');
  const work = f.view.profiles[0].works.find(w => w.Id === 'movie0');
  assert.equal(work.UserData.PlaybackPositionTicks, 12340000);
  const after = f.io();
  f.query('a');
  assert.deepEqual(f.io(), after);
});
test('a rejected preference save keeps the error and leaves the account and working list intact', f => {
  const revision = service.local.experienceRevision;
  const write = service.local.write;
  service.local.write = () => { throw new Error('cannot save'); };
  try { f.controls('Checkbox')[0].attrs.onChange[0](true); }
  finally { service.local.write = write; }
  assert.equal(service.local.experienceRevision, revision);
  assert.equal(f.view.message, 'cannot save');
  assert.deepEqual(f.ids(), ['j']);
  assert.equal(service.experience.snapshot().followedOnly, false);
});
for (const cause of ['snapshot', 'items', 'person index', 'sync', 'pull', 'return']) {
  test('list is fresh after ' + cause, async f => {
    const replacement = [h.film('new movie', [person('b', 'Bill')])];
    if (cause === 'snapshot') service.snapshot = h.snapshot(replacement);
    if (cause === 'items') service.snapshot.items = replacement;
    if (cause === 'person index') service.snapshot.personCache = new CatalogPersonState();
    if (['sync', 'pull', 'return'].includes(cause)) {
      if (cause === 'return') f.view.onPageHide();
      f.works.splice(0, f.works.length, ...replacement);
      if (cause === 'sync') ++service.snapshot.syncedAt;
      if (cause === 'pull') await f.view.load(false, true);
      if (cause === 'return') f.view.onPageShow();
    }
    f.query('');
    assert.deepEqual(f.ids(), cause === 'person index' ? [] : ['b']);
    if (cause === 'person index') assert.equal(f.view.actorIndexPresent, false);
  });
}
test('account change discards the previous unfiltered source even with the same catalog timestamp', f => {
  f.query('amber');
  f.view.onPageHide();
  h.activate('second');
  service.experience.update(s => { s.tab = 3; s.offline = true; });
  service.snapshot = h.snapshot([h.film('other', [person('s', 'Second')])]);
  f.view.onPageShow();
  assert.deepEqual(f.ids(), ['s']);
  f.query('');
  assert.deepEqual(f.ids(), ['s']);
});
(async () => {
  for (const [name, run] of tests) {
    const f = setup();
    try { await run(f); console.log('PASS ' + name); }
    finally { f.view.onPageHide(); }
  }
  console.log(tests.length + ' actor filter reuse cases passed. SDK callbacks and local storage fixtures only.');
})().catch(e => { console.error(e); process.exitCode = 1; });
