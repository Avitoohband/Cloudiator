'use client';

import { useEffect, useMemo, useState, useSyncExternalStore } from 'react';

/**
 * New marks (2.0.3, idea 189): a look gained since the player last opened Cosmetics (My gladiator's tab or the Inventory chip) is New.
 * Kept per gladiator in this browser; the first read marks everything already owned as seen, so nothing old turns New. Opening
 * Cosmetics marks what it shows as seen at once, and the marks stay on for that visit (small fixes: a look gained elsewhere while
 * the chip stayed chosen, in the shop, was marked seen on leaving without ever being shown).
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

const NONE: ReadonlySet<string> = new Set();
/**
 * The owned looks that are New; every surface that uses it updates together. `visiting`: Cosmetics is on screen, so what it shows is
 * marked seen now (also a look gained during the visit), and stays marked New until the visit ends.
 */
export function useNewLooks(gladiatorId: string, owned: readonly string[], visiting = false): { fresh: ReadonlySet<string> } {
  const current = useSyncExternalStore(subscribe, () => version, () => -1);
  const key = owned.join('|');
  const list = useMemo(() => (key ? key.split('|') : []), [key]);
  const live = useMemo(() => {
    const store = current < 0 ? null : storage();
    return new Set(store ? freshLooks(readSeenLooks(store, gladiatorId, list), list) : []);
  }, [current, gladiatorId, list]);
  const [kept, setKept] = useState(NONE);
  useEffect(() => {
    if (!visiting) { setKept(NONE); return; }
    if (live.size === 0) return;
    setKept(before => new Set([...before, ...live]));
    const store = storage();
    if (store) markLooksSeen(store, gladiatorId, list);
  }, [visiting, live, gladiatorId, list]);
  const fresh = useMemo(() => kept.size === 0 ? live : new Set([...list.filter(look => kept.has(look)), ...live]), [kept, live, list]);
  return { fresh };
}
