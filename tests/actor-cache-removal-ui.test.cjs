// Actual SDK builders and callbacks with the real actor cache service; native layout is a separate gate.
const assert = require('node:assert/strict');
const h = require('./feature-regression.test.cjs');
const { AppService: A } = h.load('service/AppService.ets');
const { actorProfiles } = h.load('utils/Experience.ts');
const { rankActors } = h.load('utils/Protocol.ts');
const { render, flat, button } = require('./brand-forms.test.cjs');
const tests = [], test = (name, run) => tests.push([name, run]);
function form(extra = {}, scale = 1) {
  h.reset(); h.activate();
  const items = [h.film('movie', [{ Id: 'a', Name: 'Named actor', Type: 'Actor' }, { Id: 'b', Name: 'Other actor', Type: 'Actor' }])];
  A.snapshot = h.snapshot(items); A.snapshot.actors = rankActors(items); A.local.saveSnapshot(A.snapshot);
  A.experience.update(s => { s.offline = true; });
  return render('Index', { appService: A, sessionClient: A.client, ready: true, signedIn: true, locked: false,
    discoveryVisible: true, tab: 3, actorIndexPresent: true, profiles: actorProfiles(items), ...extra }, scale);
}
const lastDialog = f => f.events.filter(e => e[0] === 'dialog').at(-1)?.[1].nativeOptions;
const ids = () => Array.from(A.snapshot.actors, r => r.person.Id).sort();
for (const [width, height, scale] of [[320,640,1],[360,740,2],[760,280,1],[760,280,2]]) test('accessible local removal actions at ' + [width,height,scale].join('/'), () => {
  const f = form({ viewportWidth: width, viewportHeight: height }, scale);
  const actions = flat(f.roots).filter(n => n.type === 'Button' && n.attrs.accessibilityText?.[0] === 'app.string.remove');
  assert.equal(actions.length, 2); assert.ok(button(f, 'actor_clear_cache'));
  for (const n of actions) { assert.equal(n.attrs.enabled[0], true); assert.equal(n.attrs.width[0], '100%'); assert.ok(n.attrs.constraintSize[0].minHeight >= 44); }
});
test('clear remains available for a filtered-empty list with a stale summary index', async () => {
  const f = form({ profiles: [], actorQuery: 'no-name-matches' }); A.snapshot.actors = [];
  f.view.refreshActors(); assert.equal(f.view.profiles.length, 0); assert.equal(f.view.actorIndexPresent, true);
  const rawPeople = JSON.stringify(A.snapshot.items[0].People);
  button(f, 'actor_clear_cache').attrs.onClick[0](); await lastDialog(f).buttons[1].action();
  assert.equal(f.view.actorIndexPresent, false); assert.equal(f.view.profiles.length, 0); assert.equal(JSON.stringify(A.snapshot.items[0].People), rawPeople); assert.deepEqual(A.snapshot.personCache.people, []); assert.deepEqual(A.snapshot.personCache.credits, []);
});
test('actual single remove button opens confirmation and cancel leaves the index unchanged', async () => {
  const f = form(); button(f, 'remove').attrs.onClick[0](); const dialog = lastDialog(f); assert.ok(dialog);
  assert.equal(f.normalize(dialog.message), 'app.string.actor_remove_confirm');
  await dialog.buttons[0].action(); assert.deepEqual(ids(), ['a','b']); assert.equal(f.view.actorRemoving, false);
});
test('actual single confirmation persists removal and refreshes actor profiles', async () => {
  const f = form(); button(f, 'remove').attrs.onClick[0](); await lastDialog(f).buttons[1].action();
  assert.deepEqual(ids(), ['b']); assert.deepEqual(Array.from(f.view.profiles, p => p.person.Id), ['b']); assert.equal(f.view.actorRemoving, false); assert.equal(f.view.actorIndexPresent, true); assert.equal(f.view.message, '');
});
test('actual clear action requires confirmation and preserves the library after acceptance', async () => {
  const f = form(); button(f, 'actor_clear_cache').attrs.onClick[0](); const dialog = lastDialog(f);
  assert.equal(f.normalize(dialog.message), 'app.string.actor_clear_confirm'); assert.deepEqual(ids(), ['a','b']);
  await dialog.buttons[1].action(); assert.deepEqual(ids(), []); assert.equal(f.view.profiles.length, 0); assert.equal(f.view.actorIndexPresent, false); assert.equal(A.snapshot.items.length, 1);
  const after = render('Index', { appService:A, ready:true, signedIn:true, tab:3, profiles:[], offline:true });
  assert.ok(button(after, 'sync_library')); assert.equal(button(after, 'actor_clear_cache'), undefined);
});
for (const event of ['hide-return','account-change','reload','lock','tab-change']) test('a confirmation cannot act after ' + event, async () => {
  const f = form(); button(f, 'remove').attrs.onClick[0](); const dialog = lastDialog(f), oldLocal = A.local;
  if (event === 'hide-return') { f.view.onPageHide(); f.view.discoveryVisible = true; }
  if (event === 'account-change') h.activate('other');
  if (event === 'reload') ++f.view.generation;
  if (event === 'lock') f.view.locked = true;
  if (event === 'tab-change') f.view.tab = 1;
  await dialog.buttons[1].action(); assert.deepEqual(Array.from(oldLocal.snapshot().actors, a=>a.person.Id).sort(), ['a','b']);
});
test('a newer confirmation invalidates an older actor selection', async () => {
  const f = form(), actions=flat(f.roots).filter(n=>n.type==='Button'&&n.attrs.accessibilityText?.[0]==='app.string.remove');
  actions[0].attrs.onClick[0](); const first=lastDialog(f); actions[1].attrs.onClick[0](); const second=lastDialog(f);
  await first.buttons[1].action(); assert.deepEqual(ids(), ['a','b']); await second.buttons[1].action(); assert.deepEqual(ids(), ['a']);
});
test('a write failure keeps the visible profiles and exposes the localized error identity', async () => {
  const f=form(), local=A.local, original=local.saveCatalogSnapshot; local.saveCatalogSnapshot=()=>{throw Error('disk full')};
  try {button(f,'remove').attrs.onClick[0]();await lastDialog(f).buttons[1].action();}finally{local.saveCatalogSnapshot=original;}
  assert.deepEqual(ids(),['a','b']);assert.equal(f.view.profiles.length,2);assert.equal(f.view.message,'sync_cache_write_failed');assert.equal(f.view.actorRemoving,false);
});
test('duplicate confirmation callbacks cannot enqueue two writes', async () => {
  const f=form(), original=A.removeActorCache, gate=h.deferred();let calls=0;
  A.removeActorCache=async(...args)=>{++calls;await gate.promise;return original.apply(A,args)};
  try {button(f,'remove').attrs.onClick[0]();const action=lastDialog(f).buttons[1].action;const first=action();await action();assert.equal(calls,1);gate.resolve();await first;assert.deepEqual(ids(),['b']);}finally{A.removeActorCache=original;gate.resolve();}
});
for (const prop of ['syncing','actorRemoving']) test('buttons remain disabled during '+prop,()=>{
  const f=form({[prop]:true});assert.equal(button(f,'remove').attrs.enabled[0],false);assert.equal(button(f,'actor_clear_cache').attrs.enabled[0],false);
});
(async()=>{for(const[name,run]of tests){await run();console.log('PASS '+name)}console.log(tests.length+' actor cache removal UI cases passed. SDK trees do not prove native geometry or OS lifecycle.');})().catch(e=>{console.error(e);process.exitCode=1});
