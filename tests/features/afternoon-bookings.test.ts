import { describe, expect, it } from 'vitest';
import { afternoonBookings } from '../../src/features/schedule/afternoon-bookings';

const all = { deep: true, raids: true };

describe('afternoon_bookings_by_level', () => {
  it('offers nothing below level 15', () => expect(afternoonBookings(14, all)).toEqual([]));
  it('unlocks The Deep at 15 and locks the raids until 30 and 27', () => {
    expect(afternoonBookings(25, all)).toEqual([
      { id: 'deep', label: 'The Deep', needed: 15, locked: false },
      { id: 'cinder-aerie', label: 'The Cinder Aerie', needed: 30, locked: true },
      { id: 'ironwake-redoubt', label: 'Raids', needed: 27, locked: true },
    ]);
  });
  it('unlocks everything at 30', () => expect(afternoonBookings(30, all).map(entry => entry.locked)).toEqual([false, false, false]));
  it('leaves the raids out when they are not offered', () => expect(afternoonBookings(30, { deep: true, raids: false }).map(entry => entry.id)).toEqual(['deep']));
});
