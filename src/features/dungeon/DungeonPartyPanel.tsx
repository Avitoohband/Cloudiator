'use client';

import { useEffect, useId, useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import type { GameCommand } from '@contracts/commands';
import type { DatedPartyChoice, DatedPartyDestination, DungeonPartiesRead, DungeonPartyCommand, DungeonPartyInvite } from '@contracts/parties';
import type { PveRoleSummary } from '@contracts/roles';
import { CATALOG_V2 } from '@domain/catalog-v2';
import { GatewayReadError, type GameGateway } from '../../lib/api/gateway';
import { keepsAttempt } from '../../lib/api/command-attempt';
import type { DisplayClock } from '../../game/display-clock';
import { useClockMode } from '../../lib/clock-setting';
import { placeCard } from '../character/ProfileCard';
import { useMinuteNow } from '../schedule/use-minute-now';
import { slotTimeText } from '../schedule/slot-time';
import { RULES_V1 } from '@domain/rules-v1';
import { HARD_CHALLENGE_HINT, HARD_REST_NOTICE } from '../schedule/HardDifficulty';
import { bookedPartyTrip, tripTime } from '../schedule/booked-afternoon';
import { useLeaveBooking, type LeaveResult } from '../schedule/use-leave-booking';
import { focusLost } from '../shell/focus-lost';
import type { MenuPlace } from '../shell/menu-prefs';
import { pveRoleLabel } from '../roles/role-text';
import { RaidTimes } from '../raids/RaidSchedule';
import { raidCost, raidLevel, raidName, raidSite } from '../raids/raid-state';
import { afternoonText, dungeonName, INVITE_CLOSED, PARTY_CANCELLED, PARTY_CHANGED, partyInviteText, partyRefusal } from './party-text';
import styles from './DungeonPartyPanel.module.css';

export type PartyEntry = { kind: 'invite'; invite: DungeonPartyInvite }
  | ({ kind: 'pick' | 'roster'; slotIndex: number } & DatedPartyChoice);
export type ScheduleParties = { read: DungeonPartiesRead; open(entry: PartyEntry, opener: HTMLElement): void;
  /** The party window's own refresh: the party read, the raids and the calendar (2.0.6 Task 22: the booked card leaves through it too). */
  refresh(): Promise<DungeonPartiesRead | null> };

type Unsent<T> = T extends DungeonPartyCommand ? Omit<T, 'operationId'> : never;
type Flight = { command: DungeonPartyCommand; name: string | null };
type InviteRead = { kind: 'ready'; invite: DungeonPartyInvite } | { kind: 'expired' | 'failed' };
const SEAT_LABEL = { leader: 'Leader', pending: 'Invite sent', accepted: 'Accepted' } as const;
/** A raid party seats the leader and up to two friends. */
const RAID_FRIENDS = 2;

function Seat({ name, status, level, role, action }: {
  name: string; status?: string; level?: number; role?: PveRoleSummary | null; action?: ReactNode;
}) {
  return <li className={styles.seat}><strong>{name}{level !== undefined && <small>Level {level}</small>}
    {role !== undefined && <small>{pveRoleLabel(role)}</small>}</strong>
    {status && <span className={styles.seatState}>{status}</span>}{action}</li>;
}

export function DungeonPartyPanel({ entry, data, owner, baseStamina, gateway, clock, compact, menuPlace, onCover, onShows, onClose, onWatch, refresh, onOpenRoles }: {
  entry: PartyEntry; data: DungeonPartiesRead; owner: { gladiatorId: string; name: string }; baseStamina: number;
  gateway: GameGateway; clock: DisplayClock; compact: boolean; menuPlace: MenuPlace;
  onCover(value: boolean): void;
  /** Whether the window shows the player's party (its seats, or how it ended): the party bar then has nothing new to tell about it. */
  onShows(value: boolean): void;
  onClose(): void; onWatch(activityId: string, destination: DatedPartyDestination): void;
  refresh(): Promise<DungeonPartiesRead | null>;
  onOpenRoles?(opener: HTMLElement): void;
}) {
  const heading = useRef<HTMLHeadingElement>(null);
  const body = useRef<HTMLDivElement>(null);
  const id = useId();
  const [position, setPosition] = useState<CSSProperties>();
  const [view, setView] = useState(entry.kind);
  const [inviteRead, setInviteRead] = useState<InviteRead | null>(null);
  const [lookup, setLookup] = useState(0);
  const [notice, setNotice] = useState('');
  const [completed, setCompleted] = useState('');
  const [busy, setBusy] = useState(false);
  const [retry, setRetry] = useState<Flight | null>(null);
  const [refreshNeeded, setRefreshNeeded] = useState(false);
  const [seatAnnouncement, setSeatAnnouncement] = useState('');
  // Approved 10 Dec 2026 (Aerie confirm mockup): a new raid party is picked first and booked only by Confirm trip.
  const [picked, setPicked] = useState<string[]>([]);
  const previousParty = useRef<DungeonPartiesRead['party']>(null);
  const mounted = useRef(false);
  const inFlight = useRef(false);
  /** 2.0.6 Task 23: Leave party and Cancel party ask first (the same question as the Schedule's booked card); Cancel invite and Decline stay immediate. */
  const leaving = useLeaveBooking({ gateway, ownId: owner.gladiatorId });
  const clockMode = useClockMode();
  const now = useMinuteNow(clock);
  const inviteId = entry.kind === 'invite' ? entry.invite.id : null;
  const currentInvite = data.invites.find(invite => invite.id === inviteId);
  const invite = inviteRead?.kind === 'ready' && currentInvite
    ? currentInvite.version >= inviteRead.invite.version ? currentInvite : inviteRead.invite : undefined;
  const expired = inviteRead?.kind === 'expired' || (inviteRead?.kind === 'ready' && !currentInvite);
  const chosen = entry.kind === 'invite' ? invite ?? (inviteRead?.kind === 'ready' ? inviteRead.invite : entry.invite) : entry;
  const site = raidSite(chosen.dungeonId) ? chosen.dungeonId : null;
  const ironwake = site === 'ironwake-redoubt';
  const dungeon = raidSite(chosen.dungeonId) ? { id: chosen.dungeonId, name: raidName(chosen.dungeonId), requiredLevel: raidLevel(chosen.dungeonId) }
    : CATALOG_V2.dungeons[chosen.dungeonId];
  const cost = site ? raidCost(site) : baseStamina;
  const mode = chosen.dungeonMode ?? 'standard';
  const hard = !site && chosen.difficulty === 'hard';
  const time = afternoonText(chosen.slotIndex, now, clockMode);
  const party = data.party?.slotIndex === chosen.slotIndex && data.party.dungeonId === chosen.dungeonId
    && (data.party.dungeonMode ?? 'standard') === mode && (data.party.difficulty === 'hard') === hard ? data.party : null;
  const departure = data.departure?.slotIndex === chosen.slotIndex && data.departure.dungeonId === chosen.dungeonId ? data.departure : null;
  const leader = party?.members.some(member => member.status === 'leader' && member.gladiatorId === owner.gladiatorId) ?? false;
  const title = view === 'invite' ? ironwake ? 'Raid invite' : 'Dungeon invite' : view === 'pick' ? 'Choose party' : ironwake ? 'Raid party' : 'Dungeon party';
  const showsParty = view === 'roster' && !completed && !!(party || departure);
  const times = site && <RaidTimes site={site} slot={chosen.slotIndex} clock={clockMode} now={now} />;

  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);

  useEffect(() => { onShows(showsParty); return () => onShows(false); }, [showsParty, onShows]);

  useEffect(() => {
    const previous = previousParty.current;
    previousParty.current = party;
    if (!party || party.version === previous?.version && party.id === previous.id) return;
    const changed = party.members.filter(member => member.status !== 'leader' &&
      !previous?.members.some(old => old.inviteId === member.inviteId && old.status === member.status));
    if (changed.length) setSeatAnnouncement(changed.map(member => `${member.name} · ${SEAT_LABEL[member.status]}`).join(' · '));
    else if (previous && party.members.length < previous.members.length) setSeatAnnouncement('Open seat');
  }, [party]);

  useLayoutEffect(() => {
    const schedule = document.querySelector<HTMLElement>('[data-menu-surface="schedule"]');
    if (compact || !schedule) { onCover(compact); setPosition(undefined); return; }
    const update = () => {
      const rect = schedule.getBoundingClientRect();
      const height = Math.min(530, window.innerHeight - 76);
      const position = placeCard(null, { width: 405, height }, { width: window.innerWidth, height: window.innerHeight }, { place: menuPlace, panel: rect });
      const top = Math.max(position.top, Math.min(160, window.innerHeight - height - 16));
      setPosition({ left: position.left, top, width: position.width });
      onCover(!!position.covers);
    };
    update();
    const observer = new ResizeObserver(update);
    observer.observe(schedule);
    window.addEventListener('resize', update);
    return () => { observer.disconnect(); window.removeEventListener('resize', update); };
  }, [compact, menuPlace, onCover]);

  useLayoutEffect(() => {
    body.current?.scrollTo({ top: 0 });
    heading.current?.focus({ preventScroll: true });
    // Schedule itself takes opening focus in an effect when opened from Notifications.
    const frame = requestAnimationFrame(() => heading.current?.focus({ preventScroll: true }));
    return () => cancelAnimationFrame(frame);
  }, [view]);

  useEffect(() => {
    if (!inviteId || view !== 'invite' || !gateway.dungeonParties) return;
    let visible = true;
    void gateway.dungeonParties(inviteId).then(value => {
      if (!visible) return;
      const wanted = value.invites.find(item => item.id === inviteId);
      setInviteRead(wanted ? { kind: 'ready', invite: wanted } : { kind: 'expired' });
    }, error => {
      if (!visible) return;
      setInviteRead({ kind: error instanceof GatewayReadError && (error.code === 'expired' || error.code === 'not-found') ? 'expired' : 'failed' });
    });
    return () => { visible = false; };
  }, [gateway, inviteId, lookup, view]);

  const changeView = (next: typeof view) => { setNotice(''); setRetry(null); setPicked([]); setView(next); };
  const run = async (flight: Flight): Promise<DungeonPartiesRead | null> => {
    if (inFlight.current) return null;
    inFlight.current = true;
    setBusy(true);
    setNotice('');
    setRetry(null);
    try {
      const result = await gateway.command(flight.command);
      if (!mounted.current) { void refresh(); return null; }
      if (!result.ok) {
        setNotice(partyRefusal(result.code, flight.name));
        if (keepsAttempt(result.code)) setRetry(flight);
        if (result.code === 'conflict' || result.code === 'expired' || result.code === 'afternoon-started') await refresh();
        return null;
      }
      const { command } = flight;
      const next = await refresh();
      if (!mounted.current) return null;
      if (command.kind === 'leave-dungeon-party') { onClose(); return null; }
      if (command.kind === 'cancel-dungeon-party') setCompleted(PARTY_CANCELLED);
      else if (command.kind === 'answer-dungeon-party-invite' && command.decision === 'decline') setCompleted('Invite declined.');
      else {
        if (!next) setRefreshNeeded(true);
        setView('roster');
      }
      return next;
    } catch {
      if (mounted.current) { setNotice(PARTY_CHANGED); setRetry(flight); }
      return null;
    } finally {
      inFlight.current = false;
      if (mounted.current) setBusy(false);
    }
  };
  /**
   * The question's red button sends here (the window's own sender: its refreshes, its closing or its "cancelled" page). The refusal is the
   * question's to show, so nothing is said twice in the window and no second retry button appears behind it.
   */
  const sendLeave = async (command: GameCommand): Promise<LeaveResult> => {
    if (inFlight.current) return { ok: false, code: 'processing' };
    inFlight.current = true;
    setBusy(true);
    setNotice('');
    setRetry(null);
    try {
      const result = await gateway.command(command);
      if (!mounted.current) { void refresh(); return result.ok ? { ok: true } : { ok: false, code: result.code }; }
      if (!result.ok) {
        if (result.code === 'conflict' || result.code === 'expired' || result.code === 'afternoon-started') await refresh();
        return { ok: false, code: result.code };
      }
      await refresh();
      if (!mounted.current) return { ok: true };
      if (command.kind === 'leave-dungeon-party') onClose(); else setCompleted(PARTY_CANCELLED);
      return { ok: true };
    } finally {
      inFlight.current = false;
      if (mounted.current) setBusy(false);
    }
  };
  /** Asks first, from the exit button `opener`; once the question has closed the focus never stays on the page behind. */
  const askLeave = (opener: HTMLElement) => {
    if (!party) return;
    leaving.ask({ trip: bookedPartyTrip(party, owner.gladiatorId), time: tripTime({ slotIndex: party.slotIndex,
      currentSlot: Math.floor(now / RULES_V1.clock.slotMs), nowMs: now, clock: clockMode }), then: 'leave', opener, send: sendLeave,
    done: () => { if (focusLost()) heading.current?.focus({ preventScroll: true }); } });
  };
  const send = (command: Unsent<DungeonPartyCommand>, name: string | null = null) =>
    void run({ command: { ...command, operationId: crypto.randomUUID() }, name });
  const back = <button type="button" onClick={onClose}>Back to Schedule</button>;
  const action = (label: string, send: (opener: HTMLElement) => void, options?: { primary?: boolean; name?: string }) =>
    <button type="button" className={options?.primary ? styles.primary : undefined} aria-label={options?.name} aria-disabled={busy || undefined}
      onClick={event => { if (!busy) send(event.currentTarget); }}>{label}</button>;
  const context = <p className={styles.context}>{dungeon.name} · {time}</p>;
  const difficulty = (isHard: boolean) => isHard && <p className={styles.copy}>Difficulty · <strong>Hard</strong></p>;
  const consent = hard && <>{difficulty(hard)}<p className={styles.copy}>All players must accept this difficulty.</p></>;
  const challenge = mode === 'challenge' && <p className={styles.copy}>{site ? 'Party challenge'
    : `Party challenge · ${hard ? HARD_CHALLENGE_HINT : 'Needs 2 players. Falls back to the standard run.'}`}</p>;
  let content: ReactNode;
  let announcement = '';
  if (completed) {
    announcement = completed;
    content = <><p className={styles.note}>{completed}</p><footer className={styles.foot}>{back}</footer></>;
  } else if (view === 'invite') {
    if (expired) announcement = INVITE_CLOSED;
    content = expired ? <><p className={styles.note}>{INVITE_CLOSED}</p><footer className={styles.foot}>{back}</footer></>
      : inviteRead?.kind === 'failed' ? <footer className={styles.foot}><button type="button" onClick={() => { setInviteRead(null); setLookup(value => value + 1); }}>Try again</button>{back}</footer>
      : <>
        <p className={styles.context}>{entry.kind === 'invite' && partyInviteText(entry.invite.inviterName, dungeon.id)}</p>
        {times ?? <><p>{time}</p><p>{cost} base stamina</p></>}
        {consent}{challenge}
        <p className={styles.copy}>{ironwake ? 'If you accept, this raid takes your afternoon and evening.' : 'If you accept, you’ll do this dungeon for one afternoon.'}</p>
        <p className={styles.copy}>Your Regular schedule stays the same.</p>
        <footer className={styles.foot}>{invite && <>
          {action('Accept', () => {
            setInviteRead({ kind: 'ready', invite });
            send({ kind: 'answer-dungeon-party-invite', inviteId: invite.id, expectedVersion: invite.version, decision: 'accept' }, owner.name);
          }, { primary: true })}
          {action('Decline', () => send({ kind: 'answer-dungeon-party-invite', inviteId: invite.id, expectedVersion: invite.version, decision: 'decline' }))}
        </>}</footer>
      </>;
  } else if (departure && (view === 'roster' || party)) {
    const watch = departure.activityId && (departure.status === 'entering' || departure.status === 'regrouped') ? departure.activityId : null;
    const lines = {
      preparing: 'Getting your party ready…',
      entering: `Your party is entering ${dungeon.name}.`,
      regrouped: 'Your party could not enter together. You joined automatic grouping.',
      cancelled: PARTY_CANCELLED,
      rest: site ? 'You rested instead. Too few players could enter.' : 'Resting',
    };
    announcement = departure.restReason === 'hard-locked' ? HARD_REST_NOTICE : lines[departure.status];
    content = <>{departure.status === 'preparing' && context}<p className={styles.note}>{announcement}</p>
      {difficulty(departure.difficulty === 'hard')}
      {departure.challengeFallback && <p>{departure.difficulty === 'hard'
        ? 'You entered Standard on Hard because fewer than 2 players could join.'
        : 'Too few players for the challenge. You entered the standard run.'}</p>}
      {departure.members && departure.members.length > 0 && <>
        <p className={styles.copy}>Roles locked for this run.</p>
        <ul>{departure.members.map(member => <Seat key={member.gladiatorId} name={member.name} role={member.pveRole} />)}</ul>
      </>}
      {departure.status === 'rest' && site && <p>{ironwake ? 'Your attempt is still available. Your evening is free.'
        : 'Your chest is still available if you haven’t opened it this week.'}</p>}
      {departure.status !== 'preparing' && <footer className={styles.foot}>{watch && action('Watch live', () => onWatch(watch, chosen.dungeonId), { primary: true })}{back}</footer>}</>;
  } else if (view === 'pick') {
    const friends = data.friends.filter(friend => !party?.members.some(member => member.gladiatorId === friend.gladiatorId));
    const hasRoom = !party || (leader && party.members.length < 3);
    const create = (targetGladiatorId: string) => ({ kind: 'create-dungeon-party' as const, slotIndex: chosen.slotIndex,
      ...(raidSite(dungeon.id) ? { dungeonId: dungeon.id } : { dungeonId: dungeon.id, ...(hard ? { difficulty: 'hard' as const } : {}) }),
      ...(mode === 'challenge' ? { dungeonMode: mode } : {}), targetGladiatorId });
    // A new raid party (The Cinder Aerie, Ironwake) books the afternoon, so friends are only marked until Confirm trip.
    const confirmStep = !!site && !party;
    const chosenFriends = picked.flatMap(id => friends.filter(friend => friend.gladiatorId === id));
    const confirmTrip = async () => {
      const [first, ...rest] = chosenFriends;
      if (!first || busy) return;
      let next = await run({ command: { ...create(first.gladiatorId), operationId: crypto.randomUUID() }, name: first.name });
      for (const friend of rest) {
        const booked = next?.party;
        if (!booked) break;
        next = await run({ command: { kind: 'invite-to-dungeon-party', partyId: booked.id, expectedVersion: booked.version,
          targetGladiatorId: friend.gladiatorId, operationId: crypto.randomUUID() }, name: friend.name });
      }
    };
    const toggle = (friendId: string, name: string) => {
      const on = picked.includes(friendId);
      const full = !on && picked.length >= RAID_FRIENDS;
      return <button type="button" className={on ? styles.added : undefined} aria-pressed={on} aria-label={`Add ${name}`}
        aria-disabled={busy || full || undefined}
        onClick={() => { if (!busy && !full) setPicked(list => on ? list.filter(id => id !== friendId) : [...list, friendId]); }}>{on ? 'Added ✓' : 'Add'}</button>;
    };
    content = <>{context}<p>Level {dungeon.requiredLevel} · {cost} base stamina</p>{times}
      {site && <p className={styles.copy}>Bring at least 2 players. A pair gets a hired fighter.</p>}
      {ironwake && <p className={styles.copy}>This replaces two slots. You’ll skip your evening activity for this run.</p>}
      {consent}{challenge}
      {!confirmStep && <p className={styles.copy}>For this run only. Your Regular schedule stays the same.</p>}
      <h3>Friends</h3>
      <ul>{friends.map(friend => <Seat key={friend.gladiatorId} name={friend.name} level={friend.level}
        status={friend.level < dungeon.requiredLevel ? `Level ${dungeon.requiredLevel} needed` : undefined}
        action={!(hasRoom && friend.level >= dungeon.requiredLevel) ? undefined : confirmStep ? toggle(friend.gladiatorId, friend.name)
          : action('Invite', () => send(party
            ? { kind: 'invite-to-dungeon-party', partyId: party.id, expectedVersion: party.version, targetGladiatorId: friend.gladiatorId }
            : create(friend.gladiatorId), friend.name),
          { name: `Invite ${friend.name}`, primary: true })} />)}</ul>
      {(!hasRoom || !friends.some(friend => friend.level >= dungeon.requiredLevel)) && <p className={styles.copy}>No friends can join this run.</p>}
      {confirmStep && <p className={styles.summary} aria-live="polite">
        {chosenFriends.length ? `Party: ${[owner.name, ...chosenFriends.map(friend => friend.name)].join(' + ')}` : 'Add at least 1 friend.'}
        <small>{ironwake ? 'Confirm books your next afternoon and evening for this run only.' : 'Confirm books your next afternoon for this trip only.'} Your Regular schedule comes back after.</small></p>}
      <footer className={styles.foot}>{back}
        {confirmStep && <button type="button" className={styles.primary} disabled={!chosenFriends.length}
          aria-disabled={busy || undefined} data-sound={busy ? undefined : 'confirm'} onClick={() => void confirmTrip()}>Confirm trip</button>}</footer></>;
  } else if (party) {
    const full = party.members.filter(member => member.status !== 'pending').length === 3;
    const ownRole = party.members.find(member => member.gladiatorId === owner.gladiatorId)?.pveRole;
    announcement = full ? 'Party full' : leader ? seatAnnouncement : 'You’re in the party.';
    const waiting = party.members.filter(member => member.status === 'pending');
    const noneAccepted = !party.members.some(member => member.status === 'accepted');
    const start = slotTimeText(chosen.slotIndex * RULES_V1.clock.slotMs, now, clockMode);
    content = <>{site ? <p className={styles.booked}><strong>✓ Booked: {dungeon.name}</strong>{time}. Your party enters when it starts.</p> : context}
      {difficulty(party.difficulty === 'hard')}
      {!leader && <p className={styles.note}>You’re in the party.</p>}
      {full && <p className={styles.note}>Party full</p>}
      <ul>{party.members.map(member => <Seat key={member.gladiatorId} name={member.name} status={SEAT_LABEL[member.status]}
        role={member.status === 'pending' ? undefined : member.pveRole}
        action={leader && member.status === 'pending' ? action('Cancel invite', () => send({ kind: 'cancel-dungeon-party-invite',
          partyId: party.id, inviteId: member.inviteId, expectedVersion: party.version }), { name: `Cancel invite for ${member.name}` }) : undefined} />)}
        {Array.from({ length: Math.max(0, 3 - party.members.length) }, (_, index) => site && party.members.length === 2 && party.members.every(member => member.status !== 'pending')
          ? <Seat key={index} name="Hired fighter" status="Fills an open seat at departure." /> : <Seat key={index} name="Open seat" />)}</ul>
      {site && waiting.length > 0 && (noneAccepted
        ? <p className={styles.warn}>{waiting.map(member => member.name).join(' and ')} {waiting.length > 1 ? 'have' : 'has'} until {start} to accept. If no friend has accepted by then, you rest instead and no stamina is used.</p>
        : <p>Waiting for your party. An invite takes a seat until it’s answered.</p>)}
      {ownRole !== undefined && <>
        <div className={styles.entry}>
          <div><strong>Your role</strong><small>{pveRoleLabel(ownRole)}</small></div>
          {onOpenRoles && <button type="button" onClick={event => onOpenRoles(event.currentTarget)}>Change role</button>}
        </div>
        <p className={styles.roleNote}>Roles lock at departure. Any mix of roles can enter.</p>
      </>}
      {!site && <p className={styles.copy}>Your party enters when the afternoon starts.</p>}
      <p className={styles.copy}>Entry depends on level and stamina.</p>
      <footer className={styles.foot}>
        {site && <button type="button" className={styles.primary} onClick={onClose}>Done</button>}
        {leader && party.members.length < 3 && action('Invite players', () => changeView('pick'), { primary: !site })}
        {leader ? action(site ? 'Cancel trip' : 'Cancel party', askLeave) : action('Leave party', askLeave)}
      </footer></>;
  } else {
    announcement = refreshNeeded ? PARTY_CHANGED : 'Getting your party ready…';
    content = <>{context}<p className={styles.note}>{announcement}</p>
      {refreshNeeded && <footer className={styles.foot}>{action('Try again', () => void refresh().then(value => { if (value && mounted.current) setRefreshNeeded(false); }))}{back}</footer>}</>;
  }

  return <section className={styles.panel} style={position} role="dialog" aria-labelledby={id} data-dungeon-party=""
    onKeyDown={event => { if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); onClose(); } }}>
    <header className={styles.head}><h2 tabIndex={-1} ref={heading} id={id}>{title}</h2>
      <button className={styles.close} type="button" data-sound="close" aria-label="Back to Schedule" onClick={onClose}>×</button></header>
    <div className={styles.body} ref={body}>
      {content}
      <p className={styles.sr} role="status">{notice || announcement}</p>
      {notice && <p className={styles.note}>{notice}</p>}
      {retry && action('Try again', () => void run(retry))}
    </div>
    {leaving.dialog}
  </section>;
}
