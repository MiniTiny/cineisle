// Host sanitizer test of the exact header compiled by the pinned native recipe.
const assert = require('node:assert/strict');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const crypto = require('node:crypto'), { spawnSync } = require('node:child_process');
const root = path.resolve(__dirname, '..');
const prefix = process.env.CINEISLE_ASS_DEPS || fs.readFileSync(path.join(root, '.local/native-ass/active-prefix.txt'), 'utf8').trim();
const workspace = path.dirname(prefix);
const receipt = JSON.parse(fs.readFileSync(path.join(workspace, 'receipt.json')));
assert.deepEqual(receipt.sources, JSON.parse(fs.readFileSync(path.join(root, 'docs/native-ass-sources.json'))), 'Prepare current native ASS dependencies before this test');
const include = path.join(workspace, 'sources/libass/libass');
const header = path.join(include, 'ass_color_budget.h');
const snapshot = JSON.parse(fs.readFileSync(path.join(workspace, 'patched-source-files.json')));
assert.equal(crypto.createHash('sha256').update(fs.readFileSync(header)).digest('hex'), snapshot['libass/libass/ass_color_budget.h']);
const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'cineisle-color-budget-'));
try {
  const exe = path.join(directory, 'budget');
  const build = spawnSync(process.env.CC || 'clang', ['-std=c11', '-Wall', '-Wextra', '-Werror', '-pedantic',
    '-fsanitize=address,undefined', '-fno-omit-frame-pointer', '-I' + include,
    'tests/native-ass-budget-fixture/budget-core.c', '-o', exe], { cwd: root, encoding: 'utf8' });
  assert.equal(build.status, 0, build.stderr || build.error?.message);
  const result = spawnSync(exe, [], { encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr || result.error?.message);
  process.stdout.write(result.stdout);
} finally { fs.rmSync(directory, { recursive: true, force: true }); }
