import { DownloadRecord } from '../model/Models';
import { MediaIdentity } from './MediaIdentity';

export class SeasonBatchStatus {
  waiting: number = 0;
  active: number = 0;
  completed: number = 0;
  failed: number = 0;
  refresh: boolean = false;
  canStop: boolean = false;
}

// A selected episode counts once, even if it already has multiple versions.
// Show a problem before an unfinished transfer, and a transfer before completion.
enum EpisodeState { Completed, Waiting, Active, NeedsAttention }

export class SeasonDownloadBatch {
  static belongs(record: DownloadRecord, season: string): boolean {
    return record.item.Type === 'Episode' && typeof season === 'string' && /^[a-zA-Z0-9-]+$/.test(season) &&
      (!record.item.SeasonId || MediaIdentity.same(record.item.SeasonId, season));
  }

  // Keep the same record objects: live platform callbacks own them by reference.
  // The caller saves the selection with the queue in a single synchronous write.
  static select(records: DownloadRecord[], season: string, chosen: Map<string, string>): () => void {
    const previous = new Map<DownloadRecord, string | undefined>();
    if (season && chosen.size) {
      for (const record of records) {
        const selected = chosen.has(MediaIdentity.key(record.id)) && SeasonDownloadBatch.belongs(record, season);
        if (!selected && !MediaIdentity.same(record.batchSeasonId, season)) { continue; }
        previous.set(record, record.batchSeasonId);
        record.batchSeasonId = selected ? season : undefined;
      }
    }
    return (): void => {
      previous.forEach((value: string | undefined, record: DownloadRecord) => { record.batchSeasonId = value; });
    };
  }

  static preparing(record: DownloadRecord, season: string): boolean {
    return record.state === 'queued' && !!record.seasonPreparation &&
      MediaIdentity.same(record.seasonPreparation.seasonId, season) &&
      MediaIdentity.same(record.batchSeasonId, season) && SeasonDownloadBatch.belongs(record, season);
  }

  static status(records: DownloadRecord[], season: string): SeasonBatchStatus | undefined {
    const episodes = new Map<string, EpisodeState>();
    let transferring = false;
    for (const record of records) {
      if (record.state === 'downloading') { transferring = true; }
      if (!record.batchSeasonId || !MediaIdentity.same(record.batchSeasonId, season) ||
        !SeasonDownloadBatch.belongs(record, season)) { continue; }
      const state = record.state === 'complete' ? EpisodeState.Completed :
        record.state === 'queued' ? EpisodeState.Waiting :
        record.state === 'downloading' ? EpisodeState.Active : EpisodeState.NeedsAttention;
      const key = MediaIdentity.key(record.id);
      const prior = episodes.get(key);
      if (prior === undefined || state > prior) { episodes.set(key, state); }
    }
    if (!episodes.size) { return undefined; }
    const result = new SeasonBatchStatus();
    result.canStop = records.some((record: DownloadRecord) => SeasonDownloadBatch.preparing(record, season));
    episodes.forEach((state: EpisodeState) => {
      if (state === EpisodeState.Completed) { result.completed++; }
      else if (state === EpisodeState.Active) { result.active++; }
      else if (state === EpisodeState.Waiting) { result.waiting++; }
      else { result.failed++; }
    });
    // Another batch can occupy all four slots. Observe it only while this one is waiting.
    result.refresh = result.active > 0 || (result.waiting > 0 && transferring);
    return result;
  }
}
