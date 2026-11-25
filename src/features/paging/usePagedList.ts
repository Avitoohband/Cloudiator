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
import { useMenuPrefs } from '../shell/menu-prefs';

export type PagedList<T> = {
  rows: readonly T[]; page: number; pages: number | null; knownPages: number; size: number; fit: number;
  /** All the rows loaded now (an addition to the Task 30 brief: the bar shows when there are more than `fit`). */
  total: number;
  canBack: boolean; canNext: boolean; busy: boolean; failed: boolean;
  retry(): void;
  back(keepFocus?: boolean): void; next(keepFocus?: boolean): void; go(page: number): void; goToIndex(index: number): void; setSize(size: number): void;
  /** The page's container: receives the focus after a turn. */
  listRef: RefObject<HTMLElement | null>;
  /** A stable end marker when filtering can leave no rows to observe. */
  endRef: RefObject<HTMLElement | null>;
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
type RowKey = string | number;
export type PagedListOptions<T> = ({ list: ListId; size?: number } | { list?: never; size: number }) & {
  resetKey?: string | number;
  more?: { hasMore: boolean; load(): Promise<unknown>; /** Raw cursor progress when visible rows can stay unchanged. */ key?: unknown };
  /** Local grids reflow around the focused, selected or first visible item when their capacity changes. */
  reflow?: { key(item: T): RowKey; selected?: RowKey; readSize?(): number | null };
};

export function usePagedList<T>(all: readonly T[], options: PagedListOptions<T>): PagedList<T> {
  const [{ lists }] = useMenuPrefs();
  const scrolling = lists === 'scroll';
  const { list, size: fixed, resetKey, more, reflow } = options;
  const fit = fixed ?? PAGE_SIZES[list as ListId];
  // The first render uses Fit, as the prerendered page does; the Show choice saved on this device applies before the first paint
  // (fix round 1, M2), so a panel mounted from the first render (Arena) hydrates without a mismatch.
  const [chosen, setChosen] = useState(fit);
  useLayoutEffect(() => {
    if (fixed === undefined && list) setChosen(readPageSize(list, fit));
  }, [list, fit, fixed]);
  const size = fixed ?? chosen;
  const [controller] = useState(createPageController);
  const firstVisible = useRef<{ index: number; key?: RowKey } | null>(null);
  const visibleSelection = useRef<RowKey | undefined>(undefined);
  const focused = useRef<{ key: RowKey; element: Element } | null>(null);
  const previousGrid = useRef<{ size: number; resetKey: unknown; lists: string; rows: readonly T[] } | null>(null);
  const previous = previousGrid.current;
  const resizing = reflow && previous && previous.size !== size && previous.resetKey === resetKey && previous.lists === lists;
  const previousFocus = resizing ? focused.current : null;
  let resizeIndex: number | undefined;
  let restoresFocus = false;
  if (resizing) {
    const selectedWasShown = scrolling ? visibleSelection.current === reflow.selected : previous.rows.some(item => reflow.key(item) === reflow.selected);
    const anchors = [previousFocus?.key, selectedWasShown ? reflow.selected : undefined, firstVisible.current?.key];
    for (const key of anchors) {
      if (key === undefined) continue;
      const index = all.findIndex(item => reflow.key(item) === key);
      if (index >= 0) { resizeIndex = index; restoresFocus = key === previousFocus?.key; break; }
    }
  }
  controller.sync({ total: all.length, size, hasMore: !!more?.hasMore, resetKey: resetKey ?? '' }, more ? () => more.load() : null, resizeIndex);
  useSyncExternalStore(controller.subscribe, controller.version, controller.version);
  const view = controller.view();
  const listRef = useRef<HTMLElement | null>(null);
  const endRef = useRef<HTMLElement | null>(null);
  const progress = more?.key ?? all.length;
  const requested = useRef<{ progress: unknown; resetKey: unknown } | null>(null);
  const readOlder = useCallback((retry = false) => {
    const current = controller.view();
    if (!more?.hasMore || current.busy || (!retry && current.failed)) return;
    if (!retry && requested.current && Object.is(requested.current.progress, progress)
      && Object.is(requested.current.resetKey, resetKey)) return;
    requested.current = { progress, resetKey };
    controller.go(current.knownPages + 1);
  }, [controller, more?.hasMore, progress, resetKey]);

  // After a turn: the focus to the first row of the new page, or a jumped-to row into view. A turn that waits for a read is
  // handled once its rows are here.
  const handled = useRef(view.turn);
  const reveal = useRef<number | null>(null);
  const retained = useRef<Element | null>(null);
  const rows = scrolling ? all : pageRows(all, view.page, size);
  useLayoutEffect(() => {
    previousGrid.current = reflow ? { size, resetKey, lists, rows } : null;
    const box = listRef.current;
    if (!resizing || !box) return;
    const anchor = resizeIndex === undefined ? undefined : pageRowsOf(box)[resizeIndex - (scrolling ? 0 : (view.page - 1) * size)];
    if (previousFocus && !previousFocus.element.isConnected && document.activeElement === document.body) {
      if (anchor && restoresFocus) { focusRow(anchor); return; }
      box.closest('[data-menu-surface]')?.querySelector<HTMLElement>('[data-menu-close]')?.focus({ preventScroll: true });
    }
    anchor?.scrollIntoView?.({ block: 'nearest' });
  });
  const previousLists = useRef(lists);
  useLayoutEffect(() => {
    if (previousLists.current === lists) return;
    previousLists.current = lists;
    const first = firstVisible.current === null ? null : Math.min(firstVisible.current.index, Math.max(0, all.length - 1));
    controller.resize(size, first ?? 0);
    reveal.current = first;
  }, [lists, controller, size, all.length]);
  useEffect(() => {
    const box = listRef.current;
    if (reveal.current !== null && box) {
      const row = pageRowsOf(box)[reveal.current - (scrolling ? 0 : (view.page - 1) * size)];
      if (row) {
        reveal.current = null;
        row.scrollIntoView?.({ block: 'nearest' });
      }
    }
    if (view.turn === handled.current || !box) return;
    if (scrolling) {
      // Loading older rows never steals focus. A replay return can still reveal a requested row once it arrives.
      if (view.jump !== null) {
        const row = pageRowsOf(box)[view.jump];
        if (!row) return;
        row.scrollIntoView?.({ block: 'nearest' });
        reveal.current = null;
      }
      handled.current = view.turn;
      return;
    }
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

  // Keep the absolute first visible row while the old layout is still on screen. A style change can then restore it
  // after the DOM switches between all rows and a page, without measuring the replaced layout during render.
  useEffect(() => {
    const box = listRef.current;
    if (!box) return;
    const scroll = scroller(box, true);
    const offset = scrolling ? 0 : (view.page - 1) * size;
    const rowKey = reflow?.key;
    const selected = reflow?.selected;
    const readSize = reflow?.readSize;
    const selectedAt = scrolling && rowKey && selected !== undefined ? all.findIndex(item => rowKey(item) === selected) : -1;
    const remember = () => {
      // Keep the last committed anchor while CSS has reflowed but the observer's new size has yet to render.
      if (readSize && readSize() !== size) return;
      const bounds = scroll?.getBoundingClientRect();
      const top = bounds?.top ?? 0;
      const bottom = bounds?.bottom ?? window.innerHeight;
      const visible = (row: HTMLElement) => {
        const rect = row.getBoundingClientRect();
        return rect.bottom > top + 2 && rect.top < bottom - 2;
      };
      const rows = pageRowsOf(box);
      const at = rows.findIndex(visible);
      const selectedRow = rows[selectedAt];
      visibleSelection.current = selectedRow && visible(selectedRow) ? selected : undefined;
      const index = offset + at;
      firstVisible.current = at < 0 ? null : { index, key: rowKey && index < all.length ? rowKey(all[index]) : undefined };
    };
    const rememberFocus = () => {
      const element = document.activeElement;
      const at = element ? pageRowsOf(box).findIndex(row => row.contains(element)) : -1;
      focused.current = rowKey && element && at >= 0 && at + offset < all.length ? { key: rowKey(all[at + offset]), element } : null;
    };
    remember();
    if (rowKey) {
      rememberFocus();
      document.addEventListener('focusin', rememberFocus);
    }
    let frame: number | null = null;
    const schedule = () => {
      frame ??= requestAnimationFrame(() => { frame = null; remember(); });
    };
    scroll?.addEventListener('scroll', schedule, { passive: true });
    return () => {
      if (frame !== null) cancelAnimationFrame(frame);
      scroll?.removeEventListener('scroll', schedule);
      if (rowKey) document.removeEventListener('focusin', rememberFocus);
    };
  }, [all, scrolling, view.page, size, resetKey, reflow?.key, reflow?.selected, reflow?.readSize]);

  useEffect(() => {
    const box = listRef.current;
    if (!scrolling || !more?.hasMore || typeof IntersectionObserver === 'undefined') return;
    const last = endRef.current ?? (box && pageRowsOf(box).at(-1));
    if (!last) return;
    const observer = new IntersectionObserver(entries => {
      const end = entries.find(entry => entry.target === last);
      if (end?.isIntersecting) readOlder();
    // The viewport root respects every clipping ancestor, including horizontal table wrappers that do not scroll vertically.
    }, { root: null });
    observer.observe(last);
    return () => observer.disconnect();
  // Rearm on a replaced tail, raw cursor progress, and a read settling after its next tail was already visible.
  }, [scrolling, all, more?.hasMore, readOlder, view.busy, view.failed]);

  const setSize = useCallback((next: number) => {
    if (scrolling || fixed !== undefined || !list) return;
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
  }, [controller, fixed, list, size, scrolling]);

  return {
    rows, page: scrolling ? 0 : view.page,
    pages: scrolling ? more?.hasMore ? null : 1 : view.pages, knownPages: scrolling ? 1 : view.knownPages,
    size: scrolling ? all.length : size, fit, total: all.length,
    canBack: !scrolling && view.canBack, canNext: !scrolling && view.canNext, busy: view.busy, failed: view.failed,
    retry: () => readOlder(true),
    // Future Updates can keep a key turn on its bar, while an entry keeps PageDown for reading (M7).
    back: (keepFocus = false) => { if (!scrolling) { retained.current = keepFocus ? document.activeElement : null; controller.back(); } },
    next: (keepFocus = false) => { if (!scrolling) { retained.current = keepFocus ? document.activeElement : null; controller.next(); } },
    go: page => { if (!scrolling) { retained.current = null; controller.go(page); } },
    goToIndex: index => {
      retained.current = null;
      reveal.current = null;
      if (scrolling) {
        const row = listRef.current && pageRowsOf(listRef.current)[index];
        if (row) { row.scrollIntoView?.({ block: 'nearest' }); return; }
        reveal.current = index;
      }
      controller.goToIndex(index);
    },
    setSize, listRef, endRef,
  };
}
