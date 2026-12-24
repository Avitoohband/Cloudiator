'use client';

// Patch 1.9 Task 29 (approved mockup 2026-11-13, "On-screen notice"): when the NEXT slot's planned activity will not run (not enough stamina,
// or a Training past the day's limit), a notice in the column under the chip, under the arrival banner, as the patch notice is drawn:
// "STAMINA", the words (`nextSlotNotice`), "Open schedule" and a dismiss (×). The shell decides when it shows (the player's own, never over a
// scene or a practice fight, once per slot). It never takes the focus on its own (2.0.3: only a drink sent by keyboard hands it the focus,
// `focusTarget`) and has no timer; the live region is always in the page, so the notice, when it arrives, is announced.
// 2.0.3 Quicker buttons (approved mockup 2026-12-11): with an `offer`, Drink a stamina potion is the gold button and Open schedule beside it
// is outlined, with how many are held and drunk under them; after the drink the notice shows its confirmation without buttons (`actions`).
import type { DrinkOffer } from './notice-drink';
import { offerLine } from './notice-drink';
import styles from './shell.module.css';

export function StaminaNotice({ kind = 'next', heading = 'Stamina', text, onOpen, onDismiss, offer = null, onDrink, busy = false, note = null,
  error = null, actions = true, focusTarget = false }: {
  /**
   * `next`: the next slot will not run (the notice before it). `now`: the running slot rests instead of its plan (the pop-up, Patch 1.9 Task
   * 29 addition); its heading is "Stamina" or "Training limit".
   */
  kind?: 'next' | 'now';
  heading?: string;
  /** The notice's words, or null for none (the region stays, empty). */
  text: string | null;
  onOpen(): void;
  onDismiss(): void;
  /** 2.0.3: the stamina potion this notice can offer (with `onDrink`), or null for none. */
  offer?: DrinkOffer | null;
  onDrink?(): void;
  /** 2.0.3: a drink is on its way: the button says so to assistive technology and ignores more presses. */
  busy?: boolean;
  /** 2.0.3: a line under the words: a drink already made for this slot, or (the resting pop-up) that the rest refills stamina. */
  note?: string | null;
  /** 2.0.3: why the drink was refused or could not be confirmed. */
  error?: string | null;
  /** 2.0.3: false for the drink's confirmation, which has only the dismiss. */
  actions?: boolean;
  /**
   * 2.0.3 final review I2: a drink was sent by keyboard. The words are marked as its outcome (`data-focus-target`), so when its button leaves
   * (the confirmation, or no drink left) the shell's focus rescue puts the focus on them rather than on the next control.
   */
  focusTarget?: boolean;
}) {
  const drinking = offer !== null && onDrink !== undefined;
  return (
    <div className={text === null ? styles.sr : styles.staminaNotice} role="status" data-stamina-notice={kind === 'next' ? '' : undefined}
      data-stamina-popup={kind === 'now' ? '' : undefined}>
      {text !== null && <>
        <div className={styles.staminaBody}>
          <span className={styles.staminaEyebrow}>{heading}</span>
          <p tabIndex={focusTarget ? -1 : undefined} data-focus-target={focusTarget ? '' : undefined}>{text}</p>
          {actions && <div className={styles.staminaActions}>
            {drinking && <button type="button" className={styles.reload} aria-disabled={busy || undefined} data-sound={busy ? undefined : 'none'}
              onClick={() => { if (!busy) onDrink(); }}>Drink a stamina potion</button>}
            <button type="button" className={drinking ? styles.staminaOutline : styles.reload} onClick={onOpen}>Open schedule</button>
          </div>}
          {actions && drinking && <small className={styles.staminaFoot}>{offerLine(offer)}</small>}
          {note && <small className={styles.staminaFoot}>{note}</small>}
          {error && <small className={styles.staminaError} data-stamina-error="">{error}</small>}
        </div>
        <button type="button" className={styles.dismiss} data-sound="close" aria-label="Dismiss" onClick={onDismiss}>×</button>
      </>}
    </div>
  );
}
