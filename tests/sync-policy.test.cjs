const assert = require('node:assert/strict');
const h = require('./feature-regression.test.cjs');
const { SyncRetryPolicy, SyncSchedule } = h.load('utils/SyncPolicy.ts');
const { ExperienceState, validExperience } = h.load('utils/Experience.ts');
const { PendingSync } = h.load('service/PendingSync.ets');
const { SessionStore } = h.load('service/SessionStore.ets');
const { AppService } = h.load('service/AppService.ets');
const tests = [], test = (name, fn) => tests.push([name, fn]);

function disconnected(name, run) {
  test(name, async () => {
    const { NetworkPreferences } = h.load('service/NetworkPreferences.ets');
    const { NetworkOptions, NetworkPolicy } = h.load('utils/NetworkOptions.ts');
    const load = NetworkPreferences.load, probe = NetworkPolicy.networkAvailable, saved = NetworkPolicy.snapshot();
    NetworkPreferences.load = async () => {};
    NetworkPolicy.networkAvailable = () => false;
    NetworkPolicy.publish(new NetworkOptions());
    try { await run(NetworkPolicy); }
    finally {
      PendingSync.stop(); await PendingSync.jobs;
      NetworkPolicy.publish(saved); NetworkPolicy.networkAvailable = probe;
      NetworkPreferences.load = load;
    }
  });
}
for (const played of [true, false]) disconnected('disconnected watched change ' + played, async policy => {
  const client = await save('a'), item = { ...h.film('film'), UserData: { Played: !played, PlaybackPositionTicks: 45000000 } };
  const calls = [];
  for (const method of ['played', 'favorite', 'offlinePosition']) {
    client[method] = async (id, value, admit) => { await admit(); calls.push([method, id, value]); };
  }
  assert.equal(await AppService.edit(item, false, played), true);
  assert.equal(await AppService.edit(item, true, true), true);
  const state = cold(client), ticks = played ? 0 : 45000000;
  assert.deepEqual(calls, []);
  assert.deepEqual(state.pending.map(p => [p.field, p.value]), [['played', played], ['favorite', true]]);
  assert.deepEqual(state.positions.map(p => [p.id, p.ticks]), [['film', ticks]]);
  assert.equal(state.offline, false);
  assert.equal(state.syncNextAt ?? 0, 0);
  assert.equal(state.syncAttempts ?? 0, 0);
  policy.networkAvailable = () => true;
  await AppService.flushPending(); await AppService.flushPending();
  assert.deepEqual(calls, [['played', 'film', played], ['favorite', 'film', true], ['offlinePosition', 'film', ticks]]);
  assert.equal(cold(client).pending.length + cold(client).positions.length, 0);
});
for (const mode of ['disabled', 'unknown', 'failed probe']) disconnected('foreground writes stay online for ' + mode, async policy => {
  if (mode === 'disabled') policy.publish({ ...policy.snapshot(), autoCache: false });
  if (mode === 'unknown') policy.networkAvailable = undefined;
  if (mode === 'failed probe') policy.networkAvailable = () => { throw Error('unsupported'); };
  const client = await save('a');
  client.versionResolved = true; h.queue.push(h.response({}), h.response({}));
  assert.equal(await AppService.edit(h.film('film'), true, false), false);
  assert.equal(await AppService.edit(h.film('film'), false, true), false);
  assert.deepEqual(methods(), ['DELETE', 'POST']);
  assert.equal(cold(client).pending.length + cold(client).positions.length, 0);
});
for (const replay of [false, true]) disconnected('network lost during version discovery replay=' + replay, async policy => {
  const client = await save('a', s => { if (replay) stage(s, 'favorite'); });
  policy.networkAvailable = () => true;
  const gate = pauseProbe(client);
  const request = replay ? AppService.flushPending() : AppService.edit(h.film('movie'), true, true);
  await nextTurn(); onlyProbe();
  policy.networkAvailable = () => false;
  gate.resolve(probeReply());
  const result = await request;
  if (!replay) assert.equal(result, true);
  onlyProbe();
  assert.equal(cold(client).pending.length, 1);
  assert.equal(cold(client).syncAttempts ?? 0, 0);
  policy.networkAvailable = () => true;
  await AppService.flushPending();
  assert.deepEqual(methods(), ['GET', 'POST']);
  assert.equal(cold(client).pending.length, 0);
});
disconnected('disconnected manual retry preserves prior refusal and attempt budget', async policy => {
  const client = await save('a', s => { stage(s, 'favorite'); s.syncAttempts = 3; s.syncBlocked = true; });
  const before = cold(client);
  await assert.rejects(AppService.flushPending(), /network_failed/);
  assert.deepEqual(cold(client), before);
  assert.deepEqual(methods(), []);
  policy.networkAvailable = () => true;
  client.versionResolved = true; h.queue.push(h.response({}));
  await AppService.flushPending();
  assert.deepEqual(methods(), ['POST']);
  assert.equal(cold(client).pending.length, 0);
});
disconnected('worker waits for connectivity without validation or backoff', async policy => {
  const client = await save('a', s => stage(s, 'favorite'));
  const log = [];
  client.validateAccount = async admit => { await admit(); log.push('validate'); };
  client.favorite = async (id, value, admit) => { await admit(); log.push('write'); };
  configureOwner();
  const before = cold(client);
  await PendingSync.run(); await PendingSync.run();
  assert.deepEqual(log, []); assert.deepEqual(cold(client), before);
  policy.networkAvailable = () => true;
  await PendingSync.run(); await PendingSync.run();
  assert.deepEqual(log, ['validate', 'write']);
  assert.equal(cold(client).pending.length, 0);
});
disconnected('disconnect after validation holds the entire replay until next wake', async policy => {
  const client = await save('a', s => stage(s, 'played'));
  let online = true, sent = 0;
  policy.networkAvailable = () => online;
  client.validateAccount = async admit => { await admit(); online = false; };
  client.played = async () => { sent++; };
  configureOwner();
  const before = cold(client);
  await PendingSync.run();
  assert.deepEqual(cold(client), before); assert.equal(sent, 0);
  client.validateAccount = async () => {}; online = true;
  await PendingSync.run();
  assert.equal(sent, 1); assert.equal(cold(client).pending.length, 0);
});
disconnected('a completed write is acknowledged after loss but its sibling waits', async policy => {
  const client = await save('a', s => { s.pending = ['first', 'second'].map(edit); });
  let online = true;
  const sent = [];
  policy.networkAvailable = () => online;
  client.favorite = async (id, value, admit) => { await admit(); sent.push(id); online = false; };
  configureOwner();
  await PendingSync.run();
  assert.deepEqual(sent, ['first']);
  assert.deepEqual(cold(client).pending.map(p => p.id), ['second']);
  online = true; await PendingSync.run();
  assert.deepEqual(sent, ['first', 'second']); assert.equal(cold(client).pending.length, 0);
});

disconnected('a watched edit losing connectivity behind another mutation keeps its position', async policy => {
  const client = await save('a'), gate = h.deferred();
  const item = { ...h.film('movie'), UserData: { Played: true, PlaybackPositionTicks: 32000000 } };
  policy.networkAvailable = () => true;
  const first = AppService.mutation(AppService.mutationKey(client, item.Id, 'played'), () => gate.promise);
  const pending = AppService.edit(item, false, false);
  await nextTurn();
  assert.equal(cold(client).pending.length, 0);
  policy.networkAvailable = () => false;
  gate.resolve(); await first;
  assert.equal(await pending, true);
  assert.deepEqual(methods(), []);
  assert.deepEqual(cold(client).positions.map(v => v.ticks), [32000000]);
  assert.deepEqual(cold(client).pending.map(v => v.value), [false]);
});
disconnected('late permission rejection still blocks automatic replay after connection loss', async policy => {
  const client = await save('a', s => stage(s, 'favorite'));
  configureOwner();
  policy.networkAvailable = () => true;
  const reply = h.deferred();
  h.queue.push(reply.promise);
  const run = PendingSync.run();
  await nextTurn(); assert.deepEqual(methods(), ['POST']);
  policy.networkAvailable = () => false;
  reply.resolve({ responseCode: 403, result: '{}' }); await run;
  assert.equal(cold(client).syncBlocked, true);
  assert.equal(cold(client).pending.length, 1);
  policy.networkAvailable = () => true;
  await PendingSync.run();
  assert.deepEqual(methods(), ['POST']);
});
disconnected('manual retry waiting for transfer cannot reset the budget after disconnect', async policy => {
  const client = await save('a', s => { stage(s, 'favorite'); s.syncAttempts = 5; });
  const gate = h.deferred(), before = cold(client);
  const first = AppService.local.transfer(() => gate.promise);
  policy.networkAvailable = () => true;
  await nextTurn();
  const pending = AppService.flushPending();
  await nextTurn();
  policy.networkAvailable = () => false;
  gate.resolve(); await first;
  await assert.rejects(pending, /network_failed/);
  assert.deepEqual(cold(client), before);
  assert.deepEqual(methods(), []);
});
test('frozen timing contract distinguishes OS cadence from replay backoff', () => {
  assert.deepEqual([SyncRetryPolicy.maxAttempts, SyncRetryPolicy.initialDelayMs, SyncRetryPolicy.maxDelayMs], [5,30000,1200000]);
  assert.deepEqual([SyncSchedule.wakeDebounceMs, SyncSchedule.executionBudgetMs, SyncSchedule.continuationDelayMs, SyncSchedule.repeatCycleMs], [500,80000,1000,1200000]);
});
test('attempt progression and exponential waits retain the original bounds', () => {
  let attempt;
  const waits = [];
  for (let i=0;i<5;i++) { attempt=SyncRetryPolicy.nextAttempt(attempt); assert.equal(attempt,i+1); waits.push(SyncRetryPolicy.nextRetryAt(1000000,attempt)-1000000); }
  assert.deepEqual(waits,[30000,60000,120000,240000,480000]);
  assert.equal(SyncRetryPolicy.nextAttempt(5),5);
  assert.equal(SyncRetryPolicy.nextRetryAt(1000000,7),2200000);
});
for (const value of [undefined,0,1,2,3,4,5]) test('legacy persisted attempt remains readable: '+value,()=>{
  const state=new ExperienceState(); if(value!==undefined)state.syncAttempts=value;
  assert.equal(validExperience(state),true);
});
for (const value of [-1,6,1.5,NaN,Infinity,'1']) test('invalid persisted attempt remains rejected: '+value,()=>{
  assert.equal(validExperience(Object.assign(new ExperienceState(),{syncAttempts:value})),false);
});
test('foreground write failure retains the first retry time without acknowledging intent',async()=>{
  const client=h.activate(),item=h.film('movie'); client.favorite=async()=>{throw Error('network_failed')};
  const original=Date.now;Date.now=()=>1000000;
  try {
    assert.equal(await AppService.edit(item,true,true),true);
    const state=AppService.local.experience();
    assert.equal(state.syncAttempts,0);assert.equal(state.syncNextAt,1030000);assert.equal(state.syncBlocked,false);assert.equal(state.pending.length,1);
  } finally {Date.now=original}
});
test('automatic replay waits at the exact boundary and stops at five failures',async()=>{
  const client=h.activate();await SessionStore.save(client.session);client.validateAccount=async()=>{};
  let calls=0;client.favorite=async()=>{calls++;throw Error('network_failed')};
  AppService.experience.update(s=>{s.pending=[{id:'movie',field:'favorite',value:true,revision:1,item:h.film('movie')}]});
  h.context.applicationInfo={name:'com.cineisle.fixture'};
  h.capabilities.add('SystemCapability.ResourceSchedule.WorkScheduler');
  PendingSync.configure(h.context,()=>({client,local:AppService.local,store:AppService.experience}));PendingSync.interactive=false;
  const original=Date.now;let now=1000000;Date.now=()=>now;
  try {
    for(const [index,delay]of [30000,60000,120000,240000,480000].entries()) {
      await PendingSync.run();const state=AppService.local.experience();
      assert.equal(calls,index+1);assert.equal(state.syncAttempts,index+1);assert.equal(state.syncNextAt,now+delay);assert.equal(state.pending.length,1);
      now=state.syncNextAt-1;await PendingSync.run();assert.equal(calls,index+1);now++;
    }
    await PendingSync.run();assert.equal(calls,5);assert.equal(PendingSync.issue,'sync_retry_exhausted');
  } finally {Date.now=original;await PendingSync.jobs}
});

// Exercise the published StorageLink as well as the per-account on-disk outbox.
const { AppLock } = h.load('service/AppLock.ets');
const { JellyfinClient } = h.load('service/JellyfinClient.ets');
const scheduler = 'SystemCapability.ResourceSchedule.WorkScheduler';
const issueKey = 'cineIsleSyncIssue';
const auth = 'sync_auth_required', waiting = 'sync_retry_waiting', exhausted = 'sync_retry_exhausted';
const edit = id => ({ id, field: 'favorite', value: true, revision: 1, item: h.film(id) });
function configureOwner() {
  h.context.applicationInfo={name:'com.cineisle.fixture'};
  h.capabilities.add(scheduler);
  PendingSync.configure(h.context, () => AppService.client && {
    client:AppService.client, local:AppService.local, store:AppService.experience
  });
  PendingSync.interactive=false;
}
async function save(user, change) {
  const client=h.activate(user);
  client.validateAccount=async()=>{};
  await SessionStore.save(client.session);
  if(change) AppService.experience.update(change);
  return client;
}
function notice(name, run) {
  test(name, async()=>{
    const storage=global.AppStorage, events=[];
    const values=new Map([[issueKey,'']]);
    global.AppStorage={values,setOrCreate(key,value) {
      values.set(key,value);
      if(key===issueKey) events.push(value);
    }};
    const expect=value=>{
      assert.equal(PendingSync.issue,value);
      assert.equal(values.get(issueKey),value);
    };
    const proto=JellyfinClient.prototype;
    const {validateAccount,favorite}=proto;
    try { await run(expect,events); }
    finally {
      PendingSync.stop();
      await PendingSync.jobs;
      Object.assign(proto,{validateAccount,favorite});
      global.AppStorage=storage;
    }
  });
}
notice('a saved blocked account never publishes its warning to the empty active account',async(expect,events)=>{
  await save('a',s=>{s.pending=[edit('a')];s.syncBlocked=true;});
  const old=AppService.local;
  await save('b');
  configureOwner();
  await PendingSync.run();
  await PendingSync.jobs;
  expect('');
  assert.ok(!events.includes(auth));
  assert.equal(old.experience().pending.length,1);
  h.activate('a');expect(auth);
  h.activate('b');expect('');
  h.activate('a');expect(auth);
  AppService.clearClient();expect('');
  await PendingSync.run();expect('');
});
notice('owner status is restored from saved positions, including PIN and manual offline changes',async(expect)=>{
  await save('a',s=>{
    s.positions=[{id:'a',ticks:123,revision:1,item:h.film('a')}];
    s.syncAttempts=5;s.offline=true;
  });
  configureOwner();
  PendingSync.wake();expect(exhausted);
  AppLock.locked=true;PendingSync.wake();expect('');
  AppLock.locked=false;PendingSync.wake();expect(exhausted);
  AppService.experience.update(s=>{s.syncAttempts=1;s.syncNextAt=Date.now()+30000;s.offline=false;});
  expect(waiting);
  h.activate('b');expect('');
  h.activate('a');expect(waiting);
  AppService.experience.update(s=>{s.positions=[];});
  expect('');
});
for (const response of ['success','network_failed','permission_denied']) {
  notice('late '+response+' cannot replace a different account’s exhausted warning',async(expect,events)=>{
    const oldClient=await save('a',s=>{s.pending=[edit('a')];});
    const old=AppService.local;
    await save('b',s=>{s.pending=[edit('b')];s.syncAttempts=5;});
    const gate=h.deferred(), entered=h.deferred();
    AppService.useClient(oldClient);
    oldClient.favorite=async()=>{entered.resolve();await gate.promise;};
    configureOwner();
    const work=PendingSync.run();
    await Promise.race([entered.promise,work.then(()=>assert.fail('held request not reached'))]);
    // Recreate the owner while the original request is still in flight.
    h.activate('b');
    events.length=0;
    if(response==='success') gate.resolve();else gate.reject(Error(response));
    await work;await PendingSync.jobs;
    expect(exhausted);
    assert.ok(events.every(issue=>issue===exhausted),JSON.stringify(events));
    const state=old.experience();
    assert.equal(state.pending.length,response==='success'?0:1);
    assert.equal(state.syncBlocked,response==='permission_denied');
    h.activate('a');expect(response==='success'?'':response==='network_failed'?waiting:auth);
  });
}
notice('inactive replay after an active refusal cannot erase the active notice',async(expect,events)=>{
  const client=await save('a',s=>{s.pending=[edit('a')];});
  await save('b',s=>{s.pending=[edit('b')];});
  const other=AppService.local;
  AppService.useClient(client);
  client.favorite=async()=>{throw Error('permission_denied');};
  JellyfinClient.prototype.validateAccount=async()=>{};
  JellyfinClient.prototype.favorite=async function(id){assert.equal(this.session.userId,'b');assert.equal(id,'b');};
  configureOwner();
  await PendingSync.run();await PendingSync.jobs;
  expect(auth);
  assert.equal(other.experience().pending.length,0);
  assert.ok(events.includes(auth));
  assert.ok(events.slice(events.indexOf(auth)).every(issue=>issue===auth));
  client.favorite=async()=>{};
  await AppService.flushPending();expect('');
  assert.equal(AppService.experience.snapshot().pending.length,0);
});
notice('a scheduling fault is global and recovery restores the current owner status',async(expect)=>{
  await save('a',s=>{s.pending=[edit('a')];s.syncBlocked=true;});
  await save('b');
  configureOwner();
  h.capabilities.delete(scheduler);PendingSync.wake();await PendingSync.jobs;
  expect('sync_schedule_unavailable');
  h.activate('a');await PendingSync.jobs;expect('sync_schedule_unavailable');
  h.capabilities.add(scheduler);PendingSync.wake();await PendingSync.jobs;expect(auth);
  h.activate('b');await PendingSync.jobs;expect('');
});


notice('a held old store callback cannot publish a stale snapshot after a switch',async(expect,events)=>{
  await save('a',s=>{s.pending=[edit('a')];s.syncBlocked=true;});
  configureOwner();
  const changed=AppService.experience.changed, state=AppService.experience.snapshot();
  h.activate('b');
  events.length=0;
  changed(state);
  await PendingSync.jobs;
  expect('');
  assert.deepEqual(events,[]);
});
for(const switchOwner of [false,true]) {
  notice('failed retry metadata write remains with its owner, switch='+switchOwner,async(expect,events)=>{
    const client=await save('a',s=>{s.pending=[edit('a')];});
    const old=AppService.local;
    configureOwner();
    client.favorite=async()=>{
      old.saveExperience=()=>{throw Error('disk_full');};
      if(switchOwner) h.activate('b');
      throw Error('network_failed');
    };
    events.length=0;
    await PendingSync.run();await PendingSync.jobs;
    expect(switchOwner?'':waiting);
    if(switchOwner) assert.deepEqual(events,[]);
    assert.equal(old.experience().pending.length,1);
    assert.equal(old.experience().syncAttempts??0,0);
  });
}
notice('unavailable UI storage cannot block replay and publication recovers on wake',async(expect)=>{
  const client=await save('a',s=>{s.pending=[edit('a')];s.syncBlocked=true;});
  const publish=global.AppStorage.setOrCreate;
  let failures=0;
  global.AppStorage.setOrCreate=function(key,value) {
    if(key===issueKey) { failures++;throw Error('no UI storage'); }
    publish.call(this,key,value);
  };
  configureOwner();
  PendingSync.wake();await PendingSync.jobs;
  assert.ok(failures>0);
  global.AppStorage.setOrCreate=publish;
  PendingSync.wake();expect(auth);
  global.AppStorage.setOrCreate=()=>{throw Error('no UI storage');};
  AppService.experience.update(s=>{s.syncBlocked=false;});
  let sent=0;client.favorite=async()=>{sent++;};
  await PendingSync.run();await PendingSync.jobs;
  assert.equal(sent,1);
  assert.equal(AppService.experience.snapshot().pending.length,0);
  global.AppStorage.setOrCreate=publish;
  PendingSync.wake();expect('');
});

// Real account files and transfer queue. Only network, scheduler, and platform services are fixtures.
const { AppFailure } = h.load('utils/Failures.ts');
const { LocalStore } = h.load('service/LocalStore.ets');
const denied = () => new AppFailure('permission_denied', 'authorization');
const cold = client => new LocalStore(h.context, client.session).experience();

for (const [kind, failure] of [
  ['favorite', denied()], ['played', new AppFailure('login_expired', 'authorization')],
  ['position', Error('http_403')], ['favorite', Error('http_401')]
]) {
  notice('manual '+kind+' keeps a rejected item paused across wakes and a cold store: '+failure.message, async expect=>{
    const client=await save('a',s=>{
      s.syncBlocked=true;
      if(kind==='position') s.positions=[{id:'last',ticks:123,revision:1,item:h.film('last')}];
      else s.pending=[{...edit('last'),field:kind}];
    });
    configureOwner();
    const calls=[];
    const method=kind==='position'?'offlinePosition':kind;
    client[method]=async id=>{calls.push(id);throw failure;};
    await assert.rejects(AppService.flushPending(),e=>e===failure);
    assert.equal(cold(client).syncBlocked,true);
    expect(auth);
    PendingSync.wake();
    await PendingSync.run();await PendingSync.jobs;
    assert.deepEqual(calls,['last']);
    const saved=cold(client);
    assert.equal(saved.pending.length+saved.positions.length,1);
    client[method]=async id=>{calls.push(id);};
    await AppService.flushPending();
    assert.deepEqual(calls,['last','last']);
    const done=cold(client);
    assert.equal(done.pending.length+done.positions.length,0);
    assert.equal(done.syncBlocked,false);
    expect('');
  });
}
for (const manual of [true,false]) {
  notice('acknowledging the first item cannot enable a second send of the refused item, manual='+manual,async expect=>{
    const client=await save('a',s=>{s.pending=[edit('first'),edit('last')];});
    configureOwner();
    const calls=[], failure=denied();
    client.favorite=async id=>{calls.push(id);if(id==='last')throw failure;};
    if(manual) await assert.rejects(AppService.flushPending(),e=>e===failure);
    else await PendingSync.run();
    await PendingSync.run();await PendingSync.jobs;
    assert.deepEqual(calls,['first','last']);
    const saved=cold(client);
    assert.deepEqual(saved.pending.map(e=>e.id),['last']);
    assert.equal(saved.syncBlocked,true);assert.equal(saved.syncAttempts,1);
    expect(auth);
  });
}
for (const reason of ['permission', 'login', 'network']) {
  notice('a worker waiting behind an online stop rechecks ' + reason + ' before any request', async expect => {
    const client = await save('a'), item = h.film('movie'), calls = [];
    configureOwner();
    const entered = h.deferred(), reply = h.deferred(), queued = h.deferred();
    client.validateAccount = async () => calls.push('validate');
    client.played = async (id, value) => calls.push(['played', id, value]);
    client.offlinePosition = async (id, ticks) => calls.push(['position', id, ticks]);
    const local = AppService.local, transfer = local.transfer, clock = Date.now;
    let now = 1000000;
    Date.now = () => now;
    try {
      const report = AppService.reportPlaybackStop(client, item, 36000, 120000, async () => {
        calls.push('session'); entered.resolve(); await reply.promise;
      });
      await Promise.race([entered.promise, report.then(() => assert.fail('missing original stop'))]);
      local.transfer = function(action) { queued.resolve(); return transfer.call(this, action); };
      const worker = PendingSync.run();
      await Promise.race([queued.promise, worker.then(() => assert.fail('worker did not reach transfer lock'))]);
      local.transfer = transfer;
      const failure = reason === 'permission' ? denied() : reason === 'login' ?
        new AppFailure('login_expired', 'authorization') : new AppFailure('network_failed', 'network');
      reply.reject(failure);
      await assert.rejects(report, error => error === failure);
      await worker; await PendingSync.jobs;
      assert.deepEqual(calls, ['session']);
      const state = cold(client);
      assert.equal(state.pending.length, 1); assert.equal(state.positions.length, 1);
      assert.equal(state.positions[0].ticks, 360000000);
      const network = reason === 'network';
      assert.equal(state.syncBlocked === true, !network);
      expect(network ? waiting : auth);
      now += network ? 29999 : 86400000;
      await PendingSync.run();
      assert.deepEqual(calls, ['session']);
      if (network) { now++; await PendingSync.run(); } else { await AppService.flushPending(); }
      assert.deepEqual(calls, ['session', ...(network ? ['validate'] : []), ['played', 'movie', false], ['position', 'movie', 360000000]]);
      assert.equal(cold(client).positions.length + cold(client).pending.length, 0);
      expect('');
    } finally { Date.now = clock; local.transfer = transfer; reply.resolve(); }
  });
}
for (const action of ['watched', 'favorite', 'offline favorite', 'network failure']) {
  notice('a ' + action + ' edit cannot release a refused stop for automatic replay', async expect => {
    const client = await save('a'), item = h.film('movie'), calls = [];
    configureOwner();
    client.played = async (id, value) => calls.push(['played', value]);
    client.favorite = async () => {
      calls.push('favorite');
      if (action === 'network failure') throw Error('network_failed');
    };
    client.offlinePosition = async (id, ticks) => calls.push(['position', ticks]);
    await assert.rejects(AppService.reportPlaybackStop(client, item, 36000, 120000, async () => { throw denied(); }), /permission_denied/);
    const queued = await AppService.edit(item, action !== 'watched', true, action === 'offline favorite');
    assert.equal(queued, action === 'network failure' || action === 'offline favorite');
    await PendingSync.run(); await PendingSync.jobs;
    assert.deepEqual(calls, action === 'offline favorite' ? [] : action === 'watched' ? [['played', true]] : ['favorite']);
    assert.equal(cold(client).syncBlocked, true);
    assert.equal(cold(client).positions[0].ticks, 360000000);
    expect(auth);
    client.favorite = async () => calls.push('retry-favorite');
    await AppService.flushPending();
    assert.deepEqual(calls.at(-1), ['position', 360000000]);
    assert.equal(cold(client).positions.length + cold(client).pending.length, 0);
    expect('');
  });
}
notice('a worker already queued on the account lock observes manual denial before sending',async expect=>{
  const client=await save('a',s=>{s.pending=[edit('one')];});
  configureOwner();
  const entered=h.deferred(), reply=h.deferred(), queued=h.deferred(), calls=[];
  client.favorite=async id=>{calls.push(id);entered.resolve();await reply.promise;};
  const manual=AppService.flushPending();
  await Promise.race([entered.promise,manual.then(()=>assert.fail('missing request'))]);
  const local=AppService.local, transfer=local.transfer;
  local.transfer=function(action){queued.resolve();return transfer.call(this,action);};
  const worker=PendingSync.run();
  try {
    await Promise.race([queued.promise,worker.then(()=>assert.fail('worker did not overlap'))]);
  } finally {local.transfer=transfer;reply.reject(denied());}
  await assert.rejects(manual,/permission_denied/);
  await worker;await PendingSync.jobs;
  assert.deepEqual(calls,['one']);
  assert.equal(cold(client).syncBlocked,true);expect(auth);
});
notice('a rejected favorite retains the whole item without advancing to its position',async expect=>{
  const client=await save('a',s=>{
    s.pending=[{...edit('item'),field:'played'},edit('item')];
    s.positions=[{id:'item',ticks:450,revision:2,item:h.film('item')}];
  });
  configureOwner();
  const calls=[];
  client.played=async()=>{calls.push('played');};
  client.favorite=async()=>{calls.push('favorite');throw denied();};
  client.offlinePosition=async()=>{calls.push('position');};
  await assert.rejects(AppService.flushPending(),/permission_denied/);
  await PendingSync.run();
  assert.deepEqual(calls,['played','favorite']);
  assert.equal(cold(client).pending.length,2);assert.equal(cold(client).positions.length,1);
  expect(auth);
  client.favorite=async()=>{calls.push('favorite');};
  await AppService.flushPending();
  assert.deepEqual(calls,['played','favorite','played','favorite','position']);
  assert.equal(cold(client).pending.length+cold(client).positions.length,0);
  expect('');
});
for (const reason of ['switch','lock']) {
  notice('a waiting manual retry cannot release the outbox after '+reason,async expect=>{
    const client=await save('a',s=>{s.pending=[edit('item')];s.syncBlocked=true;});
    configureOwner();
    const held=h.deferred(), waiting=h.deferred(), release=h.deferred();
    const local=AppService.local, transfer=local.transfer;
    const lock=local.transfer(async()=>{held.resolve();await release.promise;});
    await held.promise;
    local.transfer=function(action){waiting.resolve();return transfer.call(this,action);};
    let sent=0;client.favorite=async()=>{sent++;};
    const retry=AppService.flushPending();
    await Promise.race([waiting.promise,retry.then(()=>assert.fail('manual retry did not wait'))]);
    local.transfer=transfer;
    const paused=cold(client).syncBlocked;
    if(reason==='switch') h.activate('b');else AppLock.locked=true;
    release.resolve();
    await Promise.all([lock,retry]);
    assert.equal(paused,true);assert.equal(cold(client).syncBlocked,true);
    assert.equal(sent,0);expect('');
  });
}
for (const reason of ['revision','switch','lock','offline']) {
  notice('a late manual denial cannot block a replacement after '+reason,async expect=>{
    const client=await save('a',s=>{s.pending=[edit('item')];});
    configureOwner();
    const entered=h.deferred(), reply=h.deferred();
    client.favorite=async()=>{entered.resolve();await reply.promise;};
    const request=AppService.flushPending();
    await Promise.race([entered.promise,request.then(()=>assert.fail('missing request'))]);
    if(reason==='revision') AppService.experience.update(s=>{s.pending=[{...edit('item'),revision:2,value:false}];});
    if(reason==='switch') h.activate('b');
    if(reason==='lock') AppLock.locked=true;
    if(reason==='offline') AppService.experience.update(s=>{s.offline=true;});
    reply.reject(denied());
    await assert.rejects(request,/permission_denied/);
    await PendingSync.jobs;
    const state=cold(client);
    assert.equal(state.pending[0].revision,reason==='revision'?2:1);
    assert.notEqual(state.syncBlocked,true);expect('');
  });
}
notice('a network failure remains retryable instead of becoming a permission failure',async expect=>{
  const client=await save('a',s=>{s.pending=[edit('item')];s.syncBlocked=true;});
  configureOwner();
  let sent=0;
  client.favorite=async()=>{sent++;throw new AppFailure('network_failed','network');};
  await AppService.flushPending();
  await PendingSync.run();await PendingSync.jobs;
  assert.equal(sent,2);assert.equal(cold(client).syncBlocked,false);
  assert.equal(cold(client).syncAttempts,1);expect(waiting);
});
notice('a failed pause write keeps the rejected intent and reports storage failure',async()=>{
  const client=await save('a',s=>{s.pending=[edit('item')];});
  configureOwner();
  const local=AppService.local, saveState=local.saveExperience;
  client.favorite=async()=>{local.saveExperience=()=>{throw Error('disk_full');};throw denied();};
  try {await assert.rejects(AppService.flushPending(),/disk_full/);}
  finally {local.saveExperience=saveState;}
  assert.equal(cold(client).pending.length,1);assert.notEqual(cold(client).syncBlocked,true);
});

// Hold the actual public version request. Check the HTTP boundary as well as the private journal.
const methods = () => h.requests.map(r => r.options.method);
const nextTurn = () => new Promise(resolve => setImmediate(resolve));
const probeReply = () => h.response({ Id: 'server', ProductName: 'Jellyfin Server', Version: '10.10.0' });
const position = () => ({ id: 'movie', revision: 1, ticks: 123, item: h.film('movie') });
function stage(s, field) {
  if (field === 'position') s.positions = [position()];
  else s.pending = [{ ...edit('movie'), field }];
}
function pauseProbe(client) {
  const gate = h.deferred();
  client.versionResolved = false;
  h.queue.push(gate.promise, h.response({}), h.response({}), h.response({}));
  return gate;
}
function onlyProbe() {
  assert.deepEqual(methods(), ['GET']);
  assert.equal(new URL(h.requests[0].url).pathname, '/jellyfin/System/Info/Public');
}
for (const field of ['played', 'favorite', 'position']) {
  for (const change of ['offline', 'locked', 'switch', 'newer']) {
    notice('manual ' + field + ' rechecks ' + change + ' after version discovery', async () => {
      const client = await save('a', s => stage(s, field));
      const gate = pauseProbe(client);
      const replay = AppService.flushPending();
      await nextTurn();
      onlyProbe();
      if (change === 'offline') AppService.experience.update(s => { s.offline = true; });
      if (change === 'locked') AppLock.locked = true;
      if (change === 'switch') h.activate('b');
      if (change === 'newer') AppService.experience.update(s => {
        const row = (field === 'position' ? s.positions : s.pending)[0];
        row.revision = 2;
        if (field === 'position') row.ticks = 987;
        else row.value = false;
      });
      gate.resolve(probeReply());
      await replay;
      onlyProbe();
      const state = cold(client);
      const list = field === 'position' ? state.positions : state.pending;
      assert.equal(list.length, 1);
      assert.equal(list[0].revision, change === 'newer' ? 2 : 1);
      assert.equal(state.syncBlocked, false);
      assert.equal(state.syncAttempts, 0);
      if (change === 'switch') assert.deepEqual(AppService.experience.snapshot().pending, []);
      if (change === 'offline') {
        AppService.experience.update(s => { s.offline = false; });
        await AppService.flushPending();
        assert.deepEqual(methods(), ['GET', 'POST']);
        assert.equal(cold(client).pending.length + cold(client).positions.length, 0);
      }
    });
  }
}
for (const field of ['played', 'favorite']) {
  for (const change of ['offline', 'locked', 'newer']) {
    notice('online ' + field + ' defers ' + change + ' without blocking future replay', async () => {
      const client = await save('a'), item = h.film('movie');
      const gate = pauseProbe(client);
      const work = AppService.edit(item, field === 'favorite', true);
      await nextTurn();
      onlyProbe();
      if (change === 'offline') AppService.experience.update(s => { s.offline = true; });
      if (change === 'locked') AppLock.locked = true;
      if (change === 'newer') await AppService.edit(item, field === 'favorite', false, true);
      gate.resolve(probeReply());
      assert.equal(await work, true);
      onlyProbe();
      const state = cold(client);
      assert.equal(state.pending.length, 1);
      assert.equal(state.pending[0].value, change !== 'newer');
      assert.equal(state.syncBlocked, false);
      assert.equal(state.syncAttempts, 0);
      assert.equal(state.syncNextAt, 0);
      AppLock.locked = false;
      if (change === 'offline') AppService.experience.update(s => { s.offline = false; });
      await AppService.flushPending();
      assert.deepEqual(methods(), ['GET', change === 'newer' ? 'DELETE' : 'POST']);
      assert.equal(cold(client).pending.length, 0);
    });
  }
}

for (const change of ['offline', 'stopped', 'removed', 'locked', 'rotated']) {
  notice('account validation cannot send credentials after ' + change + ' during negotiation', async () => {
    const client = await save('a', s => stage(s, 'favorite'));
    delete client.validateAccount;
    configureOwner();
    const gate = pauseProbe(client);
    h.queue[1] = h.response({ Id: 'a' });
    const worker = PendingSync.run();
    await nextTurn();
    onlyProbe();
    if (change === 'offline') AppService.experience.update(s => { s.offline = true; });
    if (change === 'stopped') PendingSync.stop();
    if (change === 'removed') await SessionStore.clear();
    if (change === 'locked') AppLock.locked = true;
    if (change === 'rotated') await SessionStore.save({ ...client.session, token: 'changed' });
    gate.resolve(probeReply());
    await worker;
    onlyProbe();
    assert.equal(cold(client).pending.length, 1);
    assert.equal(cold(client).syncAttempts ?? 0, 0);
    assert.notEqual(cold(client).syncBlocked, true);
  });
}
for (const field of ['played', 'favorite', 'position']) {
  for (const change of ['rotated', 'locked', 'replaced']) {
    notice('worker checks ' + field + ' at dispatch after ' + change, async () => {
      const client = await save('a', s => stage(s, field));
      configureOwner();
      const gate = pauseProbe(client);
      const worker = PendingSync.run();
      await nextTurn();
      onlyProbe();
      if (change === 'rotated') await SessionStore.save({ ...client.session, token: 'updated' });
      if (change === 'locked') AppLock.locked = true;
      if (change === 'replaced') AppService.experience.update(s => {
        if (field === 'position') s.positions[0].liveDownload = true;
        else s.pending[0].value = false;
      });
      gate.resolve(probeReply());
      await worker;
      onlyProbe();
      const row = cold(client);
      assert.equal(row.pending.length + row.positions.length, 1);
      assert.notEqual(row.syncBlocked, true);
    });
  }
}
for (const change of ['stopped', 'offline', 'locked', 'exhausted']) {
  notice('worker checks ' + change + ' again after reading saved credentials', async () => {
    const client = await save('a', s => stage(s, 'played'));
    configureOwner();
    const get = SessionStore.get, gate = h.deferred(), entered = h.deferred();
    let intercept = true;
    const activity = PendingSync.activityChanged;
    PendingSync.activityChanged = store => {
      if (!PendingSync.replaying(store)) return;
      SessionStore.get = async key => {
        const result = await get.call(SessionStore, key);
        if (intercept) { intercept = false; entered.resolve(); await gate.promise; }
        return result;
      };
    };
    delete client.validateAccount;
    h.queue.push(h.response({ Id: 'a' }), h.response({}));
    try {
      const run = PendingSync.run();
      await Promise.race([entered.promise, run.then(() => assert.fail('credential check not reached'))]);
      if (change === 'stopped') PendingSync.stop();
      if (change === 'offline') AppService.experience.update(s => { s.offline = true; });
      if (change === 'locked') AppLock.locked = true;
      if (change === 'exhausted') AppService.experience.update(s => { s.syncAttempts = 5; });
      gate.resolve(); await run;
      assert.deepEqual(methods(), []);
      assert.equal(cold(client).pending.length, 1);
      if (change === 'exhausted') assert.equal(cold(client).syncAttempts, 5);
    } finally {
      gate.resolve();
      SessionStore.get = get;
      PendingSync.activityChanged = activity;
    }
  });
}
notice('stopping a worker during preferences load prevents a fresh batch', async () => {
  const client = await save('a', s => stage(s, 'played'));
  configureOwner();
  const { NetworkPreferences } = h.load('service/NetworkPreferences.ets');
  const load = NetworkPreferences.load, gate = h.deferred();
  NetworkPreferences.load = () => gate.promise;
  try {
    h.queue.push(h.response({}));
    const worker = PendingSync.run();
    PendingSync.stop();
    gate.resolve();
    await worker;
    assert.deepEqual(methods(), []);
    assert.equal(cold(client).pending.length, 1);
  } finally { NetworkPreferences.load = load; }
});
for (const key of ['deviceId', 'token']) {
  notice('a stale active client cannot write with a replaced ' + key, async () => {
    const client = await save('a', s => stage(s, 'favorite'));
    await SessionStore.save({ ...client.session, [key]: 'different' });
    configureOwner();
    h.queue.push(h.response({}));
    await PendingSync.run();
    assert.deepEqual(methods(), []);
    assert.equal(cold(client).pending.length, 1);
    assert.notEqual(cold(client).syncBlocked, true);
  });
}
notice('a removed account does not prevent the next saved account from syncing', async () => {
  const old = await save('a', s => stage(s, 'favorite'));
  const other = await save('b', s => stage(s, 'played'));
  configureOwner();
  const get = SessionStore.get;
  const first = (await SessionStore.list()).find(row => row.userId === 'a');
  SessionStore.get = key => key === first.key ? Promise.reject(Error('account_not_found')) : get.call(SessionStore, key);
  try {
    h.queue.push(h.response({}));
    await PendingSync.run(); await PendingSync.jobs;
    assert.deepEqual(methods(), ['POST']);
    assert.equal(new URL(h.requests[0].url).searchParams.get('userId'), 'b');
    assert.equal(cold(old).pending.length, 1);
    assert.equal(cold(other).pending.length, 0);
    assert.equal(PendingSync.scheduleUnavailable, false);
  } finally { SessionStore.get = get; }
});
notice('a healthy worker validates once and sends played, favorite and position in order', async () => {
  const client = await save('a', s => {
    stage(s, 'played');
    s.pending.push({ ...edit('movie'), value: false, revision: 2 });
    s.positions = [position()];
  });
  delete client.validateAccount;
  configureOwner();
  h.queue.push(h.response({ Id: 'a' }), h.response({}), h.response({}), h.response({}));
  await PendingSync.run();
  assert.deepEqual(methods(), ['GET', 'POST', 'DELETE', 'POST']);
  assert.deepEqual(h.requests.map(r => new URL(r.url).pathname), [
    '/jellyfin/Users/Me', '/jellyfin/UserPlayedItems/movie', '/jellyfin/UserFavoriteItems/movie',
    '/jellyfin/Sessions/Playing/Stopped'
  ]);
  const state = cold(client);
  assert.equal(state.pending.length + state.positions.length, 0);
});

notice('an edit already confirmed under the account transfer lock is not reported queued', async () => {
  const client = await save('a'), store = AppService.experience;
  const gate = h.deferred();
  const first = AppService.local.transfer(async () => {
    await gate.promise;
    await PendingSync.flush(client, store, async () => true);
  });
  await nextTurn();
  h.queue.push(h.response({}));
  const result = AppService.edit(h.film('movie'), true, true);
  await nextTurn();
  assert.equal(cold(client).pending.length, 1);
  gate.resolve(); await first;
  assert.equal(await result, false);
  assert.deepEqual(methods(), ['POST']);
  assert.equal(cold(client).pending.length, 0);
});
notice('an address no longer saved for this account cannot receive a pending write', async () => {
  const client = await save('a', s => stage(s, 'favorite'));
  configureOwner();
  const gate = pauseProbe(client);
  const replay = PendingSync.run();
  await nextTurn();
  onlyProbe();
  client.session.server = 'https://retired.invalid';
  gate.resolve(probeReply());
  await replay;
  onlyProbe();
  assert.equal(cold(client).pending.length, 1);
  assert.notEqual(cold(client).syncBlocked, true);
});
notice('delayed validation never installs the worker guard on unrelated user requests', async () => {
  const client = await save('a', s => stage(s, 'played'));
  delete client.validateAccount;
  configureOwner();
  const gate = h.deferred();
  h.queue.push(gate.promise, h.response(h.film('other')));
  const work = PendingSync.run();
  await nextTurn();
  assert.deepEqual(methods(), ['GET']);
  PendingSync.stop();
  assert.equal((await client.detail('other')).Id, 'other');
  gate.resolve(h.response({ Id: 'a' }));
  await work;
  assert.deepEqual(methods(), ['GET', 'GET']);
  assert.equal(cold(client).pending.length, 1);
});
notice('replacing one item before dispatch still allows a different pending movie', async () => {
  const client = await save('a', s => { s.pending = [edit('movie'), edit('other')]; });
  const gate = pauseProbe(client);
  const work = AppService.flushPending();
  await nextTurn();
  onlyProbe();
  AppService.experience.update(s => { s.pending[0].value = false; s.pending[0].revision++; });
  gate.resolve(probeReply());
  await work;
  assert.deepEqual(methods(), ['GET', 'POST']);
  assert.equal(new URL(h.requests[1].url).pathname, '/jellyfin/UserFavoriteItems/other');
  assert.deepEqual(cold(client).pending.map(p => [p.id, p.value]), [['movie', false]]);
});

for (const reason of ['network', 'refusal']) {
  notice('downloaded stop protects its retry window from a waiting worker after ' + reason, async expect => {
    const client = await save('a', state => { state.pending = [edit('other')]; });
    const item = h.film('movie'), route = { offline: true, item, filePath: 'local.mp4', mediaSourceId: 'source' };
    AppService.downloads = [{ id: item.Id, item, path: route.filePath, mediaSourceId: 'source', state: 'complete' }];
    configureOwner();
    const local = AppService.local, transfer = local.transfer, clock = Date.now, calls = [];
    const entered = h.deferred(), release = h.deferred(), queued = h.deferred();
    const network = reason === 'network';
    client.validateAccount = async () => calls.push('validate');
    client.favorite = async id => calls.push('favorite ' + id);
    client.played = async (id, value) => calls.push('played ' + value);
    client.offlinePosition = async (id, ticks, admit) => {
      await admit(); calls.push('position ' + ticks);
      if (calls.length === 1) {
        entered.resolve(); await release.promise;
        throw network ? new AppFailure('network_failed', 'network') : denied();
      }
    };
    let now = 1000000;
    Date.now = () => now;
    try {
      const report = AppService.recordOfflineStop(item, 111000, 120000, route);
      assert.ok(report);
      await Promise.race([entered.promise, report.then(() => assert.fail('missing raw stop'))]);
      local.transfer = function(action) { queued.resolve(); return transfer.call(this, action); };
      const worker = PendingSync.run();
      await Promise.race([queued.promise, worker.then(() => assert.fail('worker skipped transfer lock'))]);
      local.transfer = transfer;
      release.resolve(); await report; await worker; await PendingSync.jobs;
      assert.deepEqual(calls, ['position 1110000000']);
      expect(network ? waiting : auth);
      assert.equal(cold(client).positions[0].ticks, 0);
      now += network ? 29999 : 86400000;
      await PendingSync.run();
      assert.deepEqual(calls, ['position 1110000000']);
      if (network) { ++now; await PendingSync.run(); } else { await AppService.flushPending(); }
      assert.deepEqual(calls, ['position 1110000000', ...(network ? ['validate'] : []),
        'played true', 'position 0', 'favorite other']);
      assert.equal(cold(client).positions.length + cold(client).pending.length, 0);
      expect('');
    } finally { Date.now = clock; local.transfer = transfer; release.resolve(); }
  });
}


// Android's worker handles connection errors per title. The retry budget belongs to the account.
for (const failed of [['last'], ['first'], ['first', 'last']]) {
  notice('background replay backs off once after partial success: ' + failed.join('+'), async expect => {
    const ids = ['first', 'middle', 'last'], calls = [], clock = Date.now;
    const client = await save('a', s => { s.pending = ids.map(edit); });
    configureOwner();
    let now = 1000000, down = true;
    Date.now = () => now;
    client.favorite = async id => {
      calls.push(id);
      if (down && failed.includes(id)) throw new AppFailure('network_failed', 'network');
    };
    try {
      await PendingSync.run();
      assert.deepEqual(calls, ids);
      const state = cold(client);
      assert.deepEqual(state.pending.map(e => e.id), failed);
      assert.equal(state.syncAttempts, 1); assert.equal(state.syncNextAt, 1030000); expect(waiting);
      now += 29999; await PendingSync.run(); assert.deepEqual(calls, ids);
      now++; await PendingSync.run(); assert.deepEqual(calls, [...ids, ...failed]);
      assert.equal(cold(client).syncAttempts, 2); assert.equal(cold(client).syncNextAt, now + 60000);
      down = false; now += 60000; await PendingSync.run();
      assert.deepEqual(calls, [...ids, ...failed, ...failed]);
      assert.deepEqual(cold(client).pending, []); assert.equal(cold(client).syncAttempts, 0); expect('');
    } finally { Date.now = clock; }
  });
}

for (const field of ['played', 'favorite', 'position']) {
  notice('failed ' + field + ' keeps the whole movie but permits another title', async expect => {
    const client = await save('a', s => {
      s.positions = [position()];
      s.pending = [{...edit('movie'), field: 'played'}, edit('movie'), edit('other')];
    });
    configureOwner();
    const calls = [], order = ['played', 'favorite', 'position'];
    let down = true;
    for (const name of order) client[name === 'position' ? 'offlinePosition' : name] = async id => {
      calls.push(id === 'movie' ? name : id);
      if (down && id === 'movie' && name === field) throw Error('network_failed');
    };
    await PendingSync.run();
    assert.deepEqual(calls, [...order.slice(0, order.indexOf(field) + 1), 'other']);
    const state = cold(client);
    assert.deepEqual(state.pending.map(e => e.field), ['played', 'favorite']);
    assert.equal(state.positions[0].ticks, 123); assert.equal(state.syncAttempts, 1); expect(waiting);
    down = false; calls.length = 0; await AppService.flushPending();
    assert.deepEqual(calls, order); expect('');
  });
}

for (const kind of ['permission', 'invalid', 'cache']) {
  notice('background decision after earlier successes and ' + kind + ' failure', async expect => {
    const client = await save('a', s => { s.pending = ['ok', 'broken', 'after'].map(edit); });
    const calls = [];
    configureOwner();
    const store = AppService.experience, acknowledge = store.acknowledgeReplay;
    const cache = kind === 'cache';
    client.favorite = async id => {
      calls.push(id);
      if (id === 'broken' && !cache) throw kind === 'permission' ? denied() : new AppFailure('http_failed', 'response', 'invalid', [], 400);
    };
    store.acknowledgeReplay = function(work) {
      if (cache && work.id === 'broken') throw new AppFailure('sync_cache_write_failed', 'storage');
      return acknowledge.call(this, work);
    };
    try { await PendingSync.run(); } finally { store.acknowledgeReplay = acknowledge; }
    assert.deepEqual(calls, ['ok', 'broken']);
    const state = cold(client);
    assert.deepEqual(state.pending.map(e => e.id), ['broken', 'after']);
    assert.equal(state.syncAttempts, 1); assert.equal(state.syncBlocked, !cache);
    expect(cache ? waiting : auth);
  });
}

for (const change of ['same', 'different', 'offline', 'lock', 'stop', 'credentials']) {
  notice('in-flight failure checks current item and worker after ' + change, async expect => {
    const client = await save('a', s => { s.pending = ['first', 'slow', 'last'].map(edit); });
    configureOwner();
    const calls = [], sent = h.deferred(), reply = h.deferred();
    client.favorite = async id => {
      calls.push(id);
      if (id === 'slow') { sent.resolve(); await reply.promise; throw Error('network_failed'); }
    };
    const work = PendingSync.run();
    await Promise.race([sent.promise, work.then(() => assert.fail('no request'))]);
    if (change === 'same') AppService.experience.update(s => { s.pending[0].revision++; s.pending[0].value = false; });
    if (change === 'different') AppService.experience.update(s => { s.pending.push(edit('new')); });
    if (change === 'offline') AppService.experience.update(s => { s.offline = true; });
    if (change === 'lock') AppLock.locked = true;
    if (change === 'stop') PendingSync.stop();
    if (change === 'credentials') await SessionStore.save({...client.session, token: 'rotated'});
    reply.resolve(); await work;
    const state = cold(client);
    const active = change === 'same' || change === 'different';
    assert.deepEqual(calls, active ? ['first', 'slow', 'last'] : ['first', 'slow']);
    assert.equal(state.syncAttempts ?? 0, change === 'different' ? 1 : 0);
    if (change === 'same') { assert.equal(state.pending[0].value, false); expect(''); }
    if (change === 'different') { assert.deepEqual(state.pending.map(e => e.id), ['slow', 'new']); expect(waiting); }
  });
}

for (const count of [2, 5]) notice('an unrelated edit preserves an elapsed retry budget at ' + count, async expect => {
  const client = await save('a', s => { s.pending = [edit('previous')]; s.syncAttempts = count; s.syncNextAt = 1; });
  configureOwner();
  const calls = [];
  client.favorite = async id => { calls.push(id); if (id === 'previous') throw Error('network_failed'); };
  await AppService.edit(h.film('other'), true, true, true);
  assert.equal(cold(client).syncAttempts, count);
  await PendingSync.run();
  assert.deepEqual(calls, count === 5 ? [] : ['previous', 'other']);
  assert.equal(cold(client).syncAttempts, count === 5 ? 5 : 3); expect(count === 5 ? exhausted : waiting);
});

notice('a later refusal takes priority over a temporary item failure', async expect => {
  const client = await save('a', s => { s.pending = ['slow', 'ok', 'denied', 'later'].map(edit); });
  configureOwner();
  const calls = [];
  client.favorite = async id => {
    calls.push(id);
    if (id === 'slow') throw Error('network_failed');
    if (id === 'denied') throw denied();
  };
  await PendingSync.run(); await PendingSync.run();
  assert.deepEqual(calls, ['slow', 'ok', 'denied']);
  const state = cold(client);
  assert.equal(state.syncAttempts, 1); assert.equal(state.syncBlocked, true);
  assert.deepEqual(state.pending.map(e => e.id), ['slow', 'denied', 'later']);
  expect(auth);
});

notice('a completed sibling cannot delay an already replaced retry', async expect => {
  const client = await save('a', s => { s.pending = ['old', 'other'].map(edit); });
  configureOwner();
  const calls = [], sent = h.deferred(), release = h.deferred();
  client.favorite = async id => {
    calls.push(id);
    if (id === 'old') throw Error('network_failed');
    sent.resolve(); await release.promise;
  };
  const worker = PendingSync.run();
  await Promise.race([sent.promise, worker.then(() => assert.fail('missing second item'))]);
  AppService.experience.update(s => { s.pending[0].revision++; s.pending[0].value = false; });
  release.resolve(); await worker;
  assert.deepEqual(calls, ['old', 'other']);
  const state = cold(client);
  assert.equal(state.pending.length, 1); assert.equal(state.pending[0].value, false);
  assert.equal(state.syncAttempts, 0); assert.equal(state.syncNextAt, 0); expect('');
});

notice('temporary failures in one account do not delay a second account', async expect => {
  const client = await save('a', s => { s.pending = ['first', 'second'].map(edit); });
  const other = await save('b', s => { s.pending = [edit('first')]; });
  AppService.useClient(client);
  configureOwner();
  const calls = [];
  JellyfinClient.prototype.validateAccount = async () => {};
  JellyfinClient.prototype.favorite = client.favorite = async function(id) {
    calls.push(this.session.userId + '/' + id);
    if (this.session.userId === 'a' && id === 'first') throw Error('network_failed');
  };
  await PendingSync.run(); await PendingSync.jobs;
  assert.deepEqual(calls.sort(), ['a/first', 'a/second', 'b/first']);
  assert.deepEqual(cold(client).pending.map(e => e.id), ['first']);
  assert.equal(cold(other).pending.length, 0); assert.equal(cold(other).syncAttempts, 0);
  expect(waiting);
});

test('a failed admission after a manual send stops the entire batch', async () => {
  const client = await save('a', s => { s.pending = ['first', 'second'].map(edit); });
  const calls = [];
  let cancelled = false;
  client.favorite = async id => { calls.push(id); cancelled = true; };
  await PendingSync.flush(client, AppService.experience, async () => {
    if (!cancelled) return true;
    cancelled = false;
    return false;
  });
  assert.deepEqual(calls, ['first']);
  assert.deepEqual(cold(client).pending.map(e => e.id), ['first', 'second']);
});


(async()=>{for(const [name,fn]of tests){h.reset();await fn();console.log('PASS '+name)}console.log(`${tests.length} sync policy tests passed. OS scheduling and HTTP remain explicit fixtures.`)})().catch(e=>{console.error(e);process.exitCode=1});
