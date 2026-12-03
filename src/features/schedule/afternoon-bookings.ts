import { RAIDS } from '@domain/raids';

export type AfternoonBooking = { id: 'deep' | 'cinder-aerie' | 'ironwake-redoubt'; label: 'The Deep' | 'The Cinder Aerie' | 'Raids'; needed: number; locked: boolean };

const DEEP_LEVEL = 15;

/** What the next afternoon can be booked as from Day plans, in display order; a locked entry shows "Level N needed". */
export function afternoonBookings(level: number, offered: { deep: boolean; raids: boolean }): AfternoonBooking[] {
  if (level < DEEP_LEVEL) return [];
  const make = (id: AfternoonBooking['id'], label: AfternoonBooking['label'], needed: number): AfternoonBooking => ({ id, label, needed, locked: level < needed });
  return [
    ...(offered.deep ? [make('deep', 'The Deep', DEEP_LEVEL)] : []),
    ...(offered.raids ? [make('cinder-aerie', 'The Cinder Aerie', RAIDS['cinder-aerie'].level), make('ironwake-redoubt', 'Raids', RAIDS['ironwake-redoubt'].level)] : []),
  ];
}
