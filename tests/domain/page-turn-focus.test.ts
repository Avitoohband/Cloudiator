import { afterEach, describe, expect, it, vi } from 'vitest';
import { usePagedList } from '@/features/paging/usePagedList';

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

  function setup() {
    const barButton = {};
    vi.stubGlobal('document', { activeElement: barButton });
    const row = { focus: vi.fn(), hasAttribute: () => true, scrollIntoView: vi.fn() };
    const render = () => {
      hooks.index = 0; hooks.effects = [];
      const paged = usePagedList(Array.from({ length: 40 }), { size: 8 });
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
});
