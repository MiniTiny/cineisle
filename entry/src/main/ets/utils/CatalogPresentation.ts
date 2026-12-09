import { CatalogSyncState, CatalogSyncPhase, CatalogSyncIssue, activeCatalogSync } from './CatalogSync';

export enum CatalogMenuAction { None, Start, Cancel, Repair }

export class CatalogTaskView {
  key: string = '';
  values: Array<string | number> = [];
  active: boolean = false;
  canStart: boolean = true;
  canRepair: boolean = false;
  retryAt: number = 0;
}

// Persisted task state is independent of a page's transient click/Promise state.
export function catalogTaskView(state?: CatalogSyncState, readError: string = '', offline: boolean = false,
  cleanupFailed: boolean = false): CatalogTaskView {
  const view = new CatalogTaskView();
  if (readError) {
    view.key = readError; view.canStart = false; view.canRepair = readError === 'catalog_sync_state_invalid'; return view;
  }
  if (!state || state.phase === CatalogSyncPhase.Idle) { return view; }
  view.active = activeCatalogSync(state); view.canStart = !view.active;
  view.canRepair = !view.active && (cleanupFailed || state.issue === CatalogSyncIssue.Storage);
  if (view.active && offline) { view.key = 'catalog_sync_paused'; view.values = [state.processedItems]; return view; }
  switch (state.phase) {
    case CatalogSyncPhase.Queued: view.key = 'catalog_sync_queued'; view.values = [state.processedItems]; break;
    case CatalogSyncPhase.Running: view.key = 'catalog_sync_running'; view.values = [state.processedItems]; break;
    case CatalogSyncPhase.Waiting:
      view.key = 'catalog_sync_waiting'; view.values = [state.failures, state.processedItems]; view.retryAt = state.nextRetryAt; break;
    case CatalogSyncPhase.Blocked: view.key = 'catalog_sync_auth_required'; break;
    case CatalogSyncPhase.Failed:
      view.key = state.issue === CatalogSyncIssue.Network ? 'catalog_sync_exhausted' :
        state.issue === CatalogSyncIssue.Storage ? 'catalog_sync_storage_failed' : 'sync_incomplete'; break;
    case CatalogSyncPhase.Cancelled: view.key = 'sync_cancelled'; break;
    case CatalogSyncPhase.Complete: view.key = 'sync_complete'; view.values = [state.publishedItems, state.publishedActors]; break;
  }
  return view;
}
