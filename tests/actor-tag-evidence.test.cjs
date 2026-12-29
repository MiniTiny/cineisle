// Actual presentation and policy modules. No native dialog or linguistic-review claim.
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const h=require('./feature-regression.test.cjs');
const {initializeStrings}=h.load('utils/Strings.ets');
const {actorTagTitle,actorTagEvidence}=h.load('utils/ActorTagEvidence.ets');
const {actorProfiles}=h.load('utils/Experience.ts');
const tests=[],test=(n,f)=>tests.push([n,f]),calls=[];
initializeStrings({getStringByNameSync(key,...args){calls.push([key,...args]);return [key,...args].join(':')}});
const actor={Id:'person',Name:'Actor',Type:'Actor'};
function profile(){return actorProfiles([0,1,2,3].map(n=>({...h.film('work'+n,[actor]),Name:'Title '+n,Genres:n<3?['Crime']:['Drama'],Overview:n<3?'A detective investigation.':'A quiet island.'})))[0]}
test('Android overview boundaries, case folding and single code point wildcards agree in list and detail',()=>{
 const {actorDetailProfile}=h.load('utils/Experience.ts');
 const cases=[
  ['一名detective调查案件'], ['éinvestigation'], ['revenge𠮷'], ['time travel_'], ['revenge२'],
  ['（DETECTIVE）','investigation'], ['一名detective，另一位 detective','investigation'],
  ['inveſtigation','investigation'], ['inve\uFB05igation','investigation'], ['inve\uFB06igation','investigation'],
  ['İnvestigation'], ['ınvestigation'], ['revenge\u0301'], ['A\u0301revenge'], ['A\u200Drevenge'],
  ['.\u0301revenge','revenge'], ['\u200Drevenge','revenge'], ['revenge\u200D'],
  ['侦探detective','investigation'], ['a报仇b','revenge'], ['x时间旅行x','time_travel'], ['x成长x','growth'],
  ['TIME TRAVEL','time_travel'], ['time-travel'], ['coming  of age'], ['COMING🌙OF🌙AGE','growth'],
  ['coming-of-age','growth'], ['coming\tof age','growth'], ['coming\u0085of age'], ['coming\vof age'],
  ['coming\fof age'], ['coming of\nage'], ['coming\u2028of age'], ['coming of\u2029age']
 ];
 for(const [Overview,key] of cases){
  const works=[1,2,3].map(n=>({...h.film('case'+n,[actor]),Genres:[],Overview}));
  for(const p of [actorProfiles(works)[0],actorDetailProfile(actor.Id,works,[])]){
   assert.deepEqual(Array.from(p.tags,t=>[t.key,t.works.length]),key?[[`theme:${key}`,3]]:[],JSON.stringify(Overview));
  }
 }
});
test('genre evidence uses support then unfiltered total and complete supporting titles',()=>{
 const p=profile(),tag=p.tags.find(t=>t.key==='genre:crime');calls.length=0;
 assert.equal(actorTagEvidence(p,tag),'actor_genre_evidence:3:4\n\nTitle 0\nTitle 1\nTitle 2');assert.deepEqual(calls,[['actor_genre_evidence',3,4]]);
 assert.equal(actorTagTitle(tag),'actor_tag_crime');assert.equal(tag.title,'Crime');assert.equal(p.works.length,4);
});
test('overview evidence identifies keyword provenance and localized theme title',()=>{
 const p=profile(),tag=p.tags.find(t=>t.key==='theme:investigation');calls.length=0;
 assert.equal(actorTagEvidence(p,tag),'actor_theme_evidence:3:4\n\nTitle 0\nTitle 1\nTitle 2');assert.equal(actorTagTitle(tag),'theme_investigation');
 assert.deepEqual(calls,[['actor_theme_evidence',3,4],['theme_investigation']]);
});
test('complete evidence is not truncated and distinct works with identical titles remain distinct',()=>{
 const works=Array.from({length:1200},(_,n)=>h.film(String(n)));works[0].Name=works[1].Name='Same title';
 const p={works:[...works,h.film('unsupported')]},tag={title:'Genre',theme:false,works};
 const before=JSON.stringify([p,tag]),value=actorTagEvidence(p,tag);
 assert.equal(value,'actor_genre_evidence:1200:1201\n\n'+works.map(w=>w.Name).join('\n'));assert.equal(JSON.stringify([p,tag]),before);
});
test('evidence presentation preserves existing support thresholds, series deduplication and tag limits',()=>{
 const one=h.film('one',[actor,actor]),two={...h.film('two',[actor]),Type:'Series'},three=h.film('three',[actor]);for(const w of[one,two,three])w.Genres=['a','b','c','d','e','f'];
 const p=actorProfiles([one,one,two,three,{...h.film('episode',[actor]),Type:'Episode'}])[0];assert.equal(p.works.length,3);assert.equal(p.tags.length,5);
 for(const t of p.tags)assert.equal(t.works.length,3);assert.equal(actorProfiles([one,two])[0].tags.length,0);
});
test('equal support uses the Android key order at the five-tag cutoff, independent of input order', () => {
  const genres = ['Äther', 'Zulu', 'Echo', 'Delta', 'Bravo', 'Atlas'];
  const works = [0, 1, 2].map(i => ({ ...h.film('rank' + i, [actor]), Genres: genres }));
  works.push({ ...h.film('more', [actor]), Genres: ['Zulu'] });
  for (const items of [works, works.slice().reverse()]) {
    const p = actorProfiles(items)[0];
    assert.deepEqual(Array.from(p.tags, t => t.key), ['genre:zulu', 'genre:atlas', 'genre:bravo', 'genre:delta', 'genre:echo']);
    assert.deepEqual(Array.from(p.tags, t => t.works.length), [4, 3, 3, 3, 3]);
  }
});
test('aliases count one work and the last spelling wins without changing follow or play statistics', () => {
  const { actorDetailProfile } = h.load('utils/Experience.ts');
  const { CatalogPeople } = h.load('utils/CatalogPeople.ts');
  const { CatalogPersonState } = h.load('model/Models.ts');
  const first = '123456781234123412341234567890ab', dashed = '12345678-1234-1234-1234-1234567890AB';
  const follows = [{ id: actor.Id, acknowledged: [dashed, 'second'] }];
  const works = [first, 'second', 'third'].map((id, i) => ({
    ...h.film(id, [actor, { ...actor, Role: 'Second credit' }]), Type: i === 1 ? 'Series' : 'Movie',
    Genres: ['Science Fiction', '科幻', 'Sci-Fi', 'Atlas', i === 2 ? ' aTlAs ' : 'ATLAS'],
    UserData: { Played: i === 0, IsFavorite: i === 1, PlayCount: 2 * i }
  }));
  const items = [...works, { ...works[0], Id: dashed, Genres: ['ATLAS'] }, { ...works[1], Id: 'episode', Type: 'Episode' }];
  const state = new CatalogPersonState();
  state.people = [actor];
  state.credits = works.map(w => ({ itemId: w.Id, itemType: w.Type, personId: actor.Id }));
  const before = JSON.stringify([items, follows, state]);
  for (const p of [actorProfiles(items, follows)[0], actorDetailProfile(actor.Id, items, follows),
    actorProfiles(items, follows, state)[0], actorDetailProfile(actor.Id, items, follows, new CatalogPeople(state))]) {
    assert.deepEqual([p.works.length, p.watched, p.unplayed, p.favorite, p.playCount, p.followed, p.newCount], [3, 1, 2, 1, 6, true, 1]);
    assert.deepEqual(Array.from(p.tags, t => [t.key, t.title, actorTagTitle(t)]),
      [['genre:atlas', 'aTlAs', 'aTlAs'], ['genre:scifi', 'Sci-Fi', 'actor_tag_scifi']]);
    for (const tag of p.tags) assert.deepEqual(Array.from(tag.works, w => w.Id), [first, 'second', 'third']);
  }
  assert.equal(JSON.stringify([items, follows, state]), before);
  assert.equal(actorProfiles(works.slice().reverse())[0].tags[0].title, 'ATLAS');
});
test('actor tags use Kotlin trim and case rules while discovery keeps its own normalization', () => {
  const { genreKey } = h.load('utils/Experience.ts');
  const works = [0, 1, 2].map(i => ({ ...h.film('unicode' + i, [actor]),
    Genres: ['\u001cCrime\u001f', '\u001d剧情', 'A\u0301Σ', '\ufeffAtlas', '\u001e'] }));
  assert.deepEqual(Array.from(actorProfiles(works)[0].tags, t => t.key),
    ['genre:a\u0301σ', 'genre:crime', 'genre:\ufeffatlas']);
  assert.equal(genreKey('\ufeffAtlas'), 'atlas');
  assert.equal(genreKey('\u001cCrime'), '\u001ccrime');
});
// Independent label and key pairs from the fixed Android ActorTagUi and core resources.
const androidTitles = [
  ['crime', '犯罪题材', 'Crime'], ['mystery', '悬疑风格', 'Mystery'], ['thriller', '惊悚风格', 'Thriller'],
  ['comedy', '喜剧风格', 'Comedy'], ['action', '动作题材', 'Action'], ['romance', '爱情题材', 'Romance'],
  ['scifi', '科幻题材', 'Science fiction'], ['fantasy', '奇幻题材', 'Fantasy'],
  ['family', '家庭题材', 'Family'], ['horror', '恐怖题材', 'Horror']
];
const androidThemes = [
  ['investigation', '犯罪调查主题', 'Investigation stories'], ['revenge', '复仇主题', 'Revenge stories'],
  ['time_travel', '时间旅行主题', 'Time travel stories'], ['growth', '青春成长主题', 'Coming-of-age stories']
];
for (const [name] of androidTitles) {
  test('genre caption follows the canonical key for ' + name, () => {
    const tag = Object.freeze({ key: 'genre:' + name, theme: false, title: 'Server title', works: [] });
    assert.equal(actorTagTitle(tag), 'actor_tag_' + name);
  });
}
for (const [name] of androidThemes) {
  test('theme caption follows the canonical key for ' + name, () => {
    assert.equal(actorTagTitle({ key: 'theme:' + name, title: 'external', theme: true, works: [] }), 'theme_' + name);
  });
}
test('real sci-fi aliases share one localized tag without changing the metadata', () => {
  const works = [' 科幻 ', 'Science Fiction', 'SCI-FI'].map((genre, i) =>
    ({ ...h.film('alias' + i, [actor]), Genres: [genre, 'sci-fi'] }));
  const before = JSON.stringify(works), tags = actorProfiles(works)[0].tags;
  assert.equal(tags.length, 1);
  assert.equal(tags[0].key, 'genre:scifi');
  assert.equal(tags[0].works.length, 3);
  assert.equal(actorTagTitle(tags[0]), 'actor_tag_scifi');
  assert.equal(JSON.stringify(works), before);
});
test('custom genres and unknown keys never use external text as a resource name', () => {
  calls.length = 0;
  for (const key of ['genre:crime drama', 'genre:actor_tag_crime', 'genre:__proto__', 'genre:investigation', 'theme:other', 'other:crime']) {
    const tag = { key, title: 'Custom · 犯罪 100%', theme: key.startsWith('theme:'), works: [] };
    assert.equal(actorTagTitle(tag), 'Custom · 犯罪 100%');
  }
  assert.deepEqual(calls, []);
});
// These established film genre names have the same spelling as the English label.
const sharedGenreNames = {
  cs_CZ: ['thriller', 'fantasy'], de_DE: ['mystery', 'thriller', 'action', 'fantasy', 'horror'],
  es_ES: ['romance'], es_MX: ['romance'], es_419: ['romance'], fr_FR: ['thriller', 'action', 'romance'],
  hu_HU: ['thriller', 'fantasy', 'horror'], it_IT: ['thriller', 'fantasy', 'horror'],
  nl_NL: ['thriller', 'fantasy', 'horror'], pl_PL: ['thriller', 'fantasy', 'horror'],
  pt_BR: ['crime', 'romance'], pt_PT: ['crime', 'romance'], ro_RO: ['thriller'],
  sk_SK: ['fantasy'], sv_SE: ['thriller', 'action', 'scifi', 'fantasy']
};
test('all 26 packs have 707 unique keys, tag guidance and ordered evidence counts',()=>{
 const root=path.resolve('entry/src/main/resources'),packs=fs.readdirSync(root).filter(n=>fs.existsSync(path.join(root,n,'element/string.json')));assert.equal(packs.length,26);
 for(const pack of packs){const rows=JSON.parse(fs.readFileSync(path.join(root,pack,'element/string.json'))).string;assert.equal(rows.length,707);assert.equal(new Set(rows.map(r=>r.name)).size,707);const m=new Map(rows.map(r=>[r.name,r.value]));
  for(const key of['actor_genre_evidence','actor_theme_evidence','tag_evidence']){const value=m.get(key);assert.ok(value?.trim());assert.deepEqual(value.match(/%[dsf]/g),['%d','%d'],pack+'/'+key)}
  for (const key of ['actor_filter_tag', 'actor_clear_filter', 'actor_tag_summary', 'actor_insufficient']) {
    assert.ok(m.get(key)?.trim(), pack + '/' + key);
    assert.doesNotMatch(m.get(key), /%[dsf]/);
  }
  for (const [group, entries] of [['actor_tag_', androidTitles], ['theme_', androidThemes]]) {
    for (const [suffix, zh, en] of entries) {
      const key = group + suffix, title = m.get(key);
      assert.ok(title?.trim(), pack + '/' + key);
      assert.doesNotMatch(title, /[%\\\n]/);
      if (pack === 'base') assert.equal(title, zh);
      if (pack === 'en_US') assert.equal(title, en);
    }
  }
  if (pack !== 'en_US') {
    const shared = androidTitles.filter(([key, , en]) => m.get('actor_tag_' + key) === en);
    assert.deepEqual(shared.map(([key]) => key), sharedGenreNames[pack] ?? [], pack);
  }
  assert.notEqual(m.get('actor_clear_filter'), m.get('clear_filters'), pack);
  if (pack === 'base') assert.equal(m.get('actor_clear_filter'), '清除标签筛选');
  if (pack === 'en_US') assert.equal(m.get('actor_clear_filter'), 'Clear tag filter');
  assert.notEqual(m.get('actor_tag_summary'), m.get('actor_insufficient'), pack);
 }
});
(async()=>{for(const[n,f]of tests){await f();console.log('PASS '+n)}console.log(tests.length+' actor tag evidence cases passed. SDK fixtures do not prove native dialogs or translation quality.');})().catch(e=>{console.error(e);process.exitCode=1});
