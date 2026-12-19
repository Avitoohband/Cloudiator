// 2.0.4 part 3 (spec Decisions 5 and 8): what the activity picker offers in a part of the day, its filters and a tile's words.
// Pure. The offers follow today's rules (`choicesFor` and `lockedChoices`: Arena only in the evening, dungeons only in the
// afternoon); the bookings (The Deep, The Cinder Aerie, Ironwake Redoubt) only for the next afternoon, never in a rotation draft.
import type { ActivityChoice, Phase } from '@contracts/commands';
import type { Rules } from '@domain/types';
import { afternoonBookings } from '../afternoon-bookings';
import type { PartVerdict } from '../rest-stamina';
import { choicesFor, lockedChoices } from '../schedule-text';
import { activityCards, cardByKey, choiceCard, type ActivityCard, type CardGroup } from './activity-cards';

export type PickerPlan = 'regular' | 'rotation' | 'day';
/** A card the picker offers: `lockedLevel` while the player's level is below it; `choice` null for a booking. */
export type Offer = { card: ActivityCard; lockedLevel: number | null; choice: ActivityChoice | null };

/** The offers of a part of the day, in the cards' order: Camp, Bookings, Expeditions, Dungeons. */
export function phaseOffers(input: { phase: Phase; level: number; rules: Rules; plan: PickerPlan; nextAfternoon: boolean;
  bookings: { deep: boolean; raids: boolean } }): readonly Offer[] {
  const { phase, level, rules, plan, nextAfternoon, bookings } = input;
  const offer = (choice: ActivityChoice, locked: boolean): Offer => {
    const card = cardByKey(rules, choiceCard(choice));
    return { card, lockedLevel: locked ? card.level : null, choice };
  };
  const booked = phase === 'afternoon' && plan !== 'rotation' && nextAfternoon
    ? afternoonBookings(level, bookings).map(({ id, locked }): Offer => {
      const card = cardByKey(rules, id);
      return { card, lockedLevel: locked ? card.level : null, choice: null };
    }) : [];
  const order = activityCards(rules);
  return [...choicesFor(phase, level, rules).map(choice => offer(choice, false)),
    ...lockedChoices(phase, level, rules).map(choice => offer(choice, true)), ...booked]
    .sort((a, b) => order.indexOf(a.card) - order.indexOf(b.card));
}

export type CardFilter = 'all' | CardGroup;
export const FILTER_LABELS: Readonly<Record<CardFilter, string>> = { all: 'All', camp: 'Camp', special: 'Bookings', trip: 'Expeditions', dungeon: 'Dungeons' };
/** The filter row's order (the design's and the mockup's): All, Camp, Expeditions, Dungeons, Bookings. */
const FILTERS: readonly CardFilter[] = ['all', 'camp', 'trip', 'dungeon', 'special'];

export function filterOffers(offers: readonly Offer[], filter: CardFilter): readonly Offer[] {
  return filter === 'all' ? offers : offers.filter(offer => offer.card.group === filter);
}

/** Each filter with its count; a group with nothing to show is left out. */
export function filterCounts(offers: readonly Offer[]): readonly { filter: CardFilter; label: string; count: number }[] {
  return FILTERS.map(filter => ({ filter, label: FILTER_LABELS[filter], count: filterOffers(offers, filter).length })).filter(entry => entry.count > 0);
}

/** A tile's accessible name. */
export function tileName(card: ActivityCard): string {
  return `${card.name}, ${card.kind}, level ${card.level}, ${card.stamina} base stamina. View details`;
}

/** A tile's mark: current, booked, locked, otherwise the level it opens at. */
export function tileMark(input: { current: boolean; booked: boolean; lockedLevel: number | null; level: number }): string {
  if (input.current) return '✓ Current';
  if (input.booked) return '✓ Booked';
  if (input.lockedLevel !== null) return `🔒 Level ${input.lockedLevel} needed`;
  return `Lv. ${input.level}`;
}

/** A tile's warning from the forecast verdict of its part with this card in it. */
export function tileWarning(verdict: PartVerdict): 'Training limit' | 'Low stamina' | null {
  return verdict?.kind === 'limit' ? 'Training limit' : verdict?.kind === 'stamina' ? 'Low stamina' : null;
}
