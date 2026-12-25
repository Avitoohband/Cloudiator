// 2.0.9: a camp prop that stays hidden until a fixed moment of the server's clock.
import { describe, expect, it } from 'vitest';
import { CRATER_FROM_MS, craterShown } from '@/game/crater-gate';

describe('the crater gate', () => {
  it('hidden before the gate', () => {
    expect(craterShown(Date.parse('2027-01-21T15:59:59.999Z'), true)).toBe(false);
  });

  it('shown from the gate', () => {
    expect(CRATER_FROM_MS).toBe(Date.parse('2027-01-21T16:00:00Z'));
    expect(craterShown(Date.parse('2027-01-21T16:00:00.000Z'), true)).toBe(true);
  });

  it('hidden until the clock syncs', () => {
    expect(craterShown(Date.parse('2027-01-22T00:00:00Z'), false)).toBe(false);
  });
});
