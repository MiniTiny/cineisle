import { MediaSource } from '../model/Models';

// Preserve the existing service contract, including legacy container-name preferences.
export function chooseDownloadSource(sources: MediaSource[] | undefined, sourceId: string = '', preferredName: string = ''): MediaSource | undefined {
  if (sourceId) { return sources?.find((source: MediaSource) => source.Id === sourceId); }
  return sources?.find((source: MediaSource) => !!preferredName && (source.Name || source.Container || '') === preferredName) ?? sources?.[0];
}
