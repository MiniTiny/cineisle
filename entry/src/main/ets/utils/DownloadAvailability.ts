import { DownloadRecord } from '../model/Models';
import { validDownloads } from './Cache';

// Item-level availability: any completed version, never an inferred series/season total.
export function completedDownloads(records: DownloadRecord[], directory: string): DownloadRecord[] {
  return records.filter((record: DownloadRecord) => record?.state === 'complete' &&
    (record.item?.Type === 'Movie' || record.item?.Type === 'Episode') && validDownloads([record], directory));
}
