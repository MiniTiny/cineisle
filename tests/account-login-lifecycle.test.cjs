// SDK-compiled Accounts callbacks and Index page methods, with synthetic HTTP, Asset and platform hooks.
const assert = require('node:assert/strict');
const { createHash } = require('node:crypto');
const h = require('./feature-regression.test.cjs');
const { render, button } = require('./brand-forms.test.cjs');
const { AppService: A } = h.load('service/AppService.ets');
const { SessionStore: S } = h.load('service/SessionStore.ets');
const { QuickConnectLogin: Quick } = h.load('service/QuickConnectLogin.ets');
const { AppLock: lock } = h.load('service/AppLock.ets');
const asset = h.platform.get('@ohos.security.asset'), net = h.platform.get('@ohos.net.http');
const root = 'cineisle.current.session', pin = 'cineisle.app.lock.v1';
const server = 'https://example.invalid/jellyfin';
const tick = () => new Promise(resolve => setImmediate(resolve));
const bytes = () => Array.from(h.assets, ([key, value]) =>
  [key, createHash('sha256').update(value).digest('hex')]).sort(([a], [b]) => a.localeCompare(b));
const info = () => h.response({ Id: 'server', ServerName: 'Island', ProductName: 'Jellyfin Server', Version: '10.10.0' });
const pairing = (code = 'ABC123') => h.response({ Code: code, Secret: 'fixture-pair-' + code, Authenticated: false });
const approved = () => h.response({ Authenticated: true });
const accepted = () => h.response({ User: { Id: 'b', Name: 'Beryl' }, AccessToken: 'synthetic-'.repeat(220) });
const denied = () => ({ responseCode: 401, result: '{}' });
const tests = [];
function test(name, run) { tests.push({ name, run }); }

async function form(kind, storage = 'saved') {
  const quick = kind === 'quick';
  const owner = storage === 'empty' ? undefined : h.activate('a');
  if (storage === 'legacy') h.assets.set(root, Buffer.from(JSON.stringify(owner.session)));
  if (storage === 'saved') await S.save(owner.session);
  const routes = [], steps = [];
  const p = { kind, owner, routes, steps, before: bytes(), pause: async () => {} };
  const router = {
    getParams: () => ({}),
    replaceUrl: async r => { routes.push(r.url); await p.pause('route'); },
    clear: () => routes.push('clear')
  };
  const ui = render('Accounts', {
    appService: A, sessionStore: S, appLock: lock, quickConnect: Quick, router,
    strings: { text: key => key, errorText: e => e.message },
    visible: true, locked: false, busy: false, adding: true, addressClient: owner,
    servers: storage === 'saved' ? await S.servers() : [], server, username: 'Beryl',
    password: quick ? '' : 'synthetic-only', quickEntry: quick
  });
  p.view = ui.view;
  p.press = button(ui, quick ? 'quick_connect_login' : 'login').attrs.onClick[0];
  p.submit = async () => {
    await p.press();
    if (quick && p.view.quickCode) await p.view.checkQuick();
    await tick();
  };
  p.respond = (response = accepted()) => {
    h.queue.push(info());
    if (quick) h.queue.push(h.response(true), pairing(), approved());
    h.queue.push(response);
  };
  A.closePlayback = async () => { steps.push('close'); await p.pause('close'); };
  A.restoreDownloads = async () => { steps.push('restore'); await p.pause('restore'); };
  A.pumpDownloads = async () => { steps.push('pump'); };
  return p;
}

async function during(p, phase, change) {
  const gate = h.deferred();
  const create = net.createHttp, add = asset.add, query = asset.query;
  let reached = false, parts = 0;
  p.pause = async at => {
    if (reached || at !== phase) return;
    reached = true;
    await gate.promise;
  };
  net.createHttp = () => {
    const connection = create(), request = connection.request;
    connection.request = async (...args) => {
      try { return await request(...args); }
      finally { await p.pause('http' + h.requests.length); }
    };
    return connection;
  };
  asset.query = async attrs => {
    const result = await query(attrs);
    await p.pause('read');
    return result;
  };
  asset.add = async attrs => {
    await add(attrs);
    await p.pause(new TextDecoder().decode(attrs.get('alias')) === root ? 'root' : 'part' + (++parts));
  };
  let pending;
  try {
    pending = p.submit();
    await tick();
    assert.equal(reached, true, 'fixture must reach ' + phase);
    await change(p.view);
  } finally {
    gate.resolve();
    try { await pending; }
    finally { net.createHttp = create; asset.add = add; asset.query = query; }
  }
}

function unchanged(p, owner = p.owner) {
  assert.deepEqual(bytes(), p.before);
  assert.equal(A.client === owner, true);
  assert.deepEqual(p.routes, []);
  assert.equal(p.view.busy, false);
  assert.equal(p.view.quickCode, '');
  assert.equal(p.view.quick.secret, '');
  assert.equal(p.view.timer, -1);
  assert.ok(!p.steps.includes('restore'));
  assert.ok(!p.steps.includes('pump'));
}

for (const kind of ['password', 'quick']) {
  const count = kind === 'quick' ? 5 : 2;
  test(kind + ' shows the committed account after a failed home route without resubmitting', async () => {
    const p = await form(kind);
    p.respond();
    p.pause = async phase => { if (phase === 'route') throw Error('route-failure'); };
    await p.submit();
    assert.deepEqual(p.routes, ['pages/Index']);
    assert.deepEqual(p.steps, ['close', 'restore', 'pump']);
    assert.equal(p.view.message, 'route-failure');
    assert.equal(p.view.password, '');
    assert.equal(p.view.busy, false);
    assert.equal(p.view.adding, false, 'committed login must leave the login form');
    assert.equal(p.view.quickEntry, false);
    assert.equal(p.view.quickCode, '');
    assert.equal(p.view.addressClient === A.client, true);
    assert.equal(p.view.accounts.find(row => row.active).userId, 'b');
    await p.press();
    assert.equal(h.requests.length, count);
    assert.equal((await S.load()).userId, 'b');
    assert.deepEqual(p.routes, ['pages/Index']);
  });
  test(kind + ' commits once, restores downloads and opens home in order', async () => {
    const p = await form(kind);
    A.subscribeAccount(() => p.steps.push('use-' + A.client.session.userId));
    p.respond();
    const committing = p.submit();
    await p.press();
    await committing;
    assert.deepEqual(p.steps, ['close', 'use-b', 'restore', 'pump']);
    assert.deepEqual(p.routes, ['pages/Index', 'clear']);
    assert.equal(h.requests.length, count);
    assert.equal((await S.load()).userId, 'b');
    assert.equal((await S.get('server_a')).userId, 'a');
    assert.equal(p.view.busy, false);
    assert.equal(p.view.password, '');
    p.view.onPageHide();
    h.queue.push(h.response({ Id: 'b', Name: 'Beryl' }));
    await A.client.api.getCurrentUser();
    assert.equal(h.requests.length, count + 1);
  });
  test(kind + ' valid authentication failure stays visible and leaves the vault alone', async () => {
    const p = await form(kind);
    p.respond(denied());
    await p.submit();
    unchanged(p);
    assert.equal(p.view.loginRejected, kind === 'password');
    assert.equal(p.view.message, kind === 'password' ? '' : 'quick_connect_expired');
    assert.equal(p.view.password, '');
    assert.deepEqual(p.steps, []);
  });
  for (const stage of ['http' + count, 'close', 'part2', 'root']) {
    for (const event of ['hide', 'switch', 'lock cycle']) {
      test(kind + ' ' + stage + ' interrupted by ' + event, async () => {
        const p = await form(kind);
        let owner = p.owner;
        p.respond();
        await during(p, stage, v => {
          if (event === 'hide') v.onPageHide();
          if (event === 'switch') owner = h.activate('c');
          if (event === 'lock cycle') {
            v.locked = true;
            v.removalLockChanged();
            v.locked = false;
          }
        });
        unchanged(p, owner);
        assert.equal(p.view.message, '');
        assert.equal((await S.load()).userId, 'a');
        assert.deepEqual(p.steps, stage.startsWith('http') ? [] : ['close']);
      });
    }
  }
  for (const storage of ['empty', 'legacy']) {
    test(kind + ' restores ' + storage + ' root on cancellation while saving', async () => {
      const p = await form(kind, storage);
      p.respond();
      await during(p, 'root', v => v.onPageHide());
      unchanged(p);
    });
  }
  for (const stage of ['restore', 'route']) {
    for (const event of ['switch', 'lock']) {
      test(kind + ' ' + stage + ' invalidated by ' + event, async () => {
        const p = await form(kind);
        p.respond();
        await during(p, stage, () => {
          if (event === 'switch') h.activate('c');
          else lock.locked = true;
        });
        assert.equal(A.client.session.userId, event === 'switch' ? 'c' : 'b');
        assert.equal((await S.load()).userId, 'b');
        assert.deepEqual(p.routes, stage === 'restore' ? [] : ['pages/Index']);
        assert.deepEqual(p.steps, stage === 'restore' ? ['close', 'restore'] : ['close', 'restore', 'pump']);
        assert.equal(p.view.busy, false);
      });
    }
  }
  test(kind + ' intervening credential write survives playback shutdown', async () => {
    const p = await form(kind);
    p.respond();
    await during(p, 'close', async () => {
      await S.save({ ...p.owner.session, token: 'fixture-renewed' });
      p.before = bytes();
    });
    unchanged(p);
    assert.equal((await S.load()).token === 'fixture-renewed', true);
  });
  test(kind + ' storage failure is reported without publishing the client', async () => {
    const p = await form(kind), add = asset.add;
    asset.add = async attrs => {
      if (new TextDecoder().decode(attrs.get('alias')) === root) throw Error('fixture storage');
      await add(attrs);
    };
    try { p.respond(); await p.submit(); } finally { asset.add = add; }
    unchanged(p);
    assert.equal(p.view.message, 'session_save_failed');
  });
}

for (const number of [1, 2, 3, 4, 5]) {
  test('quick hides during request ' + number + ' without continuing pairing', async () => {
    const p = await form('quick');
    p.respond();
    await during(p, 'http' + number, v => v.onPageHide());
    unchanged(p);
    assert.equal(h.requests.length, number);
    assert.equal(p.view.message, '');
  });
}
for (const number of [4, 5]) {
  test('back cancels quick request ' + number + ' silently', async () => {
    const p = await form('quick');
    p.respond();
    await during(p, 'http' + number, v => assert.equal(v.onBackPress(), true));
    unchanged(p);
    assert.equal(h.requests.length, number);
    assert.equal(p.view.message, '');
  });
}
test('quick lock at poll response prevents the authentication POST', async () => {
  const p = await form('quick');
  p.respond();
  await during(p, 'http4', () => { lock.locked = true; });
  unchanged(p);
  assert.equal(h.requests.length, 4);
  assert.equal(p.view.message, '');
});
test('quick pending code cannot authorize a different active client', async () => {
  const p = await form('quick');
  p.respond();
  await p.press();
  const replacement = h.activate('c');
  await p.view.checkQuick();
  unchanged(p, replacement);
  assert.equal(h.requests.length, 3);
});
test('quick late begin cannot cancel a newer pairing', async () => {
  const p = await form('quick');
  const gate = h.deferred();
  h.queue.push(info(), h.response(true), gate.promise);
  const first = p.press();
  await tick();
  try {
    assert.equal(h.requests.length, 3);
    p.view.onPageHide();
    p.view.onPageShow();
    h.queue.push(info(), h.response(true), pairing('DEF456'));
    await p.press();
    assert.equal(p.view.quickCode, 'DEF456');
  } finally { gate.resolve(pairing()); await first; }
  assert.equal(p.view.quickCode, 'DEF456');
  assert.equal(p.view.quick.code, 'DEF456');
  p.view.cancelQuick();
  unchanged(p);
});
test('quick obsolete polling failure cannot expire the new code or unlock its poll', async () => {
  const q = new Quick(), old = h.deferred(), next = h.deferred();
  h.queue.push(info(), h.response(true), pairing(), old.promise);
  await q.begin(server);
  const first = assert.rejects(q.poll(), /quick_connect_cancelled/);
  await tick();
  q.cancel();
  h.queue.push(info(), h.response(true), pairing('DEF456'), next.promise);
  await q.begin(server);
  const second = q.poll();
  try {
    await tick();
    assert.equal(h.requests.length, 8);
    old.resolve(denied());
    await first;
    assert.equal(q.code, 'DEF456');
    assert.equal(q.checking, true);
  } finally {
    old.resolve(denied());
    next.resolve(h.response({ Authenticated: false }));
    await Promise.allSettled([first, second]);
    q.cancel();
  }
});
test('quick approval received after expiry does not authorize', async () => {
  const p = await form('quick'), clock = Date.now;
  let now = 100000;
  Date.now = () => now;
  try {
    p.respond();
    await during(p, 'http4', () => { now += 300000; });
    unchanged(p);
    assert.equal(p.view.message, 'quick_connect_expired');
    assert.equal(h.requests.length, 4);
  } finally { Date.now = clock; }
});
test('password cancellation stops a queued login before its first request', async () => {
  const p = await form('password');
  p.respond();
  await during(p, 'read', v => v.onPageHide());
  unchanged(p);
  assert.equal(h.requests.length, 0);
});
test('password cancellation stops the backup probe after a negotiation failure', async () => {
  const p = await form('password');
  await S.updateServer({ id: 'server', name: 'Island', preferred: server, addresses: [server, 'https://second.invalid'] });
  p.before = bytes();
  h.queue.push(Object.assign(Error('network'), { code: 2300006 }), info(), info(), accepted());
  await during(p, 'http1', v => v.onPageHide());
  unchanged(p);
  assert.equal(h.requests.length, 1);
});
test('password stale result cannot clear new form input or busy state', async () => {
  const p = await form('password');
  p.respond();
  await during(p, 'http2', v => {
    v.onPageHide();
    v.onPageShow();
    v.password = 'replacement-input';
    v.busy = true;
  });
  assert.equal(p.view.busy, true);
  assert.equal(p.view.password === 'replacement-input', true);
  assert.deepEqual(bytes(), p.before);
  assert.deepEqual(p.routes, []);
});

function home(discovered) {
  let loads = 0;
  const v = h.page({ locked: false, discoveryVisible: true, server, username: 'Beryl',
    password: 'synthetic-only', discoveredId: discovered ? 'server' : '', load: async () => { loads++; } });
  return { view: v, submit: () => v.login(), loads: () => loads };
}
for (const discovered of [false, true]) {
  const label = discovered ? 'discovered' : 'manual';
  for (const phase of ['http1', 'http2', 'root']) {
    test('home ' + label + ' leaves at ' + phase, async () => {
      const p = home(discovered), before = bytes();
      h.queue.push(info(), accepted());
      await during(p, phase, v => v.onPageHide());
      assert.deepEqual(bytes(), before);
      assert.equal(A.client === undefined, true);
      assert.equal(p.loads(), 0);
      assert.equal(p.view.busy, false);
      assert.equal(p.view.password, '');
      assert.equal(p.view.message, '');
      assert.equal(h.requests.length, phase === 'http1' ? 1 : 2);
    });
  }
  test('home ' + label + ' account listener starts a single load', async () => {
    const p = home(discovered);
    p.view.onPageShow();
    h.queue.push(info(), accepted());
    await p.submit();
    assert.equal(p.loads(), 1);
    assert.equal(p.view.signedIn, true);
    assert.equal(p.view.password, '');
    assert.equal(p.view.sessionClient === A.client, true);
    assert.equal((await S.load()).userId, 'b');
    p.view.onPageHide();
  });
}
test('home lock then unlock invalidates a pending authentication response', async () => {
  const p = home(false), before = bytes();
  h.queue.push(info(), accepted());
  await during(p, 'http2', v => {
    v.locked = true;
    v.catalogUpdated();
    v.locked = false;
  });
  assert.deepEqual(bytes(), before);
  assert.equal(p.view.busy, false);
  assert.equal(p.view.password, '');
  assert.equal(p.loads(), 0);
});
test('home late denial cannot overwrite a new form after returning', async () => {
  const p = home(false);
  h.queue.push(info(), denied());
  await during(p, 'http2', v => {
    v.onPageHide();
    v.onPageShow();
    v.message = 'replacement';
    v.busy = true;
  });
  assert.equal(p.view.message, 'replacement');
  assert.equal(p.view.busy, true);
  assert.equal(p.loads(), 0);
});

async function main() {
  const restore = A.restoreDownloads, pump = A.pumpDownloads;
  for (const { name, run } of tests) {
    h.reset();
    A.restoreDownloads = restore;
    A.pumpDownloads = pump;
    h.assets.set(pin, Buffer.from('fixture-pin'));
    await run();
    assert.equal(A.accountBusy, false);
    assert.equal(h.assets.get(pin).toString(), 'fixture-pin');
    console.log('PASS ' + name);
  }
  console.log(tests.length + ' account login lifecycle tests passed. Asset, UI platform and network are fixtures.');
}
main().catch(error => { console.error(error); process.exitCode = 1; });
