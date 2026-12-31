const f=require('./resource-timeout-fixture.cjs').make('quick-connect'),{assert,h,A}=f,{QuickConnectLogin}=h.load('service/QuickConnectLogin.ets');
const tests=[],test=(name,action)=>tests.push({name,action}),state={Code:'ABC123',Secret:'fixture-secret',Authenticated:false};
function setup(now){f.phaseFor(url=>url.pathname.endsWith('/AuthenticateWithQuickConnect')?'quick-auth':url.pathname.endsWith('/Connect')?'quick-state':'request');const old=Date.now;Date.now=()=>now.value;f.provider(url=>{if(url.pathname.endsWith('/System/Info/Public'))return f.response({Id:'server',ProductName:'Jellyfin Server',Version:'10.10.0'});if(url.pathname.endsWith('/Enabled'))return f.response(true);if(url.pathname.endsWith('/Initiate'))return f.response(state);if(url.pathname.endsWith('/Connect'))return f.response(state);throw Error('unexpected QuickConnect route');});return ()=>{Date.now=old;};}
for(const at of [299999,300000,300001])test('quick connect expiry '+at,async check=>{
 const now={value:100000},restore=setup(now);try{const q=new QuickConnectLogin(),code=await q.begin('https://example.invalid/jellyfin');now.value+=at;const result=await f.observed(q.poll());check(()=>{assert.equal(code,'ABC123');assert.equal(result.error?.message,at>=300000?'quick_connect_expired':undefined);assert.equal(f.requests().length,at>=300000?3:4);assert.equal(A.client,undefined);assert.equal(h.assets.size,0);});}finally{restore();}
});
for(const at of [4999,5000,5001])test('quick connect cadence '+at,async check=>{
 const now={value:100000},restore=setup(now);try{const q=new QuickConnectLogin();await q.begin('https://example.invalid/jellyfin');await q.poll();now.value+=at;await q.poll();check(()=>assert.equal(f.requests().filter(r=>r.url.pathname.endsWith('/Connect')).length,at<5000?1:2));}finally{restore();}
});
test('quick connect in-flight polling and cancellation',async check=>{
 const now={value:100000},restore=setup(now);try{const q=new QuickConnectLogin();await q.begin('https://example.invalid/jellyfin');const gate=h.deferred();f.provider(()=>gate.promise);const first=f.observed(q.poll());await f.settle();now.value+=5001;const second=f.observed(q.poll());await f.settle();const before=f.requests().length;q.cancel();gate.resolve(f.response(state));const result=await first,other=await second;check(()=>{assert.ifError(other.error);assert.equal(other.value,undefined);assert.equal(before,4);assert.equal(f.requests().length,4);assert.equal(result.error?.message,'quick_connect_cancelled');assert.equal(h.assets.size,0);});}finally{restore();}
});
test('quick connect epoch zero sentinel stays compatible',async check=>{
 const now={value:0},restore=setup(now);try{const q=new QuickConnectLogin();await q.begin('https://example.invalid/jellyfin');await q.poll();now.value=1;await q.poll();check(()=>assert.equal(f.requests().filter(r=>r.url.pathname.endsWith('/Connect')).length,2));}finally{restore();}
});
test('quick connect authenticated result stays ephemeral',async check=>{
 const now={value:100000},restore=setup(now);try{const q=new QuickConnectLogin();await q.begin('https://example.invalid/jellyfin');f.provider(url=>url.pathname.endsWith('/Connect')?f.response({...state,Authenticated:true}):f.response({User:{Id:'user',Name:'User'},AccessToken:'fixture-token',ServerId:'server'}));const result=await q.poll(),again=await f.observed(q.poll());check(()=>{assert.equal(result.session.userId,'user');assert.equal(q.secret,'');assert.equal(q.code,'');assert.equal(A.client,undefined);assert.equal(h.assets.size,0);assert.equal(again.error.message,'quick_connect_cancelled');assert.deepEqual(JSON.parse(f.requests().at(-1).options.extraData),{Secret:'fixture-secret'});});}finally{restore();}
});
test('quick connect actual page scheduling and expiry display',async(check,time)=>{
 const now={value:100000},restore=setup(now);try{const {Accounts}=h.load('pages/Accounts.ets'),p=new Accounts();p.visible=true;p.locked=false;p.server='https://example.invalid/jellyfin';await p.startQuick();const scheduled=time.scheduled.at(-1).ms;now.value+=300000;await p.checkQuick();check(()=>{assert.equal(scheduled,5000);assert.equal(p.quickCode,'');assert.equal(p.message,'quick_connect_expired:');assert.equal(time.pending.size,0);assert.equal(p.busy,false);assert.equal(f.requests().length,3);});}finally{restore();}
});
for(const [status,message,retains]of [[403,'quick_connect_expired:',false],[503,'http_failed:503',true]])test('quick connect actual page poll error '+status,async(check,time)=>{
 const now={value:100000},restore=setup(now);try{const {Accounts}=h.load('pages/Accounts.ets'),p=new Accounts();p.visible=true;p.locked=false;p.server='https://example.invalid/jellyfin';await p.startQuick();f.provider(()=>f.response({},status));await p.checkQuick();const code=p.quickCode,scheduled=time.scheduled.at(-1).ms,count=time.pending.size;p.cancelQuick();check(()=>{assert.equal(p.message,message);assert.equal(code,retains?'ABC123':'');assert.equal(count,retains?1:0);if(retains)assert.equal(scheduled,5000);assert.equal(p.busy,false);});}finally{restore();}
});
const host = 'https://example.invalid/jellyfin';
const approved = () => f.response({ ...state, Authenticated: true });
const authenticated = () => f.response({ User: { Id: 'user', Name: 'User' }, AccessToken: 'fixture-token', ServerId: 'server' });
const exchanges = () => f.requests().filter(r => r.url.pathname.endsWith('/AuthenticateWithQuickConnect')).length;
function pairingTest(name, action) {
  test(name, async (check, time) => {
    const now = { value: 100000 }, restore = setup(now);
    const { Accounts } = h.load('pages/Accounts.ets');
    const p = new Accounts();
    const advance = async ms => { now.value += ms; time.tick(ms); await f.settle(); };
    try {
      Object.assign(p, { visible: true, locked: false, server: host, adding: true, quickEntry: true });
      await p.startQuick();
      await action({ check, time, now, p, advance });
    } finally { restore(); }
  });
}
for (const status of [408, 503]) {
  pairingTest('no automatic authentication replay after ' + status, async ({ check, p, time, advance }) => {
    f.provider(url => url.pathname.endsWith('/Connect') ? approved() : f.response({}, status));
    await p.checkQuick();
    const result = [p.quickCode, p.quick.secret, p.message, p.busy, time.pending.size];
    await advance(5000);
    await p.checkQuick();
    check(() => {
      assert.deepEqual(result, ['', '', 'http_failed:' + status, false, 0]);
      assert.equal(exchanges(), 1);
      assert.equal(f.requests().length, 5);
      assert.equal(h.assets.size, 0);
      assert.equal(A.client, undefined);
    });
  });
}
pairingTest('failed exchange allows a fresh pairing without a stale retry', async ({ check, p, advance }) => {
  f.provider(url => url.pathname.endsWith('/Connect') ? approved() : f.response({}, 503));
  await p.checkQuick();
  f.catalogProvider(url => url.pathname.endsWith('/Enabled') ? f.response(true) :
    f.response({ ...state, Code: 'DEF456', Secret: 'new-fixture' }));
  await p.startQuick();
  const fresh = [p.quickCode, p.message, p.busy];
  p.onPageHide();
  await advance(5000);
  check(() => {
    assert.deepEqual(fresh, ['DEF456', '', false]);
    assert.equal(exchanges(), 1);
    assert.equal(f.requests().length, 8);
    assert.equal(p.quick.secret, '');
  });
});
pairingTest('early manual check preserves scheduled retry after transient read failure', async ({ check, p, advance }) => {
  let reads = 0;
  f.provider(() => ++reads === 1 ? f.response({}, 503) : f.response(state));
  await p.checkQuick();
  await advance(4999);
  await p.checkQuick();
  const before = [reads, p.message, p.quickCode];
  await advance(1);
  check(() => {
    assert.deepEqual(before, [1, 'http_failed:503', 'ABC123']);
    assert.equal(reads, 2);
    assert.equal(p.message, '');
    assert.equal(p.quickCode, 'ABC123');
    assert.equal(exchanges(), 0);
  });
});
pairingTest('the last automatic check stops at five minutes even after a slow read', async ({ check, p, time, now, advance }) => {
  now.value += 298000;
  await p.checkQuick();
  await advance(1999);
  const code = p.quickCode;
  await advance(1);
  check(() => {
    assert.equal(code, 'ABC123');
    assert.equal(p.quickCode, '');
    assert.equal(p.message, 'quick_connect_expired:');
    assert.equal(f.requests().length, 4);
    assert.equal(time.pending.size, 0);
  });
});
for (const phase of ['read', 'exchange']) {
  pairingTest('expiry during ' + phase + ' releases the form before the old response', async ({ check, p, now, advance }) => {
    now.value += 299000;
    const gate = h.deferred();
    f.provider(url => phase === 'exchange' && url.pathname.endsWith('/Connect') ? approved() : gate.promise);
    const pending = p.checkQuick();
    await f.settle();
    await advance(1000);
    const atDeadline = [p.busy, p.quickCode, p.message, p.quick.secret];
    f.catalogProvider(url => url.pathname.endsWith('/Enabled') ? f.response(true) :
      f.response({ ...state, Code: 'NEXT12', Secret: 'next-fixture' }));
    await p.startQuick();
    gate.resolve(phase === 'read' ? approved() : authenticated());
    await pending;
    check(() => {
      assert.deepEqual(atDeadline, [false, '', 'quick_connect_expired:', '']);
      assert.equal(p.quickCode, 'NEXT12');
      assert.equal(p.message, '');
      assert.equal(p.quick.secret, 'next-fixture');
      assert.equal(exchanges(), phase === 'exchange' ? 1 : 0);
      assert.equal(h.assets.size, 0);
      assert.equal(A.client, undefined);
    });
  });
}
test('controller rejects authentication completing exactly at expiry', async check => {
  const now = { value: 100000 }, restore = setup(now);
  try {
    const q = new QuickConnectLogin();
    await q.begin(host);
    const gate = h.deferred();
    f.provider(url => url.pathname.endsWith('/Connect') ? approved() : gate.promise);
    const pending = f.observed(q.poll());
    await f.settle();
    now.value += 300000;
    gate.resolve(authenticated());
    const result = await pending;
    check(() => {
      assert.equal(exchanges(), 1);
      assert.equal(result.error?.message, 'quick_connect_expired');
      assert.equal(result.value, undefined);
      assert.equal(q.secret, '');
    });
  } finally { restore(); }
});

if(require.main===module)f.run(tests).catch(error=>{console.error(error);process.exitCode=1;});module.exports=tests;
