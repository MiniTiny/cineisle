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
      assert.equal(p.loadingSubtitle, 'server:20');
      assert.equal(p.busy, false);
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
test('a pending subtitle owns its indicator but leaves playback and seeking available', () => withDelayedTrack(async (p, begin) => {
  const finish = await begin();
  assert.equal(p.canScrub(), true);
  assert.equal(p.subtitleKey, '');
  await finish();
  assert.equal(p.loadingSubtitle, '');
  assert.equal(p.busy, false);
  assert.equal(p.subtitleKey, 'server:20');
}));
for (const queue of [undefined, false, true]) {
  test('only an online episode queue exposes source changes while a file plays, online=' + queue, () => {
    const route = Object.assign(h.route(), { offline: true, filePath: 'fixture-file', onlineEpisodeQueue: queue });
    const calls = [];
    const ui = render('Player', {
      route, alive: true, visible: true, locked: false, state: 'playing', options: true,
      introEnabled: false, trickplayEnabled: false, source: index => calls.push(index)
    });
    const picker = flat(ui.roots).find(n => n.type === 'Select' && n.attrs.accessibilityText?.[0] === 'app.string.media_source');
    assert.equal(!!picker, queue === true);
    if (picker) {
      picker.attrs.onSelect[0](1);
      assert.deepEqual(calls, [1]);
      route.onlineEpisodeQueue = false;
      picker.attrs.onSelect[0](0);
      assert.deepEqual(calls, [1]);
    } else {
      ui.view.sourceMenu(ui.view.menuRevision)(1);
      assert.deepEqual(calls, []);
    }
  });
}
for (const applying of [false, true]) {
  test('SDK picker shows the pending read independently of pause, seek and source controls, applying=' + applying, () => {
    const calls = [];
    const ui = render('Player', {
      alive: true, visible: true, locked: false, state: 'playing', route: h.route(), options: true,
      subtitles: [{ key: 'native:12', label: 'Current' }, { key: 'server:20', label: 'Requested', remote: true }],
      subtitleKey: 'native:12', loadingSubtitle: 'server:20', applyingSubtitle: applying,
      duration: 60000, playbackPosition: 1500, introEnabled: false, trickplayEnabled: false,
      track: key => calls.push(key)
    });
    const nodes = flat(ui.roots);
    const picker = name => nodes.find(n => n.type === 'Select' && n.attrs.accessibilityText?.[0] === 'app.string.' + name);
    const sub = picker('subtitle_track');
    assert.equal(sub.attrs.enabled[0], !applying);
    assert.equal(sub.attrs.selected[0], 1);
    assert.equal(sub.attrs.value[0], 'Current');
    assert.equal(picker('media_source').attrs.enabled[0], true);
    assert.equal(button(ui, 'pause').attrs.enabled[0], true);
    assert.equal(nodes.find(n => n.type === 'Slider' && n.attrs.accessibilityText?.[0] === 'app.string.player_seek').attrs.enabled[0], true);
    assert.ok(nodes.some(n => n.type === 'LoadingProgress'));
    sub.attrs.onSelect[0](0);
    assert.deepEqual(calls, applying ? [] : ['']);
  });
}
test('manual pause and seek survive late captions without replaying or seeking back', () => withDelayedTrack(async (p, begin) => {
  const finish = await begin();
  await p.toggle();
  assert.equal(p.state, 'paused');
  const prior = global.SliderChangeMode;
  global.SliderChangeMode = { Begin: 0, Moving: 1, End: 2, Click: 3 };
  try { p.sliderSeek(1500, 2); }
  finally { if (prior) global.SliderChangeMode = prior; else delete global.SliderChangeMode; }
  await finish();
  assert.equal(p.playbackPosition, 1500);
  assert.equal(p.state, 'paused');
  assert.equal(p.subtitle, 'text');
}));
for (const to of ['', 'native:12']) {
  test('explicit ' + (to || 'off') + ' retires a pending online subtitle before it returns', () => withDelayedTrack(async (p, begin) => {
    const finish = await begin();
    await p.track(to, false);
    assert.equal(p.loadingSubtitle, '');
    assert.equal(p.subtitleKey, to);
    await finish();
    assert.equal(p.subtitleKey, to);
    assert.equal(p.message, '');
  }));
}
test('repeated tap is deduplicated while a different server track supersedes the pending read', () =>
  withDelayedTrack(async (p, begin) => {
    const finish = await begin();
    const original = p.controller.client.subtitle;
    const indices = [], gate = h.deferred();
    p.controller.client.subtitle = async (item, source, index) => {
      indices.push(index);
      await gate.promise;
      throw Error('fixture');
    };
    try {
      const same = p.track('server:20', false);
      const alternate = p.track('server:21', false);
      await h.settle();
      assert.deepEqual(indices, [21]);
      await finish();
      assert.equal(p.loadingSubtitle, 'server:21');
      assert.equal(p.subtitleKey, '');
      gate.resolve();
      await Promise.all([same, alternate]);
      assert.equal(p.message, 'subtitle_failed');
      assert.equal(p.loadingSubtitle, '');
      p.controller.client.subtitle = original;
      const retry = await begin();
      await retry();
      assert.equal(p.subtitleKey, 'server:20');
      assert.equal(p.message, '');
    } finally { gate.resolve(); p.controller.client.subtitle = original; }
  }));
for (const action of ['source', 'next']) {
  test('pending read cannot block or overwrite a manual ' + action + ' transition', () => withDelayedTrack(async (p, begin) => {
    const service = h.AppService, playback = service.playback, next = service.nextPlayback;
    service.playback = async () => h.route(p.route.item, 'source-b');
    service.nextPlayback = async () => h.route(h.episode('e2', 1, 2));
    try {
      const finish = await begin();
      if (action === 'next') await p.system.next();
      else await p.source(1);
      await h.settle();
      assert.equal(p.route.item.Id, action === 'next' ? 'e2' : 'e1');
      assert.equal(p.route.mediaSourceId, action === 'source' ? 'source-b' : 'source-a');
      assert.equal(p.loadingSubtitle, '');
      await finish();
      assert.equal(p.subtitleKey, '');
      assert.equal(p.state, 'playing');
    } finally { service.playback = playback; service.nextPlayback = next; }
  }));
}
for (const mode of ['account', 'lock']) {
  test(mode + ' revokes a delayed subtitle even if the page instance survives', () => withDelayedTrack(async (p, begin) => {
    const finish = await begin(), owner = h.AppService.client;
    try {
      if (mode === 'account') h.AppService.client = {};
      else p.locked = true;
      await finish();
      assert.equal(p.subtitleKey, '');
      assert.equal(p.loadingSubtitle, '');
      assert.equal(p.message, '');
    } finally { h.AppService.client = owner; p.locked = false; }
  }));
}
function appLock(p, value) {
  p.locked = value;
  p.windowStateChanged();
}
const subtitleText = text => '1\n00:00:00,000 --> 00:00:07,000\n' + text;
for (const oldFirst of [true, false]) {
  test('app lock revokes a read even after immediate unlock and a fresh request, oldFirst=' + oldFirst,
    () => withDelayedTrack(async p => {
      const gates = [h.deferred(), h.deferred()], reads = [], canceled = [];
      p.controller.client.subtitle = async (item, source, index, start, format, read) => {
        const id = reads.length;
        reads.push(read);
        read.cancel = () => canceled.push(id);
        await gates[id].promise;
        if (id === 0 && !oldFirst) throw Error('late failure');
        return subtitleText(id === 0 ? 'stale' : 'fresh');
      };
      try {
        await p.track('native:12', false);
        const first = p.track('server:20', false);
        await h.settle();
        appLock(p, true);
        assert.deepEqual(canceled, [0]);
        assert.equal(p.loadingSubtitle, '');
        assert.equal(p.subtitleKey, 'native:12');
        appLock(p, false);
        assert.equal(reads[0].current(), false);
        const next = p.track('server:20', false);
        await h.settle();
        assert.equal(reads.length, 2);
        if (oldFirst) {
          gates[0].resolve();
          await first;
          assert.equal(p.loadingSubtitle, 'server:20');
          assert.equal(p.subtitleKey, 'native:12');
        }
        gates[1].resolve();
        await next;
        if (!oldFirst) { gates[0].resolve(); await first; }
        assert.equal(p.subtitle, 'fresh');
        assert.equal(p.message, '');
        assert.equal(p.loadingSubtitle, '');
        assert.deepEqual(canceled, [0]);
      } finally { for (const gate of gates) gate.resolve(); }
    }));
}
for (const mode of ['app lock', 'permission', 'account']) {
  test('failed enable keeps manual off through the next episode after ' + mode, () =>
    withDelayedTrack(async (p, begin) => {
      const client = h.AppService.client;
      p.controller.preferences = () => ({ version: 1, audioLanguage: '', subtitleLanguage: 'en', subtitlesOff: false });
      await p.track('', false);
      const finish = await begin();
      try {
        if (mode === 'app lock') { appLock(p, true); appLock(p, false); }
        if (mode === 'permission') p.locked = true;
        if (mode === 'account') h.AppService.client = {};
        await finish();
      } finally { h.AppService.client = client; p.locked = false; }
      assert.equal(p.subtitleKey, '');
      assert.equal(p.message, '');
      await p.controller.open(h.route(h.episode('e2', 1, 2)), '456');
      await h.settle();
      assert.equal(p.subtitleKey, '');
      assert.equal(p.state, 'playing');
    }));
}
test('the playback control lock does not revoke an ordinary subtitle read', () =>
  withDelayedTrack(async (p, begin) => {
    const finish = await begin();
    p.lockControls();
    p.lockControls();
    await finish();
    assert.equal(p.subtitleKey, 'server:20');
  }));
test('app lock also revokes preferred online subtitles before the next request', () =>
  withDelayedTrack(async p => {
    const gate = h.deferred(), prefs = { version: 1, audioLanguage: '', subtitleLanguage: 'zh', subtitlesOff: false };
    const r = h.route();
    r.sources = structuredClone(r.sources);
    r.sources[0].MediaStreams[1].Language = 'zh';
    p.controller.client.subtitle = async () => { await gate.promise; return subtitleText('retired'); };
    try {
      p.controller.preferences = () => prefs;
      await p.controller.open(r, '234');
      await h.settle();
      assert.equal(p.loadingSubtitle, 'server:20');
      appLock(p, true);
      appLock(p, false);
      assert.equal(p.loadingSubtitle, '');
      gate.resolve();
      await h.settle();
      assert.equal(p.subtitleKey, '');
      assert.equal(p.subtitle, '');
    } finally { gate.resolve(); }
  }));
test('app lock releases a late ASS candidate without changing the existing selection', () =>
  withDelayedTrack(async p => {
    const gate = h.deferred();
    let closed = 0;
    p.controller.client.subtitle = async () => require('./ass-test-fixture.cjs').ass;
    p.controller.view.createStyledSubtitle = async () => {
      await gate.promise;
      return { close() { ++closed; }, clear() {}, render() {} };
    };
    await p.track('native:12', false);
    const pending = p.track('server:21', false);
    try {
      await h.settle();
      assert.equal(p.applyingSubtitle, true);
      appLock(p, true);
      assert.equal(p.applyingSubtitle, false);
      appLock(p, false);
    } finally { gate.resolve(); await pending; }
    assert.equal(p.subtitleKey, 'native:12');
    assert.equal(closed, 1);
    assert.equal(p.message, '');
  }));
for (const mode of ['restore', 'failed restore', 'off', 'newer', 'replace']) {
  test('app lock during native hide respects current visibility and ownership, ' + mode, () =>
    withDelayedTrack(async p => {
      const calls = [], gate = h.deferred();
      p.controller.client.subtitle = async () => subtitleText('retired');
      await p.track(mode === 'off' ? '' : 'native:12', false);
      p.controller.player.setNativeSubtitleVisible = async visible => {
        calls.push(visible);
        if (calls.length === 1) await gate.promise;
        if (visible && mode === 'failed restore') throw Error('restore failed');
      };
      const work = p.track('server:20', false);
      try {
        await h.settle();
        assert.equal(p.applyingSubtitle, true);
        appLock(p, true);
        appLock(p, false);
        if (mode === 'newer') await p.track('', false);
        if (mode === 'replace') await p.controller.open(h.route(h.episode('e2', 1, 2)), '456');
      } finally { gate.resolve(); await work; await h.settle(); }
      const original = mode === 'restore' || mode === 'failed restore';
      assert.deepEqual(calls, original ? [false, true] : mode === 'newer' ? [false, false] : [false]);
      assert.equal(p.subtitleKey, original ? 'native:12' : '');
      assert.equal(p.message, mode === 'failed restore' ? 'subtitle_failed' : '');
    }));
}
test('the outgoing subtitle read cannot release a pending audio operation', () => withDelayedTrack(async (p, begin) => {
  const finish = await begin(), gate = h.deferred(), player = h.nativePlayers[0];
  const select = player.selectTrack.bind(player);
  player.selectTrack = async index => { await gate.promise; return select(index); };
  const audio = p.track('native:8', true);
  try {
    await finish();
    assert.equal(p.busy, true);
    assert.equal(p.loadingSubtitle, '');
    assert.equal(p.subtitleKey, 'server:20');
  } finally { gate.resolve(); await audio; }
  assert.equal(p.audioKey, 'native:8');
  assert.equal(p.busy, false);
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
          assert.equal(p.busy, false);
          assert.equal(p.loadingSubtitle, 'server:20');
          assert.equal(p.subtitleKey, '');
        }
        await fresh();
        if (!oldFirst) await old();
        assert.equal(p.loadingSubtitle, '');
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
