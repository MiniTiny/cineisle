// SDK-generated Actor controls and original callbacks with synthetic HTTP, PIN and dialog hosts.
const fs = require('node:fs'), path = require('node:path');
const f = require('./catalog-contract-fixture.cjs').make('actor-profile-actions');
const { assert, h, A, client, response, page } = f;
const { render, flat, button } = require('./brand-forms.test.cjs');
const { actorProfiles } = h.load('utils/Experience.ts');
const { CatalogPeople } = h.load('utils/CatalogPeople.ts');
const network = h.load('utils/NetworkOptions.ts');
const root = path.resolve('entry/src/main/resources');
const pack = lang => JSON.parse(fs.readFileSync(path.join(root, lang, 'element/string.json'))).string;
const copy = new Map(pack('base').map(row => [row.name, row.value]));
const strings = { text: key => copy.get(key) || key, errorText: e => e.message };
const tests = [], test = (name, action) => tests.push({ name, action });
const person = { Id: 'actor', Name: 'Performer', Type: 'Actor' };
const biography = 'A full biography. '.repeat(80);
const work = (Id, Role, extra = {}) => ({ Id, Name: 'Title ' + Id, Type: 'Movie', People: [{ ...person, Role }], ...extra });
function sample() {
  return [work('one', 'Lead', { UserData: { Played: true } }), work('two', 'Guest', { Type: 'Series' }),
    work('three', '   '), work('hidden', 'Episode only', { Type: 'Episode' })];
}
function form(options = {}, scale = 1) {
  const c = client(); network.NetworkPolicy.publish(new network.NetworkOptions());
  const works = options.works ?? sample(); A.snapshot = h.snapshot(works);
  return f.trace().call('ui-render', () => render('Actor', { appService: A, networkOptionsModule: network, strings,
    person: { ...person }, client: c, profile: actorProfiles(works)[0], works, overview: biography, ...options }, scale));
}
function redraw(ui) {
  ui.roots.length = 0; ui.events.length = 0; ui.view.initialRender();
}
function click(ui, key) {
  const action = button(ui, key); assert.ok(action, key);
  assert.equal(action.attrs.enabled[0], true); action.attrs.onClick[0]();
}
const dialog = ui => ui.events.find(e => e[0] === 'dialog')?.[1].nativeOptions;
const overview = ui => flat(ui.roots).find(n => n.type === 'Text' && n.args[0] === ui.view.overview);
const fades = ui => flat(ui.roots).filter(n => n.attrs.linearGradient);
const expected = rows => copy.get('actor_roles_source') + '\n\n' + rows.join('\n');
for (const scale of [1, 2]) {
  test('SDK biography starts collapsed, expands and collapses in place at ' + scale + 'x', async check => {
    const ui = form({}, scale);
    assert.equal(overview(ui).attrs.maxLines[0], 4); assert.equal(fades(ui).length, 1);
    click(ui, 'actor_overview_expand'); redraw(ui);
    assert.equal(overview(ui).attrs.maxLines, undefined); assert.equal(fades(ui).length, 0);
    assert.equal(button(ui, 'actor_overview_expand'), undefined);
    click(ui, 'actor_overview_collapse'); redraw(ui);
    check(() => {
      assert.equal(overview(ui).attrs.maxLines[0], 4); assert.equal(fades(ui).length, 1);
      assert.ok(button(ui, 'actor_overview_expand')); assert.equal(f.requests().length, 0);
    });
  });
  test('SDK filtered list still opens the full set of roles at ' + scale + 'x', async check => {
    const ui = form({ unwatched: true }, scale);
    const before = JSON.stringify(A.experience.snapshot());
    assert.ok(!ui.events.some(e => e[0] === 'card' && e[1] === 'one'));
    click(ui, 'actor_roles'); const data = dialog(ui);
    check(() => {
      assert.equal(ui.normalize(data.title), 'app.string.actor_roles');
      assert.equal(data.message, expected(['Title one — Lead', 'Title two — Guest']));
      assert.equal(ui.normalize(data.confirm.value), 'app.string.ok');
      assert.equal(ui.view.unwatched, true); assert.equal(JSON.stringify(A.experience.snapshot()), before);
      assert.equal(f.requests().length, 0);
    });
  });
  test('compact dialog shows all roles and dismisses at ' + scale + 'x', async check => {
    const ui = form({ viewportWidth: 600, viewportHeight: 300, amoled: true }, scale);
    click(ui, 'actor_roles');
    const content = ui.events.find(e => e[0] === 'customDialog')[1];
    const data = content.data; data.choose(0); await f.settle();
    check(() => {
      assert.equal(data.message, expected(['Title one — Lead', 'Title two — Guest']));
      assert.equal(data.width, 600); assert.equal(data.height, 300); assert.equal(data.actions.length, 1);
      assert.equal(ui.events.filter(e => e[0] === 'closeCustomDialog').length, 1);
    });
  });
}
for (const value of ['', '  \n\t']) test('blank biography has no preview or toggle length=' + value.length, async check => {
  const ui = form({ overview: value });
  check(() => {
    assert.equal(overview(ui), undefined); assert.equal(button(ui, 'actor_overview_expand'), undefined);
    assert.equal(button(ui, 'actor_overview_collapse'), undefined); assert.equal(fades(ui).length, 0);
  });
});
test('a new biography collapses on replacement and cannot survive a rejected reload', async check => {
  const ui = form(); click(ui, 'actor_overview_expand');
  f.provider(() => response({ ...person, Type: 'Person', Overview: 'New biography' }));
  await ui.view.refresh(); redraw(ui);
  assert.equal(ui.view.overview, 'New biography'); assert.ok(button(ui, 'actor_overview_expand'));
  click(ui, 'actor_overview_expand'); f.provider(() => response({}, 404)); await ui.view.refresh(); redraw(ui);
  check(() => {
    assert.equal(ui.view.overview, ''); assert.equal(ui.view.overviewExpanded, false);
    assert.equal(button(ui, 'actor_roles'), undefined); assert.equal(button(ui, 'actor_overview_collapse'), undefined);
  });
});
test('absent or whitespace server roles use the explicit empty message', async check => {
  const items = [work('a', undefined), work('b', ' '), work('c', '\n')];
  items[0].Overview = 'A detective investigation'; items[0].People.push({ ...person, Id: 'other', Role: 'Detective' });
  const ui = form({ works: items }); click(ui, 'actor_roles');
  check(() => { assert.equal(dialog(ui).message, copy.get('actor_roles_empty')); });
});
test('same titles remain distinct, duplicate roles and works are folded, nonactors are ignored', async check => {
  const movie = work('one', '  Lead  ', { Name: 'Same' });
  movie.People.push({ ...person, Role: 'Lead' }, { ...person, Type: 'Director', Role: 'Director' },
    { ...person, Role: 'Voice' }, { ...person, Id: 'other', Role: 'Other' });
  const ui = form({ works: [movie, movie, work('two', 'Guest', { Name: 'Same', Type: 'Series' })] });
  click(ui, 'actor_roles');
  check(() => { assert.equal(dialog(ui).message, expected(['Same — Lead、Voice', 'Same — Guest'])); });
});
test('tag filtering does not remove the role of an excluded work', async check => {
  const works = ['a', 'b', 'c'].map(id => work(id, '', { Genres: ['Crime'] }));
  works.push(work('d', 'Narrator'));
  const ui = form({ works, tag: 'genre:crime' }); assert.equal(ui.view.shown().length, 3);
  click(ui, 'actor_roles');
  check(() => { assert.equal(dialog(ui).message, expected(['Title d — Narrator'])); assert.equal(ui.view.tag, 'genre:crime'); });
});
test('canonical cached credits override stale raw fields without network traffic', async check => {
  const ui = form({ works: [work('a', 'Stale')] });
  const cache = new CatalogPeople();
  cache.applyPage([{ item: work('a', 'Canonical'), signature: 'a'.repeat(64) }]);
  A.snapshot.personCache = cache.snapshot(['a']); A.experience.update(s => { s.offline = true; });
  await ui.view.refresh(); redraw(ui); click(ui, 'actor_roles');
  check(() => { assert.equal(dialog(ui).message, expected(['Title a — Canonical'])); assert.equal(f.requests().length, 0); });
});
test('online profile uses all pages of server roles', async check => {
  const ui = form({ works: [] });
  f.provider(url => {
    if (url.pathname.endsWith('/Items/actor')) return response({ ...person, Type: 'Person', Overview: 'New' });
    const start = url.searchParams.get('startIndex');
    assert.equal(url.searchParams.get('personIds'), person.Id);
    return response(page([start === '0' ? work('a', 'First') : work('b', 'Last')], 2));
  });
  await ui.view.refresh(); redraw(ui); click(ui, 'actor_roles');
  check(() => { assert.equal(dialog(ui).message, expected(['Title a — First', 'Title b — Last'])); assert.equal(f.requests().length, 3); });
});
test('no actor profile has no role action but retains the biography', async check => {
  const ui = form({ profile: undefined });
  check(() => { assert.equal(button(ui, 'actor_roles'), undefined); assert.ok(button(ui, 'actor_overview_expand')); });
});
for (const flag of ['locked', 'authorizationFailed', 'readFailed']) test('SDK hides both actions under ' + flag, async check => {
  const ui = form({ [flag]: true, message: 'private' });
  check(() => {
    assert.equal(button(ui, 'actor_roles'), undefined); assert.equal(button(ui, 'actor_overview_expand'), undefined);
    assert.equal(overview(ui), undefined);
  });
});
for (const reason of ['hide', 'return', 'PIN', 'unlock', 'permit', 'account', 'reload', 'denied', 'person']) {
  test('captured action cannot show stale roles or expand after ' + reason, async check => {
    const ui = form(), p = ui.view;
    const roles = button(ui, 'actor_roles').attrs.onClick[0], expand = button(ui, 'actor_overview_expand').attrs.onClick[0];
    if (reason === 'hide' || reason === 'return') p.onPageHide();
    if (reason === 'return') p.onPageShow();
    if (reason === 'PIN' || reason === 'unlock') { p.locked = true; p.lockChanged(); }
    if (reason === 'unlock') { p.locked = false; p.lockChanged(); }
    if (reason === 'permit') ui.AppLock.permit = () => false;
    if (reason === 'account') h.activate('other');
    if (reason === 'reload') ++p.revision;
    if (reason === 'denied') p.readFailed = true;
    if (reason === 'person') p.person = { Id: 'other', Name: 'Other' };
    roles(); expand();
    check(() => {
      assert.equal(dialog(ui), undefined); assert.equal(p.overviewExpanded, false);
      assert.equal(f.requests().length, 0);
    });
  });
}
test('all 26 locale packs provide five nonblank labels without fallback or parameters', async check => {
  const packs = fs.readdirSync(root).filter(n => fs.existsSync(path.join(root, n, 'element/string.json')));
  check(() => {
    assert.equal(packs.length, 26);
    for (const lang of packs) {
      const values = new Map(pack(lang).map(row => [row.name, row.value]));
      const seen = new Set();
      for (const key of ['actor_roles', 'actor_roles_source', 'actor_roles_empty', 'actor_overview_expand', 'actor_overview_collapse']) {
        const value = values.get(key);
        assert.ok(value?.trim(), lang + '/' + key); assert.doesNotMatch(value, /%|[\r\n]/); seen.add(value);
      }
      assert.equal(seen.size, 5);
    }
  });
});
if (require.main === module) f.run(tests).catch(error => { console.error(error); process.exitCode = 1; });
module.exports = tests;
