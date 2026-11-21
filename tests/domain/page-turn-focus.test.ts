import { afterEach, describe, expect, it, vi } from 'vitest';
import { usePagedList } from '@/features/paging/usePagedList';

vi.mock('@/features/shell/menu-prefs', () => ({ useMenuPrefs: () => [{ lists: 'pages' }, () => {}] }));

const hooks = vi.hoisted(() => ({ slots: [] as unknown[], index: 0, effects: [] as (() => void)[] }));
vi.mock('react', () => ({
  useState: (initial: unknown) => {
    const at = hooks.index++;
    if (!(at in hooks.slots)) hooks.slots[at] = typeof initial === 'function' ? initial() : initial;
    return [hooks.slots[at], (next: unknown) => { hooks.slots[at] = next; }];
  },
  useRef: (current: unknown) => {
    const at = hooks.index++;
    return hooks.slots[at] ?? (hooks.slots[at] = { current });
  },
  useCallback: (callback: unknown) => callback,
  useSyncExternalStore: () => {},
  useLayoutEffect: () => {},
  useEffect: (effect: () => void) => { hooks.effects.push(effect); },
}));

describe('page turn focus', () => {
  afterEach(() => { hooks.slots = []; vi.unstubAllGlobals(); });

  function setup(total = 40, more?: { hasMore: boolean; load(): Promise<unknown> }) {
    const barButton = {};
    vi.stubGlobal('document', { activeElement: barButton });
    vi.stubGlobal('window', { innerHeight: 800 });
    const row = { focus: vi.fn(), hasAttribute: () => true, scrollIntoView: vi.fn(), getBoundingClientRect: () => ({ top: 0, bottom: 10 }) };
    const render = (count = total) => {
      hooks.index = 0; hooks.effects = [];
      const paged = usePagedList(Array.from({ length: count }), { size: 8, more });
      paged.listRef.current = { querySelectorAll: () => [row] } as never;
      hooks.effects.forEach(effect => effect());
      return paged;
    };
    return { render, row };
  }

  it('keeps the bar focus across repeated key turns in both directions', () => {
    const { render, row } = setup();
    let paged = render();
    for (const page of [2, 3, 2, 1]) {
      const turn = page > paged.page ? paged.next : paged.back;
      (turn as (keepFocus: boolean) => void)(true);
      paged = render();
      expect(paged.page).toBe(page);
      expect(row.focus).not.toHaveBeenCalled();
    }
  });

  it('still focuses the first row after a normal turn', () => {
    const { render, row } = setup();
    render().next(); render();
    expect(row.focus).toHaveBeenCalledWith({ preventScroll: true });
  });

  it('does not keep focus if the player left the bar while waiting', () => {
    const { render, row } = setup();
    (render().next as (keepFocus: boolean) => void)(true);
    vi.stubGlobal('document', { activeElement: {} });
    render();
    expect(row.focus).toHaveBeenCalledWith({ preventScroll: true });
  });

  it.each(['go', 'goToIndex'] as const)('clears retained bar focus when %s is requested during a read', async method => {
    let finish!: () => void;
    const { render, row } = setup(8, { hasMore: true, load: () => new Promise<void>(resolve => { finish = resolve; }) });
    const paged = render();
    paged.next(true);
    // The read has not produced a turn for the focus effect to handle yet.
    const retained = hooks.slots.find(slot => (slot as { current?: unknown })?.current === document.activeElement) as { current: Element | null };
    expect(retained.current).toBe(document.activeElement);
    paged[method](method === 'go' ? 1 : 16);
    expect(retained.current).toBeNull();
    finish();
    await Promise.resolve();
    render(24);
    if (method === 'go') expect(row.focus).toHaveBeenCalledWith({ preventScroll: true });
    else {
      expect(row.scrollIntoView).toHaveBeenCalledWith({ block: 'nearest' });
      expect(row.focus).not.toHaveBeenCalled();
    }
  });
});
