import { IntroLimits, IntroEntry, IntroSegment, IntroTicket, validIntro } from '../utils/Intro';
import { JellyfinClient } from './JellyfinClient';
import { LocalStore } from './LocalStore';
import { MediaIdentity } from '../utils/MediaIdentity';

// Per-account LocalStore owns cached data. A ticket never publishes or saves after its owner is invalid.
export class IntroRepository {
  remove(local: LocalStore, id: string): void {
    const entries = local.intros();
    const remaining = entries.filter((entry: IntroEntry) => !MediaIdentity.same(entry.id, id));
    if (remaining.length !== entries.length) { local.saveIntros(remaining); }
  }

  load(client: JellyfinClient, local: LocalStore | undefined, id: string, offline: boolean, allowed: () => boolean): IntroTicket {
    let active = true; let transfer: IntroTicket | undefined;
    const live = (): boolean => { try { return active && allowed(); } catch (e) { return false; } };
    const save = (segment: IntroSegment): void => {
      if (!local || !live()) { return; }
      try {
        const entries = local.intros().filter((entry: IntroEntry) => !MediaIdentity.same(entry.id, id));
        entries.push({ id: MediaIdentity.key(id), segment: segment, touched: Date.now() });
        if (live()) {
          local.saveIntros(entries.sort((a: IntroEntry, b: IntroEntry) => b.touched - a.touched).slice(0, IntroLimits.maxCacheEntries));
        }
      } catch (e) { /* Optional cache failure never blocks playback. */ }
    };
    const result = (async (): Promise<IntroSegment | undefined> => {
      if (!live() || !/^[a-zA-Z0-9-]{1,128}$/.test(id)) { return undefined; }
      try {
        // Older accounts may contain several spellings of one UUID. Touch only the most recent timeline.
        let cached: IntroEntry | undefined = undefined;
        for (const entry of local?.intros() ?? []) {
          if (MediaIdentity.same(entry.id, id) && (!cached || entry.touched > cached.touched)) { cached = entry; }
        }
        if (cached) {
          save(cached.segment);
          return live() ? cached.segment : undefined;
        }
      } catch (e) { /* Allow online recovery when the optional cache cannot be read. */ }
      if (offline || !live()) { return undefined; }
      try { transfer = client.intro(id, live); const segment = await transfer.result; if (!live() || !segment || !validIntro(segment)) { return undefined; } save(segment); return live() ? segment : undefined; } catch (e) { return undefined; }
    })();
    return { result: result, cancel: () => { active = false; transfer?.cancel(); } };
  }
}
