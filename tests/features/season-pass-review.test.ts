import { isValidElement, type ReactElement, type ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { LooksBlock } from '../../src/features/character/LooksBlock';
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
  it('opens the regular shop from both Looks shortcuts without forwarding the click event (2.0.2: each on its page)', () => {
    const openShop = vi.fn();
    const owner = { ...ownerFixture, looks: { banner: null, pet: null, owned: [], bagSlotsBought: 0 } };
    const view = LooksBlock({ owner, send: async () => ({ ok: false, code: 'unavailable' }), openShop });
    const shortcuts = buttons(view).filter(node => typeof node.props.children === 'string' && node.props.children.includes('in the Supporter shop'));
    expect(shortcuts).toHaveLength(2);
    for (const button of shortcuts) button.props.onClick?.({ type: 'click', currentTarget: {} });
    expect(openShop.mock.calls).toEqual([['featured'], ['pets']]);
    // The Skin row's "Supporter shop" opens the Skins page.
    const skins = buttons(view).filter(node => node.props.children === 'Supporter shop');
    expect(skins).toHaveLength(1);
    skins[0].props.onClick?.({ type: 'click', currentTarget: {} });
    expect(openShop.mock.calls.at(-1)).toEqual(['skins']);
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
