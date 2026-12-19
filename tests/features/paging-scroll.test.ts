import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { usePagedList, type PagedListOptions } from '@/features/paging/usePagedList';
import { Pager } from '@/features/paging/Pager';
import { PageDots } from '@/features/paging/PageDots';
import { SectionPager, SectionStrip } from '@/features/paging/SectionPager';
import { usePageKeys } from '@/features/paging/usePageKeys';
import { MENU_PREFS_KEY, writeMenuPrefs } from '@/features/shell/menu-prefs';
import { hooks } from '../fixtures/hook-runtime';

vi.mock('react', async original => ({ ...await original<typeof import('react')>(), ...(await import('../fixtures/hook-runtime')).hooks.api }));
vi.mock('@/features/paging/PanelFooter', async original => ({ ...await original<typeof import('@/features/paging/PanelFooter')>(), usePanelScope: () => null }));

class Box {
  parentElement: Box | null = null;
  scrollTop = 0;
  scrollHeight = 300;
  clientHeight = 30;
  children: Box[] = [];
  listeners = new Set<() => void>();
  getBoundingClientRect() { return { top: 0, bottom: this.clientHeight }; }
  querySelectorAll() { return this.children; }
  addEventListener(_event: string, listener: () => void) { this.listeners.add(listener); }
  removeEventListener(_event: string, listener: () => void) { this.listeners.delete(listener); }
  scrollTo(top: number) { this.scrollTop = top; this.listeners.forEach(listener => listener()); }
  contains() { return true; }
  closest() { return this; }
  matches() { return false; }
  hasAttribute() { return true; }
}
type Observer = { run(entries: { target: Box; isIntersecting: boolean }[]): void; target: Box | null; active: boolean; root: unknown };
let observers: Observer[];
let keyListeners: Set<(event: unknown) => void>;
let visibleTargets: WeakMap<Box, boolean>;
let frames: Map<number, FrameRequestCallback>;

beforeEach(() => {
  frames = new Map();
  let frameId = 0;
  vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => { frames.set(++frameId, callback); return frameId; });
  vi.stubGlobal('cancelAnimationFrame', (id: number) => frames.delete(id));
  const data = new Map([[MENU_PREFS_KEY, '{"lists":"scroll"}']]);
  vi.stubGlobal('localStorage', { getItem: (key: string) => data.get(key) ?? null, setItem: (key: string, value: string) => data.set(key, value) });
  vi.stubGlobal('window', { matchMedia: () => ({ matches: false }) });
  vi.stubGlobal('Element', Box);
  vi.stubGlobal('HTMLElement', Box);
  vi.stubGlobal('getComputedStyle', () => ({ overflowY: 'auto' }));
  keyListeners = new Set();
  vi.stubGlobal('document', { activeElement: {}, body: {}, addEventListener: (_event: string, listener: (event: unknown) => void) => keyListeners.add(listener),
    removeEventListener: (_event: string, listener: (event: unknown) => void) => keyListeners.delete(listener) });
  observers = [];
  visibleTargets = new WeakMap();
  vi.stubGlobal('IntersectionObserver', class {
    record: Observer;
    constructor(run: Observer['run'], options?: { root?: unknown }) { this.record = { run, target: null, active: true, root: options?.root }; observers.push(this.record); }
    observe(target: Box) {
      this.record.target = target;
      if (visibleTargets.has(target)) queueMicrotask(() => {
        if (this.record.active) this.record.run([{ target, isIntersecting: visibleTargets.get(target)! }]);
      });
    }
    disconnect() { this.record.active = false; }
  });
});
afterEach(() => { hooks.reset(); vi.unstubAllGlobals(); });
const frame = () => { const pending = [...frames.values()]; frames.clear(); pending.forEach(callback => callback(0)); };

function listHost(count = 30, options: PagedListOptions<number> = { size: 8 }, offset = 0, endOnly = false) {
  const scroll = new Box();
  const box = new Box(); box.parentElement = scroll;
  const header = vi.fn();
  Object.assign(box, { querySelector: () => ({ focus: header }) });
  const focus = (element: unknown) => {
    Object.assign(document, { activeElement: element });
    keyListeners.forEach(listener => listener({}));
  };
  const endMarker = new Box();
  const values = new Map<number, number[]>();
  const rows = Array.from({ length: 100 }, (_, i) => {
    const row = new Box();
    Object.defineProperty(row, 'isConnected', { get: () => box.children.includes(row) });
    return Object.assign(row, {
      contains: (element: unknown) => element === row,
      getBoundingClientRect: () => ({ top: offset + box.children.indexOf(row) * 10 - scroll.scrollTop, bottom: offset + (box.children.indexOf(row) + 1) * 10 - scroll.scrollTop }),
      focus: vi.fn(),
      scrollIntoView: vi.fn(() => { scroll.scrollTo(box.children.indexOf(row) * 10); }),
      value: i,
    });
  });
  const render = (total = count, refresh = false) => {
    hooks.start();
    if (refresh) values.delete(total);
    if (!values.has(total)) values.set(total, Array.from({ length: total }, (_, i) => i));
    const paged = usePagedList(values.get(total)!, options);
    box.children = paged.rows.map(i => rows[i]);
    const active: unknown = document.activeElement;
    if (active instanceof Box && rows.some(row => row === active) && !box.children.includes(active)) {
      Object.assign(document, { activeElement: document.body });
    }
    paged.listRef.current = endOnly ? null : box as unknown as HTMLElement;
    if (paged.endRef) paged.endRef.current = endOnly ? endMarker as unknown as HTMLElement : null;
    hooks.flush();
    return paged;
  };
  const end = (visible = true) => observers.filter(o => o.active && o.target).forEach(o => {
    visibleTargets.set(o.target!, visible);
    o.run([{ target: o.target!, isIntersecting: visible }]);
  });
  return { render, rows, scroll, box, end, endMarker, focus, header };
}

it('shows every row on one page with no bar in Scroll mode (menus 2.0)', () => {
  const list = listHost().render();
  expect(list).toMatchObject({ page: 0, pages: 1, size: 30, canBack: false, canNext: false });
  expect(list.rows).toEqual(Array.from({ length: 30 }, (_, i) => i));
  hooks.reset(); hooks.start();
  expect(renderToStaticMarkup(createElement(Pager, { list, show: true }))).toBe('');
  hooks.reset(); hooks.start();
  expect(renderToStaticMarkup(createElement(PageDots, { count: 4, current: 1, onGo() {} }))).toBe('');
  const sections = [{ id: 'a', name: 'Inventory' }, { id: 'b', name: 'Shops' }];
  hooks.reset(); hooks.start();
  expect(renderToStaticMarkup(createElement(SectionPager, { sections, index: 0, onGo() {} }))).toBe('');
  hooks.reset(); hooks.start();
  const strip = renderToStaticMarkup(createElement(SectionStrip, { sections, index: 0, onGo() {} }));
  // 2.0.4 part 3: the strip's tabs stay in Scroll mode (they replaced its circles).
  expect(strip).toMatch(/role="tab"[^>]*aria-label="Shops"/);
  expect(strip).toContain('role="tablist"');
});

it('still loads older rows when the end of the list scrolls into view (menus 2.0)', async () => {
  let batches = 0;
  let finish!: () => void;
  const more = { hasMore: true, load: () => { batches++; return new Promise<void>(resolve => { finish = resolve; }); } };
  const host = listHost(8, { size: 8, more });
  expect(host.render().pages).toBeNull();
  host.end(false);
  expect(batches).toBe(0);
  host.end(); host.end();
  expect(batches).toBe(1);
  expect(host.render().busy).toBe(true);
  finish(); await Promise.resolve();
  expect(host.render(16).rows).toHaveLength(16);
  expect(host.rows[0].focus).not.toHaveBeenCalled();
  host.end();
  expect(batches).toBe(2);
  finish(); await Promise.resolve();
  more.hasMore = false;
  expect(host.render(20)).toMatchObject({ pages: 1, size: 20, canNext: false });
  host.end();
  expect(batches).toBe(2);
});

it('goToIndex scrolls the row into view in Scroll mode (menus 2.0)', () => {
  const host = listHost();
  host.render().goToIndex(21);
  expect(host.render().page).toBe(0);
  expect(host.rows[21].scrollIntoView).toHaveBeenCalledWith({ block: 'nearest' });
  expect(host.rows[21].focus).not.toHaveBeenCalled();
});

it('switching to Pages starts on the page of the first row in view, never an empty page (menus 2.0)', () => {
  writeMenuPrefs({ lists: 'pages' });
  const host = listHost();
  host.render().go(3);
  expect(host.render().rows).toEqual([16, 17, 18, 19, 20, 21, 22, 23]);
  writeMenuPrefs({ lists: 'scroll' });
  expect(host.render().rows).toHaveLength(30);
  host.scroll.scrollTo(190);
  frame();
  writeMenuPrefs({ lists: 'pages' });
  host.render();
  expect(host.render()).toMatchObject({ page: 3, rows: [16, 17, 18, 19, 20, 21, 22, 23] });
  writeMenuPrefs({ lists: 'scroll' }); host.render();
  host.scroll.scrollTo(290);
  frame();
  writeMenuPrefs({ lists: 'pages' }); host.render(5);
  expect(host.render(5)).toMatchObject({ page: 1, rows: [0, 1, 2, 3, 4] });
});

it('PageDown and PageUp turn pages only in Pages mode (menus 2.0)', () => {
  const panel = new Box();
  const target = Object.assign(new Box(), { closest: () => null });
  const keys = { PageDown: vi.fn(), PageUp: vi.fn(), ArrowRight: vi.fn() };
  const draw = () => { hooks.start(); usePageKeys({ current: panel as unknown as HTMLElement }, keys); hooks.flush(); };
  const press = (key: string) => {
    const event = { key, target, preventDefault: vi.fn() };
    keyListeners.forEach(listener => listener(event));
    return event;
  };
  draw();
  expect(press('PageDown').preventDefault).not.toHaveBeenCalled();
  expect(press('PageUp').preventDefault).not.toHaveBeenCalled();
  expect(keys.PageDown).not.toHaveBeenCalled(); expect(keys.PageUp).not.toHaveBeenCalled();
  press('ArrowRight'); expect(keys.ArrowRight).toHaveBeenCalledTimes(1);
  writeMenuPrefs({ lists: 'pages' }); draw();
  expect(press('PageDown').preventDefault).toHaveBeenCalledOnce();
  expect(press('PageUp').preventDefault).toHaveBeenCalledOnce();
  expect(keys.PageDown).toHaveBeenCalledOnce(); expect(keys.PageUp).toHaveBeenCalledOnce();
});

it('Pages mode is unchanged (menus 2.0)', () => {
  writeMenuPrefs({ lists: 'pages' });
  const host = listHost();
  expect(host.render()).toMatchObject({ page: 1, pages: 4, size: 8, rows: [0, 1, 2, 3, 4, 5, 6, 7], canNext: true });
  host.render().next();
  expect(host.render()).toMatchObject({ page: 2, rows: [8, 9, 10, 11, 12, 13, 14, 15], canBack: true });
  expect(host.rows[8].focus).toHaveBeenCalledWith({ preventScroll: true });
  host.render().goToIndex(25); host.render();
  expect(host.rows[25].scrollIntoView).toHaveBeenCalledWith({ block: 'nearest' });
});

it('keeps a selected tile visible when its grid page gets smaller', () => {
  writeMenuPrefs({ lists: 'pages' });
  const options = { size: 32, reflow: { key: (item: number) => item, selected: 30 } };
  const host = listHost(60, options);
  expect(host.render().rows).toContain(30);
  options.size = 24;
  expect(host.render()).toMatchObject({ page: 2 });
  expect(host.render().rows).toContain(30);
  expect(host.rows[30].scrollIntoView).toHaveBeenCalled();
  expect(host.rows[30].focus).not.toHaveBeenCalled();
});

it('anchors grid reflow to the first visible tile when the selection is on another page', () => {
  writeMenuPrefs({ lists: 'pages' });
  const options = { size: 32, reflow: { key: (item: number) => item, selected: 0 } };
  const host = listHost(70, options);
  host.render().go(2);
  host.render();
  host.scroll.scrollTo(180);
  frame();
  options.size = 24;
  expect(host.render()).toMatchObject({ page: 3 });
  expect(host.rows[50].scrollIntoView).toHaveBeenCalled();
});

it('anchors Scroll reflow on the first visible tile even when a later tile in view is selected', () => {
  const options = { size: 32, reflow: { key: (item: number) => item, selected: 2 } };
  const host = listHost(60, options);
  expect(host.render().rows).toHaveLength(60);
  options.size = 24;
  expect(host.render().rows).toHaveLength(60);
  expect(host.rows[0].scrollIntoView).toHaveBeenCalledWith({ block: 'nearest' });
  expect(host.rows[2].scrollIntoView).not.toHaveBeenCalled();
});

it('keeps offscreen keyboard focus without scrolling away from the visible tiles during Scroll reflow', () => {
  const options = { size: 32, reflow: { key: (item: number) => item, selected: 1 } };
  const host = listHost(60, options);
  host.render();
  host.focus(host.rows[1]);
  host.scroll.scrollTo(100);
  frame();
  options.size = 24;
  host.render();
  expect(document.activeElement).toBe(host.rows[1]);
  expect(host.rows[1].scrollIntoView).not.toHaveBeenCalled();
  expect(host.rows[10].scrollIntoView).toHaveBeenCalledWith({ block: 'nearest' });
});

it('returns lost tile focus to the menu header if that tile disappears during reflow', () => {
  writeMenuPrefs({ lists: 'pages' });
  const options = { size: 32, reflow: { key: (item: number) => item, selected: 2 } };
  const host = listHost(32, options);
  host.render();
  host.focus(host.rows[30]);
  options.size = 24;
  host.render(28);
  expect(host.header).toHaveBeenCalledWith({ preventScroll: true });
  expect(host.rows[2].focus).not.toHaveBeenCalled();
});

it('keeps the previous visible tile when CSS reflows before the grid size commits', () => {
  let drawnSize = 32;
  const options = { size: 32, reflow: { key: (item: number) => item, readSize: () => drawnSize } };
  const host = listHost(60, options);
  host.render();
  host.scroll.scrollTo(100);
  frame();
  drawnSize = 24;
  host.scroll.scrollTo(180);
  frame();
  options.size = 24;
  host.render();
  expect(host.rows[10].scrollIntoView).toHaveBeenCalled();
  expect(host.rows[18].scrollIntoView).not.toHaveBeenCalled();
});

it('keeps reading filtered batches with no matches until an older match arrives (menus 2.0 review)', async () => {
  let batches = 0;
  let finish!: () => void;
  const more = { hasMore: true, key: 'first', load: () => { batches++; return new Promise<void>(resolve => { finish = resolve; }); } };
  const host = listHost(0, { size: 3, more }, 0, true);
  const list = host.render();
  expect(list.endRef).toBeDefined();
  host.end(); expect(batches).toBe(1);
  finish(); await Promise.resolve();
  // Resolving before the next cursor commits must not read the same cursor again.
  host.render(); await Promise.resolve(); expect(batches).toBe(1);
  more.key = 'second'; host.render(); await Promise.resolve(); expect(batches).toBe(2);
  finish(); await Promise.resolve();
  more.key = 'third'; host.render(); await Promise.resolve(); expect(batches).toBe(3);
  finish(); await Promise.resolve();
  more.hasMore = false;
  expect(host.render(1).rows).toEqual([0]);
  host.end(); expect(batches).toBe(3);
});

it('observes a refreshed tail even when its row count is unchanged (menus 2.0 review)', async () => {
  let batches = 0;
  const host = listHost(8, { size: 8, more: { hasMore: true, load: async () => { batches++; } } });
  host.render();
  const replacement = Object.assign(Object.create(Object.getPrototypeOf(host.rows[7])), host.rows[7]);
  host.rows[7] = replacement;
  visibleTargets.set(replacement, true);
  host.render(8, true); await Promise.resolve();
  expect(batches).toBe(1);
});

it('rechecks an end that became visible while its older read was still busy (menus 2.0 review)', async () => {
  let batches = 0;
  let finish!: () => void;
  const host = listHost(8, { size: 8, more: { hasMore: true, load: () => { batches++; return new Promise<void>(resolve => { finish = resolve; }); } } });
  host.render(); host.end(); expect(batches).toBe(1);
  host.render(16); host.end(); expect(batches).toBe(1);
  finish(); await Promise.resolve();
  host.render(16); await Promise.resolve();
  expect(batches).toBe(2);
  finish(); await Promise.resolve();
});

it('uses the clipped viewport and the actual vertical scroller around a horizontal table wrapper (menus 2.0 review)', () => {
  const host = listHost(30, { size: 8, more: { hasMore: true, load: () => new Promise(() => {}) } });
  const horizontal = new Box(); horizontal.clientHeight = 300; horizontal.scrollHeight = 300; horizontal.parentElement = host.scroll;
  host.box.parentElement = horizontal;
  host.render();
  expect(observers.find(observer => observer.active)?.root === null).toBe(true);
  host.scroll.scrollTo(190);
  frame();
  writeMenuPrefs({ lists: 'pages' }); host.render();
  expect(host.render().page).toBe(3);
});

it('does not let an offscreen list move a shared menu when the style changes (menus 2.0 review)', () => {
  const host = listHost(30, { size: 8 }, 300);
  host.render();
  writeMenuPrefs({ lists: 'pages' }); host.render(); host.render();
  writeMenuPrefs({ lists: 'scroll' }); host.render();
  for (const row of host.rows) expect(row.scrollIntoView).not.toHaveBeenCalled();
});

it('explains a failed older read before Try again without mentioning Next in Scroll (menus review M3)', async () => {
  let batches = 0;
  const host = listHost(1, { size: 8, more: { hasMore: true, load: async () => { batches++; throw new Error('offline'); } } });
  host.render(); host.end(); await Promise.resolve();
  const list = host.render();
  expect(list.failed).toBe(true);
  hooks.reset(); hooks.start();
  const html = renderToStaticMarkup(createElement(Pager, { list }));
  expect(html).toMatch(/<p>Could not load more\.<\/p><button[^>]*>Try again<\/button>/);
  expect(html).not.toContain('Next');
  expect(html).toContain('Try again'); expect(html).not.toContain('data-pager');
  list.retry(); await Promise.resolve();
  expect(batches).toBe(2);
});

it('measures the first visible row once per animation frame and cancels on cleanup (menus review M4)', () => {
  const host = listHost();
  const measure = vi.spyOn(host.scroll, 'getBoundingClientRect');
  host.render(); measure.mockClear();
  host.scroll.scrollTo(90); host.scroll.scrollTo(120); host.scroll.scrollTo(190);
  expect(measure).not.toHaveBeenCalled();
  expect(frames.size).toBe(1);
  frame();
  expect(measure).toHaveBeenCalledTimes(1);
  writeMenuPrefs({ lists: 'pages' }); host.render();
  expect(host.render().page).toBe(3);
  host.scroll.scrollTo(0);
  expect(frames.size).toBe(1);
  hooks.reset();
  expect(frames.size).toBe(0);
});
