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
