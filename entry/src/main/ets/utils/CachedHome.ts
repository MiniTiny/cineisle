import { HomeSection, LibraryMembership, LibrarySnapshot, MediaItem } from '../model/Models';
import { CachedCatalog, CatalogRecord } from './CachedCatalog';
import { ExperienceState } from './Experience';
import { MediaIdentity } from './MediaIdentity';

// Cache queries are local catalog reads. Their limits differ from the online feed requests.
export class CachedHome {
  private static readonly resumeLimit: number = 30;
  private static readonly latestLimit: number = 20;

  private static resume(records: CatalogRecord[]): MediaItem[] {
    return records.filter((row: CatalogRecord) => (row.item.Type === 'Movie' || row.item.Type === 'Episode') &&
      (row.item.UserData?.PlaybackPositionTicks ?? 0) > 0)
      .sort((a: CatalogRecord, b: CatalogRecord) => b.playedAt - a.playedAt || CachedCatalog.identity(a, b))
      .slice(0, CachedHome.resumeLimit).map((row: CatalogRecord) => row.item).filter(CachedCatalog.readable);
  }

  static sections(snapshot: LibrarySnapshot, libraries: MediaItem[], state?: ExperienceState): HomeSection[] {
    if (!snapshot.syncedAt) { return []; }
    const index = CachedCatalog.index(CachedCatalog.items(snapshot, state));
    const records = Array.from(index.values());
    const sections: HomeSection[] = [];
    const resume = CachedHome.resume(records);
    const next = CachedCatalog.nextUp(records);
    if (resume.length) { sections.push({ id: 'resume', kind: 'resume', name: '', libraryId: '', items: resume }); }
    if (next.length) { sections.push({ id: 'nextup', kind: 'nextup', name: '', libraryId: '', items: next }); }
    if (!snapshot.libraries.length) {
      // Pre-index snapshots have no reliable library ownership. Preserve their flat browsing entry.
      const flat = records.filter((row: CatalogRecord) => row.item.Type !== 'Episode').map((row: CatalogRecord) => row.item)
        .sort((a: MediaItem, b: MediaItem) => a.Name.localeCompare(b.Name) || a.Id.localeCompare(b.Id));
      if (flat.length) { sections.push({ id: 'cached', kind: 'cached', name: '', libraryId: '', items: flat }); }
      return sections;
    }
    const memberships = new Map<string, string[]>();
    snapshot.memberships.forEach((entry: LibraryMembership) => memberships.set(MediaIdentity.key(entry.libraryId), entry.itemIds));
    libraries.forEach((library: MediaItem) => {
      const ids = memberships.get(MediaIdentity.key(library.Id));
      if (!ids) { return; }
      const unique = new Set<string>();
      const works: CatalogRecord[] = [];
      ids.forEach((id: string) => {
        const row = index.get(MediaIdentity.key(id));
        if (!row || row.item.Type === 'Episode' || unique.has(row.key)) { return; }
        unique.add(row.key);
        works.push(row);
      });
      if (!works.length) { return; }
      const latest = works.sort(CachedCatalog.byAdded).slice(0, CachedHome.latestLimit).map((row: CatalogRecord) => row.item);
      const dated = snapshot.personCache?.catalogComplete === true || works.some((row: CatalogRecord) => row.addedAt !== 0);
      sections.push({ id: 'library-' + library.Id, kind: dated ? 'latest' : 'cached', name: library.Name,
        libraryId: library.Id, collectionType: library.CollectionType, items: latest });
    });
    return sections;
  }
}
