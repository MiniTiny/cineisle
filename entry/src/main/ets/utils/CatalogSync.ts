import { MediaItem } from '../model/Models';
import { validMediaItem } from './Cache';
import { SyncCatalogPolicy } from './SyncPolicy';
import { CatalogCompletion, validCatalogCompletion } from './CatalogCompletion';

// A distinct job from the user-edit outbox. OS cadence is not a retry deadline.
export class CatalogWorkPolicy {
  static readonly executionBudgetMs: number = 80000;
  static readonly metadataTimeoutMs: number = 30000;
  static readonly repeatCycleMs: number = 2 * 60 * 60 * 1000;
  static readonly foregroundDebounceMs: number = 500;
  // Frozen Android retries runAttemptCount 0..4, then stops after attempt 5 fails.
  static readonly maxRetries: number = 5;
  static readonly initialRetryDelayMs: number = 30000;
  static retryAt(nowMs: number, failures: number): number {
    if (!Number.isSafeInteger(nowMs) || nowMs < 0 || !Number.isSafeInteger(failures) || failures < 1 || failures > CatalogWorkPolicy.maxRetries) {
      throw new Error('invalid_catalog_retry');
    }
    return nowMs + CatalogWorkPolicy.initialRetryDelayMs * Math.pow(2, failures - 1);
  }
}

export enum CatalogSyncPhase {
  Idle = 'idle', Queued = 'queued', Running = 'running', Waiting = 'waiting',
  Blocked = 'blocked', Failed = 'failed', Cancelled = 'cancelled', Complete = 'complete'
}
export enum CatalogSyncIssue {
  None = '', Network = 'network', Authentication = 'authentication',
  Data = 'data', Storage = 'storage', Schedule = 'schedule'
}

// The small header is safe to read for UI status; media payloads live in separate pages.
export class CatalogSyncState {
  version: number = 1;
  owner: string;
  requestId: string = '';
  phase: CatalogSyncPhase = CatalogSyncPhase.Idle;
  issue: CatalogSyncIssue = CatalogSyncIssue.None;
  requestedAt: number = 0;
  updatedAt: number = 0;
  failures: number = 0;
  nextRetryAt: number = 0;
  initialized: boolean = false;
  libraries: MediaItem[] = [];
  libraryIndex: number = 0;
  offset: number = 0;
  total: number = -1;
  libraryTotals: number[] = [];
  pageCount: number = 0;
  processedItems: number = 0;
  publishedItems: number = 0;
  publishedActors: number = 0;
  // Retained while later attempts are queued, cancelled or fail. Written with the completed job header.
  completion?: CatalogCompletion;
  constructor(owner: string) { this.owner = owner; }
}

export class CatalogSyncPage {
  requestId: string = '';
  libraryIndex: number = 0;
  startIndex: number = 0;
  total: number = 0;
  items: MediaItem[] = [];
}

// Only the current library's IDs are needed between slices; do not reparse all media payloads on every wake.
export class CatalogSyncIndex {
  requestId: string = '';
  pageCount: number = 0;
  libraryIndex: number = 0;
  ids: string[] = [];
}

export function validCatalogSyncIndex(index: CatalogSyncIndex, state: CatalogSyncState): boolean {
  return !!index && typeof index === 'object' && index.requestId === state.requestId &&
    index.pageCount === state.pageCount && index.libraryIndex === state.libraryIndex &&
    Array.isArray(index.ids) && index.ids.length === state.offset &&
    index.ids.every((id: string) => typeof id === 'string' && /^[a-zA-Z0-9-]+$/.test(id)) &&
    new Set<string>(index.ids).size === index.ids.length;
}

export interface CatalogPublishedCounts { items: number; actors: number; completion?: CatalogCompletion }

export class CatalogScanDeferred extends Error {
  constructor() { super('catalog_sync_deferred'); }
}

export function activeCatalogSync(state: CatalogSyncState): boolean {
  return [CatalogSyncPhase.Queued, CatalogSyncPhase.Running, CatalogSyncPhase.Waiting].includes(state.phase);
}
export function validCatalogRequestId(value: string): boolean {
  return typeof value === 'string' && /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(value);
}
function nonnegative(value: number): boolean { return Number.isSafeInteger(value) && value >= 0; }

export function validCatalogSyncState(state: CatalogSyncState, owner: string): boolean {
  if (!state || typeof state !== 'object' || state.version !== 1 || state.owner !== owner ||
    ![CatalogSyncPhase.Idle, CatalogSyncPhase.Queued, CatalogSyncPhase.Running, CatalogSyncPhase.Waiting,
      CatalogSyncPhase.Blocked, CatalogSyncPhase.Failed, CatalogSyncPhase.Cancelled, CatalogSyncPhase.Complete].includes(state.phase) ||
    ![CatalogSyncIssue.None, CatalogSyncIssue.Network, CatalogSyncIssue.Authentication, CatalogSyncIssue.Data,
      CatalogSyncIssue.Storage, CatalogSyncIssue.Schedule].includes(state.issue) || typeof state.initialized !== 'boolean') { return false; }
  if (state.completion !== undefined && !validCatalogCompletion(state.completion)) { return false; }
  const numbers: number[] = [state.requestedAt, state.updatedAt, state.failures, state.nextRetryAt, state.libraryIndex,
    state.offset, state.pageCount, state.processedItems, state.publishedItems, state.publishedActors];
  if (!numbers.every(nonnegative) || state.failures > CatalogWorkPolicy.maxRetries + 1 ||
    !Number.isSafeInteger(state.total) || state.total < -1 || !Array.isArray(state.libraries) ||
    !state.libraries.every((library: MediaItem) => validMediaItem(library) && SyncCatalogPolicy.supportsLibrary(library.CollectionType)) ||
    new Set<string>(state.libraries.map((library: MediaItem) => library.Id)).size !== state.libraries.length ||
    !Array.isArray(state.libraryTotals) || !state.libraryTotals.every(nonnegative)) { return false; }
  if (state.libraryIndex > state.libraries.length || state.libraryTotals.length !== state.libraryIndex + (state.offset > 0 ? 1 : 0)) { return false; }
  const previous = state.libraryTotals.slice(0, state.libraryIndex).reduce((sum: number, count: number) => sum + count, 0);
  if (!nonnegative(previous) || state.processedItems !== previous + state.offset ||
    state.pageCount < state.libraryIndex + (state.offset > 0 ? 1 : 0) || state.pageCount > state.processedItems + state.libraryIndex ||
    state.publishedItems > state.processedItems) { return false; }
  if (state.offset === 0 ? state.total !== -1 : state.libraryIndex >= state.libraries.length ||
    state.total <= state.offset || state.libraryTotals[state.libraryIndex] !== state.total) { return false; }
  if (!state.initialized && (state.libraries.length || state.libraryIndex || state.offset || state.pageCount || state.processedItems)) { return false; }
  if (state.phase === CatalogSyncPhase.Idle) {
    return state.requestId === '' && state.issue === CatalogSyncIssue.None && !state.initialized &&
      !state.requestedAt && !state.updatedAt && !state.failures && !state.nextRetryAt && !state.publishedItems && !state.publishedActors;
  }
  if (!validCatalogRequestId(state.requestId)) { return false; }
  if (activeCatalogSync(state) && state.failures > CatalogWorkPolicy.maxRetries) { return false; }
  if ([CatalogSyncPhase.Queued, CatalogSyncPhase.Running].includes(state.phase) &&
    ![CatalogSyncIssue.None, CatalogSyncIssue.Schedule].includes(state.issue)) { return false; }
  if (state.phase === CatalogSyncPhase.Waiting && (!state.nextRetryAt || state.issue !== CatalogSyncIssue.Network ||
    !state.failures || state.failures > CatalogWorkPolicy.maxRetries)) { return false; }
  if (state.phase !== CatalogSyncPhase.Waiting && state.nextRetryAt !== 0) { return false; }
  if (state.phase === CatalogSyncPhase.Blocked && state.issue !== CatalogSyncIssue.Authentication) { return false; }
  if (state.phase === CatalogSyncPhase.Failed && ![CatalogSyncIssue.Network, CatalogSyncIssue.Data, CatalogSyncIssue.Storage].includes(state.issue)) { return false; }
  if (state.phase === CatalogSyncPhase.Cancelled && state.issue !== CatalogSyncIssue.None) { return false; }
  if (state.phase === CatalogSyncPhase.Complete) {
    const completion = state.completion;
    return state.initialized && state.libraryIndex === state.libraries.length && state.issue === CatalogSyncIssue.None &&
      (completion === undefined || (completion.completedAt === state.updatedAt && completion.actors === state.publishedActors &&
        completion.movies + completion.shows + completion.episodes <= state.publishedItems));
  }
  return !state.publishedItems && !state.publishedActors;
}

export function validCatalogSyncPage(page: CatalogSyncPage, state: CatalogSyncState): boolean {
  if (!page || typeof page !== 'object' || !state.initialized || state.libraryIndex >= state.libraries.length ||
    page.requestId !== state.requestId || page.libraryIndex !== state.libraryIndex || page.startIndex !== state.offset ||
    !nonnegative(page.total) || (state.total >= 0 && page.total !== state.total) || !Array.isArray(page.items) ||
    page.items.length > SyncCatalogPolicy.pageItems || page.startIndex + page.items.length > page.total ||
    (!page.items.length && page.startIndex !== page.total)) { return false; }
  const type = state.libraries[state.libraryIndex].CollectionType;
  return page.items.every((item: MediaItem) => validMediaItem(item) && SyncCatalogPolicy.acceptsItem(item, type)) &&
    new Set<string>(page.items.map((item: MediaItem) => item.Id)).size === page.items.length;
}

// Applied only after a complete page is durable; completion still requires separate snapshot publication.
export function advanceCatalogSync(state: CatalogSyncState, page: CatalogSyncPage, nowMs: number): void {
  state.pageCount += 1; state.processedItems += page.items.length; state.updatedAt = nowMs;
  state.libraryTotals[state.libraryIndex] = page.total;
  state.offset += page.items.length;
  if (state.offset === page.total) { state.libraryIndex += 1; state.offset = 0; state.total = -1; }
  else { state.total = page.total; }
}
