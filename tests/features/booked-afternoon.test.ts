import { describe, expect, it } from 'vitest';
import type { DungeonParty } from '@contracts/parties';
import type { RaidBooking } from '@contracts/raids';
import type { DeepRead } from '@contracts/reads';
import type { ScheduleRotationsRead } from '@contracts/rotations';
import { bookedPartyTrip, bookedTrip, leaveWords, leaveDoneText, leftAfter, tripKey, tripTime, usualPlan, type BookedTrip } from '../../src/features/schedule/booked-afternoon';
import { slotTimeText } from '../../src/features/schedule/slot-time';

// 2.0.6 Task 22: the booked afternoon, as the schedule card says it (spec goal 18): which trip holds the slot, who leads it, the words
// of the card and of the question, and the command that leaves it.
const SLOT_MS = 4_800_000;
const SLOT = 373_249;
const NOW = SLOT * SLOT_MS - 40 * 60_000;
const ME = 'me-1', VARRO = 'varro-1', CASSIA = 'cassia-1';
const WHEN = slotTimeText(SLOT * SLOT_MS, NOW, '12');
const member = (id: string, name: string, status: 'leader' | 'pending' | 'accepted') => ({ inviteId: `i-${id}`, gladiatorId: id, name, status });
const party = (members: ReturnType<typeof member>[], over: Partial<DungeonParty> = {}): DungeonParty => ({ id: 'p-1', dungeonId: 'cinder-aerie',
  slotIndex: SLOT, version: 4, dungeonMode: 'standard', members, ...over }) as DungeonParty;
const memberOf = (...friends: ReturnType<typeof member>[]) => party([member(VARRO, 'Varro', 'leader'), member(ME, 'Aster', 'accepted'), ...friends]);
const ledBy = (...friends: ReturnType<typeof member>[]) => party([member(ME, 'Aster', 'leader'), ...friends]);
const aerie = (mode: RaidBooking['mode'] = 'standard'): RaidBooking => ({ content: 'cinder-aerie', mode, slotIndex: SLOT, version: 7 });
const ironwake = (mode: RaidBooking['mode'] = 'solo'): RaidBooking => ({ content: 'ironwake-redoubt', mode, slotIndex: SLOT, version: 2 });
const deepBooking = (over: Partial<NonNullable<DeepRead['booking']>> = {}): NonNullable<DeepRead['booking']> =>
  ({ depth: 20, slotIndex: SLOT, version: 3, status: 'planned', ...over });
const none = { party: null, raidBooking: null, deep: null };
const trip = (over: Partial<Parameters<typeof bookedTrip>[0]> = {}) =>
  bookedTrip({ slotIndex: SLOT, ownId: ME, level: 30, ...none, ...over });
const must = (over: Partial<Parameters<typeof bookedTrip>[0]> = {}): BookedTrip => {
  const found = trip(over);
  if (!found) throw new Error('expected a booked trip');
  return found;
};
const today = { text: WHEN, today: true };
const later = { text: `tomorrow ${WHEN}`, today: false };

describe('bookedPartyTrip: the trip of the party the party window shows', () => {
  it('is the same trip the Schedule card has, from the party alone', () => {
    expect(bookedPartyTrip(memberOf(), ME)).toEqual(must({ party: memberOf() }));
    expect(bookedPartyTrip(ledBy(member(VARRO, 'Varro', 'accepted')), ME)).toMatchObject({ leads: true, exit: 'Cancel party', others: ['Varro'],
      command: { kind: 'cancel-dungeon-party', partyId: 'p-1', expectedVersion: 4 } });
  });
  it('takes the evening too for an Ironwake Redoubt party, so the question says so without the raid booking', () => {
    const raid = party([member(ME, 'Aster', 'leader'), member(VARRO, 'Varro', 'accepted')], { dungeonId: 'ironwake-redoubt' });
    expect(bookedPartyTrip(raid, ME).bothSlots).toBe(true);
    expect(leaveWords(bookedPartyTrip(raid, ME), today, 'leave').booked).toContain('this afternoon and evening');
    expect(bookedPartyTrip(memberOf(), ME).bothSlots).toBe(false);
  });
});

describe('bookedTrip: which trip holds the afternoon', () => {
  it('is null when nothing is booked, and for another slot', () => {
    expect(trip()).toBeNull();
    expect(trip({ party: memberOf(), slotIndex: SLOT + 3 })).toBeNull();
    expect(trip({ raidBooking: ironwake(), slotIndex: SLOT + 3 })).toBeNull();
    expect(trip({ deep: deepBooking(), slotIndex: SLOT + 3 })).toBeNull();
  });
  it('gives a member the leader, the picture and Leave party with the party’s version', () => {
    expect(must({ party: memberOf(), raidBooking: aerie() })).toMatchObject({ kind: 'party', content: 'cinder-aerie', name: 'The Cinder Aerie',
      pictureKey: 'cinder-aerie', slotIndex: SLOT, leads: false, leaderName: 'Varro', others: ['Varro'], bothSlots: false,
      line: 'With Varro’s party. You enter automatically when it starts.', exit: 'Leave party',
      command: { kind: 'leave-dungeon-party', partyId: 'p-1', expectedVersion: 4 } });
  });
  it('gives a leader the joined and invited friends and Cancel party', () => {
    const found = must({ party: ledBy(member(VARRO, 'Varro', 'accepted'), member(CASSIA, 'Cassia', 'pending')), raidBooking: aerie('challenge') });
    expect(found).toMatchObject({ kind: 'party', leads: true, leaderName: null, others: ['Varro', 'Cassia'], exit: 'Cancel party',
      line: 'Your party: Varro joined, Cassia invited. You enter automatically when it starts.',
      command: { kind: 'cancel-dungeon-party', partyId: 'p-1', expectedVersion: 4 } });
  });
  it('words a leader’s party with only joined, only invited and no one', () => {
    expect(must({ party: ledBy(member(VARRO, 'Varro', 'accepted')) }).line).toBe('Your party: Varro joined. You enter automatically when it starts.');
    expect(must({ party: ledBy(member(CASSIA, 'Cassia', 'pending')) }).line).toBe('Your party: Cassia invited. You enter automatically when it starts.');
    const alone = must({ party: ledBy() });
    expect(alone.line).toBe('Your party has no one else yet. You enter automatically when it starts.');
    expect(alone.others).toEqual([]);
  });
  it('works for a dungeon party with no raid booking, naming Hard', () => {
    const found = must({ party: party([member(VARRO, 'Varro', 'leader'), member(ME, 'Aster', 'accepted')], { dungeonId: 'siltgate-cistern', difficulty: 'hard' }) });
    expect(found).toMatchObject({ kind: 'party', content: 'siltgate-cistern', name: 'Siltgate Cistern · Hard', pictureKey: 'siltgate-cistern', bothSlots: false });
  });
  it('a solo raid is left with cancel-raid and its version', () => {
    expect(must({ raidBooking: ironwake('solo') })).toMatchObject({ kind: 'raid', content: 'ironwake-redoubt', name: 'Ironwake Redoubt',
      pictureKey: 'ironwake-redoubt', leads: false, leaderName: null, others: [], bothSlots: true, exit: 'Cancel raid',
      line: 'On your own. You enter automatically when it starts.', command: { kind: 'cancel-raid', slotIndex: SLOT, expectedVersion: 2 } });
  });
  it('an Ironwake party takes both slots and a raid party is left through the party', () => {
    const found = must({ raidBooking: ironwake('party'), party: party([member(ME, 'Aster', 'leader'), member(VARRO, 'Varro', 'accepted')],
      { dungeonId: 'ironwake-redoubt' }) });
    expect(found).toMatchObject({ kind: 'party', content: 'ironwake-redoubt', bothSlots: true, leads: true, exit: 'Cancel party',
      command: { kind: 'cancel-dungeon-party', partyId: 'p-1', expectedVersion: 4 } });
  });
  it('a party raid whose party read is missing locks the card with no exit', () => {
    const found = must({ raidBooking: aerie('challenge') });
    expect(found).toMatchObject({ kind: 'raid', content: 'cinder-aerie', command: null, exit: null });
    // A party of another dungeon is not this raid's party.
    expect(must({ raidBooking: aerie(), party: party([member(ME, 'Aster', 'leader')], { dungeonId: 'siltgate-cistern' }) })).toMatchObject({ kind: 'raid', command: null });
  });
  it('The Deep names its depth and is left with cancel-deep', () => {
    expect(must({ deep: deepBooking() })).toMatchObject({ kind: 'deep', content: 'deep', name: 'The Deep', pictureKey: 'deep-20', slotIndex: SLOT,
      bothSlots: false, exit: 'Cancel delve', line: 'Depth 20. You enter automatically when it starts.',
      command: { kind: 'cancel-deep', slotIndex: SLOT, expectedVersion: 3 } });
    expect(must({ deep: deepBooking({ difficulty: 'hard' }) }).name).toBe('The Deep · Hard');
  });
  it('a Deep booking that was cancelled, started or rested holds nothing', () => {
    expect(trip({ deep: deepBooking({ status: 'started' }) })).toBeNull();
    expect(trip({ deep: deepBooking({ status: 'rested' }) })).toBeNull();
  });
  it('goes raid claim first, then party, then The Deep', () => {
    expect(must({ raidBooking: ironwake(), party: memberOf(), deep: deepBooking() }).kind).toBe('raid');
    expect(must({ party: memberOf(), deep: deepBooking() }).kind).toBe('party');
    expect(must({ deep: deepBooking() }).kind).toBe('deep');
  });
  it('a departed or cancelled party gives null', () => {
    expect(trip({ party: null })).toBeNull();
    expect(trip({ party: memberOf(), slotIndex: SLOT - 3 })).toBeNull();
  });
});

describe('leaveWords: the question', () => {
  const memberTrip = () => must({ party: memberOf(), raidBooking: aerie() });
  const leaderTrip = () => must({ party: ledBy(member(VARRO, 'Varro', 'accepted'), member(CASSIA, 'Cassia', 'pending')), raidBooking: aerie() });
  const aloneTrip = () => must({ party: ledBy(), raidBooking: aerie() });
  it('asks a member to leave first, to change', () => {
    expect(leaveWords(memberTrip(), today, 'change')).toEqual({ title: 'Leave Varro’s party?',
      booked: `You’re booked for **The Cinder Aerie** this afternoon (${WHEN}).`,
      after: 'To plan something else, you leave the party first. Varro keeps the booking and can invite someone else.',
      keep: 'Keep my booking', leave: 'Leave and change' });
  });
  it('asks a member to leave, to leave', () => {
    expect(leaveWords(memberTrip(), today, 'leave')).toMatchObject({ title: 'Leave Varro’s party?',
      after: 'Varro keeps the booking and can invite someone else. Your usual afternoon comes back.', leave: 'Leave party' });
  });
  it('names everyone a leader’s cancel ends', () => {
    expect(leaveWords(leaderTrip(), today, 'change')).toEqual({ title: 'Cancel the party?',
      booked: `You’re booked for **The Cinder Aerie** this afternoon (${WHEN}).`,
      after: 'This ends the trip for everyone in it: Varro and Cassia.', keep: 'Keep my booking', leave: 'Cancel and change' });
    expect(leaveWords(leaderTrip(), today, 'leave')).toMatchObject({ after: 'This ends the trip for everyone in it: Varro and Cassia.', leave: 'Cancel party' });
  });
  it('a leader alone only gets the usual afternoon back', () => {
    expect(leaveWords(aloneTrip(), today, 'change').after).toBe('Your usual afternoon comes back.');
    expect(leaveWords(aloneTrip(), today, 'leave')).toMatchObject({ after: 'Your usual afternoon comes back.', leave: 'Cancel party' });
  });
  it('lists three names with a comma and and', () => {
    const three = must({ party: ledBy(member(VARRO, 'Varro', 'accepted'), member(CASSIA, 'Cassia', 'accepted'), member('o-1', 'Orla', 'pending')) });
    expect(leaveWords(three, today, 'leave').after).toBe('This ends the trip for everyone in it: Varro, Cassia and Orla.');
  });
  it('asks about a solo raid, and about Ironwake’s evening', () => {
    expect(leaveWords(must({ raidBooking: aerie('solo') }), today, 'leave')).toEqual({ title: 'Cancel this raid?',
      booked: `You’re booked for **The Cinder Aerie** this afternoon (${WHEN}).`, after: 'Your usual afternoon comes back.',
      keep: 'Keep my booking', leave: 'Cancel raid' });
    expect(leaveWords(must({ raidBooking: ironwake('solo') }), today, 'change')).toEqual({ title: 'Cancel this raid?',
      booked: `You’re booked for **Ironwake Redoubt** this afternoon and evening (${WHEN}).`,
      after: 'Your usual afternoon and evening come back.', keep: 'Keep my booking', leave: 'Cancel and change' });
  });
  it('asks about a delve', () => {
    expect(leaveWords(must({ deep: deepBooking() }), today, 'leave')).toEqual({ title: 'Cancel this delve?',
      booked: `You’re booked for **The Deep** this afternoon (${WHEN}).`, after: 'Your usual afternoon comes back.',
      keep: 'Keep my booking', leave: 'Cancel delve' });
    expect(leaveWords(must({ deep: deepBooking() }), today, 'change').leave).toBe('Cancel and change');
  });
  it('writes next afternoon when the trip is not in the current game day', () => {
    expect(leaveWords(memberTrip(), later, 'change').booked).toBe(`You’re booked for **The Cinder Aerie** next afternoon (tomorrow ${WHEN}).`);
    expect(leaveWords(must({ raidBooking: ironwake('solo') }), later, 'leave').booked)
      .toBe(`You’re booked for **Ironwake Redoubt** next afternoon and evening (tomorrow ${WHEN}).`);
  });
});

describe('tripTime and leaveDoneText', () => {
  it('is this afternoon in the current game day, next afternoon after it', () => {
    // SLOT is the afternoon of a game day whose morning runs: the same day.
    expect(tripTime({ slotIndex: SLOT, currentSlot: SLOT - 1, nowMs: NOW, clock: '12' })).toEqual({ text: WHEN, today: true });
    // While that afternoon runs, the next one is the next game day's.
    expect(tripTime({ slotIndex: SLOT + 3, currentSlot: SLOT, nowMs: NOW, clock: '12' }).today).toBe(false);
    expect(tripTime({ slotIndex: SLOT, currentSlot: SLOT - 1, nowMs: Number.NaN, clock: '12' })).toEqual({ text: '', today: true });
  });
  it('says each trip’s own words when it is left', () => {
    const member = must({ party: memberOf() });
    expect(leaveDoneText(member)).toBe('You left the party. Your usual afternoon is back.');
    expect(leaveDoneText(must({ party: ledBy() }))).toBe('You cancelled the party. Your usual afternoon is back.');
    expect(leaveDoneText(must({ raidBooking: ironwake() }))).toBe('Raid cancelled. Your usual afternoon and evening are back.');
    expect(leaveDoneText(must({ raidBooking: aerie('solo') }))).toBe('Raid cancelled. Your usual afternoon is back.');
    expect(leaveDoneText(must({ deep: deepBooking() }))).toBe('Delve cancelled. Your usual afternoon is back.');
    // Ironwake Redoubt takes the evening too, in a party as on your own.
    const ironwakeParty = (leads: boolean) => bookedPartyTrip({ ...(leads ? ledBy() : memberOf()), dungeonId: 'ironwake-redoubt' } as DungeonParty, ME);
    expect(leaveDoneText(ironwakeParty(false))).toBe('You left the party. Your usual afternoon and evening are back.');
    expect(leaveDoneText(ironwakeParty(true))).toBe('You cancelled the party. Your usual afternoon and evening are back.');
  });
});

describe('leftAfter: how long "Your usual afternoon is back." holds', () => {
  it('stays while the trip that was left still shows and while the afternoon is free, and goes with the next trip', () => {
    const left = tripKey(must({ raidBooking: ironwake() }));
    expect(leftAfter(left, left)).toBe(left);
    const free = leftAfter(left, null);
    expect(free).not.toBeNull();
    expect(leftAfter(free!, null)).toBe(free);
    // The same solo raid booked again is a new booking with the same key: the afternoon was free in between, so the line goes.
    expect(leftAfter(free!, left)).toBeNull();
    expect(leftAfter(left, tripKey(must({ party: memberOf() })))).toBeNull();
  });
});

describe('usualPlan: what the booking replaces', () => {
  const read = (over: Partial<ScheduleRotationsRead> = {}): ScheduleRotationsRead => ({ available: true, unlocked: true, version: 1, dayIndex: 0, nextMorningSlot: SLOT + 2,
    active: null, pending: null, saved: null, days: [], ...over });
  const days = [{}, {}, {}] as unknown as NonNullable<ScheduleRotationsRead['active']>;
  it('is the Regular schedule without a rotation read or a rotation', () => {
    expect(usualPlan(null, SLOT)).toBe('regular');
    expect(usualPlan(read(), SLOT)).toBe('regular');
    expect(usualPlan(read({ saved: days }), SLOT)).toBe('regular');
  });
  it('is the rotation while one is in use for that slot', () => {
    expect(usualPlan(read({ active: days }), SLOT)).toBe('rotation');
    // A waiting switch back to the Regular schedule takes over from its morning.
    expect(usualPlan(read({ active: days, pending: { effectiveSlot: SLOT + 2, days: null } }), SLOT)).toBe('rotation');
    expect(usualPlan(read({ active: days, pending: { effectiveSlot: SLOT - 1, days: null } }), SLOT)).toBe('regular');
    // A rotation that starts later does not hold the slot before it.
    expect(usualPlan(read({ pending: { effectiveSlot: SLOT + 2, days } }), SLOT)).toBe('regular');
    expect(usualPlan(read({ pending: { effectiveSlot: SLOT - 1, days } }), SLOT)).toBe('rotation');
  });
  // Fix round 1 (C): the card never locks on a guess. While the calendar read is still on its way the plan is unknown; a failed read or no
  // calendar at all (not pending) means the Regular schedule is the plan.
  it('is unknown while the calendar read is pending, and the Regular schedule once it failed or there is none', () => {
    expect(usualPlan(null, SLOT, true)).toBe('unknown');
    expect(usualPlan(null, SLOT, false)).toBe('regular');
    expect(usualPlan(null, SLOT)).toBe('regular');
    // An answered read decides, whatever the flag says.
    expect(usualPlan(read({ active: days }), SLOT, true)).toBe('rotation');
    expect(usualPlan(read(), SLOT, true)).toBe('regular');
  });
  it('is a day plan when the slot is pinned', () => {
    const slot = { slotIndex: SLOT, phase: 'afternoon', choice: null, baseChoice: null, dayChoice: { kind: 'rest' }, source: 'party', status: 'future' };
    expect(usualPlan(read({ days: [{ dayIndex: 0, rotationDay: null, slots: [slot] }] as unknown as ScheduleRotationsRead['days'] }), SLOT)).toBe('day');
  });
});

describe('leaveWords: a trip that cannot be left from here yet', () => {
  // Fix round 1 (A): a party raid whose party read is missing has no command; the question opens as a notice.
  const trip = bookedTrip({ slotIndex: SLOT, party: null, raidBooking: { content: 'cinder-aerie', mode: 'standard', slotIndex: SLOT, version: 1 }, deep: null, ownId: ME, level: 30 })!;
  it('says why, with one Close button', () => {
    expect(trip.command).toBeNull();
    const words = leaveWords(trip, { text: WHEN, today: false }, 'change');
    expect(words.title).toBe('You’re booked for The Cinder Aerie');
    expect(words.booked).toBe('Your party’s details didn’t load, so you can’t leave it from here yet. Try again in a moment.');
    expect(words.notice).toBe(true);
    expect(words.keep).toBe('Close');
    expect(words.after).toBe('');
  });
});
