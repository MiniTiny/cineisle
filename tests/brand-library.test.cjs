// Product ArkUI builders and actual callbacks, compiled using the local SDK.
const assert=require('node:assert/strict');
const {render:sdkRender,flat,button:sdkButton}=require('./brand-forms.test.cjs');
const render=(name,props={},scale=1)=>{const f=sdkRender(name,{fixtureSession:require('./feature-regression.test.cjs').session('a'),...(name==='Downloads'?{visible:true,strings:{text:(key,...args)=>[key,...args].join(':'),errorText:e=>e.message}}:{}),...props},scale);if(name==='Downloads'){f.view.client=f.AppService.client;f.view.categoryChosen=true;}return f;};
const button=(f,key)=>sdkButton(f,key)||flat(f.roots).find(n=>n.type==='Button'&&n.attrs.accessibilityText?.[0]?.startsWith('download_tab_count:'+key+':'));

const tests=[],test=(name,fn)=>tests.push([name,fn]);
const items=[{Id:'a',Name:'Island',Type:'Movie',Genres:['Drama'],UserData:{IsFavorite:true,Played:false}},{Id:'b',Name:'Tides',Type:'Series',Genres:['Crime'],UserData:{IsFavorite:true,Played:true}}];
// Use distinct SDK page instances and JSON router parameters, as on a tab round trip.
function favoriteTabs(origin = 1) {
  const h = require('./feature-regression.test.cjs');
  const { AppService: A } = h.load('service/AppService.ets');
  const { AppLock } = h.load('service/AppLock.ets');
  h.reset(); h.activate('tab');
  A.experience.update(s => { s.offline = true; });
  A.snapshot = h.snapshot(structuredClone(items));
  let params, result;
  const copy = route => JSON.parse(JSON.stringify(route.params));
  const props = { appService: A, appLock: AppLock, locked: false, timerPlatform: { setTimeout, clearTimeout } };
  const root = render('Index', { ...props, ready: true, signedIn: true, tab: origin, load() {},
    router: { pushUrl: async route => { params = copy(route); }, getParams: () => result } }).view;
  function enter() {
    const page = render('Favorites', { ...props,
      router: { getParams: () => params, back: route => { result = route && copy(route); } } }).view;
    page.aboutToAppear(); page.onPageShow();
    return page;
  }
  function leave(page, target) {
    result = undefined;
    page.tabAction()(target);
    page.onPageHide(); page.aboutToDisappear();
    assert.ok(result); assert.equal(result.target, target);
    return root.returnFromPersonal();
  }
  root.openPersonal('pages/Favorites');
  return { A, h, root, enter, leave, data: () => JSON.stringify([params, result]) };
}
for (const origin of [1, 4]) test('favorite management survives tab return from ' + origin, () => {
  const t = favoriteTabs(origin), p = t.enter();
  assert.equal(p.visibleItems.length, 2);
  p.hold(p.visibleItems[0]); p.selectVisible();
  assert.equal(p.selected.length, 2);
  assert.equal(t.leave(p, origin === 1 ? 4 : 1), true);
  t.A.snapshot = t.h.snapshot([items[1], { ...items[0], Id: 'other' }]);
  t.root.switchTab(origin);
  const next = t.enter();
  assert.equal(next.selection, true); assert.deepEqual(Array.from(next.selected), ['b']);
  assert.equal(next.undoItems.length, 0);
  assert.equal(t.leave(next, origin), false);
  t.root.openPersonal('pages/Favorites');
  const fresh = t.enter();
  assert.equal(fresh.selection, false); assert.equal(fresh.selected.length, 0);
});
test('two favorite tabs keep independent selections and empty management', () => {
  const t = favoriteTabs(), first = t.enter();
  first.setSelection(true);
  assert.ok(t.leave(first, 4)); t.root.openPersonal('pages/Favorites');
  const second = t.enter(); assert.equal(second.selection, false); second.hold(second.visibleItems[1]);
  assert.ok(t.leave(second, 1));
  const home = t.enter(); assert.equal(home.selection, true); assert.equal(home.selected.length, 0);
  assert.ok(t.leave(home, 4)); assert.deepEqual(Array.from(t.enter().selected), ['b']);
});
for (const reason of ['filter', 'editing', 'authorization', 'pin', 'account']) {
  test('favorite tab discards selection on ' + reason, () => {
    const t = favoriteTabs(), p = t.enter();
    p.hold(p.visibleItems[0]);
    if (reason === 'editing') p.editing = true;
    if (reason === 'authorization') p.authorizationFailed = true;
    assert.ok(t.leave(p, 4));
    if (reason === 'filter') t.A.experience.update(s => { s.favoriteQuery = 'Island'; });
    if (reason === 'pin') t.root.clearTabPositions();
    if (reason === 'account') t.A.client.session.token = 'changed';
    t.root.switchTab(1);
    if (reason === 'pin' || reason === 'account') assert.equal(t.root.personalPage, undefined);
    else {
      const next = t.enter(); assert.equal(next.selected.length, 0); assert.equal(next.selection, false);
    }
  });
}
test('large favorite selections stay out of route payloads and resolve current UUID spellings', async () => {
  const t = favoriteTabs(), uuid = 'aabbccdd-0011-2233-4455-66778899aabb';
  const rows = Array.from({ length: 512 }, (_, i) => ({ ...items[0], Id: i ? 'large-' + i : uuid }));
  t.A.snapshot = t.h.snapshot(rows);
  const p = t.enter(); await p.refresh(); p.setSelection(true); p.selectVisible();
  assert.equal(p.selected.length, rows.length); assert.ok(t.leave(p, 4));
  const alias = uuid.replaceAll('-', '').toUpperCase();
  t.A.snapshot = t.h.snapshot([{ ...rows[0], Id: alias }]); t.root.switchTab(1);
  assert.ok(!t.data().includes('large-')); assert.ok(!t.data().includes(uuid));
  const next = t.enter(); assert.deepEqual(Array.from(next.selected), [alias]);
  assert.equal(next.canRemove(), true);
});
const favorite=(props={},scale=1)=>{const f=render('Favorites',{all:structuredClone(items),visibleItems:structuredClone(items),preview:false,...props},scale);f.view.client=f.view.client||null;return f};
for (const scale of [1, 2]) for (const height of [360, 800]) {
  test('favorites header and active filters use shared icons at ' + scale + 'x and ' + height + 'vp', () => {
    const layout = { viewportWidth: height === 360 ? 760 : 360, viewportHeight: height, landscape: height === 360 };
    const initial = favorite(layout, scale);
    assert.equal(button(initial, 'clear_filters'), undefined);
    assert.equal(button(initial, 'select_items').attrs.width[0], '100%');
    const f = favorite({ ...layout, unwatched: true }, scale);
    assert.equal(button(f, 'back').attrs.width[0], 44);
    assert.equal(button(f, 'refresh').attrs.enabled[0], true);
    for (const key of ['clear_filters', 'select_items']) {
      const b = button(f, key);
      assert.equal(b.attrs.width[0], '100%');
      assert.equal(flat(b.children).filter(n => n.type === 'Image').length, 1);
    }
    assert.ok(flat(f.roots).some(n => n.type === 'Text' && n.args[0] === 'app.string.favorite_filters'));
  });
}
test('favorites clearing filters resets persisted values and prunes hidden selections',()=>{const f=favorite({category:'Movie',genre:'Drama',query:'Island',unwatched:true,order:'continue',selected:['b']});button(f,'clear_filters').attrs.onClick[0]();assert.equal(f.view.category,'');assert.equal(f.view.query,'');assert.equal(f.view.order,'name');assert.equal(f.view.visibleItems.length,2);assert.equal(f.settings.favoriteQuery,'')});
test('favorite selection and cancellation are live callbacks',()=>{const f=favorite();button(f,'select_items').attrs.onClick[0]();assert.equal(f.view.selection,true);assert.equal(f.view.selected.length,0);const selected=favorite({selection:true});button(selected,'select_all').attrs.onClick[0]();assert.equal(selected.view.selected.length,2);button(selected,'cancel').attrs.onClick[0]();assert.equal(selected.view.selection,false);assert.equal(selected.view.selected.length,0)});
test('batch removal is destructive and requires explicit confirmation',()=>{const f=favorite({selection:true,selected:['a']});assert.equal(button(f,'batch_unfavorite').attrs.enabled[0],true);button(f,'batch_unfavorite').attrs.onClick[0]();assert.equal(f.events.at(-1)[0],'customDialog');assert.equal(f.events.at(-1)[1].data.message,'batch_unfavorite_confirm');assert.ok(!f.events.some(e=>e[0]==='edit'));assert.equal(flat(button(f,'batch_unfavorite').children).find(n=>n.type==='Text').attrs.fontColor[0],'app.color.brand_danger')});
for (const editing of [false, true]) test('favorite controls while ' + (editing ? 'editing' : 'refreshing'), () => {
  const f = favorite({ selection: true, selected: ['a'], undoItems: items, busy: true, editing });
  assert.equal(button(f, 'refresh').attrs.enabled[0], false);
  for (const name of ['cancel', 'select_all', 'batch_unfavorite', 'undo']) {
    assert.equal(button(f, name).attrs.enabled[0], !editing);
  }
});
test('favorite category, genre and sorting selects remain bounded and interactive',()=>{const f=favorite({genres:['Drama','Crime']}),selects=flat(f.roots).filter(n=>n.type==='Select');assert.equal(selects.length,3);for(const s of selects)assert.equal(s.attrs.width[0],'100%');selects[0].attrs.onSelect[0](1);assert.equal(f.view.visibleItems.length,1);selects[2].attrs.onSelect[0](1);assert.equal(f.settings.favoriteOrder,'nameDesc')});
test('short landscape places favorite filters inside a full-span scrollable grid item',()=>{const f=favorite({viewportWidth:760,viewportHeight:280,landscape:true},2),ns=flat(f.roots);assert.equal(ns.filter(n=>n.type==='Scroll').length,0);const first=ns.find(n=>n.type==='GridItem');assert.equal(first.attrs.columnStart[0],0);assert.equal(first.attrs.columnEnd[0],2)});
const record=state=>({id:state,item:items[0],state,progress:.4,failure:state==='failed'?'fixture failure':''});
for(const category of ['active','complete','failed'])test('download '+category+' category retains original status-specific actions',()=>{const records=['queued','downloading','complete','failed','interrupted','missing'].map(record),f=render('Downloads',{records,category});const cards=flat(f.roots).filter(n=>n.type==='Text'&&n.args[0]==='Island');assert.equal(cards.length,category==='active'?2:category==='failed'?3:1);assert.equal(!!button(f,'play'),category==='complete');assert.equal(!!button(f,'retry'),category==='failed');assert.equal(!!button(f,'stop_download'),category==='active')});
test('download category buttons update the selected category',()=>{const f=render('Downloads');const compact=button(f,'download_completed'),row=compact.children[0],icon=flat(compact.children).find(n=>n.type==='Image');assert.equal(icon.attrs.width[0],20);assert.ok((360-64)*.31-icon.attrs.width[0]-row.args[0].space-2*row.attrs.padding[0].left>=14*3);button(f,'download_completed').attrs.onClick[0]();assert.equal(f.view.category,'complete');button(f,'download_failed').attrs.onClick[0]();assert.equal(f.view.category,'failed')});
test('retry moves the same download into the active count and keeps the failed tab selected', async () => {
  const failed = record('failed');
  const f = render('Downloads', { records: [failed], category: 'failed' });
  const retry = f.AppService.retryDownload;
  f.AppService.retryDownload = async row => {
    assert.equal(row, failed);
    await retry(row);
    row.state = 'queued';
  };
  button(f, 'remove_download').attrs.onClick[0]();
  assert.equal(f.events.at(-1)[0], 'customDialog');
  await button(f, 'retry').attrs.onClick[0]();
  assert.deepEqual(f.events.find(e => e[0] === 'retry'), ['retry', 'failed']);
  assert.equal(f.view.category, 'failed');
  assert.equal(f.view.visibleRows().length, 0);
  f.roots.length = 0; f.view.initialRender();
  assert.equal(button(f, 'download_active').attrs.accessibilityText[0], 'download_tab_count:download_active:1');
  assert.equal(button(f, 'download_failed').attrs.accessibilityText[0], 'download_tab_count:download_failed:0');
});
test('completed download playback preserves offline=true and Player routing',async()=>{const f=render('Downloads',{records:[record('complete')],category:'complete'});await button(f,'play').attrs.onClick[0]();assert.deepEqual(f.events.find(e=>e[0]==='downloadPlayback'),['downloadPlayback','complete',undefined]);assert.equal(f.events.find(e=>e[0]==='route')[1],'pages/Player')});
test('download empty state scrolls with list content in a short landscape viewport',()=>{const f=render('Downloads',{viewportWidth:760,viewportHeight:280,landscape:true},2);const list=flat(f.roots).find(n=>n.type==='List');assert.ok(flat(list.children).some(n=>n.type==='Text'&&n.args[0]==='app.string.no_downloads'));assert.equal(list.attrs.layoutWeight[0],1);assert.equal(flat(f.roots).filter(n=>n.type==='Scroll').length,0)});
const libraryRows = [
  { Id: 'films', Name: 'Harbor', CollectionType: 'movies', ImageTags: { Primary: 'films-tag' } },
  { Id: 'shows', Name: 'Harbor', CollectionType: 'tvshows', BackdropImageTags: ['unrelated'] },
  { Id: 'sets', Name: 'Sets', CollectionType: 'boxsets' }
];
function directory(extra = {}, scale = 1) {
  const visits = [];
  const f = render('Index', { signedIn: true, ready: true, tab: 2, libraries: libraryRows,
    load() { visits.push([this.parentId, this.collectionType, this.sectionTitle]); }, ...extra }, scale);
  const choices = flat(f.roots).filter(n => n.type === 'Button' && n.attrs.accessibilityText?.[0] === 'Harbor');
  return { ...f, visits, choices };
}
for (const [viewportWidth, viewportHeight, scale, columns] of [
  [320, 700, 1, 2], [320, 700, 2, 1], [760, 280, 1, 2], [599, 880, 1, 2], [600, 880, 1, 3], [600, 880, 2, 2]
]) test('library artwork and type at ' + viewportWidth + '/' + scale, () => {
  const f = directory({ viewportWidth, viewportHeight, landscape: viewportWidth > viewportHeight, usingCache: scale === 2 }, scale);
  const art = f.childViews.filter(v => typeof v.visibleArea === 'function');
  assert.deepEqual(art.map(v => [v.imageId, v.tag, v.backdrop, v.pixelWidth]), [
    ['films', 'films-tag', false, 480], ['shows', '', false, 480], ['sets', '', false, 480]
  ]);
  assert.equal(f.normalize(art[0].placeholder), 'app.media.detail_film'); assert.equal(f.normalize(art[1].placeholder), 'app.media.nav_library_active');
  const grid = flat(f.roots).find(n => n.type === 'Grid');
  assert.equal(grid.attrs.columnsTemplate[0], Array(columns).fill('1fr').join(' '));
  assert.equal(f.choices.length, 2);
  for (const choice of f.choices) {
    const picture = flat(choice.children).find(n => n.attrs.aspectRatio?.[0] === 16 / 9);
    assert.equal(picture.attrs.width[0], viewportHeight < 440 ? '30%' : '100%');
    assert.ok(flat(choice.children).some(n => n.type === 'Text' && n.args[0] === 'Harbor'));
  }
  f.choices[1].attrs.onClick[0](); f.choices[0].attrs.onClick[0]();
  assert.deepEqual(f.visits, [['shows', 'tvshows', 'Harbor']]);
});
test('directory requests only visible library art for its owner and keeps the icon on offline miss', async () => {
  const calls = [];
  const f = directory({ posterCache: {
    request(owner, target, fetch, online, allowed) {
      calls.push({ owner, target, online, allowed });
      return { result: Promise.reject(Error('poster_missing')), cancel() {} };
    }
  } });
  f.AppService.client.session.serverId = 'server'; f.settings.offline = true;
  const art = f.childViews.find(v => v.imageId === 'films');
  art.aboutToAppear(); assert.equal(calls.length, 0); art.visibleArea(true);
  await new Promise(setImmediate);
  assert.equal(calls.length, 1);
  const { owner, target, online, allowed } = calls[0];
  assert.equal(owner, 'server\u0000a'); assert.equal(online(), false);
  assert.equal(target.id, 'films'); assert.equal(target.tag, 'films-tag');
  assert.equal(f.normalize(art.source), 'app.media.detail_film');
  assert.equal(allowed(), true); art.aboutToDisappear(); assert.equal(allowed(), false);
});
test('directory resolves the current library and ignores deleted and foreign selections', () => {
  const f = directory(), old = f.choices[0].attrs.onClick[0];
  f.view.libraries = [libraryRows[1]]; old();
  f.view.libraries = [{ ...libraryRows[0], Name: 'Changed', CollectionType: 'boxsets' }];
  f.view.browseError = 'permission_denied'; old();
  f.view.browseError = ''; f.view.locked = true; old(); f.view.locked = false;
  f.view.discoveryVisible = false; old(); f.view.discoveryVisible = true;
  f.view.searchExpanded = true; old(); f.view.searchExpanded = false;
  assert.deepEqual(f.visits, []); old(); assert.deepEqual(f.visits, [['films', 'boxsets', 'Changed']]);
  const g = directory(); g.AppService.client = {}; g.choices[1].attrs.onClick[0](); assert.deepEqual(g.visits, []);
});
test('directory refresh replaces the artwork key and locked pages create no image requests', () => {
  const f = directory(), keys = () => f.forEachKeys.find(list => list.some(k => k.startsWith('films|')));
  const first = keys()[0];
  f.view.libraries = [{ ...libraryRows[0], ImageTags: { Primary: 'changed' } }];
  f.roots.length = 0; f.forEachKeys.length = 0; f.view.initialRender();
  assert.notEqual(keys()[0], first);
  assert.equal(directory({ locked: true }).childViews.filter(v => typeof v.visibleArea === 'function').length, 0);
});
test('library directory uses full-width native icon/label/chevron buttons and opens the selected parent',()=>{let loads=0;const f=render('Index',{signedIn:true,ready:true,tab:2,libraries:[{Id:'movies',Name:'My movies',CollectionType:'movies'},{Id:'series',Name:'My series',CollectionType:'tvshows'}],load:()=>{loads++}}),bs=flat(f.roots).filter(n=>n.type==='Button'&&['My movies','My series'].includes(n.attrs.accessibilityText?.[0]));assert.equal(bs.length,2);for(const b of bs){assert.equal(b.attrs.width[0],'100%');assert.equal(b.attrs.borderRadius[0],20);assert.equal(flat(b.children).filter(n=>n.type==='Image').length,2)}bs[1].attrs.onClick[0]();assert.equal(f.view.parentId,'series');assert.equal(f.view.mode,'library');assert.equal(f.view.sectionTitle,'My series');assert.equal(loads,1)});
test('library content has one shared header with live refresh and back',()=>{let loads=0,tab;const f=render('Index',{signedIn:true,ready:true,tab:2,mode:'library',sectionTitle:'My library',load:()=>{loads++},switchTab:t=>{tab=t}},2);assert.equal(flat(f.roots).filter(n=>n.type==='Text'&&n.args[0]==='My library').length,1);button(f,'refresh').attrs.onClick[0]();button(f,'back').attrs.onClick[0]();assert.equal(loads,1);assert.equal(tab,2);assert.equal(flat(f.roots).filter(n=>n.type==='Text'&&n.args[0]==='app.string.tab_library').length,0)});
test('a removed prefix with a remaining library page offers more without an empty-success state', () => {
 const f=render('Index',{signedIn:true,ready:true,tab:2,mode:'library',items:[],total:1});
 assert.ok(button(f,'load_more'));
 assert.ok(!flat(f.roots).some(n=>n.type==='Text'&&n.args[0]==='app.string.no_items'));
});
test('library pagination is branded and passes append=true while busy blocks it',()=>{let append;const f=render('Index',{signedIn:true,ready:true,tab:2,mode:'library',sectionTitle:'My library',items:[],total:10,load:v=>{append=v}});button(f,'load_more').attrs.onClick[0]();assert.equal(append,true);const busy=render('Index',{signedIn:true,tab:2,mode:'library',busy:true,total:10});assert.equal(button(busy,'load_more').attrs.enabled[0],false)});
test('library content opens global search without replacing the active library', async () => {
  const routes = [];
  const f = render('Index', { signedIn: true, ready: true, tab: 2, mode: 'library', sectionTitle: 'Library',
    parentId: 'films', router: { pushUrl: async route => { routes.push(route); } } });
  const search = button(f, 'search_hint');
  assert.equal(search.attrs.width[0], 44);
  await search.attrs.onClick[0]();
  assert.deepEqual(JSON.parse(JSON.stringify(routes)), [{ url: 'pages/Index', params: { searchOnly: true } }]);
  assert.equal(f.view.searchExpanded, false); assert.equal(f.view.parentId, 'films');
});
test('short landscape library cards reduce vertical padding while retaining the full native target',()=>{const f=render('Index',{signedIn:true,ready:true,tab:2,landscape:true,viewportWidth:760,viewportHeight:280,libraries:[{Id:'a',Name:'Library',CollectionType:'movies'}]},2),b=flat(f.roots).find(n=>n.type==='Button'&&n.attrs.accessibilityText?.[0]==='Library'),row=flat(b.children).find(n=>n.type==='Row');assert.ok(row);assert.equal(row.attrs.padding[0].top,8);assert.equal(row.attrs.padding[0].bottom,8);assert.equal(row.attrs.padding[0].left,16);assert.equal(b.attrs.width[0],'100%')});
test('library directory back returns to More and keeps search/refresh available',()=>{const f=render('Index',{signedIn:true,ready:true,tab:2,libraries:[],load:()=>{}});assert.equal(button(f,'back').attrs.width[0],44);button(f,'search_hint').attrs.onClick[0]();assert.equal(f.view.searchExpanded,true);assert.ok(button(f,'refresh'));button(f,'back').attrs.onClick[0]();assert.equal(f.view.tab,4);assert.equal(f.view.mode,'');assert.equal(f.view.searchExpanded,false);assert.equal(f.settings.tab,4)});
test('native Back follows library content to directory to More without intercepting other pages or PIN',()=>{const f=render('Index',{signedIn:true,ready:true,tab:2,mode:'library',sectionTitle:'Library',parentId:'a',load:()=>{}});assert.equal(f.view.onBackPress(),true);assert.equal(f.view.tab,2);assert.equal(f.view.mode,'');assert.equal(f.view.parentId,'');assert.equal(f.view.onBackPress(),true);assert.equal(f.view.tab,4);assert.equal(f.view.onBackPress(),false);f.view.tab=2;f.view.locked=true;assert.equal(f.view.onBackPress(),false)});

for (const method of ['header', 'system']) test('flat legacy cache returns to More without reopening itself via ' + method, () => {
  let loads = 0;
  const f = render('Index', { signedIn: true, ready: true, tab: 2, mode: 'offline-library',
    sectionTitle: 'Local', usingCache: true, load: () => { ++loads; } });
  if (method === 'header') button(f, 'back').attrs.onClick[0]();
  else assert.equal(f.view.onBackPress(), true);
  assert.equal(f.view.tab, 4);
  assert.equal(f.view.mode, '');
  assert.equal(f.settings.tab, 4);
  assert.equal(loads, 1);
  assert.equal(f.view.onBackPress(), false);
});
for (const loss of ['visit', 'hidden', 'session', 'client', 'page']) test('library back rejects an expired header after ' + loss, () => {
  let loads = 0;
  const f = render('Index', { signedIn: true, ready: true, tab: 2, mode: 'library',
    parentId: 'a', load: () => { ++loads; } });
  const back = button(f, 'back').attrs.onClick[0];
  if (loss === 'visit') ++f.view.browseVisit;
  if (loss === 'hidden') f.view.discoveryVisible = false;
  if (loss === 'session') f.view.sessionClient.session.userId = 'changed';
  if (loss === 'client') f.AppService.client = undefined;
  if (loss === 'page') f.view.parentId = 'other';
  back();
  assert.equal(loads, 0);
  assert.equal(f.view.mode, 'library');
});

function sortControls(props = {}) {
  let loads = 0;
  const f = render('Index', { signedIn: true, ready: true, tab: 2, mode: 'library', parentId: 'lib',
    collectionType: 'movies', load() { ++loads; ++this.browseVisit; }, ...props });
  const controls = () => flat(f.roots).filter(n => n.type === 'Select').map(n => n.attrs.onSelect[0]);
  return { ...f, controls, loads: () => loads };
}

function toolbarSort(f) {
  const b = button(f, 'library_sort');
  assert.ok(b);
  assert.equal(b.attrs.accessibilityDescription[0], 'app.string.library_order');
  assert.deepEqual([b.attrs.width[0], b.attrs.height[0]], [44, 44]);
  const grid = flat(f.roots).find(n => n.type === 'Grid');
  assert.ok(grid && !flat(grid.children).includes(b));
  return b.attrs.bindMenu[0];
}

for (const [width, height, scale, mode] of [[320, 760, 2, 'library'], [760, 280, 2, 'offline-library']]) {
  test('sort toolbar retains both choices outside the scrolling grid at ' + width, () => {
    const f = render('Index', { signedIn: true, ready: true, tab: 2, mode, sectionTitle: 'A long title '.repeat(8),
      viewportWidth: width, viewportHeight: height, landscape: width > height, librarySort: 'CriticRating',
      libraryDescending: true, browseFirst: 44 }, scale);
    const menu = toolbarSort(f);
    assert.deepEqual(Array.from(menu, e => e.value), ['sort_name', 'sort_rating', 'sort_critic', 'sort_added',
      'sort_played', 'sort_premiere', 'sort_ascending', 'sort_descending']);
    assert.deepEqual(Array.from(menu.filter(e => e.icon), e => e.value), ['sort_critic', 'sort_descending']);
    for (const key of ['back', 'refresh', 'search_hint']) assert.ok(button(f, key));
  });
}

for (const [i, expected] of ['SortName', 'CommunityRating', 'CriticRating', 'DateCreated', 'DatePlayed', 'PremiereDate'].entries()) {
  test('sort toolbar reloads from the top for ' + expected, () => {
    const jumps = [];
    const f = sortControls({ browseFirst: 78, libraryDescending: true, librarySort: i ? 'SortName' : 'DateCreated',
      libraryScroller: { scrollToIndex: (...args) => jumps.push(args) } });
    const menu = toolbarSort(f);
    ++f.view.generation; // Appending rows does not replace the visit.
    menu[i].action();
    assert.equal(f.settings.librarySort, expected); assert.equal(f.settings.libraryDescending, true);
    assert.deepEqual(jumps, [[0, false, 'start']]); assert.equal(f.loads(), 1);
    menu[6].action(); assert.equal(f.loads(), 1); assert.equal(f.settings.libraryDescending, true);
  });
}

for (const descending of [true, false]) test('sort toolbar preserves cached field for descending=' + descending, () => {
  const f = sortControls({ mode: 'offline-library', parentId: '', libraryDescending: !descending, librarySort: 'DatePlayed' });
  toolbarSort(f)[descending ? 7 : 6].action();
  assert.equal(f.settings.librarySort, 'DatePlayed'); assert.equal(f.settings.libraryDescending, descending);
  assert.equal(f.loads(), 1);
});

test('sort toolbar cannot act during loading or after a session change, lock, search or library switch', () => {
  const f = sortControls({ busy: true }), menu = toolbarSort(f), initial = structuredClone(f.settings);
  assert.equal(button(f, 'library_sort').attrs.enabled[0], false);
  const act = () => { menu[3].action(); menu[7].action(); };
  act(); f.view.busy = false;
  for (const [field, value] of Object.entries({ locked: true, searchExpanded: true, parentId: 'other',
    collectionType: 'tvshows', libraryReport: {}, browseError: 'permission_denied', discoveryVisible: false })) {
    const previous = f.view[field]; f.view[field] = value; act(); f.view[field] = previous;
  }
  f.view.sessionClient.session.token = 'renewed'; act();
  assert.deepEqual(f.settings, initial); assert.equal(f.loads(), 0);
});

test('sort toolbar leaves the old list and position intact on a preference write failure', () => {
  const jumps = [], f = sortControls({ items, browseFirst: 1, librarySort: 'SortName',
    libraryScroller: { scrollToIndex: (...args) => jumps.push(args) } });
  const menu = toolbarSort(f);
  f.AppService.experience.update = () => { throw Error('cache_write_failed'); };
  menu[3].action();
  assert.equal(f.view.message, 'cache_write_failed'); assert.equal(f.loads(), 0);
  assert.equal(f.view.librarySort, 'SortName'); assert.deepEqual(f.view.items, items); assert.deepEqual(jumps, []);
});

test('sort toolbar is absent on the library directory', () => {
  const f = render('Index', { signedIn: true, ready: true, tab: 2, mode: '' });
  assert.equal(button(f, 'library_sort'), undefined);
});

test('library sort rejects a locked or hidden page and a different account before writing', () => {
  const f = sortControls(), [sort, order] = f.controls(), initial = structuredClone(f.settings);
  const select = () => { sort(3); order(1); };
  f.view.locked = true; select(); f.view.locked = false;
  f.view.discoveryVisible = false; select(); f.view.discoveryVisible = true;
  f.view.busy = true; select(); f.view.busy = false;
  f.view.searchExpanded = true; select(); f.view.searchExpanded = false;
  f.view.parentId = 'other'; select(); f.view.parentId = 'lib';
  f.view.browseError = 'permission_denied'; select(); f.view.browseError = '';
  assert.deepEqual(f.settings, initial); assert.equal(f.loads(), 0);
  const writes = [];
  f.AppService.client = { session: { userId: 'b' } };
  f.AppService.experience = { update(fn) { const values = {}; fn(values); writes.push(values); } };
  select(); assert.deepEqual(writes, []); assert.equal(f.loads(), 0);
});

for (const mode of ['library', 'offline-library']) test('library sort rebinds after refresh and survives append in ' + mode, () => {
  const f = sortControls({ mode, parentId: mode === 'library' ? 'lib' : '' });
  const [sort, staleOrder] = f.controls();
  const key = () => f.forEachKeys.flat().find(k => String(k).startsWith('library-sort-'));
  const first = key(); assert.ok(first);
  ++f.view.generation;
  sort(3); assert.equal(f.settings.librarySort, 'DateCreated'); assert.equal(f.loads(), 1);
  staleOrder(1); assert.equal(f.loads(), 1);
  f.roots.length = 0; f.forEachKeys.length = 0; f.view.initialRender();
  assert.ok(key()); assert.notEqual(key(), first);
  const [staleSort, order] = f.controls();
  order(1); assert.equal(f.settings.libraryDescending, true); assert.equal(f.loads(), 2);
  staleSort(0); assert.equal(f.settings.librarySort, 'DateCreated'); assert.equal(f.loads(), 2);
});

test('library sort choices from before a PIN lock stay expired after unlock', () => {
  const f = sortControls(), [sort, order] = f.controls();
  f.view.locked = true; f.view.catalogUpdated(); f.view.locked = false;
  sort(4); order(1); assert.equal(f.loads(), 0);
});

test('library sorting is scrollable, account-persisted and busy selects are disabled',async()=>{
 const f=render('Index',{signedIn:true,ready:true,tab:2,mode:'library',parentId:'lib',viewportWidth:760,viewportHeight:280,landscape:true,load:()=>{}},2);
 const selects=flat(f.roots).filter(n=>n.type==='Select');assert.equal(selects.length,2);assert.equal(selects[0].args[0].length,6);
 selects[0].attrs.onSelect[0](3);selects[1].attrs.onSelect[0](1);assert.equal(f.settings.librarySort,'DateCreated');assert.equal(f.settings.libraryDescending,true);
 const busy=render('Index',{signedIn:true,tab:2,mode:'library',busy:true});assert.ok(flat(busy.roots).filter(n=>n.type==='Select').every(n=>n.attrs.enabled[0]===false));
 assert.ok(flat(f.roots).find(n=>n.type==='GridItem'&&flat(n.children).some(c=>c.type==='Select')));
});
test('completed download exposes partial subtitle status and a subtitle-only retry',async()=>{
 const r={...record('complete'),subtitleState:'failed'};const f=render('Downloads',{records:[r],category:'complete'});f.view.client=f.AppService.client;
 assert.ok(flat(f.roots).some(n=>n.type==='Text'&&n.args[0]==='app.string.offline_subtitles_incomplete'));assert.ok(button(f,'play'));
 await button(f,'retry_subtitles').attrs.onClick[0]();assert.deepEqual(f.events.find(e=>e[0]==='retrySubtitles'),['retrySubtitles','complete']);
});


// Follow the production buttons through both router callbacks. Each UI context has its own page instance.
function personalList(name, origin, options = {}) {
  const backs = [];
  const f = render(name, { personal: { origin, visit: 7 }, viewportHeight: 360, landscape: true,
    router: { back: route => backs.push(route) }, ...options }, 2);
  f.roots.length = 0; f.view.initialRender();
  return { ...f, backs };
}
for (const name of ['Favorites', 'Downloads']) {
  for (const origin of [1, 4]) test(name + ' returns from the highlighted tab ' + origin + ' without stacking roots', () => {
    const f = personalList(name, origin);
    const selected = button(f, origin === 1 ? 'tab_home' : 'tab_more');
    assert.equal(flat(selected.children).find(n => n.type === 'Image').args[0],
      origin === 1 ? 'app.media.nav_home_active' : 'app.media.nav_more_active');
    const tap = button(f, 'tab_actors').attrs.onClick[0];
    tap(); tap();
    assert.equal(f.backs.length, 1); assert.equal(f.backs[0].url, 'pages/Index');
    assert.equal(f.backs[0].params.visit, 7); assert.equal(f.backs[0].params.target, 3);
  });
  test(name + ' hides recommendation offline and omits main navigation outside a root visit', () => {
    const f = personalList(name, 4, { offlineTab: true });
    assert.ok(button(f, 'tab_home')); assert.equal(button(f, 'tab_recommend'), undefined);
    assert.equal(button(render(name), 'tab_home'), undefined);
  });
  for (const loss of ['account', 'hide', 'pin', 'offline']) test(name + ' rejects captured navigation after ' + loss, () => {
    const f = personalList(name, 1);
    const tap = button(f, 'tab_recommend').attrs.onClick[0];
    if (loss === 'account') f.AppService.client.session.token = 'replaced';
    if (loss === 'hide') f.view.onPageHide();
    if (loss === 'pin') { f.view.locked = true; f.view.lockChanged(); f.view.locked = false; }
    if (loss === 'offline') f.AppService.experience.update(s => { s.offline = true; });
    tap(); assert.deepEqual(f.backs, []);
  });
}
for (const change of ['same', 'changed filter']) {
  test('recreated favorite grid respects first filter application with ' + change, async () => {
    const h = require('./feature-regression.test.cjs');
    const { AppService: A } = h.load('service/AppService.ets');
    const { AppLock } = h.load('service/AppLock.ets');
    h.reset(); const client = h.activate('visitor');
    const filter = JSON.stringify({ category: '', genre: '', query: change === 'same' ? '' : 'old', unwatched: false, order: 'name' });
    const anchor = { ids: ['film-12', 'film-13'], filter, offset: 18 };
    const rows = Array.from({ length: 20 }, (_, i) => ({ ...h.film('film-' + i),
      Name: 'Film ' + String(i).padStart(2, '0'), UserData: { IsFavorite: true } }));
    const listeners = new Set(), jumps = [];
    const ui = sdkRender('Favorites', { appService: A, appLock: AppLock, client, locked: false,
      router: { getParams: () => ({ origin: 4, visit: 2, anchor }) },
      scroller: { scrollTo() {}, scrollToIndex: (cell, smooth, align, options) => jumps.push([cell, options.extraOffset.value]) } });
    const p = ui.view, context = p.getUIContext();
    p.getUIContext = () => ({ ...context, getUIObserver: () => ({
      on: (name, fn) => listeners.add(fn), off: (name, fn) => listeners.delete(fn)
    }) });
    p.visible = false;
    h.queue.push(h.response({ Items: rows, TotalRecordCount: rows.length }));
    p.aboutToAppear(); p.onPageShow();
    for (let i = 0; i < 8; ++i) await new Promise(setImmediate);
    assert.equal(p.visibleItems.length, 20);
    for (const fn of [...listeners]) fn();
    assert.deepEqual(jumps, change === 'same' ? [[12, 18]] : []);
    assert.equal(listeners.size, 0); p.onPageHide(); p.aboutToDisappear();
  });
}
test('favorites transmit a measured anchor and nearby works in filter order', () => {
  const f = personalList('Favorites', 1, { visibleItems: items, appliedFilter: 'current', firstCell: 2,
    preview: false, scroller: { getItemRect: i => ({ height: 250, y: i - 26 }) } });
  button(f, 'tab_more').attrs.onClick[0]();
  assert.deepEqual(JSON.parse(JSON.stringify(f.backs[0].params.anchor)), { filter: 'current', ids: ['b', 'a'], offset: 24 });
});
const transfers = ['one', 'two', 'three'].map(id => ({ ...record('failed'), id, mediaSourceId: id, path: '/private/' + id }));
for (const change of ['delete', 'reorder', 'drag', 'category', 'hide']) {
  test('download return uses source identity after ' + change, () => {
    const f = personalList('Downloads', 1, { records: transfers, category: 'failed', firstRow: 2,
      scroller: { getItemRect: () => ({ y: -15, height: 80 }) } });
    button(f, 'tab_more').attrs.onClick[0]();
    const anchor = f.backs[0].params.anchor;
    assert.equal(anchor.filter, 'failed'); assert.equal(anchor.ids.length, 3);
    assert.ok(!JSON.stringify(anchor).includes('/private/'));
    const records = change === 'delete' ? [transfers[2], transfers[0]] : transfers.slice().reverse().slice(1);
    const jumps = [], listeners = new Set();
    const g = personalList('Downloads', 1, { records, category: 'failed', personal: { origin: 1, visit: 8, anchor },
      scroller: { scrollTo() {}, scrollToIndex: (i, smooth, align, options) => jumps.push([i, options.extraOffset.value]) } });
    g.view.getUIContext = () => ({ getUIObserver: () => ({
      on: (name, fn) => listeners.add(fn), off: (name, fn) => listeners.delete(fn)
    }) });
    g.view.restoreTab();
    const [layout] = listeners;
    if (change === 'drag') flat(g.roots).find(n => n.type === 'List').attrs.onScrollStart[0]();
    if (change === 'category') g.view.selectCategory('active');
    if (change === 'hide') g.view.onPageHide();
    layout(); layout(); assert.equal(listeners.size, 0);
    assert.deepEqual(jumps, ['delete', 'reorder'].includes(change) ? [[1, 15]] : []);
  });
}
function personalRoot() {
  const pushed = []; let result;
  const f = render('Index', { ready: true, signedIn: true, tab: 1, load() {},
    router: { pushUrl: async route => { pushed.push(route); }, getParams: () => result } });
  return { ...f, pushed, back: (target, visit = pushed.at(-1).params.visit) => {
    result = { target, visit, anchor: { filter: 'failed', ids: ['first'], offset: 11 } };
    return f.view.returnFromPersonal();
  } };
}
test('alternating two lists keeps independent visits and consumes a child return once', () => {
  const f = personalRoot();
  const tap = button(f, 'favorites').attrs.onClick[0];
  tap(); tap(); assert.equal(f.pushed.length, 1);
  assert.equal(f.back(4), true); assert.equal(f.view.tab, 4);
  f.roots.length = 0; f.view.initialRender();
  button(f, 'downloads').attrs.onClick[0]();
  assert.equal(f.back(1), true); assert.equal(f.view.tab, 1);
  assert.deepEqual(f.pushed.map(r => [r.url, r.params.origin]), [['pages/Favorites', 1], ['pages/Downloads', 4], ['pages/Favorites', 1]]);
  assert.equal(f.pushed[2].params.anchor.offset, 11);
  assert.equal(f.back(4), true); assert.equal(f.pushed.at(-1).url, 'pages/Downloads');
  assert.equal(f.back(4), false); assert.equal(f.back(1), false);
  assert.equal(f.view.tab, 4); assert.equal(f.pushed.length, 4);
});
for (const loss of ['session', 'pin', 'visit', 'invalid', 'offline', 'store']) {
  test('root rejects a returned list after ' + loss, () => {
    const f = personalRoot(); button(f, 'favorites').attrs.onClick[0]();
    if (loss === 'session') f.AppService.client.session.token = 'new';
    if (loss === 'pin') f.view.clearTabPositions();
    if (loss === 'offline') f.AppService.experience.update(s => { s.offline = true; });
    if (loss === 'store') f.AppService.experience = Object.create(f.AppService.experience);
    assert.equal(f.back(loss === 'invalid' ? 2 : 0, loss === 'visit' ? 0 : undefined), false);
    assert.equal(f.view.tab, 1); assert.equal(f.view.personalTabs.size, 0);
  });
}

const copyRoute = value => JSON.parse(JSON.stringify(value));
const listVisit = { origin: 1, visit: 7 };
const currentFilter = JSON.stringify({ category: '', genre: '', query: '', unwatched: false, order: 'name' });
async function favoriteRoute() {
  const pushed = [];
  const f = personalList('Favorites', 1, { visibleItems: items, appliedFilter: currentFilter, firstCell: 1,
    preview: false, scroller: { getItemRect: () => ({ height: 240, y: -26 }) },
    router: { pushUrl: async route => pushed.push(copyRoute(route)) } });
  f.view.choose(items[0]); f.view.choose(items[0]);
  assert.equal(pushed.length, 1);
  return pushed[0].params;
}
function leaveDetail(params, target = 'tab_more') {
  const backs = [];
  const ui = render('Detail', { ...params, loaded: true, busy: false, router: { back: r => backs.push(r) },
    detailScroller: { currentOffset: () => ({ yOffset: 137 }) } });
  const select = button(ui, target).attrs.onClick[0];
  select(); select(); assert.equal(backs.length, 1);
  return backs[0] && copyRoute(backs[0]);
}
test('reselecting the origin of a favorite detail pops one level', async () => {
  assert.equal(leaveDetail(await favoriteRoute(), 'tab_home'), undefined);
});
test('root consumes a nested return only once and renews the visit', async () => {
  const detail = await favoriteRoute(), pushed = [];
  const f = render('Index', { ready: true, signedIn: true, tab: 1, load() {},
    router: { pushUrl: async route => pushed.push(copyRoute(route)), getParams: () => result } });
  button(f, 'favorites').attrs.onClick[0]();
  detail.navigation.visit = pushed[0].params.visit;
  const result = leaveDetail(detail).params;
  assert.equal(f.view.returnFromPersonal(), true);
  f.view.switchTab(1);
  assert.equal(pushed[1].url, 'pages/Favorites');
  assert.equal(pushed[1].params.offset, 137);
  assert.equal(pushed[1].params.visit, 2);
  assert.equal(f.view.returnFromPersonal(), false);
});
for (const change of ['fresh', 'removed', 'type', 'filter', 'gesture', 'hide', 'pin', 'session']) {
  test('revalidate a favorite before restoring its detail after ' + change, async () => {
    const params = leaveDetail(await favoriteRoute()).params;
    assert.deepEqual(params.steps[0].anchor, { ids: ['a', 'b'], filter: currentFilter, offset: 26 });
    const h = require('./feature-regression.test.cjs'), { AppService: A } = h.load('service/AppService.ets');
    const { AppLock } = h.load('service/AppLock.ets');
    h.reset(); const client = h.activate('visitor'), pushed = [], listeners = new Set(), jumps = [];
    const rows = [{ ...h.film('a'), Name: 'New name', Type: change === 'type' ? 'Series' : 'Movie', UserData: { IsFavorite: true } }];
    if (change === 'removed') rows.length = 0;
    if (change === 'filter') params.steps[0].anchor.filter = 'old';
    const ui = sdkRender('Favorites', { appService: A, appLock: AppLock, client, locked: false,
      router: { getParams: () => ({ ...params, origin: 1, visit: 9 }), pushUrl: async r => pushed.push(copyRoute(r)) },
      scroller: { scrollTo() {}, scrollToIndex: (i, smooth, align, extra) => jumps.push([i, extra.extraOffset.value]) } });
    const p = ui.view, context = p.getUIContext();
    p.getUIContext = () => ({ ...context, getUIObserver: () => ({
      on: (name, fn) => listeners.add(fn), off: (name, fn) => listeners.delete(fn)
    }) });
    const respond = () => h.queue.push(h.response({ Items: rows, TotalRecordCount: rows.length }));
    const settle = async () => { for (let i = 0; i < 8; ++i) await new Promise(setImmediate); };
    respond(); p.aboutToAppear(); p.onPageShow();
    if (change === 'gesture') p.forgetGrid();
    if (change === 'hide') p.onPageHide();
    if (change === 'pin') { p.locked = true; p.lockChanged(); }
    if (change === 'session') client.session.token = 'changed';
    await settle();
    assert.equal(pushed.length, change === 'fresh' ? 1 : 0);
    if (change === 'fresh') {
      const back = pushed[0].params;
      assert.equal(back.item.Name, 'New name');
      assert.equal(back.navigation.visit, 9); assert.equal(back.navigation.offset, 137);
      p.onPageHide(); respond(); p.onPageShow(); await settle();
      for (const fn of [...listeners]) fn();
      assert.equal(pushed.length, 1); assert.deepEqual(jumps, [[0, 26]]);
    }
    p.onPageHide(); p.aboutToDisappear();
  });
}
function downloadTree() {
  const h = require('./feature-regression.test.cjs'), { AppService: A } = h.load('service/AppService.ets');
  h.reset(); const client = h.activate('visitor'), detailData = h.load('service/DetailData.ets');
  A.experience.update(s => { s.offline = true; });
  const series = { Id: 'show', Type: 'Series', Name: 'Show' };
  const season = { Id: 's2', Type: 'Season', SeriesId: 'show', Name: 'Season 2', IndexNumber: 2 };
  const item = { Id: 'ep', Name: 'Island', Type: 'Episode', SeriesId: 'show', SeasonId: 's2',
    SeriesName: 'Show', IndexNumber: 3, ParentIndexNumber: 2 };
  A.downloads = ['a', 'b'].map(source => ({ id: item.Id, item, mediaSourceId: source, path: '/private/' + source,
    state: 'complete', parents: { series, season } }));
  const open = params => {
    const pushed = [], backs = [], layouts = new Set();
    const ui = sdkRender('Downloads', { client, appService: A, detailData, locked: false,
      startPolling() {}, checkConnection() {},
      scroller: { getItemRect: i => ({ height: 180, y: -11 - i }) },
      router: { getParams: () => copyRoute(params), pushUrl: async r => pushed.push(copyRoute(r)), back: r => backs.push(r) } });
    const p = ui.view, context = p.getUIContext();
    p.getUIContext = () => ({ ...context, getUIObserver: () => ({
      on: (name, fn) => layouts.add(fn), off: (name, fn) => layouts.delete(fn)
    }) });
    p.aboutToAppear(); p.onPageShow();
    p.firstRow = p.seriesId ? 1 : 0;
    return { p, pushed, backs, close: () => p.onPageHide() };
  };
  return { A, open };
}
async function episodePath(tree) {
  let params = listVisit;
  for (const id of ['show', 's2']) {
    const f = tree.open(params);
    await f.p.openGroup(f.p.visibleRows()[0]);
    params = f.pushed[0].params; f.close();
    assert.equal(params.seasonId || params.seriesId, id);
  }
  const f = tree.open(params);
  await f.p.details(tree.A.downloads[1]); f.close();
  const d = f.pushed[0].params;
  assert.equal(d.downloadPath, '/private/b');
  assert.equal(d.navigation.steps.length, 3);
  const result = leaveDetail(d);
  assert.equal(result.url, 'pages/Index'); assert.ok(!JSON.stringify(result).includes('/private/'));
  return { ...result.params, origin: 1, visit: 10 };
}
for (const change of ['path', 'source', 'season', 'series', 'malformed', 'wrong group']) {
  test('download detail reconstructs only valid ancestors after ' + change, async () => {
    const tree = downloadTree(), { A, open } = tree;
    const route = await episodePath(tree);
    if (change === 'path') A.downloads[1].path = '/private/replaced';
    if (change === 'source') A.downloads.pop();
    if (change === 'season') A.downloads.forEach(r => { r.item.SeasonId = 'other'; });
    if (change === 'series') A.downloads = [];
    if (change === 'malformed') route.steps.push(route.steps[2]);
    let params = route;
    const entries = [];
    for (let i = 0; i < 3; ++i) {
      const f = open(params); await new Promise(setImmediate);
      f.close();
      if (!f.pushed.length) break;
      assert.equal(f.pushed.length, 1); entries.push(f.pushed[0].url);
      params = f.pushed[0].params;
      if (change === 'wrong group') params.seriesId = 'unrelated';
    }
    const count = { path: 3, source: 2, season: 1, series: 0, malformed: 0, 'wrong group': 1 }[change];
    assert.deepEqual(entries, ['pages/Downloads', 'pages/Downloads', 'pages/Detail'].slice(0, count));
    if (change === 'path') {
      assert.equal(params.downloadPath, '/private/replaced'); assert.equal(params.navigation.visit, 10);
      assert.equal(params.navigation.offset, 137);
    }
  });
}
for (const kind of ['Series', 'Season']) test('downloaded ' + kind + ' retains its local group owner', async () => {
  const { open, A } = downloadTree();
  let f = open(listVisit);
  if (kind === 'Season') {
    await f.p.openGroup(f.p.visibleRows()[0]); f.close();
    f = open(f.pushed[0].params);
  }
  await f.p.parentDetails(f.p.visibleRows()[0]); f.close();
  const params = f.pushed[0].params;
  assert.equal(params.item.Type, kind); assert.equal(params.downloadGroup.userId, A.client.session.userId);
  assert.equal(params.navigation.steps.length, kind === 'Series' ? 1 : 2);
  assert.equal(leaveDetail(params, 'tab_home'), undefined);
});

(async()=>{for(const [n,fn]of tests){await fn();console.log('PASS '+n)}console.log(`${tests.length} brand library regressions passed. SDK callbacks do not prove native geometry or media decoding.`)})().catch(e=>{console.error(e);process.exitCode=1});
