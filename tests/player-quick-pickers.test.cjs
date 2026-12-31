// Real SDK rendering of the playback page with controlled playback/session callbacks.
const assert = require('node:assert/strict');
const { render, flat } = require('./brand-forms.test.cjs');
const h = require('./player-regression.test.cjs');
const tests = [], test = (name, run) => tests.push([name, run]);

function screen(extra = {}, scale = 1) {
  const calls = [];
  const controller = {
    setSpeed(rate) { calls.push(['speed', rate]); return true; },
    async selectAudio(key) { calls.push(['audio', key]); },
    async selectSubtitle(key) { calls.push(['subtitle', key]); }
  };
  const ui = render('Player', {
    alive: true, locked: false, visible: true, controlsVisible: true, immersive: true,
    state: 'paused', route: h.route(), duration: 60000, speed: 1.25,
    audio: [{ key: 'a', label: 'English' }, { key: 'b', label: 'English' }], audioKey: 'b',
    subtitles: [{ key: 'cc', label: '中文' }, { key: 'sdh', label: 'English SDH', remote: true }],
    subtitleKey: 'cc', controller, system: { sync(force) { calls.push(['sync', force]); } }, ...extra
  }, scale);
  const p = ui.view;
  let nodes = flat(ui.roots);
  function draw() {
    const old = new Set(flat(ui.roots));
    p.initialRender();
    nodes = flat(ui.roots).filter(n => !old.has(n));
  }
  const byId = id => nodes.find(n => n.attrs.id?.[0] === id);
  const action = id => {
    const n = byId(id);
    assert.ok(n, 'missing ' + id);
    return n.attrs.onClick[0];
  };
  const open = kind => { action('playerQuick-' + kind)(); draw(); assert.ok(byId('playerPicker')); };
  const row = i => action('playerChoice-' + i);
  return { calls, p, open, draw, byId, action, row, nodes: () => nodes };
}

for (const [w, height, scale, immersive] of [[320, 640, 2, false], [360, 740, 1, true], [760, 280, 2, true], [800, 380, 1, false]]) {
  test('direct choices at ' + w + 'vp and ' + scale + 'x keep a single surface', () => {
    const f = screen({ viewportWidth: w, viewportHeight: height, immersive }, scale);
    for (const [kind, label] of [['speed', 'player_playback_speed'], ['audio', 'audio_track'], ['subtitle', 'subtitle_track']]) {
      const b = f.byId('playerQuick-' + kind);
      assert.ok(b, 'missing direct ' + kind);
      assert.equal(b.attrs.width[0], 44); assert.equal(b.attrs.height[0], 44);
      assert.equal(b.attrs.accessibilityText[0], 'app.string.' + label);
    }
    f.open('audio');
    assert.equal(f.p.options, false);
    assert.equal(f.nodes().filter(n => n.type === 'XComponent').length, 1);
    const list = choices(f);
    assert.equal(list.attrs.layoutWeight[0], 1);
    assert.equal(list.args[0].initialIndex, 2);
    assert.equal(f.p.canGesture(), false);
  });
}

test('playback icon and accessibility action match the confirmed state when returning from a picker', () => {
  const f = screen({ state: 'playing' });
  f.open('audio');
  f.p.state = 'paused';
  f.action('playerPickerCancel')();
  for (const [state, icon, label] of [['paused', 'detail_play', 'play'], ['playing', 'player_pause', 'pause'],
    ['completed', 'detail_play', 'play']]) {
    f.p.state = state; f.draw();
    const toggle = f.byId('playerTransport-toggle');
    assert.equal(toggle.attrs.accessibilityText[0], 'app.string.' + label);
    const image = flat(toggle.children).find(n => n.type === 'Image');
    assert.equal(image.args[0], 'app.media.' + icon);
  }
});

function choices(f) {
  const list = flat(f.byId('playerPicker').children).find(n => n.type === 'List');
  assert.ok(list, 'indexed, scrollable choice list');
  return list;
}

for (const kind of ['audio', 'subtitle']) {
  test(kind + ' opens at the confirmed key among duplicate labels and follows a later selection', async () => {
    const tracks = Array.from({ length: 18 }, (_, i) => ({ key: 'key' + i, label: 'Same label', remote: kind === 'subtitle' }));
    const prop = kind === 'audio' ? 'audio' : 'subtitles';
    const key = kind + 'Key';
    const f = screen({ [prop]: tracks, [key]: 'key15', viewportHeight: 280, viewportWidth: 760,
      loadingSubtitle: kind === 'subtitle' ? 'key16' : '' }, 2);
    f.open(kind);
    const list = choices(f);
    assert.equal(list.args[0].initialIndex, 16);
    assert.equal(flat(list.children).filter(n => n.type === 'ListItem').length, 19);
    assert.equal(flat(f.byId('playerChoice-16').children).filter(n => n.type === 'Image').length, 1);
    assert.ok(f.byId('playerChoice-0')); assert.deepEqual(f.calls, []);
    f.action('playerPickerCancel')();
    f.p[key] = 'key17'; f.draw(); f.open(kind);
    assert.equal(choices(f).args[0].initialIndex, 18);
    f.row(15)(); await h.settle();
    assert.deepEqual(f.calls, [[kind, 'key14']]);
  });
  test(kind + ' opens on off when the previous track is no longer present', () => {
    const f = screen({ [kind + 'Key']: 'removed' }); f.open(kind);
    assert.equal(choices(f).args[0].initialIndex, 0);
    assert.equal(flat(f.byId('playerChoice-0').children).filter(n => n.type === 'Image').length, 1);
    assert.deepEqual(f.calls, []);
  });
}
test('speed picker starts at the last confirmed rate even on a short screen', () => {
  const f = screen({ speed: 2, viewportWidth: 760, viewportHeight: 280 }, 2);
  f.open('speed');
  assert.equal(choices(f).args[0].initialIndex, 6);
  assert.equal(flat(choices(f).children).filter(n => n.type === 'ListItem').length, 7);
  f.action('playerPickerCancel')(); assert.deepEqual(f.calls, []);
});
test('unlisted playback rate still shows the first choices without a false check', () => {
  const f = screen({ speed: 1.1 }); f.open('speed');
  assert.equal(choices(f).args[0].initialIndex, 0);
  assert.equal(flat(choices(f).children).filter(n => n.type === 'Image').length, 0);
  assert.deepEqual(f.calls, []);
});

test('all seven Android rates, actual selected row and session update', () => {
  const f = screen();
  f.open('speed');
  assert.deepEqual(Array.from(f.p.picker.values), ['0.5×', '0.75×', '1×', '1.25×', '1.5×', '1.75×', '2×']);
  assert.equal(f.p.picker.selected, 3);
  assert.notEqual(f.byId('playerChoice-3').attrs.backgroundColor[0], f.byId('playerChoice-4').attrs.backgroundColor[0]);
  const select = f.row(5);
  select(); select();
  assert.equal(f.p.picker, undefined);
  assert.equal(f.p.speed, 1.75);
  assert.deepEqual(f.calls, [['speed', 1.75], ['sync', true]]);
});
for (const kind of ['speed','audio','subtitle']) {
  test('playing fullscreen shows ' + kind + ' failure above the timeline until retry', () => {
    const f = screen({ state: 'playing', viewportWidth: 760, viewportHeight: 280 }, 2);
    f.p.setMessage('selection failed', kind);
    f.draw();
    const items = f.nodes();
    const notices = items.filter(n => n.type === 'Text' && n.args[0] === 'selection failed');
    const bar = items.find(n => n.type === 'Slider');
    assert.equal(notices.length, 1);
    assert.ok(bar && items.indexOf(notices[0]) < items.indexOf(bar));
    assert.ok(f.byId('playerQuick-' + kind));
    assert.deepEqual(f.calls, []);
  });
}
for (const [kind, prop, next, initial, target] of [
  ['speed', 'speed', 1.75, 3, 5], ['audio', 'audioKey', 'a', 2, 1],
  ['subtitle', 'subtitleKey', 'sdh', 1, 2], ['subtitle', 'subtitleKey', '', 1, 0]
]) {
  test('an open picker follows the active ' + prop + ' without resetting the list to ' + target, () => {
    const f = screen({ viewportWidth:760, viewportHeight:280 }, 2);
    f.open(kind);
    const original = f.p.picker;
    const at = index => f.byId('playerChoice-' + index);
    const checked = index => flat(at(index).children).some(n => n.type === 'Image');
    assert.equal(checked(initial), true);
    const selectedColor = at(initial).attrs.backgroundColor[0];
    const previous = at(target).attrs.accessibilityText[0];
    f.p[prop] = next;
    f.draw();
    assert.equal(f.p.picker, original);
    assert.equal(choices(f).args[0].initialIndex, initial);
    assert.equal(checked(initial), false);
    assert.equal(checked(target), true);
    assert.equal(at(target).attrs.backgroundColor[0], selectedColor);
    assert.notEqual(at(target).attrs.accessibilityText[0], previous);
    assert.equal(at(initial).attrs.accessibilityText[0], original.values[initial]);
    assert.deepEqual(f.calls, []);
    f.action('playerPickerCancel')();
  });
}
test('unsupported speed leaves confirmed speed unchanged', () => {
  const f = screen({ controller: { setSpeed: () => false } });
  f.open('speed'); f.row(6)();
  assert.equal(f.p.speed, 1.25); assert.equal(f.p.picker, undefined);
  assert.deepEqual(f.calls, []);
});

for (const [kind, selected, index, key] of [['audio', 2, 1, 'a'], ['audio', 2, 0, ''], ['subtitle', 1, 2, 'sdh'], ['subtitle', 1, 0, '']]) {
  test(kind + ' chooses by key including off at index ' + index, async () => {
    const f = screen();
    f.open(kind);
    assert.equal(f.p.picker.selected, selected);
    const click = f.row(index);
    click(); await h.settle(); click();
    assert.deepEqual(f.calls, [[kind, key]]);
    assert.equal(f.p.picker, undefined); assert.equal(f.p.options, false);
    assert.equal(f.p.audioKey, 'b'); assert.equal(f.p.subtitleKey, 'cc');
    assert.equal(f.p.busy, false);
  });
}

test('off remains reachable while a remote subtitle is being read', () => {
  const f = screen({ loadingSubtitle: 'sdh' });
  f.open('subtitle'); f.row(0)();
  assert.deepEqual(f.calls, [['subtitle', '']]);
});
test('no audio never invents a track and an empty subtitle list retains off', () => {
  const f = screen({ audio: [], subtitles: [], audioKey: '', subtitleKey: '' });
  f.open('audio'); assert.equal(f.p.picker.values.length, 1);
  assert.ok(f.nodes().some(n => n.type === 'Text' && n.args[0] === 'app.string.no_audio_tracks'));
  f.action('playerPickerCancel')(); f.draw();
  f.open('subtitle'); assert.equal(f.p.picker.values.length, 1);
  assert.equal(f.p.picker.selected, 0); assert.deepEqual(f.calls, []);
});
test('Back consumes the picker first, late events cannot dismiss or change a new choice', () => {
  const f = screen();
  f.open('audio');
  const late = f.row(0), cancel = f.action('playerPickerCancel');
  assert.equal(f.p.onBackPress(), true);
  assert.equal(f.p.immersive, true); assert.equal(f.p.picker, undefined);
  f.draw(); f.open('speed');
  const second = f.p.picker;
  late(); cancel();
  assert.equal(f.p.picker, second); assert.deepEqual(f.calls, []);
  f.action('playerPickerShade')(); assert.equal(f.p.picker, undefined);
});
test('absent when hidden, locked, in PiP, loading, retrying or already expanded', () => {
  for (const extra of [{ locked: true }, { controlsLocked: true }, { pipActive: true, immersive: false },
    { controlsVisible: false }, { options: true }, { state: 'loading' }, { state: 'error' }]) {
    assert.equal(screen(extra).byId('playerQuick-audio'), undefined);
  }
});
test('old launches and selections reject blocked controls or changed ownership', () => {
  const f = screen();
  const changes = [['busy', true], ['settingsBusy', true], ['visible', false], ['controlsVisible', false],
    ['pipActive', true], ['locked', true], ['ownerClient', {}], ['controlsLocked', true], ['alive', false],
    ['state', 'error'], ['route', h.route()]];
  const launch = f.action('playerQuick-subtitle');
  for (const [name, value] of changes) {
    const was = f.p[name]; f.p[name] = value; launch(); f.p[name] = was;
    assert.equal(f.p.picker, undefined, name);
  }
  f.open('subtitle');
  const pick = f.row(2);
  for (const [name, value] of [...changes, ['applyingSubtitle', true]]) {
    const was = f.p[name]; f.p[name] = value; pick(); f.p[name] = was;
    assert.deepEqual(f.calls, [], name); assert.ok(f.p.picker);
  }
  f.p.route.mediaSourceId = 'other'; pick(); assert.deepEqual(f.calls, []);
});
test('list replacement and in-place reordering cannot reinterpret an old key', () => {
  for (const change of [p => p.audio.reverse(), p => { p.audio = p.audio.slice(); }]) {
    const f = screen(); f.open('audio'); change(f.p); f.row(1)(); assert.deepEqual(f.calls, []);
  }
});
test('modal choices stop auto-hide and retire the underlying controls', () => {
  const f = screen({ state: 'playing' });
  const staleOptions = f.action('playerTransport-options');
  f.open('speed'); f.p.showControls(); f.p.singleTap(); staleOptions();
  assert.equal(f.p.controlsVisible, true); assert.equal(f.p.hideTimer, -1); assert.equal(f.p.options, false);
  assert.ok(f.p.picker); f.action('playerPickerCancel')();
  assert.equal(f.p.picker, undefined); f.p.clearHide();
});
test('track selection holds the player until acknowledged and cannot run twice', async () => {
  let finish, calls = 0;
  const f = screen({ controller: { selectAudio() { calls++; return new Promise(resolve => { finish = resolve; }); } } });
  f.open('audio'); const pick = f.row(1);
  pick(); pick(); assert.equal(f.p.busy, true); assert.equal(calls, 1);
  assert.equal(f.p.picker, undefined);
  finish(); await h.settle(); assert.equal(f.p.busy, false);
});
test('leaving the page invalidates an open menu even when the same source is shown again', () => {
  let backgrounds = 0;
  const f = screen({ system: { background() { backgrounds++; }, sync() {} } });
  f.open('speed');
  const late = f.row(5);
  f.p.onPageHide();
  assert.equal(backgrounds, 1);
  assert.equal(f.p.picker, undefined);
  f.p.visible = true;
  f.draw(); f.open('speed'); late();
  assert.deepEqual(f.calls, []); assert.ok(f.p.picker);
});

test('each language labels playback speed and announces the selected value once', () => {
  const fs = require('node:fs'), path = require('node:path');
  const root = path.join(__dirname, '../entry/src/main/resources');
  let count = 0;
  for (const pack of fs.readdirSync(root)) {
    const file = path.join(root, pack, 'element/string.json');
    if (!fs.existsSync(file)) continue;
    const rows = JSON.parse(fs.readFileSync(file, 'utf8')).string;
    const label = key => rows.find(r => r.name === key)?.value;
    assert.ok(label('player_playback_speed')?.trim(), pack);
    assert.deepEqual(label('player_selected_choice')?.match(/%./g), ['%s'], pack);
    count++;
  }
  assert.equal(count, 26);
});
(async () => {
  for (const [name, run] of tests) { h.reset(); await run(); await h.settle(); console.log('PASS ' + name); }
  console.log(tests.length + ' player quick picker tests passed. SDK callbacks and fixture engine only.');
})().catch(error => { console.error(error); process.exitCode = 1; });
