// The words of a v3 season's move down (2.0 balance Task 16 and its fix round 1; the approved mockup's "Season end: moved down" and "Final
// standings" states, worded per the controller's rulings: only regular Arena bouts against players count, a promoted gladiator is safe that
// season and the next, the way back climbs one league a lift). Every number is RULES_V3.leagueDemotion's (and seasons'), never typed here.
import type { LeagueId } from '@contracts/commands';
import { isRulesV3 } from '@domain/rules';
import { RULES_V3 } from '@domain/rules-v3';
import type { Rules } from '@domain/types';
import type { DemotionNotice } from '../../lib/api/reads';
import { seasonName } from './season-text';

const capital = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);
const percent = (share: number) => `${Math.round(share * 100)}%`;
/** "at least half of them won", from the return win rate (another rate: "at least 55% of them won"). */
export const wonShare = (rate: number) => (rate === 0.5 ? 'at least half of them won' : `at least ${percent(rate)} of them won`);
/** "this season or the last", from the full seasons a promotion is safe after its own (more: "this season or the 2 before it"). */
export const safeSeasons = (seasons: number) => (seasons === 1 ? 'this season or the last' : `this season or the ${seasons} before it`);

/**
 * How leagues work's move-down paragraph under rules v3 (shown only for a season opened under v3; fix round 1, review Minor 2): "At a
 * season’s end, in a league with at least 20 active gladiators, the lowest 10% by win rate among those with 60 or more regular Arena bouts
 * against players move down one league; tournament bouts do not count. Bronze never drops, and a gladiator promoted this season or the last
 * is safe. To climb back: a later season with 60 such bouts, at least half of them won, lifts you one league."
 */
export function moveDownRule(rules: Rules = RULES_V3): string | null {
  if (!isRulesV3(rules)) return null;
  const d = rules.leagueDemotion;
  return `At a season’s end, in a league with at least ${d.minimumLeagueSize} active gladiators, the lowest ${percent(d.bottomShare)} by win rate among `
    + `those with ${d.minimumBouts} or more regular Arena bouts against players move down one league; tournament bouts do not count. Bronze never `
    + `drops, and a gladiator promoted ${safeSeasons(d.safeFullSeasons)} is safe. To climb back: a later season with ${d.minimumBouts} such bouts, `
    + `${wonShare(d.returnWinRate)}, lifts you one league.`;
}

/**
 * The final standings' footnote under a league that moved gladiators down (the approved mockup's, worded as the rule): "↓ Bronze: among the
 * lowest 10% by win rate of this league’s gladiators with 60 or more regular Arena bouts against players. They fight one league lower from
 * the next season; a gladiator promoted this season or the last is safe."
 */
export function moveDownFootnote(toLeague: LeagueId, rules: Rules = RULES_V3): string | null {
  if (!isRulesV3(rules)) return null;
  const d = rules.leagueDemotion;
  return `↓ ${capital(toLeague)}: among the lowest ${percent(d.bottomShare)} by win rate of this league’s gladiators with ${d.minimumBouts} or more `
    + `regular Arena bouts against players. They fight one league lower from the next season; a gladiator promoted ${safeSeasons(d.safeFullSeasons)} is safe.`;
}

/** A row's mark in the final standings: "↓ Bronze" (the badge drawn before the name). */
export const moveDownMark = (toLeague: LeagueId) => `↓ ${capital(toLeague)}`;

/** The season-end notice's words (the approved mockup's "Season end: moved down" state; the controller's fix-round texts). */
export type DemotionNoticeText = { title: string; rate: string; next: string; climb: string };
/**
 * "Season 2 ended: you move down to Bronze"; "Your Silver win rate was among the league’s lowest 10%: 22 wins in 64 Arena bouts against players (34%).";
 * "From Season 3 you fight in the Bronze league. Gold, gear, renown, titles and season prizes stay."; "To climb back to Silver: a full
 * season with at least 60 Arena bouts against players, half of them won." Every number from the notice and the rules.
 */
export function demotionNoticeText(notice: DemotionNotice, rules: Rules = RULES_V3): DemotionNoticeText {
  const d = isRulesV3(rules) ? rules.leagueDemotion : RULES_V3.leagueDemotion;
  const [from, to] = [capital(notice.fromLeague), capital(notice.toLeague)];
  const share = notice.bouts > 0 ? Math.round(notice.wins / notice.bouts * 100) : 0;
  const half = d.returnWinRate === 0.5 ? 'half of them won' : `${percent(d.returnWinRate)} of them won`;
  return {
    title: `${seasonName(notice.seasonId)} ended: you move down to ${to}`,
    rate: `Your ${from} win rate was among the league’s lowest ${percent(d.bottomShare)}: ${notice.wins} wins in ${notice.bouts} Arena bouts against players (${share}%).`,
    next: `From ${seasonName(String(Number(notice.seasonId) + 1))} you fight in the ${to} league. Gold, gear, renown, titles and season prizes stay.`,
    climb: `To climb back to ${from}: a full season with at least ${d.minimumBouts} Arena bouts against players, ${half}.`,
  };
}

/**
 * The notice to show, if any: under rules v3, the owner's newest demotion while its gladiator still fights in the league it moved down to,
 * during the season after the close (a gladiator that climbed back, or a later season, gets none).
 */
export function demotionToShow(notices: readonly DemotionNotice[], ownLeague: LeagueId | null, nowMs: number, rules: Rules): DemotionNotice | null {
  if (!isRulesV3(rules) || ownLeague === null) return null;
  const newest = [...notices].sort((p, q) => Number(q.seasonId) - Number(p.seasonId))[0];
  return newest && newest.toLeague === ownLeague && nowMs < newest.demotedAtMs + rules.seasons.durationMs ? newest : null;
}
