import { afterEach, describe, expect, it, vi } from 'vitest';
import { Children, isValidElement, type ReactElement, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { CATALOG_V1 } from '@domain/catalog-v1';
import { WornEquipment } from '@/features/character/WornEquipment';
import { createDisplayClock } from '@/game/display-clock';
import { createFixtureGateway } from '@/lib/api/fixture-gateway';
import { itemFixture, ownerFixture } from '../fixtures/domain';

// Retain state between clicks as in tournament-date-selection.test.ts. The real picker renders the card;
// DOM effects stay unmounted because these tests only inspect its heading, second line and live summary.
const hooks = vi.hoisted(() => ({ slots: [] as unknown[], index: 0 }));
vi.mock('react', async importOriginal => ({
  ...await importOriginal<typeof import('react')>(),
  useState: (initial: unknown) => {
    const at = hooks.index++;
    if (!(at in hooks.slots)) hooks.slots[at] = typeof initial === 'function' ? initial() : initial;
    return [hooks.slots[at], (next: unknown) => {
      hooks.slots[at] = typeof next === 'function' ? next(hooks.slots[at]) : next;
    }];
  },
  useRef: (current: unknown) => {
    const at = hooks.index++;
    return hooks.slots[at] ?? (hooks.slots[at] = { current });
  },
  useId: () => `picker-${hooks.index++}`,
  useCallback: (callback: unknown) => callback,
  useMemo: (factory: () => unknown) => factory(),
  useEffect: () => {},
  useLayoutEffect: () => {},
  useSyncExternalStore: (_subscribe: unknown, _read: unknown, serverRead: () => unknown) => serverRead(),
}));
afterEach(() => { hooks.slots = []; hooks.index = 0; });

type Props = {
  children?: ReactNode; 'aria-label'?: string; 'data-tile'?: string;
  'data-picker-item'?: string; 'data-chosen-status'?: string; onClick?(): void;
};
type Element = ReactElement<Props>;
function elements(node: ReactNode): Element[] {
  if (Array.isArray(node)) return node.flatMap(elements);
  if (!isValidElement<Props>(node)) return [];
  return [node, ...elements(node.props.children)];
}

function choose(catalogId: string, count: number, remove = false) {
  const state = structuredClone(ownerFixture);
  state.inventory = Array.from({ length: count }, (_, index) => ({ ...itemFixture(CATALOG_V1.items[catalogId]), id: `piece-${index}` }));
  state.currentBuild.equipment = { weapon: null, offHand: null, head: null, body: null, feet: null };
  state.pendingBuild = null;
  if (remove) {
    state.currentBuild.equipment.weapon = state.inventory[0].id;
    state.inventory[0].reservation = { kind: 'equipment', referenceId: state.gladiatorId };
  }
  const props = { owner: state, gateway: createFixtureGateway(), refresh: async () => {}, clock: createDisplayClock() };
  const render = () => { hooks.index = 0; return WornEquipment(props); };
  let tree = render();
  elements(tree).find(node => node.props['aria-label']?.startsWith('Weapon:'))!.props.onClick!();
  tree = render();
  elements(tree).find(node => node.props['data-tile'] === (remove ? 'remove' : state.inventory[0].id))!.props.onClick!();
  tree = render();
  const header = elements(tree).find(node => Children.toArray(node.props.children)
    .some(child => isValidElement<Props>(child) && child.props['data-picker-item'] !== undefined))!;
  const summary = elements(tree).find(node => node.props['data-chosen-status'] !== undefined)!.props.children;
  return { header: renderToStaticMarkup(header), summary };
}

describe('Worn equipment picker card second line', () => {
  it.each([
    ['a tradable single piece', 'sword:1:common', 1, ['Tradable'], 'Sword, Level 1 · common · Tradable'],
    ['a tradable stack of 2', 'sword:1:common', 2, ['Tradable · 2 owned'], 'Sword, Level 1 · common · Tradable · 2 owned'],
    ['an account-bound single piece', 'sword:1:renown', 1, [], 'Sword, Level 1 · common · Account-bound'],
    ['an account-bound stack of 2', 'sword:1:renown', 2, ['2 owned'], 'Sword, Level 1 · common · Account-bound · 2 owned'],
  ] as const)('shows only information absent from the heading for %s, preserving the full live summary', (_name, catalogId, count, lines, summary) => {
    const card = choose(catalogId, count);
    expect([...card.header.matchAll(/<p>(.*?)<\/p>/g)].map(match => match[1])).toEqual(lines);
    expect(card.summary).toBe(summary);
  });

  it('keeps the Remove card line and live summary', () => {
    const card = choose('sword:1:common', 1, true);
    expect(card.header).toContain('<p>Weapon left empty</p>');
    expect(card.summary).toBe('Remove Sword: Weapon left empty');
  });
});

describe('Worn equipment picker upgrade marks', () => {
  it('shows +3 on an upgraded piece\'s tile and nothing on a +0 tile', () => {
    const state = structuredClone(ownerFixture);
    state.inventory = [{ ...itemFixture(CATALOG_V1.items['sword:1:common']), id: 'plus-3', upgrade: 3 }, { ...itemFixture(CATALOG_V1.items['sword:1:common']), id: 'plus-0' }];
    state.currentBuild.equipment = { weapon: null, offHand: null, head: null, body: null, feet: null };
    state.pendingBuild = null;
    const props = { owner: state, gateway: createFixtureGateway(), refresh: async () => {}, clock: createDisplayClock() };
    const render = () => { hooks.index = 0; return WornEquipment(props); };
    elements(render()).find(node => node.props['aria-label']?.startsWith('Weapon:'))!.props.onClick!();
    const tree = render();
    const tiles = elements(tree).filter(node => node.props['data-tile'] === 'plus-3' || node.props['data-tile'] === 'plus-0');
    expect(tiles).toHaveLength(2);
    const [upgraded, plain] = tiles.map(tile => renderToStaticMarkup(tile));
    expect(upgraded).toContain('data-upgrade="3"');
    expect(upgraded).toContain('+3</span>');
    expect(plain).not.toContain('data-upgrade');
    expect(renderToStaticMarkup(tree)).toContain('+N = upgraded (Forge)');
  });
});
