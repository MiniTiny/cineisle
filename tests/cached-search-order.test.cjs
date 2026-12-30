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

const mixed = () => ['Åland', 'Zurich', 'alpha', 'ALPHA', '鱼', '阿', '一']
  .map((Name, i) => ({ ...media('w' + (7 - i)), Name }));
const ascending = ['w4', 'w5', 'w6', 'w7', 'w1', 'w2', 'w3'];
const descending = ['w3', 'w2', 'w1', 'w7', 'w6', 'w4', 'w5'];
for (const mode of ['library', 'offline-library']) {
  test(mode + ' matches SQLite title collation in both directions', async check => {
    const rows = mixed(), before = JSON.stringify(rows);
    const read = down => ids(cachedItems(h.snapshot(rows), mode, '', '', '', 'SortName', down));
    check(() => {
      assert.deepEqual(read(false), ascending);
      assert.deepEqual(read(true), descending);
      assert.equal(JSON.stringify(rows), before);
    });
  });
}

for (const field of ['SortName', 'CommunityRating', 'CriticRating', 'DateCreated', 'DatePlayed', 'PremiereDate']) {
  test('library canonical identity breaks equal ' + field + ' in both directions', async check => {
    const short = '1-0-0-0-1', compact = '00000002000000000000000000000001';
    const dashed = '00000000-0000-0000-0000-00000000000B', upper = '0000000000000000000000000000000A';
    const date = '2025-01-01T00:00:00Z';
    const rows = [compact, short, dashed, upper, 'opaque-a', 'opaque-A'].map((id, i) => Object.freeze({
      ...media(id), Name: 'Name' + i, SortName: i % 2 ? 'Twin' : 'TWIN', CommunityRating: 7, CriticRating: 40,
      DateCreated: date, UserData: { LastPlayedDate: date }, PremiereDate: date
    }));
    const expected = [upper, dashed, short, compact, 'opaque-A', 'opaque-a'];
    check(() => {
      for (const down of [true, false]) {
        for (const input of [rows, [...rows].reverse()]) {
          assert.deepEqual(ids(cachedItems(h.snapshot(input), 'library', '', '', '', field, down)), expected);
        }
      }
    });
  });
}

test('missing numeric fields remain last and real zero scores sort normally', async check => {
  const rows = [media('z'), { ...media('low'), CommunityRating: 0 }, media('A'), { ...media('high'), CommunityRating: 9 }];
  const sort = down => ids(cachedItems(h.snapshot(rows), 'library', '', '', '', 'CommunityRating', down));
  check(() => {
    assert.deepEqual(sort(false), ['low', 'high', 'A', 'z']);
    assert.deepEqual(sort(true), ['high', 'low', 'A', 'z']);
  });
});

test('library derives the selected time once per visible work and skips other libraries', async check => {
  let reads = 0;
  const rows = Array.from({ length: 1000 }, (_, i) => ({ ...media(id(i)),
    get DateCreated() { reads++; return i % 2 ? '2026-01-01T01:00:00' : '2026-01-01T02:00:00Z'; }
  }));
  const snapshot = h.snapshot(rows, [h.library('lib')], [{ libraryId: 'lib', itemIds: ids(rows.slice(0, 900)) }]);
  const result = cachedItems(snapshot, 'library', '', 'lib', '', 'DateCreated', true);
  check(() => {
    assert.equal(reads, 900);
    assert.deepEqual(ids(result), Array.from({ length: 900 }, (_, i) => id((i % 450) * 2 + (i >= 450 ? 1 : 0))));
  });
});

for (const source of ['offline', 'fallback', 'online']) {
  test('library title order through actual page for ' + source, async check => {
    const c = client(), rows = mixed(), lib = { ...h.library('lib'), CollectionType: 'movies' };
    A.snapshot = h.snapshot(rows, [lib], [{ libraryId: 'lib', itemIds: ids(rows) }]);
    A.experience.update(s => { s.offline = source === 'offline'; });
    const p = h.page({ mode: 'library', tab: 2, sessionClient: c, locked: false, parentId: 'lib', collectionType: 'movies',
      librarySort: 'SortName', libraryDescending: true });
    f.provider(() => source === 'online' ? response(page(rows)) : response({}, 503));
    await p.load();
    check(() => {
      assert.equal(f.requests().length, source === 'offline' ? 0 : 1);
      assert.equal(p.usingCache, source !== 'online');
      assert.deepEqual(ids(p.items), source === 'online' ? ids(rows) : descending);
    });
  });
}

for (const mode of ['offline', 'fallback', 'online']) {
  for (const filter of ['', 'Episode']) {
    test('search card order for ' + mode + ' with ' + (filter || 'all types'), async check => {
      const c = client();
      network.NetworkPolicy.publish(new network.NetworkOptions());
      const types = ['Movie', 'Series', 'Episode'];
      const items = types.flatMap((Type, i) => ['Åland', 'Zurich', 'alpha', 'ALPHA'].map((name, j) =>
        ({ ...media(id(i * 10 + 4 - j)), Type, Name: 'River ' + name,
          ...(Type === 'Episode' ? { SeriesId: 'show', SeasonId: 'season' } : {}) })));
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
