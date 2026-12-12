// 2.0.3 Quicker buttons (approved mockup 2026-12-11, docs/superpowers/specs/2026-12-11-quicker-buttons-design.md; idea 152): the next-slot
// notice offers Drink a stamina potion while a drink can make the activity run, and after the drink the notice says what happened. Final
// review C1 (Avi 2026-12-11, "No Drink there (Recommended)"): the resting pop-up never offers it, since a rest refills stamina to the maximum
// when it ends; it says that instead. Pure: the shell's `OwnerStaminaNotices` lays these out and sends the existing drink.
import type { OwnerState } from '@contracts/reads';
import { STAMINA_POTION } from '@domain/potions';
import { drinkCountText } from '../inventory/potion-text';
import type { nextSlotNotice, restingNowPopup } from '../schedule/stamina-text';

/** Free stamina potions held, and how many were drunk this game day. */
export type DrinkOffer = { units: number; drunkToday: number };
/** A drink sent from the next-slot notice: its slot, the drink's own words, and the next activity it was for. */
export type Drank = { slot: number; message: string; activity: string | null };
/** What a stamina notice shows: a warning (with the offer, and a line under it), or the drink's confirmation (`drank`). */
export type NoticeView = { slot: number; heading: string; text: string; offer: DrinkOffer | null; note: string | null; drank: boolean };

/**
 * The drink a notice can offer, or null. Units are counted as My gladiator › Potions counts them: unreserved stacks not held by a pending
 * build. The read's `drunkToday` holds until `nextGameDayAtMs`; from then the new game day's allowance is whole again.
 */
export function drinkOffer(owner: Pick<OwnerState, 'inventory' | 'pendingBuild' | 'staminaPotions'>, nowMs: number): DrinkOffer | null {
  const allowance = owner.staminaPotions;
  if (!allowance) return null;
  const held = new Set(owner.pendingBuild?.reservedItemIds ?? []);
  const units = owner.inventory.filter(item => item.catalogId === 'stamina-potion' && item.reservation === null && !held.has(item.id))
    .reduce((sum, item) => sum + item.quantity, 0);
  const drunkToday = nowMs >= allowance.nextGameDayAtMs ? 0 : allowance.drunkToday;
  return units > 0 && drunkToday < STAMINA_POTION.perGameDay ? { units, drunkToday } : null;
}

/**
 * Final review I1: the offer only while the drinks still allowed (the potions held, up to the game day's limit) can bring `has` to `needs`,
 * each restoring 30 up to the maximum. A gap no drink can close, or a cost above the maximum, offers nothing.
 */
function covering(offer: DrinkOffer | null, needs: number | null, has: number | null, maximum: number): DrinkOffer | null {
  if (!offer || needs === null || has === null) return null;
  const drinks = Math.min(offer.units, STAMINA_POTION.perGameDay - offer.drunkToday);
  return drinks >= 1 && Math.min(maximum, has + STAMINA_POTION.restore * drinks) >= needs ? offer : null;
}

/** "3 stamina potions · 0 of 2 drunk this game day". */
export const offerLine = ({ units, drunkToday }: DrinkOffer) =>
  `${units} stamina ${units === 1 ? 'potion' : 'potions'} · ${drinkCountText(drunkToday)}`;

/** The confirmation: the drink's own words, then that the next activity will run. */
export const drankNoticeText = (drank: Drank) => `${drank.message} Your next ${drank.activity ?? 'activity'} will run.`;

/**
 * The next-slot notice. A stamina warning offers the drink while it can cover the gap (a Training limit never does); if a drink for that
 * slot did not make it runnable, the warning stays with the drink said under it. Once the warning has gone, a drink for the next slot is
 * confirmed until that slot is dismissed.
 */
export function nextNoticeView({ notice, drank, offer, nextSlot, dismissed, maximum }: {
  notice: ReturnType<typeof nextSlotNotice>; drank: Drank | null; offer: DrinkOffer | null; nextSlot: number; dismissed: ReadonlySet<number>;
  maximum: number;
}): NoticeView | null {
  if (notice) return { slot: notice.slot, heading: 'Stamina', text: notice.text,
    offer: notice.reason === 'stamina' ? covering(offer, notice.needs, notice.has, maximum) : null,
    note: drank && drank.slot === notice.slot ? drank.message : null, drank: false };
  if (!drank || drank.slot !== nextSlot || dismissed.has(nextSlot)) return null;
  return { slot: nextSlot, heading: 'Stamina', text: drankNoticeText(drank), offer: null, note: null, drank: true };
}

/** The running slot's pop-up: never a drink (the rest refills stamina when it ends); resting for stamina, `refill` says so under it. */
export function nowNoticeView({ popup, refill }: { popup: ReturnType<typeof restingNowPopup>; refill: string }): NoticeView | null {
  if (!popup) return null;
  return { slot: popup.slot, heading: popup.heading, text: popup.text, offer: null, note: popup.reason === 'stamina' ? refill : null, drank: false };
}
