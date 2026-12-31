// Real label/controller logic; explicit SDK metadata and display-name fixtures.
// Decoder metadata availability,actual language names and popup layout need native acceptance.
const assert = require('node:assert/strict');
const h = require('./player-regression.test.cjs');
const { nativeTrackLabel, externalSubtitleDetails } = h.load('service/MediaTrackLabels.ets');
const i18n = h.platform.get('@ohos.i18n').System;
const calls = [];
h.load('utils/Strings.ets').initializeStrings({getStringByNameSync(name,index) {
  if(name==='server_subtitle')return 'Server · '+index;
  if(name==='offline_subtitle')return 'Offline · '+index;
  return (name==='audio_track_number'?'Audio track ':'Subtitle track ')+index;
}});
const names = { en:'English', zh:'Chinese', ja:'Japanese', sv:'Swedish' };
function reset() {
  h.reset();calls.length=0;
  i18n.getAppPreferredLanguage=()=> 'en-US';
  i18n.getDisplayLanguage=(language,locale,sentenceCase)=> {
    calls.push({language,locale,sentenceCase});return names[language]||language;
  };
}
const tests=[],test=(name,fn)=>tests.push([name,fn]);
test('title,localized language and actual codec all remain visible for same-language audio',()=>{
  const a=nativeTrackLabel({track_name:'Main program',language:'eng',codec_mime:'audio/mp4a-latm'},0,5);
  const b=nativeTrackLabel({track_name:'Director commentary',language:'eng',codec_mime:'audio/mp4a-latm'},0,7);
  assert.equal(a,'Audio track 6 · Main program · English · audio/mp4a-latm');
  assert.equal(b,'Audio track 8 · Director commentary · English · audio/mp4a-latm');
  assert.deepEqual(calls,[{language:'en',locale:'en-US',sentenceCase:true},{language:'en',locale:'en-US',sentenceCase:true}]);
});
test('MPV codec names stay distinct from SDK MIME types and preserve bitmap identity',()=>{
  assert.equal(nativeTrackLabel({track_name:'English bitmap',language:'eng'},2,3,'hdmv_pgs_subtitle'),
    'Subtitle track 4 · English bitmap · English · hdmv_pgs_subtitle');
});
for(let mask=0;mask<8;mask++)test('all optional metadata combinations keep stable component order '+mask,()=>{
  const info={},parts=[];
  if(mask&1){info.track_name='Full captions';parts.push('Full captions');}
  if(mask&2){info.language='eng';parts.push('English');}
  if(mask&4){info.codec_mime='application/x-subrip';parts.push('application/x-subrip');}
  assert.equal(nativeTrackLabel(info,2,11),'Subtitle track 12'+(parts.length?' · '+parts.join(' · '):''));
});
for(const value of [undefined,null,42,{},['bad'],true])test('non-string metadata cannot break playback or stringify objects: '+JSON.stringify(value),()=>{
  assert.equal(nativeTrackLabel({track_name:value,language:value,codec_mime:value},0,0,value),'Audio track 1');
});
test('bad optional codec name falls back to the reported SDK MIME type',()=>{
  assert.equal(nativeTrackLabel({codec_mime:'audio/aac'},0,0,33),'Audio track 1 · audio/aac');
});
test('display-name exception preserves title,raw language and codec',()=>{
  i18n.getDisplayLanguage=()=>{throw new Error('SDK display name unavailable');};
  assert.equal(nativeTrackLabel({track_name:'Main',language:'eng'},0,0,'aac'),'Audio track 1 · Main · eng · aac');
});
test('locale lookup failure cannot prevent track selection labels',()=>{
  i18n.getAppPreferredLanguage=()=>{throw new Error('locale unavailable');};
  assert.equal(nativeTrackLabel({language:'eng'},2,0),'Subtitle track 1 · eng');
});
test('empty SDK display name preserves the original language identifier',()=>{
  i18n.getDisplayLanguage=()=>'';
  assert.equal(nativeTrackLabel({language:'eng'},2,0),'Subtitle track 1 · eng');
});
test('language names follow the active application locale',()=>{
  i18n.getAppPreferredLanguage=()=> 'sv-SE';
  i18n.getDisplayLanguage=(language,locale)=>{assert.equal(language,'en');assert.equal(locale,'sv-SE');return 'engelska';};
  assert.equal(nativeTrackLabel({language:'eng'},2,0),'Subtitle track 1 · engelska');
});
for(const language of ['en--US','Unknown language','und','zxx'])test('unrecognized language stays readable without a platform lookup: '+language,()=>{
  assert.equal(nativeTrackLabel({language},0,0),'Audio track 1 · '+language);assert.equal(calls.length,0);
});
test('metadata controls are converted to spaces without interpreting markup',()=>{
  assert.equal(nativeTrackLabel({track_name:' \u0000Main\nprogram\t<b>HD</b> ',language:' eng '},0,0,' aac\u007f '),
    'Audio track 1 · Main program <b>HD</b> · English · aac');
});
for(const length of [511,512,513])test('field boundary '+length,()=>{
  const label=nativeTrackLabel({track_name:'x'.repeat(length),language:'eng'},0,0,'aac');
  assert.equal(label,'Audio track 1 · '+(length<=512?'x'.repeat(length)+' · ':'')+'English · aac');
});
test('a corrupt oversized title leaves language and codec intact',()=>{
  assert.equal(nativeTrackLabel({track_name:'x'.repeat(10000),language:'jpn'},0,0,'ac3'),'Audio track 1 · Japanese · ac3');
});
test('same-language titles and codecs pass through the actual controller without changing real indices or language matching',async()=>{
  const n=new h.NativePlayer([
    {track_index:5,track_type:0,track_name:'Main program',language:'eng',codec_mime:'audio/mp4a-latm'},
    {track_index:7,track_type:0,track_name:'Director commentary',language:'eng',codec_mime:'audio/mp4a-latm'},
    {track_index:12,track_type:2,track_name:'Full captions',language:'eng',codec_mime:'application/x-subrip'}
  ]);n.selected=[5];h.nativeQueue.push(n);const {c,values}=h.rig();
  try{
    await c.open(h.route(),'surface');await h.settle();assert.equal(values.state,'playing');assert.deepEqual(values.errors,[]);
    assert.deepEqual(values.audio.map(t=>({key:t.key,index:t.index,language:t.language,label:t.label})),[
      {key:'native:5',index:5,language:'eng',label:'Audio track 6 · Main program · English · audio/mp4a-latm'},
      {key:'native:7',index:7,language:'eng',label:'Audio track 8 · Director commentary · English · audio/mp4a-latm'}]);
    assert.equal(values.subtitles.find(t=>t.key==='native:12').label,'Subtitle track 13 · Full captions · English · application/x-subrip');
    await c.selectAudio('native:7');assert.equal(values.audioKey,'native:7');assert.ok(n.calls.some(x=>x[0]==='select'&&x[1]===7));
    const {preferredTrack}=h.load('utils/PlaybackPreferences.ts');assert.equal(preferredTrack(values.audio,'en','native:7'),'native:7');
    assert.deepEqual(values.errors,[]);
  }finally{await c.close();}
});
test('invalid optional metadata does not turn successful preparation into a playback error',async()=>{
  const n=new h.NativePlayer([{track_index:5,track_type:0,track_name:{bad:true},language:42,codec_mime:['bad']}]);n.selected=[5];h.nativeQueue.push(n);const {c,values}=h.rig();
  try{await c.open(h.route(),'surface');await h.settle();assert.equal(values.state,'playing');assert.equal(values.audio[0].label,'Audio track 6');assert.equal(values.audio[0].language,'');assert.deepEqual(values.errors,[]);}finally{await c.close();}
});
test('equal server titles keep independent languages, codecs and selection keys',async()=>{
  const route=h.route(),{c,values}=h.rig();
  route.sources=[{Id:route.mediaSourceId,MediaStreams:[
    {Type:'Subtitle',Index:7,DisplayTitle:'Twin',Language:'eng',Codec:'subrip'},
    {Type:'Subtitle',Index:9,DisplayTitle:'Twin',Language:'swe',Codec:'subrip'},
    {Type:'Subtitle',Index:13,DisplayTitle:'Twin',Language:'swe',Codec:'webvtt'},
    {Type:'Subtitle',Index:18,IsTextSubtitle:true}
  ]}];
  try{
    await c.open(route,'surface');await h.settle();
    const tracks=values.subtitles.filter(t=>t.key.startsWith('server:'));
    assert.deepEqual(tracks.map(t=>[t.key,t.language,t.label]),[
      ['server:7','eng','Server · Twin · English · subrip'],
      ['server:9','swe','Server · Twin · Swedish · subrip'],
      ['server:13','swe','Server · Twin · Swedish · webvtt'],
      ['server:18','','Server · 18']
    ]);
    assert.equal(h.load('utils/PlaybackPreferences.ts').preferredTrack(tracks,'sv',''),'server:9');
    await c.selectSubtitle('server:9');assert.equal(values.subtitleKey,'server:9');
    assert.deepEqual(values.errors,[]);
  }finally{await c.close();}
});
test('offline labels reflect only ready files, update on replacement and retain original metadata',async()=>{
  const fs=require('node:fs'),path=require('node:path'),video=path.join(h.directory,'labels.mp4');
  const file=path.join(h.directory,'labels.srt');
  fs.writeFileSync(video,'fixture');fs.writeFileSync(file,'1\n00:00:01,000 --> 00:00:03,000\nHello\n');
  const ready={index:9,title:'Twin',language:'eng',format:'srt',state:'ready',path:file};
  const route=Object.assign(h.route(),{offline:true,filePath:video,subtitles:[
    ready,{...ready,index:12,state:'pending'},{...ready,index:15,title:'swe',language:'swe',format:undefined}
  ]});
  const {c,values}=h.rig({subtitle:async()=>assert.fail('unexpected server read')});
  const rows=()=>values.subtitles.filter(t=>t.key.startsWith('local:')).map(t=>[t.key,t.language,t.label]);
  try{
    await c.open(route,'surface');await h.settle();
    assert.deepEqual(rows(),[['local:9','eng','Offline · Twin · English · srt'],['local:15','swe','Offline · Swedish']]);
    await c.selectSubtitle('local:9');assert.equal(values.subtitleKey,'local:9');
    ready.language='jpn';ready.format='vtt';ready.path=path.join(h.directory,'replacement.vtt');
    c.refreshLocalSubtitles();
    assert.equal(values.subtitleKey,'');assert.deepEqual(rows()[0],['local:9','jpn','Offline · Twin · Japanese · vtt']);
    assert.deepEqual(values.errors,[]);assert.deepEqual(values.reports,[]);
  }finally{await c.close();}
});
for(const [title,language,format,expected] of [
  ['English','eng','srt','English · srt'],['eng','eng','srt','English · srt'],
  ['SRT','','srt','SRT'],['CC\n字幕','und','ASS','CC 字幕 · und · ASS'],
  [undefined,'jpn',undefined,'Japanese'],['  ','','webvtt','webvtt'],
  ['x'.repeat(513),'eng','vtt','English · vtt'],[{},42,['bad'],'7']
])test('external subtitle metadata fallback '+expected+' with '+String(title).slice(0,10),()=>{
  assert.equal(externalSubtitleDetails(title,language,format,7),expected);
});
test('external display language uses the application locale and preserves raw code on failure',()=>{
  i18n.getAppPreferredLanguage=()=> 'sv-SE';
  i18n.getDisplayLanguage=(lang,locale)=>{assert.equal(lang,'en');assert.equal(locale,'sv-SE');return 'engelska';};
  assert.equal(externalSubtitleDetails('CC','eng','vtt',0),'CC · engelska · vtt');
  i18n.getDisplayLanguage=()=>{throw new Error('unavailable');};
  assert.equal(externalSubtitleDetails('CC','eng','vtt',0),'CC · eng · vtt');
});
(async()=>{for(const [name,fn]of tests){reset();try{await fn();}catch(e){e.message=name+': '+e.message;throw e;}}console.log(tests.length+' media track label regressions passed. SDK metadata/display fixtures;native UI is separate.');})().catch(e=>{console.error(e);process.exitCode=1;});
