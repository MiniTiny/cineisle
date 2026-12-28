const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const h = require('./feature-regression.test.cjs');
const ui = require('./brand-forms.test.cjs');
h.load('utils/Strings.ets').initializeStrings(h.context.resourceManager);
process.env.TZ = 'UTC';
let locale = 'en-US';
const system = h.platform.get('@ohos.i18n').System;
system.getAppPreferredLanguage = () => locale;
const episode = (extra = {}) => ({ Id: 'episode', Name: 'Episode one', Type: 'Episode',
  PremiereDate: '2024-07-19T12:34:00.0000000Z', ProductionYear: 2024, ...extra });
const tests = [], test = (name, action) => tests.push({ name, action });
const format = item => h.load('service/MediaDates.ets').episodePremiereDate(item);
const metadata = (item, premiere = format(item)) => h.load('utils/DetailPresentation.ets').detailMetadata(item, '', premiere);
function page(item, width = 360, height = 740, scale = 1, usingCache = false) {
  return ui.render('Detail', { item, loaded: true, busy: false, locked: false, usingCache,
    viewportWidth: width, viewportHeight: height }, scale);
}
const summaries = f => ui.flat(f.roots).filter(n => n.type === 'Text').map(n => n.args[0]);
// The independent fixed phone uses DateFormat.SHORT, not the production formatter.
test('actual SDK episode detail shows full short date instead of only the year', () => {
  locale = 'en-US'; assert.ok(summaries(page(episode())).includes('7/19/24'));
});
for (const [language, expected] of [['zh-CN', '2024/7/19'], ['en-US', '7/19/24'], ['sv-SE', '2024-07-19'], ['fr-FR', '19/07/2024']]) {
  test('short date follows current application language ' + language, () => {
    locale = language; assert.equal(format(episode()), expected);
    assert.equal(metadata(episode()).summary, expected);
  });
}
for (const [width, height, scale, usingCache] of [[320, 640, 1, false], [360, 740, 2, true], [760, 280, 1, false], [760, 280, 2, true]]) {
  test('actual SDK full date stays in scroll on window/font/cache ' + [width, height, scale, usingCache], () => {
    locale = 'sv-SE'; const f = page(episode(), width, height, scale, usingCache), all = ui.flat(f.roots);
    const date = all.find(n => n.type === 'Text' && n.args[0] === '2024-07-19');
    assert.ok(date); const scroll = all.find(n => n.type === 'Scroll');
    assert.ok(ui.flat(scroll.children).includes(date)); assert.equal(date.attrs.width[0], '100%');
    assert.equal(date.attrs.maxLines, undefined); assert.equal(date.attrs.height, undefined);
  });
}
test('premiere date is used even when production year describes a different year', () => {
  locale = 'en-US'; assert.equal(metadata(episode({ ProductionYear: 2020 })).summary, '7/19/24');
});
test('existing runtime and rating follow the full date without changing their formatting', () => {
  locale = 'en-US'; const value = metadata(episode({ RunTimeTicks: 600000000, CommunityRating: 8.1 }));
  assert.match(value.summary, /^7\/19\/24 · runtime_minutes:1 · community_score:8\.1$/);
});
for (const kind of ['Movie', 'Series', 'Season', 'Person', 'BoxSet']) {
  test('non-episode metadata keeps original year/range and does not invoke date formatting ' + kind, () => {
    const item = episode({ Type: kind, Status: 'Ended', EndDate: '2025-01-01T00:00:00Z' });
    const previous = system.getAppPreferredLanguage; system.getAppPreferredLanguage = () => { throw Error('must not query locale'); };
    try { assert.equal(format(item), ''); assert.equal(metadata(item, 'injected date').summary, '2024 – 2025'); }
    finally { system.getAppPreferredLanguage = previous; }
  });
}
for (const value of [undefined, '', 'bad', '2024', '2024-07-19', '2023-02-29T00:00:00Z', '2024-02-30T00:00:00Z',
  '2024-00-19T00:00:00Z', '2024-13-19T00:00:00Z', '2024-07-00T00:00:00Z', '2024-07-32T00:00:00Z',
  '2024-07-19T24:00:00Z', '2024-07-19T12:60:00Z', '2024-07-19T12:34:60Z', '2024-07-19T12:34:00+24:00',
  '0000-07-19T12:34:00Z', '2024-07-19T12:34:00Z trailing', ' '.repeat(10000), {}, 42]) {
  test('invalid or absent timestamp never invents a calendar date ' + JSON.stringify(value)?.slice(0, 75), () => {
    const item = episode({ PremiereDate: value }); assert.equal(format(item), '');
    assert.equal(metadata(item).summary, '2024');
  });
}
test('leap day and submillisecond .NET precision are accepted', () => {
  locale = 'en-US'; assert.equal(format(episode({ PremiereDate: '2024-02-29T12:34:56.123456789Z' })), '2/29/24');
});
test('native locale failure preserves the existing year instead of breaking the detail page', () => {
  const previous = system.getAppPreferredLanguage; system.getAppPreferredLanguage = () => { throw Error('native locale EIO'); };
  try { assert.equal(format(episode()), ''); assert.equal(metadata(episode()).summary, '2024'); }
  finally { system.getAppPreferredLanguage = previous; }
});
test('invalid native locale preserves existing year', () => {
  locale = '@invalid'; assert.equal(format(episode()), ''); assert.equal(metadata(episode()).summary, '2024');
});
for (const [zone, language, input, expected] of [
  ['UTC', 'en-US', '2024-07-19T23:30:00Z', '7/19/24'],
  ['Asia/Shanghai', 'en-US', '2024-07-19T23:30:00Z', '7/20/24'],
  ['America/Los_Angeles', 'en-US', '2024-07-19T01:30:00Z', '7/18/24'],
  ['Europe/Stockholm', 'sv-SE', '2024-07-19T23:30:00Z', '2024-07-20'],
  ['America/Los_Angeles', 'en-US', '2024-07-19T01:30:00', '7/18/24'],
  ['UTC', 'en-US', '2024-07-19T01:30:00+02:00', '7/18/24']
]) {
  test('timestamp instant follows actual process time zone ' + [zone, language, input], () => {
    const code = `const h=require('./tests/feature-regression.test.cjs');h.platform.get('@ohos.i18n').System.getAppPreferredLanguage=()=>${JSON.stringify(language)};process.stdout.write(JSON.stringify(h.load('service/MediaDates.ets').episodePremiereDate(${JSON.stringify(episode({ PremiereDate: input }))})));`;
    const raw = spawnSync(process.execPath, ['-e', code], { cwd: require('node:path').resolve(__dirname, '..'), env: { ...process.env, TZ: zone }, encoding: 'utf8', timeout: 60000 });
    assert.equal(raw.error, undefined); assert.equal(raw.signal, null); assert.equal(raw.status, 0, raw.stderr);
    assert.equal(JSON.parse(raw.stdout), expected);
  });
}
for (const version of ['10.8.9', '10.10.0']) for (const offline of [false, true]) {
  test('actual detail lifecycle preserves full date through REST/cache ' + [version, offline], async () => {
    h.reset(); locale = 'sv-SE';
    const { AppService } = h.load('service/AppService.ets');
    const { JellyfinClient } = h.load('service/JellyfinClient.ets');
    const client = new JellyfinClient({ ...h.activate().session }, version); AppService.useClient(client);
    const item = episode();
    if (offline) {
      AppService.local.saveSnapshot(h.snapshot([item]));
      AppService.snapshot = AppService.local.snapshot();
      AppService.experience.update(state => { state.offline = true; });
    } else { h.queue.push(h.response(item)); }
    h.setRoute({ item: { Id: item.Id, Name: 'List summary', Type: 'Episode' } });
    const detail = new (h.load('pages/Detail.ets').Detail)(); await detail.aboutToAppear();
    assert.equal(detail.loaded, true); assert.equal(detail.busy, false); assert.equal(detail.message, '');
    assert.equal(detail.item.PremiereDate, '2024-07-19T12:34:00.0000000Z');
    assert.equal(detail.usingCache, offline); assert.equal(h.requests.length, offline ? 0 : 1);
    const rendered = page(detail.item, 360, 740, 1, detail.usingCache);
    assert.ok(summaries(rendered).includes('2024-07-19'));
  });
}
if (require.main === module) (async () => {
  for (const { name, action } of tests) { await action(); console.log('PASS ' + name); }
  console.log(`${tests.length} episode premiere date tests passed. SDK fixtures do not prove native or real-server behavior.`);
})().catch(e => { console.error(e); process.exitCode = 1; });
module.exports = tests;
