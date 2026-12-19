// The words of My bouts in 📜 Results (Arena replays spec 1, the approved mockup's rows): a row's badge, name, tag, sub-lines and
// button, the day groups, the tab's count and the empty states. Pure: no clock, React or storage. Every time of day goes through the
// shared formatter (`src/lib/time-format.ts`) in the form the device's clock setting asks for. Whether a replay is kept is decided by
// the server's time (the shared display clock), never the device's: a row turns into a dimmed "replay no longer kept" row the moment
// the clock passes its expiry, and from then on never names its opponent, as the read never does for an expired replay.
// The replay viewer's words (Arena replays spec 2, Task 5) are here too: its eyebrow, chapter names, end card and buttons.
import type { LeagueId } from '@contracts/commands';
import type { ActivitySummary, BattleLog, RevealedStage } from '@contracts/events';
import type { ClockMode } from '../../lib/clock-setting';
import type { BoutFilter, MyBout, MyEveningBout } from '../../lib/api/reads';
import { replayKept } from '../../lib/replay-retention';
import { calendarDays, dayText, timeOfDay } from '../../lib/time-format';
import { tournamentRound } from '../../lib/tournament-id';
import type { QueueEntries } from './bout-queue';

export type BoutRowText = {
  kept: boolean;
  badge: { letter: 'W' | 'L'; name: 'Won' | 'Lost' } | null;
  name: string;
  tag: 'NPC' | 'BOT' | 'TOURNAMENT' | null;
  sub: { wide: string; narrow: string };
  action: '▶ Watch' | 'Result' | null;
  label: string;
};

const SEP = ' · ';
/** The kind word a sub-line starts with when no round names it; a phone leaves it out (the mockup's phone rows). */
const KIND_WORD: Record<MyBout['kind'], string> = { arena: 'Arena', tournament: 'Tournament' };
/** A row whose opponent is not named: the bout's kind. */
const GENERIC_NAME: Record<MyBout['kind'], string> = { arena: 'Arena bout', tournament: 'Tournament bout' };

/** A rating change as the notifications write it: "Rating +14", "Rating −13" (U+2212). */
export function ratingText(delta: number): string {
  return `Rating ${delta < 0 ? '−' : '+'}${Math.abs(delta)}`;
}

/**
 * Whether a bout's replay is kept: by the server's time once the display clock has it; until then by what its summary says, so a
 * row shows in its kept form (with no button) rather than calling a kept replay gone.
 */
function keptAt(bout: MyBout, nowMs: number | null): boolean {
  return nowMs === null ? bout.replayExpiry.state === 'available' : replayKept(bout.replayExpiry, nowMs);
}

/**
 * One row of My bouts. Kept: "vs Varro" (an NPC tag, or TOURNAMENT), the sub-line "Arena · 3:00 AM · +10 renown · Rating +14" (zero
 * parts left out; a tie-break after the time; a tournament's round instead of the kind) and ▶ Watch. Gone: "Arena bout", dimmed, "3:00 AM
 * · replay no longer kept" and Result. The narrow sub-line (a phone) leaves out a leading "Arena" or "Tournament". Until the server's
 * time is known (`nowMs` null) a row offers no button. The button's name is unique in the list: "Watch: vs Varro, Sat 10 Oct, 3:00 AM".
 */
export function boutRow(bout: MyBout, nowMs: number | null, clock: ClockMode, timeZone?: string): BoutRowText {
  const kept = keptAt(bout, nowMs);
  const time = timeOfDay(bout.foughtAtMs, clock, timeZone);
  const badge = bout.result === 'victory' ? { letter: 'W', name: 'Won' } as const : bout.result === 'defeat' ? { letter: 'L', name: 'Lost' } as const : null;
  const opponent = kept ? bout.opponent : null;
  const name = opponent ? `vs ${opponent.name}` : GENERIC_NAME[bout.kind];
  const unranked = bout.kind === 'arena' && bout.arenaMode === 'unranked';
  const tag = !opponent ? null : bout.kind === 'tournament' ? 'TOURNAMENT'
    : unranked && opponent.botTeam === 'ludus-nimbus' ? 'BOT' : opponent.npc ? 'NPC' : null;
  let sub: BoutRowText['sub'];
  if (kept) {
    const lead = unranked ? 'Unranked Arena' : bout.kind === 'tournament' && bout.round ? bout.round : KIND_WORD[bout.kind];
    const details = [
      time,
      bout.tieBreak ? (bout.result === 'defeat' ? 'lost on a tie-break' : 'won on a tie-break') : '',
      bout.renown > 0 ? `+${bout.renown} renown` : '',
      unranked ? 'Rating unchanged' : bout.ratingDelta ? ratingText(bout.ratingDelta) : '',
    ].filter(Boolean);
    const narrow = lead === KIND_WORD[bout.kind] ? details : [lead, ...details];
    sub = { wide: [lead, ...details].join(SEP), narrow: narrow.join(SEP) };
  } else {
    const gone = [time, 'replay no longer kept'].filter(Boolean).join(SEP);
    sub = { wide: gone, narrow: gone };
  }
  const action = nowMs === null ? null : kept ? '▶ Watch' : 'Result';
  const when = [dayText(bout.foughtAtMs, timeZone), time].filter(Boolean).join(', ');
  return { kept, badge, name, tag, sub, action, label: `${kept ? 'Watch' : 'Result'}: ${name}${when ? `, ${when}` : ''}` };
}

// ------------------------------------------------------------------ a v3 Arena evening (2.0): three bouts in one row of the list

/** An evening's name where it is one row (the Arena card's older evenings). */
const EVENING_NAME = 'Arena evening';
/** "bout 2 of 3" (a phone and the Arena card start it with a capital). */
const boutOf = (round: number, of: number, capital = false) => `${capital ? 'Bout' : 'bout'} ${round} of ${of}`;

/**
 * One bout of a v3 Arena evening (2.0; the approved mockup's rows), under the evening's line: "vs Varro" (NPC or BOT tag), the sub-line
 * "Arena · bout 1 of 3 · +5 renown · Rating +6" (phone "Bout 1 of 3 · +5 renown · Rating +6"; a bot's "Unranked Arena · bout 2 of 3 · +1
 * renown · Rating unchanged"), and ▶ Watch, which opens that bout. A replay that is gone: "Arena bout", "Arena · bout 1 of 3 · replay no
 * longer kept" and Result, as a run's row. Its button's name is unique: "Watch: vs Varro, bout 1 of 3, Sat 10 Oct, 2:40 AM".
 */
export function eveningBoutRow(bout: MyBout, evening: MyEveningBout, nowMs: number | null, clock: ClockMode, timeZone?: string): BoutRowText {
  const kept = keptAt(bout, nowMs), of = bout.evening?.bouts.length ?? 3;
  const badge = evening.result === 'victory' ? { letter: 'W', name: 'Won' } as const : { letter: 'L', name: 'Lost' } as const;
  const opponent = kept ? evening.opponent : null;
  const name = opponent ? `vs ${opponent.name}` : GENERIC_NAME.arena;
  const bot = evening.kind === 'bot';
  const tag = !opponent ? null : bot && opponent.botTeam === 'ludus-nimbus' ? 'BOT' : opponent.npc ? 'NPC' : null;
  let sub: BoutRowText['sub'];
  if (kept) {
    const details = [
      evening.tieBreak ? (evening.result === 'defeat' ? 'lost on a tie-break' : 'won on a tie-break') : '',
      evening.renown > 0 ? `+${evening.renown} renown` : '',
      bot ? 'Rating unchanged' : evening.ratingDelta ? ratingText(evening.ratingDelta) : '',
    ].filter(Boolean);
    const lead = bot ? 'Unranked Arena' : KIND_WORD.arena;
    sub = { wide: [lead, boutOf(evening.round, of), ...details].join(SEP), narrow: [...(bot ? [lead, boutOf(evening.round, of)] : [boutOf(evening.round, of, true)]), ...details].join(SEP) };
  } else {
    sub = { wide: [KIND_WORD.arena, boutOf(evening.round, of), 'replay no longer kept'].join(SEP), narrow: [boutOf(evening.round, of, true), 'replay no longer kept'].join(SEP) };
  }
  const action = nowMs === null ? null : kept ? '▶ Watch' : 'Result';
  const when = [dayText(bout.foughtAtMs, timeZone), timeOfDay(bout.foughtAtMs, clock, timeZone)].filter(Boolean).join(', ');
  return { kept, badge, name, tag, sub, action, label: `${kept ? 'Watch' : 'Result'}: ${name}, ${boutOf(evening.round, of)}${when ? `, ${when}` : ''}` };
}

/**
 * An evening's bouts won and its line's parts: "3 bouts · 2 won · +8 renown · Rating +1" (no renown or rating part when there is none).
 * `ratings` (the Arena card's total) adds the ratings before and after it, "Rating +1 (1015 → 1016)", when the evening carries the first.
 */
function eveningParts(bout: MyBout, ratings = false): { won: number; of: number; parts: string[] } {
  const bouts = bout.evening?.bouts ?? [], won = bouts.filter(one => one.result === 'victory').length;
  const rating = !bout.ratingDelta ? '' : ratings && bout.ratingBefore !== undefined
    ? `${ratingText(bout.ratingDelta)} (${bout.ratingBefore} → ${bout.ratingBefore + bout.ratingDelta})` : ratingText(bout.ratingDelta);
  return { won, of: bouts.length, parts: [bout.renown > 0 ? `+${bout.renown} renown` : '', rating].filter(Boolean) };
}

/** The bouts of an evening a chip shows (the approved mockup: "Won and Lost filter bouts"): every bout under All, the matching ones else. */
export function eveningBoutsShown(bout: MyBout, filter: BoutFilter): MyEveningBout[] {
  const bouts = bout.evening?.bouts ?? [];
  return filter === 'all' ? bouts : bouts.filter(one => one.result === (filter === 'won' ? 'victory' : 'defeat'));
}

/** My bouts' line over a v3 evening's bouts (the approved mockup): "Arena evening · 2:40 AM" and "3 bouts · 2 won · +8 renown · Rating +1". */
export function eveningLine(bout: MyBout, clock: ClockMode, timeZone?: string): { title: string; detail: string } {
  const { won, of, parts } = eveningParts(bout), time = timeOfDay(bout.foughtAtMs, clock, timeZone);
  return { title: ['Arena evening', time].filter(Boolean).join(SEP), detail: [`${of} bouts`, `${won} won`, ...parts].join(SEP) };
}

/**
 * The Arena card's last evening (the approved mockup): its eyebrow "YOUR LAST EVENING · TODAY, 2:40 AM", its bouts ("Bout 1 of 3 · +5 renown ·
 * Rating +6" on every width, under My bouts' retention and identity rules), and its total "Evening: 2 of 3 won · +8 renown · Rating +1".
 */
export function recentEvening(bout: MyBout, nowMs: number | null, clock: ClockMode, timeZone?: string): { eyebrow: string; rows: BoutRowText[]; total: string } {
  const day = dayText(bout.foughtAtMs, timeZone), days = nowMs === null ? null : calendarDays(bout.foughtAtMs, nowMs, timeZone);
  const relative = days === 0 ? 'Today' : days !== null && days > 0 && days <= 6 ? day.split(' ')[0] : day;
  const when = [relative, timeOfDay(bout.foughtAtMs, clock, timeZone)].filter(Boolean).join(', ');
  const rows = (bout.evening?.bouts ?? []).map(evening => {
    const row = eveningBoutRow(bout, evening, nowMs, clock, timeZone);
    return { ...row, sub: { wide: row.sub.narrow, narrow: row.sub.narrow } };
  });
  const { won, of, parts } = eveningParts(bout, true);
  return { eyebrow: ['YOUR LAST EVENING', when.toUpperCase()].filter(Boolean).join(SEP), rows, total: [`Evening: ${won} of ${of} won`, ...parts].join(SEP) };
}

/**
 * The Arena menu's relative day, time and one detail, with My bouts' retention and identity rules. A v3 evening listed there (an older
 * evening under a newer tournament run; fix round 1, review Important 2) is "Arena evening", with its line: "Today, 2:40 AM · 3 bouts ·
 * 2 won · +8 renown · Rating +1"; its Watch opens its first bout.
 */
export function recentRow(bout: MyBout, nowMs: number | null, clock: ClockMode, timeZone?: string): BoutRowText {
  const row = boutRow(bout, nowMs, clock, timeZone);
  const day = dayText(bout.foughtAtMs, timeZone);
  const days = nowMs === null ? null : calendarDays(bout.foughtAtMs, nowMs, timeZone);
  const relative = days === 0 ? 'Today' : days !== null && days > 0 && days <= 6 ? day.split(' ')[0] : day;
  const when = [relative, timeOfDay(bout.foughtAtMs, clock, timeZone)].filter(Boolean).join(', ');
  if (bout.evening) {
    const sub = [when, row.kept ? eveningLine(bout, clock, timeZone).detail : 'replay no longer kept'].filter(Boolean).join(SEP);
    const stamp = [dayText(bout.foughtAtMs, timeZone), timeOfDay(bout.foughtAtMs, clock, timeZone)].filter(Boolean).join(', ');
    return { ...row, name: EVENING_NAME, tag: null, sub: { wide: sub, narrow: sub }, label: `${row.kept ? 'Watch' : 'Result'}: ${EVENING_NAME}${stamp ? `, ${stamp}` : ''}` };
  }
  if (row.kept && bout.arenaMode === 'unranked') {
    const sub = ['Unranked Arena', when, bout.renown > 0 ? `+${bout.renown} renown` : '', 'Rating unchanged'].filter(Boolean).join(SEP);
    return { ...row, sub: { wide: sub, narrow: sub } };
  }
  const detail = !row.kept ? 'replay no longer kept' : bout.ratingDelta ? ratingText(bout.ratingDelta)
    : bout.tieBreak ? (bout.result === 'defeat' ? 'lost on a tie-break' : 'won on a tie-break') : bout.renown > 0 ? `+${bout.renown} renown` : '';
  return { ...row, sub: { wide: [when, detail].filter(Boolean).join(SEP), narrow: [when, row.kept && bout.tieBreak && !bout.ratingDelta ? 'tie-break' : detail].filter(Boolean).join(SEP) } };
}

/**
 * The bouts by the day they were fought, in the viewer's time zone (or `timeZone`, for tests), in the list's order (newest first):
 * "TODAY · SAT 10 OCT" for the display clock's day, "FRI 9 OCT" for another. A `nowMs` that is not a time (the server's time not known
 * yet) calls no day today.
 */
export function dayGroups(bouts: readonly MyBout[], nowMs: number, timeZone?: string): { label: string; bouts: MyBout[] }[] {
  const today = dayText(nowMs, timeZone);
  const groups = new Map<string, MyBout[]>();
  for (const bout of bouts) {
    const day = dayText(bout.foughtAtMs, timeZone);
    const group = groups.get(day);
    if (group) group.push(bout);
    else groups.set(day, [bout]);
  }
  return [...groups].map(([day, list]) => ({ label: `${day !== '' && day === today ? 'TODAY · ' : ''}${day.toUpperCase()}`, bouts: list }));
}

/**
 * The tab's count: the kept replays among `bouts` with no watched mark on this device. A v3 evening counts once (fix round 1, the
 * controller's ruling: watched stays per evening, so the count matches the dots).
 */
export function unwatchedCount(bouts: readonly MyBout[], watched: ReadonlySet<string>, nowMs: number | null): number {
  return bouts.filter(bout => keptAt(bout, nowMs) && !watched.has(bout.activityId)).length;
}

const EMPTY: Record<BoutFilter, string> = {
  all: 'No bouts yet. Your Arena and tournament bouts show here with their replays.',
  won: 'No won bouts yet.',
  lost: 'No lost bouts yet.',
};
/** What an empty list says, for its chip. */
export const emptyText = (filter: BoutFilter): string => EMPTY[filter];

// ------------------------------------------------------------------ the replay viewer (Task 5)

/** The Result card's line before the fight ends, on every width. */
export const RESULT_HINT = 'The result appears when the fight ends, or now with ⚑ Result.';

/**
 * The viewer's eyebrow: the kind and when the bout was fought, never the server's stage label, which names the outcome ("Bout:
 * victory"; plan Review Focus 4). An Arena bout: "ARENA · SAT 10 OCT, 3:00 AM" (phone "ARENA · SAT 3:00 AM"), against an NPC "· NPC
 * OPPONENT" (phone "· NPC"), at the stage's start (minute 60, its reveal). A tournament's bout, known by its round in the label or a
 * bracket's league: "TOURNAMENT · BRONZE · FINAL", or "TOURNAMENT · FINAL" for a run whose timeline carries no league. An
 * expedition's encounter keeps today's "Expedition · Encounter 1: Dire Wolf" (it holds no result).
 */
export function boutEyebrow(stage: RevealedStage, options: { npc: boolean; league: LeagueId | null; compact: boolean; unranked?: boolean }, clock: ClockMode, timeZone?: string): string {
  // A v3 evening's bout (2.0): "ARENA · BOUT 1 OF 3 · SAT 10 OCT, 2:40 AM", from its round in the stage label, never its outcome.
  const evening = eveningRound(stage);
  if (stage.kind === 'encounter') return `Expedition${SEP}${stage.label}`;
  // The bracket supplies a safe round label rather than the run's outcome-bearing stage label.
  const bracketRound = /^Tournament · (Final|Semifinals?|Quarterfinals?|Round [1-9]\d{0,2})$/.exec(stage.label)?.[1];
  const round = tournamentRound(stage.label) ?? bracketRound?.replace(/finals$/, 'final') ?? null;
  if (round !== null || options.league !== null) return ['TOURNAMENT', options.league ?? '', round ?? ''].filter(Boolean).join(SEP).toUpperCase();
  const day = dayText(stage.startedAtMs, timeZone);
  const time = timeOfDay(stage.startedAtMs, clock, timeZone);
  const when = options.compact ? [day.split(' ')[0], time].filter(Boolean).join(' ') : [day, time].filter(Boolean).join(', ');
  return ['ARENA', options.unranked ? 'Unranked' : '', evening ?? '', when, options.npc ? (options.compact ? 'NPC' : 'NPC OPPONENT') : ''].filter(Boolean).join(SEP).toUpperCase();
}

/** A v3 evening's bout stage (2.0, "Bout 2 of 3: victory"): "Bout 2 of 3", or null for any other stage. */
export function eveningRound(stage: Pick<RevealedStage, 'kind' | 'label'>): string | null {
  const match = stage.kind === 'bout' ? /^Bout ([1-3]) of ([1-3]):/.exec(stage.label) : null;
  return match ? `Bout ${match[1]} of ${match[2]}` : null;
}

/** One round on a tournament run's gold band (Patch 1.9 Task 27): played before the one shown, the one shown, or still to come. */
export type RoundPip = { label: string; state: 'done' | 'current' | 'later' };
/**
 * A tournament run's round chapters ("Quarterfinal", "Semifinal", "Final") as the gold band's pips, the shown one current and those before it
 * done. None for a bracket's chapters ("QF 1", "SF 2"…), which name bouts rather than the viewer's rounds, nor for a single bout.
 */
export function roundPips(labels: readonly string[], current: number): RoundPip[] {
  if (labels.length < 2 || !labels.every(label => /^(Final|Semifinal|Quarterfinal|Round [1-9]\d{0,2})$/.test(label))) return [];
  return labels.map((label, i) => ({ label, state: i < current ? 'done' : i === current ? 'current' : 'later' }));
}

/** A chapter's name on the bar: a tournament run's round ("Quarterfinal"), an expedition encounter's label, a v3 evening's "Bout 2 of 3", else "Bout". */
export function chapterLabel(stage: RevealedStage): string {
  return tournamentRound(stage.label) ?? (stage.kind === 'encounter' ? stage.label : eveningRound(stage) ?? 'Bout');
}

/**
 * The end card's verdict and reason, from the revealed log: "Aster wins", "Varro is defeated."; a simultaneous tie-break "Both fell at
 * the same moment; a seeded tie-break chose Aster."; the time-out endings "Time ran out and Aster kept more health." and "Time ran out
 * with equal health; a seeded tie-break chose Aster." A phone says either tie-break as "A tie-break chose Aster."
 */
export function verdictText(log: BattleLog, compact: boolean): { verdict: string; reason: string } {
  const winner = log.participants.find(p => p.id === log.winnerId) ?? log.participants[0];
  const loser = log.participants.find(p => p.id !== winner.id) ?? log.participants[1];
  const reason = log.victoryReason === 'defeat' ? `${loser.name} is defeated.`
    : log.victoryReason === 'health-fraction' ? `Time ran out and ${winner.name} kept more health.`
      : compact ? `A tie-break chose ${winner.name}.`
        : log.tieBreakReason === 'simultaneous-defeat' ? `Both fell at the same moment; a seeded tie-break chose ${winner.name}.`
          : `Time ran out with equal health; a seeded tie-break chose ${winner.name}.`;
  return { verdict: `${winner.name} wins`, reason };
}

/**
 * The end card's chips: the fighter's credited rewards ("+10 renown", "+100 gold", "Rating +14" or "NPC: no rating change"; zero parts
 * left out), or before settlement "Rewards are credited when the bout settles" ("…when the tournament settles" for a run). A spectator
 * sees none; a tournament run shows them on its last chapter only. An expedition's rewards are the whole trip's, which the Result card
 * below lists, so its end card shows none.
 */
export function rewardChips(summary: ActivitySummary | null,
  options: { fighter: boolean; npc: boolean; unranked?: boolean; kind: 'arena' | 'tournament' | 'expedition'; last: boolean }): string[] {
  if (!options.fighter || !options.last || options.kind === 'expedition') return [];
  if (!summary) return [`Rewards are credited when the ${options.kind === 'tournament' ? 'tournament' : 'bout'} settles`];
  const { renown, money } = summary.rewards;
  return [
    renown > 0 ? `+${renown} renown` : '',
    money > 0 ? `+${money} gold` : '',
    options.unranked ? 'Rating unchanged' : options.npc ? 'NPC: no rating change' : summary.ratingDelta ? ratingText(summary.ratingDelta) : '',
  ].filter(Boolean);
}

/** The end card's step to the next bout: "▶ Next bout · vs Cassia" (phone "▶ Next · vs Cassia"), "▶ Next bout" with no known opponent. */
export function nextLabel(opponent: string | null, compact: boolean): string {
  return `${compact ? '▶ Next' : '▶ Next bout'}${opponent ? `${SEP}vs ${opponent}` : ''}`;
}

/** The end card's replay button: "↺ Watch again" (phone "↺ Again"). */
export function againLabel(compact: boolean): string {
  return compact ? '↺ Again' : '↺ Watch again';
}

// ------------------------------------------------------------------ a practice fight in the viewer (Patch 1.9 Task 18)

/** A practice fight's eyebrow: what it is and under which rules it ran (Arena unless it ran under Adventure rules), never a time (it was fought just now and is kept nowhere). */
export function practiceEyebrow(kind: 'dummy' | 'spar', context: 'arena' | 'adventure' = 'arena'): string {
  return `PRACTICE${SEP}${kind === 'dummy' ? 'TRAINING DUMMY' : 'SPAR A COPY'}${SEP}${context === 'adventure' ? 'ADVENTURE' : 'ARENA'} RULES`;
}
/** The tag beside a practice fight's title, in the fixture banner's amber (which already means "not saved"). */
export const PRACTICE_TAG = 'Practice — not saved';
/** The end card's eyebrow for a practice fight. */
export const PRACTICE_RESULT = `RESULT${SEP}PRACTICE`;
/** The end card's one chip for a practice fight, where an Arena bout shows its rewards. */
export const PRACTICE_CHIP = `No rewards${SEP}no rating${SEP}not saved`;
/** The end card's roll of a new practice fight with the same builds. */
export const FIGHT_AGAIN = '⚔ Fight again';
/** The Result card's line for a practice fight, where an Arena bout says its rewards and how long its replay is kept. */
export const PRACTICE_NOTE = 'Practice fights give no rewards and change nothing. Close this and the fight is gone.';

/**
 * The position among the loaded kept replays' bouts, with + while another page exists. A v3 evening counts each of its bouts, and its
 * `chapter` (the bout shown) is the position inside it (fix round 1, review Important 2: bout 2 of an evening never reads "Bout 1 of 6").
 */
export function counterText(queue: QueueEntries, chapter = 0): { wide: string; narrow: string } {
  const size = (row: MyBout) => row.evening?.bouts.length ?? 1;
  const before = queue.entries.slice(0, queue.index).reduce((sum, row) => sum + size(row), 0);
  const current = queue.entries[queue.index];
  const at = before + (current?.evening ? Math.min(Math.max(0, chapter), size(current) - 1) : 0) + 1;
  const total = `${queue.entries.reduce((sum, row) => sum + size(row), 0)}${queue.more ? '+' : ''}`;
  return { wide: `Bout ${at} of ${total} in My bouts`, narrow: `${at} / ${total}` };
}

/** Up next comes from the next chapter's revealed log or the next kept row, through the shared clock formatter. */
export function upNextText(next: { a: string; b: string | null; kind: 'arena' | 'tournament'; foughtAtMs: number }
  | { a: string; b: string; chapter: string }, clock: ClockMode, timeZone?: string): { wide: string; narrow: string } {
  const names = next.b ? `${next.a} vs ${next.b}` : next.a;
  // A v3 evening's next bout (the approved mockup): "Bout 2 of 3 · Aster vs Cassia · the same evening".
  if ('chapter' in next && /^Bout [1-3] of [1-3]$/.test(next.chapter)) {
    const text = [next.chapter, names, 'the same evening'].join(SEP);
    return { wide: text, narrow: text };
  }
  if ('chapter' in next) return { wide: `${names}${SEP}${next.chapter}`, narrow: `${names}${SEP}${next.chapter}` };
  const day = dayText(next.foughtAtMs, timeZone);
  const time = timeOfDay(next.foughtAtMs, clock, timeZone);
  return { wide: `${names}${SEP}${KIND_WORD[next.kind]}${SEP}${day}, ${time}`, narrow: `${names}${SEP}${day.split(' ')[0]} ${time}` };
}

/** Short, outcome-free names for the bracket's canonical round/position chapters. */
export function bracketChapter(roundLabel: string, position: number, boutsInRound: number): string {
  if (/^final$/i.test(roundLabel) && boutsInRound === 1) return 'Final';
  if (/^semifinals?$/i.test(roundLabel)) return `SF ${position + 1}`;
  if (/^quarterfinals?$/i.test(roundLabel)) return `QF ${position + 1}`;
  return `${roundLabel.replace(/^Round\s+/i, 'R')} · ${position + 1}`;
}
