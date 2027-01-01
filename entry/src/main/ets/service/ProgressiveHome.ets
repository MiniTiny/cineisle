import { HomeSection, MediaItem } from '../model/Models';
import { ClientRead, JellyfinClient } from './JellyfinClient';
import { mediaReadConnectionFailure, ReadFailure } from '../utils/Failures';
import { MediaIdentity } from '../utils/MediaIdentity';
import { NetworkPolicy } from '../utils/NetworkOptions';
import { authorizationFailure } from '../utils/Experience';
import { ExperienceStore, PlaybackRead } from './ExperienceStore';
import { homeShelfItems, projectHomeItems, supportsHomeLibrary } from './HomeFeed';
import { HomeFeedRequests, NextUpRequests } from '../utils/FeedRequests';

export interface HomeFailure { id: string; name: string; message: string; reason?: ReadFailure; attempt?: number }
export interface HomeUpdate { sections: HomeSection[]; failures: HomeFailure[]; busy: boolean; cached: boolean; error?: Error; localChange?: boolean }
interface HomeRead extends ClientRead { releasePlayback?: () => void }
interface HomeRequest { collectionType?: string; id: string; kind: string; name: string; libraryId: string; fetch: (read: ClientRead) => Promise<MediaItem[]> }

// One account/page owns this loader. Four shared slots include independent retries.
export class ProgressiveHome {
  private static readonly maxActiveRequests: number = 4;
  private initialRequests: HomeRequest[] = [];
  private requests: HomeRequest[] = [];
  private sections: Map<string, HomeSection> = new Map();
  private errors: Map<string, HomeFailure> = new Map();
  private pending: Set<string> = new Set();
  private queue: HomeRequest[] = [];
  private failureAttempt: number = 0;
  private active: number = 0;
  private alive: boolean = true;
  private removedIds: Set<string> = new Set<string>();
  private cachedIds: Set<string> = new Set<string>();
  private complete: (() => void) | undefined = undefined;
  private client: JellyfinClient;
  private publish: (value: HomeUpdate) => void;
  private owns: () => boolean;
  private store?: ExperienceStore;
  private reads: Set<HomeRead> = new Set();
  private displayed?: PlaybackRead;
  private releaseDisplayed?: () => void;

  constructor(client: JellyfinClient, publish: (value: HomeUpdate) => void, owns: () => boolean = () => true,
    store?: ExperienceStore) {
    this.client = client;
    this.publish = publish;
    this.owns = owns;
    this.store = store;
  }

  hasPendingReads(): boolean {
    return this.alive && this.pending.size > 0 && this.owns();
  }

  private current(): boolean {
    if (this.alive && !this.owns()) { this.cancel(); }
    return this.alive;
  }

  cancel(): void {
    if (!this.alive) { return; }
    this.alive = false;
    this.queue = [];
    this.pending.clear();
    this.watchDisplayed(false);
    this.reads.forEach((read: HomeRead) => {
      read.releasePlayback?.();
      read.cancel?.();
    });
    this.reads.clear();
    this.complete?.();
    this.complete = undefined;
  }
  isCached(id: string): boolean { return this.cachedIds.has(id); }

  removeItem(id: string): void {
    if (!this.current()) { return; }
    if (this.pending.size) { this.removedIds.add(MediaIdentity.key(id)); }
    let changed = false;
    this.sections.forEach((section: HomeSection, key: string) => {
      const kept = section.items.filter((item: MediaItem) => !MediaIdentity.same(item.Id, id));
      if (kept.length === section.items.length) { return; }
      changed = true;
      if (kept.length) { section.items = kept; }
      else { this.sections.delete(key); this.cachedIds.delete(key); }
    });
    if (changed) { this.emit(true); }
  }

  private reconcileLibraries(libraries: MediaItem[]): void {
    const byKey = new Map<string, MediaItem>();
    libraries.forEach((library: MediaItem) => byKey.set(MediaIdentity.key(library.Id), library));
    this.sections.delete('cached');
    this.cachedIds.delete('cached');
    Array.from(this.sections.values()).forEach((section: HomeSection) => {
      if (!section.libraryId) { return; }
      const library = byKey.get(MediaIdentity.key(section.libraryId));
      if (library && section.libraryId === library.Id && section.name === library.Name &&
        section.collectionType === library.CollectionType) { return; }
      this.sections.delete(section.id);
      const cached = this.cachedIds.delete(section.id);
      if (!library) { return; }
      const id = 'library-' + library.Id;
      this.sections.set(id, { id: id, kind: section.kind, libraryId: library.Id, name: library.Name,
        collectionType: library.CollectionType, items: section.items });
      if (cached) { this.cachedIds.add(id); }
    });
  }

  private discardPreview(id: string): void {
    if (this.cachedIds.delete(id)) { this.sections.delete(id); }
  }

  // Existing cards only need confirmations since their last publication. A new
  // request, including a retry, gets its own window starting at dispatch.
  private watchDisplayed(active: boolean): void {
    if (active && this.displayed && !this.displayed.changed) { return; }
    this.releaseDisplayed?.();
    this.displayed = active && this.store ? new PlaybackRead() : undefined;
    this.releaseDisplayed = this.displayed ? this.store?.trackPlaybackRead(this.displayed) : undefined;
  }

  private emit(localChange: boolean = false, receivedId: string = '', received?: PlaybackRead): void {
    if (!this.alive) { return; }
    if (this.cachedIds.size && !NetworkPolicy.cacheAllowed()) {
      this.cachedIds.forEach((id: string) => this.discardPreview(id));
    }
    const state = this.store?.snapshot('playback', this.displayed);
    const incoming = receivedId && received?.changed ? this.store?.snapshot('playback', received) : state;
    this.watchDisplayed(this.pending.size > 0);
    const sections: HomeSection[] = [];
    for (const request of this.requests) {
      const section = this.sections.get(request.id);
      if (!section) { continue; }
      const items = projectHomeItems(section.kind, section.items, request.id === receivedId ? incoming : state);
      // Acknowledgement between responses must not let a later shelf restore stale progress.
      // A fresh response for this section replaces it in run().
      if (!items.length) {
        this.sections.delete(request.id);
        this.cachedIds.delete(request.id);
        continue;
      }
      section.items = items;
      sections.push({ id: section.id, kind: section.kind, name: section.name, libraryId: section.libraryId,
        collectionType: section.collectionType, items: items });
    }
    const update: HomeUpdate = { sections: sections,
      failures: Array.from(this.errors.values()), busy: this.pending.size > 0, cached: this.cachedIds.size > 0 };
    if (localChange) { update.localChange = true; }
    this.publish(update);
  }
  start(preview: HomeSection[]): Promise<void> {
    if (!this.current()) { return Promise.resolve(); }
    if (!NetworkPolicy.cacheAllowed()) { preview = []; }
    const finished = new Promise<void>((resolve) => { this.complete = resolve; });
    this.initialRequests = [
      { id: 'resume', kind: 'resume', name: '', libraryId: '', fetch: (read: ClientRead) => this.client.resume(HomeFeedRequests.resumeLimit, read) },
      { id: 'nextup', kind: 'nextup', name: '', libraryId: '', fetch: (read: ClientRead) => this.client.nextUp('', NextUpRequests.candidateLimit, read) },
      { id: 'libraries', kind: '', name: '', libraryId: '', fetch: (read: ClientRead) => this.client.libraries(read) }
    ];
    this.requests = [...this.initialRequests];
    preview.forEach((section: HomeSection) => {
      this.sections.set(section.id, section);
      this.cachedIds.add(section.id);
    });
    // Cached latest shelves keep their position until the current views response establishes order.
    preview.filter((s: HomeSection) => s.libraryId).forEach((s: HomeSection) => this.requests.push({ id: s.id, kind: s.kind, name: s.name, libraryId: s.libraryId, collectionType: s.collectionType, fetch: (read: ClientRead) => this.client.latest(s.libraryId, HomeFeedRequests.latestLimit(s.libraryId), read) }));
    preview.filter((s: HomeSection) => s.id === 'cached').forEach((s: HomeSection) => this.requests.push({ id: s.id, kind: s.kind, name: s.name, libraryId: '', fetch: async () => [] }));
    // A fast response can complete during a preview update. Register the whole batch before publishing.
    this.initialRequests.forEach((r: HomeRequest) => {
      this.pending.add(r.id);
      this.queue.push(r);
    });
    this.emit();
    this.drain();
    return finished;
  }
  retry(id: string): void {
    const request = this.requests.find((r: HomeRequest) => r.id === id);
    if (request && !this.pending.has(id) && this.current()) { this.errors.delete(id); this.enqueue(request); }
  }
  private enqueue(request: HomeRequest): void {
    this.pending.add(request.id); this.queue.push(request); this.emit(); this.drain();
  }
  private drain(): void {
    while (this.current() && this.active < ProgressiveHome.maxActiveRequests && this.queue.length) {
      const request = this.queue.shift()!; ++this.active; this.run(request);
    }
  }
  private async run(request: HomeRequest): Promise<void> {
    const read: HomeRead = { current: (): boolean => this.current() };
    const confirmations = request.id !== 'libraries' && this.store ? new PlaybackRead() : undefined;
    if (confirmations) { read.releasePlayback = this.store?.trackPlaybackRead(confirmations); }
    this.reads.add(read);
    let receivedId = '';
    try {
      let items = await request.fetch(read);
      if (!this.current()) { return; }
      if (request.id === 'libraries') {
        const libraries = items.filter(supportsHomeLibrary);
        this.reconcileLibraries(libraries);
        this.requests = [...this.initialRequests];
        libraries.forEach((i: MediaItem) => {
          const next: HomeRequest = { id: 'library-' + i.Id, kind: 'latest', name: i.Name, libraryId: i.Id, collectionType: i.CollectionType, fetch: (read: ClientRead) => this.client.latest(i.Id, HomeFeedRequests.latestLimit(i.Id), read) };
          this.requests.push(next); this.enqueue(next);
        });
      } else {
        items = homeShelfItems(request.kind, items);
        receivedId = request.id;
        if (this.removedIds.size) {
          items = items.filter((item: MediaItem) => !this.removedIds.has(MediaIdentity.key(item.Id)));
        }
        if (items.length) {
          this.sections.set(request.id, { id: request.id, kind: request.kind, name: request.name,
            libraryId: request.libraryId, collectionType: request.collectionType, items: items });
        } else { this.sections.delete(request.id); }
      }
      this.cachedIds.delete(request.id);
      this.errors.delete(request.id);
    } catch (e) {
      if (!this.current()) { return; }
      const error = e as Error;
      if (authorizationFailure(error)) {
        this.sections.clear(); this.errors.clear(); this.pending.clear(); this.cachedIds.clear();
          this.cancel();
          // Authorization ends this loader; a section retry cannot revive it.
          this.publish({ sections: [], failures: [], busy: false, cached: false, error: error });
          return;
      }
      if (!mediaReadConnectionFailure(error)) {
        if (request.id === 'libraries') {
          // A failed views read invalidates the library previews, including the legacy flat shelf.
          this.cachedIds.forEach((id: string) => {
            if (id === 'cached' || this.sections.get(id)?.libraryId) { this.discardPreview(id); }
          });
        } else {
          this.discardPreview(request.id);
        }
      }
      this.errors.set(request.id, { id: request.id, name: request.name, message: error.message,
        reason: new ReadFailure(error), attempt: ++this.failureAttempt });
    } finally {
      this.reads.delete(read);
      --this.active; this.pending.delete(request.id);
      // A later refresh or retry can show a title restored on the server.
      if (!this.pending.size) { this.removedIds.clear(); }
      try { this.emit(false, receivedId, confirmations); }
      finally { read.releasePlayback?.(); }
      this.drain();
      if (this.alive && this.pending.size === 0) { this.complete?.(); this.complete = undefined; }
    }
  }
}
