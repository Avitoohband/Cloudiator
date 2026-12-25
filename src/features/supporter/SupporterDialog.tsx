'use client';

// The Supporter shop's modal confirmation (moved out of SupporterShop.tsx in Patch 2.0.2, so the Season pass offer can use it too).
import { useId, useLayoutEffect, useRef, type KeyboardEvent, type ReactNode } from 'react';
import { focusLost } from '../shell/focus-lost';
import styles from './supporter.module.css';

/** Tab and Shift+Tab wrap inside the dialog: Chrome's native modal lets Tab leave the last control for the browser's own UI. */
function trapTab(event: KeyboardEvent<HTMLDialogElement>) {
  if (event.key !== 'Tab') return;
  const controls = [...event.currentTarget.querySelectorAll<HTMLElement>('button:not([disabled]), a[href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])')];
  if (!controls.length) return;
  const first = controls[0], last = controls[controls.length - 1], at = document.activeElement;
  if (event.shiftKey ? at === first || !controls.includes(at as HTMLElement) : at === last) {
    event.preventDefault();
    (event.shiftKey ? last : first).focus();
  }
}

/** Modal focus containment (native showModal plus trapTab), Escape and focus restoration; no provider popup or form submission. */
export function SupporterDialog({ open, title, children, id, closeLabel = 'Not now', confirm, confirmLabel, onConfirm, onClose, focusFallbackId, link }: {
  open: boolean; title: string; children: ReactNode; id?: string; closeLabel?: string; confirm?: ReactNode; confirmLabel?: string; onConfirm?(): void; onClose(): void;
  focusFallbackId?: string;
  /** 2.0.9: a primary action that leaves the game, as a real link in a new tab. Such a dialog carries its own look, outside the shop's. */
  link?: { href: string; label: string };
}) {
  const dialog = useRef<HTMLDialogElement>(null), heading = useId();
  useLayoutEffect(() => {
    if (open && !dialog.current?.open) dialog.current?.showModal();
    else if (!open && dialog.current?.open) dialog.current.close();
  }, [open]);
  useLayoutEffect(() => {
    const current = dialog.current;
    return () => {
      if (!focusFallbackId || !current?.open || !current.contains(document.activeElement)) return;
      current.close();
      // The native opener may leave in the same commit as the modal.
      queueMicrotask(() => {
        if (focusLost()) document.getElementById(focusFallbackId)?.focus({ preventScroll: true });
      });
    };
  }, [focusFallbackId]);
  // A dialog mounted open (the fitting room, keyed per try) is closed by the cleanup above and shown again when React StrictMode
  // replays its effects; the close event that close() queued then arrives while the dialog is open again, so it is no close.
  return <dialog id={id} ref={dialog} className={link ? `${styles.dialog} ${styles.linkDialog}` : styles.dialog} aria-labelledby={heading} onCancel={onClose} onKeyDown={trapTab} onClose={() => { if (open && !dialog.current?.open) onClose(); }}>
    <h2 id={heading}>{title}</h2>{children}<div className={styles.buttons}>
      <button type="button" autoFocus data-sound={closeLabel === 'Close' ? 'close' : 'cancel'} onClick={onClose}>{closeLabel}</button>
      {confirm != null && <button type="button" className={styles.primary} data-sound="confirm" aria-label={confirmLabel}
        onClick={() => { dialog.current?.close(); onConfirm?.(); }}>{confirm}</button>}
      {/* Closed natively, so the link is still on the page when the browser follows it; the dialog's close event then tells the owner. */}
      {link && <a className={styles.primary} href={link.href} target="_blank" rel="noopener noreferrer" onClick={() => dialog.current?.close()}>{link.label}</a>}
    </div>
  </dialog>;
}
