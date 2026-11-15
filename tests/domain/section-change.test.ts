import { afterEach, describe, expect, it, vi } from 'vitest';
import { useSectionChange } from '@/features/shell/section-change';

vi.mock('react', () => ({
  useRef: () => ({ current: { index: -1, request: null } }),
  useLayoutEffect: (effect: () => void) => effect(),
}));

describe('focus after changing section', () => {
  afterEach(() => vi.unstubAllGlobals());

  function change(open: boolean, from: 'inert' | 'panel' | 'hidden' | 'picker') {
    const tile = { focus: vi.fn() };
    const picker = { querySelector: () => tile, focus: vi.fn(), contains: (element: unknown) => from === 'picker' && element === active };
    const panel = { focus: vi.fn() };
    const shown = { parentElement: null, querySelector: () => open ? picker : null, closest: () => panel };
    const active = { closest: (selector: string) => from === 'hidden' && selector.includes('[hidden]') ? {} : null };
    vi.stubGlobal('document', { activeElement: active, body: {} });
    useSectionChange(3, { current: { querySelector: () => shown } } as never);
    return { tile, panel };
  }

  it.each(['inert', 'panel'] as const)('returns into an open Worn picker from the %s navigation', from => {
    const { tile, panel } = change(true, from);
    expect(tile.focus).toHaveBeenCalledWith({ preventScroll: true });
    expect(panel.focus).not.toHaveBeenCalled();
  });

  it('keeps the normal panel rescue when there is no picker', () => {
    expect(change(false, 'hidden').panel.focus).toHaveBeenCalledWith({ preventScroll: true });
    expect(change(false, 'panel').panel.focus).not.toHaveBeenCalled();
  });

  it('leaves an already focused picker action in place on a section request', () => {
    const { tile, panel } = change(true, 'picker');
    expect(tile.focus).not.toHaveBeenCalled();
    expect(panel.focus).not.toHaveBeenCalled();
  });
});
