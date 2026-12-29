import { MediaItem } from '../model/Models';
import { MediaIdentity } from './MediaIdentity';

// Rewatch selection is a product rule, independent of protocol encoding and discovery scoring.
export class RewatchRules {
  private static readonly maxFallbackItems: number = 15;

  private static watched(items: MediaItem[]): MediaItem[] {
    const ids = new Set<string>();
    return items.filter((item: MediaItem) => item.UserData?.Played === true).filter((item: MediaItem) => {
      const id = MediaIdentity.key(item.Id);
      if (ids.has(id)) { return false; }
      ids.add(id);
      return true;
    });
  }

  static supportedLibraries(items: MediaItem[]): MediaItem[] {
    // The fixed rewatch source excludes unknown collection types; the home feed is more permissive.
    return items.filter((item: MediaItem) => ['movies', 'tvshows', 'boxsets'].includes(item.CollectionType ?? ''));
  }

  static select(groups: MediaItem[], fallback: MediaItem[], random: () => number = () => Math.random()): MediaItem[] {
    return RewatchRules.selectWithIndex(groups, fallback, (until: number): number => Math.floor(random() * until));
  }

  static selectWithIndex(groups: MediaItem[], fallback: MediaItem[], nextIndex: (until: number) => number): MediaItem[] {
    const played = RewatchRules.watched(groups);
    if (played.length > 0) { return played; }
    const pool = RewatchRules.watched(fallback);
    for (let i = pool.length - 1; i > 0; i--) {
      const j = nextIndex(i + 1);
      const item = pool[i]; pool[i] = pool[j]; pool[j] = item;
    }
    return pool.slice(0, RewatchRules.maxFallbackItems);
  }
}
