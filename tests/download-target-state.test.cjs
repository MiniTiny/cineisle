// Actual source selection, service admission and SDK Detail callbacks; native transfers remain a separate acceptance.
const assert=require('node:assert/strict'),h=require('./feature-regression.test.cjs'),forms=require('./brand-forms.test.cjs');
const {AppService:A}=h.load('service/AppService.ets'),{chooseDownloadSource}=h.load('utils/DownloadSource.ts');
const tests=[],test=(name,action)=>tests.push([name,action]);
const sources=()=>[{Id:'A',Name:'Original 4K',Container:'mp4',Size:1024,MediaStreams:[]},{Id:'B',Name:'Compatible 1080p',Container:'mp4',Size:1024,MediaStreams:[]}];
const item=(extra={})=>({...h.film('target-film'),CanDownload:true,MediaSources:sources(),...extra});
const record=(source,state='complete')=>({id:'target-film',item:item(),mediaSourceId:source,sourceName:source==='B'?'Compatible 1080p':'Original 4K',state,path:'/fixture/'+source+'.mp4',progress:state==='complete'?1:.25});
function page(props={},scale=1){const f=forms.render('Detail',{fixtureSession:h.session('a'),item:item(),loaded:true,busy:false,preferredDownloadName:'Compatible 1080p',downloadSources:sources(),...props},scale);f.settings.sourcePreference='Compatible 1080p';return f;}
const dialogs=f=>f.events.filter(e=>e[0]==='customDialog').map(e=>e[1].data);
function confirm(f){f.view.download();const dialog=dialogs(f).at(-1);assert.ok(dialog);return dialog.actions[1].action;}
async function transfer(remember=true,name='Compatible 1080p',explicit=''){
 h.reset();const client=h.activate();A.experience.update(s=>{s.rememberDownloadSource=remember;s.sourcePreference=name});const candidates=sources(),made=[];client.playbackInfo=async()=>({MediaSources:candidates});client.stream=(_id,source)=>'https://example.invalid/synthetic/'+source;h.platform.get('@ohos.request').downloadFile=async(_context,options)=>{made.push(options);return{on(){},delete:async()=>true}};await A.download(item(),explicit);return{client,made,candidates,record:A.downloads[0]};
}
test('independent exact-name,explicit,legacy-container and stable-first selection contract',()=>{
 const list=sources();assert.equal(chooseDownloadSource(list,'','Compatible 1080p'),list[1]);assert.equal(chooseDownloadSource(list,'A','Compatible 1080p'),list[0]);assert.equal(chooseDownloadSource(list,'missing','Compatible 1080p'),undefined);
 for(const name of ['','missing','compatible 1080p',' Compatible 1080p '])assert.equal(chooseDownloadSource(list,'',name),list[0]);
 assert.equal(chooseDownloadSource(undefined),undefined);assert.equal(chooseDownloadSource([]),undefined);const duplicate=[{Id:'first',Name:'Same'},{Id:'second',Name:'Same'}];assert.equal(chooseDownloadSource(duplicate,'','Same'),duplicate[0]);const legacy=[{Id:'old',Container:'mkv'},{Id:'new',Name:'mp4'}];assert.equal(chooseDownloadSource(legacy,'','mkv'),legacy[0]);const before=JSON.stringify(list);Object.freeze(list);list.forEach(Object.freeze);assert.equal(chooseDownloadSource(list,'B'),list[1]);assert.equal(JSON.stringify(list),before);
});
for(const [name,remember,pref,explicit,expected]of[
 ['remembered',true,'Compatible 1080p','','B'],['disabled',false,'Compatible 1080p','','A'],['absent',true,'','','A'],['unmatched',true,'Missing version','','A'],['case-sensitive',true,'compatible 1080p','','A'],['explicit-first',true,'Compatible 1080p','A','A'],['explicit-second',false,'','B','B']
])test('actual download admission preserves '+name+' source contract',async()=>{const f=await transfer(remember,pref,explicit);assert.equal(f.record.mediaSourceId,expected);assert.ok(f.made[0].url.endsWith('/'+expected));assert.equal(A.local.downloads()[0].mediaSourceId,expected);assert.equal(f.record.sourceName,expected==='B'?'Compatible 1080p':'Original 4K')});
test('actual admission rejects an invalid captured source before any native task or preference update',async()=>{
 h.reset();const client=h.activate();client.playbackInfo=async()=>({MediaSources:sources()});A.experience.update(s=>{s.sourcePreference='Compatible 1080p'});let created=0;h.platform.get('@ohos.request').downloadFile=async()=>{created++;throw Error('must not reach native create')};await assert.rejects(A.download(item(),'missing'),/no_download_source/);assert.equal(created,0);assert.equal(A.downloads.length,0);assert.equal(A.experience.snapshot().sourcePreference,'Compatible 1080p');
});
test('download source data reads actual PlaybackInfo and rejects stale accounts before and after the request',async()=>{
 const {loadDownloadSources}=h.load('service/DetailData.ets');h.reset();const client=h.activate(),list=sources();let calls=0;client.playbackInfo=async id=>{assert.equal(id,'target-film');calls++;return{MediaSources:list}};
 assert.equal(await loadDownloadSources(client,'target-film'),list);assert.equal(calls,1);h.activate('other');await assert.rejects(loadDownloadSources(client,'target-film'),/login_required/);assert.equal(calls,1);
 const current=A.client,gate=h.deferred();current.playbackInfo=()=>gate.promise;const pending=loadDownloadSources(current,'target-film');h.activate('third');gate.resolve({MediaSources:list});await assert.rejects(pending,/login_required/);
});
function refreshPage(metadata=item(),request=async()=>sources(),extra={}){
 const calls=[];const f=page({loaded:false,downloadSources:undefined,detailData:{loadDetail:async()=>({item:metadata,children:[],offline:false,warning:'',...extra.content}),loadDownloadSources:async(client,id)=>{calls.push([client,id]);return request()}},...extra});return{f,calls};
}
test('fresh authoritative download names can differ from detail names without changing playback metadata',async()=>{
 const metadata=item({MediaSources:sources().map(s=>({...s,Name:'Different metadata '+s.Id}))}),b=record('B'),{f,calls}=refreshPage(metadata,async()=>sources(),{records:[b]});await f.view.refresh();assert.equal(calls.length,1);assert.equal(calls[0][1],'target-film');assert.equal(f.view.downloadSource().Id,'B');assert.equal(f.view.downloadRecord(),b);assert.equal(f.view.downloadLabel(),'Compatible 1080p');assert.equal(f.view.item,metadata);assert.equal(f.view.record(),undefined);assert.equal(f.view.sourceId,'');
});
test('PlaybackInfo permits download when item metadata has no sources',async()=>{
 const {f}=refreshPage(item({MediaSources:[]}));await f.view.refresh();assert.equal(f.view.canDownload(),true);assert.equal(f.view.downloadSource().Id,'B');await confirm(f)();assert.deepEqual(f.events.find(e=>e[0]==='download'),['download','target-film','B']);
});
for (const Type of ['Movie', 'Episode']) for (const state of ['complete', 'downloading', 'queued']) {
  test(Type + ' with no metadata sources offers B instead of acting on ' + state + ' A', async () => {
    const a = record('A', state);
    const f = page({ item: item({ Type, MediaSources: [] }), records: [a], downloadSources: [sources()[1]] });
    f.view.updateDownload();
    assert.equal(f.view.record(), a);
    assert.equal(f.view.downloadRecord(), undefined);
    assert.equal(f.view.downloadState, '');
    assert.equal(f.view.downloadLabel(), 'Compatible 1080p');
    assert.ok(forms.button(f, 'download'));
    assert.equal(forms.button(f, 'remove_download'), undefined);
    assert.equal(forms.button(f, 'stop_download'), undefined);
    await confirm(f)();
    assert.deepEqual(f.events.filter(e => ['download', 'removeDownload'].includes(e[0])), [['download', 'target-film', 'B']]);
  });
}
test('refresh retires the A removal prompt when only B becomes available', async () => {
  const a = record('A');
  let list = [sources()[0]];
  const { f } = refreshPage(item({ MediaSources: undefined }), async () => list, { records: [a] });
  await f.view.refresh();
  assert.equal(f.view.downloadRecord(), a);
  const oldRemove = confirm(f);
  list = [sources()[1]];
  await f.view.refresh();
  await oldRemove();
  assert.equal(f.view.downloadRecord(), undefined);
  assert.equal(f.view.record(), a);
  assert.equal(f.events.some(e => e[0] === 'removeDownload'), false);
  await confirm(f)();
  assert.deepEqual(f.events.find(e => e[0] === 'download'), ['download', 'target-film', 'B']);
});
test('matching a preferred name never substitutes a sibling ID from a previous source list', async () => {
  const a = { ...record('A'), sourceName: 'Compatible 1080p' };
  const { f } = refreshPage(item({ MediaSources: [] }), async () => sources(), { records: [a] });
  await f.view.refresh();
  assert.equal(f.view.downloadRecord(), undefined);
  await confirm(f)();
  assert.deepEqual(f.events.find(e => e[0] === 'download'), ['download', 'target-film', 'B']);
});
test('a B record arriving while B is being confirmed cannot remove A or duplicate B', async () => {
  const a = record('A'), b = record('B');
  const f = page({ item: item({ MediaSources: [] }), records: [a] });
  assert.equal(f.view.downloadRecord(), undefined);
  const download = confirm(f);
  f.AppService.downloads = [a, b];
  f.view.updateDownload();
  await download();
  assert.equal(f.events.some(e => ['download', 'removeDownload'].includes(e[0])), false);
  assert.equal(f.view.downloadRecord(), b);
  const removed = [];
  f.AppService.removeDownload = async r => removed.push(r);
  await confirm(f)();
  assert.deepEqual(removed, [b]);
});
test('missing source lists retain access to a known local task without guessing a new download', async () => {
  const a = record('A');
  const { f } = refreshPage(item({ MediaSources: [] }), async () => [], { records: [a] });
  await f.view.refresh();
  assert.equal(f.view.downloadRecord(), a);
  assert.equal(f.view.downloadLabel(), 'Original 4K');
  const removed = [];
  f.AppService.removeDownload = async r => removed.push(r);
  await confirm(f)();
  assert.deepEqual(removed, [a]);
  assert.equal(f.events.some(e => e[0] === 'download'), false);
});
for (const source of ['A', 'legacy']) test('explicit ' + source + ' file owns the removal when B is preferred', async () => {
  const a = record('A'), b = record('B');
  if (source === 'legacy') { delete a.mediaSourceId; a.sourceName = ''; }
  const f = page({ item: item({ MediaSources: [] }), downloadPath: a.path, offlinePath: a.path,
    sourceId: a.mediaSourceId ?? '', records: [b, a] });
  f.view.updateDownload();
  assert.equal(f.view.downloadRecord(), a);
  const removed = [];
  f.AppService.removeDownload = async target => removed.push(target);
  const action = confirm(f);
  await action();
  await action();
  assert.deepEqual(removed, [a]);
  assert.equal(f.events.some(e => e[0] === 'download'), false);
});
test('default source order follows admission PlaybackInfo rather than stale detail order',async()=>{
 const {f}=refreshPage(item(),async()=>sources().reverse());f.settings.rememberDownloadSource=false;await f.view.refresh();assert.equal(f.view.downloadSource().Id,'B');assert.equal(f.view.sourceId,'');f.view.download();const picker=f.events.findLast(e=>e[0]==='downloadVersionDialog')[1];assert.equal(picker.choices[0].id,'B');await picker.onSelect('B');assert.deepEqual(f.events.find(e=>e[0]==='download'),['download','target-film','B']);
});
test('unmatched names still follow the first actual admission source',async()=>{
 const {f}=refreshPage(item(),async()=>sources().reverse());f.settings.sourcePreference='Not present';await f.view.refresh();assert.equal(f.view.downloadSource().Id,'B');assert.equal(f.view.downloadLabel(),'Compatible 1080p');
});
test('failed source resolution retains fresh metadata and error without offering guessed creation',async()=>{
 const metadata=item({Overview:'fresh'}),{f}=refreshPage(metadata,async()=>{throw Error('network_failed')});await f.view.refresh();assert.equal(f.view.item,metadata);assert.equal(f.view.loaded,true);assert.equal(f.view.canDownload(),false);assert.equal(f.view.message,'network_failed');f.view.download();assert.equal(dialogs(f).length,0);
});
test('known remembered records stay removable when source resolution is unavailable',async()=>{
 const b=record('B'),{f}=refreshPage(item(),async()=>{throw Error('network_failed')},{records:[b]});await f.view.refresh();assert.equal(f.view.downloadRecord(),b);await confirm(f)();assert.ok(f.events.some(e=>e[0]==='removeDownload'));
});
test('empty authoritative sources cannot silently select metadata A or an obsolete preferred task',async()=>{
 const {f}=refreshPage(item(),async()=>[]);await f.view.refresh();assert.equal(f.view.downloadSource(),undefined);assert.equal(f.view.canDownload(),false);assert.equal(f.view.message,'');
});
test('source authorization failure is preserved rather than downgraded to a successful detail load',async()=>{
 const {f}=refreshPage(item(),async()=>{throw Error('http_403')});await f.view.refresh();assert.equal(f.view.loaded,false);assert.equal(f.view.message,'http_403');assert.equal(f.view.busy,false);
});
for(const [name,change]of[['hidden',f=>f.view.onPageHide()],['account',f=>{f.AppService.client={session:{userId:'other'}}}]])test('late source response cannot publish into '+name+' page',async()=>{
 const gate=h.deferred(),{f}=refreshPage(item({Name:'late metadata'}),()=>gate.promise),pending=f.view.refresh();await new Promise(setImmediate);change(f);gate.resolve(sources());await pending;assert.notEqual(f.view.item.Name,'late metadata');assert.equal(f.view.downloadSources,undefined);assert.equal(f.view.loaded,false);
});
for(const [name,metadata,content]of[['offline',item(),{offline:true}],['permission',item({CanDownload:false}),{}],['series',item({Type:'Series'}),{}]])test(name+' details do not query online download sources',async()=>{
 const {f,calls}=refreshPage(metadata,async()=>{throw Error('unexpected source query')},{content});await f.view.refresh();assert.equal(calls.length,0);assert.equal(f.view.loaded,true);
});
test('permission changes retain exact remembered removal identity without metadata name agreement',async()=>{
 const b=record('B'),{f}=refreshPage(item({CanDownload:false,MediaSources:sources().map(s=>({...s,Name:'Metadata '+s.Id}))}),async()=>{throw Error('unexpected')},{records:[b]});await f.view.refresh();assert.equal(f.view.downloadRecord(),b);await confirm(f)();assert.ok(f.events.some(e=>e[0]==='removeDownload'));
});
test('actual remembered task is now found by Detail while its playback record stays first',async()=>{
 const f=await transfer(),first=record('A'),ui=page({records:[first,f.record],experienceStore:A.experience});ui.view.updateDownload();assert.equal(ui.view.record(),first);assert.equal(ui.view.downloadRecord(),f.record);assert.equal(ui.view.downloadState,'download_progress');assert.equal(ui.view.downloadLabel(),'Compatible 1080p');assert.ok(forms.button(ui,'stop_download'));assert.equal(forms.button(ui,'remove_download'),undefined);assert.equal(forms.button(ui,'download'),undefined);await assert.rejects(A.download(item()),/download_exists/);
});
test('removing preferred B passes the exact B record and leaves A identity available',async()=>{
 const a=record('A'),b=record('B'),f=page({records:[a,b]}),removed=[];f.AppService.removeDownload=async r=>removed.push(r);await confirm(f)();assert.deepEqual(removed,[b]);assert.equal(f.view.record(),a);
});
test('a first-version recording cannot turn an absent preferred B task into removal',async()=>{
 const a=record('A'),f=page({records:[a]});assert.equal(f.view.record(),a);assert.equal(f.view.downloadRecord(),undefined);assert.ok(forms.button(f,'download'));await confirm(f)();assert.deepEqual(f.events.find(e=>e[0]==='download'),['download','target-film','B']);assert.equal(f.view.sourceId,'');
});
test('manual source choice overrides download preference without writing a preference first',async()=>{
 const b=record('B'),f=page({records:[b]});f.view.sourceId='A';f.view.updateDownload();assert.equal(f.view.downloadSource().Id,'A');assert.equal(f.view.downloadRecord(),undefined);assert.equal(f.settings.sourcePreference,'Compatible 1080p');await confirm(f)();assert.deepEqual(f.events.find(e=>e[0]==='download'),['download','target-film','A']);
});
test('preferred download does not change the playback source argument',async()=>{
 const f=page();await confirm(f)();await f.view.play(true);const call=f.events.find(e=>e[0]==='detailPlayback');assert.equal(call[2],'');assert.equal(f.view.sourceId,'');
});
test('confirmation freezes visible B even if the store changes without a UI notification',async()=>{
 const f=page(),action=confirm(f);f.settings.sourcePreference='Original 4K';await action();assert.deepEqual(f.events.find(e=>e[0]==='download'),['download','target-film','B']);
});
test('a notified download-target change invalidates its old confirmation',async()=>{
 const f=page(),action=confirm(f);f.settings.sourcePreference='Original 4K';f.view.updateDownload();await action();assert.equal(f.events.some(e=>e[0]==='download'),false);
});
for (const reason of ['another path', 'another version', 'another film', 'session renewed', 'page hidden', 'old file restored']) {
 test('a late re-download cannot redirect a file route after ' + reason, async () => {
  const path = '/fixture/removed.mp4';
  const r = page({ sourceId: 'B', downloadPath: path, offlinePath: path });
  const gate = h.deferred(), admitted = record('B');
  r.AppService.download = () => gate.promise;
  const pending = confirm(r)();
  r.AppService.downloads = [admitted];
  if (reason === 'another path') r.AppService.downloads = [{ ...admitted, path: '/fixture/replacement.mp4' }];
  if (reason === 'another version') admitted.mediaSourceId = 'A';
  if (reason === 'another film') admitted.id = 'unrelated';
  if (reason === 'session renewed') r.AppService.client.session.token = 'renewed';
  if (reason === 'page hidden') r.view.onPageHide();
  if (reason === 'old file restored') r.AppService.downloads.push({ ...admitted, path });
  gate.resolve({ preferenceSaved: true, admittedPath: admitted.path });
  await pending;
  assert.equal(r.view.downloadPath, path);
  assert.equal(r.view.offlinePath, path);
 });
}
test('manual source change invalidates an old confirmation with no records on either side',async()=>{
 const f=page(),action=confirm(f);f.view.sourceId='A';f.view.updateDownload();await action();assert.equal(f.events.some(e=>e[0]==='download'),false);
});
for(const [name,change]of[['hidden',f=>f.view.onPageHide()],['PIN',f=>{f.view.locked=true}],['permit denied',f=>{f.AppLock.permit=()=>false}],['account replaced',f=>{f.AppService.client={session:{userId:'other'}}}]]){
 test('pending confirmation cannot write after '+name,async()=>{const f=page(),action=confirm(f);change(f);await action();assert.equal(f.events.some(e=>['download','removeDownload'].includes(e[0])),false)});
 test('a stale action cannot open a new confirmation after '+name,()=>{const f=page();change(f);f.view.download();assert.equal(dialogs(f).length,0)});
}
test('replacing or removing the captured target record invalidates deletion',async()=>{
 for(const replace of [true,false]){const b=record('B'),f=page({records:[b]}),action=confirm(f);f.AppService.downloads=replace?[{...b}]:[];await action();assert.equal(f.events.some(e=>e[0]==='removeDownload'),false)}
});
test('offline selected paths keep their original record selection and removal identity',async()=>{
 const a=record('A'),b=record('B'),f=page({records:[a,b],usingCache:true,offlinePath:b.path}),removed=[];assert.equal(f.view.record(),b);assert.equal(f.view.downloadRecord(),b);f.AppService.removeDownload=async r=>removed.push(r);await confirm(f)();assert.deepEqual(removed,[b]);
});
test('legacy unknown-source records remain clearly labelled and removable',async()=>{
 const old={...record('A'),mediaSourceId:undefined,sourceName:'',item:{Id:'target-film',Name:'Old',Type:'Movie'}},f=page({records:[old]});assert.equal(f.view.downloadRecord(),old);assert.equal(f.view.downloadLabel(),'download_legacy_version');await confirm(f)();assert.ok(f.events.some(e=>e[0]==='removeDownload'));
});
test('an explicit invalid source does not silently download the preferred or first source',()=>{
 const f=page({sourceId:'missing'});f.view.download();assert.equal(dialogs(f).length,0);assert.equal(f.view.message,'no_download_source');assert.equal(f.events.some(e=>e[0]==='download'),false);
});
for(const [width,height,scale]of[[320,640,1],[360,740,2],[760,280,1],[760,280,2]])test(`effective download caption remains in Detail scroll at ${width}/${height}/${scale}`,()=>{
 const f=page({viewportWidth:width,viewportHeight:height},scale),nodes=forms.flat(f.roots),caption=nodes.find(n=>n.type==='Text'&&n.args[0]==='app.string.download_target_version');assert.ok(caption);assert.equal(caption.attrs.width[0],'100%');assert.equal(caption.attrs.maxLines,undefined);assert.ok(nodes.filter(n=>n.type==='Scroll').some(n=>forms.flat(n.children).includes(caption)));
});
function transferMeters(f) {
  f.view.updateDownload();
  f.roots.length = 0;
  f.view.initialRender();
  return forms.flat(f.roots).filter(n => n.attrs.id?.[0] === 'detailTransferProgress')
    .map(n => n.type === 'LoadingProgress' ? 'pending' : n.args[0].value);
}
for (const Type of ['Movie', 'Episode']) test(Type + ' detail transfer meter follows waiting, threshold, pause and completion', () => {
  const r = record('B', 'queued');
  r.item.Type = Type;
  const f = page({ item: r.item, records: [r], viewportWidth: 760, viewportHeight: 280 }, 2);
  assert.deepEqual(transferMeters(f), ['pending']);
  assert.equal(f.view.downloadState, 'download_queued');
  assert.ok(forms.button(f, 'stop_download'));
  r.state = 'downloading';
  for (const [progress, activity, value] of [[.8, 'waiting', 'pending'], [0, undefined, 'pending'],
    [.0499, undefined, 'pending'], [.05, undefined, 5], [.758, undefined, 75], [.02, 'paused', 2],
    [.81, 'paused', 81], [NaN, undefined, 'pending'], [1, undefined, 100]]) {
    Object.assign(r, { progress, activity });
    assert.deepEqual(transferMeters(f), [value]);
    assert.ok(forms.button(f, 'stop_download'));
  }
  for (const state of ['complete', 'failed', 'interrupted', 'missing']) {
    r.state = state;
    assert.deepEqual(transferMeters(f), []);
    assert.ok(forms.button(f, 'remove_download'));
  }
});
test('detail transfer meter follows the selected version without changing episode playback progress', () => {
  const a = record('A', 'downloading'), b = record('B', 'downloading');
  b.progress = .75;
  const media = item({ Type: 'Episode', RunTimeTicks: 100, UserData: { PlaybackPositionTicks: 15 } });
  a.item = b.item = media;
  const f = page({ item: media, records: [a, b], viewportWidth: 320, viewportHeight: 640 });
  assert.deepEqual(transferMeters(f), [75]);
  const choice = forms.flat(f.roots).find(n => n.type === 'Button' && n.attrs.accessibilityText?.[0] === 'Original 4K');
  choice.attrs.onClick[0]();
  assert.equal(f.view.sourceId, 'A');
  assert.deepEqual(transferMeters(f), [25]);
  assert.deepEqual(forms.flat(f.roots).filter(n => n.type === 'Progress').map(n => n.args[0].value), [15, 25]);
  f.AppService.downloads = [b];
  assert.deepEqual(transferMeters(f), []);
  assert.equal(f.view.downloadState, '');
});
test('detail transfer meter is hidden after PIN lock and client change', () => {
  const f = page({ records: [record('B', 'downloading')] });
  assert.deepEqual(transferMeters(f), [25]);
  f.view.locked = true;
  assert.deepEqual(transferMeters(f), []);
  f.view.locked = false;
  f.AppService.client = {};
  assert.deepEqual(transferMeters(f), []);
  assert.equal(f.view.downloadState, '');
  assert.equal(f.view.downloadActive, false);
});
test('download notifications refresh the target and a hidden page unsubscribes its listener',()=>{
 const f=page();f.AppService.subscribeDownloads(f.view.downloadChanged);f.settings.sourcePreference='Original 4K';f.AppService.notifyDownloads();assert.equal(f.view.downloadSource().Id,'A');f.view.onPageHide();f.settings.sourcePreference='Compatible 1080p';f.AppService.notifyDownloads();assert.equal(f.view.preferredDownloadName,'Original 4K');
});
test('series,season and collection pages do not expose a video download-target caption',()=>{
 for(const type of ['Series','Season','BoxSet']){const f=page({item:item({Type:type})});assert.equal(forms.button(f,'download'),undefined);assert.equal(forms.flat(f.roots).some(n=>n.type==='Text'&&n.args[0]==='app.string.download_target_version'),false)}
});
test('all 26 packs match the original keys with discovery replacements and delivered messages',()=>{
 const fs=require('node:fs'),path=require('node:path'),reference=require('./fixtures/settings-media-languages-android.json');
 const replacements=new Map([['discovery_reason','discovery_unwatched'],['discovery_recent','discovery_followed_actors']]);
 const baseline=reference.originalResourceKeys.map(key=>replacements.get(key)??key);
 const expected=[...baseline,'playback_language_default','playback_language_custom','playback_language_settings_saved','download_target_version','download_choose_version','download_defaults_hint','download_choice_save_failed','download_failure_space','download_failure_storage','download_failure_server','download_failure_unknown','download_waiting','download_paused','player_system_volume','player_system_volume_hint','season_number','download_status_refresh_failed','catalog_sync_queued','catalog_sync_running','catalog_sync_waiting','catalog_sync_paused','catalog_sync_exhausted','catalog_sync_auth_required','catalog_sync_state_invalid','catalog_sync_storage_failed','catalog_sync_schedule_unavailable','catalog_sync_reset','catalog_sync_reset_confirm','catalog_sync_reset_done','search_clear_history','sync_summary','sync_summary_detail','sync_summary_legacy','actor_roles','actor_roles_source','actor_roles_empty','actor_overview_expand','actor_overview_collapse','select_none','batch_download_mobile_confirm','batch_download_roaming_confirm','download_mobile_confirm','download_roaming_confirm','server_continue_as','error_details','share_error_details','share_open_failed','search_error_unknown','search_error_report','read_error_unknown','read_error_report','favorites_cached_count','favorites_refresh_retry','login_rejected','episode_missing','sync_changes_active','sync_changes_done','player_rewind_step','player_forward_step','player_playback_speed','player_selected_choice','switch_server_user','add_server_user','add_server_address','switch_server','add_server','connect_server','server_product_invalid','server_version_unsupported','actor_tag_summary','actor_insufficient','actor_clear_filter', 'actor_followed','actor_tag_crime','actor_tag_mystery','actor_tag_thriller','actor_tag_comedy','actor_tag_action','actor_tag_romance','actor_tag_scifi','actor_tag_fantasy','actor_tag_family','actor_tag_horror','home_go_online','sync_background_summary','artwork_poster','artwork_backdrop','artwork_still','artwork_portrait'].sort();let count=0;for(const locale of fs.readdirSync(path.resolve(__dirname,'../entry/src/main/resources'))){const file=path.resolve(__dirname,'../entry/src/main/resources',locale,'element/string.json');if(!fs.existsSync(file))continue;const rows=JSON.parse(fs.readFileSync(file,'utf8')).string;assert.equal(rows.length,711);assert.equal(new Set(rows.map(r=>r.name)).size,711);assert.deepEqual(rows.map(r=>r.name).sort(),expected);assert.deepEqual(rows.find(r=>r.name==='download_target_version').value.match(/%[ds]/g),['%s']);count++}assert.equal(count,26);
});
if(require.main===module)(async()=>{for(const[name,fn]of tests){await fn();console.log('PASS '+name)}console.log(`${tests.length} download target state regressions passed. SDK/file/transfer fixtures do not prove native transfer,rendered layout or real Jellyfin.`)})().catch(e=>{console.error(e);process.exitCode=1});
module.exports=tests;
