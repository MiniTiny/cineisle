const assert = require('node:assert/strict'), fs = require('node:fs'), os = require('node:os'), path = require('node:path'), crypto = require('node:crypto'), { spawnSync } = require('node:child_process');
const script = path.resolve('scripts/prepare-third-party-notices.py');
function fixture(fn) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'cineisle-notices-'));
  fs.mkdirSync(path.join(root, 'ass')); fs.mkdirSync(path.join(root, 'mpv'));
  fs.writeFileSync(path.join(root, 'ass/LICENSE'), 'Font notice\r\nÄ漢字😀\n'); fs.writeFileSync(path.join(root, 'mpv/NOTICE.txt'), 'Player notice\n');
  for (const group of ['srt', 'webvtt']) { fs.mkdirSync(path.join(root, group)); fs.writeFileSync(path.join(root, group, 'notice.txt'), group + ' original notice\n'); }
  try { return fn(root); } finally { fs.rmSync(root, { recursive: true, force: true }); }
}
const run = (root, ...args) => spawnSync('python3', [script, '--third-party-root', root, ...args], { encoding: 'utf8', timeout: 15000 });
const tests = [], test = (name, fn) => tests.push([name, fn]);
test('actual fixture files produce deterministic portable byte/hash records', () => fixture(root => {
  const first = run(root); assert.equal(first.status, 0, first.stderr); const raw = fs.readFileSync(path.join(root, 'notices.json'));
  const v = JSON.parse(raw); assert.equal(v.schema, 1); assert.equal(v.files.length, 4);
  for (const record of v.files) { const bytes = fs.readFileSync(path.join(root, record.path)); assert.equal(record.bytes, bytes.length); assert.equal(record.sha256, crypto.createHash('sha256').update(bytes).digest('hex')); assert.ok(!record.path.includes(root)); }
  assert.equal(run(root, '--check').status, 0); assert.equal(run(root).status, 0); assert.deepEqual(fs.readFileSync(path.join(root, 'notices.json')), raw);
}));
test('metadata and source patches are excluded from the reader catalogue', () => fixture(root => {
  fs.writeFileSync(path.join(root, 'mpv/sources.json'), '{"localSource":"/private/source/not-for-display"}'); fs.mkdirSync(path.join(root, 'mpv/patches')); fs.writeFileSync(path.join(root, 'mpv/patches/change.patch'), '+ source code');
  fs.writeFileSync(path.join(root, 'srt/unknown_image.png'), Buffer.from([137,80,78,71,13,10,26,10]));
  assert.equal(run(root).status, 0); const raw = fs.readFileSync(path.join(root, 'notices.json'), 'utf8'); assert.ok(!raw.includes('sources.json')); assert.ok(!raw.includes('change.patch')); assert.ok(!raw.includes('/private/')); assert.ok(!raw.includes('unknown_image.png')); assert.ok(raw.includes('srt/notice.txt')); assert.ok(raw.includes('webvtt/notice.txt'));
}));
test('check detects changed input bytes without rewriting the accepted catalogue', () => fixture(root => {
  assert.equal(run(root).status, 0); const before = fs.readFileSync(path.join(root, 'notices.json')); fs.appendFileSync(path.join(root, 'ass/LICENSE'), 'changed'); assert.equal(run(root, '--check').status, 1); assert.deepEqual(fs.readFileSync(path.join(root, 'notices.json')), before);
}));
test('missing or empty prepared notice groups fail rather than publish an empty list', () => fixture(root => {
  fs.rmSync(path.join(root, 'mpv'), { recursive: true }); assert.equal(run(root).status, 1); assert.ok(!fs.existsSync(path.join(root, 'notices.json')));
  fs.mkdirSync(path.join(root, 'mpv')); assert.equal(run(root).status, 1);
}));
for (const size of [2097151, 2097152, 2097153]) test('generator uses an independent 2MiB byte boundary at ' + size, () => fixture(root => {
  fs.writeFileSync(path.join(root, 'mpv/NOTICE.txt'), Buffer.alloc(size, 65)); assert.equal(run(root).status, size <= 2097152 ? 0 : 1);
}));
test('invalid UTF8, blank texts and symlinks are rejected before publishing', () => fixture(root => {
  const file = path.join(root, 'ass/LICENSE'); fs.writeFileSync(file, Buffer.from([0xff])); assert.equal(run(root).status, 1);
  fs.writeFileSync(file, ' \n'); assert.equal(run(root).status, 1); fs.rmSync(file); fs.symlinkSync(path.join(root, 'mpv/NOTICE.txt'), file); assert.equal(run(root).status, 1);
}));
for (const count of [511, 512, 513]) test('generator catalogues at most 512 actual files: ' + count, () => fixture(root => {
  for (let i = 4; i < count; ++i) fs.writeFileSync(path.join(root, 'mpv/NOTICE-' + i), 'notice'); assert.equal(run(root).status, count <= 512 ? 0 : 1);
}));
for (const [name, fn] of tests) { fn(); console.log('PASS', name); }
console.log(`${tests.length} third-party packaging cases passed. Synthetic asset fixtures; actual packaged inventory is checked with the SDK HAP.`);
