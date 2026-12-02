// Actual ArkUI compiler/builders and product callbacks. Device geometry is separate.
const assert = require('node:assert/strict');
const { render, flat, button } = require('./brand-forms.test.cjs');
const record = (n = 0) => ({ path: 'ass/LICENSE-' + n, bytes: 1, sha256: '0'.repeat(64) });
const deferred = () => { let resolve, reject; const promise = new Promise((r, j) => { resolve = r; reject = j; }); return { promise, resolve, reject }; };
const settle = async () => { for (let i = 0; i < 4; ++i) await new Promise(setImmediate); };
const noticeButton = (f, path) => flat(f.roots).find(n => n.type === 'Button' && flat([n]).some(t => t.type === 'Text' && t.args[0] === path));
function page(props = {}, scale = 1) { return render('About', { locked: false, ...props }, scale); }
const tests = [], test = (name, fn) => tests.push([name, fn]);
test('actual Settings action opens About only while visible and unlocked', async () => {
  const f = render('Settings', { deviceVisible: true }); button(f, 'about_title').attrs.onClick[0](); assert.equal(f.events.find(e => e[0] === 'route')[1], 'pages/About');
  const hidden = render('Settings', { deviceVisible: false }); button(hidden, 'about_title').attrs.onClick[0](); assert.ok(!hidden.events.some(e => e[0] === 'route'));
  const denied = render('Settings', { deviceVisible: true, appLock: { permit: () => false } }); button(denied, 'about_title').attrs.onClick[0](); assert.ok(!denied.events.some(e => e[0] === 'route'));
});
for (const scale of [1, 2]) test('catalogue and long reader share a scroll with reachable paging at ' + scale + 'x', () => {
  const files = Array.from({ length: 23 }, (_, n) => record(n)), f = page({ known: true, files }, scale);
  assert.equal(flat(f.roots).filter(n => n.type === 'Scroll').length, 1);
  assert.equal(files.filter(r => noticeButton(f, r.path)).length, 20); assert.ok(!noticeButton(f, files[20].path));
  assert.equal(button(f, 'previous_page').attrs.enabled[0], false); assert.equal(button(f, 'next_page').attrs.enabled[0], true);
  const reader = page({ known: true, files, selected: files[0].path, pages: ['first', 'last'] }, scale), nodes = flat(reader.roots);
  assert.equal(nodes.filter(n => n.type === 'Scroll').length, 1); assert.ok(button(reader, 'third_party_back'));
  const body = nodes.find(n => n.attrs.id?.[0] === 'noticeBody'); assert.equal(body.args[0], 'first'); assert.equal(body.attrs.copyOption[0], 1); assert.equal(body.attrs.direction[0], 0);
});
test('file button opens actual service text and page controls navigate within bounds', async () => {
  const file = record(), calls = [], f = page({ known: true, files: [file], noticesService: { async read(manager, value) { calls.push(value.path); return ['full first', 'full last']; } } });
  f.view.onPageShow(); await noticeButton(f, file.path).attrs.onClick[0]();
  assert.deepEqual(calls, [file.path]); assert.equal(f.view.selected, file.path); assert.equal(f.view.pages.join(''), 'full firstfull last');
  f.view.turn(-1); assert.equal(f.view.page, 0); f.view.turn(1); assert.equal(f.view.page, 1); f.view.turn(1); f.view.turn(NaN); assert.equal(f.view.page, 1);
  assert.equal(f.view.onBackPress(), true); assert.equal(f.view.selected, ''); assert.equal(f.view.pages.length, 0); assert.equal(f.view.files.length, 1);
  assert.equal(f.view.onBackPress(), false);
});
test('catalogue paging and search retain all records and reset the current list page', () => {
  const files = Array.from({ length: 42 }, (_, n) => record(n)), f = page({ known: true, files }); f.view.onPageShow();
  button(f, 'next_page').attrs.onClick[0](); assert.equal(f.view.listPage, 1); f.view.turn(1); assert.equal(f.view.listPage, 2); f.view.turn(1); assert.equal(f.view.listPage, 2);
  f.view.search('LICENSE-41'); assert.equal(f.view.filtered().length, 1); assert.equal(f.view.filtered()[0].path, files[41].path); assert.equal(f.view.listPage, 0);
  f.view.search('x'.repeat(121)); assert.equal(f.view.filter, 'LICENSE-41'); f.view.search(''); assert.equal(f.view.filtered().length, 42);
});
test('load failure stays an error and retry loads the catalogue', async () => {
  let attempt = 0; const f = page({ noticesService: { async catalogue() { if (++attempt === 1) throw Error('resource missing'); return [record()]; } } });
  f.view.onPageShow(); await settle(); assert.equal(f.view.known, false); assert.equal(f.view.message, 'third_party_unavailable');
  f.view.retry(); await settle(); assert.equal(f.view.known, true); assert.equal(f.view.files.length, 1); assert.equal(f.view.message, '');
});
test('failed file read preserves the accepted list and retries only that file', async () => {
  const file = record(); let attempt = 0; const f = page({ known: true, files: [file], noticesService: { async read() { if (++attempt === 1) throw Error('bad UTF8'); return ['notice']; } } });
  f.view.onPageShow(); await f.view.openNotice(file); assert.equal(f.view.selected, ''); assert.equal(f.view.files[0].path, file.path); assert.equal(f.view.message, 'third_party_unavailable');
  f.view.retry(); await settle(); assert.equal(f.view.selected, file.path); assert.equal(f.view.pages[0], 'notice');
});
for (const action of ['hide', 'PIN']) test('late catalogue result cannot publish after ' + action, async () => {
  const pending = deferred(), f = page({ noticesService: { catalogue: () => pending.promise } }); f.view.onPageShow(); await settle(); assert.equal(f.view.busy, true);
  if (action === 'hide') f.view.onPageHide(); else { f.view.locked = true; f.view.lockChanged(); }
  pending.resolve([record()]); await settle(); assert.equal(f.view.known, false); assert.equal(f.view.files.length, 0); assert.equal(f.view.busy, false);
});
test('overlapping hide/show catalogue reads accept only the new visible owner', async () => {
  const old = deferred(), current = deferred(); let calls = 0;
  const f = page({ noticesService: { catalogue: () => (++calls === 1 ? old.promise : current.promise) } }); f.view.onPageShow(); await settle(); f.view.onPageHide(); f.view.onPageShow(); await settle();
  old.resolve([record(1)]); await settle(); assert.equal(f.view.known, false); assert.equal(f.view.busy, true);
  current.resolve([record(2)]); await settle(); assert.equal(f.view.files[0].path, record(2).path); assert.equal(f.view.busy, false);
});
test('late document cannot replace a new page after hide/show and file selection', async () => {
  const old = deferred(), files = [record(1), record(2)], f = page({ known: true, files, noticesService: { read: (_, file) => file.path === files[0].path ? old.promise : Promise.resolve(['new text']) } });
  f.view.onPageShow(); const first = f.view.openNotice(files[0]); await settle(); f.view.onPageHide(); f.view.onPageShow(); await f.view.openNotice(files[1]);
  old.resolve(['stale text']); await first; assert.equal(f.view.selected, files[1].path); assert.equal(f.view.pages[0], 'new text');
});
test('unknown file actions never call the raw resource service', async () => {
  let calls = 0; const f = page({ known: true, files: [record()], noticesService: { async read() { calls++; return ['x']; } } }); f.view.onPageShow();
  await f.view.openNotice(record(99)); await f.view.openNotice({ ...record(), bytes: 2 }); assert.equal(calls, 0);
});
test('PIN gate hides notices and blocks back actions and resource reads', async () => {
  let calls = 0; const f = page({ locked: true, noticesService: { async catalogue() { calls++; return [record()]; } } }); f.view.onPageShow(); await settle(); assert.equal(calls, 0); assert.equal(f.view.onBackPress(), true);
  assert.ok(!flat(f.roots).some(n => n.attrs.id?.[0] === 'noticeSearch' || n.attrs.id?.[0] === 'noticeBody'));
});
(async () => { for (const [name, fn] of tests) { await fn(); console.log('PASS', name); } console.log(`${tests.length} third-party UI cases passed. Actual SDK builders and lifecycle fixtures; native HAP geometry is separate.`); })().catch(error => { console.error(error); process.exitCode = 1; });
