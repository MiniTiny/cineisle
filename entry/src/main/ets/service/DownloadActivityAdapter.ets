import request from '@ohos.request';
import deviceInfo from '@ohos.deviceInfo';
import { DownloadActivity } from '../utils/DownloadActivity';

export class DownloadActivityAdapter {
  // The dedicated wait notification is newer than the basic State enum and pause/resume events.
  private static readonly waitEventMinApi: number = 20;
  static canObserveWaiting(): boolean {
    return Number.isSafeInteger(deviceInfo.sdkApiVersion) && deviceInfo.sdkApiVersion >= DownloadActivityAdapter.waitEventMinApi;
  }
  static persistent(state: request.agent.State): DownloadActivity | undefined {
    if (typeof state !== 'number' || !Number.isFinite(state)) { return undefined; }
    try {
      if (typeof request.agent.State.WAITING === 'number' && state === request.agent.State.WAITING) { return DownloadActivity.Waiting; }
      if (typeof request.agent.State.PAUSED === 'number' && state === request.agent.State.PAUSED) { return DownloadActivity.Paused; }
    } catch (_) { /* A missing optional export retains the existing progress presentation. */ }
    return undefined;
  }

  static legacy(status: number): DownloadActivity | undefined {
    if (typeof status !== 'number' || !Number.isFinite(status)) { return undefined; }
    if (typeof request.SESSION_PENDING === 'number' && status === request.SESSION_PENDING) { return DownloadActivity.Waiting; }
    if (typeof request.SESSION_PAUSED === 'number' && status === request.SESSION_PAUSED) { return DownloadActivity.Paused; }
    return undefined;
  }
}
