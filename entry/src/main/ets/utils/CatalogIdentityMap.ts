import { LibrarySnapshot, MediaItem, Person } from '../model/Models';
import { MediaIdentity } from './MediaIdentity';

// Per-publication aliases retain IDs already used by cached routes and user intents; original payloads remain untouched.
export class CatalogIdentityMap {
  private works: Map<string, string> = new Map();
  private people: Map<string, string> = new Map();
  private libraries: Map<string, string> = new Map();
  constructor(previous: LibrarySnapshot) {
    previous.items.forEach((item: MediaItem) => this.remember(this.works, item.Id));
    (previous.libraries ?? []).forEach((item: MediaItem) => this.remember(this.libraries, item.Id));
    (previous.personCache?.people ?? previous.actors.map((actor) => actor.person)).forEach((person: Person) => this.remember(this.people, person.Id));
    previous.items.forEach((item: MediaItem) => {
      if (item.SeriesId !== undefined) { this.remember(this.works, item.SeriesId); }
      if (item.SeasonId !== undefined) { this.remember(this.works, item.SeasonId); }
      (item.People ?? []).forEach((person: Person) => this.remember(this.people, person.Id));
    });
  }
  private remember(aliases: Map<string, string>, id: string): string {
    const key = MediaIdentity.key(id), known = aliases.get(key); if (known !== undefined) { return known; }
    aliases.set(key, id); return id;
  }
  workId(id: string): string { return this.remember(this.works, id); }
  libraryId(id: string): string { return this.remember(this.libraries, id); }
  project(items: MediaItem[]): MediaItem[] {
    // Register primary identities before parent references so a child cannot pick a different spelling for a known parent.
    items.forEach((item: MediaItem) => this.workId(item.Id));
    return items.map((item: MediaItem): MediaItem => {
      const copy: MediaItem = { ...item, Id: this.workId(item.Id) };
      if (item.SeriesId !== undefined) { copy.SeriesId = this.workId(item.SeriesId); }
      if (item.SeasonId !== undefined) { copy.SeasonId = this.workId(item.SeasonId); }
      if (item.People !== undefined) { copy.People = item.People.map((person: Person): Person => ({ ...person, Id: this.remember(this.people, person.Id) })); }
      return copy;
    });
  }
  projectLibraries(items: MediaItem[]): MediaItem[] { return items.map((item: MediaItem): MediaItem => ({ ...item, Id: this.libraryId(item.Id) })); }
}
