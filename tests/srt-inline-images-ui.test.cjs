const assert = require('node:assert/strict');
const { render, flat } = require('./brand-forms.test.cjs');
const p = require('./player-regression.test.cjs');
const { parseSubtitles } = p.load('utils/Playback.ts');
const { captionRequest } = p.load('utils/CaptionRasterizer.ets');
const { CaptionRenderStyle } = p.load('utils/CaptionStyle.ts');
const { PiPSubtitleController } = p.load('components/PiPSubtitle.ets');
const tests = [], test = (name, run) => tests.push([name, run]);
const cue = body => parseSubtitles('1\n00:00 --> 00:10\n' + body + '\n')[0];
const request = (body, size = 20, scale = 1, system = false) => {
  const value = cue(body), style = new CaptionRenderStyle(); style.system = system;
  return captionRequest(value.runs?.length ? value.runs : [{ text: value.text }], style, size, 400, 8, false,
    { vp2px: n => n * 3.5, fp2px: n => n * 7 }, { offset: () => 0 }, scale, 'image', value.paragraphs);
};
test('an unstyled image uses native caption rendering instead of an object glyph Span', () => {
  const calls = [], f = render('RichCaption', { runs: cue('<img>').runs, identifier: 'image',
    captionRaster: { render: value => { calls.push(value); return new Promise(() => {}); } } });
  const child = f.childViews.find(n => typeof n.schedule === 'function'); assert.ok(child);
  try {
    child.aboutToAppear();
    flat(f.roots).find(n => n.attrs.onAreaChange && n.attrs.id?.[0] === 'image')
      .attrs.onAreaChange[0]({}, { width: 400 });
    assert.equal(calls.length, 1); assert.equal(calls[0].runs[0].image, true);
    assert.equal(calls[0].imageSizePx, 20);
    assert.ok(!flat(f.roots).some(n => n.type === 'Span' && n.args[0] === '\uFFFC'));
  } finally { child.aboutToDisappear(); }
});
test('image size follows density while text sizes retain font,system and authored scaling', () => {
  for (const system of [false, true]) for (const scale of [1, 2, 3]) for (const size of [20, 40, 160]) {
    const value = request('A<big><img></big>B', size, scale, system);
    assert.equal(value.imageSizePx, 70);
    assert.equal(value.runs[1].image, true);
    assert.equal(value.runs[1].size, size * 1.25 * 3.5 * (system ? 1 : scale));
    assert.equal(value.runs[0].size, size * 3.5 * (system ? 1 : scale));
  }
});
test('old plain requests omit image fields and a literal object marker is never converted', () => {
  const value = request('\uFFFC');
  assert.equal(value.imageSizePx, undefined); assert.equal(value.runs[0].image, undefined);
  const mixed = request('\uFFFC<img>');
  assert.deepEqual(Array.from(mixed.runs, r => !!r.image), [false, true]);
});
test('image metadata is validated before native scheduling', () => {
  const style = new CaptionRenderStyle(), context = { vp2px: n => n, fp2px: n => n };
  for (const run of [{ text: 'bad', image: true }, { text: '', image: true }, { text: '\uFFFC', image: 'true' },
    { text: '\uFFFCA', image: true }, { text: '\uFFFC', image: null }]) {
    assert.throws(() => captionRequest([run], style, 20, 400, 8, false, context, { offset: () => 0 }));
  }
});
test('replacement spans have an independent allocation budget even within one merged run', () => {
  const style = new CaptionRenderStyle(), context = { vp2px: n => n, fp2px: n => n };
  for (const count of [16383, 16384]) {
    const value = captionRequest([{ text: '\uFFFC'.repeat(count), image: true }], style, 20, 400, 8, false,
      context, { offset: () => 0 });
    assert.equal(value.runs.length, 1); assert.equal(value.runs[0].text.length, count);
  }
  assert.throws(() => captionRequest([{ text: '\uFFFC'.repeat(16385), image: true }], style, 20, 400, 8, false,
    context, { offset: () => 0 }));
});
test('Player retains image-only and positioned image cues through its rich caption route', () => {
  for (const body of ['<img>', '{\\an7}<sup><img></sup>']) {
    const value = cue(body);
    const f = render('Player', { alive: true, visible: true, frameReady: true, state: 'paused', immersive: true,
      controlsVisible: true, subtitle: value.text, subtitleRuns: value.runs, subtitlePositioned: value.placement ? [value] : [],
      surfaceWidth: 760, surfaceHeight: 280, viewportWidth: 760, viewportHeight: 280,
      route: { item: { Id: 'movie', Name: 'SRT', Type: 'Movie' }, sources: [] } });
    assert.ok(f.childViews.some(n => n.runs?.some(r => r.image === true)));
    assert.ok(!flat(f.roots).some(n => n.type === 'Span' && n.args[0] === '\uFFFC'));
  }
});
test('PiP rebuild and same-text literal update keep image identity and subtitle off clears it', () => {
  p.reset(); const controller = new PiPSubtitleController(() => assert.fail());
  const value = cue('<img>'), literal = cue('\uFFFC');
  try {
    controller.setText(value.text, value.runs, [], 'image');
    let node = controller.makeNode(p.systemPlatform.uiContext()).builderNode;
    assert.equal(node.params.runs[0].image, true);
    controller.aboutToDisappear(); node = controller.makeNode(p.systemPlatform.uiContext()).builderNode;
    assert.equal(node.params.runs[0].image, true);
    controller.setText(literal.text, literal.runs, [], 'literal');
    assert.equal(node.params.runs[0]?.image, undefined);
    controller.setText('', [], [], 'off'); assert.equal(node.params.runs.length, 0);
  } finally { controller.dispose(); }
});
(async () => {
  for (const [name, run] of tests) { await run(); console.log('PASS ' + name); }
  console.log(`${tests.length} SRT inline image UI regressions passed. Actual native pixels and Player/PiP remain separate acceptance.`);
})().catch(error => { console.error(error); process.exitCode = 1; });
