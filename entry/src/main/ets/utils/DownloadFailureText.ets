import { DownloadFailureKind } from './DownloadFailure';
import { text } from './Strings';

export function downloadFailureText(kind?: DownloadFailureKind): string {
  if (kind === DownloadFailureKind.Space) { return text('download_failure_space'); }
  if (kind === DownloadFailureKind.Storage) { return text('download_failure_storage'); }
  if (kind === DownloadFailureKind.Server) { return text('download_failure_server'); }
  return text('download_failure_unknown');
}

// Only known, parameter-free preparation codes can be resolved directly. Old messages may already be formatted.
const preparationMessages: string[] = [
  'network_failed', 'no_download_source', 'no_media_source', 'download_not_allowed', 'download_exists',
  'download_network_restricted', 'download_space_check_failed', 'download_create_failed', 'cancel_download_failed',
  'api_response_invalid', 'api_numeric_range', 'login_required', 'permission_denied', 'account_switching'
];

export function downloadFailureMessage(kind?: DownloadFailureKind, failure?: string): string | undefined {
  if (kind) { return downloadFailureText(kind); }
  if (failure === 'cache_write_failed') { return text('download_failure_storage'); }
  if (failure === 'download_space_insufficient') { return text('download_failure_space'); }
  return failure && preparationMessages.includes(failure) ? text(failure) : undefined;
}
