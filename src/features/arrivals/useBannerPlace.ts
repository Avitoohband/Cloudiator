'use client';

// The window and chip widths place the arrival banner. The chip's bottom keeps notices below controls that wrap.
// `remeasureOn` names what can replace the chip element (the viewer), so the new one is observed.
import { useEffect, useState, useSyncExternalStore, type RefObject } from 'react';
import type { MenuPlace } from '../shell/menu-prefs';
import { panelBox } from '../shell/menu-zoom';
import { COMPACT_QUERY } from '../shell/rail-reveal';
import { bannerPlace, CLEAR_LEFT, type BannerPlace } from './placement';

const subscribeCompact = (onChange: () => void) => {
  const query = window.matchMedia?.(COMPACT_QUERY);
  query?.addEventListener('change', onChange);
  return () => query?.removeEventListener('change', onChange);
};
const readCompact = () => window.matchMedia?.(COMPACT_QUERY).matches ?? false;

/** The least room kept above a right-hand rail and its panels: the chip row and a one-line banner (148 px at rest). */
const MENU_CLEAR_TOP = 148;
type Measured = { windowWidth: number; chipWidth: number; chipBottom: number; panelClearLeft: number; panelClearRight: number; menuClearTop: number; windowTop: number } & BannerPlace;
const FIRST: Measured = { windowWidth: 1280, chipWidth: 371, chipBottom: 0, panelClearLeft: CLEAR_LEFT, panelClearRight: 470, menuClearTop: MENU_CLEAR_TOP, windowTop: MENU_CLEAR_TOP, ...bannerPlace({ windowWidth: 1280, chipWidth: 371, compact: false }) };

export function useBannerPlace(shellRef: RefObject<HTMLElement | null>, remeasureOn: unknown, openMenu: string | null, menuPlace: MenuPlace = 'left'): BannerPlace & { chipWidth: number; chipBottom: number; panelClearLeft: number; panelClearRight: number; menuClearTop: number; windowTop: number } {
  // The server render and the first client render assume a pointer window with Aster's chip; the observer's first report replaces them.
  const compact = useSyncExternalStore(subscribeCompact, readCompact, () => false);
  const [measured, setMeasured] = useState<Measured>(FIRST);
  useEffect(() => {
    const shell = shellRef.current;
    if (!shell || typeof ResizeObserver === 'undefined') return;
    const chip = shell.querySelector<HTMLElement>('[data-testid="corner-chip"]');
    const notices = shell.querySelector<HTMLElement>('[data-notices]');
    const slot = shell.querySelector<HTMLElement>('[data-arrival-slot]');
    const panel = shell.querySelector<HTMLElement>('[data-menu-surface]:not([hidden])');
    const measure = () => {
      const chipBox = chip?.getBoundingClientRect();
      // Use layout coordinates because the panel animates when it opens.
      // Only a panel beside a left rail takes the banner's left; one on the right or above a bottom bar starts below the banner's row.
      // 2.0.4 part 3: the framed menu window starts below the chip and the notices (--menu-clear-top), so the banner never has to clear it.
      const box = panel ? panelBox(panel) : null;
      const beside = box && !box.framed ? box : null;
      const panelClearLeft = beside && menuPlace === 'left' ? Math.max(CLEAR_LEFT, beside.left + beside.width + 12) : CLEAR_LEFT;
      const panelClearRight = beside && menuPlace === 'right' ? shell.clientWidth - beside.left + 12 : 470;
      // The menu rail and panels on the right start below the chip and the notices column (the banner and any other notice), measured.
      const shellTop = shell.getBoundingClientRect().top;
      const noticesBottom = notices && notices.offsetHeight > 0 ? notices.getBoundingClientRect().bottom - shellTop : 0;
      const below = Math.ceil(Math.max(chipBox ? chipBox.bottom - shellTop : 0, noticesBottom)) + 12;
      const menuClearTop = Math.max(MENU_CLEAR_TOP, below);
      // 2.0.4 part 3 (Decision 1): the framed menu window starts 12 px under the chip row and the notices, as measured, without the right
      // rail's reserve for a banner: 1112 x 640 at 1280 x 720 (the chip row ends at 56 px), and shorter under notices or on a short screen.
      // An arrival banner in the top row (not stacked under the chip) is a fixed box outside the notices' flow: the window clears it too,
      // while it shows.
      const banner = slot && slot.dataset.stacked !== 'true' && slot.offsetHeight > 0 ? slot.getBoundingClientRect() : null;
      const windowTop = Math.max(below, banner ? Math.ceil(banner.bottom - shellTop) + 12 : 0);
      const size = { windowWidth: Math.round(shell.clientWidth), chipWidth: Math.ceil(chipBox?.width ?? 0),
        chipBottom: chipBox ? Math.ceil(chipBox.bottom - shell.getBoundingClientRect().top) : 0, panelClearLeft, panelClearRight, menuClearTop, windowTop };
      // The previous answer feeds the next (the hysteresis): a banner under the chip needs spare room to return to the top row.
      setMeasured(previous => (previous.windowWidth === size.windowWidth && previous.chipWidth === size.chipWidth && previous.chipBottom === size.chipBottom && previous.panelClearLeft === size.panelClearLeft && previous.panelClearRight === size.panelClearRight && previous.menuClearTop === size.menuClearTop && previous.windowTop === size.windowTop ? previous
        : { ...size, ...bannerPlace({ ...size, compact: false, wasStacked: previous.stacked }) }));
    };
    const observer = new ResizeObserver(measure);
    observer.observe(shell);
    if (chip) observer.observe(chip);
    if (notices) observer.observe(notices);
    if (slot) observer.observe(slot);
    if (panel) observer.observe(panel);
    measure();
    return () => observer.disconnect();
  }, [shellRef, remeasureOn, openMenu, menuPlace]);
  const chipSize = { chipWidth: measured.chipWidth, chipBottom: measured.chipBottom, panelClearLeft: measured.panelClearLeft, panelClearRight: measured.panelClearRight, menuClearTop: measured.menuClearTop, windowTop: measured.windowTop };
  return compact ? { stacked: true, coversPanel: false, ...chipSize }
    : { stacked: measured.stacked, coversPanel: measured.coversPanel, ...chipSize };
}
