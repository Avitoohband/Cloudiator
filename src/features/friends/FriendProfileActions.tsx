'use client';

import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import type { FriendPlayer, FriendProfile } from '@contracts/friends';
import type { GameGateway } from '../../lib/api/gateway';
import { blockText, BLOCK_DESCRIPTION } from './friend-text';
import { useFriendActions } from './useFriendActions';
import styles from './friends.module.css';

export type ProfileFriends = {
  gateway: GameGateway & Required<Pick<GameGateway, 'friendProfile'>>;
  openRequests(id: string): void;
  openBlocked(): void;
  restoreRequestFocus?: string;
  onRestoredFocus?(): void;
};

export function FriendProfileActions({ player, gateway, openRequests, openBlocked, restoreRequestFocus, onRestoredFocus }: ProfileFriends & { player: FriendPlayer }) {
  const [profile, setProfile] = useState<FriendProfile | null>(null);
  const [failed, setFailed] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [revision, setRevision] = useState(0);
  const dialog = useRef<HTMLDialogElement>(null);
  const action = useRef<HTMLButtonElement>(null);
  const block = useRef<HTMLButtonElement>(null);
  const focusChange = useRef(false);
  const title = useId();
  const description = useId();
  const mutation = useFriendActions(gateway, () => setRevision(value => value + 1));

  useEffect(() => {
    let active = true;
    gateway.friendProfile(player.gladiatorId).then(value => {
      if (active) { setProfile(value); setFailed(false); }
    }, () => { if (active) setFailed(true); });
    return () => { active = false; };
  }, [gateway, player.gladiatorId, revision]);

  useLayoutEffect(() => {
    if (!focusChange.current) return;
    focusChange.current = false;
    action.current?.focus({ preventScroll: true });
  }, [profile?.status]);

  useLayoutEffect(() => {
    if (!restoreRequestFocus || !profile) return;
    action.current?.focus({ preventScroll: true });
    onRestoredFocus?.();
  }, [restoreRequestFocus, profile, onRestoredFocus]);

  useLayoutEffect(() => {
    if (!confirming) return;
    const element = dialog.current;
    element?.showModal();
    return () => element?.close();
  }, [confirming]);

  const dismiss = () => {
    if (mutation.busy) return;
    mutation.reset();
    setConfirming(false);
    requestAnimationFrame(() => block.current?.focus({ preventScroll: true }));
  };
  const update = () => { focusChange.current = true; };
  const error = <p role="status" hidden={!mutation.status}>{mutation.status}</p>;
  const retry = mutation.retry && <button type="button" onClick={mutation.retry}>Try again</button>;
  if (!profile && !failed) return null;
  return <div className={styles.profileActions}>
    {!confirming && error}
    <div>
      {failed && <button type="button" onClick={() => setRevision(value => value + 1)}>Try again</button>}
      {profile?.status === 'available' && <button ref={action} type="button" className={styles.primary} disabled={mutation.busy}
        onClick={() => mutation.send({ kind: 'send-friend-request', targetGladiatorId: player.gladiatorId }, update)}>Add friend</button>}
      {profile?.status === 'outgoing-request' && profile.requestId && <button ref={action} type="button"
        onClick={() => openRequests(profile.requestId!)}>Friend request sent</button>}
      {profile?.status === 'incoming-request' && profile.requestId && <button ref={action} type="button"
        onClick={() => openRequests(profile.requestId!)}>See request</button>}
      {profile?.status === 'blocked' && <button ref={action} type="button" disabled={mutation.busy}
        onClick={() => mutation.send({ kind: 'unblock-player', targetGladiatorId: player.gladiatorId }, update)}>Unblock</button>}
      {profile && profile.status !== 'blocked' && profile.status !== 'unavailable' && <button ref={block} type="button"
        onClick={() => { mutation.reset(); setConfirming(true); }}>Block player</button>}
      {!confirming && retry}
    </div>
    {confirming && <dialog ref={dialog} className={styles.confirmation} aria-labelledby={title} aria-describedby={description}
      onCancel={event => { event.preventDefault(); dismiss(); }}>
      <h3 id={title}>{blockText(player.name)}</h3>
      <p id={description}>{BLOCK_DESCRIPTION}</p>
      {error}
      <div className={styles.actions}>
        <button type="button" data-sound="confirm" disabled={mutation.busy} onClick={() => mutation.send({
          kind: 'block-player', targetGladiatorId: player.gladiatorId,
        }, openBlocked)}>Block player</button>
        <button type="button" autoFocus disabled={mutation.busy} data-sound="cancel" onClick={dismiss}>Cancel</button>
        {retry}
      </div>
    </dialog>}
  </div>;
}
