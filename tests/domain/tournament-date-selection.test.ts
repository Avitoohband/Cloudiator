import { afterEach, expect, it, vi } from 'vitest';
import { isValidElement, type ReactElement, type ReactNode } from 'react';
import { createDisplayClock } from '@/game/display-clock';
import { TournamentPanel } from '@/features/tournaments/TournamentPanel';

// As in page-turn-focus.test.ts, retain hook state between renders without a DOM renderer.
// The real panel builds the buttons and card; its mounted clock subscription delivers the time change.
const hooks = vi.hoisted(() => ({
  slots: [] as unknown[], index: 0,
  effects: [] as (() => void | (() => void))[], cleanups: [] as (() => void)[],
}));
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
  useId: () => `tournament-${hooks.index++}`,
  useCallback: (callback: unknown) => callback,
  useEffect: (effect: () => void | (() => void)) => { hooks.effects.push(effect); },
  useSyncExternalStore: (_subscribe: unknown, _read: unknown, serverRead: () => unknown) => serverRead(),
}));

afterEach(() => {
  hooks.cleanups.splice(0).forEach(cleanup => cleanup());
  hooks.slots = []; hooks.effects = []; hooks.index = 0;
  vi.unstubAllGlobals();
});

type Element = ReactElement<{
  children?: ReactNode; id?: string; 'aria-label'?: string; 'aria-pressed'?: boolean; onClick?: () => void;
}>;
function elements(node: ReactNode): Element[] {
  if (Array.isArray(node)) return node.flatMap(elements);
  if (!isValidElement<Element['props']>(node)) return [];
  return [node, ...elements(node.props.children)];
}
const dates = (tree: ReactNode) => elements(elements(tree).find(node => node.props['aria-label'] === 'Earlier tournaments')!.props.children)
  .filter(node => node.type === 'button');
const cardId = (tree: ReactNode) => elements(tree).find(node => node.props.id?.startsWith('tournament:'))?.props.id;

it('follows the new Latest after Latest is clicked and another tournament begins (earlier tournaments)', () => {
  const startsAtMs = Date.UTC(2026, 10, 18, 18, 40);
  const oldSlot = Date.UTC(2026, 10, 14, 18, 40) / 4_800_000;
  const newSlot = startsAtMs / 4_800_000;
  const clock = createDisplayClock();
  clock.freeze(startsAtMs - 1);
  // Only the subscription is needed here; no interval or child component is run.
  vi.stubGlobal('window', { setInterval: () => 1, clearInterval: () => {} });
  const props: Parameters<typeof TournamentPanel>[0] = {
    reads: { tournament: async () => { throw new Error('Child reads are outside this selection test'); } },
    viewer: 'visitor', owner: null, fixture: false, clock, timeZone: 'UTC', syncError: null,
  };
  const render = () => {
    hooks.index = 0; hooks.effects = [];
    return TournamentPanel(props);
  };
  let tree = render();
  // Mount once. Dependencies stay unchanged during this click/time sequence.
  hooks.effects.forEach(effect => {
    const cleanup = effect();
    if (cleanup) hooks.cleanups.push(cleanup);
  });
  expect(cardId(tree)).toBe(`tournament:${oldSlot}:bronze`);

  // Choosing Latest must also clear an earlier explicit selection.
  dates(tree)[1].props.onClick!();
  tree = render();
  expect(cardId(tree)).not.toBe(`tournament:${oldSlot}:bronze`);
  dates(tree)[0].props.onClick!();
  tree = render();
  expect(cardId(tree)).toBe(`tournament:${oldSlot}:bronze`);

  clock.freeze(startsAtMs);
  tree = render();
  expect(cardId(tree)).toBe(`tournament:${newSlot}:bronze`);
  expect(dates(tree).map(button => button.props['aria-pressed'])).toEqual([true, false, false]);
});
