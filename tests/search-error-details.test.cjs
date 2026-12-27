// Real SDK page callbacks, client and error report. HTTP and the receiving share sheet are isolated fixtures.
const f = require('./home-contract-fixture.cjs');
const { assert, h, A, client, media, page, response, strings, settle } = f;
const { render, flat, button } = require('./brand-forms.test.cjs');
const { AppLock } = h.load('service/AppLock.ets');
const { AppFailure } = h.load('utils/Failures.ts');
const { SearchErrorReport } = h.load('utils/SearchErrorReport.ets');
const network = h.load('utils/NetworkOptions.ts');
const base = require('../entry/src/main/resources/base/element/string.json').string;
const labels = new Map(require('../entry/src/main/resources/en_US/element/string.json').string.map(r => [r.name, r.value]));
const key = r => base[r?.id - 1]?.name;
const capability = 'SystemCapability.Collaboration.SystemShare';
const system = h.platform.get('@kit.ShareKit').systemShare;
const tests = [];
function test(name, action) {
  tests.push({ name, action: async check => {
    strings.initializeStrings({ getStringByNameSync(id, ...values) {
      return (labels.get(id) || id).replace(/%[ds]/g, () => String(values.shift()));
    } });
    try { await action(check); } finally {
      h.capabilities.delete(capability);
      delete system.SharedData; delete system.ShareController;
      AppLock.locked = false;
      network.NetworkPolicy.publish(new network.NetworkOptions());
      strings.initializeStrings(h.context.resourceManager);
    }
  } });
}
const click = control => { assert.ok(control); control.attrs.onClick[0](); };
function setup({ compact = false, autoCache = false, standalone = true, type = 'Movie', show } = {}) {
  const c = client(), options = new network.NetworkOptions();
  options.autoCache = autoCache; network.NetworkPolicy.publish(options);
  h.capabilities.add(capability);
  const sends = [];
  system.SharedData = class { constructor(data) { this.data = data; } };
  system.ShareController = class {
    constructor(payload) { this.record = payload.data; }
    async show(context, opts) {
      sends.push({ context: !!context, options: Object.keys(opts), record: this.record });
      if (show) await show();
    }
  };
  A.snapshot = h.snapshot([{ ...media('local'), Name: 'Northern island' }]);
  A.experience.update(s => { s.searches = ['Private history']; });
  const ui = render('Index', {
    appService: A, appLock: AppLock, networkOptionsModule: network, ready: true, signedIn: true,
    discoveryVisible: true, tab: 1, searchOnly: standalone, searchExpanded: true,
    mode: 'search', search: 'Private draft', searchQuery: 'Northern', searchType: type,
    viewportWidth: compact ? 760 : 360, viewportHeight: compact ? 320 : 800
  }, compact ? 2 : 1);
  const p = ui.view; p.sessionClient = c;
  const redraw = () => { ui.roots.length = 0; p.initialRender(); };
  const load = async (status = 429, body = {}, more = false) => {
    f.provider(() => response(body, status));
    await p.load(more); await settle(); redraw();
  };
  const open = () => {
    const before = ui.events.length;
    click(button(ui, 'error_details'));
    const event = ui.events.slice(before).find(e => e[0] === (compact ? 'customDialog' : 'dialog'));
    assert.ok(event, 'error details actually opened');
    const data = compact ? event[1].data : event[1];
    const actions = compact ? data.actions : data.buttons;
    return { data, actions, choose: i => compact ? data.choose(i) : actions[i].action() };
  };
  return { c, ui, p, sends, load, open, redraw };
}
for (const [type, name] of [['', 'All types'], ['Movie', 'Movie'], ['Series', 'Series'], ['Episode', 'Episode']]) {
  for (const compact of [false, true]) test('preview matches plain text share for ' + name + ', compact=' + compact, async check => {
    const { p, ui, open, sends, load } = setup({ type, compact });
    const status = compact ? 408 : 429;
    await load(status, { ErrorMessage: 'private server response' });
    const before = JSON.stringify(A.experience.snapshot());
    p.searchFocused = true;
    const prompt = open(), initial = sends.length;
    await prompt.choose(1); await prompt.choose(1); await settle();
    const expected = 'CineIsle\nSearch type: ' + name + '\nServer request failed (HTTP ' + status + ')';
    check(() => {
      assert.equal(key(prompt.data.title), 'error_details');
      assert.equal(prompt.data.message, expected);
      assert.equal(key(prompt.actions[0].value), 'ok'); assert.equal(prompt.actions[0].defaultFocus, true);
      assert.equal(key(prompt.actions[1].value), 'share_error_details');
      assert.equal(initial, 0); assert.equal(sends.length, 1);
      assert.deepEqual(sends[0], { context: true, options: [], record: { utd: 'general.plain-text', content: expected } });
      assert.equal(p.searchFocused, false); assert.ok(button(ui, 'retry'));
      assert.equal(p.search, 'Private draft'); assert.equal(p.searchQuery, 'Northern');
      assert.equal(f.requests().length, 1); assert.equal(JSON.stringify(A.experience.snapshot()), before);
      if (compact) assert.equal(ui.events.filter(e => e[0] === 'closeCustomDialog').length, 1);
    });
  });
}
const secret = 'fixture-sensitive-value';
for (const [name, error, expected] of [
  ['server', new AppFailure('http_failed', 'response', secret, [secret], 503), 'Server request failed (HTTP 503)'],
  ['network', new AppFailure('network_failed', 'network', secret, [secret]), 'Network connection failed. Please retry later.'],
  ['response', Error('api_response_invalid'), 'Jellyfin returned incomplete or invalid data'],
  ['untrusted', Object.assign(Error(secret), { status: 501 }), 'Search failed for an unknown reason.'],
  ['storage', new AppFailure(secret, 'storage', secret), 'Search failed for an unknown reason.']
]) test('strict report boundary excludes raw exception and unrecognized type for ' + name, check => {
  const report = new SearchErrorReport(error, secret);
  check(() => {
    assert.equal(report.content, 'CineIsle\nSearch type: All types\n' + expected);
    assert.equal(report.summary, expected);
    assert.equal(JSON.stringify(report).includes(secret), false);
  });
});
for (const status of [0, 399, 600, 408.2, NaN, Infinity, '500', undefined]) {
  test('invalid HTTP metadata ' + String(status) + ' cannot enter report', check => {
    const report = new SearchErrorReport(new AppFailure('http_failed', 'response', secret, [secret], status), 'Episode');
    check(() => assert.equal(report.content, 'CineIsle\nSearch type: Episode\nSearch failed for an unknown reason.'));
  });
}
for (const [reason, change] of Object.entries({
  lock: p => { p.locked = true; p.catalogUpdated(); p.locked = false; p.catalogUpdated(); },
  pin: () => { AppLock.locked = true; },
  account: () => h.activate('other'),
  hidden: p => p.onPageHide(),
  term: p => { p.searchQuery = 'Another'; },
  type: p => { p.searchType = 'Episode'; },
  embedded: p => { p.searchOnly = false; },
  busy: p => { p.busy = true; }
})) test('previous preview and share callback expire after ' + reason, async check => {
  const { p, ui, sends, open, load } = setup();
  await load();
  const old = button(ui, 'error_details'), prompt = open();
  change(p); click(old); await prompt.choose(1); await settle();
  check(() => {
    assert.equal(ui.events.filter(e => e[0] === 'dialog').length, 1);
    assert.equal(sends.length, 0); assert.equal(f.requests().length, 1);
  });
});
for (const why of ['cancel', 'replace', 'retry', 'success']) test('stale confirmation is inert after ' + why, async check => {
  const { p, ui, sends, open, load } = setup();
  await load();
  const old = open();
  if (why === 'cancel') await old.choose(0);
  if (why === 'replace') open();
  if (why === 'retry') await load(502);
  if (why === 'success') await load(200, page([media('new-result')]));
  await old.choose(1);
  check(() => {
    assert.equal(sends.length, 0); assert.equal(p.searchShareFailed, false);
    assert.equal(!!button(ui, 'error_details'), why !== 'success');
    if (why === 'retry') assert.ok(p.message.includes('502'));
  });
});
for (const mode of ['unavailable', 'rejected', 'constructor', 'lost context']) test('preserve retry after panel ' + mode, async check => {
  const { ui, p, load, open, redraw } = setup({ show: () => Promise.reject(Error(secret)) });
  await load();
  if (mode === 'unavailable') h.capabilities.delete(capability);
  if (mode === 'constructor') system.SharedData = class { constructor() { throw Error(secret); } };
  if (mode === 'lost context') {
    const context = p.getUIContext(); p.getUIContext = () => ({ ...context, getHostContext: () => undefined });
  }
  await open().choose(1); await settle(); redraw();
  const failed = p.searchShareFailed, reason = p.message;
  const notice = flat(ui.roots).some(n => n.type === 'Text' && n.args[0] === 'app.string.share_open_failed');
  f.provider(() => response(page([media('found')])));
  click(button(ui, 'retry')); await settle(); redraw();
  check(() => {
    assert.ok(failed && notice); assert.equal(reason, 'Server request failed (HTTP 429)');
    assert.equal(p.searchShareFailed, false); assert.equal(p.items[0].Id, 'found');
    assert.equal(f.requests().length, 2); assert.equal(f.requests()[1].url.searchParams.get('searchTerm'), 'Northern');
    assert.equal(button(ui, 'error_details'), undefined);
  });
});
for (const mode of ['new search', 'new dialog', 'hide', 'new account']) test('panel rejection cannot overwrite ' + mode, async check => {
  const gate = h.deferred();
  const { p, open, sends, load } = setup({ show: () => gate.promise });
  await load();
  const sending = open().choose(1);
  await settle();
  if (mode === 'new search') await load(200, page([media('new')]));
  if (mode === 'new dialog') open();
  if (mode === 'hide') p.onPageHide();
  if (mode === 'new account') h.activate('other');
  gate.reject(Error(secret)); await sending;
  check(() => { assert.equal(sends.length, 1); assert.equal(p.searchShareFailed, false); });
});
test('embedded preview is private and a refreshed search invalidates pending share', async check => {
  const { p, ui, open, load, sends } = setup({ standalone: false, compact: true, type: 'Episode' });
  await load(503, { ErrorMessage: secret });
  assert.ok(button(ui, 'error_details'), 'embedded search needs error details');
  const first = open();
  await first.choose(1); await settle();
  const second = open();
  const count = f.requests().length;
  f.provider(() => response(page([])));
  click(button(ui, 'refresh')); await settle();
  await second.choose(1); await settle();
  check(() => {
    assert.equal(first.data.message, 'CineIsle\nSearch type: Episode\nServer request failed (HTTP 503)');
    assert.equal(count, 1); assert.equal(sends.length, 1);
    assert.equal(sends[0].record.content, first.data.message);
    assert.equal(f.requests().length, 2); assert.equal(p.search, 'Private draft');
    assert.equal(p.searchErrorReport, undefined); assert.equal(p.searchShareFailed, false);
  });
});

for (const standalone of [false, true]) for (const mode of ['cache', 'offline', 'empty', 'permission', 'append']) {
  test('no additional branch for ' + mode + ', standalone=' + standalone, async check => {
    const { ui, p, load, sends } = setup({ standalone, autoCache: mode === 'cache' });
    if (mode === 'offline') A.experience.update(s => { s.offline = true; });
    if (mode === 'append') await load(200, { Items: [media('first')], TotalRecordCount: 2 });
    await load(mode === 'permission' ? 403 : mode === 'empty' ? 200 : 503, page([]), mode === 'append');
    check(() => {
      assert.equal(button(ui, 'error_details'), undefined); assert.equal(sends.length, 0);
      if (mode === 'cache' || mode === 'offline') assert.equal(p.usingCache, true);
      if (mode === 'append') assert.equal(p.items[0].Id, 'first');
    });
  });
}
if (require.main === module) f.run(tests).catch(error => { console.error(error); process.exitCode = 1; });
module.exports = tests;
