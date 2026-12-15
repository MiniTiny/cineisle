import { AccountVaultFormat, AccountLimits } from './AccountFormat';
import { Session } from '../model/Models';
import { accountKey, normalizeServer } from './Protocol';
export interface ServerProfile { id: string; name: string; addresses: string[]; preferred: string }
export interface AccountSummary { key: string; serverId: string; userId: string; userName: string; serverName: string; address: string; active: boolean }
export interface AccountVault { version: number; servers: ServerProfile[]; accounts: Session[]; active: string }
export function emptyVault(): AccountVault { return { version: AccountVaultFormat.version, servers: [], accounts: [], active: '' }; }
export function sessionKey(session: Session): string { return accountKey(session.serverId, session.userId); }
export function addresses(values: string[]): string[] {
  if (!Array.isArray(values) || !values.length || values.length > AccountLimits.maxAddresses || values.some((v: string) => typeof v !== 'string' || v.length > AccountLimits.maxAddressCodeUnits)) { throw new Error('invalid_server'); }
  return Array.from(new Set(values.map(normalizeServer)));
}
export function sameServerProfile(a: ServerProfile, b: ServerProfile): boolean {
  return a.id === b.id && a.name === b.name && a.preferred === b.preferred &&
    a.addresses.length === b.addresses.length && a.addresses.every((value: string, i: number) => value === b.addresses[i]);
}

export function canRemoveAddress(server: ServerProfile, address: string, session?: Session): boolean {
  return server.addresses.length > 1 && server.addresses.includes(address) && server.preferred !== address &&
    (session?.serverId !== server.id || session.server !== address);
}

export function addVerifiedAddress(servers: ServerProfile[], id: string, name: string, address: string): ServerProfile {
  const saved = servers.find((value: ServerProfile) => value.id === id);
  if (!saved) { return { id: id, name: name, addresses: [address], preferred: address }; }
  if (saved.addresses.includes(address)) { return saved; }
  if (saved.addresses.length >= AccountLimits.maxAddresses) { throw new Error('server_address_limit'); }
  return { id: id, name: saved.name, addresses: [...saved.addresses, address], preferred: saved.preferred };
}

export function validSession(session: Session): boolean {
  try {
    return !!session && typeof session.server === 'string' && normalizeServer(session.server) === session.server && !!sessionKey(session) &&
      typeof session.userName === 'string' && typeof session.deviceId === 'string' && !!session.deviceId && typeof session.token === 'string' && !!session.token &&
      !/["\r\n]/.test(session.token + session.deviceId);
  } catch (e) { return false; }
}
export function validateVault(vault: AccountVault): void {
  if (!vault || vault.version !== AccountVaultFormat.version || !Array.isArray(vault.servers) || !Array.isArray(vault.accounts) || vault.servers.length > AccountLimits.maxServers || vault.accounts.length > AccountLimits.maxAccounts || typeof vault.active !== 'string') { throw new Error('session_read_failed'); }
  const ids = new Set<string>(), urls = new Set<string>(), keys = new Set<string>();
  vault.servers.forEach((s: ServerProfile) => {
    if (!s || typeof s.id !== 'string' || !/^[a-zA-Z0-9-]+$/.test(s.id) || ids.has(s.id) || typeof s.name !== 'string' || s.name.length > AccountLimits.maxServerNameCodeUnits || !Array.isArray(s.addresses) || !s.addresses.includes(s.preferred)) { throw new Error('session_read_failed'); }
    ids.add(s.id); const list = addresses(s.addresses); if (list.length !== s.addresses.length || list.some((v: string, i: number) => v !== s.addresses[i])) { throw new Error('session_read_failed'); }
    list.forEach((url: string) => { if (urls.has(url)) { throw new Error('server_address_conflict'); } urls.add(url); });
  });
  vault.accounts.forEach((s: Session) => { if (!validSession(s) || !ids.has(s.serverId) || keys.has(sessionKey(s))) { throw new Error('session_read_failed'); } keys.add(sessionKey(s)); });
  if (vault.active && !keys.has(vault.active)) { throw new Error('session_read_failed'); }
}
export function withAddresses(session: Session, vault: AccountVault): Session {
  const copy = JSON.parse(JSON.stringify(session)) as Session; const server = vault.servers.find((s: ServerProfile) => s.id === copy.serverId)!;
  copy.addresses = [...server.addresses]; copy.server = server.preferred; copy.serverName = server.name;
  return copy;
}
