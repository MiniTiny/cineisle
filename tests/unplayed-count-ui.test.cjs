// Actual SDK-compiled builders;native geometry and glyphs are checked separately.
const assert=require('node:assert/strict'),{render,flat}=require('./brand-forms.test.cjs');
const series={Id:'series',Name:'Fixture series',Type:'Series',UserData:{UnplayedItemCount:12}};
const tests=[],test=(name,fn)=>tests.push([name,fn]);
const badge=f=>flat(f.roots).filter(n=>n.type==='Text'&&n.attrs.accessibilityText?.[0]==='app.string.unplayed_episode_count');
for(const scale of[1,2])for(const Type of['Series','Season'])test(Type+' shows count and accessibility at font'+scale,()=>{
 const f=render('MediaCard',{item:{...series,Type},realMediaCard:true},scale),nodes=badge(f);assert.equal(nodes.length,1);assert.equal(nodes[0].args[0],'12');assert.equal(nodes[0].attrs.maxLines[0],1);
});
for(const count of[0,null,undefined])test('unknown or zero hides badge: '+count,()=>{assert.equal(badge(render('MediaCard',{item:{...series,UserData:{UnplayedItemCount:count}},realMediaCard:true})).length,0);});
for(const Type of['Movie','Episode','BoxSet'])test(Type+' does not show aggregate',()=>{assert.equal(badge(render('MediaCard',{item:{...series,Type},realMediaCard:true})).length,0);});
test('played icon remains independent of a positive server count',()=>{
 const f=render('MediaCard',{item:{...series,UserData:{UnplayedItemCount:12,Played:true}},realMediaCard:true});assert.equal(badge(f).length,1);assert.equal(flat(f.roots).filter(n=>n.type==='Image'&&n.attrs.accessibilityText?.[0]==='app.string.watched_indicator').length,1);
});
test('badge overlay allows actual card click to retain identity',()=>{
 const selected=[],f=render('MediaCard',{item:series,realMediaCard:true,onSelect:item=>selected.push(item)});const nodes=flat(f.roots);nodes.find(n=>n.type==='Column'&&n.attrs.onClick).attrs.onClick[0]();assert.equal(selected[0].Id,'series');assert.ok(nodes.some(n=>n.type==='Row'&&n.attrs.hitTestBehavior?.[0]===1));
});
test('count-only update changes actual season-card key and displayed count',()=>{
 const page=count=>render('Detail',{item:series,children:[{...series,Id:'season',Type:'Season',UserData:{UnplayedItemCount:count}}],loaded:true,busy:false,realMediaCard:true});const a=page(12),b=page(3);assert.notDeepEqual(a.forEachKeys,b.forEachKeys);assert.equal(badge(b)[0].args[0],'3');
});
(async()=>{for(const[name,fn]of tests){try{await fn();}catch(e){e.message=name+': '+e.message;throw e;}}console.log(tests.length+' unplayed count UI regressions passed. SDK builders;native acceptance separate.');})().catch(e=>{console.error(e);process.exitCode=1;});
