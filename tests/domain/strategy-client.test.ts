import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';
import type { OwnerState } from '@contracts/reads';
import { BuildPanel } from '@/features/build/BuildPanel';
import { createDisplayClock } from '@/game/display-clock';
import type { GameGateway } from '@/lib/api/gateway';
import { ownerFixture } from '../fixtures/domain';

const buildOwner = (current: Partial<OwnerState['currentBuild']> = {}): OwnerState => ({
  ...ownerFixture, dungeonTargetingAvailable: true,
  currentBuild: { ...ownerFixture.currentBuild, healthPotionBelow: 40, stance: 'balanced', ...current },
  pendingBuild: null,
});
const html = (owner: OwnerState) => renderToStaticMarkup(createElement(BuildPanel, {
  owner, gateway: {} as GameGateway, refresh: async () => {}, clock: createDisplayClock(),
})).replaceAll('<!-- -->', '');

it('shows the default badge and Lowest health selection for a legacy balanced build', () => {
  const page = html(buildOwner());
  expect(page).toContain('Default plan');
  expect(page).toMatch(/<input[^>]+type="radio"[^>]*checked=""[^>]*value="lowest-health"|<input[^>]+type="radio"[^>]*value="lowest-health"[^>]*checked=""/);
});

it.each([{ stance: 'defensive' }, { healthPotionBelow: 60 }, { targetPriority: 'hardest-hitter' }] as const)(
  'withholds the default badge for a changed battle plan %o', patch => {
    const page = html(buildOwner(patch));
    expect(page).toContain('Target priority');
    expect(page).not.toContain('Default plan');
  },
);

it('identifies the current and pending targets in their comparison summaries', () => {
  const owner = buildOwner();
  owner.pendingBuild = { build: { ...owner.currentBuild, targetPriority: 'fastest-attacker' }, effectiveSlotIndex: 400_000,
    reservedMoney: 0, reservedItemIds: [], operationId: '45f3f1a5-fd8d-41ca-a771-b69d0d89bc12' };
  const page = html(owner);
  expect(page).toMatch(/data-testid="current-build"[^]*?Target priority[^]*?Lowest health[^]*?<\/section>/);
  expect(page).toMatch(/data-testid="pending-build"[^]*?Target priority[^]*?Fastest attacker[^]*?Effective [^<]+<\/p>/);
});

it('keeps targeting controls out of a world without the capability', () => {
  const owner = buildOwner();
  delete owner.dungeonTargetingAvailable;
  const page = html(owner);
  expect(page).toContain('Health potion');
  expect(page).not.toContain('Target priority');
  expect(page).not.toContain('Default plan');
});
