// SDK render of the actual playback page. Controller tests use a delayed engine acknowledgement.
const assert = require('node:assert/strict');
const fs = require('node:fs'), path = require('node:path');
const h = require('./player-regression.test.cjs');
const { render, flat, button } = require('./brand-forms.test.cjs');
const tests = [], test = (name, run) => tests.push([name, run]);

function screen(overrides = {}, scale = 1) {
  const calls = [];
  const system = { play: async () => calls.push('play'), pause: async () => calls.push('pause'),
    previous: () => calls.push('previous'), next: () => calls.push('next'), sync() {} };
  const controller = { relativeSeekPosition: 20000, seek: ms => calls.push(ms) };
  const ui = render('Player', { alive: true, visible: true, locked: false, controlsVisible: true,
    state: 'playing', duration: 60000, route: h.route({ Type: 'Movie', Id: 'm1', Name: 'Movie' }), playbackPosition: 12000,
    system, controller, ...overrides }, scale);
  const p = ui.view;
  const click = label => button(ui, label).attrs.onClick[0]();
  return { ui, p, click, calls, nodes: flat(ui.roots) };
}
const back = 'player_rewind_step', forward = 'player_forward_step';
const episode = () => ({ ...h.route(), item: { Type: 'Episode', Id: 'e1', Name: 'One' } });

test('primary controls expose both seek directions without the options panel', () => {
  const { ui, p, click, calls } = screen();
  assert.ok(button(ui, back), 'missing rewind');
  assert.ok(button(ui, forward), 'missing fast forward');
  assert.equal(p.options, false);
  assert.equal(button(ui, 'next_episode'), undefined);
  assert.equal(button(ui, 'previous_episode'), undefined);
  click(back); click(forward);
  assert.deepEqual(calls, [15000, 35000]);
  assert.equal(p.playbackPosition, 12000);
});
test('disabled gestures retain explicit actions and independent account increments', () => {
  const { ui, p, click, calls } = screen({ ui: { gestures: false, seek: false, back: 12000, forward: 300000 } });
  for (const [name, seconds] of [[back, '12'], [forward, '300']]) {
    assert.ok(flat(button(ui, name).children).some(n => n.type === 'Text' && n.args[0] === seconds));
  }
  click(back); click(forward); assert.deepEqual(calls, [8000, 60000]);
  assert.equal(p.ui.gestures, false);
});
for (const offline of [false, true]) test('direct episode commands use the existing queue online and offline ' + offline, () => {
  const { p, click, calls } = screen({ route: { ...episode(), offline }, state: 'paused' });
  click('previous_episode'); click('next_episode'); click('play');
  assert.deepEqual(calls, ['previous', 'next', 'play']);
  assert.equal(p.options, false);
  click('playback_options'); assert.equal(p.options, true);
  click('previous_episode'); click(forward); assert.equal(calls.length, 3);
});
test('rapid taps use outstanding seeks, retain accepted requests on failure and respect landing positions', async () => {
  const { c, values } = h.rig();
  const { p, click } = screen({ controller: c, state: 'paused' });
  c.view.time = (ms, duration) => { p.playbackPosition = ms; p.duration = duration; };
  try {
    await c.openSurface(p.route, 'surface'); await h.settle();
    const n = h.nativePlayers.at(-1);
    await c.pausePlayback(); n.emit('timeUpdate', 20000);
    const calls = [];
    const accept = ms => calls.push(ms);
    n.seek = accept;
    click(forward); n.emit('timeUpdate', 20500); click(forward);
    n.seek = () => { throw Error('refused'); }; click(back);
    n.seek = accept; click(back);
    assert.deepEqual(calls, [35000, 50000, 45000]); assert.equal(values.errors.length, 1);
    assert.equal(c.pendingSeekTarget, 45000);
    n.completeSeek(45000, 44000); click(back);
    assert.equal(calls.at(-1), 39000); assert.equal(n.state, 'paused');
    n.completeSeek(39000, 1750); click(back); click(forward);
    assert.deepEqual(calls.slice(-2), [0, 15000]);
  } finally { await c.close(); }
});
test('completed playback allows rewind but cannot seek forward', () => {
  const { ui, click, calls } = screen({ state: 'completed', controller: undefined });
  assert.equal(button(ui, forward).attrs.enabled[0], false);
  click(forward); assert.deepEqual(calls, []);
  const ended = screen({ state: 'completed' });
  ended.click(forward); ended.click(back); assert.deepEqual(ended.calls, [15000]);
});
for (const duration of [0, NaN, Infinity]) test('missing finite duration disables step actions ' + duration, () => {
  const { ui, click, calls } = screen({ duration });
  assert.equal(button(ui, back).attrs.enabled[0], false);
  assert.equal(button(ui, forward).attrs.enabled[0], false);
  click(back); click(forward); click('pause'); assert.deepEqual(calls, ['pause']);
});
function expanded(extra = {}) {
  const f = screen({ route: episode(), options: true, ...extra });
  f.p.controller.setSpeed = rate => { f.calls.push(rate); return true; };
  const controls = nodes => {
    const find = label => nodes.find(n => n.type === 'Button' && n.attrs.accessibilityText?.[0] === 'app.string.' + label);
    const speed = nodes.find(n => n.type === 'Button' && n.args[0] === '1.5×');
    const buttons = [speed, find('previous_episode'), find('next_episode')];
    assert.ok(buttons.every(Boolean));
    return { enabled: buttons.map(b => b.attrs.enabled?.[0] ?? true),
      click: () => buttons.forEach(b => b.attrs.onClick[0]()) };
  };
  const redraw = () => {
    const before = new Set(flat(f.ui.roots));
    f.p.initialRender();
    return controls(flat(f.ui.roots).filter(n => !before.has(n)));
  };
  return { ...f, ...controls(f.nodes), redraw };
}
test('expanded speed and episode commands retire when the playing item changes', () => {
  const f = expanded();
  f.p.route = { ...episode(), item: h.episode('e2', 1, 2) };
  f.click();
  assert.deepEqual(f.calls, []);
  const current = f.redraw();
  assert.deepEqual(current.enabled, [true, true, true]);
  current.click();
  assert.deepEqual(f.calls, [1.5, 'previous', 'next']);
});
test('expanded commands belong to the rendered source, visit and control state', () => {
  const f = expanded({ immersive: true });
  const p = f.p;
  for (const [target, key, value] of [[p.route, 'mediaSourceId', 'other'], [p.route, 'playSessionId', 'other'],
    [p.route, 'offline', true], [p.route, 'filePath', 'other'], [p.route.item, 'Id', 'other'],
    [p, 'busy', true], [p, 'settingsBusy', true], [p, 'controlsLocked', true], [p, 'locked', true],
    [p, 'visible', false], [p, 'alive', false], [p, 'pipActive', true], [p, 'ownerClient', {}],
    [p, 'options', false], [p, 'state', 'released'], [p, 'state', 'loading'], [p.system, 'isClosed', true]]) {
    const original = target[key]; target[key] = value;
    f.click(); assert.deepEqual(f.calls, [], key);
    target[key] = original;
  }
  p.toggleOptions(); p.toggleOptions();
  f.click();
  assert.deepEqual(f.calls, []);
  f.redraw().click();
  assert.deepEqual(f.calls, [1.5, 'previous', 'next']);
  p.clearHide();
});
for (const extra of [{ busy: true }, { settingsBusy: true }, { state: 'loading' }, { state: 'released' }]) {
  test('expanded controls show the blocked state until ready ' + JSON.stringify(extra), () => {
    const f = expanded(extra);
    assert.deepEqual(f.enabled, [false, false, false]);
    f.click(); assert.deepEqual(f.calls, []);
    Object.assign(f.p, { busy: false, settingsBusy: false, state: 'paused' });
    const fresh = f.redraw();
    assert.deepEqual(fresh.enabled, [true, true, true]);
    fresh.click();
    assert.deepEqual(f.calls, [1.5, 'previous', 'next']);
  });
}
test('a failed episode keeps queue recovery without staging a new speed', () => {
  const f = expanded({ state: 'error' });
  assert.deepEqual(f.enabled, [false, true, true]);
  f.click();
  assert.deepEqual(f.calls, ['previous', 'next']);
  assert.ok(button(f.ui, 'player_retry'));
});
test('a delayed episode request disables the expanded commands and restores them after failure', async () => {
  const f = expanded({ introEnabled: false, trickplayEnabled: false });
  const gate = h.deferred();
  const p = f.p;
  p.system.canAutoAdvance = true;
  p.reportCurrent = () => true;
  f.ui.AppService.nextPlayback = async () => { await gate.promise; throw new Error('network'); };
  const pending = p.next();
  try {
    assert.equal(p.busy, true);
    const waiting = f.redraw();
    assert.deepEqual(waiting.enabled, [false, false, false]);
    f.click(); waiting.click();
    assert.deepEqual(f.calls, []);
  } finally {
    gate.resolve();
    await pending;
  }
  assert.equal(p.busy, false);
  assert.equal(p.message, 'next_episode_failed');
  f.redraw().click();
  assert.deepEqual(f.calls, [1.5, 'previous', 'next']);
  p.clearHide();
});
test('an already drawn toolbar cannot control a different visit, source, queue or owner', () => {
  const { ui, p, calls, click } = screen({ route: episode(), immersive: true });
  const invalid = [[p, 'busy', true], [p, 'settingsBusy', true], [p, 'controlsLocked', true], [p, 'locked', true],
    [p, 'visible', false], [p, 'controlsVisible', false], [p, 'alive', false], [p, 'pipActive', true],
    [p, 'ownerClient', {}], [p, 'menuRevision', p.menuRevision + 1], [p, 'route', episode()],
    [p.route, 'mediaSourceId', 'new'], [p.route, 'playSessionId', 'new'], [p.route, 'offline', true],
    [p.route, 'filePath', 'replaced'], [p.route.item, 'Id', 'other'], [p, 'state', 'error']];
  for (const [target, name, value] of invalid) {
    const old = target[name]; target[name] = value;
    for (const action of [back, forward, 'previous_episode', 'next_episode', 'pause', 'playback_options']) click(action);
    assert.deepEqual(calls, [], name); assert.equal(p.options, false, name);
    target[name] = old;
  }
  ui.AppLock.permit = () => false;
  click(forward); click('previous_episode'); assert.deepEqual(calls, []);
});
for (const [width, height, scale, immersive] of [[320, 700, 2, false], [760, 280, 1, true], [210, 370, 2, false]]) {
  test('transport controls remain accessible at ' + width + 'vp and ' + scale + 'x', () => {
    const { ui, nodes } = screen({ route: episode(), controlWidth: width, viewportWidth: width, viewportHeight: height, immersive }, scale);
    const toolbar = nodes.find(n => n.attrs.id?.[0] === 'playerTransport');
    assert.equal(toolbar.args[0].wrap, 1); assert.equal(toolbar.attrs.direction[0], 0);
    const actions = flat(toolbar.children).filter(n => n.type === 'Button');
    assert.deepEqual(actions.map(n => n.attrs.accessibilityText[0]), ['previous_episode', back, 'pause', forward, 'next_episode', 'playback_options'].map(k => 'app.string.' + k));
    for (const b of actions) assert.ok(b.attrs.width[0] >= 44 && b.attrs.height[0] >= 44);
    assert.equal(button(ui, 'pause').attrs.backgroundColor[0], 'app.color.brand_action');
  });
}
test('new controls do not obstruct the locked view or replace retry', () => {
  for (const extra of [{ controlsLocked: true }, { locked: true }, { immersive: true, controlsVisible: false }, { state: 'error' }]) {
    const { ui } = screen(extra);
    assert.equal(button(ui, back), undefined); assert.equal(button(ui, forward), undefined);
    if (extra.state === 'error') assert.ok(button(ui, 'player_retry'));
  }
});
test('each translation distinguishes directions and announces one integer step', () => {
  const root = path.join(__dirname, '../entry/src/main/resources');
  const packs = fs.readdirSync(root).filter(name => fs.existsSync(path.join(root, name, 'element/string.json')));
  assert.equal(packs.length, 26);
  for (const name of packs) {
    const rows = JSON.parse(fs.readFileSync(path.join(root, name, 'element/string.json'), 'utf8')).string;
    const labels = [back, forward].map(key => rows.find(row => row.name === key)?.value);
    for (const label of labels) assert.deepEqual(label.match(/%./g), ['%d'], name);
    assert.notEqual(labels[0], labels[1], name);
  }
});
(async () => {
  for (const [name, run] of tests) { h.reset(); await run(); await h.settle(); console.log('PASS ' + name); }
  console.log(tests.length + ' player transport tests passed. SDK callbacks and fixture engine only.');
})().catch(error => { console.error(error); process.exitCode = 1; });
