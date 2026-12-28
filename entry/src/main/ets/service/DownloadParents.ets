import { DownloadParents, MediaItem } from '../model/Models';
import { validDownloadParents } from '../utils/Cache';
import { JellyfinClient } from './JellyfinClient';

// Download browsing owns durable parent metadata independently of an optional library sync.
// Old/partial episode metadata without both parent IDs keeps its existing independent-row fallback.
export async function loadDownloadParents(client: JellyfinClient, item: MediaItem, owned: () => boolean): Promise<DownloadParents | undefined> {
  if (!owned()) { throw new Error('login_required'); }
  if (item.Type !== 'Episode' || !item.SeriesId || !item.SeasonId) { return undefined; }
  if (!/^[a-zA-Z0-9-]+$/.test(item.SeriesId) || !/^[a-zA-Z0-9-]+$/.test(item.SeasonId) ||
    item.SeriesId === item.Id || item.SeasonId === item.Id || item.SeriesId === item.SeasonId) { throw new Error('api_response_invalid'); }
  // Capture request identities before awaiting; mutable caller metadata cannot retarget a result.
  const episode: MediaItem = { Id: item.Id, Name: item.Name, Type: item.Type, SeriesId: item.SeriesId, SeasonId: item.SeasonId };
  const values = await Promise.all([client.detail(episode.SeriesId!), client.detail(episode.SeasonId!)]);
  if (!owned()) { throw new Error('login_required'); }
  if (item.Id !== episode.Id || item.Type !== episode.Type || item.SeriesId !== episode.SeriesId || item.SeasonId !== episode.SeasonId) {
    throw new Error('api_response_invalid');
  }
  const parents: DownloadParents = { series: values[0], season: values[1] };
  if (!validDownloadParents(episode, parents)) { throw new Error('api_response_invalid'); }
  return JSON.parse(JSON.stringify(parents)) as DownloadParents;
}
