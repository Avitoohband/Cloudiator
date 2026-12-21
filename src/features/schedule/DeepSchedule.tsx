'use client';

import { useEffect, useRef, useState, type ReactNode } from 'react';
import type { DeepDepth, GameCommand } from '@contracts/commands';
import type { HardModeState } from '@contracts/hard-mode';
import type { DeepBookingReceipt, DeepRead, OwnerState } from '@contracts/reads';
import type { GameGateway } from '../../lib/api/gateway';
import type { ClockMode } from '../../lib/clock-setting';
import { RULES_V1 } from '@domain/rules-v1';
import { applyDeepBookingReceipt, DEEP_NEXT_ATTEMPT, DEEP_RESET_NOTICE } from './deep-schedule-state';
import { HARD_DEPTH_LOCK, HARD_REST_NOTICE, HardDifficulty } from './HardDifficulty';
import { scheduleRefusal } from './schedule-text';
import { slotTimeText } from './slot-time';
import styles from './PvePicker.module.css';

const depths = [15, 20, 25, 30] as const;
type ReservationCommand = Extract<GameCommand, { kind: 'plan-deep' | 'cancel-deep' }>;

/**
 * The Deep's own schedule (one afternoon, booked apart from the Regular schedule). 2.0.4 part 3 (design Decision 7): the picker's
 * Plan The Deep opens it at the card's depth and difficulty (`initialDepth`, `initialHard`) until the Deep read says what is booked;
 * Escape inside it goes back to the schedule (and only that: the menu stays open).
 */
export function DeepSchedule({ owner, gateway, partySlot, nowMs, slot, clock, refresh, onBack, onWatch, preparation, hardMode, initialDepth = 15, initialHard = false }: {
  owner: OwnerState; gateway: GameGateway; partySlot?: number; nowMs: number; slot: number | null; clock: ClockMode;
  refresh(): Promise<void>; onBack(): void; onWatch?: (id: string) => void;
  preparation?: ReactNode;
  hardMode: HardModeState | null;
  initialDepth?: DeepDepth;
  initialHard?: boolean;
}) {
  const [depth, setDepth] = useState<DeepDepth>(initialDepth);
  const [hard, setHard] = useState(initialHard);
  const [read, setRead] = useState<DeepRead | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const operation = useRef<ReservationCommand | null>(null);
  const ticket = useRef(0);
  const inFlight = useRef(false);
  const current = useRef(true);
  const focusBack = useRef<HTMLButtonElement>(null);
  const action = useRef<HTMLButtonElement>(null);
  const resultFocus = useRef(false);
  useEffect(() => {
    current.current = true;
    focusBack.current?.focus({ preventScroll: true });
    return () => { current.current = false; ticket.current++; };
  }, []);
  useEffect(() => {
    const serial = ++ticket.current;
    // Re-read when the published slot changes, including the first booking in a new UTC week.
    operation.current = null;
    if (!gateway.deep || owner.progression.level < 15) return;
    gateway.deep().then(value => {
      if (ticket.current !== serial) return;
      setRead(value);
      // A booking says what is planned; without one the choice the schedule opened with stays.
      if (value.booking) { setDepth(value.booking.depth); setHard(value.booking.difficulty === 'hard'); }
    }, () => {
      if (ticket.current === serial) setError(scheduleRefusal('unavailable'));
    });
  }, [gateway, owner.progression.level, slot]);
  useEffect(() => {
    if (!resultFocus.current) return;
    resultFocus.current = false;
    (action.current ?? focusBack.current)?.focus({ preventScroll: true });
  }, [read, error]);
  const active = owner.currentActivity?.kind === 'deep' && owner.currentActivity.status === 'active' ? owner.currentActivity : null;
  const booked = read?.booking?.status === 'planned' ? read.booking : null;
  const matchesBooking = booked?.depth === depth && (booked.difficulty === 'hard') === hard;
  const bookedHard = booked?.difficulty === 'hard';
  const hardUnlocked = hardMode?.unlockedDepths.includes(depth) ?? (bookedHard && booked.depth === depth);
  const blocked = read !== null && partySlot === read.slotIndex;
  const canPlan = read && !read.attemptUsed && !blocked && owner.progression.level >= depth && (!hard || hardUnlocked);
  function choose(value: DeepDepth, hardChoice: boolean) {
    operation.current = null;
    setDepth(value); setHard(hardChoice); setError('');
  }
  async function save(kind: 'plan-deep' | 'cancel-deep') {
    if (!read || inFlight.current || (kind === 'plan-deep' ? !canPlan : !booked)) return;
    const version = booked?.version;
    const slotIndex = booked?.slotIndex ?? read.slotIndex;
    const intended = { kind, operationId: crypto.randomUUID(), slotIndex, ...(version === undefined ? {} : { expectedVersion: version }) };
    const command: ReservationCommand = operation.current?.kind === kind ? operation.current
      : kind === 'plan-deep' ? { ...intended, kind, depth, ...(hard ? { difficulty: 'hard' } : {}) } : { ...intended, kind };
    const serial = ++ticket.current;
    operation.current = command;
    inFlight.current = true;
    setBusy(true); setError('');
    try {
      const result = await gateway.command<DeepBookingReceipt>(command);
      if (!current.current || serial !== ticket.current) return;
      resultFocus.current = document.activeElement === action.current && action.current?.matches(':focus-visible') === true;
      if (result.ok) {
        operation.current = null;
        const latest = await gateway.deep?.().catch(() => null);
        if (!current.current || serial !== ticket.current) return;
        const updated = latest ?? applyDeepBookingReceipt(read, result.value);
        setRead(updated); setDepth(updated.booking?.depth ?? depth);
        setHard(updated.booking?.difficulty === 'hard');
        await refresh();
      } else {
        if (!['processing', 'unavailable', 'rate-limited'].includes(result.code)) operation.current = null;
        if (result.code === 'conflict' || result.code === 'daily-limit') {
          const newer = await gateway.deep?.().catch(() => null);
          if (!current.current || serial !== ticket.current) return;
          if (newer) {
            setRead(newer); setDepth(newer.booking?.depth ?? depth); setHard(newer.booking?.difficulty === 'hard');
          }
          if (newer?.attemptUsed && result.code === 'daily-limit') return;
        }
        setError(result.code === 'already-in-party' ? 'Leave your dungeon party first.' : scheduleRefusal(result.code));
      }
    } catch {
      if (current.current && serial === ticket.current) setError(scheduleRefusal('unavailable'));
    } finally {
      inFlight.current = false;
      if (current.current) setBusy(false);
    }
  }
  const time = booked ? slotTimeText(booked.slotIndex * RULES_V1.clock.slotMs, nowMs, clock) : null;
  return <section className={styles.deep} aria-label="The Deep" onKeyDown={event => {
    // Each layer closes only itself: an inner layer that handled this Escape has called preventDefault.
    if (event.key !== 'Escape' || event.defaultPrevented) return;
    event.preventDefault(); event.stopPropagation(); onBack();
  }}>
    <h4>The Deep</h4>
    <p>45 base stamina</p>
    <p>{DEEP_RESET_NOTICE}</p>
    <p>For this afternoon only. Your Regular schedule stays the same.</p>
    <div className={styles.depths}>
      {depths.map(value => <button key={value} type="button" aria-label={`Depth ${value}`} aria-pressed={depth === value}
        disabled={owner.progression.level < value || busy || !!read?.attemptUsed}
        onClick={() => { if (depth !== value) choose(value, booked?.depth === value && booked.difficulty === 'hard'); }}>
        Depth {value}{owner.progression.level < value && <small> · Level {value} needed</small>}
      </button>)}
    </div>
    {(hardMode || bookedHard) && <HardDifficulty hard={hard} locked={hardUnlocked ? null : HARD_DEPTH_LOCK}
      disabled={busy || !!read?.attemptUsed || owner.progression.level < depth} onChange={value => choose(depth, value)}>
      <p>Both difficulties share your weekly attempt.</p>
      {hard && <><p>The final boss hits harder more often after half Health.</p>
        <p>In The Deep on Hard, the boss grows stronger as the fight goes on.</p><p>A Hard win can drop higher-rarity gear.</p></>}
    </HardDifficulty>}
    {preparation}
    {time && <p role="status">The Deep is planned for {time}.{booked?.difficulty === 'hard' && ' · Hard'}</p>}
    {(read?.booking?.status === 'rested' || owner.currentActivity?.deepRested) && <p role="status">
      {read?.booking?.restReason === 'hard-locked' || owner.currentActivity?.restReason === 'hard-locked'
        ? HARD_REST_NOTICE : 'You rested instead. Your attempt is still available.'}</p>}
    {read?.attemptUsed && <><p>Attempt used</p><p>{DEEP_NEXT_ATTEMPT}</p></>}
    {blocked && <p>Leave your dungeon party first.</p>}
    {error && (!blocked || error !== 'Leave your dungeon party first.') && <p role="alert">{error}</p>}
    <div className={styles.actions}>
      <button type="button" ref={focusBack} onClick={onBack}>Back</button>
      {active && onWatch && <button type="button" onClick={() => onWatch(active.id)}>Watch live</button>}
      {booked && <button type="button" ref={matchesBooking ? action : undefined} aria-disabled={busy || undefined}
        onClick={() => void save('cancel-deep')}>Cancel delve</button>}
      {!read?.attemptUsed && !matchesBooking && <button type="button" ref={action} className="primary-button" disabled={!canPlan}
        aria-disabled={busy || undefined} onClick={() => void save('plan-deep')}>Plan The Deep</button>}
    </div>
  </section>;
}
