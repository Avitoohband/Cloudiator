'use client';

// 2.0.6 Task 23 (spec goal 18): how Day plans and the Rotation tab show the booked trip. A future booked slot is gray with the green "Booked"
// badge in place of its plain source chip (the chip's words stay in the badge), its picture and name are the trip's, and its buttons are the ones
// it had plus the trip's exit, which asks first. Small pieces beside `RotationsPanel`, which hands the Schedule's own trip down (no second read).
import type { RotationPlanSource, RotationSlot } from '@contracts/rotations';
import type { BookedTrip } from './booked-afternoon';
import { LockIcon } from './BookedSlot';
import { ActivityPicture } from './cards/ActivityPicture';
import styles from './BookedCalendar.module.css';

/** What the Schedule hands down: the trip that holds the next afternoon and the means to ask about it, view it and time it. */
export type BookedCalendar = {
  trip: BookedTrip;
  /** The box's "Next afternoon · 4:20 AM" line. */
  when: string;
  /** View party, View booking: the party window, the raid's page or The Deep's own schedule. */
  view(opener: HTMLElement): void;
  /** Asks before the trip is left; `done` runs once it is (the reads are back and the question has closed). */
  leave(opener: HTMLElement, done: () => void, fallbackId: string): void;
};

/** Whether a calendar slot is a part of the trip: its afternoon, or Ironwake Redoubt's evening. */
export const partOfTrip = (entry: Pick<RotationSlot, 'slotIndex'>, trip: BookedTrip) =>
  entry.slotIndex === trip.slotIndex || (trip.bothSlots && entry.slotIndex === trip.slotIndex + 1);

/** The badge that replaces the plain source chip on a locked slot: a lock and the chip's own words. */
export function BookedBadge({ source, text }: { source: RotationPlanSource; text: string }) {
  return <span className={styles.badge} data-source={source}><LockIcon />{text}</span>;
}

export function BookedPicture({ pictureKey }: { pictureKey: string }) {
  return <span className={styles.pic}><ActivityPicture pictureKey={pictureKey} locked={false} size="tile" /></span>;
}

/** The trip's exit on a slot's card. */
export function ExitButton({ label, disabled, onExit }: { label: string; disabled: boolean; onExit(opener: HTMLElement): void }) {
  return <button type="button" className={styles.exit} disabled={disabled} onClick={event => onExit(event.currentTarget)}>{label}</button>;
}

export const lockedCard = styles.locked;
