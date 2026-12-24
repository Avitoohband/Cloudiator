'use client';

// 2.0.6 Task 22 (approved pictures dialog-desktop and dialog-phone): the question before a booked trip is left. A native modal dialog
// (role alertdialog) over everything: the shell's keyboard rules stand down for it (`dialog:modal`), so Escape closes only this question.
// Escape, a press on the backdrop and Keep all keep the booking; the focus starts on Keep. While the command is sent nothing closes it.
import { useEffect, useId, useRef } from 'react';
import type { LeaveWords } from './booked-afternoon';
import styles from './BookedSlot.module.css';

/** Words with **bold** parts: the booked line marks the trip's name. */
function marked(text: string) {
  return text.split(/\*\*(.+?)\*\*/).map((part, index) => index % 2 ? <strong key={index}>{part}</strong> : part);
}

export function LeaveBookingDialog({ words, busy, error, onKeep, onLeave }: {
  words: LeaveWords; busy: boolean; error: { text: string; closed: boolean } | null; onKeep(): void; onLeave(): void;
}) {
  const dialog = useRef<HTMLDialogElement>(null), keep = useRef<HTMLButtonElement>(null);
  const id = useId(), titleId = `${id}-title`, bodyId = `${id}-body`, errorId = `${id}-error`;
  useEffect(() => {
    const element = dialog.current;
    if (!element) return;
    if (!element.open) element.showModal();
    keep.current?.focus({ preventScroll: true });
    return () => { if (element.open) element.close(); };
  }, []);
  return <dialog ref={dialog} className={styles.dialog} role="alertdialog" aria-labelledby={titleId} aria-describedby={`${bodyId}${error ? ` ${errorId}` : ''}`}
    // The native cancel event closes the question, so the key's default stays; the pages around it (the party window, the raid page, The Deep, the
    // plans) each have their own Escape, and React events bubble through the component tree: this one must not reach them.
    onKeyDown={event => { if (event.key === 'Escape') event.stopPropagation(); }}
    onCancel={event => { event.preventDefault(); if (!busy) onKeep(); }}
    onClick={event => { if (event.target === event.currentTarget && !busy) onKeep(); }}>
    <div className={styles.dialogBody}>
      <h2 id={titleId}>{words.title}</h2>
      <div id={bodyId}><p>{marked(words.booked)}</p>{!error?.closed && !words.notice && <p>{words.after}</p>}</div>
      {error && <p id={errorId} role="alert" className={styles.dialogError}>{error.text}</p>}
      <div className={styles.dialogButtons}>
        <button type="button" ref={keep} className={styles.keep} aria-disabled={busy || undefined} data-sound={busy ? undefined : error?.closed ? 'close' : 'cancel'} onClick={() => { if (!busy) onKeep(); }}>
          {error?.closed ? 'Close' : words.keep}</button>
        {!error?.closed && !words.notice && <button type="button" className={styles.go} aria-disabled={busy || undefined} data-sound={busy ? undefined : 'confirm'} onClick={() => { if (!busy) onLeave(); }}>{words.leave}</button>}
      </div>
    </div>
  </dialog>;
}
