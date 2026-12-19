'use client';

// 2.0.4 part 3 (Task 5, design Decisions 5 to 8): the wiring between a schedule plan and the activity picker. The Regular schedule
// (`SchedulePanel`) and Day plans and the rotation draft (`RotationsPanel`) each keep their own draft, commands and attempt; this component
// turns what they know into the picker's inputs: the phase's offers (memoised, so a background read of the same content is no refresh),
// the slot's current choice and booking, the tile warnings and the card's status line from the plan's forecast, the hard-mode read,
// Preparation and its times. What a pressed button does stays with the plan (`onApply`).
// Task 6 (design Decisions 7 and 8): the booking cards' weekly state, the Deep's from its own read (`useDeepWeek`, read when the picker
// opens on the next afternoon; Try again reads it again here) and the raids' from the raids read, and which booking holds the afternoon.
import { useMemo, type ReactNode } from 'react';
import type { ActivityChoice, Phase } from '@contracts/commands';
import type { HardModeState } from '@contracts/hard-mode';
import type { RaidOwnerRead } from '@contracts/raids';
import type { DeepRead, OwnerState } from '@contracts/reads';
import type { RotationSlotChoice } from '@contracts/rotations';
import { isNewDungeonId } from '@domain/catalog-v2';
import type { Rules } from '@domain/types';
import type { ClockMode } from '../../lib/clock-setting';
import { utcClockText } from '../../lib/time-format';
import { weekNotice } from '../raids/raid-state';
import { ActivityPicker, type PickerApply } from './cards/ActivityPicker';
import { cardByKey, cardChoice, choiceCard, deepTileDepth, type ActivityCard, type CardKey, type CardMode } from './cards/activity-cards';
import { cardAction, type CardActionView } from './cards/card-action';
import { phaseOffers, tileWarning, type PickerPlan } from './cards/card-offers';
import { PvePreparation } from './PvePreparation';
import type { PartVerdict } from './rest-stamina';
import { slotMark } from './stamina-text';
import { useDeepWeek } from './use-deep-week';

/** The status line of a change the game could not confirm (`cardAction`'s retry line). */
const RETRY_STATUS = 'Couldn’t confirm this change. Try again.';

/** The Deep's first depth: below it the Deep is not offered, and nothing is read. */
const DEEP_LEVEL = 15;
/** The Save Prince Tavin quest: offered from level 27 until it is finished (step 4). */
const QUEST_LEVEL = 27, QUEST_DONE = 4;

/** Why a Day plans phase, and its Save, is closed: its slot has started, or a booking holds it. */
export const SLOT_CLOSED = 'This slot has started or has a booking';

/** The nearest ancestor of `element` that scrolls vertically (the menu's body). */
export function scrollParent(element: Element | null): HTMLElement | null {
  for (let at = element?.parentElement ?? null; at; at = at.parentElement) {
    const overflow = getComputedStyle(at).overflowY;
    if (overflow === 'auto' || overflow === 'scroll') return at;
  }
  return null;
}

/** A slot's choice as the picker's current card and modes (a dungeon's Hard and Party challenge; the Deep at its depth). */
export function currentCard(choice: RotationSlotChoice | null, level: number): { key: CardKey; mode: CardMode } | null {
  if (!choice) return null;
  const hard = (choice.kind === 'dungeon' || choice.kind === 'deep') && choice.difficulty === 'hard';
  const challenge = choice.kind === 'dungeon' ? choice.dungeonMode === 'challenge' : choice.kind === 'raid' && choice.mode === 'challenge';
  const depth = choice.kind === 'deep' ? choice.depth : deepTileDepth(level, null);
  return { key: choiceCard(choice), mode: { hard, challenge, depth } };
}

export type SchedulePickerProps = {
  plan: PickerPlan;
  /** The subtitle's plan: "Regular", "Today", "Rotation · Day 2". */
  source: string;
  phase: Phase;
  phases: readonly { phase: Phase; disabled: string | null }[];
  onPhase(phase: Phase): void;
  owner: OwnerState;
  rules: Rules;
  clock: ClockMode;
  /** The slot's choice (the draft's, the day plan's or the rotation day's). */
  current: RotationSlotChoice | null;
  /** The booking card that holds this afternoon (a raid), if any; a Deep booking comes from the Deep read here. */
  booked: CardKey | null;
  nextAfternoon: boolean;
  bookings: { deep: boolean; raids: boolean };
  /** The Deep's weekly read (`gateway.deep`), read when the picker shows the next afternoon. */
  deepRead?: () => Promise<DeepRead>;
  /** The raids read (`raids.read`): Ironwake's attempts, the Aerie's chest and the Tavin quest; null before it answers or when it fails. */
  raids: RaidOwnerRead | null;
  /** Whether a dungeon's Choose party has a party picker to open (the party read answered); without one it is left out, never dead. */
  partyRoute: boolean;
  hardMode: HardModeState | null;
  hardModeFailed: boolean;
  /** Whether the week of this slot already had its Hard dungeon bonus. */
  bonusUsed: boolean;
  /** The forecast of this phase with `choice` in it (Regular: `partVerdicts`; Day plans on Today: `forecastCalendar`); null for none. */
  forecast: ((choice: ActivityChoice) => PartVerdict) | null;
  /** The status line's slot: "Afternoon · 4:20 AM · Regular schedule", "Today · This slot only", "Evening · Rotation draft". */
  slot: string;
  /** Whether `choice` is the change the plan's last command could not confirm (its button says Try again). */
  retrying(choice: ActivityChoice | null): boolean;
  /** Day plans: Clear change's words when the slot holds a change, else null. */
  clearLabel: string | null;
  /** Day plans: why this slot cannot be changed any more (it started or holds a booking), else null: Save is refused, as before. */
  closed: string | null;
  /** When Ironwake (taking the afternoon and the evening) would end, written with `time-format.ts`; null when unknown. */
  raidEnd: string | null;
  preparationOpen: boolean;
  onPreparation(): void;
  onOpenBattlePlan?(): void;
  start: { key: CardKey | null; big: boolean };
  onApply(apply: PickerApply, opener: HTMLElement): void;
  onLeave(): void;
};

export function SchedulePicker(props: SchedulePickerProps) {
  const { plan, phase, owner, rules, nextAfternoon, forecast, hardMode, hardModeFailed, bonusUsed } = props;
  const level = owner.progression.level;
  const { deep, raids } = props.bookings;
  const deepWeek = useDeepWeek(props.deepRead, phase === 'afternoon' && nextAfternoon && deep && level >= DEEP_LEVEL);
  const week = deepWeek.state;
  /** The booking that holds the afternoon: a raid (the plan's), else a Deep the Deep read says is planned. */
  const booked: CardKey | null = props.booked ?? (typeof week === 'object' && week?.booking?.status === 'planned' ? 'deep' : null);
  const raidsRead = props.raids;
  const offers = useMemo(() => phaseOffers({ phase, level, rules, plan, nextAfternoon, bookings: { deep, raids } }),
    [phase, level, rules, plan, nextAfternoon, deep, raids]);
  // The same content keeps the same objects, so the picker's chrome and state stay as they are across background reads.
  const phasesKey = props.phases.map(entry => `${entry.phase}:${entry.disabled ?? ''}`).join('|');
  const phases = useMemo(() => props.phases, [phasesKey]); // keyed on the content
  const currentKey = props.current ? JSON.stringify(props.current) : '';
  const current = useMemo(() => currentCard(props.current, level), [currentKey, level]); // keyed on the content
  const stamina = useMemo(() => ({ current: owner.stamina.current, maximum: owner.stamina.maximum }), [owner.stamina.current, owner.stamina.maximum]);
  const pickerHardMode = useMemo(() => hardModeFailed && !hardMode ? 'failed' as const
    : hardMode ? { unlocked: hardMode.unlockedDungeons, depths: hardMode.unlockedDepths, bonusUsed } : null, [hardMode, hardModeFailed, bonusUsed]);
  /** Each offer's verdict with its choice in this phase (an offer without a choice, a booking, has none). */
  const verdicts = useMemo(() => {
    const found = new Map<CardKey, PartVerdict>();
    if (!forecast) return found;
    for (const offer of offers) if (offer.choice && offer.lockedLevel === null) found.set(offer.card.key, forecast(offer.choice));
    return found;
  }, [offers, forecast]);
  const tileWarnings = useMemo(() => {
    const found = new Map<CardKey, 'Training limit' | 'Low stamina'>();
    for (const [key, verdict] of verdicts) {
      const warning = tileWarning(verdict);
      if (warning) found.set(key, warning);
    }
    return found;
  }, [verdicts]);
  const preparationTimes = useMemo(() => ({ time: utcClockText(rules.tournament.hourUtc, rules.tournament.minuteUtc, props.clock), end: props.raidEnd }),
    [rules, props.clock, props.raidEnd]);

  const action = (card: ActivityCard, mode: CardMode): CardActionView => {
    const offer = offers.find(candidate => candidate.card.key === card.key);
    const choice = cardChoice(card, mode);
    // A card's warning is its tile's forecast for the card on screen (with its modes): the part would rest instead or pass the Training limit.
    const verdict = choice && forecast ? forecast(choice) : null;
    const warning = choice && tileWarning(verdict) ? slotMark(verdict, choice, rules)?.text ?? null : null;
    const raidNotice = !raidsRead ? null
      : card.key === 'ironwake-redoubt' && (raidsRead.raid.cleared || raidsRead.raid.startsUsed >= 2) ? weekNotice(raidsRead.raid)
        : card.key === 'cinder-aerie' && raidsRead.aerie.chestTaken ? 'Chest already opened' : null;
    const found = cardAction({ card, plan, level, lockedLevel: offer?.lockedLevel ?? null, nextAfternoon,
      deepWeek: week === null || typeof week === 'string' ? week : { attemptUsed: week.attemptUsed },
      bookedHere: booked === card.key, bookedOther: booked && booked !== card.key && card.group === 'special' ? cardByKey(rules, booked).name : null,
      retry: props.retrying(choice), warning, raidNotice, slot: props.slot,
      questOpen: !!raidsRead && level >= QUEST_LEVEL && raidsRead.questStep !== QUEST_DONE, clearLabel: props.clearLabel });
    const view = props.partyRoute || card.group !== 'dungeon' ? found
      : { ...found, extras: found.extras.filter(extra => extra.kind !== 'choose-party') };
    // Day plans: a slot that has started (or was booked) since the picker opened refuses its change, as the old Save did.
    if (props.closed !== null && view.primary.kind !== 'locked') {
      return { status: props.closed, primary: { ...view.primary, disabled: true }, extras: view.extras.filter(extra => extra.kind !== 'clear-change') };
    }
    // A command waiting to be confirmed keeps the bar to its own retry, as Day plans did: retrying a change leaves Clear change out;
    // retrying a clear (Clear change resends it) closes the card's Save until then.
    if (view.primary.kind === 'retry') return { ...view, extras: view.extras.filter(extra => extra.kind !== 'clear-change') };
    if (props.clearLabel !== null && props.retrying(null) && view.primary.kind !== 'locked') {
      return { ...view, status: RETRY_STATUS, primary: { ...view.primary, disabled: true } };
    }
    return view;
  };

  const preparation = (card: ActivityCard, mode: CardMode): ReactNode => {
    if (rules.version !== 'v4') return null;
    const kind = card.key === 'deep' ? 'deep' : card.group === 'trip' ? 'expedition'
      : card.group === 'dungeon' ? (mode.challenge && isNewDungeonId(card.key) ? 'challenge' : 'standard') : null;
    if (kind === null) return null;
    return <PvePreparation kind={kind} owner={owner} open={props.preparationOpen} onToggle={props.onPreparation} onOpenBattlePlan={props.onOpenBattlePlan}
      expeditionId={kind === 'expedition' ? card.key as Extract<ActivityChoice, { kind: 'expedition' }>['expeditionId'] : undefined} />;
  };

  // Try again on the Deep's weekly check reads it again; every other button is the plan's.
  const apply = (applied: PickerApply, opener: HTMLElement) => {
    if (applied.kind === 'recheck') deepWeek.retry();
    else props.onApply(applied, opener);
  };

  return <ActivityPicker plan={plan} source={props.source} phase={phase} phases={phases} onPhase={props.onPhase} offers={offers} current={current}
    booked={booked} level={level} stamina={stamina} earnedAttributePoints={owner.progression.earnedAttributePoints}
    restMaximum={owner.stamina.maximum} rules={rules} tileWarnings={tileWarnings} hardMode={pickerHardMode} nextAfternoon={nextAfternoon}
    preparationTimes={preparationTimes} action={action} preparation={preparation} start={props.start} onApply={apply} onLeave={props.onLeave} />;
}
