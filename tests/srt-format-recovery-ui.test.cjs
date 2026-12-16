const assert = require('node:assert/strict');
const { render, flat } = require('./brand-forms.test.cjs');
const p = require('./player-regression.test.cjs');
const { parseSubtitles } = p.load('utils/Playback.ts');
const { PiPSubtitleController } = p.load('components/PiPSubtitle.ets');
const tests = [], test = (name, run) => tests.push([name, run]);
const cue = body => parseSubtitles('1\n00:00 --> 00:10\n' + body + '\n')[0];
test('SDK Span route retains recovered italic text without retaining the closed bold parent', () => {
  const f = render('RichCaption', { runs: cue('<b>A<i>B</b>C</i>D').runs });
  const spans = flat(f.roots).filter(n => n.type === 'Span');
  assert.deepEqual(spans.map(n => [n.args[0], n.attrs.fontWeight[0], n.attrs.fontStyle[0]]),
    [['A', 700, 0], ['B', 700, 1], ['C', 400, 1], ['D', 400, 0]]);
});
test('recovered superscript reaches the native request after its bold parent closes', () => {
  const value = cue('<b>A<sup>B</b>C</sup>D'), calls = [];
  const f = render('RichCaption', { runs: value.runs, identifier: 'recovery',
    captionRaster: { render: request => { calls.push(request); return new Promise(() => {}); } } });
  const child = f.childViews.find(n => typeof n.schedule === 'function'); assert.ok(child);
  try {
    child.aboutToAppear();
    flat(f.roots).find(n => n.attrs.onAreaChange && n.attrs.id?.[0] === 'recovery')
      .attrs.onAreaChange[0]({}, { width: 400 });
    assert.deepEqual(JSON.parse(JSON.stringify(calls[0].runs.map(r => [r.text, r.bold, r.baseline]))),
      [['A', true, 0], ['B', true, 9], ['C', false, 9], ['D', false, 0]]);
  } finally { child.aboutToDisappear(); }
});
test('Player rich text retains the recovered emphasis across the visible same-text frame', () => {
  const value = cue('<b>A<i>B</b>C</i>D');
  const f = render('Player', { alive: true, visible: true, frameReady: true, state: 'paused', immersive: true,
    controlsVisible: true, subtitle: value.text, subtitleRuns: value.runs, surfaceWidth: 760, surfaceHeight: 280,
    viewportWidth: 760, viewportHeight: 280, route: { item: { Id: 'movie', Name: 'SRT', Type: 'Movie' }, sources: [] } });
  const spans = flat(f.roots).filter(n => n.type === 'Span');
  assert.ok(spans.some(n => n.args[0] === 'C' && n.attrs.fontStyle[0] === 1 && n.attrs.fontWeight[0] === 400));
});
test('PiP reconstruction retains recovered runs and clears them on a same-text plain update', () => {
  p.reset(); const controller = new PiPSubtitleController(() => assert.fail());
  const value = cue('<b>A<i>B</b>C</i>D');
  try {
    controller.setText(value.text, value.runs, [], 'recovery');
    let node = controller.makeNode(p.systemPlatform.uiContext()).builderNode;
    assert.equal(node.params.runs[2].text, 'C'); assert.equal(node.params.runs[2].italic, true);
    controller.aboutToDisappear(); node = controller.makeNode(p.systemPlatform.uiContext()).builderNode;
    assert.equal(node.params.runs[2].italic, true); assert.equal(node.params.runs[2].bold, false);
    controller.setText(value.text, [], [], 'plain'); assert.equal(node.params.runs.length, 0);
  } finally { controller.dispose(); }
});
(async () => {
  for (const [name, run] of tests) { await run(); console.log('PASS ' + name); }
  console.log(`${tests.length} SRT formatting recovery UI regressions passed. Actual Harmony pixels and Player/PiP remain separate acceptance.`);
})().catch(error => { console.error(error); process.exitCode = 1; });
