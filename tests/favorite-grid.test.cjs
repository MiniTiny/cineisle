// Actual SDK grid/watch/selection code with an explicit viewport consumer.
// This fixture proves bounded card creation and observer updates, not native layout or memory.
const assert = require('node:assert/strict');
const fs = require('node:fs'), path = require('node:path'), vm = require('node:vm');
const root = path.resolve(__dirname, '..'), loader = require('./deveco-runtime.cjs').etsLoader;
const ts = require(path.join(loader, 'node_modules/typescript'));
const ui = require(path.join(loader, 'lib/process_ui_syntax'));
const main = require(path.join(loader, 'main')), utils = require(path.join(loader, 'lib/utils'));
const validation = require(path.join(loader, 'lib/validate_ui_syntax')), pre = require(path.join(loader, 'lib/pre_define'));
const options = { ...JSON.parse(fs.readFileSync(path.join(loader, 'tsconfig.json'))).compilerOptions,
  target: ts.ScriptTarget.ES2020, module: ts.ModuleKind.CommonJS };
const file = path.join(root, 'entry/src/main/ets/pages/Favorites.ets');
const source = ts.createSourceFile(file, fs.readFileSync(file, 'utf8'), ts.ScriptTarget.Latest, true, ts.ScriptKind.ETS, options);
const page = source.statements.find(n => ts.isStructDeclaration(n) && n.name.text === 'Favorites');
const names = new Set(['visibleItems', 'selection', 'selected', 'editing', 'busy', 'authorizationFailed', 'mediaSource',
  'query', 'appliedQuery', 'pendingQuery', 'invalidateSelection',
  'gridDataChanged', 'selectionRevision', 'readVisit', 'setSelection', 'checkboxAction', 'removalDialog', 'scroller', 'visible', 'revision', 'client', 'current', 'canAct', 'choose', 'hold', 'selectVisible', 'select', 'grid']);
function compile(control = false) {
  let members = page.members.filter(n => names.has(n.name?.getText(source))).map(n => n.getText(source)).join('\n');
  if (control) {
    const before = members; members = members.replace('LazyForEach(this.mediaSource,', 'ForEach(this.visibleItems,');
    assert.notEqual(members, before, 'negative control must replace the actual lazy consumer');
  }
  const text = [
    'interface MediaItem { Id: string; Name: string; Type: string; UserData?: Object }',
    '@Component', 'struct FavoriteGridProbe {',
    '@State palette: UiPalette = new UiPalette(); @State locked: boolean = false;',
    '@State viewportWidth: number = 360; @State viewportHeight: number = 800;',
    '@State landscape: boolean = false; @State fontScale: number = 1;',
    members,
    // Only the lazy card consumer is isolated here; filters, empty states and navigation are tested
    // by favorite-selection/brand-forms and the unchanged native product page.
    '@Builder private filtersPanel() {}', '@Builder private emptyResults() {}', 'private open(item: MediaItem): void {}',
    'build() { this.grid() }', '}'
  ].join('\n');
  const input = ts.createSourceFile(path.join(root, 'FavoriteGridProbe.ets'), text, ts.ScriptTarget.Latest, true, ts.ScriptKind.ETS, options);
  assert.equal(input.parseDiagnostics.length, 0);
  process.env.compiler = pre.BUILD_ON;
  main.projectConfig.projectPath = root; main.projectConfig.compileMode = 'jsbundle';
  main.partialUpdateConfig.partialUpdateMode = true; utils.storedFileInfo.setCurrentArkTsFile();
  validation.resetValidateUiSyntax(); ui.resetLog(); validation.componentCollection.customComponents.add('MediaCard');
  // This isolated page compilation has no import pass. Register the actual child props
  // so the SDK emits partial updates as well as the initial MediaCard constructor.
  const cardPath = path.join(root, 'entry/src/main/ets/components/MediaCard.ets');
  const cardSource = ts.createSourceFile(cardPath, fs.readFileSync(cardPath, 'utf8'), ts.ScriptTarget.Latest, true, ts.ScriptKind.ETS, options);
  assert.deepEqual(cardSource.parseDiagnostics, []);
  const card = cardSource.statements.find(n => ts.isStructDeclaration(n) && n.name.text === 'MediaCard');
  const props = card.members.filter(n => ts.isPropertyDeclaration(n) &&
    ts.getDecorators(n)?.some(d => d.expression.getText(cardSource) === 'Prop'));
  validation.propCollection.set(card.name.text, new Set(props.map(n => n.name.text)));
  const collect = node => {
    if (ts.isMethodDeclaration(node) || ts.isFunctionDeclaration(node)) validation.methodDecoratorCollect(node);
    ts.forEachChild(node, collect);
  };
  collect(input);
  const probe = input.statements.find(ts.isStructDeclaration);
  validation.classMethodCollection.set(input.fileName, new Map([['FavoriteGridProbe',
    new Set(probe.members.filter(ts.isMethodDeclaration).map(n => n.name.getText(input)))]]));
  const transformed = ts.transform(input, [ui.processUISyntax(null, true)], options);
  assert.deepEqual(ui.transformLog.errors.filter(e => e.type === 'ERROR'), []);
  const printed = ts.createPrinter().printFile(transformed.transformed[0]); transformed.dispose();
  return ts.transpileModule(printed, { compilerOptions: options }).outputText;
}
const current = compile(), control = compile(true);
const dataSource = { exports: {} };
vm.runInNewContext(ts.transpileModule(fs.readFileSync(path.join(root,
  'entry/src/main/ets/components/MediaGridDataSource.ts'), 'utf8'), { compilerOptions: options }).outputText, dataSource);
function fixture(code = current, window = { first: 0, count: 12 }, initialItems = []) {
  let active, scope;
  const cards = new Map(), checkboxes = new Map(), created = [], lazy = new Map();
  const component = new Proxy({}, { get: () => () => {} });
  class View {
    constructor() { this.next = 1; this.callbacks = new Map(); this.dirty = new Set(); this.watches = new Map();
      this.lists = new Map(); this.rowChildren = new Map(); this.branches = new Map(); }
    finalizeConstruction() {}
    declareWatch(name, fn) { this.watches.set(name, fn); }
    observeComponentCreation2(fn) {
      const id = this.next++; this.callbacks.set(id, { fn, scope }); this.observe(id, true);
    }
    observe(id, initial) {
      const entry = this.callbacks.get(id); if (!entry) return;
      const oldActive = active, oldScope = scope; active = { owner: this, id }; scope = entry.scope;
      try { entry.fn(id, initial); } finally { active = oldActive; scope = oldScope; }
    }
    release(ids) {
      for (const id of ids) {
        this.callbacks.delete(id); this.dirty.delete(id); cards.delete(id); checkboxes.delete(id); this.branches.delete(id);
        if (lazy.has(id)) { const entry = lazy.get(id); entry.source.unregisterDataChangeListener(entry.listener); lazy.delete(id); }
      }
    }
    forEachUpdateFunction(id, items, generate, key) {
      const keys = items.map(key); assert.equal(new Set(keys).size, keys.length);
      const before = this.rowChildren.get(id) ?? new Map(), after = new Map();
      for (const [old, ids] of before) if (!keys.includes(old)) this.release(ids);
      items.forEach((item, index) => {
        const identity = keys[index];
        if (before.has(identity)) { after.set(identity, before.get(identity)); return; }
        const start = this.next, oldScope = scope; scope = identity;
        try { generate(item, index); } finally { scope = oldScope; }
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
      const card = cards.get(id);
      if (card) Object.assign(card, params);
    }
    static create(card) { cards.set(active.id, { scope, ...card.params }); created.push(card.params.item.Id); }
  }
  class Observed {
    constructor(value, owner, name) { this.value = value; this.owner = owner; this.name = name; this.dependencies = new Set(); }
    get() { if (active?.owner === this.owner) this.dependencies.add(active.id); return this.value; }
    set(value) {
      this.value = value; this.dependencies.forEach(id => this.owner.dirty.add(id));
      this.owner.watches.get(this.name)?.call(this.owner);
    }
    purgeDependencyOnElmtId(id) { this.dependencies.delete(id); }
    aboutToBeDeleted() {}
  }
  const checkbox = new Proxy({}, { get: (_, method) => (...args) => {
    if (!active || !['create', 'select', 'enabled', 'onChange'].includes(method)) return;
    const value = checkboxes.get(active.id) ?? { scope };
    if (method === 'select' || method === 'enabled' || method === 'onChange') value[method] = args[0];
    checkboxes.set(active.id, value);
  } });
  const lazyComponent = { create(_id, owner, source, generate, key) {
    const id = active?.id ?? ('declaration:' + _id);
    if (lazy.has(id)) { const old = lazy.get(id); old.source.unregisterDataChangeListener(old.listener); }
    const render = () => {
      const items = [], end = Math.min(source.totalCount(), window.first + window.count);
      for (let i = window.first; i < end; ++i) items.push(source.getData(i));
      owner.forEachUpdateFunction(id, items, generate, key);
    };
    const listener = { onDataReloaded: render };
    lazy.set(id, { source, listener, render }); source.registerDataChangeListener(listener); render();
  }, pop() {} };
  const service = { client: { session: { userId: 'a' } } };
  const context = { ViewPU: View, ObservedPropertyObjectPU: Observed, ObservedPropertySimplePU: Observed,
    ObservedObject: { GetRawObject: v => v }, ViewStackProcessor: component,
    Column: component, Grid: component, GridItem: component, ForEach: component, If: component,
    Checkbox: checkbox, LazyForEach: lazyComponent, Scroller: class { scrollTo() {} },
    UiPalette: class { constructor() { this.action = '#00bbaa'; } },
    UiLayout: require('./ui-layout-fixture.cjs').UiLayout, AppLock: { permit: () => true }, AppService: service,
    MediaGridDataSource: dataSource.exports.MediaGridDataSource,
    MediaCard: class { constructor(_owner, params) { this.params = params; } }
  };
  vm.createContext(context); vm.runInContext(code + '\nthis.Probe = FavoriteGridProbe;', context);
  const view = new context.Probe(undefined, {}); view.client = service.client; view.visible = true;
  view.visibleItems = initialItems; view.initialRender();
  const ordered = map => [...view.lists.values()].flat().flatMap(identity => [...map.values()].filter(v => v.scope === identity));
  return { view, created, service, cards: () => ordered(cards), checkboxes: () => ordered(checkboxes),
    update(items) { view.visibleItems = items; view.rerender(); },
    scrollTo(first) { window.first = first; lazy.forEach(entry => entry.render()); },
    flush() { view.rerender(); }
  };
}
const movies = count => Array.from({ length: count }, (_, n) => ({
  Id: 'movie-' + n, Name: 'Movie ' + String(n).padStart(6, '0'), Type: 'Movie', UserData: { IsFavorite: true }
}));
const tests = [], test = (name, run) => tests.push([name, run]);
test('40000 favorites retain complete data and create only first and last visible windows', () => {
  const f = fixture(), data = movies(40000); f.update(data);
  assert.equal(f.view.mediaSource.totalCount(), 40000); assert.equal(f.created.length, 12);
  assert.deepEqual(f.cards().map(c => c.item.Id), data.slice(0, 12).map(i => i.Id));
  f.scrollTo(39988); assert.equal(f.created.length, 24);
  assert.deepEqual(f.cards().map(c => c.item.Id), data.slice(-12).map(i => i.Id));
});
test('selection mode reloads actual SDK rows and cancel removes all checkbox observers', () => {
  const f = fixture(); f.update(movies(30)); assert.equal(f.checkboxes().length, 0);
  f.view.selection = true; f.flush(); assert.equal(f.checkboxes().length, 12);
  assert.ok(f.checkboxes().every(c => c.select === false));
  f.view.selection = false; f.view.selected = []; f.flush(); assert.equal(f.checkboxes().length, 0);
});
test('retired SDK checkbox actions cannot change the next selection for the same visible IDs', () => {
  const f = fixture(); f.update(movies(40000));
  f.view.setSelection(true); f.flush();
  const old = f.checkboxes()[1].onChange;
  f.view.setSelection(false); f.flush();
  old(true);
  assert.equal(f.view.selected.length, 0);
  f.view.setSelection(true); f.flush();
  old(true); f.flush();
  assert.ok(f.checkboxes().every(c => !c.select));
  f.checkboxes()[1].onChange(true); f.flush();
  assert.deepEqual([...f.view.selected], ['movie-1']);
  assert.equal(f.cards().length, 12);
});
test('full40000 select-all updates visible checkboxes and a second action clears the full selection', () => {
  const f = fixture(); f.update(movies(40000)); f.view.selection = true; f.flush();
  f.view.selectVisible(); f.flush(); assert.equal(f.view.selected.length, 40000);
  assert.equal(f.view.selected.at(-1), 'movie-39999'); assert.ok(f.checkboxes().every(c => c.select));
  f.scrollTo(39988); assert.ok(f.checkboxes().every(c => c.select));
  f.view.selectVisible(); f.flush(); assert.equal(f.view.selected.length, 0);
  assert.ok(f.checkboxes().every(c => !c.select)); assert.equal(f.view.selection, true);
});
test('visible checkbox and long press callbacks update selection through actual page methods', () => {
  const f = fixture(); f.update(movies(30)); const original = f.cards()[0];
  original.onLongPress(original.item); f.flush();
  assert.deepEqual([...f.view.selected], ['movie-0']); assert.equal(f.checkboxes()[0].select, true);
  f.checkboxes()[0].onChange(false); f.flush(); assert.equal(f.view.selected.length, 0);
  f.checkboxes()[1].onChange(true); f.flush(); assert.deepEqual([...f.view.selected], ['movie-1']);
});
test('poster selection follows checkbox updates and scrolling without rebuilding unchanged cards', () => {
  const f = fixture(); f.update(movies(40000));
  const first = f.cards()[0]; first.onLongPress(first.item); f.flush();
  const created = f.created.length;
  const marked = () => f.cards().filter(c => c.highlighted).map(c => c.item.Id);
  assert.deepEqual(marked(), ['movie-0']);
  f.checkboxes()[1].onChange(true); f.flush();
  f.cards()[0].onSelect(first.item); f.flush();
  assert.deepEqual(marked(), ['movie-1']); assert.equal(f.created.length, created);
  f.scrollTo(39988); assert.deepEqual(marked(), []);
  f.view.selectVisible(); f.flush();
  assert.equal(marked().length, 12); assert.equal(marked().at(-1), 'movie-39999');
  f.scrollTo(0); assert.equal(marked().length, 12);
  f.view.selectVisible(); f.flush(); assert.deepEqual(marked(), []);
  f.view.selection = false; f.flush(); assert.deepEqual(marked(), []);
});
test('old rows disable their checkboxes while a text query is pending and re-enable on publication', () => {
  const f = fixture(); f.update(movies(30)); f.view.selection = true; f.flush();
  const old = f.checkboxes()[0].onChange;
  f.view.query = 'new'; f.view.pendingQuery = { timer: 1, current: () => true }; f.flush();
  assert.equal(f.checkboxes().length, 12);
  assert.ok(f.checkboxes().every(c => c.enabled === false));
  old(true); f.view.selectVisible(); f.flush();
  assert.equal(f.view.selected.length, 0);
  f.view.pendingQuery = undefined; f.view.appliedQuery = f.view.query;
  f.update([movies(30)[29]]); f.flush();
  assert.equal(f.checkboxes().length, 1);
  assert.equal(f.checkboxes()[0].enabled, true);
  f.checkboxes()[0].onChange(true); f.flush();
  assert.deepEqual([...f.view.selected], ['movie-29']);
});
test('actual generated checkboxes accept changes during refresh and block them during edits', () => {
  const f = fixture(); f.update(movies(2)); f.view.selection = true; f.flush();
  f.view.busy = true; f.flush();
  assert.ok(f.checkboxes().every(c => c.enabled === true));
  const old = f.checkboxes()[0].onChange;
  old(true); f.flush();
  assert.deepEqual([...f.view.selected], ['movie-0']);
  old(false); f.flush();
  f.view.editing = true; f.flush();
  assert.ok(f.checkboxes().every(c => c.enabled === false)); old(true); f.flush();
  assert.equal(f.view.selected.length, 0);
});
test('data replacement reloads metadata, ordering, narrowing, empty and new account records', () => {
  const f = fixture(); const data = movies(30); f.update(data);
  f.update([{ ...data[29], Name: 'Updated title', UserData: { IsFavorite: true, Played: true } }]);
  assert.equal(f.cards().length, 1); assert.equal(f.cards()[0].item.Name, 'Updated title');
  assert.equal(f.cards()[0].item.UserData.Played, true);
  f.update([...data].reverse()); assert.deepEqual(f.cards().map(c => c.item.Id), data.slice(-12).reverse().map(i => i.Id));
  f.update([]); assert.equal(f.cards().length, 0); assert.equal(f.view.mediaSource.totalCount(), 0);
  f.update([{ Id: 'other-account', Name: 'Other', Type: 'Series' }]); assert.equal(f.cards()[0].item.Id, 'other-account');
});
test('eager-loop negative control creates every record despite the explicit12-card viewport', () => {
  const f = fixture(control, { first: 0, count: 12 }, movies(100)); assert.equal(f.created.length, 100);
  assert.equal(f.cards().length, 100);
});
if (require.main === module) {
  for (const [name, run] of tests) { run(); console.log('PASS ' + name); }
  console.log(tests.length + ' favorite grid regressions passed. Real SDK transform; viewport/observer fixtures do not prove native pixels, memory, OS lifecycle or real Jellyfin.');
}
module.exports = { tests };
