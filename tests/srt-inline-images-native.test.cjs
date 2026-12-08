const assert = require('node:assert/strict');
const { native, cleanup } = require('./native-entry-build.cjs').build();
const run = (text = '\uFFFC', image = true) => ({ text, image, family: 'sans-serif', size: 100,
  baseline: 0, color: 0xFFFFFFFF, bold: false, italic: false, underline: false, strike: false });
const request = (runs = [run()], imageSizePx = 70) => ({ width: 1000, maxLines: 8, intrinsic: false,
  runs, shadows: [], imageSizePx });
const tests = [], test = (name, fn) => tests.push([name, fn]);
const accepted = value => assert.rejects(native.renderCaption(value), /caption_native_unavailable/);
test('old and literal marker requests remain accepted without any image fields', async () => {
  const plain = request([run('\uFFFC', false)]); plain.runs[0].image = undefined; plain.imageSizePx = undefined;
  await accepted(plain); delete plain.imageSizePx; delete plain.runs[0].image; await accepted(plain);
  await accepted(request([run('normal', false)]));
});
test('valid replacements and mixed literal text reach the async boundary unchanged', async () => {
  await accepted(request()); await accepted(request([run('\uFFFC\uFFFC')]));
  await accepted(request([run('😀\uFFFC', false), run(), run('עברית', false)]));
  for (const size of [0.01, 70, 8192]) await accepted(request([run()], size));
});
test('malformed image flags,text and missing size fail synchronously in the actual N-API callback', () => {
  for (const flag of [null, 0, 1, 'true', {}, []]) assert.throws(() => native.renderCaption(request([run('\uFFFC', flag)])), /caption_argument_invalid/);
  for (const text of ['', 'A', '\uFFFCx', 'x\uFFFC', '\uFFFD', '😀']) assert.throws(() => native.renderCaption(request([run(text)])), /caption_argument_invalid/);
  const missing = request(); delete missing.imageSizePx;
  assert.throws(() => native.renderCaption(missing), /caption_argument_invalid/);
});
test('image size is finite,positive and within the existing native geometry bound', () => {
  for (const size of [null, true, '70', 0, -1, 0.009, 8193, NaN, Infinity, -Infinity]) {
    assert.throws(() => native.renderCaption(request([run()], size)), /caption_argument_invalid/);
  }
});
test('replacement allocation bounds apply across merged and separate runs', async () => {
  for (const count of [16383, 16384]) await accepted(request([run('\uFFFC'.repeat(count))]));
  assert.throws(() => native.renderCaption(request([run('\uFFFC'.repeat(16385))])), /caption_argument_invalid/);
  await accepted(request([run('\uFFFC'.repeat(8192)), run('\uFFFC'.repeat(8192))]));
  assert.throws(() => native.renderCaption(request([run('\uFFFC'.repeat(8192)), run('\uFFFC'.repeat(8193))])), /caption_argument_invalid/);
});
test('image paragraphs honor the public SDK positive font-size contract before placeholder layout', async () => {
  const layout = require('./native-entry-build.cjs').build({ captionLayout: true });
  try {
    await assert.rejects(layout.native.renderCaption(request()), /caption_fixture_positive_default_font/);
  } finally { layout.cleanup(); }
});
(async () => {
  try { for (const [name, fn] of tests) { await fn(); console.log('PASS ' + name); }
    console.log(`${tests.length} SRT inline image native input regressions passed. Drawing is fail-fast and unexecuted in this host fixture.`);
  } finally { cleanup(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
