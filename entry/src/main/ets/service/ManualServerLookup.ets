import { DiscoveryProbe } from './DiscoveryProbe';
import { JellyfinClient } from './JellyfinClient';
import { manualAddressGroups } from '../utils/ManualServerAddress';
import { DiscoveredServer, DiscoveryPacketLimits } from '../utils/ServerDiscovery';

interface LookupResult {
  server?: DiscoveredServer;
  error?: string;
}

export class ManualServerLookup {
  // Same per-candidate ceiling as RecommendedServerDiscovery in SDK 1.4.6.
  private static readonly probeTimeoutMs: number = 3500;
  private revision: number = 0;
  private probes: Set<DiscoveryProbe> = new Set<DiscoveryProbe>();

  cancel(): void {
    ++this.revision;
    this.probes.forEach((probe: DiscoveryProbe) => probe.cancel());
    this.probes.clear();
  }

  private async inspect(address: string, expectedId: string): Promise<LookupResult> {
    const probe = new DiscoveryProbe(address, ManualServerLookup.probeTimeoutMs);
    this.probes.add(probe);
    try {
      const info = await JellyfinClient.inspectServer(address, probe);
      if (expectedId && info.Id !== expectedId) { return { error: 'server_identity_mismatch' }; }
      const name = (info.ServerName || address).replace(/[\u0000-\u001f\u007f]/g, ' ').trim();
      return { server: { id: info.Id!, address: address, name: name.slice(0, DiscoveryPacketLimits.maxNameCodeUnits) } };
    } catch (e) {
      return { error: (e as Error).message };
    } finally {
      this.probes.delete(probe);
      probe.cancel();
    }
  }

  async resolve(input: string, expectedId: string, current: () => boolean): Promise<DiscoveredServer> {
    this.cancel();
    const revision = this.revision;
    const check = (): void => {
      if (revision !== this.revision || !current()) { throw new Error('discovery_cancelled'); }
    };
    check();
    const errors: string[] = [];
    try {
      // At most three TLS probes. Do not send even an anonymous HTTP probe if TLS works.
      for (const group of manualAddressGroups(input)) {
        check();
        const pending = group.map((address: string) => this.inspect(address, expectedId));
        // Await in candidate order so a faster low-priority reply cannot win a race.
        for (const request of pending) {
          const result = await request;
          check();
          if (result.server) { return result.server; }
          if (result.error) { errors.push(result.error); }
        }
      }
      const reasons = ['server_identity_mismatch', 'server_version_unsupported', 'server_product_invalid', 'discovery_verify_timeout'];
      throw new Error(reasons.find((code: string) => errors.includes(code)) ?? 'discovery_verify_failed');
    } finally {
      if (revision === this.revision) { this.cancel(); }
    }
  }
}
