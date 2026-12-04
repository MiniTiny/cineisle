// Stable cache values; platform state and error-number domains stay in the adapter.
export enum DownloadFailureKind {
  Space = 'space',
  Storage = 'storage',
  Server = 'server',
  Unknown = 'unknown'
}

export function validDownloadFailureKind(value: DownloadFailureKind): boolean {
  return value === DownloadFailureKind.Space || value === DownloadFailureKind.Storage ||
    value === DownloadFailureKind.Server || value === DownloadFailureKind.Unknown;
}
