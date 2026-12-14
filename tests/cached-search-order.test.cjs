// SQLite golden positions use ORDER BY name COLLATE NOCASE, itemId in the pinned Android query.
const f = require('./home-contract-fixture.cjs');
const { assert, h, A, client, media, page, response } = f;
const { render } = require('./brand-forms.test.cjs');
const { AppLock } = h.load('service/AppLock.ets');
const { cachedItems } = h.load('utils/Browse.ts');
const network = h.load('utils/NetworkOptions.ts');
const tests = [], test = (name, action) => tests.push({ name, action });
const ids = items => Array.from(items, item => item.Id);
const id = n => n.toString(16).padStart(32, '0');
const find = (items, type = '', term = 'River') =>
  cachedItems(h.snapshot(items), 'search', term, '', '', 'DateCreated', true, type);

// Assign decreasing IDs so that a stable input sort alone cannot satisfy an equal-title tie.
for (const [label, names, order] of [
  ['case ties', ['alpha', 'ALPHA', 'Alpha'], [2, 1, 0]],
  ['accents', ['Åland', 'Zurich', 'Adrian', 'Étoile'], [2, 1, 0, 3]],
  ['sharp s', ['ß', 'SS', 's', 'S', 'ẞ'], [3, 2, 1, 0, 4]],
  ['symbols', ['2', '[2]', 'A', '🏕'], [0, 1, 2, 3]],
  ['ASCII boundaries', ['a', 'A', 'z', 'Z', '[', '@', '_', '\x60', '{'], [5, 4, 6, 7, 1, 0, 3, 2, 8]],
  ['supplementary characters', ['P\uE000', 'P😀', 'P\uFFFD', 'P\u{10000}'], [0, 2, 3, 1]],
  ['combining marks', ['E\u0301', 'é', 'É', 'E'], [3, 0, 2, 1]],
  ['Greek and Cyrillic', ['Α', 'α', 'a', 'А'], [2, 0, 1, 3]],
  ['CJK', ['阿', '一', '鱼', '北'], [1, 3, 0, 2]],
  ['embedded NUL and UTF-8 length', ['a\0c', 'a\0b', 'a\0Ω', 'a\0', 'a', 'a\0🍎', 'a\0abc'], [4, 3, 1, 0, 2, 6, 5]],
  ['prefixes', ['ab', 'a', 'A', 'aB', 'aBz'], [2, 1, 3, 0, 4]],
  ['digits', ['2', '10', '1'], [2, 1, 0]],
  ['dotted and dotless I', ['İ', 'ı', 'i', 'I'], [3, 2, 0, 1]]
]) {
  test('cached name order for ' + label, async check => {
    const items = names.map((name, i) => Object.freeze({
      ...media(id(names.length - i)), Name: 'River ' + name, SortName: String(i)
    }));
    const expected = order.map(i => items[i].Id);
    const actual = find(Object.freeze(items));
    const reversed = find(items.slice().reverse());
    check(() => {
      assert.deepEqual(ids(actual), expected);
      assert.deepEqual(ids(reversed), expected);
      assert.deepEqual(ids(items), names.map((_, i) => id(names.length - i)));
    });
  });
}

test('equal names compare canonical UUIDs without changing the original identifiers', async check => {
  const short = '1-0-0-0-1', compact = '00000002000000000000000000000001';
  const dashed = '00000000-0000-0000-0000-00000000000B', upper = '0000000000000000000000000000000A';
  const items = [compact, short, dashed, upper].map(key => ({ ...media(key), Name: 'River' }));
  check(() => assert.deepEqual(ids(find(items)), [upper, dashed, short, compact]));
});

test('opaque legacy identifiers remain distinct even with identical titles', async check => {
  const items = ['old-z', 'old-A', 'old-a'].map(key => ({ ...media(key), Name: 'River' }));
  check(() => assert.deepEqual(ids(find(items)), ['old-A', 'old-a', 'old-z']));
});

test('multilingual matching and the entire account cache remain available beyond 200 items', async check => {
  const items = Array.from({ length: 241 }, (_, i) => ({ ...media(id(241 - i)), Name: 'Été' }));
  items.push({ ...media('unrelated'), Name: 'Autumn' });
  const result = find(items, 'Movie', '  été ');
  check(() => assert.deepEqual(ids(result), Array.from({ length: 241 }, (_, i) => id(i + 1))));
});

test('library sort metadata and direction remain independent of cached search', async check => {
  const items = [{ ...media('a'), Name: 'River A', SortName: 'z' }, { ...media('b'), Name: 'River Z', SortName: 'a' }];
  const library = descending => cachedItems(h.snapshot(items), 'library', '', '', '', 'SortName', descending);
  check(() => {
    assert.deepEqual(ids(find(items)), ['a', 'b']);
    assert.deepEqual(ids(library(false)), ['b', 'a']);
    assert.deepEqual(ids(library(true)), ['a', 'b']);
  });
});

for (const mode of ['offline', 'fallback', 'online']) {
  for (const filter of ['', 'Episode']) {
    test('search card order for ' + mode + ' with ' + (filter || 'all types'), async check => {
      const c = client();
      network.NetworkPolicy.publish(new network.NetworkOptions());
      const types = ['Movie', 'Series', 'Episode'];
      const items = types.flatMap((Type, i) => ['Åland', 'Zurich', 'alpha', 'ALPHA'].map((name, j) =>
        ({ ...media(id(i * 10 + 4 - j)), Type, Name: 'River ' + name })));
      A.snapshot = h.snapshot(items);
      const before = JSON.stringify(A.snapshot);
      A.experience.update(state => { state.offline = mode === 'offline'; });
      const ui = render('Index', {
        appService: A, appLock: AppLock, networkOptionsModule: network, ready: true, signedIn: true,
        discoveryVisible: true, tab: 1, mode: 'search', searchOnly: true, searchExpanded: true,
        search: 'Unsent', searchQuery: 'River', searchType: filter
      });
      const p = ui.view;
      p.sessionClient = c;
      const server = items.filter(item => !filter || item.Type === filter);
      f.provider(() => mode === 'online' ? response(page(server)) : response({}, 503));
      await p.load();
      ui.roots.length = 0; ui.events.length = 0; p.initialRender();
      const cards = ui.events.filter(event => event[0] === 'card').map(event => event[1]);
      const ascending = (filter ? [20] : [0, 10, 20]).flatMap(base => [1, 2, 3, 4].map(n => id(base + n)));
      check(() => {
        assert.equal(f.requests().length, mode === 'offline' ? 0 : 1);
        assert.equal(p.usingCache, mode !== 'online');
        assert.deepEqual(cards, mode === 'online' ? ids(server) : ascending);
        assert.equal(p.total, server.length);
        assert.equal(p.search, 'Unsent');
        assert.equal(JSON.stringify(A.snapshot), before);
      });
      p.onPageHide();
    });
  }
}

if (require.main === module) f.run(tests).catch(error => { console.error(error); process.exitCode = 1; });
module.exports = tests;
