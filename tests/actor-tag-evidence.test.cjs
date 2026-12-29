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
test('genre evidence uses support then unfiltered total and complete supporting titles',()=>{
 const p=profile(),tag=p.tags.find(t=>t.key==='genre:crime');calls.length=0;
 assert.equal(actorTagEvidence(p,tag),'actor_genre_evidence:3:4\n\nTitle 0\nTitle 1\nTitle 2');assert.deepEqual(calls,[['actor_genre_evidence',3,4]]);
 assert.equal(actorTagTitle(tag),'Crime');assert.equal(p.works.length,4);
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
test('all 26 packs have 693 unique keys, tag guidance and ordered evidence counts',()=>{
 const root=path.resolve('entry/src/main/resources'),packs=fs.readdirSync(root).filter(n=>fs.existsSync(path.join(root,n,'element/string.json')));assert.equal(packs.length,26);
 for(const pack of packs){const rows=JSON.parse(fs.readFileSync(path.join(root,pack,'element/string.json'))).string;assert.equal(rows.length,693);assert.equal(new Set(rows.map(r=>r.name)).size,693);const m=new Map(rows.map(r=>[r.name,r.value]));
  for(const key of['actor_genre_evidence','actor_theme_evidence','tag_evidence']){const value=m.get(key);assert.ok(value?.trim());assert.deepEqual(value.match(/%[dsf]/g),['%d','%d'],pack+'/'+key)}
  for (const key of ['actor_filter_tag', 'actor_tag_summary', 'actor_insufficient']) {
    assert.ok(m.get(key)?.trim(), pack + '/' + key);
    assert.doesNotMatch(m.get(key), /%[dsf]/);
  }
  assert.notEqual(m.get('actor_tag_summary'), m.get('actor_insufficient'), pack);
 }
});
(async()=>{for(const[n,f]of tests){await f();console.log('PASS '+n)}console.log(tests.length+' actor tag evidence cases passed. SDK fixtures do not prove native dialogs or translation quality.');})().catch(e=>{console.error(e);process.exitCode=1});
