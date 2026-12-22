// The party bar (2.0.6 Task 21, spec goal 18): the newest dungeon invite not put off, else what changed in the player's party since this
// device last looked (a friend joined, someone left, the leader cancelled), as one bar over the camp. Pure: the shell hands in the party read,
// what this device has seen (`party-seen.ts`) and the invites put off; this says what to show. The snapshot `snapshotOf` makes is what the device
// keeps as "seen", so the news survives a reload, coalesces quick changes and tells a returning player what happened while away.
import type { DatedPartyChoice, DungeonPartiesRead, DungeonPartyInvite } from '@contracts/parties';
import { RULES_V1 } from '@domain/rules-v1';
import type { ClockMode } from '../../lib/clock-setting';
import { usualBackText } from '../schedule/booked-afternoon';
import { slotTimeText } from '../schedule/slot-time';
import { raidSite } from '../raids/raid-state';
import { afternoonText, dungeonName } from './party-text';

/**
 * The party this device last saw. `dungeonId` is missing in what an older version of the page stored. `left`: the player is leaving it (or has
 * left it), so its end is their own doing and never the leader's cancel.
 */
export type PartySeen = { partyId: string; dungeonId?: string; slotIndex: number; leaderId: string; leaderName: string;
  accepted: { id: string; name: string }[]; left?: true };
export type PartyBar = {
  key: string;
  tone: 'invite' | 'news';
  /** `name` and `place` are bold, `rest` stands between them. */
  title: { name: string; rest: string; place?: string };
  sub: string;
  action: { label: string; does: 'invite' | 'party' | 'schedule' };
  close: 'Later' | 'Close';
};

/** What this device should remember of the player's party: null when the player has none. */
export function snapshotOf(read: DungeonPartiesRead): PartySeen | null {
  const party = read.party;
  const leader = party?.members.find(member => member.status === 'leader');
  if (!party || !leader) return null;
  return { partyId: party.id, dungeonId: party.dungeonId, slotIndex: party.slotIndex, leaderId: leader.gladiatorId, leaderName: leader.name,
    accepted: party.members.filter(member => member.status === 'accepted').map(member => ({ id: member.gladiatorId, name: member.name })) };
}

/** What this device should remember once `read` has been shown: the snapshot, with the player's own leave kept while a read still holds that party. */
export function seenAfter(read: DungeonPartiesRead, seen: PartySeen | null): PartySeen | null {
  const now = snapshotOf(read);
  return now && seen?.left && seen.partyId === now.partyId ? { ...now, left: true } : now;
}

/** The title as one sentence. */
export const titleText = ({ title }: Pick<PartyBar, 'title'>): string => `${title.name}${title.rest}${title.place ?? ''}`;

/** The place as the invite panel names it: the dungeon or raid, then " · Hard" and the Party challenge when they apply. */
function placeText(choice: DatedPartyChoice): string {
  return [dungeonName(choice.dungeonId),
    ...(!raidSite(choice.dungeonId) && choice.difficulty === 'hard' ? ['Hard'] : []),
    ...(choice.dungeonMode === 'challenge' ? ['Party challenge'] : [])].join(' · ');
}

/** "next afternoon, 4:20 AM" (desktop) or "Next afternoon · 4:20 AM" (phone), the party's start. */
const whenText = (slot: number, nowMs: number, clock: ClockMode, compact: boolean) =>
  compact ? afternoonText(slot, nowMs, clock) : `next afternoon, ${slotTimeText(slot * RULES_V1.clock.slotMs, nowMs, clock)}`;

const nameList = (names: string[]) => names.length < 2 ? names.join('') : `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`;

function inviteBar(invite: DungeonPartyInvite, nowMs: number, clock: ClockMode, compact: boolean): PartyBar {
  const kind = invite.dungeonId === 'ironwake-redoubt' ? 'Raid' : 'Party dungeon';
  return { key: `invite:${invite.id}`, tone: 'invite',
    title: { name: invite.inviterName, rest: ' invited you to ', place: placeText(invite) },
    sub: compact ? afternoonText(invite.slotIndex, nowMs, clock) : `${kind} · ${whenText(invite.slotIndex, nowMs, clock, false)}`,
    action: { label: compact ? 'Open' : 'Open invite', does: 'invite' }, close: 'Later' };
}

function newsBar({ read, seen, ownId, nowMs, clock, compact }: Omit<PartyBarInput, 'later'>): PartyBar | null {
  if (!seen || nowMs >= seen.slotIndex * RULES_V1.clock.slotMs) return null;
  const party = read.party;
  if (!party) {
    const ended = read.departure;
    if (ended?.status !== 'cancelled' || ended.slotIndex !== seen.slotIndex || seen.leaderId === ownId) return null;
    // The read names the last party of that afternoon that was cancelled, not which one the player was in: after an own leave it can be an
    // earlier one. A leave from here is marked; one from another device shows at least when the cancelled party went to another place.
    if (seen.left || (seen.dungeonId !== undefined && seen.dungeonId !== ended.dungeonId)) return null;
    return { key: `cancelled:${seen.partyId}`, tone: 'news', title: { name: seen.leaderName, rest: ' cancelled the party' },
      sub: usualBackText(ended.dungeonId === 'ironwake-redoubt'), action: { label: 'Open schedule', does: 'schedule' }, close: 'Close' };
  }
  if (party.id !== seen.partyId) return null;
  const now = snapshotOf(read);
  if (!now) return null;
  const joined = now.accepted.filter(member => member.id !== ownId && !seen.accepted.some(old => old.id === member.id));
  const left = seen.accepted.filter(member => member.id !== ownId && !now.accepted.some(current => current.id === member.id));
  const mine = now.leaderId === ownId;
  const [first, other] = joined.length ? [{ verb: 'joined', who: joined }, { verb: 'left', who: left }] : [{ verb: 'left', who: left }, null];
  if (!first.who.length) return null;
  const names = (who: typeof joined) => nameList(who.map(member => member.name));
  const ids = (who: typeof joined) => who.map(member => member.id).sort().join(',');
  // One swapped for another between two reads is one line: "Cassia joined and Varro left your party".
  const also = other?.who.length ? other : null;
  return { key: `${first.verb}:${party.id}:${ids(first.who)}${also ? `:${also.verb}:${ids(also.who)}` : ''}`, tone: 'news',
    title: { name: names(first.who), rest: ` ${first.verb}${also ? ` and ${names(also.who)} ${also.verb}` : ''} ${mine ? 'your' : 'the'} party` },
    sub: compact ? afternoonText(party.slotIndex, nowMs, clock) : `${placeText(party)} · ${whenText(party.slotIndex, nowMs, clock, false)}`,
    action: { label: 'View party', does: 'party' }, close: 'Close' };
}

export type PartyBarInput = {
  read: DungeonPartiesRead; seen: PartySeen | null; later: ReadonlySet<string>; ownId: string; nowMs: number; clock: ClockMode; compact: boolean;
};

/** The one party bar to show, or null: the newest invite not put off, else the news against what this device has seen. */
export function partyBar(input: PartyBarInput): PartyBar | null {
  const { read, later, nowMs, clock, compact } = input;
  const invite = [...read.invites].sort((a, b) => b.createdAtMs - a.createdAtMs).find(item => !later.has(item.id));
  if (invite) return inviteBar(invite, nowMs, clock, compact);
  return newsBar(input);
}
