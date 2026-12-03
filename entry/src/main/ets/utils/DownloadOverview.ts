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
  return rows;
}
