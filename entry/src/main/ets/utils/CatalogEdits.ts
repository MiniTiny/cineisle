import { MediaIdentity } from './MediaIdentity';
import { MediaItem } from '../model/Models';
import { validMediaItem } from './Cache';
import { validCatalogRequestId } from './CatalogSync';
import { CachedPlaybackHistory } from './CachedPlaybackHistory';

export interface CatalogEditStamp {
  id: string;
  field: string;
  value: boolean | number;
  revision: number;
  item?: MediaItem;
  viewedAt?: number;
}
export class CatalogEditTracking {
  requestId: string;
  edits: CatalogEditStamp[] = [];
  removedIds?: string[];
  constructor(requestId: string) { this.requestId = requestId; }
}

export function validCatalogEditTracking(value: CatalogEditTracking | undefined, requestId?: string): boolean {
  if (!value || typeof value !== 'object' || !validCatalogRequestId(value.requestId) ||
    (requestId !== undefined && value.requestId !== requestId) || !Array.isArray(value.edits)) { return false; }
  if (value.removedIds !== undefined) {
    const ids = value.removedIds;
    if (!Array.isArray(ids) || !ids.every((id: string) => typeof id === 'string' && id.trim().length > 0) ||
      new Set<string>(ids.map((id: string) => MediaIdentity.key(id))).size !== ids.length) { return false; }
  }
  const keys = new Set<string>();
  return value.edits.every((edit: CatalogEditStamp) => {
    if (!edit || typeof edit.id !== 'string' || !['favorite', 'played', 'position'].includes(edit.field) ||
      !Number.isSafeInteger(edit.revision) || (edit.item !== undefined && (!validMediaItem(edit.item) || edit.item.Id !== edit.id))) { return false; }
    if (edit.field === 'position' ? typeof edit.value !== 'number' || !Number.isSafeInteger(edit.value) || edit.value < 0 : typeof edit.value !== 'boolean') { return false; }
    if (edit.viewedAt !== undefined && (edit.field !== 'position' || !CachedPlaybackHistory.validViewedAt(edit.viewedAt))) { return false; }
    const key = JSON.stringify([edit.id, edit.field]);
    if (keys.has(key)) { return false; }
    keys.add(key); return true;
  });
}

// Keep only identity/parent fields needed by applyPending, not full overviews, URLs or media sources.
export function rememberCatalogEdit(tracking: CatalogEditTracking, id: string, field: string,
  value: boolean | number, revision: number, source?: MediaItem, viewedAt?: number): void {
  const stamp: CatalogEditStamp = { id: id, field: field, value: value, revision: revision };
  if (field === 'position' && viewedAt !== undefined) { stamp.viewedAt = viewedAt; }
  if (source) {
    const identity: MediaItem = { Id: id, Name: '', Type: typeof source.Type === 'string' ? source.Type : '' };
    if (typeof source.SeriesId === 'string') { identity.SeriesId = source.SeriesId; }
    if (typeof source.SeasonId === 'string') { identity.SeasonId = source.SeasonId; }
    if (field === 'position' && typeof source.UserData?.LastPlayedDate === 'string') {
      identity.UserData = { LastPlayedDate: source.UserData.LastPlayedDate };
    }
    if (validMediaItem(identity)) { stamp.item = identity; }
  }
  const index = tracking.edits.findIndex((edit: CatalogEditStamp) => edit.id === id && edit.field === field);
  if (index < 0) { tracking.edits.push(stamp); } else { tracking.edits[index] = stamp; }
}
