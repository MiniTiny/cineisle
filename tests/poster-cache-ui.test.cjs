const assert=require('node:assert/strict');const{render,flat,button}=require('./brand-forms.test.cjs');
const tests=[],test=(name,fn)=>tests.push([name,fn]),settle=async()=>{for(let n=0;n<5;n++)await new Promise(setImmediate)};
const deferred=()=>{let resolve,reject;const promise=new Promise((a,b)=>{resolve=a;reject=b});return{promise,resolve,reject}};
const field=f=>flat(f.roots).find(n=>n.type==='TextInput'&&n.attrs.accessibilityText?.[0]==='app.string.poster_cache_capacity');
function page(props={},scale=1){const f=render('Settings',{deviceVisible:true,posterCapacity:'20',posterKnown:true,posterBytes:1048576,posterFiles:3,...props},scale);f.view.ownerClient=f.AppService.client;return f}
for(const[w,h,s]of[[320,700,1],[320,700,2],[760,360,1],[760,360,2]])test(`poster settings share the scroll at ${w}x${h}/${s}x`,()=>{const f=page({viewportWidth:w,viewportHeight:h},s);assert.equal(flat(f.roots).filter(n=>n.type==='Scroll').length,1);assert.equal(field(f).attrs.type[0],3);assert.equal(field(f).attrs.maxLength[0],3);for(const name of['poster_options_save','poster_cache_clear','network_options_save','lock_save'])assert.ok(button(f,name))});
test('capacity and checkbox callbacks save an app preference without editing account data',async()=>{const f=page();field(f).attrs.onChange[0]('40');await button(f,'poster_options_save').attrs.onClick[0]();assert.deepEqual(f.events.find(e=>e[0]==='posterSave')[1],{enabled:true,maxMb:40});assert.equal(f.view.posterCapacity,'40');assert.ok(!f.events.some(e=>e[0]==='save'))});
test('turning disk cache off preserves stored quota, even with an invalid disabled draft',async()=>{const f=page({posterEnabled:false,posterCapacity:'0'});assert.equal(field(f).attrs.enabled[0],false);await button(f,'poster_options_save').attrs.onClick[0]();assert.deepEqual(f.events.find(e=>e[0]==='posterSave')[1],{enabled:false,maxMb:20})});
test('invalid capacity is visible and is never persisted',async()=>{for(const v of['0','201','1.5','1e2','']){const f=page({posterCapacity:v});await button(f,'poster_options_save').attrs.onClick[0]();assert.equal(f.view.posterMessage,'poster_options_invalid');assert.equal(f.view.posterCapacity,v);assert.ok(!f.events.some(e=>e[0]==='posterSave'))}});
test('clear uses explicit confirmation and a hidden confirmation cannot later remove files',async()=>{const f=page();button(f,'poster_cache_clear').attrs.onClick[0]();const dialog=f.events.find(e=>e[0]==='dialog')[1];assert.equal(dialog.message,'poster_cache_clear_confirm');assert.ok(!f.events.some(e=>e[0]==='posterClear'));await dialog.buttons[1].action();assert.ok(f.events.some(e=>e[0]==='posterClear'));assert.equal(f.view.posterMessage,'poster_cache_cleared');const old=page();button(old,'poster_cache_clear').attrs.onClick[0]();const pending=old.events.find(e=>e[0]==='dialog')[1];old.view.onPageHide();await pending.buttons[1].action();assert.ok(!old.events.some(e=>e[0]==='posterClear'))});
test('rollback failure remains distinct and cache size stays unconfirmed on stat failure',async()=>{const cache={snapshot:()=>({enabled:true,maxMb:20}),save:async()=>{throw Error('poster_options_restore_failed')},usage:async()=>{throw Error('storage unavailable')}};const f=page({posterCache:cache});await f.view.savePosters();assert.equal(f.view.posterKnown,false);assert.match(f.view.posterMessage,/poster_options_restore_failed/);assert.match(f.view.posterMessage,/poster_cache_unavailable/);assert.equal(f.view.posterCapacity,'20');cache.usage=async()=>({bytes:0,files:0,issue:''});await f.view.savePosters();assert.equal(f.view.posterMessage,'poster_options_restore_failed')});
test('clear failure is not displayed as success and remaining bytes are re-read',async()=>{const f=page({posterCache:{snapshot:()=>({enabled:true,maxMb:20}),clear:async()=>{throw Error('failed')},usage:async()=>({bytes:500,files:1,issue:''})}});f.view.clearPosters();await f.events.find(e=>e[0]==='dialog')[1].buttons[1].action();assert.equal(f.view.posterMessage,'poster_cache_clear_failed');assert.equal(f.view.posterBytes,500);assert.equal(f.view.posterFiles,1)});
function image(props={}){const calls=[],gate=deferred();const cache={request(account,target,fetch,online,allowed){calls.push({account,target,online,allowed});return{result:gate.promise,cancel(){calls.push('cancel')}}},forget:async key=>calls.push(['forget',key])};const f=render('CachedImage',{imageId:'one',tag:'tag',posterCache:cache,...props});f.AppService.client.session.serverId='server';f.view.aboutToAppear();return{...f,calls,gate}}
test('image fetch waits for actual visibility and its descriptor contains no credential URL',async()=>{const f=image();assert.equal(f.calls.length,0);f.view.visibleArea(true);assert.equal(f.calls[0].account,'server\0a');assert.equal(f.calls[0].target.id,'one');assert.equal(f.calls[0].target.width,480);assert.equal(f.calls[0].online(),true);assert.ok(!('url'in f.calls[0].target));f.gate.resolve({key:'opaque',bytes:new ArrayBuffer(4)});await settle();assert.equal(f.view.bitmap.fixtureBitmap,true)});
for(const reason of['hidden','locked','account','disappear'])test(reason+' blocks a late image from reaching the new view',async()=>{const f=image();f.view.visibleArea(true);if(reason==='hidden')f.view.visibleArea(false);if(reason==='locked'){f.view.locked=true;f.view.lockChanged()}if(reason==='account'){f.AppService.client={session:{userId:'another'}};f.view.reload()}if(reason==='disappear')f.view.aboutToDisappear();f.gate.resolve({key:'opaque',bytes:new ArrayBuffer(4)});await settle();assert.equal(f.view.bitmap,undefined);assert.ok(f.calls.includes('cancel'))});
test('manual offline is passed to cache lookup and cannot silently authorize image HTTP',async()=>{const f=image();f.settings.offline=true;f.view.visibleArea(true);assert.equal(f.calls[0].online(),false);f.gate.resolve({key:'cached',bytes:new ArrayBuffer(4)});await settle();assert.equal(f.view.bitmap.fixtureBitmap,true)});
test('a decoded bitmap arriving after a reused row is released and stays off screen',async()=>{const decode=deferred();let released=0;const f=image({posterDecode:()=>decode.promise});f.view.visibleArea(true);f.gate.resolve({key:'one',bytes:new ArrayBuffer(4)});await settle();f.view.visibleArea(false);decode.resolve({release:async()=>released++});await settle();assert.equal(released,1);assert.equal(f.view.bitmap,undefined)});
test('currently displayed pixelmaps survive until replacement completes and release on disappearance',async()=>{const f=image();f.view.visibleArea(true);f.gate.resolve({key:'one',bytes:new ArrayBuffer(4)});await settle();f.view.reload();assert.equal(f.events.filter(e=>e[0]==='releaseBitmap').length,0);flat(f.roots).find(n=>n.type==='Image').attrs.onComplete[0]();await settle();assert.equal(f.events.filter(e=>e[0]==='releaseBitmap').length,1);await settle();f.view.aboutToDisappear();await settle();assert.ok(f.events.filter(e=>e[0]==='releaseBitmap').length>=2)});
const listId = 'b7dce31747b94c9d84091aa286a2bf4b';
const profileId = 'B7DCE317-47B9-4C9D-8409-1AA286A2BF4B';
test('profile ID spelling changes preserve the request, its original route and visible bitmap', async () => {
  const f = image({ imageId: listId });
  f.view.visibleArea(true);
  f.view.imageId = profileId;
  f.view.imageChanged();
  assert.equal(f.calls.length, 1);
  assert.equal(f.calls[0].target.id, listId);
  assert.equal(f.calls[0].allowed(), true);
  f.gate.resolve({ key: 'current', bytes: new ArrayBuffer(4) });
  await settle();
  const bitmap = f.view.bitmap;
  assert.ok(bitmap?.fixtureBitmap);
  f.view.imageId = listId;
  f.view.imageChanged();
  assert.equal(f.view.bitmap, bitmap);
  assert.equal(f.calls.length, 1);
  f.view.aboutToDisappear();
});
for (const change of ['different', 'opaque', 'retagged', 'owner', 'lock']) {
  test('an alias cannot bypass ' + change + ' invalidation', async () => {
    const f = image({ imageId: change === 'opaque' ? 'Artist' : listId });
    f.view.visibleArea(true);
    if (change === 'owner') f.AppService.client = { session: { userId: 'second' } };
    if (change === 'lock') f.view.locked = true;
    f.view.imageId = change === 'different' ? listId.replace('b', 'c') : change === 'opaque' ? 'artist' : profileId;
    f.view.imageChanged();
    if (change === 'retagged') { f.view.tag = 'second-tag'; f.view.reload(); }
    assert.equal(f.calls[0].allowed(), false);
    assert.equal(f.calls[1], 'cancel');
    if (change === 'owner' || change === 'lock') assert.equal(f.calls.length, 2);
    else {
      assert.equal(f.calls[2].target.id, f.view.imageId);
      assert.equal(f.calls[2].target.tag, f.view.tag);
    }
    f.view.aboutToDisappear();
    f.gate.resolve({ key: 'old', bytes: new ArrayBuffer(4) });
    await settle();
    assert.equal(f.view.bitmap, undefined);
  });
}
test('a failed request may be retried under its equivalent UUID', async () => {
  const f = image({ imageId: listId });
  f.view.visibleArea(true);
  f.gate.reject(Error('poster_missing'));
  await settle();
  f.view.imageId = profileId;
  f.view.imageChanged();
  assert.equal(f.calls.at(-1).target.id, profileId);
  await settle();
  f.view.aboutToDisappear();
});
(async()=>{for(const[name,fn]of tests){await fn();console.log('PASS '+name)}console.log(`${tests.length} poster UI regressions passed. SDK callbacks and bitmap fixtures do not prove native raster pixels.`)})().catch(e=>{console.error(e);process.exitCode=1});
