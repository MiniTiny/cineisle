import { DownloadRecord } from '../model/Models';

export type DownloadCategory = 'active' | 'complete' | 'failed';
export interface DownloadRow { key: string; records: DownloadRecord[] }

// A missing file belonged to a successful task; subtitle retries are separate from video tasks.
export function unfinishedDownloadCount(records: DownloadRecord[]): number {
  return records.filter((record: DownloadRecord) => ['queued', 'downloading', 'failed', 'interrupted'].includes(record.state)).length;
}

function inCategory(record: DownloadRecord, category: DownloadCategory): boolean {
  return category === 'active' ? ['queued', 'downloading'].includes(record.state) :
    category === 'complete' ? record.state === 'complete' : ['failed', 'interrupted', 'missing'].includes(record.state);
}

// Group only completed Movies. Record identity and order remain available to per-version actions.
export function downloadRows(records: DownloadRecord[], category: DownloadCategory): DownloadRow[] {
  const rows: DownloadRow[] = [];
  const movies = new Map<string, DownloadRow>();
  for (const record of records) {
    if (!inCategory(record, category)) { continue; }
    const movie = category === 'complete' && record.item.Type === 'Movie' && !!record.id && record.item.Id === record.id;
    const existing = movie ? movies.get(record.id) : undefined;
    if (existing) { existing.records.push(record); continue; }
    const row: DownloadRow = { key: movie ? `movie:${record.id}` : `record:${record.path}`, records: [record] };
    rows.push(row);
    if (movie) { movies.set(record.id, row); }
  }
  if (movies.size < 2) { return rows; }
  const ordered = rows.filter((row: DownloadRow) => movies.get(row.records[0].id) === row)
    .map((row: DownloadRow, index: number): OrderedMovie => ({ row: row, key: sqliteNameKey(row.records[0].item.Name), index: index }));
  ordered.sort((left: OrderedMovie, right: OrderedMovie): number => {
    for (let index = 0; index < Math.min(left.key.length, right.key.length); index++) {
      if (left.key[index] !== right.key[index]) { return left.key[index] - right.key[index]; }
    }
    return left.key.length - right.key.length || left.index - right.index;
  });
  let next = 0;
  return rows.map((row: DownloadRow): DownloadRow => movies.get(row.records[0].id) === row ? ordered[next++].row : row);
}

interface OrderedMovie { row: DownloadRow; key: number[]; index: number }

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
