const f = require('./home-contract-fixture.cjs');
const { assert, h, A, ProgressiveHome, loadHome, cachedHome, media, view, response, page, client, settle, observed } = f;
const tests = [], test = (name, action) => tests.push({ name, action });
for (const version of ['10.8.13', '10.10.0']) for (const cold of [false, true]) for (const [method, argument, limit] of [['resume', undefined, 6], ['latest', '', 30], ['latest', 'library', 12], ['nextUp', '', 9], ['nextUp', 'series', 9]]) {
  const name = `home actual ${method} ${argument || 'global'} ${version} ${cold ? 'cold' : 'warm'}`;
  test(name, async check => {
    const c = client(version, cold);
    f.provider((phase, url) => phase === 'version' ? response({ Id: 'server', ProductName: 'Jellyfin Server', Version: version }) : phase === 'latest' ? response([media('item')]) : response(page([media('item')])));
    const result = await observed(argument === undefined ? c[method]() : c[method](argument)), requests = f.requests(), query = requests.at(-1)?.url.searchParams;
    check(() => {
      assert.ifError(result.error); assert.equal(query.get('limit'), String(limit)); assert.equal(requests.length, cold ? 2 : 1);
      const legacy = version === '10.8.13' && method !== 'nextUp';
      assert.equal(query.get('userId'), legacy ? null : 'a');
      if (legacy) assert.ok(requests.at(-1).url.pathname.startsWith('/jellyfin/Users/a/Items/'));
      if (cold) assert.equal(requests[0].phase, 'version');
      if (method === 'resume') {
        assert.deepEqual(query.getAll('includeItemTypes'), ['Movie', 'Episode']);
        assert.equal(query.has('mediaTypes'), false);
      }
      if (method === 'nextUp') assert.equal(query.get('seriesId'), argument || null);
      if (method === 'latest') { assert.equal(query.get('parentId'), argument || null); assert.deepEqual(query.getAll('includeItemTypes'), argument ? [] : ['Movie', 'Series']); }
    });
  });
}
test('home resume retry filters before limiting and preserves positions in server order', async check => {
  const c = client(), updates = [];
  const items = ['Video', 'Episode', 'Movie', 'MusicVideo', 'Movie', 'Episode', 'Episode', 'Movie', 'Movie']
    .map((Type, index) => ({
      ...media('item-' + index), Type, SeriesId: 'show', SeasonId: 'season',
      UserData: { PlaybackPositionTicks: (10 - index) * 10000000 }
    }));
  let attempts = 0;
  f.provider((phase, url) => {
    if (phase !== 'resume') return response(page([]));
    if (++attempts === 1) return response({}, 503);
    const query = url.searchParams, types = query.getAll('includeItemTypes');
    const allowed = items.filter(item => !types.length || types.includes(item.Type));
    return response(page(allowed.slice(0, Number(query.get('limit')))));
  });
  const loader = new ProgressiveHome(c, update => updates.push(update));
  await loader.start([]);
  const failed = updates.at(-1);
  loader.retry('resume');
  await settle();
  const finished = updates.at(-1);
  check(() => {
    assert.equal(failed.failures.length, 1);
    assert.equal(finished.failures.length, 0);
    assert.equal(attempts, 2);
    const rows = finished.sections.find(section => section.id === 'resume').items;
    assert.deepEqual(rows.map(item => item.Id), ['item-1', 'item-2', 'item-4', 'item-5', 'item-6', 'item-7']);
    assert.deepEqual(rows.map(item => item.UserData.PlaybackPositionTicks), [90000000, 80000000, 60000000, 50000000, 40000000, 30000000]);
  });
});
const episode = (id, extra = {}) => ({
  ...media(id), Type: 'Episode', SeriesId: 'show', SeasonId: 'season', ...extra
});
const ids = sections => sections.map(section => [section.id, ...section.items.map(item => item.Id)]);
function mixedFeed(phase) {
  const broken = [episode('orphan', { SeriesId: null }), episode('unscoped', { SeasonId: '' }),
    episode('self', { SeriesId: 'self' }), episode('same', { SeriesId: 'season' })];
  const unsupported = { ...media('music'), Type: 'MusicVideo' };
  if (phase === 'views') return response(page([view('a', 'movies'), view('b', 'boxsets')]));
  if (phase === 'resume') return response(page([unsupported, ...broken,
    episode('watch', { UserData: { PlaybackPositionTicks: 51000000 } }), media('film'), { ...media('series'), Type: 'Series' }]));
  if (phase === 'nextup') return response(page([media('movie'), ...broken,
    episode('late', { IndexNumber: 9, PlayAccess: 'None' }), episode('early', { IndexNumber: 1, LocationType: 'Virtual' })]));
  return response([unsupported, { ...media('set'), Type: 'BoxSet' }, ...broken,
    { ...media('show'), Type: 'Series' }, { ...media('invalid-season'), Type: 'Season' },
    { ...media('season'), Type: 'Season', SeriesId: 'show' }, episode('live'), media('recent')]);
}
for (const version of ['10.8.13', '10.10.0']) for (const entry of ['batch', 'progressive', 'Index']) {
  test(entry + ' keeps supported home cards in server order ' + version, async check => {
    const c = client(version);
    f.provider((phase, url) => phase === 'latest' && url.searchParams.get('parentId') === 'b'
      ? response([{ ...media('video'), Type: 'Video' }]) : mixedFeed(phase));
    let sections;
    if (entry === 'batch') sections = await loadHome(c);
    if (entry === 'progressive') {
      const updates = [];
      await new ProgressiveHome(c, update => updates.push(update)).start([]);
      sections = updates.at(-1).sections;
    }
    if (entry === 'Index') {
      const p = h.page({ tab: 1 });
      await p.load();
      sections = p.homeSections;
    }
    check(() => {
      const expected = [['resume', 'watch', 'film'], ['nextup', 'late', 'early'],
        ['library-a', 'set', 'show', 'season', 'live', 'recent']];
      assert.deepEqual(ids(sections), expected);
      assert.equal(sections[0].items[0].UserData.PlaybackPositionTicks, 51000000);
      assert.equal(sections[1].items[0].PlayAccess, 'None');
      assert.equal(sections[1].items[1].MissingEpisode, true);
      if (entry === 'Index') assert.deepEqual(ids(A.local.home()), expected);
      assert.equal(f.requests().filter(r => r.phase !== 'capabilities').length, 5);
      assert.equal(f.requests().filter(r => r.phase === 'capabilities').length, entry === 'Index' ? 1 : 0);
    });
  });
}
const previewRows = () => [
  { id: 'resume', kind: 'resume', name: '', libraryId: '', items: [media('film')] },
  { id: 'nextup', kind: 'nextup', name: '', libraryId: '', items: [episode('old')] },
  ...['a','b'].map(id => ({ id: 'library-' + id, kind: 'latest', name: id, libraryId: id, items: [media('old-' + id)] }))
];
for (const phase of ['resume', 'nextup', 'views', 'latest']) {
  for (const code of [404, 408, 429, 'invalid', 503]) {
    test('home preview ' + phase + ' after ' + code + ' keeps only eligible cached cards', async check => {
      client();
      const saved = previewRows();
      A.local.saveHome(saved);
      let recover = false;
      const id = { views: 'libraries', latest: 'library-a' }[phase] || phase;
      f.provider((step, url) => {
        const parent = url.searchParams.get('parentId');
        if (!recover && step === phase && (step !== 'latest' || parent === 'a')) {
          return code === 'invalid' ? response({ unexpected: true }) : response({}, code);
        }
        if (step === 'views') return response(page([view('a', 'movies'), view('b', 'movies')]));
        if (step === 'latest') return response([media('live-' + parent)]);
        return response(page([f.shelfItem(step, 'live-' + step)]));
      });
      const p = h.page({ tab: 1 });
      await p.load();
      const before = ids(p.homeSections), failures = p.homeFailures.map(row => row.id);
      const flags = [p.usingCache, ...saved.map(row => p.homeLoader.isCached(row.id))];
      const disk = A.local.home(), start = f.requests().length;
      recover = true;
      p.homeLoader.retry(id); await settle();
      check(() => {
        const live = [['resume', 'live-resume'], ['nextup', 'live-nextup'], ['library-a', 'live-a'], ['library-b', 'live-b']];
        const affected = live.map(([key]) => key === id || (phase === 'views' && key.startsWith('library-')));
        const keep = code === 503;
        assert.deepEqual(failures, [id]);
        assert.deepEqual(before, live.flatMap((row, i) => !affected[i] ? [row] : keep ? [ids(saved)[i]] : []));
        assert.deepEqual(flags, [keep, ...affected.map(hit => hit && keep)]);
        assert.deepEqual(disk, saved);
        const retry = phase === 'views' ? ['views', 'latest', 'latest'] : [phase];
        assert.deepEqual(f.requests().slice(start).map(r => r.phase), [...retry, 'capabilities']);
        assert.deepEqual(ids(p.homeSections), live);
        assert.deepEqual(ids(A.local.home()), live);
        assert.equal(p.usingCache, false); assert.deepEqual(p.homeFailures, []);
      });
    });
  }
}
test('views rejection also retires flat legacy previews while an unrelated resume request is pending', async check => {
  const c = client('10.8.13'), updates = [], gate = h.deferred();
  const loader = new ProgressiveHome(c, value => updates.push(value));
  f.provider(phase => phase === 'resume' ? gate.promise : response({}, phase === 'views' ? 410 : 503));
  const done = loader.start([...previewRows().slice(0, 2),
    { id: 'cached', kind: 'cached', libraryId: '', name: '', items: [media('legacy')] }]);
  await settle();
  const during = updates.at(-1);
  gate.resolve(response(page([media('live')]))); await done;
  check(() => {
    assert.equal(during.busy, true); assert.deepEqual(ids(during.sections), [['resume', 'film'], ['nextup', 'old']]);
    assert.equal(loader.isCached('cached'), false); assert.equal(loader.isCached('nextup'), true);
    assert.deepEqual(ids(updates.at(-1).sections), [['resume', 'live'], ['nextup', 'old']]);
  });
});
test('a failed retry can retire the last cached card without removing live siblings', async check => {
  const c = client(), updates = [], loader = new ProgressiveHome(c, value => updates.push(value));
  let code = 503;
  f.provider(phase => phase === 'nextup' ? response({}, code) :
    response(page(phase === 'resume' ? [media('live')] : [])));
  await loader.start(previewRows());
  const first = updates.at(-1);
  code = 404; loader.retry('nextup'); await settle();
  const second = updates.at(-1);
  code = 503; loader.retry('nextup'); await settle();
  check(() => {
    assert.equal(first.cached, true); assert.deepEqual(ids(first.sections), [['resume', 'live'], ['nextup', 'old']]);
    assert.equal(second.cached, false); assert.deepEqual(ids(second.sections), [['resume', 'live']]);
    assert.deepEqual(ids(updates.at(-1).sections), [['resume', 'live']]);
  });
});
test('disabling automatic cache during a home read revokes all previews on the next publication', async check => {
  const { NetworkPolicy } = h.load('utils/NetworkOptions.ts'), previous = NetworkPolicy.snapshot();
  const c = client(), gate = h.deferred(), updates = [];
  f.provider(phase => phase === 'resume' ? gate.promise : response({}, 503));
  const loader = new ProgressiveHome(c, value => updates.push(value));
  const done = loader.start(previewRows());
  try {
    await settle();
    NetworkPolicy.publish({ ...previous, autoCache: false });
    gate.resolve(response(page([media('live')]))); await done;
    check(() => {
      assert.equal(updates[0].cached, true); assert.equal(updates.at(-1).cached, false);
      assert.deepEqual(ids(updates.at(-1).sections), [['resume', 'live']]);
      assert.equal(updates.at(-1).failures.length, 2);
    });
  } finally { NetworkPolicy.publish(previous); }
});
test('saved preview discards unusable cards without rewriting storage and retry retires empty results', async check => {
  client();
  const invalid = episode('broken', { SeasonId: 'bad/path' });
  const saved = [
    { id: 'resume', kind: 'resume', libraryId: '', name: '', items: [invalid, media('keep')] },
    { id: 'nextup', kind: 'nextup', libraryId: '', name: '', items: [media('movie'), episode('next')] },
    { id: 'library-x', kind: 'latest', libraryId: 'x', name: 'X', items: [invalid, media('recent')] }
  ];
  A.local.saveHome(saved);
  let retry = false;
  f.provider(phase => retry && phase === 'nextup' ? response(page([invalid, media('not-an-episode')])) : response({}, 503));
  const p = h.page({ tab: 1 });
  await p.load();
  const initial = ids(p.homeSections);
  retry = true;
  p.homeLoader.retry('nextup');
  await settle();
  check(() => {
    assert.deepEqual(initial, [['resume', 'keep'], ['nextup', 'next'], ['library-x', 'recent']]);
    assert.deepEqual(ids(p.homeSections), [['resume', 'keep'], ['library-x', 'recent']]);
    assert.equal(p.homeLoader.isCached('nextup'), false);
    assert.deepEqual(p.homeFailures.map(row => row.id).sort(), ['libraries', 'resume']);
    assert.deepEqual(A.local.home(), saved);
  });
});
test('a malformed item still fails its section before any unsupported types are filtered', async check => {
  const c = client(), updates = [];
  f.provider(phase => phase === 'resume' ? response(page([media('valid'), { Type: 'Video', Name: 'no ID' }])) : response(page([])));
  await new ProgressiveHome(c, update => updates.push(update)).start([]);
  check(() => {
    assert.deepEqual(updates.at(-1).sections, []);
    assert.deepEqual(updates.at(-1).failures.map(r => [r.id, r.message]), [['resume', 'api_response_invalid']]);
  });
});
for (const entry of ['batch', 'progressive', 'Index', 'cached']) test('home library matrix ' + entry, async check => {
  const c = client(), libraries = [view('movie','movies'),view('show','tvshows'),view('box','boxsets'),view('missing'),view('empty',''),view('unknown','music')];
  f.provider((phase, url) => phase === 'views' ? response(page(libraries)) : phase === 'latest' ? response([media('item-' + url.searchParams.get('parentId'))]) : response(page([f.shelfItem(phase)])));
  let sections;
  if (entry === 'batch') sections = await loadHome(c);
  if (entry === 'progressive') { const updates = []; await new ProgressiveHome(c, value => updates.push(value)).start([]); sections = updates.at(-1).sections; }
  if (entry === 'Index') { const p = h.page({ tab: 1 }); await p.load(); sections = p.homeSections; }
  if (entry === 'cached') sections = cachedHome(h.snapshot(libraries.map(v => media('item-'+v.Id)),libraries,libraries.map(v => ({ libraryId:v.Id,itemIds:['item-'+v.Id] }))));
  check(() => {
    assert.deepEqual(sections.filter(s=>s.libraryId).map(s=>s.libraryId), ['movie','show','box','missing','empty']);
    if (entry !== 'cached') {
      assert.deepEqual(f.requests().filter(r=>r.phase==='latest').map(r=>r.url.searchParams.get('limit')),Array(5).fill('12'));
      assert.equal(f.requests().find(r=>r.phase==='resume').url.searchParams.get('limit'),'6');
      assert.equal(f.requests().find(r=>r.phase==='nextup').url.searchParams.get('limit'),'9');
    }
  });
});
for (const count of [3,4,5]) test('home scheduler count ' + count, async check => {
  client(); let active=0,peak=0,calls=0; const pending=[];
  const source={resume:async()=>[],nextUp:async()=>[],libraries:async()=>f.trace().call('views',()=>Array.from({length:count},(_,i)=>view('v'+i,'movies'))),latest:id=>f.trace().call('scheduler',()=>{calls++;active++;peak=Math.max(peak,active);const gate=h.deferred();pending.push(gate);return gate.promise.finally(()=>active--);})};
  const loader=new ProgressiveHome(source,()=>{}),op=loader.start([]);await settle();const initial=calls;
  while(pending.length){pending.splice(0).forEach(g=>g.resolve([]));await settle();}await op;
  check(()=>{assert.equal(initial,Math.min(count,4));assert.equal(peak,Math.min(count,4));assert.equal(calls,count);});
});
test('home retry waits when four slots are occupied',async check=>{
  client();let active=0,peak=0;const pending=[],calls=[],updates=[];
  const source={resume:async()=>[],nextUp:async()=>[],libraries:async()=>Array.from({length:6},(_,i)=>view('v'+i,'movies')),latest:id=>{calls.push(id);active++;peak=Math.max(peak,active);const gate=h.deferred();pending.push(gate);return gate.promise.finally(()=>active--);}};
  const loader=new ProgressiveHome(source,u=>updates.push(u)),op=loader.start([]);await settle();pending.shift().reject(Error('temporary'));await settle();const before=calls.length;
  loader.retry('library-v0');await settle();const after=calls.length;
  while(pending.length){pending.splice(0).forEach(g=>g.resolve([]));await settle();}await op;
  check(()=>{assert.equal(before,5);assert.equal(after,5);assert.equal(peak,4);assert.equal(calls.filter(id=>id==='v0').length,2);assert.equal(updates.at(-1).failures.length,0);});
});
test('home cancellation rejects late publications',async check=>{
  client();const gate=h.deferred(),updates=[];const loader=new ProgressiveHome({resume:()=>gate.promise,nextUp:async()=>[],libraries:async()=>[]},u=>updates.push(u));const op=loader.start([]);loader.cancel();const count=updates.length;gate.resolve([media('late')]);await op;await settle();check(()=>assert.equal(updates.length,count));
});
test('home authorization clears cache and cancels late results',async check=>{
  const c=client(),gate=h.deferred(),updates=[];
  f.provider(phase=>phase==='resume'?response({},401):phase==='nextup'?gate.promise:response(page([])));
  const op=new ProgressiveHome(c,u=>updates.push(u)).start([{id:'resume',kind:'resume',name:'',libraryId:'',items:[media('private')]}]);
  await settle();const count=updates.length,last=updates.at(-1);gate.resolve(response(page([media('late')])));await op;await settle();
  check(()=>{assert.deepEqual(last.sections,[]);assert.equal(last.cached,false);assert.deepEqual(last.failures,[]);assert.equal(last.error.message,'login_expired');assert.equal(updates.length,count);});
});
test('home partial HTTP error preserves independent shelves',async check=>{
  const c=client();f.provider((phase,url)=>phase==='views'?response(page([view('fail','movies')])):phase==='latest'?response({},500):response(page([f.shelfItem(phase)])));
  const updates=[];await new ProgressiveHome(c,u=>updates.push(u)).start([]);const last=updates.at(-1);
  check(()=>{assert.deepEqual(last.sections.map(s=>s.id),['resume','nextup']);assert.equal(last.failures.length,1);assert.equal(last.failures[0].message,'http_failed:500');});
});
test('home batch loader preserves all-or-nothing error',async check=>{
  const c=client();f.provider(phase=>phase==='resume'?response({},403):response(page([])));const result=await observed(loadHome(c));check(()=>assert.equal(result.error?.message,'permission_denied'));
});
test('home scoped next up through detail consumer',async check=>{
  const c=client();f.provider((phase,url)=>phase==='nextup'?response(page([{...media('episode'),Type:'Episode',SeriesId:'series',SeasonId:'one'}])):url.pathname.endsWith('/Items/series')?response({...media('series'),Type:'Series'}):url.pathname.endsWith('/Seasons')?response(page([])):assert.fail('Unexpected detail operation'));
  const result=await observed(h.load('service/DetailData.ets').loadDetail(c,'series'));
  check(()=>{assert.ifError(result.error);assert.equal(result.value.nextUp.Id,'episode');assert.equal(f.requests().find(r=>r.phase==='nextup').url.searchParams.get('limit'),'9');});
});
test('home scoped next up through playback consumer',async check=>{
  client();
  const next = {...media('episode'), Type: 'Episode', SeriesId: 'series', SeasonId: 'one'};
  f.provider((phase, url) => {
    if (phase === 'nextup') return response(page([next]));
    if (url.pathname.endsWith('/Episodes')) {
      assert.equal(url.searchParams.get('startItemId'), next.Id);
      return response(page([next]));
    }
    if (url.pathname.endsWith('/PlaybackInfo')) return response({MediaSources:[{Id:'source'}]});
    assert.fail('Unexpected playback operation');
  });
  const result=await observed(A.detailPlayback({...media('series'),Type:'Series'}));
  check(()=>{assert.ifError(result.error);assert.equal(result.value.item.Id,'episode');assert.equal(f.requests().find(r=>r.phase==='nextup').url.searchParams.get('limit'),'9');});
});
if(require.main===module)f.run(tests).catch(error=>{console.error(error);process.exitCode=1;});
module.exports=tests;
