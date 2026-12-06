// Controller behavior under explicit SDK fixtures; native pixels are accepted separately.
const assert = require('node:assert/strict');
const h = require('./player-regression.test.cjs');
const { PlaybackController } = h.load('service/PlaybackController.ets');
const { NativePlaybackEngine } = h.load('service/PlaybackEngine.ets');
const cases = [], test = (name, run) => cases.push([name, run]), owners = [];
function preferences() { return { version: 1, audioLanguage: '', subtitleLanguage: 'eng', subtitlesOff: false }; }
async function open({ paused = false, prefs = preferences(), client = {}, factory, initialRoute = h.route() } = {}) {
  const r = h.rig(client), c = new PlaybackController(r.c.client, r.c.view, () => prefs, factory);
  owners.push(c, r.c); await c.open(initialRoute, 'surface', 0, paused); await h.settle();
  return { c, p: h.nativePlayers.at(-1), values: r.values, prefs };
}
for (const paused of [false, true]) {
  test('manual off survives next episode/source and preserves intent: ' + paused, async () => {
    const { c, p, values } = await open({ paused }); assert.equal(values.subtitleKey, 'native:12');
    c.setVolume(.37); await c.selectAudio('native:8'); await c.selectSubtitle('');
    const before = p.state; assert.equal(values.subtitleKey, ''); assert.equal(p.state, before);
    await c.open(h.route(h.episode('e2', 1, 2), 'source-b'), 'surface', 0, paused); await h.settle();
    const next = h.nativePlayers.at(-1); assert.equal(values.subtitleKey, ''); assert.equal(next.state, paused ? 'prepared' : 'playing'); assert.equal(next.volume, .37);
  });
  test('manual off survives same-route retry without persisting a preference: ' + paused, async () => {
    const { c, values, prefs } = await open({ paused }); await c.selectSubtitle('');
    await c.open(h.route(), 'surface', 1000, paused); await h.settle(); assert.equal(values.subtitleKey, ''); assert.equal(prefs.subtitleLanguage, 'eng'); assert.equal(prefs.subtitlesOff, false);
  });
}
test('language and unrelated audio preference updates do not revoke manual off', async () => {
  const { c, values, prefs } = await open(); await c.selectSubtitle('');
  prefs.audioLanguage = 'zho'; await c.applyPreferences(prefs); assert.equal(values.audioKey, 'native:8'); assert.equal(values.subtitleKey, '');
  prefs.subtitleLanguage = 'eng'; await c.applyPreferences(prefs); assert.equal(values.subtitleKey, '');
});
test('explicit real-track restore clears session off and keeps future default selection', async () => {
  const { c, values } = await open(); await c.selectSubtitle(''); await c.selectSubtitle('native:12'); assert.equal(values.subtitleKey, 'native:12');
  await c.open(h.route(h.episode('e2', 1, 2)), 'surface'); await h.settle(); assert.equal(values.subtitleKey, 'native:12');
});
test('final session close clears manual off for independent playback', async () => {
  const { c, values } = await open(); await c.selectSubtitle(''); await c.close(); await c.open(h.route(), 'surface'); await h.settle(); assert.equal(values.subtitleKey, 'native:12');
});
test('automatic preference off is distinct from manual off and remains editable', async () => {
  const prefs = preferences(); prefs.subtitlesOff = true; const { c, values } = await open({ prefs }); assert.equal(values.subtitleKey, '');
  prefs.subtitlesOff = false; await c.applyPreferences(prefs); assert.equal(values.subtitleKey, 'native:12');
});
test('off chosen without tracks remains a session choice when next media has subtitles', async () => {
  h.nativeQueue.push(new h.NativePlayer([{ track_index: 5, track_type: 0, language: 'eng' }]));
  const { c, values } = await open({ initialRoute: h.route(undefined, 'source-b') }); assert.equal(values.subtitles.length, 0); await c.selectSubtitle('');
  await c.open(h.route(h.episode('e2', 1, 2)), 'surface'); await h.settle(); assert.equal(values.subtitleKey, '');
});
test('failed explicit restore retains confirmed off across replacement', async () => {
  let fail = false; const factory = observedFactory(async (_p, visible) => { if (fail && visible) throw Error('controlled visibility failure'); });
  const { c, values } = await open({ factory }); await c.selectSubtitle(''); fail = true;
  await c.selectSubtitle('native:12'); assert.equal(values.subtitleKey, ''); assert.ok(values.errors.includes('subtitle_failed'));
  await c.open(h.route(h.episode('e2', 1, 2)), 'surface'); await h.settle(); assert.equal(values.subtitleKey, '');
});
test('failed remote restore retains confirmed off without loading a stale cue', async () => {
  const { c, values } = await open({ client: { async subtitle() { throw Error('controlled remote failure'); } } }); await c.selectSubtitle('');
  await c.selectSubtitle('server:20'); assert.equal(values.subtitleKey, ''); assert.ok(values.errors.includes('subtitle_failed'));
  await c.open(h.route(h.episode('e2', 1, 2)), 'surface'); await h.settle(); assert.equal(values.subtitleKey, '');
});
function observedFactory(behavior) {
  return async () => { const engine = await NativePlaybackEngine.create(); const p = h.nativePlayers.at(-1); engine.setNativeSubtitleVisible = async visible => { await behavior(p, visible); }; return engine; };
}
test('replacement independently confirms a pending off before any play', async () => {
  const gate = h.deferred(); let first;
  const factory = observedFactory(async (p, visible) => { if (p === first && !visible) await gate.promise; p.calls.push(['subtitle-visible', visible]); });
  const { c, p, values } = await open({ factory }); first = p; const off = c.selectSubtitle(''); await h.settle();
  await c.open(h.route(h.episode('e2', 1, 2)), 'surface'); await h.settle(); const next = h.nativePlayers.at(-1);
  assert.equal(values.subtitleKey, ''); const hide = next.calls.findIndex(x => x[0] === 'subtitle-visible' && !x[1]), prepare = next.calls.findIndex(x => x[0] === 'prepare'), play = next.calls.findIndex(x => x[0] === 'play'); assert.ok(hide >= 0 && prepare > hide && play > prepare);
  gate.resolve(); await off; assert.equal(values.subtitleKey, '');
});
test('obsolete off failure cannot revoke a new engine confirmation', async () => {
  const gate = h.deferred(); let first; const factory = observedFactory(async (p, visible) => { if (p === first && !visible) { await gate.promise; throw Error('obsolete failure'); } });
  const { c, p, values } = await open({ factory }); first = p; const off = c.selectSubtitle(''); await h.settle();
  await c.open(h.route(h.episode('e2', 1, 2)), 'surface'); await h.settle(); gate.resolve(); await off; assert.equal(values.subtitleKey, ''); assert.deepEqual(values.errors, []);
});
test('new engine off confirmation failure prevents playback and releases it', async () => {
  let fail = false; const factory = observedFactory(async (p, visible) => { if (fail && !visible && p.calls.some(x => x[0] === 'prepare')) throw Error('controlled off failure'); });
  const { c, values } = await open({ factory }); await c.selectSubtitle(''); fail = true;
  await c.open(h.route(h.episode('e2', 1, 2)), 'surface'); await h.settle(); const next = h.nativePlayers.at(-1);
  assert.equal(values.state, 'error'); assert.equal(next.state, 'released'); assert.ok(!next.calls.some(x => x[0] === 'play'));
});
test('pre-prepare off failure prevents source assignment and first-frame preparation', async () => {
  let fail = false; const factory = observedFactory(async (_p, visible) => { if (fail && !visible) throw Error('controlled prime failure'); });
  const { c, values } = await open({ factory }); await c.selectSubtitle(''); fail = true;
  await c.open(h.route(h.episode('e2', 1, 2)), 'surface'); await h.settle(); const next = h.nativePlayers.at(-1);
  assert.equal(values.state, 'error'); assert.equal(next.state, 'released'); assert.equal(next.source, undefined); assert.ok(!next.calls.some(x => x[0] === 'prepare'));
});
test('closing while seeding off prevents a late source assignment', async () => {
  const gate = h.deferred(); let first;
  const factory = observedFactory(async (p, visible) => { if (p !== first && !visible && first) await gate.promise; });
  const { c, p } = await open({ factory }); first = p; await c.selectSubtitle('');
  const switching = c.open(h.route(h.episode('e2', 1, 2)), 'surface'); await h.settle(); const next = h.nativePlayers.at(-1);
  await c.close(); gate.resolve(); await switching; assert.equal(next.source, undefined); assert.equal(next.state, 'released'); assert.ok(!next.calls.some(x => x[0] === 'prepare'));
});
test('invalid key cannot cancel an already pending valid off', async () => {
  const gate = h.deferred(); let first; const factory = observedFactory(async (p, visible) => { if (p === first && !visible) await gate.promise; });
  const { c, p, values } = await open({ factory }); first = p; const off = c.selectSubtitle(''); await h.settle(); await c.selectSubtitle('invalid'); gate.resolve(); await off; assert.equal(values.subtitleKey, '');
});
test('preference update during pending manual off confirms the retained choice', async () => {
  const gate = h.deferred(); let blocked = false, first;
  const factory = observedFactory(async (p, visible) => { if (p === first && !visible && !blocked) { blocked = true; await gate.promise; } });
  const { c, p, values, prefs } = await open({ factory }); first = p; const off = c.selectSubtitle(''); await h.settle();
  await c.applyPreferences(prefs); gate.resolve(); await off; assert.equal(values.subtitleKey, '');
  await c.open(h.route(h.episode('e2', 1, 2)), 'surface'); await h.settle(); assert.equal(values.subtitleKey, '');
});
test('late remote subtitle load cannot undo off retained by the next media', async () => {
  const gate = h.deferred(); const { c, values } = await open({ client: { subtitle: () => gate.promise } });
  const selecting = c.selectSubtitle('server:20'); await h.settle(); await c.selectSubtitle('');
  await c.open(h.route(h.episode('e2', 1, 2)), 'surface'); await h.settle(); gate.resolve('1\n00:00:00,000 --> 00:00:59,000\nSTALE SUBTITLE\n'); await selecting; assert.equal(values.subtitleKey, ''); assert.equal(values.subtitle, '');
});
test('pending explicit enable prevents an older off from being reapplied on replacement', async () => {
  const gate = h.deferred(); const { c, values } = await open({ client: { subtitle: () => gate.promise } }); await c.selectSubtitle('');
  const selecting = c.selectSubtitle('server:20'); await h.settle(); await c.open(h.route(h.episode('e2', 1, 2)), 'surface'); await h.settle(); assert.equal(values.subtitleKey, 'native:12');
  gate.resolve('1\n00:00:00,000 --> 00:00:59,000\nOLD RESTORE\n'); await selecting; assert.equal(values.subtitleKey, 'native:12');
});
async function mpvAutomatic(prefs, paused = false, configure = () => {}) {
  const native = require('./mpv-engine.test.cjs').rig(); configure(native);
  const r = h.rig(), c = new PlaybackController(r.c.client, r.c.view, () => prefs, () => native.Engine.create('/cache'));
  owners.push(c, r.c); await c.open(h.route(), '123', 0, paused); await h.settle();
  return { c, native, values: r.values, prefs };
}
async function automatic(r, off) { r.prefs.subtitlesOff = off; await r.c.applyPreferences(r.prefs); await h.settle(); }
const alternate = native => native.value.tracks.push({ index: 7, id: 2, kind: 'sub', language: 'eng', title: 'Second track', selected: false });
for (const paused of [false, true]) for (const language of ['', 'fr', 'zh']) test('automatic off restores the native default after prepare: ' + JSON.stringify([paused, language]), async () => {
  const prefs = { version: 1, audioLanguage: '', subtitleLanguage: language, subtitlesOff: true };
  const r = await mpvAutomatic(prefs, paused); assert.equal(r.values.subtitleKey, '');
  await automatic(r, false); assert.equal(r.values.subtitleKey, 'native:1');
  assert.deepEqual(r.native.calls.filter(call => call[0] === 'subtitle-visible').at(-1), ['subtitle-visible', 1]);
  assert.equal(r.native.calls.some(call => call[0] === 'pause' && call[1] === 0), !paused);
});
test('automatic off remembers a non-first confirmed track across repeated off updates', async () => {
  const r = await mpvAutomatic({ version: 1, audioLanguage: '', subtitleLanguage: '', subtitlesOff: false }, false, alternate);
  await r.c.selectSubtitle('native:7');
  for (let i = 0; i < 3; i++) await automatic(r, true);
  await automatic(r, false); assert.equal(r.values.subtitleKey, 'native:7');
  assert.deepEqual(Array.from(await r.c.player.getSelectedTracks()), [0, 7]);
});
test('a matching current language wins over the remembered automatic-off track', async () => {
  const r = await mpvAutomatic({ version: 1, audioLanguage: '', subtitleLanguage: '', subtitlesOff: false }, false, alternate);
  await r.c.selectSubtitle('native:7'); await automatic(r, true); r.prefs.subtitleLanguage = 'zh';
  await automatic(r, false); assert.equal(r.values.subtitleKey, 'native:1');
});
test('automatic restore memory cannot select a reused index that the new source left unselected', async () => {
  const first = require('./mpv-engine.test.cjs').rig(), next = require('./mpv-engine.test.cjs').rig(); alternate(first);
  next.value.tracks[1].index = 7; next.value.tracks[1].selected = false; const r = h.rig(), prefs = { version: 1, audioLanguage: '', subtitleLanguage: '', subtitlesOff: false }; let factories = 0;
  const c = new PlaybackController(r.c.client, r.c.view, () => prefs, () => (++factories === 1 ? first : next).Engine.create('/cache')); owners.push(c, r.c);
  await c.open(h.route(), '123'); await h.settle(); await c.selectSubtitle('native:7'); prefs.subtitlesOff = true; await c.applyPreferences(prefs);
  await c.open(h.route(h.episode('e2', 1, 2)), '124'); await h.settle(); prefs.subtitlesOff = false; await c.applyPreferences(prefs);
  assert.equal(r.values.subtitleKey, ''); assert.deepEqual(Array.from(await c.player.getSelectedTracks()), [0]);
});
test('default enabling never invents a first subtitle when the engine selected none', async () => {
  const r = await mpvAutomatic({ version: 1, audioLanguage: '', subtitleLanguage: '', subtitlesOff: true }, false, native => { native.value.tracks[1].selected = false; });
  await automatic(r, false); assert.equal(r.values.subtitleKey, '');
  assert.ok(!r.native.calls.some(call => call[0] === 'subtitle')); assert.deepEqual(Array.from(await r.c.player.getSelectedTracks()), [0]);
});
test('manual session off outranks the remembered automatic choice', async () => {
  const r = await mpvAutomatic({ version: 1, audioLanguage: '', subtitleLanguage: '', subtitlesOff: false });
  await automatic(r, true); await r.c.selectSubtitle(''); await automatic(r, false);
  assert.equal(r.values.subtitleKey, ''); assert.deepEqual(r.native.calls.filter(call => call[0] === 'subtitle-visible').at(-1), ['subtitle-visible', 0]);
});
test('a rejected automatic restore preserves the fallback for an explicit retry', async () => {
  const r = await mpvAutomatic({ version: 1, audioLanguage: '', subtitleLanguage: '', subtitlesOff: true });
  const engine = r.c.player, visible = engine.setNativeSubtitleVisible.bind(engine); let attempts = 0;
  // A recoverable call rejection before writing; fatal MPV bridge faults still retire the engine.
  engine.setNativeSubtitleVisible = async value => { if (value && ++attempts === 1) throw Error('controlled rejection'); return visible(value); };
  await automatic(r, false); assert.equal(r.values.subtitleKey, ''); assert.equal(r.values.errors.length, 1);
  await automatic(r, false); assert.equal(r.values.subtitleKey, 'native:1'); assert.equal(attempts, 2);
});
test('overlapping automatic hide and enable finish with the latest native visibility', async () => {
  const r = await mpvAutomatic({ version: 1, audioLanguage: '', subtitleLanguage: '', subtitlesOff: false }), gate = h.deferred();
  const command = r.native.bridge.command; let blocked = false;
  r.native.bridge.command = async (handle, value) => { if (value.type === 'subtitle-visible' && value.value === 0 && !blocked) { blocked = true; await gate.promise; } return command(handle, value); };
  r.prefs.subtitlesOff = true; const hiding = r.c.applyPreferences({ ...r.prefs }); await h.settle(); assert.equal(blocked, true);
  r.prefs.subtitlesOff = false; const enabling = r.c.applyPreferences({ ...r.prefs }); await h.settle(); gate.resolve(); await Promise.all([hiding, enabling]); await h.settle();
  assert.equal(r.values.subtitleKey, 'native:1'); assert.deepEqual(r.native.calls.filter(call => call[0] === 'subtitle-visible').at(-1), ['subtitle-visible', 1]);
});
test('a delayed server subtitle restore cannot undo a newer automatic off and remains retryable', async () => {
  const document = '1\n00:00:00,000 --> 00:00:59,000\nRESTORED\n', gate = h.deferred(); let delayed = false;
  const prefs = preferences(); prefs.subtitleLanguage = '';
  const r = await open({ prefs, client: { subtitle: () => delayed ? gate.promise : Promise.resolve(document) } });
  await r.c.selectSubtitle('server:20'); await automatic(r, true); delayed = true; prefs.subtitlesOff = false;
  const restoring = r.c.applyPreferences({ ...prefs }); await h.settle(); await automatic(r, true); gate.resolve(document); await restoring;
  assert.equal(r.values.subtitleKey, ''); assert.equal(r.values.subtitle, ''); delayed = false; await automatic(r, false);
  assert.equal(r.values.subtitleKey, 'server:20'); r.p.emit('timeUpdate', 1500); assert.equal(r.values.subtitle, 'RESTORED');
});
test('a confirmed restore cannot later override a newer explicit selection', async () => {
  const r = await mpvAutomatic({ version: 1, audioLanguage: '', subtitleLanguage: '', subtitlesOff: false }, false, alternate);
  await automatic(r, true); await automatic(r, false); await r.c.selectSubtitle('native:7');
  await automatic(r, false); assert.equal(r.values.subtitleKey, 'native:7');
});
test('a retired restore completion cannot clear the replacement source fallback', async () => {
  const first = require('./mpv-engine.test.cjs').rig(), next = require('./mpv-engine.test.cjs').rig(), gate = h.deferred(); next.value.tracks[1].index = 8;
  const r = h.rig(), prefs = { version: 1, audioLanguage: '', subtitleLanguage: '', subtitlesOff: false }; let factories = 0;
  const c = new PlaybackController(r.c.client, r.c.view, () => prefs, () => (++factories === 1 ? first : next).Engine.create('/cache')); owners.push(c, r.c);
  await c.open(h.route(), '123'); await h.settle(); prefs.subtitlesOff = true; await c.applyPreferences(prefs);
  const old = c.player, visible = old.setNativeSubtitleVisible.bind(old); old.setNativeSubtitleVisible = async value => { if (value) await gate.promise; return visible(value); };
  prefs.subtitlesOff = false; const restoring = c.applyPreferences({ ...prefs }); await h.settle();
  prefs.subtitlesOff = true; await c.open(h.route(h.episode('e2', 1, 2)), '124'); await h.settle(); gate.resolve(); await restoring;
  prefs.subtitlesOff = false; await c.applyPreferences(prefs); assert.equal(r.values.subtitleKey, 'native:8'); assert.deepEqual(r.values.errors, []);
});
const sameLanguage = native => { native.value.tracks[1].language = 'eng'; alternate(native); };
for (const paused of [false, true]) for (const language of ['en', 'eng', 'en-US']) test('automatic masking retains a non-first choice when language scores tie: ' + JSON.stringify([paused, language]), async () => {
  const r = await mpvAutomatic({ version: 1, audioLanguage: '', subtitleLanguage: language, subtitlesOff: false }, paused, sameLanguage);
  await r.c.selectSubtitle('native:7'); await automatic(r, true); await automatic(r, false);
  assert.equal(r.values.subtitleKey, 'native:7'); assert.deepEqual(Array.from(await r.c.player.getSelectedTracks()), [0, 7]);
  assert.equal(r.native.calls.some(call => call[0] === 'pause' && call[1] === 0), !paused);
});
test('a better region match still outranks a remembered generic-language choice', async () => {
  const r = await mpvAutomatic({ version: 1, audioLanguage: '', subtitleLanguage: 'en-US', subtitlesOff: false }, false, native => { sameLanguage(native); native.value.tracks[1].language = 'en-US'; });
  await r.c.selectSubtitle('native:7'); await automatic(r, true); await automatic(r, false);
  assert.equal(r.values.subtitleKey, 'native:1');
});
test('manual session off prevents a remembered language tie from restoring output', async () => {
  const r = await mpvAutomatic({ version: 1, audioLanguage: '', subtitleLanguage: 'en', subtitlesOff: false }, false, sameLanguage);
  await r.c.selectSubtitle('native:7'); await automatic(r, true); await r.c.selectSubtitle(''); await automatic(r, false);
  assert.equal(r.values.subtitleKey, ''); assert.deepEqual(r.native.calls.filter(call => call[0] === 'subtitle-visible').at(-1), ['subtitle-visible', 0]);
});
test('a visible current choice remains the language tie winner without automatic masking', async () => {
  const r = await mpvAutomatic({ version: 1, audioLanguage: '', subtitleLanguage: 'en', subtitlesOff: false }, false, sameLanguage);
  await r.c.selectSubtitle('native:7'); await r.c.applyPreferences({ ...r.prefs, audioLanguage: 'fr' });
  assert.equal(r.values.subtitleKey, 'native:7');
});
test('overlapping hide and enable preserve the selected same-language alternate', async () => {
  const r = await mpvAutomatic({ version: 1, audioLanguage: '', subtitleLanguage: 'en', subtitlesOff: false }, false, sameLanguage), gate = h.deferred();
  await r.c.selectSubtitle('native:7'); const command = r.native.bridge.command; let blocked = false;
  r.native.bridge.command = async (handle, value) => { if (value.type === 'subtitle-visible' && value.value === 0 && !blocked) { blocked = true; await gate.promise; } return command(handle, value); };
  r.prefs.subtitlesOff = true; const hiding = r.c.applyPreferences({ ...r.prefs }); await h.settle(); assert.equal(blocked, true);
  r.prefs.subtitlesOff = false; const enabling = r.c.applyPreferences({ ...r.prefs }); await h.settle(); gate.resolve(); await Promise.all([hiding, enabling]); await h.settle();
  assert.equal(r.values.subtitleKey, 'native:7'); assert.deepEqual(Array.from(await r.c.player.getSelectedTracks()), [0, 7]);
  assert.deepEqual(r.native.calls.filter(call => call[0] === 'subtitle-visible').at(-1), ['subtitle-visible', 1]);
});
(async () => {
  for (const [name, run] of cases) { h.reset(); try { await run(); console.log('PASS ' + name); } finally { for (const c of owners.splice(0)) await c.close(); } }
  console.log(`${cases.length} subtitle-off-retention regressions passed. SDK fixtures do not prove native subtitle pixels.`);
})().catch(e => { console.error(e); process.exitCode = 1; });
