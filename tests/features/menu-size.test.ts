import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { isValidElement, type ReactElement, type ReactNode, type PointerEvent as ReactPointerEvent } from 'react';
import { MenuSurface } from '@/features/shell/MenuSurface';
import { MENUS } from '@/features/shell/menus';
import { MENU_PREFS_KEY, readMenuPrefs, writeMenuPrefs } from '@/features/shell/menu-prefs';
import { hooks } from '../fixtures/hook-runtime';

vi.mock('react', async original => ({ ...await original<typeof import('react')>(), ...(await import('../fixtures/hook-runtime')).hooks.api }));
beforeEach(() => {
  const data = new Map([[MENU_PREFS_KEY, '{"lists":"scroll","size":"medium"}']]);
  vi.stubGlobal('localStorage', { getItem: (key: string) => data.get(key) ?? null, setItem: (key: string, value: string) => data.set(key, value) });
});
afterEach(() => { hooks.reset(); vi.unstubAllGlobals(); });

type Props = { children?: ReactNode; 'data-testid'?: string; 'data-menu-size'?: string; 'data-sheet-expanded'?: string; 'data-sheet-full'?: string;
  'aria-label'?: string; 'aria-expanded'?: boolean; 'aria-hidden'?: boolean | string; tabIndex?: number;
  onClick?(): void; onPointerDown?(event: ReactPointerEvent<HTMLDivElement>): void; onPointerUp?(event: ReactPointerEvent<HTMLDivElement>): void;
  onPointerCancel?(): void };
function elements(node: ReactNode): ReactElement<Props>[] {
  if (Array.isArray(node)) return node.flatMap(elements);
  if (!isValidElement<Props>(node)) return [];
  return [node, ...elements(node.props.children)];
}
function sheet() {
  let open = true;
  const close = () => { open = false; };
  const draw = () => {
    hooks.start();
    const tree = elements(MenuSurface({ menu: MENUS[0], open, paged: true, onClose: close, children: null }));
    hooks.flush();
    return { surface: tree[0], handle: tree.find(node => node.props['data-testid'] === 'sheet-handle')!,
      top: tree.find(node => node.props.onPointerDown)!, open };
  };
  const pointer = (y: number) => ({ pointerId: 1, pointerType: 'touch', clientY: y,
    target: { closest: (selector: string) => selector === 'button' ? null : {} },
    currentTarget: { setPointerCapture() {} } }) as unknown as ReactPointerEvent<HTMLDivElement>;
  return { draw, close, reopen() { open = true; }, pointer };
}

it('marks the panel with the chosen size (menus 2.0)', () => {
  const host = sheet();
  expect(host.draw().surface.props['data-menu-size']).toBe('medium');
  for (const size of ['small', 'large', 'medium'] as const) {
    writeMenuPrefs({ size });
    expect(host.draw().surface.props['data-menu-size']).toBe(size);
  }
});

it('marks_every_menu_with_the_width_choice', () => {
  // 2.0.4 part 3 (Decision 1): Wide is for every menu now, the Schedule too.
  const draw = () => {
    hooks.start();
    const tree = elements(MenuSurface({ menu: MENUS[1], open: true, onClose() {}, children: null })) as ReactElement<Props & { 'data-menu-width'?: string }>[];
    hooks.flush();
    return tree[0];
  };
  expect(draw().props['data-menu-width']).toBe('standard');
  writeMenuPrefs({ width: 'wide' });
  expect(draw().props['data-menu-width']).toBe('wide');
});

it('keeps the handle decorative, expands by pointer and forgets it on close (menus review M2)', () => {
  writeMenuPrefs({ size: 'small' });
  const host = sheet();
  expect(host.draw().surface.props['data-sheet-expanded']).toBeUndefined();
  expect(host.draw().handle.type).toBe('div');
  expect(String(host.draw().handle.props['aria-hidden'])).toBe('true');
  expect(host.draw().handle.props['aria-label']).toBeUndefined();
  expect(host.draw().handle.props.tabIndex).toBeUndefined();
  const tap = host.draw().handle.props.onClick;
  expect(tap).toBeTypeOf('function');
  tap!();
  expect(host.draw().surface.props['data-sheet-expanded']).toBe('');
  expect(host.draw().handle.props['aria-expanded']).toBeUndefined();
  expect(readMenuPrefs().size).toBe('small');
  host.close(); host.draw(); host.reopen();
  expect(host.draw().surface.props['data-sheet-expanded']).toBeUndefined();

  // Pointer capture can send the subsequent click to the header; a handle tap must expand on pointer-up too.
  host.draw().top.props.onPointerDown!(host.pointer(200));
  host.draw().top.props.onPointerUp!(host.pointer(200));
  expect(host.draw().surface.props['data-sheet-expanded']).toBe('');
  host.close(); host.draw(); host.reopen(); host.draw();

  host.draw().top.props.onPointerDown!(host.pointer(200));
  host.draw().top.props.onPointerUp!(host.pointer(140));
  expect(host.draw().surface.props['data-sheet-expanded']).toBe('');
  host.draw().top.props.onPointerDown!(host.pointer(140));
  host.draw().top.props.onPointerUp!(host.pointer(200));
  expect(host.draw().open).toBe(false);
  host.reopen();
  expect(host.draw().surface.props['data-sheet-expanded']).toBeUndefined();
});

it('marks the sheet full by the Menus open choice, apart from the handle (2.0.6)', () => {
  const host = sheet();
  expect(host.draw().surface.props['data-sheet-full']).toBeUndefined();
  writeMenuPrefs({ phoneSheet: 'full' });
  expect(host.draw().surface.props['data-sheet-full']).toBe('');
  expect(host.draw().surface.props['data-sheet-expanded']).toBeUndefined();
  host.draw().handle.props.onClick!();
  expect(host.draw().surface.props['data-sheet-expanded']).toBe('');
  writeMenuPrefs({ phoneSheet: 'half' });
  expect(host.draw().surface.props['data-sheet-full']).toBeUndefined();
  expect(host.draw().surface.props['data-sheet-expanded']).toBe('');
  host.close(); host.draw(); host.reopen();
  expect(host.draw().surface.props['data-sheet-expanded']).toBeUndefined();
});
