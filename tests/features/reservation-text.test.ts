import { describe, expect, it } from 'vitest';
import { reservationWords } from '../../src/features/inventory/reservation-text';
import { canPick } from '../../src/features/inventory/multi-select';
import { forgeBlock } from '../../src/features/forge/forge-text';
import { item } from '../browser/items-flow';
import { ownerFixture } from '../fixtures/domain';

describe('a held piece says so in player words', () => {
  it('has a line for each reservation kind and none of them is the contract\'s name', () => {
    for (const kind of ['equipment', 'pending-build', 'listing'] as const) {
      const words = reservationWords(kind);
      expect(words).not.toMatch(/pending-build|equipment|Reserved/);
      expect(words.length).toBeGreaterThan(4);
    }
    expect(reservationWords('pending-build')).toBe('Kept for your next gear change');
  });
  it('is what the pick refusal and the Forge say', () => {
    const owner = structuredClone(ownerFixture);
    const piece = item('spear:1:common', 1, { reservation: { kind: 'equipment', referenceId: 'x' } });
    expect(JSON.stringify(canPick(owner, piece))).not.toMatch(/Reserved|equipment/);
    expect(forgeBlock(item('spear:1:common', 1, { reservation: { kind: 'pending-build', referenceId: 'x' } }))).toBeNull();
  });
});
