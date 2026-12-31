// Uses real SDK-compiled Player/PlayerChoice builders; native wrapping/menus are separate.
const assert=require('node:assert/strict');
const {render,flat}=require('./brand-forms.test.cjs');
const audio=[{key:'native:5',label:'Audio track 6 · Main program · English · audio/mp4a-latm'},
  {key:'native:7',label:'Audio track 8 · Director commentary · English · audio/mp4a-latm'}];
const subtitles=[{key:'native:12',label:'Subtitle track 13 · Full captions · English · application/x-subrip'}];
function page(extra={},scale=1){
  const calls=[],f=render('Player',{options:true,audio,subtitles,audioKey:'native:5',subtitleKey:'native:12',
    state:'paused',route:{offline:true,sources:[],item:{Id:'movie',Type:'Movie'}},track:(key,isAudio)=>calls.push([key,isAudio]),...extra},scale);
  return {...f,calls,nodes:flat(f.roots)};
}
const texts=f=>f.nodes.filter(n=>n.type==='Text');
const detail=(f,label)=>texts(f).find(n=>n.args[0]===label);
const tests=[],test=(name,fn)=>tests.push([name,fn]);
for(const scale of [1,2])test('full selected metadata wraps without a line or ellipsis cap at font '+scale,()=>{
  const f=page({},scale);
  for(const label of [audio[0].label,subtitles[0].label]){
    const n=detail(f,label);assert.ok(n,label);assert.equal(n.attrs.width[0],'100%');assert.equal(n.attrs.wordBreak[0],1);
    assert.equal(n.attrs.maxLines,undefined);assert.equal(n.attrs.textOverflow,undefined);
  }
});
test('the selected real key determines the detail instead of the first language match',()=>{
  const f=page({audioKey:'native:7'});assert.ok(detail(f,audio[1].label));assert.equal(detail(f,audio[0].label),undefined);
});
test('audio off clears stale audio details and keeps subtitle details',()=>{
  const f=page({audioKey:''});assert.equal(detail(f,audio[0].label),undefined);assert.equal(detail(f,audio[1].label),undefined);assert.ok(detail(f,subtitles[0].label));
});
test('subtitle off clears stale subtitle details and keeps audio details',()=>{
  const f=page({subtitleKey:''});assert.equal(detail(f,subtitles[0].label),undefined);assert.ok(detail(f,audio[0].label));
});
test('both off and unknown keys do not invent a selected track description',()=>{
  for(const values of [{audioKey:'',subtitleKey:''},{audioKey:'native:99',subtitleKey:'native:99'}]){
    const f=page(values);for(const t of [...audio,...subtitles])assert.equal(detail(f,t.label),undefined);
  }
});
test('busy selection preserves readable details and cannot dispatch a different real track',()=>{
  const f=page({busy:true});assert.ok(detail(f,audio[0].label));
  const select=f.nodes.find(n=>n.type==='Select'&&n.attrs.accessibilityText?.[0]==='app.string.audio_track');
  assert.equal(select.attrs.enabled[0],false);select.attrs.onSelect[0](2);assert.deepEqual(f.calls,[]);
});
test('details preserve existing off-offset and real-key callbacks',()=>{
  const f=page(),s=f.nodes.find(n=>n.type==='Select'&&n.attrs.accessibilityText?.[0]==='app.string.audio_track');
  s.attrs.onSelect[0](2);s.attrs.onSelect[0](0);assert.deepEqual(f.calls,[['native:7',true],['',true]]);
});
test('metadata remains plain text even when its title contains markup-like text',()=>{
  const label='Audio track 6 · <b>Commentary</b> · English · AAC';const f=page({audio:[{key:'native:5',label}]});assert.ok(detail(f,label));
  assert.equal(f.nodes.some(n=>n.type==='Span'&&n.args[0]==='Commentary'),false);
});
for(const prefix of ['server','local'])test(prefix+' subtitle details and settings selection use the complete track labels',()=>{
  const choices=[{key:prefix+':9',label:'Twin · Swedish · vtt'},{key:prefix+':11',label:'Twin · English · vtt'}];
  const f=page({subtitles:choices,subtitleKey:prefix+':11'},2);
  assert.ok(detail(f,choices[1].label));assert.equal(detail(f,choices[0].label),undefined);
  const select=f.nodes.find(n=>n.type==='Select'&&n.attrs.accessibilityText?.[0]==='app.string.subtitle_track');
  assert.deepEqual(Array.from(select.args[0].slice(1),v=>v.value),choices.map(t=>t.label));
  select.attrs.onSelect[0](1);
  assert.deepEqual(f.calls,[[prefix+':9',false]]);
});
(async()=>{for(const[name,fn]of tests){try{await fn();}catch(e){e.message=name+': '+e.message;throw e;}}console.log(tests.length+' media track label UI regressions passed. Real SDK builders;native glyphs and geometry separate.');})().catch(e=>{console.error(e);process.exitCode=1;});
