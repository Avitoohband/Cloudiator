import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { isValidElement, type ReactElement, type ReactNode } from 'react';
import { WornEquipment } from '@/features/character/WornEquipment';
import { CharacterPanel, PLAN_SECTION } from '@/features/character/CharacterPanel';
import { useStatHints } from '@/features/character/stat-hints';
import { revealCard } from '@/features/inventory/reveal-card';
import { createDisplayClock } from '@/game/display-clock';
import { createFixtureGateway } from '@/lib/api/fixture-gateway';
import { ownerFixture } from '../fixtures/domain';
import { hooks } from '../fixtures/hook-runtime';

const planner = vi.hoisted(() => ({ callback: null as (() => void) | null, effect: null as (() => void) | null }));
vi.mock('react', async original => {
  const api = (await import('../fixtures/hook-runtime')).hooks.api;
  return { ...await original<typeof import('react')>(), ...api, useEffect: () => {},
    useLayoutEffect: (run: () => void, deps?: unknown[]) => {
      if (planner.callback && deps?.includes(planner.callback)) planner.effect = run;
      else api.useLayoutEffect(run, deps);
    },
  };
});
vi.mock('@/features/character/useCompactLayout', () => ({ useCompactLayout: () => false }));

class Box {
  currentCSSZoom = 0.8;
  parentElement: Box | null = null;
  clientTop = 4;
  clientHeight = 500;
  scrollTop = 0;
  position = 'relative';
  rect = { top: 100, bottom: 500, left: 100, width: 200 };
  values = new Map<string, string>();
  style = { setProperty: (name: string, value: string) => this.values.set(name, value) };
  getBoundingClientRect() { return this.rect; }
  contains() { return true; }
  closest() { return null; }
  focus = vi.fn();
}
beforeEach(() => {
  vi.stubGlobal('HTMLElement', Box);
  vi.stubGlobal('window', Object.assign(new EventTarget(), { innerHeight: 1000, matchMedia: () => ({ matches: true }) }));
  vi.stubGlobal('getComputedStyle', (element: Box) => ({ overflowY: 'auto', position: element.position }));
});
afterEach(() => { hooks.reset(); planner.callback = null; planner.effect = null; vi.unstubAllGlobals(); });
type Props = { children?: ReactNode; ref?: { current: unknown } | ((value: unknown) => void); role?: string; 'aria-label'?: string; onClick?(): void };
function elements(node: ReactNode): ReactElement<Props>[] {
  if (Array.isArray(node)) return node.flatMap(elements);
  if (!isValidElement<Props>(node)) return [];
  return [node, ...elements(node.props.children)];
}
function equipment(position: string, rect = { top: 200, bottom: 240, left: 100, width: 200 }) {
  const host = new Box(), body = new Box();
  body.rect = { top: 180, bottom: 580, left: 100, width: 200 };
  const picker = Object.assign(new Box(), { position, rect, offsetParent: host, parentElement: body });
  const slot = new Box(); slot.rect = { top: 120, bottom: 152, left: 140, width: 32 };
  const props = { owner: ownerFixture, gateway: createFixtureGateway(), refresh: async () => {}, clock: createDisplayClock() };
  hooks.start();
  const tree = WornEquipment(props);
  const trigger = elements(tree).find(node => node.props['aria-label']?.startsWith('Weapon:'))!;
  (trigger.props.ref as (value: unknown) => void)(slot);
  trigger.props.onClick!();
  hooks.start();
  const opened = WornEquipment(props);
  const dialog = elements(opened).find(node => node.props.role === 'dialog')!;
  (dialog.props.ref as { current: unknown }).current = picker;
  hooks.flush();
  return { picker, body };
}

it('places the worn-equipment phone sheet in CSS px, retaining its CSS border at 0.8 (menus review I1)', () => {
  expect(equipment('absolute').picker.values.get('--sheet-top')).toBe('96px');
});

it('places the worn-equipment caret under the slot centre at 0.8 (menus review I1)', () => {
  expect(equipment('relative').picker.values.get('--caret')).toBe('70px');
});

it('scrolls the worn-equipment popover into view using local scroll units at 0.8 (menus review I1)', () => {
  const { body } = equipment('relative', { top: 220, bottom: 620, left: 100, width: 200 });
  expect(body.scrollTop).toBe(42);
});

it.each([
  [{ top: 260, bottom: 580 }, 200],
  [{ top: 60, bottom: 220 }, 50],
])('reveals a phone card with local scroll offsets at 0.8: %j (menus review I1)', (rect, expected) => {
  const port = new Box(); port.scrollTop = 100;
  const card = new Box(); card.parentElement = port; card.rect = { ...card.rect, ...rect };
  revealCard(card as unknown as HTMLElement);
  expect(port.scrollTop).toBe(expected);
});

it.each([
  ['a scaled clipping port', 0.8, 100, 4, 147.2, 163.2, 30, true],
  ['a tooltip with its own zoom', 1, 0, 0, 48, 76, 28, false],
] as const)('compares stat-tooltip space and height in viewport units for %s (menus review I1)', (_name, zoom, top, border, rowTop, rowBottom, height, above) => {
  const port = new Box(); port.currentCSSZoom = zoom; port.clientTop = border; port.clientHeight = 100;
  port.rect = { ...port.rect, top };
  const row = new Box(); row.rect = { ...row.rect, top: rowTop, bottom: rowBottom };
  const flip = vi.fn();
  const tooltip = Object.assign(new Box(), { offsetHeight: height, closest: () => row, classList: { toggle: flip } });
  const options = { buttonClass: '', tipClass: '', aboveClass: 'above', scrollport: () => port as unknown as HTMLElement };
  hooks.start();
  let hints = useStatHints(options);
  elements(hints.hintLabel('Armor', 'Existing help')).find(node => node.type === 'button')!.props.onClick!();
  hooks.start(); hints = useStatHints(options);
  const tip = elements(hints.hintLabel('Armor', 'Existing help')).find(node => node.props.role === 'tooltip')!;
  (tip.props.ref as { current: unknown }).current = tooltip;
  hooks.flush();
  expect(flip).toHaveBeenCalledWith('above', above);
});

it('reveals the requested build-planner heading in local scroll units at 0.8 (menus review I1)', () => {
  planner.callback = vi.fn();
  hooks.start();
  const owner = CharacterPanel({ viewer: 'player', session: { status: 'signed-out', userId: null, expiresAtMs: null }, owner: ownerFixture, ownerError: null,
    slotIndex: 0, clock: createDisplayClock(), gateway: createFixtureGateway(), fixture: true, previewFailed: false,
    refreshOwner: async () => {}, onCreate() {}, section: PLAN_SECTION, planRequested: true, onPlanShown: planner.callback });
  expect(isValidElement(owner)).toBe(true);
  const child = owner as ReactElement<Record<string, unknown>>;
  hooks.reset(); hooks.start();
  const tree = (child.type as (props: Record<string, unknown>) => ReactNode)(child.props);
  const body = new Box();
  const heading = new Box(); heading.rect = { ...heading.rect, top: 260 }; heading.parentElement = body;
  const holder = elements(tree).find(node => node.type === 'div' && node.props.ref)!;
  (holder.props.ref as { current: unknown }).current = { querySelector: () => ({ querySelector: () => heading }) };
  expect(planner.effect).toBeTypeOf('function');
  planner.effect!();
  expect(body.scrollTop).toBe(192);
  expect(heading.focus).toHaveBeenCalledWith({ preventScroll: true });
});
