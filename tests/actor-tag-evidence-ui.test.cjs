// Actual SDK page builders and callbacks, with product profiles and explicit resource/platform fixtures.
const assert=require('node:assert/strict'),fs=require('node:fs');
const h=require('./feature-regression.test.cjs'),{AppService:A}=h.load('service/AppService.ets'),{actorProfiles}=h.load('utils/Experience.ts'),{rankActors}=h.load('utils/Protocol.ts');
const {render,flat,button}=require('./brand-forms.test.cjs');
const textRows=new Map(JSON.parse(fs.readFileSync('entry/src/main/resources/base/element/string.json')).string.map(r=>[r.name,r.value]));
const strings={text:(key,...args)=>{let i=0;return(textRows.get(key)||key).replace(/%[ds]/g,()=>String(args[i++]))},errorText:e=>e.message};
const tests=[],test=(n,f)=>tests.push([n,f]);
function form(page='Index',extra={},scale=1){h.reset();h.activate();const person={Id:'person',Name:'Actor',Type:'Actor'},other={Id:'other',Name:'Other actor',Type:'Actor'};const works=[0,1,2,3].map(n=>({...h.film('work'+n,n<3?[person]:[person,other]),Name:'Title '+n,Genres:n<3?['Crime']:['Drama'],Overview:n<3?'A detective investigation.':'A quiet island.',UserData:{Played:n===0}}));A.snapshot=h.snapshot(works);A.snapshot.actors=rankActors(works);A.local.saveSnapshot(A.snapshot);A.experience.update(s=>{s.offline=true});const profiles=actorProfiles(works),profile=profiles.find(p=>p.person.Id==='person');return render(page,{appService:A,strings,ready:true,signedIn:true,locked:false,discoveryVisible:true,sessionClient:A.client,tab:3,profiles,profile,person,works:profile.works,...extra},scale)}
const action=(f,label)=>flat(f.roots).find(n=>n.type==='Button'&&n.attrs.accessibilityText?.[0]===label);
const dialog=f=>f.events.filter(e=>e[0]==='dialog').at(-1)?.[1].nativeOptions;
function open(f,label='犯罪题材'){const b=action(f,label);assert.ok(b,label);b.attrs.onClick[0]();const d=dialog(f);assert.ok(d);assert.equal(d.title,label);return d}
for(const page of ['Index','Actor'])test(page+' limits theme evidence to works with a standalone English keyword or a Chinese match',()=>{
 const person={Id:'person',Name:'Actor',Type:'Actor'};
 const works=['一名detective调查案件','（DETECTIVE）','inve\uFB06igation','侦探'].map((text,i)=>({
  ...h.film('work'+i,[person]),Name:'Title '+i,Genres:[],Overview:text+' 都市revenge世界'
 }));
 const profile=actorProfiles(works)[0],f=form(page,{works,profile,profiles:[profile]});
 A.snapshot=h.snapshot(works);
 assert.equal(action(f,'复仇主题'),undefined);
 const d=open(f,'犯罪调查主题');
 assert.match(d.message,/3\/4/);
 assert.ok(!d.message.includes('Title 0'));
 for(const title of ['Title 1','Title 2','Title 3'])assert.ok(d.message.includes(title));
 d.buttons[1].action();
 assert.equal(page==='Index'?f.view.actorTag:f.view.tag,'theme:investigation');
 if(page==='Actor')assert.deepEqual(Array.from(f.view.shown(),w=>w.Name),['Title 1','Title 2','Title 3']);
});
test('summary opens full genre provenance before any filtering and cancel preserves state',()=>{const f=form(),d=open(f);assert.equal(f.view.actorTag,'');assert.match(d.message,/类型信息/);assert.match(d.message,/3\/4/);for(const name of['Title 0','Title 1','Title 2'])assert.ok(d.message.includes(name));assert.ok(!d.message.includes('Title 3'));d.buttons[0].action();assert.equal(f.view.actorTag,'');assert.equal(f.view.profiles.length,2)});
test('summary positive button applies the real profile filter without changing preferences or media',()=>{const f=form(),before=JSON.stringify(A.experience.snapshot()),media=JSON.stringify(A.snapshot);open(f).buttons[1].action();assert.equal(f.view.actorTag,'genre:crime');assert.deepEqual(Array.from(f.view.profiles,p=>p.person.Id),['person']);assert.equal(JSON.stringify(A.experience.snapshot()),before);assert.equal(JSON.stringify(A.snapshot),media)});
test('detail shows overview provenance and full titles without immediately changing the tag',()=>{const f=form('Actor'),d=open(f,strings.text('theme_investigation'));assert.equal(f.view.tag,'');assert.match(d.message,/简介.*关键词/);assert.match(d.message,/3\/4/);assert.ok(d.message.includes('Title 2'));d.buttons[0].action();assert.equal(f.view.tag,'')});
test('detail combines confirmed tag filtering with the existing unwatched setting and explicit clear',()=>{const f=form('Actor',{unwatched:true});open(f).buttons[1].action();assert.equal(f.view.tag,'genre:crime');assert.deepEqual(Array.from(f.view.shown(),w=>w.Id),['work1','work2']);redraw(f);button(f,'all_tags').attrs.onClick[0]();assert.equal(f.view.tag,'');assert.equal(f.view.unwatched,true);assert.equal(f.view.shown().length,3)});
for(const page of['Index','Actor'])for(const reason of['hide-return','lock','account','reload','newer-dialog'])test(page+' rejects late positive action after '+reason,()=>{const f=form(page),first=open(f);if(reason==='hide-return'){f.view.onPageHide();if(page==='Index')f.view.discoveryVisible=true;else f.view.visible=true}if(reason==='lock')f.view.locked=true;if(reason==='account')h.activate('other');if(reason==='reload'){if(page==='Index')++f.view.generation;else ++f.view.revision}if(reason==='newer-dialog')open(f,strings.text('theme_investigation'));first.buttons[1].action();assert.equal(page==='Index'?f.view.actorTag:f.view.tag,'')});
for(const reason of['snapshot','items','profile-removed'])test('summary rejects evidence after '+reason+' replacement',()=>{const f=form(),d=open(f);if(reason==='snapshot')A.snapshot=h.snapshot([]);if(reason==='items')A.snapshot.items=[...A.snapshot.items];if(reason==='profile-removed')f.view.profiles=[];d.buttons[1].action();assert.equal(f.view.actorTag,'')});
for(const reason of['profile','works'])test('detail rejects evidence after '+reason+' replacement',()=>{const f=form('Actor'),d=open(f);if(reason==='profile')f.view.profile={...f.view.profile};else f.view.works=[...f.view.works];d.buttons[1].action();assert.equal(f.view.tag,'')});
test('a newer detail confirmation is the only one that can select its tag',()=>{const f=form('Actor'),first=open(f),last=open(f,strings.text('theme_investigation'));first.buttons[1].action();assert.equal(f.view.tag,'');last.buttons[1].action();assert.equal(f.view.tag,'theme:investigation')});
test('an old summary tag callback resolves currently displayed supporting data',()=>{const f=form(),b=action(f,'犯罪题材'),p=f.view.profiles.find(p=>p.person.Id==='person');f.view.profiles=[{...p,works:[...p.works,h.film('extra')]}];b.attrs.onClick[0]();assert.match(dialog(f).message,/3\/5/)});
for(const scale of[1,2])test('detail exposes all five tags and the current caption at scale'+scale,()=>{const f=form('Actor',{},scale);const tags=Array.from({length:5},(_,n)=>({key:'genre:tag'+n,title:'Tag '+n,theme:false,works:f.view.works.slice(0,3)}));const r=render('Actor',{appService:A,strings,person:f.view.person,profile:{...f.view.profile,tags},works:f.view.works},scale);for(const tag of tags){const b=action(r,tag.title);assert.ok(b);assert.ok(b.attrs.constraintSize[0].minHeight>=44)}assert.equal(button(r,'all_tags'),undefined);assert.ok(captions(r).includes('app.string.actor_tag_summary'))});
for (const scale of [1, 2]) {
  test('list clears only the tag from empty results with hidden tags at ' + scale, () => {
    const f = form('Index', {}, scale);
    assert.equal(button(f, 'actor_clear_filter'), undefined);
    open(f).buttons[1].action();
    A.experience.update(state => {
      state.follows = [{ id: 'other', acknowledged: ['work3'] }];
      state.actorOrder = 'name';
      state.followedOnly = true;
      state.showTags = false;
    });
    Object.assign(f.view, { actorQuery: ' Other ', actorOrder: 'name', followedOnly: true, showTags: false });
    f.view.refreshActors();
    redraw(f);
    assert.equal(f.view.profiles.length, 0);
    const reset = button(f, 'actor_clear_filter');
    assert.ok(reset, 'tag-only reset must remain available without matching rows');
    assert.ok(reset.attrs.constraintSize[0].minHeight >= 44);
    assert.ok(button(f, 'clear_filters'));
    const before = JSON.stringify(A.experience.snapshot()), media = JSON.stringify(A.snapshot);
    f.view.actorSettings = () => assert.fail('tag reset must not save preferences');
    reset.attrs.onClick[0]();
    assert.equal(f.view.actorTag, '');
    assert.equal(f.view.actorQuery, ' Other ');
    assert.equal(f.view.followedOnly, true);
    assert.equal(f.view.showTags, false);
    assert.equal(f.view.actorOrder, 'name');
    assert.deepEqual(Array.from(f.view.profiles, p => p.person.Id), ['other']);
    assert.equal(JSON.stringify(A.experience.snapshot()), before);
    assert.equal(JSON.stringify(A.snapshot), media);
    redraw(f);
    assert.equal(button(f, 'actor_clear_filter'), undefined);
    assert.ok(button(f, 'clear_filters'));
  });
}
test('tag-only list reset restores other actors and rejects a late evidence confirmation', () => {
  const f = form();
  open(f).buttons[1].action();
  redraw(f);
  assert.equal(button(f, 'clear_filters'), undefined);
  const late = open(f, '犯罪调查主题');
  button(f, 'actor_clear_filter').attrs.onClick[0]();
  late.buttons[1].action();
  assert.equal(f.view.actorTag, '');
  assert.equal(f.view.profiles.length, 2);
  redraw(f);
  assert.equal(button(f, 'actor_clear_filter'), undefined);
});
test('combined list reset still clears search, followed-only and tag together', () => {
  const f = form('Index', { actorQuery: 'Actor', followedOnly: true, actorTag: 'genre:missing' });
  button(f, 'clear_filters').attrs.onClick[0]();
  assert.deepEqual([f.view.actorQuery, f.view.followedOnly, f.view.actorTag], ['', false, '']);
  assert.equal(f.view.profiles.length, 2);
});
for (const reason of ['new tag', 'hide-return', 'lock', 'account', 'other tab']) {
  test('old list reset cannot clear a selection after ' + reason, () => {
    const f = form('Index', { actorTag: 'genre:crime' });
    const clear = button(f, 'actor_clear_filter').attrs.onClick[0];
    if (reason === 'new tag') open(f, '犯罪调查主题').buttons[1].action();
    if (reason === 'hide-return') { f.view.onPageHide(); f.view.discoveryVisible = true; }
    if (reason === 'lock') f.view.locked = true;
    if (reason === 'account') h.activate('new-user');
    if (reason === 'other tab') f.view.tab = 0;
    const key = f.view.actorTag;
    assert.ok(key);
    clear();
    assert.equal(f.view.actorTag, key);
  });
}
function redraw(f) {
  f.roots.length = 0;
  f.events.length = 0;
  f.view.initialRender();
}
function captions(f) {
  return flat(f.roots).filter(n => n.type === 'Text').map(n => n.args[0]);
}
for (const scale of [1, 2]) {
  test('only a confirmed selection shows reset and separates support from visible titles at ' + scale, () => {
    const f = form('Actor', { worksReady: true }, scale);
    assert.ok(captions(f).includes('app.string.actor_tag_summary'));
    assert.ok(!captions(f).includes('app.string.actor_insufficient'));
    assert.equal(button(f, 'all_tags'), undefined);
    open(f).buttons[0].action();
    redraw(f);
    assert.equal(button(f, 'all_tags'), undefined);
    open(f).buttons[1].action();
    redraw(f);
    assert.ok(captions(f).includes('共 3 部作品支持此标签，当前显示 3 部'));
    flat(f.roots).find(n => n.type === 'Checkbox').attrs.onChange[0](true);
    redraw(f);
    assert.ok(captions(f).includes('共 3 部作品支持此标签，当前显示 2 部'));
    assert.deepEqual(f.events.filter(e => e[0] === 'card').map(e => e[1]), ['work1', 'work2']);
    assert.match(open(f).message, /3\/4/);
    dialog(f).buttons[0].action();
    button(f, 'all_tags').attrs.onClick[0]();
    redraw(f);
    assert.equal(button(f, 'all_tags'), undefined);
    assert.ok(!captions(f).some(label => String(label).includes('部作品支持此标签')));
    assert.equal(f.view.unwatched, true);
    assert.deepEqual(f.events.filter(e => e[0] === 'card').map(e => e[1]), ['work1', 'work2', 'work3']);
  });
  test('a vanished tag remains clearable and cannot revive after explicit reset at ' + scale, () => {
    const f = form('Actor', { worksReady: true, unwatched: true }, scale);
    open(f).buttons[1].action();
    const original = f.view.works;
    f.view.works = original.slice(0, 2);
    f.view.profile = actorProfiles(f.view.works)[0];
    redraw(f);
    assert.ok(captions(f).includes('app.string.actor_insufficient'));
    assert.ok(!captions(f).includes('app.string.actor_tag_summary'));
    assert.equal(action(f, '犯罪题材'), undefined);
    assert.equal(f.view.tag, 'genre:crime');
    button(f, 'all_tags').attrs.onClick[0]();
    f.view.works = original;
    f.view.profile = actorProfiles(original)[0];
    redraw(f);
    assert.ok(captions(f).includes('app.string.actor_tag_summary'));
    assert.equal(f.view.tag, '');
    assert.equal(f.view.unwatched, true);
    assert.equal(button(f, 'all_tags'), undefined);
    assert.equal(f.view.shown().length, 3);
  });
}
function resourcePack(locale) {
  const values = new Map(JSON.parse(fs.readFileSync('entry/src/main/resources/' + locale + '/element/string.json'))
    .string.map(row => [row.name, row.value]));
  return { ...strings, text(key, ...args) {
    let index = 0;
    assert.ok(values.has(key), locale + '/' + key);
    return values.get(key).replace(/%[ds]/g, () => String(args[index++]));
  } };
}
for (const page of ['Index', 'Actor']) {
  test(page + ' uses the same ranked genre keys for visible buttons and filtering', () => {
    const person = { Id: 'person', Name: 'Actor', Type: 'Actor' };
    const works = [1, 2, 3].map(n => ({ ...h.film('work' + n, [person]),
      Genres: ['Äther', 'Zulu', 'Echo', 'Delta', 'Bravo', 'Atlas', 'aTlAs'] }));
    const profile = actorProfiles(works)[0];
    const f = form(page, { works, profile, profiles: [profile] });
    A.snapshot = h.snapshot(works);
    const labels = page === 'Index' ? ['aTlAs', 'Bravo', 'Delta'] : ['aTlAs', 'Bravo', 'Delta', 'Echo', 'Zulu'];
    assert.deepEqual(flat(f.roots).filter(n => n.type === 'Button').map(n => n.attrs.accessibilityText?.[0])
      .filter(label => works[0].Genres.includes(label)), labels);
    const d = open(f, labels.at(-1));
    assert.match(d.message, /3\/3/);
    d.buttons[1].action();
    if (page === 'Index') {
      assert.equal(f.view.actorTag, 'genre:delta');
      assert.equal(f.view.profiles.length, 1);
    } else {
      assert.equal(f.view.tag, 'genre:zulu');
      assert.equal(f.view.shown().length, 3);
    }
  });
  test(page + ' translates genre controls and dialog titles without translating the filter key', () => {
    const f = form(page, { strings: resourcePack('sv_SE') }, 2);
    const original = JSON.stringify(A.snapshot.items);
    assert.equal(action(f, 'Crime'), undefined);
    const d = open(f, 'Kriminalfilm');
    assert.ok(d.message.includes('Title 2'));
    d.buttons[1].action();
    redraw(f);
    if (page === 'Actor') {
      assert.equal(f.view.tag, 'genre:crime');
      assert.equal(f.view.currentTagLabel(), 'Kriminalfilm');
      assert.deepEqual(Array.from(f.view.shown(), w => w.Id), ['work1', 'work2', 'work0']);
      const en = render('Actor', { appService: A, strings: resourcePack('en_US'), person: f.view.person,
        profile: f.view.profile, tag: f.view.tag, works: f.view.works });
      assert.equal(en.view.currentTagLabel(), 'Crime');
      assert.deepEqual(Array.from(en.view.shown(), w => w.Id), ['work1', 'work2', 'work0']);
    } else {
      assert.equal(f.view.actorTag, 'genre:crime');
      assert.deepEqual(Array.from(f.view.profiles, p => p.person.Id), ['person']);
      assert.ok(action(f, 'Kriminalfilm'));
    }
    assert.equal(JSON.stringify(A.snapshot.items), original);
  });
  test(page + ' preserves a custom genre whose title matches a built-in caption', () => {
    const owner = { Id: 'person', Name: 'Actor', Type: 'Actor' };
    const works = [1, 2, 3].map(n => ({ ...h.film('work' + n, [owner]), Genres: ['犯罪题材'] }));
    const profile = actorProfiles(works)[0];
    const f = form(page, { works, profile, profiles: [profile], strings: resourcePack('en_US') });
    A.snapshot = h.snapshot(works);
    const d = open(f, '犯罪题材');
    d.buttons[1].action();
    assert.equal(page === 'Index' ? f.view.actorTag : f.view.tag, 'genre:犯罪题材');
    if (page === 'Index') assert.equal(f.view.profiles.length, 1);
    else assert.equal(f.view.shown().length, 3);
  });
}
(async()=>{for(const[n,f]of tests){await f();console.log('PASS '+n)}console.log(tests.length+' actor tag evidence UI cases passed. SDK trees do not prove native clipping or OS behavior.');})().catch(e=>{console.error(e);process.exitCode=1});
