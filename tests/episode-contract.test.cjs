const f=require('./catalog-contract-fixture.cjs').make('episode-queue');
const {assert,h,A,client,response,page,observed,movie}=f;
const tests=[],test=(name,action)=>tests.push({name,action}),ids=items=>items.map(v=>v.Id);
const episode=(id,extra={})=>movie(id,{Type:'Episode',SeriesId:'series',SeasonId:'season',ParentIndexNumber:1,IndexNumber:Number(id),...extra});
function supply(values,version='10.10.0') {f.provider(url=>url.pathname.endsWith('/System/Info/Public')?response({ProductName:'Jellyfin Server',Version:version,Id:'server'}):response(page(Number(url.searchParams.get('startIndex'))===0?values.slice(0,200):values.slice(200),values.length)));}
for(const version of ['10.8.9','10.10.0'])for(const count of [0,199,200,201])test(`episode queue actual ${version} ${count}`,async check=>{
 client(version,true);const values=Array.from({length:count},(_,i)=>episode(i));supply(values,version);const result=await observed(A.seriesEpisodes('series'));
 check(()=>{assert.ifError(result.error);assert.deepEqual(ids(result.value),ids(values));const queries=f.requests().filter(r=>r.phase==='request');assert.deepEqual(queries.map(r=>r.url.searchParams.get('limit')),Array(count>200?2:1).fill('200'));assert.deepEqual(queries.map(r=>r.url.searchParams.get('startIndex')),count>200?['0','200']:['0']);assert.equal(f.requests()[0].phase,'version');for(const {url}of queries){assert.ok(url.pathname.endsWith('/Shows/series/Episodes'));assert.equal(url.searchParams.get('isMissing'),'false');assert.deepEqual(url.searchParams.getAll('fields'),['MediaSources']);assert.equal(url.searchParams.has('sortBy'),false);assert.equal(url.searchParams.get('userId'),'a');}});
});
test('episode queue actual short-page offsets',async check=>{
 client();const values=[episode(0),episode(1),episode(2)];f.provider(url=>response(page(Number(url.searchParams.get('startIndex'))===0?values.slice(0,1):values.slice(1),3)));const result=await observed(A.seriesEpisodes('series'));check(()=>{assert.ifError(result.error);assert.deepEqual(ids(result.value),ids(values));assert.deepEqual(f.requests().map(r=>r.url.searchParams.get('startIndex')),['0','1']);});
});
const bad=[['gap',[page([],1)]],['overflow',[page([episode(0)],0)]],['duplicate',[page([episode(0),episode(0)],2)]],['cross-duplicate',[page([episode(0)],2),page([episode(0)],2)]],['total-drift',[page([episode(0)],2),page([episode(1)],3)]],['invalid-item',[page([null],1)]],['invalid-type',[page([movie('a',{SeriesId:'series'})],1)]],['wrong-series',[page([episode(0,{SeriesId:'other'})],1)]],['invalid-total',[page([],NaN)]],['missing-total',[{Items:[]}]]];
for(const [name,pages]of bad)test('episode queue independent '+name,async check=>{
 const c=client();let calls=0;c.episodePage=async()=>f.trace().call('domain',()=>pages[calls++]||page([],-1));const result=await observed(A.seriesEpisodes('series'));check(()=>{assert.equal(result.error?.message,'episode_queue_failed');assert.ok(calls<=pages.length);});
});
for(const mode of ['detail-series','detail-season','next','previous'])test('episode queue actual consumer '+mode,async check=>{
 client();const values=Array.from({length:201},(_,i)=>episode(i));f.provider(url=>{
  if(url.pathname.endsWith('/PlaybackInfo'))return response({MediaSources:[{Id:'source',Container:'mp4'}],PlaySessionId:'play'});
  if(url.pathname.endsWith('/NextUp'))return response(page([]));
  const start=Number(url.searchParams.get('startIndex'));return response(page(start===0?values.slice(0,200):values.slice(200),201));
 });
 const result=await observed(mode.startsWith('detail')?A.detailPlayback(movie(mode==='detail-series'?'series':'season',{Type:mode==='detail-series'?'Series':'Season',SeriesId:'series'})):mode==='next'?A.nextPlayback({item:values[199],offline:false}):A.previousPlayback({item:values[200],offline:false}));
 check(()=>{assert.ifError(result.error);assert.equal(result.value.item.Id,mode==='next'?'200':mode==='previous'?'199':'0');assert.equal(result.value.mediaSourceId,'source');const queries=f.requests().filter(r=>r.url.pathname.endsWith('/Episodes'));assert.deepEqual(queries.map(r=>r.url.searchParams.get('limit')),['200','200']);assert.deepEqual(queries.map(r=>r.url.searchParams.get('startIndex')),['0','200']);});
});
test('episode queue switched account rejects late page',async check=>{
 client();const gate=h.deferred();f.provider(()=>gate.promise);const pending=observed(A.seriesEpisodes('series'));await f.settle();h.activate('b');gate.resolve(response(page([episode(0)])));const result=await pending;check(()=>assert.equal(result.error?.message,'login_required'));
});
for(const status of [401,403,500])test('episode queue HTTP error '+status,async check=>{
 client();f.provider(()=>response({},status));const result=await observed(A.seriesEpisodes('series'));check(()=>{assert.equal(result.error?.message,({401:'login_expired',403:'permission_denied',500:'http_failed:500'})[status]);if(status===500)assert.equal(result.error.status,500);});
});
const showId = '1c30901463354511ae94e45e6df724a4';
const showAlias = '1C309014-6335-4511-AE94-E45E6DF724A4';
const episodeId = 'a446096426b64fdcbb702729696414dd';
const episodeAlias = 'A4460964-26B6-4FDC-BB70-2729696414DD';
for (const version of ['10.8.9', '10.10.0']) {
  for (const direction of ['nextPlayback', 'previousPlayback']) test('queue uses the refreshed UUID anchor ' + direction + ' ' + version, async check => {
    client(version);
    const current = episode(9, { Id: episodeId, SeriesId: showId });
    const values = [episode(1, { SeriesId: showAlias }), episode(2, { Id: episodeAlias, SeriesId: showAlias }), episode(3, { SeriesId: showAlias })];
    f.provider(url => {
      if (url.pathname.endsWith('/PlaybackInfo')) return response({ MediaSources: [{ Id: 'source', Container: 'mp4' }] });
      return response(page(Number(url.searchParams.get('startIndex')) === 0 ? values.slice(0, 1) : values.slice(1), 3));
    });
    const result = await observed(A[direction]({ item: current, offline: false }));
    check(() => {
      assert.ifError(result.error);
      const expected = direction === 'nextPlayback' ? '3' : '1';
      assert.equal(result.value.item.Id, expected);
      assert.equal(result.value.item.SeriesId, showAlias);
      const calls = f.requests().map(r => r.url);
      assert.equal(calls.length, 3);
      assert.ok(calls.slice(0, 2).every(url => url.pathname.endsWith('/Shows/' + showId + '/Episodes')));
      assert.deepEqual(calls.slice(0, 2).map(url => url.searchParams.get('startIndex')), ['0', '1']);
      assert.ok(calls[2].pathname.endsWith('/Items/' + expected + '/PlaybackInfo'));
    });
  });

  test('queue rejects cross-page UUID duplicates before reading a source ' + version, async check => {
    client(version);
    f.provider(url => response(page([Number(url.searchParams.get('startIndex')) === 0 ?
      episode(1, { Id: episodeId }) : episode(2, { Id: episodeAlias })], 2)));
    const result = await observed(A.nextPlayback({ item: episode(0), offline: false }));
    check(() => {
      assert.equal(result.error?.message, 'episode_queue_failed');
      assert.deepEqual(f.requests().map(r => r.url.searchParams.get('startIndex')), ['0', '1']);
    });
  });
}
test('queue keeps opaque IDs case sensitive', async check => {
  client();
  f.provider(() => response(page([episode(1, { Id: 'chapter' }), episode(2, { Id: 'CHAPTER' })])));
  const result = await observed(A.seriesEpisodes('series'));
  check(() => { assert.ifError(result.error); assert.deepEqual(ids(result.value), ['chapter', 'CHAPTER']); });
});
const available = number => episode(number, { LocationType: 'FileSystem', MediaSources: [{ Id: 'v' + number }] });
const virtual = number => episode(number, { LocationType: 'Virtual', MediaSources: [{ Id: 'placeholder' }] });
const empty = number => episode(number, { LocationType: 'Remote', MediaSources: [] });
test('a missing season identity cannot expand playback to the entire show', async check => {
  client();
  const invalid = { ...movie('season', { Type: 'Season', SeriesId: 'series' }), Id: '' };
  const result = await observed(A.detailPlayback(invalid));
  check(() => {
    assert.equal(result.error?.message, 'episode_order_unknown');
    assert.equal(f.requests().length, 0);
  });
});
test('a season from a different series cannot open an episode queue', async check => {
  client();
  const other = movie('season', { Type: 'Season', SeriesId: 'another' });
  const result = await observed(A.seriesEpisodes('series', other));
  check(() => {
    assert.equal(result.error?.message, 'episode_order_unknown');
    assert.equal(f.requests().length, 0);
  });
});
function queueReplies(values) {
  f.provider(url => {
    if (url.pathname.endsWith('/PlaybackInfo')) return response({ MediaSources: [{ Id: 'stream' }] });
    if (url.pathname.endsWith('/NextUp')) return response(page([]));
    const start = Number(url.searchParams.get('startIndex'));
    return response(page(values.slice(start, start + 2), values.length));
  });
}
for (const version of ['10.8.9', '10.10.0']) {
  for (const [kind, row] of [['empty', empty(2)], ['virtual', virtual(2)]]) {
    for (const direction of ['nextPlayback', 'previousPlayback']) {
      for (const local of [false, true]) test('updated ' + kind + ' position ' + direction + (local ? ' from file ' : ' from stream ') + version, async check => {
        client(version);
        const item = episode(9, { Id: episodeId });
        queueReplies([available(1), virtual(8), { ...row, Id: episodeAlias }, available(3), available(4)]);
        const result = await observed(A[direction]({ item, offline: local, onlineEpisodeQueue: true }));
        check(() => {
          assert.ifError(result.error);
          const target = direction === 'nextPlayback' ? '3' : '1';
          assert.equal(result.value?.item.Id, target);
          assert.equal(item.IndexNumber, 9);
          const calls = f.requests().map(r => r.url);
          assert.deepEqual(calls.slice(0, -1).map(url => url.searchParams.get('startIndex')), ['0', '2', '4']);
          assert.ok(calls.at(-1).pathname.endsWith('/Items/' + target + '/PlaybackInfo'));
        });
      });
    }
  }
  test('refreshed empty position cannot skip a denied next item ' + version, async check => {
    client(version);
    queueReplies([available(1), { ...empty(2), Id: episodeAlias }, { ...available(3), PlayAccess: 'None' }, available(4)]);
    const result = await observed(A.nextPlayback({ item: episode(1, { Id: episodeId, IndexNumber: 3 }), offline: false }));
    check(() => {
      assert.equal(result.error?.message, 'play_not_allowed');
      assert.ok(f.requests().every(r => r.url.pathname.endsWith('/Episodes')));
    });
  });
  test('full series starts after an unlinked page ' + version, async check => {
    client(version);
    queueReplies([episode(1, { SeriesId: null }), episode(2, { SeasonId: undefined }), available(4), available(3)]);
    const result = await observed(A.detailPlayback(movie('series', { Type: 'Series' })));
    check(() => {
      assert.ifError(result.error);
      assert.equal(result.value.item.Id, '3');
      const urls = f.requests().map(r => r.url);
      assert.ok(urls[0].pathname.endsWith('/NextUp'));
      assert.deepEqual(urls.slice(1, -1).map(url => url.searchParams.get('startIndex')), ['0', '2']);
      assert.ok(urls.slice(1, -1).every(url => !url.searchParams.has('seasonId')));
      assert.ok(urls.at(-1).pathname.endsWith('/Items/3/PlaybackInfo'));
    });
  });
  for (const direction of ['nextPlayback', 'previousPlayback']) {
    const forward = direction === 'nextPlayback';
    for (const local of [false, true]) test('skip unlinked neighbors ' + direction + ' local=' + local + ' ' + version, async check => {
      client(version);
      const first = available(1);
      const last = episode(4, { SeasonId: 'two', ParentIndexNumber: 2, IndexNumber: 1 });
      queueReplies([first, episode(2, { SeasonId: null }), episode(3, { SeriesId: '' }), last]);
      const result = await observed(A[direction]({ item: forward ? first : last, offline: local, onlineEpisodeQueue: true }));
      check(() => {
        assert.ifError(result.error);
        const id = forward ? '4' : '1';
        assert.equal(result.value.item.Id, id);
        const urls = f.requests().map(r => r.url);
        assert.deepEqual(urls.slice(0, -1).map(url => url.searchParams.get('startIndex')), ['0', '2']);
        assert.ok(urls.at(-1).pathname.endsWith('/Items/' + id + '/PlaybackInfo'));
      });
    });
    test('keep playing position for an unlinked anchor ' + direction + ' ' + version, async check => {
      client(version);
      queueReplies([available(1), episode(9, { Id: episodeAlias, SeasonId: undefined }), available(3), available(8)]);
      const result = await observed(A[direction]({ item: episode(2, { Id: episodeId }), offline: false }));
      check(() => {
        assert.ifError(result.error);
        assert.equal(result.value.item.Id, forward ? '3' : '1');
      });
    });
  }
  for (const [name, row, message] of [
    ['duplicate', available(2), 'episode_queue_failed'],
    ['other series', episode(3, { SeriesId: 'other', SeasonId: null }), 'episode_queue_failed'],
    ['denied', episode(3, { PlayAccess: 'None' }), 'play_not_allowed']
  ]) test('full queue after incomplete row still rejects ' + name + ' ' + version, async check => {
    client(version);
    queueReplies([available(1), episode(2, { SeriesId: null }), row, available(4)]);
    const result = await observed(A.nextPlayback({ item: episode(1), offline: false }));
    check(() => {
      assert.equal(result.error?.message, message);
      assert.deepEqual(f.requests().map(r => r.url.searchParams.get('startIndex')), ['0', '2']);
    });
  });
  test('resume requires a confirmed series even after a valid anchor ' + version, async check => {
    client(version);
    queueReplies([available(1), episode(2, { SeriesId: null })]);
    const result = await observed(A.seriesEpisodes('series', episode(1)));
    check(() => assert.equal(result.error?.message, 'episode_queue_failed'));
  });
  test('season candidates require both parents ' + version, async check => {
    client(version);
    queueReplies([episode(1, { SeriesId: undefined }), episode(2, { SeasonId: null }), available(3)]);
    const result = await observed(A.seriesEpisodes('series', movie('season', { Type: 'Season', SeriesId: 'series' })));
    check(() => {
      assert.ifError(result.error);
      assert.deepEqual(ids(result.value), ['3']);
    });
  });
  test('season skips an unlinked page at raw offsets ' + version, async check => {
    client(version);
    const selected = movie('season', { Type: 'Season', SeriesId: 'series' });
    queueReplies([episode(1, { SeriesId: null }), episode(2, { SeasonId: undefined }), available(4), available(3)]);
    const result = await observed(A.detailPlayback(selected));
    check(() => {
      assert.ifError(result.error);
      assert.equal(result.value.item.Id, '3');
      const calls = f.requests().map(r => r.url);
      assert.deepEqual(calls.slice(0, -1).map(url => url.searchParams.get('startIndex')), ['0', '2']);
      assert.ok(calls.at(-1).pathname.endsWith('/Items/3/PlaybackInfo'));
    });
  });
  for (const [name, last, error] of [
    ['duplicate', available(1), 'episode_queue_failed'],
    ['foreign series', episode(3, { SeriesId: 'other', SeasonId: null }), 'episode_queue_failed'],
    ['no members', episode(3, { SeasonId: '' }), 'no_playable_episode'],
    ['denied', episode(3, { PlayAccess: 'None' }), 'play_not_allowed']
  ]) test('season after incomplete page ' + name + ' ' + version, async check => {
    client(version);
    queueReplies([episode(1, { SeriesId: undefined }), episode(2, { SeasonId: null }), last]);
    const result = await observed(A.detailPlayback(movie('season', { Type: 'Season', SeriesId: 'series' })));
    check(() => {
      assert.equal(result.error?.message, error);
      assert.deepEqual(f.requests().map(r => r.url.searchParams.get('startIndex')), ['0', '2']);
    });
  });
  test('season playback requests only the selected season on every page ' + version, async check => {
    client(version);
    const selected = movie('season', { Type: 'Season', SeriesId: 'series' });
    const rows = [virtual(1), available(5), available(2)];
    f.provider(url => {
      if (url.pathname.endsWith('/PlaybackInfo')) return response({ MediaSources: [{ Id: 'stream' }] });
      if (url.searchParams.get('seasonId') !== 'season') return response({}, 500);
      const offset = Number(url.searchParams.get('startIndex'));
      return response(page(rows.slice(offset, offset + 1), rows.length));
    });
    const result = await observed(A.detailPlayback(selected));
    check(() => {
      assert.ifError(result.error);
      assert.equal(result.value.item.Id, '2');
      const calls = f.requests().map(r => r.url);
      assert.equal(calls.length, 4);
      assert.ok(calls.at(-1).pathname.endsWith('/Items/2/PlaybackInfo'));
      for (const [index, url] of calls.slice(0, -1).entries()) {
        assert.ok(url.pathname.endsWith('/Shows/series/Episodes'));
        const q = url.searchParams;
        assert.deepEqual(q.getAll('seasonId'), ['season']);
        assert.equal(q.has('startItemId'), false);
        assert.equal(q.get('startIndex'), String(index));
        assert.equal(q.get('isMissing'), 'false');
        assert.deepEqual(q.getAll('fields'), ['MediaSources']);
      }
    });
  });
  test('a server ignoring seasonId cannot substitute another season ' + version, async check => {
    client(version);
    queueReplies([episode(1, { SeasonId: 'different' }), virtual(2)]);
    const result = await observed(A.detailPlayback(movie('season', { Type: 'Season', SeriesId: 'series' })));
    check(() => {
      assert.equal(result.error?.message, 'no_playable_episode');
      assert.equal(f.requests().length, 1);
      assert.equal(f.requests()[0].url.searchParams.get('seasonId'), 'season');
    });
  });
  for (const mode of ['next', 'previous', 'series', 'season']) test('online queue availability ' + mode + ' ' + version, async check => {
    client(version);
    queueReplies([virtual(1), empty(2), available(3), empty(4), virtual(5), available(6)]);
    const result = await observed(mode === 'next' ? A.nextPlayback({ item: episode(3), offline: false }) :
      mode === 'previous' ? A.previousPlayback({ item: episode(6), offline: false }) :
      A.detailPlayback(movie(mode, { Type: mode === 'series' ? 'Series' : 'Season', SeriesId: 'series' })));
    check(() => {
      assert.ifError(result.error);
      const expected = mode === 'next' ? '6' : '3';
      assert.equal(result.value.item.Id, expected);
      const calls = f.requests().map(r => r.url);
      assert.deepEqual(calls.filter(u => u.pathname.endsWith('/Episodes')).map(u => u.searchParams.get('startIndex')), ['0', '2', '4']);
      for (const url of calls.filter(u => u.pathname.endsWith('/Episodes'))) {
        assert.equal(url.searchParams.get('seasonId'), mode === 'season' ? 'season' : null);
        assert.equal(url.searchParams.has('startItemId'), false);
      }
      assert.deepEqual(calls.filter(u => u.pathname.endsWith('/PlaybackInfo')).map(u => u.pathname.split('/').at(-2)), [expected]);
    });
  });
  test('only placeholders end the queue without preparing a stream ' + version, async check => {
    client(version);
    queueReplies([episode(1), virtual(2), empty(3)]);
    const result = await observed(A.nextPlayback({ item: episode(1), offline: false }));
    check(() => {
      assert.ifError(result.error); assert.equal(result.value, undefined);
      assert.equal(f.requests().length, 2);
    });
  });
  test('omitted source information remains eligible for playback lookup ' + version, async check => {
    client(version);
    queueReplies([episode(1), episode(2, { MediaSources: null }), available(3)]);
    const result = await observed(A.nextPlayback({ item: episode(1), offline: false }));
    check(() => {
      assert.ifError(result.error); assert.equal(result.value.item.Id, '2');
      assert.ok(f.requests().at(-1).url.pathname.endsWith('/Items/2/PlaybackInfo'));
    });
  });
  test('local copy remains eligible when the server returns no sources ' + version, async check => {
    client(version);
    const fs = require('node:fs'), path = require('node:path');
    const file = path.join(A.local.directory, 'episode-test.mp4');
    fs.writeFileSync(file, 'local episode');
    A.downloads = [{ id: '2', item: episode(2), state: 'complete', path: file, mediaSourceId: 'local' }];
    queueReplies([episode(1), empty(2), available(3)]);
    const result = await observed(A.nextPlayback({ item: episode(1), offline: false }));
    check(() => {
      assert.ifError(result.error); assert.equal(result.value.offline, true);
      assert.equal(result.value.filePath, file); assert.equal(result.value.mediaSourceId, 'local');
      assert.ok(f.requests().every(r => r.url.pathname.endsWith('/Episodes')));
    });
  });
}
for (const [name, values, message] of [
  ['duplicate placeholder', [episode(1), virtual(2), available(2)], 'episode_queue_failed'],
  ['foreign placeholder', [episode(1), { ...empty(2), SeriesId: 'foreign' }, available(3)], 'episode_queue_failed'],
  ['denied episode', [episode(1), { ...empty(2), PlayAccess: 'None' }, available(3)], 'play_not_allowed'],
  ['malformed location', [episode(1), episode(2, { LocationType: ['Virtual'] }), available(3)], 'api_response_invalid'],
  ['unusable source data', [episode(1), episode(2, { MediaSources: [{}] }), available(3)], 'api_response_invalid']
]) test('queue does not hide ' + name, async check => {
  client(); queueReplies(values);
  const result = await observed(A.nextPlayback({ item: episode(1), offline: false }));
  check(() => {
    assert.equal(result.error?.message, message);
    assert.ok(f.requests().every(r => r.url.pathname.endsWith('/Episodes')));
  });
});
if(require.main===module)f.run(tests).catch(error=>{console.error(error);process.exitCode=1;});module.exports=tests;
