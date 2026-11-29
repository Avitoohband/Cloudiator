import type { ApiErrorCode } from '@contracts/commands';
import type { DatedPartyDestination } from '@contracts/parties';
import { CATALOG_V2 } from '@domain/catalog-v2';
import { RULES_V1 } from '@domain/rules-v1';
import { ACTION_LIMIT_TEXT } from '../../lib/api/command-attempt';
import type { ClockMode } from '../../lib/clock-setting';
import { slotTimeText } from '../schedule/slot-time';
import { raidName, raidSite } from '../raids/raid-state';

export const dungeonName = (id: DatedPartyDestination): string => raidSite(id) ? raidName(id) : CATALOG_V2.dungeons[id].name;
export const afternoonText = (slot: number, nowMs: number, clock: ClockMode): string =>
  `Next afternoon · ${slotTimeText(slot * RULES_V1.clock.slotMs, nowMs, clock)}`;
export const partyInviteText = (name: string, dungeon: DatedPartyDestination) => `${name} invited you to ${dungeonName(dungeon)}.`;
export const INVITE_CLOSED = 'This invite is no longer available.';
export const PARTY_CANCELLED = 'This party was cancelled. Your repeating schedule applies.';
export const PARTY_CHANGED = 'This party changed. Review it and try again.';

export function partyRefusal(code: ApiErrorCode, name: string | null): string {
  switch (code) {
    case 'already-in-party': return 'You’re already in a party for this afternoon. Leave it to join another.';
    case 'afternoon-started': return 'This afternoon has already started.';
    case 'tournament-conflict': return 'This raid overlaps a tournament you’re in.';
    case 'raid-cleared': return 'Cleared this week';
    case 'raid-attempts-used': return 'No attempts left this week';
    case 'expired': case 'not-found': return INVITE_CLOSED;
    case 'level-required': case 'player-unavailable': return name ? `${name} can’t join this run.` : PARTY_CHANGED;
    case 'daily-limit': return 'You’ve sent too many invites. Try again later.';
    case 'action-limit': return ACTION_LIMIT_TEXT;
    default: return PARTY_CHANGED;
  }
}
