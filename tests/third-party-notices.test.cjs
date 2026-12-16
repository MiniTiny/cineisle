// Product catalogue/reader against an explicit SDK raw-resource fixture; no HAP/OS claim.
const assert = require('node:assert/strict'), fs = require('node:fs'), path = require('node:path'), vm = require('node:vm');
const ts = require(path.join(require('./deveco-runtime.cjs').contents, 'tools/hvigor/hvigor/node_modules/typescript'));
const cache = new Map();
function load(file) {
  if (cache.has(file)) return cache.get(file).exports;
  const m = { exports: {} }; cache.set(file, m);
  const js = ts.transpileModule(fs.readFileSync(file, 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, esModuleInterop: true, target: ts.ScriptTarget.ES2020 } }).outputText;
  vm.runInNewContext(js, { module: m, exports: m.exports, require(id) {
    if (id === '@ohos.util') return { TextDecoder: class extends TextDecoder { decodeToString(value) { return this.decode(value); } } };
    assert.ok(id.startsWith('.'), id); const stem = path.resolve(path.dirname(file), id);
    return load(fs.existsSync(stem + '.ts') ? stem + '.ts' : stem + '.ets');
  } }); return m.exports;
}
const model = load(path.resolve('entry/src/main/ets/utils/ThirdPartyNotices.ts'));
const { ThirdPartyNotices: service } = load(path.resolve('entry/src/main/ets/service/ThirdPartyNotices.ets'));
const file = (name = 'ass/LICENSE', bytes = 1) => ({ path: name, bytes, sha256: '0'.repeat(64) });
const index = files => JSON.stringify({ schema: 1, files });
function manager(data) { const calls = []; return { calls, async getRawFileContent(name) { calls.push(name); if (!(name in data)) throw Error('SDK raw resource missing'); return data[name]; } }; }
const tests = [], test = (name, fn) => tests.push([name, fn]);
test('catalogue loads records only from the bundled index without a directory or network lookup', async () => {
  const r = manager({ 'third_party/notices.json': Buffer.from(index([file()])) });
  assert.deepEqual(JSON.parse(JSON.stringify(await service.catalogue(r))), [file()]); assert.deepEqual(r.calls, ['third_party/notices.json']);
});
test('all four packaged notice namespaces can be read without exposing adjacent artwork', async () => {
  const text = 'Full original notice\n', bytes = Buffer.from(text), paths = ['ass/LICENSE', 'mpv/NOTICE.txt', 'srt/notice.txt', 'webvtt/notice.txt'];
  for (const path of paths) { const r = manager({ ['third_party/' + path]: bytes }); assert.equal((await service.read(r, file(path, bytes.length))).join(''), text); }
});
for (const name of ['/ass/LICENSE', 'ass/../secret', 'mpv//NOTICE', 'mpv/./NOTICE', 'http://one/LICENSE', 'ass/a\\b', 'other/LICENSE', 'mpv/sources.json', 'mpv/patches/source.patch', 'ass/notice\u0000', 'ass/../', 'ass/', 'srt/unknown_image.png', 'webvtt/source.json']) test('reject unsafe or non-notice path: ' + JSON.stringify(name), async () => {
  const r = manager({}); await assert.rejects(service.read(r, file(name)), /third_party_unavailable/); assert.deepEqual(r.calls, []);
});
for (const bytes of [0, -1, 1.5, NaN, Infinity, '1', null, 2097153]) test('reject invalid declared notice bytes before reading: ' + bytes, async () => {
  const r = manager({}); await assert.rejects(service.read(r, file('ass/LICENSE', bytes)), /third_party_unavailable/); assert.deepEqual(r.calls, []);
});
test('path length has independent 239/240/241 code-unit expectations', () => {
  for (const length of [239, 240, 241]) assert.equal(model.validNoticeRecord(file('ass/' + 'a'.repeat(length - 4))), length <= 240);
});
test('record shape and lowercase full SHA256 identity are validated', () => {
  for (const value of [null, {}, { ...file(), sha256: 'a'.repeat(63) }, { ...file(), sha256: 'A'.repeat(64) }, { ...file(), extra: true }]) assert.equal(model.validNoticeRecord(value), false);
});
for (const size of [511, 512, 513]) test('catalogue independently bounds file count at ' + size, () => {
  const raw = index(Array.from({ length: size }, (_, n) => file('ass/LICENSE-' + n)));
  if (size > 512) assert.throws(() => model.decodeNoticeCatalogue(raw)); else assert.equal(model.decodeNoticeCatalogue(raw).length, size);
});
test('catalogue rejects empty, duplicate, unknown-schema and malformed structures', () => {
  for (const raw of ['null', '[]', '{}', '{', index([]), index([file(), file()]), JSON.stringify({ schema: 2, files: [file()] }), JSON.stringify({ schema: 1, files: [file()], extra: true })]) assert.throws(() => model.decodeNoticeCatalogue(raw));
});
test('catalogue total budget accepts exactly 32MiB and rejects one more byte', () => {
  const records = Array.from({ length: 16 }, (_, n) => file('mpv/LICENSE-' + n, 2097152));
  assert.equal(model.decodeNoticeCatalogue(index(records)).length, 16);
  assert.throws(() => model.decodeNoticeCatalogue(index([...records, file('mpv/extra')])));
});
for (const length of [262143, 262144, 262145]) test('SDK index byte admission at ' + length, async () => {
  const bytes = Buffer.alloc(length, 32); Buffer.from(index([file()])).copy(bytes);
  const r = manager({ 'third_party/notices.json': bytes });
  if (length > 262144) await assert.rejects(service.catalogue(r), /third_party_unavailable/); else assert.equal((await service.catalogue(r)).length, 1);
});
test('missing, invalid UTF8 and malformed index resources remain visible failures', async () => {
  for (const data of [{}, { 'third_party/notices.json': Buffer.from([0xff]) }, { 'third_party/notices.json': Buffer.from('{}') }]) await assert.rejects(service.catalogue(manager(data)), /third_party_unavailable/);
});
test('the reader preserves original whitespace and Unicode through complete ordered pages', async () => {
  const value = '  Header\r\n' + 'Licensed ä漢😀\n'.repeat(1800) + '\r\nEND  \n', data = Buffer.from(value);
  const r = manager({ 'third_party/ass/LICENSE': data }), pages = await service.read(r, file('ass/LICENSE', data.length));
  assert.equal(pages.join(''), value); assert.ok(pages.length > 1); assert.ok(pages.every(p => p.length <= 8192)); assert.deepEqual(r.calls, ['third_party/ass/LICENSE']);
});
for (const value of ['a'.repeat(8191) + '😀end', 'b'.repeat(8191) + '\r\nend', 'c'.repeat(8192) + 'end']) test('page boundary preserves pair or line sequence: ' + JSON.stringify(value.slice(-7)), () => {
  const pages = model.noticePages(value); assert.equal(pages.join(''), value); assert.equal(pages.length, 2);
  assert.ok(!/[\ud800-\udbff]$/.test(pages[0])); assert.ok(!pages[0].endsWith('\r'));
});
for (const size of [2097151, 2097152, 2097153]) test('decoded text budget is independent and complete at ' + size, () => {
  const value = 'a'.repeat(size);
  if (size > 2097152) assert.throws(() => model.noticePages(value)); else assert.equal(model.noticePages(value).join(''), value);
});
test('reader rejects mismatched bytes, invalid UTF8 and blank documents without partial success', async () => {
  for (const data of [Buffer.from('wrong'), Buffer.from([0xff]), Buffer.from(' ')]) {
    const r = manager({ 'third_party/ass/LICENSE': data }); await assert.rejects(service.read(r, file()), /third_party_unavailable/);
  }
});
(async () => { for (const [name, fn] of tests) { await fn(); console.log('PASS', name); } console.log(`${tests.length} third-party notice cases passed. SDK raw-resource fixtures; actual HAP and native UI are separate.`); })().catch(error => { console.error(error); process.exitCode = 1; });
