// Independent Media3 1.2.1/Android reference identities; actual product preference/store/player code.
const assert = require('node:assert/strict'), fs = require('node:fs');
const h = require('./player-regression.test.cjs');
const reference = require('./fixtures/media-language-aliases-android.json');
const { normalizeLanguage, preferredTrack, canonicalPreferences } = h.load('utils/PlaybackPreferences.ts');
const { PlaybackPreferenceStore } = h.load('service/PlaybackPreferenceStore.ets');
const { PlaybackController } = h.load('service/PlaybackController.ets');
const tests = [], test = (name, run) => tests.push([name, run]);
const pref = (audio = '', subtitle = '', off = false) => ({ version: 1, audioLanguage: audio, subtitleLanguage: subtitle, subtitlesOff: off });
const choice = (key, language) => ({ key, index: Number(key.split(':')[1]), type: 0, label: 'Title does not determine language', language, remote: false });
const context = { filesDir: h.directory };
test('Welsh preference selects a real cym track instead of retaining the unrelated default', () => {
  assert.equal(preferredTrack([choice('native:5', 'eng'), choice('native:8', 'cym')], 'wel', 'native:5'), 'native:8');
});
test('reference retains all fixed phone choices and actual Android output rather than product constants', () => {
  assert.equal(reference.fixedAndroid, '225fba7cb5ad68865986a96e4b62d883c1d987a0');
  assert.equal(reference.media3, '1.2.1'); assert.equal(reference.androidApi, 34);
  assert.equal(reference.fixedOptions.length, 185); assert.equal(reference.fixedOptions[0], 'null');
  assert.equal(reference.aliases.length, 628); assert.equal(reference.expanded.length, 1884); assert.equal(reference.legacy.length, 27);
});
for (const group of ['aliases', 'expanded', 'legacy', 'probes', 'optionIdentities']) {
  for (const [input, identity, prior] of reference[group]) {
    test(`${group}: ${input} keeps saved spelling and matches the independent identity ${identity}`, () => {
      assert.equal(normalizeLanguage(input), prior, 'persisted normalization must not be replaced by matching identity');
      const wanted = preferredTrack([choice('native:42', identity)], input, 'native:5');
      assert.equal(wanted, prior ? 'native:42' : undefined);
      // Metadata and the preference can use either identity, including native ISO3 metadata.
      if (prior) assert.equal(preferredTrack([choice('native:43', input)], identity, 'native:5'), 'native:43');
    });
  }
}
test('all184 actual language options match without treating the None sentinel as a language', () => {
  const outputs = new Map(reference.optionIdentities.map(([input, identity]) => [input, identity]));
  for (const input of reference.fixedOptions.slice(1)) {
    assert.ok(outputs.has(input), input);
    assert.equal(preferredTrack([choice('native:9', outputs.get(input))], input, ''), 'native:9', input);
  }
  assert.equal(preferredTrack([choice('native:9', 'en')], '', ''), undefined);
  assert.equal(preferredTrack([choice('native:9', 'en')], 'null', ''), undefined);
});
test('specific Norwegian identities beat family fallbacks and preserve current selection only on ties', () => {
  const tracks = [choice('native:1', 'nor'), choice('native:2', 'nob'), choice('native:3', 'nno'), choice('native:4', 'nb')];
  assert.equal(preferredTrack(tracks, 'nn', 'native:2'), 'native:3');
  assert.equal(preferredTrack(tracks, 'nob', 'native:4'), 'native:4');
  assert.equal(preferredTrack(tracks, 'no', 'native:3'), 'native:1');
  assert.equal(preferredTrack(tracks.slice(0, 1).concat(tracks.slice(2, 3)), 'nb', ''), 'native:1');
});
test('Serbo-Croatian identity expansion retains explicit script rejection and exact track preference', () => {
  const tracks = [choice('native:1', 'hrv-Latn'), choice('native:2', 'srp-Cyrl'), choice('native:3', 'bs-Latn')];
  assert.equal(preferredTrack(tracks, 'sr-Cyrl', 'native:1'), 'native:2');
  assert.equal(preferredTrack(tracks.slice(0, 1), 'sr-Cyrl', ''), undefined);
  assert.equal(preferredTrack(tracks, 'bos-Latn', 'native:1'), 'native:3');
});
test('Indonesian and Chinese extlangs select exact identities before their broader family', () => {
  assert.equal(preferredTrack([choice('native:1', 'msa'), choice('native:2', 'ind')], 'in', 'native:1'), 'native:2');
  assert.equal(preferredTrack([choice('native:1', 'ind'), choice('native:2', 'msa')], 'ms', 'native:1'), 'native:2');
  const chinese = [choice('native:1', 'zh-Hans'), choice('native:2', 'cmn-Hant'), choice('native:3', 'nan-Hant')];
  assert.equal(preferredTrack(chinese, 'zh-guoyu-Hant', 'native:1'), 'native:2');
  assert.equal(preferredTrack(chinese, 'zh-min-nan-Hant', 'native:2'), 'native:3');
  assert.equal(preferredTrack(chinese.slice(0, 1), 'cmn-Hant', ''), undefined);
});
test('unknown codes, distinct fixed Media3 identities, bad metadata and bounds retain previous admission', () => {
  for (const code of ['fil', 'tl', 'tgl']) {
    const tracks = ['fil', 'tl', 'tgl'].map((language, index) => choice('native:' + index, language));
    assert.equal(preferredTrack(tracks, code, ''), 'native:' + ['fil', 'tl', 'tgl'].indexOf(code));
  }
  assert.equal(preferredTrack([choice('native:4', 'qaa-XX')], 'qaa-XX', ''), 'native:4');
  for (const bad of ['und', 'mul', 'zxx', 'i-lux', 'qaa-x-test', '中文', 'English', 'wel--GB', 'a', 'a'.repeat(64)]) {
    assert.equal(preferredTrack([choice('native:4', 'cy')], bad, ''), undefined, bad);
  }
  for (const language of [undefined, null, 42, {}, 'English']) {
    assert.equal(preferredTrack([choice('native:4', language)], 'wel', ''), undefined);
  }
});
test('legacy saved aliases load without rewriting disk and save retains existing global schema', async () => {
  const api = h.preferencesPlatform.api, native = await api.getPreferences(context, { name: 'playback_languages' });
  const original = JSON.stringify(pref('wel', 'nob')); await native.put('settings_v1', original); await native.flush();
  const before = fs.readFileSync(native.filename, 'utf8'), s = new PlaybackPreferenceStore(); await s.load(context);
  assert.deepEqual(s.snapshot(), pref('wel', 'nob')); assert.equal(fs.readFileSync(native.filename, 'utf8'), before);
  assert.equal(preferredTrack([choice('native:8', 'cym')], s.snapshot().audioLanguage, ''), 'native:8');
  await s.save(s.snapshot()); assert.equal(native.values.settings_v1, original);
  assert.deepEqual(canonicalPreferences(pref('IND', 'IW')), pref('id', 'iw'));
});
async function playing(value, tracks, route = h.route(), subtitle = async () => '1\n00:00:00,000 --> 00:00:03,000\nWelsh cue') {
  const { c: original, values } = h.rig({ subtitle });
  const c = new PlaybackController(original.client, original.view, () => value), n = new h.NativePlayer(tracks);
  n.selected = [5]; h.nativeQueue.push(n); await c.open(route, 'surface'); await h.settle();
  return { c, n, values };
}
test('real controller applies alias audio and server subtitle identities using distinct native/server indices', async () => {
  const route = h.route(); route.sources = [{ Id: route.mediaSourceId, MediaStreams: [{ Type: 'Subtitle', Index: 29, Codec: 'srt', Language: 'cy' }] }];
  const p = await playing(pref('wel', 'cym'), [{ track_index: 5, track_type: 0, language: 'eng' }, { track_index: 8, track_type: 0, language: 'cym' }], route);
  try { assert.equal(p.values.audioKey, 'native:8'); assert.equal(p.values.subtitleKey, 'server:29'); assert.ok(p.n.calls.some(c => c[0] === 'select' && c[1] === 8)); }
  finally { await p.c.close(); }
});
test('offline native aliases apply without any HTTP extraction and always-off still wins', async () => {
  const path = h.directory + '/alias-offline.media'; fs.writeFileSync(path, 'isolated native fixture');
  const route = Object.assign(h.route(), { offline: true, filePath: path }); let requests = 0;
  const p = await playing(pref('wel', 'nob', true), [{ track_index: 5, track_type: 0, language: 'eng' }, { track_index: 8, track_type: 0, language: 'cym' }, { track_index: 12, track_type: 2, language: 'nb' }], route, async () => { requests++; throw Error('unexpected HTTP'); });
  try { assert.equal(p.values.audioKey, 'native:8'); assert.equal(p.values.subtitleKey, ''); assert.equal(requests, 0); }
  finally { await p.c.close(); }
});
test('automatic alias matching does not undo a manual subtitle-off choice on a later source', async () => {
  const value = pref('wel', 'nob');
  const p = await playing(value, [{ track_index: 5, track_type: 0, language: 'eng' }, { track_index: 8, track_type: 0, language: 'cym' }, { track_index: 12, track_type: 2, language: 'nb' }]);
  try {
    assert.equal(p.values.subtitleKey, 'native:12'); await p.c.selectSubtitle('');
    const next = new h.NativePlayer([{ track_index: 31, track_type: 0, language: 'cy' }, { track_index: 33, track_type: 2, language: 'nob' }]); next.selected = [];
    h.nativeQueue.push(next); await p.c.open(h.route(h.episode('next', 1, 2)), 'surface'); await h.settle();
    assert.equal(p.values.audioKey, 'native:31'); assert.equal(p.values.subtitleKey, ''); assert.deepEqual(value, pref('wel', 'nob'));
  } finally { await p.c.close(); }
});
test('native track failure preserves the previous selection and playback error contract', async () => {
  const { c: original, values } = h.rig(), c = new PlaybackController(original.client, original.view, () => pref('wel'));
  const n = new h.NativePlayer([{ track_index: 5, track_type: 0, language: 'eng' }, { track_index: 8, track_type: 0, language: 'cy' }]); n.failSelect = true;
  h.nativeQueue.push(n); await c.open(h.route(), 'surface'); await h.settle();
  try { assert.equal(values.audioKey, 'native:5'); assert.ok(values.errors.includes('track_switch_failed')); assert.equal(n.state, 'playing'); }
  finally { await c.close(); }
});
if (require.main === module) (async () => {
  for (const [name, run] of tests) { h.reset(); await run(); console.log('PASS ' + name); }
  console.log(`${tests.length} media language alias regressions passed. Independent actual Android identities and explicit player/store fixtures do not prove native track selection or physical audio.`);
})().catch(error => { console.error(error); process.exitCode = 1; });
