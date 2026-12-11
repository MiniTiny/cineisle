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
    return left < right ? -1 : left > right ? 1 : 0;
  }

  private static date(value: string | undefined): number {
    const result = Date.parse(value ?? '');
    return Number.isFinite(result) ? result : 0;
  }

  static select(snapshot: LibrarySnapshot, state: ExperienceState | undefined, discover: boolean): CachedRecommendationResult {
    const works = applyPending(uniqueWorks(snapshot.items), state?.pending ?? [], state?.positions ?? [])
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
    const followed = new Set((state?.follows ?? []).map((follow: Follow) => follow.id));
    const names = new Map<string, string>();
    snapshot.actors.forEach((actor: ActorSummary) => names.set(actor.person.Id, actor.person.Name));
    const genreKey = (value: string): string => catalogLowercase(catalogTrim(value));
    const genres = new Set(works.filter((item: MediaItem) => item.UserData?.IsFavorite === true)
      .flatMap((item: MediaItem) => (item.Genres ?? []).map(genreKey)));
    const ranked = candidates.map((item: MediaItem): Discovery => {
      const actors = Array.from(new Set((item.People ?? [])
        .filter((person: Person) => person.Type === 'Actor' && followed.has(person.Id))
        .map((person: Person) => names.get(person.Id) ?? person.Name)));
      // The fixed offline source matches raw genres; display aliases and deduplication change its score.
      const matching = (item.Genres ?? []).filter((value: string) => genres.has(genreKey(value)));
      return { item: item, actors: actors, genres: matching, score: DiscoveryRules.score(actors.length, matching.length) };
    });
    const discoveries = rankDiscoveries(ranked, CachedRecommendations.identity);
    return { items: discoveries.map((value: Discovery) => value.item), discoveries: discoveries };
  }
}
