import { afterEach, expect, it, vi } from 'vitest';
import { isValidElement, type ReactElement, type ReactNode } from 'react';
import { displayRules } from '@/lib/rules-version';
import { createDisplayClock } from '@/game/display-clock';
import { useGameState, type GameUiState } from '@/features/character/useGameState';
import { CampShell } from '@/features/shell/CampShell';
import { MenuRail } from '@/features/shell/MenuRail';
import { OwnShowoff } from '@/features/showoff/ShowoffCard';
import { ownerFixture, worldFixture } from '../fixtures/domain';
import { hooks } from '../fixtures/hook-runtime';

vi.mock('react', async original => ({ ...await original<typeof import('react')>(), ...(await import('../fixtures/hook-runtime')).hooks.api,
  useEffectEvent: (callback: unknown) => callback,
  useSyncExternalStore: (_subscribe: unknown, _snapshot: unknown, readServer: () => unknown) => readServer(),
}));
vi.mock('@/features/character/useGameState', () => ({ useGameState: vi.fn() }));
afterEach(() => { hooks.reset(); vi.resetAllMocks(); });

function find<P>(node: ReactNode, type: (props: P) => ReactNode): ReactElement<P> | undefined {
  if (Array.isArray(node)) return node.map(child => find(child, type)).find(Boolean);
  if (!isValidElement(node)) return undefined;
  if (node.type === type) return node as ReactElement<P>;
  return find((node.props as { children?: ReactNode }).children, type);
}

it('preserves the My gladiator panel identity when the signed-in owner resolves', () => {
  const asyncNoop = async () => {};
  const loading: GameUiState = {
    viewer: 'loading', session: { status: 'signed-in', userId: 'owner', expiresAtMs: null }, world: worldFixture, owner: null,
    ownerError: null, syncError: null, revision: null, slotIndex: null, clock: createDisplayClock(), publishedSlotIndex: null, latestPatch: null,
    rules: displayRules(undefined), ownResting: false, sceneStatus: 'loading', ownerReadStart: 0, ownerReadsStarted: () => 0,
    ownerForSummary: async () => null, refreshOwner: asyncNoop, setSceneStatus() {}, refreshWorld: asyncNoop, ownerCreated() {},
  };
  const render = () => { hooks.start(); return CampShell({ fixture: false }); };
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
