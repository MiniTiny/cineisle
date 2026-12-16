export enum DownloadActivity {
  Waiting = 'waiting',
  Paused = 'paused'
}

export function validDownloadActivity(value: DownloadActivity): boolean {
  return value === DownloadActivity.Waiting || value === DownloadActivity.Paused;
}
