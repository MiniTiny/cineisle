// Actual fixed SDK output is captured independently; no Android/JVM code runs in the product.
const assert = require('node:assert/strict'), path = require('node:path'), { spawnSync } = require('node:child_process');
const h = require('./feature-regression.test.cjs');
const fixture = require('./fixtures/catalog-dto-sdk.json');
const { CatalogDtoWire } = h.load('api/CatalogDtoWire.ts'), { CatalogDtoDate } = h.load('api/CatalogDtoDate.ts');
const { CatalogWireJson } = h.load('api/CatalogWireJson.ts');
const formatters = new Map(), codecs = new Map();
// Explicit Node ICU adapter for pure calendar tests. Harmony i18n/device acceptance stays separate.
function offsetAt(zone, instant) {
  try {
    if (!formatters.has(zone)) formatters.set(zone, new Intl.DateTimeFormat('en', { timeZone: zone, timeZoneName: 'longOffset' }));
    const name = formatters.get(zone).formatToParts(instant).find(part => part.type === 'timeZoneName').value;
    if (name === 'GMT' || name === 'UTC') return 0;
    const parts = /^GMT([+-])(\d{2}):(\d{2})(?::(\d{2}))?$/.exec(name); assert.ok(parts, name);
    return (parts[1] === '-' ? -1 : 1) * (Number(parts[2]) * 3600 + Number(parts[3]) * 60 + Number(parts[4] || 0)) * 1000;
  } catch (error) { if (error instanceof RangeError) return undefined; throw error; }
}
function codec(zone = 'UTC') { if (!codecs.has(zone)) codecs.set(zone, new CatalogDtoWire(new CatalogDtoDate(zone, offsetAt))); return codecs.get(zone); }
const tests = [], test = (name, run) => tests.push([name, run]);
let observedSdkCases = 0;
function compare(row, zone) {
  let actual, error; try { actual = codec(zone).item(row.raw); } catch (failure) { error = failure; }
  assert.equal(!!actual, row.expected.accepted, row.id + ' acceptance: ' + (error?.message || 'accepted'));
  if (row.expected.accepted) {
    const expected = JSON.parse(row.expected.payload), got = JSON.parse(actual.payload);
    // A captured Java Float spelling denotes its32-bit value, which is exact in a JavaScript Number.
    if (expected.CommunityRating !== undefined) expected.CommunityRating = new Float32Array([expected.CommunityRating])[0];
    assert.deepEqual(got, expected, row.id);
    const exactLong = /"RunTimeTicks":(-?\d+)/.exec(row.expected.payload);
    if (exactLong) assert.equal(/"RunTimeTicks":(-?\d+)/.exec(actual.payload)?.[1], exactLong[1], row.id + ' exact64-bit value');
  }
  ++observedSdkCases;
}
for (const zone of ['UTC', 'Asia/Shanghai', 'America/New_York']) test('fixed SDK scalar decoding and calendar rules in ' + zone, () => {
  for (const row of fixture.scalars.filter(row => row.zone === zone)) compare(row, zone);
});
test('fixed JVM Float/Double midpoint, subnormal, overflow and Long scientific boundaries', () => {
  for (const row of fixture.numericBoundaries) compare(row, 'UTC');
});
const inputById = new Map(fixture.models.map(row => [row.id, row]));
const names = [...new Set(fixture.fieldMutations.map(row => row.model))];
for (const model of names) {
  test('all captured fields decode with fixed SDK values: ' + model, () => {
    for (const row of fixture.models.filter(row => row.id.startsWith(model + '.'))) compare(row, 'UTC');
  });
  test('every known field participates in the signature: ' + model, () => {
    for (const row of fixture.fieldMutations.filter(row => row.model === model)) {
      const before = codec().item(inputById.get(row.before).raw), after = codec().item(inputById.get(row.after).raw);
      assert.notEqual(before.fingerprintInput, after.fingerprintInput, row.field); ++observedSdkCases;
    }
  });
}
for (const pair of fixture.pairs) test('original DTO change relation: ' + pair.id, () => {
  const left = codec().item(JSON.stringify(pair.left)), right = codec().item(JSON.stringify(pair.right));
  assert.equal(left.fingerprintInput === right.fingerprintInput, pair.expectedSame); ++observedSdkCases;
});
const base = '{"Id":"00000000000000000000000000000001","Type":"Movie"}';
test('unknown fields are ignored before numeric validation without changing known DTO values', () => {
  const other = base.slice(0, -1) + ',"Unmapped":{"huge":999999999999999999999999999999999999999,"special":NaN}}';
  assert.equal(codec().item(other).fingerprintInput, codec().item(base).fingerprintInput);
});
test('property order is canonical but ordered map entries and array order remain meaningful', () => {
  const a = base.slice(0, -1) + ',"ProviderIds":{"2":"two","1":"one"},"Genres":["A","B"]}';
  const b = base.slice(0, -1) + ',"ProviderIds":{"1":"one","2":"two"},"Genres":["A","B"]}';
  const c = a.replace('["A","B"]', '["B","A"]'); assert.notEqual(codec().item(a).fingerprintInput, codec().item(b).fingerprintInput); assert.notEqual(codec().item(a).fingerprintInput, codec().item(c).fingerprintInput);
});
test('lossless parsing preserves64-bit numbers, escaped strings, duplicate last values and prototype-like keys', () => {
  const raw = '{"n":9223372036854775807,"s":"quote \\\" and \\\\ slash","n":9223372036854775806,"__proto__":{"safe":true}}';
  const value = new CatalogWireJson(raw).parse(); assert.equal(value.members.get('n').text, '9223372036854775806'); assert.equal(value.members.get('s').text, JSON.parse(raw).s); assert.equal(value.members.get('__proto__').members.get('safe').text, 'true'); assert.equal({}.safe, undefined);
});
test('invalid JSON structures and unquoted names are rejected', () => {
  for (const raw of ['', '[1,]', '{"a":}', '{a:1}', '{"a":1,}', 'null trailing', '{"s":"bad\nline"}', '01', '1.']) assert.throws(() => new CatalogWireJson(raw).parse(), /api_response_invalid/);
});
test('raw input retains the existing128-level JSON nesting budget even for unknown fields', () => {
  const value = count => base.slice(0, -1) + ',"Unknown":' + '['.repeat(count) + '0' + ']'.repeat(count) + '}';
  assert.equal(codec().item(value(127)).fingerprintInput, codec().item(base).fingerprintInput); assert.throws(() => codec().item(value(128)), /api_response_invalid/);
});
test('query DTO requires both SDK integer headers and rejects malformed known metadata', () => {
  for (const raw of ['{"Items":[]}', '{"Items":[],"TotalRecordCount":0}', '{"Items":[],"StartIndex":0}', '{"Items":[],"TotalRecordCount":null,"StartIndex":0}', '{"Items":[null],"TotalRecordCount":1,"StartIndex":0}']) assert.throws(() => codec().page(raw));
});
test('query DTO preserves typed item order and nullable absent item collections', () => {
  const page = codec().page('{"TotalRecordCount":1,"StartIndex":100,"Items":[' + base + ']}');
  assert.equal(page.total, 1); assert.equal(page.start, 100); assert.equal(page.items[0].id, '00000000-0000-0000-0000-000000000001'); assert.deepEqual(codec().page('{"TotalRecordCount":0,"StartIndex":0}').items, []);
});
test('a failed system timezone lookup is observable rather than a successful fabricated date', () => {
  const value = new CatalogDtoWire(new CatalogDtoDate('missing-zone', () => undefined)); assert.throws(() => value.item(base.slice(0, -1) + ',"DateCreated":"2026-01-01T00:00:00Z"}'));
});
test('domain timestamps retain decoded LocalDateTime before SDK encoding applies a timezone gap', () => {
  for (const row of fixture.localDates) {
    const value = codec('America/New_York').item(row.raw), domain = JSON.parse(value.domainPayload);
    assert.equal(domain.DateCreated, row.expectedLocalUtc, row.id);
    if (row.expectedUtcMillis !== undefined && row.expectedUtcMillis !== null && Number.isFinite(Date.parse(row.expectedLocalUtc))) assert.equal(Date.parse(domain.DateCreated), row.expectedUtcMillis);
  }
});
test('a DST-gap signature collision does not overwrite the original business timestamp', () => {
  const before = codec('America/New_York').item(fixture.localDates.find(row => row.id === 'date-gap-before').raw);
  const after = codec('America/New_York').item(fixture.localDates.find(row => row.id === 'date-gap-after').raw);
  assert.equal(before.fingerprintInput, after.fingerprintInput);
  assert.equal(JSON.parse(before.domainPayload).DateCreated, '2026-03-08T02:30:00Z');
  assert.equal(JSON.parse(after.domainPayload).DateCreated, '2026-03-08T03:30:00Z');
});
test('generated catalog schema matches the pinned independent descriptor input', () => {
  const result = spawnSync(process.execPath, [path.join(__dirname, '../scripts/generate-catalog-dto-schema.cjs'), '--check'], { encoding: 'utf8' }); assert.equal(result.status, 0, result.stdout + result.stderr);
});
if (require.main === module) (async () => {
  for (const [name, run] of tests) { await run(); console.log('PASS ' + name); }
  assert.equal(observedSdkCases, 835);
  console.log(tests.length + ' catalog DTO wire regressions passed.835 independently captured SDK observations; Node ICU adapter, SDK compile and native runtime remain distinct.');
})().catch(error => { console.error(error); process.exitCode = 1; });
module.exports = tests;
