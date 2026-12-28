// Uses SDK-compiled real builders;native glyphs and large-font geometry remain separate.
const assert=require('node:assert/strict');const {render,flat}=require('./brand-forms.test.cjs');
const range={Id:'combined-episode',Name:'Combined episode',Type:'Episode',SeriesId:'series',SeriesName:'Fixture series',SeasonId:'season',ParentIndexNumber:1,IndexNumber:1,IndexNumberEnd:2};
const strings={text:(key,...args)=>{const values={episode_label:'Season %d · Episode %d · %s',episode_range_label:'Season %d · Episode %d-%d · %s'};let i=0;return values[key]?values[key].replace(/%[ds]/g,()=>String(args[i++])):key;}};
const title='Season 1 · Episode 1-2 · Combined episode';const tests=[],test=(name,fn)=>tests.push([name,fn]);
const find=(f,value)=>flat(f.roots).filter(n=>n.type==='Text'&&n.args[0]===value);
for(const scale of[1,2]){
 test('home wide episode card renders the complete range at font'+scale,()=>{const f=render('MediaCard',{item:range,wide:true,realMediaCard:true,strings},scale);assert.equal(find(f,title).length,1);});
 test('actual detail title and Next Up card both retain range at font'+scale,()=>{const f=render('Detail',{item:range,loaded:true,busy:false,nextUp:range,realMediaCard:true,strings},scale);assert.equal(find(f,title).length,2);});
 test('actual Player header renders range with2-line allowance at font'+scale,()=>{const f=render('Player',{route:{item:range,sources:[],offline:true},strings},scale);const n=find(f,title);assert.equal(n.length,1);assert.equal(n[0].attrs.maxLines[0],2);});
}
for (const scale of [1, 2]) test('poster episode shows series and episode without rebinding the card at ' + scale, () => {
  const selected = [], held = [], item = { ...range, ProductionYear: 2026, CommunityRating: 8.4, ImageTags: { Primary: 'still' } };
  const f = render('MediaCard', { item, realMediaCard: true, strings,
    onSelect: x => selected.push(x.Id), onLongPress: x => held.push(x.Id) }, scale);
  const nodes = flat(f.roots), labels = nodes.filter(n => n.type === 'Text');
  assert.deepEqual(labels.map(n => n.args[0]), [range.SeriesName, title, '2026', '8.4']);
  assert.ok(labels.slice(0, 2).every(n => n.attrs.maxLines[0] === 1));
  assert.deepEqual(f.childViews.filter(v => typeof v.visibleArea === 'function').map(v => [v.imageId, v.tag, v.label]),
    [['series', '', range.Name]]);
  nodes.find(n => n.type === 'Column' && n.attrs.onClick).attrs.onClick[0]();
  f.gestures.find(g => g.type === 'LongPressGesture').callbacks.onAction();
  assert.deepEqual(selected, [range.Id]); assert.deepEqual(held, [range.Id]);
});
for (const wide of [false, true]) test('unnamed series, missing numbers and stray movie series titles, wide=' + wide, () => {
  for (const extra of [{ SeriesName: '   ', IndexNumber: undefined }, { SeriesName: undefined, IndexNumber: undefined },
    { Type: 'Movie', SeriesName: 'Not a series' }]) {
    const f = render('MediaCard', { item: { ...range, ...extra }, wide, realMediaCard: true, strings });
    assert.equal(find(f, range.Name).length, 1);
    assert.equal(find(f, '   ').length, 0); assert.equal(find(f, 'Not a series').length, 0);
  }
});
test('real card click still passes the original item identity',()=>{const selected=[];const f=render('MediaCard',{item:range,wide:true,realMediaCard:true,strings,onSelect:i=>selected.push(i)});const n=flat(f.roots).find(n=>n.type==='Column'&&n.attrs.onClick);assert.ok(n);n.attrs.onClick[0]();assert.equal(selected[0].Id,range.Id);assert.equal(selected[0].IndexNumberEnd,2);});
test('detail list key changes when only end metadata changes',()=>{const page=end=>render('Detail',{item:{Id:'season',Name:'Season',Type:'Season'},children:[{...range,IndexNumberEnd:end}],loaded:true,busy:false,realMediaCard:true,strings});const a=page(2),b=page(4);assert.notDeepEqual(a.forEachKeys,b.forEachKeys);assert.equal(find(b,'Season 1 · Episode 1-4 · Combined episode').length,1);});
test('movie and missing-number player headers retain their original names',()=>{for(const[item,lines]of[[{...range,Type:'Movie'},1],[{...range,IndexNumber:undefined},2]]){const f=render('Player',{route:{item,sources:[],offline:true},strings});const n=find(f,range.Name);assert.equal(n.length,1);assert.equal(n[0].attrs.maxLines[0],lines);}});
(async()=>{for(const[name,fn]of tests){try{await fn();}catch(e){e.message=name+': '+e.message;throw e;}}console.log(tests.length+' episode range UI regressions passed. SDK builders;native acceptance separate.');})().catch(e=>{console.error(e);process.exitCode=1;});
