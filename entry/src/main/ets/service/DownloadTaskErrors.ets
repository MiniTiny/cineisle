import { BusinessError } from '@ohos.base';

// Public request.agent show/getTask/remove contract, available since API 10.
// A service read failure is not evidence that the transfer itself failed.
export class DownloadTaskErrors {
  private static readonly removedOrNotFoundCode: number = 21900006;

  static missing(error: Error): boolean {
    return error !== undefined && error !== null &&
      (error as BusinessError).code === DownloadTaskErrors.removedOrNotFoundCode;
  }
}
