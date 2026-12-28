import request from '@ohos.request';
import { DownloadFailureKind } from '../utils/DownloadFailure';

export class DownloadFailureAdapter {
  static persistent(faults: request.agent.Faults | undefined): DownloadFailureKind {
    if (typeof faults !== 'number' || !Number.isFinite(faults)) { return DownloadFailureKind.Unknown; }
    // Faults is independent of Progress.state. Never classify a state number or reason text.
    try {
      if (typeof request.agent.Faults.FSIO === 'number' && faults === request.agent.Faults.FSIO) { return DownloadFailureKind.Storage; }
      if (typeof request.agent.Faults.PROTOCOL === 'number' && faults === request.agent.Faults.PROTOCOL) { return DownloadFailureKind.Server; }
    } catch (_) { /* Optional platform exports unavailable: keep the unknown cause. */ }
    return DownloadFailureKind.Unknown;
  }

  static legacy(reason: number | undefined): DownloadFailureKind {
    if (typeof reason !== 'number' || !Number.isFinite(reason)) { return DownloadFailureKind.Unknown; }
    // These are the public Download Error Codes used by failedReason and on('fail').
    // HTTP/BusinessError numbers from another API are not this SDK contract.
    if (typeof request.ERROR_INSUFFICIENT_SPACE === 'number' && reason === request.ERROR_INSUFFICIENT_SPACE) { return DownloadFailureKind.Space; }
    if ((typeof request.ERROR_FILE_ERROR === 'number' && reason === request.ERROR_FILE_ERROR) ||
      (typeof request.ERROR_DEVICE_NOT_FOUND === 'number' && reason === request.ERROR_DEVICE_NOT_FOUND)) { return DownloadFailureKind.Storage; }
    if ((typeof request.ERROR_HTTP_DATA_ERROR === 'number' && reason === request.ERROR_HTTP_DATA_ERROR) ||
      (typeof request.ERROR_UNHANDLED_HTTP_CODE === 'number' && reason === request.ERROR_UNHANDLED_HTTP_CODE)) { return DownloadFailureKind.Server; }
    return DownloadFailureKind.Unknown;
  }
}
