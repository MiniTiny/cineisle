// Actual SDK actor builder and retained ForEach rows; platform image pixels/layout remain native checks.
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
function compile(control = false) {
  let builder = panel.getText(source);
  if (control) {
    // Previous row identity: summary/tag changes were represented, person metadata was absent.
    const fixed = '${JSON.stringify(actor.person)}|', old = '${actor.person.Id}|';
    assert.ok(builder.includes(fixed)); builder = builder.replace(fixed, old);
  }
  const input = ts.createSourceFile(path.join(root, 'ActorRowsProbe.ets'), `@Component struct ActorRowsProbe {
    @State profiles: ActorProfile[] = []; @State busy: boolean = false;
    @State message: string = ''; @State cacheMessage: string = '';
    @State syncing: boolean = false; @State actorRemoving: boolean = false;
    @State showTags: boolean = true; @State actorTag: string = '';
    @State fontScale: number = 1; @State viewportWidth: number = 360;
    palette: UiPalette = new UiPalette(); amoled: boolean = false;
    @Builder private actorFilters() {} @Builder private statusPanel() {}
    private confirmActorRemoval(id: string, name: string): void { record('remove', id, name); }
    private explainActorTag(actor: ActorProfile, tag: ActorTag): void { record('tag', actor, tag); }
    ${builder}
    build() { this.actorPanel() }
  }`, ts.ScriptTarget.Latest, true, ts.ScriptKind.ETS, options);
  assert.equal(input.parseDiagnostics.length, 0);
  process.env.compiler = pre.BUILD_ON; main.projectConfig.projectPath = root;
  main.projectConfig.compileMode = 'jsbundle'; main.partialUpdateConfig.partialUpdateMode = true;
  utils.storedFileInfo.setCurrentArkTsFile(); validation.resetValidateUiSyntax(); ui.resetLog();
  for (const name of ['CachedImage', 'BrandButton', 'BrandState']) validation.componentCollection.customComponents.add(name);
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
const current = compile(), control = compile(true);
function fixture(initial, code = current) {
  let active, scope;
  const texts = new Map(), buttons = new Map(), children = new Map(), events = [];
  let imageCreations = 0, renderingListItem = false;
  class View {
    constructor() { this.next = 1; this.callbacks = new Map(); this.rows = new Map(); this.dirty = new Set(); }
    finalizeConstruction() {}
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
    ifElseBranchUpdateFunction(_branch, fn) { fn(); }
    updateDirtyElements() {
      let rounds = 0;
      while (this.dirty.size) { assert.ok(++rounds < 100); const ids = [...this.dirty]; this.dirty.clear(); ids.forEach(id => this.observe(id, false)); }
    }
    updateStateVarsOfChildByElmtId(id, params) { if (children.has(id)) Object.assign(children.get(id).params, params); }
    static create(child) { if (child.kind === 'image') imageCreations++; children.set(active.id, { scope, ...child }); }
  }
  class Observed {
    constructor(value, owner) { this.value = value; this.owner = owner; this.dependencies = new Set(); }
    get() { if (active?.owner === this.owner) this.dependencies.add(active.id); return this.value; }
    set(value) { this.value = value; this.dependencies.forEach(id => this.owner.dirty.add(id)); }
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
  const context = { ViewPU: View, ObservedPropertyObjectPU: Observed, ObservedPropertySimplePU: Observed,
    ObservedObject: { GetRawObject: value => value }, ViewStackProcessor: inert,
    ...Object.fromEntries(['__Common__', 'List', 'ListItem', 'Column', 'Row', 'Button', 'Text', 'Image', 'If', 'Flex', 'ForEach'].map(n => [n, component(n)])),
    CachedImage: class { constructor(_owner, params) { this.kind = 'image'; this.params = params; } },
    BrandButton: class { constructor(_owner, params) { this.kind = 'action'; this.params = { ...params, label: normalize(params.label) }; } },
    BrandState: class { constructor(_owner, params) { this.kind = 'state'; this.params = params; } },
    UiPalette: class { constructor() { this.filter = () => ''; } }, PosterImagePolicy: { smallWidthPx: 160 },
    AppService: { snapshot: { syncedAt: 1 } }, AppRoutes: { actor: 'pages/Actor' },
    router: { pushUrl: value => events.push(['route', value]) }, record: (...args) => events.push(args),
    actorTagTitle: tag => tag.title, actorSummaryTagLimit: 3, $r: resource,
    ButtonType: { Normal: 1 }, Color: { Transparent: 0 }, HorizontalAlign: { Start: 1 },
    HitTestMode: { None: 1 }, FlexWrap: { Wrap: 1 } };
  vm.createContext(context); vm.runInContext(code + '\nthis.Probe = ActorRowsProbe;', context);
  const view = new context.Probe(undefined, {}); view.profiles = initial; view.initialRender();
  return { view, events, texts: () => [...texts.values()].map(t => t.value),
    buttons: () => [...buttons.values()], images: () => [...children.values()].filter(c => c.kind === 'image').map(c => c.params),
    actions: () => [...children.values()].filter(c => c.kind === 'action').map(c => c.params),
    imageCreations: () => imageCreations, update(profiles) { view.profiles = profiles; view.rerender(); } };
}
const { actorProfiles } = require('./feature-regression.test.cjs').load('utils/Experience.ts');
const person = (name = 'Aster Before', tag) => ({ Id: 'actor-a', Type: 'Actor', Name: name, ...(tag === undefined ? {} : { PrimaryImageTag: tag }) });
const movie = (name, tag) => ({ Id: 'work-a', Name: 'Work A', Type: 'Movie', People: [person(name, tag)], Genres: ['Drama'], UserData: { Played: false, PlayCount: 0 } });
const profiles = (name, tag) => actorProfiles([movie(name, tag)]);
const tests = [], test = (name, run) => tests.push([name, run]);
test('same-ID metadata replacement updates visible and accessible name plus original detail and removal actions', () => {
  const before = profiles('Aster Before'), after = profiles('Aster After');
  assert.deepEqual(before[0].tags, []); assert.equal(before[0].unplayed, after[0].unplayed);
  const f = fixture(before); f.update(after);
  assert.ok(f.texts().includes('Aster After')); assert.ok(!f.texts().includes('Aster Before'));
  const button = f.buttons().find(b => b.accessibilityText === 'Aster After'); assert.ok(button); button.onClick();
  assert.equal(f.events.at(-1)[1].params.personId, 'actor-a'); assert.equal(f.events.at(-1)[1].params.personName, 'Aster After');
  f.actions().find(a => a.label.name === 'app.string.remove').onSelect();
  assert.deepEqual(f.events.at(-1), ['remove', 'actor-a', 'Aster After']);
});
test('image-tag-only replacement refreshes original CachedImage parameters', () => {
  const f = fixture(profiles('Aster', 'old-image')); f.update(profiles('Aster', 'new-image'));
  assert.equal(f.images().length, 1); assert.equal(f.images()[0].imageId, 'actor-a'); assert.equal(f.images()[0].tag, 'new-image');
  f.update(profiles('Aster')); assert.equal(f.images()[0].tag, '');
});
test('unchanged fresh profiles retain their existing row', () => {
  const f = fixture(profiles('Aster', 'image')); f.update(profiles('Aster', 'image'));
  assert.equal(f.imageCreations(), 1); assert.equal(f.images().length, 1);
});
test('original played counts and follow/new-work changes still replace summary rows', () => {
  const f = fixture(profiles('Aster')), work = movie('Aster'); work.UserData = { Played: true, PlayCount: 3 };
  f.update(actorProfiles([work], [{ id: 'actor-a', acknowledged: [] }]));
  assert.ok(f.texts().some(v => v?.name === 'app.string.actor_counts' && v.args.join(',') === '1,1,0'));
  assert.ok(f.texts().some(v => v?.name === 'app.string.actor_new_count' && v.args[0] === 1));
});
test('tag evidence callback uses the new actor profile and supporting work', () => {
  const works = (name, genre) => ['one', 'two', 'three'].map(Id => ({ ...movie(name), Id, Genres: [genre] }));
  const f = fixture(actorProfiles(works('Aster', 'Crime')));
  f.update(actorProfiles(works('Aster After', 'Mystery')));
  const tag = f.actions().find(a => a.label === 'Mystery'); assert.ok(tag); tag.onSelect();
  assert.equal(f.events.at(-1)[1].person.Name, 'Aster After'); assert.equal(f.events.at(-1)[2].works[0].Genres[0], 'Mystery');
});
test('empty/new-account replacement drops old rows and callbacks', () => {
  const f = fixture(profiles('Aster')); f.update([]); assert.equal(f.images().length, 0); assert.equal(f.buttons().length, 0);
  const work = movie('Other'); work.People[0].Id = 'actor-b'; f.update(actorProfiles([work]));
  assert.deepEqual(f.images().map(i => i.imageId), ['actor-b']); assert.ok(!f.texts().includes('Aster'));
});
test('distinct actor rows and existing order survive name changes with punctuation', () => {
  const a = movie('同名|:[]'), b = { ...movie('同名|:[]'), Id: 'work-b', People: [{ ...person('同名|:[]'), Id: 'actor-b' }] };
  const f = fixture(actorProfiles([a, b])); a.People = [person('新姓名|:[]')]; f.update(actorProfiles([a, b]));
  assert.equal(f.images().length, 2); assert.ok(f.texts().includes('新姓名|:[]')); assert.ok(f.texts().includes('同名|:[]'));
});
test('old row-key negative control reproduces stale name and captured route despite fresh profiles', () => {
  const f = fixture(profiles('Aster Before'), control); f.update(profiles('Aster After'));
  assert.ok(f.texts().includes('Aster Before')); assert.ok(!f.texts().includes('Aster After'));
  f.buttons().find(b => b.accessibilityText === 'Aster Before').onClick();
  assert.equal(f.events.at(-1)[1].params.personName, 'Aster Before');
});
for (const [name, run] of tests) { run(); console.log('PASS ' + name); }
console.log(tests.length + ' actor row metadata cases passed. SDK retained rows do not prove native layout, image pixels or real Jellyfin.');
