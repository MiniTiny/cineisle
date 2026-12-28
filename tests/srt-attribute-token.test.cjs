// Attribute goldens come from the fixed Android parser/painter, independently of this implementation.
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const p=require('./player-regression.test.cjs'),h=require('./feature-regression.test.cjs');
const reference=require('./fixtures/srt-attribute-token-android.json');
const {parseSubtitles,subtitleContentAt}=p.load('utils/Playback.ts');
const tests=[],test=(name,fn)=>tests.push([name,fn]);
const doc=(body,start='00:00',end='00:10')=>`1\n${start} --> ${end}\n${body}\n\n`;
function units(c){return(c.runs?.length?c.runs:[{text:c.text}]).flatMap(r=>Array.from({length:r.text.length},(_,i)=>({codeUnit:r.text.charCodeAt(i),color:parseInt((r.color||'#FFFFFFFF').slice(1),16)>>>0,background:parseInt((r.background||'#00000000').slice(1),16)>>>0,underline:!!r.underline,bold:!!r.bold,italic:!!r.italic,strike:!!r.strike,family:r.family||'',sizeScale:Math.round((r.sizeScale??1)*10000)/10000,baselines:Array.from(r.baselines||[],b=>({direction:b.direction,sizeScale:b.sizeScale,family:b.family,bold:b.bold,italic:b.italic}))})));}
for(const f of reference.cases)test('Android attribute tokens '+f.id,()=>{
 const c=parseSubtitles(doc(f.source))[0];assert.equal(c.text,f.text);
 const expected=f.units.map(u=>({...u}));if(Object.hasOwn(reference.harmonyFamilyOverrides,f.id))expected[0].family=reference.harmonyFamilyOverrides[f.id];
 assert.deepEqual(units(c),expected);
});
// Android API 34, fixed Media3 1.2.1 SubripParser. Offsets are UTF-16 [start, end).
for (const [body, text, end] of [
  ['A<b a=x=">X</b>Z', 'AXZ', 2], ['A<b a==">>X</b>Z', 'A>XZ', 3],
  ['A<b a= "x>y">X</b>Z', 'AXZ', 2], ['A<b x=ok?click=">>X</b>Z', 'A>XZ', 3],
  ['A<b =">X</b>Z', 'AXZ', 2], ['A<b ==">X</b>Z', 'A', 0],
  ['A<b a/=">X</b>Z', 'AXZ', 2], ['A<b a /=">X</b>Z', 'A', 0],
  ['A<b x="a"=">X</b>Z', 'AXZ', 2], ['A<b x="a"b=">X</b>Z', 'A', 0],
  ['A<b a=b"c>z">X</b>Z', 'Az">XZ', 5], ['A<b=">X</b>Z', 'AXZ', 2],
  ['A<b a/>X</b>Z', 'AXZ', 0], ['A<b a />X</b>Z', 'AXZ', 2],
  ['A<b a= />X</b>Z', 'AXZ', 2], ['A<b a=x />X</b>Z', 'AXZ', 0],
  ['A<b a="x"/>X</b>Z', 'AXZ', 0], ['A<b a/ />X</b>Z', 'AXZ', 0]
]) test('SRT attribute value boundary ' + body, () => {
  const cue = parseSubtitles(doc(body))[0];
  assert.equal(cue.text, text);
  assert.deepEqual(units(cue).map(u => u.bold), Array.from(text, (_, i) => i >= 1 && i < end));
});
test('unquoted equals preserve styled dialogue without affecting the following cue', () => {
  const [first, second] = parseSubtitles(doc('A<font color=red a=x=">X</font>Z') +
    doc('A<font color=red a= "x>y">X</font>Z', '00:10', '00:20'));
  for (const cue of [first, second]) {
    assert.equal(cue.text, 'AXZ');
    assert.deepEqual(units(cue).map(u => u.color), [0xFFFFFFFF, 0xFFFF0000, 0xFFFFFFFF]);
  }
});
test('same text publishes recovered attributes, unquoted Unicode values and subtitle off',async()=>{
 p.reset();const {c}=p.rig({subtitle:async()=>doc('<font co!lor=red>X</font>Y','00:00','00:02')+doc('<font color=\u00a0red>X</font>Y','00:02','00:04')});const values=[];c.view.caption=v=>values.push(v);
 try{await c.open(p.route(),'surface');await p.settle();await c.selectSubtitle('server:20');p.nativePlayers[0].emit('timeUpdate',1000);assert.equal(values.at(-1).text,'XY');assert.equal(values.at(-1).runs[0].color,'#FFFF0000');p.nativePlayers[0].emit('timeUpdate',2500);assert.equal(values.at(-1).text,'XY');assert.equal(values.at(-1).runs.length,0);await c.selectSubtitle('');assert.equal(values.at(-1).text,'');}finally{await c.close();}
});
test('offline cold SRT retains raw attributes with zero HTTP after download',async()=>{
 h.reset();const {OfflineSubtitles}=h.load('service/OfflineSubtitles.ets'),client=h.activate(),record={id:'movie',item:h.film('movie'),mediaSourceId:'source',state:'complete',progress:1,path:path.join(h.directory,'attribute-token.mp4'),subtitles:[]};fs.writeFileSync(record.path,'video');const source={Id:'source',MediaStreams:[{Type:'Subtitle',Index:8,Codec:'subrip'}]},raw=doc('<font co!lor=red>X</font>Y');client.subtitle=async()=>raw;
 await OfflineSubtitles.fetch(record,client,()=>true,()=>{},h.context,OfflineSubtitles.plan(record,source,h.directory));assert.equal(record.subtitles[0].state,'ready');const file=record.subtitles[0].path;assert.equal(fs.readFileSync(file,'utf8'),raw);client.subtitle=async()=>assert.fail('Unexpected HTTP during cold read');const c=OfflineSubtitles.read(JSON.parse(JSON.stringify(record.subtitles[0])))[0];assert.equal(c.text,'XY');assert.equal(c.runs[0].color,'#FFFF0000');assert.equal(fs.readFileSync(file,'utf8'),raw);
});
test('attribute normalization keeps positioned overlap and end boundaries',()=>{
 const cues=parseSubtitles(doc('{\\an7}<font co!lor=red>X</font>Y','00:00','00:03')+doc('<a hr!ef=x>XY</a>','00:01','00:04'));const c=subtitleContentAt(cues,1500);assert.equal(c.positioned[0].runs[0].color,'#FFFF0000');assert.equal(c.flowRuns[0].underline,true);assert.equal(subtitleContentAt(cues,3000).positioned.length,0);assert.equal(subtitleContentAt(cues,4000).text,'');
});
test('recovered href values never survive the caption model or open resources',()=>{
 for(const value of ['javascript:unused()','file:///unused','https://example.invalid/private?secret=attribute-fixture']){const c=parseSubtitles(doc(`<a hr!ef="${value}">XY</a>`))[0];assert.equal(c.runs[0].underline,true);assert.equal(c.runs[0].color,'#00000000');assert.equal(JSON.stringify(c).includes(value),false);}
});
test('font-family trim, safe-name rejection and128 code-unit boundary stay compatible',()=>{
 const family=source=>parseSubtitles(doc(`<font face="${source}">X</font>`))[0].runs?.[0]?.family||'';
 for(const n of[127,128])assert.equal(family('a'.repeat(n)),'a'.repeat(n));assert.equal(family('a'.repeat(129)),'');assert.equal(family(' '+'a'.repeat(128)+' '),'a'.repeat(128));assert.equal(family(' serif '),'serif');assert.equal(family('   '),'');for(const s of ['serif/monospace','&quot;serif&quot;','serif\\monospace'])assert.equal(family(s),'');
});
(async()=>{for(const[name,fn]of tests){await fn();console.log('PASS '+name);}console.log(`${tests.length} SRT attribute token regressions passed. Native Harmony drawing remains separate acceptance.`);})().catch(e=>{console.error(e);process.exitCode=1;});
