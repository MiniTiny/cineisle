export interface DownloadNetwork { mobile: boolean; roaming: boolean }
export function validDownloadNetwork(value: DownloadNetwork): boolean {
  return !!value && typeof value.mobile === 'boolean' && typeof value.roaming === 'boolean';
}
export function downloadNetwork(mobile: boolean = false, roaming: boolean = false): DownloadNetwork {
  return { mobile: mobile, roaming: mobile && roaming };
}

// A pending manual retry may lose permissions, but gaining one requires another user action.
export function retryDownloadNetwork(requested: DownloadNetwork, current: DownloadNetwork): DownloadNetwork {
  return downloadNetwork(requested.mobile && current.mobile, requested.roaming && current.roaming);
}
