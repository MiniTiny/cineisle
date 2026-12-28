import { CatalogScanPolicy } from './CatalogScanPolicy';
import { MediaIdentity } from './MediaIdentity';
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
  kindIndex?: number;
  kindTotals?: number[];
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
  version?: number;
  kindIndex?: number;
  signatures?: string[];
  requestId: string = '';
  libraryIndex: number = 0;
  startIndex: number = 0;
  total: number = 0;
  items: MediaItem[] = [];
}

// Only the current library's IDs are needed between slices; do not reparse all media payloads on every wake.
export class CatalogSyncIndex {
  version?: number;
  kindIndex?: number;
  requestId: string = '';
  pageCount: number = 0;
  libraryIndex: number = 0;
  ids: string[] = [];
}

export function typedCatalogSyncState(owner: string): CatalogSyncState {
  const state = new CatalogSyncState(owner); state.version = CatalogScanPolicy.version;
  state.kindIndex = 0; state.kindTotals = []; return state;
}

export function currentCatalogLibraryItems(state: CatalogSyncState): number {
  return state.version === CatalogScanPolicy.version ?
    (state.kindTotals ?? []).slice(0, state.kindIndex ?? 0).reduce((sum: number, count: number) => sum + count, 0) + state.offset : state.offset;
}

export function validCatalogSyncIndex(index: CatalogSyncIndex, state: CatalogSyncState): boolean {
  const typed = state.version === CatalogScanPolicy.version;
  return !!index && typeof index === 'object' && index.requestId === state.requestId &&
    index.pageCount === state.pageCount && index.libraryIndex === state.libraryIndex &&
    (typed ? index.version === CatalogScanPolicy.version && index.kindIndex === state.kindIndex : index.version === undefined || index.version === 1) &&
    Array.isArray(index.ids) && index.ids.length === currentCatalogLibraryItems(state) &&
    index.ids.every((id: string) => typeof id === 'string' && (typed ? MediaIdentity.canonical(id) === id : /^[a-zA-Z0-9-]+$/.test(id))) &&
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

function validLegacyCursor(state: CatalogSyncState): boolean {
  if (state.libraryTotals.length !== state.libraryIndex + (state.offset > 0 ? 1 : 0)) { return false; }
  const previous = state.libraryTotals.slice(0, state.libraryIndex).reduce((sum: number, count: number) => sum + count, 0);
  if (!nonnegative(previous) || state.processedItems !== previous + state.offset ||
    state.pageCount < state.libraryIndex + (state.offset > 0 ? 1 : 0) || state.pageCount > state.processedItems + state.libraryIndex ||
    state.publishedItems > state.processedItems) { return false; }
  if (state.offset === 0 ? state.total !== -1 : state.libraryIndex >= state.libraries.length ||
    state.total <= state.offset || state.libraryTotals[state.libraryIndex] !== state.total) { return false; }
  return true;
}

function validTypedCursor(state: CatalogSyncState): boolean {
  const kind = state.kindIndex;
  const totals = state.kindTotals;
  if (kind === undefined || !nonnegative(kind) || !Array.isArray(totals) || !totals.every(nonnegative) ||
    state.libraryTotals.length !== state.libraryIndex || totals.length !== kind + (state.offset > 0 ? 1 : 0)) { return false; }
  const current = state.libraryIndex < state.libraries.length ? state.libraries[state.libraryIndex] : undefined;
  if (current ? kind >= CatalogScanPolicy.kinds(current.CollectionType).length : kind !== 0 || totals.length !== 0) { return false; }
  const previous = state.libraryTotals.reduce((sum: number, count: number) => sum + count, 0);
  const processed = currentCatalogLibraryItems(state);
  const completedKinds = state.libraries.slice(0, state.libraryIndex).reduce((sum: number, library: MediaItem) =>
    sum + CatalogScanPolicy.kinds(library.CollectionType).length, 0) + kind;
  if (!nonnegative(previous) || !nonnegative(processed) || state.processedItems !== previous + processed ||
    state.pageCount < completedKinds + (state.offset > 0 ? 1 : 0) || state.pageCount > state.processedItems + completedKinds ||
    state.publishedItems > state.processedItems) { return false; }
  return state.offset === 0 ? state.total === -1 : !!current && state.total > state.offset && totals[kind] === state.total;
}

export function validCatalogSyncState(state: CatalogSyncState, owner: string): boolean {
  if (!state || typeof state !== 'object' || ![1, CatalogScanPolicy.version].includes(state.version) || state.owner !== owner ||
    ![CatalogSyncPhase.Idle, CatalogSyncPhase.Queued, CatalogSyncPhase.Running, CatalogSyncPhase.Waiting,
      CatalogSyncPhase.Blocked, CatalogSyncPhase.Failed, CatalogSyncPhase.Cancelled, CatalogSyncPhase.Complete].includes(state.phase) ||
    ![CatalogSyncIssue.None, CatalogSyncIssue.Network, CatalogSyncIssue.Authentication, CatalogSyncIssue.Data,
      CatalogSyncIssue.Storage, CatalogSyncIssue.Schedule].includes(state.issue) || typeof state.initialized !== 'boolean') { return false; }
  if (state.completion !== undefined && !validCatalogCompletion(state.completion)) { return false; }
  const numbers: number[] = [state.requestedAt, state.updatedAt, state.failures, state.nextRetryAt, state.libraryIndex,
    state.offset, state.pageCount, state.processedItems, state.publishedItems, state.publishedActors];
  if (!numbers.every(nonnegative) || state.failures > CatalogWorkPolicy.maxRetries + 1 ||
    !Number.isSafeInteger(state.total) || state.total < -1 || !Array.isArray(state.libraries) ||
    !state.libraries.every((library: MediaItem) => validMediaItem(library) && (state.version === 1 ? SyncCatalogPolicy.supportsLibrary(library.CollectionType) : CatalogScanPolicy.library(library))) ||
    new Set<string>(state.libraries.map((library: MediaItem) => state.version === 1 ? library.Id : MediaIdentity.key(library.Id))).size !== state.libraries.length ||
    !Array.isArray(state.libraryTotals) || !state.libraryTotals.every(nonnegative)) { return false; }
  if (state.libraryIndex > state.libraries.length || !(state.version === 1 ? validLegacyCursor(state) : validTypedCursor(state))) { return false; }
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
    page.items.length > (state.version === 1 ? SyncCatalogPolicy.pageItems : CatalogScanPolicy.pageItems) || page.startIndex + page.items.length > page.total ||
    (!page.items.length && page.startIndex !== page.total)) { return false; }
  const type = state.libraries[state.libraryIndex].CollectionType;
  if (state.version === CatalogScanPolicy.version) {
    if (page.kindIndex === undefined || !nonnegative(page.kindIndex) || page.kindIndex >= CatalogScanPolicy.kinds(type).length) { return false; }
    return page.version === CatalogScanPolicy.version && page.kindIndex === state.kindIndex &&
      Array.isArray(page.signatures) && page.signatures.length === page.items.length &&
      page.signatures.every((signature: string) => typeof signature === 'string' && /^[a-f0-9]{64}$/.test(signature)) &&
      (page.startIndex + page.items.length === page.total || page.items.length === CatalogScanPolicy.pageItems) &&
      page.items.every((item: MediaItem) => validMediaItem(item) && CatalogScanPolicy.item(item, type, state.kindIndex ?? -1)) &&
      new Set<string>(page.items.map((item: MediaItem) => MediaIdentity.key(item.Id))).size === page.items.length;
  }
  if (page.version !== undefined && page.version !== 1) { return false; }

  return page.items.every((item: MediaItem) => validMediaItem(item) && SyncCatalogPolicy.acceptsItem(item, type)) &&
    new Set<string>(page.items.map((item: MediaItem) => item.Id)).size === page.items.length;
}

// Applied only after a complete page is durable; completion still requires separate snapshot publication.
export function advanceCatalogSync(state: CatalogSyncState, page: CatalogSyncPage, nowMs: number): void {
  state.pageCount += 1; state.processedItems += page.items.length; state.updatedAt = nowMs;
  if (state.version === CatalogScanPolicy.version) {
    const kind = state.kindIndex ?? 0, totals = state.kindTotals!;
    totals[kind] = page.total; state.offset += page.items.length;
    if (state.offset === page.total) {
      state.kindIndex = kind + 1; state.offset = 0; state.total = -1;
      if (state.kindIndex === CatalogScanPolicy.kinds(state.libraries[state.libraryIndex].CollectionType).length) {
        state.libraryTotals.push(totals.reduce((sum: number, count: number) => sum + count, 0));
        state.libraryIndex += 1; state.kindIndex = 0; state.kindTotals = [];
      }
    } else { state.total = page.total; }
    return;
  }

  state.libraryTotals[state.libraryIndex] = page.total;
  state.offset += page.items.length;
  if (state.offset === page.total) { state.libraryIndex += 1; state.offset = 0; state.total = -1; }
  else { state.total = page.total; }
}
