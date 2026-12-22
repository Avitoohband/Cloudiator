'use client';

// 2.0.6 Task 22 (spec goal 18, approved pictures booked-desktop and booked-phone): the booked trip on a schedule card. `TripBox` is the
// green box (picture, when, name, who goes, View and the exit); `LockedSlot` is the whole card while the booking replaces the Regular
// schedule's part: a "Booked" badge, the box, and under it the usual plan in gray with a locked Change. Nothing on it still looks editable.
import type { ReactNode } from 'react';
import type { Phase } from '@contracts/commands';
import type { BookedTrip } from './booked-afternoon';
import { ActivityPicture } from './cards/ActivityPicture';
import styles from './BookedSlot.module.css';

const PART = { afternoon: 'Afternoon', evening: 'Evening' } as const;
/** Where the focus goes back to when the booking's page closes: the card's View button. */
export const bookedViewId = (phase: Phase) => `schedule-${phase}-view`;

export function LockIcon() {
  return <svg width="13" height="13" viewBox="0 0 16 16" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.8">
    <path d="M4.8 7V5a3.2 3.2 0 0 1 6.4 0v2" /><rect x="3" y="7" width="10" height="7" rx="1.6" fill="currentColor" /></svg>;
}

/** The green box. `when` is the card's "Next afternoon · 4:20 AM" line; View and the exit are left out of Ironwake's second half. */
export function TripBox({ trip, when, testId = 'afternoon-booked', name = trip.name, line = trip.line, pictureKey = trip.pictureKey, phase = 'afternoon', onView, onExit }: {
  trip: BookedTrip; when?: string; testId?: string; name?: string; line?: string; pictureKey?: string; phase?: Phase;
  onView?(opener: HTMLElement): void; onExit?(opener: HTMLElement): void;
}) {
  return <div className={styles.box} data-testid={testId}>
    <span className={styles.pic}><ActivityPicture pictureKey={pictureKey} locked={false} size="tile" /></span>
    <div className={styles.text}>
      {when && <p className={styles.when}>{when}</p>}
      <p className={styles.what}>{name}</p>
      <p className={styles.who}>{line}</p>
    </div>
    {(onView || onExit) && <div className={styles.buttons}>
      {onView && <button type="button" id={bookedViewId(phase)} className={styles.view} data-party-trigger={trip.kind === 'party' ? '' : undefined}
        onClick={event => onView(event.currentTarget)}>{trip.kind === 'party' ? 'View party' : 'View booking'}</button>}
      {onExit && trip.exit && <button type="button" className={styles.exit} onClick={event => onExit(event.currentTarget)}>{trip.exit}</button>}
    </div>}
  </div>;
}

/** The usual plan under the box: gray, with "Back after this trip." and a Change that asks first. */
function UsualRow({ phase, name, pictureKey, onChange }: { phase: 'afternoon' | 'evening'; name: string; pictureKey: string; onChange(opener: HTMLElement): void }) {
  const part = PART[phase].toLowerCase();
  return <div className={styles.usual} data-testid={`usual-${phase}`}>
    <span className={styles.usualPic}><ActivityPicture pictureKey={pictureKey} locked size="tile" /></span>
    <p><span>Your usual {part}</span><strong>{name}</strong><span>Back after this trip.</span></p>
    <button type="button" id={`schedule-${phase}`} className={styles.change} aria-label={`Change your usual ${part}, locked by your booking`}
      onClick={event => onChange(event.currentTarget)}><LockIcon /> Change</button>
  </div>;
}

/** A card the booking has locked: the part's head with its badge, the box and the usual plan. `children` are the rows under it. */
export function LockedSlot({ index, phase, running, trip, when, usual, onView, onExit, onChange, above, children }: {
  index: number; phase: 'afternoon' | 'evening'; running: boolean; trip: BookedTrip; when: string;
  usual: { name: string; pictureKey: string };
  onView(opener: HTMLElement): void; onExit(opener: HTMLElement): void; onChange(opener: HTMLElement): void;
  /** Rows between the head and the box (what is running now). */
  above?: ReactNode; children?: ReactNode;
}) {
  return <article className={`schedule-slot slot-${index} ${styles.locked}`} data-slot={phase} data-running={running ? '' : undefined} data-locked-slot="">
    <div className="slot-head"><h3>{phase}</h3>{running && <span className="running-badge">Running now</span>}
      <span className={styles.badge}><LockIcon /> Booked</span></div>
    {above}
    {phase === 'afternoon'
      ? <TripBox trip={trip} when={when} onView={onView} onExit={trip.exit ? onExit : undefined} />
      : <TripBox trip={trip} testId="evening-booked" name={`${trip.name}, second half`} line="Takes your afternoon and evening. Uses stamina once."
        phase="evening" />}
    <UsualRow phase={phase} name={usual.name} pictureKey={usual.pictureKey} onChange={onChange} />
    {children}
  </article>;
}
