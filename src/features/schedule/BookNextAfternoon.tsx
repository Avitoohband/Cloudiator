'use client';

// 2.0.4 part 3 (design Decision 4): the Book next afternoon row under the slots, in the Regular schedule and in Day plans (the mockup's
// `bookingLinks`). Each link opens the afternoon's picker on its booking card, big; a locked card still opens (locked cards stay
// browsable) and its link says the level it needs. When a booking already holds the next afternoon, the row says so with View booking.
// The links have fixed ids (one row shows at a time) so the picker and the booking's page can give the focus back to them.
import { useId } from 'react';
import { afternoonBookings, type AfternoonBooking } from './afternoon-bookings';

export type BookNextKey = AfternoonBooking['id'] | 'view';
/** The id of a Book next afternoon control, where the focus comes back when its picker or page closes. */
export const bookNextId = (key: BookNextKey) => `schedule-book-${key}`;

export function BookNextAfternoon({ level, offered, booked, onOpen }: {
  level: number; offered: { deep: boolean; raids: boolean }; booked: { title: string; time: string } | null;
  onOpen(key: BookNextKey): void;
}) {
  const heading = useId();
  if (booked) {
    return <div className="schedule-book-next" data-book-next="booked">
      <span>{['Booked', booked.title, booked.time].filter(Boolean).join(' · ')}</span>
      <button type="button" id={bookNextId('view')} className="outline-button" onClick={() => onOpen('view')}>View booking</button>
    </div>;
  }
  const links = afternoonBookings(level, offered);
  if (links.length === 0) return null;
  return <div className="schedule-book-next" data-book-next="links" role="group" aria-labelledby={heading}>
    <strong id={heading}>Book next afternoon</strong>
    <div className="schedule-book-links">{links.map(link => <button key={link.id} type="button" id={bookNextId(link.id)} className="outline-button"
      onClick={() => onOpen(link.id)}>{link.locked ? `${link.label} · Level ${link.needed} needed` : link.label}</button>)}</div>
  </div>;
}
