// Actual SDK-compiled shared card builders; OS state propagation is checked natively.
const assert=require('node:assert/strict'),{render,flat}=require('./brand-forms.test.cjs');
const tests=[],test=(name,fn)=>tests.push([name,fn]);
const film={Id:'movie',Name:'Movie',Type:'Movie'},episode={Id:'episode',Name:'Episode',Type:'Episode',SeriesName:'Series',ParentIndexNumber:1,IndexNumber:2};
const badges=f=>flat(f.roots).filter(n=>n.type==='Image'&&n.attrs.accessibilityText?.[0]==='app.string.download_complete');
for(const scale of [1,2])for(const item of [film,episode])for(const wide of [true,false])test(item.Type+' '+(wide?'wide':'poster')+' badge at font'+scale,()=>{
 const f=render('MediaCard',{item,wide,downloadedIds:[item.Id],realMediaCard:true},scale),b=badges(f);assert.equal(b.length,1);assert.equal(b[0].args[0],'app.media.detail_download');assert.equal(b[0].attrs.width[0],22);assert.ok(flat(f.roots).some(n=>n.type==='Row'&&n.attrs.hitTestBehavior?.[0]===1));
});
for(const Type of ['Series','Season','BoxSet','Person'])test(Type+' never inherits file availability from another media kind',()=>assert.equal(badges(render('MediaCard',{item:{...film,Type},downloadedIds:['movie'],realMediaCard:true})).length,0));
const dashed='aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa';
for(const base of [film,episode])for(const Id of ['a'.repeat(32),'A'.repeat(32),dashed.toUpperCase()]){
 test(base.Type+' matches a canonical downloaded UUID from '+Id,()=>{
  const item={...base,Id}, selected=[];
  const f=render('MediaCard',{item,wide:base===episode,seasonEpisode:base===episode,downloadedIds:[dashed],
    realMediaCard:true,onSelect:value=>selected.push(value.Id)});
  assert.equal(badges(f).length,1);
  flat(f.roots).find(n=>n.type==='Column'&&n.attrs.onClick).attrs.onClick[0]();
  assert.deepEqual(selected,[Id]);
  f.view.downloadedIds=[];f.roots.length=0;f.view.initialRender();assert.equal(badges(f).length,0);
 });
}
test('opaque card IDs and series parents do not match a different downloaded item',()=>{
 const item={...episode,Id:'Clip',SeriesId:dashed};
 assert.equal(badges(render('MediaCard',{item,wide:true,downloadedIds:['clip',dashed],realMediaCard:true})).length,0);
});
test('no matching current-owner ID hides badge',()=>{assert.equal(badges(render('MediaCard',{item:film,downloadedIds:['other'],realMediaCard:true})).length,0);});
test('download state updates independently from unchanged metadata and card keys',()=>{
 const props={item:film,realMediaCard:true};const f=render('MediaCard',props);assert.equal(badges(f).length,0);f.view.downloadedIds=['movie'];f.roots.length=0;f.view.initialRender();assert.equal(badges(f).length,1);f.view.downloadedIds=[];f.roots.length=0;f.view.initialRender();assert.equal(badges(f).length,0);
});
test('played icon,progress,card click and quick play retain their actual callbacks',()=>{
 const selected=[],played=[],item={...episode,UserData:{Played:true,PlaybackPositionTicks:50},RunTimeTicks:100};const f=render('MediaCard',{item,wide:true,downloadedIds:['episode'],realMediaCard:true,onSelect:i=>selected.push(i),onPlay:i=>played.push(i)});const nodes=flat(f.roots);
 assert.equal(badges(f).length,1);assert.equal(nodes.filter(n=>n.type==='Image'&&n.attrs.accessibilityText?.[0]==='app.string.watched_indicator').length,1);assert.equal(nodes.find(n=>n.type==='Progress').args[0].value,50);
 nodes.find(n=>n.type==='Column'&&n.attrs.onClick).attrs.onClick[0]();nodes.find(n=>n.type==='Button'&&n.attrs.accessibilityText?.[0]==='app.string.play').attrs.onClick[0]();assert.equal(selected[0].Id,'episode');assert.equal(played[0].Id,'episode');
});
(async()=>{for(const[name,fn]of tests){try{await fn();}catch(e){e.message=name+': '+e.message;throw e;}}console.log(tests.length+' downloaded media UI regressions passed. SDK builders;native acceptance separate.');})().catch(e=>{console.error(e);process.exitCode=1;});
