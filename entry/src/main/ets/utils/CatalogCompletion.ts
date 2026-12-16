import { MediaItem } from '../model/Models';

// Historical counters for one durably completed catalog job, independent of later cache edits.
export interface CatalogCompletion {
  completedAt: number;
  movies: number;
  shows: number;
  episodes: number;
  actors: number;
}

export function catalogCompletion(items: MediaItem[], actors: number, completedAt: number): CatalogCompletion {
  let movies = 0; let shows = 0; let episodes = 0;
  // The scanner has already validated and deduplicated item identities. Seasons are not a displayed category.
  for (const item of items) {
    if (item.Type === 'Movie') { movies++; }
    else if (item.Type === 'Series') { shows++; }
    else if (item.Type === 'Episode') { episodes++; }
  }
  return { completedAt: completedAt, movies: movies, shows: shows, episodes: episodes, actors: actors };
}

export function validCatalogCompletion(value: CatalogCompletion): boolean {
  if (!value || typeof value !== 'object' || Array.isArray(value)) { return false; }
  const numbers: number[] = [value.completedAt, value.movies, value.shows, value.episodes, value.actors];
  return numbers.every((number: number) => Number.isSafeInteger(number) && number >= 0) &&
    Number.isSafeInteger(value.movies + value.shows + value.episodes) &&
    Number.isFinite(new Date(value.completedAt).getTime());
}
