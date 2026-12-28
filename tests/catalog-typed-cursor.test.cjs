// Versioned cursor/store contract, real isolated files and a real cold host process.
// Signatures here are explicit fixture digests; scanner/crypto/device acceptance is separate.
const assert = require('node:assert/strict'), fs = require('node:fs'), path = require('node:path');
const { spawnSync } = require('node:child_process');
const { setup, h, A, Store, P, RUN, NEXT, io } = require('./catalog-resume-fixture.cjs');
const { CatalogSyncState, typedCatalogSyncState, validCatalogSyncState: validState, validCatalogSyncPage: validPage,
  validCatalogSyncIndex: validIndex, advanceCatalogSync: advance, currentCatalogLibraryItems: currentItems } = h.load('utils/CatalogSync.ts');
const tests = [], test = (name, run) => tests.push([name, run]), clone = v => JSON.parse(JSON.stringify(v));
const id = n => n.toString(16).padStart(32, '0');
const dashed = n => { const s = id(n); return s.slice(0, 8) + '-' + s.slice(8, 12) + '-' + s.slice(12, 16) + '-' + s.slice(16, 20) + '-' + s.slice(20); };
const lib = (type = 'tvshows', n = 9000) => ({ Id: id(n), Name: 'Library', Type: 'CollectionFolder', CollectionType: type });
const movie = n => ({ Id: id(n), Name: 'Movie ' + n, Type: 'Movie' });
const series = n => ({ Id: id(n), Name: 'Series ' + n, Type: 'Series' });
const season = n => ({ Id: id(n), Name: 'Season ' + n, Type: 'Season', SeriesId: id(1) });
const episode = n => ({ Id: id(n), Name: 'Episode ' + n, Type: 'Episode', SeriesId: id(1), SeasonId: id(2) });
function state(libraries = [lib()]) {
  const s = typedCatalogSyncState('server_a'); s.requestId = RUN; s.phase = P.Running;
  s.requestedAt = 100; s.updatedAt = 100; s.initialized = true; s.libraries = libraries; return s;
}
function page(s, items, total = items.length) {
  return { version: 2, requestId: s.requestId, libraryIndex: s.libraryIndex, kindIndex: s.kindIndex,
    startIndex: s.offset, total, items, signatures: items.map(() => '1'.repeat(64)) };
}
function apply(s, items, total = items.length) {
  const p = page(s, items, total); assert.equal(validPage(p, s), true); advance(s, p, 200); assert.equal(validState(s, s.owner), true); return p;
}
function legacy() {
  const f = setup(); f.store.update(RUN, s => { s.initialized = true; s.libraries = [f.library()]; s.failures = 2; return true; });
  f.store.appendPage({ requestId: RUN, libraryIndex: 0, startIndex: 0, total: 201,
    items: Array.from({ length: 200 }, (_, n) => h.film('legacy-' + n)) }, 0, 150);
  const directory = path.join(f.local.directory, 'catalog-sync-' + RUN);
  fs.writeFileSync(path.join(directory, 'materialized.json'), '{"legacyCheckpoint":"retained"}');
  A.experience.update(next => { next.pending.push({ id: 'film', field: 'favorite', value: true, revision: 400, item: f.movie }); });
  const header = path.join(f.local.directory, 'catalog-sync.json'), experience = path.join(f.local.directory, 'experience.json');
  return { ...f, directory, typedDirectory: directory + '-typed-v2', header, experience,
    headerBytes: fs.readFileSync(header), intentBytes: fs.readFileSync(experience),
    old: f.store.snapshot(), payload: new Map(fs.readdirSync(directory).map(n => [n, fs.readFileSync(path.join(directory, n))])) };
}
function migrate(f, permit = () => true) {
  const lease = f.store.tryRun(); assert.ok(lease); try { return f.store.prepareTyped(RUN, 300, permit); } finally { lease.release(); }
}
function retained(f) {
  f.kept(); assert.deepEqual(fs.readFileSync(f.experience), f.intentBytes);
  for (const [n, bytes] of f.payload) assert.deepEqual(fs.readFileSync(path.join(f.directory, n)), bytes);
}
function initialize(f, libraries = [lib()]) { return f.store.update(RUN, s => { s.initialized = true; s.libraries = libraries; return true; }); }

test('typed cursor processes TV kinds in Series, Season, Episode order then advances the library', () => {
  const s = state([lib(), lib('movies', 9001)]); assert.equal(validState(s, s.owner), true);
  apply(s, [series(1)]); assert.equal(s.kindIndex, 1); assert.deepEqual(s.kindTotals, [1]); assert.equal(currentItems(s), 1);
  apply(s, [season(2)]); assert.equal(s.kindIndex, 2); assert.deepEqual(s.kindTotals, [1, 1]);
  apply(s, [episode(3)]); assert.equal(s.libraryIndex, 1); assert.equal(s.kindIndex, 0); assert.deepEqual(s.kindTotals, []); assert.deepEqual(s.libraryTotals, [3]);
  apply(s, [movie(4)]); assert.equal(s.libraryIndex, 2); assert.equal(s.processedItems, 4); assert.equal(s.pageCount, 4); assert.deepEqual(s.libraryTotals, [3, 1]);
});
test('100 item nonfinal pages retain one kind total and accept a short final page', () => {
  const s = state([lib('movies')]); apply(s, Array.from({ length: 100 }, (_, n) => movie(n + 1)), 101);
  assert.equal(s.offset, 100); assert.equal(s.total, 101); assert.deepEqual(s.kindTotals, [101]); assert.deepEqual(s.libraryTotals, []);
  assert.equal(validPage(page(s, [movie(101)], 102), s), false); apply(s, [movie(101)], 101);
  assert.equal(s.libraryIndex, 1); assert.equal(s.processedItems, 101); assert.deepEqual(s.libraryTotals, [101]);
});
test('empty TV kinds each count as confirmed pages without inventing media or skipping kinds', () => {
  const s = state(); apply(s, []); assert.equal(s.kindIndex, 1); apply(s, []); assert.equal(s.kindIndex, 2); apply(s, []);
  assert.equal(s.pageCount, 3); assert.equal(s.libraryIndex, 1); assert.equal(s.processedItems, 0); assert.deepEqual(s.libraryTotals, [0]);
});
const invalidPages = {
  missingVersion: p => { delete p.version; }, oldVersion: p => { p.version = 1; },
  missingKind: p => { delete p.kindIndex; }, wrongKindCursor: p => { p.kindIndex = 1; },
  missingDigests: p => { delete p.signatures; }, extraDigest: p => { p.signatures.push('2'.repeat(64)); },
  malformedDigest: p => { p.signatures[0] = 'x'.repeat(64); }, nonStringDigest: p => { p.signatures[0] = 42; },
  mixedKind: p => { p.items[0] = movie(1); }, opaqueId: p => { p.items[0].Id = 'opaque'; },
  shortNonfinal: p => { p.total = 2; }, oversized: p => { p.items = Array.from({ length: 101 }, (_, n) => series(n + 1)); p.total = 101; p.signatures = p.items.map(() => '1'.repeat(64)); },
  aliasDuplicate: p => { p.items = [series(1), { ...series(1), Id: dashed(1) }]; p.total = 2; p.signatures = ['1'.repeat(64), '2'.repeat(64)]; }
};
for (const [name, mutate] of Object.entries(invalidPages)) test('typed page rejects ' + name, () => {
  const s = state(), p = page(s, [series(1)]); mutate(p); assert.equal(validPage(p, s), false);
});
test('empty pages still require a real kind cursor, version and signature array', () => {
  const s = state(), p = page(s, []); p.kindIndex = undefined; assert.equal(validPage(p, s), false);
  p.kindIndex = 3; assert.equal(validPage(p, s), false);
});
test('typed child references require valid UUIDs even when legacy opaque parents were accepted', () => {
  const s = state(); apply(s, []); const p = page(s, [season(2)]); p.items[0].SeriesId = 'series'; assert.equal(validPage(p, s), false);
  apply(s, []); const e = page(s, [episode(3)]); e.items[0].SeasonId = 'season'; assert.equal(validPage(e, s), false);
});
for (const type of [undefined, '', 'Movies', 'boxsets']) test('typed tasks reject unsupported library type ' + String(type), () => {
  const library = lib(); library.CollectionType = type; assert.equal(validState(state([library]), 'server_a'), false);
});
test('typed task rejects aliased duplicate libraries and inconsistent kind counts', () => {
  assert.equal(validState(state([lib(), { ...lib(), Id: dashed(9000) }]), 'server_a'), false);
  const s = state(); apply(s, [series(1)]); const bad = clone(s); bad.kindTotals[0] = 2; assert.equal(validState(bad, bad.owner), false);
  bad.kindTotals = [1]; bad.kindIndex = 3; assert.equal(validState(bad, bad.owner), false);
});
test('legacy v1 fixtures retain their mixed-kind, short-page and opaque-ID format rules', () => {
  const s = new CatalogSyncState('server_a'); s.requestId = RUN; s.phase = P.Running; s.initialized = true; s.libraries = [h.library('legacy')];
  const p = { requestId: RUN, libraryIndex: 0, startIndex: 0, total: 2, items: [h.film('opaque')] };
  assert.equal(validPage(p, s), true); advance(s, p, 1); assert.equal(validState(s, s.owner), true); assert.equal(s.offset, 1);
  assert.equal(validPage({ ...p, version: 2, startIndex: 1 }, s), false);
});
test('legacy-to-typed migration keeps request ownership, retry history, healthy catalog, intent bytes and old payloads', () => {
  const f = legacy(), s = migrate(f); retained(f); assert.equal(s.version, 2); assert.equal(s.requestId, RUN); assert.equal(s.owner, f.old.owner);
  assert.equal(s.requestedAt, 100); assert.equal(s.updatedAt, 300); assert.equal(s.failures, 2); assert.equal(s.phase, 'running');
  assert.equal(s.initialized, false); assert.equal(s.pageCount, 0); assert.equal(s.processedItems, 0); assert.equal(s.kindIndex, 0); assert.deepEqual(s.kindTotals, []);
  assert.equal(f.store.readPage(s, 0), undefined); assert.equal(fs.existsSync(f.typedDirectory), false); assert.equal(f.store.readPage(f.old, 0).items.length, 200);
  const bytes = fs.readFileSync(f.header); f.store.prepareTyped(RUN, 301, () => true); assert.deepEqual(fs.readFileSync(f.header), bytes);
});
test('revoked permit inside the header lock prevents migration without touching legacy bytes', () => {
  const f = legacy(), open = io.openSync; let permit = true;
  io.openSync = (name, ...args) => { const file = open(name, ...args); if (name === path.join(f.local.directory, 'catalog-sync.lock')) permit = false; return file; };
  try { assert.equal(migrate(f, () => permit).version, 1); } finally { io.openSync = open; }
  assert.deepEqual(fs.readFileSync(f.header), f.headerBytes); retained(f);
});
for (const fault of ['open', 'partial', 'sync', 'rename']) test('migration header ' + fault + ' failure leaves legacy state resumable', () => {
  const f = legacy(), original = { open: io.openSync, write: io.writeSync, sync: io.fsyncSync, rename: io.renameSync }, targets = new Set();
  io.openSync = (name, ...args) => { if (name === f.header + '.tmp' && fault === 'open') throw Error('owned migration open'); const file = original.open(name, ...args); if (name === f.header + '.tmp') targets.add(file.fd); return file; };
  io.writeSync = (fd, ...args) => targets.has(fd) && fault === 'partial' ? 0 : original.write(fd, ...args);
  io.fsyncSync = fd => { if (targets.has(fd) && fault === 'sync') throw Error('owned migration fsync'); return original.sync(fd); };
  io.renameSync = (from, to) => { if (to === f.header && fault === 'rename') throw Error('owned migration rename'); return original.rename(from, to); };
  try { assert.throws(() => migrate(f), /catalog_sync_storage_failed/); } finally { Object.assign(io, { openSync: original.open, writeSync: original.write, fsyncSync: original.sync, renameSync: original.rename }); }
  assert.deepEqual(fs.readFileSync(f.header), f.headerBytes); retained(f); assert.equal(migrate(f).version, 2); retained(f);
});
for (const reason of ['cancel', 'new-request']) test('a late migration cannot change ' + reason, () => {
  const f = legacy(); f.store.cancel(RUN, 200); if (reason === 'new-request') f.store.request(NEXT, 201);
  const bytes = fs.readFileSync(f.header); migrate(f); assert.deepEqual(fs.readFileSync(f.header), bytes); retained(f);
});
test('typed index retains all current-library IDs across kind boundaries and rejects disguised duplicates', () => {
  const f = legacy(); migrate(f); let s = initialize(f); s = f.store.appendPage(page(s, [series(1)]), 0, 310);
  const index = f.store.readIndex(s); assert.equal(index.kindIndex, 1); assert.deepEqual(index.ids, [dashed(1)]); assert.equal(validIndex(index, s), true);
  assert.throws(() => f.store.appendPage(page(s, [{ ...season(2), Id: dashed(1) }]), 1, 311), /sync_incomplete/);
  s = f.store.appendPage(page(s, []), 1, 312); assert.deepEqual(f.store.readIndex(s).ids, [dashed(1)]);
  s = f.store.appendPage(page(s, [episode(3)]), 2, 313); assert.equal(s.libraryIndex, 1); assert.deepEqual(f.store.readIndex(s).ids, []); retained(f);
});
test('typed orphan page is recovered after a failed header rename without consuming any legacy page', () => {
  const f = legacy(); migrate(f); let s = initialize(f, [lib('movies')]); const before = fs.readFileSync(f.header), rename = io.renameSync;
  io.renameSync = (from, to) => { if (to === f.header) throw Error('owned typed header failure'); return rename(from, to); };
  try { assert.throws(() => f.store.appendPage(page(s, Array.from({ length: 100 }, (_, n) => movie(n + 1)), 101), 0, 310), /catalog_sync_storage_failed/); } finally { io.renameSync = rename; }
  assert.deepEqual(fs.readFileSync(f.header), before); const orphan = f.store.readPage(f.store.snapshot(), 0); assert.equal(orphan.items.length, 100);
  s = f.store.appendPage(orphan, 0, 311); assert.equal(s.offset, 100); assert.equal(f.store.readIndex(s).ids.length, 100); retained(f);
});
test('cold host process resumes the typed kind cursor and canonical index from actual files', () => {
  const f = legacy(); migrate(f); let s = initialize(f); s = f.store.appendPage(page(s, [series(1)]), 0, 310);
  const code = `const h=require('./tests/feature-regression.test.cjs');h.reset();h.context.filesDir=process.argv[1];const c=h.activate();const S=h.load('service/CatalogSyncStore.ets').CatalogSyncStore;const store=new S(h.context,c.session),s=store.snapshot();console.log(JSON.stringify({version:s.version,requestId:s.requestId,kind:s.kindIndex,offset:s.offset,ids:store.readIndex(s).ids}));`;
  const result = spawnSync(process.execPath, ['-e', code, h.context.filesDir], { cwd: path.resolve(__dirname, '..'), encoding: 'utf8' }); assert.equal(result.status, 0, result.stderr);
  const observed = JSON.parse(result.stdout.trim().split('\n').at(-1)); assert.deepEqual(observed, { version: 2, requestId: RUN, kind: 1, offset: 0, ids: [dashed(1)] }); retained(f);
});
test('terminal cleanup validates and removes both task formats while retaining media and user intents', () => {
  const f = legacy(); migrate(f); const s = initialize(f); f.store.appendPage(page(s, [series(1)]), 0, 310);
  const media = path.join(f.local.directory, 'owned-video.bin'); fs.writeFileSync(media, 'retained media'); f.store.cancel(RUN, 320);
  assert.equal(f.store.cleanup(RUN), true); assert.deepEqual(fs.readdirSync(f.directory), []); assert.deepEqual(fs.readdirSync(f.typedDirectory), []);
  assert.equal(fs.readFileSync(media, 'utf8'), 'retained media'); f.kept(); assert.deepEqual(fs.readFileSync(f.experience), f.intentBytes);
});
for (const format of ['legacy', 'typed']) test('unexpected ' + format + ' payload prevents deleting either task format', () => {
  const f = legacy(); migrate(f); const s = initialize(f); f.store.appendPage(page(s, [series(1)]), 0, 310);
  const p = path.join(format === 'legacy' ? f.directory : f.typedDirectory, 'unexpected.bin'); fs.writeFileSync(p, 'evidence'); f.store.cancel(RUN, 320);
  const typedBytes = fs.readFileSync(path.join(f.typedDirectory, 'page-0.json')); assert.throws(() => f.store.cleanup(RUN), /catalog_sync_storage_failed/);
  assert.deepEqual(fs.readFileSync(path.join(f.typedDirectory, 'page-0.json')), typedBytes); retained(f);
});
test('repair of a malformed typed header archives both formats without trusting its version field', () => {
  const f = legacy(); migrate(f); const s = initialize(f); f.store.appendPage(page(s, [series(1)]), 0, 310);
  const typedPayload = new Map(fs.readdirSync(f.typedDirectory).map(n => [n, fs.readFileSync(path.join(f.typedDirectory, n))]));
  const media = path.join(f.local.directory, 'owned-video.bin'); fs.writeFileSync(media, 'retained media');
  const raw = JSON.stringify({ ...f.store.snapshot(), kindIndex: 9 }); fs.writeFileSync(f.header, raw);
  const archive = '33333333-3333-4333-8333-333333333333'; f.store.repair(archive, f.store.repairToken(''));
  assert.equal(fs.readFileSync(f.header + '.corrupt-' + archive, 'utf8'), raw);
  for (const [n, bytes] of f.payload) assert.deepEqual(fs.readFileSync(path.join(f.directory + '.corrupt', n)), bytes);
  for (const [n, bytes] of typedPayload) assert.deepEqual(fs.readFileSync(path.join(f.typedDirectory + '.corrupt', n)), bytes);
  assert.deepEqual(fs.readdirSync(f.directory), []); assert.deepEqual(fs.readdirSync(f.typedDirectory), []);
  assert.equal(f.store.snapshot().phase, 'idle'); f.kept(); assert.deepEqual(fs.readFileSync(f.experience), f.intentBytes);
  assert.equal(fs.readFileSync(media, 'utf8'), 'retained media');
});
test('a failed second format archive retains the header and both payloads for explicit repair retry', () => {
  const f = legacy(); migrate(f); const s = initialize(f); f.store.appendPage(page(s, [series(1)]), 0, 310);
  const typedPayload = new Map(fs.readdirSync(f.typedDirectory).map(n => [n, fs.readFileSync(path.join(f.typedDirectory, n))]));
  const raw = JSON.stringify({ ...f.store.snapshot(), kindIndex: 9 }); fs.writeFileSync(f.header, raw);
  const archive = '33333333-3333-4333-8333-333333333333', token = f.store.repairToken(''), rename = io.renameSync;
  io.renameSync = (from, to) => { if (from === f.typedDirectory) throw Error('owned second archive failure'); return rename(from, to); };
  try { assert.throws(() => f.store.repair(archive, token), /catalog_sync_storage_failed/); } finally { io.renameSync = rename; }
  assert.equal(fs.readFileSync(f.header, 'utf8'), raw);
  for (const [n, bytes] of f.payload) assert.deepEqual(fs.readFileSync(path.join(f.directory + '.corrupt', n)), bytes);
  for (const [n, bytes] of typedPayload) assert.deepEqual(fs.readFileSync(path.join(f.typedDirectory, n)), bytes);
  f.store.repair(archive, token);
  for (const [n, bytes] of typedPayload) assert.deepEqual(fs.readFileSync(path.join(f.typedDirectory + '.corrupt', n)), bytes);
  assert.equal(f.store.snapshot().phase, 'idle'); f.kept(); assert.deepEqual(fs.readFileSync(f.experience), f.intentBytes);
});
test('missing typed index is a storage error rather than a fallback to the old200-page index', () => {
  const f = legacy(); migrate(f); const s = initialize(f); const current = f.store.appendPage(page(s, [series(1)]), 0, 310);
  fs.unlinkSync(path.join(f.typedDirectory, 'index-1.json')); assert.throws(() => f.store.readIndex(current), /catalog_sync_state_invalid/); retained(f);
});
if (require.main === module) (async () => {
  for (const [name, run] of tests) { h.reset(); await run(); console.log('PASS ' + name); }
  console.log(tests.length + ' typed catalog cursor regressions passed. Scanner integration, SDK crypto, device and real Jellyfin remain separate.');
})().catch(error => { console.error(error); process.exitCode = 1; });
module.exports = tests;
