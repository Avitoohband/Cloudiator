// The camp bar (2.0.6 Task 16, the approved mockup A): while the player's own gladiator is in the camp or resting at home, the same glass pill
// the away button uses stays at the bottom of the camp, so the gladiator is always one tap away. In the camp it says what it does now and what is
// next and offers ◎ Find; resting at home it says so in the owner's own words and offers Open home; on the way back it says so and offers
// nothing. Nothing while the camp view loads or cannot show, away (the away button's own bar), or without an own gladiator. Pure: the shell
// hands in what `findTarget` answered and the activity words it already shows.
import type { Schedule } from '@contracts/commands';
import type { ScheduleRotationsRead } from '@contracts/rotations';
import { ON_THE_WAY_BACK, RESTING_AT_HOME, type FindTarget } from '../character/find-gladiator';
import { PHASES, choiceLabel } from '../schedule/schedule-text';
import { RULES_V1 } from '@domain/rules-v1';

const SLOT_MS = RULES_V1.clock.slotMs;

export type CampBar = { name: string; title: string; sub: string; action: 'find' | 'home' | null };

/**
 * The bar, or null for none. `current` is the activity's own label (Overview's Current activity), `next` the next slot's (`nextActivityLabel`);
 * a part that is not known is left out. `restingText` is `ownRestingText`. `compact` is the phone's shorter wording.
 */
export function campBar({ name, target, current, next, restingText, compact }: {
  name: string | null; target: FindTarget; current: string | null; next: string | null; restingText: string; compact: boolean;
}): CampBar | null {
  if (!name) return null;
  if (target.kind === 'find') {
    const sub = [current, next ? `next: ${next}` : null].filter((part): part is string => !!part).join(' · ');
    return { name, title: compact ? ' · in camp' : ' is in camp', sub, action: 'find' };
  }
  if (target.kind !== 'none') return null;
  if (target.reason === RESTING_AT_HOME) return { name, title: compact ? ' · at home' : ' is resting at home', sub: restingText, action: 'home' };
  if (target.reason === ON_THE_WAY_BACK) return { name, title: compact ? ' · on the way back' : ' is on the way back', sub: '', action: null };
  return null;
}

/**
 * The next slot's activity in the Schedule's words ("Arena", "Expedition: Woodland Path", "Raid"): the rotation calendar's entry when the
 * calendar is on, else the saved day's part. The calendar counts below level 5 too, where Day plans are still locked: a party can book the
 * afternoon from level 3, and the server fills every other slot from the saved day. Null where it is not known (no schedule, no entry).
 */
export function nextActivityLabel({ schedule, nowMs, rotations }: { schedule: Schedule | null; nowMs: number; rotations: ScheduleRotationsRead | null }): string | null {
  if (!Number.isFinite(nowMs) || nowMs < 0) return null;
  const slot = Math.floor(nowMs / SLOT_MS) + 1;
  if (rotations?.available) {
    const choice = rotations.days.flatMap(day => day.slots).find(entry => entry.slotIndex === slot && entry.status === 'future')?.choice;
    if (!choice) return null;
    return choice.kind === 'raid' ? 'Raid' : choiceLabel(choice);
  }
  const choice = schedule?.[PHASES[slot % PHASES.length]];
  return choice ? choiceLabel(choice) : null;
}
