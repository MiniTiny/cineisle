// Original pages/services and real isolated files; resource and native APIs use explicit fixtures.
const assert = require('node:assert/strict'), fs = require('node:fs'), path = require('node:path');
const h = require('./feature-regression.test.cjs');
const { AppService: A } = h.load('service/AppService.ets'), data = h.load('service/DetailData.ets');
const { Detail } = h.load('pages/Detail.ets'), { Downloads } = h.load('pages/Downloads.ets');
const strings = h.load('utils/Strings.ets');
const tests = [], test = (name, run) => tests.push([name, run]);
// Independent wording requirements: identify a local media file, never assert a next-episode/autoplay action.
const packs = {
  base: [/本地媒体文件/, /下一集|连播已停止/], bg_BG: [/медиен файл/i, /Следващият|възпроизвеждане спря/i],
  cs_CZ: [/mediální soubor/i, /Další epizoda|bylo zastaveno/i], de_DE: [/Mediendatei/i, /nächste Folge|angehalten/i],
  en_US: [/local media file/i, /next episode|autoplay has stopped/i],
  es_419: [/archivo multimedia local/i, /siguiente episodio|se ha detenido/i],
  es_ES: [/archivo multimedia local/i, /siguiente episodio|se ha detenido/i],
  es_MX: [/archivo multimedia local/i, /siguiente episodio|se ha detenido/i],
  fr_FR: [/fichier multimédia local/i, /épisode suivant|s’est arrêtée/i], he_IL: [/קובץ המדיה המקומי/, /הפרק הבא|הופסקה/],
  hu_HU: [/helyi médiafájl/i, /következő epizód|lejátszás leállt/i], it_IT: [/file multimediale locale/i, /episodio successivo|si è interrotta/i],
  ko_KR: [/로컬 미디어 파일/, /다음 에피소드|재생을 중지/], nl_NL: [/lokale mediabestand/i, /volgende aflevering|afspelen is gestopt/i],
  pl_PL: [/plik multimedialny/i, /Następny odcinek|zostało zatrzymane/i], pt_BR: [/arquivo de mídia local/i, /próximo episódio|foi interrompida/i],
  pt_PT: [/ficheiro multimédia local/i, /próximo episódio|foi interrompida/i], ro_RO: [/Fișierul media local/i, /Episodul următor|s-a oprit/i],
  ru_RU: [/медиафайл/i, /Следующий эпизод|воспроизведение.*остановлено/i], sk_SK: [/mediálny súbor/i, /Nasledujúca epizóda|sa zastavilo/i],
  sl_SI: [/predstavnostna datoteka/i, /Naslednja epizoda|se je ustavilo/i], sv_SE: [/lokala mediefilen/i, /Nästa avsnitt|har stoppats/i],
  uk_UA: [/медіафайл/i, /Наступний епізод|зупинено/i], vi_VN: [/Tệp phương tiện cục bộ/i, /Tập tiếp theo|Đã dừng/i],
  yue: [/local media file/i, /next episode|autoplay has stopped/i], zh_TW: [/本機媒體檔案/, /下一集|連播已停止/]
};
function resources(locale) {
  return new Map(JSON.parse(fs.readFileSync(path.join(__dirname, '../entry/src/main/resources', locale, 'element/string.json'))).string.map(r => [r.name, r.value]));
}
function language(locale) {
  const map = resources(locale); strings.initializeStrings({ getStringByNameSync: name => map.get(name) ?? name }); return map;
}
function setup(type = 'Episode') {
  h.reset(); const client = h.activate(); let requests = 0;
  client.detail = client.playbackInfo = client.episodePage = async () => { requests++; throw Error('unexpected-network'); };
  const item = { Id: 'media', Name: 'Controlled media', Type: type, PlayAccess: 'Full',
    MediaSources: ['A', 'B'].map(Id => ({ Id, Name: Id, Container: 'mp4' })),
    ...(type === 'Episode' ? { SeriesId: 'series', SeasonId: 'season', ParentIndexNumber: 1, IndexNumber: 1 } : {}) };
  A.downloads = ['A', 'B'].map((version, i) => {
    const fileId = String(i + 1).padStart(32, '0'), file = path.join(A.local.directory, 'download-' + fileId + '.mp4');
    fs.writeFileSync(file, 'controlled media ' + version);
    return { id: item.Id, item: structuredClone(item), fileId, path: file, state: 'complete', progress: 1, mediaSourceId: version, sourceName: version };
  });
  A.local.saveDownloads(A.downloads); A.experience.update(s => { s.offline = true; });
  return { client, item, selected: A.downloads[1], sibling: A.downloads[0], requests: () => requests };
}
async function detail(f) {
  h.setRoute(data.downloadDetailRoute(f.selected)); const p = new Detail(); p.locked = false; await p.aboutToAppear(); assert.equal(p.loaded, true); return p;
}
async function capture(run) {
  const router = h.platform.get('@ohos.router'), original = router.pushUrl, routes = []; router.pushUrl = async r => routes.push(r);
  try { await run(); } finally { router.pushUrl = original; } return routes;
}
for (const [locale, [file, misleading]] of Object.entries(packs)) test(locale + ' current Movie/Episode missing file/version shows availability without claiming autoplay stopped', async () => {
  for (const type of ['Movie', 'Episode']) for (const fault of ['file', 'record']) {
    const f = setup(type), p = await detail(f);
    if (fault === 'file') fs.unlinkSync(f.selected.path); else await A.removeDownload(f.selected);
    const map = language(locale); assert.match(map.get('next_not_downloaded'), file); assert.doesNotMatch(map.get('next_not_downloaded'), misleading);
    const routes = await capture(() => p.play()); assert.equal(routes.length, 0); assert.equal(p.message, map.get('next_not_downloaded'));
    assert.equal(p.busy, false); assert.equal(f.requests(), 0); assert.equal(fs.readFileSync(f.sibling.path, 'utf8'), 'controlled media A');
    await assert.rejects(A.detailPlayback(p.item, '', true, false, f.selected.path), e => e.message === 'next_not_downloaded');
    p.onPageHide();
  }
});
for (const locale of ['base', 'en_US', 'sv_SE']) {
  test(locale + ' original Downloads playback exposes generic missing-file feedback', async () => {
    const f = setup('Movie'); const p = new Downloads(); p.locked = false; p.aboutToAppear(); p.onPageShow();
    try { fs.unlinkSync(f.selected.path); const map = language(locale);
      assert.equal((await capture(() => p.play(f.selected))).length, 0); assert.equal(p.message, map.get('next_not_downloaded')); assert.equal(f.requests(), 0);
    } finally { p.onPageHide(); }
  });
  test(locale + ' original home quick-play reports current-file availability without making a queue claim', async () => {
    const f = setup('Movie'); for (const record of A.downloads) fs.unlinkSync(record.path); const map = language(locale);
    const { view: p } = require('./brand-forms.test.cjs').render('Index', { appService: A, strings, usingCache: true, router: h.platform.get('@ohos.router') });
    assert.equal((await capture(() => p.quickPlay(f.item))).length, 0); assert.equal(p.message, map.get('next_not_downloaded')); assert.equal(f.requests(), 0);
  });
}
test('explicit source remains exact and wrong-account/permission identities remain separate', async () => {
  const f = setup(); fs.unlinkSync(f.selected.path); language('en_US');
  await assert.rejects(A.playback(f.item, 'B', true), e => e.message === 'next_not_downloaded');
  assert.equal((await A.playback(f.item, 'A', true)).filePath, f.sibling.path);
  f.sibling.item.PlayAccess = 'None'; assert.throws(() => A.downloadPlayback(f.sibling), e => e.message === 'play_not_allowed');
  await assert.rejects(A.playback({ ...f.item, PlayAccess: 'None' }, 'B', true), e => e.message === 'play_not_allowed');
  h.activate('other'); assert.throws(() => A.downloadPlayback(f.selected), e => e.message === 'login_required'); assert.equal(f.requests(), 0);
});
test('all existing resource keys stay complete and partial Cantonese retains its English fallback', () => {
  const root = path.join(__dirname, '../entry/src/main/resources'), dirs = fs.readdirSync(root).filter(d => fs.existsSync(path.join(root, d, 'element/string.json'))).sort();
  assert.deepEqual(dirs, Object.keys(packs).sort()); const base = [...resources('base').keys()].sort();
  for (const locale of dirs) { const map = resources(locale); assert.deepEqual([...map.keys()].sort(), base); assert.ok(map.get('next_not_downloaded').trim()); assert.ok(!/%[dsf]/.test(map.get('next_not_downloaded'))); }
  assert.equal(resources('yue').get('next_not_downloaded'), resources('en_US').get('next_not_downloaded'));
});
(async () => { try { for (const [name, run] of tests) { await run(); console.log('PASS ' + name); }
  console.log(`${tests.length} download availability feedback regressions passed. Actual isolated files/services and localized resource presentation; native layout and real Jellyfin remain separate.`);
} finally { fs.rmSync(h.directory, { recursive: true, force: true }); } })().catch(e => { console.error(e); process.exitCode = 1; });
