'use client';

import { useSyncExternalStore } from 'react';
import { CHOOSER_QUERY, COMPACT_QUERY } from '../shell/rail-reveal';

const subscribeTo = (query: string) => (onChange: () => void) => {
  const list = window.matchMedia?.(query);
  list?.addEventListener?.('change', onChange);
  return () => list?.removeEventListener?.('change', onChange);
};
const subscribe = subscribeTo(COMPACT_QUERY);
const subscribeChooser = subscribeTo(CHOOSER_QUERY);

/** Whether the shell uses its touch layout now, read once (outside a render: a tap's handler). */
export const isCompactLayout = () => window.matchMedia?.(COMPACT_QUERY).matches ?? false;
const serverSnapshot = () => false;

/** Whether the shell uses its touch layout. Hydration starts with the server's desktop layout. */
export function useCompactLayout(): boolean {
  return useSyncExternalStore(subscribe, isCompactLayout, serverSnapshot);
}

/** Whether the navigation is the Menu chooser now (2.0.4 part 3: no hover, or 700 px or less), read once. */
export const isChooserLayout = () => window.matchMedia?.(CHOOSER_QUERY).matches ?? false;

/** Whether the navigation is the Menu chooser (no rail). Hydration starts with the server's pointer layout. */
export function useChooserLayout(): boolean {
  return useSyncExternalStore(subscribeChooser, isChooserLayout, serverSnapshot);
}
