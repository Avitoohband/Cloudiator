import { afterEach, expect, it, vi } from 'vitest';
import { isValidElement, type ReactElement, type ReactNode } from 'react';
import { SettingsPanel } from '@/features/shell/SettingsPanel';
import { MenuSurface } from '@/features/shell/MenuSurface';
import { DEFAULT_LABEL_PREFS, DEFAULT_MENU_PREFS, MENU_PREFS_KEY, readMenuPrefs } from '@/features/shell/menu-prefs';
import { MENUS } from '@/features/shell/menus';
import { hooks } from '../fixtures/hook-runtime';

vi.mock('react', async original => ({ ...await original<typeof import('react')>(), ...(await import('../fixtures/hook-runtime')).hooks.api }));
afterEach(() => { hooks.reset(); vi.unstubAllGlobals(); });

type Props = { children?: ReactNode; id?: string; role?: string; value?: string; checked?: boolean; title?: string;
  'aria-label'?: string; 'aria-labelledby'?: string; onChange?(): void; onClick?(): void };
function elements(node: ReactNode): ReactElement<Props>[] {
  if (Array.isArray(node)) return node.flatMap(elements);
  if (!isValidElement<Props>(node)) return [];
  return [node, ...elements(node.props.children)];
}
const render = (component: () => ReactNode) => { hooks.start(); return elements(component()); };

it('omits the pointer-only note on phones while keeping Lists and Menu size (menus review M1)', () => {
  const draw = (compact: boolean) => render(() => SettingsPanel({ prefs: DEFAULT_MENU_PREFS, onChange() {},
    labels: DEFAULT_LABEL_PREFS, onLabels() {}, compact }));
  const phone = draw(true);
  expect(phone.some(node => node.props.children === 'Menu options are available with a mouse or trackpad.')).toBe(false);
  expect(phone.some(node => node.props.role === 'switch')).toBe(false);
  expect(phone.some(node => node.props.children === 'Menu position')).toBe(false);
  expect(phone.some(node => node.props.children === 'Lists')).toBe(true);
  expect(phone.some(node => node.props.children === 'Menu size')).toBe(true);
  hooks.reset();
  const desktop = draw(false);
  expect(desktop.some(node => node.props.role === 'switch')).toBe(true);
  expect(desktop.some(node => node.props.children === 'Menu position')).toBe(true);
});

it('shows Lists and Menu size on every layout and saves them (menus 2.0)', () => {
  for (const compact of [false, true]) {
    hooks.reset();
    let prefs = { ...DEFAULT_MENU_PREFS };
    const draw = () => render(() => SettingsPanel({ prefs, onChange: change => { prefs = { ...prefs, ...change }; },
      labels: DEFAULT_LABEL_PREFS, onLabels() {}, compact }));
    for (const [label, values] of [['Lists', ['scroll', 'pages']], ['Menu size', ['small', 'medium', 'large']]] as const) {
      const tree = draw();
      const heading = tree.find(node => node.props.children === label);
      expect(heading, label).toBeDefined();
      const group = tree.find(node => node.props.role === 'radiogroup' && node.props['aria-labelledby'] === heading?.props.id);
      expect(group, label).toBeDefined();
      expect(elements(group).filter(node => node.type === 'input').map(node => node.props.value)).toEqual(values);
    }
    draw().find(node => node.type === 'input' && node.props.value === 'pages')!.props.onChange!();
    expect(prefs.lists).toBe('pages');
    expect(draw().find(node => node.type === 'input' && node.props.value === 'pages')!.props.checked).toBe(true);
    draw().find(node => node.type === 'input' && node.props.value === 'small')!.props.onChange!();
    expect(prefs.size).toBe('small');
    expect(draw().find(node => node.type === 'input' && node.props.value === 'small')!.props.checked).toBe(true);
  }
});

it('names the header buttons by the current choice and changes them (menus 2.0)', () => {
  const data = new Map<string, string>();
  vi.stubGlobal('localStorage', { getItem: (key: string) => data.get(key) ?? null, setItem: (key: string, value: string) => data.set(key, value) });
  const draw = () => render(() => MenuSurface({ menu: MENUS[0], open: true, onClose() {}, children: null }));
  let tree = draw();
  const lists = tree.find(node => node.props['aria-label'] === 'Lists: Scroll');
  expect(lists).toBeDefined();
  expect(lists!.props.title).toBe('Scroll or pages');
  expect(lists!.props.children).toBe('≡');
  lists!.props.onClick!();
  tree = draw();
  expect(tree.find(node => node.props['aria-label'] === 'Lists: Pages')!.props.children).toBe('▤');
  const size = tree.find(node => node.props['aria-label'] === 'Menu size: Medium')!;
  expect(size.props.title).toBe('Menu size: small, medium or large');
  expect(size.props.children).toBe('M');
  size.props.onClick!();
  expect(draw().find(node => node.props['aria-label'] === 'Menu size: Large')!.props.children).toBe('L');
  expect(JSON.parse(data.get(MENU_PREFS_KEY)!)).toEqual({ pinned: false, place: 'left', lists: 'pages', size: 'large' });
  expect(readMenuPrefs().size).toBe('large');
});
