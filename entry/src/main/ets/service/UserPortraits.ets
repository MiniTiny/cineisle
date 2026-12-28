import { JellyfinClient } from './JellyfinClient';
import { PosterTransfer } from '../utils/PosterOptions';

// One anonymous identity check per list, even when several rows become visible together.
// No stored credentials, disk cache or shared results between lists.
export class UserPortraits {
  private static readonly maximumTransfers: number = 3;
  private static readonly maximumWaiting: number = 48;
  private static active: number = 0;
  private static waiting: (() => void)[] = [];
  private client?: Promise<JellyfinClient>;
  private address: string;
  private serverId: string;
  private permitted: () => boolean;

  constructor(address: string, serverId: string, permitted: () => boolean, verified?: JellyfinClient) {
    this.address = address;
    this.serverId = serverId;
    this.permitted = permitted;
    if (verified) { this.client = Promise.resolve(verified); }
  }

  current(): boolean { return !!this.address && !!this.serverId && this.permitted(); }

  private async fetch(userId: string, allowed: () => boolean,
    started: (transfer: PosterTransfer) => void): Promise<ArrayBuffer> {
    if (!allowed()) { throw new Error('poster_cancelled'); }
    if (!this.client) {
      this.client = JellyfinClient.quickClient(this.address, this.serverId, [], () => this.current());
    }
    const client = await this.client;
    const valid = (): boolean => allowed() && client.session.server === this.address &&
      client.session.serverId === this.serverId && !client.session.token;
    if (!valid()) { throw new Error('poster_cancelled'); }
    const transfer = client.userPortrait(userId, valid);
    started(transfer);
    return transfer.result;
  }

  private static drain(): void {
    while (UserPortraits.active < UserPortraits.maximumTransfers && UserPortraits.waiting.length > 0) {
      const start = UserPortraits.waiting.shift()!;
      start();
    }
  }

  request(userId: string, visible: () => boolean): PosterTransfer {
    let cancelled = false;
    let cancel = (): void => {};
    let transfer: PosterTransfer | undefined;
    const allowed = (): boolean => !cancelled && visible() && this.current();
    const result = new Promise<ArrayBuffer>((resolve, reject) => {
      if (!allowed() || UserPortraits.waiting.length >= UserPortraits.maximumWaiting) {
        reject(new Error('poster_cancelled'));
        return;
      }
      const start = (): void => {
        UserPortraits.active++;
        this.fetch(userId, allowed, (active: PosterTransfer) => { transfer = active; })
          .then(resolve, reject).finally(() => {
            UserPortraits.active--;
            UserPortraits.drain();
          });
      };
      cancel = (): void => {
        if (cancelled) { return; }
        cancelled = true;
        const index = UserPortraits.waiting.indexOf(start);
        if (index >= 0) { UserPortraits.waiting.splice(index, 1); }
        transfer?.cancel();
        reject(new Error('poster_cancelled'));
      };
      UserPortraits.waiting.push(start);
      UserPortraits.drain();
    });
    return { result: result, cancel: cancel };
  }
}
