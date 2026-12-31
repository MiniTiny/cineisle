import { DownloadRecord, MediaItem } from '../model/Models';
import { MediaIdentity } from './MediaIdentity';

export type DownloadCategory = 'active' | 'complete' | 'failed';
export interface DownloadHierarchy {
  episode(item: MediaItem): MediaItem;
  parent(seriesId: string, seasonId?: string): MediaItem | undefined;
}
export interface DownloadRow {
  key: string;
  records: DownloadRecord[];
  seriesId?: string;
  seasonId?: string;
  episode?: MediaItem;
  parent?: MediaItem;
}

// A missing file belonged to a successful task; subtitle retries are separate from video tasks.
export function unfinishedDownloadCount(records: DownloadRecord[]): number {
  return records.filter((record: DownloadRecord) => ['queued', 'downloading', 'failed', 'interrupted'].includes(record.state)).length;
}

function downloadCategory(state: string): DownloadCategory | undefined {
  if (state === 'queued' || state === 'downloading') { return 'active'; }
  if (state === 'complete') { return 'complete'; }
  if (state === 'failed' || state === 'interrupted' || state === 'missing') { return 'failed'; }
  return undefined;
}

export function episodeSeriesId(item: MediaItem): string {
  return item.Type === 'Episode' && !!item.SeriesId && !!item.SeasonId &&
    /^[a-zA-Z0-9-]+$/.test(item.SeriesId) && /^[a-zA-Z0-9-]+$/.test(item.SeasonId) &&
    !MediaIdentity.same(item.SeriesId, item.Id) && !MediaIdentity.same(item.SeasonId, item.Id) &&
    !MediaIdentity.same(item.SeriesId, item.SeasonId) ? item.SeriesId : '';
}

export function downloadedSeriesId(record: DownloadRecord, item: MediaItem = record.item): string {
  return record.id === record.item.Id ? episodeSeriesId(item) : '';
}

function episodeFor(record: DownloadRecord, hierarchy?: DownloadHierarchy): MediaItem {
  return hierarchy && record.item.Type === 'Episode' && record.id === record.item.Id ?
    hierarchy.episode(record.item) : record.item;
}

// A moved episode keeps its original file, but its old parents must not label the new group.
export function savedDownloadParent(record: DownloadRecord, seriesId: string, seasonId?: string): MediaItem | undefined {
  const parents = record.parents;
  if (!parents?.series || !MediaIdentity.same(parents.series.Id, seriesId)) { return undefined; }
  if (!seasonId) { return parents.series; }
  return parents.season && MediaIdentity.same(parents.season.Id, seasonId) && MediaIdentity.same(parents.season.SeriesId, seriesId) ?
    parents.season : undefined;
}

export function downloadRowName(row: DownloadRow): string {
  const first = row.records[0];
  if (!row.seriesId) { return first.item.Name; }
  const parent = row.parent ?? savedDownloadParent(first, row.seriesId, row.seasonId);
  if (row.seasonId) { return parent?.Name ?? ''; }
  return parent?.Name || (row.episode ?? first.item).SeriesName || '';
}

function completedGroup(record: DownloadRecord, seriesId: string): string {
  if (seriesId) { return `series:${MediaIdentity.key(seriesId)}`; }
  if (record.item.Type === 'Movie' && record.id && record.item.Id === record.id) {
    return `movie:${MediaIdentity.key(record.id)}`;
  }
  return '';
}

// Count each task or completed group once without reading titles or ordering hidden lists.
export function downloadCategoryCounts(records: DownloadRecord[], hierarchy?: DownloadHierarchy): Map<string, number> {
  const groups = new Set<string>();
  let active = 0;
  let failed = 0;
  let complete = 0;
  for (const record of records) {
    const category = downloadCategory(record.state);
    if (category === 'active') { active++; }
    if (category === 'failed') { failed++; }
    if (category === 'complete') {
      const key = completedGroup(record, downloadedSeriesId(record, episodeFor(record, hierarchy)));
      if (key) { groups.add(key); }
      else { complete++; }
    }
  }
  const counts = new Map<string, number>();
  counts.set('active', active);
  counts.set('failed', failed);
  counts.set('complete', complete + groups.size);
  return counts;
}

// Group completed works only. Every source remains available to the leaf's per-version actions.
export function downloadRows(records: DownloadRecord[], category: DownloadCategory, hierarchy?: DownloadHierarchy): DownloadRow[] {
  const rows: DownloadRow[] = [];
  const groups = new Map<string, DownloadRow>();
  for (const record of records) {
    if (downloadCategory(record.state) !== category) { continue; }
    const item = category === 'complete' ? episodeFor(record, hierarchy) : record.item;
    const seriesId = category === 'complete' ? downloadedSeriesId(record, item) : '';
    const key = category === 'complete' ? completedGroup(record, seriesId) : '';
    const existing = key ? groups.get(key) : undefined;
    if (existing) { existing.records.push(record); continue; }
    const row: DownloadRow = { key: key || `record:${record.path}`, records: [record] };
    if (seriesId) {
      row.seriesId = seriesId;
      row.episode = item;
      row.parent = hierarchy?.parent(seriesId);
    }
    if (key) { groups.set(key, row); }
    rows.push(row);
  }
  return category === 'complete' ? orderCompletedWorks(rows) : rows;
}

export function downloadedSeasons(records: DownloadRecord[], seriesId: string, hierarchy?: DownloadHierarchy): DownloadRow[] {
  const seasons = new Map<string, DownloadRow>();
  for (const record of records) {
    if (record.state !== 'complete' || !seriesId) { continue; }
    const item = episodeFor(record, hierarchy);
    if (!MediaIdentity.same(downloadedSeriesId(record, item), seriesId)) { continue; }
    const seasonId = item.SeasonId!;
    const key = MediaIdentity.key(seasonId);
    const existing = seasons.get(key);
    if (existing) { existing.records.push(record); }
    else {
      seasons.set(key, { key: `season:${key}`, records: [record], seriesId: seriesId, seasonId: seasonId,
        episode: item, parent: hierarchy?.parent(seriesId, seasonId) });
    }
  }
  return Array.from(seasons.values()).sort((left: DownloadRow, right: DownloadRow) => seasonIndex(left) - seasonIndex(right));
}

export function downloadedEpisodes(records: DownloadRecord[], seriesId: string, seasonId: string, hierarchy?: DownloadHierarchy): DownloadRow[] {
  const episodes = new Map<string, DownloadRow>();
  for (const record of records) {
    if (record.state !== 'complete' || !seriesId || !seasonId) { continue; }
    const item = episodeFor(record, hierarchy);
    if (!MediaIdentity.same(downloadedSeriesId(record, item), seriesId) || !MediaIdentity.same(item.SeasonId, seasonId)) { continue; }
    const key = MediaIdentity.key(record.id);
    const existing = episodes.get(key);
    if (existing) { existing.records.push(record); }
    else { episodes.set(key, { key: `episode:${key}`, records: [record], episode: item }); }
  }
  return Array.from(episodes.values()).sort((left: DownloadRow, right: DownloadRow) =>
    (left.episode?.IndexNumber ?? Number.MAX_SAFE_INTEGER) - (right.episode?.IndexNumber ?? Number.MAX_SAFE_INTEGER));
}

export function seasonIndex(row: DownloadRow): number {
  const first = row.records[0];
  const parent = row.parent ?? savedDownloadParent(first, row.seriesId ?? '', row.seasonId);
  return parent?.IndexNumber ?? (row.episode ?? first.item).ParentIndexNumber ?? Number.MAX_SAFE_INTEGER;
}

// Android appends shows after movies. Standalone files without a valid group keep their slots.
function orderCompletedWorks(rows: DownloadRow[]): DownloadRow[] {
  const grouped = (row: DownloadRow): boolean => row.key.startsWith('movie:') || row.key.startsWith('series:');
  const ordered = rows.filter(grouped)
    .map((row: DownloadRow, index: number): OrderedDownload => ({ row: row, key: sqliteNameKey(downloadRowName(row)), index: index }));
  ordered.sort((left: OrderedDownload, right: OrderedDownload): number => {
    if (!!left.row.seriesId !== !!right.row.seriesId) { return left.row.seriesId ? 1 : -1; }
    for (let index = 0; index < Math.min(left.key.length, right.key.length); index++) {
      if (left.key[index] !== right.key[index]) { return left.key[index] - right.key[index]; }
    }
    return left.key.length - right.key.length || left.index - right.index;
  });
  let next = 0;
  return rows.map((row: DownloadRow): DownloadRow => grouped(row) ? ordered[next++].row : row);
}

interface OrderedDownload { row: DownloadRow; key: number[]; index: number }

// Fixed Android orders its SQLite TEXT Name column with BINARY collation, not a locale collator.
// SQLite's UTF-16 binder consumes a following code unit after either surrogate, even a malformed pair.
// A final unmatched surrogate remains unchanged. The key preserves that behavior without changing titles.
function sqliteNameKey(value: string): number[] {
  const surrogateFirst: number = 0xd800;
  const surrogateLast: number = 0xdfff;
  const surrogatePayloadMask: number = 0x3ff;
  const surrogatePayloadBits: number = 10;
  const supplementaryBase: number = 0x10000;
  const result: number[] = [];
  for (let index = 0; index < value.length; index++) {
    let point = value.charCodeAt(index);
    if (point >= surrogateFirst && point <= surrogateLast && index + 1 < value.length) {
      point = supplementaryBase + ((point & surrogatePayloadMask) << surrogatePayloadBits) + (value.charCodeAt(++index) & surrogatePayloadMask);
    }
    result.push(point);
  }
  return result;
}
