const assert = require('node:assert/strict');
const fs = require('node:fs');
const crypto = require('node:crypto');
const h = require('./feature-regression.test.cjs');
const { parseWebVtt } = h.load('utils/WebVtt.ts');
const { subtitleContentAt } = h.load('utils/Playback.ts');
const { subtitleDecimalDigit } = h.load('utils/SubtitleDecimalDigit.ts');
const fixture = JSON.parse(fs.readFileSync('tests/fixtures/webvtt-numeric-android.json'));
const tests = [], test = (name, run) => tests.push([name, run]);
const cue = settings => parseWebVtt(`WEBVTT\n\n00:00:01.000 --> 00:00:09.000 ${settings}\nNumeric fixture\n`)[0].placement.webvtt;

test('numeric corpus retains independent native package, input and platform identities', () => {
  assert.equal(fixture.schema, 'cineisle.webvtt-numeric-reference.v1');
  assert.equal(fixture.androidBaseline, '225fba7cb5ad68865986a96e4b62d883c1d987a0');
  assert.equal(fixture.androidApi, 34); assert.equal(fixture.media3Version, '1.2.1');
  assert.equal(fixture.cases.length, 345); assert.equal(fixture.references.length, 2);
  for (const ref of fixture.references) for (const value of Object.values(ref)) assert.match(value, /^[0-9a-f]{64}$/);
  assert.equal(new Set(fixture.cases.map(row => row.documentSha256)).size, 345);
  for (const row of fixture.cases) assert.equal(crypto.createHash('sha256').update(row.document).digest('hex'), row.documentSha256, row.id);
});
test('decimal lookup matches exhaustive independent Android BMP classification', () => {
  assert.equal(fixture.decimalDigits.length, 370);
  const expected = new Map(fixture.decimalDigits);
  for (let code = 0; code <= 0xFFFF; ++code) assert.equal(subtitleDecimalDigit(code), expected.get(code) ?? -1, String(code));
  for (const code of [-1, 0x10000, 0x1D7CE, 48.5, NaN, Infinity]) assert.equal(subtitleDecimalDigit(code), -1);
});
test('independent Android whitespace classification includes NEL and excludes BOM', () => {
  assert.equal(fixture.patternWhitespace.length, 25);
  assert.ok(fixture.patternWhitespace.includes(0x85)); assert.ok(fixture.patternWhitespace.includes(0xA0));
  for (const code of [0x180E, 0x200B, 0xFEFF]) assert.ok(!fixture.patternWhitespace.includes(code));
});
for (const row of fixture.cases) test('native numeric cue metadata: ' + row.id, () => {
  assert.equal(row.outcome, 'parsed');
  const cues = parseWebVtt(row.document);
  if (!row.groups.length) { assert.equal(cues.length, 0, row.id); return; }
  for (const group of row.groups) {
    assert.ok(group.durationUs > 0);
    const position = (group.startTimeUs + group.durationUs / 2) / 1000;
    const actual = subtitleContentAt(cues, position).positioned;
    assert.equal(actual.length, group.cues.length, row.id);
    group.cues.forEach((expected, index) => {
      const value = actual[index]; assert.equal(value.text, expected.text, row.id);
      for (const key of ['line', 'position', 'size']) {
        // Android JSONObject serializes Float with a shorter decimal spelling.
        // Compare its recovered binary32 value; JSON does not retain signed zero.
        assert.ok(Math.fround(value.webvtt[key]) === Math.fround(expected[key]), `${row.id}.${key}: ${value.webvtt[key]} / ${expected[key]}`);
      }
      for (const key of ['lineType', 'lineAnchor', 'positionAnchor', 'verticalType']) assert.equal(value.webvtt[key], expected[key], `${row.id}.${key}`);
      assert.equal(value.webvtt.alignment, { ALIGN_NORMAL: 'start', ALIGN_CENTER: 'center', ALIGN_OPPOSITE: 'end' }[expected.textAlignment]);
    });
  }
});
test('unsafe integer timestamps and nonfinite percentages keep the existing guards', () => {
  for (const value of ['9007199254740992', '٩٠٠٧١٩٩٢٥٤٧٤٠٩٩٢']) {
    assert.equal(parseWebVtt(`WEBVTT\n\n${value} --> 999999999999999999999999\nUnsafe\n`).length, 0);
  }
  for (const value of ['Infinity', 'NaN', '1e1000', '0x1p1000']) assert.equal(cue('position:' + value + '%').position, 0.5, value);
});
test('long hexadecimal and decimal input scans stay bounded without dropping valid zeroes', () => {
  const started = performance.now();
  assert.equal(cue('position:0x' + '0'.repeat(100000) + 'p1%').position, 0);
  assert.equal(cue('position:0x' + 'a'.repeat(100000) + '%').position, 0.5);
  const cues = parseWebVtt('WEBVTT\n\n00:00:' + '٠'.repeat(100000) + '١.000 --> 00:00:09.000\nZeroes\n');
  assert.equal(cues[0].start, 1000); assert.ok(performance.now() - started < 1500);
});
for (const [name, run] of tests) { run(); console.log('PASS ' + name); }
console.log(`${tests.length} WebVTT numeric regressions passed. Native Harmony glyph placement, real Jellyfin and physical devices remain separate.`);
