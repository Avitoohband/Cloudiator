'use client';

// 2.0.4 part 2: one invitation row of the Invitations filter. Friend requests and spar invites are answered here (Accept or Decline, each
// asking "Accept Galen’s friend request?" first); a party or raid invite opens the existing invite card, which owns that answer. The panel
// keeps the answers and the operation ids; this row only shows them. Every text is data and is rendered as text.
import { useEffect, useRef, useState } from 'react';
import type { DungeonPartyInvite } from '@contracts/parties';
import type { InvitationKind, InvitationRow } from './filters';
import { messageDate } from './messages';
import styles from './messages.module.css';

type Decision = 'accept' | 'decline';
const TAG: Record<InvitationKind, string> = { friend: 'Friend request', spar: 'Spar invite', party: 'Party invite', raid: 'Raid invite' };
const subject = (row: InvitationRow) => `${row.name}’s ${TAG[row.invite].toLowerCase()}`;

export function InvitationItem({ row, fresh, answer, failure, busy, onAnswer, onRetry, onOpenParty }: {
  row: InvitationRow;
  fresh: boolean;
  /** What the player answered, once they have. */
  answer?: string;
  /** A refusal; `retry` offers Try again with the same operation id. */
  failure?: { text: string; retry: boolean };
  busy: boolean;
  onAnswer(row: InvitationRow, decision: Decision): void;
  onRetry(row: InvitationRow): void;
  onOpenParty(invite: DungeonPartyInvite): void;
}) {
  const [confirming, setConfirming] = useState<Decision | null>(null);
  const cancel = useRef<HTMLButtonElement>(null);
  const acceptButton = useRef<HTMLButtonElement>(null);
  const declineButton = useRef<HTMLButtonElement>(null);
  const retry = useRef<HTMLButtonElement>(null);
  const returnTo = useRef<Decision | null>(null);
  const local = row.invite === 'friend' || row.invite === 'spar';
  useEffect(() => {
    if (confirming) { cancel.current?.focus(); return; }
    const back = returnTo.current;
    returnTo.current = null;
    if (back) (back === 'accept' ? acceptButton : declineButton).current?.focus();
  }, [confirming]);
  // A refusal while the focus was lost (the confirm went away) gives it to Try again, or to Accept when there is nothing to retry.
  useEffect(() => {
    if (!failure || (document.activeElement && document.activeElement !== document.body)) return;
    (retry.current ?? acceptButton.current)?.focus();
  }, [failure]);
  const ask = (decision: Decision) => {
    if (local) setConfirming(decision);
    else if (row.party) onOpenParty(row.party);
  };
  const leave = (decision: Decision) => { returnTo.current = decision; setConfirming(null); };
  const confirm = (decision: Decision) => { setConfirming(null); onAnswer(row, decision); };
  const verb = (decision: Decision) => decision === 'accept' ? 'Accept' : 'Decline';
  return <li className={styles.card} data-page-row="" tabIndex={-1} data-invitation-row={row.id} data-unread={fresh && !answer ? '' : undefined}>
    <span className={styles.rowTop}>
      <span className={`${styles.tag} ${styles.invite}`}>{TAG[row.invite]}</span>
      <span className={styles.date}>{messageDate(row.publishedAtMs)}</span>
    </span>
    <span className={styles.rowTitle}>
      {fresh && !answer && <span className={styles.dot} data-unread-dot aria-hidden="true" />}
      {fresh && !answer && <span className={styles.sr}>New: </span>}
      <span className={fresh && !answer ? styles.titleNew : styles.title}>{row.text}</span>
    </span>
    <span className={styles.preview}>{row.context}</span>
    {answer ? <strong className={styles.answered} tabIndex={-1} data-invitation-answer="">{answer}</strong>
      : confirming ? <span className={styles.confirm} role="group" aria-label={`${verb(confirming)} ${subject(row)}?`} data-invitation-confirm=""
        onKeyDown={event => { if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); leave(confirming); } }}>
        <span className={styles.confirmText}>{verb(confirming)} {subject(row)}?</span>
        <button ref={cancel} type="button" data-sound="cancel" className={styles.invitationButton} onClick={() => leave(confirming)}>Cancel</button>
        <button type="button" className={`${styles.invitationButton} ${confirming === 'accept' ? styles.invitationPrimary : ''}`} data-sound="confirm" onClick={() => confirm(confirming)}>{verb(confirming)}</button>
      </span>
      : <span className={styles.invitationActions}>
        <button ref={acceptButton} type="button" className={`${styles.invitationButton} ${styles.invitationPrimary}`} aria-label={`Accept ${subject(row)}`} aria-disabled={busy ? true : undefined}
          onClick={() => { if (!busy) ask('accept'); }}>Accept</button>
        <button ref={declineButton} type="button" className={styles.invitationButton} aria-label={`Decline ${subject(row)}`} aria-disabled={busy ? true : undefined}
          onClick={() => { if (!busy) ask('decline'); }}>Decline</button>
        {busy && <span className={styles.invitationBusy} role="status">Saving…</span>}
      </span>}
    {!answer && failure && <span className={styles.invitationError} data-invitation-error="">
      <span role="alert">{failure.text}</span>
      {failure.retry && <button ref={retry} type="button" className={styles.invitationButton} onClick={() => onRetry(row)}>Try again</button>}
    </span>}
  </li>;
}
