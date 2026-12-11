// 2.0.3 Quicker buttons (approved mockup 2026-12-11, docs/superpowers/specs/2026-12-11-quicker-buttons-design.md; idea 152): both stamina
// notices offer Drink a stamina potion while one can be drunk, and after the drink the notice says what happened. Pure: the shell's
// `OwnerStaminaNotices` lays these out and sends the existing drink.
import type { OwnerState } from '@contracts/reads';
import { STAMINA_POTION } from '@domain/potions';
import { drinkCountText } from '../inventory/potion-text';
import type { nextSlotNotice, restingNowPopup } from '../schedule/stamina-text';
import type { NoticeKind } from './stamina-dismissals';

/** Free stamina potions held, and how many were drunk this game day. */
export type DrinkOffer = { units: number; drunkToday: number };
/** A drink sent from a notice: which notice, its slot, the drink's own words, and the next activity it was for (`next` only). */
export type Drank = { kind: NoticeKind; slot: number; message: string; activity: string | null };
/** What a stamina notice shows: a warning (with the offer, and a drink already said under it), or the drink's confirmation (`drank`). */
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

/** "3 stamina potions · 0 of 2 drunk this game day". */
export const offerLine = ({ units, drunkToday }: DrinkOffer) =>
  `${units} stamina ${units === 1 ? 'potion' : 'potions'} · ${drinkCountText(drunkToday)}`;

/** The confirmation: the drink's own words, then what it means for the next activity or the running rest. */
export function drankNoticeText(drank: Drank, name: string): string {
  return drank.kind === 'next'
    ? `${drank.message} Your next ${drank.activity ?? 'activity'} will run.`
    : `${drank.message} ${name} rests until this part ends and is ready for the next activity.`;
}

/**
 * The next-slot notice. A stamina warning offers the drink (a Training limit never does); if a drink for that slot did not make it
 * runnable, the warning stays with the drink said under it. Once the warning has gone, a drink for the next slot is confirmed until that
 * slot is dismissed.
 */
export function nextNoticeView({ notice, drank, offer, nextSlot, dismissed, name }: {
  notice: ReturnType<typeof nextSlotNotice>; drank: Drank | null; offer: DrinkOffer | null; nextSlot: number; dismissed: ReadonlySet<number>; name: string;
}): NoticeView | null {
  const mine = drank?.kind === 'next' ? drank : null;
  if (notice) return { slot: notice.slot, heading: 'Stamina', text: notice.text, offer: notice.reason === 'stamina' ? offer : null,
    note: mine && mine.slot === notice.slot ? mine.message : null, drank: false };
  if (!mine || mine.slot !== nextSlot || dismissed.has(nextSlot)) return null;
  return { slot: nextSlot, heading: 'Stamina', text: drankNoticeText(mine, name), offer: null, note: null, drank: true };
}

/** The running slot's pop-up: offers the drink while resting for stamina; after a drink for that slot it says the rest goes on. */
export function nowNoticeView({ popup, drank, offer, name }: {
  popup: ReturnType<typeof restingNowPopup>; drank: Drank | null; offer: DrinkOffer | null; name: string;
}): NoticeView | null {
  if (!popup) return null;
  if (drank?.kind === 'now' && drank.slot === popup.slot) {
    return { slot: popup.slot, heading: 'Stamina', text: drankNoticeText(drank, name), offer: null, note: null, drank: true };
  }
  return { slot: popup.slot, heading: popup.heading, text: popup.text, offer: popup.reason === 'stamina' ? offer : null, note: null, drank: false };
}
