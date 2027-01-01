// Original SDK builders/callbacks and isolated real account files. Native gesture arbitration and scrolling are separate acceptance.
const assert = require('node:assert/strict'), fs = require('node:fs'), path = require('node:path');
const h = require('./feature-regression.test.cjs');
const { AppService: A } = h.load('service/AppService.ets');
const { AppLock } = h.load('service/AppLock.ets');
const { render, flat, button } = require('./brand-forms.test.cjs');
const tests = [], test = (name, run) => tests.push([name, run]);
const plain = value => JSON.parse(JSON.stringify(value));
const accountBytes = local => { const file = path.join(local.directory, 'experience.json'); return fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : undefined; };
function queryClock() {
  let time = 0, next = 0;
  const timers = new Map();
  return {
    setTimeout: (run, delay) => { timers.set(++next, { run, due: time + delay }); return next; },
    clearTimeout: id => timers.delete(id),
    pending: () => Array.from(timers.values(), t => t.run),
    advance(ms) {
      time += ms;
      for (const [id, t] of timers) if (t.due <= time) { timers.delete(id); t.run(); }
    }
  };
}
function form(extra = {}, scale = 1) {
  h.reset(); h.activate();
  const all = [
    { ...h.film('a'), Name: 'Harbor A', Genres: ['Crime'], UserData: { IsFavorite: true, Played: false } },
    { ...h.film('b'), Name: 'Harbor B', Genres: ['Drama'], UserData: { IsFavorite: true, Played: true } },
    { ...h.film('c'), Name: 'Harbor C', Type: 'Episode', SeriesId: 'show', SeasonId: 'season', SeriesName: 'Harbor Series', UserData: { IsFavorite: true, Played: false } }
  ];
  A.snapshot = h.snapshot(all); A.local.saveSnapshot(A.snapshot);
  const filter = { category: '', genre: '', query: '', unwatched: false, order: 'name', ...extra };
  A.experience.update(s => {
    s.offline = true; s.favoriteCategory = filter.category; s.favoriteGenre = filter.genre;
    s.favoriteQuery = filter.query; s.favoriteUnwatched = filter.unwatched; s.favoriteOrder = filter.order;
  });
  const clock = queryClock();
  const f = render('Favorites', { timerPlatform: clock, appService: A, appLock: AppLock, experienceStore: A.experience, realMediaCard: true,
    all, visibleItems: all, selection: true, selected: ['a'], genres: ['Crime', 'Drama'], preview: false,
    category: filter.category, genre: filter.genre, query: filter.query, unwatched: filter.unwatched, order: filter.order, ...extra }, scale);
  f.clock = clock;
  f.view.filter(false); f.events.length = 0; return f;
}
function card(f, id) { const view = f.childViews.find(v => v.constructor.name === 'MediaCard' && v.item.Id === id); assert.ok(view, id); return view; }
function press(f, id) {
  const gestures = f.childGestures.get(card(f, id)).filter(g => g.type === 'LongPressGesture');
  assert.equal(gestures.length, 1); return gestures[0].callbacks.onAction;
}
function click(f, name = 'Harbor A') {
  const node = flat(f.roots).find(n => n.type === 'Column' && n.attrs.onClick && flat(n.children).some(t => t.type === 'Text' && t.args[0] === name));
  assert.ok(node); return node.attrs.onClick[0];
}
const selected = f => plain(f.view.selected);
const selects = f => flat(f.roots).filter(n => n.type === 'Select');
const searches = f => flat(f.roots).find(n => n.type === 'TextInput');
const unwatched = f => flat(f.roots).find(n => n.type === 'Checkbox');
const scrolls = f => f.events.filter(e => e[0] === 'scroll');

const finishEdits = async () => { for (let i = 0; i < 6; ++i) await new Promise(setImmediate); };
function undoControl(f) {
  f.roots.length = 0; f.forEachKeys.length = 0; f.view.initialRender();
  return { click: button(f, 'undo').attrs.onClick[0],
    key: f.forEachKeys.flat().find(value => String(value).startsWith('favorite-undo-')) };
}
const compactMovie = 'aaaaaaaa111122223333bbbbbbbbbbbb';
const dashedMovie = 'AAAAAAAA-1111-2222-3333-BBBBBBBBBBBB';
const title = (id, name) => ({ ...h.film(id), Name: name, UserData: { IsFavorite: true } });
function genreControl(f) {
  f.roots.length = 0; f.forEachKeys.length = 0; f.view.initialRender();
  const control = selects(f)[1];
  return { select: control.attrs.onSelect[0], choices: Array.from(control.args[0], item => item.value),
    key: f.forEachKeys.flat().find(value => String(value).startsWith('favorite-genre-')) };
}
for (const outcome of ['complete', 'fallback']) {
  test('preview keeps the poster and checkbox selected across UUID spellings until ' + outcome, async () => {
    const f = form({ selection: true, selected: [] }), p = f.view;
    const cached = title(dashedMovie, 'Harbor'), remote = title(compactMovie, 'Harbor');
    const later = title('later', 'Later');
    A.snapshot = h.snapshot([cached, later]); A.local.saveSnapshot(A.snapshot);
    A.experience.update(s => { s.offline = false; });
    const before = accountBytes(A.local);
    p.all = [remote, later]; p.filter(false);
    p.selectVisible();
    const first = h.deferred(), last = h.deferred();
    h.queue.push(first.promise, last.promise);
    const refreshing = p.refresh();
    function marks() {
      p.gridDataChanged();
      f.roots.length = 0; f.childViews.length = 0; p.initialRender();
      const boxes = flat(f.roots).filter(n => n.type === 'Checkbox').slice(1);
      return {
        ids: plain(p.visibleItems.map(item => item.Id)),
        posters: f.childViews.filter(v => v.constructor.name === 'MediaCard' && v.highlighted).map(v => v.item.Id),
        checked: boxes.map(box => box.attrs.select[0]), count: p.selected.length
      };
    }
    const local = marks();
    first.resolve(h.response({ Items: [remote], TotalRecordCount: 2 }));
    await finishEdits();
    const partial = marks();
    last.resolve(outcome === 'complete' ? h.response({ Items: [title('new', 'New')], TotalRecordCount: 2 }) :
      { responseCode: 503, result: '{}' });
    await refreshing;
    const stored = { ids: [dashedMovie, 'later'], posters: [dashedMovie, 'later'], checked: [true, true], count: 2 };
    assert.deepEqual(local, stored, 'cached UUID alias lost its checkbox or poster outline');
    assert.deepEqual(partial, { ids: [compactMovie], posters: [compactMovie], checked: [true], count: 2 });
    assert.deepEqual(marks(), outcome === 'complete' ?
      { ids: [compactMovie, 'new'], posters: [compactMovie], checked: [true, false], count: 1 } : stored);
    assert.equal(p.usingCache, outcome === 'fallback');
    assert.equal(accountBytes(A.local), before);
    assert.equal(h.queue.length, 0);
  });
}
test('genre selection follows the original label when a later page inserts an earlier option', async () => {
  const f = form(), p = f.view, reply = h.deferred();
  A.experience.update(s => { s.offline = false; });
  const films = p.all.slice(0, 2);
  h.queue.push(h.response({ Items: films, TotalRecordCount: 3 }), reply.promise);
  const running = p.refresh(); await finishEdits();
  const first = genreControl(f);
  assert.equal(p.preview, true);
  assert.deepEqual(first.choices.slice(1), ['Crime', 'Drama']);
  reply.resolve(h.response({ Items: [{ ...title('d', 'Film'), Genres: ['Action'] }], TotalRecordCount: 3 }));
  await running;
  const latest = genreControl(f);
  assert.deepEqual(latest.choices.slice(1), ['Action', 'Crime', 'Drama']);
  first.select(2);
  assert.equal(p.genre, 'Drama'); assert.equal(A.experience.snapshot().favoriteGenre, 'Drama');
  assert.deepEqual(plain(p.visibleItems.map(i => i.Id)), ['b']);
  assert.ok(first.key && latest.key); assert.notEqual(first.key, latest.key);
  assert.equal(genreControl(f).key, latest.key);
  latest.select(1);
  assert.deepEqual(plain(p.visibleItems.map(i => i.Id)), ['d']);
  h.activate(); assert.equal(A.experience.snapshot().favoriteGenre, 'Action');
});
for (const change of ['label removed', 'list shrunk', 'type changed', 'lock cycle', 'page return', 'account']) {
  test('obsolete genre menu cannot rewrite preferences after ' + change, async () => {
    const f = form(), p = f.view, local = A.local, old = genreControl(f);
    if (change === 'label removed' || change === 'list shrunk') {
      p.all = [{ ...p.all[0], Genres: change === 'label removed' ? ['Action', 'Thriller'] : ['Action'] }];
      p.filter(false);
    }
    // The same two labels are still available in Movies. The earlier All menu must expire.
    if (change === 'type changed') selects(f)[0].attrs.onSelect[0](1);
    if (change === 'lock cycle') { p.locked = true; p.lockChanged(); p.locked = false; }
    if (change === 'page return') { p.onPageHide(); p.onPageShow(); await finishEdits(); }
    if (change === 'account') h.activate('other');
    const before = accountBytes(local), snapshot = selected(f);
    old.select(2);
    assert.equal(p.genre, ''); assert.equal(accountBytes(local), before);
    assert.deepEqual(selected(f), snapshot);
    if (change === 'account') { assert.equal(accountBytes(A.local), undefined); return; }
    const current = genreControl(f); assert.notEqual(old.key, current.key);
    assert.ok(current.choices.length > 1);
    current.select(1);
    assert.equal(p.genre, current.choices[1]); assert.equal(A.experience.snapshot().favoriteGenre, current.choices[1]);
  });
}
test('disconnected removal and undo retain only the latest intent per favorite', async () => {
  const { NetworkPolicy, NetworkOptions } = h.load('utils/NetworkOptions.ts');
  const f = form(), p = f.view, client = A.client;
  const original = NetworkPolicy.networkAvailable, previous = NetworkPolicy.snapshot();
  const writes = [];
  try {
    NetworkPolicy.publish(new NetworkOptions());
    NetworkPolicy.networkAvailable = () => false;
    A.experience.update(s => { s.offline = false; });
    client.favorite = async (id, value, admit) => { await admit(); writes.push([id, value]); };
    await p.batch(p.all.slice(0, 2), false);
    assert.deepEqual(writes, []);
    assert.deepEqual(plain(p.all.map(v => v.Id)), ['c']);
    const pending = () => A.local.experience().pending.map(v => [v.id, v.value]);
    assert.deepEqual(pending(), [['a', false], ['b', false]]);
    undoControl(f).click(); await finishEdits();
    assert.deepEqual(writes, []);
    assert.deepEqual(pending(), [['a', true], ['b', true]]);
    assert.equal(A.local.experience().offline, false);
    NetworkPolicy.networkAvailable = () => true;
    await A.flushPending(); await A.flushPending();
    assert.deepEqual(writes, [['a', true], ['b', true]]);
    assert.deepEqual(pending(), []);
  } finally {
    NetworkPolicy.networkAvailable = original; NetworkPolicy.publish(previous);
  }
});
test('undo after a UUID spelling change keeps refreshed metadata and permits durable removal', async () => {
  const old = title(compactMovie, 'Old');
  const f = form({ all: [old], selected: [compactMovie] }), p = f.view;
  A.snapshot = h.snapshot([old]); A.local.saveSnapshot(A.snapshot);
  await p.batch([old], false);
  A.experience.update(s => { s.pending = []; s.offline = false; });
  h.queue.push(h.response({ Items: [title(dashedMovie, 'Fresh')], TotalRecordCount: 1 }));
  await p.refresh();
  assert.deepEqual(plain(p.all.map(i => i.Name)), ['Fresh']);
  A.experience.update(s => { s.offline = true; });
  undoControl(f).click(); await finishEdits();
  assert.deepEqual(plain(p.all.map(i => i.Name)), ['Fresh']);
  assert.equal(p.categoryCounts.get(''), 1); assert.equal(p.undoItems.length, 0);
  p.selection = true; p.selectVisible(); p.remove();
  f.events.filter(e => e[0] === 'customDialog').at(-1)[1].data.actions[1].action(); await finishEdits();
  assert.equal(p.all.length, 0); assert.equal(p.visibleItems.length, 0);
  assert.deepEqual(plain(p.undoItems.map(i => i.Name)), ['Fresh']);
  h.activate();
  assert.deepEqual(plain(A.experience.snapshot().pending.map(m => [m.id, m.value])), [[compactMovie, false]]);
});
test('batch aliases are written once while opaque IDs stay distinct after a partial failure', async () => {
  const a = title(compactMovie, 'One'), b = title(dashedMovie, 'Alias');
  const all = [a, b, title('copy', 'Lower'), title('COPY', 'Upper')];
  const f = form({ all, selected: [compactMovie, dashedMovie, 'copy', 'COPY'] });
  const p = f.view, edit = A.edit, calls = [];
  assert.deepEqual(selected(f), [compactMovie, 'copy', 'COPY']);
  try {
    A.edit = async item => { calls.push(item.Id); if (item.Id === 'copy') throw Error('unavailable'); return false; };
    await p.batch(all, false);
    assert.deepEqual(calls, [compactMovie, 'copy', 'COPY']);
    assert.deepEqual(plain(p.all.map(i => i.Id)), ['copy']);
    assert.deepEqual(plain(p.undoItems.map(i => i.Id)), [compactMovie, 'COPY']);
    calls.length = 0;
    await p.batch([b, a, ...p.undoItems], true);
    assert.deepEqual(calls, [dashedMovie, 'COPY']);
    assert.deepEqual(plain(p.all.map(i => i.Id)), ['copy', dashedMovie, 'COPY']);
    assert.equal(p.undoItems.length, 0);
  } finally { A.edit = edit; }
});
test('an old undo cannot restore a later removal or rewrite its queued edit', async () => {
  const f = form(), p = f.view, [first, second] = p.all;
  await p.batch([first], false); const old = undoControl(f);
  await p.batch([second], false); const current = undoControl(f);
  const before = accountBytes(A.local);
  old.click(); await finishEdits();
  assert.equal(accountBytes(A.local), before);
  assert.deepEqual(plain(p.undoItems.map(i => i.Id)), ['b']);
  assert.deepEqual(plain(p.all.map(i => i.Id)), ['c']);
  assert.ok(current.key && old.key); assert.notEqual(old.key, current.key);
  current.click(); current.click(); await finishEdits();
  assert.deepEqual(plain(p.all.map(i => i.Id)), ['c', 'b']);
  assert.deepEqual(plain(A.experience.snapshot().pending.map(i => [i.id, i.value])), [['a', false], ['b', true]]);
  h.activate('b'); assert.equal(A.experience.snapshot().pending.length, 0);
  h.activate('a'); assert.deepEqual(plain(A.experience.snapshot().pending.map(i => [i.id, i.value])), [['a', false], ['b', true]]);
});
for (const loss of ['lock', 'hide']) test('captured undo expires across a ' + loss + ' cycle and the renewed button works', async () => {
  const f = form(), p = f.view;
  await p.batch([p.all[0]], false); const old = undoControl(f);
  if (loss === 'lock') { p.locked = true; p.lockChanged(); p.locked = false; p.lockChanged(); }
  else { p.onPageHide(); p.onPageShow(); await finishEdits(); }
  const current = undoControl(f), before = accountBytes(A.local);
  old.click(); await finishEdits(); assert.equal(accountBytes(A.local), before);
  assert.notEqual(old.key, current.key); current.click(); await finishEdits();
  assert.equal(p.undoItems.length, 0); assert.equal(A.experience.snapshot().pending[0].value, true);
});
test('a delayed confirmation cannot remove a restored title or survive a PIN cycle', async () => {
  for (const pin of [false, true]) {
    const f = form(), p = f.view;
    button(f, 'batch_unfavorite').attrs.onClick[0]();
    const accept = f.events.find(e => e[0] === 'customDialog')[1].data.actions[1].action;
    if (pin) { p.locked = true; p.lockChanged(); p.locked = false; }
    else { await p.batch([p.all[0]], false); await p.batch(p.undoItems, true); p.selection = true; p.selected = ['a']; }
    const before = accountBytes(A.local); accept(); await finishEdits();
    assert.equal(accountBytes(A.local), before); assert.ok(p.all.some(item => item.Id === 'a'));
  }
});
test('only the new undo retries a partial failure and excludes deleted items', async () => {
  const f = form(), p = f.view, edit = A.edit, restored = [];
  await p.batch([...p.all], false);
  try {
    A.edit = async (item, ...args) => {
      restored.push(item.Id);
      if (item.Id !== 'a' && restored.length <= 3) throw Error('controlled rejection');
      return edit.call(A, item, ...args);
    };
    const old = undoControl(f); old.click(); await finishEdits();
    assert.deepEqual(plain(p.undoItems.map(i => i.Id)), ['b', 'c']);
    const retry = undoControl(f); p.removeMovie('b');
    old.click(); await finishEdits(); assert.deepEqual(restored, ['a', 'b', 'c']);
    retry.click(); await finishEdits(); assert.deepEqual(restored, ['a', 'b', 'c', 'c']);
    assert.deepEqual(plain(p.all.map(i => i.Id)), ['a', 'c']); assert.equal(p.undoItems.length, 0);
  } finally { A.edit = edit; }
});

function favoriteStrings(locale) {
  const data = require('../entry/src/main/resources/' + locale + '/element/string.json').string;
  const values = new Map(data.map(entry => [entry.name, entry.value]));
  return { text(key, ...args) { return (values.get(key) ?? key).replace(/%[sd]/g, () => String(args.shift())); },
    errorText: e => e.message };
}
function categoryPicker(f) {
  f.roots.length = 0; f.view.initialRender();
  const picker = selects(f)[0];
  return { choices: Array.from(picker.args[0], option => option.value),
    value: picker.attrs.value[0], description: picker.attrs.accessibilityDescription?.[0],
    select: picker.attrs.onSelect[0] };
}
for (const [locale, expected] of [
  ['base', ['全部 (3)', '电影 (2)', '剧集 (0)', '单集 (1)']],
  ['en_US', ['All (3)', 'Movie (2)', 'Series (0)', 'Episode (1)']],
  ['sv_SE', ['Alla (3)', 'Film (2)', 'Serie (0)', 'Avsnitt (1)']]
]) test('favorite category counts describe the snapshot independently of filters in ' + locale, () => {
  const f = form({ strings: favoriteStrings(locale), query: 'not here', unwatched: true, category: 'Movie',
    landscape: true, viewportWidth: 760, viewportHeight: 280 }, 2);
  const before = categoryPicker(f);
  assert.deepEqual(before.choices, expected); assert.equal(f.view.visibleItems.length, 0);
  assert.equal(before.value, expected[1]); assert.equal(before.description, expected[1]);
  before.select(3); const after = categoryPicker(f);
  assert.deepEqual(after.choices, expected); assert.equal(after.description, expected[3]);
  assert.equal(A.experience.snapshot().favoriteCategory, 'Episode');
});
test('only an existing category announces a count, independent of genre and sort labels', () => {
  const f = form({ strings: favoriteStrings('en_US'), category: 'Movie' });
  assert.equal(categoryPicker(f).description, 'Movie (2)');
  const others = selects(f).slice(1);
  assert.ok(others.length >= 2);
  for (const picker of others) assert.equal(picker.attrs.accessibilityDescription[0], '');
  f.view.category = 'unknown';
  assert.equal(categoryPicker(f).description, '');
  f.view.category = 'Series';
  assert.equal(categoryPicker(f).description, 'Series (0)');
});
test('favorite category counts follow cached, partial, authoritative and empty data', () => {
  const f = form({ strings: favoriteStrings('en_US'), usingCache: true });
  const rows = f.view.all;
  assert.equal(categoryPicker(f).value, 'All (3)');
  f.view.usingCache = false; f.view.preview = true; f.view.all = [rows[0]]; f.view.filter(false);
  assert.deepEqual(categoryPicker(f).choices, ['All (1)', 'Movie (1)', 'Series (0)', 'Episode (0)']);
  f.view.preview = false; f.view.all = [...rows, { ...h.film('s'), Type: 'Series' }]; f.view.filter(false);
  assert.deepEqual(categoryPicker(f).choices, ['All (4)', 'Movie (2)', 'Series (1)', 'Episode (1)']);
  f.view.all = []; f.view.filter(false);
  assert.deepEqual(categoryPicker(f).choices, ['All (0)', 'Movie (0)', 'Series (0)', 'Episode (0)']);
});
test('favorite category counts reflect a durable removal and undo', async () => {
  const f = form({ strings: favoriteStrings('en_US') });
  await f.view.batch([f.view.all[0]], false);
  assert.deepEqual(categoryPicker(f).choices, ['All (2)', 'Movie (1)', 'Series (0)', 'Episode (1)']);
  await f.view.batch(f.view.undoItems, true);
  assert.deepEqual(categoryPicker(f).choices, ['All (3)', 'Movie (2)', 'Series (0)', 'Episode (1)']);
});

test('repeated favorite queries reuse metadata until the list is replaced', () => {
  const f = form({ selected: [] });
  let reads = 0;
  const old = { ...h.film('a'), get Name() { ++reads; return 'Old'; }, get Genres() { ++reads; return ['Crime']; } };
  f.view.all = [old]; f.view.filter(false);
  assert.ok(reads > 0); const prepared = reads;
  for (const query of ['o', 'old', 'no match', '']) {
    f.view.query = query; f.view.filter(false);
    assert.equal(f.view.visibleItems.length, query === 'no match' ? 0 : 1);
  }
  assert.equal(reads, prepared);
  f.view.all = [{ ...h.film('a'), Name: 'New', Genres: ['Comedy'] }];
  f.view.query = 'new'; f.view.filter(false);
  assert.deepEqual(plain(f.view.genres), ['Comedy']);
  assert.equal(f.view.visibleItems[0].Name, 'New');
  f.view.query = 'old'; f.view.filter(false);
  assert.deepEqual(plain(f.view.visibleItems), []);
});

test('category keeps a shared genre and saves both fields in the current account', () => {
  const f = form({ genre: 'Crime', query: 'Harbor', unwatched: true, order: 'continue' });
  const pick = selects(f)[0].attrs.onSelect[0];
  pick(1);
  assert.equal(f.view.genre, 'Crime'); assert.equal(f.view.category, 'Movie');
  assert.deepEqual(plain(f.view.visibleItems.map(item => item.Id)), ['a']);
  assert.deepEqual(selected(f), []); assert.equal(scrolls(f).length, 1);
  const saved = A.experience.snapshot();
  assert.equal(saved.favoriteCategory, 'Movie'); assert.equal(saved.favoriteGenre, 'Crime');
  assert.equal(saved.favoriteQuery, 'Harbor'); assert.equal(saved.favoriteUnwatched, true);
  assert.equal(saved.favoriteOrder, 'continue');
  h.activate('b'); assert.equal(A.experience.snapshot().favoriteGenre, '');
  h.activate('a'); assert.equal(A.experience.snapshot().favoriteGenre, 'Crime');
});
test('genre availability comes from the target category before text and watched filters', () => {
  const f = form({ category: 'Movie', genre: 'Drama', query: 'unrelated', unwatched: true });
  f.view.all = [...f.view.all, { ...h.film('s'), Type: 'Series', Genres: [' Drama '] }];
  const pick = selects(f)[0].attrs.onSelect[0];
  pick(2); assert.equal(f.view.genre, 'Drama'); assert.deepEqual(plain(f.view.visibleItems), []);
  pick(0); assert.equal(f.view.genre, 'Drama'); assert.equal(A.experience.snapshot().favoriteGenre, 'Drama');
  pick(3); assert.equal(f.view.genre, ''); assert.equal(A.experience.snapshot().favoriteGenre, '');
});
for (const preview of [false, true]) test('explicit incompatible category clears the genre during cache preview=' + preview, () => {
  const f = form({ genre: 'Crime', usingCache: true, preview });
  selects(f)[0].attrs.onSelect[0](3);
  assert.equal(f.view.genre, ''); assert.deepEqual(plain(f.view.genres), []);
  assert.deepEqual(plain(f.view.visibleItems.map(item => item.Id)), ['c']);
  assert.equal(A.experience.snapshot().favoriteGenre, '');
});
for (const compact of [false, true]) {
  for (const empty of [false, true]) test('empty favorites message is in the result grid, compact=' + compact + ' empty=' + empty, () => {
    h.reset(); h.activate();
    const items = empty ? [] : [title('available', 'Other genre')];
    const f = render('Favorites', { appService: A, appLock: AppLock, all: items, visibleItems: [], genre: 'Crime',
      genres: ['Crime'], viewportWidth: compact ? 760 : 360, viewportHeight: compact ? 300 : 800, landscape: compact }, compact ? 2 : 1);
    const label = empty ? 'app.string.no_favorites' : 'app.string.no_matches';
    const messages = roots => flat(roots).filter(n => n.type === 'Text' && n.args[0] === label);
    const grid = flat(f.roots).find(n => n.type === 'Grid');
    assert.equal(messages(f.roots).length, 1);
    const item = flat(grid.children).find(n => n.type === 'GridItem' && messages(n.children).length);
    assert.ok(item);
    assert.equal(item.attrs.columnStart[0], 0);
    assert.equal(item.attrs.columnEnd[0], grid.attrs.columnsTemplate[0].split(' ').length - 1);
    assert.ok(!flat(item.children).some(n => n.type === 'Select'));
  });
}
test('a completed refresh with no matching genre keeps the filter until explicitly cleared', async () => {
  const f = form({ genre: 'Crime' }), p = f.view;
  A.experience.update(s => { s.offline = false; });
  const before = accountBytes(A.local);
  const drama = { ...title('b', 'Only drama'), Genres: ['Drama'] };
  h.queue.push(h.response({ Items: [drama], TotalRecordCount: 1 }));
  await p.refresh();
  assert.equal(p.message, ''); assert.equal(p.preview, false); assert.equal(p.usingCache, false);
  assert.equal(p.genre, 'Crime'); assert.deepEqual(plain(p.visibleItems), []);
  assert.deepEqual(selected(f), []); assert.equal(scrolls(f).length, 0);
  const picker = genreControl(f);
  assert.deepEqual(picker.choices.slice(1), ['Drama', 'Crime']);
  assert.equal(selects(f)[1].attrs.value[0], 'Crime');
  assert.equal(accountBytes(A.local), before);
  picker.select(0);
  assert.equal(p.genre, ''); assert.deepEqual(plain(p.visibleItems.map(i => i.Id)), ['b']);
  assert.deepEqual(genreControl(f).choices.slice(1), ['Drama']);
  h.activate(); assert.equal(A.experience.snapshot().favoriteGenre, '');
});
test('genre stays visible during pagination and a case-only server change keeps the matching selection', async () => {
  const f = form({ genre: 'Crime' }), p = f.view, later = h.deferred();
  A.experience.update(s => { s.offline = false; });
  const drama = { ...title('b', 'Unrelated'), Genres: ['Drama'] };
  const crime = { ...title('a', 'Renamed'), Genres: [' CRIME '] };
  h.queue.push(h.response({ Items: [drama], TotalRecordCount: 2 }), later.promise);
  const running = p.refresh(); await finishEdits();
  const during = genreControl(f);
  const preview = [p.preview, selects(f)[1].attrs.value[0], selected(f), p.visibleItems.length];
  later.resolve(h.response({ Items: [crime], TotalRecordCount: 2 })); await running;
  assert.equal(p.message, ''); assert.equal(p.preview, false);
  assert.deepEqual(preview, [true, 'Crime', ['a'], 0]);
  assert.equal(p.genre, 'Crime'); assert.deepEqual(plain(p.visibleItems.map(i => i.Id)), ['a']);
  assert.deepEqual(selected(f), ['a']); assert.equal(scrolls(f).length, 0);
  assert.deepEqual(genreControl(f).choices.slice(1), ['Crime', 'Drama']);
  assert.equal(selects(f)[1].attrs.value[0], 'Crime');
  during.select(1);
  assert.equal(p.genre, 'Drama'); assert.deepEqual(selected(f), []);
  assert.deepEqual(genreControl(f).choices.slice(1), ['CRIME', 'Drama']);
});
test('an empty snapshot keeps a removable genre and the next refresh applies it again', async () => {
  const f = form({ genre: 'Crime' }), p = f.view;
  A.experience.update(s => { s.offline = false; });
  const rows = p.all.slice(0, 2);
  h.queue.push(h.response({ Items: [], TotalRecordCount: 0 }), h.response({ Items: rows, TotalRecordCount: 2 }));
  await p.refresh();
  assert.equal(p.message, ''); assert.equal(p.all.length, 0);
  assert.deepEqual(genreControl(f).choices.slice(1), ['Crime']);
  assert.equal(selects(f)[1].attrs.enabled[0], true);
  await p.refresh();
  assert.equal(p.genre, 'Crime'); assert.deepEqual(plain(p.visibleItems.map(i => i.Id)), ['a']);
  assert.deepEqual(genreControl(f).choices.slice(1), ['Crime', 'Drama']);
  assert.deepEqual(selected(f), []); assert.equal(scrolls(f).length, 0);
});
test('refreshing a cached subset alone never forgets a missing genre', () => {
  const f = form({ category: 'Movie', genre: 'Crime', usingCache: true });
  f.view.all = [f.view.all[1]]; f.view.filter(false);
  assert.equal(f.view.genre, 'Crime'); assert.deepEqual(plain(f.view.genres), ['Drama', 'Crime']);
  assert.equal(A.experience.snapshot().favoriteGenre, 'Crime');
});

for (const scale of [1, 2]) test('selected favorite draws a noninteractive poster border at ' + scale, () => {
  const f = form({ selected: ['b'], viewportWidth: 760, viewportHeight: 280 }, scale);
  const rows = flat(f.roots).filter(n => n.type === 'Column' && n.attrs.onClick);
  function borders(name) {
    const row = rows.find(n => flat(n.children).some(t => t.type === 'Text' && t.args[0] === name));
    assert.ok(row);
    return flat(row.children).filter(n => n.attrs.border?.[0]?.width === 3);
  }
  assert.equal(borders('Harbor A').length, 0);
  const selectedBorders = borders('Harbor B'); assert.equal(selectedBorders.length, 1);
  const attrs = selectedBorders[0].attrs;
  assert.equal(attrs.border[0].color, 'app.color.brand_accent');
  assert.equal(attrs.hitTestBehavior[0], 1);
  assert.equal(attrs.accessibilityLevel[0], 'no');
  click(f, 'Harbor B')(); assert.deepEqual(selected(f), []);
  press(f, 'a')(); assert.deepEqual(selected(f), ['a']);
});
test('a second select-all clears the full visible selection while retaining manage mode', () => {
  const f = form({ selected: ['a', 'b', 'c'] }); button(f, 'select_all').attrs.onClick[0]();
  assert.deepEqual(selected(f), []); assert.equal(f.view.selection, true);
});
for (const scale of [1, 2]) test('partial select-all selects all visible IDs and repeats to empty at ' + scale + 'x', () => {
  const f = form({}, scale), action = button(f, 'select_all').attrs.onClick[0];
  action(); assert.deepEqual(selected(f), ['a', 'b', 'c']); action(); assert.deepEqual(selected(f), []);
});
test('empty visible selection remains empty', () => {
  const f = form({ query: 'not in library', selected: [] }); button(f, 'select_all').attrs.onClick[0](); assert.deepEqual(selected(f), []);
});
for (const [initial, id, expected] of [[[], 'a', ['a']], [['a'], 'b', ['a', 'b']], [['a', 'b'], 'a', ['b']], [['a'], 'a', []]]) {
  test('actual MediaCard long press toggles ' + id + ' from ' + initial.join(','), () => {
    const f = form({ selected: initial }); const before = accountBytes(A.local); press(f, id)();
    assert.deepEqual(selected(f), expected); assert.equal(f.view.selection, true); assert.equal(accountBytes(A.local), before);
  });
}
test('a standalone cached image preserves normal platform dragging', () => {
  const f = render('CachedImage', { imageId: 'portrait', label: 'Portrait', locked: false });
  const image = flat(f.roots).find(n => n.type === 'Image');
  assert.equal(image.attrs.draggable[0], true);
  assert.equal(image.attrs.accessibilityText[0], 'Portrait');
});
for (const wide of [false, true]) {
  test('poster delegates touches to the card without disabling its controls, wide=' + wide, () => {
    const calls = [];
    const f = render('MediaCard', {
      item: { Id: 'film', Name: 'Birch', Type: 'Movie', RunTimeTicks: 7000000000 },
      wide, highlighted: true, locked: false,
      onSelect: item => calls.push('open-' + item.Id),
      onLongPress: item => calls.push('hold-' + item.Id),
      onPlay: item => calls.push('play-' + item.Id)
    });
    const nodes = flat(f.roots);
    const card = nodes.find(n => n.type === 'Column' && n.attrs.onClick);
    const poster = nodes.find(n => n.type === '__Common__' && n.attrs.aspectRatio);
    // Disable native image dragging on the image itself, including the placeholder.
    const image = flat(poster.children).find(n => n.type === 'Image');
    assert.equal(image.attrs.draggable[0], false);
    assert.equal(image.attrs.accessibilityText[0], 'Birch');
    assert.equal(card.attrs.hitTestBehavior, undefined);
    f.gestures.find(g => g.type === 'LongPressGesture').callbacks.onAction();
    card.attrs.onClick[0]();
    const play = nodes.find(n => n.type === 'Button');
    if (wide) {
      assert.ok(play && !flat(poster.children).includes(play));
      play.attrs.onClick[0]();
    } else assert.equal(play, undefined);
    assert.deepEqual(calls, wide ? ['hold-film', 'open-film', 'play-film'] : ['hold-film', 'open-film']);
  });
}
test('actual MediaCard long press enters manage mode and does not navigate', () => {
  const f = form({ selection: false, selected: [] }); press(f, 'b')();
  assert.equal(f.view.selection, true); assert.deepEqual(selected(f), ['b']); assert.equal(f.events.some(e => e[0] === 'route'), false);
});
test('ordinary click toggles one selected item without losing other selections', () => {
  const f = form({ selected: ['a', 'b'] }); click(f)(); assert.deepEqual(selected(f), ['b']);
});
test('ordinary navigation uses current visible metadata from an updated wrapper', async () => {
  const f = form({ selection: false }); f.view.visibleItems = [{ ...f.view.all[0], Name: 'Current title' }]; click(f)();
  await Promise.resolve(); const route = f.events.find(e => e[0] === 'route'); assert.ok(route); assert.equal(route[2].item.Name, 'Current title');
});
test('MediaCard retains existing recommendation reason long press', () => {
  let reason = ''; const f = render('MediaCard', { item: { Id: 'media', Name: 'Media', Type: 'Movie' }, onReason: item => { reason = item.Id; } });
  f.gestures.find(g => g.type === 'LongPressGesture').callbacks.onAction(); assert.equal(reason, 'media');
});
test('explicit MediaCard long press uses its own handler once and preserves reason as fallback', () => {
  const calls = []; const f = render('MediaCard', { item: { Id: 'media', Name: 'Media', Type: 'Movie' },
    onLongPress: item => calls.push(['selection', item.Id]), onReason: item => calls.push(['reason', item.Id]) });
  f.gestures.find(g => g.type === 'LongPressGesture').callbacks.onAction(); assert.deepEqual(calls, [['selection', 'media']]);
});
function enterQuery(f, value) {
  searches(f).attrs.onChange[0](value);
  f.clock.advance(120);
}
test('rapid favorite input replaces pending work and applies once after the last distinct edit', () => {
  const f = form(), p = f.view, change = searches(f).attrs.onChange[0], before = accountBytes(A.local);
  const index = p.favoriteIndex, filter = index.filter.bind(index), store = A.experience, update = store.update;
  let scans = 0, writes = 0;
  index.filter = arg => { ++scans; return filter(arg); };
  store.update = (...args) => { ++writes; return update.apply(store, args); };
  try {
    const old = itemChanges(f)[1], all = button(f, 'select_all').attrs.onClick[0];
    change('Har');
    assert.deepEqual(selected(f), []);
    assert.equal(p.query, 'Har');
    const stale = f.clock.pending()[0];
    assert.equal(typeof stale, 'function');
    f.clock.advance(119);
    change('Harbor B');
    stale(); old(true); all(); press(f, 'a')(); click(f)();
    drawSelection(f);
    itemChanges(f)[1](true);
    button(f, 'select_all').attrs.onClick[0]();
    assert.deepEqual(selected(f), []);
    assert.equal(f.clock.pending().length, 1);
    f.clock.advance(119);
    change('Harbor B');
    assert.equal(accountBytes(A.local), before);
    assert.deepEqual([scans, writes, scrolls(f).length, p.visibleItems.length], [0, 0, 0, 3]);
    f.clock.advance(1);
    stale(); f.clock.advance(500);
    assert.deepEqual([scans, writes, scrolls(f).length, f.clock.pending().length], [1, 1, 1, 0]);
    assert.deepEqual(plain(p.visibleItems.map(item => item.Id)), ['b']);
    assert.equal(store.snapshot().favoriteQuery, 'Harbor B');
  } finally { store.update = update; }
});
test('text changes dismiss old confirmations and block navigation while old cards are displayed', async () => {
  const f = form(), choose = click(f);
  button(f, 'batch_unfavorite').attrs.onClick[0]();
  const confirm = f.events.find(e => e[0] === 'customDialog')[1].data.actions[1].action;
  searches(f).attrs.onChange[0]('Harbor B');
  f.view.setSelection(false); choose(); confirm();
  f.clock.advance(120); choose(); await finishEdits();
  assert.equal(f.events.some(e => e[0] === 'route'), false);
  assert.equal(A.experience.snapshot().pending.length, 0);
});
for (const action of ['clear', 'reset', 'submit', 'unwatched', 'hide']) {
  test('immediate ' + action + ' settles a pending query once and invalidates the timer', () => {
    const f = form({ query: 'Harbor' }), input = searches(f);
    input.attrs.onChange[0]('Harbor B');
    const stale = f.clock.pending()[0];
    if (action === 'clear') input.attrs.onChange[0]('');
    if (action === 'reset') { drawSelection(f); button(f, 'clear_filters').attrs.onClick[0](); }
    if (action === 'submit') input.attrs.onSubmit[0]();
    if (action === 'unwatched') unwatched(f).attrs.onChange[0](true);
    if (action === 'hide') f.view.onPageHide();
    const expected = ['clear', 'reset'].includes(action) ? '' : 'Harbor B';
    const state = A.experience.snapshot(), before = accountBytes(A.local);
    assert.equal(state.favoriteQuery, expected);
    assert.equal(state.favoriteUnwatched, action === 'unwatched');
    assert.equal(f.view.visibleItems.length, expected === '' ? 3 : action === 'unwatched' ? 0 : 1);
    assert.equal(f.clock.pending().length, 0);
    stale(); f.clock.advance(500);
    assert.equal(accountBytes(A.local), before);
    assert.equal(scrolls(f).length, 1);
  });
}
for (const reason of ['lock', 'permit', 'renewal', 'account', 'disappear']) {
  test('a pending query cannot outlive its owner on ' + reason, () => {
    const f = form({ query: 'Harbor' }), local = A.local, before = accountBytes(local);
    searches(f).attrs.onChange[0]('Harbor C');
    const stale = f.clock.pending()[0];
    if (reason === 'lock') { f.view.locked = true; f.view.lockChanged(); f.view.locked = false; }
    if (reason === 'permit') AppLock.locked = true;
    if (reason === 'renewal') A.client.session.token = 'renewed';
    if (reason === 'account') h.activate('other');
    if (reason === 'disappear') f.view.aboutToDisappear();
    if (reason === 'lock' || reason === 'disappear') assert.equal(f.clock.pending().length, 0);
    f.clock.advance(120); stale();
    assert.equal(f.view.query, 'Harbor');
    assert.equal(f.view.visibleItems.length, 3);
    assert.equal(scrolls(f).length, 0);
    assert.equal(accountBytes(local), before);
    if (reason === 'account') assert.equal(accountBytes(A.local), undefined);
  });
}
const changes = [
  ['category', f => selects(f)[0].attrs.onSelect[0](1)],
  ['genre', f => selects(f)[1].attrs.onSelect[0](1)],
  ['sort', f => selects(f)[2].attrs.onSelect[0](1)],
  ['search', f => enterQuery(f, 'Harbor A')],
  ['unwatched', f => unwatched(f).attrs.onChange[0](true)],
  ['raw search whitespace', f => enterQuery(f, ' Harbor ')]
];
for (const [name, change] of changes) test('changed ' + name + ' clears overlapping selection and scrolls once', () => {
  const f = form(); change(f); assert.deepEqual(selected(f), []); assert.equal(f.view.selection, true); assert.equal(scrolls(f).length, 1);
  assert.equal(f.view.message, '');
});
for (const [name, extra, change] of [
  ['category with valid genre', { category: 'Movie', genre: 'Crime' }, f => selects(f)[0].attrs.onSelect[0](1)],
  ['genre', { genre: 'Crime' }, f => selects(f)[1].attrs.onSelect[0](1)],
  ['sort', {}, f => selects(f)[2].attrs.onSelect[0](0)],
  ['search', {}, f => searches(f).attrs.onChange[0]('')],
  ['unwatched', {}, f => unwatched(f).attrs.onChange[0](false)]
]) test('unchanged ' + name + ' keeps selection, preferences and scroll', () => {
  const f = form(extra), before = accountBytes(A.local); change(f);
  assert.deepEqual(selected(f), ['a']); assert.equal(scrolls(f).length, 0); assert.equal(accountBytes(A.local), before);
  if (extra.genre) assert.equal(f.view.genre, 'Crime');
});
function drawSelection(f) {
  f.roots.length = 0;
  f.view.initialRender();
}
function itemChanges(f) {
  return flat(f.roots).filter(n => n.type === 'Checkbox').slice(1).map(n => n.attrs.onChange[0]);
}
function redrawFavorites(f) {
  f.view.gridDataChanged();
  f.childViews.length = 0;
  drawSelection(f);
}
async function pauseFavorites(f, items) {
  A.experience.update(s => { s.offline = false; });
  const last = h.deferred();
  h.queue.push(h.response({ Items: items, TotalRecordCount: items.length + 1 }), last.promise);
  const reading = f.view.refresh(true);
  await finishEdits();
  assert.equal(f.view.busy && f.view.pulling && f.view.preview, true);
  assert.equal(h.queue.length, 0);
  redrawFavorites(f);
  return async (item, code = 200) => {
    last.resolve(code === 200 ? h.response({ Items: [item], TotalRecordCount: items.length + 1 }) :
      { responseCode: code, result: '{}' });
    await reading;
  };
}
for (const scale of [1, 2]) test('management and card actions stay live on a delayed page at scale ' + scale, async () => {
  const f = form({ selection: false, selected: [] }, scale), p = f.view;
  const [a, b, c] = p.all, finish = await pauseFavorites(f, [a, b]);
  assert.equal(button(f, 'select_items').attrs.enabled[0], true);
  button(f, 'select_items').attrs.onClick[0]();
  redrawFavorites(f);
  assert.equal(p.selection, true);
  assert.equal(button(f, 'select_all').attrs.enabled[0], true);
  assert.ok(flat(f.roots).filter(n => n.type === 'Checkbox').slice(1).every(n => n.attrs.enabled[0]));
  button(f, 'select_all').attrs.onClick[0]();
  assert.deepEqual(selected(f), ['a', 'b']);
  itemChanges(f)[1](false); click(f)();
  assert.deepEqual(selected(f), []);
  button(f, 'cancel').attrs.onClick[0]();
  assert.equal(p.selection, false);
  redrawFavorites(f);
  press(f, 'b')();
  assert.deepEqual(selected(f), ['b']);
  await finish(c);
  assert.deepEqual(selected(f), ['b']);
  assert.equal(p.busy || p.preview || p.pulling, false);
  assert.equal(p.visibleItems.length, 3);
});
test('partial preview keeps hidden selections and cannot confirm a subset', async () => {
  const f = form({ selected: ['a', 'b'] }), p = f.view;
  const [a, b] = p.all, finish = await pauseFavorites(f, [a]);
  assert.deepEqual(selected(f), ['a', 'b']);
  button(f, 'select_all').attrs.onClick[0]();
  assert.deepEqual(selected(f), ['b']);
  button(f, 'select_all').attrs.onClick[0]();
  assert.deepEqual(selected(f).sort(), ['a', 'b']);
  assert.equal(button(f, 'batch_unfavorite').attrs.enabled[0], false);
  p.remove();
  assert.equal(f.events.some(e => e[0] === 'customDialog'), false);
  await finish(b);
  redrawFavorites(f);
  assert.equal(button(f, 'batch_unfavorite').attrs.enabled[0], true);
  assert.deepEqual(selected(f).sort(), ['a', 'b']);
});
test('confirmation interrupts refresh and a late page cannot republish or commit the old snapshot', async () => {
  const f = form(), p = f.view, [a, b, c] = p.all;
  const finish = await pauseFavorites(f, [a, b]);
  const before = fs.readFileSync(path.join(A.local.directory, 'library.json'));
  const accept = h.deferred(), edit = A.edit, calls = [];
  try {
    A.edit = async (item, favorite, restore) => {
      calls.push([item.Id, favorite, restore]);
      await accept.promise;
      return edit.call(A, item, favorite, restore, true);
    };
    assert.equal(button(f, 'batch_unfavorite').attrs.enabled[0], true);
    button(f, 'batch_unfavorite').attrs.onClick[0]();
    const confirm = f.events.find(e => e[0] === 'customDialog')[1].data.actions[1].action;
    confirm(); confirm();
    assert.equal(p.pulling, false);
    assert.deepEqual(calls, [['a', true, false]]);
    await finish({ ...c, Name: 'Obsolete' });
    assert.equal(p.busy, true);
    assert.deepEqual(fs.readFileSync(path.join(A.local.directory, 'library.json')), before);
    redrawFavorites(f);
    assert.equal(button(f, 'cancel').attrs.enabled[0], false);
    assert.equal(button(f, 'select_all').attrs.enabled[0], false);
    assert.equal(button(f, 'batch_unfavorite').attrs.enabled[0], false);
    button(f, 'cancel').attrs.onClick[0](); itemChanges(f)[1](true); press(f, 'b')();
    await p.batch([b], false);
    const revision = p.revision;
    await p.refresh();
    assert.equal(p.revision, revision);
    assert.deepEqual(selected(f), ['a']);
    accept.resolve(); await finishEdits();
    assert.equal(p.busy, false);
    assert.deepEqual(plain(p.all.map(i => i.Id)), ['b']);
    assert.deepEqual(plain(p.undoItems.map(i => i.Id)), ['a']);
    assert.deepEqual(calls, [['a', true, false]]);
    h.activate();
    assert.deepEqual(plain(A.experience.snapshot().pending.map(i => [i.id, i.value])), [['a', false]]);
  } finally { A.edit = edit; }
});
test('undo during refresh invalidates the old result even after the edit settles', async () => {
  const f = form(), p = f.view, [a, b, c] = p.all;
  await p.batch([a], false);
  const finish = await pauseFavorites(f, [b]);
  A.experience.update(s => { s.offline = true; });
  assert.equal(button(f, 'undo').attrs.enabled[0], true);
  const undo = undoControl(f).click;
  undo(); undo(); await finishEdits();
  assert.deepEqual(plain(p.all.map(i => i.Id)), ['b', 'a']);
  assert.equal(p.undoItems.length, 0);
  const result = p.message;
  await finish(c);
  assert.deepEqual(plain(p.all.map(i => i.Id)), ['b', 'a']);
  assert.equal(p.message, result);
  assert.equal(p.busy || p.pulling, false);
  assert.deepEqual(plain(A.experience.snapshot().pending.map(i => [i.id, i.value])), [['a', true]]);
});
for (const change of ['same UUID', 'different movie', 'forbidden', 'locked', 'account', 'hidden']) {
  test('confirmation opened on preview checks the latest target after ' + change, async () => {
    const f = form({ selected: [] }), p = f.view;
    const current = title(compactMovie, 'First');
    const reply = h.deferred(), edit = A.edit, calls = [];
    A.snapshot = h.snapshot([current]); A.local.saveSnapshot(A.snapshot);
    A.experience.update(s => { s.offline = false; });
    h.queue.push(reply.promise);
    const reading = p.refresh();
    p.selectVisible(); p.remove();
    const confirm = f.events.find(e => e[0] === 'customDialog')[1].data.actions[1].action;
    if (change === 'locked') { p.locked = true; p.lockChanged(); p.locked = false; }
    if (change === 'account') h.activate('other');
    if (change === 'hidden') p.onPageHide();
    const id = change === 'different movie' ? 'other' : dashedMovie;
    reply.resolve(change === 'forbidden' ? { responseCode: 403, result: '{}' } :
      h.response({ Items: [title(id, 'Fresh')], TotalRecordCount: 1 }));
    await reading;
    try {
      A.edit = async item => { calls.push([item.Id, item.Name]); return false; };
      confirm(); await finishEdits();
      assert.deepEqual(calls, change === 'same UUID' ? [[dashedMovie, 'Fresh']] : []);
      if (change === 'forbidden') assert.equal(p.authorizationFailed, true);
    } finally { A.edit = edit; }
  });
}
for (const loss of ['lock', 'hide', 'account']) test('interrupted preview edit stops before the next write on ' + loss, async () => {
  const f = form({ selected: ['a', 'b'] }), p = f.view, [a, b, c] = p.all;
  const finish = await pauseFavorites(f, [a, b]);
  const pending = h.deferred(), edit = A.edit, calls = [];
  try {
    A.edit = async item => { calls.push(item.Id); return pending.promise; };
    p.remove();
    f.events.find(e => e[0] === 'customDialog')[1].data.actions[1].action();
    assert.deepEqual(calls, ['a']);
    if (loss === 'lock') { p.locked = true; p.lockChanged(); p.locked = false; }
    if (loss === 'hide') p.onPageHide();
    if (loss === 'account') h.activate('other');
    pending.resolve(false); await finish(c); await finishEdits();
    assert.deepEqual(calls, ['a']);
    assert.deepEqual(plain(p.undoItems), []);
    assert.equal(p.message, '');
  } finally { A.edit = edit; }
});
test('default favorites omit reset and preserve existing selection', () => {
  const f = form(), before = accountBytes(A.local);
  assert.equal(button(f, 'clear_filters'), undefined);
  assert.deepEqual(selected(f), ['a']);
  assert.equal(accountBytes(A.local), before);
  assert.equal(scrolls(f).length, 0);
});
for (const extra of [{ category: 'Movie' }, { genre: 'Crime' }, { query: ' ' }, { unwatched: true },
  { order: 'continue' }, { query: 'Harbor', order: 'continue' }]) {
  test('only an active favorite filter can be reset ' + JSON.stringify(extra), () => {
    const f = form(extra);
    button(f, 'clear_filters').attrs.onClick[0]();
    assert.deepEqual(selected(f), []);
    assert.equal(f.view.selection, true);
    assert.equal(scrolls(f).length, 1);
    assert.deepEqual([f.view.category, f.view.genre, f.view.query, f.view.unwatched, f.view.order], ['', '', '', false, 'name']);
    const saved = A.experience.snapshot();
    assert.deepEqual([saved.favoriteCategory, saved.favoriteGenre, saved.favoriteQuery, saved.favoriteUnwatched, saved.favoriteOrder],
      ['', '', '', false, 'name']);
    drawSelection(f);
    assert.equal(button(f, 'clear_filters'), undefined);
    assert.equal(itemChanges(f).length, 3);
  });
}
test('obsolete checkboxes cannot select after cancel or affect the next selection', () => {
  const f = form(), before = accountBytes(A.local);
  const old = itemChanges(f)[1];
  const cancel = button(f, 'cancel').attrs.onClick[0];
  const all = button(f, 'select_all').attrs.onClick[0];
  const remove = button(f, 'batch_unfavorite').attrs.onClick[0];
  cancel(); old(true);
  assert.deepEqual(selected(f), []);
  drawSelection(f);
  assert.equal(itemChanges(f).length, 0);
  button(f, 'select_items').attrs.onClick[0]();
  drawSelection(f);
  itemChanges(f)[0](true);
  old(true); all(); remove(); cancel();
  assert.equal(f.view.selection, true);
  assert.deepEqual(selected(f), ['a']);
  assert.equal(f.events.some(e => e[0] === 'customDialog'), false);
  assert.equal(accountBytes(A.local), before);
});
test('a delayed clear or checkbox from a different filter cannot overwrite a new selection', () => {
  const f = form({ query: 'Harbor' });
  const expired = button(f, 'clear_filters').attrs.onClick[0], old = itemChanges(f)[0];
  enterQuery(f, 'Harbor A');
  drawSelection(f);
  itemChanges(f)[0](true);
  const before = accountBytes(A.local);
  old(false); expired();
  assert.deepEqual(selected(f), ['a']);
  assert.equal(f.view.query, 'Harbor A');
  assert.equal(accountBytes(A.local), before);
  const clear = button(f, 'clear_filters').attrs.onClick[0];
  clear(); drawSelection(f);
  itemChanges(f)[1](true); clear();
  assert.deepEqual(selected(f), ['b']);
  assert.equal(f.view.query, '');
  assert.equal(scrolls(f).length, 2);
});
test('controls from before a page return cannot change the restored filter or selection', async () => {
  const f = form({ query: 'Harbor' }), before = accountBytes(A.local);
  const reset = button(f, 'clear_filters').attrs.onClick[0], old = itemChanges(f)[1];
  const late = h.deferred();
  const pending = late.promise.then(() => { old(true); reset(); });
  f.view.onPageHide(); f.view.onPageShow();
  await finishEdits();
  drawSelection(f);
  late.resolve(); await pending;
  assert.equal(f.view.query, 'Harbor');
  assert.deepEqual(selected(f), ['a']);
  assert.equal(accountBytes(A.local), before);
  itemChanges(f)[1](true);
  assert.deepEqual(selected(f), ['a', 'b']);
  button(f, 'clear_filters').attrs.onClick[0]();
  assert.deepEqual(selected(f), []);
});
test('same-filter manual offline refresh keeps scroll and does not save preferences', async () => {
  const f = form(), before = accountBytes(A.local); await f.view.refresh();
  assert.equal(scrolls(f).length, 0); assert.deepEqual(selected(f), ['a']); assert.equal(accountBytes(A.local), before);
});
test('same-filter data replacement prunes removed IDs without scrolling to top', async () => {
  const f = form({ selected: ['a', 'b'] }); A.snapshot.items = [A.snapshot.items[0]]; await f.view.refresh();
  assert.deepEqual(selected(f), ['a']); assert.equal(scrolls(f).length, 0);
});
test('returning from details retains same-filter scroll and live selection callbacks', async () => {
  const f = form(); f.view.onPageHide(); f.view.onPageShow(); for (let i = 0; i < 4; ++i) await new Promise(setImmediate);
  assert.equal(scrolls(f).length, 0); press(f, 'b')(); assert.deepEqual(selected(f), ['a', 'b']);
});
for (const kind of ['select-all', 'long press', 'selected card']) for (const reason of ['editing', 'hidden', 'PIN', 'permit', 'account', 'owner']) {
  test(kind + ' ignores ' + reason + ' without editing account files', () => {
    const f = form(), local = A.local, before = accountBytes(local);
    if (reason === 'editing') f.view.editing = true;
    if (reason === 'hidden') f.view.onPageHide();
    if (reason === 'PIN') f.view.locked = true;
    if (reason === 'permit') AppLock.locked = true;
    if (reason === 'account') h.activate('other');
    if (reason === 'owner') f.view.client = undefined;
    if (kind === 'select-all') button(f, 'select_all').attrs.onClick[0]();
    else if (kind === 'long press') press(f, 'b')(); else click(f)();
    assert.deepEqual(selected(f), ['a']); assert.equal(accountBytes(local), before);
    if (reason === 'account') assert.equal(accountBytes(A.local), undefined);
  });
}
for (const reason of ['hidden', 'PIN', 'permit', 'account']) test('captured preference callback ignores ' + reason, () => {
  const f = form(), local = A.local, before = accountBytes(local), callback = searches(f).attrs.onChange[0];
  if (reason === 'hidden') f.view.onPageHide(); if (reason === 'PIN') f.view.locked = true;
  if (reason === 'permit') AppLock.locked = true; if (reason === 'account') h.activate('other');
  callback('new query'); assert.equal(accountBytes(local), before); assert.equal(f.view.query, '');
  if (reason === 'account') assert.equal(accountBytes(A.local), undefined);
});
test('stale MediaCard no longer visible cannot select or navigate', () => {
  const f = form(); f.view.visibleItems = []; press(f, 'b')(); click(f)(); assert.deepEqual(selected(f), ['a']);
  f.view.selection = false; click(f)(); assert.equal(f.events.some(e => e[0] === 'route'), false);
});
for (const reason of ['PIN', 'account']) test('preference write checks ' + reason + ' again inside the account lock', () => {
  const f = form(), local = A.local, before = accountBytes(local), api = h.platform.get('@ohos.file.fs'), original = api.openSync; let injected = false;
  api.openSync = (file, mode) => {
    if (!injected && file.endsWith('/experience.lock')) { injected = true; if (reason === 'PIN') AppLock.locked = true; else h.activate('other'); }
    return original(file, mode);
  };
  try { enterQuery(f, 'Harbor A'); } finally { api.openSync = original; }
  assert.equal(injected, true); assert.equal(accountBytes(local), before); if (reason === 'account') assert.equal(accountBytes(A.local), undefined);
});
test('preference rename failure preserves prior file and displays failure without a success write', () => {
  const f = form(), before = accountBytes(A.local), api = h.platform.get('@ohos.file.fs'), original = api.renameSync;
  api.renameSync = () => { throw Error('controlled preference failure'); };
  try { enterQuery(f, 'Harbor A'); } finally { api.renameSync = original; }
  assert.equal(accountBytes(A.local), before); assert.equal(f.view.message, 'controlled preference failure'); assert.deepEqual(selected(f), []);
});
test('overlapping batch starts accept only the first original durable edit', async () => {
  const f = form(), original = A.edit; let calls = 0;
  A.edit = (...args) => { ++calls; return original.apply(A, args); };
  try { await Promise.all([f.view.batch([f.view.all[0]], false), f.view.batch([f.view.all[1]], false)]); }
  finally { A.edit = original; }
  assert.equal(calls, 1); assert.deepEqual(plain(A.experience.snapshot().pending.map(p => p.id)), ['a']);
  assert.deepEqual(plain(f.view.undoItems.map(i => i.Id)), ['a']); assert.equal(f.view.busy, false);
});
for (const reason of ['hidden', 'return', 'PIN', 'account', 'refresh']) test('captured removal confirmation ignores ' + reason, async () => {
  const f = form(), local = A.local, before = accountBytes(local); button(f, 'batch_unfavorite').attrs.onClick[0]();
  const confirm = f.events.find(e => e[0] === 'customDialog')[1].data.actions[1].action;
  if (reason === 'hidden' || reason === 'return') f.view.onPageHide();
  if (reason === 'return') { f.view.onPageShow(); for (let i = 0; i < 4; ++i) await new Promise(setImmediate); }
  if (reason === 'PIN') f.view.locked = true; if (reason === 'account') h.activate('other');
  if (reason === 'refresh') await f.view.refresh(); confirm(); for (let i = 0; i < 4; ++i) await new Promise(setImmediate);
  assert.equal(accountBytes(local), before); if (reason === 'account') assert.equal(accountBytes(A.local), undefined);
});
for (const reason of ['cancel', 'outside', 'renewal', 'background', 'closing', 'reopen', 'checkbox', 'poster', 'all', 'disappear']) {
  test('delayed favorite removal cannot survive ' + reason, async () => {
    const f = form(), before = accountBytes(A.local);
    const open = () => {
      button(f, 'batch_unfavorite').attrs.onClick[0]();
      return f.events.findLast(e => e[0] === 'customDialog')[1].data;
    };
    const prompt = open();
    if (reason === 'cancel') prompt.actions[0].action();
    if (reason === 'outside') prompt.release();
    if (reason === 'renewal') A.client.session.token = 'renewed';
    if (reason === 'closing') prompt.choose(1);
    if (reason === 'background' || reason === 'closing') { AppLock.background(); AppLock.foreground(); }
    if (reason === 'checkbox') { f.view.select('a', false); f.view.select('a', true); }
    if (reason === 'poster') { f.view.choose(f.view.all[0]); f.view.choose(f.view.all[0]); }
    if (reason === 'all') f.view.selectVisible();
    if (reason === 'disappear') f.view.aboutToDisappear();
    const fresh = reason === 'reopen' ? open() : undefined;
    await finishEdits(); prompt.actions[1].action(); await finishEdits();
    assert.equal(accountBytes(A.local), before);
    if (!['cancel', 'outside', 'renewal'].includes(reason)) {
      assert.equal(f.events.filter(e => e[0] === 'closeCustomDialog').length, 1);
    }
    if (fresh) {
      fresh.choose(1); await finishEdits();
      assert.deepEqual(plain(A.experience.snapshot().pending.map(p => p.id)), ['a']);
    }
  });
}
test('current confirmation removes only accepted selection and original undo restores it durably', async () => {
  const f = form(); button(f, 'batch_unfavorite').attrs.onClick[0](); f.events.find(e => e[0] === 'customDialog')[1].data.actions[1].action();
  for (let i = 0; i < 6; ++i) await new Promise(setImmediate);
  assert.deepEqual(plain(f.view.undoItems.map(i => i.Id)), ['a']); assert.deepEqual(plain(A.experience.snapshot().pending.map(p => [p.id, p.value])), [['a', false]]);
  await f.view.batch(f.view.undoItems, true); assert.equal(f.view.undoItems.length, 0); assert.equal(f.view.all.length, 3);
  h.activate(); assert.deepEqual(plain(A.experience.snapshot().pending.map(p => [p.id, p.value])), [['a', true]]);
});
for (const reason of ['current', 'hidden', 'account']) test('navigation rejection feedback belongs to ' + reason, async () => {
  const pending = h.deferred(), f = form({ selection: false, router: { pushUrl: () => pending.promise } }); click(f)(); f.view.message = 'keep';
  if (reason === 'hidden') f.view.onPageHide(); if (reason === 'account') h.activate('other');
  pending.reject(Error('navigation unavailable')); for (let i = 0; i < 4; ++i) await new Promise(setImmediate);
  assert.equal(f.view.message, reason === 'current' ? 'navigation unavailable' : 'keep');
});
test('same-filter40000-item refresh prunes selection with bounded identity reads and preserves scroll', () => {
  const f = form(), ids = Array.from({ length: 40000 }, (_, n) => 'large-' + n);
  let reads = 0;
  const all = ids.map((id, n) => ({ get Id() { assert.ok(++reads <= 400000, 'selection pruning must avoid per-selected-item scans'); return id; },
    Name: 'Movie ' + String(n).padStart(6, '0'), Type: 'Movie', UserData: { IsFavorite: true } }));
  f.view.all = all; f.view.selected = [...ids, 'removed']; f.view.filter(false);
  assert.deepEqual(selected(f), ids); assert.equal(f.view.visibleItems.length, 40000);
  assert.equal(scrolls(f).length, 0); assert.equal(f.view.selection, true);
});
test('40000-item removal confirmation includes every selected item and cancel writes nothing', () => {
  let acceptedCount = 0;
  const f = form({ strings: { text: (key, count) => { if (key === 'batch_unfavorite_confirm') acceptedCount = count; return key; }, errorText: e => e.message } });
  f.view.all = Array.from({ length: 40000 }, (_, n) => ({ Id: 'large-' + n, Name: 'Movie ' + n, Type: 'Movie' }));
  f.view.selected = f.view.all.map(item => item.Id); const before = accountBytes(A.local);
  f.view.remove(); assert.equal(acceptedCount, 40000);
  f.events.find(e => e[0] === 'customDialog')[1].data.actions[0].action();
  assert.equal(accountBytes(A.local), before); assert.equal(f.view.selected.length, 40000);
});
test('current confirmation intersects original accepted IDs with the current selection', async () => {
  const f = form({ selected: ['a', 'b'] }); f.view.remove();
  const confirm = f.events.find(e => e[0] === 'customDialog')[1].data.actions[1].action;
  f.view.selected = ['b', 'c']; confirm(); for (let i = 0; i < 6; ++i) await new Promise(setImmediate);
  assert.deepEqual(plain(A.experience.snapshot().pending.map(p => [p.id, p.value])), [['b', false]]);
  assert.deepEqual(plain(f.view.undoItems.map(i => i.Id)), ['b']);
});
test('partial removal and partial undo retain failed items and original ordering', async () => {
  const f = form(), edit = A.edit;
  try {
    A.edit = async item => { if (item.Id === 'b') throw Error('controlled rejection'); return item.Id === 'c'; };
    await f.view.batch([...f.view.all], false);
    assert.deepEqual(plain(f.view.all.map(i => i.Id)), ['b']);
    assert.deepEqual(plain(f.view.undoItems.map(i => i.Id)), ['a', 'c']);
    A.edit = async item => { if (item.Id === 'c') throw Error('controlled restore rejection'); return false; };
    await f.view.batch(f.view.undoItems, true);
    assert.deepEqual(plain(f.view.all.map(i => i.Id)), ['b', 'a']);
    assert.deepEqual(plain(f.view.undoItems.map(i => i.Id)), ['c']);
    assert.equal(f.view.busy, false); assert.equal(f.view.selection, false);
  } finally { A.edit = edit; }
});
test('complete online refresh retains pending favorites, first cached metadata and whole-catalog reconciliation', async () => {
  const f = form(), request = h.deferred(), allItems = A.allItems;
  await A.edit(A.snapshot.items[1], true, false); await A.edit(A.snapshot.items[2], true, true);
  A.experience.update(s => { s.offline = false; });
  const onlineA = { ...h.film('a'), Name: 'Online A', UserData: { IsFavorite: true } };
  const onlineD = { ...h.film('d'), Name: 'Online D', UserData: { IsFavorite: true } };
  try {
    A.allItems = async (_query, progress) => { progress([onlineA]); return request.promise; };
    const refresh = f.view.refresh();
    assert.equal(A.snapshot.items.length, 3); assert.equal(A.snapshot.items.find(i => i.Id === 'c').UserData.IsFavorite, true);
    request.resolve([onlineA, onlineD]); await refresh;
    assert.deepEqual(plain(f.view.all.map(i => i.Id)), ['a', 'd', 'c']);
    assert.deepEqual(plain(A.snapshot.items.map(i => i.Id)), ['a', 'b', 'c', 'd']);
    assert.equal(A.snapshot.items[0].Name, 'Harbor A'); assert.equal(f.view.all[0].Name, 'Online A');
    assert.equal(A.snapshot.items[1].UserData.IsFavorite, false);
    assert.equal(A.snapshot.items[2].UserData.IsFavorite, true); assert.equal(f.view.preview, false);
  } finally { A.allItems = allItems; }
});
(async () => { for (const [name, run] of tests) { await run(); console.log('PASS ' + name); }
  console.log(`${tests.length} favorite selection regressions passed. SDK gestures and file fixtures do not prove native arbitration, geometry or real Jellyfin.`);
})().catch(error => { console.error(error); process.exitCode = 1; });
