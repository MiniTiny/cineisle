import { MediaItem } from '../model/Models';
import { MediaIdentity } from './MediaIdentity';
import { SyncCatalogPolicy } from './SyncPolicy';

// Fixed Android LibrarySynchronizer: Movie, or Series -> Season -> Episode, 100 per page.
// The legacy200-page format remains separately readable; it is never a typed cursor.
export class CatalogScanPolicy {
  static readonly version: number = 2;
  static readonly pageItems: number = 100;
  static kinds(collectionType?: string): string[] {
    return collectionType === 'movies' ? ['Movie'] : collectionType === 'tvshows' ? ['Series', 'Season', 'Episode'] : [];
  }
  static library(library: MediaItem): boolean {
    return CatalogScanPolicy.kinds(library.CollectionType).length > 0 && MediaIdentity.canonical(library.Id) !== undefined;
  }
  static item(item: MediaItem, collectionType: string | undefined, kindIndex: number): boolean {
    if (item.Type !== CatalogScanPolicy.kinds(collectionType)[kindIndex] || !SyncCatalogPolicy.acceptsItem(item, collectionType) ||
      MediaIdentity.canonical(item.Id) === undefined) { return false; }
    if ((item.Type === 'Season' || item.Type === 'Episode') && MediaIdentity.canonical(item.SeriesId ?? '') === undefined) { return false; }
    return item.Type !== 'Episode' || MediaIdentity.canonical(item.SeasonId ?? '') !== undefined;
  }
}
