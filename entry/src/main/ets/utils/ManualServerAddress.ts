import { AccountLimits } from './AccountFormat';
import { discoveryAddress } from './ServerDiscovery';

export function needsServerLookup(input: string): boolean {
  const value = input.trim();
  return !!value && !/^https?:\/\//i.test(value);
}

// Match Jellyfin SDK 1.4.6 AddressCandidateHelper for scheme-less addresses.
// Explicit URLs never enter this expansion, including during login or failover.
const jellyfinHttpPort: number = 8096;
const jellyfinHttpsPort: number = 8920;
const httpPort: number = 80;
const httpsPort: number = 443;
const maxPort: number = 65535;

export function manualAddressGroups(input: string): string[][] {
  if (typeof input !== 'string' || input.length > AccountLimits.maxAddressCodeUnits ||
    !needsServerLookup(input) || /[\u0000-\u001f\u007f\\?#@]/.test(input)) {
    throw new Error('invalid_server');
  }
  const match = /^(\[[0-9A-Fa-f:.]+\]|[^:/\s[\]%]+)(?::([0-9]{1,5}))?(\/[^\s]*)?$/.exec(input.trim());
  if (!match) { throw new Error('invalid_server'); }
  const host = match[1];
  const path = match[3] ?? '';
  const port = match[2] ? Number(match[2]) : 0;
  if ((match[2] && (port === 0 || port > maxPort)) || /(?:^|\/)(?:\.|%2e){1,2}(?:\/|$)/i.test(path) ||
    /%(?![0-9a-f]{2})/i.test(path)) { throw new Error('invalid_server'); }
  const addresses = (scheme: string, ports: number[]): string[] => {
    return ports.map((value: number) => {
      const target = scheme + '://' + host + (value ? ':' + value : '') + path;
      try {
        const address = discoveryAddress(target);
        if (address.length <= AccountLimits.maxAddressCodeUnits) { return address; }
      } catch (e) { /* Convert the platform URL parser's error to the input error below. */ }
      throw new Error('invalid_server');
    });
  };
  const secure = !port || port === httpsPort ? [port, jellyfinHttpPort, jellyfinHttpsPort] : [port];
  const plain = !port || port === httpPort ? [port, jellyfinHttpPort] : [port];
  return [addresses('https', secure), addresses('http', plain)];
}
