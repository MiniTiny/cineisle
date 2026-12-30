import { AccountVaultFormat, AccountLimits } from './AccountFormat';
import { Session } from '../model/Models';
import { accountKey, normalizeServer } from './Protocol';
export interface ServerProfile { id: string; name: string; addresses: string[]; preferred: string }
export interface AccountSummary { key: string; serverId: string; userId: string; userName: string; serverName: string; address: string; active: boolean; remembered?: boolean }
export interface AccountVault { version: number; servers: ServerProfile[]; accounts: Session[]; active: string; remembered?: string[] }
export function emptyVault(): AccountVault { return { version: AccountVaultFormat.version, servers: [], accounts: [], active: '' }; }
export function sessionKey(session: Session): string { return accountKey(session.serverId, session.userId); }
// Capture values at render time. Renewal can mutate the same session before a tap or close completes.
export function captureSessionIdentity(session: Session | undefined, allowFailover: boolean = false): (current: Session | undefined) => boolean {
  if (!session || !validSession(session)) { return (): boolean => false; }
  const serverId = session.serverId;
  const userId = session.userId;
  const address = session.server;
  // In-flight reads can follow the transport's verified switch to a known endpoint.
  const alternatives = allowFailover ? session.addresses?.slice() : undefined;
  const token = session.token;
  const deviceId = session.deviceId;
  return (current: Session | undefined): boolean => !!current && current === session &&
    current.serverId === serverId && current.userId === userId &&
    (current.server === address || (alternatives?.includes(current.server) === true &&
      current.addresses?.includes(current.server) === true)) &&
    current.token === token && current.deviceId === deviceId;
}

// Only inactive servers need a separate selection. Older vaults have no such record.
export function rememberedAccounts(vault: AccountVault): string[] {
  const keys = vault.remembered;
  if (!Array.isArray(keys) || keys.length > vault.servers.length) { return []; }
  const active = vault.accounts.find((row: Session) => sessionKey(row) === vault.active);
  const seen = new Set<string>();
  for (const key of keys) {
    const account = vault.accounts.find((row: Session) => sessionKey(row) === key);
    if (!account || account.serverId === active?.serverId || seen.has(account.serverId)) { return []; }
    seen.add(account.serverId);
  }
  return keys;
}

export function activateAccount(vault: AccountVault, key: string): void {
  const next = vault.accounts.find((row: Session) => sessionKey(row) === key);
  if (!next) { throw new Error('account_not_found'); }
  const previous = vault.accounts.find((row: Session) => sessionKey(row) === vault.active);
  const retained = (vault.remembered ?? []).filter((saved: string) =>
    !vault.accounts.some((row: Session) => row.serverId === next.serverId && sessionKey(row) === saved));
  if (previous && previous.serverId !== next.serverId) { retained.push(vault.active); }
  vault.remembered = retained.length ? retained : undefined;
  vault.active = key;
}

export function serverSelection(server: ServerProfile, accounts: AccountSummary[]): AccountSummary[] {
  const rows = accounts.filter((row: AccountSummary) => row.serverId === server.id && (row.active || row.remembered));
  if (rows.length !== 1 || rows[0].address !== server.preferred || rows[0].serverName !== server.name) { return []; }
  return rows;
}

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
