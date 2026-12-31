const f = require('./player-interaction-fixture.cjs'), { assert } = f;
const tests = [], test = (name, action) => tests.push({ name, action });
const verify = (check, result, action) => check(() => { assert.ifError(result.unexpected); action(result.value); });
for (const layer of ['lower', 'sdk']) {
  for (const [label, width, anchor, offset, expected] of [['forward', 400, 10000, 400, 46000], ['backward', 400, 110000, -400, 74000], ['half', 400, 10000, 200, 28000], ['wide', 800, 10000, 400, 46000], ['low-clamp', 400, 10000, -400, 0], ['high-clamp', 400, 110000, 400, 120000], ['recognition-edge', 400, 10000, 51, 14590]]) test(`${layer} pan ${label}`, async check => {
    const result = await f.invoke(layer, r => { r.beginPan(); r.preview(offset); const preview = r.snapshot(); r.endPan(); return { preview, end: r.snapshot() }; }, { width, anchor });
    verify(check, result, ({ preview, end }) => { assert.equal(preview.preview, expected); assert.deepEqual(preview.attempts, []); assert.deepEqual(end.attempts, [expected]); assert.deepEqual(end.seeks, [expected]); assert.equal(end.preview, -1); assert.deepEqual(end.errors, []); });
  });
  for (const width of [0, -1, 1]) test(`${layer} active pan cancelled by resized width ${width}`, async check => {
    const result = await f.invoke(layer, r => { r.beginPan(); r.preview(60); r.p.surfaceWidth = width; r.preview(61); const preview = r.snapshot(); r.endPan(); return { preview, end: r.snapshot() }; });
    verify(check, result, ({ preview, end }) => { assert.equal(preview.preview, -1); assert.deepEqual(end.attempts, []); assert.deepEqual(end.seeks, []); assert.deepEqual(end.errors, []); });
  });
  for (const reason of ['PIN', 'hidden', 'controls', 'cancel']) test(`${layer} pending pan cancelled by ${reason}`, async check => {
    const result = await f.invoke(layer, r => { r.beginPan(); r.preview(200); if (reason === 'PIN') f.AppLock.locked = true; else if (reason === 'hidden') r.p.visible = false; else if (reason === 'controls') r.p.controlsLocked = true; else r.p.cancelGesture(); r.endPan(); return r.snapshot(); });
    verify(check, result, value => { assert.deepEqual(value.attempts, []); assert.deepEqual(value.seeks, []); assert.equal(value.preview, -1); assert.deepEqual(value.errors, []); });
  });
  test(`${layer} repeated hold restores original speed`, async check => {
    const result = await f.invoke(layer, r => { r.hold(); r.hold(); const held = r.snapshot(); r.cancelHold(); return { held, end: r.snapshot(), configuration: r.gesture('LongPressGesture')?.args[0] }; }, { speed: 1.5 });
    verify(check, result, ({ held, end, configuration }) => { assert.equal(held.speed, 2); assert.equal(held.held, 1.5); assert.deepEqual(held.speeds, [4]); assert.equal(end.speed, 1.5); assert.equal(end.held, 0); assert.deepEqual(end.speeds, [4, 3]); assert.deepEqual(end.errors, []); if (layer === 'sdk') { assert.equal(configuration.fingers, 1); assert.equal(configuration.duration, 500); } });
  });
  for (const reason of ['PIN', 'hidden', 'paused']) test(`${layer} late hold blocked by ${reason}`, async check => {
    const result = await f.invoke(layer, r => { if (reason === 'PIN') f.AppLock.locked = true; else if (reason === 'hidden') r.p.visible = false; else r.p.state = 'paused'; r.hold(); return r.snapshot(); });
    verify(check, result, value => { assert.deepEqual(value.speeds, []); assert.equal(value.speed, 1); assert.equal(value.held, 0); assert.deepEqual(value.errors, []); });
  });
  for (const value of [0, 999, 1000, 1001, 120000]) test(`${layer} slider actual seek ${value}`, async check => {
    const result = await f.invoke(layer, r => { r.sliderChange(value, 0); r.sliderChange(value, 1); const moving = r.snapshot(); r.sliderChange(value, 2); return { moving, end: r.snapshot(), step: r.slider?.args[0].step }; });
    verify(check, result, ({ moving, end, step }) => { assert.equal(moving.sliderPreview, value); assert.deepEqual(moving.attempts, []); assert.deepEqual(end.attempts, [value]); assert.deepEqual(end.seeks, [value]); assert.equal(end.sliderPreview, -1); assert.deepEqual(end.errors, []); if (layer === 'sdk') assert.equal(step, 1000); });
  });
  for (const [label, value] of [['negative', -1], ['above', 120001], ['NaN', NaN], ['Infinity', Infinity]]) test(`${layer} slider rejects ${label}`, async check => {
    const result = await f.invoke(layer, r => { r.sliderChange(value, 3); return r.snapshot(); });
    verify(check, result, value => { assert.deepEqual(value.attempts, []); assert.deepEqual(value.seeks, []); assert.equal(value.sliderPreview, -1); assert.deepEqual(value.errors, []); });
  });
  test(`${layer} slider click keeps callback value unquantized`, async check => {
    const result = await f.invoke(layer, r => { r.sliderChange(1001, 3); return r.snapshot(); });
    verify(check, result, value => { assert.deepEqual(value.attempts, [1001]); assert.deepEqual(value.seeks, [1001]); assert.deepEqual(value.errors, []); });
  });
  for (const action of ['forward', 'system', 'second system seek', 'interrupt']) {
    test(layer + ' interrupted slider cannot overwrite ' + action, async check => {
      const result = await f.invoke(layer, r => {
        if (action === 'second system seek') {
          r.n.seek = ms => r.n.calls.push(['seek', ms]);
          r.r.c.seek(15000);
        }
        r.sliderChange(15000, 0); r.sliderChange(75000, 1);
        if (action === 'forward') {
          if (r.form) require('./brand-forms.test.cjs').button(r.form, 'player_forward_step').attrs.onClick[0]();
          else r.p.transportClick('forward', r.p.menuRevision)();
        } else if (action === 'interrupt') r.p.cancelGesture();
        else r.r.c.seek(31000);
        r.sliderChange(84000, 1); const stale = r.snapshot();
        r.sliderChange(87000, 2); const end = r.snapshot();
        r.sliderChange(33000, 0); r.sliderChange(34567, 2);
        return { stale, end, fresh: r.snapshot() };
      });
      verify(check, result, ({ stale, end, fresh }) => {
        const expected = { forward: [25000], system: [31000], 'second system seek': [15000, 31000], interrupt: [] }[action];
        assert.deepEqual(end.attempts, expected); assert.deepEqual(end.seeks, expected);
        assert.equal(stale.sliderPreview, -1); assert.equal(end.sliderPreview, -1);
        assert.deepEqual(fresh.seeks, [...expected, 34567]);
      });
    });
  }
  test(layer + ' rejected external seek leaves the drag in control', async check => {
    const result = await f.invoke(layer, r => {
      r.sliderChange(8000, 0);
      const seek = r.n.seek;
      r.n.seek = () => { throw Error('rejected'); };
      try { r.r.c.seek(50000); } finally { r.n.seek = seek; }
      r.sliderChange(8400, 1); r.sliderChange(8750, 2);
      return r.snapshot();
    });
    verify(check, result, value => {
      assert.deepEqual(value.attempts, [50000, 8750]); assert.deepEqual(value.seeks, [8750]);
    });
  });
  test(`${layer} slider PIN during drag blocks commit`, async check => {
    const result = await f.invoke(layer, r => { r.sliderChange(1000, 0); f.AppLock.locked = true; r.sliderChange(1000, 2); return r.snapshot(); });
    verify(check, result, value => { assert.deepEqual(value.attempts, []); assert.deepEqual(value.seeks, []); assert.equal(value.sliderPreview, -1); assert.deepEqual(value.errors, []); });
  });
}
test('sdk hold end restores original speed', async check => {
  const result = await f.invoke('sdk', r => { r.hold(); r.gesture('LongPressGesture').callbacks.onActionEnd(); return r.snapshot(); }, { speed: 1.25 });
  verify(check, result, value => { assert.deepEqual(value.speeds, [4, 2]); assert.equal(value.speed, 1.25); assert.equal(value.held, 0); assert.deepEqual(value.errors, []); });
});
test('sdk hold without a finger does not start a boost', async check => {
  const result = await f.invoke('sdk', r => { r.gesture('LongPressGesture').callbacks.onAction({ fingerList: [] }); return r.snapshot(); });
  verify(check, result, value => { assert.deepEqual(value.speeds, []); assert.equal(value.held, 0); assert.deepEqual(value.errors, []); });
});
test('lower pan rejects nonfinite offsets without inventing seek intent', async check => {
  const result = await f.invoke('lower', r => { r.beginPan(); r.preview(NaN); r.preview(Infinity); const preview = r.snapshot(); r.endPan(); return { preview, end: r.snapshot() }; });
  verify(check, result, ({ preview, end }) => { assert.equal(preview.preview, -1); assert.deepEqual(end.attempts, []); assert.deepEqual(end.seeks, []); assert.deepEqual(end.errors, []); });
});
for (const dx of [-11, 0, 11]) test('sdk pan below recognition distance ' + dx, async check => {
  const result = await f.invoke('sdk', r => { r.beginPan(); r.preview(dx); r.endPan(); return { state: r.snapshot(), configuration: r.gesture('PanGesture').args[0] }; });
  verify(check, result, ({ state, configuration }) => { assert.deepEqual(state.attempts, []); assert.deepEqual(state.seeks, []); assert.equal(configuration.distance, 12); assert.deepEqual(state.errors, []); });
});
test('sdk pan physical pixel density maps seek', async check => {
  const result = await f.invoke('sdk', r => { r.beginPan(); r.preview(100); const preview = r.snapshot(); r.endPan(); return { preview, end: r.snapshot() }; }, { density: 3.5 });
  verify(check, result, ({ preview, end }) => { assert.equal(preview.preview, 41500); assert.deepEqual(end.seeks, [41500]); });
});
test('sdk pan per-sample ownership and current clock', async check => {
  const result = await f.invoke('sdk', r => { r.beginPan(); r.preview(60); const first = r.snapshot(); r.preview(61, 120); const crossed = r.snapshot(); r.n.currentTime = 11000; r.preview(80, 120); r.endPan(); return { first, crossed, end: r.snapshot() }; });
  verify(check, result, ({ first, crossed, end }) => { assert.equal(first.preview, 15400); assert.equal(crossed.preview, 15400); assert.deepEqual(end.seeks, [18200]); });
});
for (const [name, dy, mode] of [['diagonal below2', 199.99, 'seek'], ['vertical boundary2', 200, 'brightness']]) test('sdk pan ' + name, async check => {
  const result = await f.invoke('sdk', r => { r.beginPan(); r.preview(100, dy); return { mode: r.p.panMode, preview: r.p.seekPreview }; });
  verify(check, result, value => { assert.equal(value.mode, mode); assert.equal(value.preview, mode === 'seek' ? 19000 : -1); });
});
test('sdk pan physical center is brightness', async check => {
  const result = await f.invoke('sdk', r => { const pan = r.gesture('PanGesture'); pan.callbacks.onActionStart({ offsetX: 0, offsetY: 0, fingerList: [{ localX: 200, localY: 100 }] }); pan.callbacks.onActionUpdate({ offsetX: 0, offsetY: -80, fingerList: [{ localX: 200, localY: 20 }] }); return r.p.panMode; });
  verify(check, result, value => assert.equal(value, 'brightness'));
});
test('sdk pan physical50 strict threshold', async check => {
  const result = await f.invoke('sdk', r => { r.beginPan(); r.preview(50); const first = r.snapshot(); r.preview(51); r.endPan(); return { first, end: r.snapshot() }; });
  verify(check, result, ({ first, end }) => { assert.equal(first.preview, -1); assert.deepEqual(end.seeks, [14590]); });
});
test('sdk pan disabled seek allows later vertical', async check => {
  const result = await f.invoke('sdk', r => { r.p.ui.seek = false; r.beginPan(); r.preview(80); const first = r.p.panMode; r.preview(81, 80); return { first, last: r.p.panMode }; });
  verify(check, result, value => { assert.equal(value.first, ''); assert.equal(value.last, 'brightness'); });
});
test('sdk pan disabled vertical allows later seek', async check => {
  const result = await f.invoke('sdk', r => { r.p.ui.vertical = false; r.beginPan(); r.preview(0, 80); const first = r.p.panMode; r.preview(60, 10); r.endPan(); return { first, end: r.snapshot() }; });
  verify(check, result, value => { assert.equal(value.first, ''); assert.deepEqual(value.end.seeks, [15400]); });
});
f.run(tests).catch(error => { console.error(error); process.exitCode = 1; });
