import { SubtitleTransferLimits, SubtitleDocumentLimits } from '../utils/SubtitleLimits';
import fs from '@ohos.file.fs';
import util from '@ohos.util';
import common from '@ohos.app.ability.common';
import { downloadNetwork } from '../utils/Downloads';
import { SubtitleTransfer } from './SubtitleTransfer';
import { DownloadRecord, DownloadSubtitle, MediaSource } from '../model/Models';
import { SubtitleCue, subtitleFormat, textSubtitle, validAssDocument } from '../utils/Playback';
import { parseTextSubtitle } from '../utils/TextSubtitle';
import { subtitleFileFormats } from '../utils/SubtitleFormat';
import { downloadStem } from '../utils/DownloadIdentity';
import { JellyfinClient } from './JellyfinClient';

// Cache convertible text tracks, including embedded tracks unsupported by the native decoder.
// Preserve ASS and WebVTT authoring in their original documents. Authenticated URLs never enter JSON.
export class OfflineSubtitles {
  private static readonly maximumTitleCodeUnits: number = 256;
  private static readonly maximumLanguageCodeUnits: number = 63;

  static plan(record: DownloadRecord, source: MediaSource, directory: string): DownloadSubtitle[] {
    const seen = new Set<number>();
    return (source.MediaStreams ?? []).filter((stream) => {
      if (!textSubtitle(stream) || seen.has(stream.Index)) { return false; }
      seen.add(stream.Index); return true;
    }).map((stream): DownloadSubtitle => ({ index: stream.Index, title: (stream.DisplayTitle || stream.Language || stream.Codec || '').slice(0, OfflineSubtitles.maximumTitleCodeUnits),
      language: (stream.Language ?? '').slice(0, OfflineSubtitles.maximumLanguageCodeUnits), format: subtitleFormat(stream),
      path: `${directory}/${downloadStem(record)}.subtitle-${stream.Index}.${subtitleFormat(stream)}`, state: 'pending' }));
  }

  private static content(subtitle: DownloadSubtitle): string {
    if (!fs.accessSync(subtitle.path) || fs.statSync(subtitle.path).size > SubtitleTransferLimits.maxBytes) { throw new Error('offline_subtitle_failed'); }
    return fs.readTextSync(subtitle.path);
  }

  private static validate(content: string, format: string): void {
    try {
      if (format === 'ass') { if (!validAssDocument(content)) { throw new Error('offline_subtitle_failed'); } }
      else { parseTextSubtitle(content, format); }
    } catch (e) { throw new Error('offline_subtitle_failed'); }
  }

  static document(subtitle: DownloadSubtitle): string {
    const content = OfflineSubtitles.content(subtitle);
    OfflineSubtitles.validate(content, subtitle.format ?? 'srt');
    return content;
  }

  static read(subtitle: DownloadSubtitle): SubtitleCue[] {
    if (subtitle.format === 'ass') { throw new Error('offline_subtitle_failed'); }
    try { return parseTextSubtitle(OfflineSubtitles.content(subtitle), subtitle.format ?? 'srt'); }
    catch (e) { throw new Error('offline_subtitle_failed'); }
  }

  // Jellyfin can reassign a stream index while the downloaded video stays the same.
  static reusable(old: DownloadSubtitle | undefined, planned: DownloadSubtitle): boolean {
    if (!old || old.state !== 'ready' || old.index !== planned.index || old.path !== planned.path ||
      old.language !== planned.language || old.title !== planned.title ||
      (old.format ?? 'srt') !== (planned.format ?? 'srt')) { return false; }
    try { OfflineSubtitles.document(old); return true; }
    catch (e) { return false; }
  }

  // Loaded rows have already passed the account path checks. Persist only track numbers for cleanup.
  private static cleanupIndices(record: DownloadRecord): number[] {
    const indices = record.subtitleCleanup;
    if (!Array.isArray(indices) || !indices.every((n: number) => Number.isSafeInteger(n) && n >= 0)) { return []; }
    return Array.from(new Set<number>(indices));
  }

  static fileIndices(record: DownloadRecord): number[] {
    const live = (record.subtitles ?? []).map((track: DownloadSubtitle) => track.index);
    return Array.from(new Set<number>(live.concat(OfflineSubtitles.cleanupIndices(record))));
  }

  private static cleanup(record: DownloadRecord): void {
    if (record.subtitleCleanup === undefined) { return; }
    const pending: number[] = [];
    for (const index of OfflineSubtitles.cleanupIndices(record)) {
      const live = record.subtitles?.find((s: DownloadSubtitle) => s.index === index);
      if (live && live.state !== 'ready') { continue; }
      const stem = live ? live.path.slice(0, live.path.lastIndexOf('.')) :
        record.path.slice(0, record.path.lastIndexOf('.')) + '.subtitle-' + index;
      try { OfflineSubtitles.removeTrackFiles(stem, live?.path); }
      catch (_) { pending.push(index); }
    }
    record.subtitleCleanup = pending.length ? pending : undefined;
  }

  static recover(record: DownloadRecord): void {
    const index = record.subtitleRollback;
    if (index !== undefined) {
      const old = record.subtitles?.find((s: DownloadSubtitle) => s.index === index);
      if (old) {
        const backup = old.path + '.previous';
        try {
          // No backup means the process stopped before the move or after restoring the file.
          if (fs.accessSync(backup)) {
            fs.renameSync(backup, old.path);
            old.state = 'ready';
          } else if (!fs.accessSync(old.path)) { old.state = 'failed'; }
          OfflineSubtitles.unlink(old.path + '.tmp');
        } catch (_) {
          // Never expose uncommitted bytes under the old label. Keep the backup for another attempt.
          old.state = 'failed';
          record.subtitleState = 'failed';
          return;
        }
        record.subtitleState = 'failed';
      }
      record.subtitleRollback = undefined;
    }
    OfflineSubtitles.cleanup(record);
  }

  static async fetch(record: DownloadRecord, client: JellyfinClient, owned: () => boolean, save: () => void, context: common.UIAbilityContext,
    refreshedPlan?: DownloadSubtitle[]): Promise<void> {
    if (!owned()) { return; }
    OfflineSubtitles.recover(record);
    if (record.subtitleRollback !== undefined) { throw new Error('offline_subtitle_failed'); }
    const plan = refreshedPlan ?? record.subtitles ?? [];
    let failed = false;
    for (const planned of plan) {
      if (!owned()) { return; }
      const old = record.subtitles?.find((value: DownloadSubtitle) => value.index === planned.index);
      if (OfflineSubtitles.reusable(old, planned)) { continue; }
      const subtitle: DownloadSubtitle = { index: planned.index, title: planned.title, language: planned.language,
        path: planned.path, format: planned.format, state: 'pending' };
      const backup = subtitle.path + '.previous';
      let backedUp = false;
      let downloaded = false;
      try {
        const content = await client.subtitle(record.id, record.mediaSourceId ?? '', subtitle.index,
          new SubtitleTransfer(client.subtitleTransport(), context, subtitle.path, record.network ?? downloadNetwork(), owned), subtitle.format ?? 'srt');
        if (!owned()) { return; }
        if (content.length > SubtitleDocumentLimits.maxCodeUnits) { throw new Error('offline_subtitle_failed'); }
        OfflineSubtitles.validate(content, subtitle.format ?? 'srt');
        const file = fs.openSync(subtitle.path + '.tmp', fs.OpenMode.CREATE | fs.OpenMode.WRITE_ONLY | fs.OpenMode.TRUNC);
        try {
          // A truncated document may still parse. Check bytes before moving the previous track.
          const bytes = new util.TextEncoder().encodeInto(content).byteLength;
          if (fs.writeSync(file.fd, content) !== bytes) { throw new Error('offline_subtitle_failed'); }
          fs.fsyncSync(file.fd);
        } finally { fs.closeSync(file); }
        // Keep the old bytes until the matching title and language have been saved.
        if (old?.state === 'ready' && old.path === subtitle.path && fs.accessSync(old.path)) {
          if (fs.accessSync(backup)) { fs.unlinkSync(backup); }
          record.subtitleRollback = old.index;
          save();
          if (!owned()) { return; }
          fs.renameSync(old.path, backup);
          backedUp = true;
        }
        fs.renameSync(subtitle.path + '.tmp', subtitle.path); subtitle.state = 'ready'; downloaded = true;
      } catch (e) {
        if (!owned()) { return; }
        failed = true; subtitle.state = 'failed'; OfflineSubtitles.unlink(subtitle.path + '.tmp');
        if (backedUp) { OfflineSubtitles.recover(record); }
        else { record.subtitleRollback = undefined; }
        if (record.subtitleRollback !== undefined) { throw new Error('offline_subtitle_failed'); }
        // A usable sidecar must retain its own label if the replacement failed.
        if (old && OfflineSubtitles.reusable(old, old)) { continue; }
      }
      const previous = record.subtitles;
      record.subtitles = (previous ?? []).map((value: DownloadSubtitle) => value.index === subtitle.index ? subtitle : value);
      if (!old) { record.subtitles.push(subtitle); }
      const cleanup = record.subtitleCleanup;
      const changedPath = downloaded && old && old.path !== subtitle.path;
      if (backedUp || changedPath) {
        record.subtitleRollback = undefined;
        record.subtitleCleanup = [...(cleanup ?? []), subtitle.index];
      }
      try { save(); }
      catch (e) {
        record.subtitles = previous;
        record.subtitleCleanup = cleanup;
        if (backedUp) {
          record.subtitleRollback = subtitle.index;
          OfflineSubtitles.recover(record);
        } else if (downloaded) { OfflineSubtitles.unlink(subtitle.path); }
        throw e as Error;
      }
      if (!owned()) { return; }
      if (changedPath && old) { OfflineSubtitles.unlink(old.path); }
      OfflineSubtitles.cleanup(record);
    }
    if (owned()) {
      const previous = record.subtitleState;
      const tracks = record.subtitles;
      const retired: number[] = [];
      const cleanup = record.subtitleCleanup;
      if (refreshedPlan && tracks) {
        const current = new Set<number>(refreshedPlan.map((s: DownloadSubtitle) => s.index));
        // A local copy remains playable even if its server track is gone.
        record.subtitles = tracks.filter((s: DownloadSubtitle) => {
          if (s.state === 'ready' || current.has(s.index)) { return true; }
          retired.push(s.index);
          return false;
        });
      }
      record.subtitleState = !failed && (record.subtitles ?? []).every((s: DownloadSubtitle) => s.state === 'ready') ? 'ready' : 'failed';
      if (retired.length) { record.subtitleCleanup = (cleanup ?? []).concat(retired); }
      try { save(); }
      catch (e) {
        record.subtitles = tracks;
        record.subtitleState = previous;
        record.subtitleCleanup = cleanup;
        throw e as Error;
      }
      if (owned()) { OfflineSubtitles.cleanup(record); }
    }
  }

  private static unlink(path: string): void {
    try { if (fs.accessSync(path)) { fs.unlinkSync(path); } } catch (e) { /* Owned leftovers are also removed with the download. */ }
  }

  static remove(record: DownloadRecord): void {
    for (const subtitle of record.subtitles ?? []) { OfflineSubtitles.removeTrack(subtitle); }
    for (const index of OfflineSubtitles.cleanupIndices(record)) {
      const base = record.path.slice(0, record.path.lastIndexOf('.'));
      OfflineSubtitles.removeTrackFiles(`${base}.subtitle-${index}`);
    }
  }

  private static removeTrack(subtitle: DownloadSubtitle): void {
    OfflineSubtitles.removeTrackFiles(subtitle.path.slice(0, subtitle.path.lastIndexOf('.')));
  }

  static removeTrackFiles(stem: string, keep?: string): void {
    for (const extension of subtitleFileFormats()) {
      for (const suffix of ['', '.tmp', '.fetch', '.previous']) {
        const path = `${stem}.${extension}${suffix}`;
        if (path !== keep && fs.accessSync(path)) { fs.unlinkSync(path); }
      }
    }
  }
}
