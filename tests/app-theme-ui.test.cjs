// Actual ArkUI compilation and callbacks; native geometry/system color events remain separate.
const assert = require('node:assert/strict');
const ui = require('./brand-forms.test.cjs');
const f = require('./theme-contract-fixture.cjs');
const golden = require('./fixtures/theme-contract.json');
const tests = [], test = (name, run) => tests.push([name, run]);
const tick = () => new Promise(setImmediate);
const themes = ['system', 'light', 'dark'];
function palette(light) { f.palette(false); return f.h.load('utils/UiPalette.ets').uiPalette(undefined, light); }
function settings(extra = {}, scale = 1) { const r = ui.render('Settings', { deviceVisible: true, ...extra }, scale); r.view.ownerClient = r.AppService.client; return r; }
function selector(r) { return ui.flat(r.roots).find(n => n.type === 'Select' && n.args[0][0]?.value === 'appearance_theme_system'); }
for (const name of ['Accounts', 'Actor', 'CaptionSettings', 'Collection', 'Detail', 'Downloads', 'Favorites', 'Index', 'Player', 'Settings', 'CompactDialog']) {
  for (const light of [false, true]) test(`${name} scopes native widgets to resolved ${light ? 'light' : 'dark'} mode`, () => {
    const r = ui.render(name, { ...f.props[name], palette: palette(light) });
    assert.equal(r.roots.length, 1); assert.equal(r.roots[0].type, 'WithTheme');
    assert.deepEqual(JSON.parse(JSON.stringify(r.roots[0].args)), [{ colorMode: light ? 1 : 2 }]);
    assert.ok(r.roots[0].children.length > 0);
  });
}
for (const amoled of [false, true]) for (const dynamic of [false, true]) for (const scale of [1, 2]) {
  test(`new theme setting keeps the shipped choice color contract ${amoled}/${dynamic}/${scale}`, () => {
    const p = f.palette(dynamic), r = settings({ palette: p, amoled }, scale);
    const group = ui.flat(r.roots).find(n => n.attrs.id?.[0] === 'appearanceThemeSetting'); assert.ok(group);
    const control = golden.cases.find(c => c.name === 'BrandChoice' && c.amoled === amoled && c.dynamic === dynamic && c.scale === scale).tree;
    const muted = control.find(n => n.type === 'Text').colors.fontColor;
    assert.deepEqual(f.colors(ui.flat([group])), [{ type: 'Column', colors: {} }, ...control, { type: 'Text', colors: { fontColor: muted } }]);
    assert.deepEqual(JSON.parse(JSON.stringify(selector(r).args[0])), themes.map(x => ({ value: 'appearance_theme_' + x })));
  });
}
for (let index = 0; index < 3; index++) test('actual picker callback persists ' + themes[index] + ' without losing flags', async () => {
  const r = settings({ appearance: { amoled: true, extraInfo: true, dynamicColors: false } });
  assert.equal(selector(r).attrs.selected[0], 2, 'legacy dark default');
  selector(r).attrs.onSelect[0](index); await tick();
  assert.deepEqual(r.events.find(e => e[0] === 'appearanceSave')[1], { amoled: true, extraInfo: true, dynamicColors: false, theme: themes[index] });
  assert.equal(r.view.appearance.theme, themes[index]); assert.equal(r.view.appearanceMessage, 'appearance_saved');
});
test('other appearance toggles preserve an explicit theme choice', async () => {
  const r = settings({ appearance: { amoled: false, extraInfo: false, dynamicColors: true, theme: 'light' } });
  const box = ui.flat(r.roots).find(n => n.type === 'Checkbox' && n.attrs.accessibilityText?.[0] === 'app.string.appearance_amoled');
  await box.attrs.onChange[0](true);
  assert.deepEqual(r.events.find(e => e[0] === 'appearanceSave')[1], { amoled: true, extraInfo: false, dynamicColors: true, theme: 'light' });
});
test('busy and invalid selections cannot save a new theme', async () => {
  const r = settings({ appearanceBusy: true }); assert.equal(selector(r).attrs.enabled[0], false);
  selector(r).attrs.onSelect[0](1); await tick(); assert.equal(r.events.some(e => e[0] === 'appearanceSave'), false);
  const available = settings(); for (const index of [-1, 3, NaN, .5]) selector(available).attrs.onSelect[0](index);
  await tick(); assert.equal(available.events.some(e => e[0] === 'appearanceSave'), false);
});
test('failed theme save retains confirmed selection and exposes failure', async () => {
  const r = settings({ appearanceStore: { async save() { throw Error('appearance_save_failed'); } } });
  selector(r).attrs.onSelect[0](1); await tick(); assert.equal(r.view.appearance.theme, undefined);
  assert.equal(r.view.appearanceMessage, 'appearance_save_failed');
});
// Native light screenshots exposed the SDK white checkmark on pale selected controls.
// Render every consumer; the expected ink and original dark SDK resource are independent.
for (const [name, builder] of [['SettingsToggle', ''], ['Settings', ''], ['CaptionSettings', ''],
  ['Actor', 'filtersPanel'], ['Favorites', 'grid'], ['Index', 'actorFilters'],
  ['Player', 'mediaOptions'], ['Detail', 'childrenPanel']]) {
  for (const light of [false, true]) test(`${name} checkbox marks retain selected-surface contrast in ${light ? 'light' : 'dark'}`, () => {
    const p = palette(light), extra = name === 'SettingsToggle' ? { label: 'Toggle', selected: true }
      : name === 'Favorites' ? { selection: true, visibleItems: [{ Id: 'episode', Name: 'Episode', Type: 'Episode' }] }
      : name === 'Detail' ? { selectingEpisodes: true, children: [{ Id: 'episode', Name: 'Episode', Type: 'Episode', CanDownload: true }] } : {};
    const r = ui.render(name, { ...f.props[name], palette: p, ...extra });
    if (builder) r.view[builder]();
    const nodes = ui.flat(r.roots).filter(n => n.type === 'Checkbox');
    assert.ok(nodes.length > 0, name + ' must render real checkbox consumers');
    for (const node of nodes) {
      const ink = node.attrs.mark?.[0]?.strokeColor;
      if (light) assert.equal(ink, '#17303D');
      else assert.equal(ink.id, 'sys.color.ohos_id_color_foreground_contrary');
    }
  });
}
for (const light of [false, true]) test(`night-mode switch indicator retains contrast in ${light ? 'light' : 'dark'}`, () => {
  const r = ui.render('Player', { ...f.props.Player, palette: palette(light), night: true });
  r.view.displayOptions();
  const control = ui.flat(r.roots).find(n => n.type === 'Toggle'); assert.ok(control);
  assert.equal(control.args[0].isOn, true);
  const ink = control.attrs.switchPointColor?.[0];
  if (light) assert.equal(ink, '#17303D');
  else assert.equal(ink.id, 'sys.color.ohos_id_color_foreground_contrary');
});
for (const light of [false, true]) test(`immersive video title has a readable ${light ? 'light' : 'dark'} header surface`, () => {
  const route = { item: { Id: 'movie', Name: 'Video title', Type: 'Movie' }, sources: [], offline: false };
  const r = ui.render('Player', { palette: palette(light), route, immersive: true, controlsVisible: true, night: true });
  const nodes = ui.flat(r.roots), header = nodes.find(n => n.type === 'Row' && n.children.some(x => x.type === 'Text' && x.args[0] === 'Video title'));
  assert.ok(header); const title = header.children.find(n => n.type === 'Text');
  assert.equal(header.attrs.backgroundColor[0], light ? '#F4F8FA' : '#B30D1924');
  assert.equal(title.attrs.fontColor[0], light ? '#17303D' : '#F2F3FA');
  assert.equal(nodes.find(n => n.attrs.id?.[0] === 'playbackFrameCover').attrs.backgroundColor[0], '#000000');
});
function themedDialog(light) {
  const p = palette(light), contents = [], native = [];
  const platform = { context: { getPromptAction: () => ({ async openCustomDialog() {}, async closeCustomDialog() {}, showToast() {} }) },
    ComponentContent: class { constructor(context, builder, data) { this.data = data; contents.push(this); builder(data); } dispose() {} },
    AlertDialog: { show(options) { native.push(options); } }, setTimeout: () => 1, observeOptions() {} };
  const r = ui.render('CompactDialog', { ...f.props.CompactDialog, palette: p, dialogPlatform: platform });
  const actions = [{ value: 'Cancel', defaultFocus: true, fontColor: p.accent, action() {} },
    { value: 'Confirm', fontColor: p.danger, action() {} }];
  r.showBrandDialog(() => platform.context, { title: 'Themed', message: 'Long message', backgroundColor: p.raised, buttons: actions }, 360, 800);
  assert.equal(native.length, 0); assert.equal(contents.length, 1); assert.equal(contents[0].data.height, 440);
  assert.equal(contents[0].data.actions, actions, 'callbacks and action ownership must be retained');
  return { ...r, p, dialog: r.childViews.find(v => v.data === contents[0].data) };
}
for (const light of [false, true]) test(`tall branded confirmation uses the scoped ${light ? 'light' : 'dark'} component`, () => {
  const r = themedDialog(light), outer = ui.flat(r.roots).findLast(n => n.attrs.id?.[0] === 'CineIsleCompactDialog');
  assert.ok(r.dialog); assert.equal(outer.attrs.height[0], 396);
  assert.deepEqual(JSON.parse(JSON.stringify(outer.attrs.constraintSize[0])), { maxWidth: '100%', maxHeight: '90%' });
  const title = ui.flat([outer]).find(n => n.type === 'Text' && n.args[0] === 'Themed');
  assert.equal(title.attrs.fontColor[0], light ? '#17303D' : '#F2F3FA');
  const button = ui.flat([outer]).find(n => n.type === 'Button' && n.attrs.accessibilityText?.[0] === 'Cancel');
  const caption = ui.flat([button]).find(n => n.type === 'Text');
  assert.equal(caption.attrs.fontColor[0], light ? '#17303D' : '#F2F3FA');
});
test('an open light confirmation retains its destructive action after a dark palette update', () => {
  const r = themedDialog(true); Object.assign(r.p, palette(false)); r.dialog.initialRender();
  const outer = ui.flat(r.roots).findLast(n => n.attrs.id?.[0] === 'CineIsleCompactDialog');
  const button = ui.flat([outer]).find(n => n.type === 'Button' && n.attrs.accessibilityText?.[0] === 'Confirm');
  const color = ui.flat([button]).find(n => n.type === 'Text').attrs.fontColor[0];
  assert.equal(typeof color === 'string' ? color : color.id, 'app.color.brand_danger');
});
(async () => { for (const [name, run] of tests) { await run(); console.log('PASS ' + name); } console.log(`${tests.length} app theme UI regressions passed. Native menus, OS changes, screenshots and all device layouts remain separate acceptance.`); })().catch(error => { console.error(error); process.exitCode = 1; });
