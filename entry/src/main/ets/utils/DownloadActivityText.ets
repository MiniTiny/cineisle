import { DownloadActivity } from './DownloadActivity';
import { text } from './Strings';

export function downloadActivityText(activity: DownloadActivity | undefined, progress: number): string {
  if (activity === DownloadActivity.Waiting) { return text('download_waiting'); }
  if (activity === DownloadActivity.Paused) { return text('download_paused'); }
  return text('download_progress', Math.floor(progress * 100));
}
