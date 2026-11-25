import { afterEach, expect, it, vi } from 'vitest';
import { useGridPage } from '@/features/inventory/grid-page';
import { hooks } from '../fixtures/hook-runtime';

vi.mock('react', async original => ({ ...await original<typeof import('react')>(), ... (await import('../fixtures/hook-runtime')).hooks.api }));
vi.mock('@/features/paging/useCompactLayout', () => ({ useCompactLayout: () => false }));
afterEach(() => { hooks.reset(); vi.unstubAllGlobals(); });

it('follows five, six and eight rendered tracks across resizes at 0.8 zoom', () => {
  let width = 260;
  let tracks = '45px '.repeat(5).trim();
  let update!: () => void;
  vi.stubGlobal('ResizeObserver', class { constructor(callback: () => void) { update = callback; } observe() {} disconnect() {} });
  vi.stubGlobal('getComputedStyle', () => ({ gridTemplateColumns: tracks }));
  const grid = { currentCSSZoom: 0.8, getBoundingClientRect: () => ({ width }) } as unknown as HTMLDivElement;
  const draw = () => { hooks.start(); const page = useGridPage(); hooks.flush(); return page; };
  draw().gridRef(grid);
  draw();
  expect(draw().size).toBe(15);
  width = 320;
  tracks = '59px '.repeat(6).trim();
  update();
  expect(draw().size).toBe(24);
  width = 396;
  tracks = '54px '.repeat(8).trim();
  update();
  expect(draw().size).toBe(32);
  width = 0;
  tracks = 'none';
  update();
  expect(draw().size).toBe(32);
});
