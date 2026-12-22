import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { DungeonParty, DungeonPartiesRead, DungeonPartyInvite } from '@contracts/parties';
import { partyBar, seenAfter, snapshotOf, titleText, type PartyBarInput, type PartySeen } from '../../src/features/dungeon/party-bar';
import { PARTY_LATER_KEY, PARTY_SEEN_KEY, markLeft, onPartySeen, putOff, readLater, readSeen, resetPartySeenMemory, writeSeen } from '../../src/features/dungeon/party-seen';
import { slotTimeText } from '../../src/features/schedule/slot-time';

// 2.0.6 Task 21: the party bar's words and what counts as news against what this device last saw.
const SLOT_MS = 4_800_000;
const SLOT = 373_249;
const NOW = SLOT * SLOT_MS - 40 * 60_000;
const ME = 'me-1', VARRO = 'varro-1', CASSIA = 'cassia-1';
const WHEN = slotTimeText(SLOT * SLOT_MS, NOW, '12');

const invite = (over: Partial<DungeonPartyInvite> = {}): DungeonPartyInvite => ({ id: 'inv-1', partyId: 'p-1', slotIndex: SLOT, version: 1,
  inviterName: 'Varro', createdAtMs: 1000, dungeonId: 'cinder-aerie', ...over }) as DungeonPartyInvite;
const member = (id: string, name: string, status: 'leader' | 'pending' | 'accepted') => ({ inviteId: `i-${id}`, gladiatorId: id, name, status });
const party = (members: ReturnType<typeof member>[], over: Partial<DungeonParty> = {}): DungeonParty => ({ id: 'p-1', dungeonId: 'siltgate-cistern',
  slotIndex: SLOT, version: 1, dungeonMode: 'standard', members, ...over }) as DungeonParty;
const read = (over: Partial<DungeonPartiesRead> = {}): DungeonPartiesRead => ({ slotIndex: SLOT, party: null, invites: [], friends: [], departure: null, ...over });
const input = (over: Partial<PartyBarInput> = {}): PartyBarInput =>
  ({ read: read(), seen: null, later: new Set(), ownId: ME, nowMs: NOW, clock: '12', compact: false, ...over });
const led = (...friends: [string, string][]) => party([member(ME, 'Aster', 'leader'), ...friends.map(([id, name]) => member(id, name, 'accepted'))]);
const joinedOther = (...friends: [string, string][]) => party([member(VARRO, 'Varro', 'leader'), member(ME, 'Aster', 'accepted'),
  ...friends.map(([id, name]) => member(id, name, 'accepted'))]);
const seenOf = (p: DungeonParty): PartySeen => snapshotOf(read({ party: p }))!;

describe('partyBar: invites', () => {
  it('names the inviter and the place, with the time under it', () => {
    const bar = partyBar(input({ read: read({ invites: [invite()] }) }))!;
    expect(bar).toMatchObject({ key: 'invite:inv-1', tone: 'invite', title: { name: 'Varro', rest: ' invited you to ', place: 'The Cinder Aerie' },
      sub: `Party dungeon · next afternoon, ${WHEN}`, action: { label: 'Open invite', does: 'invite' }, close: 'Later' });
  });
  it('calls Ironwake Redoubt a raid', () => {
    const bar = partyBar(input({ read: read({ invites: [invite({ dungeonId: 'ironwake-redoubt' })] }) }))!;
    expect(bar.title).toEqual({ name: 'Varro', rest: ' invited you to ', place: 'Ironwake Redoubt' });
    expect(bar.sub).toBe(`Raid · next afternoon, ${WHEN}`);
  });
  it('adds Hard and the Party challenge as the invite panel says them', () => {
    const hard = partyBar(input({ read: read({ invites: [invite({ dungeonId: 'siltgate-cistern', difficulty: 'hard' })] }) }))!;
    expect(hard.title.place).toBe('Siltgate Cistern · Hard');
    const both = partyBar(input({ read: read({ invites: [invite({ dungeonId: 'siltgate-cistern', difficulty: 'hard', dungeonMode: 'challenge' })] }) }))!;
    expect(both.title.place).toBe('Siltgate Cistern · Hard · Party challenge');
    const aerie = partyBar(input({ read: read({ invites: [invite({ dungeonMode: 'challenge' })] }) }))!;
    expect(aerie.title.place).toBe('The Cinder Aerie · Party challenge');
  });
  it('uses the phone words', () => {
    const bar = partyBar(input({ compact: true, read: read({ invites: [invite()] }) }))!;
    expect(bar.sub).toBe(`Next afternoon · ${WHEN}`);
    expect(bar.action.label).toBe('Open');
    expect(bar.title).toEqual({ name: 'Varro', rest: ' invited you to ', place: 'The Cinder Aerie' });
    expect(titleText(bar)).toBe('Varro invited you to The Cinder Aerie');
  });
  it('shows the newest invite first, a put-off one gives way to the next, then to news', () => {
    const invites = [invite({ id: 'old', createdAtMs: 1000, inviterName: 'Orla' }), invite({ id: 'new', createdAtMs: 2000, inviterName: 'Cassia' })];
    expect(partyBar(input({ read: read({ invites }) }))!.key).toBe('invite:new');
    expect(partyBar(input({ read: read({ invites }), later: new Set(['new']) }))!.key).toBe('invite:old');
    expect(partyBar(input({ read: read({ invites }), later: new Set(['new', 'old']) }))).toBeNull();
    const seen = seenOf(led());
    const p = led([VARRO, 'Varro']);
    expect(partyBar(input({ read: read({ party: p, invites }), seen, later: new Set(['new', 'old']) }))!.key).toMatch(/^joined:/);
  });
  it('puts an invite before news', () => {
    const p = led([VARRO, 'Varro']);
    expect(partyBar(input({ read: read({ party: p, invites: [invite()] }), seen: seenOf(led()) }))!.tone).toBe('invite');
  });
});

describe('partyBar: news', () => {
  it('tells the leader that a friend joined', () => {
    const bar = partyBar(input({ read: read({ party: led([VARRO, 'Varro']) }), seen: seenOf(led()) }))!;
    expect(bar).toMatchObject({ tone: 'news', title: { name: 'Varro', rest: ' joined your party' },
      sub: `Siltgate Cistern · next afternoon, ${WHEN}`, action: { label: 'View party', does: 'party' }, close: 'Close' });
  });
  it('tells a member the party, not your party', () => {
    const bar = partyBar(input({ read: read({ party: joinedOther([CASSIA, 'Cassia']) }), seen: seenOf(joinedOther()) }))!;
    expect(bar.title).toEqual({ name: 'Cassia', rest: ' joined the party' });
  });
  it('joins two names that arrived together', () => {
    const bar = partyBar(input({ read: read({ party: led([VARRO, 'Varro'], [CASSIA, 'Cassia']) }), seen: seenOf(led()) }))!;
    expect(bar.title).toEqual({ name: 'Varro and Cassia', rest: ' joined your party' });
  });
  it('uses the phone sub', () => {
    const bar = partyBar(input({ compact: true, read: read({ party: led([VARRO, 'Varro']) }), seen: seenOf(led()) }))!;
    expect(bar.sub).toBe(`Next afternoon · ${WHEN}`);
  });
  it('tells that someone left, as leader and as member', () => {
    const asLeader = partyBar(input({ read: read({ party: led() }), seen: seenOf(led([VARRO, 'Varro'])) }))!;
    expect(asLeader).toMatchObject({ title: { name: 'Varro', rest: ' left your party' }, action: { label: 'View party', does: 'party' } });
    const asMember = partyBar(input({ read: read({ party: joinedOther() }), seen: seenOf(joinedOther([CASSIA, 'Cassia'])) }))!;
    expect(asMember.title).toEqual({ name: 'Cassia', rest: ' left the party' });
  });
  it('tells a join and a leave of one read together', () => {
    const swapped = partyBar(input({ read: read({ party: led([CASSIA, 'Cassia']) }), seen: seenOf(led([VARRO, 'Varro'])) }))!;
    expect(titleText(swapped)).toBe('Cassia joined and Varro left your party');
    expect(swapped).toMatchObject({ tone: 'news', action: { label: 'View party', does: 'party' } });
    const asMember = partyBar(input({ read: read({ party: joinedOther(['orla-1', 'Orla']) }), seen: seenOf(joinedOther([CASSIA, 'Cassia'])) }))!;
    expect(titleText(asMember)).toBe('Orla joined and Cassia left the party');
    // Another news than the join alone, and than the leave alone.
    const joinedOnly = partyBar(input({ read: read({ party: led([VARRO, 'Varro'], [CASSIA, 'Cassia']) }), seen: seenOf(led([VARRO, 'Varro'])) }))!;
    const leftOnly = partyBar(input({ read: read({ party: led() }), seen: seenOf(led([VARRO, 'Varro'])) }))!;
    expect(new Set([swapped.key, joinedOnly.key, leftOnly.key]).size).toBe(3);
  });
  it('names both parts of the day when an Ironwake party is cancelled', () => {
    const departure = { dungeonId: 'ironwake-redoubt', slotIndex: SLOT, activityId: null, status: 'cancelled' } as DungeonPartiesRead['departure'];
    const seen = seenOf({ ...joinedOther(), dungeonId: 'ironwake-redoubt' } as DungeonParty);
    expect(partyBar(input({ read: read({ departure }), seen }))!.sub).toBe('Your usual afternoon and evening are back.');
  });
  it('never calls the player’s own leave a cancel, also after another party of that afternoon was cancelled', () => {
    // Party A was cancelled, the player joined Varro's party B for the same afternoon and left it: the read still names A's cancel.
    const departure = { dungeonId: 'siltgate-cistern', slotIndex: SLOT, activityId: null, status: 'cancelled' } as DungeonPartiesRead['departure'];
    const seen = seenOf(joinedOther());
    expect(partyBar(input({ read: read({ departure }), seen: { ...seen, left: true } }))).toBeNull();
    // Left on another device, this one knows no more than that the cancelled party went to another place.
    expect(partyBar(input({ read: read({ departure: { ...departure!, dungeonId: 'cinder-aerie' } as DungeonPartiesRead['departure'] }), seen }))).toBeNull();
    expect(partyBar(input({ read: read({ departure }), seen }))!.title.rest).toBe(' cancelled the party');
  });
  it('says the leader cancelled, and offers the schedule', () => {
    const seen = seenOf(joinedOther());
    const departure = { dungeonId: 'siltgate-cistern', slotIndex: SLOT, activityId: null, status: 'cancelled' } as DungeonPartiesRead['departure'];
    const bar = partyBar(input({ read: read({ departure }), seen }))!;
    expect(bar).toMatchObject({ tone: 'news', title: { name: 'Varro', rest: ' cancelled the party' }, sub: 'Your usual afternoon is back.',
      action: { label: 'Open schedule', does: 'schedule' }, close: 'Close' });
  });
  it('says nothing of the player own cancel, leave, accept or create', () => {
    const departure = { dungeonId: 'siltgate-cistern', slotIndex: SLOT, activityId: null, status: 'cancelled' } as DungeonPartiesRead['departure'];
    // The own cancel: the leader who cancelled also reads the cancelled departure.
    expect(partyBar(input({ read: read({ departure }), seen: seenOf(led([VARRO, 'Varro'])) }))).toBeNull();
    // The own leave: the party is simply gone.
    expect(partyBar(input({ read: read(), seen: seenOf(joinedOther()) }))).toBeNull();
    // The own accept: the player now appears among the accepted members, and nothing else changed.
    const before = party([member(VARRO, 'Varro', 'leader'), member(ME, 'Aster', 'pending')]);
    expect(partyBar(input({ read: read({ party: joinedOther() }), seen: seenOf(before) }))).toBeNull();
    // The own create: a new party, never seen.
    expect(partyBar(input({ read: read({ party: led() }), seen: null }))).toBeNull();
  });
  it('says nothing on first sight or for a new party', () => {
    expect(partyBar(input({ read: read({ party: led([VARRO, 'Varro']) }), seen: null }))).toBeNull();
    expect(partyBar(input({ read: read({ party: led([VARRO, 'Varro']) }), seen: seenOf(led()) && { ...seenOf(led()), partyId: 'other' } }))).toBeNull();
  });
  it('says nothing for an invite only sent, declined or taken back', () => {
    const sent = party([member(ME, 'Aster', 'leader'), member(VARRO, 'Varro', 'pending')]);
    expect(partyBar(input({ read: read({ party: sent }), seen: seenOf(led()) }))).toBeNull();
    expect(partyBar(input({ read: read({ party: led() }), seen: seenOf(sent) }))).toBeNull();
  });
  it('says nothing once the slot has started', () => {
    const seen = seenOf(led());
    const bar = input({ read: read({ party: led([VARRO, 'Varro']) }), seen });
    expect(partyBar({ ...bar, nowMs: SLOT * SLOT_MS })).toBeNull();
    const departure = { dungeonId: 'siltgate-cistern', slotIndex: SLOT, activityId: null, status: 'cancelled' } as DungeonPartiesRead['departure'];
    expect(partyBar(input({ read: read({ departure }), seen: seenOf(joinedOther()), nowMs: SLOT * SLOT_MS + 1 }))).toBeNull();
  });
  it('says nothing when someone joined and left before it was seen', () => {
    // The device saw {} ; now the party is the same again.
    expect(partyBar(input({ read: read({ party: led() }), seen: seenOf(led()) }))).toBeNull();
  });
  it('says nothing for a cancelled departure of another slot', () => {
    const departure = { dungeonId: 'siltgate-cistern', slotIndex: SLOT - 1, activityId: null, status: 'cancelled' } as DungeonPartiesRead['departure'];
    expect(partyBar(input({ read: read({ departure }), seen: seenOf(joinedOther()) }))).toBeNull();
  });
});

describe('snapshotOf', () => {
  it('keeps the leader and the accepted members, and nothing for no party', () => {
    expect(snapshotOf(read())).toBeNull();
    expect(snapshotOf(read({ party: party([member(VARRO, 'Varro', 'leader'), member(ME, 'Aster', 'accepted'), member(CASSIA, 'Cassia', 'pending')]) })))
      .toEqual({ partyId: 'p-1', dungeonId: 'siltgate-cistern', slotIndex: SLOT, leaderId: VARRO, leaderName: 'Varro', accepted: [{ id: ME, name: 'Aster' }] });
  });
});

describe('seenAfter', () => {
  it('keeps the mark of a leave while the read still shows that party, and drops it with the party', () => {
    const left = { ...seenOf(joinedOther()), left: true as const };
    expect(seenAfter(read({ party: joinedOther() }), left)).toEqual(left);
    expect(seenAfter(read(), left)).toBeNull();
    expect(seenAfter(read({ party: { ...joinedOther(), id: 'p-2' } as DungeonParty }), left)).toEqual({ ...seenOf(joinedOther()), partyId: 'p-2' });
    expect(seenAfter(read({ party: joinedOther() }), null)).toEqual(seenOf(joinedOther()));
  });
});

describe('party-seen device store', () => {
  let stored: Map<string, string>;
  beforeEach(() => {
    stored = new Map();
    vi.stubGlobal('localStorage', { getItem: (key: string) => stored.get(key) ?? null, setItem: (key: string, value: string) => { stored.set(key, value); } });
    resetPartySeenMemory();
  });
  afterEach(() => vi.unstubAllGlobals());
  const seen = seenOf(led([VARRO, 'Varro']));

  it('keeps what was seen per gladiator across a reload, and clears it for no party', () => {
    writeSeen(ME, seen);
    writeSeen('other', null);
    resetPartySeenMemory();
    expect(readSeen(ME)).toEqual(seen);
    expect(readSeen('other')).toBeNull();
    writeSeen(ME, null);
    resetPartySeenMemory();
    expect(readSeen(ME)).toBeNull();
  });
  it('marks the party the player leaves, for its own gladiator only, and takes the mark back when the leave is refused', () => {
    writeSeen(ME, seen);
    // Two accounts of one device in the same party: only the one that leaves is marked.
    writeSeen('other', seen);
    let told = 0;
    const off = onPartySeen(() => { told++; });
    markLeft(ME, 'p-1', true);
    expect(told).toBe(1);
    resetPartySeenMemory();
    expect(readSeen(ME)).toEqual({ ...seen, left: true });
    expect(readSeen('other')).toEqual(seen);
    markLeft(ME, 'p-1', false);
    expect(readSeen(ME)).toEqual(seen);
    expect(told).toBe(2);
    // Another party than the one seen, and a gladiator with nothing seen: nothing to mark.
    markLeft(ME, 'p-9', true);
    markLeft('nobody', 'p-1', true);
    expect(told).toBe(2);
    expect(readSeen(ME)).toEqual(seen);
    off();
    markLeft(ME, 'p-1', true);
    expect(told).toBe(2);
  });
  it('keeps that mark in memory while the device refuses writes', () => {
    vi.stubGlobal('localStorage', { getItem: () => null, setItem: () => { throw new Error('full'); } });
    writeSeen(ME, seen);
    markLeft(ME, 'p-1', true);
    expect(readSeen(ME)).toEqual({ ...seen, left: true });
  });
  it('reads broken storage as nothing seen and nothing put off', () => {
    stored.set(PARTY_SEEN_KEY, 'not json');
    stored.set(PARTY_LATER_KEY, '[1,2');
    expect(readSeen(ME)).toBeNull();
    expect(readLater(ME).size).toBe(0);
    stored.set(PARTY_SEEN_KEY, JSON.stringify({ [ME]: { partyId: 5, accepted: 'x' } }));
    stored.set(PARTY_LATER_KEY, JSON.stringify({ [ME]: 'inv-1' }));
    expect(readSeen(ME)).toBeNull();
    expect(readLater(ME).size).toBe(0);
    vi.stubGlobal('localStorage', undefined);
    expect(readSeen(ME)).toBeNull();
    expect(() => writeSeen(ME, seen)).not.toThrow();
    expect(readSeen(ME)).toEqual(seen);
  });
  it('answers from memory while the device refuses writes', () => {
    vi.stubGlobal('localStorage', { getItem: () => null, setItem: () => { throw new Error('full'); } });
    putOff(ME, 'inv-1');
    writeSeen(ME, seen);
    expect([...readLater(ME)]).toEqual(['inv-1']);
    expect(readSeen(ME)).toEqual(seen);
  });
  it('keeps the newest 20 put-off invites per gladiator', () => {
    for (let i = 0; i < 25; i++) putOff(ME, `inv-${i}`);
    putOff('other', 'inv-x');
    resetPartySeenMemory();
    const later = [...readLater(ME)];
    expect(later).toHaveLength(20);
    expect(later[0]).toBe('inv-5');
    expect(later[19]).toBe('inv-24');
    expect([...readLater('other')]).toEqual(['inv-x']);
  });
});
