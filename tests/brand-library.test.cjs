// Product ArkUI builders and actual callbacks, compiled using the local SDK.
const assert=require('node:assert/strict');
const {render:sdkRender,flat,button:sdkButton}=require('./brand-forms.test.cjs');
const render=(name,props={},scale=1)=>{const f=sdkRender(name,{fixtureSession:require('./feature-regression.test.cjs').session('a'),...(name==='Downloads'?{visible:true,strings:{text:(key,...args)=>[key,...args].join(':'),errorText:e=>e.message}}:{}),...props},scale);if(name==='Downloads'){f.view.client=f.AppService.client;f.view.categoryChosen=true;}return f;};
const button=(f,key)=>sdkButton(f,key)||flat(f.roots).find(n=>n.type==='Button'&&n.attrs.accessibilityText?.[0]?.startsWith('download_tab_count:'+key+':'));

const tests=[],test=(name,fn)=>tests.push([name,fn]);
const items=[{Id:'a',Name:'Island',Type:'Movie',Genres:['Drama'],UserData:{IsFavorite:true,Played:false}},{Id:'b',Name:'Tides',Type:'Series',Genres:['Crime'],UserData:{IsFavorite:true,Played:true}}];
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

(async()=>{for(const [n,fn]of tests){await fn();console.log('PASS '+n)}console.log(`${tests.length} brand library regressions passed. SDK callbacks do not prove native geometry or media decoding.`)})().catch(e=>{console.error(e);process.exitCode=1});
