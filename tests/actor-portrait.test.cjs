// SDK-generated Actor and CachedImage, actual account cache and transport, synthetic HTTP and image APIs.
const f = require('./poster-profiles-fixture.cjs');
const { assert, A, h, p, response, page } = f;
const { CatalogPeople } = h.load('utils/CatalogPeople.ts');
const { decodePoster } = h.load('service/PosterBitmap.ets');
const network = h.load('utils/NetworkOptions.ts');
const tests = [], test = (name, action) => tests.push({ name, action });
const person = { Id: 'person', Type: 'Person', Name: 'Artist', Overview: 'Biography' };
const work = (tag, Id = 'work') => ({ Id, Type: 'Movie', Name: Id,
  People: [{ Id: 'person', Type: 'Actor', Name: 'Cast name', PrimaryImageTag: tag }] });
const photo = () => ({ responseCode: 200, result: f.jpeg() });
function form(options = {}) {
  network.NetworkPolicy.publish(new network.NetworkOptions());
  const client = f.client(); A.posters = f.cache();
  const items = options.items ?? [work('cast-tag')];
  A.snapshot = h.snapshot(items); A.experience.update(s => { s.offline = !!options.offline; });
  f.provider(url => {
    if (url.pathname.endsWith('/Images/Primary')) return photo();
    if (url.pathname.endsWith('/Items/person')) return response({ ...person, ImageTags: options.tags });
    return response(page(options.remote ?? items));
  });
  return f.trace().call('ui-render', () => f.ui().render('Actor', {
    appService: A, client, person: { Id: 'person', Name: 'Artist' }, networkOptionsModule: network,
    posterDecode: decodePoster, viewportWidth: options.width ?? 360, viewportHeight: options.height ?? 740
  }, options.scale ?? 1));
}
function redraw(ui) {
  ui.roots.length = 0; ui.events.length = 0; ui.childViews.length = 0; ui.view.initialRender();
  return ui.childViews.filter(v => typeof v.visibleArea === 'function' && v.imageId === 'person');
}
function portrait(ui) {
  const views = redraw(ui); assert.equal(views.length, 1);
  const nodes = f.ui().flat(ui.roots), images = nodes.filter(n => n.type === 'Image' && n.attrs.onVisibleAreaChange);
  assert.equal(images.length, 1);
  const view = views[0], image = images[0];
  view.aboutToAppear();
  return { view, image, show: image.attrs.onVisibleAreaChange[1], nodes };
}
const imageCalls = () => f.requests().filter(r => r.url.pathname.includes('/Images/'));
for (const [name, tags, expected] of [
  ['primary', { Primary: 'detail-tag' }, 'detail-tag'], ['no map', undefined, 'cast-tag'],
  ['null map', null, 'cast-tag'], ['empty map', {}, 'cast-tag'], ['other image only', { Thumb: 'thumb' }, null],
  ['blank primary', { Primary: '' }, null]
]) test('actual portrait request with ' + name, async check => {
  const ui = form({ tags }); await ui.view.refresh();
  const entry = portrait(ui); assert.equal(imageCalls().length, 0);
  await f.load(entry);
  const calls = imageCalls(), width = entry.view.bitmap?.width;
  entry.view.aboutToDisappear(); await f.settle();
  check(() => {
    assert.equal(calls.length, 1);
    const url = calls[0].url;
    assert.equal(url.pathname, '/jellyfin/Items/person/Images/Primary');
    assert.equal(url.searchParams.get('tag'), expected); assert.equal(url.searchParams.get('maxWidth'), '480');
    assert.equal(url.searchParams.has('api_key'), false); assert.equal(width, 480);
    assert.equal(p.imageState.bitmapReleases, 1); assert.equal(p.imageState.sourceReleases, 1);
  });
});
for (const [width, height, scale] of [
  [320, 720, 1], [440, 744, 1], [599, 720, 2], [599, 340, 1],
  [600, 320, 1], [600, 340, 2], [760, 320, 2]
]) {
  test('portrait in scrolling profile at ' + [width, height, scale].join('/'), async check => {
    const ui = form({ width, height, scale }); await ui.view.refresh();
    const entry = portrait(ui), wide = width >= 600, { flat, button } = f.ui();
    const frame = entry.nodes.find(n => n.type === 'Column' && n.attrs.aspectRatio);
    const inside = type => entry.nodes.some(n => n.type === type && flat(n.children).includes(entry.image));
    const more = button(ui, 'actor_overview_expand'); more.attrs.onClick[0]();
    entry.view.aboutToDisappear();
    check(() => {
      assert.ok(flat(frame.children).includes(entry.image));
      assert.equal(frame.attrs.alignSelf?.[0], wide ? ui.ItemAlign.Start : ui.ItemAlign.Center);
      assert.equal(frame.attrs.width[0], wide ? 176 : 220);
      assert.equal(frame.attrs.constraintSize[0].maxWidth, '100%');
      assert.equal(frame.attrs.aspectRatio[0], wide ? 176 / 274 : 220 / 345);
      assert.ok(inside('List')); assert.equal(inside('Row'), wide);
      assert.equal(entry.image.attrs.accessibilityText[0], 'Artist');
      assert.equal(entry.image.attrs.accessibilityLevel[0], 'yes');
      assert.equal(entry.image.attrs.alt[0], 'app.media.nav_user_active');
      assert.ok(ui.view.overviewExpanded); assert.equal(imageCalls().length, 0);
    });
  });
}
test('person detail without any cast records still targets untagged primary', async check => {
  const ui = form({ items: [] }); await ui.view.refresh();
  const entry = portrait(ui); await f.load(entry); entry.view.aboutToDisappear();
  check(() => {
    assert.equal(ui.view.profile, undefined); assert.equal(imageCalls().length, 1);
    assert.equal(imageCalls()[0].url.searchParams.get('tag'), null);
  });
});
test('canonical offline actor replaces an outdated work tag and disappears after removal', async check => {
  const items = [work('old'), work('latest', 'next')], ui = form({ offline: true, items });
  const people = new CatalogPeople();
  items.forEach((item, i) => people.applyPage([{ item, signature: (i ? 'b' : 'a').repeat(64) }]));
  A.snapshot.personCache = people.snapshot(['work', 'next']); await ui.view.refresh();
  const entry = portrait(ui); entry.view.aboutToDisappear(); ui.view.onPageHide();
  people.remove('person'); A.snapshot.personCache = people.snapshot(['work', 'next']); ui.view.onPageShow();
  const left = redraw(ui);
  check(() => { assert.equal(entry.view.tag, 'latest'); assert.equal(left.length, 0); assert.equal(f.requests().length, 0); });
});
for (const scenario of ['list', 'detail', 'miss', 'other account', 'different tag']) {
  test('cold offline cache ' + scenario, async check => {
    const ui = form({ offline: true, items: [work(scenario === 'different tag' ? 'new-tag' : 'person-tag')] });
    if (scenario !== 'miss') {
      A.experience.update(s => { s.offline = false; });
      if (scenario === 'detail') {
        await ui.view.refresh(); const full = portrait(ui); await f.load(full); full.view.aboutToDisappear();
      } else {
        await f.load(f.producer('actor'));
      }
      assert.equal((await A.posters.usage()).files, 1);
      A.experience.update(s => { s.offline = true; });
    }
    if (scenario === 'other account') {
      const previous = A.client.session.userId;
      h.activate('other'); assert.notEqual(A.client.session.userId, previous);
      ui.view.client = A.client; A.snapshot = h.snapshot([work('person-tag')]); A.experience.update(s => { s.offline = true; });
    }
    const before = f.requests().length;
    A.posters = f.cache(); const widths = [], request = A.posters.request.bind(A.posters);
    A.posters.request = (account, target, ...rest) => { widths.push(target.width); return request(account, target, ...rest); };
    await ui.view.refresh(); const entry = portrait(ui); await f.load(entry); await f.settle();
    const loaded = !!entry.view.bitmap;
    if (!loaded) assert.equal(entry.view.source, entry.view.placeholder);
    entry.view.aboutToDisappear();
    check(() => {
      assert.equal(f.requests().length, before);
      assert.deepEqual(widths, scenario === 'detail' ? [480] : [480, 160]);
      assert.equal(loaded, ['list', 'detail'].includes(scenario));
    });
  });
}
test('ordinary cached image does not retry a missing thumbnail', async check => {
  form({ offline: true }); const calls = [], request = A.posters.request.bind(A.posters);
  A.posters.request = (account, target, ...rest) => { calls.push(target.width); return request(account, target, ...rest); };
  const entry = f.producer('default'); await f.load(entry);
  check(() => { assert.deepEqual(calls, [480]); assert.equal(entry.view.bitmap, undefined); assert.equal(f.requests().length, 0); });
});
for (const [name, invalid] of [['wrong id', { Id: 'other' }], ['wrong type', { Type: 'Movie' }],
  ['array', { ImageTags: [] }], ['non-string primary', { ImageTags: { Primary: 1 } }]]) {
  test('invalid portrait response ' + name, async check => {
    const ui = form(); f.provider(() => response({ ...person, ...invalid })); await ui.view.refresh();
    const left = redraw(ui);
    check(() => { assert.ok(ui.view.readFailed); assert.equal(left.length, 0); assert.equal(ui.view.overview, ''); });
  });
}
for (const status of [403, 404, 503]) test('prior portrait and recovery on HTTP ' + status, async check => {
  const ui = form({ tags: { Primary: 'before' } }); await ui.view.refresh();
  assert.equal(redraw(ui)[0].tag, 'before');
  f.provider(() => response({}, status)); await ui.view.refresh();
  const left = redraw(ui);
  f.provider(() => response({ ...person, ImageTags: { Primary: 'after' } })); await ui.view.refresh();
  const latest = redraw(ui);
  check(() => {
    assert.deepEqual(left.map(v => v.tag), status === 503 ? ['before'] : []);
    assert.deepEqual(latest.map(v => v.tag), ['after']);
  });
});
for (const first of ['detail', 'credits']) test('image selection when first response is ' + first, async check => {
  const ui = form({ items: [] }), bio = h.deferred(), credits = h.deferred();
  f.provider(url => url.pathname.endsWith('/Items/person') ? bio.promise : credits.promise);
  const load = ui.view.refresh(); await f.settle();
  const detail = () => bio.resolve(response({ ...person, ImageTags: { Primary: 'main' } }));
  const list = () => credits.resolve(response(page([work('cast-tag')])));
  (first === 'detail' ? detail : list)(); await f.settle();
  const initial = redraw(ui).map(v => v.tag);
  (first === 'detail' ? list : detail)(); await load;
  const final = redraw(ui).map(v => v.tag);
  check(() => { assert.deepEqual(initial, [first === 'detail' ? 'main' : 'cast-tag']); assert.deepEqual(final, ['main']); });
});
test('a late detail response cannot replace the newer portrait', async check => {
  const ui = form(), pending = h.deferred(); f.provider(() => pending.promise);
  const first = ui.view.refresh(); await f.settle();
  f.provider(() => response({ ...person, ImageTags: { Primary: 'now' } })); await ui.view.refresh();
  pending.resolve(response({ ...person, ImageTags: { Primary: 'late' } })); await first;
  const views = redraw(ui); check(() => assert.deepEqual(views.map(v => v.tag), ['now']));
});
for (const reason of ['hidden', 'lock', 'account', 'replaced']) test('late bitmap is released after ' + reason, async check => {
  const ui = form(), gate = h.deferred(); await ui.view.refresh();
  const entry = portrait(ui); p.imageState.defer = gate.promise;
  try {
    await f.load(entry); assert.equal(p.imageState.decoded.length, 1);
    if (reason === 'hidden') { ui.view.onPageHide(); entry.show(false); }
    if (reason === 'lock') { ui.view.locked = true; ui.view.lockChanged(); entry.view.locked = true; entry.view.lockChanged(); }
    if (reason === 'account') h.activate('other');
    if (reason === 'replaced') { entry.view.tag = 'changed'; entry.view.reload(); }
    gate.resolve(); await f.settle(); await A.posters.usage(); await f.settle();
    if (reason !== 'replaced') assert.equal(redraw(ui).length, 0);
    const loaded = !!entry.view.bitmap, releases = p.imageState.bitmapReleases;
    check(() => { assert.equal(loaded, reason === 'replaced'); assert.equal(releases, 1); });
  } finally { gate.resolve(); entry.view.aboutToDisappear(); }
});
for (const scenario of ['list', 'detail', 'miss', 'other tag']) {
  test('automatic offline portrait ' + scenario, async check => {
    const ui = form({ items: [work(scenario === 'other tag' ? 'changed' : 'person-tag')] });
    if (scenario === 'detail') {
      await ui.view.refresh();
      const full = portrait(ui); await f.load(full); full.view.aboutToDisappear();
    } else if (scenario !== 'miss') {
      await f.load(f.producer('actor'));
    }
    const before = f.requests().length;
    const previous = network.NetworkPolicy.networkAvailable;
    try {
      A.posters = f.cache();
      network.NetworkPolicy.networkAvailable = () => false;
      await ui.view.refresh();
      const entry = portrait(ui); await f.load(entry); await f.settle();
      const loaded = !!entry.view.bitmap;
      entry.view.aboutToDisappear();
      check(() => {
        assert.equal(f.requests().length, before);
        assert.equal(loaded, scenario === 'list' || scenario === 'detail');
        assert.equal(A.experience.snapshot().offline, false);
      });
    } finally { network.NetworkPolicy.networkAvailable = previous; }
  });
}
if (require.main === module) f.run(tests).catch(error => { console.error(error); process.exitCode = 1; });
module.exports = tests;
