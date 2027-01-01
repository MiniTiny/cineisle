// Compile the actual mediaGrid builder with the installed ArkUI compiler, then execute
// its generated observer callbacks. Dependency/diff fixtures verify refresh, not pixels.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const root = path.resolve(__dirname, '..');
const sdk = require('./deveco-runtime.cjs').contents;
const loader = require('./deveco-runtime.cjs').etsLoader;
const ts = require(path.join(loader, 'node_modules/typescript'));
const ui = require(path.join(loader, 'lib/process_ui_syntax'));
const main = require(path.join(loader, 'main'));
const utils = require(path.join(loader, 'lib/utils'));
const validation = require(path.join(loader, 'lib/validate_ui_syntax'));
const pre = require(path.join(loader, 'lib/pre_define'));
const options = { ...JSON.parse(fs.readFileSync(path.join(loader, 'tsconfig.json'))).compilerOptions,
  target: ts.ScriptTarget.ES2020, module: ts.ModuleKind.CommonJS };
const sourceFile = path.join(root, 'entry/src/main/ets/pages/Index.ets');
const source = ts.createSourceFile(sourceFile, fs.readFileSync(sourceFile, 'utf8'), ts.ScriptTarget.Latest, true, ts.ScriptKind.ETS, options);
const page = source.statements.find(node => ts.isStructDeclaration(node) && node.name.text === 'Index');
const builder = page.members.find(node => node.name?.getText(source) === 'mediaGrid');
const calls = [];
function collect(node) {
  if (ts.isCallExpression(node) && node.expression.getText(source) === 'this.mediaGrid') calls.push(node);
  ts.forEachChild(node, collect);
}
collect(page.members.find(node => node.name?.getText(source) === 'build'));
// Recommendations wrap the shared grid in Refresh. All other feeds use the plain grid.
assert.deepEqual(calls.map(node => node.getText(source)), ['this.mediaGrid()', 'this.mediaGrid()']);
const feedChoice = ts.findAncestor(calls[0], node =>
  ts.isIfStatement(node) && node.expression.getText(source) === 'this.recommendationFeed()');
assert.ok(feedChoice?.elseStatement);
assert.ok(ts.findAncestor(calls[0], node => node === feedChoice.thenStatement));
assert.ok(ts.findAncestor(calls[1], node => node === feedChoice.elseStatement));
function compile(method, call, home = false, detail = false) {
  process.env.compiler = pre.BUILD_ON;
  main.projectConfig.projectPath = root;
  main.resources.app.string = Object.fromEntries(JSON.parse(fs.readFileSync(path.join(root, 'entry/src/main/resources/base/element/string.json'))).string.map((value, index) => [value.name, index + 1]));
  main.resources.app.media = Object.fromEntries(fs.readdirSync(path.join(root,'entry/src/main/resources/base/media')).filter(n=>n.endsWith('.svg')).map((n,i)=>[n.slice(0,-4),10000+i]));
  main.resources.app.color = Object.fromEntries(JSON.parse(fs.readFileSync(path.join(root, 'entry/src/main/resources/base/element/color.json'))).color.map((value, index) => [value.name, index + 1000]));
  main.projectConfig.compileMode = 'jsbundle';
  main.partialUpdateConfig.partialUpdateMode = true;
  utils.storedFileInfo.setCurrentArkTsFile();
  validation.resetValidateUiSyntax(); ui.resetLog();
  validation.componentCollection.customComponents.add('MediaCard');
  validation.componentCollection.customComponents.add('HomeShelf');
  validation.componentCollection.customComponents.add('ReadErrorActions');
  for(const n of ['BrandState','BrandButton','BrandHeading','BrandChoice','DetailAction']) validation.componentCollection.customComponents.add(n);
  const detailMethods = detail ? ['childScroller', 'childScrollStart', 'readVisit', 'childSource', 'replaceChildren', 'childKey', 'childNavigation', 'downloadableEpisode', 'downloadableEpisodes',
    'selectionVisit', 'selectionAccess', 'selectionAction', 'canSelectEpisodes', 'canAct'].map(name =>
    detailPage.members.find(n => n.name?.getText(detailSource) === name).getText(detailSource)).join('\n') : '';
  const gridMetrics = call === 'this.searchPanel()' ? source.statements.find(node =>
    ts.isVariableStatement(node) && node.declarationList.declarations.some(d =>
      d.name.getText(source) === 'searchGridTopPadding')).getText(source) : '';
  const historyMethods = call === 'this.searchPanel()' ?
    ['searchExpanded', 'searchScroller', 'showSearchHistory', 'editSearch', 'searchFormCurrent', 'searchMoreAction', 'searchHistoryAction', 'searchHistoryAccess', 'searchAllowed', 'searchRead', 'searchOptionsAvailable', 'canSubmitSearch', 'clearSearchHistory', 'refreshSearchHistory', 'performSearch']
      .map(name => page.members.find(n => n.name?.getText(source) === name).getText(source)).join('\n') : '';
  const state = detail ? "@State children: MediaItem[] = [];\n@State childrenRevision: number = 0;\n@State item: MediaItem = { Id: 'show', Type: 'Series' };" : home ?
    page.members.filter(n => ['homeSections', 'homeSource', 'homeSectionsChanged', 'homeFailures', 'usingCache', 'busy', 'generation',
      'currentShelf', 'homeCard', 'homeLibrary', 'homeWindows', 'homeShelfKey', 'mediaPositionKey', 'homeStart', 'homeScroll', 'homeFirst', 'homeIndex',
      'searchExpanded'].includes(n.name?.getText(source))).map(n => n.getText(source)).join('\n') : page.members.filter(n => ['homeSections', 'homeSource', 'homeSectionsChanged',
      'items', 'busy', 'usingCache', 'gridStatusVisible', 'recommendationFeed', 'showEmptyBrowseResult', 'mediaSource', 'mediaItemsChanged', 'searchSources', 'searchSource', 'episodeColumn', 'reasonAction',
      'browseCard', 'browseScroll', 'browseScrollStart', 'browseVisit', 'browseContext', 'pageActionCurrent', 'current', 'generation', 'recentSearches', 'search', 'searchQuery', 'searchType', 'searchFocused', 'searchRevision', 'historyRevision', 'searchHistoryError'].includes(n.name?.getText(source))).map(n => n.getText(source)).join('\n');
  const text = `const homeListTopPadding: number = 8;\n${gridMetrics}\ninterface HomeSection { id: string; items: MediaItem[] }\ninterface MediaItem { Id: string; Type?: string; Name?: string; UserData?: Object }\n@Component\nstruct GridProbe {\n@State palette: UiPalette = new UiPalette();\n@State fontScale: number = 1; @State homeDownloadCount: number = 0; @State homeDownloadRevision: number = 0; private personalVisit: number = 0; private sessionClient: Object | undefined = undefined; @State discoveryVisible: boolean = false; @State locked: boolean = true; @State viewportWidth: number = 360; @State viewportHeight: number = 800;\n@State message: string = ''; @State cacheMessage: string = ''; @State total: number = 0; @State tab: number = 1; @State mode: string = ''; @State landscape: boolean = false; @State discover: boolean = true;\n${state}\n${page.members.filter(n=>['menuAction','menuHeading','statusPanel','browseStatusVisible','cacheNoticeVisible','cacheNotice','dismissCacheAction','dismissedCacheVisit','libraryFilters','homeDownloadLabel','homeDownloadAction','openPersonal'].includes(n.name?.getText(source))).map(n=>n.getText(source)).join('\n')}\n${historyMethods}\n${method}\n${page.members.find(n=>n.name?.getText(source)==='recommendFilters').getText(source)}\nprivate open(item: MediaItem): void {}\nprivate actionWidth(): string { return '100%'; }\n${detailMethods}\nprivate openChild(item: MediaItem, revision?: number): void {}\nprivate openLibrary(section: HomeSection): void {}\nbuild() { ${call} }\n}`;
  const input = ts.createSourceFile(path.join(root, 'GridProbe.ets'), text, ts.ScriptTarget.Latest, true, ts.ScriptKind.ETS, options);
  assert.equal(input.parseDiagnostics.length, 0);
  if (detail) {
    for (const member of input.statements.find(ts.isStructDeclaration).members) {
      if (ts.isMethodDeclaration(member)) validation.methodDecoratorCollect(member);
    }
  }
  const probe = input.statements.find(node => ts.isStructDeclaration(node));
  validation.classMethodCollection.set(input.fileName, new Map([['GridProbe', new Set(probe.members.filter(ts.isMethodDeclaration).map(node => node.name.getText(input)))]]));
  const transformed = ts.transform(input, [ui.processUISyntax(null, true)], options);
  assert.deepEqual(ui.transformLog.errors.filter(e => e.type === 'ERROR'), []);
  const printed = ts.createPrinter().printFile(transformed.transformed[0]); transformed.dispose();
  return ts.transpileModule(printed, { compilerOptions: { target: ts.ScriptTarget.ES2020, module: ts.ModuleKind.CommonJS } }).outputText;
}
const detailSource = ts.createSourceFile(path.join(root, 'entry/src/main/ets/pages/Detail.ets'), fs.readFileSync(path.join(root, 'entry/src/main/ets/pages/Detail.ets'), 'utf8'), ts.ScriptTarget.Latest, true, ts.ScriptKind.ETS, options);
const detailPage = detailSource.statements.find(node => ts.isStructDeclaration(node) && node.name.text === 'Detail');
// Exercise the real lazy episode list and its reload notifications. Only the unrelated
// artwork, metadata and action panels are omitted from the header in this observer probe.
const childBuilders = ['childrenPanel', 'seasonList'].map(name =>
  detailPage.members.find(node => node.name?.getText(detailSource) === name).getText(detailSource));
childBuilders.push('@Builder private detailContent() { this.childrenPanel() }');
const detail = compile(childBuilders.join('\n'),
  "if (this.item.Type === 'Season') { this.seasonList() } else { this.childrenPanel() }", false, true);
const current = compile(builder.getText(source), calls[0].getText(source));
// The grid-only probe retains the real history callback factory needed during construction.
// Search actions and persistence execute in the full-page global-search-entry suite.
const search = compile(page.members.find(node => node.name?.getText(source) === 'searchPanel').getText(source), 'this.searchPanel()');
const control = compile(builder.getText(source).replace('mediaGrid()', 'mediaGrid(data: MediaItem[])')
  .replace('LazyForEach(this.mediaSource,', 'ForEach(data,'), 'this.mediaGrid(this.items)');
const home = compile(page.members.find(node => node.name?.getText(source) === 'homePanel').getText(source), 'this.homePanel()', true);
// The copied menu builder retains its real default-argument enum dependency.
const catalogSourceFile = path.join(root, 'entry/src/main/ets/utils/CatalogPresentation.ts');
const catalogSource = ts.createSourceFile(catalogSourceFile, fs.readFileSync(catalogSourceFile, 'utf8'), ts.ScriptTarget.Latest, true);
const catalogEnum = catalogSource.statements.find(node => ts.isEnumDeclaration(node) && node.name.text === 'CatalogMenuAction');
assert.ok(catalogEnum, 'actual menu action declaration is required');
const catalog = { exports: {} };
vm.runInNewContext(ts.transpileModule(catalogEnum.getText(catalogSource), { compilerOptions: options }).outputText, catalog);
const identity = { exports: {} };
vm.runInNewContext(ts.transpileModule(fs.readFileSync(path.join(root, 'entry/src/main/ets/utils/MediaIdentity.ts'), 'utf8'), { compilerOptions: options }).outputText, identity);
const mediaSourceModule = { exports: {} };
vm.runInNewContext(ts.transpileModule(fs.readFileSync(path.join(root, 'entry/src/main/ets/components/MediaGridDataSource.ts'), 'utf8'), { compilerOptions: options }).outputText, mediaSourceModule);
const browseModule = { exports: {}, require: () => ({}) };
vm.runInNewContext(ts.transpileModule(fs.readFileSync(path.join(root, 'entry/src/main/ets/utils/Browse.ts'), 'utf8'), { compilerOptions: options }).outputText, browseModule);
function fixture(code, window = { first: 0, count: Infinity }) {
  let active, renderingList;
  // Structural control keys are not media. Retain only lists that actually constructed cards/shelves.
  const cardLists = new Set();
  const created = [], spans = [], captions = new Map(), buttonValues = new Map(), routes = [];
  const service = { client: { session: { userId: 'a' } } };
  const button = new Proxy({}, { get: (_, action) => (...args) => { if (!active) return; const value = buttonValues.get(active.id) || {}; if (action === 'accessibilityText' || action === 'onClick') value[action] = args[0]; buttonValues.set(active.id, value); } });
  const textComponent = new Proxy({}, { get: (_, action) => (...args) => { if (active && action === 'create') captions.set(active.id, args[0]); } });
  const gridItem = new Proxy({}, {get:(_,name)=>(...args)=>{if(name==='create')spans.push({});else if(spans.length)spans.at(-1)[name]=args[0]}});
  class View {
    constructor() { this.callbacks = new Map(); this.dirty = new Set(); this.lists = new Map(); this.nextId = 1; this.branches = new Map(); this.watches = new Map(); }
    finalizeConstruction() {}
    declareWatch(name, callback) { this.watches.set(name, callback); }
    observeComponentCreation2(fn) {
      const id = this.nextId++; this.callbacks.set(id, fn); this.observe(id, true);
    }
    observe(id, initial) { const previous = active; active = { owner: this, id }; try { this.callbacks.get(id)?.(id, initial); } finally { active = previous; } }
    forEachUpdateFunction(id, items, generate, key, first = 0) {
      const before = new Set(this.lists.get(id) || []), next = items.map((item, i) => key(item, first + i));
      assert.equal(new Set(next).size, next.length); this.lists.set(id, next);
      const previous = renderingList; renderingList = id;
      try { items.forEach((item, i) => { if (!before.has(next[i])) generate(item, first + i); }); }
      finally { renderingList = previous; }
    }
    updateDirtyElements() { const dirty = [...this.dirty]; this.dirty.clear(); dirty.forEach(id => this.observe(id, false)); }
    ifElseBranchUpdateFunction(branch, build) {
      const id = active.id, before = this.branches.get(id);
      if (before?.branch === branch) return;
      if (before) for (const child of before.children) {
        const item = lazy.get(child);
        if (item) { item.source.unregisterDataChangeListener(item.listener); lazy.delete(child); }
        this.callbacks.delete(child); this.dirty.delete(child); this.lists.delete(child); this.branches.delete(child);
      }
      const start = this.nextId; build(); this.branches.set(id, { branch, children: Array.from({ length: this.nextId - start }, (_, n) => start + n) });
    }
    updateStateVarsOfChildByElmtId() {}
    static create(card) {
      if (card.item || card.section) {
        created.push(card.item?.Id ?? card.section.id);
        if (renderingList !== undefined) cardLists.add(renderingList);
      }
    }
  }
  class Observed {
    constructor(value, owner, name) { this.value = value; this.owner = owner; this.name = name; this.dependencies = new Set(); }
    get() { if (active?.owner === this.owner) this.dependencies.add(active.id); return this.value; }
    set(value) { this.value = value; this.dependencies.forEach(id => this.owner.dirty.add(id)); this.owner.watches.get(this.name)?.call(this.owner); }
    purgeDependencyOnElmtId(id) { this.dependencies.delete(id); }
    aboutToBeDeleted() {}
  }
  const component = new Proxy({}, { get: () => () => {} });
  // Independent viewport consumer for the real SDK-generated LazyForEach call.
  // It requests only its explicit window; native layout/memory are validated separately.
  const lazy = new Map();
  const lazyComponent = {
    create(id, owner, source, generate, key) {
      // The SDK reuses a declaration ID inside type groups; the creation observer
      // supplies the actual element identity for each instantiated group.
      const elementId = active?.id ?? id;
      const previous = lazy.get(elementId);
      if (previous) previous.source.unregisterDataChangeListener(previous.listener);
      const render = () => {
        const end = Math.min(source.totalCount(), window.first + window.count), values = [];
        for (let i = window.first; i < end; ++i) values.push(source.getData(i));
        owner.forEachUpdateFunction(elementId, values, generate, key, window.first);
      };
      const listener = { onDataReloaded: render };
      lazy.set(elementId, { source, listener, render }); source.registerDataChangeListener(listener); render();
    },
    pop() {}
  };
  let renderingListItem = false;
  const listItem = new Proxy({}, { get: (target, name) => name === 'create' ? (render, deep) => {
    if (deep !== false && typeof render === 'function' && !renderingListItem) { renderingListItem = true; try { render(active.id, true); } finally { renderingListItem = false; } }
  } : () => {} });
  const pe={exports:{},require:()=>({}),$r:id=>({id})};vm.runInNewContext(ts.transpileModule(fs.readFileSync(path.join(root,'entry/src/main/ets/utils/UiPalette.ets'),'utf8'),{compilerOptions:options}).outputText,pe);
  const navigation = { exports: {} };
  vm.runInNewContext(ts.transpileModule(fs.readFileSync(path.join(root, 'entry/src/main/ets/utils/Navigation.ts'), 'utf8'), { compilerOptions: options }).outputText, navigation);
  const context = { ...identity.exports, ...navigation.exports, captureSessionIdentity: require('./feature-regression.test.cjs').load('utils/Accounts.ts').captureSessionIdentity, ...catalog.exports, AppService: service, AppLock: { permit: () => true }, router: { pushUrl: value => routes.push(value) }, text: (key, ...args) => key === 'downloads' ? 'Downloads' : args[0] + ' (' + args[1] + ')', UiPalette:pe.exports.UiPalette, UiLayout: require('./ui-layout-fixture.cjs').UiLayout, ViewStackProcessor: component, __Common__: component, ViewPU: View, ObservedPropertyObjectPU: Observed, ObservedObject: { GetRawObject: value => value }, Column:component, Row: component, Flex:component, Button: button, Checkbox: component, Grid: component, GridItem: gridItem, ForEach: component, List: component, ListItem: listItem, Text: textComponent, If: component,
    HorizontalAlign:{Start:1},FlexWrap: { Wrap:1 }, TextOverflow:{Clip:2,Ellipsis:1},ButtonType:{Normal:1},FontWeight:{Medium:500},FlexAlign:{Center:1,SpaceBetween:2},TextAlign:{Start:1},HitTestMode:{None:1},Image:component, Axis: { Horizontal: 0 }, BarState: { Off: 0 }, ObservedPropertySimplePU: Observed, $r: id => ({ id }),
    Scroller: class {}, LazyForEach: lazyComponent, MediaIdentity: identity.exports.MediaIdentity, ListDataSource: mediaSourceModule.exports.ListDataSource, MediaGridDataSource: mediaSourceModule.exports.MediaGridDataSource, searchTypes: browseModule.exports.searchTypes, searchTypeChoices: browseModule.exports.searchTypeChoices,
    TextInput: component, EnterKeyType: { Search: 1 }, BrandChoice: class { constructor() {} },
    MediaCard: class { constructor(parent, params) { this.item = params.item; } },
    BrandState: class {constructor(parent,params){}}, DetailAction: class {constructor(parent,params){}}, BrandButton: class { constructor(parent, params) {} }, BrandHeading: class { constructor(parent, params) {} },
    HomeShelf: class { constructor(parent, params) { this.section = params.section; } } };
  vm.createContext(context); vm.runInContext(code + '\nthis.Probe = GridProbe;', context);
  const view = new context.Probe(undefined, {}); view.sessionClient = service.client; view.discoveryVisible = true; view.locked = false; view.initialRender();
  return { view, created, spans, service, routes, captions: () => [...captions.values()], buttons: () => [...buttonValues.values()], visible: () => [...view.lists.entries()].filter(([id]) => cardLists.has(id)).flatMap(([, keys]) => keys).map(key => key.split('|')[0]), scrollTo(first) { window.first = first; lazy.forEach(value => value.render()); }, update(items) { if ('children' in view) view.replaceChildren(items); else if (code === home) view.homeSections = items; else view.items = items; view.rerender(); } };
}
const movies = (count, prefix = 'movie') => Array.from({ length: count }, (_, n) => ({ Id: `${prefix}-${n}`, Name: `Movie ${n}`, Type: 'Movie' }));
const tests = [
  ['async movie library renders all 23 cards after an initially empty builder', () => {
    const f = fixture(current); assert.deepEqual(f.visible(), []); f.update(movies(23));
    assert.deepEqual(f.visible(), movies(23).map(i => i.Id)); assert.equal(f.created.length, 23);
  }],
  ['refresh replaces identities instead of keeping the first captured array', () => {
    const f = fixture(current); f.update(movies(23)); f.update(movies(2, 'refresh'));
    assert.deepEqual(f.visible(), ['refresh-0', 'refresh-1']);
  }],
  ['pagination appends cards and keeps existing stable IDs', () => {
    const f = fixture(current); f.update(movies(60)); f.update(movies(83));
    assert.deepEqual(f.visible(), movies(83).map(i => i.Id)); assert.equal(f.created.length, 83);
  }],
  ['empty results and account clearing remove the rendered list', () => {
    const f = fixture(current); f.update(movies(23)); f.update([]); assert.deepEqual(f.visible(), []);
    f.update(movies(1, 'account-b')); assert.deepEqual(f.visible(), ['account-b-0']);
  }],
  ['offline snapshot publication refreshes the same media builder', () => {
    const f = fixture(current); f.update(movies(23, 'cached')); assert.equal(f.visible().length, 23);
    f.update(movies(3, 'online')); assert.deepEqual(f.visible(), ['online-0', 'online-1', 'online-2']);
  }],
  ['negative control reproduces the previous by-value builder staying empty', () => {
    const f = fixture(control); f.update(movies(23)); assert.deepEqual(f.visible(), []);
    assert.equal(f.created.length, 0); assert.equal(f.view.items.length, 23);
  }]
];
tests.push(['short landscape recommendation controls occupy one complete grid row', () => {
 const f=fixture(current);f.view.tab=0;f.view.landscape=true;f.view.viewportHeight=280;f.view.viewportWidth=760;f.view.fontScale=2;f.view.rerender();assert.ok(f.spans.some(s=>s.columnStart===0&&s.columnEnd===2));f.update(movies(2));assert.equal(f.created.length,2);
}]);
tests.push(['keyboard-like portrait height changes keep recommendations in a full-span grid row', () => {
 const f=fixture(current);f.view.tab=0;f.view.viewportHeight=280;f.view.landscape=false;f.view.rerender();assert.ok(f.spans.some(s=>s.columnStart===0));
}]);
module.exports = { createGrid: window => fixture(current, window), createSearch: window => fixture(search, window), createHome: () => fixture(home), createDetail: () => fixture(detail) };
tests.push(['search grid observes editor visibility without mutating history or rebuilding visible movies', () => {
  const f = fixture(search, { first: 0, count: 3 });
  f.view.mode = 'search'; f.view.recentSearches = ['Lighthouse']; f.update(movies(12));
  const history = () => [...f.view.lists.values()].some(keys => keys.some(key => String(key).endsWith('-Lighthouse')));
  assert.equal(history(), false);
  f.view.searchExpanded = true; f.view.rerender();
  assert.equal(history(), true);
  f.view.searchExpanded = false; f.view.rerender();
  assert.equal(history(), false);
  assert.deepEqual(Array.from(f.view.recentSearches), ['Lighthouse']);
  assert.equal(f.created.length, 3);
}]);
tests.push(['a broad40000-result search creates only its visible movie window without truncating results', () => {
  const f = fixture(search, { first: 0, count: 12 }); f.view.mode = 'search'; f.view.rerender();
  const data = movies(40000); f.update(data);
  assert.equal(f.view.searchSource('Movie').totalCount(), 40000); assert.equal(f.created.length, 12);
  assert.deepEqual(f.visible().filter(id => id.startsWith('movie-')), data.slice(0, 12).map(item => item.Id));
  f.scrollTo(39988); assert.equal(f.created.length, 24);
  assert.deepEqual(f.visible().filter(id => id.startsWith('movie-')), data.slice(-12).map(item => item.Id));
}]);
tests.push(['search type sections update metadata and remove prior account and type sources', () => {
  const f = fixture(search, { first: 0, count: 3 }); f.view.mode = 'search'; f.view.rerender();
  const data = ['Movie', 'Series', 'Episode'].flatMap(Type => movies(5, Type.toLowerCase()).map(item => ({ ...item, Type })));
  f.update(data); assert.equal(f.created.length, 9);
  assert.deepEqual(['Movie', 'Series', 'Episode'].map(type => f.view.searchSource(type).totalCount()), [5, 5, 5]);
  f.update([{ ...data[0], Name: 'Changed', UserData: { Played: true } }]);
  assert.equal(f.view.searchSource('Movie').getData(0).Name, 'Changed');
  assert.deepEqual(['Movie', 'Series', 'Episode'].map(type => f.view.searchSource(type).totalCount()), [1, 0, 0]);
  f.update([]); assert.equal(f.created.length, 10);
  f.update([{ Id: 'account-b', Name: 'New account', Type: 'Series' }]);
  assert.deepEqual(f.visible().filter(id => !['Movie', 'Series', 'Episode'].includes(id)), ['account-b']);
}]);
tests.push(['search episode placement uses absolute list indices across viewport windows', () => {
  const f = fixture(search, { first: 1, count: 2 });
  f.view.mode = 'search'; f.view.viewportWidth = 760; f.view.rerender();
  f.update(movies(8, 'episode').map(item => ({ ...item, Type: 'Episode' })));
  assert.deepEqual(f.created, ['episode-1', 'episode-2']);
  assert.deepEqual(f.spans.slice(-2).map(s => [s.columnStart, s.columnEnd]), [[2, 3], [4, 5]]);
  f.scrollTo(3);
  assert.deepEqual(f.spans.slice(-2).map(s => [s.columnStart, s.columnEnd]), [[0, 1], [2, 3]]);
}]);
tests.push(['40000 cached records retain the last item while only the explicit viewport creates cards', () => {
  const f = fixture(current, { first: 0, count: 12 }), data = movies(40000);
  f.update(data); assert.equal(f.view.mediaSource.totalCount(), 40000);
  assert.deepEqual(f.visible(), data.slice(0, 12).map(item => item.Id)); assert.equal(f.created.length, 12);
  f.scrollTo(39988); assert.deepEqual(f.visible(), data.slice(39988).map(item => item.Id)); assert.equal(f.created.length, 24);
  f.scrollTo(0); f.update([...data].reverse()); assert.deepEqual(f.visible(), data.slice(-12).reverse().map(item => item.Id));
  f.update([]); assert.deepEqual(f.visible(), []); assert.equal(f.view.mediaSource.totalCount(), 0);
  f.update(movies(1, 'new-account')); assert.deepEqual(f.visible(), ['new-account-0']);
}]);
tests.push(['same movie identity republishes changed watched/metadata into a new card', () => { const f = fixture(current); const first = movies(1); f.update(first); f.update([{ ...first[0], Name: 'Changed', UserData: { Played: true } }]); assert.deepEqual(f.visible(), ['movie-0']); assert.equal(f.created.length, 2); }]);
const sections = ids => ids.map(id => ({ id, kind: 'latest', name: id, libraryId: id, items: movies(1, id) }));
tests.push(
  ['home SDK observer renders shelves from an initially empty state', () => {
    const f = fixture(home); f.update(sections(['resume', 'nextup', 'library-films']));
    assert.deepEqual(f.visible(), ['resume', 'nextup', 'library-films']);
  }],
  ['home SDK observer rebinds identical shelves after a new load without duplicating visible rows', () => {
    const f = fixture(home); f.update(sections(['resume', 'library-a']));
    f.update(sections(['resume', 'library-a']));
    assert.deepEqual(f.created, ['resume', 'library-a']);
    ++f.view.generation; f.view.rerender();
    assert.deepEqual(f.visible(), ['resume', 'library-a']);
    assert.deepEqual(f.created, ['resume', 'library-a', 'resume', 'library-a']);
  }],
  ['home SDK observer replaces refreshed shelves and removes empty ones', () => {
    const f = fixture(home); f.update(sections(['library-a', 'library-b'])); f.update(sections(['library-b', 'library-c']));
    assert.deepEqual(f.visible(), ['library-b', 'library-c']);
  }],
  ['home SDK observer removes shelves on logout and accepts an offline publication', () => {
    const f = fixture(home); f.update(sections(['private-a'])); f.update([]); assert.deepEqual(f.visible(), []);
    f.update(sections(['cached-b'])); assert.deepEqual(f.visible(), ['cached-b']);
  }]
);
const seasons = (count, prefix = 'season') => movies(count, prefix).map((item, n) => ({ ...item, Type: 'Season', IndexNumber: n }));
tests.push(
  ['detail SDK observer publishes async seasons from initially empty children', () => {
    const f = fixture(detail); f.update(seasons(3)); assert.equal(f.visible().length, 3); assert.equal(f.created.length, 3);
  }],
  ['detail SDK observer replaces refreshed seasons and removes hidden child lists', () => {
    const f = fixture(detail); f.update(seasons(2)); f.update(seasons(1, 'new')); assert.equal(f.visible().length, 1); assert.match(f.visible()[0], /new/);
    f.update([]); assert.deepEqual(f.visible(), []);
  }],
  ['detail SDK observer updates episode children after season selection', () => {
    const f = fixture(detail); f.view.item = { Id: 'selected', Type: 'Season' };
    const episodes = movies(2, 'episode').map((item, i) => ({ ...item, Type: 'Episode', SeasonId: 'selected', CanDownload: i === 0 }));
    f.update(episodes);
    assert.deepEqual(Array.from(f.view.downloadableEpisodes(), row => row.Id), [episodes[0].Id]);
    assert.equal(f.visible().length, 2); assert.match(f.visible()[0], /episode/); f.update([]); assert.deepEqual(f.visible(), []);
  }]
);
tests.push(['season SDK observer reloads only the requested episode window and drops cleared rows', () => {
  const f = fixture(detail, { first: 0, count: 4 });
  f.view.item = { Id: 'selected', Type: 'Season' };
  const episodes = movies(240, 'episode').map(item => ({ ...item, Type: 'Episode', SeasonId: 'selected' }));
  f.update(episodes);
  assert.equal(f.created.length, 4);
  f.scrollTo(237);
  assert.deepEqual(f.visible().map(key => key.split(':')[0]), ['episode-237', 'episode-238', 'episode-239']);
  const before = f.visible();
  f.update(episodes.map(item => ({ ...item, Overview: 'Refreshed' })));
  assert.notDeepEqual(f.visible(), before);
  assert.equal(f.created.length, 10);
  f.update([]);
  assert.deepEqual(f.visible(), []);
}]);
tests.push(['detail refresh with the same identity updates played status and poster tag', () => {
  const f = fixture(detail); const before = seasons(1); f.update(before); const first = f.visible()[0];
  f.update(before.map(item => ({ ...item, UserData: { Played: true }, ImageTags: { Primary: 'new-tag' } })));
  assert.notEqual(f.visible()[0], first); assert.match(f.visible()[0], /true:new-tag/); assert.equal(f.created.length, 2);
}]);
tests.push(['Home task caption and accessibility update through SDK dirty observers without rebuilding the page', () => {
  const f = fixture(home); f.view.homeDownloadCount = 4; f.view.rerender();
  assert.ok(f.captions().includes('Downloads (4)')); assert.ok(f.buttons().some(b => b.accessibilityText === 'Downloads (4)'));
  f.view.homeDownloadCount = 3; f.view.rerender();
  assert.ok(f.captions().includes('Downloads (3)')); assert.ok(!f.captions().includes('Downloads (4)'));
  assert.ok(f.buttons().some(b => b.accessibilityText === 'Downloads (3)'));
  f.view.homeDownloadCount = 0; f.view.rerender(); assert.ok(!f.captions().some(v => typeof v === 'string' && v.startsWith('Downloads (')));
}]);
tests.push(['Home current-account click is rebound even when two accounts have the same count', () => {
  const f = fixture(home); f.view.homeDownloadCount = 2; f.view.rerender();
  const old = f.buttons().find(b => b.accessibilityText === 'Downloads (2)').onClick;
  old(); assert.equal(f.routes.length, 1);
  f.service.client = { session: { userId: 'b' } }; f.view.sessionClient = f.service.client; ++f.view.homeDownloadRevision; f.view.rerender();
  old(); assert.equal(f.routes.length, 1);
  const current = f.buttons().find(b => b.accessibilityText === 'Downloads (2)').onClick;
  assert.notEqual(current, old); current(); assert.equal(f.routes.length, 2); assert.equal(f.routes.at(-1).url, 'pages/Downloads');
}]);
if (require.main === module) {
  for (const [name, test] of tests) { test(); console.log('PASS ' + name); }
  console.log(`${tests.length} library grid regressions passed. Actual SDK builder transform; observer/diff fixtures do not prove device pixels or native layout.`);
}
