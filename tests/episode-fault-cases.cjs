const policy='entry/src/main/ets/utils/FeedRequests.ts',service='entry/src/main/ets/service/AppService.ets',adapter='entry/src/main/ets/service/JellyfinClient.ets',suite='episode-contract.test.cjs',recipes=[];
const add=(id,file,old,replacement,name)=>recipes.push({id,file,old,replacement,name,suite});
for(const delta of [-1,1])add('page-'+delta,policy,'pageItems: number = 200;',`pageItems: number = ${200+delta};`,'episode queue actual 10.10.0 201');
for(const consumer of ['detail-series','detail-season','next','previous'])add('consumer-'+consumer,adapter,'limit: EpisodeQueueRequests.pageItems','limit: 201','episode queue actual consumer '+consumer);
add('first-load-10.8',adapter,'limit: EpisodeQueueRequests.pageItems','limit: 199','episode queue actual 10.8.9 201');
add('offset-fixed',service,'client.episodePage(seriesId, episodes.length, resume, seasonId)','client.episodePage(seriesId, Math.floor(episodes.length / 200) * 200, resume, seasonId)','episode queue actual short-page offsets');
add('season-scope', adapter, 'seasonId: resume?.SeasonId || seasonId || undefined, startItemId: resume?.Id', 'seasonId: resume?.SeasonId || undefined, startItemId: resume?.Id',
  'season playback requests only the selected season on every page 10.10.0');
add('total-drift',service,"(total >= 0 && total !== page.TotalRecordCount)) { throw new Error('episode_queue_failed'); }","false) { throw new Error('episode_queue_failed'); }",'episode queue independent total-drift');
const capacity='(page.Items.length === 0 && episodes.length < total) || episodes.length + page.Items.length > total';
add('gap-remove',service,capacity,'episodes.length + page.Items.length > total','episode queue independent gap');
add('overflow-remove',service,capacity,'(page.Items.length === 0 && episodes.length < total)','episode queue independent overflow');
for (const [id, old, name] of [
  ['valid-item', '!validMediaItem(episode) || ', 'invalid-item'],
  ['type', "episode.Type !== 'Episode' ||", 'invalid-type'],
  ['series', ' ||\n          ((resume !== undefined || !!episode.SeriesId) && !MediaIdentity.same(episode.SeriesId, seriesId))', 'wrong-series'],
  ['duplicate', "if (ids.has(key)) { throw new Error('episode_queue_failed'); }", 'duplicate']
]) add(id, service, old, '', 'episode queue independent ' + name);
add('season-parents', service, 'if (!resume && !MediaIdentity.hasEpisodeParents(episode.Id, episode.SeriesId, episode.SeasonId)) { return false; }', '',
  'season candidates require both parents 10.10.0');
add('full-queue-parents', service, 'if (!resume && !MediaIdentity.hasEpisodeParents(episode.Id,',
  'if (seasonId && !MediaIdentity.hasEpisodeParents(episode.Id,', 'full series starts after an unlinked page 10.10.0');
add('unlinked-anchor', service, '(localOnly || MediaIdentity.hasEpisodeParents(row.Id, row.SeriesId, row.SeasonId))',
  'true', 'keep playing position for an unlinked anchor previousPlayback 10.10.0');
add('resume-series', service, 'resume !== undefined || !!episode.SeriesId', '!!episode.SeriesId',
  'resume requires a confirmed series even after a valid anchor 10.10.0');
add('series-uuid', service, '!MediaIdentity.same(episode.SeriesId, seriesId)', 'episode.SeriesId !== seriesId',
  'queue uses the refreshed UUID anchor nextPlayback 10.10.0');
add('duplicate-uuid', service, 'const key = MediaIdentity.key(episode.Id);', 'const key = episode.Id;',
  'queue rejects cross-page UUID duplicates before reading a source 10.10.0');
add('virtual', service, 'if (virtualIds.has(episode.Id)) { return false; }', '',
  'online queue availability previous 10.10.0');
add('empty-sources', service, 'episode.MediaSources?.length !== 0', 'true',
  'online queue availability next 10.10.0');
add('completion-compare',service,'if (episodes.length === total) { break; }','if (episodes.length <= total) { break; }','episode queue actual 10.10.0 201');
const controls=[{name:'episode queue actual 10.10.0 201',phase:'request',requiredCalls:{'http-create':1}},{name:'episode queue actual 10.10.0 201',phase:'http-create',nativeInit:true},{name:'episode queue actual 10.10.0 201',phase:'version'},{name:'episode queue independent duplicate',phase:'domain'},{name:'episode queue actual consumer next',phase:'request',requiredCalls:{'http-create':1}},{name:'episode queue actual 10.10.0 201',phase:'setup'}].map(c=>({...c,scope:'episode-queue',suite}));
module.exports={recipes,controls,scope:'episode-queue',fixture:'tests/catalog-contract-fixture.cjs',earlyPhase:'request',earlyOld:'const active = h.activate();',earlyReplacement:"trace.call('request',()=>{}); const active = h.activate();",selfFaults:[{id:'native-init-capture',phase:'http-create',file:'tests/catalog-contract-fixture.cjs',old:"trace.call('http-create',()=>{",replacement:"((phase,operation)=>operation())('http-create',()=>{"}]};
