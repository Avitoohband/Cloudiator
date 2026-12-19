// 2.0.4 part 3 (spec Decisions 6 and 7): the big card's action bar. Pure: the owner passes the panel's state and sends what the
// pressed kind asks for through the existing components. One status line, first match wins: the level lock, the Deep's used
// attempt, the Deep check failing, a booking elsewhere, an unconfirmed change, a stamina or Training warning, a raid notice,
// otherwise the slot. Only a lock and a used attempt disable the button; warnings never do.
import { DEEP_NEXT_ATTEMPT } from '../deep-schedule-state';
import type { ActivityCard } from './activity-cards';
import type { PickerPlan } from './card-offers';

export type ApplyKind = 'use' | 'save-change' | 'plan-deep' | 'choose-party' | 'choose-solo' | 'view-booking' | 'retry' | 'recheck' | 'locked' | 'attempt-used';
export type ExtraKind = 'choose-party' | 'save-tavin' | 'clear-change';
export type ActionInput = { card: ActivityCard; plan: PickerPlan; level: number; lockedLevel: number | null; nextAfternoon: boolean;
  deepWeek: 'pending' | 'failed' | { attemptUsed: boolean } | null; bookedHere: boolean; bookedOther: string | null; retry: boolean;
  warning: string | null; raidNotice: string | null; slot: string; questOpen: boolean; clearLabel: string | null };
export type CardActionView = { status: string; primary: { kind: ApplyKind; label: string; disabled: boolean }; extras: readonly { kind: ExtraKind; label: string }[] };

const button = (kind: ApplyKind, label: string, disabled = false) => ({ kind, label, disabled });

/** The card's own button: a booking's panel for the Deep and the raids, otherwise the plan's apply. */
function cardButton(card: ActivityCard, plan: PickerPlan): CardActionView['primary'] {
  switch (card.key) {
    case 'deep': return button('plan-deep', 'Plan The Deep');
    case 'cinder-aerie': return button('choose-party', 'Choose party');
    case 'ironwake-redoubt': return button('choose-solo', 'Choose solo');
    default: return plan === 'day' ? button('save-change', 'Save this change') : button('use', 'Use activity');
  }
}

/** The outlined buttons: a party for Ironwake (beside Choose solo, until booked) and for a next-afternoon dungeon, the Tavin quest, Clear change. */
function extrasFor(input: ActionInput): CardActionView['extras'] {
  const { card } = input;
  const party = card.key === 'ironwake-redoubt' ? !input.bookedHere : card.group === 'dungeon' && input.nextAfternoon;
  return [
    ...(party ? [{ kind: 'choose-party' as const, label: 'Choose party' }] : []),
    ...(card.key === 'cinder-aerie' && input.questOpen ? [{ kind: 'save-tavin' as const, label: 'Save Prince Tavin' }] : []),
    ...(input.plan === 'day' && input.clearLabel !== null ? [{ kind: 'clear-change' as const, label: input.clearLabel }] : []),
  ];
}

export function cardAction(input: ActionInput): CardActionView {
  const { card, lockedLevel } = input;
  if (lockedLevel !== null) {
    return { status: `Level ${lockedLevel} needed. You’re level ${input.level}.`, primary: button('locked', 'Locked', true), extras: [] };
  }
  const week = card.key === 'deep' ? input.deepWeek : null;
  if (typeof week === 'object' && week?.attemptUsed) {
    return { status: `Attempt used. ${DEEP_NEXT_ATTEMPT}`, primary: button('attempt-used', 'Attempt used', true), extras: [] };
  }
  if (week === 'failed') {
    return { status: 'Couldn’t check your weekly attempt. Try again.', primary: button('recheck', 'Try again'), extras: [] };
  }
  const status = input.bookedOther !== null ? `Already booked · ${input.bookedOther}`
    : input.retry ? 'Couldn’t confirm this change. Try again.'
      : input.warning ?? input.raidNotice ?? input.slot;
  const primary = input.retry ? button('retry', 'Try again')
    : input.bookedHere ? button('view-booking', 'View booking') : cardButton(card, input.plan);
  return { status, primary, extras: extrasFor(input) };
}
