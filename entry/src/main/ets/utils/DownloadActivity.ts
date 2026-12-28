export enum DownloadActivity {
  Waiting = 'waiting',
  Paused = 'paused'
}

// The Android movie and episode controls stay indeterminate until 5% of an active transfer.
const determinateThresholdPercent: number = 5;

export function detailDownloadPercent(activity: DownloadActivity | undefined, progress: number): number | undefined {
  if (activity === DownloadActivity.Waiting || !Number.isFinite(progress) || progress < 0 || progress > 1) {
    return undefined;
  }
  const percent = Math.floor(progress * 100);
  return activity === DownloadActivity.Paused || percent >= determinateThresholdPercent ? percent : undefined;
}

export function validDownloadActivity(value: DownloadActivity): boolean {
  return value === DownloadActivity.Waiting || value === DownloadActivity.Paused;
}
