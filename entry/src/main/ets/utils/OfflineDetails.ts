import { DownloadRecord, MediaItem } from '../model/Models';
import { validDownloadParents } from './Cache';
import { offlineEpisodes } from './OfflineEpisodes';
import { DownloadRow } from './DownloadOverview';
import { MediaIdentity } from './MediaIdentity';

// A legacy catalog can contain both UUID spellings. Prefer an explicit playback denial within the same type.
function preferCatalogItem(previous: MediaItem | undefined, item: MediaItem): boolean {
  return !previous || (previous.Type === item.Type && previous.PlayAccess !== 'None' && item.PlayAccess === 'None');
}

export function offlineCatalogItem(items: MediaItem[], id: string, type?: string): MediaItem | undefined {
  const key = MediaIdentity.key(id);
  let match: MediaItem | undefined = undefined;
  for (const item of items) {
    if (type && item.Type !== type) { continue; }
    if (MediaIdentity.key(item.Id) !== key || !preferCatalogItem(match, item)) { continue; }
    match = item;
    if (item.PlayAccess === 'None') { break; }
  }
  return match;
}

export interface DownloadArtwork { id: string; tag: string; episode: boolean }

// Files and subtitles belong to a version. Viewing history belongs to the account and work.
export class DownloadViewing {
  private readonly byId = new Map<string, MediaItem>();

  constructor(readonly items: MediaItem[] = [], onlyId?: string) {
    const wanted = onlyId === undefined ? undefined : MediaIdentity.key(onlyId);
    for (const item of items) {
      const id = MediaIdentity.key(item.Id);
      if (wanted !== undefined && wanted !== id) { continue; }
      const key = item.Type + ':' + id;
      const previous = this.byId.get(key);
      if (preferCatalogItem(previous, item)) {
        this.byId.set(key, item);
      }
    }
  }

  private find(type: string, id: string): MediaItem | undefined {
    return this.byId.get(type + ':' + MediaIdentity.key(id));
  }

  // A completed work has one primary image, independent of its local source versions.
  artwork(row: DownloadRow): DownloadArtwork | undefined {
    const first = row.records[0];
    if (!first || first.state !== 'complete' || first.id !== first.item.Id) { return undefined; }
    const type = row.seasonId ? 'Season' : row.seriesId ? 'Series' : first.item.Type;
    if (!row.seriesId && type !== 'Movie' && type !== 'Episode') { return undefined; }
    const id = row.seasonId ?? row.seriesId ?? first.id;
    if (!id) { return undefined; }
    const cached = this.find(type, id);
    const matchesParent = (type !== 'Season' || !cached?.SeriesId || MediaIdentity.same(cached.SeriesId, row.seriesId)) &&
      (type !== 'Episode' || ((!cached?.SeasonId || MediaIdentity.same(cached.SeasonId, first.item.SeasonId)) &&
        (!cached?.SeriesId || MediaIdentity.same(cached.SeriesId, first.item.SeriesId))));
    let tag = matchesParent ? cached?.ImageTags?.Primary : undefined;
    if (tag === undefined) {
      for (const record of row.records) {
        if (record.state !== 'complete' || record.id !== record.item.Id) { continue; }
        let item = record.item;
        if (row.seriesId) {
          if (!record.parents || !validDownloadParents(item, record.parents) ||
            !MediaIdentity.same(row.seriesId, item.SeriesId)) { continue; }
          item = row.seasonId ? record.parents.season : record.parents.series;
        }
        if (item.Type === type && MediaIdentity.same(item.Id, id) && item.ImageTags?.Primary) {
          tag = item.ImageTags.Primary;
          break;
        }
      }
    }
    return { id: id, tag: tag ?? '', episode: type === 'Episode' };
  }

  parentPlayed(seriesId: string, seasonId: string | undefined, parent?: MediaItem): boolean {
    const cached = seasonId ? this.find('Season', seasonId) : this.find('Series', seriesId);
    if (seasonId && cached?.SeriesId && !MediaIdentity.same(cached.SeriesId, seriesId)) { return false; }
    return cached?.UserData?.Played ?? parent?.UserData?.Played ?? false;
  }

  resolve(item: MediaItem): MediaItem {
    const cached = this.find(item.Type, item.Id);
    if (!cached) { return item; }
    return { ...item, RunTimeTicks: cached.RunTimeTicks ?? item.RunTimeTicks,
      PlayAccess: cached.PlayAccess === 'None' ? 'None' : item.PlayAccess,
      UserData: { ...item.UserData, Played: cached.UserData?.Played ?? item.UserData?.Played,
        PlaybackPositionTicks: cached.UserData?.PlaybackPositionTicks ?? item.UserData?.PlaybackPositionTicks } };
  }
}

// Downloads supplement local detail navigation; they never replace the catalogue or create parent metadata.
export function offlineDetailItems(items: MediaItem[], downloads: DownloadRecord[]): MediaItem[] {
  const result = new Map<string, MediaItem>();
  for (const item of items) {
    const key = MediaIdentity.key(item.Id);
    if (preferCatalogItem(result.get(key), item)) { result.set(key, item); }
  }
  for (const episode of offlineEpisodes([], downloads)) {
    const key = MediaIdentity.key(episode.Id);
    if (!result.has(key)) { result.set(key, episode); }
  }
  for (const record of downloads) {
    if (record.state !== 'complete' || record.id !== record.item.Id || !record.parents ||
      !validDownloadParents(record.item, record.parents)) { continue; }
    for (const parent of [record.parents.series, record.parents.season]) {
      const key = MediaIdentity.key(parent.Id);
      if (!result.has(key)) { result.set(key, parent); }
    }
  }
  return Array.from(result.values());
}
