import { isRulesV3 } from './rules.ts';
import type { LeagueId } from '../contracts/commands.ts';
import type { Rules } from './types.ts';

/** Engine-free league order, shared with client selectors and retained-season prize text. */
export const LEAGUES = Object.freeze(['bronze', 'silver', 'gold', 'champion'] as const);
const V3_LEAGUES: readonly LeagueId[] = Object.freeze(['bronze', 'silver', 'gold', 'platinum', 'diamond', 'champion']);
export function leaguesFor(rules: Rules): readonly LeagueId[] {
  return isRulesV3(rules) ? V3_LEAGUES : LEAGUES;
}
