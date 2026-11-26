// Words and times for the Tournaments panel, from the stage core's state and the viewer's own summary only. Times
// show in the viewer's time zone with the fixed UTC time beside them (spec §8.2: no local daylight-saving change moves
// a tournament). Nothing here computes a result, reward, rating or another player's eligibility.
//
// Patch 1.6 (spec "Tournaments"): the entry rules and the league prizes are worded with the rules given, the active display rules of the
// revision read (`displayRules`), never with numbers written here: v2 entry is free and its gold depends on the league. A settled
// tournament's own credit stays its summary's (`creditedText`), whatever the active rules say.
import type { ActivityChoice, LeagueId } from '@contracts/commands';
import type { ActivitySummary } from '@contracts/events';
import { CATALOG_V1 } from '@domain/catalog-v1';
import { CATALOG_V2 } from '@domain/catalog-v2';
import { tournamentPlacements } from '@domain/economy';
import { leaguesFor } from '@domain/leagues';
import { hasV2Economy, isRulesV3 } from '@domain/rules';
import { RULES_V1 } from '@domain/rules-v1';
import type { Rules } from '@domain/types';
import type { ClockMode } from '../../lib/clock-setting';
import { tournamentEntryText } from '../schedule/schedule-text';
import { dayText, timeOfDay, utcClockText } from '../../lib/time-format';
import {
  nextTournament, tournamentWindowAt, type BracketShape, type TournamentBoutState, type TournamentEntrantState, type TournamentRoundState,
  type TournamentStageState, type TournamentStatus, type TournamentWindow,
} from '../../game/tournament-stage';
import { ACTION_LIMIT_TEXT, DAILY_CHANGES_TEXT } from '../../lib/api/command-attempt';

/**
 * What the automatic-entry switch says for a refused change (`fixture`: the preview, which takes no commands): the day's 200 free changes
 * (`daily-limit`, S-01), the day's 1,000 receipted commands (`action-limit`, 2.0), and the others in the switch's own words.
 */
export function optInRefusal(code: string, fixture: boolean): string {
  return fixture && code === 'unavailable' ? 'Registration changes are unavailable in this preview. Your setting is unchanged.'
    : code === 'daily-limit' ? DAILY_CHANGES_TEXT
      : code === 'action-limit' ? ACTION_LIMIT_TEXT
        : code === 'processing' ? 'The world is processing the latest results. Your setting is unchanged; retry shortly.'
          : code === 'unauthenticated' ? 'Sign in again to change your registration. Your setting is unchanged.'
            : code === 'unavailable' || code === 'rate-limited' ? 'This change could not be confirmed. Your setting is unchanged; retry to confirm the same request.'
              : `Registration change rejected: ${code}. Your setting is unchanged.`;
}

/** The zone's short name at `ms` (`GMT+1`, `GMT-4`, `GMT+5:30`) from Intl's offset; a zone at UTC+0 reads "UTC" (ICU writes "GMT" or "GMT+0"). */
function zoneLabel(ms: number, timeZone?: string): string {
  const label = new Intl.DateTimeFormat('en-GB', { timeZone, timeZoneName: 'shortOffset' }).formatToParts(ms).find(part => part.type === 'timeZoneName')?.value ?? '';
  return /^GMT(?:[+-]0+(?::00)?)?$/.test(label) ? 'UTC' : label;
}

/**
 * A tournament time in the viewer's zone (or `timeZone`, for tests and captures) and in UTC, the time of day written in the form
 * `clock` asks for (the device's clock setting): `{ local: 'Wed 28 Oct, 7:40 PM GMT+1', utc: 'Wed 28 Oct, 6:40 PM UTC' }` or
 * `{ local: 'Wed 28 Oct, 19:40 GMT+1', utc: 'Wed 28 Oct, 18:40 UTC' }`. The day names are fixed English.
 */
export function tournamentTimeText(ms: number, clock: ClockMode, timeZone?: string): { local: string; utc: string } {
  const local = `${dayText(ms, timeZone)}, ${timeOfDay(ms, clock, timeZone)} ${zoneLabel(ms, timeZone)}`;
  const utc = `${dayText(ms, 'UTC')}, ${timeOfDay(ms, clock, 'UTC')} UTC`;
  return { local, utc };
}
/** The local time with the UTC time in parentheses, or just the UTC time for a viewer at UTC+0. */
export function timeWithUtc(ms: number, clock: ClockMode, timeZone?: string): string {
  const { local, utc } = tournamentTimeText(ms, clock, timeZone);
  return local === utc ? utc : `${local} (${utc})`;
}

/** The date row's lead and the tournament's start day in the viewer's zone. */
export function dateButtonText(window: TournamentWindow, index: number, timeZone?: string): { lead: 'Latest' | 'Earlier'; day: string } {
  return { lead: index === 0 ? 'Latest' : 'Earlier', day: dayText(window.startsAtMs, timeZone) };
}

export const DATES_NOTE = 'Each tournament stays here for seven days.';

/** The end of a finished tournament's bout retention, in the viewer's clock format and zone with UTC beside it. */
export function keptUntilText(endsAtMs: number, clock: ClockMode, timeZone?: string): string {
  return `Bout replays are kept until ${timeWithUtc(endsAtMs + RULES_V1.retention.replayMs, clock, timeZone)}.`;
}

/** Time left: days, hours and minutes (rounded down); within the last hour, minutes and seconds (rounded up). */
export function countdownText(ms: number): string {
  if (!(ms > 0)) return 'now';
  if (ms < 3_600_000) {
    const seconds = Math.ceil(ms / 1000);
    return `${Math.floor(seconds / 60)} min ${seconds % 60} s`;
  }
  const minutes = Math.floor(ms / 60_000);
  const days = Math.floor(minutes / 1440), hours = Math.floor((minutes % 1440) / 60), rest = minutes % 60;
  return `${days ? `${days} d ` : ''}${hours} h ${rest} min`;
}

/** The fixed cutoff, the tournament's start (v1: 18:40 UTC), written in the form `clock` asks for: "6:40 PM UTC" or "18:40 UTC". */
export const cutoffUtc = (clock: ClockMode): string => utcClockText(RULES_V1.tournament.hourUtc, RULES_V1.tournament.minuteUtc, clock);
/**
 * The stamina tournament entry needs at the cutoff under `rules`. v1: the Arena activity and the tournament must both be affordable (Task 19
 * partition), the larger of the two. v2: a formed bracket is free (the tournament's own cost, 0); regular Arena keeps its cost.
 */
export function entryStamina(rules: Rules): number {
  const { arena, tournament } = rules.activityStamina;
  return hasV2Economy(rules) ? tournament : Math.max(arena, tournament);
}
const DAYS = ['Sundays', 'Mondays', 'Tuesdays', 'Wednesdays', 'Thursdays', 'Fridays', 'Saturdays'];

/**
 * The prize rule, the last entry rule (spec "Tournament prizes", word for word): the gold for 1st, 2nd and a semifinal place, by league
 * under v2 and the same in every league under v1, then the placement renown and each bout's renown. Every number is `rules`'s.
 */
export function prizeRule(rules: Rules): string {
  const gold = (league: LeagueId) => {
    const { winner, runnerUp, semifinal } = tournamentPlacements(rules, league);
    return `${winner.money} · ${runnerUp.money} · ${semifinal.money}`;
  };
  // Renown is the same in every league (pinned by test); the bout renown is the Arena's (domain tournamentOutcomes).
  const { winner, runnerUp, semifinal, other } = tournamentPlacements(rules, 'bronze');
  const renown = `${winner.renown}, ${runnerUp.renown}, ${semifinal.renown}, and ${other.renown} for the others, plus ${rules.arena.humanWinRenown} a won bout `
    + `and ${rules.arena.humanLossRenown} a lost one.`;
  if (!hasV2Economy(rules)) return `Gold prizes for 1st · 2nd · semifinal: ${gold('bronze')} in every league. Renown: ${renown}`;
  return `Gold prizes by league, for 1st · 2nd · semifinal: ${leaguesFor(rules).map(league => `${leagueName(league)} ${gold(league)}`).join(', ')}. Renown in every league: ${renown}`;
}

/**
 * Spec §8.2 entry rules, as the registration section states them, the cutoff in the form `clock` asks for, then the prize rule: seven
 * entries. Under v2 (Patch 1.6) the first says that tournament entry is free while regular Arena keeps its cost (the Schedule's own
 * sentence, `tournamentEntryText`), and the sixth that entry costs no stamina; the others are unchanged.
 */
export const entryRules = (clock: ClockMode, rules: Rules = RULES_V1): readonly string[] => [
  tournamentEntryText(rules) ?? `Entry needs automatic entry switched on, Arena scheduled for the evening (the tournament phase) and at least ${entryStamina(rules)} stamina at the cutoff, the tournament’s ${cutoffUtc(clock)} start.`,
  `Tournaments run on ${rules.tournament.utcWeekdays.map(d => DAYS[d]).join(' and ')} at ${cutoffUtc(clock)} for one 80-minute evening slot. Entry works without an open browser.`,
  // 2.0 (rules v3, the approved mockup): an Arena evening is three bouts.
  isRulesV3(rules) ? `With automatic entry off, an Arena evening stays a normal Arena evening of ${rules.arenaEvening.bouts} bouts.`
    : 'With automatic entry off, an Arena evening stays a normal Arena bout.',
  'A change made after a tournament’s cutoff applies from the next tournament.',
  `Each league holds its own bracket when at least ${rules.tournament.minimumEntrants} gladiators qualify; otherwise they fight ${isRulesV3(rules) ? `a regular Arena evening of ${rules.arenaEvening.bouts} bouts` : 'regular Arena'} that slot.`,
  `${hasV2Economy(rules) ? `Tournament entry costs ${entryStamina(rules)} stamina.` : 'The whole tournament costs stamina once.'} Every bout starts at full health, and an eliminated gladiator stays to spectate until the tournament ends.`,
  prizeRule(rules),
];

/** Which tournament a registration change made now applies to; during a tournament, the next one. */
export function registrationNote(displayNowMs: number, clock: ClockMode, timeZone?: string): { fixed: string | null; applies: string } {
  const next = timeWithUtc(nextTournament(displayNowMs).startsAtMs, clock, timeZone);
  return tournamentWindowAt(displayNowMs)
    ? { fixed: `Entries for the tournament running now were fixed at its ${cutoffUtc(clock)} cutoff.`, applies: `A change now applies from the next tournament, ${next}.` }
    : { fixed: null, applies: `A change now applies to the next tournament, ${next}, if it is saved before that cutoff.` };
}

/** The owner's evening choice, with a note when it is not Arena (no tournament entry). */
export function eveningText(choice: ActivityChoice): string {
  if (choice.kind === 'arena') return 'Arena';
  const name = choice.kind === 'expedition' ? `Expedition: ${CATALOG_V2.expeditions[choice.expeditionId]?.name ?? choice.expeditionId}`
    : choice.kind === 'training' ? 'Training' : 'Rest';
  return `${name} (not Arena)`;
}

const capital = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);
export const leagueName = (league: LeagueId) => capital(league);
const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;

export function statusText(status: TournamentStatus): string {
  switch (status) {
    case 'scheduled': return 'Scheduled';
    case 'active': return 'In progress';
    case 'processing': return 'Processing results';
    case 'completed': return 'Completed';
    default: return 'Not held: too few entrants';
  }
}

/** What the status means now. Never names a result. */
export function statusDetail(state: TournamentStageState, clock: ClockMode, timeZone?: string): string {
  switch (state.status) {
    case 'scheduled': return `Entrants and the bracket are published at the start, ${timeWithUtc(state.startsAtMs, clock, timeZone)}.`;
    case 'active': {
      const next = state.rounds.find(r => !r.due);
      return next ? `Next reveal: ${next.label}, ${timeWithUtc(next.revealAtMs, clock, timeZone)}.`
        : `Every round is revealed. Placements settle at minute 80, ${timeWithUtc(state.endsAtMs, clock, timeZone)}.`;
    }
    case 'processing': return !state.shape ? 'The bracket is not published yet. It appears here once the server records the entrants.'
      : state.displayNowMs >= state.endsAtMs ? 'Minute 80 has passed, but the placements are not published yet. Nothing is credited until the server records them.'
        : 'A round is due, but its results are not published yet. They appear as soon as they are revealed.';
    case 'completed': return 'Placements and rewards were credited at minute 80.';
    default: {
      const n = state.entrants.length;
      return n === 0 ? `No gladiator qualified in the ${leagueName(state.league)} league, so no bracket was held this slot.`
        : `Only ${plural(n, 'gladiator')} qualified in the ${leagueName(state.league)} league, so no bracket was held: ${n === 1 ? 'that entrant' : 'they'} fought regular Arena this slot (with an NPC opponent where needed).`;
    }
  }
}

export const shapeText = (shape: BracketShape) => `${shape.size}-slot bracket · ${plural(shape.rounds, 'round')} · ${plural(shape.byes, 'bye')}`;

/** A round's headline: one "Result preparing" until its results show. */
export function roundStatus(round: TournamentRoundState): string {
  if (!round.due || round.delayed) return 'Result preparing';
  return round.bouts.some(b => b.status === 'fighting') ? 'Bouts in progress' : 'Results revealed';
}
export function roundNote(round: TournamentRoundState, clock: ClockMode, timeZone?: string): string | null {
  if (!round.due) return `Revealed at ${timeWithUtc(round.revealAtMs, clock, timeZone)}.`;
  if (round.delayed) return `These results were due at ${timeWithUtc(round.revealAtMs, clock, timeZone)} but are not published yet. They appear here as soon as they are revealed.`;
  return null;
}

/** How the logged winner won, from its fight summary (no log needed). The winner is always the logged winnerId. */
export function victoryText(bout: TournamentBoutState): string | null {
  const fight = bout.fight;
  if (!fight || bout.status !== 'decided') return null;
  if (fight.victoryReason === 'tie-break') return fight.tieBreakReason === 'simultaneous-defeat' ? 'Both fell at 0 HP; a seeded tie-break decided it.' : 'Time ran out with equal health; a seeded tie-break decided it.';
  if (fight.victoryReason === 'health-fraction') return 'Time ran out; the winner kept the larger share of health.';
  const loser = bout.sides.find(s => s?.gladiatorId === bout.loserId);
  return loser ? `${loser.name} was defeated.` : null;
}

export function roleText(entrant: TournamentEntrantState, state: TournamentStageState): string {
  const label = (round: number) => state.rounds.find(r => r.round === round)?.label ?? `Round ${round}`;
  switch (entrant.role) {
    case 'waiting': return 'Waiting';
    case 'fighting': return 'Fighting';
    case 'spectating': return `Eliminated in the ${label(entrant.eliminatedInRound!)} · spectating`;
    case 'champion': return 'Champion';
    default: return 'Regular Arena';
  }
}

export function ordinal(n: number): string {
  const tens = n % 100;
  const suffix = tens >= 11 && tens <= 13 ? 'th' : n % 10 === 1 ? 'st' : n % 10 === 2 ? 'nd' : n % 10 === 3 ? 'rd' : 'th';
  return `${n}${suffix}`;
}

/** The viewer's own credited placement rewards (gold and renown only; a tournament grants nothing else). */
export function creditedText(summary: ActivitySummary): string {
  const parts = [summary.rewards.money ? `+${summary.rewards.money} gold` : null, summary.rewards.renown ? `+${summary.rewards.renown} renown` : null].filter(Boolean);
  return parts.length ? parts.join(', ') : 'nothing';
}

/** The viewer's own place in the tournament now, or null without a bracket. */
export function viewerText(state: TournamentStageState, hasViewer: boolean, clock: ClockMode, timeZone?: string): string | null {
  if (!state.shape || !hasViewer) return null;
  const me = state.viewer.entrant;
  if (!me) return 'You are not entered in this tournament.';
  const label = (round: number) => state.rounds.find(r => r.round === round)?.label ?? `Round ${round}`;
  switch (me.role) {
    case 'fighting': return 'Your bout is being fought now.';
    case 'spectating': {
      const eliminated = `You were eliminated in the ${label(me.eliminatedInRound!)}.`;
      return state.displayNowMs >= state.endsAtMs ? eliminated
        : `${eliminated} You stay in the tournament as a spectator until it ends at ${timeWithUtc(state.endsAtMs, clock, timeZone)}; this slot has no other activity for you.`;
    }
    case 'champion': return 'You are the champion of this tournament!';
    default: {
      const due = state.rounds.filter(r => r.due);
      if (!due.length) {
        // A bye is public from the start: its receiver's first bout comes a round later.
        const bye = state.rounds[0].bouts.some(b => b.status === 'bye' && b.winnerId === me.gladiatorId);
        return bye ? `You are entered with a bye in the ${state.rounds[0].label}. Your first bout is revealed at ${timeWithUtc(state.rounds[1].revealAtMs, clock, timeZone)}.`
          : `You are entered. Your first bout is revealed at ${timeWithUtc(state.rounds[0].revealAtMs, clock, timeZone)}.`;
      }
      // "You advance" only after a shown win or bye in every due round; the first due round without one holds the
      // viewer's unpublished (delayed) result. A waiting entrant has lost no shown bout.
      const open = due.find(r => !r.bouts.some(b => (b.status === 'decided' || b.status === 'bye') && b.winnerId === me.gladiatorId));
      if (open) return `Your ${open.label} result is not published yet. It appears here as soon as it is revealed.`;
      // A shown win in every round, the final included, makes the viewer the champion (above), so a round is still to come.
      const next = state.rounds.find(r => !r.due)!;
      return `You advance. Your next bout is revealed at ${timeWithUtc(next.revealAtMs, clock, timeZone)}.`;
    }
  }
}
