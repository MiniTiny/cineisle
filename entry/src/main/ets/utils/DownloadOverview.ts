import { DownloadRecord } from '../model/Models';
import { MediaIdentity } from './MediaIdentity';

export type DownloadCategory = 'active' | 'complete' | 'failed';
export interface DownloadRow { key: string; records: DownloadRecord[]; seriesId?: string; seasonId?: string }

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

export function downloadedSeriesId(record: DownloadRecord): string {
  const item = record.item;
  return item.Type === 'Episode' && item.Id === record.id && !!item.SeriesId && !!item.SeasonId &&
    /^[a-zA-Z0-9-]+$/.test(item.SeriesId) && /^[a-zA-Z0-9-]+$/.test(item.SeasonId) &&
    !MediaIdentity.same(item.SeriesId, item.Id) && !MediaIdentity.same(item.SeasonId, item.Id) &&
    !MediaIdentity.same(item.SeriesId, item.SeasonId) ? item.SeriesId : '';
}

export function downloadRowName(row: DownloadRow): string {
  const first = row.records[0];
  return row.seriesId ? row.seasonId ? first.parents?.season.Name ?? '' :
    first.parents?.series.Name || first.item.SeriesName || '' : first.item.Name;
}

function completedGroup(record: DownloadRecord, seriesId: string): string {
  if (seriesId) { return `series:${MediaIdentity.key(seriesId)}`; }
  if (record.item.Type === 'Movie' && record.id && record.item.Id === record.id) {
    return `movie:${MediaIdentity.key(record.id)}`;
  }
  return '';
}

// Count each task or completed group once without reading titles or ordering hidden lists.
export function downloadCategoryCounts(records: DownloadRecord[]): Map<string, number> {
  const groups = new Set<string>();
  let active = 0;
  let failed = 0;
  let complete = 0;
  for (const record of records) {
    const category = downloadCategory(record.state);
    if (category === 'active') { active++; }
    if (category === 'failed') { failed++; }
    if (category === 'complete') {
      const key = completedGroup(record, downloadedSeriesId(record));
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
export function downloadRows(records: DownloadRecord[], category: DownloadCategory): DownloadRow[] {
  const rows: DownloadRow[] = [];
  const groups = new Map<string, DownloadRow>();
  for (const record of records) {
    if (downloadCategory(record.state) !== category) { continue; }
    const seriesId = category === 'complete' ? downloadedSeriesId(record) : '';
    const key = category === 'complete' ? completedGroup(record, seriesId) : '';
    const existing = key ? groups.get(key) : undefined;
    if (existing) { existing.records.push(record); continue; }
    const row: DownloadRow = { key: key || `record:${record.path}`, records: [record] };
    if (seriesId) { row.seriesId = seriesId; }
    if (key) { groups.set(key, row); }
    rows.push(row);
  }
  return category === 'complete' ? orderNamedRows(orderNamedRows(rows, 'movie:'), 'series:') : rows;
}

export function downloadedSeasons(records: DownloadRecord[], seriesId: string): DownloadRow[] {
  const seasons = new Map<string, DownloadRow>();
  for (const record of records) {
    if (record.state !== 'complete' || !seriesId || !MediaIdentity.same(downloadedSeriesId(record), seriesId)) { continue; }
    const seasonId = record.item.SeasonId!;
    const key = MediaIdentity.key(seasonId);
    const existing = seasons.get(key);
    if (existing) { existing.records.push(record); }
    else { seasons.set(key, { key: `season:${key}`, records: [record], seriesId: seriesId, seasonId: seasonId }); }
  }
  return Array.from(seasons.values()).sort((left: DownloadRow, right: DownloadRow) => seasonIndex(left) - seasonIndex(right));
}

export function downloadedEpisodes(records: DownloadRecord[], seriesId: string, seasonId: string): DownloadRow[] {
  const episodes = new Map<string, DownloadRow>();
  for (const record of records) {
    if (record.state !== 'complete' || !seriesId || !seasonId || !MediaIdentity.same(downloadedSeriesId(record), seriesId) ||
      !MediaIdentity.same(record.item.SeasonId, seasonId)) { continue; }
    const key = MediaIdentity.key(record.id);
    const existing = episodes.get(key);
    if (existing) { existing.records.push(record); }
    else { episodes.set(key, { key: `episode:${key}`, records: [record] }); }
  }
  return Array.from(episodes.values()).sort((left: DownloadRow, right: DownloadRow) =>
    (left.records[0].item.IndexNumber ?? Number.MAX_SAFE_INTEGER) - (right.records[0].item.IndexNumber ?? Number.MAX_SAFE_INTEGER));
}

export function seasonIndex(row: DownloadRow): number {
  return row.records[0].parents?.season.IndexNumber ?? row.records[0].item.ParentIndexNumber ?? Number.MAX_SAFE_INTEGER;
}

function orderNamedRows(rows: DownloadRow[], prefix: string): DownloadRow[] {
  const ordered = rows.filter((row: DownloadRow) => row.key.startsWith(prefix))
    .map((row: DownloadRow, index: number): OrderedDownload => ({ row: row, key: sqliteNameKey(downloadRowName(row)), index: index }));
  ordered.sort((left: OrderedDownload, right: OrderedDownload): number => {
    for (let index = 0; index < Math.min(left.key.length, right.key.length); index++) {
      if (left.key[index] !== right.key[index]) { return left.key[index] - right.key[index]; }
    }
    return left.key.length - right.key.length || left.index - right.index;
  });
  let next = 0;
  return rows.map((row: DownloadRow): DownloadRow => row.key.startsWith(prefix) ? ordered[next++].row : row);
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
