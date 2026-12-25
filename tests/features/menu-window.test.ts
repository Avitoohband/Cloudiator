import { readFileSync } from 'node:fs';
import { afterEach, expect, it, vi } from 'vitest';
import { createElement, isValidElement, type ReactElement, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { CHOOSER_QUERY, COMPACT_QUERY } from '@/features/shell/rail-reveal';
import { headerFacts } from '@/features/shell/window-header';
import { MenuIcon, menuIconFrame } from '@/features/shell/MenuIcon';
import { MenuChooser } from '@/features/shell/MenuChooser';
import { MenuSurface } from '@/features/shell/MenuSurface';
import { MenuChromeContext, useMenuChrome, type MenuChrome } from '@/features/shell/menu-chrome';
import { MENUS, menusFor } from '@/features/shell/menus';
import { ownerFixture } from '../fixtures/domain';
import { hooks } from '../fixtures/hook-runtime';

// 2.0.4 part 3, Task 1: the framed menu window's pure parts and components. Server rendering draws the components with React's own
// hooks; the panel chrome case drives `MenuSurface` and a panel that calls `useMenuChrome` through the small hook host instead
// (server rendering runs no effects), with `useContext` answering the menu's own provider value.
const mode = vi.hoisted(() => ({ runtime: false, context: null as unknown }));
vi.mock('react', async original => {
  const real = await original<typeof import('react')>();
  const { api } = (await import('../fixtures/hook-runtime')).hooks;
  const pick = <K extends keyof typeof api>(name: K) => ((...args: unknown[]) =>
    ((mode.runtime ? api[name] : real[name]) as unknown as (...a: unknown[]) => unknown)(...args));
  return { ...real, useState: pick('useState'), useRef: pick('useRef'), useId: pick('useId'), useCallback: pick('useCallback'),
    useMemo: pick('useMemo'), useEffect: pick('useEffect'), useLayoutEffect: pick('useLayoutEffect'), useSyncExternalStore: pick('useSyncExternalStore'),
    useContext: (context: Parameters<typeof real.useContext>[0]) => (mode.runtime ? mode.context : real.useContext(context)) };
});
afterEach(() => { hooks.reset(); mode.runtime = false; mode.context = null; vi.unstubAllGlobals(); });

type Props = { children?: ReactNode; value?: unknown; 'aria-label'?: string; 'data-rail-hidden'?: string; 'data-menu-close'?: string; 'data-header-facts'?: string;
  'data-sheet-expanded'?: string; 'data-sheet-tall'?: string;
  'data-testid'?: string; onClick?(): void; onKeyDown?(event: unknown): void };
function elements(node: ReactNode): ReactElement<Props>[] {
  if (Array.isArray(node)) return node.flatMap(elements);
  if (!isValidElement<Props>(node)) return [];
  return [node, ...elements(node.props.children)];
}
const textOf = (node: ReactNode): string => Array.isArray(node) ? node.map(textOf).join('')
  : typeof node === 'string' || typeof node === 'number' ? String(node) : isValidElement<Props>(node) ? textOf(node.props.children) : '';

it('chooser_query_is_700_and_compact_keeps_480', () => {
  expect(CHOOSER_QUERY).toBe('(hover: none), (max-width: 700px)');
  expect(COMPACT_QUERY).toBe('(hover: none), (max-width: 480px)');
});

it('header_facts_schedule_shows_level_and_stamina', () => {
  const owner = { ...ownerFixture, progression: { ...ownerFixture.progression, level: 15 }, stamina: { current: 80, maximum: 104 }, wallets: { money: 1250, renown: 40 } };
  expect(headerFacts('schedule', owner)).toEqual([{ label: 'Level', value: '15' }, { label: 'Stamina', value: '80 / 104' }]);
  expect(headerFacts('inventory', owner)).toEqual([{ label: 'Gold', value: '1,250' }, { label: 'Renown', value: '40' }]);
  expect(headerFacts('market', null)).toEqual([]);
});

it('menu_icons_use_the_atlas_and_fall_back_to_emoji', () => {
  for (const id of ['gladiator', 'schedule', 'activities', 'inventory', 'shop', 'market', 'arena', 'tournaments', 'results', 'gladiators', 'home', 'settings'] as const)
    expect(menuIconFrame(id)).toBe(`menu-${id}`);
  expect(renderToStaticMarkup(createElement(MenuIcon, { id: 'schedule', size: 27 }))).toContain('data-menu-art="schedule"');
});

it('chooser_lists_destinations_in_two_columns_then_camera', () => {
  const html = renderToStaticMarkup(createElement(MenuChooser, { menus: menusFor('player', { homes: true }), open: 'schedule', onChoose() {}, onShop() {}, zoom() {}, onClose() {} }));
  // order: My gladiator, Schedule, Activities, Inventory and shops, Shop, Marketplace, Arena, Tournaments, Results, Gladiators, Home, Settings
  expect([...html.matchAll(/data-menu-icon="([a-z]+)"/g)].map(m => m[1])).toEqual(['gladiator', 'schedule', 'activities', 'inventory', 'shop', 'market', 'arena', 'tournaments', 'results', 'gladiators', 'home', 'settings']);
  expect(html).toContain('aria-label="Camp menus"'); expect(html).toContain('aria-label="Game menus"'); expect(html).toContain('data-testid="menu-rail"');
  expect(html).toMatch(/aria-label="Camera"[\s\S]*Zoom in[\s\S]*Zoom out[\s\S]*Reset zoom/);
  expect(html).toContain('aria-current="page"'); // on Schedule
});

it('chrome_swaps_header_and_hides_rail', () => {
  mode.runtime = true;
  let backs = 0, escapes = 0;
  const chrome: MenuChrome = { title: 'Choose an activity', subtitle: 'Schedule · Regular',
    back: { label: 'Back to schedule', onBack: () => { backs += 1; } }, onEscape: () => { escapes += 1; } };
  function Picker() { useMenuChrome(chrome); return null; }
  // One pass draws the menu, then the panel inside it (the menu's provider value is what the panel's `useContext` reads), then runs the effects.
  const draw = () => {
    hooks.start();
    const tree = elements(MenuSurface({ menu: MENUS[1], open: true, onClose() {}, children: createElement(Picker) }));
    const provider = tree.find(node => node.type === MenuChromeContext || node.type === MenuChromeContext.Provider);
    mode.context = provider?.props.value ?? null;
    Picker();
    hooks.flush();
    return tree;
  };
  const before = draw();
  expect(before[0].props['data-rail-hidden']).toBeUndefined();
  expect(textOf(before.find(node => node.props['data-testid'] === 'menu-title'))).toBe('Schedule');
  expect(before.some(node => node.props['data-menu-close'] !== undefined)).toBe(true);

  const tree = draw();
  const section = tree[0];
  expect(section.props['data-rail-hidden']).toBe('');
  expect(textOf(tree.find(node => node.props['data-testid'] === 'menu-title'))).toBe('Choose an activity');
  expect(textOf(section)).toContain('Schedule · Regular');
  expect(tree.some(node => node.props['data-menu-close'] !== undefined)).toBe(false);
  const back = tree.find(node => node.type === 'button' && (node.props['aria-label'] ?? textOf(node)) === 'Back to schedule');
  expect(back).toBeDefined();
  back!.props.onClick!();
  expect(backs).toBe(1);

  // Escape anywhere in the menu steps back inside it (and keeps the shell from closing the menu); one a control already took is left alone.
  const escape = (defaultPrevented: boolean) => ({ key: 'Escape', defaultPrevented, preventDefault: vi.fn(), stopPropagation: vi.fn() });
  const taken = escape(true);
  section.props.onKeyDown!(taken);
  expect(escapes).toBe(0);
  expect(taken.stopPropagation).not.toHaveBeenCalled();
  const fresh = escape(false);
  section.props.onKeyDown!(fresh);
  expect(escapes).toBe(1);
  expect(fresh.preventDefault).toHaveBeenCalled();
  expect(fresh.stopPropagation).toHaveBeenCalled();
});

it('chrome_extra_hides_header_facts', () => {
  // Task 5 (the controller's ruling on Task 4's M4): a panel view that puts its own line in the header (the picker's phase switch with
  // level and stamina) hides the menu's figures, so the header never says them twice; without an extra, the facts stay.
  mode.runtime = true;
  const facts = [{ label: 'Level', value: '22' }, { label: 'Stamina', value: '80 / 100' }];
  // As above: the first pass sets the chrome in the panel's effect, the second draws the header with it.
  const draw = (chrome: MenuChrome) => {
    function Panel() { useMenuChrome(chrome); return null; }
    const pass = () => {
      hooks.start();
      const tree = elements(MenuSurface({ menu: MENUS[1], open: true, facts, onClose() {}, children: createElement(Panel) }));
      const provider = tree.find(node => node.type === MenuChromeContext || node.type === MenuChromeContext.Provider);
      mode.context = provider?.props.value ?? null;
      Panel();
      hooks.flush();
      return tree;
    };
    pass();
    return pass();
  };
  const base = { title: 'Choose an activity', subtitle: 'Schedule · Regular', back: { label: 'Back to schedule', onBack() {} }, onEscape() {} };
  const plain = draw(base);
  expect(textOf(plain.find(node => node.props['data-testid'] === 'menu-title'))).toBe('Choose an activity');
  expect(plain.some(node => node.props['data-header-facts'] !== undefined)).toBe(true);
  hooks.reset();
  const withExtra = draw({ ...base, extra: createElement('p', null, 'Level 22 · Stamina 80 / 100') });
  expect(textOf(withExtra[0])).toContain('Level 22 · Stamina 80 / 100');
  expect(withExtra.some(node => node.props['data-header-facts'] !== undefined)).toBe(false);
});

it('chrome_opens_the_phone_sheet_tall', () => {
  // Task 5 fix round 1 (review Important 2): while a panel view sets the chrome (the activity picker), a phone's sheet opens tall and
  // expanded, so the big card has room; when the view gives the chrome back, the sheet returns to the size it had. The CSS applies both
  // to the chooser layout's sheet only.
  mode.runtime = true;
  let chrome: MenuChrome | null = null;
  function Panel() { useMenuChrome(chrome); return null; }
  const pass = () => {
    hooks.start();
    const tree = elements(MenuSurface({ menu: MENUS[1], open: true, onClose() {}, children: createElement(Panel) }));
    const provider = tree.find(node => node.type === MenuChromeContext || node.type === MenuChromeContext.Provider);
    mode.context = provider?.props.value ?? null;
    Panel();
    hooks.flush();
    return tree[0];
  };
  // As above: one pass sets the chrome in the panel's effect, the next draws the sheet with it (a fresh host each time: the small host's
  // setters change identity every pass). Both marks derive from the chrome, nothing is stored, so giving it back restores the sheet; the
  // browser case `phone_360_picker` checks that on leave.
  const draw = (value: MenuChrome | null) => { hooks.reset(); chrome = value; pass(); return pass(); };
  const sheet = (surface: ReactElement<Props>) => [surface.props['data-sheet-expanded'], surface.props['data-sheet-tall']];
  expect(sheet(draw(null))).toEqual([undefined, undefined]);
  expect(sheet(draw({ title: 'Choose an activity', subtitle: 'Schedule · Regular', back: { label: 'Back to schedule', onBack() {} },
    onEscape() {} }))).toEqual(['', '']);
});

it('card_gradient_is_a_shared_token', () => {
  // Fix round 1 (brief Step 6): the card gradient is a token on the shell root, beside the others, so the panels' cards in later tasks take it,
  // and a shared rule draws a card face with it.
  const css = readFileSync('src/features/shell/shell.module.css', 'utf8');
  const root = css.slice(css.indexOf('.shell {'), css.indexOf('}', css.indexOf('.shell {')));
  expect(root).toContain('--card-bg: linear-gradient(110deg, #202e44, #152035);');
  expect(css).toMatch(/\.cardFace \{[^}]*background: var\(--card-bg\);/);
});
