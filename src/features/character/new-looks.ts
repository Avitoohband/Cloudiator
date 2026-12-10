'use client';

import { useCallback, useMemo, useSyncExternalStore } from 'react';

/**
 * New marks (2.0.3, idea 189): a look gained since the player last opened Cosmetics (My gladiator's tab or the Inventory chip) is New.
 * Kept per gladiator in this browser; the first read marks everything already owned as seen, so nothing old turns New.
 */
type Store = Pick<Storage, 'getItem' | 'setItem'>;
const keyOf = (gladiatorId: string) => `cloudiator.looks-seen.${gladiatorId}`;

export function readSeenLooks(store: Store, gladiatorId: string, owned: readonly string[]): ReadonlySet<string> {
  try {
    const raw = store.getItem(keyOf(gladiatorId));
    if (raw !== null) {
      const list: unknown = JSON.parse(raw);
      if (Array.isArray(list)) return new Set(list.filter((key): key is string => typeof key === 'string'));
    }
    store.setItem(keyOf(gladiatorId), JSON.stringify(owned));
  } catch { /* No storage: nothing is New. */ }
  return new Set(owned);
}
export const freshLooks = (seen: ReadonlySet<string>, owned: readonly string[]) => owned.filter(key => !seen.has(key));

const listeners = new Set<() => void>();
let version = 0;
export function markLooksSeen(store: Store, gladiatorId: string, owned: readonly string[]) {
  try { store.setItem(keyOf(gladiatorId), JSON.stringify(owned)); } catch { /* No storage: nothing to keep. */ }
  version += 1;
  listeners.forEach(listener => listener());
}
const subscribe = (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; };
const storage = (): Store | null => { try { return window.localStorage; } catch { return null; } };

/** The owned looks that are New, and `seen()` to clear them; every surface that uses it updates together. */
export function useNewLooks(gladiatorId: string, owned: readonly string[]): { fresh: ReadonlySet<string>; seen(): void } {
  const current = useSyncExternalStore(subscribe, () => version, () => -1);
  const key = owned.join('|');
  const list = useMemo(() => (key ? key.split('|') : []), [key]);
  const fresh = useMemo(() => {
    const store = current < 0 ? null : storage();
    return new Set(store ? freshLooks(readSeenLooks(store, gladiatorId, list), list) : []);
  }, [current, gladiatorId, list]);
  const seen = useCallback(() => {
    const store = storage();
    if (store && fresh.size) markLooksSeen(store, gladiatorId, list);
  }, [fresh, gladiatorId, list]);
  return { fresh, seen };
}
