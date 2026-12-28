// The input is captured Android API34/Kotlin1.9.22 output, not host Unicode data.
const fs = require('node:fs'), path = require('node:path'), crypto = require('node:crypto');
const assert = require('node:assert/strict');
const root = path.resolve(__dirname, '..');
const args = process.argv.slice(2), check = args.includes('--check');
const paths = args.filter(value => value !== '--check');
assert.ok(paths.length === 0 || paths.length === 2, 'Pass optional input/output paths and --check');
const input = paths[0] || path.join(root, 'tests/fixtures/catalog-text-android.json');
const output = paths[1] || path.join(root, 'entry/src/main/ets/utils/CatalogCaseData.ts');
const bytes = fs.readFileSync(input), data = JSON.parse(bytes);
assert.equal(data.api, 34); assert.equal(data.kotlinVersion, '1.9.22');
assert.equal(data.codePointValuesVisited, 1114112);
const unit = value => Number.isInteger(value) && value >= 0 && value <= 65535;
const point = value => Number.isInteger(value) && value >= 0 && value <= 0x10FFFF;
assert.equal(data.bmpMapped.length, 2359);
let previous = -1;
for (const row of data.bmpMapped) {
  assert.ok(Array.isArray(row) && row.length === 7 && row.slice(0, 4).every(unit) &&
    row.slice(4).every(value => typeof value === 'boolean') && row[0] > previous);
  previous = row[0];
}
assert.equal(data.wholeStringLowerMappings.length, 1433); previous = -1;
for (const row of data.wholeStringLowerMappings) {
  assert.ok(Array.isArray(row) && row.length === 2 && point(row[0]) && row[0] > previous);
  assert.ok(Array.isArray(row[1]) && row[1].length > 0 && row[1].length <= 2 && row[1].every(unit));
  previous = row[0];
}
for (const key of ['casedRanges', 'caseIgnorableRanges', 'javaCasedBmpRanges']) {
  assert.ok(Array.isArray(data[key]) && data[key].length > 0); previous = -1;
  for (const row of data[key]) {
    assert.ok(Array.isArray(row) && row.length === 2 && row.every(point) && row[0] <= row[1] && row[0] > previous);
    if (key === 'javaCasedBmpRanges') { assert.ok(row.every(unit)); }
    previous = row[1];
  }
}
assert.equal(data.kotlinWhitespaceCodeUnits.length, 29);
assert.ok(data.kotlinWhitespaceCodeUnits.every((value, index, values) => unit(value) && (index === 0 || value > values[index - 1])));
const fold = data.bmpMapped.filter(row => row[0] !== row[3]).flatMap(row => [row[0], row[3]]);
assert.equal(fold.length, 2392);
const flattened = rows => rows.flatMap(row => row);
const numeric = values => Array.from({ length: Math.ceil(values.length / 16) }, (_, index) =>
  '    ' + values.slice(index * 16, index * 16 + 16).join(', ')).join(',\n');
const lower = data.wholeStringLowerMappings.map(([code, units]) =>
  '    new CatalogLowerMapping(' + code + ', ' + JSON.stringify(String.fromCharCode(...units)) + ')').join(',\n');
const digest = crypto.createHash('sha256').update(bytes).digest('hex');
const result = `// Generated from independent fixed Android API34/Kotlin1.9.22 data. Do not edit by hand.\n// Input SHA256: ${digest}\nexport class CatalogLowerMapping {\n  readonly code: number;\n  readonly value: string;\n  constructor(code: number, value: string) { this.code = code; this.value = value; }\n}\nexport class CatalogCaseData {\n  static readonly simpleCasePairs: number[] = [\n${numeric(fold)}\n  ];\n  static readonly lowerMappings: CatalogLowerMapping[] = [\n${lower}\n  ];\n  static readonly casedRanges: number[] = [\n${numeric(flattened(data.casedRanges))}\n  ];\n  static readonly ignorableRanges: number[] = [\n${numeric(flattened(data.caseIgnorableRanges))}\n  ];\n  static readonly javaCasedRanges: number[] = [\n${numeric(flattened(data.javaCasedBmpRanges))}\n  ];\n  static readonly whitespace: number[] = [\n${numeric(data.kotlinWhitespaceCodeUnits)}\n  ];\n}\n`;
if (check) {
  assert.equal(fs.readFileSync(output, 'utf8'), result, 'Catalog case data differs from independent captured input; regenerate it');
  console.log('Catalog case data matches independent Android input.');
} else {
  fs.mkdirSync(path.dirname(output), { recursive: true });
  fs.writeFileSync(output, result);
  console.log('Generated fixed catalog case data.');
}
