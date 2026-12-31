// Golden unit styles were captured independently from Android framework and fixed Media3 binaries.
const assert = require('node:assert/strict'), fs = require('node:fs'), path = require('node:path');
const p = require('./player-regression.test.cjs');
const h = require('./feature-regression.test.cjs');
const { inlineSubtitle } = p.load('utils/InlineSubtitle.ts');
const { parseSubtitles, subtitleContentAt } = p.load('utils/Playback.ts');
const reference = JSON.parse(fs.readFileSync('tests/fixtures/srt-link-style-android.json'));
const tests = [], test = (name, run) => tests.push([name, run]);
const doc = (body, start = '00:00', end = '00:10') => `1\n${start} --> ${end}\n${body}\n\n`;
function units(content) {
  const result = [], runs = content.runs?.length ? content.runs : [{ text: content.text }];
  for (const run of runs) {
    for (let i = 0; i < run.text.length; ++i) {
      result.push({ color: run.color || '#FFFFFFFF', underline: !!run.underline,
        bold: !!run.bold, italic: !!run.italic });
    }
  }
  return result;
}
for (const fixture of reference.cases) test(`Android link style ${fixture.id}`, () => {
  const actual = fixture.mode === 'html' ? inlineSubtitle(fixture.source) : parseSubtitles(doc(fixture.source))[0];
  assert.equal(actual.text, fixture.text);
  assert.deepEqual(units(actual), fixture.units);
});
// Media3 1.2.1 SubripParser on Android API 34, CharacterStyle applied in span order.
// One character per UTF-16 unit. A dot is the unchanged paint, L is transparent link ink.
const ink = { '#00000000': 'L', '#FFFF0000': 'R', '#FF00FF00': 'G' };
for (const [name, source, text, colors, underlines, strikes] of [
  ['direct del', '<a href="x">A<del>B</del>C</a>D', 'ABCD', 'L...', 'u...', '.s..'],
  ['direct ins', '<a href="x">A<ins>B</ins>C</a>D', 'ABCD', 'L...', 'u...', '....'],
  ['bold ins', '<a href="x">A<b><ins>B</ins>C</b>D</a>E', 'ABCDE', 'LLLL.', 'uuuu.', '.....'],
  ['div del', '<div><a href="x">A<del>B</del>C</a>D</div>', 'ABCD\n\n', 'L.....', 'u.....', '.s....'],
  ['list del', '<ul><li><a href="x">A<del>B</del>C</a>D</li></ul>', 'ABCD\n\n', 'L.....', 'u.....', '.s....'],
  ['styled del', '<span style="color:lime; background:red"><a href="x">A<del>B</del>C</a>D</span>', 'ABCD', 'GGGG', 'u...', '.s..'],
  ['styled ins', '<span style="color:lime; background:red"><a href="x">A<ins>B</ins>C</a>D</span>', 'ABCD', 'GGGG', 'u...', '....'],
  ['closed font del', '<a href="x">A<font color="red">B</font><del>C</del>D</a>E', 'ABCDE', 'LL...', 'uu...', '..s..'],
  ['inner font del', '<a href="x">A<font color="red">B<del>C</del>D</font></a>E', 'ABCDE', 'LLLL.', 'uuuu.', '..s..'],
  ['qualified edit', '<a href="x">A<z:del>B</z:del>C</a>D', 'ABCD', 'LLL.', 'uuu.', '.s..'],
  ['style', '<a href="x">A<style>B</style>C</a>D', 'ABCD', 'L...', 'u...', '....'],
  ['style within emphasis', '<a href="x">A<i><style>B</style>C</i>D</a>E', 'ABCDE', 'LLLL.', 'uuuu.', '.....'],
  ['style within color', '<a href="x">A<span style="color:red"><style>B</style>C</span>D</a>E', 'ABCDE', 'LLLL.', 'uuuu.', '.....'],
  ['style within generic', '<a href="x">A<foo><style>B</style>C</foo>D</a>E', 'ABCDE', 'LLLL.', 'uuuu.', '.....'],
  ['empty anchor', '<a href="x">A<b><a></a>B</b>C</a>D', 'ABCD', '....', '....', '....'],
  ['nested anchor', '<a href="x">A<b><a>B</a>C</b>D</a>E', 'ABCDE', '.....', '.....', '.....'],
  ['inner color', '<a href="x">A<span style="color:red"><a>B</a>C</span>D</a>E', 'ABCDE', '.RR..', '.....', '.....'],
  ['restored after nested anchor', '<a href="x">A<b><a>B</a>C</b>D</a><a href="y">E</a>F', 'ABCDEF', '....L.', '....u.', '......'],
  ['nested empty href', '<a href="x">A<b><a href="">B</a>C</b>D</a>E', 'ABCDE', 'LLLL.', 'uuuu.', '.....'],
  ['nested bare href', '<a href="x">A<b><a href>B</a>C</b>D</a>E', 'ABCDE', 'LLLL.', 'uuuu.', '.....'],
  ['inner qualified', '<a href="x">A<i><x:a>B</x:a>C</i>D</a>E', 'ABCDE', '.....', '.....', '.....'],
  ['outer qualified', '<q:a href="x">A<b><a>B</a>C</b>D</q:a>E', 'ABCDE', '.....', '.....', '.....'],
  ['deeper', '<a href="x">A<i><a href="y">B<b><a>C</a></b>D</a>E</i>F</a>G', 'ABCDEFG', '.......', '.......', '.......'],
  ['new marker', '<a href="x">A<i><a>B<b><a href="y">C</a></b>D</a>E</i>F</a>G', 'ABCDEFG', '..L....', '..u....', '.......'],
  ['plain sibling', '<a href="x">A</a><a>B</a><a href="y">C</a>', 'ABC', 'L.L', 'u.u', '...'],
  ['no restart', '<a href="x">A<b><a/>B</b>C</a>D', 'ABCD', '....', '....', '....'],
  ['line break', '<a href="x">A<br><ins>字幕</ins>可见</a>D', 'A\n字幕可见D', 'LL.....', 'uu.....', '.......'],
  ['direct empty', '<a href="x">A<del/>B</a>C', 'ABC', 'L..', 'u..', '...'],
  ['strike', '<a href="x">A<strike>B</strike>C</a>D', 'ABCD', 'LLL.', 'uuu.', '.s..'],
  ['s', '<a href="x">A<s>B</s>C</a>D', 'ABCD', 'LLL.', 'uuu.', '.s..'],
  ['closed anchor', '<a href="x">A<a>B</a>C</a>D', 'ABCD', 'L...', 'u...', '....'],
  ['astral', '<a href="x">A<ins>🌍</ins>雪</a>D', 'A🌍雪D', 'L....', 'u....', '.....'],
  ['plain no href', '<a>A<b>B</b>C</a>D', 'ABCD', '....', '....', '....'],
  ['entity href', '<a href="x">A<b><a href="&amp;">B</a>C</b>D</a>E', 'ABCDE', 'LLLL.', 'uuuu.', '.....'],
  ['qualified anchor edit', '<q:a href="x">A<ins>B</ins>C</q:a>D', 'ABCD', 'LLLL', 'uuuu', '....'],
  ['style underlined', '<a href="x">A<u>B<style>C</style>D</u>E</a>F', 'ABCDEF', 'LLLLL.', 'uuuuu.', '......'],
]) test('Android anchor boundary ' + name, () => {
  const cue = parseSubtitles(doc(source))[0];
  assert.equal(cue.text, text);
  const runs = cue.runs?.length ? cue.runs : [{ text }];
  const mask = fn => Array.from(runs, run => fn(run).repeat(run.text.length)).join('');
  assert.equal(mask(run => run.color ? ink[run.color] ?? '?' : '.'), colors);
  assert.equal(mask(run => run.underline ? 'u' : '.'), underlines);
  assert.equal(mask(run => run.strike ? 's' : '.'), strikes);
});
test('closing a link retains the enclosing background, strike and unrelated later links', () => {
  const source = '<span style="color:lime; background:red"><a href="x">A<del>B</del>C</a></span><a href="y">D</a>';
  const cue = parseSubtitles(doc(source))[0];
  assert.deepEqual(Array.from(cue.runs, r => [r.text, r.background, r.underline, r.strike]), [
    ['A', '#FFFF0000', true, false], ['B', '#FFFF0000', false, true],
    ['C', '#FFFF0000', false, false], ['D', '', true, false]
  ]);
});
test('direct edit tags end a link before nesting depth is charged', () => {
  const prefix = '<b>'.repeat(63) + '<a href="x">A';
  assert.equal(inlineSubtitle(prefix + '<del>B</del>').text, 'AB');
  assert.throws(() => inlineSubtitle(prefix + '<strike>B</strike>'), /subtitle_failed/);
});
test('same-text SRT change makes an inserted phrase visible and clears at the end', () => {
  const cues = parseSubtitles(doc('<a href="x">AB</a>', '00:00', '00:02') +
    doc('<a href="x">A<ins>B</ins></a>', '00:02', '00:04'));
  assert.equal(subtitleContentAt(cues, 1999).runs[0].text, 'AB');
  const current = subtitleContentAt(cues, 2000);
  assert.equal(current.text, 'AB');
  assert.deepEqual(Array.from(current.runs, r => [r.text, r.color]), [['A', '#00000000'], ['B', '']]);
  assert.equal(subtitleContentAt(cues, 4000).text, '');
});
test('overlap,positioning and end boundaries retain transparent and colored anchor runs', () => {
  const cues = parseSubtitles(doc('{\\an7}<a href="x">😀</a>', '00:00', '00:03') +
    doc('<font color="red"><a href="y">B</a></font>', '00:01', '00:04'));
  const value = subtitleContentAt(cues, 1500);
  assert.equal(value.positioned[0].runs[0].color, '#00000000');
  assert.equal(value.positioned[0].runs[0].underline, true);
  assert.equal(value.flowRuns[0].color, '#FFFF0000');
  assert.equal(value.flowRuns[0].underline, true);
  assert.equal(subtitleContentAt(cues, 3000).positioned.length, 0);
  assert.equal(subtitleContentAt(cues, 4000).text, '');
});
test('href values never survive into the rendered caption model', () => {
  for (const href of ['javascript:unused()', 'file:///unused', 'https://example.invalid/private?secret=fixture']) {
    const value = parseSubtitles(doc(`<a href="${href}" onclick="unused()">A</a>`))[0];
    assert.equal(value.text, 'A'); assert.equal(value.runs[0].underline, true);
    assert.equal(JSON.stringify(value).includes(href), false);
  }
});
test('anchor styling preserves the existing4096 run limit and64-frame depth budget', () => {
  const source = '<a href="x">A</a>B'.repeat(2048);
  assert.equal(inlineSubtitle(source).runs.length, 4096);
  assert.throws(() => inlineSubtitle(source + '<a href="x">C</a>D'), /subtitle_failed/);
  assert.throws(() => inlineSubtitle('<b>'.repeat(64) + '<a href="x">A</a>'), /subtitle_failed/);
});
test('online same-text transitions publish anchor-only changes and off clears them', async () => {
  p.reset(); const { c } = p.rig({ subtitle: async () => doc('<a href="x">same</a>', '00:00', '00:02') + doc('same', '00:02', '00:04') });
  const values = []; c.view.caption = value => values.push(value);
  try {
    await c.open(p.route(), 'surface'); await p.settle(); await c.selectSubtitle('server:20');
    p.nativePlayers[0].emit('timeUpdate', 1000);
    assert.equal(values.at(-1).text, 'same'); assert.equal(values.at(-1).runs[0].color, '#00000000');
    assert.equal(values.at(-1).runs[0].underline, true);
    p.nativePlayers[0].emit('timeUpdate', 2500);
    assert.equal(values.at(-1).text, 'same'); assert.equal(values.at(-1).runs.length, 0);
    await c.selectSubtitle(''); assert.equal(values.at(-1).text, '');
  } finally { await c.close(); }
});
test('offline raw SRT reloads anchor styling without a format change or HTTP', async () => {
  h.reset(); const { OfflineSubtitles } = h.load('service/OfflineSubtitles.ets');
  const client = h.activate(), record = { id: 'movie', item: h.film('movie'), mediaSourceId: 'source',
    state: 'complete', progress: 1, path: path.join(h.directory, 'links.mp4'), subtitles: [] };
  fs.writeFileSync(record.path, 'video');
  const source = { Id: 'source', MediaStreams: [{ Type: 'Subtitle', Index: 8, Codec: 'subrip' }] };
  const raw = doc('<a href="x">A</a><font color="red"><a href="y">B</a></font>');
  client.subtitle = async () => raw;
  await OfflineSubtitles.fetch(record, client, () => true, () => {}, h.context, OfflineSubtitles.plan(record, source, h.directory));
  assert.equal(record.subtitles[0].state, 'ready'); assert.equal(fs.readFileSync(record.subtitles[0].path, 'utf8'), raw);
  client.subtitle = async () => { throw Error('unexpected network'); };
  const value = OfflineSubtitles.read(JSON.parse(JSON.stringify(record.subtitles[0])))[0];
  assert.deepEqual(Array.from(value.runs, r => [r.text, r.color, r.underline]), [['A', '#00000000', true], ['B', '#FFFF0000', true]]);
});
(async () => {
  for (const [name, run] of tests) { await run(); console.log('PASS ' + name); }
  console.log(`${tests.length} SRT link style regressions passed. Native rendering and Player/PiP remain separate acceptance.`);
})().catch(error => { console.error(error); process.exitCode = 1; });
