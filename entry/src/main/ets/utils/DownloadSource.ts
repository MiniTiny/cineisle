import { MediaSource } from '../model/Models';

export function matchingDownloadSource(sources: MediaSource[] | undefined, preferredName: string): MediaSource | undefined {
  return sources?.find((source: MediaSource) => !!preferredName && (source.Name || source.Container || '') === preferredName);
}

// Non-interactive callers retain their existing first-source fallback.
export function chooseDownloadSource(sources: MediaSource[] | undefined, sourceId: string = '', preferredName: string = ''): MediaSource | undefined {
  if (sourceId) { return sources?.find((source: MediaSource) => source.Id === sourceId); }
  return matchingDownloadSource(sources, preferredName) ?? sources?.[0];
}

export function needsDownloadVersionChoice(sources: MediaSource[] | undefined, explicitId: string,
  usePrevious: boolean, preferredName: string): boolean {
  return (sources?.length ?? 0) > 1 && !explicitId && !(usePrevious && matchingDownloadSource(sources, preferredName));
}
