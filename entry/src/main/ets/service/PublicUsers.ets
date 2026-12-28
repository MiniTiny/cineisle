import { JellyfinClient, PublicUser } from './JellyfinClient';
import { UserPortraits } from './UserPortraits';
import { SessionStore } from './SessionStore';
import { ServerProfile } from '../utils/Accounts';
import { normalizeServer } from '../utils/Protocol';

export interface LoginUser extends PublicUser {
  saved?: boolean;
}

// Android compares UUID values. Keep non-UUID IDs opaque, including their case and hyphens.
function identity(id: string): string {
  if (/^(?:[0-9a-f]{32}|[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12})$/i.test(id)) {
    return id.replace(/-/g, '').toLowerCase();
  }
  return id;
}

function combine(saved: Map<string, string>, remote: PublicUser[]): LoginUser[] {
  const users: LoginUser[] = [];
  const seen = new Set<string>();
  const append = (user: LoginUser): void => {
    const key = identity(user.id);
    if (!seen.has(key)) {
      seen.add(key);
      users.push(user);
    }
  };
  saved.forEach((name: string, id: string) => {
    if (name.trim() && name.length <= JellyfinClient.maximumPublicNameCodeUnits) {
      append({ id: id, name: name, saved: true });
    }
  });
  remote.forEach(append);
  return users;
}

async function checkQuickConnect(client: JellyfinClient, allowed: () => boolean,
  publish: (enabled: boolean) => void): Promise<void> {
  let enabled: boolean = false;
  try {
    enabled = await client.quickEnabled();
  } catch {
    // As on Android, only an explicit positive response offers pairing.
    // A failed optional check must not replace public users or their error.
  }
  if (allowed()) { publish(enabled); }
}

export async function loadPublicUsers(server: string, expectedId: string = '',
  allowed: () => boolean = () => true, onQuickConnect?: (enabled: boolean) => void,
  onPortraits?: (source: UserPortraits) => void): Promise<LoginUser[]> {
  const check = (): void => { if (!allowed()) { throw new Error('login_cancelled'); } };
  check();
  const address = normalizeServer(server);
  const profile = (await SessionStore.servers(false)).find((value: ServerProfile) => value.addresses.includes(address));
  check();
  if (expectedId && profile && expectedId !== profile.id) { throw new Error('server_identity_mismatch'); }
  const client = await JellyfinClient.quickClient(address, expectedId || profile?.id || '', profile?.addresses ?? [], allowed);
  check();
  // Both reads use the same verified anonymous client and can finish independently.
  const directory = client.publicUsers();
  if (onQuickConnect) { checkQuickConnect(client, allowed, onQuickConnect); }
  const remote = await directory;
  check();
  // Only a saved address may reveal local names. Recheck both the input and any failover address.
  const saved = profile ? await SessionStore.loginNames(profile.id, address, client.session.server) : new Map<string, string>();
  check();
  if (onPortraits) {
    const endpoint = client.session.server;
    onPortraits(new UserPortraits(endpoint, client.session.serverId, () => allowed() && client.session.server === endpoint, client));
  }
  return combine(saved, remote);
}
