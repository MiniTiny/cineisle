// Real generated clients and account store. Network replies and media contents are fixtures.
const fs = require('node:fs'), path = require('node:path');
const f = require('./catalog-contract-fixture.cjs').make('series-resume-queue');
const { A, h, assert, response, page, observed } = f;
const tests = [], test = (name, action) => tests.push({ name, action });
const series = { Id: 'show', Name: 'Show', Type: 'Series' };
const ep = (n, more = {}) => ({
  Id: 'e' + n, Name: 'Episode ' + n, Type: 'Episode', IndexNumber: n, SeriesId: series.Id,
  SeasonId: 'one', ParentIndexNumber: 1, RunTimeTicks: 1200000000, ...more
});
const empty = ep(2, { MediaSources: [] });
const missing = ep(2, { LocationType: 'Virtual', MediaSources: [{ Id: 'ghost' }] });
const ready = ep(3, { MediaSources: [{ Id: 'movie' }] });
const play = () => A.detailPlayback(series);
const streams = () => f.requests().filter(r => r.url.pathname.endsWith('/PlaybackInfo')).map(r => r.url.pathname.split('/').at(-2));
const calls = name => f.requests().filter(r => r.url.pathname.endsWith('/' + name));
function setup(rows, { version, anchor = ep(2), mode, server = true, batch = 1, queue, preference } = {}) {
  const c = f.client(version);
  if (mode) A.saveAutoNext(mode);
  f.provider(url => {
    if (url.pathname.endsWith('/NextUp')) return response(page([anchor]));
    if (url.pathname.endsWith('/Episodes')) {
      const offset = Number(url.searchParams.get('startIndex'));
      return queue ? queue(offset) : response(page(rows.slice(offset, offset + batch), rows.length));
    }
    if (url.pathname.endsWith('/Users/Me')) {
      return preference ? preference() : response({ Id: c.session.userId, Configuration: { EnableNextEpisodeAutoPlay: server } });
    }
    if (url.pathname.endsWith('/PlaybackInfo')) return response({ MediaSources: [{ Id: 'stream' }] });
    assert.fail('Unexpected HTTP operation');
  });
}
for (const version of ['10.8.9', '10.10.0']) {
  for (const [kind, first] of [['missing', missing], ['empty', empty]]) {
    test(version + ' starts at the confirmed season anchor and skips ' + kind, async check => {
      setup([first, ready, ep(4)], { version });
      const route = await play();
      check(() => {
        assert.equal(route.item.Id, 'e3');
        assert.deepEqual(streams(), ['e3']);
        assert.equal(calls('Me').length, 1);
        const pages = calls('Episodes').map(r => r.url);
        assert.deepEqual(pages.map(u => u.searchParams.get('startIndex')), ['0', '1', '2']);
        for (const url of pages) {
          assert.ok(url.pathname.endsWith('/Shows/show/Episodes'));
          const query = url.searchParams;
          assert.equal(query.get('seasonId'), 'one'); assert.equal(query.get('startItemId'), 'e2');
          assert.equal(query.get('userId'), 'a'); assert.equal(query.get('limit'), '200');
          assert.deepEqual(query.getAll('fields'), ['MediaSources']); assert.equal(query.has('isMissing'), false);
        }
      });
    });
  }
  test(version + ' uses a later confirmed position and tolerates a server returning earlier rows', async check => {
    setup([ep(1), ep(2, { UserData: { PlaybackPositionTicks: 370000000 } }), ready], {version});
    const route = await play();
    check(() => {
      assert.equal(route.item.UserData.PlaybackPositionTicks, 370000000);
      assert.deepEqual(streams(), ['e2']); assert.equal(calls('Me').length, 0);
    });
  });
  test(version + ' preserves NextUp user data when omitted and honors restart', async check => {
    setup([ep(2)], {version, anchor: ep(2, { UserData: { PlaybackPositionTicks: 140000000 } })});
    const keep = await play(), restart = await A.detailPlayback(series, '', false, true);
    check(() => {
      assert.equal(keep.item.UserData.PlaybackPositionTicks, 140000000);
      assert.equal(restart.item.UserData.PlaybackPositionTicks, 0);
    });
  });
}
for (const [name, opts, allowed] of [
  ['server off', {server: false}, false], ['local off', {mode: 'off'}, false],
  ['local on', {mode: 'on', server: false}, true]
]) test('skipping a placeholder respects ' + name, async check => {
  setup([missing, ready], opts);
  const {value, error} = await observed(play());
  check(() => {
    assert.equal(calls('Me').length, opts.mode ? 0 : 1);
    if (allowed) { assert.ifError(error); assert.equal(value.item.Id, 'e3'); }
    else assert.equal(error?.message, 'no_playable_episode');
    assert.deepEqual(streams(), allowed ? ['e3'] : []);
  });
});
for (const [name, rows, expected, options] of [
  ['anchor unavailable', [], 'no_playable_episode'],
  ['only virtual', [missing], 'no_playable_episode'],
  ['lost anchor', [ready], 'episode_queue_failed'],
  ['wrong season', [empty, ep(3, { SeasonId: 'two' })], 'episode_queue_failed'],
  ['wrong series', [empty, ep(3, { SeriesId: 'other' })], 'episode_queue_failed'],
  ['no confirmed season', [ep(2, {SeasonId: undefined, MediaSources: []}), ready], 'no_playable_episode', {anchor: ep(2, {SeasonId: undefined})}],
  ['duplicate after playable target', [empty, ready, ep(2)], 'episode_queue_failed'],
  ['restricted starting row', [ep(2, { PlayAccess: 'None', MediaSources: [] }), ready], 'play_not_allowed'],
  ['restricted later row', [missing, ep(3, { PlayAccess: 'None' }), ep(4)], 'play_not_allowed'],
  ['HTTP 403 after a valid first page', [], 'permission_denied', {queue: n => n ? response({}, 403) : response(page([ep(2)], 2))}],
  ['invalid location', [ep(2, { LocationType: 'unknown' })], 'api_response_invalid'],
  ['authentication while reading preference', [empty, ready], 'login_expired', {preference: () => response({}, 401)}]
]) test('no substitute or playback request after ' + name, async check => {
  setup(rows, options);
  const r = await observed(play());
  check(() => { assert.equal(r.error?.message, expected); assert.deepEqual(streams(), []); });
});
test('UUID aliases retain the refreshed identity, the local file and its subtitles', async check => {
  const id = 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa', alias = 'AAAAAAAA-AAAA-AAAA-AAAA-AAAAAAAAAAAA';
  setup([ep(2, {Id: alias, MediaSources: []}), ready], { anchor: ep(2, {Id: id}) });
  const file = path.join(A.local.directory, 'current.mp4');
  fs.writeFileSync(file, 'fixture');
  A.downloads = [{id, path: file, state: 'complete', item: ep(2, {Id: id}), mediaSourceId: 'local',
    subtitles: [{path: 'current.srt'}]}];
  const route = await play();
  check(() => {
    assert.equal(route.item.Id, alias); assert.equal(route.mediaSourceId, 'local');
    assert.equal(route.filePath, file); assert.equal(route.subtitles[0].path, 'current.srt');
    assert.equal(calls('Me').length, 0); assert.deepEqual(streams(), []);
  });
});
for (const step of ['page', 'preference']) test('changing accounts cancels the delayed ' + step, async check => {
  const wait = h.deferred(), entered = h.deferred();
  const hold = () => { entered.resolve(); return wait.promise; };
  setup([empty, ready], step === 'page' ? {queue: hold} : {preference: hold});
  const run = observed(play()); await entered.promise;
  h.activate('other');
  wait.resolve(response(step === 'page' ? page([ep(2)], 2) : {Id: 'a', Configuration: {EnableNextEpisodeAutoPlay: true}}));
  const {error} = await run;
  check(() => {
    assert.equal(error?.message, 'login_required'); assert.deepEqual(streams(), []);
    assert.equal(calls('Episodes').length, step === 'page' ? 1 : 2);
    assert.equal(A.experience.snapshot().serverAutoNext, undefined);
  });
});
if (require.main === module) f.run(tests).catch(error => { console.error(error); process.exitCode = 1; });
module.exports = tests;
