// Real page -> playback timeline -> SystemPlayback -> PiPSubtitleController.
// BuilderNode/PiPWindow are explicit fixtures: no pixels, native decoding or visual acceptance.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'cineisle-pip-subtitle-'));
process.on('exit', () => fs.rmSync(directory, { recursive: true, force: true }));
const h = require('./player-regression.test.cjs');
const { load, nativePlayers, route, episode, AppService, Player, settle, deferred, systemPlatform: sdk } = h;
const { PiPSubtitleController } = load('components/PiPSubtitle.ets');
const { SystemPlayback } = load('service/SystemPlayback.ets');
const tests = [], owners = [], captions = [];
const test = (name, fn) => tests.push([name, fn]);
const srt = '1\n00:00:01,000 --> 00:00:03,000\n<b>你好</b> &amp; hello\n第二行\n\n2\n00:00:04,000 --> 00:00:06,000\nSecond\n';
const cue = { text: '设备字幕', startTime: 1000, duration: 2000 };
async function page(item = route(), subtitle = async () => srt) {
  h.setRoute(item);
  // Keep the session from reset() so the real playback owner can authorize source and queue changes.
  Object.assign(AppService.client, { report: async () => {}, subtitle });
  const p = new Player(); p.aboutToAppear(); owners.push(p.system); await p.system.initialize();
  p.surfaceId = 'surface'; await p.controller.open(item, 'surface'); await settle(); return p;
}
async function pip(p) { await p.system.startPiP(); const window = sdk.windows.at(-1); assert.ok(window.config.customUIController); return window; }
const textOf = window => window.captionNode?.builderNode.params.text;
async function serverCue(p, time = 1500) { await p.controller.selectSubtitle('server:20'); nativePlayers.at(-1).emit('timeUpdate', time); }
function caption() { const errors = []; const c = new PiPSubtitleController(() => errors.push('failed')); captions.push(c); return { c, errors }; }

test('PiP seeds already visible Unicode/multiline SRT using the same player and surface', async () => {
  const p = await page(); await serverCue(p); const window = await pip(p);
  assert.equal(textOf(window), '你好 & hello\n第二行'); assert.equal(textOf(window), p.subtitle);
  assert.equal(nativePlayers.length, 1); assert.equal(window.config.componentController, p.surface);
  assert.equal(window.captionNode.builderNode.context, window.uiContext);
});
test('no selected subtitle builds an empty overlay without inventing a cue', async () => {
  const p = await page(); const window = await pip(p); assert.equal(textOf(window), ''); assert.equal(p.subtitleKey, '');
});
test('background time updates change and expire SRT in both views', async () => {
  const p = await page(); const window = await pip(p); p.onPageHide(); await serverCue(p);
  assert.equal(textOf(window), p.subtitle); nativePlayers[0].emit('timeUpdate', 3500); assert.equal(textOf(window), '');
  nativePlayers[0].emit('timeUpdate', 4500); assert.equal(textOf(window), 'Second'); assert.equal(nativePlayers[0].state, 'playing');
});
test('paused PiP seek clears cue gaps and rewinding restores the correct SRT', async () => {
  const p = await page(); await serverCue(p); const window = await pip(p); await p.system.pause();
  p.controller.seek(3500); assert.equal(textOf(window), ''); p.controller.seek(4500); assert.equal(textOf(window), 'Second');
  p.controller.seek(1500); assert.equal(textOf(window), '你好 & hello\n第二行'); assert.equal(nativePlayers[0].state, 'paused');
});
for (const offline of [false, true]) for (const paused of [false, true]) {
  test('page and PiP wait for the landing cue, offline=' + offline + ', paused=' + paused, async () => {
    const item = route();
    if (offline) {
      const video = path.join(directory, 'seek.mp4'), sub = path.join(directory, 'seek.srt');
      fs.writeFileSync(video, 'fixture'); fs.writeFileSync(sub, srt);
      Object.assign(item, { offline: true, filePath: video, url: 'file://' + video,
        subtitles: [{ index: 8, title: 'SRT', language: 'zho', path: sub, state: 'ready', format: 'srt' }] });
      AppService.downloads = [{ id: item.item.Id, item: item.item, path: video, state: 'complete',
        mediaSourceId: item.mediaSourceId, subtitles: item.subtitles }];
    }
    const p = await page(item), n = nativePlayers[0];
    await p.controller.selectSubtitle(offline ? 'local:8' : 'server:20');
    n.emit('timeUpdate', 1500);
    const window = await pip(p);
    if (paused) await p.system.pause();
    const both = expected => assert.deepEqual([p.subtitle, textOf(window)], [expected, expected]);
    both('你好 & hello\n第二行');
    n.seek = () => {};
    p.controller.seek(4500);
    both('');
    n.emit('timeUpdate', 1600);
    both('');
    p.controller.seek(5500);
    n.completeSeek(4500, 4500);
    n.emit('timeUpdate', 4600);
    both('');
    n.completeSeek(5500, 6100);
    both('');
    p.controller.seek(3500);
    n.completeSeek(3500, 4100);
    both('Second');
    if (offline) {
      const record = AppService.downloads[0];
      record.subtitles = [{ ...record.subtitles[0], language: 'eng', title: 'English' }];
      fs.writeFileSync(record.subtitles[0].path, srt.replace('Second', 'Updated'));
      AppService.notifyDownloads();
      both('');
      assert.equal(p.subtitleKey, '');
      await p.controller.selectSubtitle('local:8');
      both('Updated');
    }
    assert.equal(n.state, paused ? 'paused' : 'playing');
  });
}
test('initial resume hides the requested subtitle until the first real landing', async () => {
  const n = new h.NativePlayer(), requests = [];
  n.seek = ms => requests.push(ms);
  h.nativeQueue.push(n);
  const p = await page(route(episode('e1', 1, 1, { UserData: { PlaybackPositionTicks: 45000000 } })));
  await p.controller.selectSubtitle('server:20');
  const window = await pip(p);
  assert.deepEqual(requests, [4500]);
  assert.equal(p.controller.seekRevision, 0);
  assert.equal(p.subtitle, '');
  n.emit('timeUpdate', 4200);
  assert.equal(textOf(window), '');
  n.completeSeek(4500, 2500);
  assert.equal(p.subtitle, '你好 & hello\n第二行');
  assert.equal(textOf(window), p.subtitle);
});
test('a subtitle loaded during a pending seek waits for a usable native clock', async () => {
  const gate = deferred(), p = await page(route(), () => gate.promise), window = await pip(p);
  const n = nativePlayers[0], pending = p.controller.selectSubtitle('server:20');
  n.seek = () => {};
  p.controller.seek(4500);
  gate.resolve(srt);
  await pending;
  assert.equal(p.subtitleKey, 'server:20');
  assert.equal(textOf(window), '');
  n.completeSeek(4500, -1);
  assert.equal(p.subtitle, '');
  n.emit('timeUpdate', 4200);
  assert.equal(p.subtitle, 'Second');
  assert.equal(textOf(window), 'Second');
});
async function nativeCaptions() {
  const p = await page(), n = nativePlayers[0];
  await p.controller.selectSubtitle('native:12');
  const window = await pip(p);
  const at = ms => n.emit('timeUpdate', ms);
  const send = (text, startTime, duration) => n.emit('subtitleUpdate', { text, startTime, duration });
  function both(text) {
    assert.equal(p.subtitle, text);
    assert.equal(textOf(window), text);
  }
  return { p, n, at, send, both };
}
for (const paused of [false, true]) {
  test('early native caption preserves active text and gap, paused ' + paused, async () => {
    const { n, at, send, both } = await nativeCaptions();
    at(1500);
    if (paused) n.change('paused');
    send('Current', 1000, 2000);
    send('Next', 4000, 1000);
    both('Current');
    at(2999); both('Current');
    at(3000); both('');
    at(3999); both('');
    at(4000); both('Next');
    at(5000); both('');
  });
}
test('native lookahead respects corrections and never restores replaced text', async () => {
  const { at, send, both } = await nativeCaptions();
  at(1000);
  send('Long', 1000, 5000);
  send('Draft', 2000, 500);
  send('Corrected', 2000, 750);
  both('Long');
  at(2000); both('Corrected');
  at(2750); both('');
  at(4000); both('');
});
test('a later native callback cannot displace the nearest upcoming text', async () => {
  const { at, send, both } = await nativeCaptions();
  at(900);
  send('First', 1000, 1000);
  send('Second', 2000, 1000);
  send('Far', 9000, 2000);
  both('');
  at(1000); both('First');
  at(2000); both('Second');
  send('Third', 3000, 1000);
  at(3000); both('Third');
});
for (const [landing, expected] of [[1200, 'First'], [2000, ''], [3500, 'Second']]) {
  test('two cues before seek acknowledgement follow landing ' + landing, async () => {
    const { p, n, at, send, both } = await nativeCaptions();
    at(8000);
    n.seek = () => {
      send('First', 1000, 1000);
      send('Second', 3000, 1000);
    };
    p.controller.seek(3300);
    at(9800); both('');
    n.completeSeek(3300, landing); both(expected);
    at(3600); both('Second');
    at(4000); both('');
  });
}
test('a refused seek restores both cues and a new seek drops both', async () => {
  const { p, n, at, send, both } = await nativeCaptions();
  at(1000);
  send('First', 1000, 1000);
  send('Next', 2000, 1000);
  n.seek = () => { send('Discard', 500, 6000); throw Error('refused'); };
  p.controller.seek(500);
  both('First');
  at(2000); both('Next');
  send('Old future', 3000, 2000);
  n.seek = () => {};
  p.controller.seek(3500); both('');
  n.completeSeek(3500, 3500); both('');
});
test('new native seek clears both slots from the superseded pending seek', async () => {
  const { p, n, at, send, both } = await nativeCaptions();
  n.seek = () => {};
  p.controller.seek(1100);
  send('Old', 1000, 1000); send('Old next', 3000, 1000);
  p.controller.seek(3200);
  n.completeSeek(1100, 1100); both('');
  n.completeSeek(3200, 3200); both('');
  at(3700); both('');
});
test('correction of the active cue leaves its successor intact', async () => {
  const { at, send, both } = await nativeCaptions();
  at(1000);
  send('Active', 0, 2000); send('Next', 2000, 1000);
  send('Correction', 0, 1500);
  both('Correction'); at(1500); both(''); at(2000); both('Next');
});
for (const clear of [true, false]) {
  test('a new pair fits after a gap, explicit clear ' + clear, async () => {
    const { at, send, both } = await nativeCaptions();
    send('Past', 0, 1000);
    at(1500);
    if (clear) send('', 1500, 0);
    send('First', 2000, 1000); send('Next', 3000, 1000);
    both(''); at(2000); both('First'); at(3000); both('Next');
  });
}
test('explicit native clear removes scheduled text', async () => {
  const { at, send, both } = await nativeCaptions();
  at(1000);
  send('Active', 0, 2000); send('Next', 2000, 1000);
  send('', 1000, 0);
  both(''); at(2000); both('');
});
test('switching away from a buffered native pair keeps server captions authoritative', async () => {
  const { p, at, send, both } = await nativeCaptions();
  at(1000);
  send('Active', 0, 2000); send('Next', 2000, 1000);
  await serverCue(p);
  at(2000); both('你好 & hello\n第二行');
  await p.controller.selectSubtitle('');
  at(2200); both('');
});

function countCaptions(p) {
  const view = p.controller.view, caption = view.caption, time = view.time;
  const seen = { ticks: 0, values: [] };
  view.caption = value => { seen.values.push({ text: value.text, revision: value.revision }); caption(value); };
  view.time = (...args) => { seen.ticks++; time(...args); };
  return seen;
}
test('steady native text, early delivery and gaps publish only visible transitions', async () => {
  const { p, at, send, both } = await nativeCaptions();
  at(1000);
  const seen = countCaptions(p);
  send('Coast', 1000, 1000);
  send('Beacon', 3000, 1000);
  for (let ms = 1000; ms < 5000; ms += 10) at(ms);
  both('');
  assert.equal(seen.ticks, 400);
  assert.equal(seen.values.length, 4);
  assert.deepEqual(seen.values.map(v => v.text), ['Coast', '', 'Beacon', '']);
});
test('off keeps the playback clock live without blank page or PiP deliveries', async () => {
  const { p, at, send, both } = await nativeCaptions();
  await p.controller.selectSubtitle('');
  const seen = countCaptions(p);
  send('Hidden', 1000, 1000);
  for (let ms = 1000; ms < 2000; ms += 10) at(ms);
  assert.equal(seen.ticks, 100);
  assert.equal(seen.values.length, 0);
  both('');
});
test('new native events can move and restyle identical text without clock churn', async () => {
  const { p, n, at } = await nativeCaptions();
  at(1000);
  const seen = countCaptions(p), node = sdk.windows.at(-1).captionNode.builderNode;
  const { mpvTextSubtitle } = load('utils/MpvTextSubtitle.ts');
  function emit(style) {
    const content = mpvTextSubtitle('subrip', 'Dialogue: 0,0:00:00.50,0:00:03.50,Default,,0,0,0,,' + style + 'Same', 55, false);
    n.emit('subtitleUpdate', { text: content.text, startTime: 500, duration: 3000, content });
  }
  emit('{\\an9}{\\b1}');
  assert.equal(p.positionedSubtitles[0].alignment, 9);
  const before = node.updates.length;
  at(1100); at(1200);
  assert.equal(node.updates.length, before);
  emit('{\\an3}{\\i1}');
  assert.equal(p.positionedSubtitles[0].alignment, 3);
  assert.equal(node.params.positioned[0].runs[0].italic, true);
  assert.equal(seen.values.length, 2);
});
test('native caption reappears after a confirmed seek and after leaving external text', async () => {
  const { p, n, at, send, both } = await nativeCaptions();
  at(1000); send('Same', 500, 3000);
  const seen = countCaptions(p);
  n.seek = () => {};
  p.controller.seek(1500);
  at(1200); send('Same', 500, 3000); both('');
  n.completeSeek(1500, 1600); at(1700); both('Same');
  assert.deepEqual(seen.values.map(v => v.text), ['', 'Same']);
  await serverCue(p); both('你好 & hello\n第二行');
  // The engine still has the original track selected and its cue spans this position.
  await p.controller.selectSubtitle('native:12'); both('Same');
  assert.notEqual(seen.values[1].revision, seen.values.at(-1).revision);
});

async function pausedNativeCaption() {
  const r = await nativeCaptions();
  r.at(24076);
  r.send('River', 20000, 17500);
  await r.p.controller.pausePlayback();
  r.both('River');
  r.n.seek = () => {};
  return r;
}
for (const [landing, expected] of [[21000, 'River'], [19999, ''], [20000, 'River'], [37499, 'River'], [37500, '']]) {
  test('paused native caption follows confirmed position ' + landing + ' without another cue', async () => {
    const { p, n, at, both } = await pausedNativeCaption();
    p.controller.seek(21000);
    both(''); at(24076); both('');
    n.completeSeek(21000, landing); both(expected);
    assert.equal(n.state, 'paused');
    at(37500); both('');
  });
}
test('paused inline seek can complete synchronously or after an unavailable clock', async () => {
  const { p, n, at, both } = await pausedNativeCaption();
  n.seek = ms => n.completeSeek(ms, 22000);
  p.controller.seek(19000); both('River');
  n.seek = ms => n.completeSeek(ms, -1);
  p.controller.seek(29000); both('');
  at(30000); both('River');
});
test('back-to-back paused seeks reuse only a previously displayed cue, including after refusal', async () => {
  const { p, n, both } = await pausedNativeCaption();
  p.controller.seek(0); p.controller.seek(23000);
  n.completeSeek(0, 0); both('');
  n.seek = () => { throw Error('refused'); };
  p.controller.seek(31000); both('');
  n.completeSeek(23000, 23500); both('River');
});
for (const replacement of ['', 'Corrected']) {
  test('paused seek gives priority to a native clear or correction: ' + replacement, async () => {
    const { p, n, send, both } = await pausedNativeCaption();
    p.controller.seek(22000);
    send(replacement, 20000, 17500);
    n.completeSeek(22000, 22000); both(replacement);
  });
}
test('paused seek clips overlapping dialogue at the already known successor', async () => {
  const { p, n, send, at, both } = await pausedNativeCaption();
  send('Future', 26000, 2000);
  p.controller.seek(23000);
  n.completeSeek(23000, 23000); both('River');
  at(26000); both('');
});
test('a pending paused seek cannot restore text after a track change', async () => {
  const { p, n, both } = await pausedNativeCaption();
  p.controller.seek(23000);
  await p.controller.selectSubtitle('');
  await p.controller.selectSubtitle('native:12');
  n.completeSeek(23000, 23000); both('');
});
test('a cue with an inferred start is never copied across a paused seek', async () => {
  const { p, n, both } = await pausedNativeCaption();
  n.emit('subtitleUpdate', { text: '', duration: 0 });
  n.emit('subtitleUpdate', { text: 'No timestamp', duration: 8000 });
  both('No timestamp');
  p.controller.seek(25000);
  n.completeSeek(25000, 25000); both('');
});
test('resuming before acknowledgement leaves delivery to the active decoder', async () => {
  const { p, n, both } = await pausedNativeCaption();
  p.controller.seek(21000);
  await p.controller.play();
  assert.equal(n.state, 'playing');
  n.completeSeek(21000, 21000); both('');
});

function embeddedSample(start = 20000, end = 37500, text = 'River') {
  return { startMs: start, endMs: end, bytes: new TextEncoder().encode(text).buffer };
}
async function localPausedTrack(run) {
  const file = path.join(directory, 'paused.mkv');
  fs.writeFileSync(file, 'fixture');
  const p = await page(Object.assign(route(), { offline: true, filePath: file, url: 'file://' + file }));
  const n = nativePlayers[0], bridge = h.platform.get('libcineisle_ass.so'), calls = [];
  await p.controller.selectSubtitle('native:12');
  const window = await pip(p);
  n.emit('timeUpdate', 2000);
  n.emit('subtitleUpdate', cue);
  await p.controller.pausePlayback();
  const both = text => { assert.equal(p.subtitle, text); assert.equal(textOf(window), text); };
  both('设备字幕');
  n.seek = () => {};
  bridge.readEmbeddedSubtitle = async (fd, index, ms) => {
    assert.equal(fs.fstatSync(fd).ino, fs.statSync(file).ino);
    calls.push([index, ms]);
    return embeddedSample();
  };
  const jump = (ms = 21000) => { p.controller.seek(ms); n.completeSeek(ms, ms); };
  try { await run({ p, n, bridge, calls, both, jump }); }
  finally { delete bridge.readEmbeddedSubtitle; }
}
function pausedTracks(run, duplicate = false) {
  const player = new h.NativePlayer();
  const alternate = { track_index: 42, track_type: 2, language: 'eng' };
  player.tracks.push(alternate);
  if (duplicate) player.tracks.push({ ...alternate });
  h.nativeQueue.push(player);
  return localPausedTrack(async context => {
    context.bridge.readEmbeddedSubtitle = async (_fd, index, ms) => {
      context.calls.push([index, ms]);
      return embeddedSample(1000, 3000, index === 42 ? 'Amber' : 'Ocean');
    };
    await run(context);
  });
}
test('a paused local switch uses the selected index even when both languages match', () =>
  pausedTracks(async ({ p, n, both, calls }) => {
    const previous = n.calls.length;
    await p.controller.selectSubtitle('native:42'); await settle();
    both('Amber');
    assert.equal(p.subtitleKey, 'native:42');
    assert.deepEqual(n.selected, [5, 42]);
    await p.controller.selectSubtitle('native:12'); await settle();
    both('Ocean');
    assert.deepEqual(calls, [[42, 2000], [12, 2000]]);
    assert.equal(n.state, 'paused');
    assert.ok(!n.calls.slice(previous).some(([op]) => op === 'play' || op === 'seek'));
    n.emit('timeUpdate', 3000); both('');
  }));
test('switching off, seeking while hidden and showing the same native track reads the paused frame', () =>
  pausedTracks(async ({ p, both, calls, jump }) => {
    await p.controller.selectSubtitle(''); both('');
    await p.controller.selectSubtitle('native:12'); await settle();
    both('设备字幕'); assert.deepEqual(calls, []);
    await p.controller.selectSubtitle(''); jump(1900);
    await p.controller.selectSubtitle('native:12'); await settle();
    both('Ocean'); assert.deepEqual(calls, [[12, 1900]]);
  }));
test('a failed paused switch leaves both views on the confirmed native cue', () =>
  pausedTracks(async ({ p, n, both, calls }) => {
    n.failSelect = true;
    await p.controller.selectSubtitle('native:42'); await settle();
    both('设备字幕'); assert.equal(p.subtitleKey, 'native:12'); assert.deepEqual(calls, []);
  }));
test('a duplicate native index never authorizes a local subtitle read', () =>
  pausedTracks(async ({ p, both, calls }) => {
    await p.controller.selectSubtitle('native:42'); await settle();
    both(''); assert.deepEqual(calls, []);
  }, true));
for (const incoming of ['current', 'future', 'untimed']) {
  test('decoder cue during paused selection remains authoritative when ' + incoming, () =>
    pausedTracks(async ({ p, n, both, calls }) => {
      const select = n.selectTrack.bind(n);
      n.selectTrack = async index => {
        await select(index);
        const startTime = incoming === 'future' ? 3000 : incoming === 'current' ? 1000 : undefined;
        n.emit('subtitleUpdate', { text: 'Native', startTime, duration: 2000 });
      };
      await p.controller.selectSubtitle('native:42'); await settle();
      if (incoming === 'future') {
        both('Amber'); assert.deepEqual(calls, [[42, 2000]]);
        n.emit('timeUpdate', 3000); both('Native');
      } else {
        both('Native'); assert.deepEqual(calls, []);
      }
    }));
}
for (const order of ['seek first', 'track first']) {
  test('paused switch during a seek waits for both confirmations, ' + order, () =>
    pausedTracks(async ({ p, n, both, calls }) => {
      const wait = deferred(), select = n.selectTrack.bind(n);
      n.selectTrack = async index => { await wait.promise; await select(index); };
      const task = p.controller.selectSubtitle('native:42'); await settle();
      p.controller.seek(3900);
      if (order === 'seek first') n.completeSeek(3900, 2500);
      else { wait.resolve(); await task; }
      await settle(); both(''); assert.deepEqual(calls, []);
      if (order === 'seek first') { wait.resolve(); await task; }
      else n.completeSeek(3900, 2500);
      await settle(); both('Amber'); assert.deepEqual(calls, [[42, 2500]]);
    }));
}
for (const transition of ['resume', 'pause', 'toggle twice', 'toggle repeatedly']) {
  test('a pending track switch follows the confirmed playback state on ' + transition, () =>
    pausedTracks(async ({ p, n, bridge, both }) => {
      if (transition === 'pause') await p.controller.play();
      const first = deferred(), latest = deferred(), reads = [];
      bridge.readEmbeddedSubtitle = async (_fd, index, ms) => {
        reads.push([index, ms]);
        return reads.length === 1 ? first.promise : latest.promise;
      };
      await p.controller.selectSubtitle('native:42'); await settle(); both('');
      if (transition !== 'pause') await p.controller.play();
      if (transition !== 'resume') {
        n.currentTime = 2350;
        await p.controller.pausePlayback();
      }
      if (transition === 'toggle repeatedly') {
        await p.controller.play(); n.currentTime = 2700; await p.controller.pausePlayback();
      }
      const position = transition === 'resume' ? 2000 : transition === 'toggle repeatedly' ? 2700 : 2350;
      assert.deepEqual(reads, [[42, 2000]]);
      first.resolve(embeddedSample(1000, 3000, 'Stale')); await settle(); both('');
      assert.deepEqual(reads, [[42, 2000], [42, position]]);
      latest.resolve(embeddedSample(1000, 3000, 'Fresh')); await settle(); both('Fresh');
      assert.equal(n.state, transition === 'resume' ? 'playing' : 'paused');
      assert.equal(p.controller.snapshot().position, position);
    }));
}
for (const outcome of ['gap', 'unsupported', 'malformed', 'ready']) {
  test('a settled switch does not trigger another file read on play and pause after ' + outcome, () =>
    pausedTracks(async ({ p, bridge, both }) => {
      let reads = 0;
      bridge.readEmbeddedSubtitle = async () => {
        reads++;
        if (outcome === 'unsupported') throw Error('unsupported');
        if (outcome === 'gap') return undefined;
        return embeddedSample(1000, 3000, outcome === 'ready' ? 'Current' : '');
      };
      await p.controller.selectSubtitle('native:42'); await settle();
      await p.controller.play(); await p.controller.pausePlayback(); await settle();
      both(outcome === 'ready' ? 'Current' : ''); assert.equal(reads, 1);
    }));
}
for (const interrupt of ['decoder', 'clear', 'off', 'revoke', 'seek', 'close']) {
  test('a queued switch handoff yields to ' + interrupt, () =>
    pausedTracks(async ({ p, n, bridge, both }) => {
      const wait = deferred();
      let reads = 0;
      bridge.readEmbeddedSubtitle = async () => { reads++; return wait.promise; };
      await p.controller.selectSubtitle('native:42'); await settle();
      await p.controller.play();
      if (interrupt === 'decoder') n.emit('subtitleUpdate', cue);
      if (interrupt === 'clear') n.emit('subtitleUpdate', { text: '', duration: 0 });
      if (interrupt === 'off') await p.controller.selectSubtitle('');
      if (interrupt === 'revoke') p.controller.revokeSubtitleRead();
      if (interrupt === 'seek') { p.controller.seek(2400); n.completeSeek(2400, 2400); }
      if (interrupt === 'close') await p.controller.close();
      wait.resolve(embeddedSample(1000, 3000, 'Stale')); await settle();
      assert.equal(reads, 1); both(interrupt === 'decoder' ? '设备字幕' : '');
    }));
}
for (const mode of ['paused', 'playing', 'advanced', 'clear', 'corrected']) {
  test('a preloaded successor during a pending switch preserves the current frame when ' + mode, () =>
    pausedTracks(async ({ p, n, bridge, both }) => {
      if (mode !== 'paused') await p.controller.play();
      const pending = deferred();
      bridge.readEmbeddedSubtitle = async () => pending.promise;
      await p.controller.selectSubtitle('native:42'); await settle(); both('');
      n.emit('subtitleUpdate', { text: 'Next', startTime: 3000, duration: 1200 });
      if (mode === 'advanced') n.emit('timeUpdate', 3050);
      if (mode === 'clear') n.emit('subtitleUpdate', { text: '', duration: 0 });
      if (mode === 'corrected') n.emit('subtitleUpdate', { text: 'New', startTime: 3000, duration: 1200 });
      pending.resolve(embeddedSample(1000, 3500, 'Now')); await settle();
      both(mode === 'clear' ? '' : mode === 'advanced' ? 'Next' : 'Now');
      n.emit('timeUpdate', 3250);
      both(mode === 'clear' ? '' : mode === 'corrected' ? 'New' : 'Next');
      n.emit('timeUpdate', 4200); both('');
    }));
}
for (const action of ['replace', 'disable', 'decoder', 'resume', 'revoke', 'close']) {
  test('a paused switch lookup cannot overwrite a later ' + action, () =>
    pausedTracks(async ({ p, n, both, bridge, calls }) => {
      const wait = deferred(), lookup = bridge.readEmbeddedSubtitle;
      let pending = 0;
      bridge.readEmbeddedSubtitle = async (...args) => {
        if (args[1] !== 42) return lookup(...args);
        pending++;
        // Only the original read returns the stale payload. A fresh lookup can miss.
        return pending === 1 ? wait.promise : undefined;
      };
      await p.controller.selectSubtitle('native:42'); await settle(); both('');
      assert.equal(pending, 1);
      if (action === 'replace') await p.controller.selectSubtitle('native:12');
      if (action === 'disable') await p.controller.selectSubtitle('');
      if (action === 'decoder') n.emit('subtitleUpdate', cue);
      if (action === 'resume') await p.controller.play();
      if (action === 'revoke') p.controller.revokeSubtitleRead();
      if (action === 'close') await p.controller.close();
      wait.resolve(embeddedSample(1000, 3000, 'Wrong'));
      await settle();
      if (action === 'resume') assert.equal(pending, 2);
      both(action === 'replace' ? 'Ocean' : action === 'decoder' ? '设备字幕' : '');
      assert.deepEqual(calls, action === 'replace' ? [[12, 2000]] : []);
    }));
}
for (const during of ['advance', 'expired', 'seek', 'replacement', 'off']) {
  test('a playing local switch checks the current frame after ' + during, () =>
    pausedTracks(async ({ p, n, both, bridge }) => {
      await p.controller.play(); await settle();
      const wait = deferred(), reads = [];
      bridge.readEmbeddedSubtitle = async (_fd, index, ms) => {
        reads.push([index, ms]);
        return wait.promise;
      };
      await p.controller.selectSubtitle('native:42'); await settle();
      assert.deepEqual(reads, [[42, 2000]]);
      both('');
      if (during === 'advance') n.emit('timeUpdate', 2500);
      if (during === 'expired') n.emit('timeUpdate', 3000);
      if (during === 'seek') { p.controller.seek(2300); n.completeSeek(2300, 2300); }
      if (during === 'replacement') n.emit('subtitleUpdate', cue);
      if (during === 'off') await p.controller.selectSubtitle('');
      wait.resolve(embeddedSample(1000, 3000, 'Amber')); await settle();
      both(during === 'advance' ? 'Amber' : during === 'replacement' ? '设备字幕' : '');
      assert.equal(n.state, 'playing');
      n.emit('timeUpdate', 3000); both('');
    }));
}
test('paused local seek reads only the confirmed new frame from the active file and track', () =>
  localPausedTrack(async ({ p, n, both, calls }) => {
    p.controller.seek(19500); await settle(); both('');
    assert.deepEqual(calls, []);
    n.completeSeek(19500, 21000); await settle(); both('River');
    assert.deepEqual(calls, [[12, 21000]]);
    assert.equal(n.state, 'paused');
    assert.equal(p.controller.snapshot().checkpoint, 21000);
    n.emit('timeUpdate', 37500); both('');
  }));
test('a known visible cue or an engine clear during seek needs no file read', () =>
  localPausedTrack(async ({ p, n, both, calls, jump }) => {
    jump(1500); await settle(); both('设备字幕');
    p.controller.seek(21000);
    n.emit('subtitleUpdate', { text: '', duration: 0 });
    n.completeSeek(21000, 21000); await settle(); both('');
    assert.deepEqual(calls, []);
  }));
for (const action of ['off', 'clear', 'replace', 'resume', 'lock', 'new player', 'clock']) {
  test('pending local read cannot outlive ' + action, () =>
    localPausedTrack(async ({ p, n, bridge, both, jump }) => {
      const wait = deferred();
      let started = 0;
      bridge.readEmbeddedSubtitle = () => { started++; return wait.promise; };
      jump(); await settle(); assert.equal(started, 1);
      if (action === 'off') await p.controller.selectSubtitle('');
      if (action === 'clear') n.emit('subtitleUpdate', { text: '', duration: 0 });
      if (action === 'replace') n.emit('subtitleUpdate', { text: 'Decoder', startTime: 20500, duration: 1500 });
      if (action === 'resume') await p.controller.play();
      if (action === 'lock') { p.controller.view.subtitleAllowed = () => false; p.controller.revokeSubtitleRead(); }
      if (action === 'new player') await p.controller.open(route(), 'new-surface');
      if (action === 'clock') n.emit('timeUpdate', 22000);
      wait.resolve(embeddedSample()); await settle();
      both(action === 'replace' ? 'Decoder' : '');
    }));
}
test('rapid local seeks run one lookup and retain only the last destination', () =>
  localPausedTrack(async ({ bridge, both, jump }) => {
    const first = deferred(), requests = [];
    bridge.readEmbeddedSubtitle = async (_fd, index, ms) => {
      requests.push(ms);
      return requests.length === 1 ? first.promise : embeddedSample(11000, 19500, 'Forest');
    };
    jump(); await settle(); jump(31000); jump(12000); await settle();
    assert.deepEqual(requests, [21000]); both('');
    first.resolve(embeddedSample()); await settle();
    assert.deepEqual(requests, [21000, 12000]); both('Forest');
  }));
for (const bad of ['early', 'expired', 'invalid time', 'invalid UTF-8', 'empty', 'oversize', 'missing', 'error']) {
  test('local subtitle fallback rejects ' + bad + ' and accepts later decoder text', () =>
    localPausedTrack(async ({ p, n, bridge, both, jump }) => {
      bridge.readEmbeddedSubtitle = async () => {
        if (bad === 'early') return embeddedSample(21001);
        if (bad === 'expired') return embeddedSample(500, 21000);
        if (bad === 'invalid time') return embeddedSample(-1);
        if (bad === 'invalid UTF-8') return { ...embeddedSample(), bytes: new Uint8Array([0xff]).buffer };
        if (bad === 'empty') return embeddedSample(0, 40000, '');
        if (bad === 'oversize') return { ...embeddedSample(), bytes: new Uint8Array(65537).fill(65).buffer };
        if (bad === 'error') throw Error('unsupported');
        return undefined;
      };
      jump(); await settle(); both('');
      n.emit('subtitleUpdate', { text: 'Recovered', startTime: 21000, duration: 1000 });
      both('Recovered'); assert.equal(p.state, 'paused');
    }));
}
test('a paused online native track never opens a local file or guesses a server index', async () => {
  const { p, n, both } = await pausedNativeCaption();
  const bridge = h.platform.get('libcineisle_ass.so');
  let calls = 0;
  bridge.readEmbeddedSubtitle = async () => { calls++; return embeddedSample(); };
  try {
    p.controller.seek(6000); n.completeSeek(6000, 6000); await settle();
    both(''); assert.equal(calls, 0);
  } finally { delete bridge.readEmbeddedSubtitle; }
});

test('late buffering ticks after a paused seek cannot replace the visible native cue', async () => {
  const { p, n, at, send, both } = await nativeCaptions();
  at(1200); send('Before', 1000, 1000);
  await p.controller.pausePlayback();
  n.seek = () => {};
  p.controller.seek(4500);
  send('After', 4000, 1000);
  n.completeSeek(4500, 4400);
  both('After');
  n.handlers.timeUpdate(1200);
  both('After');
  assert.equal(p.playbackPosition, 4400);
  assert.equal(p.controller.snapshot().checkpoint, 4400);
});
test('paused external text stays on the displayed frame until the clock advances', async () => {
  const p = await page(), n = nativePlayers[0];
  await serverCue(p, 1500); const window = await pip(p);
  await p.controller.pausePlayback();
  n.handlers.timeUpdate(4200);
  assert.equal(p.subtitle, '你好 & hello\n第二行');
  assert.equal(textOf(window), p.subtitle);
  n.emit('timeUpdate', 4200);
  assert.equal(p.subtitle, 'Second');
  assert.equal(textOf(window), 'Second');
});

test('a native cue delivered inside seek survives only at its confirmed landing position', async () => {
  const p = await page(), n = nativePlayers[0];
  await p.controller.selectSubtitle('native:12');
  n.emit('timeUpdate', 1500);
  n.emit('subtitleUpdate', cue);
  const window = await pip(p);
  n.seek = () => n.emit('subtitleUpdate', { text: 'New', startTime: 4000, duration: 2000 });
  p.controller.seek(4500);
  assert.equal(textOf(window), '');
  n.emit('timeUpdate', 4500);
  assert.equal(p.subtitle, '');
  n.completeSeek(4500, 4200);
  assert.equal(p.subtitle, 'New');
  assert.equal(textOf(window), 'New');
  n.seek = () => { throw Error('refused'); };
  p.controller.seek(1000);
  assert.equal(textOf(window), 'New');
  assert.equal(p.message, 'play_error');
});
test('a synchronously acknowledged native cue is not cleared after seek returns', async () => {
  const p = await page(), n = nativePlayers[0];
  await p.controller.selectSubtitle('native:12');
  const window = await pip(p);
  n.seek = ms => { n.completeSeek(ms, 1700); n.emit('subtitleUpdate', cue); };
  p.controller.seek(1600);
  assert.equal(textOf(window), '设备字幕');
  assert.equal(p.subtitle, '设备字幕');
});
test('subtitles off clears page and PiP immediately without muting or pausing audio', async () => {
  const p = await page(); await serverCue(p); const window = await pip(p); await p.controller.selectSubtitle('');
  assert.equal(textOf(window), ''); assert.equal(p.subtitle, ''); nativePlayers[0].emit('timeUpdate', 4500);
  assert.equal(textOf(window), ''); assert.equal(nativePlayers[0].state, 'playing'); assert.ok(nativePlayers[0].selected.includes(5));
});
test('native subtitle events obey start/expiry boundaries in PiP including offline playback', async () => {
  const file = path.join(directory, 'offline.mp4'); fs.writeFileSync(file, 'sample-fixture');
  const item = Object.assign(route(), { offline: true, filePath: file, url: 'file://' + file });
  const p = await page(item); assert.ok(p.subtitles.every(t => !t.remote)); assert.ok(nativePlayers[0].fd);
  await p.controller.selectSubtitle('native:12'); const window = await pip(p);
  nativePlayers[0].emit('subtitleUpdate', cue); assert.equal(textOf(window), '');
  nativePlayers[0].emit('timeUpdate', 1000); assert.equal(textOf(window), '设备字幕');
  nativePlayers[0].emit('timeUpdate', 3000); assert.equal(textOf(window), '');
});
test('seeking a native subtitle clears stale text in both views', async () => {
  const p = await page(); await p.controller.selectSubtitle('native:12'); nativePlayers[0].emit('timeUpdate', 1500); nativePlayers[0].emit('subtitleUpdate', cue);
  const window = await pip(p); p.controller.seek(1700); assert.equal(textOf(window), ''); assert.equal(p.subtitle, '');
});
test('switching to native subtitle replaces server text only when native cue arrives', async () => {
  const p = await page(); await serverCue(p); const window = await pip(p); await p.controller.selectSubtitle('native:12'); assert.equal(textOf(window), '');
  nativePlayers[0].emit('subtitleUpdate', cue); assert.equal(textOf(window), '设备字幕'); assert.equal(textOf(window), p.subtitle);
});
test('failed or pending subtitle replacement preserves the prior cue in PiP', async () => {
  let calls = 0; const wait = deferred(); const p = await page(route(), async () => ++calls === 1 ? srt : wait.promise);
  await serverCue(p); const window = await pip(p); const replacement = p.controller.selectSubtitle('server:21'); await settle();
  assert.equal(textOf(window), '你好 & hello\n第二行'); wait.resolve('<html>error</html>'); await replacement;
  assert.equal(textOf(window), '你好 & hello\n第二行'); assert.equal(p.subtitleKey, 'server:20'); assert.equal(p.message, 'subtitle_failed');
});
test('off during a pending subtitle fetch prevents its late cue from appearing', async () => {
  const wait = deferred(); const p = await page(route(), () => wait.promise); const window = await pip(p);
  const pending = p.controller.selectSubtitle('server:20'); await settle(); await p.controller.selectSubtitle(''); wait.resolve(srt); await pending;
  nativePlayers[0].emit('timeUpdate', 1500); assert.equal(textOf(window), ''); assert.equal(p.subtitleKey, '');
});
test('identical time updates do not rebuild or repeatedly update a subtitle node', async () => {
  const p = await page(); await serverCue(p); const window = await pip(p), node = window.captionNode.builderNode;
  const updates = node.updates.length; for (let i = 0; i < 30; i++) nativePlayers[0].emit('timeUpdate', 1600 + i);
  assert.equal(node.updates.length, updates); assert.equal(sdk.nodes.length, 1);
});
test('same active paragraph spans do not refresh the PiP node on every clock tick', async () => {
  const raw = '1\n00:00:01,000 --> 00:00:03,000\n<p style="text-align:end">same</p>\n';
  const p = await page(route(), async () => raw); await serverCue(p);
  const window = await pip(p), node = window.captionNode.builderNode, updates = node.updates.length;
  assert.deepEqual(JSON.parse(JSON.stringify(node.params.paragraphs)), [{ start: 0, end: 5, kind: 'end' }]);
  for (let i = 0; i < 30; i++) nativePlayers[0].emit('timeUpdate', 1600 + i);
  assert.equal(node.updates.length, updates); assert.equal(sdk.nodes.length, 1);
});
test('new PiP container builds its node in its own UIContext and disposes the old node', () => {
  const { c } = caption(); c.setText('中文'); const first = c.makeNode(sdk.uiContext()).builderNode;
  const context = sdk.uiContext(), second = c.makeNode(context).builderNode; c.setText('更新');
  assert.equal(first.disposed, 1); assert.equal(second.context, context); assert.equal(second.params.text, '更新'); assert.equal(context.scoped, 1);
});
test('resize adapts font/line limit and rejects invalid dimensions without losing subtitle', () => {
  const { c } = caption(); c.setText('one\ntwo\nthree'); const node = c.makeNode(sdk.uiContext()).builderNode;
  c.aboutToResize({ width: 160, height: 90 }); assert.equal(node.params.fontSize, 10); assert.ok(node.params.maxLines >= 1 && node.params.maxLines <= 4);
  const small = { ...node.params }; c.aboutToResize({ width: NaN, height: 90 }); c.aboutToResize({ width: 0, height: -1 }); assert.deepEqual(node.params, small);
  c.aboutToResize({ width: 900, height: 600 }); assert.equal(node.params.fontSize, 18); assert.equal(node.params.maxLines, 4); assert.equal(node.params.text, 'one\ntwo\nthree');
});
test('container disappearance frees node; rebuilding seeds the latest cached text', () => {
  const { c } = caption(); c.setText('A'); const first = c.makeNode(sdk.uiContext()).builderNode; c.aboutToDisappear(); c.setText('B');
  assert.equal(first.disposed, 1); const second = c.makeNode(sdk.uiContext()).builderNode; assert.equal(second.params.text, 'B');
});
test('terminal caption disposal is idempotent and rejects late text or node creation', () => {
  const { c } = caption(); c.setText('A'); const node = c.makeNode(sdk.uiContext()).builderNode; c.dispose(); c.dispose(); c.setText('late');
  assert.equal(node.disposed, 1); assert.equal(node.params.text, ''); assert.equal(c.makeNode(sdk.uiContext()), null); assert.equal(c.isReleased, true);
});
test('PiP restore and re-entry free the old node and seed the current foreground cue', async () => {
  const p = await page(); await serverCue(p); const window = await pip(p), first = window.captionNode.builderNode;
  p.onPageHide(); await window.emit('stateChange', 5); await p.system.stopPiP(); await settle();
  assert.equal(first.disposed, 1); assert.equal(p.subtitle, '你好 & hello\n第二行'); nativePlayers[0].emit('timeUpdate', 4500);
  await p.system.startPiP(); assert.equal(window.captionNode.builderNode.params.text, 'Second'); assert.equal(sdk.windows.length, 1); assert.equal(nativePlayers.length, 1);
});
test('subtitle changes during async PiP creation are applied to the newly mounted node', async () => {
  const p = await page(); await serverCue(p); const wait = deferred(); sdk.createPiPWait = wait.promise;
  const starting = p.system.startPiP(); await settle(); nativePlayers[0].emit('timeUpdate', 4500); wait.resolve(); await starting;
  assert.equal(textOf(sdk.windows[0]), 'Second');
});
test('exit during PiP creation prevents any late subtitle node or text resurrection', async () => {
  const p = await page(); await serverCue(p); const owner = p.system, wait = deferred(); sdk.createPiPWait = wait.promise;
  const starting = owner.startPiP(); await settle(); p.aboutToDisappear(); wait.resolve(); await starting; await owner.dispose();
  const c = sdk.windows[0].config.customUIController; owner.updateSubtitle('late'); assert.equal(c.makeNode(sdk.uiContext()), null); assert.equal(sdk.nodes.length, 0);
});
test('exit during PiP start rejects its late makeNode callback', async () => {
  const p = await page(); await serverCue(p); const owner = p.system, wait = deferred(); sdk.startPiPWait = wait.promise;
  const starting = owner.startPiP(); await settle(); p.aboutToDisappear(); wait.resolve(); await starting; await owner.dispose();
  assert.equal(sdk.windows[0].captionNode, null); assert.equal(sdk.nodes.length, 0); assert.equal(sdk.windows[0].stopped, 1);
});
test('media source change clears PiP caption and ignores old native subtitle callbacks', async () => {
  const p = await page(); await p.controller.selectSubtitle('native:12'); nativePlayers[0].emit('timeUpdate', 1500); nativePlayers[0].emit('subtitleUpdate', cue);
  const window = await pip(p), old = nativePlayers[0], original = AppService.playback; AppService.playback = async () => route(episode('e1', 1, 1), 'source-b');
  try {
    assert.equal(textOf(window), '设备字幕'); assert.equal(p.reportCurrent(), true);
    await p.source(1); await settle(); assert.equal(textOf(window), ''); old.emit('subtitleUpdate', { ...cue, text: '旧字幕' }); assert.equal(textOf(window), '');
    assert.equal(p.route.mediaSourceId, 'source-b'); assert.equal(p.subtitleKey, '');
  } finally { AppService.playback = original; }
});
test('authorized PiP auto-next clears old subtitle and keeps the same overlay/window', async () => {
  const p = await page(); await serverCue(p); const window = await pip(p), original = AppService.nextPlayback;
  AppService.nextPlayback = async () => route(episode('e2', 1, 2));
  try { p.onPageHide(); nativePlayers[0].change('completed'); await settle(); assert.equal(p.route.item.Id, 'e2');
    assert.equal(textOf(window), ''); assert.equal(p.subtitleKey, ''); assert.equal(sdk.windows.length, 1);
    await serverCue(p); assert.equal(textOf(window), '你好 & hello\n第二行');
  } finally { AppService.nextPlayback = original; }
});
test('terminal episode clears long cue; late native events cannot restore it', async () => {
  const p = await page(); p.autoNext = false; await p.controller.selectSubtitle('native:12'); nativePlayers[0].emit('timeUpdate', 1500);
  nativePlayers[0].emit('subtitleUpdate', { ...cue, duration: 100000 }); const window = await pip(p);
  nativePlayers[0].change('completed'); await settle(); assert.equal(textOf(window), '');
  nativePlayers[0].emit('subtitleUpdate', { text: 'late', startTime: 60000, duration: 10000 }); nativePlayers[0].emit('timeUpdate', 60000); assert.equal(textOf(window), '');
});
test('native error clears both subtitles and prevents late events repainting them', async () => {
  const p = await page(); await serverCue(p); const window = await pip(p); nativePlayers[0].emit('error', new Error('decode failed'));
  assert.equal(textOf(window), ''); assert.equal(p.subtitle, ''); nativePlayers[0].emit('timeUpdate', 1500); assert.equal(textOf(window), '');
});
test('BuilderNode build failure is visible, cleans up, and re-entry can recover', async () => {
  const p = await page(); await serverCue(p); sdk.failNodeBuild = true; const window = await pip(p);
  assert.equal(window.captionNode, null); assert.equal(p.message, 'pip_subtitle_failed'); assert.equal(sdk.nodes[0].disposed, 1);
  sdk.failNodeBuild = false; await p.system.stopPiP(); await p.system.startPiP(); assert.equal(textOf(window), '你好 & hello\n第二行');
});
test('caption update failure reports once, leaves playback running, and a later update recovers', async () => {
  const p = await page(); await serverCue(p); const window = await pip(p), errors = [], original = p.system.view.error;
  p.system.view.error = message => { errors.push(message); original(message); }; sdk.failNodeUpdate = true;
  nativePlayers[0].emit('timeUpdate', 4500); assert.equal(p.message, 'pip_subtitle_failed'); assert.equal(nativePlayers[0].state, 'playing');
  nativePlayers[0].emit('timeUpdate', 3500); assert.deepEqual(errors, ['pip_subtitle_failed']);
  sdk.failNodeUpdate = false; nativePlayers[0].emit('timeUpdate', 1500); assert.equal(textOf(window), '你好 & hello\n第二行');
});
test('a paused subtitle-off survives one failed PiP redraw without waiting for a time update', async () => {
  const p = await page(); await serverCue(p); const win = await pip(p); await p.system.pause();
  const node = win.captionNode.builderNode, update = node.update.bind(node);
  let attempts = 0;
  node.update = params => { if (++attempts === 1) throw new Error('lost update'); update(params); };
  await p.controller.selectSubtitle('');
  assert.equal(p.subtitle, ''); assert.equal(p.message, 'pip_subtitle_failed');
  await new Promise(resolve => setTimeout(resolve, 0));
  assert.equal(textOf(win), ''); assert.equal(attempts, 2); assert.equal(nativePlayers[0].state, 'paused');
});
function withRedrawQueue(run) {
  const schedule = global.setTimeout, cancel = global.clearTimeout, pending = new Map();
  let id = 0;
  global.setTimeout = fn => { pending.set(++id, fn); return id; };
  global.clearTimeout = key => pending.delete(key);
  try {
    run(pending, () => {
      assert.equal(pending.size, 1);
      const [key, callback] = pending.entries().next().value;
      pending.delete(key); callback();
    });
  } finally { global.setTimeout = schedule; global.clearTimeout = cancel; }
}
test('PiP retries a failed resize once with current caption geometry and no new cue', () => {
  const { c, errors } = caption(); c.setText('字幕'); const node = c.makeNode(sdk.uiContext()).builderNode;
  withRedrawQueue((pending, flush) => {
    sdk.failNodeUpdate = true; c.aboutToResize({ width: 360, height: 180 });
    sdk.failNodeUpdate = false; flush();
    assert.equal(node.params.text, '字幕'); assert.equal(node.params.width, 360); assert.equal(node.params.height, 180);
    assert.equal(pending.size, 0); assert.equal(errors.length, 1);
    c.aboutToResize({ width: 360, height: 180 }); assert.equal(node.updates.length, 1);
  });
});
test('persistent PiP failures stop after one retry and recover on the next change', () => {
  const { c, errors } = caption(); const context = sdk.uiContext(), node = c.makeNode(context).builderNode;
  withRedrawQueue((pending, flush) => {
    sdk.failNodeUpdate = true; c.setText('A'); flush();
    assert.equal(context.scoped, 2); assert.equal(pending.size, 0); assert.equal(errors.length, 1);
    sdk.failNodeUpdate = false; c.setText('B'); assert.equal(node.params.text, 'B');
    sdk.failNodeUpdate = true; c.setText('C'); sdk.failNodeUpdate = false; flush();
    assert.equal(errors.length, 2); assert.equal(node.params.text, 'C');
  });
});
for (const action of ['replace', 'detach', 'dispose', 'rebuild']) {
  test('a queued PiP redraw cannot target an obsolete node or caption after ' + action, () => {
    const { c } = caption(); const first = c.makeNode(sdk.uiContext()).builderNode;
    withRedrawQueue(pending => {
      sdk.failNodeUpdate = true; c.setText('old'); sdk.failNodeUpdate = false;
      assert.equal(pending.size, 1); const late = pending.values().next().value;
      if (action === 'replace') c.setText('new');
      if (action === 'detach') c.aboutToDisappear();
      if (action === 'dispose') c.dispose();
      const second = action === 'rebuild' ? c.makeNode(sdk.uiContext()).builderNode : undefined;
      assert.equal(pending.size, 0);
      const count = first.context.scoped; late();
      assert.equal(first.context.scoped, count); assert.equal(pending.size, 0);
      if (second) { assert.equal(second.params.text, 'old'); assert.equal(second.updates.length, 0); }
      if (action === 'replace') assert.equal(first.params.text, 'new');
    });
  });
}
test('late PiP redraws cannot expose an old bitmap or displace a newer queued frame', () => {
  const { c } = caption(); c.aboutToResize({ width: 320, height: 180 });
  const node = c.makeNode(sdk.uiContext()).builderNode;
  const frame = { bitmap: {}, canvasWidth: 640, canvasHeight: 360, left: 12, top: 20, width: 160, height: 28 };
  withRedrawQueue((pending, flush) => {
    sdk.failNodeUpdate = true; c.setFrame(frame); const late = pending.values().next().value;
    const next = { ...frame, bitmap: {}, top: 40 }; c.setFrame(next); sdk.failNodeUpdate = false;
    late(); assert.equal(node.updates.length, 0); flush();
    assert.equal(node.params.frame, next); assert.equal(node.params.bounds.top, 20);
    sdk.failNodeUpdate = true; c.setFrame(undefined); sdk.failNodeUpdate = false; flush();
    assert.equal(node.params.frame, undefined); assert.equal(node.params.bounds, undefined);
  });
});
test('failed disposal keeps the detached node for cleanup only', () => {
  const { c } = caption(); const first = c.makeNode(sdk.uiContext()).builderNode;
  withRedrawQueue(pending => {
    sdk.failNodeUpdate = true; c.setText('pending'); sdk.failNodeUpdate = false;
    sdk.failNodeDispose = true; c.aboutToDisappear(); sdk.failNodeDispose = false;
    assert.equal(pending.size, 0); assert.equal(c.isReleased, false);
    c.setText('latest'); assert.equal(first.updates.length, 0);
    const second = c.makeNode(sdk.uiContext()).builderNode;
    assert.equal(first.disposed, 1); assert.equal(second.params.text, 'latest');
  });
});
test('subtitle node release failure retains owner and retries cleanup successfully', async () => {
  const p = await page(); await serverCue(p); const window = await pip(p), owner = p.system, node = window.captionNode.builderNode;
  sdk.failNodeDispose = true; await owner.dispose(); assert.equal(SystemPlayback.current, owner); assert.equal(p.message, 'pip_subtitle_failed');
  sdk.failNodeDispose = false; await owner.dispose(); assert.equal(node.disposed, 1); assert.equal(SystemPlayback.current, undefined);
});
test('PiP caption text never enters AVSession metadata or launch parameters', async () => {
  const p = await page(); const window = await pip(p); p.system.updateSubtitle('私密字幕 api_key=do-not-share');
  assert.equal(textOf(window), '私密字幕 api_key=do-not-share'); assert.ok(!JSON.stringify(sdk.sessions[0].metadata).includes('私密字幕'));
  assert.ok(!JSON.stringify(sdk.want).includes('do-not-share'));
});
test('pause/restore retains current caption and close rejects late native events', async () => {
  const p = await page(); await serverCue(p); const window = await pip(p), owner = p.system, old = nativePlayers[0];
  await owner.pause(); assert.equal(textOf(window), p.subtitle); p.aboutToDisappear(); await owner.dispose();
  old.emit('subtitleUpdate', cue); old.emit('timeUpdate', 1500); assert.equal(window.captionNode.builderNode.params.text, ''); assert.equal(window.captionNode.builderNode.disposed, 1);
});
test('positioned SRT keeps page/PiP cue identity, same-text moves, mixed flow and off cleanup', async () => {
  const raw = '1\n00:00 --> 00:02\n{\\an7}<b>same</b>\n\n2\n00:02 --> 00:04\n{\\an3}<b>same</b>\n\n3\n00:00 --> 00:04\nFLOW\n';
  const p = await page(route(), async () => raw); await serverCue(p, 1000); const window = await pip(p);
  assert.equal(p.subtitle, 'FLOW'); assert.equal(p.positionedSubtitles[0].alignment, 7);
  assert.equal(window.captionNode.builderNode.params.text, 'FLOW');
  assert.strictEqual(window.captionNode.builderNode.params.positioned[0], p.positionedSubtitles[0]);
  nativePlayers[0].emit('timeUpdate', 2500);
  assert.equal(p.positionedSubtitles[0].text, 'same'); assert.equal(window.captionNode.builderNode.params.positioned[0].alignment, 3);
  await p.system.stopPiP(); await p.system.startPiP(); assert.equal(window.captionNode.builderNode.params.positioned[0].alignment, 3);
  await p.controller.selectSubtitle(''); assert.equal(p.positionedSubtitles.length, 0);
  assert.equal(window.captionNode.builderNode.params.positioned.length, 0); assert.equal(p.subtitle, '');
});
test('relative subtitle size survives the full page/system/PiP publication and same-text boundary', async () => {
  const raw='1\n00:00 --> 00:02\n<big>same</big>\n\n2\n00:02 --> 00:04\n<small>same</small>\n';
  const p=await page(route(),async()=>raw);await serverCue(p,1000);const window=await pip(p);
  assert.equal(p.subtitleRuns[0].sizeScale,1.25);assert.equal(window.captionNode.builderNode.params.runs[0].sizeScale,1.25);
  nativePlayers[0].emit('timeUpdate',2500);assert.equal(p.subtitle,'same');assert.equal(window.captionNode.builderNode.params.runs[0].sizeScale,.8);
  await p.system.stopPiP();await p.system.startPiP();assert.equal(window.captionNode.builderNode.params.runs[0].sizeScale,.8);
  await p.controller.selectSubtitle('');assert.equal(window.captionNode.builderNode.params.runs.length,0);
});
test('script and dual decorations survive page/system/PiP same-text updates and explicit cleanup', async () => {
  const raw='1\n00:00 --> 00:02\n<s><u><sup>same</sup></u></s>\n\n2\n00:02 --> 00:04\n<sub>same</sub>\n';
  const p=await page(route(),async()=>raw);await serverCue(p,1000);const window=await pip(p);
  assert.ok(p.subtitleRuns[0].strike&&p.subtitleRuns[0].underline);assert.equal(window.captionNode.builderNode.params.runs[0].baselines[0].direction,1);
  nativePlayers[0].emit('timeUpdate',2500);assert.equal(p.subtitle,'same');assert.equal(window.captionNode.builderNode.params.runs[0].baselines[0].direction,-1);assert.equal(window.captionNode.builderNode.params.runs[0].strike,false);
  await p.system.stopPiP();await p.system.startPiP();assert.equal(window.captionNode.builderNode.params.runs[0].baselines[0].direction,-1);
  await p.controller.selectSubtitle('');assert.equal(window.captionNode.builderNode.params.runs.length,0);
});
function windowCues() {
  const { parseWebVtt } = load('utils/WebVtt.ts');
  const { subtitleContentAt } = load('utils/Playback.ts');
  const document = 'WEBVTT\n\n00:00.000 --> 00:04.000 position:50%,center align:start\nABC\nשלום\n\n' +
    '00:00.000 --> 00:04.000 line:0 position:50%,center align:end\nhello\n\n';
  return subtitleContentAt(parseWebVtt(document), 1000).positioned;
}
function viewport(params) { return [params.inset, params.width, params.height]; }
test('PiP reserves the rounded corners for the entire WebVTT track without rewriting the cues', () => {
  const { c } = caption(), cues = windowCues(), original = JSON.stringify(cues);
  assert.equal(cues.length, 2);
  c.setText('', [], cues); c.aboutToResize({ width: 195, height: 110 });
  const { params } = c.makeNode(sdk.uiContext()).builderNode;
  assert.deepEqual(viewport(params), [5.5, 184, 99]);
  assert.equal(params.fontSize, 10); assert.strictEqual(params.positioned, cues);
  assert.equal(JSON.stringify(cues), original);
});
test('paused WebVTT keeps one inset through resize, detachment and another window', () => {
  const { c } = caption(); c.setText('', [], windowCues());
  const node = c.makeNode(sdk.uiContext()).builderNode;
  assert.deepEqual(viewport(node.params), [0, 0, 0]);
  c.aboutToResize({ width: 320, height: 180 });
  assert.deepEqual(viewport(node.params), [9, 302, 162]);
  c.aboutToResize({ width: 110, height: 110 });
  assert.deepEqual(viewport(node.params), [5.5, 99, 99]);
  c.aboutToDisappear();
  const other = c.makeNode(sdk.uiContext()).builderNode;
  assert.deepEqual(viewport(other.params), [5.5, 99, 99]);
  c.aboutToResize({ width: 110, height: 180 });
  assert.deepEqual(viewport(other.params), [5.5, 99, 169]);
  c.aboutToResize({ width: 360, height: 360 });
  assert.deepEqual(viewport(other.params), [18, 324, 324]);
});
test('tiny PiP dimensions bound both axes and invalid resizes keep the preceding geometry', () => {
  const { c } = caption(); c.setText('', [], windowCues());
  const node = c.makeNode(sdk.uiContext()).builderNode;
  for (const [width, height] of [[1, 5], [9, 1], [12, 12], [48, 90], [90, 48]]) {
    c.aboutToResize({ width, height });
    const p = node.params;
    assert.ok(p.inset > 0 && p.inset < Math.min(width, height) / 2 && p.width > 0 && p.height > 0);
    assert.equal(p.width + 2 * p.inset, width);
    assert.equal(p.height + 2 * p.inset, height);
    c.aboutToResize({ width: Infinity, height: 120 });
    assert.strictEqual(node.params, p);
  }
});
test('switching away from WebVTT restores SRT and plain layout and leaves the ASS surface intact', () => {
  const { c } = caption(), cues = windowCues();
  const { parseSubtitles, subtitleContentAt } = load('utils/Playback.ts');
  const srtCues = subtitleContentAt(parseSubtitles('1\n00:00 --> 00:10\n{\\an7}TOP\n'), 1000).positioned;
  assert.equal(srtCues.length, 1);
  c.aboutToResize({ width: 320, height: 180 });
  const node = c.makeNode(sdk.uiContext()).builderNode;
  c.setText('', [], cues);
  assert.deepEqual(viewport(node.params), [9, 302, 162]);
  c.setText('', [], srtCues);
  assert.deepEqual(viewport(node.params), [0, 320, 180]);
  c.setText('plain'); assert.deepEqual(viewport(node.params), [0, 320, 180]);
  c.setText('', [], cues); c.setText('');
  c.setFrame({ bitmap: {}, canvasWidth: 640, canvasHeight: 360, left: 12, top: 20, width: 160, height: 28 });
  assert.deepEqual(viewport(node.params), [0, 320, 180]);
  assert.equal(node.params.bounds.left, 6); assert.equal(node.params.bounds.top, 10);
});
test('a pending PiP redraw recomputes the latest safe viewport only once', () => {
  const { c } = caption(); c.setText('', [], windowCues());
  const node = c.makeNode(sdk.uiContext()).builderNode;
  withRedrawQueue((pending, flush) => {
    sdk.failNodeUpdate = true; c.aboutToResize({ width: 320, height: 180 });
    c.aboutToResize({ width: 195, height: 110 });
    assert.equal(pending.size, 1);
    sdk.failNodeUpdate = false; flush();
    assert.deepEqual(viewport(node.params), [5.5, 184, 99]);
    assert.equal(node.updates.length, 1);
  });
});
(async () => {
  for (const [name, fn] of tests) {
    h.reset(); owners.length = 0; captions.length = 0; SystemPlayback.current = undefined;
    try { await fn(); await settle(); console.log('PASS ' + name); }
    finally { sdk.failNodeDispose = false; for (const c of captions) c.dispose(); for (const s of owners) await s.dispose(); await settle(); }
  }
  console.log(`${tests.length} PiP subtitle regression tests passed. Node fixtures do not prove PiP pixels, readability or native controls.`);
})().catch(e => { console.error(e); process.exitCode = 1; });
