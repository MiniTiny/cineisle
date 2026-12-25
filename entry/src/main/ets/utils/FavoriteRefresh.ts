import { LibrarySnapshot, MediaItem } from '../model/Models';
import { applyPending, deletedSeedKeys, ExperienceState, PendingWork } from './Experience';
import { validMediaItem } from './Cache';
import { MediaIdentity } from './MediaIdentity';

export interface FavoriteRefresh {
  snapshot: LibrarySnapshot;
  state: ExperienceState;
  favorites: MediaItem[];
}

// Reconcile only a complete response. The caller owns the freshly read, unpublished snapshot.
export function reconcileFavorites(snapshot: LibrarySnapshot, online: MediaItem[], state: ExperienceState): MediaItem[] {
  const favorites = applyPending(online, state.pending, state.positions)
    .filter((item: MediaItem) => item.UserData?.IsFavorite === true);
  const selected = new Set<string>(favorites.map((item: MediaItem) => MediaIdentity.key(item.Id)));
  const cached = new Map<string, MediaItem>();
  snapshot.items.forEach((item: MediaItem) => {
    const key = MediaIdentity.key(item.Id);
    if (!cached.has(key)) { cached.set(key, item); }
  });

  // A newly favorited item may still be missing from the server response.
  const pending: MediaItem[] = [];
  const excluded = deletedSeedKeys(state);
  PendingWork.group(state.pending, []).forEach((work: PendingWork, key: string) => {
    if (!work.favorite?.value || selected.has(key)) { return; }
    if (!cached.has(key) && excluded.has(key)) { return; }
    const item = cached.get(key) ?? work.favorite.item;
    if (item && validMediaItem(item)) {
      selected.add(key);
      pending.push(item);
    }
  });
  applyPending(pending, state.pending, state.positions).forEach((item: MediaItem) => favorites.push(item));
  snapshot.items.forEach((item: MediaItem) => {
    const favorite = selected.has(MediaIdentity.key(item.Id));
    if (item.UserData) {
      item.UserData.IsFavorite = favorite;
    } else if (favorite) {
      item.UserData = { IsFavorite: true };
    }
  });

  // A complete catalog owns its membership. Older flat caches can still learn new works.
  if (snapshot.personCache?.catalogComplete !== true) {
    favorites.forEach((item: MediaItem) => {
      const key = MediaIdentity.key(item.Id);
      if (!cached.has(key)) {
        snapshot.items.push(item);
        cached.set(key, item);
      }
    });
  }
  return favorites;
}
