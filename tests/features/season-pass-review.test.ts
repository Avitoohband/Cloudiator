import { isValidElement, type ReactElement, type ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { CosmeticsTab } from '../../src/features/character/CosmeticsTab';
import { useSeasonPass } from '../../src/features/season-pass/useSeasonPass';
import { ownerFixture } from '../fixtures/domain';

// The browser spec covers real focus and navigation. This fixture drives the same callbacks and state locally.
const hooks = vi.hoisted(() => ({ state: [] as unknown[], refs: [] as { current: unknown }[], stateIndex: 0, refIndex: 0 }));
vi.mock('react', async importOriginal => ({
  ...await importOriginal<typeof import('react')>(),
  useId: () => 'looks-heading',
  useEffect: () => {},
  useCallback: <T>(callback: T) => callback,
  useRef: (initial: unknown) => hooks.refs[hooks.refIndex++] ??= { current: initial },
  useState: (initial: unknown) => {
    const index = hooks.stateIndex++;
    if (index >= hooks.state.length) hooks.state.push(initial);
    return [hooks.state[index], (next: unknown) => {
      hooks.state[index] = typeof next === 'function' ? next(hooks.state[index]) : next;
    }];
  },
}));

type ClickProps = { children?: ReactNode; onClick?(event: unknown): void };
function buttons(node: ReactNode): ReactElement<ClickProps>[] {
  if (Array.isArray(node)) return node.flatMap(buttons);
  if (!isValidElement<ClickProps>(node)) return [];
  return node.type === 'button' ? [node] : buttons(node.props.children);
}

beforeEach(() => {
  hooks.state.length = 0;
  hooks.refs.length = 0;
  hooks.stateIndex = hooks.refIndex = 0;
});

describe('Season pass review regressions', () => {
  it('opens the regular shop on each look\'s page without forwarding the click event (2.0.2 pages; 2.0.3 Cosmetics)', () => {
    const openShop = vi.fn();
    const owner = { ...ownerFixture, looks: { banner: null, pet: null, owned: [], bagSlotsBought: 0 } };
    const view = CosmeticsTab({ owner, send: async () => ({ ok: false, code: 'unavailable' }), openShop, onSale: new Set(['skin:yule-night-watch']) });
    const label = (node: ReactElement<ClickProps>) => (node.props as { 'aria-label'?: string })['aria-label'] ?? '';
    const shop = (name: string) => buttons(view).find(node => label(node) === `${name}: see it in the Supporter shop`);
    for (const name of ['Supporter Banner', 'Camp dog', 'Ashroad Ronin', 'Yule Night Watch']) shop(name)?.props.onClick?.({ type: 'click', currentTarget: {} });
    expect(openShop.mock.calls).toEqual([['featured'], ['pets'], ['skins'], ['featured']]);
  });

  it('keeps the selected pass on a transient read failure and clears it when the account changes', async () => {
    const pass = { phase: 'sale', utcDay: '2026-12-07', remainingDays: 22, checkoutOpen: true, progress: null,
      season: { id: '8ae63d62-4940-4501-b7c6-f160ba43a067', title: 'Winter pass', sku: 'season-pass-winter',
        startsAt: '2026-12-01T00:00:00Z', salesEndAt: '2026-12-27T00:00:00Z', endsAt: '2026-12-29T00:00:00Z',
        claimsEndAt: '2027-01-05T00:00:00Z', amountMinor: 499, currency: 'USD', rewards: [] } } as const;
    const loaded = { ...pass, season: { ...pass.season, rewards: [] } };
    const load = vi.fn(async () => loaded);
    function render(scope = 'owner-a') {
      hooks.stateIndex = hooks.refIndex = 0;
      return useSeasonPass(scope, load, 0, 'looks');
    }

    await render().refresh();
    expect(render()).toMatchObject({ pass: loaded, failed: false });
    load.mockRejectedValueOnce(Error('503'));
    expect(await render().refresh()).toBeNull();
    expect(render()).toMatchObject({ pass: loaded, failed: true });
    await render().refresh();
    expect(render()).toMatchObject({ pass: loaded, failed: false });
    expect(render('owner-b')).toMatchObject({ pass: null, failed: false });
    load.mockRejectedValueOnce(Error('503'));
    await render('owner-b').refresh();
    expect(render('owner-b')).toMatchObject({ pass: null, failed: true });
  });
});
