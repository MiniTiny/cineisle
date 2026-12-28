import { AccountVaultFormat, AccountLimits } from '../utils/AccountFormat';
import asset from '@ohos.security.asset';
import util from '@ohos.util';
import { BusinessError } from '@ohos.base';
import { Session } from '../model/Models';
import { ProductIdentity } from '../utils/ProductIdentity';
import { AccountVault, AccountSummary, ServerProfile, emptyVault, addresses, sameServerProfile, validSession, validateVault, sessionKey, withAddresses, activateAccount, rememberedAccounts } from '../utils/Accounts';
export interface AccountLogin {
  servers: ServerProfile[];
  verify: () => Promise<void>;
  commit: (session: Session) => Promise<void>;
}

export interface ServerChange {
  servers: ServerProfile[];
  commit: (profile: ServerProfile) => Promise<ServerProfile>;
}

export interface SavedAccountSwitch {
  session: Session;
  verify: () => Promise<void>;
  commit: () => Promise<void>;
}

interface VaultIndex { version: number; generation: string; parts: number }
// Credentials remain in Asset. Each part is <=1000 bytes; the small root is committed last.
export class SessionStore {
  private static work: Promise<void> = Promise.resolve();
  private static run<T>(operation: () => Promise<T>): Promise<T> {
    const result = SessionStore.work.then(operation); SessionStore.work = result.then(() => {}, () => {}); return result;
  }
  private static credential(value: Session): Session {
    const session = new Session(); session.server = value.server; session.serverId = value.serverId; session.userId = value.userId;
    session.userName = value.userName; session.token = value.token; session.deviceId = value.deviceId; return session;
  }
  private static alias(value: string): Uint8Array { return new util.TextEncoder().encodeInto(value); }
  private static part(index: VaultIndex, n: number): string { return `${AccountVaultFormat.partAliasPrefix}${index.generation}.${n}`; }
  private static async read(alias: string): Promise<Uint8Array | undefined> {
    const query: asset.AssetMap = new Map(); query.set(asset.Tag.ALIAS, SessionStore.alias(alias)); query.set(asset.Tag.RETURN_TYPE, asset.ReturnType.ALL);
    try { const result = await asset.query(query); return result.length ? result[0].get(asset.Tag.SECRET) as Uint8Array : undefined; }
    catch (e) { if ((e as BusinessError).code === asset.ErrorCode.NOT_FOUND) { return undefined; } throw new Error('session_read_failed'); }
  }
  private static async put(alias: string, bytes: Uint8Array): Promise<void> {
    const attrs: asset.AssetMap = new Map(); attrs.set(asset.Tag.ALIAS, SessionStore.alias(alias)); attrs.set(asset.Tag.SECRET, bytes);
    attrs.set(asset.Tag.ACCESSIBILITY, asset.Accessibility.DEVICE_UNLOCKED); attrs.set(asset.Tag.CONFLICT_RESOLUTION, asset.ConflictResolution.OVERWRITE);
    try { await asset.add(attrs); } catch (e) { throw new Error('session_save_failed'); }
  }
  private static async removeAsset(alias: string): Promise<void> {
    const attrs: asset.AssetMap = new Map(); attrs.set(asset.Tag.ALIAS, SessionStore.alias(alias));
    try { await asset.remove(attrs); } catch (e) { if ((e as BusinessError).code !== asset.ErrorCode.NOT_FOUND) { throw new Error('session_clear_failed'); } }
  }
  private static index(value: VaultIndex): boolean { return !!value && value.version === AccountVaultFormat.version && typeof value.generation === 'string' && /^[a-zA-Z0-9-]+$/.test(value.generation) && Number.isInteger(value.parts) && value.parts > 0 && value.parts <= AccountVaultFormat.maxParts; }
  private static async readVault(migrateLegacy: boolean = true, snapshot?: Uint8Array): Promise<AccountVault> {
    const root = snapshot ?? await SessionStore.read(ProductIdentity.SESSION_ALIAS); if (!root) { return emptyVault(); }
    try {
      const index = JSON.parse(new util.TextDecoder().decodeToString(root)) as VaultIndex;
      if (!SessionStore.index(index)) {
        const old = JSON.parse(new util.TextDecoder().decodeToString(root)) as Session;
        if (!validSession(old)) { throw new Error('session_read_failed'); }
        const vault = emptyVault(); vault.accounts = [SessionStore.credential(old)]; vault.active = sessionKey(old);
        vault.servers = [{ id: old.serverId, name: old.serverName ?? '', addresses: addresses(old.addresses ?? [old.server]), preferred: old.server }];
        if (migrateLegacy) { await SessionStore.writeVault(vault); }
        return vault;
      }
      const parts: Uint8Array[] = []; let size = 0;
      for (let i = 0; i < index.parts; i++) { const bytes = await SessionStore.read(SessionStore.part(index, i)); if (!bytes || !bytes.length || bytes.length > AccountVaultFormat.maxPartBytes) { throw new Error('session_read_failed'); } parts.push(bytes); size += bytes.length; }
      const joined = new Uint8Array(size); let offset = 0; parts.forEach((part: Uint8Array) => { joined.set(part, offset); offset += part.length; });
      const vault = JSON.parse(new util.TextDecoder().decodeToString(joined)) as AccountVault;
      validateVault(vault);
      vault.accounts = vault.accounts.map(SessionStore.credential);
      // A stale or ambiguous optional shortcut cannot select a user or invalidate credentials.
      const remembered = rememberedAccounts(vault);
      vault.remembered = remembered.length ? remembered : undefined;
      return vault;
    } catch (e) { if ((e as Error).message === 'session_save_failed') { throw e as Error; } throw new Error('session_read_failed'); }
  }
  private static async writeVault(vault: AccountVault, beforeWrite: () => void = () => {}): Promise<void> {
    if (vault.servers.length > AccountLimits.maxServers || vault.accounts.length > AccountLimits.maxAccounts) { throw new Error('account_store_full'); }
    validateVault(vault);
    const encoder = new util.TextEncoder();
    let bytes = encoder.encodeInto(JSON.stringify(vault));
    // Keep the existing credential capacity. Evict the oldest shortcut first under byte pressure.
    while (bytes.length > AccountVaultFormat.maxBytes && vault.remembered?.length) {
      vault.remembered = vault.remembered.length > 1 ? vault.remembered.slice(1) : undefined;
      bytes = encoder.encodeInto(JSON.stringify(vault));
    }
    if (bytes.length > AccountVaultFormat.maxBytes) { throw new Error('account_store_full'); }
    const oldRoot = await SessionStore.read(ProductIdentity.SESSION_ALIAS);
    let old: VaultIndex | undefined = undefined;
    if (oldRoot) { try { const value = JSON.parse(new util.TextDecoder().decodeToString(oldRoot)) as VaultIndex; if (SessionStore.index(value)) { old = value; } } catch (e) {} }
    const index: VaultIndex = { version: AccountVaultFormat.version, generation: util.generateRandomUUID(), parts: Math.ceil(bytes.length / AccountVaultFormat.maxPartBytes) }; let written = 0;
    let published = false;
    try {
      for (let n = 0; n < index.parts; n++) {
        beforeWrite();
        await SessionStore.put(SessionStore.part(index, n), bytes.slice(n * AccountVaultFormat.maxPartBytes, (n + 1) * AccountVaultFormat.maxPartBytes));
        written++;
      }
      beforeWrite();
      await SessionStore.put(ProductIdentity.SESSION_ALIAS, new util.TextEncoder().encodeInto(JSON.stringify(index)));
      published = true;
      // An operation can expire while Asset acknowledges the root. Old parts still exist here.
      try { beforeWrite(); }
      catch (e) {
        if (oldRoot) { await SessionStore.put(ProductIdentity.SESSION_ALIAS, oldRoot); }
        else { await SessionStore.removeAsset(ProductIdentity.SESSION_ALIAS); }
        published = false;
        throw e as Error;
      }
    } catch (e) {
      // If restoration itself failed, the root may still refer to the new parts.
      if (!published) {
        for (let n = 0; n < written; n++) {
          try { await SessionStore.removeAsset(SessionStore.part(index, n)); } catch (ignored) {}
        }
      }
      throw e as Error;
    }
    if (old && old.generation !== index.generation) { for (let n = 0; n < old.parts; n++) { try { await SessionStore.removeAsset(SessionStore.part(old, n)); } catch (ignored) {} } }
  }
  static load(): Promise<Session | undefined> { return SessionStore.run(async () => { const vault = await SessionStore.readVault(); const active = vault.accounts.find((s: Session) => sessionKey(s) === vault.active); return active ? withAddresses(active, vault) : undefined; }); }
  static list(): Promise<AccountSummary[]> {
    return SessionStore.run(async () => {
      const vault = await SessionStore.readVault();
      return vault.accounts.map((entry: Session): AccountSummary => {
        const key = sessionKey(entry);
        const profile = vault.servers.find((value: ServerProfile) => value.id === entry.serverId)!;
        return { key: key, serverId: entry.serverId, userId: entry.userId, userName: entry.userName,
          serverName: profile.name, address: profile.preferred, active: key === vault.active,
          remembered: vault.remembered?.includes(key) };
      });
    });
  }

  static matchesActive(session: Session): Promise<boolean> {
    return SessionStore.run(async () => {
      const vault = await SessionStore.readVault(false);
      if (vault.active !== sessionKey(session)) { return false; }
      const saved = vault.accounts.find((row: Session) => sessionKey(row) === vault.active);
      return !!saved && saved.deviceId === session.deviceId && saved.token === session.token;
    });
  }

  static servers(migrateLegacy: boolean = true): Promise<ServerProfile[]> {
    return SessionStore.run(async () => (await SessionStore.readVault(migrateLegacy)).servers);
  }

  static loginNames(serverId: string, address: string, endpoint: string): Promise<Map<string, string>> {
    return SessionStore.run(async () => {
      const vault = await SessionStore.readVault(false);
      const server = vault.servers.find((s: ServerProfile) => s.id === serverId);
      if (!server || !server.addresses.includes(address) || !server.addresses.includes(endpoint)) {
        throw new Error('server_identity_mismatch');
      }
      const names = new Map<string, string>();
      for (const account of vault.accounts) {
        if (account.serverId === serverId && typeof account.userId === 'string') {
          names.set(account.userId, account.userName);
        }
      }
      return names;
    });
  }

  static get(key: string): Promise<Session> { return SessionStore.run(async () => { const vault = await SessionStore.readVault(); const session = vault.accounts.find((s: Session) => sessionKey(s) === key); if (!session) { throw new Error('account_not_found'); } return withAddresses(session, vault); }); }
  private static async verifyRoot(root: Uint8Array | undefined, check: () => void): Promise<void> {
    check();
    const current = await SessionStore.read(ProductIdentity.SESSION_ALIAS);
    check();
    if (!current && !root) { return; }
    if (!root || !current || current.length !== root.length || !current.every((v: number, i: number) => v === root[i])) {
      throw new Error('account_switching');
    }
  }

  // Login can begin with no saved accounts. Do not migrate legacy credentials until the login commits.
  static prepareLogin(check: () => void): Promise<AccountLogin> {
    return SessionStore.run(async () => {
      check();
      const root = await SessionStore.read(ProductIdentity.SESSION_ALIAS);
      check();
      const servers = root ? (await SessionStore.readVault(false, root)).servers : [];
      check();
      const login: AccountLogin = {
        servers: servers,
        verify: () => SessionStore.run(() => SessionStore.verifyRoot(root, check)),
        commit: (session: Session) => SessionStore.run(async () => {
          await SessionStore.verifyRoot(root, check);
          const vault = root ? await SessionStore.readVault(false, root) : emptyVault();
          check();
          if (!validSession(session)) { throw new Error('login_response_invalid'); }
          SessionStore.addCredential(vault, session);
          await SessionStore.writeVault(vault, check);
        })
      };
      return login;
    });
  }

  // Keep the immutable root private. It is a generation index, or the original legacy bytes.
  // Each check rejoins the same serialized queue without holding it across network or playback waits.
  static prepareSwitch(key: string, check: () => void, displayed?: AccountSummary): Promise<SavedAccountSwitch> {
    return SessionStore.run(async () => {
      check();
      const root = await SessionStore.read(ProductIdentity.SESSION_ALIAS);
      check();
      if (!root) { throw new Error('account_not_found'); }
      const vault = await SessionStore.readVault(false, root);
      check();
      const entry = vault.accounts.find((value: Session) => sessionKey(value) === key);
      if (!entry) { throw new Error('account_not_found'); }
      const session = withAddresses(entry, vault);
      if (displayed && (displayed.key !== key || displayed.active || vault.active === key ||
        (displayed.remembered && !vault.remembered?.includes(key)) ||
        displayed.userId !== session.userId || displayed.serverId !== session.serverId ||
        displayed.userName !== session.userName || displayed.serverName !== session.serverName ||
        displayed.address !== session.server)) { throw new Error('account_not_found'); }
      const verifyRoot = (): Promise<void> => SessionStore.verifyRoot(root, check);
      const result: SavedAccountSwitch = {
        session: session,
        verify: () => SessionStore.run(verifyRoot),
        commit: () => SessionStore.run(async () => {
          await verifyRoot();
          const latest = await SessionStore.readVault(false, root);
          check();
          const account = latest.accounts.find((value: Session) => sessionKey(value) === key);
          const server = latest.servers.find((value: ServerProfile) => value.id === session.serverId);
          if (!account || !server || sessionKey(session) !== key || account.token !== session.token ||
            account.deviceId !== session.deviceId || !server.addresses.includes(session.server)) {
            throw new Error('account_not_found');
          }
          // Validation may refresh the name or recover a different known address, never the credentials.
          account.userName = session.userName;
          account.server = session.server;
          server.preferred = session.server;
          latest.accounts = [...latest.accounts.filter((value: Session) => sessionKey(value) !== key), account];
          activateAccount(latest, key);
          await SessionStore.writeVault(latest, check);
        })
      };
      return result;
    });
  }

  private static addCredential(vault: AccountVault, session: Session): void {
    let server = vault.servers.find((s: ServerProfile) => s.id === session.serverId);
    if (!server) { server = { id: session.serverId, name: session.serverName ?? '', addresses: addresses(session.addresses ?? [session.server]), preferred: session.server }; vault.servers.push(server); }
    else { server.addresses = addresses(Array.from(new Set([...server.addresses, ...(session.addresses ?? [session.server]), session.server]))); server.preferred = session.server; }
    const copy = SessionStore.credential(session);
    vault.accounts = [...vault.accounts.filter((s: Session) => sessionKey(s) !== sessionKey(copy)), copy];
    activateAccount(vault, sessionKey(copy));
  }

  static save(session: Session): Promise<void> {
    return SessionStore.run(async () => {
      if (!validSession(session)) { throw new Error('login_response_invalid'); }
      const vault = await SessionStore.readVault();
      SessionStore.addCredential(vault, session);
      await SessionStore.writeVault(vault);
    });
  }
  static select(key: string): Promise<void> {
    return SessionStore.run(async () => {
      const vault = await SessionStore.readVault();
      activateAccount(vault, key);
      await SessionStore.writeVault(vault);
    });
  }
  // A repeated add and an explicit full edit have different semantics. Both are based
  // on one credential generation, without holding the Asset queue during HTTP.
  static prepareServerChange(check: () => void): Promise<ServerChange> {
    return SessionStore.run(async () => {
      check();
      const root = await SessionStore.read(ProductIdentity.SESSION_ALIAS);
      check();
      const servers = root ? (await SessionStore.readVault(false, root)).servers : [];
      check();
      const change: ServerChange = {
        servers: servers,
        commit: (profile: ServerProfile) => SessionStore.run(async () => {
          await SessionStore.verifyRoot(root, check);
          const vault = root ? await SessionStore.readVault(false, root) : emptyVault();
          check();
          return SessionStore.storeProfile(vault, profile, check);
        })
      };
      return change;
    });
  }

  private static async storeProfile(vault: AccountVault, profile: ServerProfile,
    check: () => void): Promise<ServerProfile> {
    const position = vault.servers.findIndex((s: ServerProfile) => s.id === profile.id);
    // Existing names may have come from login, where whitespace is part of the stored value.
    const normalized: ServerProfile = {
      id: profile.id,
      name: position >= 0 && vault.servers[position].name === profile.name ?
        profile.name : profile.name.trim().slice(0, AccountLimits.maxServerNameCodeUnits),
      addresses: addresses(profile.addresses),
      preferred: profile.preferred
    };
    if (position < 0) {
      vault.servers.push(normalized);
    } else {
      const current = vault.servers[position];
      if (sameServerProfile(current, normalized)) { return current; }
      vault.servers[position] = normalized;
    }
    await SessionStore.writeVault(vault, check);
    return normalized;
  }

  static updateServer(server: ServerProfile): Promise<void> {
    return SessionStore.run(async () => {
      await SessionStore.storeProfile(await SessionStore.readVault(), server, () => {});
    });
  }

  static rememberAddress(serverId: string, address: string): Promise<void> { return SessionStore.run(async () => { const vault = await SessionStore.readVault(); const server = vault.servers.find((s: ServerProfile) => s.id === serverId); if (!server || !server.addresses.includes(address)) { return; } server.preferred = address; vault.accounts.forEach((s: Session) => { if (s.serverId === serverId) { s.server = address; } }); await SessionStore.writeVault(vault); }); }
  static selectAddress(serverId: string, address: string, account: string, allowed: () => boolean): Promise<void> {
    return SessionStore.run(async () => {
      const check = (): void => { if (!allowed()) { throw new Error('server_address_cancelled'); } };
      check();
      const vault = await SessionStore.readVault(); check();
      const target = addresses([address])[0];
      const server = vault.servers.find((value: ServerProfile) => value.id === serverId);
      if (vault.active !== account || !vault.accounts.some((value: Session) => sessionKey(value) === account && value.serverId === serverId)) { throw new Error('account_not_found'); }
      if (!server || !server.addresses.includes(target)) { throw new Error('invalid_server'); }
      const previous = JSON.parse(JSON.stringify(vault)) as AccountVault;
      server.preferred = target;
      vault.accounts.forEach((value: Session) => { if (value.serverId === serverId) { value.server = target; } });
      await SessionStore.writeVault(vault, check);
      // A native Asset ACK may arrive after the page or PIN has invalidated the intent.
      // Restore within the same store queue, before another credential operation can run.
      if (!allowed()) { await SessionStore.writeVault(previous); throw new Error('server_address_cancelled'); }
    });
  }
  static remove(key: string, check: () => void = () => {}, saved?: AccountSummary): Promise<void> {
    return SessionStore.run(async () => {
      check();
      const vault = await SessionStore.readVault();
      check();
      // Only the explicit logout path may remove the current user individually.
      if (vault.active === key) { throw new Error('active_account'); }
      const account = vault.accounts.find((value: Session) => sessionKey(value) === key);
      if (!account) { throw new Error('account_not_found'); }
      const server = vault.servers.find((value: ServerProfile) => value.id === account.serverId);
      if (saved && (saved.key !== key || saved.active || saved.userId !== account.userId ||
        saved.serverId !== account.serverId || saved.userName !== account.userName ||
        saved.serverName !== server?.name || saved.address !== server?.preferred)) { throw new Error('account_not_found'); }
      vault.accounts = vault.accounts.filter((value: Session) => sessionKey(value) !== key);
      vault.remembered = vault.remembered?.filter((savedKey: string) => savedKey !== key);
      await SessionStore.writeVault(vault, check);
    });
  }
  static removeServer(id: string, check: () => void = () => {}, saved?: ServerProfile): Promise<void> {
    return SessionStore.run(async () => {
      check();
      const vault = await SessionStore.readVault();
      check();
      const server = vault.servers.find((value: ServerProfile) => value.id === id);
      if (!server || (saved && !sameServerProfile(saved, server))) {
        throw new Error('invalid_server');
      }
      vault.servers = vault.servers.filter((value: ServerProfile) => value.id !== id);
      vault.accounts = vault.accounts.filter((value: Session) => value.serverId !== id);
      vault.remembered = vault.remembered?.filter((key: string) =>
        vault.accounts.some((value: Session) => sessionKey(value) === key));
      if (!vault.accounts.some((value: Session) => sessionKey(value) === vault.active)) { vault.active = ''; }
      await SessionStore.writeVault(vault, check);
    });
  }
  static clear(expected?: Session, check: () => void = () => {}): Promise<void> {
    return SessionStore.run(async () => {
      check();
      // A cancelled logout must not migrate legacy credentials just by reading them.
      const vault = await SessionStore.readVault(false);
      check();
      if (!vault.active) { return; }
      // A renewed login can reuse the same server and user IDs.
      const active = vault.accounts.find((value: Session) => sessionKey(value) === vault.active);
      if (expected && (!active || vault.active !== sessionKey(expected) ||
        active.token !== expected.token || active.deviceId !== expected.deviceId)) {
        throw new Error('account_switching');
      }
      vault.accounts = vault.accounts.filter((value: Session) => sessionKey(value) !== vault.active);
      vault.active = '';
      await SessionStore.writeVault(vault, check);
    });
  }
  static reset(check: () => void = () => {}): Promise<void> {
    return SessionStore.run(async () => {
      check();
      const bytes = await SessionStore.read(ProductIdentity.SESSION_ALIAS); let index: VaultIndex | undefined = undefined;
      if (bytes) { try { const value = JSON.parse(new util.TextDecoder().decodeToString(bytes)) as VaultIndex; if (SessionStore.index(value)) { index = value; } } catch (e) {} }
      check();
      await SessionStore.removeAsset(ProductIdentity.SESSION_ALIAS);
      // Reset can repair an unreadable vault. Preserve the original bytes on late cancellation.
      try { check(); }
      catch (e) {
        if (bytes) { await SessionStore.put(ProductIdentity.SESSION_ALIAS, bytes); }
        throw e as Error;
      }
      if (index) { for (let n = 0; n < index.parts; n++) { try { await SessionStore.removeAsset(SessionStore.part(index, n)); } catch (e) {} } }
    });
  }

}
