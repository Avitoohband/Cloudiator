import { afterEach, expect, it, vi } from 'vitest';

// A missing helper is an assertion failure until the implementation is added.
async function helper() {
  const path = '../../src/features/shell/menu-zoom.ts';
  const module = await import(/* @vite-ignore */ path).catch(() => null);
  expect(module?.menuZoom).toBeTypeOf('function');
  return module!.menuZoom as (element: Element | null) => number;
}
afterEach(() => vi.unstubAllGlobals());

it('uses the native effective zoom at 0.8 without multiplying ancestors again (menus review I1)', async () => {
  const menuZoom = await helper();
  vi.stubGlobal('getComputedStyle', () => { throw new Error('native value is sufficient'); });
  expect(menuZoom({ currentCSSZoom: 0.8, parentElement: { currentCSSZoom: 0.5 } } as unknown as Element)).toBe(0.8);
});

it('multiplies computed ancestor zooms, including percentages (menus review I1)', async () => {
  const menuZoom = await helper();
  const parent = { parentElement: null, zoom: '125%' };
  const node = { parentElement: parent, zoom: '0.8' };
  vi.stubGlobal('getComputedStyle', (element: typeof node) => ({ zoom: element.zoom }));
  expect(menuZoom(node as unknown as Element)).toBe(1);
  parent.zoom = '100%';
  expect(menuZoom(node as unknown as Element)).toBe(0.8);
});

it('falls back to one when zoom or computed style is unavailable or invalid (menus review I1)', async () => {
  const menuZoom = await helper();
  expect(menuZoom(null)).toBe(1);
  vi.stubGlobal('getComputedStyle', undefined);
  expect(menuZoom({ parentElement: null } as unknown as Element)).toBe(1);
  for (const zoom of ['normal', '', 'bad', '0', '-2', 'Infinity']) {
    vi.stubGlobal('getComputedStyle', () => ({ zoom }));
    expect(menuZoom({ currentCSSZoom: NaN, parentElement: null } as unknown as Element)).toBe(1);
  }
});
