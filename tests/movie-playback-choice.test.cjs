// Real detail buttons, ArkUI custom dialog and playback routes. HTTP, native windows and media bytes are fixtures.
const assert = require('node:assert/strict'), path = require('node:path'), fs = require('node:fs');
const h = require('./feature-regression.test.cjs');
const {render, button, flat} = require('./brand-forms.test.cjs');
const {AppService: A} = h.load('service/AppService.ets');
const {JellyfinClient} = h.load('service/JellyfinClient.ets');
const {AppLock} = h.load('service/AppLock.ets');
const strings = h.load('utils/Strings.ets');
const tests = [], test = (name, run) => tests.push([name, run]);
const settle = async () => { for (let i = 0; i < 10; ++i) await new Promise(setImmediate); };
const sources = () => [{Id: 'a', Name: 'Cinema'}, {Id: 'b', Name: 'Extended'}];
const info = (list = sources().reverse()) => h.response({MediaSources: list, PlaySessionId: 'session'});
function setup({api = '10.10.0', start = 370000000, type = 'Movie', props = {}, list = sources(), legacy = false} = {}) {
  h.reset(); strings.initializeStrings(h.context.resourceManager);
  const client = new JellyfinClient(h.activate().session, api); A.useClient(client);
  A.experience.update(s => { s.sourcePreference = 'Extended'; s.rememberDownloadSource = true; });
  const item = {...h.film('film'), Type: type, MediaSources: list, PlayAccess: 'Full', UserData: {PlaybackPositionTicks: start}};
  const file = path.join(A.local.directory, 'film.mp4');
  fs.writeFileSync(file, 'video fixture');
  const subtitle = {index: 9, title: 'Swedish', language: 'swe', state: 'ready', path: path.join(A.local.directory, 'film.subtitle-9.srt')};
  fs.writeFileSync(subtitle.path, '1\n00:00:00,100 --> 00:00:03,000\nHej!\n');
  const record = {id: item.Id, item, path: file, progress: 1, state: 'complete', subtitles: [subtitle], subtitleState: 'ready'};
  if (!legacy) Object.assign(record, {mediaSourceId: 'b', sourceName: 'Extended'});
  A.downloads = [record]; A.local.saveDownloads(A.downloads);
  const ui = render('Detail', {appService: A, appLock: AppLock, strings, item, pageClient: client,
    busy: false, loaded: true, visible: true, locked: false, ...props});
  const events = key => ui.events.filter(e => e[0] === key);
  const click = key => button(ui, key).attrs.onClick[0]();
  const open = async (key = start ? 'continue_play' : 'play') => {
    await click(key);
    const content = events('customDialog').at(-1)?.[1];
    assert.ok(content, key); assert.equal(events('route').length, 0); assert.equal(h.requests.length, 0);
    return content.data;
  };
  const draw = () => { ui.roots.length = 0; ui.view.initialRender(); };
  return {ui, view: ui.view, item, client, record, events, click, open, draw, routes: () => events('route').map(e => e[2])};
}
function watchCopies(p, run) {
  const {DownloadedMedia} = h.load('service/DownloadedMedia.ets');
  const publish = () => {};
  DownloadedMedia.bind(publish);
  A.subscribeDownloads(p.view.downloadChanged);
  p.view.downloadChanged();
  return run().finally(() => {
    A.unsubscribeDownloads(p.view.downloadChanged);
    DownloadedMedia.unbind(publish);
  });
}
for (const type of ['Movie', 'Episode']) for (const start of [0, 370000000]) {
  test(type + ' keeps the selected missing file removable and restores its actions, position=' + start, () => {
    const p = setup({type, start, props: {usingCache: true}});
    p.view.selectOfflineVersion(p.record);
    return watchCopies(p, async () => {
      const check = (available, bytes) => {
        p.draw();
        assert.equal(p.view.downloadState, strings.text(available ? 'download_complete' : 'next_not_downloaded'));
        assert.equal(p.view.offlineFile?.bytes, bytes);
        assert.equal(button(p.ui, start ? 'continue_play' : 'play').attrs.enabled[0], available);
        if (start) assert.equal(button(p.ui, 'start_over').attrs.enabled[0], available);
        assert.equal(p.view.downloadRecord(), p.record);
        assert.equal(p.view.canDownload(), true);
      };
      check(true, 13);
      fs.unlinkSync(p.record.path);
      A.refreshDownloadedMedia();
      check(false, undefined);
      await p.click(start ? 'continue_play' : 'play');
      assert.equal(p.routes().length, 0);
      fs.writeFileSync(p.record.path, 'restored');
      A.refreshDownloadedMedia();
      check(true, 8);
      await p.click(start ? 'continue_play' : 'play');
      await settle();
      assert.equal(p.routes()[0].filePath, p.record.path);
      assert.equal(h.requests.length, 0);
    });
  });
}
test('a missing remembered download leaves both online movie versions available', () => {
  const p = setup();
  fs.truncateSync(p.record.path);
  return watchCopies(p, async () => {
    p.draw();
    assert.equal(button(p.ui, 'continue_play').attrs.enabled[0], true);
    const data = await p.open();
    assert.deepEqual(Array.from(data.choices, c => c.label), ['Cinema', 'Extended']);
  });
});
test('online refresh keeps a missing routed file pinned until another server version is chosen', () => {
  const p = setup({props: {sourceId: 'b'}});
  p.view.downloadPath = p.record.path;
  fs.unlinkSync(p.record.path);
  return watchCopies(p, async () => {
    p.draw();
    assert.equal(button(p.ui, 'continue_play').attrs.enabled[0], false);
    inline(p)();
    p.draw();
    assert.equal(button(p.ui, 'continue_play').attrs.enabled[0], true);
  });
});
function inline(p, name = 'Cinema') {
  const control = flat(p.ui.roots).find(n => n.type === 'Button' && n.attrs.accessibilityText?.[0] === name);
  assert.ok(control, name);
  return control.attrs.onClick[0];
}
for (const [stage, retire] of [
  ['background without PIN', () => { AppLock.background(); AppLock.foreground(); }],
  ['page left', p => { p.view.onPageHide(); p.view.visible = true; }],
  ['lock and unlock', p => { p.view.locked = true; p.view.actionLockChanged(); p.view.locked = false; }],
  ['refresh', p => { ++p.view.childrenRevision; p.view.retireActionPrompts(); }]
]) for (const pending of [false, true]) test('playback picker closes on ' + stage + ', pending=' + pending, async () => {
  const p = setup();
  const data = await p.open();
  if (pending) data.choose(2);
  retire(p);
  await settle();
  assert.equal(p.events('closeCustomDialog').length, 1);
  assert.equal(p.routes().length, 0);
  data.choose(0); await settle();
  assert.equal(h.requests.length, 0);
  await p.click('start_over');
  assert.equal(p.events('customDialog').length, 1);
  p.draw();
  const fresh = await p.open('start_over');
  assert.equal(p.events('customDialog').length, 2);
  fresh.choose(2); await settle();
  assert.equal(p.routes().length, 1);
  assert.equal(p.routes()[0].filePath, p.record.path);
  assert.equal(p.routes()[0].item.UserData.PlaybackPositionTicks, 0);
});
const changes = [
  ['credential renewal', p => { p.client.session.token = 'renewed'; }],
  ['address change', p => { p.client.session.server = 'https://new.invalid'; }],
  ['new device', p => { p.client.session.deviceId = 'other-device'; }],
  ['recreated session', p => { p.client.session = {...p.client.session}; }],
  ['new local store', () => { A.local = Object.create(A.local); }]
];
for (const [name, change] of changes) test('delayed prompt selection cannot start playback after ' + name, async () => {
  const p = setup(), data = await p.open();
  data.choose(2); change(p); await settle();
  assert.equal(p.routes().length, 0);
  assert.equal(h.requests.length, 0);
  assert.equal(p.view.busy, false);
});
for (const [name, change] of [...changes, ['background without PIN', () => { AppLock.background(); AppLock.foreground(); }]]) {
  for (const success of [true, false]) test('late playback preparation dropped after ' + name + ', success=' + success, async () => {
    const p = setup(), data = await p.open(), gate = h.deferred(), started = h.deferred();
    p.client.playbackInfo = () => { started.resolve(); return gate.promise; };
    data.choose(0); await started.promise;
    change(p);
    if (success) gate.resolve({MediaSources: sources()});
    else gate.reject(Error('no_media_source'));
    await settle();
    assert.equal(p.routes().length, 0);
    assert.equal(p.view.message, '');
    assert.equal(p.view.playReport, undefined);
    assert.equal(p.view.busy, false);
  });
}
for (const [name, change] of [...changes,
  ['new visit', p => { p.view.onPageHide(); p.view.visible = true; }],
  ['new details', p => p.view.replaceChildren([])],
  ['lock cycle', p => { p.view.locked = true; p.view.actionLockChanged(); p.view.locked = false; }],
  ['busy', p => { p.view.busy = true; }],
  ['new account', () => h.activate('another')],
  ['source removed', p => { p.item.MediaSources = [sources()[1]]; }],
  ['source renamed', p => { p.item.MediaSources[0].Name = 'New label'; }],
  ['offline fallback', p => { p.view.usingCache = true; }]
]) test('captured inline episode version ignores ' + name, () => {
  const p = setup({type: 'Episode', props: {downloadChoiceId: 'b'}});
  const choose = inline(p);
  change(p); choose();
  assert.equal(p.view.sourceId, '');
  assert.equal(p.view.downloadChoiceId, 'b');
  assert.equal(h.requests.length, 0);
});
test('an old inline button cannot close the current picker after a new visit', async () => {
  const p = setup(), old = inline(p);
  p.view.onPageHide(); p.view.visible = true; p.draw();
  const data = await p.open();
  old(); data.choose(2); await settle();
  assert.equal(p.view.sourceId, '');
  assert.equal(p.routes().length, 1);
  assert.equal(p.routes()[0].filePath, p.record.path);
  inline(p)();
  assert.equal(p.view.sourceId, 'a');
});
for (const [name, change] of [
  ['new visit', p => { p.view.onPageHide(); p.view.visible = true; }],
  ['new session', p => { p.client.session = {...p.client.session}; }],
  ['changed source', p => { p.record.mediaSourceId = 'replacement'; }]
]) test('offline version selection belongs to the displayed copy after ' + name, () => {
  const p = setup({type: 'Episode', props: {usingCache: true}});
  const old = inline(p, 'Extended');
  change(p); old();
  assert.equal(p.view.offlinePath, '');
  p.draw(); inline(p, 'Extended')();
  assert.equal(p.view.offlinePath, p.record.path);
});
for (const api of ['10.8.9', '10.10.0']) for (const [action, start, expected] of [
  ['play', 0, 0], ['continue_play', 370000000, 370000000], ['start_over', 370000000, 0]
]) for (const selection of [0, 1, 2]) test(api + ' ' + action + ' selects ' + selection + ' before resolving reversed sources', async () => {
  const p = setup({api, start}), data = await p.open(action);
  assert.deepEqual(Array.from(data.choices, c => c.label), ['Cinema', 'Extended', 'Extended']);
  assert.equal(data.choices[2].ordinal.includes(strings.text('download_complete')), true);
  assert.ok(!JSON.stringify(data.choices).includes(p.record.path)); assert.equal(new Set(data.choices.map(c => c.id)).size, 3);
  if (selection !== 2) h.queue.push(info());
  data.choose(selection); data.choose((selection + 1) % 3);
  assert.equal(h.requests.length, 0); await settle();
  assert.equal(p.routes().length, 1);
  const route = p.routes()[0];
  assert.equal(route.mediaSourceId, selection === 0 ? 'a' : 'b'); assert.equal(route.item.UserData.PlaybackPositionTicks, expected);
  assert.equal(p.view.item.UserData.PlaybackPositionTicks, start); assert.equal(route.offline, selection === 2);
  assert.equal(h.requests.length, Number(selection !== 2));
  if (selection === 2) {
    assert.equal(route.filePath, p.record.path); assert.equal(route.subtitles[0].title, 'Swedish');
  } else { assert.equal(route.playSessionId, 'session'); assert.equal(route.sources[0].Id, 'b'); }
  assert.ok(p.ui.events.findIndex(e => e[0] === 'closeCustomDialog') < p.ui.events.findIndex(e => e[0] === 'route'));
  assert.equal(p.view.sourceId, ''); assert.equal(p.view.downloadChoiceId, '');
  assert.equal(A.experience.snapshot().sourcePreference, 'Extended'); assert.equal(A.local.downloads().length, 1);
});
for (const [name, change] of [
  ['page left', p => { p.view.onPageHide(); p.view.visible = true; }],
  ['lock cycle', p => { p.view.locked = true; p.view.actionLockChanged(); p.view.locked = false; }],
  ['account', () => h.activate('other')],
  ['replaced target', p => { p.view.item = {...p.item, Id: 'another'}; }],
  ['permission', p => { p.view.item.PlayAccess = 'None'; }],
  ['offline switch', () => A.experience.update(s => { s.offline = true; })],
  ['another version', p => { p.view.sourceId = 'b'; }],
  ['cache fallback', p => { p.view.usingCache = true; }],
  ['source disappeared', p => { p.view.item.MediaSources = [sources()[1]]; }],
  ['refresh', async p => { p.client.detail = async () => p.item; await p.view.refresh(); }]
]) test('expired remote choice after ' + name, async () => {
  const p = setup(), data = await p.open();
  await change(p); data.choose(0); await settle();
  assert.equal(p.routes().length, 0); assert.equal(h.requests.length, 0);
});
for (const [name, change] of [
  ['replaced record', () => { A.downloads = [structuredClone(A.downloads[0])]; }],
  ['reassigned version', p => { p.record.mediaSourceId = 'a'; }],
  ['changed path', p => { p.record.path += '.other'; fs.writeFileSync(p.record.path, 'other'); }],
  ['file gone', p => fs.unlinkSync(p.record.path)],
  ['permission', p => { p.record.item = {...p.record.item, PlayAccess: 'None'}; }]
]) test('local choice never substitutes a stream after ' + name, async () => {
  const p = setup(), data = await p.open();
  change(p); data.choose(2); await settle();
  assert.equal(p.routes().length, 0); assert.equal(h.requests.length, 0); assert.ok(p.view.message);
});
for (const problem of ['missing', 'duplicate', 'HTTP']) test('restart retries only the chosen online version after ' + problem, async () => {
  const p = setup(), data = await p.open('start_over');
  h.queue.push(problem === 'HTTP' ? {responseCode: 503, result: ''} : info(problem === 'missing' ? [sources()[0]] : [...sources(), sources()[1]]));
  data.choose(1); await settle(); p.draw();
  assert.equal(p.routes().length, 0); assert.equal(h.requests.length, 1);
  assert.ok(p.view.message); assert.ok(button(p.ui, 'retry'));
  h.queue.push(info()); await p.click('retry'); await settle();
  assert.equal(p.events('customDialog').length, 1); assert.equal(h.requests.length, 2);
  assert.equal(p.routes().length, 1); assert.equal(p.routes()[0].mediaSourceId, 'b');
  assert.equal(p.routes()[0].offline, false); assert.equal(p.routes()[0].item.UserData.PlaybackPositionTicks, 0);
});
for (const mode of ['cancel', 'outside']) test(mode + ' leaves playback idle and a new prompt usable', async () => {
  const p = setup(), data = await p.open(); await p.click('start_over');
  assert.equal(p.events('customDialog').length, 1);
  const opts = p.events('downloadVersionDialog')[0][1];
  if (mode === 'cancel') data.choose(-1); else data.release();
  await settle(); await opts.onSelect('0'); assert.equal(h.requests.length, 0);
  assert.equal(p.routes().length, 0); assert.equal(p.view.busy, false);
  await p.click('continue_play');
  assert.equal(p.events('customDialog').length, 1);
  p.draw();
  const current = await p.open(); assert.equal(p.events('customDialog').length, 2);
  await opts.onSelect('1'); current.choose(2); await settle();
  assert.equal(p.routes().length, 1); assert.equal(p.routes()[0].filePath, p.record.path);
});
for (const config of [
  {name: 'episode', type: 'Episode'}, {name: 'single version', list: [sources()[1]]},
  {name: 'manual choice', props: {sourceId: 'b'}}, {name: 'cached detail', props: {usingCache: true}}
]) test('direct play remains available for ' + config.name, async () => {
  const p = setup(config); await p.click('continue_play'); await settle();
  assert.equal(p.events('customDialog').length, 0); assert.equal(p.routes().length, 1);
  assert.equal(p.routes()[0].filePath, p.record.path); assert.equal(h.requests.length, 0);
});
test('direct play remains available for the selected download path', async () => {
  const p = setup({props: {sourceId: 'b'}});
  p.view.downloadPath = p.record.path;
  await p.click('continue_play'); await settle();
  assert.equal(p.routes().length, 0); assert.equal(h.requests.length, 0);
  p.draw();
  await p.click('continue_play'); await settle();
  assert.equal(p.events('customDialog').length, 0); assert.equal(p.routes().length, 1);
  assert.equal(p.routes()[0].filePath, p.record.path); assert.equal(h.requests.length, 0);
});
test('a stale download path never substitutes another file with the same source id', async () => {
  const p = setup({props: {sourceId: 'b', downloadPath: 'entry'}});
  await p.click('continue_play'); await settle();
  assert.equal(p.events('customDialog').length, 0); assert.equal(p.routes().length, 0);
  assert.equal(h.requests.length, 0); assert.ok(p.view.message); assert.equal(p.view.busy, false);
});
test('legacy file can be picked without a server source id', async () => {
  const p = setup({legacy: true}), data = await p.open();
  data.choose(2); await settle(); assert.equal(h.requests.length, 0);
  assert.equal(p.routes()[0].filePath, p.record.path); assert.equal(p.routes()[0].mediaSourceId, '');
});
for (const mode of ['account', 'PIN', 'offline', 'hide']) test('late playback information ignored after ' + mode, async () => {
  const p = setup(), data = await p.open(), started = h.deferred(), finish = h.deferred();
  p.client.playbackInfo = () => { started.resolve(); return finish.promise; };
  data.choose(0); await started.promise;
  if (mode === 'hide') p.view.onPageHide();
  if (mode === 'account') h.activate('other');
  if (mode === 'PIN') { p.view.locked = true; p.view.actionLockChanged(); p.view.locked = false; }
  if (mode === 'offline') A.experience.update(s => { s.offline = true; });
  finish.resolve({MediaSources: sources()}); await settle();
  assert.equal(p.routes().length, 0);
});
for (const [width, height, scale] of [[360, 740, 1], [760, 280, 2]]) test('scrollable playback choices ' + width + ' at ' + scale, async () => {
  const list = Array.from({length: 21}, (_, i) => ({Id: 'track' + i, Name: 'Extended '.repeat(20)}));
  const p = setup({list}), data = await p.open('start_over');
  const ui = render('DownloadVersionDialog', {data: {...data, width, height}}, scale);
  const scroll = flat(ui.roots).find(n => n.attrs.id?.[0] === 'CineIslePlaybackVersionDialog');
  assert.equal(scroll.type, 'Scroll');
  const rows = flat(scroll.children), actions = rows.filter(n => n.type === 'Button');
  assert.equal(actions.length, 23);
  assert.equal(new Set(actions.map(n => n.attrs.accessibilityText?.[0])).size, 23);
  assert.ok(rows.some(n => n.type === 'Text' && n.args[0] === 'app.string.start_over'));
  assert.ok(!rows.some(n => n.type === 'Text' && n.args[0] === 'app.string.download_choose_version'));
  assert.ok(actions.slice(0, 22).every(n => n.attrs.constraintSize[0].minHeight >= 40));
  button(ui, 'cancel').attrs.onClick[0](); await settle(); assert.equal(h.requests.length, 0);
});
test('synchronous dialog failure releases the selection and allows a fresh attempt', async () => {
  const p = setup(), getUIContext = p.view.getUIContext.bind(p.view), toasts = [];
  p.view.getUIContext = () => ({getPromptAction: () => ({
    openCustomDialog() { throw Error('window unavailable'); },
    showToast(options) { toasts.push(options); }
  })});
  await p.click('continue_play'); await settle();
  assert.equal(toasts.length, 1); assert.equal(h.requests.length, 0); assert.equal(p.routes().length, 0);
  p.view.getUIContext = getUIContext;
  p.draw();
  const data = await p.open(); data.choose(2); await settle();
  assert.equal(p.routes()[0].filePath, p.record.path);
});
test('an explicit inline selection skips the prompt and selects the requested stream', async () => {
  const p = setup(), choice = () => flat(p.ui.roots).find(n => n.type === 'Button' && n.attrs.accessibilityText?.[0] === 'Cinema');
  assert.equal(choice().attrs.backgroundColor[0], 'app.color.brand_surface');
  choice().attrs.onClick[0](); p.draw();
  assert.equal(choice().attrs.backgroundColor[0], 'app.color.brand_action');
  h.queue.push(info()); await p.click('continue_play'); await settle();
  assert.equal(p.events('customDialog').length, 0); assert.equal(h.requests.length, 1); assert.equal(p.routes()[0].mediaSourceId, 'a');
});
let count = 0;
process.on('beforeExit', () => { if (count !== tests.length) process.exitCode = 1; });
(async () => {
  for (const [name, run] of tests) { await run(); ++count; console.log('PASS ' + name); }
  console.log(count + ' movie playback choice checks passed with isolated files, SDK and HTTP fixtures.');
})().catch(error => { console.error(error); process.exitCode = 1; });
