const assert = require('node:assert/strict'), fs = require('node:fs'), path = require('node:path');
const os = require('node:os'), { spawnSync } = require('node:child_process');
const crypto = require('node:crypto');
const root = path.resolve(__dirname, '..');
const script = 'scripts/generate-subtitle-image.py';
const source = 'entry/src/main/resources/rawfile/third_party/srt/unknown_image.png';
const target = 'entry/src/main/cpp/caption/SubtitleImagePixels.h';
const run = (cwd, args) => spawnSync('python3', [path.join(cwd, script), ...args], { encoding: 'utf8' });
const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'cineisle-subtitle-image-'));
try {
  assert.equal(crypto.createHash('sha256').update(fs.readFileSync(path.join(root, source))).digest('hex'),
    '9916c2ad59393098bf53dfd13eab5920668852dae77bef7f0e19bb1fc84e2be5');
  const current = run(root, ['--check']); assert.equal(current.status, 0, current.stderr);
  console.log('PASS independently locked AOSP image and committed pixel expansion');
  for (const file of [script, source, target]) {
    fs.mkdirSync(path.dirname(path.join(directory, file)), { recursive: true });
    fs.copyFileSync(path.join(root, file), path.join(directory, file));
  }
  fs.appendFileSync(path.join(directory, target), '// drift\n');
  let result = run(directory, ['--check']); assert.notEqual(result.status, 0); assert.match(result.stderr, /pixels drifted/);
  result = run(directory, []); assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(fs.readFileSync(path.join(directory, target)), fs.readFileSync(path.join(root, target)));
  console.log('PASS check rejects output drift and regeneration is byte deterministic');
  const changed = fs.readFileSync(path.join(directory, source)); changed[changed.length - 1] ^= 1;
  fs.writeFileSync(path.join(directory, source), changed);
  result = run(directory, []); assert.notEqual(result.status, 0); assert.match(result.stderr, /fingerprint mismatch/);
  assert.deepEqual(fs.readFileSync(path.join(directory, target)), fs.readFileSync(path.join(root, target)));
  console.log('PASS changed third-party source fails before rewriting generated output');
  console.log('3 subtitle image generation regressions passed. Runtime sampling/pixels require actual native verification.');
} finally { fs.rmSync(directory, { recursive: true, force: true }); }
