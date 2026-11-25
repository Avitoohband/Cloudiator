'use client';

import { useRef, useState } from 'react';
import type { FriendCommand, FriendCommandValue } from '@contracts/friends';
import type { GameGateway } from '../../lib/api/gateway';
import { SAVE_ERROR, socialError } from './friend-text';

type WithoutOperation<T> = T extends { operationId: string } ? Omit<T, 'operationId'> : never;
export type FriendAction = WithoutOperation<FriendCommand>;
type Flight = { command: FriendCommand; done(value: FriendCommandValue): void };

/** A retry of an ambiguous mutation submits the same operation ID. A changed action gets its own ID. */
export function useFriendActions(gateway: GameGateway, refresh: () => void) {
  const current = useRef<Flight | null>(null);
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState('');
  const [held, setHeld] = useState<Flight | null>(null);

  const run = async (flight: Flight) => {
    if (current.current) return;
    current.current = flight;
    setBusy(true);
    setStatus('');
    setHeld(null);
    try {
      const reply = await gateway.command<FriendCommandValue>(flight.command);
      if (reply.ok) flight.done(reply.value);
      else {
        const message = socialError(reply.code, flight.command.kind);
        setStatus(message);
        if (message === SAVE_ERROR) setHeld(flight);
      }
    } catch {
      setStatus(SAVE_ERROR);
      setHeld(flight);
    } finally {
      current.current = null;
      setBusy(false);
      refresh();
    }
  };

  return {
    send: (action: FriendAction, done: Flight['done'] = () => undefined) =>
      void run({ command: { ...action, operationId: crypto.randomUUID() }, done }),
    retry: held ? () => void run(held) : null,
    reset: () => { setStatus(''); setHeld(null); },
    busy, status,
  };
}
