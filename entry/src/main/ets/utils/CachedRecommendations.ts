import { MediaIdentity } from './MediaIdentity';
import { CatalogPeople } from './CatalogPeople';
import { ActorSummary, LibrarySnapshot, MediaItem, Person } from '../model/Models';
import { Discovery, ExperienceState, Follow, applyPending, rankDiscoveries, uniqueWorks } from './Experience';
import { DiscoveryRules } from './DiscoveryRules';
import { catalogLowercase, catalogTrim } from './CatalogText';

export interface CachedRecommendationResult {
  items: MediaItem[];
  discoveries: Discovery[];
}

// Cached feed selection is independent of REST, navigation and playback-history writes.
export class CachedRecommendations {
  private static readonly rewatchResults: number = 30;

  private static identity(left: string, right: string): number {
    const a = MediaIdentity.key(left), b = MediaIdentity.key(right); return a < b ? -1 : a > b ? 1 : 0;
  }

  private static date(value: string | undefined): number {
    const result = Date.parse(value ?? '');
    return Number.isFinite(result) ? result : 0;
  }

  static select(snapshot: LibrarySnapshot, state: ExperienceState | undefined, discover: boolean): CachedRecommendationResult {
    const people = snapshot.personCache === undefined ? undefined : new CatalogPeople(snapshot.personCache);
    const works = applyPending(uniqueWorks(people ? people.visibleItems(snapshot.items) : snapshot.items), state?.pending ?? [], state?.positions ?? [])
      .filter((item: MediaItem) => item.Type === 'Movie' || item.Type === 'Series');
    if (!discover) {
      const items = works.filter((item: MediaItem) => item.UserData?.Played === true)
        .sort((left: MediaItem, right: MediaItem) =>
          CachedRecommendations.date(right.UserData?.LastPlayedDate) - CachedRecommendations.date(left.UserData?.LastPlayedDate) ||
          CachedRecommendations.identity(left.Id, right.Id))
        .slice(0, CachedRecommendations.rewatchResults);
      return { items: items, discoveries: [] };
    }

    const candidates = works.filter((item: MediaItem) => item.UserData?.Played !== true)
      .sort((left: MediaItem, right: MediaItem) =>
        CachedRecommendations.date(right.DateCreated) - CachedRecommendations.date(left.DateCreated) ||
        CachedRecommendations.identity(left.Id, right.Id))
      .slice(0, DiscoveryRules.candidateLimit);
    const followed = new Set((state?.follows ?? []).map((follow: Follow) => MediaIdentity.key(follow.id)));
    const names = new Map<string, string>();
    if (people) { people.persons().forEach((person: Person) => names.set(MediaIdentity.key(person.Id), person.Name)); }
    else { snapshot.actors.forEach((actor: ActorSummary) => names.set(MediaIdentity.key(actor.person.Id), actor.person.Name)); }
    const genreKey = (value: string): string => catalogLowercase(catalogTrim(value));
    const genres = new Set(works.filter((item: MediaItem) => item.UserData?.IsFavorite === true)
      .flatMap((item: MediaItem) => (item.Genres ?? []).map(genreKey)));
    const ranked = candidates.map((item: MediaItem): Discovery => {
      const actors = Array.from(new Set((people ? people.actorsFor(item) : item.People ?? [])
        .filter((person: Person) => person.Type === 'Actor' && followed.has(MediaIdentity.key(person.Id)))
        .map((person: Person) => names.get(MediaIdentity.key(person.Id)) ?? person.Name)));
      // The fixed offline source matches raw genres; display aliases and deduplication change its score.
      const matching = (item.Genres ?? []).filter((value: string) => genres.has(genreKey(value)));
      return { item: item, actors: actors, genres: matching, score: DiscoveryRules.score(actors.length, matching.length) };
    });
    const discoveries = rankDiscoveries(ranked, CachedRecommendations.identity);
    return { items: discoveries.map((value: Discovery) => value.item), discoveries: discoveries };
  }
}
