import { MediaIdentity } from './MediaIdentity';
import { CatalogCredit, CatalogItemFingerprint, CatalogPersonInput, CatalogPersonState, LibrarySnapshot, MediaItem, Person } from '../model/Models';

// The authoritative format is stricter than legacy nested credits and is checked before legacy cache fallbacks.
export function validCatalogPeople(value: CatalogPersonState): boolean {
  return validateCatalogPeople(value, new Set<string>());
}

// Validation already needs every fingerprint key to reject duplicates.
function validateCatalogPeople(value: CatalogPersonState, items: Set<string>): boolean {
  if (!value || typeof value !== 'object' || value.version !== CatalogPersonState.formatVersion ||
    !Array.isArray(value.people) || !Array.isArray(value.credits) || !Array.isArray(value.fingerprints)) { return false; }
  if (value.catalogComplete !== undefined && typeof value.catalogComplete !== 'boolean') { return false; }
  const people = new Set<string>();
  for (const person of value.people) {
    if (!person || typeof person.Id !== 'string' || !person.Id || people.has(MediaIdentity.key(person.Id)) ||
      typeof person.Name !== 'string' || person.Type !== 'Actor' ||
      (person.Role !== undefined && typeof person.Role !== 'string') ||
      (person.PrimaryImageTag !== undefined && typeof person.PrimaryImageTag !== 'string')) { return false; }
    people.add(MediaIdentity.key(person.Id));
  }
  const credits = new Set<string>();
  for (const credit of value.credits) {
    if (!credit || typeof credit.personId !== 'string' || !people.has(MediaIdentity.key(credit.personId)) || typeof credit.itemId !== 'string' || !/^[a-zA-Z0-9-]+$/.test(credit.itemId) ||
      !['Movie', 'Series'].includes(credit.itemType) || (credit.role !== undefined && typeof credit.role !== 'string')) { return false; }
    const key = JSON.stringify([MediaIdentity.key(credit.personId), MediaIdentity.key(credit.itemId)]);
    if (credits.has(key)) { return false; } credits.add(key);
  }
  for (const row of value.fingerprints) {
    if (!row || typeof row.itemId !== 'string' || !/^[a-zA-Z0-9-]+$/.test(row.itemId) || items.has(MediaIdentity.key(row.itemId)) ||
      !CatalogPeople.validSignature(row.signature)) { return false; }
    items.add(MediaIdentity.key(row.itemId));
  }
  return true;
}

// One builder per materialization. It consumes wire-boundary signatures, never MediaItem projection hashes.
export class CatalogPeople {
  private people: Map<string, Person> = new Map();
  private credits: Map<string, Map<string, CatalogCredit>> = new Map();
  private fingerprints: Map<string, string> = new Map();
  private catalogComplete: boolean = false;

  constructor(state: CatalogPersonState = new CatalogPersonState()) {
    if (!validCatalogPeople(state)) { throw new Error('catalog_sync_state_invalid'); }
    this.catalogComplete = state.catalogComplete === true;
    state.people.forEach((person: Person) => this.people.set(MediaIdentity.key(person.Id), CatalogPeople.copyPerson(person)));
    state.credits.forEach((credit: CatalogCredit) => {
      const works = this.credits.get(MediaIdentity.key(credit.itemId)) ?? new Map<string, CatalogCredit>();
      works.set(MediaIdentity.key(credit.personId), { ...credit }); this.credits.set(MediaIdentity.key(credit.itemId), works);
    });
    state.fingerprints.forEach((row: CatalogItemFingerprint) => this.fingerprints.set(MediaIdentity.key(row.itemId), row.signature));
  }
  static validSignature(value: string): boolean { return typeof value === 'string' && /^[a-f0-9]{64}$/.test(value); }
  private static copyPerson(person: Person): Person {
    const result: Person = { Id: person.Id, Name: person.Name, Type: 'Actor' };
    if (typeof person.Role === 'string') { result.Role = person.Role; }
    if (typeof person.PrimaryImageTag === 'string') { result.PrimaryImageTag = person.PrimaryImageTag; }
    return result;
  }

  static fromSnapshot(snapshot: LibrarySnapshot): CatalogPeople {
    // An intentionally empty authoritative state must never be reseeded from remote nested credits.
    if (snapshot.personCache !== undefined) { return new CatalogPeople(snapshot.personCache); }
    const result = new CatalogPeople();
    snapshot.actors.forEach((actor) => {
      const person = actor.person;
      if (person.Id && (person.Type === undefined || person.Type === 'Actor') && !result.people.has(MediaIdentity.key(person.Id))) {
        result.people.set(MediaIdentity.key(person.Id), CatalogPeople.copyPerson(person));
      }
    });
    const seen = new Set<string>();
    snapshot.items.forEach((item: MediaItem) => {
      if (!['Movie', 'Series'].includes(item.Type) || seen.has(MediaIdentity.key(item.Id))) { return; } seen.add(MediaIdentity.key(item.Id));
      const credits = new Map<string, CatalogCredit>();
      (item.People ?? []).filter((person: Person) => person.Type === 'Actor' && !!person.Id).forEach((person: Person) => {
        if (!result.people.has(MediaIdentity.key(person.Id))) { result.people.set(MediaIdentity.key(person.Id), CatalogPeople.copyPerson(person)); }
        const credit: CatalogCredit = { personId: person.Id, itemId: item.Id, itemType: item.Type };
        if (typeof person.Role === 'string') { credit.role = person.Role; }
        credits.set(MediaIdentity.key(person.Id), credit);
      });
      if (credits.size) { result.credits.set(MediaIdentity.key(item.Id), credits); }
    });
    // Legacy caches did not retain original DTOs; the first typed scan must establish real signatures.
    return result;
  }

  applyPage(rows: CatalogPersonInput[]): void {
    const seen = new Set<string>();
    rows.forEach((row: CatalogPersonInput) => {
      if (!row || !row.item || !CatalogPeople.validSignature(row.signature) || seen.has(MediaIdentity.key(row.item.Id))) {
        throw new Error('catalog_sync_state_invalid');
      }
      seen.add(MediaIdentity.key(row.item.Id));
    });
    const changed = rows.filter((row: CatalogPersonInput) => this.fingerprints.get(MediaIdentity.key(row.item.Id)) !== row.signature);
    const pagePeople = new Set<string>();
    changed.forEach((row: CatalogPersonInput) => {
      const item = row.item;
      const actors = (item.People ?? []).filter((person: Person) => person.Type === 'Actor');
      actors.forEach((person: Person) => {
        if (!pagePeople.has(MediaIdentity.key(person.Id))) {
          const copy = CatalogPeople.copyPerson(person), previous = this.people.get(MediaIdentity.key(person.Id));
          if (previous) { copy.Id = previous.Id; }
          this.people.set(MediaIdentity.key(person.Id), copy); pagePeople.add(MediaIdentity.key(person.Id));
        }
      });
      if (item.Type === 'Movie' || item.Type === 'Series') {
        const credits = new Map<string, CatalogCredit>();
        actors.forEach((person: Person) => {
          const credit: CatalogCredit = { personId: person.Id, itemId: item.Id, itemType: item.Type };
          if (typeof person.Role === 'string') { credit.role = person.Role; }
          credits.set(MediaIdentity.key(person.Id), credit);
        });
        // Only changed work profiles replace associations; empty credits explicitly delete their old links.
        this.credits.set(MediaIdentity.key(item.Id), credits);
      }
    });
    rows.forEach((row: CatalogPersonInput) => this.fingerprints.set(MediaIdentity.key(row.item.Id), row.signature));
  }

  remove(personId?: string): boolean {
    if (personId !== undefined && (typeof personId !== 'string' || !personId.trim())) { return false; }
    const changed = personId === undefined ? this.people.size > 0 : this.people.has(MediaIdentity.key(personId));
    if (personId === undefined) { this.people.clear(); this.credits.clear(); }
    else { this.people.delete(MediaIdentity.key(personId)); this.credits.forEach((credits: Map<string, CatalogCredit>) => credits.delete(MediaIdentity.key(personId))); }
    // Removing person metadata never invalidates a work's remote signature.
    return changed;
  }
  person(id: string): Person | undefined {
    const person = this.people.get(MediaIdentity.key(id)); return person ? CatalogPeople.copyPerson(person) : undefined;
  }
  persons(): Person[] { return Array.from(this.people.values()).map((person: Person) => CatalogPeople.copyPerson(person)); }
  // A complete catalog scopes browsing, while raw person records still count toward sync totals.
  includesActorProfile(workCount: number): boolean { return !this.catalogComplete || workCount > 0; }
  hasCatalogItem(id: string): boolean { return !this.catalogComplete || this.fingerprints.has(MediaIdentity.key(id)); }
  private static filterMembers(items: MediaItem[], complete: boolean, has: (key: string) => boolean): MediaItem[] {
    return complete ? items.filter((item: MediaItem) => has(MediaIdentity.key(item.Id))) : items;
  }
  static visibleSnapshotItems(snapshot: LibrarySnapshot): MediaItem[] {
    const state = snapshot.personCache;
    if (state === undefined) { return snapshot.items; }
    const keys = new Set<string>();
    if (!validateCatalogPeople(state, keys)) { throw new Error('catalog_sync_state_invalid'); }
    return CatalogPeople.filterMembers(snapshot.items, state.catalogComplete === true, (key: string) => keys.has(key));
  }
  visibleItems(items: MediaItem[]): MediaItem[] {
    return CatalogPeople.filterMembers(items, this.catalogComplete, (key: string) => this.fingerprints.has(key));
  }
  hasCredit(item: MediaItem, personId: string): boolean {
    return this.hasCatalogItem(item.Id) && this.credits.get(MediaIdentity.key(item.Id))?.get(MediaIdentity.key(personId))?.itemType === item.Type;
  }
  forgetItem(id: string): void { this.fingerprints.delete(MediaIdentity.key(id)); }
  actorsFor(item: MediaItem): Person[] {
    const result: Person[] = [];
    this.creditsFor(item).forEach((credit: CatalogCredit) => {
      const person = this.person(credit.personId);
      if (person) { person.Role = credit.role; result.push(person); }
    });
    return result;
  }
  cachedView(item: MediaItem): MediaItem {
    if (item.Type !== 'Movie' && item.Type !== 'Series') { return item; }
    return { ...item, People: [...(item.People ?? []).filter((person: Person) => person.Type !== 'Actor'), ...this.actorsFor(item)] };
  }
  creditsFor(item: MediaItem): CatalogCredit[] {
    if (!this.hasCatalogItem(item.Id)) { return []; }
    const credits = this.credits.get(MediaIdentity.key(item.Id)); if (!credits) { return []; }
    return Array.from(credits.values()).filter((credit: CatalogCredit) => credit.itemType === item.Type)
      .map((credit: CatalogCredit): CatalogCredit => ({ ...credit }));
  }
  snapshot(visibleItemIds?: string[]): CatalogPersonState {
    const visible = visibleItemIds === undefined ? undefined : new Set<string>(visibleItemIds.map((id: string) => MediaIdentity.key(id)));
    if (visible && Array.from(visible).some((id: string) => !this.fingerprints.has(MediaIdentity.key(id)))) { throw new Error('catalog_sync_state_invalid'); }
    const state = new CatalogPersonState(); state.people = this.persons();
    if (this.catalogComplete || visible !== undefined) { state.catalogComplete = true; }
    this.credits.forEach((credits: Map<string, CatalogCredit>) => credits.forEach((credit: CatalogCredit) => state.credits.push({ ...credit })));
    this.fingerprints.forEach((signature: string, itemId: string) => {
      if (!visible || visible.has(itemId)) { state.fingerprints.push({ itemId: itemId, signature: signature }); }
    });
    return state;
  }
}
