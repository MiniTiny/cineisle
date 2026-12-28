import { PublicSystemInfo } from './generated/Models';

// The pinned Android Jellyfin SDK 1.4.6 accepts a numeric ServerVersion from 10.8.1.0.
// Keep this check ahead of writes, user lookups and switching to a backup endpoint.
const minimumServerVersion: number[] = [10, 8, 1];
const maximumVersionPart: number = 2147483647;

function supportedVersion(version: string): string {
  if (typeof version !== 'string' || !/^\d+\.\d+\.\d+(?:\.\d+)?$/.test(version)) {
    throw new Error('api_response_invalid');
  }
  const parts = version.split('.').map((value: string) => Number(value));
  if (parts.some((value: number) => value > maximumVersionPart)) {
    throw new Error('api_response_invalid');
  }
  for (let i = 0; i < minimumServerVersion.length; i++) {
    if (parts[i] < minimumServerVersion[i]) { throw new Error('server_version_unsupported'); }
    if (parts[i] > minimumServerVersion[i]) { break; }
  }
  // A numeric 10.08.x must also select the generated 10.8.x routes.
  return parts.join('.');
}

export function verifiedServerVersion(info: PublicSystemInfo, expectedId: string = ''): string {
  if (typeof info?.Id !== 'string' || !/^[a-zA-Z0-9-]+$/.test(info.Id) ||
    (info.ServerName != null && typeof info.ServerName !== 'string')) {
    throw new Error('login_response_invalid');
  }
  if (expectedId && info.Id !== expectedId) { throw new Error('server_identity_mismatch'); }
  if (info.ProductName !== 'Jellyfin Server') { throw new Error('server_product_invalid'); }
  return supportedVersion(info.Version ?? '');
}
