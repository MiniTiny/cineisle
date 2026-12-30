import { HomeSection, LibrarySnapshot, MediaItem } from '../model/Models';
import { JellyfinClient } from './JellyfinClient';
import { MediaIdentity } from '../utils/MediaIdentity';
import { CachedHome } from '../utils/CachedHome';
import { ExperienceState, projectAccountItems } from '../utils/Experience';
import { HomeFeedRequests, NextUpRequests } from '../utils/FeedRequests';

export function supportsHomeLibrary(library: MediaItem): boolean {
  return !library.CollectionType || ['movies', 'tvshows', 'boxsets'].includes(library.CollectionType);
}

// Filter only after the response has passed protocol validation. Keep server order and playback metadata.
export function homeShelfItems(kind: string, items: MediaItem[]): MediaItem[] {
  return items.filter((item: MediaItem) => {
    if (item.Type === 'Episode') {
      return validParent(item.SeriesId, item.Id) && validParent(item.SeasonId, item.Id) &&
        !MediaIdentity.same(item.SeriesId, item.SeasonId);
    }
    if (kind === 'nextup') { return false; }
    if (item.Type === 'Movie') { return true; }
    if (kind === 'resume') { return false; }
    if (item.Type === 'Season') { return validParent(item.SeriesId, item.Id); }
    return item.Type === 'Series' || item.Type === 'BoxSet';
  });
}

function validParent(id: string | undefined, child: string): boolean {
  return typeof id === 'string' && /^[a-zA-Z0-9-]+$/.test(id) && !MediaIdentity.same(id, child);
}

// Match the phone Android feed: resume, next up, then non-empty latest shelves per library.
export async function loadHome(client: JellyfinClient): Promise<HomeSection[]> {
  const results = await Promise.all([client.resume(HomeFeedRequests.resumeLimit), client.nextUp('', NextUpRequests.candidateLimit), client.libraries()]);
  const resume = homeShelfItems('resume', results[0]);
  const nextUp = homeShelfItems('nextup', results[1]);
  const libraries = results[2].filter(supportsHomeLibrary);
  const latest = await Promise.all(libraries.map((library: MediaItem) => client.latest(library.Id, HomeFeedRequests.latestLimit(library.Id))));
  const sections: HomeSection[] = [];
  if (resume.length) { sections.push({ id: 'resume', kind: 'resume', name: '', libraryId: '', items: resume }); }
  if (nextUp.length) { sections.push({ id: 'nextup', kind: 'nextup', name: '', libraryId: '', items: nextUp }); }
  libraries.forEach((library: MediaItem, index: number) => {
    const items = homeShelfItems('latest', latest[index]);
    if (items.length) { sections.push({ id: 'library-' + library.Id, kind: 'latest', name: library.Name, libraryId: library.Id, collectionType: library.CollectionType, items: items }); }
  });
  return sections;
}

export function cachedHome(snapshot: LibrarySnapshot, state?: ExperienceState): HomeSection[] {
  return CachedHome.sections(snapshot, snapshot.libraries.filter(supportsHomeLibrary), state);
}

// A saved online feed is only a partial list. Keep its order and unknown progress,
// and let the loader project the latest account state again on each publication.
export function savedHomePreview(sections: HomeSection[], state?: ExperienceState): HomeSection[] {
  const preview: HomeSection[] = [];
  sections.forEach((section: HomeSection) => {
    let items = homeShelfItems(section.kind, section.items);
    if (section.kind === 'resume' || section.kind === 'nextup') {
      const current = projectAccountItems(items, state);
      items = items.filter((_item: MediaItem, index: number) => {
        const data = current[index].UserData;
        const ticks = data?.PlaybackPositionTicks;
        if (section.kind === 'resume') { return ticks == undefined || ticks > 0; }
        return !data?.Played && (ticks == undefined || ticks === 0);
      });
    }
    if (items.length) {
      preview.push({ id: section.id, kind: section.kind, name: section.name, libraryId: section.libraryId,
        collectionType: section.collectionType, items: items });
    }
  });
  return preview;
}
