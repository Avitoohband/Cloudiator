'use client';

// Patch 1.9 Task 33 fix round 1 (Avi's approved paged-menus notes: the chosen item's card "stays beside the grid (desktop) or opens over it
// (phone)"). In the touch layout the Inventory's and the Shops' card is a sheet over the grid: choosing a tile opens it, from the grid's top
// to the menu's visible bottom (it scrolls inside itself), so the strip, the search, the chips and the page bar stay where they are and the
// menu does not scroll. 2.0.6 Task 17: the card is as tall as its content and rises only as far as it needs. The focus goes into the card and back to the tile when it closes (×, Escape); a press outside closes it too and
// leaves the focus where that press puts it. What lies under it is inert meanwhile (the panel's `covered`). A pointer window keeps the card
// beside the grid, always shown.
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent, type RefObject } from 'react';
import { isCompactLayout, useCompactLayout } from '../paging/useCompactLayout';
import { scroller } from '../paging/scroller';
import { menuZoom } from '../shell/menu-zoom';

/** The page keys (`Pager`) and the section keys (`SectionStrip`), kept in an open card. */
const CARD_KEYS = new Set(['PageDown', 'PageUp', 'ArrowLeft', 'ArrowRight']);
const FOCUSABLE = 'button, a[href], input, select, textarea, summary, [tabindex]:not([tabindex="-1"]), [role="tablist"]';

/**
 * `available`: the grid has a tile to choose. With none (a search or a filter that matches nothing), the card closes and shows below the
 * grid as before, so the grid's "Clear search" is in reach.
 */
export function usePhoneCard(available = true) {
  const phone = useCompactLayout();
  const [shown, setShown] = useState(false);
  /** The positioned box that holds the grid and the card, the grid's box the card lies over, and the card. */
  const hostRef = useRef<HTMLDivElement>(null), anchorRef = useRef<HTMLDivElement>(null), sheetRef = useRef<HTMLElement>(null);
  /**
   * The tile the card opened from, which takes the focus back when the card closes. It is the tile pressed (fix round 2, re-review M-3), not
   * the focus at that moment: iOS Safari does not focus a tapped button.
   */
  const opener = useRef<HTMLElement | null>(null);
  const open = phone && shown && available;
  useEffect(() => { if (!available) { setShown(false); opener.current = null; } }, [available]);

  const show = useCallback((tile: HTMLElement) => {
    if (!isCompactLayout()) return;
    opener.current = tile;
    setShown(true);
  }, []);
  const close = useCallback((giveBack = true) => {
    setShown(false);
    const tile = opener.current;
    opener.current = null;
    if (giveBack && tile?.isConnected) requestAnimationFrame(() => tile.focus({ preventScroll: true }));
  }, []);

  // Over the grid: as tall as its content (2.0.6 Task 17), from the grid's top when it fits under it, else rising just enough, never above
  // the menu's visible body; only a card taller than that body scrolls, inside itself. The focus goes into the card.
  useLayoutEffect(() => {
    const host = hostRef.current, anchor = anchorRef.current, sheet = sheetRef.current;
    if (!open || !host || !anchor || !sheet) return;
    const body = scroller(host), viewport = window.visualViewport;
    let previousTop: number | undefined, previousMax: number | undefined;
    const place = () => {
      const view = body ? body.getBoundingClientRect() : { top: 0, bottom: window.innerHeight };
      const visibleTop = Math.max(view.top, viewport?.offsetTop ?? 0);
      const bottom = Math.max(visibleTop, Math.min(view.bottom, viewport ? viewport.offsetTop + viewport.height : window.innerHeight));
      const zoom = menuZoom(sheet);
      // The cap is the whole visible body and does not depend on the top, so the card's own height (its content, or the cap) is a measure
      // that placing it cannot change: no feedback between the two.
      const max = (bottom - visibleTop) / zoom;
      if (max !== previousMax) { sheet.style.setProperty('--card-max', `${max}px`); previousMax = max; }
      const height = sheet.getBoundingClientRect().height;
      const anchorTop = anchor.getBoundingClientRect().top;
      const top = Math.max(visibleTop, Math.min(anchorTop, bottom - height));
      const offset = (top - host.getBoundingClientRect().top) / zoom;
      if (offset !== previousTop) { sheet.style.setProperty('--card-top', `${offset}px`); previousTop = offset; }
      cover();
    };
    // What the card lies over is inert (a control whose centre is under it: the section chips, "More bag slots", the search, the filters,
    // the page bar when it is reached); what it leaves bare stays usable. The grid under it is the panel's own `covered`.
    const covered = new Set<HTMLElement>();
    const cover = () => {
      const root = body ?? host.ownerDocument?.body;
      if (!root) return;
      const box = sheet.getBoundingClientRect(), now = new Set<HTMLElement>();
      for (const control of root.querySelectorAll<HTMLElement>(FOCUSABLE)) {
        // A modal confirmation the card opened (Discard, Salvage) is the card's own, as for the press-outside rule.
        if (sheet.contains(control) || anchor.contains(control) || control.closest('dialog')) continue;
        const at = control.getBoundingClientRect(), x = at.left + at.width / 2, y = at.top + at.height / 2;
        if (at.width > 0 && at.height > 0 && x >= box.left && x <= box.right && y >= box.top && y <= box.bottom) now.add(control);
      }
      for (const control of covered) if (!now.has(control)) { control.removeAttribute('inert'); covered.delete(control); }
      for (const control of now) if (!covered.has(control) && !control.hasAttribute('inert')) { control.setAttribute('inert', ''); covered.add(control); }
    };
    place();
    // Coalesce layout notifications into one pending frame. An unchanged open card requests no frames.
    let frame: number | null = null;
    const schedule = () => {
      frame ??= requestAnimationFrame(() => { frame = null; place(); });
    };
    const anchors = new Set<HTMLElement>([host, anchor]);
    for (let box = anchor.parentElement; box; box = box.parentElement) anchors.add(box);
    const resize = new ResizeObserver(schedule);
    for (const box of [...anchors, sheet]) resize.observe(box);
    // Ancestor transforms can move the grid without resizing it. Descendant text and progress updates need no placement unless they resize a box.
    const mutations = new MutationObserver(schedule);
    for (const box of anchors) mutations.observe(box, { attributes: true, attributeFilter: ['class', 'style', 'hidden'] });
    // New controls (a chip that appears, a bar that renders late) are measured on the next frame too.
    // (Elements only: a text that changes inside the card or the grid moves no control.)
    const arrivals = new MutationObserver(records => { if (records.some(record => [...record.addedNodes, ...record.removedNodes].some(node => node instanceof Element))) schedule(); });
    if (body) arrivals.observe(body, { childList: true, subtree: true });
    const scrollTarget = body ?? window;
    scrollTarget.addEventListener('scroll', schedule, { passive: true });
    window.addEventListener('resize', schedule);
    viewport?.addEventListener('resize', schedule);
    viewport?.addEventListener('scroll', schedule);
    // The card takes the focus only as it opens: a card that kept a tabindex would catch the focus a control in it leaves (a discarded
    // piece's Discard; `useFocusRescue`) before that command's outcome could take it (`useOutcomeFocus`).
    sheet.tabIndex = -1;
    sheet.focus({ preventScroll: true });
    const drop = () => sheet.removeAttribute('tabindex');
    sheet.addEventListener('blur', drop, { once: true });
    return () => {
      if (frame !== null) cancelAnimationFrame(frame);
      resize.disconnect(); mutations.disconnect(); arrivals.disconnect();
      for (const control of covered) control.removeAttribute('inert');
      covered.clear();
      scrollTarget.removeEventListener('scroll', schedule);
      window.removeEventListener('resize', schedule);
      viewport?.removeEventListener('resize', schedule);
      viewport?.removeEventListener('scroll', schedule);
      sheet.removeEventListener('blur', drop); drop();
    };
  }, [open]);

  // A press outside the card closes it (the press goes on to what it pressed).
  useEffect(() => {
    if (!open) return;
    const outside = (event: PointerEvent) => {
      // A modal confirmation the card opened (Discard) is the card's own.
      if (event.target instanceof Element && (sheetRef.current?.contains(event.target) || event.target.closest('dialog[open]'))) return;
      close(false);
    };
    document.addEventListener('pointerdown', outside, true);
    return () => document.removeEventListener('pointerdown', outside, true);
  }, [open, close]);

  // Escape with the focus elsewhere in the menu (on the menu itself, where the focus goes when a control in the card leaves, or on a chip):
  // the card closes first, not the menu. A field keeps its Escape as before Task 33 (3ed69c0; fix round 2, the coordinator's ruling on
  // re-review M-2): a typed search clears itself, and an empty search or the Sort select leave it to the shell, which closes the menu.
  // The card's own keys are the card's.
  useEffect(() => {
    const menu = hostRef.current?.closest<HTMLElement>('[data-menu-surface]');
    if (!open || !menu) return;
    const onKey = (event: globalThis.KeyboardEvent) => {
      const target = event.target;
      if (event.key !== 'Escape' || event.defaultPrevented || !(target instanceof Element)) return;
      if (sheetRef.current?.contains(target) || target.closest('dialog, input, textarea, select')) return;
      event.preventDefault();
      close();
    };
    menu.addEventListener('keydown', onKey);
    return () => menu.removeEventListener('keydown', onKey);
  }, [open, close]);

  /**
   * The card's own keys. Escape closes the card, not the menu. The page and section keys pressed in the card are the card's (Codex review 6):
   * they go no further than the card, so the grid under it never turns a page and the section stays; PageDown and PageUp still scroll the
   * card itself (the browser's own scrolling), and a control in the card still gets them first. The page keys (`usePageKeys`) listen on the
   * document, where React's own listener is too (the app is hydrated on the document) and was added first: stopping the other listeners
   * there as well keeps the key from them.
   */
  const onKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    if (!open) return;
    if (CARD_KEYS.has(event.key)) { event.stopPropagation(); event.nativeEvent.stopImmediatePropagation(); return; }
    if (event.key !== 'Escape' || event.defaultPrevented) return;
    event.preventDefault();
    close();
  };
  return { phone, open, show, close, hostRef, anchorRef, sheetRef, onKeyDown };
}

/**
 * A page the grid turns under the open card (the bar's Next by keyboard, a page key pressed outside the card) closes the card, so it never
 * lies over another page than its tile's (Codex review 6). The turn's own focus move ran while the grid was still inert under the card, so
 * once the card has closed the new page's first tile takes the focus, as every other turn gives it (fix wave re-review M4). `turn` changes
 * with the page shown; `list` is the page's container (`usePagedList`'s `listRef`).
 */
export function useCloseOnTurn(card: { open: boolean; close(giveBack?: boolean): void }, turn: unknown, list: RefObject<HTMLElement | null>) {
  const open = useRef(card.open);
  open.current = card.open;
  const focusFirst = useRef(false);
  const { close } = card;
  useEffect(() => {
    if (!open.current) return;
    focusFirst.current = true;
    close(false);
  }, [turn, close]);
  useEffect(() => {
    if (card.open || !focusFirst.current) return;
    focusFirst.current = false;
    list.current?.querySelector<HTMLElement>('[data-page-row]')?.focus({ preventScroll: true });
  });
}
