'use client';

// 2.0.4 part 3 ("Escape, the header and the action bar"): a panel inside a menu can take over the menu's chrome while it shows a view of
// its own (the Schedule's activity picker). While a chrome is set, the menu's header shows its title, subtitle and extra; × becomes the
// chrome's back button; the window's rail hides; and Escape anywhere in the menu calls `onEscape` (prevented, so the shell keeps the menu
// open). The menu (`MenuSurface`) provides the setter; a panel calls `useMenuChrome` and passes null (or unmounts) to give it back.
import { createContext, useContext, useLayoutEffect, type Context, type ReactNode } from 'react';

export type MenuChrome = {
  title: string;
  subtitle: string;
  /** Shown in the header beside the title (for example the picker's phase switch and level and stamina). */
  extra?: ReactNode;
  /** Replaces the header's ×: its accessible name is `label`. */
  back: { label: string; onBack(): void };
  /** An Escape inside the menu that nothing in it has handled. */
  onEscape(): void;
};

export const MenuChromeContext: Context<((chrome: MenuChrome | null) => void) | null> = createContext<((chrome: MenuChrome | null) => void) | null>(null);

/**
 * Sets the menu's chrome after each change of `chrome` and clears it when the panel unmounts. Outside a menu it does nothing. The menu's
 * own re-render keeps the same children, so setting it does not render the panel again.
 */
export function useMenuChrome(chrome: MenuChrome | null): void {
  const set = useContext(MenuChromeContext);
  useLayoutEffect(() => { set?.(chrome); }, [set, chrome]);
  useLayoutEffect(() => () => set?.(null), [set]);
}
