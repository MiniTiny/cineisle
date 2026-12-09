const f = require('./window-brightness-fixture.cjs'), { assert, h, windowState } = f, tests = [], test = (name, action) => tests.push({ name, action });
for (const [label, value, expected] of [['negative sentinel', -1, .5], ['other negative', -.1, .5], ['negative infinity', -Infinity, .5], ['zero', 0, 0], ['positive', .7, .7], ['one', 1, 1], ['NaN', NaN, .5], ['infinity', Infinity, Infinity], ['missing', undefined, .5], ['null', null, .5]]) test('window original brightness ' + label, async check => {
  const r = await f.lower(value, (w, errors) => ({ value: w.brightness, errors: [...errors] }));
  check(() => { assert.equal(r.value, expected); assert.deepEqual(r.errors, []); assert.ok(f.trace().calls['window-read'] >= 1); });
});
test('window initial brightness fallback precedes any platform read', async check => {
  const { PlaybackWindow } = h.load('service/PlaybackWindow.ets'), w = new PlaybackWindow(h.systemPlatform.context, () => {}), value = w.brightness, reads = f.trace().calls['window-read'] || 0; await w.dispose();
  check(() => { assert.equal(value, .5); assert.equal(reads, 0); });
});
test('window applied brightness takes precedence and restores original negative mode', async check => {
  const r = await f.lower(-1, async (w, errors) => { const before = w.brightness, changed = await w.setBrightness(.7), after = w.brightness; windowState.main.props.brightness = .2; const retained = w.brightness; await w.dispose(); return { before, changed, after, retained, closed: w.brightness, restored: windowState.main.props.brightness, errors: [...errors] }; });
  check(() => { assert.deepEqual(r, { before: .5, changed: true, after: .7, retained: .7, closed: .5, restored: -1, errors: [] }); assert.deepEqual(windowState.calls.filter(c => c[0] === 'brightness'), [['brightness', .7], ['brightness', -1]]); });
});
test('Player brightness gesture reads actual window fallback', async check => {
  const r = await f.page(); r.p.surfaceWidth = 400; r.p.surfaceHeight = 300; r.p.beginPan(60, 100); r.p.updatePan(0, -30); await h.settle(); const start = r.p.displayAnchor; r.p.endPan(); await h.settle();
  check(() => { assert.equal(start, .5); assert.ok(Math.abs(r.p.windowBrightness - .6515151515151515) < 1e-12); assert.ok(windowState.calls.some(c => c[0] === 'brightness' && Math.abs(c[1] - .6515151515151515) < 1e-12)); assert.equal(r.p.message, ''); assert.ok(f.trace().calls['window-read'] >= 1); });
});
test('Player rejected brightness write retains original feedback and fallback', async check => {
  const r = await f.page(); windowState.failures.add('brightness'); await r.p.changeBrightness(.7, true);
  check(() => { assert.equal(r.p.windowBrightness, .5); assert.equal(r.p.message, 'brightness_failed:'); assert.equal(r.store.snapshot().playerUi.brightness, -1); assert.ok(f.trace().calls['window-read'] >= 1); assert.ok(f.trace().calls['brightness-write'] >= 1); });
});
test('Player gesture reads the applied window rather than stale view brightness', async check => {
  const r = await f.page(); await r.p.window.setBrightness(.7); const published = r.p.windowBrightness;
  r.p.surfaceWidth = 400; r.p.surfaceHeight = 300; r.p.beginPan(60, 100); r.p.updatePan(0, -30); await h.settle();
  const anchor = r.p.displayAnchor; r.p.endPan(); await h.settle();
  check(() => { assert.equal(published, .5); assert.equal(anchor, .7); assert.ok(Math.abs(r.p.windowBrightness - .8515151515151515) < 1e-12); assert.equal(r.p.message, ''); });
});
for (const [label, value] of [['other negative', -.1], ['negative infinity', -Infinity], ['NaN', NaN], ['missing', undefined], ['null', null]]) test('window malformed native brightness retains fallback with valid system data ' + label, async check => {
  windowState.systemBrightness = '5'; const r = await f.lower(value, w => w.brightness);
  check(() => { assert.equal(r, .5); assert.equal(windowState.settingsCalls.length, 0); });
});
for (const raw of ['0', '5', '127.5', '255']) test('window system brightness ' + raw, async check => {
  windowState.systemBrightness = raw;
  const r = await f.lower(-1, w => w.brightness);
  check(() => { assert.equal(r, Number(raw) / 255); assert.equal(windowState.settingsCalls.length, 1); assert.equal(windowState.settingsCalls[0][0], h.systemPlatform.context); assert.equal(windowState.settingsCalls[0][1], 'screen_brightness_status'); });
});
for (const [label, raw] of [['missing', undefined], ['null', null], ['empty', ''], ['whitespace', ' '], ['negative', '-1'], ['oversized', '256'], ['NaN', 'NaN'], ['infinity', 'Infinity'], ['text', 'invalid'], ['boolean', true], ['non-string', 5]]) test('window invalid system brightness ' + label, async check => {
  windowState.systemBrightness = raw;
  const r = await f.lower(-1, (w, errors) => ({ value: w.brightness, errors: [...errors] }));
  check(() => { assert.equal(r.value, .5); assert.deepEqual(r.errors, []); assert.equal(windowState.settingsCalls.length, 1); });
});
test('window system brightness read failure retains known fallback', async check => {
  windowState.settingsFailure = true;
  const r = await f.lower(-1, (w, errors) => ({ value: w.brightness, errors: [...errors] }));
  check(() => { assert.deepEqual(r, { value: .5, errors: [] }); assert.equal(windowState.settingsCalls.length, 1); });
});
test('window system brightness unavailable capability does not read settings', async check => {
  const cap = 'SystemCapability.Applications.Settings.Core'; h.systemPlatform.capabilities[cap] = false; windowState.systemBrightness = '5';
  try { const r = await f.lower(-1, w => w.brightness); check(() => { assert.equal(r, .5); assert.equal(windowState.settingsCalls.length, 0); }); }
  finally { delete h.systemPlatform.capabilities[cap]; }
});
test('window system brightness is fresh and closed owners cannot read settings', async check => {
  windowState.systemBrightness = '5';
  const r = await f.lower(-1, async w => { const first = w.brightness; windowState.systemBrightness = '204'; const second = w.brightness; await w.dispose(); const reads = windowState.settingsCalls.length, closed = w.brightness; return { first, second, reads, closed, after: windowState.settingsCalls.length }; });
  check(() => { assert.deepEqual(r, { first: 5 / 255, second: .8, reads: 2, closed: .5, after: 2 }); });
});
for (const value of [0, .7]) test('window explicit brightness skips system settings ' + value, async check => {
  windowState.systemBrightness = '5'; const r = await f.lower(value, w => w.brightness);
  check(() => { assert.equal(r, value); assert.equal(windowState.settingsCalls.length, 0); });
});
test('Player brightness gesture starts from current system brightness', async check => {
  windowState.systemBrightness = '5'; const r = await f.page(); windowState.systemBrightness = '64';
  r.p.surfaceWidth = 400; r.p.surfaceHeight = 300; r.p.beginPan(60, 100); r.p.updatePan(0, -30); await h.settle(); const anchor = r.p.displayAnchor; r.p.endPan(); await h.settle();
  check(() => { assert.equal(anchor, 64 / 255); assert.ok(Math.abs(r.p.windowBrightness - (64 / 255 + 30 / 198)) < 1e-12); assert.equal(r.store.snapshot().playerUi.brightness, r.p.windowBrightness); assert.equal(r.p.message, ''); });
});
f.run(tests).catch(error => { console.error(error); process.exitCode = 1; });
