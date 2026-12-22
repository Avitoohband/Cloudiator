'use client';

// 2.0.6 Task 22: leaving a booked trip, asked first. `ask` opens the question (`LeaveBookingDialog`) for a trip; Keep, Escape and a press
// outside keep the booking and give the focus back to the button that asked; the leave button sends the trip's one exit command (a retry
// after an unknown outcome sends the same operation id), refreshes every read the trip shows in, and then calls the asker's `done`. A
// refusal stays in the question in the party window's words. Task 23 uses the same hook in the party window, the raid page, The Deep's page
// and Day plans, each with its own `done`.
import { createElement, useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import type { GameCommand } from '@contracts/commands';
import type { GameGateway } from '../../lib/api/gateway';
import { leaveRefusal, leaveWords, type BookedTrip, type TripTime } from './booked-afternoon';
import { LeaveBookingDialog } from './LeaveBookingDialog';

export type LeaveAsk = {
  trip: BookedTrip; time: TripTime; then: 'change' | 'leave'; opener: HTMLElement | null;
  /** Where the focus goes back to when the opener is gone from the page (a section that closed behind the question). */
  fallbackId?: string;
  /** Runs once the trip is left and the reads are back (or failed: the next read corrects the screen). */
  done(): void;
};
type Failure = { text: string; closed: boolean };
const UNCONFIRMED = 'This change could not be confirmed. Retry to confirm the same request.';

export function useLeaveBooking({ gateway, reload, refreshParties }: { gateway: GameGateway; reload(): Promise<unknown>; refreshParties?(): unknown }): { ask(request: LeaveAsk): void; dialog: ReactNode } {
  const [asked, setAsked] = useState<LeaveAsk | null>(null);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<Failure | null>(null);
  const sending = useRef(false), mounted = useRef(true);
  /** The command being sent or retried, with the operation id it keeps until an answer decides. */
  const attempt = useRef<{ key: string; command: GameCommand } | null>(null);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);

  const close = useCallback((giveBack: boolean) => {
    const opener = asked?.opener, fallbackId = asked?.fallbackId;
    attempt.current = null;
    setAsked(null); setFailure(null);
    if (giveBack) requestAnimationFrame(() => {
      (opener?.isConnected ? opener : fallbackId ? document.getElementById(fallbackId) : null)?.focus({ preventScroll: true });
    });
  }, [asked]);

  const ask = useCallback((request: LeaveAsk) => {
    if (sending.current) return;
    attempt.current = null; setFailure(null); setAsked(request);
    // A trip that cannot be left from here (its party read is missing) opens as a notice: one fresh party read, so the next press works.
    if (!request.trip.command) void Promise.resolve(refreshParties?.()).catch(() => undefined);
  }, [refreshParties]);

  async function leave() {
    if (!asked || sending.current || !asked.trip.command) return;
    const { trip, done } = asked;
    const key = JSON.stringify(trip.command);
    const command = (attempt.current?.key === key ? attempt.current.command
      : { ...trip.command, operationId: crypto.randomUUID() }) as GameCommand;
    attempt.current = { key, command };
    sending.current = true; setBusy(true); setFailure(null);
    try {
      const result = await gateway.command(command);
      if (!mounted.current) return;
      if (result.ok) {
        attempt.current = null;
        await reload().catch(() => undefined);
        if (!mounted.current) return;
        setAsked(null);
        done();
      } else {
        const refusal = leaveRefusal(result.code);
        if (!refusal.retry) attempt.current = null;
        setFailure({ text: refusal.text, closed: refusal.closed });
        if (refusal.closed) await reload().catch(() => undefined);
      }
    } catch {
      if (mounted.current) setFailure({ text: UNCONFIRMED, closed: false });
    } finally {
      sending.current = false;
      if (mounted.current) setBusy(false);
    }
  }

  const dialog = asked ? createElement(LeaveBookingDialog, { words: leaveWords(asked.trip, asked.time, asked.then), busy, error: failure,
    onKeep: () => { if (!sending.current) close(true); }, onLeave: () => void leave() }) : null;
  return { ask, dialog };
}
