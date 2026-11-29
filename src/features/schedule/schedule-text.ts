// The words and choices of the Schedule panel (launch feedback, 2026-10-25): which choices a part of the day offers, what each
// one costs and does, which part is running, and what a saved day says. Pure, so the panel only lays them out. The rules
// come from the rules given (`RULES_V1` by default; the active rules' since Patch 1.6: stamina costs, the Arena bout's timing,
// the tournament's days, hour and entry, the parts Arena and dungeons may take), never from numbers written here.
import type { ActivityChoice, DayScheduleValue, ExpeditionId, Phase, Schedule } from '@contracts/commands';
import { CATALOG_V1 } from '@domain/catalog-v1';
import { CATALOG_V2, isNewDungeonId, PVE_DUNGEONS } from '@domain/catalog-v2';
import { slotAt } from '@domain/clock';
import { expeditionReward } from '@domain/economy';
import { RULES_V1 } from '@domain/rules-v1';
import { hasV2Economy, isRulesV3 } from '@domain/rules';
import { choiceAllowedInPhase } from '@domain/schedule-choice';
import type { Rules } from '@domain/types';
import type { ClockMode } from '../../lib/clock-setting';
import { utcClockText } from '../../lib/time-format';
import { slotTimeText } from './slot-time';
import { countWord, trainingHint, type TrainingRoom } from './training-cap';
import { ACTION_LIMIT_TEXT } from '../../lib/api/command-attempt';

/** What a refused day save says: the world busy, a stale plan, an unconfirmed send, the day's 1,000 receipted commands (`action-limit`, 2.0). */
export function scheduleRefusal(code: string): string {
  return code === 'processing' ? 'The world is processing previous results. Retry shortly.'
    : code === 'conflict' ? 'Your schedule changed. The latest plan has been loaded; review and save again.'
      : code === 'unavailable' ? 'This change could not be confirmed. Retry to confirm the same request.'
        : code === 'action-limit' ? ACTION_LIMIT_TEXT : `Schedule change rejected: ${code}.`;
}

/** The parts of the day, in order. */
export const PHASES: readonly Phase[] = RULES_V1.clock.phases;
const MINUTE_MS = 60_000;
const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const EXPEDITIONS = (Object.keys(CATALOG_V1.expeditions) as (keyof typeof CATALOG_V1.expeditions)[])
  .map((expeditionId): ActivityChoice => ({ kind: 'expedition', expeditionId }));
const DUNGEONS = Object.values(CATALOG_V1.dungeons).map(({ id }): ActivityChoice => ({ kind: 'dungeon', dungeonId: id }));
const CHOICES: ActivityChoice[] = [{ kind: 'training' }, { kind: 'rest' }, { kind: 'arena' }, ...EXPEDITIONS, ...DUNGEONS];
function allChoices(rules: Rules): ActivityChoice[] {
  if (rules.version !== 'v4') return CHOICES;
  return [{ kind: 'training' }, { kind: 'rest' }, { kind: 'arena' },
    ...(Object.keys(CATALOG_V2.expeditions) as ExpeditionId[]).map((id): ActivityChoice => ({ kind: 'expedition', expeditionId: id })),
    ...Object.values(CATALOG_V2.dungeons).map(({ id }): ActivityChoice => ({ kind: 'dungeon', dungeonId: id }))];
}
const capital = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

export function destination(choice: ActivityChoice) {
  if (choice.kind === 'expedition') return CATALOG_V2.expeditions[choice.expeditionId];
  if (choice.kind === 'dungeon') return CATALOG_V2.dungeons[choice.dungeonId];
  return null;
}

/** The select value also distinguishes two saved choices of the same kind. */
export function choiceKey(choice: ActivityChoice): string {
  if (choice.kind === 'expedition') return `expedition:${choice.expeditionId}`;
  if (choice.kind === 'dungeon') return `dungeon:${choice.dungeonId}${choice.dungeonMode === 'challenge' ? ':challenge' : ''}${choice.difficulty === 'hard' ? ':hard' : ''}`;
  return choice.kind;
}

export function choiceOf(value: string, rules: Rules = RULES_V1): ActivityChoice | undefined {
  if (rules.version === 'v4') {
    const hard = value.endsWith(':hard');
    const modeKey = hard ? value.slice(0, -':hard'.length) : value;
    const challenge = modeKey.endsWith(':challenge');
    if (hard || challenge) {
      const siteKey = challenge ? modeKey.slice(0, -':challenge'.length) : modeKey;
      const choice = allChoices(rules).find(choice => choiceKey(choice) === siteKey);
      if (choice?.kind !== 'dungeon' || challenge && !isNewDungeonId(choice.dungeonId)) return undefined;
      return { ...choice, ...(challenge ? { dungeonMode: 'challenge' } : {}), ...(hard ? { difficulty: 'hard' } : {}) };
    }
  }
  return allChoices(rules).find(choice => choiceKey(choice) === value);
}

/**
 * What a part's select offers a player of `level`: training, rest, Arena where allowed, then the expeditions and dungeons
 * the level has opened and the phase permits.
 */
export function choicesFor(phase: Phase, level: number, rules: Rules = RULES_V1): ActivityChoice[] {
  return allChoices(rules).filter(choice => {
    const place = destination(choice);
    return choiceAllowedInPhase(phase, choice, rules) && (place === null || level >= place.requiredLevel);
  });
}

/** The destinations this phase permits that a player of `level` has yet to unlock. */
export function lockedChoices(phase: Phase, level: number, rules: Rules = RULES_V1): ActivityChoice[] {
  return allChoices(rules).filter(choice => {
    const place = destination(choice);
    return place !== null && level < place.requiredLevel && choiceAllowedInPhase(phase, choice, rules);
  });
}

/**
 * The line a part that may not hold Arena says under its select ("Arena runs in the evening only."), or null where Arena is
 * allowed: the parts come from `rules.schedule.arenaPhases`, the same rule the server refuses by.
 */
export function arenaNote(phase: Phase, rules: Rules = RULES_V1): string | null {
  if (choiceAllowedInPhase(phase, { kind: 'arena' }, rules)) return null;
  return `Arena runs in ${rules.schedule.arenaPhases.map(allowed => `the ${allowed}`).join(' and ')} only.`;
}

/** The note for phases outside the dungeon schedule, on worlds where dungeons are available. */
export function dungeonNote(phase: Phase, rules: Rules = RULES_V1): string | null {
  if (!hasV2Economy(rules) || DUNGEONS.some(choice => choiceAllowedInPhase(phase, choice, rules))) return null;
  return `Dungeons run in ${rules.schedule.dungeonPhases.map(allowed => `the ${allowed}`).join(' and ')} only.`;
}

/** A choice's name: "Training", "Rest", "Arena", "Expedition: Woodland Path", "Dungeon: Wolf Den". */
export function choiceLabel(choice: ActivityChoice): string {
  const place = destination(choice);
  const kind = capital(choice.kind);
  const hard = choice.kind === 'dungeon' && choice.difficulty === 'hard';
  return place === null ? kind : `${kind}: ${place.name}${hard ? ' · Hard' : ''}`;
}

/** A choice as its select option reads: a destination also names the level that opens it. */
export function optionLabel(choice: ActivityChoice): string {
  const place = destination(choice);
  const label = choiceLabel(choice);
  return place === null ? label : `${label} · Level ${place.requiredLevel}`;
}

const staminaText = (cost: number) => cost === 0 ? 'Costs nothing.' : `Costs ${cost} stamina.`;

/**
 * What tournament entry costs under `rules` v2 (spec "Tournament entry stamina"): a formed bracket is free, and regular Arena keeps its
 * cost. Null under v1, whose tournament costs what Arena does (the Arena line's own cost). Every number is `rules`'s.
 */
export function tournamentEntryText(rules: Rules): string | null {
  if (!hasV2Economy(rules)) return null;
  const { tournament, arena } = rules.activityStamina;
  return `Tournament entry costs ${tournament} stamina. Choose Arena and opt in before the cutoff; a bracket needs at least `
    + `${countWord(rules.tournament.minimumEntrants)} entrants in your league. If no bracket forms, ${isRulesV3(rules) ? 'the Arena evening' : 'regular Arena'} still costs ${arena} stamina and needs enough stamina.`;
}

/**
 * One line about a choice, under its select: what it does and what it costs in stamina. Arena also says when its bout is
 * revealed and rewarded within the slot, and that the Wednesday and Saturday evening at the tournament's hour is the tournament.
 * All numbers are `rules`'s: the stamina costs, the reveal minute, the slot's length, the tournament's days and hour (UTC); the
 * hour is written in the form `clock` asks for (the device's clock setting): "6:40 PM UTC" or "18:40 UTC".
 *
 * Patch 1.6: Training says how far the point cap lets it go (`trainingHint` of the owner's `room`, which is null under v1: the old
 * line); under v2 Arena keeps its own cost and then says that tournament entry is free (`tournamentEntryText`).
 */
export function choiceHint(choice: ActivityChoice, clock: ClockMode, rules: Rules = RULES_V1, room: TrainingRoom = null): string {
  if (choice.kind === 'dungeon') {
    return hasV2Economy(rules) ? '3 rooms, then the boss. Players group first. Eligible bots and hired fighters fill open seats. '
      + `Costs ${rules.activityStamina.dungeon} base stamina.` : 'Dungeon';
  }
  switch (choice.kind) {
    case 'training': return trainingHint(room, rules.activityStamina.training);
    case 'rest': return `Recovers stamina. ${staminaText(rules.activityStamina.rest)}`;
    case 'expedition': return `Gathers loot and gold over the slot. ${staminaText(rules.activityStamina.expedition)}`;
    case 'deep': return '45 base stamina';
    case 'arena': {
      const { utcWeekdays, hourUtc, minuteUtc } = rules.tournament;
      const days = utcWeekdays.map(day => WEEKDAYS[day]).join(' and ');
      // 2.0 (rules v3, the approved mockup): an evening's bouts against as many different opponents, revealed together; its cost is the evening's.
      const bouts = isRulesV3(rules) ? rules.arenaEvening.bouts : 1;
      const bout = bouts > 1
        ? `${bouts} bouts against ${bouts} different opponents, all revealed at minute ${rules.arena.revealAfterMs / MINUTE_MS}, rewards at ${rules.clock.slotMs / MINUTE_MS}.`
        : `Bout revealed at minute ${rules.arena.revealAfterMs / MINUTE_MS}, rewards at ${rules.clock.slotMs / MINUTE_MS}.`;
      const cost = staminaText(rules.activityStamina.arena);
      const evening = bouts > 1 ? cost.replace(/\.$/, ' for the evening.') : cost;
      const tournament = `${days} ${utcClockText(hourUtc, minuteUtc, clock)}: the tournament.`;
      const entry = tournamentEntryText(rules);
      return entry === null ? `${bout} ${tournament} ${evening}` : `${bout} ${evening} ${tournament} ${entry}`;
    }
  }
}

/** The Troll Hall advice (the approved mockup's words), on the Schedule and at the top of a Troll Hall run. */
export const TROLL_HALL_ADVICE = 'Troll Hall hits hard: bring medium or heavy armor.';
/**
 * The advice over a dungeon choice under rules v3 (2.0; Avi's decision: Troll Hall's low light- and mixed-armor results are accepted and its
 * entry screen says so): `TROLL_HALL_ADVICE` for Troll Hall; null for any other choice and before v3.
 */
export function dungeonAdvice(choice: ActivityChoice | { kind: 'dungeon'; dungeonId: string }, rules: Rules = RULES_V1): string | null {
  if (choice.kind !== 'dungeon') return null;
  if (isNewDungeonId(choice.dungeonId)) return PVE_DUNGEONS[choice.dungeonId].hint;
  return (isRulesV3(rules) || rules.version === 'v4') && choice.dungeonId === 'troll-hall' ? TROLL_HALL_ADVICE : null;
}

export function expeditionXpHint(choice: ActivityChoice, rules: Rules): string | null {
  return rules.version === 'v4' && choice.kind === 'expedition' ? `Up to ${expeditionReward(rules, choice.expeditionId).xp.toLocaleString('en-US')} XP` : null;
}

/**
 * The part of the day the clock is in, and when it ends. A slot is inclusive at its start and exclusive at its end; the display
 * clock's fractional milliseconds are rounded down. `nowMs` must be a finite, nonnegative time (the clock's).
 */
export function runningPart(nowMs: number): { phase: Phase; endsAtMs: number } {
  const slot = slotAt(Math.floor(nowMs));
  return { phase: slot.phase, endsAtMs: slot.endMs };
}

/** "at 7:20 PM" for a time of the same day; a time that names its day ("tomorrow 1:20 AM", "Sat 4:20 AM") reads as it is. */
const atTime = (time: string) => /^\d/.test(time) ? `at ${time}` : time;

/**
 * The notice over the schedule while a part is running: which, when it ends, and that a change to it starts with its next
 * occurrence (`nextStartMs`). Times are `slotTimeText`'s against `nowMs`, in the form `clock` asks for; a time that cannot be shown
 * is left out.
 */
export function runningNotice(running: { phase: Phase; endsAtMs: number }, nextStartMs: number, nowMs: number, clock: ClockMode): string {
  const { phase } = running;
  const ends = slotTimeText(running.endsAtMs, nowMs, clock), next = slotTimeText(nextStartMs, nowMs, clock);
  return `${capital(phase)} is running now${ends ? ` (ends ${ends})` : ''}. A change to the ${phase} starts with the next ${phase}${next ? `, ${atTime(next)}` : ''}.`;
}

/**
 * What a saved day says: each part the server changed (not `null` in `value.parts`), in day order, with its activity from
 * `choices` (the day that was saved) and the time its change starts, e.g. "Saved. Morning: Training from 6:00 PM. Afternoon:
 * Expedition: Woodland Path from 7:20 PM, after the running afternoon." A part is "running" if it was when the server received
 * the save (`value.receivedAtMs`), not by the clock now; parts that did not change are not named. `nowMs` is the display time
 * the start times are shown against, in the form `clock` asks for.
 */
export function savedSummary(value: DayScheduleValue, choices: Schedule, nowMs: number, clock: ClockMode): string {
  const received = value.receivedAtMs;
  const running = Number.isFinite(received) && received >= 0 ? runningPart(received).phase : null;
  const named = PHASES.flatMap(phase => {
    const changed = value.parts?.[phase];
    if (!changed) return [];
    const time = slotTimeText(changed.effectiveAtMs, nowMs, clock);
    return [`${capital(phase)}: ${choiceLabel(choices[phase])}${time ? ` from ${time}` : ''}${running === phase ? `, after the running ${phase}` : ''}.`];
  });
  return ['Saved.', ...named].join(' ');
}
