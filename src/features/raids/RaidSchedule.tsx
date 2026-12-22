'use client';

import { useEffect, useId, useRef, useState } from 'react';
import type { DungeonMode, GameCommand, ApiErrorCode } from '@contracts/commands';
import type { RaidOwnerRead } from '@contracts/raids';
import { RULES_V4 } from '@domain/rules-v4';
import { mapBackdropCss } from '../../game/map-backdrops';
import type { ClockMode } from '../../lib/clock-setting';
import type { GameGateway } from '../../lib/api/gateway';
import { keepsAttempt } from '../../lib/api/command-attempt';
import type { ScheduleParties } from '../dungeon/DungeonPartyPanel';
import { afternoonText } from '../dungeon/party-text';
import { slotTimeText } from '../schedule/slot-time';
import { bookedTrip, tripTime } from '../schedule/booked-afternoon';
import { useLeaveBooking, type LeaveResult } from '../schedule/use-leave-booking';
import { focusLost } from '../shell/focus-lost';
import { RaidArt } from './RaidArt';
import { RaidMap } from './RaidMap';
import { TavinStory } from './TavinStory';
import { canReread, storyReached, TAVIN_STORY } from './tavin-story';
import { canBook, QUEST_NAME, raidCost, raidLevel, raidName, RAID_RESET, weekNotice, type RaidSite } from './raid-state';
import type { RaidReadState } from './useRaidRead';
import styles from './raids.module.css';

export type RaidTab = 'raids' | 'dungeon' | 'quest';
type RaidCommand = Extract<GameCommand, { kind: 'plan-solo-raid' | 'cancel-raid' | 'accept-quest' | 'finish-quest' }>;
type CommandDraft<T> = T extends RaidCommand ? Omit<T, 'operationId'> : never;
const CANCELLED = 'Raid cancelled. Your usual schedule applies.';
const tabs: readonly [RaidTab, string][] = [['raids', 'Raids'], ['dungeon', 'Dungeon'], ['quest', QUEST_NAME]];
const siteOf = (tab: RaidTab): RaidSite => tab === 'raids' ? 'ironwake-redoubt' : 'cinder-aerie';

function refusal(code?: ApiErrorCode): string {
  if (code === 'already-in-party' || code === 'conflict') return 'Leave your other planned activity first.';
  if (code === 'tournament-conflict') return 'This raid overlaps a tournament you’re in.';
  if (code === 'raid-cleared') return 'Cleared this week';
  if (code === 'raid-attempts-used') return 'No attempts left this week';
  if (code === 'processing') return 'Your weekly result is still being settled.';
  if (code === 'afternoon-started') return 'This afternoon has already started.';
  return 'Could not save. Try again.';
}

export function RaidTimes({ site, slot, clock, now }: { site: RaidSite; slot: number; clock: ClockMode; now: number }) {
  const start = slot * RULES_V4.clock.slotMs;
  const raid = site === 'ironwake-redoubt';
  return <dl className={styles.times}>
    <div><dt>Afternoon</dt><dd>{slotTimeText(start, now, clock)}</dd></div>
    {raid && <div><dt>Evening</dt><dd>{slotTimeText(start + RULES_V4.clock.slotMs, now, clock)}</dd></div>}
    <div><dt>Ends {slotTimeText(start + (raid ? 2 : 1) * RULES_V4.clock.slotMs, now, clock)}</dt><dd>{raidCost(site)} base stamina</dd></div>
  </dl>;
}

export function RaidSchedule({ state, initial, initialPanel = 'list', level, clock, now, parties, gateway, refreshOwner, refreshCalendar, onBack, onWatch, onHome }: {
  state: RaidReadState; initial: RaidTab; level: number; clock: ClockMode; now: number; parties?: ScheduleParties;
  /** The panel it opens on: the tab's list, the solo panel (Ironwake's Choose solo on a schedule card) or the booking's schedule. */
  initialPanel?: 'list' | 'schedule' | 'solo'; refreshCalendar?(): Promise<unknown>;
  gateway: GameGateway; refreshOwner(): Promise<void>; onBack(): void; onWatch(id: string): void; onHome?(): void;
}) {
  const [tab, setTab] = useState(initial);
  const [panel, setPanel] = useState<'list' | 'solo' | 'schedule'>(initialPanel);
  // An Aerie party starts on Party challenge (Avi, 11 Dec 2026); Standard is one press away until it is booked.
  const [mode, setMode] = useState<DungeonMode>('challenge');
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState('');
  const [retry, setRetry] = useState<RaidCommand | null>(null);
  const flight = useRef(false);
  const mounted = useRef(false);
  const heading = useRef<HTMLHeadingElement>(null);
  const outcome = useRef<HTMLParagraphElement>(null);
  const focusOwner = useRef<HTMLElement | null>(null);
  /** 2.0.6 Task 23: Cancel raid asks first (the same question as the Schedule's booked card). */
  const leaving = useLeaveBooking({ gateway });
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  useEffect(() => { heading.current?.focus({ preventScroll: true }); }, []);
  const { read, failed, refresh } = state;
  const booking = read?.booking ?? null;
  const watchId = read?.activeActivityId ?? null;
  const site = panel === 'schedule' && booking ? booking.content : siteOf(tab);
  const ironwake = site === 'ironwake-redoubt';
  const bookedMode = booking?.content === 'cinder-aerie' ? booking.mode === 'challenge' ? 'challenge' : 'standard' : mode;
  const pending = parties?.read.party ?? null;
  const allow = read && canBook(site, level, read.raid, booking) && !pending;
  /** Ironwake's week is spent (cleared, or both starts used): the solo panel's disabled Plan solo raid says so (2.0.4 part 3). */
  const spent = !!read && ironwake && (read.raid.cleared || read.raid.startsUsed >= 2);
  const spentId = useId();

  function choose(next: RaidTab) {
    if (flight.current) return;
    setTab(next); setPanel('list'); setStatus(''); setRetry(null);
  }
  // The focus check waits until React has drawn the outcome (8 Dec 2026): a frame requested straight from report() could
  // come before that, while the control that was pressed (Cancel raid) was still there and focused, so nothing moved the
  // focus once it fell away.
  const pendingOutcome = useRef<{ opener: HTMLElement | null } | null>(null);
  function report(text: string, opener: HTMLElement | null) {
    pendingOutcome.current = { opener };
    setStatus(text);
  }
  useEffect(() => {
    const pending = pendingOutcome.current;
    if (!pending || !status) return;
    pendingOutcome.current = null;
    const { opener } = pending;
    requestAnimationFrame(() => {
      // focusLost() also counts the menu surface, where the shell's focus rescue puts the focus when its control left.
      if (focusLost() || document.activeElement === opener && !opener?.isConnected) {
        outcome.current?.focus({ preventScroll: true });
      }
    });
  }, [status]);
  /**
   * Sends a command and settles the page. `asked` is the question's own send (Cancel raid): a refusal, an unknown outcome and the retry are
   * the question's to show then, so the page says nothing about them, and it moves the focus to the outcome only once the question has closed.
   */
  async function send(command: RaidCommand, asked = false): Promise<LeaveResult> {
    if (flight.current) return { ok: false, code: 'processing' };
    const opener = focusOwner.current;
    flight.current = true; setBusy(true); setStatus(''); setRetry(null);
    try {
      const result = await gateway.command(command);
      const [next] = await Promise.all([refresh(), (command.kind === 'plan-solo-raid' || command.kind === 'cancel-raid') && refreshCalendar?.()]);
      if (!mounted.current) return result.ok ? { ok: true } : { ok: false, code: result.code };
      if (!result.ok) {
        if (!asked) {
          if (keepsAttempt(result.code)) setRetry(command);
          report(refusal(result.code), opener);
        }
      } else if (command.kind === 'plan-solo-raid') {
        setPanel('schedule'); setStatus('');
        requestAnimationFrame(() => { if (document.activeElement === document.body) heading.current?.focus({ preventScroll: true }); });
      } else if (command.kind === 'cancel-raid') {
        setPanel('list'); setTab('raids');
        if (asked) setStatus(CANCELLED); else report(CANCELLED, opener);
      } else if (command.kind === 'finish-quest') {
        report('Prince Tavin is safe.', opener);
        void refreshOwner();
      }
      if (result.ok && !next) void refresh();
      return result.ok ? { ok: true } : { ok: false, code: result.code };
    } catch (error) {
      if (asked) throw error;
      if (mounted.current) { setRetry(command); report(refusal(), opener); }
      return { ok: false, code: 'unavailable' };
    } finally { flight.current = false; if (mounted.current) setBusy(false); }
  }
  /** Cancel raid's question (a solo booking only): the red button sends the command the question made. */
  function askCancel(opener: HTMLElement) {
    if (!booking || busy) return;
    const trip = bookedTrip({ slotIndex: booking.slotIndex, party: null, raidBooking: booking, deep: null, ownId: '', level });
    if (!trip) return;
    leaving.ask({ trip,
      time: tripTime({ slotIndex: booking.slotIndex, currentSlot: Math.floor(now / RULES_V4.clock.slotMs), nowMs: now, clock }), then: 'leave', opener,
      send: command => send(command as RaidCommand, true),
      // The question is gone and the page behind it is back: "Raid cancelled" takes the focus the cancelled booking's button left.
      done: () => { if (focusLost()) outcome.current?.focus({ preventScroll: true }); } });
  }
  function start(draft: CommandDraft<RaidCommand>, opener: HTMLElement) {
    focusOwner.current = opener;
    void send({ ...draft, operationId: crypto.randomUUID() });
  }
  function openParty(opener: HTMLElement, content: RaidSite = site) {
    if (!parties || !read) return;
    const current = parties.read.party;
    parties.open({ kind: current?.dungeonId === content ? 'roster' : 'pick', dungeonId: content, slotIndex: current?.slotIndex ?? read.slotIndex,
      ...(content === 'cinder-aerie' && (current?.dungeonMode ?? mode) === 'challenge' ? { dungeonMode: 'challenge' } : {}) }, opener);
  }
  const openSchedule = () => { void refresh(); setPanel('schedule'); };
  const openOverview = () => choose(tab);
  return <section aria-label="Raids" className={styles.board} onKeyDown={event => {
    if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); if (panel !== 'list') openOverview(); else onBack(); }
  }}>
    <div className={styles.row}>
      {tabs.map(([id, name]) => <button key={id} type="button" aria-pressed={tab === id} onClick={() => choose(id)}>{name}</button>)}
    </div>
    <h3 ref={heading} tabIndex={-1}>{tab === 'quest' && panel === 'list' ? QUEST_NAME : raidName(site)}</h3>
    {!read ? failed ? <button type="button" onClick={() => void refresh()}>Try again</button> : <p role="status">Loading…</p> :
      panel === 'schedule' && booking ? <>
        <p className={styles.callout}>{booking.mode === 'solo' ? 'Raid planned' : 'Your party is planned.'}</p>
        <RaidTimes site={site} slot={booking.slotIndex} clock={clock} now={now} />
        <p>{ironwake ? 'You depart when the afternoon starts.' : 'Your party enters when the afternoon starts.'}</p>
        {booking.content === 'cinder-aerie' && <p>{booking.mode === 'challenge' ? 'Party challenge' : 'Standard'}</p>}
        {ironwake && <p>Takes your afternoon and evening. Uses stamina once.</p>}
        {booking.mode === 'solo' ? <button type="button" aria-disabled={busy} onClick={event => askCancel(event.currentTarget)}>Cancel raid</button>
          : <button type="button" data-party-trigger onClick={event => openParty(event.currentTarget)}>View party</button>}
      </> : panel === 'solo' ? <>
        <p>Solo · You’ll fight alone.</p><p className={styles.callout}>This replaces two slots.</p>
        <p>You’ll skip your evening activity for this run.</p><RaidTimes site={site} slot={read.slotIndex} clock={clock} now={now} />
        {spent && <p id={spentId} className={styles.callout}><strong>{weekNotice(read.raid)}</strong><br />{RAID_RESET}</p>}
        <button type="button" className="primary-button" disabled={!allow} aria-disabled={busy} aria-describedby={spent ? spentId : undefined}
          onClick={event => start({ kind: 'plan-solo-raid', slotIndex: read.slotIndex }, event.currentTarget)}>Plan solo raid</button>
      </> : tab === 'quest' ? <Quest step={read.questStep} level={level} busy={busy} onHome={onHome}
        onRead={opener => start({ kind: 'accept-quest', questId: 'save-prince-tavin' }, opener)}
        onFinish={opener => start({ kind: 'finish-quest', questId: 'save-prince-tavin' }, opener)}
        onAerie={opener => openParty(opener, 'cinder-aerie')} partyAllowed={!!allow && !!parties} onSchedule={booking ? openSchedule : undefined} /> : <>
        {ironwake ? <>
          <div className={styles.stage} style={{ background: mapBackdropCss(site) }}><RaidMap site={site} ordinal={0} /></div>
          <p>Plan a raid from your afternoon schedule.</p><p>Take the causeway in five fights.</p>
          <p className={styles.callout}><strong>{weekNotice(read.raid)}</strong><br />{RAID_RESET}</p>
          <p>Level 27 · 160 minutes · Tier 25 gear is a good start.</p>
          <p>Takes your afternoon and evening. Uses stamina once.</p><p>One chest per week across Solo and Party.</p>
        </> : <>
          <p>A party dungeon above Skychain Bastion.</p><RaidArt kind="idle" width={232} />
          <p className={styles.callout}><strong>{read.aerie.chestTaken ? 'Chest already opened' : 'Weekly chest available'}</strong>
            <br />{read.aerie.chestTaken && <>You can help a party and still save Tavin.<br /></>}{RAID_RESET}</p>
          <p>Level 30 · One afternoon · Tier 27 gear is a good start. Veyr is weak to Frost.</p>
          <details><summary>Boss hints</summary><ul><li>The next breath hits the whole party.</li>
            <li>At half health, watch for a wing sweep.</li><li>Its chest takes more physical damage for a moment.</li></ul></details>
          <div className={styles.row}>
            <button type="button" aria-pressed={bookedMode === 'standard'} disabled={!!booking} onClick={() => setMode('standard')}>Standard</button>
            <button type="button" aria-pressed={bookedMode === 'challenge'} disabled={!!booking} onClick={() => setMode('challenge')}>Party challenge</button>
          </div>
          {bookedMode === 'challenge' && <p>Less recovery between rooms. Better chance of gear.</p>}
        </>}
        {level < raidLevel(site) && <p>Level {raidLevel(site)} needed</p>}
        {(read.rested === 'raid' && ironwake || read.rested === 'aerie' && !ironwake) && <p role="status">You rested instead. Too few players could enter. {ironwake
          ? 'Your attempt is still available. Your evening is free.' : 'Your chest is still available if you haven’t opened it this week.'}</p>}
        <RaidTimes site={site} slot={read.slotIndex} clock={clock} now={now} />
        {ironwake && <p><strong>Guild raids</strong> · Planned for after guilds arrive.</p>}
        {booking?.content === site && <p className={styles.callout}><strong>✓ Booked · {afternoonText(booking.slotIndex, now, clock)}</strong></p>}
        <div className={styles.row}>{watchId && <button type="button" className="primary-button" onClick={() => onWatch(watchId)}>Watch live</button>}
          {booking ? <button type="button" onClick={openSchedule}>View schedule</button> : <>
            {ironwake && <button type="button" className={watchId ? undefined : 'primary-button'} disabled={!allow} onClick={() => setPanel('solo')}>Choose solo</button>}
            <button type="button" data-party-trigger disabled={!allow || !parties} onClick={event => openParty(event.currentTarget)}>Choose party</button>
          </>}</div>
      </>}
    <div className={styles.row}><button type="button" onClick={panel === 'list' ? onBack : openOverview}>{panel === 'list' ? 'Back to Schedule' : ironwake ? 'Back to Raids' : 'Back to Dungeon'}</button>
      {retry && <button type="button" aria-disabled={busy} onClick={() => void send(retry)}>Try again</button>}</div>
    {status && <p role="status" ref={outcome} tabIndex={-1}>{status}</p>}
    {leaving.dialog}
  </section>;
}

function Quest({ step, level, busy, onRead, onFinish, onAerie, partyAllowed, onHome, onSchedule }: {
  step: RaidOwnerRead['questStep']; level: number; busy: boolean; onRead(opener: HTMLElement): void; onFinish(opener: HTMLElement): void;
  onAerie(opener: HTMLElement): void; partyAllowed: boolean; onHome?(): void; onSchedule?(): void;
}) {
  const steps = ['Read the watchkeeper’s note.', 'Clear Skychain Bastion.', 'Defeat Veyr with a party.', 'Meet Tavin at camp.'];
  const [note, message, meeting] = TAVIN_STORY;
  // 2.0.3 Quicker buttons (idea 154): Read the story again shows the parts reached inside this card; Close the story brings the focus back.
  const [reading, setReading] = useState(false);
  const again = useRef<HTMLButtonElement>(null), returning = useRef(false);
  useEffect(() => {
    if (!reading && returning.current) { returning.current = false; again.current?.focus({ preventScroll: true }); }
  }, [reading]);
  if (reading) return <>
    <p>A signal lamp still burns above Skychain Bastion.</p>
    <TavinStory parts={storyReached(step)} onClose={() => { returning.current = true; setReading(false); }} />
  </>;
  return <>
    <p>A signal lamp still burns above Skychain Bastion.</p>
    <ol className={styles.quest}>{steps.map((text, index) => <li key={text} aria-current={index === step ? 'step' : undefined}>
      <strong>{text}</strong><span>{index < step ? 'Done' : index === step ? 'Next step' : 'Waiting'}</span></li>)}</ol>
    {canReread(step) && <button ref={again} type="button" className={styles.reread} onClick={() => setReading(true)}>
      Read the story again <span aria-hidden="true">›</span></button>}
    {step < 2 && <div className={styles.callout}><strong>{note.title}</strong>
      <p>{note.text}</p></div>}
    {step === 0 && <button type="button" className="primary-button" disabled={level < 27} aria-disabled={busy} onClick={event => onRead(event.currentTarget)}>Read the note</button>}
    {step === 0 && level < 27 && <p>Level 27 needed</p>}
    {step === 1 && <p>A boss win with your party counts.</p>}
    {step === 2 && <div className={styles.callout}><strong>{message.title}</strong>
      <p>{message.text}</p><p>Bring a party to The Cinder Aerie.</p>
      <button type="button" disabled={!onSchedule && !partyAllowed} onClick={event => onSchedule ? onSchedule() : onAerie(event.currentTarget)}>
        {onSchedule ? 'View schedule' : 'Choose party'}</button>{level < 30 && <p>Level 30 needed</p>}</div>}
    {step >= 3 && <div className={styles.callout}><RaidArt kind="tavin" width={64} /><strong>{meeting.title}</strong>
      <p>{meeting.text}</p></div>}
    {step === 3 && <button type="button" className="primary-button" aria-disabled={busy} onClick={event => onFinish(event.currentTarget)}>Meet Tavin at camp</button>}
    {step === 4 && <><strong>Aerie rescuer</strong><p>Tavin’s signal lantern</p><p>You can display the lantern in your home.</p>
      {onHome && <button type="button" onClick={onHome}>Open Home</button>}</>}
  </>;
}
