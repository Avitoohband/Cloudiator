import { describe, expect, it } from 'vitest';
import type { ItemInstance, OwnerState } from '@contracts/reads';
import { CATALOG_V1 } from '../../supabase/functions/_shared/domain/catalog-v1';
import { ownerFixture } from '../fixtures/domain';
import {
  drankNoticeText, drinkOffer, nextNoticeView, nowNoticeView, offerLine, type Drank, type DrinkOffer,
} from '../../src/features/shell/notice-drink';

// 2.0.3 Quicker buttons (approved mockup 2026-12-11, docs/superpowers/specs/2026-12-11-quicker-buttons-design.md): the next-slot notice
// offers Drink a stamina potion while a drink can make the activity run, and after the drink says what happened. Final review C1 (Avi
// 2026-12-11, "No Drink there"): the resting pop-up never offers it, since a rest refills stamina to the maximum when it ends.

const DAY_MS = 14_400_000, NOW = 124_416 * DAY_MS + 25 * 60_000, NEXT_DAY = 124_417 * DAY_MS;

function stack(quantity: number, extra: Partial<ItemInstance> = {}): ItemInstance {
  const entry = CATALOG_V1.potions['stamina-potion'];
  return { id: crypto.randomUUID(), ownerId: ownerFixture.gladiatorId, catalogId: 'stamina-potion', catalogVersion: 'v1', tier: entry.tier,
    rarity: entry.rarity, stats: structuredClone(entry.stats), quantity, origin: 'shop', binding: entry.binding, reservation: null, ...extra };
}
type Holder = Pick<OwnerState, 'inventory' | 'pendingBuild' | 'staminaPotions'>;
const holder = (inventory: ItemInstance[], drunkToday = 0, change: (owner: Holder) => void = () => {}): Holder => {
  const owner: Holder = { inventory, pendingBuild: null, staminaPotions: { drunkToday, nextGameDayAtMs: NEXT_DAY } };
  change(owner);
  return owner;
};

describe('drinkOffer', () => {
  it('offers while a free stamina potion is held and fewer than 2 were drunk this game day', () => {
    expect(drinkOffer(holder([stack(1), stack(2)]), NOW)).toEqual({ units: 3, drunkToday: 0 });
    expect(drinkOffer(holder([stack(3)], 1), NOW)).toEqual({ units: 3, drunkToday: 1 });
  });

  it('offers nothing with no potion, 2 drunk, or no allowance read', () => {
    expect(drinkOffer(holder([]), NOW)).toBeNull();
    expect(drinkOffer(holder([stack(3)], 2), NOW)).toBeNull();
    expect(drinkOffer(holder([stack(3)], 0, owner => { owner.staminaPotions = undefined; }), NOW)).toBeNull();
  });

  it('counts the allowance afresh once the game day has turned since the read', () => {
    expect(drinkOffer(holder([stack(3)], 2), NEXT_DAY)).toEqual({ units: 3, drunkToday: 0 });
    expect(drinkOffer(holder([stack(3)], 2), NEXT_DAY + 1)).toEqual({ units: 3, drunkToday: 0 });
  });

  it('does not count stacks a pending build or a fight holds', () => {
    const held = stack(2), setAside = stack(4, { reservation: { kind: 'fight', id: 'fight-1' } as never });
    const pending = (owner: Holder) => { owner.pendingBuild = { build: {} as never, effectiveSlotIndex: 1, reservedMoney: 0, reservedItemIds: [held.id], operationId: 'op' }; };
    expect(drinkOffer(holder([held, setAside, stack(1)], 0, pending), NOW)).toEqual({ units: 1, drunkToday: 0 });
    expect(drinkOffer(holder([held, setAside], 0, pending), NOW)).toBeNull();
  });
});

describe('offerLine', () => {
  it('says how many are held and how many were drunk this game day', () => {
    expect(offerLine({ units: 3, drunkToday: 0 })).toBe('3 stamina potions · 0 of 2 drunk this game day');
    expect(offerLine({ units: 1, drunkToday: 1 })).toBe('1 stamina potion · 1 of 2 drunk this game day');
  });
});

const MESSAGE = 'You drank a stamina potion: +30 stamina. Stamina 42 / 104.';
describe('drankNoticeText', () => {
  it('says the next activity will run', () => {
    expect(drankNoticeText({ slot: 5, message: MESSAGE, activity: 'Expedition' }))
      .toBe('You drank a stamina potion: +30 stamina. Stamina 42 / 104. Your next Expedition will run.');
    expect(drankNoticeText({ slot: 5, message: MESSAGE, activity: null })).toBe(`${MESSAGE} Your next activity will run.`);
  });
});

const offer: DrinkOffer = { units: 3, drunkToday: 0 };
const SLOT = 373_249;
const stamina = { slot: SLOT, text: 'Not enough stamina for your next Expedition (starts in 55 min). Your gladiator will rest instead.',
  reason: 'stamina' as const, activity: 'Expedition', needs: 30, has: 12 };
const drankNext: Drank = { slot: SLOT, message: MESSAGE, activity: 'Expedition' };

describe('nextNoticeView', () => {
  const base = { drank: null, offer, nextSlot: SLOT, dismissed: new Set<number>(), maximum: 104 };
  it('offers the drink on a stamina warning, never on the Training limit', () => {
    expect(nextNoticeView({ ...base, notice: stamina })).toEqual({ slot: SLOT, heading: 'Stamina', text: stamina.text, offer, note: null, drank: false });
    expect(nextNoticeView({ ...base, notice: { ...stamina, reason: 'limit', text: 'Training limit reached.', needs: null, has: null } })?.offer).toBeNull();
    expect(nextNoticeView({ ...base, notice: stamina, offer: null })?.offer).toBeNull();
  });

  // Final review I1: a Drink that cannot make the activity run is never offered (the spec's anti-goal).
  it('offers the drink only while the drinks still allowed can cover what is missing', () => {
    const view = (needs: number, has: number, held: DrinkOffer) => nextNoticeView({ ...base, offer: held, notice: { ...stamina, needs, has } })?.offer ?? null;
    expect(view(70, 12, { units: 3, drunkToday: 0 })).toEqual({ units: 3, drunkToday: 0 });
    expect(view(70, 12, { units: 3, drunkToday: 1 })).toBeNull();
    expect(view(70, 12, { units: 1, drunkToday: 0 })).toBeNull();
    expect(view(80, 12, { units: 3, drunkToday: 0 })).toBeNull();
    expect(view(42, 12, { units: 1, drunkToday: 1 })).toEqual({ units: 1, drunkToday: 1 });
    // More than the maximum: no drink reaches it (a running Rest already starts the next part at the maximum).
    expect(view(110, 104, { units: 3, drunkToday: 0 })).toBeNull();
    expect(view(110, 90, { units: 3, drunkToday: 0 })).toBeNull();
  });

  it('keeps warning with the drink said under it when one potion was not enough', () => {
    expect(nextNoticeView({ ...base, notice: { ...stamina, needs: 70, has: 42 }, offer: { units: 2, drunkToday: 1 }, drank: drankNext }))
      .toEqual({ slot: SLOT, heading: 'Stamina', text: stamina.text, offer: { units: 2, drunkToday: 1 }, note: MESSAGE, drank: false });
  });

  it('says the next activity will run once the drink made it runnable, until that slot is dismissed', () => {
    expect(nextNoticeView({ ...base, notice: null, drank: drankNext })).toEqual({ slot: SLOT, heading: 'Stamina',
      text: 'You drank a stamina potion: +30 stamina. Stamina 42 / 104. Your next Expedition will run.', offer: null, note: null, drank: true });
    expect(nextNoticeView({ ...base, notice: null, drank: drankNext, dismissed: new Set([SLOT]) })).toBeNull();
    expect(nextNoticeView({ ...base, notice: null, drank: { ...drankNext, slot: SLOT - 3 } })).toBeNull();
    expect(nextNoticeView({ ...base, notice: null })).toBeNull();
  });
});

describe('nowNoticeView', () => {
  const popup = { slot: SLOT, heading: 'Stamina', text: 'Aster is resting instead of the Woodland Path expedition: not enough stamina (had 12, needed 30).',
    reason: 'stamina' as const };
  const refill = 'Stamina refills to 104 when it ends: +92';
  it('never offers the drink: resting for stamina, it says the rest refills stamina', () => {
    expect(nowNoticeView({ popup, refill })).toEqual({ slot: SLOT, heading: 'Stamina', text: popup.text, offer: null, note: refill, drank: false });
  });

  it('says nothing more for the Training limit, and nothing without a pop-up', () => {
    expect(nowNoticeView({ popup: { ...popup, heading: 'Training limit', reason: 'limit' }, refill }))
      .toEqual({ slot: SLOT, heading: 'Training limit', text: popup.text, offer: null, note: null, drank: false });
    expect(nowNoticeView({ popup: null, refill })).toBeNull();
  });
});
