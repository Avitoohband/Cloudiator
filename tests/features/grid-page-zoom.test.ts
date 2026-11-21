import { afterEach, expect, it, vi } from 'vitest';
import { useGridPage } from '@/features/inventory/grid-page';
import { hooks } from '../fixtures/hook-runtime';

vi.mock('react', async original => ({ ...await original<typeof import('react')>(), ... (await import('../fixtures/hook-runtime')).hooks.api }));
vi.mock('@/features/paging/useCompactLayout', () => ({ useCompactLayout: () => false }));
afterEach(() => { hooks.reset(); vi.unstubAllGlobals(); });

it('matches six drawn columns when 400 CSS px measure 320 viewport px at 0.8 (menus review I1)', () => {
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} });
  const panel = { current: { currentCSSZoom: 0.8, getBoundingClientRect: () => ({ width: 320 }) } as unknown as HTMLElement };
  const draw = () => { hooks.start(); const size = useGridPage(panel); hooks.flush(); return size; };
  draw();
  expect(draw()).toBe(24);
});

it('keeps the 370 CSS px boundary and observes a resize across it at 0.8 (menus review I1)', () => {
  let width = 296;
  let update!: () => void;
  vi.stubGlobal('ResizeObserver', class { constructor(callback: () => void) { update = callback; } observe() {} disconnect() {} });
  const panel = { current: { currentCSSZoom: 0.8, getBoundingClientRect: () => ({ width }) } as unknown as HTMLElement };
  const draw = () => { hooks.start(); const size = useGridPage(panel); hooks.flush(); return size; };
  draw(); expect(draw()).toBe(15);
  width = 296.8; update();
  expect(draw()).toBe(24);
});
