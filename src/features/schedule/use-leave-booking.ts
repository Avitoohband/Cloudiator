'use client';

// 2.0.6 Task 22: leaving a booked trip, asked first. `ask` opens the question (`LeaveBookingDialog`) for a trip; Keep, Escape and a press
// outside keep the booking and give the focus back to the button that asked; the leave button sends the trip's one exit command (a retry
// after an unknown outcome sends the same operation id), refreshes every read the trip shows in, and then calls the asker's `done`. A
// refusal stays in the question in the party window's words. Task 23 uses the same hook in the party window, the raid page, The Deep's page,
// Day plans and the Rotation tab, each with its own `done`. The party window, the raid page and The Deep's page keep their own sending: they
// hand in `send`, which sends the command the hook made (with its operation id) and does what the page does today after an answer (its reads,
// its panel); the hook then only shows the question, its refusal and its retry, and runs `done` once the question has closed.
import { createElement, useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import type { ApiErrorCode, GameCommand } from '@contracts/commands';
import type { GameGateway } from '../../lib/api/gateway';
import { markLeft } from '../dungeon/party-seen';
import { leaveRefusal, leaveWords, type BookedTrip, type TripTime } from './booked-afternoon';
import { LeaveBookingDialog } from './LeaveBookingDialog';

/** What an own sender answers: the command went through, or the server's refusal. A request that fails to arrive throws. */
export type LeaveResult = { ok: true } | { ok: false; code: ApiErrorCode };

export type LeaveAsk = {
  trip: BookedTrip; time: TripTime; then: 'change' | 'leave'; opener: HTMLElement | null;
  /** Where the focus goes back to when the opener is gone from the page (a section that closed behind the question). */
  fallbackId?: string;
  /**
   * Sends the exit command for a component that owns its sending (`done` and the reads are then its own too: the hook does not reload).
   * Without it the hook sends through the gateway and reloads.
   */
  send?(command: GameCommand): Promise<LeaveResult>;
  /** Runs once the trip is left, the reads are back (or failed: the next read corrects the screen) and the question has closed. */
  done(): void;
};
type Failure = { text: string; closed: boolean };
const UNCONFIRMED = 'This change could not be confirmed. Retry to confirm the same request.';

/** `ownId` is the player's gladiator, for a party left through the question: the party bar then never tells that leave as the leader's cancel. */
export function useLeaveBooking({ gateway, ownId, reload, refreshParties }: { gateway: GameGateway; ownId?: string; reload?(): Promise<unknown>; refreshParties?(): unknown }): { ask(request: LeaveAsk): void; dialog: ReactNode } {
  const [asked, setAsked] = useState<LeaveAsk | null>(null);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<Failure | null>(null);
  /** The asker's `done` once the question has gone: it runs after the render that removes the dialog (a focus move needs the page behind it back). */
  const [finish, setFinish] = useState<{ run(): void } | null>(null);
  const sending = useRef(false), mounted = useRef(true);
  /** The command being sent or retried, with the operation id it keeps until an answer decides. */
  const attempt = useRef<{ key: string; command: GameCommand } | null>(null);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  useEffect(() => {
    if (!finish) return;
    setFinish(null);
    finish.run();
  }, [finish]);

  const markLeaving = useCallback((command: BookedTrip['command'], left: boolean) => {
    if (ownId && command?.kind === 'leave-dungeon-party') markLeft(ownId, command.partyId, left);
  }, [ownId]);
  const close = useCallback((giveBack: boolean) => {
    // Kept after all, also after an answer that never came: if the leave did arrive, the next read has no party and nothing is left to unmark.
    if (asked) markLeaving(asked.trip.command, false);
    const opener = asked?.opener, fallbackId = asked?.fallbackId;
    attempt.current = null;
    setAsked(null); setFailure(null);
    if (giveBack) requestAnimationFrame(() => {
      (opener?.isConnected ? opener : fallbackId ? document.getElementById(fallbackId) : null)?.focus({ preventScroll: true });
    });
  }, [asked, markLeaving]);

  const ask = useCallback((request: LeaveAsk) => {
    if (sending.current) return;
    attempt.current = null; setFailure(null); setAsked(request);
    // A trip that cannot be left from here (its party read is missing) opens as a notice: one fresh party read, so the next press works.
    if (!request.trip.command) void Promise.resolve(refreshParties?.()).catch(() => undefined);
  }, [refreshParties]);

  async function leave() {
    if (!asked || sending.current || !asked.trip.command) return;
    const { trip, done, send } = asked;
    const refreshAll = () => send || !reload ? Promise.resolve() : reload().catch(() => undefined);
    const key = JSON.stringify(trip.command);
    const command = (attempt.current?.key === key ? attempt.current.command
      : { ...trip.command, operationId: crypto.randomUUID() }) as GameCommand;
    attempt.current = { key, command };
    sending.current = true; setBusy(true); setFailure(null);
    markLeaving(trip.command, true);
    try {
      const result = send ? await send(command) : await gateway.command(command);
      if (!result.ok) markLeaving(trip.command, false);
      if (!mounted.current) return;
      if (result.ok) {
        attempt.current = null;
        await refreshAll();
        if (!mounted.current) return;
        setAsked(null);
        setFinish({ run: done });
      } else {
        const refusal = leaveRefusal(result.code);
        if (!refusal.retry) attempt.current = null;
        setFailure({ text: refusal.text, closed: refusal.closed });
        if (refusal.closed) await refreshAll();
      }
    } catch {
      if (mounted.current) setFailure({ text: UNCONFIRMED, closed: false }); else markLeaving(trip.command, false);
    } finally {
      sending.current = false;
      if (mounted.current) setBusy(false);
    }
  }

  const dialog = asked ? createElement(LeaveBookingDialog, { words: leaveWords(asked.trip, asked.time, asked.then), busy, error: failure,
    onKeep: () => { if (!sending.current) close(true); }, onLeave: () => void leave() }) : null;
  return { ask, dialog };
}
