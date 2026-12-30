import connection from '@ohos.net.connection';
import request from '@ohos.request';
import { DownloadNetwork } from '../utils/Downloads';

export class DownloadNetworkGuard {
  private static async unmeteredWifi(): Promise<boolean> {
    try {
      const net = await connection.getDefaultNet();
      if (net.netId <= 0) { return false; }
      const caps = await connection.getNetCapabilities(net);
      return caps.bearerTypes.includes(connection.NetBearType.BEARER_WIFI) &&
        !caps.bearerTypes.includes(connection.NetBearType.BEARER_CELLULAR) &&
        connection.isDefaultNetMeteredSync() === false && connection.getDefaultNetSync().netId === net.netId;
    } catch (_) { return false; }
  }

  static async legacy(policy: DownloadNetwork): Promise<void> {
    if (!policy.mobile && !await DownloadNetworkGuard.unmeteredWifi()) {
      throw new Error('download_network_restricted');
    }
  }

  // The default network can change after preflight. Keep the same restrictions on the OS task.
  static legacyConfig(policy: DownloadNetwork, url: string, filePath: string): request.DownloadConfig {
    return {
      url: url, filePath: filePath,
      networkType: policy.mobile ? (request.NETWORK_WIFI | request.NETWORK_MOBILE) : request.NETWORK_WIFI,
      enableMetered: policy.mobile, enableRoaming: policy.mobile && policy.roaming
    };
  }
}
