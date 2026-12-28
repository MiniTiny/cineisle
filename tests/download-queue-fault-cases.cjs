const app = 'entry/src/main/ets/service/AppService.ets', persistent = 'entry/src/main/ets/service/PersistentDownload.ets';
const recipes = [], add = (id, file, old, replacement, name) => recipes.push({ id: 'queue-' + id, file, old, replacement, name, suite: 'download-queue-boundaries.test.cjs' });
for (const label of ['legacy', 'agent']) {
  add(label + '-guard', app, ".filter((r: DownloadRecord) => r.state === 'downloading').length < AppService.maxQueuedActiveDownloads", ".filter((r: DownloadRecord) => r.state === 'downloading').length < Number.MAX_SAFE_INTEGER", `queue ${label} count 5`);
  add(label + '-comparison', app, '.length < AppService.maxQueuedActiveDownloads', '.length <= AppService.maxQueuedActiveDownloads', `queue ${label} count 5`);
  for (const [cap, count] of [[3, 4], [5, 5]]) add(`${label}-cap-${cap}`, app, 'maxQueuedActiveDownloads: number = 4', 'maxQueuedActiveDownloads: number = ' + cap, `queue ${label} count ${count}`);
  const signature = "static async download(item: MediaItem, sourceId: string = '', network?: DownloadNetwork): Promise<DownloadOutcome> {";
  add(label + '-accidental-global-cap', app, signature, signature + "\n    if (AppService.downloads.filter((r: DownloadRecord) => r.state === 'downloading').length >= 4) { throw new Error('download_exists'); }", `queue ${label} direct fifth remains allowed`);
}
add('agent-terminal-pump', app, "if (record.state !== 'downloading') { AppService.wakeDownloadQueue(client, local); }", '', 'queue agent complete releases slot');
const wakeAfterSave = "AppService.wakeDownloadQueue(client, local);\n    };\n    task.on('complete',";
for (const state of ['complete', 'fail']) {
  add('legacy-' + state + '-pump', app, wakeAfterSave, wakeAfterSave.replace('AppService.wakeDownloadQueue(client, local);', ''), `queue legacy ${state} releases slot`);
}
recipes.push({
  id: 'queue-retry-preparation', file: app, suite: 'download-queue-admission.test.cjs',
  old: '!AppService.canRequeueEpisode(existing[0], sourceId, local.directory)', replacement: 'true',
  name: 'persistent restored preparation failure retries with the chosen source and rechecks permission'
});
recipes.push({
  id: 'queue-retry-keep-file', file: app, suite: 'download-queue-admission.test.cjs',
  old: 'record.progress === 0 && !fs.accessSync(record.path)', replacement: 'record.progress === 0',
  name: 'legacy a failed transfer or a queue record with bytes needs an individual retry'
});
const ownedCompletion = "task.on('complete', () => {\n      if (!owned()) { return; }";
add('legacy-owned', app, ownedCompletion, "task.on('complete', () => {", 'queue legacy late old account event cannot save or pump');
add('agent-owned', persistent, 'if (!owned() || finished || record.agentId !== task.tid)', 'if (finished || record.agentId !== task.tid)', 'queue agent late old account event cannot save or pump');
const controls = [
  ['queue legacy count 5', 'legacy-create'], ['queue agent count 5', 'agent-create'], ['queue agent count 5', 'agent-start'],
  ['queue legacy count 4', 'statvfs'], ['queue agent count 4', 'file-open'], ['queue legacy count 4', 'file-rename']
].map(([name, phase]) => ({ name, phase, suite: 'download-queue-boundaries.test.cjs' }));
const { writeControls } = require('./download-platform-evidence.cjs');
controls.push(...writeControls('legacy', 'initial'), ...writeControls('legacy', 'poll'));
module.exports = { recipes, controls };
