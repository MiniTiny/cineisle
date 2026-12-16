// Compile the actual live owner and aligned allocators; no copied implementation.
const assert = require('node:assert/strict');
const fs = require('node:fs'), path = require('node:path'), os = require('node:os');
const crypto = require('node:crypto'), { spawnSync } = require('node:child_process');
const root = path.resolve(__dirname, '..');
const prefix = process.env.CINEISLE_ASS_DEPS || fs.readFileSync(path.join(root, '.local/native-ass/active-prefix.txt'), 'utf8').trim();
const workspace = path.dirname(prefix), source = path.join(workspace, 'sources/libass/libass');
const receipt = JSON.parse(fs.readFileSync(path.join(workspace, 'receipt.json')));
assert.deepEqual(receipt.sources, JSON.parse(fs.readFileSync(path.join(root, 'docs/native-ass-sources.json'))));
const snapshot = JSON.parse(fs.readFileSync(path.join(workspace, 'patched-source-files.json')));
for (const name of ['ass_color_memory.c', 'ass_color_memory.h', 'ass_utils.c', 'ass_utils.h']) {
  assert.equal(crypto.createHash('sha256').update(fs.readFileSync(path.join(source, name))).digest('hex'), snapshot['libass/libass/' + name]);
}
function run(command, args) {
  const result = spawnSync(command, args, { cwd: root, encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr || result.error?.message);
  return result.stdout;
}
run(process.env.PYTHON || 'python3', ['tests/native-ass-budget-fixture/font-advance.py',
  'tests/fixtures/ass-color-budget/sbix.ttf', 'tests/fixtures/ass-color-budget/background.ttf', '--check']);
const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'cineisle-live-color-'));
try {
  for (const sanitizer of ['address,undefined', 'thread']) {
    const binary = path.join(directory, sanitizer.replace(',', '-'));
    run(process.env.CC || 'clang', ['-std=gnu11', '-Wall', '-Wextra', '-Werror', '-fno-omit-frame-pointer',
      '-ffunction-sections', '-fdata-sections', '-I' + source, '-I' + path.join(workspace, 'build/libass'),
      '-fsanitize=' + sanitizer, 'tests/native-ass-budget-fixture/memory-core.c',
      path.join(source, 'ass_color_memory.c'), path.join(source, 'ass_utils.c'),
      process.platform === 'darwin' ? '-Wl,-dead_strip' : '-Wl,--gc-sections', '-pthread', '-lm', '-o', binary]);
    process.stdout.write(run(binary, []));
  }
} finally { fs.rmSync(directory, { recursive: true, force: true }); }
