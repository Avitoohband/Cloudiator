// The booked afternoon (2.0.6 Task 22, spec goal 18): which trip holds the next afternoon, who leads it, the words of the schedule card
// and of the question that comes before leaving it, and the command that leaves it. Pure: the Schedule hands in the party read, the raid
// booking and The Deep's booking, and this says what the card shows. Task 23 shows the same trip in the party window, the raid page, The
// Deep's page and Day plans, so the words live here once.
import type { ApiErrorCode, DeepCommand } from '@contracts/commands';
import type { DungeonParty, DungeonPartyCommand } from '@contracts/parties';
import type { RaidBooking, RaidsCommand } from '@contracts/raids';
import type { DeepRead } from '@contracts/reads';
import type { ScheduleRotationsRead } from '@contracts/rotations';
import { RULES_V1 } from '@domain/rules-v1';
import type { ClockMode } from '../../lib/clock-setting';
import { PARTY_CHANGED, dungeonName, partyRefusal } from '../dungeon/party-text';
import { raidName, raidSite } from '../raids/raid-state';
import { deepTileDepth } from './cards/activity-cards';
import { slotTimeText } from './slot-time';

/** The exit command of a booked trip, without its `operationId` (the sender makes one and keeps it for a retry). */
export type LeaveBookingCommand =
  | Omit<Extract<DungeonPartyCommand, { kind: 'leave-dungeon-party' | 'cancel-dungeon-party' }>, 'operationId'>
  | Omit<Extract<RaidsCommand, { kind: 'cancel-raid' }>, 'operationId'>
  | Omit<Extract<DeepCommand, { kind: 'cancel-deep' }>, 'operationId'>;
export type LeaveExit = 'Leave party' | 'Cancel party' | 'Cancel raid' | 'Cancel delve';

/**
 * The trip that holds a slot. `content` is the dungeon or raid id (`deep` for The Deep); `others` are the other seats' names (joined and
 * invited); `line` is the card's sentence about who goes. `exit` and `command` are null only for a party raid whose party read is missing:
 * the card locks and can show the booking, but there is nothing to leave through.
 */
export type BookedTrip = {
  kind: 'party' | 'raid' | 'deep'; content: string; name: string; pictureKey: string; slotIndex: number; leads: boolean;
  leaderName: string | null; others: string[]; line: string; exit: LeaveExit | null; command: LeaveBookingCommand | null; bothSlots: boolean;
};

const ENTERS = 'You enter automatically when it starts.';
const nameList = (names: readonly string[]) => names.length < 2 ? names.join('') : `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`;

function partyTrip(party: DungeonParty, ownId: string, content: string, bothSlots: boolean): BookedTrip {
  const leader = party.members.find(member => member.status === 'leader');
  const leads = leader?.gladiatorId === ownId;
  const seats = party.members.filter(member => member.gladiatorId !== ownId);
  const joined = seats.filter(member => member.status === 'accepted').map(member => member.name);
  const invited = seats.filter(member => member.status === 'pending').map(member => member.name);
  const leaderName = leads ? null : leader?.name ?? null;
  const line = !leads ? `With ${leaderName ? `${leaderName}’s` : 'your'} party. ${ENTERS}`
    : seats.length === 0 ? `Your party has no one else yet. ${ENTERS}`
      : `Your party: ${[joined.length ? `${nameList(joined)} joined` : '', invited.length ? `${nameList(invited)} invited` : ''].filter(Boolean).join(', ')}. ${ENTERS}`;
  const hard = !raidSite(content) && party.difficulty === 'hard';
  return { kind: 'party', content, name: `${dungeonName(party.dungeonId)}${hard ? ' · Hard' : ''}`, pictureKey: content, slotIndex: party.slotIndex, leads,
    leaderName, others: seats.map(member => member.name), line, exit: leads ? 'Cancel party' : 'Leave party', bothSlots,
    command: { kind: leads ? 'cancel-dungeon-party' : 'leave-dungeon-party', partyId: party.id, expectedVersion: party.version } };
}

/** The trip of a party the party window shows (a raid party too: Ironwake Redoubt's takes the evening as well). */
export const bookedPartyTrip = (party: DungeonParty, ownId: string): BookedTrip => partyTrip(party, ownId, party.dungeonId, party.dungeonId === 'ironwake-redoubt');

/**
 * The trip that holds `slotIndex` for this player, or null: a raid claim first, then a party, then The Deep, the server's own order. A
 * raid in a party is left through the party (its version, not the raid booking's); only a solo raid is cancelled as a raid. Null for any
 * other slot, and for a Deep booking that is not still planned.
 */
export function bookedTrip({ slotIndex, party, raidBooking, deep, ownId, level }: {
  slotIndex: number; party: DungeonParty | null; raidBooking: RaidBooking | null; deep: DeepRead['booking']; ownId: string; level: number;
}): BookedTrip | null {
  if (raidBooking && raidBooking.slotIndex === slotIndex) {
    const content = raidBooking.content, bothSlots = content === 'ironwake-redoubt';
    if (raidBooking.mode !== 'solo') {
      if (party && party.slotIndex === slotIndex && party.dungeonId === content) return partyTrip(party, ownId, content, bothSlots);
      return { kind: 'raid', content, name: raidName(content), pictureKey: content, slotIndex, leads: false, leaderName: null, others: [],
        line: `With your party. ${ENTERS}`, exit: null, command: null, bothSlots };
    }
    return { kind: 'raid', content, name: raidName(content), pictureKey: content, slotIndex, leads: false, leaderName: null, others: [],
      line: `On your own. ${ENTERS}`, exit: 'Cancel raid', command: { kind: 'cancel-raid', slotIndex, expectedVersion: raidBooking.version }, bothSlots };
  }
  if (party && party.slotIndex === slotIndex) return partyTrip(party, ownId, party.dungeonId, false);
  if (deep && deep.status === 'planned' && deep.slotIndex === slotIndex) {
    return { kind: 'deep', content: 'deep', name: `The Deep${deep.difficulty === 'hard' ? ' · Hard' : ''}`, pictureKey: `deep-${deepTileDepth(level, deep.depth)}`,
      slotIndex, leads: false, leaderName: null, others: [], line: `Depth ${deep.depth}. ${ENTERS}`, exit: 'Cancel delve',
      command: { kind: 'cancel-deep', slotIndex, expectedVersion: deep.version }, bothSlots: false };
  }
  return null;
}

/** When the trip starts: the short time text, and whether its afternoon is in the game day the clock is in ("this" or "next" afternoon). */
export type TripTime = { text: string; today: boolean };

export function tripTime({ slotIndex, currentSlot, nowMs, clock }: { slotIndex: number; currentSlot: number; nowMs: number; clock: ClockMode }): TripTime {
  const day = (slot: number) => Math.floor(slot / RULES_V1.clock.phases.length);
  return { text: slotTimeText(slotIndex * RULES_V1.clock.slotMs, nowMs, clock), today: day(slotIndex) === day(currentSlot) };
}

export type LeaveWords = { title: string; booked: string; after: string; keep: 'Keep my booking' | 'Close'; leave: string;
  /** A notice, not a question: only Close, nothing is sent (a trip that cannot be left from here yet). */
  notice?: true };

/**
 * The question before a booked trip is left (`then`: 'change' to plan something else, 'leave' to just leave). The booked line marks the
 * trip's name with ** for the dialog to set in bold.
 */
export function leaveWords(trip: BookedTrip, time: TripTime, then: 'change' | 'leave'): LeaveWords {
  if (!trip.command) return { title: `You’re booked for ${trip.name}`, notice: true, keep: 'Close', leave: '', after: '',
    booked: 'Your party’s details didn’t load, so you can’t leave it from here yet. Try again in a moment.' };
  const day = `${time.today ? 'this' : 'next'} afternoon${trip.bothSlots ? ' and evening' : ''}`;
  const booked = `You’re booked for **${trip.name}** ${day}${time.text ? ` (${time.text})` : ''}.`;
  const back = trip.bothSlots ? 'Your usual afternoon and evening come back.' : 'Your usual afternoon comes back.';
  if (trip.kind === 'party' && !trip.leads) {
    const leader = trip.leaderName ?? 'The leader';
    const keeps = `${leader} keeps the booking and can invite someone else.`;
    return { title: trip.leaderName ? `Leave ${trip.leaderName}’s party?` : 'Leave the party?', booked,
      after: then === 'change' ? `To plan something else, you leave the party first. ${keeps}` : `${keeps} ${back}`,
      keep: 'Keep my booking', leave: then === 'change' ? 'Leave and change' : 'Leave party' };
  }
  const ends = trip.others.length ? `This ends the trip for everyone in it: ${nameList(trip.others)}.` : back;
  const title = trip.kind === 'party' ? 'Cancel the party?' : trip.kind === 'raid' ? 'Cancel this raid?' : 'Cancel this delve?';
  return { title, booked, after: trip.kind === 'party' ? ends : back, keep: 'Keep my booking',
    leave: then === 'change' ? 'Cancel and change' : trip.exit ?? 'Cancel party' };
}

/** The panel's status line after the trip is left (the Leave path; Change goes on to the picker). */
export function leaveDoneText(trip: BookedTrip): string {
  const left = trip.kind === 'party' ? trip.leads ? 'You cancelled the party.' : 'You left the party.' : trip.kind === 'raid' ? 'Raid cancelled.' : 'Delve cancelled.';
  return `${left} ${usualBackText(trip.bothSlots)}`;
}

/** What comes back when a trip ends: Ironwake Redoubt had the evening as well. */
export const usualBackText = (bothSlots: boolean) => bothSlots ? 'Your usual afternoon and evening are back.' : 'Your usual afternoon is back.';

/** Which booking a trip is: another party, or the same raid or delve booked again, is another trip. */
export const tripKey = (trip: BookedTrip) => trip.command && 'partyId' in trip.command ? `party:${trip.command.partyId}`
  : `${trip.kind}:${trip.content}:${trip.slotIndex}:${trip.command?.expectedVersion ?? ''}`;

/**
 * How long "Your usual afternoon is back." holds. `left` is the trip it was said of, `heldBy` the one that holds the afternoon now. While the
 * trip that was left still shows, it stays; once the afternoon is free it stays without a trip (''), so whatever books it next ends it (null),
 * also the same solo raid booked again: a new booking with the same `tripKey`.
 */
export const leftAfter = (left: string, heldBy: string | null): string | null => heldBy === null ? '' : heldBy === left ? left : null;

/**
 * What the dialog says when the server refuses a leave, in the party panel's words; `closed` is when the trip is gone or changed (the
 * question then offers only Close), `retry` when the same command may be sent again.
 */
export function leaveRefusal(code: ApiErrorCode): { text: string; closed: boolean; retry: boolean } {
  if (code === 'processing' || code === 'unavailable' || code === 'rate-limited') return { text: partyRefusal(code, null), closed: false, retry: true };
  if (code === 'action-limit') return { text: partyRefusal(code, null), closed: false, retry: false };
  if (code === 'expired' || code === 'not-found') return { text: PARTY_CHANGED, closed: true, retry: false };
  return { text: partyRefusal(code, null), closed: true, retry: false };
}

/**
 * Which plan the booking replaces for `slotIndex`: the Regular schedule, a rotation in use for that slot (a waiting switch takes over from
 * its morning), or a day plan pinned on the slot. Only the Regular schedule locks the Regular tab's card.
 */
export function usualPlan(read: ScheduleRotationsRead | null, slotIndex: number, calendarPending = false): 'regular' | 'rotation' | 'day' | 'unknown' {
  // The calendar read is still on its way: nobody knows yet, and the card never locks on a guess. A failed read or no calendar is not pending.
  if (!read && calendarPending) return 'unknown';
  if (!read?.available) return 'regular';
  if (read.days.some(day => day.slots.some(slot => slot.slotIndex === slotIndex && slot.dayChoice))) return 'day';
  const pending = read.pending;
  const rotation = pending && slotIndex >= pending.effectiveSlot ? !!pending.days : !!read.active;
  return rotation ? 'rotation' : 'regular';
}
