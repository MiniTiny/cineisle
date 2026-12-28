import common from '@ohos.app.ability.common';
import request from '@ohos.request';
import { DownloadedMedia } from './DownloadedMedia';
import { DownloadRecord } from '../model/Models';
import { text } from '../utils/Strings';
import { downloadNetwork } from '../utils/Downloads';
import { DownloadFailureKind } from '../utils/DownloadFailure';
import { DownloadFailureAdapter } from './DownloadFailureAdapter';
import { DownloadActivityAdapter } from './DownloadActivityAdapter';
import { DownloadActivity } from '../utils/DownloadActivity';
import { DownloadObservations } from './DownloadObservations';
import { DownloadTaskErrors } from './DownloadTaskErrors';

// The OS owns background file transfer. Only the task ID and safe status enter application JSON.
export class PersistentDownload {
  private static readonly progressSaveIntervalMs: number = 1000;
  // Preserve the existing UTF-16 slice used for the platform task title.
  private static readonly maxTitleCodeUnits: number = 256;
  // A one-time optional cause lookup must not keep a failed task or old account alive forever.
  private static readonly failureInfoTimeoutMs: number = 5000;
  private static failureReadVersion: number = 0;
  private static failureReads: Map<DownloadRecord, number> = new Map();
  static available(): boolean { return canIUse('SystemCapability.Request.FileTransferAgent'); }
  private static retireMissing(record: DownloadRecord, save: () => void): void {
    record.agentId = undefined;
    record.state = 'interrupted';
    record.activity = undefined;
    record.failure = undefined;
    record.failureKind = undefined;
    save();
  }
  private static apply(record: DownloadRecord, progress: request.agent.Progress,
    kind: DownloadFailureKind = DownloadFailureKind.Unknown): void {
    PersistentDownload.failureReads.delete(record);
    record.activity = DownloadActivityAdapter.persistent(progress.state);
    const total = progress.sizes[0] ?? 0; record.received = Math.max(0, progress.processed); record.total = Math.max(0, total);
    record.progress = total > 0 ? Math.max(0, Math.min(1, progress.processed / total)) : 0;
    if (progress.state === request.agent.State.COMPLETED) {
      DownloadedMedia.confirmCompletion(record);
    } else if (progress.state === request.agent.State.FAILED || progress.state === request.agent.State.STOPPED || progress.state === request.agent.State.REMOVED) {
      record.state = 'failed'; record.failure = text('download_failure_reason', progress.state);
      record.failureKind = progress.state === request.agent.State.FAILED ? kind : DownloadFailureKind.Unknown;
    } else { record.state = 'downloading'; }
  }
  private static bind(task: request.agent.Task, record: DownloadRecord, owned: () => boolean, save: () => void): void {
    let finished = false; let lastSave = 0;
    const update = (progress: request.agent.Progress): void => {
      // A poll can settle this task before a delayed progress event arrives.
      finished = finished || record.state !== 'downloading';
      if (!owned() || finished || record.agentId !== task.tid) { return; }
      DownloadObservations.invalidate(record);
      const activity = record.activity;
      const terminal = progress.state === request.agent.State.COMPLETED || progress.state === request.agent.State.FAILED ||
        progress.state === request.agent.State.STOPPED || progress.state === request.agent.State.REMOVED;
      const rollback = terminal ? DownloadObservations.rollback(record) : undefined;
      PersistentDownload.apply(record, progress);
      finished = record.state !== 'downloading';
      if (finished || activity !== record.activity || Date.now() - lastSave >= PersistentDownload.progressSaveIntervalMs) {
        lastSave = Date.now();
        try { save(); }
        catch (e) {
          if (!rollback) { throw e as Error; }
          // Keep the binding for the next status query. Never release a slot on a failed index write.
          rollback();
          finished = false;
          console.warn('download_terminal_save_failed');
          return;
        }
      }
      if (progress.state === request.agent.State.FAILED) {
        PersistentDownload.refineFailure(record, task.tid, owned, save);
      }
    };
    task.on('progress', update); task.on('completed', update); task.on('failed', update);
    task.on('pause', (progress: request.agent.Progress): void => { if (record.state === 'downloading') { update(progress); } });
    task.on('resume', (progress: request.agent.Progress): void => { if (record.state === 'downloading') { update(progress); } });
    if (DownloadActivityAdapter.canObserveWaiting()) {
      task.on('wait', (_: request.agent.WaitingReason): void => {
        if (!owned() || finished || record.agentId !== task.tid || record.state !== 'downloading') { return; }
        DownloadObservations.invalidate(record);
        if (record.activity === DownloadActivity.Waiting) { return; }
        record.activity = DownloadActivity.Waiting; lastSave = Date.now(); save();
      });
    }
  }
  private static async refineFailure(record: DownloadRecord, agentId: string, owned: () => boolean, save: () => void): Promise<void> {
    const version = ++PersistentDownload.failureReadVersion;
    PersistentDownload.failureReads.set(record, version);
    let timeout: number = -1;
    const current = (): boolean => owned() && record.agentId === agentId && record.state === 'failed' &&
      PersistentDownload.failureReads.get(record) === version;
    try {
      const expired = new Promise<request.agent.TaskInfo | undefined>((resolve) => {
        timeout = setTimeout(() => resolve(undefined), PersistentDownload.failureInfoTimeoutMs);
      });
      const info = await Promise.race<request.agent.TaskInfo | undefined>([request.agent.show(agentId), expired]);
      if (!info || !current() || info.progress.state !== request.agent.State.FAILED) { return; }
      const previous = record.failureKind;
      const kind = DownloadFailureAdapter.persistent(info.faults);
      if (previous === kind) { return; }
      record.failureKind = kind;
      try { save(); }
      catch (_) {
        // The initial failed state is already durable. Do not claim optional detail was saved.
        if (current() && record.failureKind === kind) { record.failureKind = previous; }
      }
    } catch (_) { /* Keep the initial generic failure when the optional platform read fails. */ }
    finally {
      if (timeout !== -1) { clearTimeout(timeout); }
      if (PersistentDownload.failureReads.get(record) === version) { PersistentDownload.failureReads.delete(record); }
    }
  }
  static async create(context: common.UIAbilityContext, record: DownloadRecord, url: string, owned: () => boolean, save: () => void): Promise<void> {
    const policy = record.network ?? downloadNetwork();
    const task = await request.agent.create(context, { action: request.agent.Action.DOWNLOAD, url: url, title: record.item.Name.slice(0, PersistentDownload.maxTitleCodeUnits),
      mode: request.agent.Mode.BACKGROUND, saveas: record.path, overwrite: true, network: policy.mobile ? request.agent.Network.ANY : request.agent.Network.WIFI, metered: policy.mobile, roaming: policy.mobile && policy.roaming, retry: true, redirect: false });
    if (!owned()) { await request.agent.remove(task.tid); throw new Error('login_required'); }
    DownloadObservations.invalidate(record);
    record.agentId = task.tid; record.activity = undefined;
    try { save(); PersistentDownload.bind(task, record, owned, save); await task.start(); }
    catch (e) { try { await request.agent.remove(task.tid); } catch (ignored) {} throw new Error('download_create_failed'); }
  }
  static async restore(context: common.UIAbilityContext, record: DownloadRecord, owned: () => boolean, save: () => void): Promise<void> {
    const agentId = record.agentId!;
    const observation = DownloadObservations.begin(record);
    try {
      const info = await request.agent.show(agentId);
      if (!owned() || record.agentId !== agentId) { return; }
      if (DownloadObservations.current(record, observation)) {
        PersistentDownload.apply(record, info.progress, DownloadFailureAdapter.persistent(info.faults)); save();
      }
      // A newer poll may supply status while restore is pending; the current live task still needs its event stream.
      if (record.state === 'downloading') {
        const task = await request.agent.getTask(context, agentId);
        if (owned() && record.agentId === agentId && record.state === 'downloading') { PersistentDownload.bind(task, record, owned, save); }
      }
    } catch (e) {
      if (!owned() || record.agentId !== agentId || !DownloadObservations.current(record, observation)) { return; }
      if (!DownloadTaskErrors.missing(e as Error)) { throw e as Error; }
      PersistentDownload.retireMissing(record, save);
    } finally { DownloadObservations.end(record, observation); }
  }
  static async poll(record: DownloadRecord, owned: () => boolean, save: () => void, unavailable?: (version: number) => void): Promise<void> {
    const agentId = record.agentId!;
    const observation = DownloadObservations.begin(record);
    try {
      const info = await request.agent.show(agentId);
      if (owned() && record.agentId === agentId && DownloadObservations.current(record, observation)) {
        PersistentDownload.apply(record, info.progress, DownloadFailureAdapter.persistent(info.faults)); save();
      }
    } catch (e) {
      if (!owned() || record.agentId !== agentId || !DownloadObservations.current(record, observation)) { return; }
      if (DownloadTaskErrors.missing(e as Error)) {
        try { PersistentDownload.retireMissing(record, save); }
        catch (failure) { unavailable?.(observation); throw failure as Error; }
        return;
      }
      unavailable?.(observation);
      throw e as Error;
    } finally { DownloadObservations.end(record, observation); }
  }
  static async remove(record: DownloadRecord): Promise<void> {
    DownloadObservations.invalidate(record);
    PersistentDownload.failureReads.delete(record);
    if (record.agentId) {
      try { await request.agent.remove(record.agentId); }
      catch (e) { if (!DownloadTaskErrors.missing(e as Error)) { throw e as Error; } }
    }
  }
}
