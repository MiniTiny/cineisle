import { DownloadFailureKind } from './DownloadFailure';
import { text } from './Strings';

export function downloadFailureText(kind?: DownloadFailureKind): string {
  if (kind === DownloadFailureKind.Space) { return text('download_failure_space'); }
  if (kind === DownloadFailureKind.Storage) { return text('download_failure_storage'); }
  if (kind === DownloadFailureKind.Server) { return text('download_failure_server'); }
  return text('download_failure_unknown');
}
