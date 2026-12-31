// Real SDK Collection build/watch code; an explicit viewport checks card creation.
// Pagination, authorization and lifecycle services remain covered by their own suites.
const assert = require('node:assert/strict');
const fs = require('node:fs'), path = require('node:path'), vm = require('node:vm');
const root = path.resolve(__dirname, '..'), loader = require('./deveco-runtime.cjs').etsLoader;
const ts = require(path.join(loader, 'node_modules/typescript'));
const ui = require(path.join(loader, 'lib/process_ui_syntax'));
const main = require(path.join(loader, 'main')), utils = require(path.join(loader, 'lib/utils'));
const validation = require(path.join(loader, 'lib/validate_ui_syntax')), pre = require(path.join(loader, 'lib/pre_define'));
const options = { ...JSON.parse(fs.readFileSync(path.join(loader, 'tsconfig.json'))).compilerOptions,
  target: ts.ScriptTarget.ES2020, module: ts.ModuleKind.CommonJS };
const file = path.join(root, 'entry/src/main/ets/pages/Collection.ets');
const source = ts.createSourceFile(file, fs.readFileSync(file, 'utf8'), ts.ScriptTarget.Latest, true, ts.ScriptKind.ETS, options);
const page = source.statements.find(n => ts.isStructDeclaration(n) && n.name.text === 'Collection');
const names = new Set(['items', 'loaded', 'busy', 'authorizationFailed', 'readReport', 'message', 'memberSources', 'categories', 'scroller',
  'collectionItemsChanged', 'memberSource', 'label', 'open', 'rememberMember', 'memberScrollStart', 'readVisit', 'build', 'canRecover', 'owner', 'visible', 'alive', 'revision']);
const resources = {
  string: Object.fromEntries(JSON.parse(fs.readFileSync(path.join(root, 'entry/src/main/resources/base/element/string.json'))).string.map((value, index) => [value.name, index + 1])),
  media: Object.fromEntries(fs.readdirSync(path.join(root, 'entry/src/main/resources/base/media')).filter(name => name.endsWith('.svg')).map((name, index) => [name.slice(0, -4), index + 10000]))
};
function compile(eager = false) {
  let members = page.members.filter(n => names.has(n.name?.getText(source))).map(n => n.getText(source)).join('\n');
  if (eager) {
    const before = members;
    members = members.replace('LazyForEach(this.memberSource(type),', 'ForEach(this.items.filter((item: MediaItem) => item.Type === type),');
    assert.notEqual(members, before, 'negative control must replace the actual lazy member consumer');
  }
  const text = [
    'interface MediaItem { Id: string; Name: string; Type: string; UserData?: Object }',
    '@Component', 'struct CollectionGridProbe {',
    '@State palette: UiPalette = new UiPalette(); @State locked: boolean = false; @State amoled: boolean = false;',
    '@State viewportWidth: number = 360; @State viewportHeight: number = 800; @State fontScale: number = 1;',
    "@State item: MediaItem = { Id: 'box', Name: 'Collection', Type: 'BoxSet' };",
    // Isolate the actual grid builder. Full page authorization/load behavior uses
    // other-parity, browse-error-details and detail-authorization-recovery, plus the original native page.
    'private load(): void {}', '@Builder private readFailurePanel() {}', members, '}'
  ].join('\n');
  const input = ts.createSourceFile(path.join(root, 'CollectionGridProbe.ets'), text, ts.ScriptTarget.Latest, true, ts.ScriptKind.ETS, options);
  assert.equal(input.parseDiagnostics.length, 0);
  process.env.compiler = pre.BUILD_ON;
  main.projectConfig.projectPath = root; main.projectConfig.compileMode = 'jsbundle';
  for (const type of ['string', 'media']) main.resources.app[type] = resources[type];
  main.partialUpdateConfig.partialUpdateMode = true; utils.storedFileInfo.setCurrentArkTsFile();
  validation.resetValidateUiSyntax(); ui.resetLog();
  for (const name of ['MediaCard', 'BrandHeading', 'BrandHeader', 'BrandState', 'PinGate', 'MainNavigation']) validation.componentCollection.customComponents.add(name);
  const collect = n => {
    if (ts.isMethodDeclaration(n) || ts.isFunctionDeclaration(n)) validation.methodDecoratorCollect(n);
    ts.forEachChild(n, collect);
  };
  collect(input);
  const probe = input.statements.find(ts.isStructDeclaration);
  validation.classMethodCollection.set(input.fileName, new Map([['CollectionGridProbe',
    new Set(probe.members.filter(ts.isMethodDeclaration).map(n => n.name.getText(input)))]]));
  const transformed = ts.transform(input, [ui.processUISyntax(null, true)], options);
  assert.deepEqual(ui.transformLog.errors.filter(e => e.type === 'ERROR'), []);
  const printed = ts.createPrinter().printFile(transformed.transformed[0]); transformed.dispose();
  return ts.transpileModule(printed, { compilerOptions: options }).outputText;
}
const current = compile(), control = compile(true), dataModule = { exports: {} };
vm.runInNewContext(ts.transpileModule(fs.readFileSync(path.join(root,
  'entry/src/main/ets/components/MediaGridDataSource.ts'), 'utf8'), { compilerOptions: options }).outputText, dataModule);
function fixture(code = current, window = { first: 0, count: 12 }, initial = []) {
  let active, scope;
  const cards = new Map(), headings = new Map(), states = new Map(), created = [], lazy = new Map(), routes = [], spans = new Map();
  const component = new Proxy({}, { get: () => () => {} });
  const gridArguments = []; const gridComponent = { onScrollIndex(fn) { this.index = fn; }, onScrollStart(fn) { this.start = fn; }, create(scroller) { gridArguments.push(scroller); }, pop() {}, columnsTemplate() {}, columnsGap() {}, rowsGap() {}, width() {}, layoutWeight() {} };
  class View {
    constructor() { this.next = 1; this.callbacks = new Map(); this.dirty = new Set(); this.watches = new Map();
      this.lists = new Map(); this.rowChildren = new Map(); this.branches = new Map(); }
    finalizeConstruction() {}
    declareWatch(name, callback) { this.watches.set(name, callback); }
    observeComponentCreation2(fn) {
      const id = this.next++; this.callbacks.set(id, { fn, scope }); this.observe(id, true);
    }
    observe(id, initialRender) {
      const entry = this.callbacks.get(id); if (!entry?.fn) return;
      const previous = active, previousScope = scope; active = { owner: this, id }; scope = entry.scope;
      try { entry.fn(id, initialRender); } finally { active = previous; scope = previousScope; }
    }
    release(ids) {
      for (const id of ids) {
        const rows = this.rowChildren.get(id); if (rows) for (const children of rows.values()) this.release(children);
        this.rowChildren.delete(id); this.lists.delete(id); this.callbacks.get(id)?.cleanup?.();
        this.callbacks.delete(id); this.dirty.delete(id); cards.delete(id); headings.delete(id); states.delete(id); spans.delete(id); this.branches.delete(id);
      }
    }
    forEachUpdateFunction(id, items, generate, key) {
      const keys = items.map(key); assert.equal(new Set(keys).size, keys.length);
      const before = this.rowChildren.get(id) ?? new Map(), after = new Map();
      for (const [old, ids] of before) if (!keys.includes(old)) this.release(ids);
      items.forEach((item, index) => {
        const identity = keys[index];
        if (before.has(identity)) { after.set(identity, before.get(identity)); return; }
        const start = this.next, previousScope = scope; scope = identity;
        try { generate(item, index); } finally { scope = previousScope; }
        after.set(identity, Array.from({ length: this.next - start }, (_, n) => start + n));
      });
      this.lists.set(id, keys); this.rowChildren.set(id, after);
    }
    ifElseBranchUpdateFunction(branch, build) {
      const id = active.id, old = this.branches.get(id);
      if (old?.branch === branch) return;
      if (old) this.release(old.ids);
      const start = this.next; build();
      this.branches.set(id, { branch, ids: Array.from({ length: this.next - start }, (_, n) => start + n) });
    }
    updateDirtyElements() {
      let rounds = 0;
      while (this.dirty.size) {
        assert.ok(++rounds < 100, 'observer updates must settle');
        const ids = [...this.dirty]; this.dirty.clear(); ids.forEach(id => this.observe(id, false));
      }
    }
    updateStateVarsOfChildByElmtId(id, params) {
      for (const map of [cards, headings, states]) if (map.has(id)) Object.assign(map.get(id), params);
    }
    static create(child) {
      const value = { scope, ...child.params };
      if (value.label && typeof value.label === 'object') {
        for (const [type, entries] of Object.entries(resources)) {
          const name = Object.keys(entries).find(name => entries[name] === value.label.id);
          if (name) { value.label = 'app.' + type + '.' + name; break; }
        }
      }
      if (child.kind === 'MediaCard') { cards.set(active.id, value); created.push(value.item.Id); }
      if (child.kind === 'BrandHeading') headings.set(active.id, value);
      if (child.kind === 'BrandState') states.set(active.id, value);
    }
  }
  class Observed {
    constructor(value, owner, name) { this.value = value; this.owner = owner; this.name = name; this.dependencies = new Set(); }
    get() { if (active?.owner === this.owner) this.dependencies.add(active.id); return this.value; }
    set(value) { this.value = value; this.dependencies.forEach(id => this.owner.dirty.add(id)); this.owner.watches.get(this.name)?.call(this.owner); }
    purgeDependencyOnElmtId(id) { this.dependencies.delete(id); }
    aboutToBeDeleted() {}
  }
  const lazyComponent = { create(declaration, owner, source, generate, key) {
    const identity = declaration + '|' + scope;
    if (lazy.has(identity)) { const old = lazy.get(identity); old.source.unregisterDataChangeListener(old.listener); }
    const id = owner.next++;
    const render = () => {
      const values = [], end = Math.min(source.totalCount(), window.first + window.count);
      for (let i = window.first; i < end; ++i) values.push(source.getData(i));
      owner.forEachUpdateFunction(id, values, generate, key);
    };
    const listener = { onDataReloaded: render };
    const entry = { source, listener, render }; lazy.set(identity, entry);
    owner.callbacks.set(id, { cleanup() { source.unregisterDataChangeListener(listener); if (lazy.get(identity) === entry) lazy.delete(identity); } });
    source.registerDataChangeListener(listener); render();
  }, pop() {} };
  const gridItem = new Proxy({}, { get: (_, method) => (...args) => {
    if (!active || !['create', 'columnStart', 'columnEnd'].includes(method)) return;
    const value = spans.get(active.id) ?? {};
    if (method !== 'create') value[method] = args[0]; spans.set(active.id, value);
  } });
  const context = { ViewPU: View, ObservedPropertyObjectPU: Observed, ObservedPropertySimplePU: Observed,
    ObservedObject: { GetRawObject: v => v }, ViewStackProcessor: component,
    Column: component, Grid: gridComponent, GridItem: gridItem, ForEach: component, If: component,
    Scroller: class { scrollTo() {} }, AppService: { client: {} }, AppLock: { permit: () => true },
    Text: component, FontWeight: { Medium: 500 }, LazyForEach: lazyComponent,
    UiPalette: class { constructor() { this.danger = '#ff0000'; } },
    UiLayout: require('./ui-layout-fixture.cjs').UiLayout, AppRoutes: { detail: 'pages/Detail' },
    router: { pushUrl: async value => { routes.push(value); }, back() {} }, $r: id => id,
    MediaGridDataSource: dataModule.exports.MediaGridDataSource
  };
  for (const kind of ['MediaCard', 'BrandHeading', 'BrandHeader', 'BrandState', 'PinGate', 'MainNavigation']) context[kind] = class {
    constructor(_owner, params) { this.kind = kind; this.params = params; }
  };
  vm.createContext(context); vm.runInContext(code + '\nthis.Probe = CollectionGridProbe;', context);
  const view = new context.Probe(undefined, {});
  view.owner = context.AppService.client; view.alive = true;
  view.items = initial; view.initialRender();
  const orderedCards = () => [...view.lists.values()].flat().flatMap(identity => [...cards.values()].filter(v => v.scope === identity));
  return { view, created, routes, spans, gridArguments, cards: orderedCards, headings: () => [...headings.values()], states: () => [...states.values()],
    update(items) { view.items = items; view.rerender(); }, flush() { view.rerender(); },
    scrollTo(first) { window.first = first; [...lazy.values()].forEach(entry => entry.render()); }
  };
}
const movies = (count, Type = 'Movie') => Array.from({ length: count }, (_, n) => ({
  Id: Type + '-' + n, Name: Type + ' ' + String(n).padStart(6, '0'), Type
}));
const tests = [], test = (name, run) => tests.push([name, run]);
test('40000 complete members expose first and last windows while creating only12 cards at a time', () => {
  const f = fixture(), data = movies(40000); f.update(data);
  assert.equal(f.view.memberSource('Movie').totalCount(), 40000); assert.equal(f.created.length, 12);
  assert.ok(f.gridArguments.some(scroller => scroller === f.view.scroller), 'actual SDK Grid must bind the page reset scroller');
  assert.deepEqual(f.cards().map(c => c.item.Id), data.slice(0, 12).map(i => i.Id));
  f.scrollTo(39988); assert.equal(f.created.length, 24);
  assert.deepEqual(f.cards().map(c => c.item.Id), data.slice(-12).map(i => i.Id));
});
test('mixed categories keep Movie/Series/Episode order and the full server order within each type', () => {
  const f = fixture(current, { first: 0, count: 3 });
  const data = ['Episode', 'Movie', 'Series'].flatMap(type => movies(80, type).reverse()); f.update(data);
  assert.equal(f.created.length, 9);
  assert.deepEqual(f.headings().map(h => h.label), ['app.string.media_movie', 'app.string.media_series', 'app.string.media_episode']);
  assert.deepEqual(f.cards().map(c => c.item.Id), ['Movie', 'Series', 'Episode'].flatMap(type => movies(80, type).reverse().slice(0, 3).map(i => i.Id)));
  f.scrollTo(77);
  assert.deepEqual(f.cards().map(c => c.item.Id), ['Movie', 'Series', 'Episode'].flatMap(type => movies(80, type).reverse().slice(-3).map(i => i.Id)));
  assert.deepEqual(['Movie', 'Series', 'Episode'].map(type => f.view.memberSource(type).totalCount()), [80, 80, 80]);
});
test('same identity reloads changed metadata and pending state into actual generated cards', () => {
  const f = fixture(); const data = movies(2); f.update(data);
  f.update([{ ...data[0], Name: 'Changed', UserData: { Played: true, IsFavorite: true } }]);
  assert.equal(f.cards().length, 1); assert.equal(f.cards()[0].item.Name, 'Changed');
  assert.equal(f.cards()[0].item.UserData.Played, true); assert.equal(f.cards()[0].item.UserData.IsFavorite, true);
});
test('refresh empties all prior type sources and shows empty success only after loaded', () => {
  const f = fixture(); f.update(['Movie', 'Series', 'Episode'].flatMap(type => movies(2, type)));
  f.view.loaded = false; f.view.busy = true; f.update([]);
  assert.equal(f.cards().length, 0); assert.equal(f.headings().length, 0);
  assert.deepEqual(['Movie', 'Series', 'Episode'].map(type => f.view.memberSource(type).totalCount()), [0, 0, 0]);
  assert.ok(!f.states().some(s => s.label === 'app.string.collection_empty'));
  f.view.busy = false; f.view.loaded = true; f.flush();
  assert.equal(f.states().filter(s => s.label === 'app.string.collection_empty').length, 1);
});
test('replacement with another account and category removes old records and headings', () => {
  const f = fixture(); f.update(movies(30)); f.update([]);
  f.update([{ Id: 'other-account', Name: 'Other account', Type: 'Series' }]);
  assert.deepEqual(f.cards().map(c => c.item.Id), ['other-account']);
  assert.deepEqual(f.headings().map(h => h.label), ['app.string.media_series']);
  assert.equal(f.view.memberSource('Movie').totalCount(), 0);
});
test('actual card callback keeps full item route and captured action respects authorization failure', () => {
  const f = fixture(); f.update(movies(1)); const card = f.cards()[0]; card.onSelect(card.item);
  assert.equal(f.routes.length, 1); assert.equal(f.routes[0].url, 'pages/Detail'); assert.equal(f.routes[0].params.item, card.item);
  f.update([]); // load clears the previous members before the response arrives.
  f.view.readReport = { content: 'error' }; f.flush(); card.onSelect(card.item);
  assert.equal(f.routes.length, 1); assert.equal(f.cards().length, 0);
  f.view.readReport = undefined; f.update(movies(1)); assert.equal(f.cards().length, 1);
  card.onSelect(card.item); assert.equal(f.routes.length, 1, 'replaced card is not the current row');
  const current = f.cards()[0]; current.onSelect(current.item); assert.equal(f.routes.length, 2);
  f.view.authorizationFailed = true; f.update([]); current.onSelect(current.item); assert.equal(f.routes.length, 2);
  assert.equal(f.cards().length, 0);
});
for (const [width, scale, end] of [[320, 1, 1], [320, 2, 0], [760, 2, 2]]) test('category heading full span at ' + width + 'vp/' + scale + 'x', () => {
  const f = fixture(); f.view.viewportWidth = width; f.view.fontScale = scale; f.update(movies(1));
  assert.ok([...f.spans.values()].some(span => span.columnStart === 0 && span.columnEnd === end));
});
test('eager100-member negative control creates all cards despite the explicit12-card viewport', () => {
  const f = fixture(control, { first: 0, count: 12 }, movies(100));
  assert.equal(f.created.length, 100); assert.equal(f.cards().length, 100);
});
if (require.main === module) {
  for (const [name, run] of tests) { run(); console.log('PASS ' + name); }
  console.log(tests.length + ' collection grid regressions passed. Real SDK transform; viewport/observer fixtures do not prove native layout, memory, OS lifecycle or real Jellyfin.');
}
module.exports = { tests };
