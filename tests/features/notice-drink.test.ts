import { describe, expect, it } from 'vitest';
import type { ItemInstance, OwnerState } from '@contracts/reads';
import { CATALOG_V1 } from '../../supabase/functions/_shared/domain/catalog-v1';
import { ownerFixture } from '../fixtures/domain';
import {
  drankNoticeText, drinkOffer, nextNoticeView, nowNoticeView, offerLine, type Drank, type DrinkOffer,
} from '../../src/features/shell/notice-drink';

// 2.0.3 Quicker buttons (approved mockup 2026-12-11, docs/superpowers/specs/2026-12-11-quicker-buttons-design.md): both stamina notices
// offer Drink a stamina potion while one can be drunk, and after the drink the notice says what happened.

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
  it('says the next activity will run, or that the rest goes on', () => {
    expect(drankNoticeText({ kind: 'next', slot: 5, message: MESSAGE, activity: 'Expedition' }, 'Aster'))
      .toBe('You drank a stamina potion: +30 stamina. Stamina 42 / 104. Your next Expedition will run.');
    expect(drankNoticeText({ kind: 'now', slot: 5, message: MESSAGE, activity: null }, 'Aster'))
      .toBe('You drank a stamina potion: +30 stamina. Stamina 42 / 104. Aster rests until this part ends and is ready for the next activity.');
  });
});

const offer: DrinkOffer = { units: 3, drunkToday: 0 };
const SLOT = 373_249;
const stamina = { slot: SLOT, text: 'Not enough stamina for your next Expedition (starts in 55 min). Your gladiator will rest instead.',
  reason: 'stamina' as const, activity: 'Expedition' };
const drankNext: Drank = { kind: 'next', slot: SLOT, message: MESSAGE, activity: 'Expedition' };

describe('nextNoticeView', () => {
  const base = { drank: null, offer, nextSlot: SLOT, dismissed: new Set<number>(), name: 'Aster' };
  it('offers the drink on a stamina warning, never on the Training limit', () => {
    expect(nextNoticeView({ ...base, notice: stamina })).toEqual({ slot: SLOT, heading: 'Stamina', text: stamina.text, offer, note: null, drank: false });
    expect(nextNoticeView({ ...base, notice: { ...stamina, reason: 'limit', text: 'Training limit reached.' } })?.offer).toBeNull();
    expect(nextNoticeView({ ...base, notice: stamina, offer: null })?.offer).toBeNull();
  });

  it('keeps warning with the drink said under it when one potion was not enough', () => {
    expect(nextNoticeView({ ...base, notice: stamina, drank: drankNext }))
      .toEqual({ slot: SLOT, heading: 'Stamina', text: stamina.text, offer, note: MESSAGE, drank: false });
  });

  it('says the next activity will run once the drink made it runnable, until that slot is dismissed', () => {
    expect(nextNoticeView({ ...base, notice: null, drank: drankNext })).toEqual({ slot: SLOT, heading: 'Stamina',
      text: 'You drank a stamina potion: +30 stamina. Stamina 42 / 104. Your next Expedition will run.', offer: null, note: null, drank: true });
    expect(nextNoticeView({ ...base, notice: null, drank: drankNext, dismissed: new Set([SLOT]) })).toBeNull();
    expect(nextNoticeView({ ...base, notice: null, drank: { ...drankNext, slot: SLOT - 3 } })).toBeNull();
    expect(nextNoticeView({ ...base, notice: null, drank: { ...drankNext, kind: 'now' } })).toBeNull();
    expect(nextNoticeView({ ...base, notice: null })).toBeNull();
  });
});

describe('nowNoticeView', () => {
  const popup = { slot: SLOT, heading: 'Stamina', text: 'Aster is resting instead of the Woodland Path expedition: not enough stamina (had 12, needed 30).',
    reason: 'stamina' as const };
  const drankNow: Drank = { kind: 'now', slot: SLOT, message: MESSAGE, activity: null };
  it('offers the drink while resting for stamina, not for the Training limit', () => {
    expect(nowNoticeView({ popup, drank: null, offer, name: 'Aster' })).toEqual({ ...popup, reason: undefined, offer, note: null, drank: false });
    expect(nowNoticeView({ popup: { ...popup, heading: 'Training limit', reason: 'limit' }, drank: null, offer, name: 'Aster' })?.offer).toBeNull();
  });

  it('says the rest goes on after the drink, for that slot only', () => {
    expect(nowNoticeView({ popup, drank: drankNow, offer, name: 'Aster' })).toEqual({ slot: SLOT, heading: 'Stamina',
      text: 'You drank a stamina potion: +30 stamina. Stamina 42 / 104. Aster rests until this part ends and is ready for the next activity.',
      offer: null, note: null, drank: true });
    expect(nowNoticeView({ popup, drank: { ...drankNow, slot: SLOT - 3 }, offer, name: 'Aster' })?.drank).toBe(false);
    expect(nowNoticeView({ popup: null, drank: drankNow, offer, name: 'Aster' })).toBeNull();
  });
});
