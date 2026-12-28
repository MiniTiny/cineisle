import { DownloadRecord, SeasonPreparation } from '../model/Models';
import { downloadStem } from './DownloadIdentity';
import { validDownloadNetwork } from './Downloads';
import { AppFailure, mediaReadConnectionFailure } from './Failures';
import { SeasonDownloadBatch } from './SeasonDownloadBatch';

// Only Jellyfin metadata reads can produce this error. In particular, an unknown
// task creation result must never cause a second platform request.
class PreparationUnavailable extends Error {}

export class SeasonRetry {
  private static readonly delaysMs: number[] = [30000, 60000, 120000, 240000, 480000];

  static valid(record: DownloadRecord, directory: string, now: number): boolean {
    const plan = record.seasonPreparation;
    if (!plan || record.state !== 'queued' || !SeasonDownloadBatch.belongs(record, plan.seasonId) ||
      record.item.CanDownload !== true || !record.network || !validDownloadNetwork(record.network) ||
      typeof record.mediaSourceId !== 'string' || !record.fileId || record.path !== `${directory}/${downloadStem(record)}.media` ||
      record.agentId !== undefined || record.taskId !== undefined || record.sourceName !== undefined ||
      record.subtitles !== undefined || record.progress !== 0 || record.received !== undefined ||
      !Number.isInteger(plan.attempt) || plan.attempt < 0 || plan.attempt > SeasonRetry.delaysMs.length) { return false; }
    if (plan.attempt === 0) { return plan.readyAt === 0; }
    return Number.isSafeInteger(plan.readyAt) && plan.readyAt > 0 && plan.readyAt <= now + SeasonRetry.delaysMs[plan.attempt - 1];
  }

  static async read<T>(record: DownloadRecord | undefined, request: Promise<T>): Promise<T> {
    try { return await request; }
    catch (e) {
      if (record?.seasonPreparation && e instanceof AppFailure && mediaReadConnectionFailure(e)) {
        throw new PreparationUnavailable(e.failureCode);
      }
      throw e as Error;
    }
  }

  static metadataUnavailable(error: Error): boolean {
    return error instanceof PreparationUnavailable;
  }

  static next(record: DownloadRecord, error: Error, now: number): SeasonPreparation | undefined {
    const plan = record.seasonPreparation;
    if (!plan || !SeasonRetry.metadataUnavailable(error) || plan.attempt >= SeasonRetry.delaysMs.length) { return undefined; }
    return { seasonId: plan.seasonId, attempt: plan.attempt + 1, readyAt: now + SeasonRetry.delaysMs[plan.attempt] };
  }
}
