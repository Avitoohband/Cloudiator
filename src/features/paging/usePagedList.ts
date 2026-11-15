'use client';

// Patch 1.9 Task 30: one paged list. It keeps the page (and, for lists, the Show choice saved on this device), cuts the page's rows,
// and after a turn moves the focus to the first row of the new page (`listRef`, the page's container; a row is an element with
// `data-page-row`, else a child of the container). The state lives in `page-controller.ts`; this file adds React and the DOM.
// Closing the menu unmounts the list and so forgets the page.
import { useCallback, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore, type RefObject } from 'react';
import { createPageController } from './page-controller';
import { PAGE_SIZES, pageRows, type ListId } from './paging';
import { readPageSize, writePageSize } from './page-size-prefs';
import { scroller } from './scroller';

export type PagedList<T> = {
  rows: readonly T[]; page: number; pages: number | null; knownPages: number; size: number; fit: number;
  /** All the rows loaded now (an addition to the Task 30 brief: the bar shows when there are more than `fit`). */
  total: number;
  canBack: boolean; canNext: boolean; busy: boolean; failed: boolean;
  back(keepFocus?: boolean): void; next(keepFocus?: boolean): void; go(page: number): void; goToIndex(index: number): void; setSize(size: number): void;
  /** The page's container: receives the focus after a turn. */
  listRef: RefObject<HTMLElement | null>;
};

/** The rows of a page's container, in order. */
export function pageRowsOf(box: HTMLElement): HTMLElement[] {
  const marked = [...box.querySelectorAll<HTMLElement>('[data-page-row]')];
  return marked.length > 0 ? marked : [...box.children].filter((child): child is HTMLElement => child instanceof HTMLElement);
}

/** Focuses a row without the browser's own jump, then brings it just into view. */
function focusRow(row: HTMLElement) {
  if (!row.hasAttribute('tabindex')) row.tabIndex = -1;
  row.focus({ preventScroll: true });
  row.scrollIntoView?.({ block: 'nearest' });
}

/**
 * Task 33 fix round 1 (review Minor 6), add-only: a grid gives its fixed `size` and needs no `list` (it has no Show choice to remember);
 * a list gives its `list` (its Fit and its saved Show choice), as before.
 */
export type PagedListOptions = ({ list: ListId; size?: number } | { list?: never; size: number }) & {
  resetKey?: string | number;
  more?: { hasMore: boolean; load(): Promise<unknown> };
};

export function usePagedList<T>(all: readonly T[], options: PagedListOptions): PagedList<T> {
  const { list, size: fixed, resetKey, more } = options;
  const fit = fixed ?? PAGE_SIZES[list as ListId];
  // The first render uses Fit, as the prerendered page does; the Show choice saved on this device applies before the first paint
  // (fix round 1, M2), so a panel mounted from the first render (Arena) hydrates without a mismatch.
  const [chosen, setChosen] = useState(fit);
  useLayoutEffect(() => {
    if (fixed === undefined && list) setChosen(readPageSize(list, fit));
  }, [list, fit, fixed]);
  const size = fixed ?? chosen;
  const [controller] = useState(createPageController);
  controller.sync({ total: all.length, size, hasMore: !!more?.hasMore, resetKey: resetKey ?? '' }, more ? () => more.load() : null);
  useSyncExternalStore(controller.subscribe, controller.version, controller.version);
  const view = controller.view();
  const listRef = useRef<HTMLElement | null>(null);

  // After a turn: the focus to the first row of the new page, or a jumped-to row into view. A turn that waits for a read is
  // handled once its rows are here.
  const handled = useRef(view.turn);
  const reveal = useRef<number | null>(null);
  const retained = useRef<Element | null>(null);
  useEffect(() => {
    const box = listRef.current;
    if (reveal.current !== null && box) {
      const row = pageRowsOf(box)[reveal.current - (view.page - 1) * size];
      reveal.current = null;
      row?.scrollIntoView?.({ block: 'nearest' });
    }
    if (view.turn === handled.current || !box) return;
    // A turn waits for its page: rows still being read, or a jumped-to row that has not arrived yet (fix round 2: it is scrolled
    // into view, without moving the focus, once its page shows).
    if (view.page !== view.target && (more?.hasMore || view.jump !== null)) return;
    handled.current = view.turn;
    const keepFocus = retained.current !== null && retained.current === document.activeElement;
    retained.current = null;
    const rows = pageRowsOf(box);
    if (view.jump !== null) {
      rows[view.jump - (view.page - 1) * size]?.scrollIntoView?.({ block: 'nearest' });
      return;
    }
    if (rows[0] && !keepFocus) focusRow(rows[0]);
  });

  const setSize = useCallback((next: number) => {
    if (fixed !== undefined || !list) return;
    // The first row on screen now: the first one whose bottom is below the top of the part that scrolls.
    let first = (controller.view().page - 1) * size;
    const box = listRef.current;
    if (box) {
      const rows = pageRowsOf(box);
      // The part that really scrolls (one that overflows now), as before the shared helper.
      const scroll = scroller(box, true);
      const top = scroll ? scroll.getBoundingClientRect().top : -Infinity;
      const at = rows.findIndex(row => row.getBoundingClientRect().bottom > top + 2);
      if (at > 0) first += at;
    }
    writePageSize(list, next);
    setChosen(next);
    reveal.current = first;
    controller.resize(next, first);
  }, [controller, fixed, list, size]);

  return {
    rows: pageRows(all, view.page, size), page: view.page, pages: view.pages, knownPages: view.knownPages, size, fit, total: all.length,
    canBack: view.canBack, canNext: view.canNext, busy: view.busy, failed: view.failed,
    // Future Updates can keep a key turn on its bar, while an entry keeps PageDown for reading (M7).
    back: (keepFocus = false) => { retained.current = keepFocus ? document.activeElement : null; controller.back(); },
    next: (keepFocus = false) => { retained.current = keepFocus ? document.activeElement : null; controller.next(); },
    go: page => { retained.current = null; controller.go(page); },
    goToIndex: index => { retained.current = null; controller.goToIndex(index); },
    setSize, listRef,
  };
}
