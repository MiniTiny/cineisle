// Real detail controls, preparation service and share adapter. Only the platform and server are fixtures.
const f = require('./download-contract-fixture.cjs');
const { h, A, backend, item, assert, settle, strings } = f;
const { render, flat, button } = require('./brand-forms.test.cjs');
const { AppLock } = h.load('service/AppLock.ets');
const { AppFailure } = h.load('utils/Failures.ts');
const { PlaybackPreparationReport } = h.load('utils/ReadErrorReport.ets');
const system = h.platform.get('@kit.ShareKit').systemShare;
const capability = 'SystemCapability.Collaboration.SystemShare';
const labels = new Map(require('../entry/src/main/resources/en_US/element/string.json').string.map(r => [r.name, r.value]));
const privateText = 'private address /private/film?value=hidden';
const http = status => new AppFailure('http_failed', 'response', privateText, [privateText], status);
const expected = status => 'CineIsle · Error report\nPlay\nServer request failed (HTTP ' + status + ')';
const sources = [{ Id: 'a', Name: 'Low' }, { Id: 'b', Name: 'High' }];
const tests = [];
function test(name, action) {
  tests.push({ name, async action(check) {
    const sends = [];
    strings.initializeStrings({ getStringByNameSync(key, ...args) {
      return (labels.get(key) || key).replace(/%[ds]/g, () => String(args.shift()));
    } });
    h.capabilities.add(capability);
    system.SharedData = class { constructor(data) { this.data = data; } };
    system.ShareController = class {
      constructor(data) { this.data = data.data; }
      async show(context) { assert.ok(context); sends.push(this.data); }
    };
    try { await action(check, sends); }
    finally {
      h.capabilities.delete(capability); delete system.SharedData; delete system.ShareController;
      AppLock.locked = false; strings.initializeStrings(h.context.resourceManager);
    }
  } });
}
function page(kind = 'Movie', options = {}) {
  const reads = [];
  const ep = item('private-episode', { Type: 'Episode', SeriesId: 'private-show', SeasonId: 'private-season',
    IndexNumber: 1, MediaSources: sources });
  const media = kind === 'Episode' ? ep : item(kind === 'Movie' ? 'private-movie' : kind === 'Series' ? ep.SeriesId : ep.SeasonId,
    { Type: kind, Name: 'private title', MediaSources: kind === 'Movie' ? sources : undefined, SeriesId: ep.SeriesId });
  if (options.resume) media.UserData = { PlaybackPositionTicks: 80000000 };
  const b = backend(true, { playbackInfo(id) {
    reads.push(id);
    if (options.request) return options.request(reads.length);
    throw http(503);
  } });
  b.client.nextUp = async () => [ep];
  b.client.episodePage = async () => ({ Items: [ep], TotalRecordCount: 1 });
  const ui = render('Detail', { appService: A, appLock: AppLock, strings, pageClient: b.client,
    // Exercise the preparation error after choosing an explicit version for a multi-source movie.
    loaded: true, visible: true, locked: false, busy: false, item: media, sourceId: options.source || (kind === 'Movie' ? 'a' : ''),
    children: [], viewportWidth: options.compact ? 760 : 360, viewportHeight: options.compact ? 320 : 800,
    ...(options.router ? { router: options.router } : {}) }, options.compact ? 2 : 1);
  const view = ui.view;
  const draw = () => { ui.roots.length = 0; view.initialRender(); };
  const click = key => {
    const control = button(ui, key); assert.ok(control, key);
    assert.notEqual(control.attrs.enabled?.[0], false);
    return control.attrs.onClick[0]();
  };
  const launch = async (key = 'play') => { await click(key); await settle(); draw(); };
  const preview = () => {
    const start = ui.events.length;
    click('error_details');
    const event = ui.events.slice(start).find(e => ['dialog', 'customDialog'].includes(e[0]));
    assert.ok(event, 'preview visible');
    const compact = event[0] === 'customDialog', data = compact ? event[1].data : event[1];
    return { message: data.message, compact, choose: i => compact ? data.choose(i) : data.buttons[i].action() };
  };
  return { ui, view, client: b.client, reads, preview, launch, click, draw, routes: () => ui.events.filter(e => e[0] === 'route') };
}
for (const kind of ['Movie', 'Episode']) for (const mode of ['manual', 'disconnected']) {
  test(kind + ' detail refuses a late stream after ' + mode, async check => {
    const { NetworkPolicy } = h.load('utils/NetworkOptions.ts');
    const probe = NetworkPolicy.networkAvailable, gate = h.deferred();
    try {
      NetworkPolicy.networkAvailable = () => true;
      const p = page(kind, { source: 'b', request: () => gate.promise });
      const task = p.click('play');
      await settle();
      assert.equal(p.reads.length, 1);
      if (mode === 'manual') A.experience.update(s => { s.offline = true; });
      else NetworkPolicy.networkAvailable = () => false;
      gate.resolve({ MediaSources: sources }); await task; await settle(); p.draw();
      check(() => {
        assert.equal(p.routes().length, 0);
        assert.equal(p.view.message, labels.get(mode === 'manual' ? 'offline_mode' : 'network_failed'));
        assert.equal(p.view.busy, false); assert.equal(p.view.sourceId, 'b');
        assert.equal(button(p.ui, 'error_details'), undefined);
      });
    } finally { NetworkPolicy.networkAvailable = probe; }
  });
}
for (const kind of ['Movie', 'Episode', 'Series', 'Season']) {
  test(kind + ' preparation remains actionable and shares only the preview', async (check, sends) => {
    const compact = kind === 'Episode' || kind === 'Season';
    const p = page(kind, { compact });
    await p.launch();
    const before = JSON.stringify(A.experience.snapshot()), dismissed = p.preview();
    await dismissed.choose(0); await dismissed.choose(1); await settle();
    const afterDismiss = sends.length;
    const dialog = p.preview();
    await dialog.choose(1); await dialog.choose(1); await settle();
    check(() => {
      assert.equal(p.reads.length, 1); assert.equal(p.routes().length, 0); assert.equal(afterDismiss, 0);
      assert.equal(dialog.compact, compact); assert.equal(dialog.message, expected(503));
      assert.deepEqual(sends, [{ utd: 'general.plain-text', content: expected(503) }]);
      assert.equal(p.view.message, 'Server request failed (HTTP 503)');
      assert.equal(p.view.loaded, true); assert.equal(p.view.canPlay(), true);
      assert.ok(button(p.ui, 'retry')); assert.ok(button(p.ui, 'play'));
      assert.equal(JSON.stringify(A.experience.snapshot()), before);
    });
  });
}
test('real HTTP 502 while reading the selected version does not send a second request', async (check, sends) => {
  const p = page('Episode', { source: 'b' });
  delete p.client.playbackInfo;
  h.queue.push({ responseCode: 502, result: privateText });
  await p.launch(); const dialog = p.preview(); await dialog.choose(1); await settle();
  check(() => {
    assert.equal(h.requests.length, 1); assert.equal(dialog.message, expected(502));
    assert.equal(sends.length, 1); assert.equal(sends[0].content, expected(502));
  });
});
for (const restart of [false, true]) {
  test('retry keeps explicit version and restart=' + restart, async (check, sends) => {
    const p = page('Movie', { resume: true, source: 'b', request(n) {
      if (n === 1) throw http(503);
      return { MediaSources: sources };
    } });
    await p.launch(restart ? 'start_over' : 'continue_play');
    const dialog = p.preview(), retry = button(p.ui, 'retry').attrs.onClick[0];
    retry(); retry(); await settle(); p.draw(); await dialog.choose(1); await settle();
    check(() => {
      assert.equal(sends.length, 0); assert.equal(p.reads.length, 2); assert.equal(p.routes().length, 1);
      const route = p.routes()[0][2];
      assert.equal(route.mediaSourceId, 'b');
      assert.equal(route.item.UserData.PlaybackPositionTicks, restart ? 0 : 80000000);
      assert.equal(p.view.item.UserData.PlaybackPositionTicks, 80000000);
      assert.equal(button(p.ui, 'error_details'), undefined); assert.equal(p.view.message, '');
    });
  });
}
test('replaced report rejects old controls even when the response text repeats', async (check, sends) => {
  const p = page(); await p.launch();
  const dialog = p.preview(), oldDetails = button(p.ui, 'error_details'), oldRetry = button(p.ui, 'retry');
  await p.launch('retry');
  const count = p.ui.events.length;
  oldDetails.attrs.onClick[0](); oldRetry.attrs.onClick[0](); await dialog.choose(1); await settle();
  check(() => {
    assert.equal(p.ui.events.length, count); assert.equal(sends.length, 0);
    assert.equal(p.reads.length, 2); assert.ok(button(p.ui, 'error_details'));
  });
});
const lockCycle = p => {
  p.view.locked = true; p.view.actionLockChanged();
  p.view.locked = false; p.view.actionLockChanged();
};
for (const [name, invalidate] of [
  ['leave and return', p => { p.view.onPageHide(); p.view.visible = true; }],
  ['lock cycle', lockCycle],
  ['different account', () => h.activate('another')],
  ['media replacement', p => { p.view.item = { ...p.view.item, Id: 'replacement' }; }],
  ['change version and return', p => {
    for (const label of ['High', 'Low']) {
      const node = flat(p.ui.roots).find(n => n.type === 'Button' && n.attrs.accessibilityText?.[0] === label);
      assert.ok(node, label); node.attrs.onClick[0](); p.draw();
    }
  }]
]) {
  test(name + ' invalidates both the preview and retry', async (check, sends) => {
    const p = page('Movie', { source: 'a' }); await p.launch();
    const dialog = p.preview(), oldRetry = button(p.ui, 'retry'), oldDetails = button(p.ui, 'error_details');
    invalidate(p); const count = p.ui.events.length;
    oldDetails.attrs.onClick[0](); oldRetry.attrs.onClick[0](); await dialog.choose(1); await settle();
    check(() => {
      assert.equal(p.ui.events.length, count); assert.equal(sends.length, 0); assert.equal(p.reads.length, 1);
    });
  });
}
for (const success of [false, true]) test('lock invalidates pending preparation success=' + success, async check => {
  const gate = h.deferred(), p = page('Episode', { request: () => gate.promise });
  const call = p.click('play'); await settle(); lockCycle(p);
  if (success) gate.resolve({ MediaSources: sources }); else gate.reject(http(503));
  await call; await settle(); p.draw();
  check(() => {
    assert.equal(p.routes().length, 0); assert.equal(p.reads.length, 1);
    assert.equal(p.view.busy, false); assert.equal(p.view.message, '');
    assert.equal(button(p.ui, 'error_details'), undefined);
  });
});
test('missing share service is local feedback and preserves playback retry', async check => {
  const p = page(); await p.launch(); h.capabilities.delete(capability);
  await p.preview().choose(1); await settle();
  const component = p.ui.childViews.find(v => v.report && typeof v.preview === 'function');
  component.initialRender();
  check(() => {
    assert.ok(flat(p.ui.roots).some(n => n.type === 'Text' && n.args[0] === 'app.string.share_open_failed'));
    assert.equal(p.reads.length, 1); assert.ok(button(p.ui, 'retry')); assert.ok(p.view.canPlay());
  });
});
test('a late share failure cannot attach to the next error', async check => {
  const p = page(), gate = h.deferred(); await p.launch();
  system.ShareController = class { show() { return gate.promise; } };
  const sending = p.preview().choose(1); await settle();
  const component = p.ui.childViews.find(v => v.report && typeof v.preview === 'function');
  await p.launch('retry'); gate.reject(Error(privateText)); await sending; await settle();
  check(() => { assert.equal(component.failed, false); assert.equal(p.reads.length, 2); assert.ok(button(p.ui, 'retry')); });
});
for (const [name, error, key] of [
  ['permission denied', new AppFailure('permission_denied', 'authorization', privateText), 'permission_denied'],
  ['expired session', new AppFailure('login_expired', 'authorization', privateText), 'login_expired'],
  ['missing download', Error('next_not_downloaded'), 'next_not_downloaded']
]) test(name + ' retains its own message without a share action', async (check, sends) => {
  const p = page('Movie', { request() { throw error; } });
  await p.launch();
  check(() => {
    assert.equal(p.view.message, labels.get(key)); assert.equal(button(p.ui, 'error_details'), undefined);
    assert.equal(p.view.loaded, true); assert.equal(p.routes().length, 0); assert.equal(sends.length, 0);
  });
});
test('navigation failure is separate from a server read', async check => {
  const p = page('Episode', { request: () => ({ MediaSources: sources }), router: { pushUrl: async () => { throw Error(privateText); } } });
  await p.launch();
  check(() => { assert.equal(p.view.message, labels.get('read_error_unknown')); assert.equal(button(p.ui, 'error_details'), undefined); });
});
test('unknown errors and malformed statuses never enter previews or visible messages', async (check, sends) => {
  const p = page('Movie', { request() { throw Error(privateText); } }); await p.launch();
  const preview = p.preview(); await preview.choose(1); await settle();
  const invalid = [200, 399, 600, '503', NaN, 503.5].map(status => new PlaybackPreparationReport(http(status)).content);
  const reasons = ['no_media_source', 'episode_queue_failed', 'no_playable_episode', 'api_response_invalid'];
  const summaries = reasons.map(key => new PlaybackPreparationReport(Error(key)).summary);
  const network = new PlaybackPreparationReport(new AppFailure('network_failed', 'network', privateText)).summary;
  check(() => {
    assert.equal(p.view.message, labels.get('read_error_unknown'));
    assert.equal(preview.message, 'CineIsle · Error report\nPlay\n' + labels.get('read_error_unknown'));
    assert.equal(sends[0].content, preview.message);
    assert.deepEqual(invalid, Array(6).fill(preview.message));
    assert.deepEqual(summaries, reasons.map(key => labels.get(key)));
    assert.equal(network, labels.get('network_failed'));
  });
});
test('a hidden request cannot displace a later failure or its retry', async (check, sends) => {
  const first = h.deferred();
  const p = page('Movie', { request(n) { if (n === 1) return first.promise; throw http(429); } });
  const launched = p.click('play'); await settle();
  p.view.onPageHide(); p.view.visible = true; p.draw();
  await p.launch();
  first.reject(http(503)); await launched; await settle(); p.draw();
  const preview = p.preview(); await preview.choose(1); await settle();
  check(() => {
    assert.equal(preview.message, expected(429)); assert.equal(sends[0].content, expected(429));
    assert.equal(p.reads.length, 2); assert.equal(p.view.busy, false); assert.ok(button(p.ui, 'retry'));
  });
});
test('explicit version stays selected when the server only offers its sibling', async (check, sends) => {
  const p = page('Movie', { source: 'b', request(n) { return { MediaSources: n === 1 ? [sources[0]] : sources }; } });
  await p.launch();
  const message = p.view.message, preview = p.preview();
  const routes = p.routes().length;
  await p.launch('retry'); await preview.choose(1);
  check(() => {
    assert.equal(routes, 0); assert.equal(message, labels.get('no_media_source'));
    assert.equal(preview.message, 'CineIsle · Error report\nPlay\n' + message);
    assert.equal(p.routes()[0][2].mediaSourceId, 'b'); assert.equal(p.reads.length, 2); assert.equal(sends.length, 0);
  });
});
test('episode list failure retries the season without reading unrelated detail', async check => {
  const p = page('Season'); let pages = 0;
  const load = p.client.episodePage;
  p.client.episodePage = async (...args) => {
    if (++pages === 1) throw new AppFailure('network_failed', 'network', privateText);
    return load(...args);
  };
  await p.launch(); const preview = p.preview();
  await p.launch('retry');
  check(() => {
    assert.equal(preview.message, 'CineIsle · Error report\nPlay\n' + labels.get('network_failed'));
    assert.equal(pages, 2); assert.deepEqual(p.reads, ['private-episode']);
    assert.equal(p.view.item.Type, 'Season'); assert.equal(p.view.message, 'Server request failed (HTTP 503)');
  });
});

for (const reason of ['hide', 'lock']) test(reason + ' retires the episode lookup before opening a stream', async check => {
  const p = page('Series'), gate = h.deferred(), started = h.deferred();
  const load = p.client.episodePage;
  let cancellations = 0;
  p.client.episodePage = async (...args) => {
    const read = args[4];
    if (read) read.cancel = () => { cancellations++; };
    started.resolve(); await gate.promise; return load(...args);
  };
  const task = p.click('play'); await started.promise;
  if (reason === 'lock') lockCycle(p);
  else { p.view.onPageHide(); p.view.visible = true; }
  gate.resolve(); await task; await settle();
  check(() => {
    assert.equal(cancellations, 1); assert.deepEqual(p.reads, []);
    assert.equal(p.routes().length, 0); assert.equal(p.view.busy, false);
  });
});

f.run(tests, 'playback preparation error').catch(error => { console.error(error); process.exitCode = 1; });
