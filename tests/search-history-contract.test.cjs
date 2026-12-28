const f=require('./search-history-fixture.cjs'),{assert,h,A,client}=f,{ExperienceState,validExperience}=h.load('utils/Experience.ts'),{ExperienceStore}=h.load('service/ExperienceStore.ets');
const tests=[],test=(name,action)=>tests.push({name,action});
for(const n of [127,128,129])test('search history actual term '+n,async check=>{client();A.experience.search('x'.repeat(n));const value=A.experience.snapshot().searches;check(()=>assert.deepEqual(value,['x'.repeat(Math.min(n,128))]));});
test('search history actual UTF16 character split preserved',async check=>{client();A.experience.search('a'.repeat(127)+'😀tail');const value=A.experience.snapshot().searches[0];check(()=>{assert.equal(value,'a'.repeat(127)+'\ud83d');assert.equal(value.length,128);assert.equal(value.charCodeAt(127),0xd83d);});});
for(const n of [18,19,20])test('search history actual capacity seed '+n,async check=>{client();const before=Array.from({length:n},(_,i)=>'old-'+i);A.experience.update(s=>{s.searches=before;});A.experience.search('new');const result=A.experience.snapshot().searches;check(()=>assert.deepEqual(result,['new',...before].slice(0,20)));});
test('search history independent producer cap 20',async check=>{let state={searches:Array.from({length:20},(_,i)=>'old-'+i)};const store=new ExperienceStore({experience:()=>structuredClone(state),changeExperience:fn=>{fn(state);return state;}});store.search('new');check(()=>assert.deepEqual(state.searches,['new',...Array.from({length:19},(_,i)=>'old-'+i)]));});
for(const n of [19,20,21])test('search history independent persisted capacity '+n,async check=>check(()=>assert.equal(validExperience({...new ExperienceState(),searches:Array(n).fill('x')}),n<=20)));
test('search history legacy long duplicate strings remain valid',async check=>check(()=>assert.equal(validExperience({...new ExperienceState(),searches:['x'.repeat(1000),'x'.repeat(1000)]}),true)));
test('search history trims before clipping and deduplicates lowercase only',async check=>{client();A.experience.update(s=>{s.searches=['A','b','a','İ'];});A.experience.search('  a  ');A.experience.search('i');const result=A.experience.snapshot().searches;check(()=>assert.deepEqual(result,['i','a','b','İ']));});
for(const value of ['', '  \n  '])test('search history empty no-op '+value.length,async check=>{client();const before=f.trace().calls['file-write']||0;A.experience.search(value);check(()=>{assert.deepEqual(A.experience.snapshot().searches,[]);assert.equal(f.trace().calls['file-write']||0,before);});});
test('search history actual SDK submit keeps full query and clipped history',async check=>{client();const {render}=f.ui(),loads=[],r=render('Index',{ready:true,signedIn:true,search:' '+('x'.repeat(200))+' ',experienceStore:A.experience,load:()=>loads.push('load')});r.view.performSearch();const saved=A.experience.snapshot();check(()=>{assert.deepEqual(saved.searches,['x'.repeat(128)]);assert.deepEqual(Array.from(r.view.recentSearches),['x'.repeat(128)]);assert.equal(r.view.searchQuery,'x'.repeat(200));assert.equal(r.view.mode,'search');assert.equal(r.view.message,'');assert.deepEqual(loads,['load']);assert.equal(r.events.filter(e=>e[0]==='clearFocus').length,1);});});
for (const standalone of [false, true]) {
  test('history write failure survives ' + (standalone ? 'server error and retry' : 'empty embedded results'), async check => {
    const session = client();
    A.experience.search('old');
    const { render, flat, button } = f.ui();
    const ui = render('Index', {
      appService: A, ready: true, signedIn: true, discoveryVisible: true, tab: 1,
      searchOnly: standalone, searchExpanded: true, search: '  new  ', recentSearches: ['old']
    });
    const p = ui.view;
    p.sessionClient = session;
    const redraw = () => { ui.roots.length = 0; p.initialRender(); };
    const click = name => button(ui, name).attrs.onClick[0]();
    const input = () => flat(ui.roots).find(n => n.type === 'TextInput');
    const visible = text => flat(ui.roots).some(n => n.type === 'Text' && n.args[0] === text);
    const failure = 'expected native write rejection';
    const io = h.platform.get('@ohos.file.fs'), write = io.writeSync;
    const pending = h.deferred();
    f.provider(() => pending.promise);
    io.writeSync = () => {
      f.trace().call('expected-write', () => {});
      throw Object.assign(Error(failure), { code: 'EIO' });
    };
    try { click('search_action'); } finally { io.writeSync = write; }
    await f.settle(); redraw();
    const loading = p.busy && visible(failure) && !p.message;
    pending.resolve(standalone ? f.response({}, 429) : f.response(f.page([])));
    await f.settle(); redraw();
    const history = Array.from(p.recentSearches);
    const saved = A.experience.snapshot().searches;
    const result = visible(failure) && (standalone ?
      !!p.message && p.message !== failure && visible(p.message) : !p.message && visible('app.string.no_items'));
    input().attrs.onChange[0]('next');
    f.provider(() => f.response(f.page([f.movie('found')])));
    if (standalone) {
      click('retry'); await f.settle(); redraw();
      const retained = visible(failure) && !p.message && p.search === 'next' && p.searchQuery === 'new';
      const retryHistory = A.experience.snapshot().searches;
      check(() => {
        assert.ok(retained, 'server recovery must leave local history feedback and draft intact');
        assert.deepEqual(retryHistory, ['old']);
      });
    }
    input().attrs.onSubmit[0](); await f.settle(); redraw();
    check(() => {
      assert.equal(f.trace().calls['expected-write'], 1);
      assert.ok(loading, 'history failure must remain visible while loading');
      assert.ok(result, 'history failure must coexist with server or empty state');
      assert.deepEqual(history, ['old']);
      assert.deepEqual(saved, ['old']);
      assert.deepEqual(f.requests().map(r => r.url.searchParams.get('searchTerm')),
        standalone ? ['new', 'new', 'next'] : ['new', 'next']);
      assert.equal(p.searchHistoryError, '');
      assert.ok(!visible(failure));
      assert.equal(p.message, '');
      assert.deepEqual(Array.from(p.items, item => item.Id), ['found']);
      assert.deepEqual(Array.from(p.recentSearches), ['next', 'old']);
      assert.deepEqual(A.experience.snapshot().searches, ['next', 'old']);
    });
    p.onPageHide();
  });
}
test('search history accounts remain isolated',async check=>{client();const old=A.experience;old.search('old');h.activate('other');A.experience.search('new');check(()=>{assert.deepEqual(old.snapshot().searches,['old']);assert.deepEqual(A.experience.snapshot().searches,['new']);});});
test('search history trims before clipping full term',async check=>{client();A.experience.search('  '+'x'.repeat(128)+'  ');check(()=>assert.deepEqual(A.experience.snapshot().searches,['x'.repeat(128)]));});
if(require.main===module)f.run(tests).catch(e=>{console.error(e);process.exitCode=1});module.exports=tests;
