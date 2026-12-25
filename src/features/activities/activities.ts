// 2.0.9 part 1, the Activities menu: every place a gladiator can go, its level, who goes, when it runs and its stamina, and where Go
// opens the Schedule. Pure. The rows are the schedule's own picture cards (`activityCards`, without Training and Rest) plus one
// Tournaments row from the tournament rules, so the menu never shows something the game does not have.
import type { Phase } from '@contracts/commands';
import { slotAt } from '@domain/clock';
import type { Rules, RulesV4 } from '@domain/types';
import type { ClockMode } from '../../lib/clock-setting';
import { timeOfDay, dayText } from '../../lib/time-format';
import { activityCards, type ActivityCard, type CardKey } from '../schedule/cards/activity-cards';
import { FILTER_LABELS } from '../schedule/cards/card-offers';
import { PHASES, runningPart } from '../schedule/schedule-text';

export type ActivityGroup = 'arena' | 'trip' | 'dungeon' | 'special';
export type ActivityRow = { key: CardKey | 'tournaments'; name: string; group: ActivityGroup; level: number; who: string; when: string;
  stamina: string; locked: boolean };
export type ActivityFilter = 'all' | ActivityGroup;

/** The filters' order and names; the groups' headings use the same names. */
export const GROUP_LABELS: Readonly<Record<ActivityFilter, string>> = { all: FILTER_LABELS.all, arena: 'Arena', trip: FILTER_LABELS.trip,
  dungeon: FILTER_LABELS.dungeon, special: FILTER_LABELS.special };
const FILTERS: readonly ActivityFilter[] = ['all', 'arena', 'trip', 'dungeon', 'special'];
export const GROUPS = FILTERS.slice(1) as readonly ActivityGroup[];

/** The bookings' own words: who goes and when. */
const SPECIAL = {
  deep: { who: 'Alone', when: 'One afternoon · 1 try a week' },
  'ironwake-redoubt': { who: 'Alone or party', when: 'Afternoon and evening · 2 starts a week' },
  'cinder-aerie': { who: 'Party of 2 to 3', when: 'One afternoon · 1 chest a week' },
} as const;
const isSpecial = (key: ActivityRow['key']): key is keyof typeof SPECIAL => Object.hasOwn(SPECIAL, key);
const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const DAY_MS = 86_400_000, MINUTE_MS = 60_000;

/** The player's clock: the device's own, or (for tests) a named time zone or a fixed offset east of UTC. */
export type TournamentZone = { timeZone?: string; offsetMinutes?: number };

/**
 * The tournament's days and time in the player's own time: "Wednesdays and Saturdays, 20:40". Each day is read from its next real
 * instant, so where a clock change falls between them each keeps its own time: "Wednesday 20:40, Saturday 21:40".
 */
export function tournamentWhen(rules: Rules, clock: ClockMode, zone?: TournamentZone, nowMs = Date.now()): string {
  const { utcWeekdays, hourUtc, minuteUtc } = rules.tournament;
  const offset = zone?.offsetMinutes;
  const timeZone = offset === undefined ? zone?.timeZone : 'UTC';
  const local = utcWeekdays.map(weekday => {
    // 1 January 1970 was a Thursday, day 4.
    const today = Math.floor(nowMs / DAY_MS);
    let next = (today + (weekday - (today + 4) % 7 + 7) % 7) * DAY_MS + (hourUtc * 60 + minuteUtc) * MINUTE_MS;
    if (next < nowMs) next += 7 * DAY_MS;
    const at = next + (offset ?? 0) * MINUTE_MS;
    const short = dayText(at, timeZone).slice(0, 3);
    return { day: WEEKDAYS.find(name => name.startsWith(short))!, time: timeOfDay(at, clock, timeZone) };
  });
  return local.every(entry => entry.time === local[0].time)
    ? `${local.map(entry => `${entry.day}s`).join(' and ')}, ${local[0].time}`
    : local.map(entry => `${entry.day} ${entry.time}`).join(', ');
}

/** The eighteen places in display order: Arena and Tournaments, the expeditions, the dungeons, the bookings. */
export function activityRows(rules: Rules, level: number, clock: ClockMode, zone?: TournamentZone): ActivityRow[] {
  const cards = activityCards(rules);
  const row = (key: ActivityRow['key'], name: string, group: ActivityGroup, needed: number, who: string, when: string, stamina: string): ActivityRow =>
    ({ key, name, group, level: needed, who, when, stamina, locked: level < needed });
  const of = (card: ActivityCard, group: ActivityGroup, who: string, when: string) =>
    row(card.key, card.name, group, card.level, who, when, `⚡ ${card.stamina}`);
  const arena = cards.find(card => card.key === 'arena')!;
  // `activityCards` has refused anything older.
  const { bouts } = (rules as RulesV4).arenaEvening;
  return [
    of(arena, 'arena', 'Alone', `Evenings · ${bouts} bouts`),
    row('tournaments', 'Tournaments', 'arena', arena.level, 'Alone', tournamentWhen(rules, clock, zone), 'No stamina'),
    ...cards.filter(card => card.group === 'trip').map(card => of(card, 'trip', 'Alone', 'Any part of the day')),
    ...cards.filter(card => card.group === 'dungeon').map(card => of(card, 'dungeon', 'Party · auto-fill', 'Afternoons')),
    ...cards.filter(card => card.group === 'special').sort((a, b) => a.level - b.level)
      .map(card => isSpecial(card.key) ? of(card, 'special', SPECIAL[card.key].who, SPECIAL[card.key].when) : of(card, 'special', card.team, card.kind)),
  ];
}

/** Each filter with its count. */
export function activityChips(rows: readonly ActivityRow[]): { filter: ActivityFilter; label: string; count: number }[] {
  return FILTERS.map(filter => ({ filter, label: GROUP_LABELS[filter],
    count: filter === 'all' ? rows.length : rows.filter(row => row.group === filter).length }));
}

/** What a row above the gladiator's level says instead of Go. */
export const lockText = (row: Pick<ActivityRow, 'level'>) => `🔒 Level ${row.level} needed`;

export type GoTarget = { menu: 'tournaments' } | { phase: Phase; key: CardKey };

/**
 * Where Go opens: Tournaments has no slot, so its own menu; the Arena the evening; a dungeon and a booking the afternoon; an
 * expedition the part of the day after the one running.
 */
export function goTarget(row: ActivityRow, nowMs: number): GoTarget {
  if (row.key === 'tournaments') return { menu: 'tournaments' };
  if (row.group === 'arena') return { phase: 'evening', key: row.key };
  if (row.group !== 'trip') return { phase: 'afternoon', key: row.key };
  return { phase: PHASES[(PHASES.indexOf(runningPart(nowMs).phase) + 1) % PHASES.length], key: row.key };
}
