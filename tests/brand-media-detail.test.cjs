// Execute actual ArkUI builders and detail callbacks; native layout is a separate gate.
const assert=require('node:assert/strict');
const {render,flat,button}=require('./brand-forms.test.cjs');
const tests=[],test=(n,f)=>tests.push([n,f]),clone=v=>JSON.parse(JSON.stringify(v));
const movie={Id:'movie',Name:'光影之岛 · 一段非常长的电影名称',Type:'Movie',Overview:'一段很长的故事简介。',OriginalTitle:'Island of Light',Genres:['剧情'],CanDownload:true,CanDelete:true,PlayAccess:'Full',RunTimeTicks:54000000000,RemoteTrailers:[{Url:'https://example.invalid/trailer'}],People:[{Id:'person',Name:'潮汐演员',Role:'岛屿旅人',Type:'Actor'},{Id:'director',Name:'导演',Type:'Director'}],UserData:{Played:true,IsFavorite:true,PlaybackPositionTicks:600000000},MediaSources:[{Id:'first',Name:'原始版本',Size:700000000,MediaStreams:[{Type:'Video',Codec:'h264',Width:1920,Height:1080},{Type:'Audio',Codec:'aac',Language:'zho'},{Type:'Subtitle',Codec:'srt',Language:'eng'}]},{Id:'second',Name:'兼容版本',MediaStreams:[{Type:'Video',Codec:'hevc',Width:3840,Height:2160}]}]};
const episode={...movie,Id:'episode',Type:'Episode',CanDelete:false};
const series={...movie,Id:'series',Type:'Series',MediaSources:[],CanDelete:false};
const season={...series,Id:'season',Type:'Season'};
const page=(props={},scale=1)=>render('Detail',{fixtureSession:require('./feature-regression.test.cjs').session('a'),extraInfo:true,item:clone(movie),loaded:true,busy:false,...props},scale);
const images=b=>flat(b.children).filter(n=>n.type==='Image');
const artwork = f => f.childViews.filter(v => typeof v.visibleArea === 'function');
const positions = f => flat(f.roots).filter(n => n.type === 'Progress').map(n => n.args[0].value);
const seasonHeader = { ...season, Name: 'Season 2', SeriesId: 'show', SeriesName: 'Lighthouse', People: [],
  ImageTags: { Primary: 'poster' }, BackdropImageTags: ['season-tag'] };
for (const [w, h, scale, usingCache] of [[320, 640, 1, false], [760, 280, 2, true]]) {
  test('season header separates series and season images at ' + w, () => {
    const f = page({ item: seasonHeader, viewportWidth: w, viewportHeight: h, usingCache }, scale);
    assert.deepEqual(artwork(f).map(v => [v.imageId, v.tag, v.backdrop, v.pixelWidth, v.label]),
      [['show', '', true, 1280, 'Lighthouse'], ['season', 'poster', false, 480, 'Season 2']]);
    const list = flat(f.roots).find(n => n.type === 'List');
    const header = list.children[0];
    assert.equal(header.type, 'ListItem');
    const titles = flat(header.children).filter(n => n.type === 'Text' && ['Lighthouse', 'Season 2'].includes(n.args[0]));
    assert.deepEqual(titles.map(n => n.args[0]), ['Lighthouse', 'Season 2']);
    assert.ok(titles.every(n => !n.attrs.height && !n.attrs.maxLines));
    assert.equal(flat(f.roots).some(n => n.attrs.id?.[0] === 'episodeSeries'), false);
    assert.deepEqual(positions(f), []);
  });
}
const sameId = 'AAAAAAAA-AAAA-AAAA-AAAA-AAAAAAAAAAAA';
for (const SeriesId of [undefined, 'wrong/path', 'a'.repeat(32), sameId]) {
  test('season header rejects invalid parent ' + SeriesId, () => {
    const item = { ...seasonHeader, Id: sameId, SeriesId, ImageTags: undefined };
    const f = page({ item });
    assert.deepEqual(artwork(f).map(v => [v.imageId, v.tag, v.backdrop]), [[sameId, 'season-tag', true], [sameId, '', false]]);
    assert.ok(!flat(f.roots).some(n => n.type === 'Text' && n.args[0] === item.SeriesName));
  });
}
test('season header allows an unnamed parent and respects the PIN screen', () => {
  const item = { ...seasonHeader, SeriesName: '   ' };
  assert.deepEqual(artwork(page({ item })).map(v => [v.imageId, v.label]), [['show', ''], ['season', 'Season 2']]);
  assert.deepEqual(artwork(page({ item, locked: true })), []);
  const alias = page({ item: { ...episode, Id: sameId, SeriesId: 'a'.repeat(32) } });
  assert.equal(flat(alias.roots).some(n => n.attrs.id?.[0] === 'episodeSeries'), false);
});
const still = { ...episode, Name: 'Harbor', SeriesId: 'show', People: [], ImageTags: { Primary: 'still-tag' },
  BackdropImageTags: ['wrong-backdrop'], RunTimeTicks: 400000000, UserData: { PlaybackPositionTicks: 100000000 } };
test('episode detail uses its own primary still and retains the chosen playback source', async () => {
  const f = page({ item: still, sourceId: 'second' });
  assert.deepEqual(artwork(f).map(v => [v.imageId, v.tag, v.backdrop, v.pixelWidth, v.label]),
    [['episode', 'still-tag', false, 1280, 'Harbor']]);
  assert.deepEqual(positions(f), [25]);
  await button(f, 'continue_play').attrs.onClick[0]();
  assert.deepEqual(f.events.find(e => e[0] === 'detailPlayback'), ['detailPlayback', 'episode', 'second', false, false]);
});
for (const [duration, position, expected] of [[undefined, 3, []], [0, 3, []], [20, 0, []], [20, -3, []],
  [20, 3, [15]], [20, 21, [100]]]) {
  test('episode detail progress duration ' + duration + ' position ' + position, () => {
    const item = { ...still, ImageTags: undefined, RunTimeTicks: duration, UserData: { PlaybackPositionTicks: position } };
    const f = page({ item, usingCache: true, viewportWidth: 760, viewportHeight: 280 }, 2);
    assert.deepEqual(positions(f), expected);
    assert.equal(artwork(f)[0].tag, ''); assert.equal(artwork(f)[0].backdrop, false);
    if (position > 0) assert.ok(button(f, 'continue_play'));
    const scroll = flat(f.roots).find(n => n.type === 'Scroll');
    assert.equal(flat(scroll.children).filter(n => n.type === 'Progress').length, expected.length);
  });
}
test('unrelated detail headers retain their backdrop and locked episodes hide stills and progress', () => {
  for (const item of [movie, series]) {
    const f = page({ item: { ...item, People: [], BackdropImageTags: ['banner'] } });
    assert.deepEqual(artwork(f).map(v => [v.imageId, v.tag, v.backdrop]), [[item.Id, 'banner', true]]);
    assert.deepEqual(positions(f), []);
  }
  const locked = page({ item: still, locked: true });
  assert.deepEqual(positions(locked), []); assert.deepEqual(artwork(locked), []);
});
// Inspect the SDK Image nodes, including placeholders, rather than only the parent props.
function spokenImages(form) {
  return flat(form.roots).filter(n => n.type === 'Image' && n.attrs.onVisibleAreaChange).map(n => [
    n.attrs.accessibilityText[0], n.attrs.accessibilityDescription[0], n.attrs.accessibilityLevel[0]
  ]);
}
for (const item of [movie, series, still]) {
  test('named detail artwork at large type and offline: ' + item.Type, () => {
    const f = page({ item: { ...item, People: [] }, usingCache: true, viewportWidth: 720, viewportHeight: 300 }, 2);
    assert.deepEqual(spokenImages(f), [[item.Name, item === still ? 'artwork_still' : 'artwork_backdrop', 'yes']]);
  });
}
test('a season reads only the correct owner of each image', () => {
  for (const [SeriesName, expected] of [['Lighthouse', ['Lighthouse', 'artwork_backdrop', 'yes']], ['   ', ['', '', 'no']]]) {
    const f = page({ item: { ...seasonHeader, SeriesName } });
    assert.deepEqual(spokenImages(f), [expected, ['Season 2', 'artwork_poster', 'yes']]);
  }
  const fallback = page({ item: { ...seasonHeader, SeriesId: undefined } });
  assert.deepEqual(spokenImages(fallback), [['Season 2', 'artwork_backdrop', 'yes'], ['Season 2', 'artwork_poster', 'yes']]);
});
for (const [item, wide, kind] of [[movie, false, 'artwork_poster'], [movie, true, 'artwork_backdrop'],
  [still, false, 'artwork_poster'], [still, true, 'artwork_still'], [series, true, 'artwork_poster']]) {
  test('card image identifies ' + item.Type + ' wide=' + wide, () => {
    const f = render('MediaCard', { item, wide, realMediaCard: true });
    assert.deepEqual(spokenImages(f), [[item.Name, kind, 'yes']]);
    assert.equal(artwork(f)[0].imageId, !wide && item === still ? 'show' : item.Id);
  });
}
test('portrait names are independent of the cast button and role', () => {
  const person = movie.People[0];
  const actor = render('Actor', { person, locked: false, detailLoaded: true });
  assert.deepEqual(spokenImages(actor), [[person.Name, 'artwork_portrait', 'yes']]);
  const film = page();
  const cast = flat(film.roots).find(n => n.type === 'Button' && n.attrs.accessibilityText?.[0] === person.Name);
  assert.equal(cast.attrs.accessibilityDescription[0], person.Role);
  assert.deepEqual(spokenImages({ roots: cast.children }), [['', '', 'no']]);
});
test('reused artwork drops stale names while locked or unnamed', () => {
  const f = page({ item: { ...movie, People: [] } });
  const image = artwork(f)[0];
  for (const [locked, name, expected] of [[true, movie.Name, ['', '', 'no']], [false, ' ', ['', '', 'no']],
    [false, 'New name', ['New name', 'artwork_backdrop', 'yes']]]) {
    image.locked = locked; image.label = name;
    f.roots.length = 0; image.initialRender();
    assert.deepEqual(spokenImages(f), [expected]);
  }
});
test('all locales distinguish the four image descriptions without embedding a title', () => {
  const fs = require('node:fs'), root = require('node:path').join(__dirname, '../entry/src/main/resources');
  const packs = fs.readdirSync(root).filter(dir => fs.existsSync(root + '/' + dir + '/element/string.json'));
  assert.equal(packs.length, 26);
  for (const dir of packs) {
    const rows = JSON.parse(fs.readFileSync(root + '/' + dir + '/element/string.json', 'utf8')).string;
    const roles = ['poster', 'backdrop', 'still', 'portrait'].map(key => rows.find(r => r.name === 'artwork_' + key).value);
    assert.equal(new Set(roles).size, 4, dir);
    assert.ok(roles.every(v => v.trim() && !/[\n%]/.test(v)), dir);
    if (dir === 'base') assert.deepEqual(roles, ['海报', '背景图', '单集剧照', '人物肖像']);
    if (dir === 'en_US') assert.deepEqual(roles, ['Poster', 'Backdrop', 'Episode still', 'Portrait']);
  }
});

for(const [w,h,scale] of [[320,640,1],[360,740,2],[760,280,1],[760,280,2]]){
 test(`detail targets wrap and remain inside the scroll at ${w}/${scale}x`,()=>{const f=page({viewportWidth:w,viewportHeight:h},scale),ns=flat(f.roots),scroll=ns.find(n=>n.type==='Scroll');for(const key of ['continue_play','start_over','trailer','mark_unplayed','unfavorite','download','server_delete']){const b=button(f,key);assert.ok(b,key);assert.ok(flat(scroll.children).includes(b));assert.equal(images(b).length,1);assert.equal(b.attrs.constraintSize[0].minHeight,scale===2?80:52)}assert.equal(f.view.actionWidth(),w<400||scale>1.2?'100%':'48%');for(const key of ['back','refresh'])assert.equal(button(f,key).attrs.width[0],44);});
 test(`metadata groups grow and contain native actor targets at ${w}/${scale}x`,()=>{const f=page({viewportWidth:w,viewportHeight:h},scale),ns=flat(f.roots);for(const key of ['detail_story','detail_technical','cast'])assert.ok(ns.find(n=>n.type==='Text'&&n.args[0]==='app.string.'+key));const b=ns.find(n=>n.type==='Button'&&n.attrs.accessibilityText?.[0]==='潮汐演员');const shelf=ns.find(n=>n.type==='List'&&flat(n.children).includes(b));assert.ok(shelf);assert.equal(b.attrs.height[0],shelf.attrs.height[0]);assert.ok(b.attrs.height[0]>=64*scale+16&&b.attrs.height[0]<=h-48*scale);assert.equal(b.children[0].args[0].direction,h<400?1:2);assert.equal(b.attrs.width[0],'100%');assert.equal(b.attrs.accessibilityDescription[0],'岛屿旅人');assert.ok(flat(b.children).some(n=>n.type==='Text'&&n.args[0]==='岛屿旅人'));assert.equal(b.children[0].attrs.hitTestBehavior[0],1);const rows=ns.filter(n=>n.type==='Flex'&&n.args[0]?.direction&&!flat(b.children).includes(n));assert.ok(rows.every(n=>n.args[0].direction===(w<400||scale>1.2?2:1)));const title=ns.find(n=>n.type==='Text'&&n.args[0]===movie.Name);assert.equal(title.attrs.maxLines,undefined);});
}
test('selected favorite/watched and destructive operations use explicit brand states',()=>{const f=page();assert.equal(button(f,'unfavorite').attrs.backgroundColor[0],'app.color.brand_action');assert.equal(button(f,'mark_unplayed').attrs.backgroundColor[0],'app.color.brand_action');assert.equal(flat(button(f,'server_delete').children).find(n=>n.type==='Text').attrs.fontColor[0],'app.color.brand_danger');assert.equal(images(button(f,'start_over'))[0].args[0],'app.media.menu_sync')});
test('media source switch changes current selection and real displayed metadata',()=>{const f=page(),ns=flat(f.roots),b=ns.find(n=>n.type==='Button'&&n.attrs.accessibilityText?.[0]==='兼容版本');assert.equal(b.attrs.backgroundColor[0],'app.color.brand_surface');b.attrs.onClick[0]();assert.equal(f.view.sourceId,'second');const g=page({sourceId:f.view.sourceId});assert.equal(flat(g.roots).find(n=>n.type==='Button'&&n.attrs.accessibilityText?.[0]==='兼容版本').attrs.backgroundColor[0],'app.color.brand_action');assert.ok(flat(g.roots).some(n=>n.type==='Text'&&n.args[0]==='4K'));assert.ok(!flat(g.roots).some(n=>n.type==='Text'&&n.args[0]==='1920×1080'))});
test('continue and restart pass selected source and intent to the business entry',async()=>{for(const restart of [false,true]){const f=page({sourceId:'second'});await button(f,restart?'start_over':'continue_play').attrs.onClick[0]();assert.deepEqual(f.events.find(e=>e[0]==='detailPlayback'),['detailPlayback','movie','second',false,restart]);assert.equal(f.events.find(e=>e[0]==='route')[1],'pages/Player')}});
test('favorite and watched callbacks update distinct flags',async()=>{for(const [key,field,favorite] of [['unfavorite','IsFavorite',true],['mark_unplayed','Played',false]]){const f=page();await button(f,key).attrs.onClick[0]();assert.equal(f.view.item.UserData[field],false);assert.equal(f.events.find(e=>e[0]==='edit')[3],favorite)}});
test('busy and deleted pages disable actions and duplicate writes',async()=>{for(const props of [{busy:true},{deleted:true}]){const f=page(props);for(const key of ['continue_play','start_over','trailer','unfavorite','mark_unplayed','server_delete'])assert.equal(button(f,key).attrs.enabled[0],false);await f.view.setFlag(true);assert.equal(f.events.length,0)}});
function confirmation(f, key) {
  button(f,key).attrs.onClick[0]();
  const [kind, dialog] = f.events.at(-1);
  assert.equal(kind, 'customDialog');
  return dialog.data.actions;
}
test('explicit-source download and server delete require a fresh confirmation after cancel',async()=>{
  for(const [key,operation] of [['download','download'],['server_delete','deleteMedia']]){
    const f=page(key==='download'?{sourceId:'first'}:{});
    const open=()=>confirmation(f,key);
    const canceled=open();
    canceled[0].action();
    assert.ok(!f.events.some(e=>e[0]===operation));
    await canceled[1].action();
    assert.ok(!f.events.some(e=>e[0]===operation));
    const current=open();
    assert.notEqual(current,canceled);
    await current[1].action();
    assert.equal(f.events.filter(e=>e[0]===operation).length,1);
  }
});
test('explicit-source download/delete confirmations use brand colors and keep their actions',()=>{
  for(const [key,color]of [['download','app.color.brand_accent'],['server_delete','app.color.brand_danger']]){
    const f=page(key==='download'?{sourceId:'first'}:{});
    const [cancel, confirm] = confirmation(f,key);
    assert.equal(f.normalize(cancel.fontColor),'app.color.brand_accent');
    assert.equal(f.normalize(confirm.fontColor),color);
    assert.equal(typeof confirm.action,'function');
  }
});
test('remove-download state is destructive and keeps its existing record identity',async()=>{const record={id:'movie',item:movie,path:'/fixture/first.mp4',state:'complete',mediaSourceId:'first'},f=page({records:[record]});const b=button(f,'remove_download');assert.equal(images(b)[0].args[0],'app.media.detail_remove');assert.equal(flat(b.children).find(n=>n.type==='Text').attrs.fontColor[0],'app.color.brand_danger');b.attrs.onClick[0]();await f.events.at(-1)[1].data.actions[1].action();assert.deepEqual(f.events.find(e=>e[0]==='removeDownload'),['removeDownload','movie'])});
test('offline cached media hides online source/deletion and preserves local play route',async()=>{const f=page({usingCache:true,sourceId:'second',records:[{id:'movie',item:movie,path:'/fixture/first.mp4',state:'complete',mediaSourceId:'first'}]});assert.equal(button(f,'server_delete'),undefined);assert.ok(!flat(f.roots).some(n=>n.type==='Button'&&n.attrs.accessibilityText?.[0]==='兼容版本'));await button(f,'continue_play').attrs.onClick[0]();assert.deepEqual(f.events.find(e=>e[0]==='detailPlayback'),['detailPlayback','movie','',true,false])});
test('cast button routes selected person through the actual page callback',()=>{const f=page();flat(f.roots).find(n=>n.type==='Button'&&n.attrs.accessibilityText?.[0]==='潮汐演员').attrs.onClick[0]();assert.deepEqual(clone(f.events.at(-1)),['route','pages/Actor',{personId:'person',personName:'潮汐演员'}])});
test('back invokes router and refresh remains disabled during loading',()=>{const f=page({busy:true});assert.equal(button(f,'refresh').attrs.enabled[0],false);button(f,'back').attrs.onClick[0]();assert.equal(f.events.at(-1)[0],'back')});
test('series includes season shelf and branded next episode group without movie deletion',()=>{const f=page({item:series,children:[season],nextUp:episode}),ns=flat(f.roots);assert.ok(button(f,'play_next_episode'));assert.equal(button(f,'server_delete'),undefined);for(const key of ['seasons','next_up'])assert.ok(ns.find(n=>n.type==='Text'&&n.args[0]==='app.string.'+key));assert.ok(f.events.some(e=>e[0]==='card'&&e[1]==='season'))});
test('season batch selection starts/cancels and excludes non-downloadable episodes',()=>{const f=page({item:season,children:[episode,{...episode,Id:'blocked',CanDownload:false}]});button(f,'batch_download').attrs.onClick[0]();assert.equal(f.view.selectingEpisodes,true);const selected=page({item:season,children:f.view.children,selectingEpisodes:true});button(selected,'select_all').attrs.onClick[0]();assert.deepEqual(clone(selected.view.selectedEpisodes),['episode']);button(selected,'cancel').attrs.onClick[0]();assert.equal(selected.view.selectingEpisodes,false);assert.equal(selected.view.selectedEpisodes.length,0)});
test('batch download and checkboxes keep busy/cache restrictions and confirmation',async()=>{const f=page({item:season,children:[episode],selectingEpisodes:true,selectedEpisodes:['episode']},2);const checkbox=flat(f.roots).find(n=>n.type==='Checkbox');checkbox.attrs.onChange[0](false);assert.equal(f.view.selectedEpisodes.length,0);checkbox.attrs.onChange[0](true);button(f,'download').attrs.onClick[0]();assert.ok(!f.events.some(e=>e[0]==='batchDownload'));assert.equal(f.events.at(-1)[0],'customDialog');await f.events.at(-1)[1].data.actions[1].action();assert.deepEqual(clone(f.events.find(e=>e[0]==='batchDownload')),['batchDownload',['episode']]);const busy=page({item:season,children:[episode],selectingEpisodes:true,busy:true});assert.equal(button(busy,'cancel').attrs.enabled[0],false);assert.equal(flat(busy.roots).find(n=>n.type==='Checkbox').attrs.enabled[0],false);assert.equal(button(page({item:season,children:[episode],usingCache:true}),'batch_download'),undefined)});
test('empty metadata emits no false story/technical/cast panels',()=>{const f=render('DetailMetadataPanel',{item:{Id:'empty',Name:'Empty',Type:'Movie'}});assert.equal(flat(f.roots).filter(n=>n.type==='Text').length,0)});
for (const key of ['unfavorite', 'mark_unplayed']) {
  test('retired ' + key + ' cannot reverse a completed edit', async () => {
    const f = page(), click = button(f, key).attrs.onClick[0];
    await click(); await click();
    assert.equal(f.events.filter(e => e[0] === 'edit').length, 1);
    assert.equal(f.view.item.UserData[key === 'unfavorite' ? 'IsFavorite' : 'Played'], false);
  });
}
for (const change of ['refresh', 'unlock', 'account', 'renewal', 'target']) {
  test('old detail actions cannot act after ' + change, async () => {
    const f = page({ sourceId: 'first' }), v = f.view;
    const keys = ['continue_play', 'start_over', 'trailer', 'mark_unplayed', 'unfavorite'];
    const clicks = keys.map(key => [key, button(f, key).attrs.onClick[0]]);
    if (change === 'refresh') v.replaceChildren([]);
    if (change === 'unlock') {
      v.locked = true; v.actionLockChanged();
      v.locked = false; v.actionLockChanged();
    }
    if (change === 'account') f.AppService.client = { session: require('./feature-regression.test.cjs').session('b') };
    if (change === 'renewal') f.AppService.client.session.token = 'replacement';
    if (change === 'target') v.item = { ...clone(movie), Id: 'new' };
    const before = f.events.length;
    for (const [key, click] of clicks) {
      await click();
      assert.deepEqual(f.events.slice(before), [], key); assert.equal(v.busy, false, key);
    }
  });
}
for (const key of ['continue_play', 'start_over']) {
  test(key + ' cannot follow a newer source switch', async () => {
    const f = page({ sourceId: 'first' }), click = button(f, key).attrs.onClick[0];
    const select = name => flat(f.roots).find(n => n.type === 'Button' && n.attrs.accessibilityText?.[0] === name);
    select('兼容版本').attrs.onClick[0](); assert.equal(f.view.sourceId, 'second');
    await click();
    select('原始版本').attrs.onClick[0](); assert.equal(f.view.sourceId, 'first');
    await click();
    assert.ok(!f.events.some(e => e[0] === 'detailPlayback' || e[0] === 'route'));
  });
}
for (const mode of ['link', 'hidden', 'pin', 'authorization']) test('trailer rechecks ' + mode, async () => {
  const f = page(), click = button(f, 'trailer').attrs.onClick[0];
  if (mode === 'link') f.view.item.RemoteTrailers[0].Url = 'https://example.invalid/other';
  if (mode === 'hidden') f.view.visible = false;
  if (mode === 'pin') f.AppLock.permit = () => false;
  if (mode === 'authorization') f.view.authorizationFailed = true;
  await click();
  assert.ok(!f.events.some(e => e[0] === 'startAbility'));
});
test('trailer retains external native ability entry',async()=>{const f=page();await button(f,'trailer').attrs.onClick[0]();assert.equal(f.events.find(e=>e[0]==='startAbility')[1].uri,'https://example.invalid/trailer')});
function detailTabs(item = movie, props = {}) {
  const backs = [];
  const f = page({ item: clone(item), navigation: { origin: 1, visit: 8 },
    detailScroller: { currentOffset: () => ({ yOffset: 153 }) },
    router: { back: route => backs.push(route) }, ...props });
  return { ...f, backs };
}
for (const item of [movie, series, episode]) test(item.Type + ' returns its reading position once', () => {
  const f = detailTabs(item);
  const tap = button(f, 'tab_more').attrs.onClick[0];
  tap(); tap();
  assert.deepEqual(clone(f.backs), [{ url: 'pages/Index', params: { visit: 8, target: 4, offset: 153 } }]);
});
test('nested details have no root controls and offline detail hides recommendations', () => {
  assert.equal(button(page(), 'tab_home'), undefined);
  const f = detailTabs(movie, { offlineTab: true });
  assert.ok(button(f, 'tab_home')); assert.equal(button(f, 'tab_recommend'), undefined);
});
for (const loss of ['pin', 'account', 'visit', 'offline', 'store', 'deleted', 'hide']) {
  test('detail tab callback retires on ' + loss, () => {
    const f = detailTabs(), tap = button(f, 'tab_recommend').attrs.onClick[0];
    if (loss === 'pin') { f.view.locked = true; f.view.actionLockChanged(); f.view.locked = false; }
    if (loss === 'visit') f.view.readVisit++;
    if (loss === 'account') f.AppService.client.session.token = 'new';
    if (loss === 'offline') f.AppService.experience.update(s => { s.offline = true; });
    if (loss === 'store') f.AppService.experience = Object.create(f.AppService.experience);
    if (loss === 'deleted') f.view.deleted = true;
    if (loss === 'hide') f.view.onPageHide();
    tap(); assert.deepEqual(f.backs, []);
  });
}
for (const change of ['ready', 'gesture', 'hide', 'pin', 'account', 'refresh']) {
  test('detail layout restores only its own visit after ' + change, () => {
    const f = detailTabs(movie, { navigation: { origin: 0, visit: 9, offset: 203 } });
    const p = f.view, jumps = [], observers = new Set();
    p.detailScroller = { scrollTo: opts => jumps.push(opts.yOffset) };
    p.getUIContext = () => ({ getUIObserver: () => ({
      on: (event, cb) => { assert.equal(event, 'didLayout'); observers.add(cb); },
      off: (event, cb) => assert.ok(observers.delete(cb))
    }) });
    p.restoreDetailPosition(p.generation);
    const [layout] = observers;
    if (change === 'gesture') flat(f.roots).find(n => n.type === 'Scroll').attrs.onScrollStart[0]();
    if (change === 'pin') { p.locked = true; p.actionLockChanged(); p.locked = false; }
    if (change === 'hide') p.onPageHide();
    if (change === 'account') f.AppService.client.session.token = 'different';
    if (change === 'refresh') p.generation++;
    layout(); layout();
    assert.equal(observers.size, 0); assert.equal(p.navigation.offset, undefined);
    assert.deepEqual(jumps, change === 'ready' ? [203] : []);
  });
}
function rootDetail(tab, extra = {}) {
  const pushed = [], listeners = new Set(), loads = [];
  let result;
  const f = render('Index', { ready: true, signedIn: true, tab, fixtureSession: require('./feature-regression.test.cjs').session('a'),
    load(...args) { loads.push(args); },
    router: { pushUrl: async route => { pushed.push(route); }, getParams: () => result }, ...extra });
  f.AppService.observeMediaRemovals = cb => { listeners.add(cb); return () => listeners.delete(cb); };
  return { ...f, pushed, loads, listeners, back(target, visit = pushed.at(-1).params.navigation.visit, offset = 180) {
    result = { target, visit, offset };
    return f.view.returnFromDetail(f.view.homeReturn, f.view.browseReturn);
  } };
}
test('switching between movies in different tabs does not retain metadata or replay visits', async () => {
  const f = rootDetail(1), p = f.view;
  await p.open(movie); await p.open(movie); assert.equal(f.pushed.length, 1);
  assert.equal(f.back(0), true);
  await p.open(series); assert.equal(f.back(1), true);
  assert.deepEqual(clone(f.pushed[2].params), { item: { Id: movie.Id, Name: movie.Name, Type: movie.Type },
    navigation: { origin: 1, visit: 3, offset: 180 } });
  assert.equal(f.back(0), true);
  assert.equal(f.pushed[3].params.item.Id, series.Id);
  assert.equal(f.back(1, 2), false); assert.equal(f.back(1), false);
  p.clearTabPositions(); assert.equal(f.listeners.size, 0);
});
for (const mode of ['search', 'library', 'home library']) test('restore parent of ' + mode + ' detail', async () => {
  const search = mode === 'search', origin = mode === 'library' ? 4 : 1;
  const f = rootDetail(search ? 1 : 2), p = f.view;
  Object.assign(p, search ? { mode, searchQuery: 'blue', search: 'draft' } :
    { mode: 'library', parentId: 'archive', libraryFromHome: origin === 1 });
  await p.open(movie); assert.equal(f.pushed[0].params.navigation.origin, origin);
  assert.equal(f.back(3), true);
  p.switchTab(origin);
  assert.equal(f.pushed.length, 2); assert.equal(f.pushed[1].params.item.Id, movie.Id);
  assert.equal(p.mode, search ? 'search' : 'library');
  if (search) { assert.equal(p.search, 'draft'); assert.equal(p.searchQuery, 'blue'); }
  else { assert.equal(p.parentId, 'archive'); assert.equal(p.libraryFromHome, origin === 1); }
  assert.equal(f.back(origin), false);
  p.switchTab(3); p.switchTab(origin); assert.equal(f.pushed.length, 2);
});
for (const change of ['removed', 'account', 'pin', 'invalid offset']) test('suspended work after ' + change, async () => {
  const f = rootDetail(1), p = f.view;
  await p.open(movie); assert.equal(f.back(4, undefined, Infinity), true);
  if (change === 'removed') f.listeners.forEach(cb => cb(movie.Id));
  if (change === 'pin') p.clearTabPositions();
  if (change === 'account') f.AppService.client.session.token = 'new';
  p.switchTab(1);
  assert.equal(f.pushed.length, change === 'invalid offset' ? 2 : 1);
  assert.equal(f.pushed.at(-1).params.navigation.offset, undefined);
  assert.equal(f.listeners.size, 0);
});
test('standalone search and offline directory keep their own movie and collection routes', async () => {
  for (const options of [{ searchOnly: true }, { mode: 'offline-library' }]) {
    for (const item of [movie, { ...movie, Type: 'BoxSet' }]) {
      const f = rootDetail(1);
      Object.assign(f.view, options);
      await f.view.open(item);
      assert.equal(f.pushed[0].params.navigation, undefined);
      assert.equal(f.pushed[0].url, item.Type === 'BoxSet' ? 'pages/Collection' : 'pages/Detail');
    }
  }
});
test('a collection opened directly on Home keeps its route and carries the tab visit', async () => {
  const f = rootDetail(1);
  await f.view.open({ ...movie, Type: 'BoxSet' });
  assert.equal(f.pushed[0].url, 'pages/Collection');
  assert.deepEqual(clone(f.pushed[0].params.navigation), { origin: 1, visit: 1 });
  assert.equal(f.back(4), true);
  f.view.switchTab(1);
  assert.equal(f.pushed[1].url, 'pages/Collection');
  assert.deepEqual(clone(f.pushed[1].params.navigation), { origin: 1, visit: 2, offset: 180 });
});

(async()=>{for(const [n,f]of tests){await f();console.log('PASS '+n)}console.log(`${tests.length} brand media detail regressions passed. SDK trees and fixture callbacks do not prove native geometry or real-server writes.`)})().catch(e=>{console.error(e);process.exitCode=1});
