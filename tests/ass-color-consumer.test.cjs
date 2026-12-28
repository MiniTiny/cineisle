const fs=require('node:fs'),path=require('node:path'),os=require('node:os'),assert=require('node:assert/strict');
const {spawnSync}=require('node:child_process');
const root=path.resolve(__dirname,'..');
const prefix=process.env.CINEISLE_ASS_DEPS||fs.readFileSync(path.join(root,'.local/native-ass/active-prefix.txt'),'utf8').trim();
const directory=fs.mkdtempSync(path.join(os.tmpdir(),'cineisle-ass-color-'));
try {
  const font=path.join(directory,'explicit-font.fixture'),exe=path.join(directory,'consumer');
  fs.writeFileSync(font,'explicit libass fixture; not a native font');
  const args=['-std=c++17','-Wall','-Wextra','-Werror','-fsanitize=address,undefined','-fno-omit-frame-pointer',
    '-I'+path.join(prefix,'include'),'tests/native-entry-fixture/ass-color-core.cpp',
    'entry/src/main/cpp/ass/AssRenderer.cpp','tests/native-entry-fixture/ass-engine.cpp','-o',exe];
  const build=spawnSync(process.env.CXX||'clang++',args,{cwd:root,encoding:'utf8'});
  assert.equal(build.status,0,build.stderr||build.error?.message);
  const result=spawnSync(exe,[font],{cwd:root,encoding:'utf8'});
  assert.equal(result.status,0,result.stderr||result.error?.message);
  process.stdout.write(result.stdout);
} finally {fs.rmSync(directory,{recursive:true,force:true});}
