// Actual SDK page and Strings adapter; native ResourceManager formatting is separate acceptance.
const assert = require('node:assert/strict'), fs = require('node:fs'), vm = require('node:vm');
const { render, flat } = require('./brand-forms.test.cjs');
const ts = require(require('./deveco-runtime.cjs').typescript);
const tests = [], test = (name, run) => tests.push([name, run]);
test('interrupted downloads direct each locale to the visible Downloads and Retry controls', () => {
  const root = 'entry/src/main/resources';
  let locales = 0;
  for (const locale of fs.readdirSync(root)) {
    const path = `${root}/${locale}/element/string.json`;
    if (!fs.existsSync(path)) continue;
    const strings = Object.fromEntries(JSON.parse(fs.readFileSync(path, 'utf8')).string.map(r => [r.name, r.value]));
    assert.ok(strings.download_interrupted.includes(strings.downloads), locale);
    assert.ok(strings.download_interrupted.includes(strings.retry), locale);
    locales++;
  }
  assert.equal(locales, 26);
});
function page(progress, { state = 'downloading', failure = '', locked = false, pageName = 'Downloads' } = {}) {
  const calls = [], module = { exports: {} };
  vm.runInNewContext(ts.transpileModule(fs.readFileSync('entry/src/main/ets/utils/Strings.ets', 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 }
  }).outputText, { exports: module.exports });
  const strings = module.exports;
  strings.initializeStrings({ getStringByNameSync: (key, ...args) => {
    calls.push([key, ...args]); return key === 'download_progress' ? 'native-formatted-progress' : key;
  } });
  const record = { id: 'film', item: { Id: 'film', Name: 'Fixture film', Type: 'Movie' }, state, progress, failure };
  const view = render(pageName, { records: [record], downloads: [record], signedIn: true, ready: true, mode: pageName === 'Index' ? 'downloads' : '', category: state === 'complete' ? 'complete' : ['failed', 'interrupted', 'missing'].includes(state) ? 'failed' : 'active', locked, strings });
  return { ...view, calls, strings };
}
for (const [fraction, integer] of [[0, 0], [.009, 0], [.01, 1], [.2599, 25], [.995, 99], [1, 100]]) {
  test('running label delegates native formatting at ' + fraction + ' with integer ' + integer, () => {
    const f = page(fraction);
    assert.deepEqual(f.calls.filter(x => x[0] === 'download_progress'), [['download_progress', integer]]);
    assert.equal(flat(f.roots).filter(n => n.type === 'Text' && n.args[0] === 'native-formatted-progress').length, 1);
    assert.equal(flat(f.roots).find(n => n.type === 'Progress').args[0].value, fraction * 100);
  });
}
for (const [state, failure, label] of [['queued', '', 'app.string.download_queued'], ['complete', '', 'app.string.download_complete'], ['failed', 'server failure', 'server failure'], ['interrupted', '', 'app.string.download_interrupted'], ['missing', '', 'app.string.download_interrupted']]) {
  test(state + ' retains existing status path', () => {
    const f = page(.25, { state, failure });
    assert.equal(f.calls.filter(x => x[0] === 'download_progress').length, 0);
    assert.ok(flat(f.roots).some(n => n.type === 'Text' && n.args[0] === label));
    assert.equal(flat(f.roots).filter(n => n.type === 'Progress').length, 0);
  });
}
test('rerender uses current native resource result rather than caching translated progress', () => {
  const f = page(.25);
  f.strings.initializeStrings({ getStringByNameSync: (key, ...args) => key === 'download_progress' ? 'second-locale:' + args[0] : key });
  f.roots.length = 0; f.view.initialRender();
  assert.ok(flat(f.roots).some(n => n.type === 'Text' && n.args[0] === 'second-locale:25'));
  assert.ok(!flat(f.roots).some(n => n.type === 'Text' && n.args[0] === 'native-formatted-progress'));
});
test('PIN-covered page does not render download progress', () => {
  const f = page(.25, { locked: true });
  assert.equal(f.calls.filter(x => x[0] === 'download_progress').length, 0);
  assert.equal(flat(f.roots).filter(n => n.type === 'Progress').length, 0);
});
for (const [fraction, integer] of [[0, 0], [.009, 0], [.01, 1], [.2599, 25], [.995, 99], [1, 100]]) {
  test('retained Index downloads builder delegates native formatting at ' + fraction, () => {
    const f = page(fraction, { pageName: 'Index' });
    assert.deepEqual(f.calls.filter(x => x[0] === 'download_progress'), [['download_progress', integer]]);
    assert.ok(flat(f.roots).some(n => n.type === 'Text' && n.args[0] === 'native-formatted-progress'));
  });
}
for (const [state, label] of [['complete', 'app.string.download_complete'], ['queued', 'app.string.download_interrupted']]) {
  test('retained Index ' + state + ' status is unchanged', () => {
    const f = page(.25, { pageName: 'Index', state });
    assert.equal(f.calls.filter(x => x[0] === 'download_progress').length, 0);
    assert.ok(flat(f.roots).some(n => n.type === 'Text' && n.args[0] === label));
  });
}
(async () => { for (const [name, run] of tests) { await run(); console.log('PASS ' + name); } console.log(`${tests.length} download progress format regressions passed. Native formatter and UI acceptance remain separate.`); })().catch(error => { console.error(error); process.exitCode = 1; });
