import type { ApiErrorCode, DungeonSiteId } from '@contracts/commands';
import { CATALOG_V2 } from '@domain/catalog-v2';
import { RULES_V1 } from '@domain/rules-v1';
import { ACTION_LIMIT_TEXT } from '../../lib/api/command-attempt';
import type { ClockMode } from '../../lib/clock-setting';
import { slotTimeText } from '../schedule/slot-time';

export const dungeonName = (id: DungeonSiteId): string => CATALOG_V2.dungeons[id].name;
export const afternoonText = (slot: number, nowMs: number, clock: ClockMode): string =>
  `Next afternoon · ${slotTimeText(slot * RULES_V1.clock.slotMs, nowMs, clock)}`;
export const partyInviteText = (name: string, dungeon: DungeonSiteId) => `${name} invited you to ${dungeonName(dungeon)}.`;
export const INVITE_CLOSED = 'This invite is no longer available.';
export const PARTY_CANCELLED = 'This party was cancelled. Your repeating schedule applies.';
export const PARTY_CHANGED = 'This party changed. Review it and try again.';

export function partyRefusal(code: ApiErrorCode, name: string | null): string {
  switch (code) {
    case 'already-in-party': return 'You’re already in a party for this afternoon. Leave it to join another.';
    case 'afternoon-started': return 'This afternoon has already started.';
    case 'expired': case 'not-found': return INVITE_CLOSED;
    case 'level-required': case 'player-unavailable': return name ? `${name} can’t join this run.` : PARTY_CHANGED;
    case 'daily-limit': return 'You’ve sent too many invites. Try again later.';
    case 'action-limit': return ACTION_LIMIT_TEXT;
    default: return PARTY_CHANGED;
  }
}
