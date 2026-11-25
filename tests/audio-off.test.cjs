// Real controller and Native adapter; explicit SDK fixtures, not an audio-output claim.
const assert = require('node:assert/strict');
const h = require('./player-regression.test.cjs');
const { NativePlaybackEngine } = h.load('service/PlaybackEngine.ets');
const { PlaybackPreferences } = h.load('utils/PlaybackPreferences.ts');
const tests = [], test = (name, run) => tests.push([name, run]);
const owners = [];
async function opened(paused = false, player = new h.NativePlayer()) {
  h.nativeQueue.push(player);
  const r = h.rig(); owners.push(r.c);
  await r.c.open(h.route(), 'surface', 0, paused); await h.settle();
  return { ...r, p: player };
}
function physical(player) {
  const original = player.setMediaMuted.bind(player);
  player.outputMuted = false;
  player.setMediaMuted = async (type, muted) => { await original(type, muted); player.outputMuted = muted; };
}
for (const paused of [false, true]) {
  test('audio off preserves playback intent, volume and raw SDK selection: ' + paused, async () => {
    const { c, p, values } = await opened(paused); physical(p);
    c.setVolume(.37); await c.selectSubtitle('native:12');
    const subtitle = values.subtitleKey, state = p.state, selected = [...p.selected];
    await c.selectAudio('');
    assert.equal(values.audioKey, ''); assert.equal(p.outputMuted, true);
    assert.equal(p.state, state); assert.equal(p.volume, .37);
    assert.equal(values.subtitleKey, subtitle); assert.deepEqual(p.selected, selected);
    assert.ok(!p.calls.some(x => x[0] === 'volume' && x[1] === 0));
  });
  test('selecting a real audio track restores output without changing playback intent: ' + paused, async () => {
    const { c, p, values } = await opened(paused); physical(p);
    await c.selectAudio(''); const before = p.calls.length;
    await c.selectAudio('native:8');
    assert.equal(values.audioKey, 'native:8'); assert.equal(p.outputMuted, false);
    assert.equal(p.state, paused ? 'prepared' : 'playing');
    assert.deepEqual(p.calls.slice(before).filter(x => ['select', 'muted'].includes(x[0])), [['select', 8], ['muted', 0, false]]);
  });
  test('confirmed off survives episode/source replacement before any play: ' + paused, async () => {
    const { c } = await opened(); await c.selectAudio('');
    const next = new h.NativePlayer(); physical(next); h.nativeQueue.push(next);
    c.view.beforeFrame = () => true;
    await c.open(h.route(h.episode('e2', 1, 2), 'source-b'), 'surface', 0, paused); await h.settle();
    assert.equal(c.audioKey, ''); assert.equal(next.outputMuted, true);
    const play = next.calls.findIndex(x => x[0] === 'play');
    if (paused) { assert.equal(play, -1); assert.equal(next.state, 'prepared'); }
    else { assert.ok(play >= 0); assert.deepEqual(next.calls.slice(0, play).filter(x => x[0] === 'muted').at(-1), ['muted', 0, true]); }
  });
}
test('off remains confirmed when a preferred-language update changes subtitle policy', async () => {
  const { c, p, values } = await opened(); physical(p); await c.selectAudio('');
  const prefs = new PlaybackPreferences(); prefs.audioLanguage = 'zho'; prefs.subtitlesOff = true;
  await c.applyPreferences(prefs); assert.equal(values.audioKey, ''); assert.equal(p.outputMuted, true);
});
test('a pending explicit off is not replaced by preference application', async () => {
  const { c, p, values } = await opened(); const gate = h.deferred(), original = p.setMediaMuted.bind(p);
  p.setMediaMuted = async (type, muted) => { if (muted) await gate.promise; return original(type, muted); };
  const off = c.selectAudio(''); await h.settle();
  const prefs = new PlaybackPreferences(); prefs.audioLanguage = 'zho'; prefs.subtitlesOff = true;
  const applying = c.applyPreferences(prefs); gate.resolve(); await off; await applying;
  assert.equal(values.audioKey, ''); assert.deepEqual(p.calls.filter(x => x[0] === 'muted').at(-1), ['muted', 0, true]);
});
test('final close clears off for a later independent player session', async () => {
  const { c } = await opened(); await c.selectAudio(''); await c.close();
  const next = new h.NativePlayer(); physical(next); h.nativeQueue.push(next);
  await c.open(h.route(), 'surface'); await h.settle();
  assert.equal(c.audioKey, 'native:5'); assert.equal(next.outputMuted, false);
});
test('invalid selector keys cannot cancel a pending valid off request', async () => {
  const { c, p, values } = await opened(); const gate = h.deferred(), original = p.setMediaMuted.bind(p);
  p.setMediaMuted = async (type, muted) => { await gate.promise; return original(type, muted); };
  const off = c.selectAudio(''); await h.settle();
  for (const key of ['native:-1', 'native:12', 'missing']) await c.selectAudio(key);
  gate.resolve(); await off; assert.equal(values.audioKey, '');
});
test('no audio track has no synthetic selection or native mutation', async () => {
  const { c, p, values } = await opened(false, new h.NativePlayer([])); const before = p.calls.length;
  await c.selectAudio(''); assert.equal(values.audio.length, 0); assert.deepEqual(p.calls.slice(before), []);
});
test('latest real-track request wins an overlapping off operation', async () => {
  const { c, p, values } = await opened(); const gate = h.deferred(), original = p.setMediaMuted.bind(p);
  p.setMediaMuted = async (type, muted) => { if (muted) await gate.promise; await original(type, muted); p.outputMuted = muted; };
  const off = c.selectAudio(''); await h.settle(); const on = c.selectAudio('native:8');
  gate.resolve(); await off; await on;
  assert.equal(values.audioKey, 'native:8'); assert.equal(p.outputMuted, false); assert.equal(c.pendingAudio, 0);
});
test('latest off request wins an overlapping restore operation', async () => {
  const { c, p, values } = await opened(); physical(p); await c.selectAudio('');
  const gate = h.deferred(), original = p.selectTrack.bind(p);
  p.selectTrack = async index => { await gate.promise; await original(index); };
  const on = c.selectAudio('native:8'); await h.settle(); const off = c.selectAudio('');
  gate.resolve(); await on; await off;
  assert.equal(values.audioKey, ''); assert.equal(p.outputMuted, true); assert.equal(c.pendingAudio, 0);
});
test('failed latest off compensates to the last confirmed real track', async () => {
  const { c, p, values } = await opened(); physical(p); const original = p.setMediaMuted.bind(p); let first = true;
  p.setMediaMuted = async (type, muted) => { await original(type, muted); if (first) { first = false; throw Error('unknown native outcome'); } };
  await c.selectAudio('');
  assert.equal(values.audioKey, 'native:5'); assert.equal(p.outputMuted, false); assert.equal(p.state, 'playing');
  assert.ok(values.errors.includes('track_switch_failed'));
});
test('ordinary audio-track failure retains existing playback without off compensation', async () => {
  const { c, p, values } = await opened(); p.failSelect = true;
  await c.selectAudio('native:8');
  assert.equal(values.audioKey, 'native:5'); assert.equal(p.state, 'playing');
  assert.ok(values.errors.includes('track_switch_failed'));
  assert.ok(!p.calls.some(x => x[0] === 'muted' || (x[0] === 'select' && x[1] === 5)));
});
test('failed restore keeps the confirmed off choice and output disabled', async () => {
  const { c, p, values } = await opened(); physical(p); await c.selectAudio(''); p.failSelect = true;
  await c.selectAudio('native:8');
  assert.equal(values.audioKey, ''); assert.equal(p.outputMuted, true); assert.equal(p.state, 'playing');
  assert.ok(values.errors.includes('track_switch_failed'));
});
test('failed compensation releases the uncertain player instead of claiming success', async () => {
  const { c, p, values } = await opened(); p.setMediaMuted = async () => { throw Error('native failure'); };
  await c.selectAudio(''); await h.settle();
  assert.equal(values.state, 'error'); assert.equal(p.state, 'released'); assert.ok(values.errors.includes('track_switch_failed'));
});
test('replacement confirms pending off independently before the obsolete result arrives', async () => {
  const { c, p, values } = await opened(); const gate = h.deferred(), original = p.setMediaMuted.bind(p);
  p.setMediaMuted = async (type, muted) => { await gate.promise; return original(type, muted); };
  const off = c.selectAudio(''); await h.settle();
  const next = new h.NativePlayer(); physical(next); h.nativeQueue.push(next);
  await c.open(h.route(h.episode('e2', 1, 2)), 'surface'); await h.settle();
  assert.equal(values.audioKey, ''); assert.equal(next.outputMuted, true);
  assert.ok(next.calls.some(x => x[0] === 'muted' && x[2] === true));
  gate.resolve(); await off;
  assert.equal(values.audioKey, ''); assert.equal(next.outputMuted, true); assert.equal(c.pendingAudio, 0);
});
test('obsolete off failure cannot revoke the replacement engine confirmation', async () => {
  const { c, p, values } = await opened(); const gate = h.deferred();
  p.setMediaMuted = async () => { await gate.promise; throw Error('obsolete failure'); };
  const off = c.selectAudio(''); await h.settle();
  const next = new h.NativePlayer(); physical(next); h.nativeQueue.push(next);
  await c.open(h.route(h.episode('e2', 1, 2)), 'surface'); await h.settle();
  assert.equal(next.outputMuted, true); gate.resolve(); await off;
  assert.equal(values.audioKey, ''); assert.equal(next.outputMuted, true); assert.deepEqual(values.errors, []);
});
test('pending enable does not reapply an older confirmed off choice on replacement', async () => {
  const { c, p, values } = await opened(); await c.selectAudio('');
  const gate = h.deferred(), original = p.selectTrack.bind(p);
  p.selectTrack = async index => { await gate.promise; return original(index); };
  const on = c.selectAudio('native:8'); await h.settle();
  const next = new h.NativePlayer(); physical(next); h.nativeQueue.push(next);
  await c.open(h.route(h.episode('e2', 1, 2)), 'surface'); await h.settle();
  assert.equal(values.audioKey, 'native:5'); assert.equal(next.outputMuted, false);
  gate.resolve(); await on; assert.equal(values.audioKey, 'native:5'); assert.equal(next.outputMuted, false);
});
test('reprepare failure to restore confirmed off prevents playback', async () => {
  const { c, values } = await opened(); await c.selectAudio('');
  const next = new h.NativePlayer(); next.failMute = true; h.nativeQueue.push(next);
  await c.open(h.route(h.episode('e2', 1, 2)), 'surface'); await h.settle();
  assert.equal(values.state, 'error'); assert.ok(!next.calls.some(x => x[0] === 'play')); assert.equal(next.state, 'released');
});
test('Native audio-off leaves the raw selected tracks and volume API intact', async () => {
  const p = new h.NativePlayer(); physical(p); h.nativeQueue.push(p); const e = await NativePlaybackEngine.create();
  await e.selectAudioTrack(undefined); assert.equal(p.outputMuted, true); assert.deepEqual(await e.getSelectedTracks(), [5]);
  await e.selectAudioTrack(8); assert.equal(p.outputMuted, false); assert.deepEqual(await e.getSelectedTracks(), [8]);
  assert.ok(!p.calls.some(x => x[0] === 'volume')); await e.release();
});
for (const index of [-1, .5, NaN, Infinity, null, '5', 12, 999]) {
  test('Native audio selection independently rejects invalid/non-audio index ' + index, async () => {
    const p = new h.NativePlayer(); h.nativeQueue.push(p); const e = await NativePlaybackEngine.create();
    await assert.rejects(e.selectAudioTrack(index), /audio_track_invalid/);
    assert.ok(!p.calls.some(x => ['select', 'muted'].includes(x[0]))); await e.release();
  });
}
test('release during Native track lookup prevents late select and unmute', async () => {
  const p = new h.NativePlayer(), gate = h.deferred(); p.getTrackDescription = () => gate.promise;
  h.nativeQueue.push(p); const e = await NativePlaybackEngine.create(), selecting = e.selectAudioTrack(8);
  await e.release(); gate.resolve(p.tracks); await assert.rejects(selecting, /player_closed/);
  assert.ok(!p.calls.some(x => ['select', 'muted'].includes(x[0])));
});
(async () => {
  for (const [name, run] of tests) {
    h.reset();
    try { await run(); console.log('PASS ' + name); }
    finally { for (const c of owners.splice(0)) await c.close(); }
  }
  console.log(`${tests.length} audio-off regressions passed. SDK fixtures do not prove native output or product UI.`);
})().catch(error => { console.error(error); process.exitCode = 1; });
