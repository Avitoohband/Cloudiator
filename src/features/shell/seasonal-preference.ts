import { useSyncExternalStore } from 'react';

export const SEASONAL_PREFERENCE_KEY = 'cloudiator.seasonalDecorations.v1';
const seasonalDefault = () => true;

export function createSeasonalPreference(storage: () => Pick<Storage, 'getItem' | 'setItem'>) {
  let current: boolean | undefined;
  let memoryOnly = false;
  const listeners = new Set<() => void>();
  function read() {
    if (current === undefined) {
      try { current = storage().getItem(SEASONAL_PREFERENCE_KEY) !== 'false'; }
      catch { current = true; }
    }
    return current;
  }
  function update(enabled: boolean) {
    if (enabled === read()) return;
    current = enabled;
    listeners.forEach(listener => listener());
  }
  return {
    read,
    write(enabled: boolean) {
      read();
      try {
        storage().setItem(SEASONAL_PREFERENCE_KEY, JSON.stringify(enabled));
        memoryOnly = false;
      } catch {
        memoryOnly = true;
      }
      update(enabled);
    },
    receive(key: string | null, value: string | null) {
      if (key === SEASONAL_PREFERENCE_KEY || key === null) update(value !== 'false');
    },
    refresh() {
      if (memoryOnly) return;
      try { update(storage().getItem(SEASONAL_PREFERENCE_KEY) !== 'false'); }
      catch { /* Keep the choice in memory. */ }
    },
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
  };
}

const preference = createSeasonalPreference(() => window.localStorage);
function subscribe(listener: () => void) {
  const unsubscribe = preference.subscribe(listener);
  const receive = (event: StorageEvent) => {
    try {
      if (event.storageArea === window.localStorage) preference.receive(event.key, event.newValue);
    } catch { /* Storage may be denied. */ }
  };
  window.addEventListener('storage', receive);
  // This hook can unmount while another tab changes the preference. Re-read on subscription.
  preference.refresh();
  return () => {
    unsubscribe();
    window.removeEventListener('storage', receive);
  };
}

export function useSeasonalDecorations() {
  return useSyncExternalStore(subscribe, preference.read, seasonalDefault);
}

export const setSeasonalDecorations = preference.write;
