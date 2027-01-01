// Actual SDK builders and callbacks with the real actor cache service; native layout is a separate gate.
const assert = require('node:assert/strict');
const h = require('./feature-regression.test.cjs');
const { AppService: A } = h.load('service/AppService.ets');
const { AppLock } = h.load('service/AppLock.ets');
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
const lastDialog = f => f.events.findLast(e => e[0] === 'customDialog')?.[1].data;
const ids = () => Array.from(A.snapshot.actors, r => r.person.Id).sort();
const holds = f => f.gestures.filter(g => g.type === 'LongPressGesture');
const openActor = f => flat(f.roots).find(n => n.type === 'Button' && n.attrs.accessibilityText?.[0] === 'Named actor');
const routed = f => f.events.some(e => e[0] === 'route');
test('actor portrait and chevron leave the entire row available for a hold', () => {
  const f = form();
  const images = flat(openActor(f).children).filter(n => n.type === 'Image');
  assert.deepEqual(images.map(n => n.attrs.draggable?.[0]), [false, false]);
  holds(f)[0].callbacks.onAction();
  const d = lastDialog(f);
  assert.equal(d.message.params[0], 'Named actor');
  d.choose(0);
  assert.deepEqual(ids(), ['a', 'b']);
  assert.equal(routed(f), false);
});
for (const [width, height, scale] of [[320, 640, 1], [760, 280, 2]]) {
  test('actor summary supports tap and a non-repeating hold at ' + [width, height, scale].join('/'), async () => {
    const f = form({ viewportWidth: width, viewportHeight: height }, scale);
    const summary = openActor(f);
    assert.ok(flat(summary.children).some(n => n.type === 'Text' && n.args[0] === 'app.string.actor_counts'));
    assert.ok(summary.attrs.accessibilityDescription[0]);
    assert.equal(holds(f).length, 2);
    assert.equal(holds(f)[1].args[0].repeat, false);
    holds(f)[1].callbacks.onAction();
    const d = lastDialog(f);
    assert.ok(d);
    assert.equal(f.events.some(e => e[0] === 'dialog'), false);
    assert.equal(d.actions[0].defaultFocus, true);
    assert.equal(f.normalize(d.actions[1].fontColor), 'app.color.brand_danger');
    assert.equal(f.normalize(d.message), 'app.string.actor_remove_confirm');
    assert.equal(d.message.params[0], 'Other actor');
    assert.equal(routed(f), false);
    assert.deepEqual(ids(), ['a','b']);
    await d.actions[1].action();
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
  d.actions[0].action();
  await d.actions[1].action();
  assert.deepEqual(ids(), ['a','b']);
  assert.equal(routed(f), false);
});
test('dismissing the native prompt invalidates the old submit handler', async () => {
  const f = form();
  holds(f)[0].callbacks.onAction();
  const d = lastDialog(f);
  d.release();
  await d.actions[1].action();
  assert.deepEqual(ids(), ['a','b']);
});
for (const clear of [false, true]) {
  for (const cause of ['background', 'closing', 'renewal', 'replacement', 'new sync', 'PIN cycle', 'refresh']) {
    test((clear ? 'clear' : 'remove') + ' cannot apply a retained confirmation after ' + cause, async () => {
      const f = form({ appLock: AppLock });
      button(f, clear ? 'actor_clear_cache' : 'remove').attrs.onClick[0]();
      const dialog = lastDialog(f);
      if (cause === 'closing') dialog.choose(1);
      if (cause === 'background' || cause === 'closing') { AppLock.background(); AppLock.foreground(); }
      if (cause === 'renewal') A.client.session.token = 'renewed';
      if (cause === 'replacement') A.snapshot = A.local.snapshot();
      if (cause === 'new sync') {
        const next = A.local.snapshot(); ++next.syncedAt; A.local.saveSnapshot(next); A.snapshot = next;
        f.view.catalogUpdated();
      }
      if (cause === 'PIN cycle') { f.view.locked = true; f.view.catalogUpdated(); f.view.locked = false; }
      if (cause === 'refresh') await f.view.load(false, true);
      await new Promise(setImmediate);
      await dialog.actions[1].action();
      assert.deepEqual(ids(), ['a', 'b']);
      assert.equal(A.local.snapshot().actors.length, 2);
      if (!['renewal', 'replacement'].includes(cause)) {
        assert.equal(f.events.filter(e => e[0] === 'closeCustomDialog').length, 1);
      }
      f.view.onPageHide();
    });
  }
  test('background during the transfer lock cancels the write but a fresh confirmation works, clear=' + clear, async () => {
    const f = form({ appLock: AppLock }), gate = h.deferred(), entered = h.deferred();
    const open = () => {
      button(f, clear ? 'actor_clear_cache' : 'remove').attrs.onClick[0]();
      return lastDialog(f);
    };
    const blocker = A.local.transfer(async () => { entered.resolve(); await gate.promise; });
    await entered.promise;
    const pending = open().actions[1].action();
    try {
      await new Promise(setImmediate);
      assert.equal(f.view.actorRemoving, true);
      AppLock.background(); AppLock.foreground();
    } finally { gate.resolve(); await blocker; await pending; }
    assert.deepEqual(ids(), ['a', 'b']);
    assert.equal(A.local.snapshot().actors.length, 2);
    assert.equal(f.view.actorRemoving, false);
    await open().actions[1].action();
    assert.deepEqual(ids(), clear ? [] : ['b']);
    assert.equal(A.local.snapshot().actors.length, clear ? 0 : 1);
    f.view.onPageHide();
  });
}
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
    await d.actions[1].action();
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
  await lastDialog(f).actions[1].action();
  assert.deepEqual(ids(), ['a']);
});
test('no repeated writes from a completed confirmation, including after a failed save', async () => {
  const f = form(), local = A.local, original = local.saveCatalogSnapshot;
  let writes = 0;
  local.saveCatalogSnapshot = () => { writes++; throw Error('disk full'); };
  try {
    holds(f)[0].callbacks.onAction();
    const action = lastDialog(f).actions[1].action;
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
test('a metadata-only index can be cleared and resynced without showing a false filter miss', async () => {
  const f = form({ lastSyncedAt: 123 });
  const { CatalogPeople } = h.load('utils/CatalogPeople.ts');
  const index = new CatalogPeople(), [film] = A.snapshot.items;
  index.applyPage([{ item: film, signature: 'a'.repeat(64) }]);
  index.applyPage([{ item: { ...film, People: [] }, signature: 'b'.repeat(64) }]);
  A.snapshot.personCache = index.snapshot([film.Id]);
  A.snapshot.actors = rankActors(A.snapshot.items, A.snapshot.personCache);
  A.local.saveCatalogSnapshot(A.snapshot);
  f.view.refreshActors();
  assert.equal(f.view.profiles.length, 0);
  assert.equal(f.view.actorIndexPresent, true);
  assert.equal(f.view.hasActorProfiles, false);
  const r = render('Index', { appService: A, sessionClient: A.client, ready: true, signedIn: true, tab: 3,
    lastSyncedAt: 123, actorIndexPresent: f.view.actorIndexPresent, hasActorProfiles: f.view.hasActorProfiles,
    profiles: f.view.profiles });
  assert.ok(button(r, 'sync_library'));
  assert.equal(button(r, 'remove'), undefined);
  assert.equal(flat(r.roots).some(n => n.args?.[0] === 'app.string.no_filter_matches'), false);
  button(r, 'actor_clear_cache').attrs.onClick[0]();
  await lastDialog(r).actions[0].action();
  assert.deepEqual(ids(), ['a', 'b']);
  button(r, 'actor_clear_cache').attrs.onClick[0]();
  await lastDialog(r).actions[1].action();
  assert.deepEqual(ids(), []);
  assert.equal(r.view.actorIndexPresent, false);
  assert.equal(A.snapshot.items.length, 1);
  assert.equal(A.snapshot.personCache.fingerprints.length, 1);
});
test('clear remains available for a filtered-empty list with a stale summary index', async () => {
  const f = form({ profiles: [], actorQuery: 'no-name-matches' }); A.snapshot.actors = [];
  f.view.refreshActors(); assert.equal(f.view.profiles.length, 0); assert.equal(f.view.actorIndexPresent, true);
  const rawPeople = JSON.stringify(A.snapshot.items[0].People);
  button(f, 'actor_clear_cache').attrs.onClick[0](); await lastDialog(f).actions[1].action();
  assert.equal(f.view.actorIndexPresent, false); assert.equal(f.view.profiles.length, 0); assert.equal(JSON.stringify(A.snapshot.items[0].People), rawPeople); assert.deepEqual(A.snapshot.personCache.people, []); assert.deepEqual(A.snapshot.personCache.credits, []);
});
test('actual single remove button opens confirmation and cancel leaves the index unchanged', async () => {
  const f = form(); button(f, 'remove').attrs.onClick[0](); const dialog = lastDialog(f); assert.ok(dialog);
  assert.equal(f.normalize(dialog.message), 'app.string.actor_remove_confirm');
  await dialog.actions[0].action(); assert.deepEqual(ids(), ['a','b']); assert.equal(f.view.actorRemoving, false);
});
test('actual single confirmation persists removal and refreshes actor profiles', async () => {
  const f = form(); button(f, 'remove').attrs.onClick[0](); await lastDialog(f).actions[1].action();
  assert.deepEqual(ids(), ['b']); assert.deepEqual(Array.from(f.view.profiles, p => p.person.Id), ['b']); assert.equal(f.view.actorRemoving, false); assert.equal(f.view.actorIndexPresent, true); assert.equal(f.view.message, '');
});
test('actual clear action requires confirmation and preserves the library after acceptance', async () => {
  const f = form(); button(f, 'actor_clear_cache').attrs.onClick[0](); const dialog = lastDialog(f);
  assert.equal(f.normalize(dialog.message), 'app.string.actor_clear_confirm'); assert.deepEqual(ids(), ['a','b']);
  await dialog.actions[1].action(); assert.deepEqual(ids(), []); assert.equal(f.view.profiles.length, 0); assert.equal(f.view.actorIndexPresent, false); assert.equal(A.snapshot.items.length, 1);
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
  await dialog.actions[1].action(); assert.deepEqual(Array.from(oldLocal.snapshot().actors, a=>a.person.Id).sort(), ['a','b']);
});
test('a newer confirmation invalidates an older actor selection', async () => {
  const f = form(), actions=flat(f.roots).filter(n=>n.type==='Button'&&n.attrs.accessibilityText?.[0]==='app.string.remove');
  actions[0].attrs.onClick[0](); const first=lastDialog(f); actions[1].attrs.onClick[0](); const second=lastDialog(f);
  await first.actions[1].action(); assert.deepEqual(ids(), ['a','b']); await second.actions[1].action(); assert.deepEqual(ids(), ['a']);
});
test('a write failure keeps the visible profiles and exposes the localized error identity', async () => {
  const f=form(), local=A.local, original=local.saveCatalogSnapshot; local.saveCatalogSnapshot=()=>{throw Error('disk full')};
  try {button(f,'remove').attrs.onClick[0]();await lastDialog(f).actions[1].action();}finally{local.saveCatalogSnapshot=original;}
  assert.deepEqual(ids(),['a','b']);assert.equal(f.view.profiles.length,2);assert.equal(f.view.message,'sync_cache_write_failed');assert.equal(f.view.actorRemoving,false);
});
test('duplicate confirmation callbacks cannot enqueue two writes', async () => {
  const f=form(), original=A.removeActorCache, gate=h.deferred();let calls=0;
  A.removeActorCache=async(...args)=>{++calls;await gate.promise;return original.apply(A,args)};
  try {button(f,'remove').attrs.onClick[0]();const action=lastDialog(f).actions[1].action;const first=action();await action();assert.equal(calls,1);gate.resolve();await first;assert.deepEqual(ids(),['b']);}finally{A.removeActorCache=original;gate.resolve();}
});
for (const prop of ['syncing','actorRemoving']) test('buttons remain disabled during '+prop,()=>{
  const f=form({[prop]:true});assert.equal(button(f,'remove').attrs.enabled[0],false);assert.equal(button(f,'actor_clear_cache').attrs.enabled[0],false);
});
(async()=>{for(const[name,run]of tests){await run();console.log('PASS '+name)}console.log(tests.length+' actor cache removal UI cases passed. SDK trees do not prove native geometry or OS lifecycle.');})().catch(e=>{console.error(e);process.exitCode=1});
