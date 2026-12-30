import { HomeSection, LibrarySnapshot, MediaItem } from '../model/Models';
import { JellyfinClient } from './JellyfinClient';
import { CachedHome } from '../utils/CachedHome';
import { ExperienceState, projectAccountItems } from '../utils/Experience';
import { HomeFeedRequests, NextUpRequests } from '../utils/FeedRequests';

export function supportsHomeLibrary(library: MediaItem): boolean {
  return !library.CollectionType || ['movies', 'tvshows', 'boxsets'].includes(library.CollectionType);
}

// Match the phone Android feed: resume, next up, then non-empty latest shelves per library.
export async function loadHome(client: JellyfinClient): Promise<HomeSection[]> {
  const results = await Promise.all([client.resume(HomeFeedRequests.resumeLimit), client.nextUp('', NextUpRequests.candidateLimit), client.libraries()]);
  const resume = results;
  const libraries = results[2].filter(supportsHomeLibrary);
  const latest = await Promise.all(libraries.map((library: MediaItem) => client.latest(library.Id, HomeFeedRequests.latestLimit(library.Id))));
  const sections: HomeSection[] = [];
  if (resume[0].length) { sections.push({ id: 'resume', kind: 'resume', name: '', libraryId: '', items: resume[0] }); }
  if (resume[1].length) { sections.push({ id: 'nextup', kind: 'nextup', name: '', libraryId: '', items: resume[1] }); }
  libraries.forEach((library: MediaItem, index: number) => {
    if (latest[index].length) { sections.push({ id: 'library-' + library.Id, kind: 'latest', name: library.Name, libraryId: library.Id, collectionType: library.CollectionType, items: latest[index] }); }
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
    if (section.kind !== 'resume' && section.kind !== 'nextup') {
      preview.push(section);
      return;
    }
    const current = projectAccountItems(section.items, state);
    const items = section.items.filter((_item: MediaItem, index: number) => {
      const data = current[index].UserData;
      const ticks = data?.PlaybackPositionTicks;
      if (section.kind === 'resume') { return ticks == undefined || ticks > 0; }
      return !data?.Played && (ticks == undefined || ticks === 0);
    });
    if (items.length) {
      preview.push({ id: section.id, kind: section.kind, name: section.name, libraryId: section.libraryId,
        collectionType: section.collectionType, items: items });
    }
  });
  return preview;
}
