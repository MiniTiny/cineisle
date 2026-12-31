// Actual ArkUI compiler/component callbacks; native drawing and PixelMap decoding are explicit fixtures.
const assert = require('node:assert/strict');
const { render, flat } = require('./brand-forms.test.cjs');
const h = require('./feature-regression.test.cjs');
const { parseWebVtt } = h.load('utils/WebVtt.ts');
const { subtitleContentAt } = h.load('utils/Playback.ts');
const { CaptionRenderStyle } = h.load('utils/CaptionStyle.ts');
const { frame } = require('./caption-raster-fixture.cjs');
const tests = [], test = (n, f) => tests.push([n, f]);
const cue = (settings = '', body = 'Same text', css = '') => subtitleContentAt(parseWebVtt('WEBVTT\n\n' + (css ? 'STYLE\n' + css + '\n\n' : '') +
  '00:00.000 --> 00:10.000 ' + settings + '\n' + body + '\n\n'), 1000).positioned[0];
const settle = async () => { for (let i = 0; i < 12; i++) await Promise.resolve(); await new Promise(r => setImmediate(r)); };
const deferred = () => { let resolve, reject; const promise = new Promise((a, b) => { resolve = a; reject = b; }); return { promise, resolve, reject }; };
const measured = (width, height = 54, first = 30, longest = 100) => ({ ...frame(width, height), firstLineHeight: first, longestLineWidth: longest });
function view(props = {}, renderer) {
  const requests = [], style = new CaptionRenderStyle(); style.background = '#33000000';
  const f = render('WebVttCaption', { cue: cue(), canvasWidth: 1280, canvasHeight: 720, fontSize: 40, fontScale: 1,
    captionStyle: style, captionRaster: { render: request => { requests.push(request); return renderer ? renderer(request) : Promise.resolve(measured(request.width)); } }, ...props });
  f.view.aboutToAppear(); return { ...f, requests };
}
// At the right edge, the initial and final widths can both be 18 px before and
// after a base font change. CSS fixes the glyph size, but not the window padding.
function fixedLabel(fontSize, renderer) {
  const style = new CaptionRenderStyle(); style.system = true; style.window = '#FF2040D0';
  return view({ canvasWidth: 925, canvasHeight: 498, fontSize, captionStyle: style,
    cue: cue('line:20%,center position:98%,start', '7', '::cue {font-size:14px;}') },
    renderer || (request => Promise.resolve(measured(request.width, 18, 18, 9))));
}
test('changing system size repaints an unchanged fixed-pixel cue without a new timestamp', async () => {
  const f = fixedLabel(49);
  try {
    await settle();
    assert.equal(f.view.windowBox.width, 24);
    const original = f.view.cue;
    f.view.fontSize = 73.5; f.view.schedule(); await settle();
    assert.equal(f.view.windowBox.width, 27); assert.equal(f.view.windowBox.left, 898);
    assert.strictEqual(f.view.cue, original);
    f.view.fontSize = 49; f.view.schedule(); await settle();
    assert.equal(f.view.windowBox.width, 24); assert.equal(f.view.windowBox.left, 901);
    f.view.schedule(); await settle();
    assert.deepEqual(f.requests.map(r => [r.width, r.runs[0].size]), [[18, 14], [18, 14], [18, 14]]);
  } finally { f.view.aboutToDisappear(); }
});
test('a delayed fixed-pixel render cannot publish stale padding after successive size changes', async () => {
  const wait = deferred(); let calls = 0;
  const f = fixedLabel(49, r => ++calls === 1 ? wait.promise : Promise.resolve(measured(r.width, 18, 18, 9)));
  try {
    f.view.fontSize = 60; f.view.schedule();
    f.view.fontSize = 73.5; f.view.schedule();
    wait.resolve(measured(18, 18, 18, 9)); await settle();
    assert.equal(f.view.windowBox.width, 27);
    assert.equal(calls, 2);
    assert.equal(f.events.filter(e => e[0] === 'captionDecode').length, 1);
  } finally { f.view.aboutToDisappear(); }
});
test('shared positioned wrapper dispatches VTT independently of ASS anchors', () => {
  const f = render('PositionedCaption', { cue: cue('line:20% align:start'), canvasWidth: 760, canvasHeight: 280 });
  const child = f.childViews.find(v => v.constructor.name === 'WebVttCaption');
  assert.ok(child); assert.equal(child.canvasWidth, 760); assert.equal(child.canvasHeight, 280);
  assert.equal(f.childViews.some(v => v.constructor.name === 'RichCaption'), false);
});
test('outline survives the final WebVTT reflow including mixed backgrounds and automatic lines', async () => {
  const style = new CaptionRenderStyle(); style.system = true; style.edge = 'uniform';
  const f = view({captionStyle:style,deviceDensity:2.25,cue:cue('', '<c.bg_blue>ABC</c>\nשלום')});
  try {
    await settle();
    assert.equal(f.requests.length,2);
    for (const request of f.requests) {
      assert.equal(request.outlineWidthPx,5);
      assert.equal(request.shadows.length,0);
      assert.equal(request.runs[0].background,0xff0000ff);
    }
  } finally { f.view.aboutToDisappear(); }
});
test('initial measured width and final paint width remain separate and unpainted maps are released', async () => {
  const f = view({ cue: cue('position:100%,end align:end') });
  try {
    await settle(); assert.deepEqual(f.requests.map(v => v.width), [1270, 1280]);
    assert.ok(f.requests.every(v => v.intrinsic === false && v.maxLines === 1000 && v.alignment === 'end'));
    assert.equal(f.view.box.left, 0); assert.equal(f.view.box.top, 666); assert.equal(f.view.picture.layoutWidth, 1280);
    assert.equal(f.events.filter(e => e[0] === 'captionDiscard').length, 1);
    assert.equal(f.requests[0].runs[0].background, 0x33000000);
  } finally { f.view.aboutToDisappear(); }
});
test('same-text metadata changes replace native alignment and position, without redundant unchanged requests', async () => {
  const f = view();
  try {
    await settle(); const old = f.requests.length; f.view.schedule(); await settle(); assert.equal(f.requests.length, old);
    f.view.cue = cue('line:20%,center position:25%,start size:40% align:start'); f.view.schedule(); await settle();
    assert.equal(f.requests.at(-1).alignment, 'start'); assert.equal(f.view.box.left, 320); assert.equal(f.view.box.top, 117);
    assert.equal(f.view.box.width, 518);
  } finally { f.view.aboutToDisappear(); }
});
test('invalid horizontal geometry and empty cues immediately clear an earlier picture', async () => {
  const f = view();
  try {
    await settle(); assert.ok(f.view.picture); const old = f.requests.length;
    f.view.cue = cue('size:0%'); f.view.schedule(); await settle();
    assert.equal(f.view.picture, undefined); assert.equal(f.view.box, undefined); assert.equal(f.view.issue, false); assert.equal(f.requests.length, old);
    f.view.cue = cue(); f.view.schedule(); await settle(); assert.ok(f.view.picture);
    f.view.canvasWidth = 0; f.view.schedule(); assert.equal(f.view.picture, undefined);
  } finally { f.view.aboutToDisappear(); }
});
test('line-only reflow and height-only resize cannot reuse the preceding placement', async () => {
  const edge = 'position:99.5%,start size:1% ';
  const f = view({ cue: cue(edge + 'line:10%') });
  try {
    await settle(); assert.equal(f.view.box.top, 72); assert.equal(f.view.box.width, 6); const old = f.requests.length;
    f.view.cue = cue(edge + 'line:20%'); f.view.schedule(); await settle(); assert.equal(f.view.box.top, 144);
    assert.equal(f.requests.length, old + 1);
    f.view.canvasHeight = 360; f.view.schedule(); await settle(); assert.equal(f.view.box.top, 72);
    f.view.cue = cue(edge + 'line:-2'); f.view.schedule(); await settle(); assert.equal(f.view.box.top, 276);
    f.view.cue = cue(edge); f.view.schedule(); await settle(); assert.equal(f.view.box.top, 306);
  } finally { f.view.aboutToDisappear(); }
});
test('absolute CSS pixels ignore window/font scale while relative sizes use each owning context once', async () => {
  const context = { vp2px: v => v * 2, px2vp: v => v / 2, fp2px: v => v * 7 };
  const f = view({ canvasWidth: 320, canvasHeight: 180, fontSize: 20, fontScale: 2, dialogPlatform: { context },
    cue: cue('', '<c.a>A</c>B', '::cue(.a) {font-size:24px;}') });
  try {
    await settle(); assert.deepEqual(f.requests.map(v => v.width), [620, 640]);
    assert.deepEqual(Array.from(f.requests[0].runs, v => v.size), [24, 80]); assert.equal(f.view.box.top, 306);
    f.view.captionStyle.system = true; f.view.schedule(); await settle();
    assert.deepEqual(Array.from(f.requests.at(-1).runs, v => v.size), [24, 40]);
  } finally { f.view.aboutToDisappear(); }
});
test('explicit transparent CSS background survives the user default and zero sizes never reach Drawing as zero', async () => {
  const f = view({ cue: cue('', '<c.a>A</c>B', '::cue(.a) {background-color:transparent;font-size:0px;}') });
  try {
    await settle(); assert.deepEqual(Array.from(f.requests[0].runs, v => [v.size, v.background]), [[0.01, 0], [40, 0x33000000]]);
    assert.equal(f.view.cue.runs[0].sizePx, 0);
  } finally { f.view.aboutToDisappear(); }
});
test('old measurement cannot replace a newer cue, and close prevents late painting', async () => {
  const wait = deferred(); let calls = 0;
  const f = view({}, request => ++calls === 1 ? wait.promise : Promise.resolve(measured(request.width)));
  f.view.cue = cue('line:10% align:start', 'New'); f.view.schedule();
  wait.resolve(measured(1270)); await settle();
  assert.equal(f.view.box.top, 72); assert.equal(f.requests.at(-1).runs[0].text, 'New');
  assert.equal(f.events.filter(e => e[0] === 'captionDecode').length, 2);
  f.view.aboutToDisappear(); assert.equal(f.view.picture, undefined);
  const late = deferred(), closed = view({}, () => late.promise); closed.view.aboutToDisappear(); late.resolve(measured(1270)); await settle();
  assert.equal(closed.view.picture, undefined); assert.equal(closed.events.filter(e => e[0] === 'captionDecode').length, 0);
});
test('main and PiP use separate viewport metrics and cancellation owners', async () => {
  const wait = deferred(), main = view({}, () => wait.promise), pip = view({ canvasWidth: 320, canvasHeight: 180, fontSize: 20 });
  try {
    await settle(); main.view.aboutToDisappear(); wait.resolve(measured(1270)); await settle();
    assert.equal(main.view.picture, undefined); assert.equal(pip.view.picture.layoutWidth, 320); assert.equal(pip.view.box.top, 126);
    assert.deepEqual(pip.requests.map(v => v.width), [314, 320]);
  } finally { pip.view.aboutToDisappear(); }
});
test('missing native metrics fail explicitly and a new selection revision permits recovery', async () => {
  let fail = true; const f = view({}, request => Promise.resolve(fail ? frame(request.width) : measured(request.width)));
  try {
    await settle(); assert.equal(f.view.picture, undefined); assert.equal(f.view.issue, true);
    fail = false; f.view.cue.revision = 'retry'; f.view.schedule(); await settle();
    assert.equal(f.view.issue, false); assert.ok(f.view.picture);
  } finally { f.view.aboutToDisappear(); }
});
// Media3 SubtitlePainter expands only the window, in addition to the text layout padding.
for (const [settings, font, textLeft, textWidth, left, width] of [
  ['size:50%', 40, 77, 165, 72, 175],
  ['position:0%,start size:50%', 40, 0, 165, 0, 170],
  ['position:100%,end size:50%', 40, 155, 165, 150, 170],
  ['size:50%', 20, 78, 163, 75, 169],
  ['size:100%', 40, 0, 320, 0, 320]
]) {
  test('window padding leaves final layout unchanged ' + settings + ' at ' + font, async () => {
    const style = new CaptionRenderStyle(); style.system = true; style.window = '#55000000';
    const f = view({ canvasWidth: 320, canvasHeight: 180, fontSize: font, captionStyle: style,
      cue: cue(settings, '<c.a>A</c>', '::cue(.a) {font-size:16px; background-color:blue;}') });
    try {
      await settle();
      assert.equal(f.requests.at(-1).runs[0].size, 16);
      assert.equal(f.requests.at(-1).runs[0].background, 0xFF0000FF);
      assert.equal(f.view.box.left, textLeft); assert.equal(f.view.picture.layoutWidth, textWidth);
      assert.equal(f.view.windowBox?.left, left); assert.equal(f.view.windowBox.width, width);
      assert.equal(f.view.windowBox.top, f.view.box.top);
      f.view.canvasWidth = 0; f.view.schedule(); assert.equal(f.view.windowBox, undefined);
    } finally { f.view.aboutToDisappear(); }
  });
}
test('positioned output uses pixels for native pictures and window color only inside the cue', () => {
  const style = new CaptionRenderStyle(); style.window = '#55000000';
  const f = render('WebVttCaption', { cue: cue(), captionStyle: style, canvasWidth: 320, canvasHeight: 180,
    picture: { ...measured(100), bitmap: {} }, box: { left: 50, top: 60, width: 100 }, windowBox: { left: 45, top: 60, width: 110 } });
  const nodes = flat(f.roots), image = nodes.find(n => n.type === 'Image');
  assert.equal(image.attrs.width[0], '104px');
  assert.deepEqual(JSON.parse(JSON.stringify(nodes.find(n => n.type === 'Stack' && n.attrs.position).attrs.position[0])), { x: 50, y: 60 });
  const windows = nodes.filter(n => n.attrs.backgroundColor?.[0] === '#55000000');
  assert.equal(windows.length, 1);
  assert.equal(windows[0].attrs.width[0], '110px'); assert.equal(windows[0].attrs.height[0], '54px');
  assert.equal(windows[0].attrs.position[0].x, 45); assert.equal(windows[0].attrs.position[0].y, 60);
  assert.ok(nodes.indexOf(windows[0]) < nodes.indexOf(image));
  assert.equal(nodes.find(n => n.attrs.id?.[0] === '').attrs.backgroundColor, undefined);
});
function mainCaption(props = {}, scale = 1) {
  const f = render('Player', { alive: true, visible: true, frameReady: true, state: 'paused', immersive: true,
    controlsVisible: true, route: { item: { Id: 'demo', Type: 'Movie', Name: 'Test' }, sources: [] },
    surfaceWidth: 760, surfaceHeight: 280, viewportWidth: 760, viewportHeight: 280,
    positionedSubtitles: [cue('', 'ABC\nשלום')], ...props }, scale);
  const nodes = flat(f.roots);
  const slot = nodes.find(n => n.attrs.id?.[0] === 'playerWebVttSpace');
  const captions = f.childViews.filter(v => v.constructor.name === 'PositionedCaption');
  return { f, nodes, slot, captions };
}
for (const [width, height, scale] of [[760, 280, 1], [320, 700, 1], [760, 280, 2], [320, 700, 2]]) {
  test('immersive controls reserve measured WebVTT space ' + [width, height, scale], () => {
    const props = { options: true, viewportWidth: width, viewportHeight: height, surfaceWidth: width, surfaceHeight: height };
    const { f, nodes, slot } = mainCaption(props, scale);
    assert.ok(slot);
    const controls = nodes.find(n => n.type === 'Scroll');
    assert.ok(nodes.indexOf(slot) < nodes.indexOf(controls));
    assert.equal(slot.attrs.hitTestBehavior[0], 1);
    assert.equal(slot.attrs.flexGrow[0], 1); assert.equal(slot.attrs.flexShrink[0], 0);
    assert.ok(slot.attrs.height[0] >= 52 && slot.attrs.height[0] < height / 2);
    const resize = slot.attrs.onAreaChange[0];
    resize({}, { height: '98.5', position: { y: '78.5' } });
    assert.equal(f.view.webVttHeight, 98.5); assert.equal(f.view.webVttTop, 78.5);
    resize({}, { height: NaN, position: { y: -2 } });
    assert.equal(f.view.webVttHeight, 98.5); assert.equal(f.view.webVttTop, 78.5);
    const next = mainCaption({ ...props, webVttHeight: f.view.webVttHeight, webVttTop: f.view.webVttTop }, scale);
    assert.equal(next.captions.length, 1);
    assert.equal(next.captions[0].canvasHeight, 98.5); assert.equal(next.captions[0].canvasWidth, width);
    const layer = next.nodes.find(n => n.type === 'Stack' && n.attrs.position?.[0]?.y === 78.5);
    assert.equal(layer.attrs.height[0], 98.5); assert.equal(layer.attrs.hitTestBehavior[0], 1);
    assert.equal(layer.attrs.clip[0], true); assert.equal(next.nodes.filter(n => n.type === 'XComponent').length, 1);
  });
}
for (const state of [{ controlsVisible: false }, { controlsLocked: true }, { immersive: false }]) {
  test('full video canvas ignores the previous WebVTT control area ' + JSON.stringify(state), () => {
    const { slot, captions } = mainCaption({ ...state, webVttHeight: 84, webVttTop: 70 });
    assert.equal(slot, undefined); assert.equal(captions.length, 1);
    assert.equal(captions[0].canvasHeight, 280);
  });
}
test('simultaneous WebVTT cues share the measured canvas while scrubbing', () => {
  const cues = subtitleContentAt(parseWebVtt('WEBVTT\n\n00:00.000 --> 00:10.000\nOne\n\n00:00.000 --> 00:08.000 line:30%\nTwo\n'), 500).positioned;
  const { captions } = mainCaption({ positionedSubtitles: cues, webVttHeight: 125, webVttTop: 70, sliderPreview: 1000 });
  assert.equal(captions.length, 2);
  assert.ok(captions.every(c => c.canvasHeight === 125));
  assert.deepEqual(Array.from(captions, c => c.cue.text).sort(), ['One', 'Two']);
});
test('switching off, losing visibility or entering PiP removes the control reservation and cues', () => {
  for (const state of [{ positionedSubtitles: [] }, { visible: false }, { pipActive: true }, { locked: true }, { frameReady: false }]) {
    const { slot, captions } = mainCaption(state);
    assert.equal(slot, undefined); assert.equal(captions.length, 0);
  }
});
(async () => { for (const [name, run] of tests) { await run(); console.log('PASS ' + name); }
  console.log(`${tests.length} WebVTT ArkUI callback regressions passed. Actual native drawing, Player/PiP and decoder acceptance remain separate.`);
})().catch(e => { console.error(e); process.exitCode = 1; });
