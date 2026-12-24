'use client';

import { useEffect, useId, useRef, useState } from 'react';
import type { HomeTier } from '@contracts/homes';
import type { EarnedTitle } from '@contracts/reads';
import { HomeTrophyArt } from './HomeRoomArt';
import { HOME_TROPHY_TEXT } from './home-text';
import { positionLine, stepIndex, trophyDate, type CloseUpItem } from './trophy-closeup';
import styles from './homes.module.css';

/**
 * 2.0.4: one trophy shown large, inside the menu (not a modal). Arrow keys and the buttons step through `items`; Escape closes only
 * this view (the caller returns the focus to its opener). A visitor passes no `titles` and no `actions`, so no date or edit shows.
 */
export function TrophyCloseUp({ items, start, tier, ownerName, heading, titles, actions, message, onClose }: {
  items: CloseUpItem[];
  start: number;
  tier: HomeTier;
  ownerName: string;
  heading: string;
  titles?: readonly EarnedTitle[];
  actions?: { move(item: CloseUpItem): void; putAway(item: CloseUpItem): Promise<void> };
  /** The save result the owner's panel shows (hidden behind this view otherwise): a status, or an error with its retry. */
  message?: { status: string | null; error: string | null; retry?(): void | Promise<void> };
  onClose(): void;
}) {
  const titleId = useId();
  const name = useRef<HTMLHeadingElement>(null);
  const [index, setIndex] = useState(start);
  const [busy, setBusy] = useState(false);
  const empty = items.length === 0;
  useEffect(() => { if (empty) onClose(); }, [empty, onClose]);
  useEffect(() => { name.current?.focus({ preventScroll: true }); }, []);
  if (empty) return null;
  const at = Math.min(index, items.length - 1);
  const item = items[at];
  const text = HOME_TROPHY_TEXT[item.trophyId];
  const step = (delta: -1 | 1) => setIndex(stepIndex(at, items.length, delta));
  return <section className={styles.closeUp} role="dialog" aria-modal="true" aria-labelledby={titleId} onKeyDown={event => {
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      onClose();
    } else if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
      event.preventDefault();
      step(event.key === 'ArrowLeft' ? -1 : 1);
    }
  }}>
    <header className={styles.closeUpHead}>
      <strong>{heading}</strong>
      <button type="button" className={styles.button} onClick={onClose} data-sound="close">Close trophy</button>
    </header>
    <div className={styles.closeUpBody}>
      <div className={styles.showcase}><HomeTrophyArt trophy={item.trophyId} scale={12} /></div>
      <div className={styles.closeUpCopy}>
        <p>{positionLine(item, tier)}</p>
        <h2 id={titleId} ref={name} tabIndex={-1}>{text.name}</h2>
        <p>{ownerName} · {text.won}</p>
        {trophyDate(item.trophyId, titles).map(line => <p key={line}><small>{line}</small></p>)}
        {message?.status && <p role="status" className={styles.good}>{message.status}</p>}
        {message?.error && <div role="status" className={styles.error}>
          <p>{message.error}</p>
          {message.retry && <button type="button" className={styles.button} aria-disabled={busy} onClick={() => { if (!busy) void Promise.resolve(message.retry?.()).finally(() => name.current?.focus({ preventScroll: true })); }}>Try again</button>}
        </div>}
        {actions && <div className={styles.buttons}>
          <button type="button" className={styles.button} aria-disabled={busy} onClick={() => { if (!busy) actions.move(item); }}>{item.spot === null ? 'Place trophy' : 'Move trophy'}</button>
          {item.spot !== null && <button type="button" className={styles.button} aria-disabled={busy} onClick={() => {
            if (busy) return;
            setBusy(true);
            // aria-disabled keeps the focus; the button leaves once the trophy is stored, so the name takes the focus for Escape and the arrows.
            void actions.putAway(item).finally(() => { setBusy(false); name.current?.focus({ preventScroll: true }); });
          }}>Put away</button>}
        </div>}
      </div>
    </div>
    <nav className={styles.closeUpNav} aria-label="Trophies">
      <button type="button" className={styles.button} onClick={() => step(-1)}>‹ Previous</button>
      <strong>{at + 1} / {items.length}</strong>
      <button type="button" className={styles.button} onClick={() => step(1)}>Next ›</button>
    </nav>
  </section>;
}
