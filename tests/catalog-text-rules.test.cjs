// Independent unmodified fixed-Android rules and API34/Kotlin1.9.22 runtime goldens.
// The typed construction below adapts fixture inputs; it does not supply expected rules.
const assert = require('node:assert/strict');
const fs = require('node:fs'), path = require('node:path'), os = require('node:os'), crypto = require('node:crypto');
const { spawnSync } = require('node:child_process');
const h = require('./feature-regression.test.cjs');
const input = require('./fixtures/catalog-text-input.json');
const reference = require('./fixtures/catalog-text-android.json');
const E = h.load('utils/Experience.ts'), text = h.load('utils/CatalogText.ts');
const tests = [], test = (name, run) => tests.push([name, run]);
const plain = value => JSON.parse(JSON.stringify(value));
const fromUnits = values => String.fromCharCode(...values);
const root = path.resolve(__dirname, '..');
const generator = path.join(root, 'scripts/generate-catalog-case-data.cjs');

test('favorite ties compare canonical UUID text in name, reverse and continuing order', () => {
  const first = 'abcdef01000000000000000000000001', second = 'B1234567-0000-0000-0000-000000000002';
  const items = [h.film(second), h.film(first), h.film('ABCDEF01-0000-0000-0000-000000000001')];
  items.forEach(item => { item.Name = 'Harbor'; });
  const filter = { category: '', query: '', genre: '', unwatched: false, order: 'name' };
  for (const order of ['name', 'nameDesc', 'continue']) {
    const result = E.filterFavorites(items, { ...filter, order });
    assert.deepEqual(result.map(item => item.Id), order === 'nameDesc' ? [second, first] : [first, second]);
    assert.equal(result.find(item => item.Id === first), items[1]);
  }
});

test('prepared favorites retain the first identity and independent per-category genre lists', () => {
  const { FavoriteIndex } = h.load('utils/FavoriteIndex.ts');
  const film = { ...h.film('a'), Genres: [' Drama ', 'Crime', 'crime'] };
  const show = { ...h.film('s'), Type: 'Series', Genres: ['drama'] };
  const episode = { ...h.film('e'), Type: 'Episode', Genres: ['Hidden'], SeriesName: 'Island' };
  const original = [film, show, { ...show, Id: 'a', Genres: ['Extra'] }, episode];
  const index = new FavoriteIndex(original);
  assert.deepEqual(['', 'Movie', 'Series', 'Episode'].map(type => index.count(type)), [3, 1, 1, 1]);
  index.genres('').push('not a genre');
  assert.deepEqual(index.genres(''), ['Crime', 'Drama']);
  assert.deepEqual(index.genres('Series'), ['drama']); assert.deepEqual(index.genres('Episode'), []);
  const filter = { category: '', query: '', genre: 'DRAMA', unwatched: false, order: 'name' };
  assert.deepEqual(index.filter(filter), [film, show]);
  assert.deepEqual(index.filter({ ...filter, genre: '', query: 'island' }), [episode]);
  assert.deepEqual(original.map(item => item.Id), ['a', 's', 'a', 'e']);
});

test('captured inputs are bound to actual independent Android output', () => {
  assert.equal(reference.api, 34); assert.equal(reference.kotlinVersion, '1.9.22');
  assert.equal(reference.cases.length, 127); assert.equal(input.cases.length, 127);
  assert.equal(crypto.createHash('sha256').update(fs.readFileSync(path.join(__dirname, 'fixtures/catalog-text-input.json'))).digest('hex'), reference.matrixSha256);
  assert.deepEqual(reference.foldValidationFailures, []);
});
test('generated data remains reproducible from the captured platform fixture', () => {
  const result = spawnSync(process.execPath, [generator, '--check'], { encoding: 'utf8' });
  assert.equal(result.status, 0, result.stdout + result.stderr);
});
for (const [label, corrupt] of [
  ['non-numeric canonical mapping', data => { data.bmpMapped[0][3] = '97'; }],
  ['invalid UTF16 output unit', data => { data.wholeStringLowerMappings[0][1] = [65536]; }],
  ['overlapping context ranges', data => { data.casedRanges[1][0] = data.casedRanges[0][1]; }]
]) test('generator rejects ' + label + ' before replacing output', () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'cineisle-catalog-data-'));
  try {
    const data = plain(reference); corrupt(data);
    const source = path.join(directory, 'input.json'), target = path.join(directory, 'output.ts');
    fs.writeFileSync(source, JSON.stringify(data)); fs.writeFileSync(target, 'preserved output');
    const result = spawnSync(process.execPath, [generator, source, target], { encoding: 'utf8' });
    assert.notEqual(result.status, 0); assert.equal(fs.readFileSync(target, 'utf8'), 'preserved output');
  } finally { fs.rmSync(directory, { recursive: true, force: true }); }
});
for (const [index, fixture] of input.cases.entries()) test('fixed Android catalog rules ' + fixture.id, () => {
  const expected = reference.cases[index]; assert.equal(expected.id, fixture.id);
  if (fixture.kind === 'favorites') {
    const items = E.filterFavorites(fixture.items, fixture.filter);
    assert.deepEqual(Array.from(items, item => item.Id), expected.ids);
    assert.deepEqual(Array.from(items, item => item.Name), expected.names);
    assert.deepEqual(Array.from(E.favoriteGenres(fixture.items, fixture.filter.category)), expected.genres);
  } else {
    const profiles = fixture.actors.map(actor => ({
      person: { Id: actor.id, Name: actor.name, Type: 'Actor' },
      works: Array.from({ length: actor.workCount }, (_, i) => ({ Id: String(i), Name: 'work', Type: 'Movie' })),
      watched: actor.watched, unplayed: actor.workCount - actor.watched, favorite: actor.favorite,
      playCount: actor.playCount, lastViewed: actor.lastViewed, followed: !!actor.followed, newCount: 0,
      tags: (actor.tags || []).map(key => ({ key, title: key, theme: false, works: [] }))
    }));
    const rows = E.sortActors(profiles, fixture.order, fixture.query || '', fixture.tag || '', !!fixture.followedOnly);
    assert.deepEqual(Array.from(rows, actor => actor.person.Id), expected.ids);
    assert.deepEqual(Array.from(rows, actor => actor.person.Name), expected.names);
  }
});
for (const [index, sample] of reference.wholeStringLowerSamples.entries()) {
  test('Android complete-string lowercase context ' + index, () => assert.equal(text.catalogLowercase(sample.source), sample.lower));
}
for (const [index, sample] of reference.numericContextLowerSamples.entries()) {
  test('Android numeric UTF16 lowercase context ' + index, () =>
    assert.equal(text.catalogLowercase(fromUnits(sample.sourceUnits)), fromUnits(sample.lowerUnits)));
}
for (const [code, units] of reference.wholeStringLowerMappings) {
  test('captured lowercase mapping ' + code, () => assert.equal(text.catalogLowercase(String.fromCodePoint(code)), fromUnits(units)));
}
for (const [code, , , folded] of reference.bmpMapped) {
  test('captured UTF16 ignoreCase key ' + code, () => assert.equal(text.catalogCaseKey(String.fromCharCode(code)), String.fromCharCode(folded)));
}
for (const [index, pair] of reference.casePairs.entries()) {
  test('captured actual String ignoreCase pair ' + index, () => assert.equal(text.catalogIgnoreCase(pair.left, pair.right), pair.equalIgnoringCase));
}
test('Kotlin whitespace trim keeps BOM and zero-width characters while removing its29 units', () => {
  for (const code of reference.kotlinWhitespaceCodeUnits) { assert.equal(text.catalogTrim(String.fromCharCode(code) + 'X' + String.fromCharCode(code)), 'X'); }
  assert.equal(text.catalogTrim('\uFEFFX\uFEFF'), '\uFEFFX\uFEFF');
  assert.equal(text.catalogTrim('\u200BX\u200B'), '\u200BX\u200B');
});
test('search uses whole-string lowercase for Favorites and UTF16 ignoreCase for Actors', () => {
  const item = { Id: 'iris', Name: 'Iris', Type: 'Movie' };
  assert.deepEqual(Array.from(E.filterFavorites([item], { category: '', genre: '', query: 'ı', order: 'name', unwatched: false })), []);
  const actor = { person: { Id: 'iris', Name: 'Iris', Type: 'Actor' }, works: [], watched: 0, unplayed: 0,
    favorite: 0, playCount: 0, lastViewed: 0, tags: [], followed: false, newCount: 0 };
  assert.deepEqual(Array.from(E.sortActors([actor], 'name', 'ı', '', false), row => row.person.Id), ['iris']);
});
test('actual Favorites complete refresh retains the chosen first genre and durable preferences', async () => {
  h.reset(); const client = h.activate('catalog-rule-owner');
  const { AppService: A } = h.load('service/AppService.ets');
  const { Favorites } = h.load('pages/Favorites.ets');
  const movie = (id, genre) => ({ ...h.film(id), Genres: [genre], UserData: { IsFavorite: true, Played: false } });
  let rows = [movie('one', 'Drama'), movie('crime', 'Crime')];
  A.snapshot = h.snapshot(plain(rows)); A.local.saveSnapshot(A.snapshot);
  A.experience.update(state => { state.favoriteGenre = 'Drama'; });
  const previous = A.allItems;
  A.allItems = async (_query, progress) => { progress?.(plain(rows)); return plain(rows); };
  try {
    const view = new Favorites(); view.client = client; view.visible = true; view.genre = 'Drama';
    await view.refresh(); assert.equal(view.genre, 'Drama');
    assert.deepEqual(Array.from(view.visibleItems, item => item.Id), ['one']);
    view.selected = ['one']; rows = [...rows, movie('two', 'DRAMA')];
    await view.refresh(); assert.equal(view.preview, false); assert.equal(view.genre, 'Drama');
    assert.deepEqual(Array.from(view.visibleItems, item => item.Id), ['one', 'two']);
    assert.deepEqual(Array.from(view.selected), ['one']);
    assert.deepEqual(Array.from(view.genres), ['Crime', 'Drama']);
    assert.equal(A.snapshot.items.length, 3);
    const saved = JSON.parse(fs.readFileSync(path.join(A.local.directory, 'experience.json'), 'utf8'));
    assert.equal(saved.favoriteGenre, 'Drama'); assert.equal(saved.favoriteOrder, 'name');
    assert.equal(E.validExperience(saved), true);
  } finally { A.allItems = previous; }
});

(async () => {
  for (const [name, run] of tests) { await run(); console.log('PASS ' + name); }
  console.log(`${tests.length} catalog text regressions passed. Native pages, large catalogs and real Jellyfin remain separate acceptance.`);
})().catch(error => { console.error(error); process.exitCode = 1; });
