'use client';

// 2.0.4 part 3 (design Decision 4): the Schedule's Parties section (the mockup's `partyLinks`), client only. It shows the next
// afternoon's party (its members and View party) or its raid booking (View booking); otherwise Choose party for the afternoon's
// dungeon, Browse activities (the afternoon's picker), Find a friend and Change role. The open invites follow. Every button goes through
// an existing opener (the party panel, `RaidSchedule`, the picker, Friends, the role picker); one the shell does not pass is not shown.
import { useId } from 'react';
import type { DungeonSiteId } from '@contracts/commands';
import type { DungeonParty, DungeonPartyInvite } from '@contracts/parties';
import type { RaidBooking } from '@contracts/raids';
import { dungeonName, partyInviteText } from '../dungeon/party-text';
import { raidName } from '../raids/raid-state';

/**
 * The section's own button for the afternoon's party or booking (View party, View booking; one Parties section shows at a time): the
 * focus comes back to it when the booking's page closes, and goes to it when a party read replaces the focused Choose party.
 */
export const PARTIES_PRIMARY_ID = 'schedule-parties-primary';
export const CHOOSE_PARTY_TEXT = 'Open a dungeon, the Cinder Aerie or Ironwake Redoubt and choose a party for this afternoon. The Regular schedule stays the same.';
const SEAT = { leader: 'Leader', pending: 'Invite sent', accepted: 'Accepted' } as const;

export function PartiesSection(props: {
  /** "Next afternoon · 4:20 AM" (`afternoonText`). */
  next: string;
  /** An invite's own afternoon, its time only (`slotTimeText`): an invite can be for a later afternoon than the read's. */
  inviteTime(slotIndex: number): string;
  party: DungeonParty | null;
  booking: RaidBooking | null;
  invites: readonly DungeonPartyInvite[];
  /** The next afternoon's dungeon, when it is one: its Choose party opens the party picker for it. */
  afternoonDungeon: { id: DungeonSiteId; name: string } | null;
  onViewParty(opener: HTMLElement): void;
  onViewBooking(): void;
  onChooseParty(opener: HTMLElement): void;
  onBrowse(): void;
  onFindFriend?(): void;
  onChangeRole?(opener: HTMLElement): void;
  onInvite(invite: DungeonPartyInvite, opener: HTMLElement): void;
}) {
  const { party, booking } = props;
  const heading = useId();
  const modes = (choice: { difficulty?: string; dungeonMode?: string }) =>
    [choice.difficulty === 'hard' && 'Hard', choice.dungeonMode === 'challenge' && 'Party challenge'].filter(Boolean).join(' · ');
  let body;
  if (party) {
    const mode = modes(party);
    body = <>
      <h3 id={heading}>{dungeonName(party.dungeonId)}</h3>
      {mode && <p>{mode}</p>}
      <ul className="schedule-party-members">{party.members.map(member => <li key={member.inviteId ?? member.gladiatorId}>
        <strong>{member.name}</strong><span aria-hidden="true"> · </span><small>{SEAT[member.status]}</small></li>)}</ul>
      <div className="schedule-parties-links"><button type="button" id={PARTIES_PRIMARY_ID} className="primary-button" data-party-trigger=""
        onClick={event => props.onViewParty(event.currentTarget)}>View party</button></div>
    </>;
  } else if (booking) {
    body = <>
      <h3 id={heading}>{raidName(booking.content)}</h3>
      <div className="schedule-parties-links"><button type="button" id={PARTIES_PRIMARY_ID} className="primary-button"
        onClick={() => props.onViewBooking()}>{booking.mode === 'solo' ? 'View booking' : 'View party'}</button></div>
    </>;
  } else {
    // A party read can bring a party (or a booking) while one of these has the focus: it goes to the new View party or View booking.
    const leaving = { 'data-focus-fallback': PARTIES_PRIMARY_ID };
    body = <>
      <h3 id={heading}>Choose party</h3>
      <p>{CHOOSE_PARTY_TEXT}</p>
      <div className="schedule-parties-links">
        {props.afternoonDungeon && <button type="button" className="primary-button" data-party-trigger="" {...leaving}
          onClick={event => props.onChooseParty(event.currentTarget)}>{`Choose party · ${props.afternoonDungeon.name}`}</button>}
        <button type="button" className="outline-button" {...leaving} onClick={() => props.onBrowse()}>Browse activities</button>
        {props.onFindFriend && <button type="button" className="outline-button" {...leaving} onClick={() => props.onFindFriend?.()}>Find a friend</button>}
        {props.onChangeRole && <button type="button" className="outline-button" {...leaving}
          onClick={event => props.onChangeRole?.(event.currentTarget)}>Change role</button>}
      </div>
    </>;
  }
  return <section className="schedule-parties" aria-labelledby={heading} data-parties-section="">
    <small>{props.next}</small>
    {body}
    {props.invites.map(invite => <div key={invite.id} className="schedule-party-invite">
      <div><strong>{partyInviteText(invite.inviterName, invite.dungeonId)}</strong>
        <small>{[modes(invite), props.inviteTime(invite.slotIndex)].filter(Boolean).join(' · ')}</small></div>
      <button type="button" className="outline-button" data-party-trigger="" onClick={event => props.onInvite(invite, event.currentTarget)}>
        {invite.dungeonId === 'ironwake-redoubt' ? 'Raid invite' : 'Dungeon invite'}</button>
    </div>)}
  </section>;
}
