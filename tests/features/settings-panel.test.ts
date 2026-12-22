import { afterEach, expect, it, vi } from 'vitest';
import { isValidElement, type ReactElement, type ReactNode } from 'react';
import { SettingsPanel } from '@/features/shell/SettingsPanel';
import { MenuSurface } from '@/features/shell/MenuSurface';
import { DEFAULT_LABEL_PREFS, DEFAULT_MENU_PREFS, MENU_PREFS_KEY, readMenuPrefs, type MenuPrefs } from '@/features/shell/menu-prefs';
import { MENUS } from '@/features/shell/menus';
import { hooks } from '../fixtures/hook-runtime';

vi.mock('react', async original => ({ ...await original<typeof import('react')>(), ...(await import('../fixtures/hook-runtime')).hooks.api }));
afterEach(() => { hooks.reset(); vi.unstubAllGlobals(); });

type Props = { children?: ReactNode; id?: string; role?: string; value?: string; checked?: boolean; title?: string;
  'aria-label'?: string; 'aria-labelledby'?: string; 'aria-describedby'?: string; 'aria-checked'?: boolean; 'aria-live'?: string;
  'data-menu-width'?: string; onChange?(): void; onClick?(): void };
function elements(node: ReactNode): ReactElement<Props>[] {
  if (Array.isArray(node)) return node.flatMap(elements);
  if (!isValidElement<Props>(node)) return [];
  return [node, ...elements(node.props.children)];
}
const render = (component: () => ReactNode) => { hooks.start(); return elements(component()); };
const seasonal = { enabled: true, availability: 'No seasonal theme right now.', onChange() {} };

it('omits the pointer-only note on phones while keeping Lists and Menu size (menus review M1)', () => {
  const draw = (compact: boolean) => render(() => SettingsPanel({ prefs: DEFAULT_MENU_PREFS, onChange() {},
    labels: DEFAULT_LABEL_PREFS, onLabels() {}, compact, seasonal }));
  const phone = draw(true);
  expect(phone.some(node => node.props.children === 'Menu options are available with a mouse or trackpad.')).toBe(false);
  expect(phone.some(node => node.props.children === 'Keep the menu open')).toBe(false);
  expect(phone.some(node => node.props.children === 'Menu position')).toBe(false);
  expect(phone.some(node => node.props.children === 'Lists')).toBe(true);
  expect(phone.some(node => node.props.children === 'Menu size')).toBe(true);
  expect(phone.some(node => node.props.children === 'Menu width')).toBe(false);
  hooks.reset();
  const desktop = draw(false);
  expect(desktop.some(node => node.props.role === 'switch')).toBe(true);
  expect(desktop.some(node => node.props.children === 'Menu position')).toBe(true);
});

it('offers the same seasonal switch and politely reports calendar availability on both layouts', () => {
  for (const compact of [false, true]) {
    hooks.reset();
    const onSeasonal = vi.fn();
    const tree = render(() => SettingsPanel({ prefs: DEFAULT_MENU_PREFS, onChange() {}, labels: DEFAULT_LABEL_PREFS, onLabels() {}, compact,
      seasonal: { enabled: false, availability: 'Christmas decorations are available December 1–31 (UTC).', onChange: onSeasonal } }));
    const name = tree.find(node => node.props.children === 'Seasonal decorations');
    expect(name?.props.id).toBeDefined();
    const control = tree.find(node => node.props.role === 'switch' && node.props['aria-labelledby'] === name?.props.id)!;
    expect(control.props['aria-checked']).toBe(false);
    const describedBy = control.props['aria-describedby']?.split(' ');
    expect(tree.filter(node => node.props.id && describedBy?.includes(node.props.id)).map(node => node.props.children))
      .toEqual(['Show holiday decorations in camp.', 'Christmas decorations are available December 1–31 (UTC).']);
    expect(tree.find(node => node.props['aria-live'] === 'polite')?.props.children).toBe('Christmas decorations are available December 1–31 (UTC).');
    control.props.onClick!();
    expect(onSeasonal).toHaveBeenCalledWith(true);
  }
});

it('switches Menu width independently in the labelled desktop Settings group', () => {
  let prefs: MenuPrefs = { ...DEFAULT_MENU_PREFS, lists: 'pages', size: 'small' };
  const draw = () => render(() => SettingsPanel({ prefs, onChange: change => { prefs = { ...prefs, ...change }; },
    labels: DEFAULT_LABEL_PREFS, onLabels() {}, compact: false, seasonal }));
  const tree = draw();
  const heading = tree.find(node => node.props.children === 'Menu width');
  expect(heading).toBeDefined();
  const group = tree.find(node => node.props.role === 'radiogroup' && node.props['aria-labelledby'] === heading!.props.id)!;
  expect(tree.find(node => node.props.id === group.props['aria-describedby'])?.props.children).toBe('More room for items and cards on large screens.');
  const choices = elements(group).filter(node => node.type === 'input');
  expect(choices.map(node => [node.props.value, node.props.checked])).toEqual([['standard', true], ['wide', false]]);
  choices[1].props.onChange!();
  expect(prefs).toMatchObject({ lists: 'pages', size: 'small', width: 'wide' });
  draw().find(node => node.type === 'input' && node.props.value === 'standard')!.props.onChange!();
  expect(prefs.width).toBe('standard');
});

// 2.0.4 part 3 (Decision 1): Wide widens the framed menu window, so every menu carries the choice (only My gladiator, Inventory and
// Market did before).
it('offers Wide on every menu surface, with no header control', () => {
  vi.stubGlobal('localStorage', { getItem: () => '{"width":"wide"}' });
  const wide = MENUS.filter(menu => {
    hooks.reset();
    const tree = render(() => MenuSurface({ menu, open: true, onClose() {}, children: null }));
    expect(tree.some(node => node.props['aria-label']?.includes('Menu width'))).toBe(false);
    return tree[0].props['data-menu-width'] === 'wide';
  });
  expect(wide.map(menu => menu.id)).toEqual(MENUS.map(menu => menu.id));
});

it('shows Lists and Menu size on every layout and saves them (menus 2.0)', () => {
  for (const compact of [false, true]) {
    hooks.reset();
    let prefs = { ...DEFAULT_MENU_PREFS };
    const draw = () => render(() => SettingsPanel({ prefs, onChange: change => { prefs = { ...prefs, ...change }; },
      labels: DEFAULT_LABEL_PREFS, onLabels() {}, compact, seasonal }));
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
  expect(JSON.parse(data.get(MENU_PREFS_KEY)!)).toEqual({ pinned: false, place: 'left', lists: 'pages', size: 'large', width: 'standard', phoneSheet: 'half' });
  expect(readMenuPrefs().size).toBe('large');
});

// 2.0.6: "Menus open" decides how tall a phone's sheet first opens; Size only the text. A phone-only row.
it('offers Menus open (Half screen or Full screen) on a phone only (2.0.6)', () => {
  hooks.reset();
  let prefs = { ...DEFAULT_MENU_PREFS };
  const draw = (compact: boolean) => render(() => SettingsPanel({ prefs, onChange: change => { prefs = { ...prefs, ...change }; },
    labels: DEFAULT_LABEL_PREFS, onLabels() {}, compact, seasonal }));
  const tree = draw(true);
  const heading = tree.find(node => node.props.children === 'Menus open');
  expect(heading).toBeDefined();
  const group = tree.find(node => node.props.role === 'radiogroup' && node.props['aria-labelledby'] === heading!.props.id)!;
  expect(group).toBeDefined();
  const inputs = elements(group).filter(node => node.type === 'input');
  expect(inputs.map(node => [node.props.value, node.props.checked])).toEqual([['half', true], ['full', false]]);
  expect(elements(group).filter(node => node.type === 'span').map(node => node.props.children)).toEqual(['Half screen', 'Full screen']);
  expect(tree.find(node => node.props.id === group.props['aria-describedby'])?.props.children)
    .toBe('How a menu first opens on this phone. You can still drag it.');
  inputs[1].props.onChange!();
  expect(prefs.phoneSheet).toBe('full');
  // Only a half screen sheet can be dragged taller.
  hooks.reset();
  const full = draw(true);
  const described = full.find(node => node.props.role === 'radiogroup' && node.props['aria-labelledby'] === full.find(item => item.props.children === 'Menus open')!.props.id)!;
  expect(full.find(node => node.props.id === described.props['aria-describedby'])?.props.children).toBe('How a menu first opens on this phone.');
  hooks.reset();
  expect(draw(false).some(node => node.props.children === 'Menus open')).toBe(false);
});
