import { afterEach, describe, expect, it, vi } from 'vitest';
import { usePhoneCard } from '@/features/inventory/phone-card';
import { readFileSync } from 'node:fs';

const hooks = vi.hoisted(() => ({ layout: null as (() => (() => void) | undefined) | null }));
vi.mock('react', () => ({
  useState: () => [true, () => {}], useRef: () => ({ current: null }), useCallback: (callback: unknown) => callback,
  useEffect: () => {}, useLayoutEffect: (effect: typeof hooks.layout) => { hooks.layout = effect; },
}));
vi.mock('@/features/paging/useCompactLayout', () => ({ useCompactLayout: () => true, isCompactLayout: () => true }));

describe('the open phone card follows layout', () => {
  afterEach(() => vi.unstubAllGlobals());
  function setup() {
    let top = 180, bottom = 680;
    const pending = new Map<number, FrameRequestCallback>();
    let id = 0;
    vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => { pending.set(++id, callback); return id; });
    vi.stubGlobal('cancelAnimationFrame', (key: number) => pending.delete(key));
    vi.stubGlobal('window', { innerHeight: 780, addEventListener: vi.fn(), removeEventListener: vi.fn() });
    vi.stubGlobal('getComputedStyle', () => ({ overflowY: 'auto' }));
    vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} });
    const body = { getBoundingClientRect: () => ({ top: 100, bottom }), parentElement: null };
    const sheet = { style: { setProperty: vi.fn() }, focus: vi.fn(), removeAttribute: vi.fn(), addEventListener: vi.fn(), removeEventListener: vi.fn() };
    const card = usePhoneCard();
    card.hostRef.current = { parentElement: body, getBoundingClientRect: () => ({ top }) } as never;
    card.anchorRef.current = { getBoundingClientRect: () => ({ top }) } as never;
    card.sheetRef.current = sheet as never;
    const cleanup = hooks.layout!();
    sheet.style.setProperty.mockClear();
    return {
      sheet, cleanup, pending,
      move: () => { top += 70; }, shrink: () => { bottom -= 90; },
      frame: () => { const callbacks = [...pending.values()]; pending.clear(); callbacks.forEach(callback => callback(0)); },
    };
  }

  it('tracks a position-only change with fixed ancestor sizes', () => {
    const card = setup(); card.move(); card.frame();
    expect(card.sheet.style.setProperty).toHaveBeenCalledWith('--card-height', '430px');
    expect(card.sheet.focus).toHaveBeenCalledTimes(1);
  });

  it('tracks body height changes without a window resize', () => {
    const card = setup(); card.shrink(); card.frame();
    expect(card.sheet.style.setProperty).toHaveBeenCalledWith('--card-height', '410px');
  });

  it('cancels layout tracking when the card closes', () => {
    const card = setup(); card.cleanup?.(); card.frame();
    expect(card.pending.size).toBe(0);
    expect(card.sheet.style.setProperty).not.toHaveBeenCalled();
  });
});

it('uses width alone for the phone section strip while retaining touch sizing for pagers', () => {
  const css = readFileSync('src/features/paging/paging.module.css', 'utf8');
  const stripRule = css.indexOf('.stripMove {\n    display: none;');
  const media = css.slice(0, stripRule).match(/@media[^\{]+/g)?.at(-1);
  expect(media).toBe('@media (max-width: 480px) ');
  expect(css).toContain('@media (hover: none), (max-width: 480px)');
});
