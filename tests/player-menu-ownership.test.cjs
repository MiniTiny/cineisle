// Exercise SDK-compiled PlayerChoice callbacks, then the page with delayed subtitle IO.
const assert = require('node:assert/strict');
const h = require('./player-regression.test.cjs');
const { render, flat, button } = require('./brand-forms.test.cjs');
const tests = [], test = (name, run) => tests.push([name, run]);

function menu() {
  const calls = [], route = h.route();
  route.sources = structuredClone(route.sources);
  const ui = render('Player', {
    alive: true, visible: true, locked: false, state: 'playing', route, options: true,
    audio: [{ key: 'native:5', label: 'English' }], subtitles: [{ key: 'server:20', label: 'Spanish' }],
    introEnabled: false, trickplayEnabled: false,
    track: (key, audio) => calls.push([audio ? 'audio' : 'subtitle', key]),
    source: index => calls.push(['source', index])
  });
  const p = ui.view;
  ui.AppService.trickplay = () => undefined;
  p.watchCaptions = () => {};
  const pick = key => flat(ui.roots).filter(n => n.type === 'Select' &&
    n.attrs.accessibilityText?.[0] === 'app.string.' + key).at(-1).attrs.onSelect[0];
  const options = () => ({ audio: pick('audio_track'), subtitle: pick('subtitle_track'), source: pick('media_source') });
  const redraw = () => { p.initialRender(); return options(); };
  return { p, ui, calls, redraw, ...options() };
}
const apply = m => { m.audio(1); m.subtitle(1); m.source(1); };
const expected = [['audio', 'native:5'], ['subtitle', 'server:20'], ['source', 1]];
test('current real row, off and version choices retain their original indices', () => {
  const m = menu();
  m.audio(1, 'English');
  m.subtitle(1, 'Spanish');
  m.source(1, 'B');
  m.audio(0);
  m.subtitle(0);
  assert.deepEqual(m.calls, [...expected, ['audio', ''], ['subtitle', '']]);
});
test('a mismatched label and invalid indices cannot dispatch an action', () => {
  const m = menu();
  for (const fn of [m.audio, m.subtitle, m.source]) {
    fn(1, 'stale');
    for (const index of [NaN, Infinity, 1.5, -1, 2]) fn(index);
  }
  assert.deepEqual(m.calls, []);
});
for (const mode of ['same keys', 'other keys', 'empty', 'mutated']) {
  test('obsolete track rows cannot target the new list, ' + mode, () => {
    const m = menu(), p = m.p;
    if (mode === 'same keys') { p.audio = p.audio.slice(); p.subtitles = p.subtitles.slice(); }
    if (mode === 'other keys') {
      p.audio = [{ key: 'native:7', label: 'English' }];
      p.subtitles = [{ key: 'server:42', label: 'Spanish' }];
    }
    if (mode === 'empty') { p.audio = []; p.subtitles = []; }
    if (mode === 'mutated') { p.audio[0].key = 'native:7'; p.subtitles[0].key = 'server:42'; }
    m.audio(1);
    m.subtitle(1);
    m.audio(0);
    m.subtitle(0);
    m.source(1);
    assert.deepEqual(m.calls, [['source', 1]]);
    if (mode !== 'empty') {
      m.calls.length = 0;
      apply(m.redraw());
      assert.deepEqual(m.calls, [['audio', p.audio[0].key], ['subtitle', p.subtitles[0].key], ['source', 1]]);
    }
  });
}
test('reordering same-label versions cannot change the target of a delayed selection', () => {
  const m = menu();
  m.p.route.sources[1].Id = 'replacement';
  m.source(1, 'B');
  assert.deepEqual(m.calls, []);
  m.redraw().source(1, 'B');
  assert.deepEqual(m.calls, [['source', 1]]);
});
const changes = {
  route: m => { m.p.route = h.route(h.episode('e2', 1, 2)); },
  session: m => { m.p.route.playSessionId = 'new'; },
  source: m => { m.p.route.mediaSourceId = 'source-b'; },
  hidden: m => { m.p.onPageHide(); m.p.onPageShow(); },
  pin: m => { m.p.locked = true; m.p.windowStateChanged(); m.p.locked = false; m.p.windowStateChanged(); },
  locked: m => { m.p.lockControls(); m.p.lockControls(); m.p.options = true; },
  reopened: m => {
    const toggle = button(m.ui, 'playback_options').attrs.onClick[0];
    toggle(); assert.equal(m.p.options, false);
    toggle(); assert.equal(m.p.options, true);
  }
};
for (const [name, change] of Object.entries(changes)) {
  test('old off, track and version events retire across ' + name, () => {
    const m = menu();
    change(m);
    apply(m);
    m.audio(0);
    m.subtitle(0);
    assert.deepEqual(m.calls, []);
    apply(m.redraw());
    assert.deepEqual(m.calls, expected);
  });
}
test('reusing a child binds the new menu and rejects the detached Select callback', () => {
  const m = menu();
  const child = m.ui.childViews.find(view => view.choices?.[1]?.value === 'English');
  m.p.audio = [{ key: 'native:99', label: 'Commentary' }];
  child.updateStateVars({ label: child.label, icon: child.icon, revision: child.revision,
    choices: [{ value: 'audio_off' }, { value: 'Commentary' }], selected: 0, available: true, detail: '' });
  child.initialRender();
  m.audio(1);
  assert.deepEqual(m.calls, []);
  const latest = flat(m.ui.roots).filter(n => n.type === 'Select').at(-1);
  latest.attrs.onSelect[0](1, 'Commentary');
  assert.deepEqual(m.calls, [['audio', 'native:99']]);
});

async function withDelayedTrack(run) {
  const route = h.route(), client = h.AppService.client, gates = [];
  client.report = async () => {};
  client.subtitle = async () => {
    const gate = h.deferred();
    gates.push(gate);
    await gate.promise;
    return '1\n00:00:01,000 --> 00:00:03,000\ntext';
  };
  h.setRoute(route);
  const p = new h.Player();
  p.aboutToAppear();
  const system = p.system;
  try {
    await system.initialize();
    p.surfaceId = '123';
    await p.controller.open(route, p.surfaceId);
    await h.settle();
    const begin = async () => {
      const count = gates.length;
      const work = p.track('server:20', false);
      await h.settle();
      assert.equal(gates.length, count + 1);
      assert.equal(p.busy, true);
      return async () => { gates[count].resolve(); await work; await h.settle(); };
    };
    await run(p, begin, route);
  } finally {
    for (const gate of gates) gate.resolve();
    p.aboutToDisappear();
    await system.dispose();
    await h.settle();
  }
}
test('an active request remains busy until its own selection completes', () => withDelayedTrack(async (p, begin) => {
  const finish = await begin();
  assert.equal(p.canScrub(), false);
  await finish();
  assert.equal(p.busy, false);
  assert.equal(p.subtitleKey, 'server:20');
}));
for (const mode of ['surface', 'failure']) {
  for (const oldFirst of [true, false]) {
    test(mode + ' frees a stale selection without unlocking its replacement, oldFirst=' + oldFirst, () =>
      withDelayedTrack(async (p, begin, route) => {
        const old = await begin();
        if (mode === 'failure') {
          h.nativePlayers[0].emit('error', Error('fixture'));
          await h.settle();
          assert.equal(p.canRetry(), true);
          await p.retry();
        } else await p.controller.openSurface(route, '456');
        await h.settle();
        assert.equal(p.busy, false);
        assert.equal(p.canScrub(), true);
        const fresh = await begin();
        if (oldFirst) {
          await old();
          assert.equal(p.busy, true);
          assert.equal(p.subtitleKey, '');
        }
        await fresh();
        if (!oldFirst) await old();
        assert.equal(p.busy, false);
        assert.equal(p.subtitleKey, 'server:20');
        assert.equal(p.message, '');
      }));
  }
}
(async () => {
  for (const [name, run] of tests) {
    h.reset();
    await run();
    console.log('PASS', name);
  }
  console.log(tests.length + ' player menu ownership tests passed. SDK fixtures only.');
})().catch(error => { console.error(error); process.exitCode = 1; });
