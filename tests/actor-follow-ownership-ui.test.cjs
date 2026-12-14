// Actual SDK builders and original callbacks; platform, router and filesystem adapters are explicit fixtures.
const assert = require('node:assert/strict');
const h = require('./feature-regression.test.cjs');
const { AppService: A } = h.load('service/AppService.ets');
const { actorProfiles } = h.load('utils/Experience.ts');
const { render, flat, button } = require('./brand-forms.test.cjs');
const tests = [], test = (name, run) => tests.push([name, run]);
const person = { Id: 'person', Name: 'Actor', Type: 'Actor' };
const works = [{ Id: 'work', Name: 'Current work', Type: 'Movie', People: [person] }];
const plain = value => JSON.parse(JSON.stringify(value));
function form(extra = {}, scale = 1) {
  h.reset(); h.activate(); A.snapshot = h.snapshot(works); A.local.saveSnapshot(A.snapshot);
  A.experience.update(s => { s.offline = true; });
  return render('Actor', { appService: A, realMediaCard: true, person, works, worksReady: true,
    profile: actorProfiles(works)[0], ...extra }, scale);
}
function card(f) { return flat(f.roots).find(n => n.type === 'Column' && n.attrs.onClick && flat(n.children).some(c => c.type === 'Text' && c.args[0] === 'Current work')); }
test('captured real media card cannot navigate after account replacement', () => {
  const f = form(), click = card(f).attrs.onClick[0]; h.activate('other'); click();
  assert.equal(f.events.some(e => e[0] === 'route'), false);
});
for (const reason of ['hidden', 'hide-return', 'PIN', 'PIN-return', 'permit', 'account', 'owner', 'reload']) {
  test('captured follow callback cannot persist after ' + reason, () => {
    const f = form(), click = button(f, 'follow').attrs.onClick[0];
    if (reason === 'hidden' || reason === 'hide-return') f.view.onPageHide();
    if (reason === 'hide-return') f.view.onPageShow();
    if (reason === 'PIN' || reason === 'PIN-return') { f.view.locked = true; if (f.view.lockChanged) f.view.lockChanged(); }
    if (reason === 'PIN-return') { f.view.locked = false; if (f.view.lockChanged) f.view.lockChanged(); }
    if (reason === 'permit') f.AppLock.permit = () => false;
    if (reason === 'account') h.activate('other');
    if (reason === 'owner') f.view.client = undefined;
    if (reason === 'reload') ++f.view.revision;
    const before = plain(A.experience.snapshot()); click(); assert.deepEqual(plain(A.experience.snapshot()), before);
  });
}
for (const reason of ['hidden', 'hide-return', 'PIN', 'PIN-return', 'permit', 'reload', 'filtered']) {
  test('captured work callback cannot navigate after ' + reason, () => {
    const f = form(), click = card(f).attrs.onClick[0];
    if (reason === 'hidden' || reason === 'hide-return') f.view.onPageHide();
    if (reason === 'hide-return') f.view.onPageShow();
    if (reason === 'PIN' || reason === 'PIN-return') { f.view.locked = true; if (f.view.lockChanged) f.view.lockChanged(); }
    if (reason === 'PIN-return') { f.view.locked = false; if (f.view.lockChanged) f.view.lockChanged(); }
    if (reason === 'permit') f.AppLock.permit = () => false;
    if (reason === 'reload') ++f.view.revision;
    if (reason === 'filtered') {
      f.view.works = [...works, ...['one', 'two', 'three'].map(Id => ({ ...works[0], Id, Genres: ['Crime'] }))];
      f.view.profile = actorProfiles(f.view.works)[0]; f.view.tag = 'genre:crime';
      assert.deepEqual(Array.from(f.view.shown(), item => item.Id), ['one', 'two', 'three']);
    }
    click(); assert.equal(f.events.some(e => e[0] === 'route'), false);
  });
}
test('current follow callback toggles durable state and survives a cold account reconstruction', () => {
  const f = form(); button(f, 'follow').attrs.onClick[0](); assert.equal(f.view.followed, true);
  assert.deepEqual(plain(A.experience.snapshot().follows), [{ id: 'person', acknowledged: ['work'] }]);
  h.activate(); assert.deepEqual(plain(A.experience.snapshot().follows), [{ id: 'person', acknowledged: ['work'] }]);
});
test('a current media callback routes the current item data rather than an old observed wrapper', () => {
  const f = form(), click = card(f).attrs.onClick[0]; f.view.works = [{ ...works[0], Name: 'Updated current work' }]; click();
  assert.deepEqual(plain(f.events.find(e => e[0] === 'route')), ['route', 'pages/Detail', { item: { ...works[0], Name: 'Updated current work' } }]);
});
for (const scale of [1, 2]) test('independent acknowledgement error exposes original retry and clears after durable recovery at ' + scale + 'x', async () => {
  const f = form({ acknowledgementMessage: 'sync_cache_write_failed', message: scale === 2 ? 'network_failed' : '' }, scale); let calls = 0;
  const feedback = scale === 2 ? 'network_failed\nsync_cache_write_failed' : 'sync_cache_write_failed';
  assert.ok(flat(f.roots).some(n => n.type === 'Text' && n.args[0] === feedback));
  f.view.refresh = async () => { ++calls; f.view.acknowledgementMessage = ''; };
  const retry = button(f, 'retry'); assert.ok(retry); assert.equal(retry.attrs.enabled[0], true);
  assert.equal(retry.attrs.width[0], '100%'); await retry.attrs.onClick[0](); assert.equal(calls, 1); assert.equal(f.view.acknowledgementMessage, '');
});
(async () => { for (const [name, run] of tests) { await run(); console.log('PASS ' + name); }
  console.log(`${tests.length} actor follow ownership SDK regressions passed. SDK fixtures do not prove native geometry or PIN scheduling.`);
})().catch(error => { console.error(error); process.exitCode = 1; });
