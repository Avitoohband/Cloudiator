import { afterEach, expect, it, vi } from 'vitest';
import { isValidElement, type ReactElement, type ReactNode } from 'react';
import { displayRules } from '@/lib/rules-version';
import { createDisplayClock } from '@/game/display-clock';
import { useGameState, type GameUiState } from '@/features/character/useGameState';
import { CampShell } from '@/features/shell/CampShell';
import { MenuRail } from '@/features/shell/MenuRail';
import { MenuSurface } from '@/features/shell/MenuSurface';
import { WindowRail } from '@/features/shell/WindowRail';
import { InventoryPanel } from '@/features/inventory/InventoryPanel';
import { OwnShowoff } from '@/features/showoff/ShowoffCard';
import { ownerFixture, worldFixture } from '../fixtures/domain';
import { hooks } from '../fixtures/hook-runtime';

vi.mock('react', async original => ({ ...await original<typeof import('react')>(), ...(await import('../fixtures/hook-runtime')).hooks.api,
  useEffectEvent: (callback: unknown) => callback,
  useSyncExternalStore: (_subscribe: unknown, _snapshot: unknown, readServer: () => unknown) => readServer(),
}));
vi.mock('@/features/character/useGameState', () => ({ useGameState: vi.fn() }));
afterEach(() => { hooks.reset(); vi.resetAllMocks(); });

function find<P>(node: ReactNode, type: (props: P) => ReactNode, match: (props: P) => boolean = () => true): ReactElement<P> | undefined {
  if (Array.isArray(node)) return node.map(child => find(child, type, match)).find(Boolean);
  if (!isValidElement(node)) return undefined;
  if (node.type === type && match(node.props as P)) return node as ReactElement<P>;
  return find((node.props as { children?: ReactNode }).children, type, match);
}

function loadingState(): GameUiState {
  const asyncNoop = async () => {};
  return {
    viewer: 'loading', session: { status: 'signed-in', userId: 'owner', expiresAtMs: null }, world: worldFixture, owner: null,
    ownerError: null, syncError: null, revision: null, slotIndex: null, clock: createDisplayClock(), publishedSlotIndex: null, latestPatch: null, notices: [],
    rules: displayRules(undefined), ownResting: false, sceneStatus: 'loading', ownerReadStart: 0, ownerReadsStarted: () => 0,
    ownerForSummary: async () => null, refreshOwner: asyncNoop, setSceneStatus() {}, refreshWorld: asyncNoop, ownerCreated() {},
  };
}

const render = () => { hooks.start(); return CampShell({ fixture: false }); };

it('preserves the My gladiator panel identity when the signed-in owner resolves', () => {
  const loading = loadingState();
  vi.mocked(useGameState).mockReturnValue(loading);
  find(render(), MenuRail)!.props.onToggle('gladiator');
  const pending = find(render(), OwnShowoff)!;
  vi.mocked(useGameState).mockReturnValue({ ...loading, viewer: 'player', owner: ownerFixture });
  const ready = find(render(), OwnShowoff)!;
  expect(pending.props.actor).toBeNull();
  expect(ready.props.actor?.gladiatorId).toBe(ownerFixture.gladiatorId);
  // React keeps component state when the elements at the same position keep their type and key.
  expect(ready.key).toBe(pending.key);
  const before = pending.props.children(undefined), after = ready.props.children(undefined);
  if (!isValidElement(before) || !isValidElement(after)) throw new Error('Missing My gladiator panel');
  expect(after.type).toBe(before.type);
  expect(after.key).toBe(before.key);
});

it('keeps the owner’s Inventory mounted through Settings and releases it after returning and closing it', () => {
  vi.mocked(useGameState).mockReturnValue({ ...loadingState(), viewer: 'player', owner: ownerFixture });
  const inventory = () => find(render(), MenuSurface, props => props.menu.id === 'inventory');
  // 2.0.4 part 3 (Decision 1): the edge rail opens a menu while none is open; the open menu's window rail swaps to another.
  const open = (menu: 'inventory' | 'settings') => {
    const tree = render(), windowRail = find(tree, WindowRail);
    if (windowRail) windowRail.props.onOpen(menu);
    else find(tree, MenuRail)!.props.onToggle(menu);
  };
  open('inventory');
  const before = inventory()!;
  expect(before.props.open).toBe(true);
  open('settings');
  const during = inventory();
  expect(during?.props.open).toBe(false);
  expect(during?.key).toBe(before.key);
  expect(find(during?.props.children, InventoryPanel)?.key).toBe(ownerFixture.gladiatorId);
  find(render(), MenuSurface, props => props.menu.id === 'settings')!.props.onClose();
  expect(inventory()?.props.open).toBe(false);
  open('inventory');
  const after = inventory()!;
  expect(after.props.open).toBe(true);
  expect(after.key).toBe(before.key);
  expect(find(after.props.children, InventoryPanel)?.key).toBe(ownerFixture.gladiatorId);
  after.props.onClose();
  expect(inventory()).toBeUndefined();
});
