// Real SDK builder compilation and registered UI callbacks; no native geometry claim.
const assert=require('node:assert/strict');
const {render,flat,button}=require('./brand-forms.test.cjs');
const tests=[],test=(name,fn)=>tests.push([name,fn]);
const members=[{Id:'m',Name:'Film',Type:'Movie'},{Id:'s',Name:'Show',Type:'Series'},{Id:'e',Name:'Episode',Type:'Episode'}];
for(const [width,scale]of [[320,1],[320,2],[760,2]])test(`collection ${width}vp/${scale}x groups members in one scrolling grid`,()=>{
 const f=render('Collection',{item:{Id:'box',Name:'A collection',Type:'BoxSet'},items:members,loaded:true,viewportWidth:width},scale),nodes=flat(f.roots);
 assert.deepEqual(f.events.filter(e=>e[0]==='card').map(e=>e[1]),['m','s','e']);assert.equal(nodes.filter(n=>n.type==='Grid').length,1);assert.ok(nodes.filter(n=>n.type==='Text').some(n=>n.args[0]==='app.string.media_episode'));
 assert.equal(button(f,'play'),undefined);assert.equal(button(f,'download'),undefined);button(f,'back').attrs.onClick[0]();assert.deepEqual(f.events.at(-1),['back']);
});
test('collection loading/error never renders a false empty success; empty response does',()=>{
 for(const state of [{busy:true},{message:'network_failed'}]){const f=render('Collection',{...state,loaded:false});assert.ok(!flat(f.roots).some(n=>n.type==='Text'&&n.args[0]==='app.string.collection_empty'));}
 assert.ok(flat(render('Collection',{loaded:true}).roots).some(n=>n.type==='Text'&&n.args[0]==='app.string.collection_empty'));
});
const h = require('./feature-regression.test.cjs');
const { LocalStore } = h.load('service/LocalStore.ets');
const { ExperienceStore } = h.load('service/ExperienceStore.ets');
let serial = 0;
function downloads(initial = {}) {
  const session = h.session('download-' + ++serial);
  const local = new LocalStore(h.context, session), store = new ExperienceStore(local);
  store.update(next => Object.assign(next, { sourcePreference: 'Original' }, initial));
  const f = render('Settings', { deviceVisible: true, locked: false, fixtureSession: session, experienceStore: store });
  for (const other of ['loadAppearance', 'loadLanguage', 'loadMediaLanguages', 'loadNetworkDraft', 'loadPosters', 'loadEngine', 'loadDeviceName']) {
    f.view[other] = () => {};
  }
  const draw = () => { f.roots.length = 0; f.view.initialRender(); };
  f.view.aboutToAppear();
  draw();
  const box = key => flat(f.roots).find(n => n.type === 'Checkbox' && n.attrs.accessibilityText[0] === 'app.string.' + key);
  const change = key => box(key).attrs.onChange[0];
  const cold = () => new ExperienceStore(new LocalStore(h.context, session)).snapshot();
  return { ...f, store, local, draw, box, change, cold };
}
test('network settings discard roaming actions from an earlier mobile permission', () => {
  const f = downloads(), disabled = f.change('download_roaming');
  assert.equal(f.box('download_roaming').attrs.enabled[0], false);
  f.change('download_mobile')(true); f.draw();
  disabled(true);
  assert.equal(f.cold().downloadRoaming, false);
  const allow = f.change('download_roaming');
  allow(true); f.draw();
  assert.equal(f.cold().downloadRoaming, true);
  f.change('download_mobile')(false); f.draw();
  assert.equal(f.cold().downloadRoaming, false);
  assert.equal(f.box('download_roaming').attrs.enabled[0], false);
  f.change('download_mobile')(true); f.draw();
  allow(true);
  assert.equal(f.cold().downloadMobile, true);
  assert.equal(f.cold().downloadRoaming, false);
});
test('stale network and source actions reload newer account choices without writing', () => {
  const f = downloads({ downloadMobile: true });
  const clear = button(f, 'clear_source_preference').attrs.onClick[0];
  f.store.update(next => { next.sourcePreference = 'New'; next.downloadMobile = false; });
  const saved = [];
  f.store.changed = next => saved.push(next);
  clear(); f.draw();
  assert.equal(f.view.preference, 'New');
  assert.equal(f.cold().sourcePreference, 'New');
  assert.deepEqual(saved, []);
  f.store.update(next => { next.downloadMobile = true; next.downloadRoaming = true; });
  saved.length = 0;
  f.change('download_mobile')(true); f.draw();
  assert.deepEqual(saved, []);
  assert.equal(f.box('download_roaming').attrs.select[0], true);
  assert.equal(f.cold().downloadRoaming, true);
});
for (const [reason, invalidate] of [
  ['hidden and shown', f => { f.view.onPageHide(); f.view.onPageShow(); }],
  ['PIN cycle', f => { f.view.locked = true; f.view.deviceLockChanged(); f.view.locked = false; }],
  ['lock service', f => { f.AppLock.permit = () => false; }],
  ['session', f => { f.AppService.client.session.token = 'replaced'; }],
  ['client', f => { f.AppService.client = { ...f.AppService.client }; }],
  ['store', f => { f.AppService.experience = new ExperienceStore(f.local); }]
]) test('obsolete download controls cannot change the account file after ' + reason, () => {
  const f = downloads({ downloadMobile: true }), before = f.cold();
  const mobile = f.change('download_mobile'), roaming = f.change('download_roaming');
  const reuse = f.change('remember_source'), clear = button(f, 'clear_source_preference').attrs.onClick[0];
  invalidate(f);
  roaming(true); mobile(false); reuse(false); clear();
  assert.deepEqual(f.cold(), before);
});
test('a failed network write rebinds the checkbox and permits a fresh retry', () => {
  const f = downloads(), before = f.cold(), change = f.change('download_mobile');
  const io = h.platform.get('@ohos.file.fs'), rename = io.renameSync;
  io.renameSync = (src, dst) => {
    if (dst === f.local.directory + '/experience.json') throw Error('network rename failed');
    return rename(src, dst);
  };
  try { change(true); } finally { io.renameSync = rename; }
  f.draw();
  assert.deepEqual(f.cold(), before);
  assert.equal(f.box('download_mobile').attrs.select[0], false);
  assert.ok(f.view.downloadMessage);
  change(true);
  assert.deepEqual(f.cold(), before);
  f.change('download_mobile')(true); f.draw();
  assert.equal(f.cold().downloadMobile, true);
  assert.equal(f.cold().sourcePreference, 'Original');
  assert.equal(f.view.downloadMessage, '');
});
test('returning to Settings shows the current network and version preferences', () => {
  const f = downloads();
  f.view.onPageHide();
  f.store.update(next => {
    next.downloadMobile = true; next.downloadRoaming = true;
    next.rememberDownloadSource = false; next.sourcePreference = 'Updated';
  });
  f.view.onPageShow(); f.draw();
  assert.equal(f.box('download_mobile').attrs.select[0], true);
  assert.equal(f.box('download_roaming').attrs.select[0], true);
  assert.equal(f.box('remember_source').attrs.select[0], false);
  assert.equal(f.view.preference, 'Updated');
});
test('a late file error after rename shows the committed roaming permission', () => {
  const f = downloads({ downloadMobile: true });
  const io = h.platform.get('@ohos.file.fs'), rename = io.renameSync, close = io.closeSync;
  let renamed = false;
  io.renameSync = (src, dst) => {
    rename(src, dst);
    if (dst === f.local.directory + '/experience.json') renamed = true;
  };
  io.closeSync = file => {
    close(file);
    if (renamed) throw Error('late close error');
  };
  try { f.change('download_roaming')(true); }
  finally { io.renameSync = rename; io.closeSync = close; }
  f.draw();
  assert.equal(f.cold().downloadRoaming, true);
  assert.equal(f.box('download_roaming').attrs.select[0], true);
  assert.ok(flat(f.roots).some(n => n.type === 'Text' && n.args[0] === 'late close error'));
});
function player(){const calls=[];const f=render('Player',{alive:true,visible:true,route:{item:{Id:'a',Name:'Film',Type:'Movie'},sources:[]},state:'playing',duration:60000,playbackPosition:20000,controller:{seek:v=>calls.push(['seek',v]),setSpeed:v=>calls.push(['speed',v])},system:{sync:()=>{},refreshAutoPiP:()=>{}}});return {...f,calls};}
test('SDK registers exclusive one-finger pan and commits only on release',()=>{
 const f=player(),pan=f.gestures.find(g=>g.type==='PanGesture');assert.equal(pan.args[0].fingers,1);pan.callbacks.onActionStart({fingerList:[{localX:130,localY:100}],offsetX:30,offsetY:0});pan.callbacks.onActionUpdate({offsetX:60,offsetY:0});assert.equal(f.calls.length,0);pan.callbacks.onActionEnd();assert.deepEqual(f.calls,[['seek',25400]]);
 const cancelled=player(),p=cancelled.gestures.find(g=>g.type==='PanGesture');p.callbacks.onActionStart({fingerList:[{localX:130,localY:100}],offsetX:30,offsetY:0});p.callbacks.onActionCancel();p.callbacks.onActionEnd();assert.equal(cancelled.calls.length,0);
});
test('SDK long-press cancellation and lock restore speed; double-tap and pinch reach actual methods',()=>{
 const f=player(),hold=f.gestures.find(g=>g.type==='LongPressGesture');hold.callbacks.onAction({fingerList:[{localX:100,localY:100}]});assert.equal(f.view.speed,2);hold.callbacks.onActionCancel();assert.equal(f.view.speed,1);
 const tap=f.gestures.find(g=>g.type==='TapGesture');assert.equal(tap.args[0].count,2);tap.callbacks.onAction({fingerList:[{localX:300,localY:100}]});assert.deepEqual(f.calls.at(-1),['seek',35000]);
 const pinch=f.gestures.find(g=>g.type==='PinchGesture');assert.equal(pinch.args[0].fingers,2);pinch.callbacks.onActionUpdate({scale:1.3});assert.equal(f.view.zoomed,true);hold.callbacks.onAction({fingerList:[{localX:100,localY:100}]});button(f,'controls_lock').attrs.onClick[0]();assert.equal(f.view.speed,1);assert.equal(f.view.controlsLocked,true);
});
(async()=>{for(const [n,f]of tests){await f();console.log('PASS '+n);}console.log(`${tests.length} other parity UI regressions passed. SDK callback fixtures do not prove physical gestures or native geometry.`);})().catch(e=>{console.error(e);process.exitCode=1;});
