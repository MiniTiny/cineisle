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
(async () => {
  for (const [name, run] of cases) { h.reset(); try { await run(); console.log('PASS ' + name); } finally { for (const c of owners.splice(0)) await c.close(); } }
  console.log(`${cases.length} subtitle-off-retention regressions passed. SDK fixtures do not prove native subtitle pixels.`);
})().catch(e => { console.error(e); process.exitCode = 1; });
