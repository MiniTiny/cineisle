import { AccountHomeRoute, AppRoutes } from '../utils/Navigation';
import { UiPalette } from '../utils/UiPalette';
import { BrandDialogOwner, showBrandDialog } from '../components/CompactDialog';
import { BrandState } from '../components/BrandState';
import { UiLayout } from '../utils/UiLayout';
import router from '@ohos.router';
import { BrandButton } from '../components/BrandButton';
import { BrandChoice } from '../components/BrandChoice';
import { BrandHeading } from '../components/BrandHeading';
import { BrandHeader } from '../components/BrandHeader';
import { PinGate } from '../components/PinGate';
import { UserPortrait } from '../components/UserPortrait';
import { UserPortraits } from '../service/UserPortraits';
import { PublicUserPicker } from '../components/PublicUserPicker';
import { needsServerLookup } from '../utils/ManualServerAddress';
import { ManualServerConnect, ManualServerSubmit } from '../components/ManualServerConnect';
import { ServerDiscoveryPicker } from '../components/ServerDiscoveryPicker';
import { DiscoveredServer } from '../utils/ServerDiscovery';
import { AppService } from '../service/AppService';
import { AppLock } from '../service/AppLock';
import { SessionStore } from '../service/SessionStore';
import { JellyfinClient } from '../service/JellyfinClient';
import { QuickConnectLogin } from '../service/QuickConnectLogin';
import { connectionFailure } from '../utils/Experience';
import { failureCode } from '../utils/Failures';
import { AccountSummary, ServerProfile, canRemoveAddress, sameServerProfile, serverSelection } from '../utils/Accounts';
import { text, errorText } from '../utils/Strings';
interface AccountsRoute { server?: string; quick?: boolean; expectedServerId?: string; reauthenticateUserId?: string; switchUserServerId?: string; switchAddressServerId?: string; switchServerFromId?: string }
@Entry
@Component
struct Accounts {
  @StorageLink('cineIslePalette') palette: UiPalette = new UiPalette();
  @StorageLink('cineIsleAmoled') amoled: boolean = false;
  @StorageLink('cineIsleFontScale') fontScale: number = 1;
  @State viewportWidth: number = 360;
  @State viewportHeight: number = 800;
  @StorageLink('cineIsleLocked') @Watch('removalLockChanged') locked: boolean = true;
  @State private serversOnly: boolean = false;
  @State private registeringServer: boolean = false;
  private registeredEndpoint?: DiscoveredServer;
  private readonly manualSubmit: ManualServerSubmit = {};
  @State private pickerVisit: number = 0;
  @State private pickerLoading: boolean = false;
  @State private usersOnly: boolean = false;
  @State private addressesOnly: boolean = false;
  @State private addressVisit: number = 0;
  private portraits?: UserPortraits;
  private scopedServerId: string = '';
  @State accounts: AccountSummary[] = [];
  @State servers: ServerProfile[] = [];
  @State adding: boolean = false;
  @State reauthenticating: boolean = false;
  @State quickEntry: boolean = false;
  @State server: string = '';
  @State username: string = '';
  @State password: string = '';
  @State private loginRejected: boolean = false;
  @State busy: boolean = false;
  @State message: string = '';
  @State quickCode: string = '';
  @State editingId: string = '';
  @State serverName: string = '';
  @State addressText: string = '';
  private scroller: Scroller = new Scroller();
  private top(): void { if (this.visible) { this.scroller.scrollTo({ xOffset: 0, yOffset: 0 }); } }
  private scopeCurrent(): boolean {
    const owner = this.addressClient;
    // Removing the active server can leave this picker open without a signed-in client.
    if (this.serversOnly) {
      return !!this.scopedServerId && owner === AppService.client && (!owner || owner.session.serverId === this.scopedServerId);
    }
    return (!this.usersOnly && !this.addressesOnly) || (!!this.scopedServerId && !!owner && owner === AppService.client &&
      owner.session.serverId === this.scopedServerId);
  }
  private addingAction(): () => void {
    const visit = this.pickerVisit;
    return () => {
      if (this.pickerCurrent(visit)) { this.toggleAdding(); }
    };
  }
  private toggleAdding(): void {
    if (this.usersOnly && (this.busy || !this.visible || this.locked || !AppLock.permit() || !this.scopeCurrent())) { return; }
    this.removalRevision++;
    this.cancelQuick();
    this.quickAvailable = undefined;
    const adding = !this.adding;
    if (this.usersOnly) {
      this.pickerVisit++;
      this.resetLoginForm();
      this.message = '';
      if (adding && this.addressClient) {
        this.server = this.addressClient.session.server;
        this.discoveredId = this.scopedServerId;
      }
    }
    this.adding = adding;
    this.quickEntry = false;
    this.password = '';
    this.top();
  }
  private originalServer: ServerProfile | undefined = undefined;
  private saveRevision: number = 0;
  private savingServer: boolean = false;
  private endEditing(): void {
    this.removalRevision++;
    this.originalServer = undefined;
    this.editingId = '';
    this.addressText = '';
    this.serverName = '';
    this.top();
  }
  private loginRevision: number = 0;
  private loginPending: boolean = false;
  private quick: QuickConnectLogin = new QuickConnectLogin(() => this.canLogin());
  private timer: number = -1;
  private revision: number = 0;
  private readonly removalDialog: BrandDialogOwner = {};
  private removalRevision: number = 0;
  private removing: boolean = false;
  private switching: boolean = false;
  private switchRevision: number = 0;
  private removalLockChanged(): void {
    if (this.locked) {
      this.removalDialog.dismiss?.();
      this.quickAvailable = undefined;
      this.removalRevision++;
      this.switchRevision++;
      if (this.usersOnly) { this.pickerVisit++; }
      this.cancelServerSave();
      if (this.addressesOnly || this.serversOnly) { this.clearServerPage(); }
      this.cancelQuick();
      this.password = '';
    } else if ((this.addressesOnly || this.serversOnly) && this.visible) {
      this.reload();
    }
  }
  private clearServerPage(): void {
    this.addressVisit++;
    this.pickerVisit++;
    this.pickerLoading = false;
    this.accounts = [];
    this.servers = [];
    this.message = '';
    this.resetLoginForm();
  }
  @State visible: boolean = false;
  private addressClient: JellyfinClient | undefined = undefined;
  @State private discoveredId: string = '';
  // A manual address can open pairing directly before any server lookup.
  @State private quickAvailable: boolean | undefined = undefined;
  private offerQuickConnect(): boolean {
    return this.quickAvailable ?? !this.discoveredId;
  }
  aboutToAppear(): void {
    this.addressClient = AppService.client;
    const route = router.getParams() as AccountsRoute;
    if (route?.switchServerFromId !== undefined) {
      this.serversOnly = true;
      if (route.switchUserServerId === undefined && route.switchAddressServerId === undefined &&
        typeof route.switchServerFromId === 'string' && route.switchServerFromId === this.addressClient?.session.serverId) {
        this.scopedServerId = route.switchServerFromId;
      }
      return;
    }
    if (route?.switchAddressServerId !== undefined) {
      this.addressesOnly = true;
      if (route.switchUserServerId === undefined && typeof route.switchAddressServerId === 'string') {
        this.scopedServerId = route.switchAddressServerId;
      }
      return;
    }
    if (route?.switchUserServerId !== undefined) {
      this.usersOnly = true;
      this.scopedServerId = typeof route.switchUserServerId === 'string' ? route.switchUserServerId : '';
      return;
    }
    this.server = route?.server ?? ''; this.discoveredId = route?.expectedServerId ?? ''; this.adding = !!route?.quick; this.quickEntry = !!route?.quick;
    if (route?.reauthenticateUserId !== undefined) {
      const client = AppService.client;
      this.server = ''; this.discoveredId = ''; this.adding = false; this.quickEntry = false; this.username = ''; this.password = '';
      if (client && AppLock.permit() && !this.locked && route.reauthenticateUserId === client.session.userId && route.expectedServerId === client.session.serverId) {
        this.server = client.session.server; this.discoveredId = client.session.serverId; this.username = client.session.userName;
        this.adding = true; this.reauthenticating = true; this.message = errorText(new Error('login_expired'));
      }
    }
    this.reload();
  }
  onPageShow(): void {
    if (!this.usersOnly && !this.addressesOnly && !this.serversOnly) { this.addressClient = AppService.client; }
    this.visible = true;
    this.reload();
  }
  onPageHide(): void {
    this.removalDialog.dismiss?.();
    this.portraits = undefined;
    this.quickAvailable = undefined;
    this.cancelServerSave();
    if (this.addressesOnly || this.serversOnly) {
      this.clearServerPage();
    } else if (this.usersOnly) {
      this.pickerVisit++;
      this.accounts = [];
      this.servers = [];
      this.resetLoginForm();
      this.message = '';
    } else {
      this.addressClient = undefined;
    }
    this.visible = false; this.cancelQuick(); this.password = '';
    this.revision++;
    this.removalRevision++;
    if (this.removing || this.switching) { this.removing = false; this.switching = false; this.busy = false; }
  }
  aboutToDisappear(): void { this.onPageHide(); }
  onBackPress(): boolean {
    if (this.quickCode) { this.cancelQuick(); this.top(); return true; }
    if (!this.adding || !(this.usersOnly || this.addressesOnly || this.serversOnly) ||
      !this.visible || this.locked || !AppLock.permit() || !this.scopeCurrent()) { return false; }
    // These settings forms share the list route. Retire pending work before returning to its list.
    if (this.savingServer) { this.cancelServerSave(); }
    if (this.loginPending) { this.cancelQuick(); }
    if (this.busy) { return false; }
    if (this.addressesOnly) { this.addressForm(this.addressVisit, false); }
    else if (this.usersOnly) { this.toggleAdding(); }
    else if (this.registeredEndpoint) {
      // Only a fresh registration has an address form below the login screen.
      const endpoint = this.registeredEndpoint;
      this.beginServerLogin();
      this.server = endpoint.address;
      this.discoveredId = endpoint.id;
    } else { this.returnToServers(this.pickerVisit); }
    return true;
  }
  private async reload(allowed: () => boolean = (): boolean => true): Promise<void> {
    const revision = this.revision;
    const client = AppService.client;
    const visit = this.serversOnly ? ++this.pickerVisit : this.pickerVisit;
    const current = (): boolean => revision === this.revision && client === AppService.client &&
      this.scopeCurrent() && this.pickerCurrent(visit) && allowed();
    if (!current()) { return; }
    if (this.addressesOnly) {
      const visit = ++this.addressVisit;
      const active = (): boolean => current() && this.addressPageCurrent(visit);
      if (!active()) { return; }
      this.servers = [];
      try {
        const server = (await SessionStore.servers()).find((row: ServerProfile) => row.id === this.scopedServerId);
        if (!active()) { return; }
        if (!server || !client || !server.addresses.includes(client.session.server)) { throw new Error('account_not_found'); }
        this.servers = [server];
      } catch (e) {
        if (active()) { this.message = errorText(e as Error); }
      }
      return;
    }
    if (this.serversOnly) {
      this.accounts = [];
      this.servers = [];
      this.pickerLoading = true;
    }
    try {
      const accounts = await SessionStore.list();
      if (!current()) { return; }
      const servers = await SessionStore.servers();
      if (!current()) { return; }
      if (this.usersOnly && client && !this.portraits) {
        const address = client.session.server;
        const id = this.scopedServerId;
        if (servers.some((server: ServerProfile) => server.id === id && server.addresses.includes(address))) {
          this.portraits = new UserPortraits(address, id, () => this.visible && !this.locked && AppLock.permit() &&
            !this.adding && revision === this.revision && this.scopeCurrent() && client.session.server === address &&
            !AppService.experience?.snapshot().offline);
        }
      }
      this.accounts = this.usersOnly ? accounts.filter((row: AccountSummary) => row.serverId === this.scopedServerId) : accounts;
      this.servers = this.usersOnly ? servers.filter((row: ServerProfile) => row.id === this.scopedServerId) : servers;
    } catch (e) { if (current()) { this.message = errorText(e as Error); } }
    finally {
      if (this.serversOnly && visit === this.pickerVisit) { this.pickerLoading = false; }
    }
  }
  private resetLoginForm(): void {
    this.quickAvailable = undefined;
    this.registeringServer = false;
    this.registeredEndpoint = undefined;
    this.adding = false;
    this.quickEntry = false;
    this.reauthenticating = false;
    this.username = '';
    this.password = '';
    this.server = '';
    this.discoveredId = '';
  }
  private async openHome(selected: JellyfinClient, visible: () => boolean): Promise<void> {
    if (!visible() || AppService.client !== selected) { return; }
    try {
      if (this.addressesOnly || this.usersOnly || this.serversOnly) {
        const params: AccountHomeRoute = { openHome: true };
        await router.replaceUrl({ url: AppRoutes.index, params: params });
      } else {
        await router.replaceUrl({ url: AppRoutes.index });
      }
      if (AppService.client === selected && AppLock.permit()) { router.clear(); }
    } catch (e) {
      if (!visible() || AppService.client !== selected) { return; }
      // The session is already committed. Retry from the active server card without signing in again.
      this.addressClient = selected;
      if (this.serversOnly) { this.scopedServerId = selected.session.serverId; }
      if (this.usersOnly) { this.pickerVisit++; }
      this.resetLoginForm();
      this.accounts = [];
      this.servers = [];
      this.endEditing();
      this.message = errorText(e as Error);
      await this.reload(visible);
    }
  }
  private canLogin(): boolean {
    if (this.serversOnly && (!this.adding || this.registeringServer || !this.discoveredId)) { return false; }
    return !this.addressesOnly && this.visible && !this.locked && AppLock.permit() && this.addressClient === AppService.client &&
      this.scopeCurrent() && (!this.usersOnly || (this.adding && this.discoveredId === this.scopedServerId));
  }

  private loginVisible(revision: number): boolean {
    return revision === this.loginRevision && this.visible && !this.locked && AppLock.permit();
  }

  private beginLogin(): number {
    this.busy = true;
    this.loginPending = true;
    this.loginRejected = false;
    this.message = '';
    return this.loginRevision;
  }

  private finishLogin(revision: number): void {
    if (revision !== this.loginRevision) { return; }
    this.loginPending = false;
    this.busy = false;
    if (this.quickCode) {
      if (this.canLogin()) { this.schedule(); }
      else { this.cancelQuick(); }
    }
  }

  private async login(visit: number = this.pickerVisit): Promise<void> {
    if (!this.pickerCurrent(visit) || this.busy || this.quickCode || this.quickEntry || !this.adding || !this.server.trim() ||
      !this.username.trim() || !this.canLogin()) { return; }
    const revision = this.beginLogin();
    const allowed = (): boolean => revision === this.loginRevision && this.canLogin();
    let selected: JellyfinClient | undefined = undefined;
    try {
      selected = await AppService.login(this.server, this.username, this.password, allowed, this.discoveredId);
      await this.openHome(selected, (): boolean => this.loginVisible(revision));
    } catch (e) {
      if (selected ? this.loginVisible(revision) && selected === AppService.client : allowed()) {
        if (!selected && failureCode(e as Error) === 'login_rejected') { this.loginRejected = true; }
        else { this.message = errorText(e as Error); }
      }
    } finally {
      if (revision === this.loginRevision) { this.password = ''; }
      this.finishLogin(revision);
    }
  }

  private async startQuick(visit: number = this.pickerVisit): Promise<void> {
    if (!this.quickEntry && !this.offerQuickConnect()) { return; }
    if (!this.pickerCurrent(visit) || this.busy || this.quickCode || !this.server.trim() || !this.canLogin()) { return; }
    this.cancelQuick();
    const revision = this.beginLogin();
    this.password = '';
    try {
      const profile = this.servers.find((s: ServerProfile) => s.addresses.includes(this.server.trim().replace(/\/+$/, '')));
      if (this.discoveredId && profile && this.discoveredId !== profile.id) { throw new Error('server_identity_mismatch'); }
      const code = await this.quick.begin(this.server, this.discoveredId || profile?.id || '', profile?.addresses ?? []);
      if (revision !== this.loginRevision) { return; }
      if (!this.canLogin()) { this.cancelQuick(); return; }
      this.quickCode = code;
      this.top();
    } catch (e) {
      if (revision === this.loginRevision && this.canLogin() && (e as Error).message !== 'quick_connect_cancelled') {
        this.message = errorText(e as Error);
      }
    } finally { this.finishLogin(revision); }
  }

  private stopQuickTimer(): void {
    if (this.timer >= 0) { clearTimeout(this.timer); this.timer = -1; }
  }

  private schedule(): void {
    this.stopQuickTimer();
    const revision = this.loginRevision;
    const remaining = this.quick.remainingMs;
    // Use one timer: a deadline during a request, otherwise the next check or expiry.
    const deadline = this.busy || remaining <= QuickConnectLogin.pollIntervalMs;
    const delay = deadline ? remaining : QuickConnectLogin.pollIntervalMs;
    const timer: number = setTimeout(() => {
      if (revision !== this.loginRevision || this.timer !== timer) { return; }
      this.timer = -1;
      if (!this.quick.remainingMs) {
        if (this.canLogin()) { this.message = errorText(new Error('quick_connect_expired')); }
        this.cancelQuick();
      } else if (deadline) {
        this.schedule();
      } else {
        this.checkQuick();
      }
    }, delay);
    this.timer = timer;
  }

  private cancelQuick(): void {
    ++this.loginRevision;
    this.loginRejected = false;
    this.stopQuickTimer();
    this.quick.cancel();
    this.quickCode = '';
    if (this.loginPending) { this.loginPending = false; this.busy = false; }
  }

  private async checkQuick(visit: number = this.pickerVisit): Promise<void> {
    if (!this.pickerCurrent(visit) || !this.quickCode || this.busy) { return; }
    if (!this.canLogin()) { this.cancelQuick(); return; }
    // An early tap must not postpone the scheduled read or erase the last error.
    if (this.timer >= 0 && this.quick.remainingMs && this.quick.throttled) { return; }
    const revision = this.beginLogin();
    this.schedule();
    const allowed = (): boolean => revision === this.loginRevision && this.canLogin();
    let selected: JellyfinClient | undefined = undefined;
    try {
      const client = await this.quick.poll();
      if (!client || !allowed()) { return; }
      this.stopQuickTimer();
      this.quickCode = '';
      selected = await AppService.loginQuick(client, allowed);
      await this.openHome(selected, (): boolean => this.loginVisible(revision));
    } catch (e) {
      if (selected ? this.loginVisible(revision) && selected === AppService.client : allowed()) {
        this.message = errorText(e as Error);
        if (!this.quick.remainingMs || !connectionFailure(e as Error)) { this.cancelQuick(); }
      }
    } finally { this.finishLogin(revision); }
  }

  private listAction(action: () => void): () => void {
    const revision = this.revision;
    const request = this.switchRevision;
    const owner = this.addressClient;
    const visit = this.pickerVisit;
    return () => {
      if (revision !== this.revision || request !== this.switchRevision || owner !== this.addressClient ||
        owner !== AppService.client || !this.visible || this.locked || !AppLock.permit() || this.busy ||
        this.adding || this.editingId || this.pickerLoading || !this.scopeCurrent() || !this.pickerCurrent(visit)) { return; }
      return action();
    };
  }
  private savedProfile(server: ServerProfile): ServerProfile {
    return { id: server.id, name: server.name, preferred: server.preferred, addresses: [...server.addresses] };
  }
  private accountTarget(account: AccountSummary): AccountSummary {
    return { key: account.key, userId: account.userId, serverId: account.serverId,
      userName: account.userName, serverName: account.serverName, address: account.address, active: account.active };
  }
  private switchAction(account: AccountSummary, server?: ServerProfile): () => void {
    const saved = this.accountTarget(account);
    saved.remembered = !!server && !account.active;
    const profile = server ? this.savedProfile(server) : undefined;
    return this.listAction(() => this.select(saved, profile));
  }
  private accountRemovalAction(account: AccountSummary): () => void {
    const saved = this.accountTarget(account);
    return this.listAction(() => this.remove(saved));
  }
  private async select(account: AccountSummary, server?: ServerProfile): Promise<void> {
    const revision = this.revision;
    const owner = this.addressClient;
    const request = this.switchRevision;
    const visible = (): boolean => revision === this.revision && request === this.switchRevision &&
      this.visible && !this.locked && AppLock.permit() && !this.adding && !this.editingId;
    const current = (): boolean => visible() && owner === AppService.client && owner === this.addressClient &&
      this.scopeCurrent() && (!this.usersOnly || account.serverId === this.scopedServerId) &&
      (!server || this.servers.some((value: ServerProfile) => sameServerProfile(value, server))) &&
      this.accounts.some((row: AccountSummary) => row.active === account.active && row.key === account.key &&
        (!account.remembered || row.remembered) &&
        row.userId === account.userId && row.serverId === account.serverId && row.userName === account.userName &&
        row.serverName === account.serverName && row.address === account.address);
    if (this.busy || (account.active && !server && !this.usersOnly) || !current()) { return; }
    this.busy = true; this.switching = true; this.message = ''; this.removalRevision++;
    let selected: JellyfinClient | undefined = undefined;
    try {
      if (account.active) {
        if (!owner || owner.session.serverId !== account.serverId || owner.session.userId !== account.userId ||
          !(await SessionStore.matchesActive(owner.session))) { throw new Error('account_switching'); }
        if (!current()) { return; }
        selected = owner;
      } else {
        selected = await AppService.switchAccount(account.key, current, account);
      }
      if (selected) { await this.openHome(selected, visible); }
    } catch (e) {
      if (selected ? !visible() || selected !== AppService.client : !current()) { return; }
      this.message = errorText(e as Error);
      if (!selected && ['login_expired', 'permission_denied'].includes(failureCode(e as Error))) {
        if (this.usersOnly || this.serversOnly) {
          this.pickerVisit++;
          this.reauthenticating = true;
        }
        this.quickAvailable = undefined;
        this.adding = true; this.discoveredId = account.serverId; this.password = ''; this.serverName = '';
        this.server = account.address; this.username = account.userName; this.top();
      }
    } finally {
      if (revision === this.revision) { this.switching = false; this.busy = false; }
    }
  }
  private removalName(value: string, fallback: string): string {
    // Keep a saved display name on one line, separate from the retention warning.
    return value.replace(/[\u0000-\u001f\u007f-\u009f\u2028-\u202e\u2066-\u2069]/g, ' ').trim() || fallback;
  }
  private confirmRemoval(title: string, message: string, matches: () => boolean,
    execute: (allowed: () => boolean) => Promise<void>, closeEditor: boolean,
    confirmLabel: string = text('confirm')): void {
    const revision = this.revision;
    const client = AppService.client;
    const visible = (): boolean => this.visible && revision === this.revision && !this.locked && AppLock.permit();
    const current = (): boolean => visible() && this.addressClient === client && AppService.client === client && matches();
    if (this.busy || !current()) { return; }
    const prompt = ++this.removalRevision;
    const cancel = (): void => {
      if (this.removalRevision === prompt) { this.removalRevision++; }
    };
    const confirm = async (): Promise<void> => {
      if (this.removalRevision !== prompt) { return; }
      const request = ++this.removalRevision;
      const allowed = (): boolean => request === this.removalRevision && current();
      if (this.busy || !allowed()) { return; }
      this.busy = true;
      this.removing = true;
      try {
        await execute(allowed);
        // Server removal and reset can intentionally sign out the original client.
        if (request !== this.removalRevision || !visible() ||
          (AppService.client !== client && !(closeEditor && !AppService.client))) { return; }
        this.addressClient = AppService.client;
        this.message = '';
        if (closeEditor) { this.endEditing(); }
        await this.reload();
      } catch (e) {
        if (allowed()) { this.message = errorText(e as Error); }
      } finally {
        if (revision === this.revision) { this.removing = false; this.busy = false; }
      }
    };
    showBrandDialog(() => this.getUIContext(), {
      width: UiLayout.compactDialog(this.viewportHeight) ? UiLayout.dialogWidth(this.viewportWidth) : undefined,
      height: UiLayout.compactDialog(this.viewportHeight) ? UiLayout.dialogHeightPercent() : undefined,
      backgroundColor: this.amoled ? this.palette.amoledBackground : this.palette.raised,
      backgroundBlurStyle: BlurStyle.NONE, cornerRadius: 20, title: title, message: message,
      cancel: cancel,
      buttonDirection: UiLayout.compactDialog(this.viewportHeight) && UiLayout.wideDialog(this.viewportWidth) ?
        DialogButtonDirection.HORIZONTAL : DialogButtonDirection.VERTICAL,
      buttons: [
        { defaultFocus: true, value: text('cancel'), fontColor: this.palette.accent, action: cancel },
        { value: confirmLabel, fontColor: this.palette.danger, action: confirm }
      ]
    }, this.viewportWidth, this.viewportHeight, this.removalDialog);
  }
  private remove(account: AccountSummary): void {
    if (account.active || (this.usersOnly && account.serverId !== this.scopedServerId)) { return; }
    const saved = this.accountTarget(account);
    const matches = (): boolean => this.scopeCurrent() && !this.editingId && !this.adding && this.accounts.some((row: AccountSummary) =>
      !row.active && row.key === saved.key && row.serverId === saved.serverId && row.userId === saved.userId &&
      row.userName === saved.userName && row.serverName === saved.serverName &&
      row.address === saved.address);
    const message = text('remove_account_confirm', this.removalName(saved.userName, text('account_unnamed')),
      this.removalName(saved.serverName, saved.address));
    this.confirmRemoval(text('remove_saved_account'), message, matches,
      (allowed: () => boolean) => AppService.removeAccount(saved.key, allowed, saved), false);
  }
  private editServer(server: ServerProfile): void {
    this.removalRevision++;
    this.originalServer = { id: server.id, name: server.name, addresses: [...server.addresses], preferred: server.preferred };
    this.editingId = server.id;
    this.serverName = server.name;
    this.addressText = server.addresses.join('\n');
    this.adding = false;
    this.message = '';
    this.top();
  }
  private async switchAddress(server: ServerProfile, index: number): Promise<void> {
    const client = AppService.client;
    const saved = (): boolean => this.servers.some((value: ServerProfile) => value.id === server.id &&
      value.addresses.length === server.addresses.length && value.addresses.every((address: string, position: number) => address === server.addresses[position]));
    if (this.busy || !this.visible || this.locked || !AppLock.permit() || !client || client !== this.addressClient || client.session.serverId !== server.id ||
      this.editingId || this.adding || !saved() || !Number.isInteger(index) || index < 0 || index >= server.addresses.length) { return; }
    const address = server.addresses[index];
    const connected = address === client.session.server;
    if (connected && !this.addressesOnly) { return; }
    const revision = this.revision;
    const request = this.switchRevision;
    const visible = (): boolean => revision === this.revision && request === this.switchRevision &&
      this.visible && !this.locked && AppLock.permit() && !this.editingId && !this.adding;
    const current = (): boolean => visible() && AppService.client === client && saved();
    let selected: JellyfinClient | undefined = undefined;
    this.busy = true; this.switching = true; this.message = ''; this.removalRevision++;
    try {
      if (connected) {
        if (!(await SessionStore.matchesActive(client.session))) { throw new Error('account_switching'); }
        if (!current() || client.session.server !== address) { return; }
        selected = client;
      } else {
        selected = await AppService.switchServerAddress(server.id, address, current);
      }
      await this.openHome(selected, visible);
    } catch (e) {
      if (selected ? visible() && AppService.client === selected : current()) { this.message = errorText(e as Error); }
    } finally {
      if (revision === this.revision) { this.switching = false; this.busy = false; }
    }
  }
  private cancelServerSave(): void {
    this.saveRevision++;
    if (this.savingServer) {
      this.savingServer = false;
      this.busy = false;
    }
  }

  private saveAction(editor: string): () => Promise<void> {
    return async () => {
      if (editor === this.editingId) { await this.saveServer(); }
    };
  }

  private async saveServer(): Promise<void> {
    const id = this.editingId;
    let canSave = this.addressesOnly ? !id && this.addressPageCurrent(this.addressVisit) &&
      this.discoveredId === this.scopedServerId : this.canLogin();
    if (this.serversOnly) { canSave = !id && this.registeringServer && this.pickerCurrent(this.pickerVisit); }
    if (this.usersOnly || this.busy || !canSave || this.quickEntry || this.quickCode ||
      (id ? this.adding : !this.adding || !this.server.trim())) { return; }
    const request = ++this.saveRevision;
    const revision = this.revision;
    const client = this.addressClient;
    const address = this.server;
    const expected = this.discoveredId;
    const draft = this.addressText;
    const name = this.serverName;
    const active = (): boolean => request === this.saveRevision && revision === this.revision &&
      this.visible && !this.locked && AppLock.permit() && !this.quickEntry && !this.quickCode &&
      this.editingId === id && (id ? !this.adding && this.addressText === draft && this.serverName === name :
        this.adding && this.server === address && this.discoveredId === expected);
    const allowed = (): boolean => active() && AppService.client === client && this.addressClient === client;
    this.loginRejected = false;
    this.savingServer = true;
    this.busy = true;
    this.message = '';
    try {
      let selected = client;
      if (id) {
        const inputs = draft.split(/\r?\n/).map((v: string) => v.trim()).filter((v: string) => !!v);
        selected = await AppService.saveServer(id, name, inputs, allowed, this.originalServer);
      } else {
        const endpoint = await AppService.addServerAddress(address, expected, allowed);
        if (this.serversOnly) {
          if (allowed()) {
            this.beginServerLogin(endpoint);
            this.registeredEndpoint = endpoint;
          }
          return;
        }
      }
      if (!active() || AppService.client !== selected) { return; }
      this.addressClient = selected;
      if (!id) { this.resetLoginForm(); }
      this.endEditing();
      await this.reload();
    } catch (e) {
      if (allowed()) {
        this.message = failureCode(e as Error) === 'server_address_limit' ? text('addresses_hint') : errorText(e as Error);
      }
    } finally {
      if (request === this.saveRevision) {
        this.savingServer = false;
        this.busy = false;
      }
    }
  }
  private selectDiscovered(server: DiscoveredServer): void {
    if (!this.visible || this.busy || this.locked || this.quickCode || !this.adding) { return; }
    if (this.server !== server.address || this.discoveredId !== server.id) { this.quickAvailable = undefined; }
    ++this.revision; this.cancelQuick(); this.server = server.address; this.discoveredId = server.id;
    this.username = ''; this.password = ''; this.serverName = server.name; this.message = '';
  }
  private changeServer(value: string): void {
    if (value !== this.server) { this.quickAvailable = undefined; ++this.revision; this.cancelQuick(); this.discoveredId = ''; this.username = ''; this.password = ''; this.serverName = ''; }
    this.server = value;
  }
  private removableAddresses(): string[] {
    const server = this.originalServer;
    if (!server || this.editingId !== server.id) { return []; }
    return server.addresses.filter((address: string) => canRemoveAddress(server, address, this.addressClient?.session));
  }
  private matchesEditor(server: ServerProfile | undefined): boolean {
    return !!server && this.originalServer === server && !this.adding && this.editingId === server.id &&
      this.addressText === server.addresses.join('\n') && this.serverName === server.name &&
      this.servers.some((row: ServerProfile) => sameServerProfile(row, server));
  }
  private addressPageCurrent(visit: number): boolean {
    return this.addressesOnly && visit === this.addressVisit && this.scopeCurrent() &&
      this.visible && !this.locked && AppLock.permit();
  }
  private addressForm(visit: number, adding: boolean): void {
    if (!this.addressPageCurrent(visit) || this.busy || this.adding === adding) { return; }
    this.removalRevision++;
    this.addressVisit++;
    this.resetLoginForm();
    this.message = '';
    this.adding = adding;
    if (adding) { this.discoveredId = this.scopedServerId; }
    this.top();
  }
  private addressSelection(server: ServerProfile, address: string, visit: number): () => void {
    const saved = this.savedProfile(server);
    const index = saved.addresses.indexOf(address);
    return async () => {
      if (this.addressPageCurrent(visit) && saved.addresses[index] === address &&
        this.servers.some((row: ServerProfile) => sameServerProfile(row, saved))) {
        await this.switchAddress(saved, index);
      }
    };
  }
  private addressRemovalAction(address: string, listed?: ServerProfile, visit: number = 0): () => void {
    const server = listed ? this.savedProfile(listed) : this.originalServer;
    const revision = this.revision;
    return () => {
      if (!server) { return; }
      const matches = (): boolean => revision === this.revision && canRemoveAddress(server, address, this.addressClient?.session) &&
        (listed ? this.addressPageCurrent(visit) && !this.adding &&
          this.servers.some((row: ServerProfile) => sameServerProfile(row, server)) : this.matchesEditor(server));
      this.confirmRemoval(text('server_address_label'), address, matches,
        (allowed: () => boolean) => AppService.removeServerAddress(server, address, allowed), !listed, text('remove'));
    };
  }
  private pickerCurrent(visit: number): boolean {
    return (!this.serversOnly && !this.usersOnly) || (visit === this.pickerVisit && this.scopeCurrent() &&
      this.visible && !this.locked && AppLock.permit());
  }
  private submitAddress(visit: number): void {
    if (this.registeringServer) {
      this.connectRegistration(visit);
      return;
    }
    if (!this.adding || this.busy || this.quickCode || !this.server.trim() || !this.canLogin()) { return; }
    if (this.quickEntry && !needsServerLookup(this.server)) {
      this.startQuick(visit);
      return;
    }
    this.manualSubmit.connect?.();
  }

  private connectRegistration(visit: number): void {
    if (!this.pickerCurrent(visit) || !this.serversOnly || !this.adding || !this.registeringServer ||
      this.busy || !this.server.trim()) { return; }
    if (needsServerLookup(this.server)) {
      this.manualSubmit.connect?.();
      return;
    }
    this.saveServer();
  }
  private beginServerLogin(endpoint?: DiscoveredServer): void {
    this.removalRevision++;
    this.pickerVisit++;
    this.cancelQuick();
    this.resetLoginForm();
    this.adding = true;
    this.registeringServer = !endpoint;
    if (endpoint) {
      this.discoveredId = endpoint.id;
      this.server = endpoint.address;
    }
    this.message = '';
    this.top();
  }
  private returnToServers(visit: number): void {
    if (!this.pickerCurrent(visit) || this.busy || !this.adding) { return; }
    this.cancelQuick();
    this.resetLoginForm();
    this.message = '';
    this.top();
    this.reload();
  }
  private serverAction(server: ServerProfile): () => void {
    const selected = serverSelection(server, this.accounts);
    return selected.length ? this.switchAction(selected[0], server) : this.pickerAction(server, false);
  }
  private pickerAction(server: ServerProfile, remove: boolean): () => void {
    const saved = this.savedProfile(server);
    return this.listAction(() => {
      if (!this.servers.some((row: ServerProfile) => sameServerProfile(row, saved))) { return; }
      if (remove) { this.removeServer(saved); }
      else if (!serverSelection(saved, this.accounts).length) {
        this.beginServerLogin({ id: saved.id, name: saved.name, address: saved.preferred });
      }
    });
  }
  private removeServer(listed?: ServerProfile): void {
    const visit = this.pickerVisit;
    const server = listed ?? this.servers.find((value: ServerProfile) => value.id === this.editingId);
    if (!server) { return; }
    // The editable fields may contain an unsaved name or address.
    const saved = this.savedProfile(server);
    const matches = (): boolean => (listed ? this.pickerCurrent(visit) && !this.adding && !this.editingId : this.editingId === saved.id) &&
      this.servers.some((row: ServerProfile) => sameServerProfile(row, saved));
    const display = this.removalName(saved.name, saved.preferred);
    const identity = listed && display !== saved.preferred ? display + '\n' + saved.preferred : display;
    this.confirmRemoval(text('remove_saved_server'), text('remove_server_confirm', identity),
      matches, (allowed: () => boolean) => AppService.removeServer(saved.id, allowed, saved), true);
  }
  private resetAccounts(): void {
    this.confirmRemoval(text('reset_saved_accounts'), text('reset_accounts_confirm'),
      (): boolean => !this.quickCode && !this.quickEntry, (allowed: () => boolean) => AppService.resetAccounts(allowed), true);
  }
  @Builder
  private fieldCaption(label: Resource) {
    Text(label).fontSize(12).fontColor(this.palette.muted).width('100%')
  }

  @Builder
  private serverEndpoint(visit: number) {
    TextInput({ text: this.server, placeholder: $r('app.string.server_placeholder') }).height(UiLayout.buttonHeight(this.fontScale)).fontColor(this.palette.foreground).placeholderColor(this.palette.muted).backgroundColor((this.amoled ? this.palette.amoledBackground : this.palette.surface)).borderRadius(12).enabled(!this.busy && !this.quickCode)
      .onChange((v: string) => { if (this.pickerCurrent(visit) && !this.busy) { this.changeServer(v); } })
      .enterKeyType(EnterKeyType.Go)
      .onSubmit((key: EnterKeyType) => { if (key === EnterKeyType.Go) { this.submitAddress(visit); } })
    if (needsServerLookup(this.server)) {
      ManualServerConnect({ address: this.server, submit: this.manualSubmit, active: this.visible && this.adding && !this.busy && !this.locked,
        current: (input: string) => this.pickerCurrent(visit) && this.visible && this.adding && !this.quickCode &&
          !this.busy && this.addressClient === AppService.client && this.server === input && !this.discoveredId,
        onSelect: (server: DiscoveredServer) => { if (this.pickerCurrent(visit)) { this.selectDiscovered(server); } } })
    } else {
      ServerDiscoveryPicker({ address: this.server, active: this.visible && this.adding && !this.quickCode,
        available: !this.busy && !this.locked, onSelect: (server: DiscoveredServer) => {
          if (!this.pickerCurrent(visit) || !this.adding || this.busy || this.quickCode) { return; }
          this.selectDiscovered(server);
          if (this.registeringServer) { this.connectRegistration(visit); }
        } })
    }
  }

  @Builder
  loginForm(visit: number) {
    Column({ space: 12 }) {
      BrandHeading({ label: this.quickEntry || !!this.quickCode ? $r('app.string.quick_connect_login') : this.reauthenticating ? $r('app.string.login') : this.usersOnly ? $r('app.string.add_server_user') : this.serversOnly ? $r('app.string.login') : $r('app.string.add_account_server'), icon: this.quickEntry || !!this.quickCode ? $r('app.media.menu_quick') : $r('app.media.menu_add') })
      this.fieldCaption($r('app.string.server_address_label'))
      if (!this.usersOnly && !this.serversOnly) {
        this.serverEndpoint(visit)
      } else {
        Text(this.server).fontColor(this.palette.muted).fontSize(14).width('100%')
      }
      if (needsServerLookup(this.server)) {
        Text($r('app.string.https_hint')).fontSize(12).fontColor(this.palette.muted).width('100%')
      } else if (this.quickCode) {
        Text(this.quickCode).fontSize(38).minFontSize(16).maxFontSize(38).maxLines(1).width('100%').textAlign(TextAlign.Center).fontWeight(FontWeight.Bold).fontColor(this.palette.accent).letterSpacing(6 / this.fontScale)
        Text($r('app.string.quick_connect_instructions')).fontSize(14).fontColor(this.palette.muted).width('100%')
        BrandButton({ label: $r('app.string.quick_connect_check'), icon: $r('app.media.menu_sync'), primary: true, available: !this.busy, onSelect: () => this.checkQuick(visit) })
        BrandButton({ label: $r('app.string.cancel'), icon: $r('app.media.menu_cancel'), onSelect: () => { if (this.pickerCurrent(visit)) { this.cancelQuick(); this.message = ''; this.top(); } } })
      } else if (this.quickEntry) {
        Text($r('app.string.quick_connect_start_hint')).fontSize(14).fontColor(this.palette.muted).width('100%')
        BrandButton({ label: $r('app.string.quick_connect_login'), icon: $r('app.media.menu_quick'), primary: true, available: !this.busy && !!this.server.trim(), onSelect: () => this.startQuick(visit) })
        BrandButton({ label: $r('app.string.login'), icon: $r('app.media.menu_login'), available: !this.busy, onSelect: () => { this.quickEntry = false; this.message = ''; this.top(); } })
      } else {
        PublicUserPicker({ server: this.server, expectedServerId: this.discoveredId, submit: this.manualSubmit, active: this.visible && this.adding,
          available: !this.busy && !this.locked,
          current: (address: string, id: string) => this.pickerCurrent(visit) && this.canLogin() && this.adding && !this.quickCode && !this.quickEntry &&
            !this.busy && this.server === address && this.discoveredId === id,
          onQuickConnect: (enabled: boolean) => {
            if (this.pickerCurrent(visit)) { this.quickAvailable = enabled; }
          },
          onSelect: (name: string) => {
            if (!this.pickerCurrent(visit)) { return; }
            this.loginRejected = false;
            this.username = name;
            this.password = '';
            focusControl.requestFocus('account-login-password');
          } })
        this.fieldCaption($r('app.string.username'))
        TextInput({ text: this.username, placeholder: $r('app.string.username') }).height(UiLayout.buttonHeight(this.fontScale)).fontColor(this.palette.foreground).placeholderColor(this.palette.muted).backgroundColor((this.amoled ? this.palette.amoledBackground : this.palette.surface)).borderRadius(12).enabled(!this.busy)
          .onChange((v: string) => {
            if (this.pickerCurrent(visit) && v !== this.username) { this.loginRejected = false; this.username = v; }
          })
        if (this.loginRejected) {
          Text($r('app.string.login_rejected')).fontColor(this.palette.danger).fontSize(13).width('100%')
        }
        this.fieldCaption($r('app.string.password'))
        TextInput({ text: this.password, placeholder: $r('app.string.password') }).id('account-login-password').height(UiLayout.buttonHeight(this.fontScale)).type(InputType.Password).fontColor(this.palette.foreground).placeholderColor(this.palette.muted).backgroundColor((this.amoled ? this.palette.amoledBackground : this.palette.surface)).borderRadius(12).enabled(!this.busy)
          .onChange((v: string) => {
            // Clearing the field can echo the same empty value through onChange.
            if (this.pickerCurrent(visit) && v !== this.password) { this.loginRejected = false; this.password = v; }
          })
          .enterKeyType(EnterKeyType.Go).onSubmit((key: EnterKeyType) => { if (key === EnterKeyType.Go) { this.login(visit); } })
        BrandButton({ label: $r('app.string.login'), icon: $r('app.media.menu_login'), primary: true, available: !this.busy && !!this.server.trim() && !!this.username.trim(), onSelect: () => this.login(visit) })
        if (this.offerQuickConnect()) {
          BrandButton({ label: $r('app.string.quick_connect_login'), icon: $r('app.media.menu_quick'), available: !this.busy && !!this.server.trim(),
            onSelect: () => this.startQuick(visit) })
        }
        if (!this.usersOnly && !this.serversOnly) {
          BrandButton({ label: $r('app.string.save_server_only'), icon: $r('app.media.menu_server'), available: !this.busy && !!this.server.trim(), onSelect: this.saveAction('') })
        }
        Text($r('app.string.https_hint')).fontColor(this.palette.muted).fontSize(12).width('100%')
      }
    }.width('100%').padding(16).backgroundColor((this.amoled ? this.palette.amoledBackground : this.palette.raised)).borderRadius(20)
  }

  @Builder
  private addressList(server: ServerProfile, visit: number) {
    Column({ space: 12 }) {
      BrandHeading({ label: server.name || server.preferred, icon: $r('app.media.menu_server') })
      if (this.adding) {
        this.fieldCaption($r('app.string.add_server_address'))
        TextInput({ text: this.server, placeholder: $r('app.string.server_placeholder') })
          .height(UiLayout.buttonHeight(this.fontScale)).fontColor(this.palette.foreground).placeholderColor(this.palette.muted)
          .backgroundColor(this.amoled ? this.palette.amoledBackground : this.palette.surface).borderRadius(12)
          .enabled(!this.busy).onChange((value: string) => {
            if (this.addressPageCurrent(visit) && this.adding && !this.busy) { this.server = value; }
          })
        if (needsServerLookup(this.server)) {
          ManualServerConnect({ address: this.server, expectedId: server.id, active: this.visible && !this.busy && !this.locked,
            current: (input: string, id: string) => this.addressPageCurrent(visit) && this.adding && !this.busy &&
              this.scopedServerId === id && this.discoveredId === id && this.server === input,
            onSelect: (endpoint: DiscoveredServer) => {
              this.server = endpoint.address;
              this.message = '';
            } })
        } else {
          BrandButton({ label: $r('app.string.save'), icon: $r('app.media.menu_save'), primary: true,
            available: !this.busy && !!this.server.trim(), onSelect: () => {
              if (this.addressPageCurrent(visit) && this.adding) { this.saveServer(); }
            } })
        }
        BrandButton({ label: $r('app.string.cancel'), icon: $r('app.media.menu_cancel'),
          available: !this.busy, onSelect: () => this.addressForm(visit, false) })
      } else {
        ForEach(server.addresses, (address: string) => {
          Column({ space: 8 }) {
            if (address === this.addressClient?.session.server) {
              this.fieldCaption($r('app.string.current_server_address'))
            }
            Button({ type: ButtonType.Normal }) {
              Text(address).fontColor(this.palette.foreground).fontSize(14).width('100%').hitTestBehavior(HitTestMode.None)
            }.width('100%').constraintSize({ minHeight: 44 }).padding(0).backgroundColor(Color.Transparent)
              .accessibilityText(address).enabled(!this.busy).onClick(this.addressSelection(server, address, visit))
              .gesture(LongPressGesture({ repeat: false }).onAction(this.addressRemovalAction(address, server, visit)))
            BrandButton({ label: address === this.addressClient?.session.server ? $r('app.string.tab_home') :
              $r('app.string.switch_account'), icon: $r('app.media.menu_chevron'), available: !this.busy,
              primary: address === this.addressClient?.session.server, onSelect: this.addressSelection(server, address, visit) })
            if (canRemoveAddress(server, address, this.addressClient?.session)) {
              BrandButton({ label: $r('app.string.remove'), icon: $r('app.media.detail_remove'), destructive: true,
                available: !this.busy, onSelect: this.addressRemovalAction(address, server, visit) })
            }
          }.width('100%').padding(12).backgroundColor(this.palette.selected).borderRadius(16)
        }, (address: string) => address)
        BrandButton({ label: $r('app.string.add_server_address'), icon: $r('app.media.menu_add'),
          available: !this.busy, onSelect: () => this.addressForm(visit, true) })
      }
    }.width('100%').padding(16).backgroundColor(this.amoled ? this.palette.amoledBackground : this.palette.raised).borderRadius(20)
  }

  @Builder
  serverForm() {
    Column({ space: 12 }) {
      BrandHeading({ label: $r('app.string.server_addresses'), icon: $r('app.media.menu_server') })
      this.fieldCaption($r('app.string.server_display_name'))
      TextInput({ text: this.serverName, placeholder: $r('app.string.server_display_name') }).height(UiLayout.buttonHeight(this.fontScale)).fontColor(this.palette.foreground).placeholderColor(this.palette.muted).backgroundColor((this.amoled ? this.palette.amoledBackground : this.palette.surface)).borderRadius(12).enabled(!this.busy).onChange((v: string) => { this.serverName = v; })
      this.fieldCaption($r('app.string.server_address_label'))
      TextArea({ text: this.addressText, placeholder: $r('app.string.addresses_hint') }).fontColor(this.palette.foreground).placeholderColor(this.palette.muted).backgroundColor((this.amoled ? this.palette.amoledBackground : this.palette.surface)).borderRadius(12).height(Math.min(160 * this.fontScale, Math.max(80, this.viewportHeight * 0.4))).enabled(!this.busy).onChange((v: string) => { this.addressText = v; })
      Text($r('app.string.addresses_hint')).fontColor(this.palette.muted).fontSize(12).width('100%')
      BrandButton({ label: $r('app.string.save'), icon: $r('app.media.menu_save'), primary: true, available: !this.busy, onSelect: this.saveAction(this.editingId) })
      ForEach(this.removableAddresses(), (address: string) => {
        Column({ space: 8 }) {
          Text(address).fontColor(this.palette.foreground).fontSize(14).width('100%')
          BrandButton({ label: $r('app.string.remove'), icon: $r('app.media.detail_remove'),
            destructive: true, available: !this.busy && this.matchesEditor(this.originalServer),
            onSelect: this.addressRemovalAction(address) })
        }.width('100%').padding(12).backgroundColor(this.palette.selected).borderRadius(16)
      }, (address: string) => this.revision.toString() + address)
      BrandButton({ label: $r('app.string.remove_saved_server'), icon: $r('app.media.detail_remove'), destructive: true, available: !this.busy, onSelect: () => this.removeServer() })
      BrandButton({ label: $r('app.string.cancel'), icon: $r('app.media.menu_cancel'), available: !this.busy, onSelect: () => this.endEditing() })
    }.width('100%').padding(16).backgroundColor((this.amoled ? this.palette.amoledBackground : this.palette.raised)).borderRadius(20)
  }

  @Builder
  private accountCards() {
    BrandHeading({ label: $r('app.string.saved_accounts'), icon: $r('app.media.nav_user_active') })
    if (!this.accounts.length) { BrandState({ label: $r('app.string.no_saved_accounts'), icon: $r('app.media.menu_accounts') }) }
    ForEach(this.accounts, (account: AccountSummary) => {
      Column({ space: 12 }) {
        Button({ type: ButtonType.Normal }) {
          Row({ space: 12 }) {
            UserPortrait({ userId: account.userId, portraits: this.portraits, allowImageDrag: false })
            Column({ space: 4 }) {
              Text(account.userName || $r('app.string.account_unnamed')).fontColor(this.palette.foreground)
                .fontSize(18).fontWeight(FontWeight.Medium).width('100%')
              Text(account.serverName || account.address).fontColor(this.palette.muted).fontSize(12).width('100%')
            }.layoutWeight(1)
          }.width('100%').hitTestBehavior(HitTestMode.None)
        }.width('100%').constraintSize({ minHeight: 44 }).padding(0).backgroundColor(Color.Transparent)
          .accessibilityText(account.userName || text('account_unnamed')).accessibilityDescription(account.serverName || account.address)
          .enabled(!this.busy && (this.usersOnly || !account.active)).onClick(this.switchAction(account))
          .gesture(LongPressGesture({ repeat: false }).onAction(this.accountRemovalAction(account)))
        if (account.active) {
          Row({ space: 6 }) { Image($r('app.media.nav_check_active')).colorFilter(this.palette.filter(this.palette.dynamic ? this.palette.accent : undefined)).width(16).height(16).accessibilityLevel('no'); Text($r('app.string.active_account')).fontColor(this.palette.accent).fontSize(12) }.width('100%')
        }
        Flex({ wrap: FlexWrap.Wrap, justifyContent: FlexAlign.SpaceBetween }) {
          Column() {
            BrandButton({ label: this.usersOnly && account.active ?
              text('server_continue_as', account.userName || text('account_unnamed')) : $r('app.string.switch_account'),
              icon: $r('app.media.menu_login'), primary: true, available: !this.busy && (this.usersOnly || !account.active),
              onSelect: this.switchAction(account) })
          }
            .width(this.viewportWidth < 360 || this.fontScale > 1 ? '100%' : '48%').margin({ bottom: 8 })
          Column() { BrandButton({ label: $r('app.string.remove_saved_account'), icon: $r('app.media.detail_remove'), destructive: true, available: !this.busy && !account.active, onSelect: this.accountRemovalAction(account) }) }
            .width(this.viewportWidth < 360 || this.fontScale > 1 ? '100%' : '48%').margin({ bottom: 8 })
        }.width('100%')
      }.width('100%').padding(16).backgroundColor((this.amoled ? this.palette.amoledBackground : this.palette.raised)).borderRadius(20)
    }, (account: AccountSummary) => this.revision.toString() + JSON.stringify(account))
  }

  @Builder
  private serverCards() {
    BrandHeading({ label: $r('app.string.saved_servers'), icon: $r('app.media.menu_server') })
    if (!this.servers.length) { BrandState({ label: $r('app.string.no_saved_servers'), icon: $r('app.media.menu_server') }) }
    ForEach(this.servers, (server: ServerProfile) => {
      Column({ space: 12 }) {
        Button({ type: ButtonType.Normal }) {
          Column({ space: 12 }) {
            Row({ space: 12 }) {
              Row() {
                Image($r('app.media.menu_server')).colorFilter(this.palette.filter(this.palette.dynamic ? this.palette.accent : undefined))
                  .width(22).height(22).draggable(false).accessibilityLevel('no')
              }.width(36).height(36).justifyContent(FlexAlign.Center).flexShrink(0).backgroundColor(this.palette.selected).borderRadius(12)
              Text(server.name || server.preferred).fontColor(this.palette.foreground).fontSize(16).fontWeight(FontWeight.Medium).layoutWeight(1)
            }.width('100%')
            Text(server.addresses.join('\n')).fontColor(this.palette.muted).fontSize(12).width('100%')
          }.width('100%').hitTestBehavior(HitTestMode.None)
        }.width('100%').constraintSize({ minHeight: 44 }).padding(0).backgroundColor(Color.Transparent)
          .accessibilityText(server.name || server.preferred).accessibilityDescription(server.addresses.join('\n'))
          .enabled(!this.busy).onClick(this.serverAction(server))
          .gesture(LongPressGesture({ repeat: false }).onAction(this.pickerAction(server, true)))
        ForEach(serverSelection(server, this.accounts), (account: AccountSummary) => {
          BrandButton({ label: text('server_continue_as', account.userName || text('account_unnamed')),
            icon: $r('app.media.nav_user_active'), primary: true, available: !this.busy,
            onSelect: this.switchAction(account, server) })
        }, (account: AccountSummary) => this.revision.toString() + JSON.stringify(account))
        if (this.serversOnly) {
          if (!serverSelection(server, this.accounts).length) {
            BrandButton({ label: $r('app.string.login'), icon: $r('app.media.menu_login'), primary: true,
              available: !this.busy, onSelect: this.pickerAction(server, false) })
          }
          BrandButton({ label: $r('app.string.remove_saved_server'), icon: $r('app.media.detail_remove'),
            destructive: true, available: !this.busy, onSelect: this.pickerAction(server, true) })
        } else {
          if (AppService.client === this.addressClient && AppService.client?.session.serverId === server.id && server.addresses.length > 1) {
            BrandChoice({ label: $r('app.string.current_server_address'), icon: $r('app.media.menu_server'),
              choices: server.addresses.map((address: string): SelectOption => ({ value: address })),
              selected: Math.max(0, server.addresses.indexOf(AppService.client?.session.server ?? server.preferred)),
              available: !this.busy, onSelect: (index: number) => this.switchAddress(server, index) }).id('serverAddressChoice')
          }
          Flex({ wrap: FlexWrap.Wrap, justifyContent: FlexAlign.SpaceBetween }) {
            Column() { BrandButton({ label: $r('app.string.login'), icon: $r('app.media.menu_login'), primary: !serverSelection(server, this.accounts).length, available: !this.busy, onSelect: () => { this.changeServer(server.preferred); this.discoveredId = server.id; this.username = ''; this.adding = true; this.top(); } }) }
              .width(this.viewportWidth < 360 || this.fontScale > 1 ? '100%' : '48%').margin({ bottom: 8 })
            Column() { BrandButton({ label: $r('app.string.manage_addresses'), icon: $r('app.media.menu_settings'), available: !this.busy, onSelect: () => this.editServer(server) }) }
              .width(this.viewportWidth < 360 || this.fontScale > 1 ? '100%' : '48%').margin({ bottom: 8 })
          }.width('100%')
        }
      }.padding(16).width('100%').backgroundColor((this.amoled ? this.palette.amoledBackground : this.palette.raised)).borderRadius(20)
    }, (server: ServerProfile) => this.revision.toString() + JSON.stringify(server) +
      JSON.stringify(serverSelection(server, this.accounts)))
  }

  @Builder
  private serverPicker(visit: number) {
    if (this.adding) {
      if (this.registeringServer) {
        BrandHeading({ label: $r('app.string.add_server'), icon: $r('app.media.menu_server') })
        this.fieldCaption($r('app.string.server_address_label'))
        this.serverEndpoint(visit)
        if (!needsServerLookup(this.server)) {
          BrandButton({ label: $r('app.string.connect_server'), icon: $r('app.media.menu_server'),
            primary: true, available: !this.busy && !!this.server.trim(), onSelect: () => this.connectRegistration(visit) })
        }
      } else { this.loginForm(visit) }
      BrandButton({ label: $r('app.string.saved_servers'), icon: $r('app.media.menu_server'),
        available: !this.busy, onSelect: () => this.returnToServers(visit) })
    } else if (this.pickerLoading) {
      BrandState({ label: $r('app.string.loading'), loading: true })
    } else if (!this.servers.length && this.message) {
      BrandButton({ label: $r('app.string.retry'), icon: $r('app.media.menu_sync'), onSelect: () => {
        if (this.pickerCurrent(visit) && !this.busy) { this.message = ''; this.reload(); }
      } })
    } else {
      BrandButton({ label: $r('app.string.add_server'), icon: $r('app.media.menu_add'), primary: true,
        available: !this.busy, onSelect: () => {
          if (this.pickerCurrent(visit) && !this.busy && !this.adding) { this.beginServerLogin(); }
        } })
      this.serverCards()
    }
  }

  build() {
    Column() {
      if (this.locked) { PinGate() }
      else {
        Column({ space: 14 }) {
          BrandHeader({ label: this.serversOnly ? $r('app.string.switch_server') : this.addressesOnly ? $r('app.string.current_server_address') : this.usersOnly ? $r('app.string.switch_server_user') :
            this.quickEntry ? $r('app.string.quick_connect_title') : $r('app.string.accounts_servers'), onBack: () => { if (!this.onBackPress()) { router.back(); } } })
          if (this.message) {
            Scroll() { Text(this.message).fontColor(this.palette.danger).fontSize(13).width('100%').padding(12) }
              .width('100%').height(Math.min(64 * this.fontScale, this.viewportHeight * 0.2))
              .backgroundColor((this.amoled ? this.palette.amoledBackground : this.palette.raised)).borderRadius(12).align(Alignment.TopStart)
          }
          Scroll(this.scroller) {
            Column({ space: 18 }) {
              if (this.busy) { BrandState({ label: $r('app.string.loading'), loading: true }) }
              if (!this.scopeCurrent()) {
                BrandState({ label: $r('app.string.server_identity_mismatch') })
              } else if (this.serversOnly) {
                ForEach([this.pickerVisit], (visit: number) => {
                  this.serverPicker(visit)
                }, (visit: number) => visit.toString())
              } else if (this.addressesOnly) {
                ForEach(this.servers, (server: ServerProfile) => {
                  this.addressList(server, this.addressVisit)
                }, (server: ServerProfile) => this.addressVisit.toString() + server.id)
                if (!this.servers.length && !this.message && !this.busy) {
                  BrandState({ label: $r('app.string.loading'), loading: true })
                } else if (!this.servers.length && this.message) {
                  BrandButton({ label: $r('app.string.retry'), icon: $r('app.media.menu_sync'), available: !this.busy,
                    onSelect: () => { if (!this.busy) { this.message = ''; this.reload(); } } })
                }
              } else if (this.editingId) { this.serverForm() }
              else {
                if (this.adding) {
                  this.loginForm(this.pickerVisit)
                  BrandButton({ label: $r('app.string.saved_accounts'), icon: $r('app.media.menu_accounts'), available: !this.busy, onSelect: this.addingAction() })
                } else {
                  BrandButton({ label: this.usersOnly ? $r('app.string.add_server_user') : $r('app.string.add_account_server'), icon: $r('app.media.menu_add'), primary: true, available: !this.busy, onSelect: this.addingAction() })
                  this.accountCards()
                  if (!this.usersOnly) { this.serverCards() }
                }
              }
              if (!this.serversOnly && !this.addressesOnly && !this.usersOnly && !this.quickCode && !this.quickEntry) {
                Column({ space: 12 }) {
                  BrandHeading({ label: $r('app.string.credentials_group'), icon: $r('app.media.menu_lock') })
                  Text($r('app.string.credentials_hint')).fontSize(12).fontColor(this.palette.muted).width('100%')
                  BrandButton({ label: $r('app.string.reset_saved_accounts'), icon: $r('app.media.menu_reset'), destructive: true, available: !this.busy, onSelect: () => this.resetAccounts() })
                }.width('100%').padding(16).backgroundColor((this.amoled ? this.palette.amoledBackground : this.palette.raised)).borderRadius(20)
              }
            }.width('100%').alignItems(HorizontalAlign.Start).padding({ bottom: 12 })
          }.width('100%').layoutWeight(1).align(Alignment.TopStart)
        }.padding(20).height('100%').width('100%').backgroundColor((this.amoled ? this.palette.amoledBackground : this.palette.background))
      }
    }.width('100%').height('100%').onAreaChange((_old: Area, area: Area) => { this.viewportWidth = Number.parseFloat(String(area.width)); this.viewportHeight = Number.parseFloat(String(area.height)); })
  }
}
