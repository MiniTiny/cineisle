const assert = require('node:assert/strict'), fs = require('node:fs'), path = require('node:path'), crypto = require('node:crypto');
const h = require('./feature-regression.test.cjs');
const { DailyRewatchRandom, localRewatchEpochDay } = h.load('utils/DailyRewatchRandom.ts');
const { RewatchRules } = h.load('utils/RewatchRules.ts');
const reference = require('./fixtures/daily-rewatch-kotlin.json');
const tests = [], test = (name, action) => tests.push({ name, action });
const movie = id => ({ Id: String(id), Name: 'Movie ' + id, Type: 'Movie', UserData: { Played: true } });
test('reference is bound to actual pinned Kotlin execution and its independent oracle', () => {
  assert.equal(reference.origin.baseline, '225fba7cb5ad68865986a96e4b62d883c1d987a0');
  assert.equal(reference.origin.kotlinVersion, '1.9.22');
  assert.equal(reference.origin.stdlibSha256, '6abe146c27864138b874ccccfe5f534e3eb923c99a1b7b5d45494ee5694f3e0a');
  const source = fs.readFileSync(path.join(__dirname, 'fixtures/rewatch-kotlin/DailyRewatchOracle.java'));
  assert.equal(crypto.createHash('sha256').update(source).digest('hex'), reference.origin.oracleSourceSha256);
  assert.equal(reference.shuffle.length, 110); assert.equal(reference.bounded.length, 96); assert.equal(reference.calendar.length, 14);
});
for (const row of reference.shuffle) test(`fixed Kotlin shuffle day=${row.epochDay} size=${row.size}`, () => {
  const input = Array.from({ length: row.size }, (_, i) => movie(i)), before = JSON.stringify(input);
  const random = new DailyRewatchRandom(row.epochDay);
  const result = RewatchRules.selectWithIndex([], input, until => random.nextInt(until));
  assert.deepEqual(result.map(item => Number(item.Id)), row.order.slice(0, 15));
  assert.equal(JSON.stringify(input), before);
});
for (const row of reference.bounded) test(`fixed Kotlin bounded draws day=${row.epochDay} bound=${row.bound}`, () => {
  const random = new DailyRewatchRandom(row.epochDay);
  assert.deepEqual(row.values.map(() => random.nextInt(row.bound)), row.values);
});
for (const row of reference.calendar) test(`Java local calendar ${row.instant} ${row.zone}`, () => {
  const previous = process.env.TZ;
  try { process.env.TZ = row.zone; assert.equal(localRewatchEpochDay(new Date(row.epochMillis)), row.epochDay); }
  finally { if (previous === undefined) delete process.env.TZ; else process.env.TZ = previous; }
});
test('invalid clock seeds fail before a random stream is used', () => {
  for (const value of [NaN, Infinity, -Infinity, .5, Number.MAX_SAFE_INTEGER + 1, Number.MIN_SAFE_INTEGER - 1]) {
    assert.throws(() => new DailyRewatchRandom(value), /rewatch_clock_invalid/);
  }
});
test('invalid integer bounds cannot advance a valid seeded stream', () => {
  const random = new DailyRewatchRandom(20000);
  for (const value of [0, -1, .5, NaN, Infinity, 2147483648]) assert.throws(() => random.nextInt(value), /rewatch_random_range_invalid/);
  const expected = reference.bounded.find(row => row.epochDay === 20000 && row.bound === 3);
  assert.deepEqual(expected.values.map(() => random.nextInt(3)), expected.values);
});
test('invalid local dates are rejected explicitly', () => {
  for (const value of [new Date(NaN), new Date(8640000000000001)]) assert.throws(() => localRewatchEpochDay(value), /rewatch_clock_invalid/);
});
test('plugin priority is uncapped and never consumes a bounded draw', () => {
  const items = Array.from({ length: 43 }, (_, i) => movie(i));
  assert.deepEqual(RewatchRules.selectWithIndex(items, [movie('fallback')], () => { throw Error('unexpected fallback draw'); }), items);
});
(async () => {
  for (const t of tests) { await t.action(); console.log('PASS ' + t.name); }
  console.log(`${tests.length} daily rewatch rule tests passed. JVM references are independent; device and real-server acceptance are separate.`);
})().catch(error => { console.error(error); process.exitCode = 1; });
