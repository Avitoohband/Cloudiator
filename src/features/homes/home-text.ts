import type { HomeStatus, HomeTier, HomeTrophyId } from '@contracts/homes';
import type { ApiErrorCode } from '@contracts/commands';
import type { ClockMode } from '../../lib/clock-setting';
import { dateText, timeOfDay } from '../../lib/time-format';

export const HOME_ROOM_NAMES: Record<HomeTier, string> = {
  0: 'Home plot', 1: 'Lodge', 2: 'Trophy room', 3: 'Great hall',
};

export const HOME_TROPHY_TEXT: Record<HomeTrophyId, { name: string; need: string; won: string }> = {
  wanderer: { name: 'Wayfarer’s pack', need: 'Win 10 expeditions.', won: 'Won 10 expeditions.' },
  bloodied: { name: 'Arena pennant', need: 'Win an Arena evening.', won: 'Won an Arena evening.' },
  'den-breaker': { name: 'Den breaker’s fang', need: 'Beat the Alpha of the Den.', won: 'Defeated the Alpha of the Den.' },
  'warlords-end': { name: 'Warlord’s standard', need: 'Beat the Raider Warlord.', won: 'Defeated the Raider Warlord.' },
  kingslayer: { name: 'Troll King’s crown', need: 'Beat the Troll King.', won: 'Defeated the Troll King.' },
  finalist: { name: 'Finalist’s shield', need: 'Reach a tournament final.', won: 'Reached a tournament final.' },
  victor: { name: 'Victor’s cup', need: 'Win a tournament.', won: 'Won a tournament.' },
  'aerie-rescuer': { name: 'Tavin’s signal lantern', need: 'Save Prince Tavin.', won: 'Saved Prince Tavin.' },
};

export const HOME_SAVE_TEXT: Partial<Record<HomeStatus, string>> = {
  built: 'Lodge built.', upgraded: 'Home upgraded.', placed: 'Trophy placed.',
  moved: 'Trophy moved.', swapped: 'Trophies swapped.', stored: 'Trophy put away.',
  closed: 'Home closed to guests.', invited: 'Invitation sent.', revoked: 'Invitation ended.', declined: 'Invitation declined.',
};

export function homeWriteError(code: ApiErrorCode, invite = false): string {
  switch (code) {
    case 'conflict': return 'Your home changed. Check it and try again.';
    case 'trophy-unavailable': return 'This trophy is unavailable.';
    case 'invite-limit': return 'You can send up to 5 invitations in 24 hours.';
    case 'invite-open-limit': return 'You already have 5 open invitations.';
    case 'invite-pair-limit': return 'You can invite this friend again later.';
    case 'player-unavailable': case 'not-found': return invite ? 'This friend is unavailable.' : 'Could not save. Try again.';
    default: return 'Could not save. Try again.';
  }
}

export function homeInviteEnds(expiresAtMs: number, clock: ClockMode): string {
  return 'Ends ' + dateText(expiresAtMs, Date.now(), 'UTC') + ', ' + timeOfDay(expiresAtMs, clock, 'UTC') + ' UTC';
}
