// Actual SDK actor/list/filter builders with retained rows and an explicit viewport. Native layout and image pixels remain separate checks.
const assert = require('node:assert/strict'), fs = require('node:fs'), path = require('node:path'), vm = require('node:vm');
const root = path.resolve(__dirname, '..'), loader = require('./deveco-runtime.cjs').etsLoader;
const ts = require(path.join(loader, 'node_modules/typescript'));
const ui = require(path.join(loader, 'lib/process_ui_syntax')), main = require(path.join(loader, 'main'));
const utils = require(path.join(loader, 'lib/utils')), validation = require(path.join(loader, 'lib/validate_ui_syntax'));
const pre = require(path.join(loader, 'lib/pre_define'));
const options = { ...JSON.parse(fs.readFileSync(path.join(loader, 'tsconfig.json'))).compilerOptions,
  target: ts.ScriptTarget.ES2020, module: ts.ModuleKind.CommonJS };
const file = path.join(root, 'entry/src/main/ets/pages/Index.ets');
const source = ts.createSourceFile(file, fs.readFileSync(file, 'utf8'), ts.ScriptTarget.Latest, true, ts.ScriptKind.ETS, options);
const page = source.statements.find(n => ts.isStructDeclaration(n) && n.name.text === 'Index');
const panel = page.members.find(n => n.name?.getText(source) === 'actorPanel');
const resourceNames = new Map();
for (const type of ['string', 'color']) {
  const rows = JSON.parse(fs.readFileSync(path.join(root, 'entry/src/main/resources/base/element', type + '.json')))[type];
  main.resources.app[type] = Object.fromEntries(rows.map((r, i) => { const id = (type === 'string' ? 1 : 1000) + i; resourceNames.set(id, 'app.' + type + '.' + r.name); return [r.name, id]; }));
}
main.resources.app.media = Object.fromEntries(fs.readdirSync(path.join(root, 'entry/src/main/resources/base/media')).filter(n => n.endsWith('.svg')).map((name, i) => { const id = 10000 + i; resourceNames.set(id, 'app.media.' + name.slice(0, -4)); return [name.slice(0, -4), id]; }));
const normalize = value => value && typeof value === 'object' && resourceNames.has(value.id) ? { name: resourceNames.get(value.id), args: value.params ?? [] } : value;
function compile(control = false, eager = false, hintControl = false) {
  let builder = panel.getText(source), filters = page.members.find(n => n.name?.getText(source) === 'actorFilters').getText(source);
  if (hintControl) { builder = builder.replaceAll('this.lastSyncedAt', 'AppService.snapshot.syncedAt'); filters = filters.replaceAll('this.lastSyncedAt', 'AppService.snapshot.syncedAt'); }
  if (eager) { assert.ok(builder.includes('LazyForEach(this.actorSource,')); builder = builder.replace('LazyForEach(this.actorSource,', 'ForEach(this.profiles,'); }
  if (control) {
    // Previous row identity: summary/tag changes were represented, person metadata was absent.
    const fixed = '${JSON.stringify(actor.person)}|', old = '${actor.person.Id}|';
    assert.ok(builder.includes(fixed)); builder = builder.replace(fixed, old);
  }
  const input = ts.createSourceFile(path.join(root, 'ActorRowsProbe.ets'), `@Component struct ActorRowsProbe {
    ${page.members.filter(n => ['profiles', 'actorSource', 'actorProfilesChanged', 'lastSyncedAt', 'actorQuery', 'actorOrder', 'followedOnly', 'actorIndexPresent', 'hasActorProfiles', 'browseVisit', 'actorRemovalAction', 'actorDescription', 'actorScroller', 'actorRow', 'actorFilterKey', 'openActor', 'actorPosition', 'personalVisit',
      'browseAnchor', 'browseScroll', 'browseScrollStart'].includes(n.name?.getText(source))).map(n => n.getText(source)).join('\n')}
    @State busy: boolean = false;
    @State message: string = ''; @State cacheMessage: string = '';
    @State syncing: boolean = false; @State actorRemoving: boolean = false;
    @State showTags: boolean = true; @State actorTag: string = '';
    @State fontScale: number = 1; @State viewportWidth: number = 360;
    palette: UiPalette = new UiPalette(); amoled: boolean = false;
    private sessionClient = AppService.client;
    private generation: number = 1;
    private tab: number = MainTab.Actors;
    private mode: string = '';
    private pageActionCurrent(version: number, client: Object): boolean { return version === this.generation && client === AppService.client; }
    // The historical negative control predates both the metadata key and the retained-action guard.
    ${control ? 'private actorAction(action: () => void): () => void { return action; }' :
      page.members.find(n => n.name?.getText(source) === 'actorAction').getText(source)}
    ${filters} @Builder private statusPanel() {}
    private actorSettings(): void { record('settings'); }
    private sync(): void { record('sync'); }
    private confirmActorRemoval(id: string, name: string): void { record('remove', id, name); }
    private explainActorTag(actor: ActorProfile, tag: ActorTag): void { record('tag', actor, tag); }
    ${builder}
    build() { this.actorPanel() }
  }`, ts.ScriptTarget.Latest, true, ts.ScriptKind.ETS, options);
  assert.equal(input.parseDiagnostics.length, 0);
  process.env.compiler = pre.BUILD_ON; main.projectConfig.projectPath = root;
  main.projectConfig.compileMode = 'jsbundle'; main.partialUpdateConfig.partialUpdateMode = true;
  utils.storedFileInfo.setCurrentArkTsFile(); validation.resetValidateUiSyntax(); ui.resetLog();
  for (const name of ['CachedImage', 'BrandButton', 'BrandState', 'BrandChoice', 'BrandHeading']) validation.componentCollection.customComponents.add(name);
  const collect = node => { if (ts.isMethodDeclaration(node)) validation.methodDecoratorCollect(node); ts.forEachChild(node, collect); };
  collect(input);
  const probe = input.statements.find(ts.isStructDeclaration);
  validation.classMethodCollection.set(input.fileName, new Map([['ActorRowsProbe', new Set(
    probe.members.filter(ts.isMethodDeclaration).map(n => n.name.getText(input)))]]));
  const result = ts.transform(input, [ui.processUISyntax(null, true)], options);
  assert.deepEqual(ui.transformLog.errors.filter(e => e.type === 'ERROR'), []);
  const printed = ts.createPrinter().printFile(result.transformed[0]); result.dispose();
  return ts.transpileModule(printed, { compilerOptions: options }).outputText;
}
const current = compile(), control = compile(true), eager = compile(false, true), hintControl = compile(false, false, true);
const data = { exports: {} };
vm.runInNewContext(ts.transpileModule(fs.readFileSync(path.join(root, 'entry/src/main/ets/components/MediaGridDataSource.ts'), 'utf8'), { compilerOptions: options }).outputText, data);
function fixture(initial, code = current, window = { first: 0, count: 12 }, catalogSyncedAt = 1) {
  const service = { client: {}, snapshot: { syncedAt: catalogSyncedAt } };
  const lazy = new Map();
  let active, scope;
  const texts = new Map(), buttons = new Map(), children = new Map(), events = [];
  let imageCreations = 0, renderingListItem = false;
  class View {
    constructor() { this.next = 1; this.callbacks = new Map(); this.rows = new Map(); this.dirty = new Set(); this.watches = new Map(); this.branches = new Map(); }
    finalizeConstruction() {}
    declareWatch(name, fn) { this.watches.set(name, fn); }
    observeComponentCreation2(fn) { const id = this.next++; this.callbacks.set(id, { fn, scope }); this.observe(id, true); }
    observe(id, initial) {
      const entry = this.callbacks.get(id); if (!entry) return;
      const oldActive = active, oldScope = scope; active = { owner: this, id }; scope = entry.scope;
      try { entry.fn(id, initial); } finally { active = oldActive; scope = oldScope; }
    }
    forEachUpdateFunction(id, items, generate, key) {
      const keys = items.map(key); assert.equal(new Set(keys).size, keys.length);
      const before = this.rows.get(id) ?? new Map(), after = new Map();
      for (const [old, ids] of before) if (!keys.includes(old)) for (const child of ids) {
        this.callbacks.delete(child); this.dirty.delete(child); texts.delete(child); buttons.delete(child); children.delete(child);
      }
      items.forEach((item, index) => {
        const identity = keys[index];
        if (before.has(identity)) { after.set(identity, before.get(identity)); return; }
        const start = this.next, oldScope = scope; scope = identity;
        try { generate(item, index); } finally { scope = oldScope; }
        after.set(identity, Array.from({ length: this.next - start }, (_, n) => start + n));
      });
      this.rows.set(id, after);
    }
    ifElseBranchUpdateFunction(branch, fn) {
      const id = active.id, old = this.branches.get(id); if (old?.branch === branch) return;
      if (old) for (const child of old.ids) { this.callbacks.delete(child); this.dirty.delete(child); texts.delete(child); buttons.delete(child); children.delete(child); this.branches.delete(child); }
      const start = this.next; fn(); this.branches.set(id, { branch, ids: Array.from({ length: this.next - start }, (_, i) => start + i) });
    }
    updateDirtyElements() {
      let rounds = 0;
      while (this.dirty.size) { assert.ok(++rounds < 100); const ids = [...this.dirty]; this.dirty.clear(); ids.forEach(id => this.observe(id, false)); }
    }
    updateStateVarsOfChildByElmtId(id, params) { if (children.has(id)) Object.assign(children.get(id).params, params); }
    static create(child) { if (child.kind === 'image') imageCreations++; children.set(active.id, { scope, ...child }); }
  }
  class Observed {
    constructor(value, owner, name) { this.value = value; this.owner = owner; this.name = name; this.dependencies = new Set(); }
    get() { if (active?.owner === this.owner) this.dependencies.add(active.id); return this.value; }
    set(value) { this.value = value; this.dependencies.forEach(id => this.owner.dirty.add(id)); this.owner.watches.get(this.name)?.call(this.owner); }
    purgeDependencyOnElmtId(id) { this.dependencies.delete(id); } aboutToBeDeleted() {}
  }
  const inert = new Proxy({}, { get: () => () => {} });
  const component = type => new Proxy({}, { get: (_, method) => (...args) => {
    if (method === 'create' && type === 'ListItem' && typeof args[0] === 'function') {
      if (!renderingListItem) { renderingListItem = true; try { args[0](active.id, true); } finally { renderingListItem = false; } }
      return;
    }
    if (!active) return;
    const map = type === 'Text' ? texts : type === 'Button' ? buttons : undefined;
    if (!map) return;
    if (method === 'create' || method === 'createWithChild') map.set(active.id, { scope, value: normalize(args[0]) });
    else if (method !== 'pop' && map.has(active.id)) map.get(active.id)[method] = args[0];
  } });
  const resource = (name, ...args) => ({ name, args });
  const lazyComponent = { create(_id, owner, source, generate, key) {
    const id = active?.id ?? ('declaration:' + _id); if (lazy.has(id)) { const old = lazy.get(id); old.source.unregisterDataChangeListener(old.listener); }
    const render = () => { const rows = [], end = Math.min(source.totalCount(), window.first + window.count); for (let i = window.first; i < end; i++) rows.push(source.getData(i)); owner.forEachUpdateFunction(id, rows, generate, key); };
    const listener = { onDataReloaded: render }; lazy.set(id, { source, listener, render }); source.registerDataChangeListener(listener); render();
  }, pop() {} };
  const context = { ViewPU: View, ObservedPropertyObjectPU: Observed, ObservedPropertySimplePU: Observed,
    ObservedObject: { GetRawObject: value => value }, ViewStackProcessor: inert,
    ...Object.fromEntries(['__Common__', 'List', 'ListItem', 'Column', 'Row', 'Button', 'Text', 'Image', 'If', 'Flex', 'ForEach', 'TextInput', 'Checkbox'].map(n => [n, component(n)])),
    Scroller: class { getItemRect() { return { height: 0 }; } },
    captureSessionIdentity: require('./feature-regression.test.cjs').load('utils/Accounts.ts').captureSessionIdentity,
    ListDataSource: data.exports.ListDataSource, LazyForEach: lazyComponent,
    actorOrders: require('./feature-regression.test.cjs').load('utils/ActorOrder.ts').actorOrders,
    defaultActorOrder: require('./feature-regression.test.cjs').load('utils/ActorOrder.ts').defaultActorOrder,
    text: value => value, UiLayout: { buttonHeight: () => 56 },
    BrandHeading: class { constructor(_owner, params) { this.kind = 'heading'; this.params = params; } },
    BrandChoice: class { constructor(_owner, params) { this.kind = 'choice'; this.params = params; } },
    CachedImage: class { constructor(_owner, params) { this.kind = 'image'; this.params = params; } },
    BrandButton: class { constructor(_owner, params) { this.kind = 'action'; this.params = { ...params, label: normalize(params.label) }; } },
    BrandState: class { constructor(_owner, params) { this.kind = 'state'; this.params = params; } },
    UiPalette: class { constructor() { this.filter = () => ''; } }, PosterImagePolicy: { smallWidthPx: 160 },
    AppService: service, MainTab: { Actors: 3 }, Gesture: inert, GesturePriority: { Low: 1 }, LongPressGesture: inert, AppRoutes: { actor: 'pages/Actor' },
    router: { pushUrl: value => events.push(['route', value]) }, record: (...args) => events.push(args),
    actorTagTitle: tag => tag.title, actorSummaryTagLimit: 3, $r: resource,
    ButtonType: { Normal: 1 }, Color: { Transparent: 0 }, HorizontalAlign: { Start: 1 },
    HitTestMode: { None: 1 }, FlexWrap: { Wrap: 1 } };
  vm.createContext(context); vm.runInContext(code + '\nthis.Probe = ActorRowsProbe;', context);
  const view = new context.Probe(undefined, {}); view.profiles = initial; view.actorIndexPresent = initial.length > 0; view.hasActorProfiles = initial.length > 0; view.lastSyncedAt = catalogSyncedAt; view.initialRender();
  return { view, service, events, texts: () => [...texts.values()].map(t => t.value),
    buttons: () => [...buttons.values()], images: () => [...children.values()].filter(c => c.kind === 'image').map(c => c.params),
    actions: () => [...children.values()].filter(c => c.kind === 'action').map(c => c.params),
    imageCreations: () => imageCreations, scrollTo(first) { window.first = first; for (const e of lazy.values()) e.render(); }, update(profiles) { view.profiles = profiles; view.rerender(); } };
}
const { actorProfiles } = require('./feature-regression.test.cjs').load('utils/Experience.ts');
const person = (name = 'Aster Before', tag) => ({ Id: 'actor-a', Type: 'Actor', Name: name, ...(tag === undefined ? {} : { PrimaryImageTag: tag }) });
const movie = (name, tag) => ({ Id: 'work-a', Name: 'Work A', Type: 'Movie', People: [person(name, tag)], Genres: ['Drama'], UserData: { Played: false, PlayCount: 0 } });
const profiles = (name, tag) => actorProfiles([movie(name, tag)]);

module.exports = { fixture, current, control, eager, hintControl, actorProfiles, profiles, movie, person, dataSources: data.exports };
