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
const holds = f => f.gestures.filter(g => g.type === 'LongPressGesture');
const openActor = f => flat(f.roots).find(n => n.type === 'Button' && n.attrs.accessibilityText?.[0] === 'Named actor');
const routed = f => f.events.some(e => e[0] === 'route');
for (const [width, height, scale] of [[320, 640, 1], [760, 280, 2]]) {
  test('actor summary supports tap and a non-repeating hold at ' + [width, height, scale].join('/'), async () => {
    const f = form({ viewportWidth: width, viewportHeight: height }, scale);
    const summary = openActor(f);
    assert.ok(flat(summary.children).some(n => n.type === 'Text' && n.args[0] === 'app.string.actor_counts'));
    assert.ok(summary.attrs.accessibilityDescription[0]);
    assert.equal(holds(f).length, 2);
    assert.equal(holds(f)[1].args[0].repeat, false);
    holds(f)[1].callbacks.onAction();
    const compact = f.events.find(e => e[0] === 'customDialog')?.[1].data;
    const d = height === 280 ? compact : lastDialog(f);
    assert.ok(d);
    assert.equal(f.normalize(d.message), 'app.string.actor_remove_confirm');
    assert.equal(d.message.params[0], 'Other actor');
    assert.equal(routed(f), false);
    assert.deepEqual(ids(), ['a','b']);
    await (compact ? compact.actions : d.buttons)[1].action();
    assert.deepEqual(ids(), ['a']);
    summary.attrs.onClick[0]();
    assert.equal(f.events.at(-1)[1], 'pages/Actor');
    assert.equal(f.events.at(-1)[2].personId, 'a');
  });
}
for (const clear of [false, true]) test('cancel wins over a late acceptance, clear=' + clear, async () => {
  const f = form();
  if (clear) button(f,'actor_clear_cache').attrs.onClick[0]();
  else holds(f)[0].callbacks.onAction();
  const d = lastDialog(f);
  d.buttons[0].action();
  await d.buttons[1].action();
  assert.deepEqual(ids(), ['a','b']);
  assert.equal(routed(f), false);
});
test('dismissing the native prompt invalidates the old submit handler', async () => {
  const f = form();
  holds(f)[0].callbacks.onAction();
  const d = lastDialog(f);
  d.cancel();
  await d.buttons[1].action();
  assert.deepEqual(ids(), ['a','b']);
});
const changes = {
  'leave and return': f => { f.view.onPageHide(); f.view.discoveryVisible = true; },
  'pull refresh': f => f.view.load(false, true),
  'filtered out': f => { f.view.actorQuery = 'Other'; f.view.refreshActors(); },
  'changed name': f => { f.view.profiles = f.view.profiles.map(p => ({ ...p, person: { ...p.person, Name: 'Updated' } })); },
  'account replacement': f => { h.activate('second'); f.view.sessionClient = A.client; },
  'PIN gate': f => { f.AppLock.permit = () => false; },
  'different tab': f => { f.view.tab = 1; },
  'search results': f => { f.view.mode = 'search'; }
};
for (const [event, change] of Object.entries(changes)) {
  test('discard a retained tap, hold, removal and pending confirmation after ' + event, async () => {
    const f = form(), oldLocal = A.local;
    const tap = openActor(f).attrs.onClick[0], hold = holds(f)[0].callbacks.onAction;
    const remove = button(f,'remove').attrs.onClick[0];
    hold();
    const d = lastDialog(f);
    assert.ok(d);
    await change(f);
    await d.buttons[1].action();
    assert.deepEqual(Array.from(oldLocal.snapshot().actors, a => a.person.Id).sort(), ['a','b']);
    tap(); hold(); remove();
    assert.equal(lastDialog(f), d);
    assert.equal(routed(f), false);
  });
}
test('sorted actors retain their own press target even after a reordering', async () => {
  const f = form(), press = holds(f)[1].callbacks.onAction;
  f.view.profiles = [...f.view.profiles].reverse();
  press();
  await lastDialog(f).buttons[1].action();
  assert.deepEqual(ids(), ['a']);
});
test('no repeated writes from a completed confirmation, including after a failed save', async () => {
  const f = form(), local = A.local, original = local.saveCatalogSnapshot;
  let writes = 0;
  local.saveCatalogSnapshot = () => { writes++; throw Error('disk full'); };
  try {
    holds(f)[0].callbacks.onAction();
    const action = lastDialog(f).buttons[1].action;
    await action(); await action();
    assert.equal(writes, 1);
    assert.deepEqual(ids(), ['a','b']);
  } finally { local.saveCatalogSnapshot = original; }
});
for (const prop of ['syncing', 'busy', 'actorRemoving']) test('hold does not bypass ' + prop, () => {
  const f = form({ [prop]: true });
  holds(f)[0].callbacks.onAction();
  assert.equal(lastDialog(f), undefined);
});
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
