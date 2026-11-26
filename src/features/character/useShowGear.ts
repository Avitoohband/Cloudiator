'use client';

import { useSyncExternalStore } from 'react';

const STORAGE_KEY = 'cloudiator.show-gear.v1';
const listeners = new Set<() => void>();
let unsaved: boolean | undefined;

function readShowGear() {
  if (unsaved !== undefined) return unsaved;
  try { return localStorage.getItem(STORAGE_KEY) === 'true'; }
  catch { return false; }
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  function onStorage(event: StorageEvent) {
    if (event.key !== STORAGE_KEY && event.key !== null) return;
    unsaved = undefined;
    listener();
  }
  window.addEventListener('storage', onStorage);
  return () => {
    listeners.delete(listener);
    window.removeEventListener('storage', onStorage);
  };
}

function toggleShowGear() {
  const next = !readShowGear();
  try {
    localStorage.setItem(STORAGE_KEY, String(next));
    unsaved = undefined;
  } catch { unsaved = next; }
  for (const listener of listeners) listener();
}

const defaultShowGear = () => false;

export function useShowGear() {
  return { showGear: useSyncExternalStore(subscribe, readShowGear, defaultShowGear), toggleShowGear };
}
