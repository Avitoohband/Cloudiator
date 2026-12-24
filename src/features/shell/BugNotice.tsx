'use client';

// Patch 2.0.3 (SQL66, M58, idea 145; Avi, 2026-12-04: "I want the player to feel involved with the bugs and fixes"): one line in the notice
// column under the chip, below the new-patch notice: "Known bug:" (amber edge) or "Fixed:" (green edge) in bold, the text, and × named
// "Dismiss notice", which hides it on this device for good. The shell decides which one shows and when (`noticeToShow`, the new-patch
// notice's `blocked` rule: never over a scene or a modal dialog). It never takes the focus and has no timer. The live region is always in
// the page, so a notice, when it arrives, is announced. The text is React text only, never HTML.
import type { LiveNotice } from './notices';
import styles from './shell.module.css';

const LEAD = { bug: 'Known bug:', fixed: 'Fixed:' } as const;

export function BugNotice({ notice, onDismiss }: {
  /** The notice to show, or null for none (the region stays, empty). */
  notice: LiveNotice | null;
  onDismiss(id: string): void;
}) {
  return (
    <div className={notice === null ? styles.sr : styles.bugNotice} role="status" data-bug-notice="" data-kind={notice?.kind}>
      {notice !== null && <>
        <p><b>{LEAD[notice.kind]}</b> {notice.text}</p>
        <button type="button" className={styles.dismiss} data-sound="close" aria-label="Dismiss notice" onClick={() => onDismiss(notice.id)}>×</button>
      </>}
    </div>
  );
}
