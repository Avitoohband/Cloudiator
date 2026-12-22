import { describe, expect, it } from 'vitest';
import { createElement, createRef } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import type { RotationSlot, ScheduleRotationsRead } from '@contracts/rotations';
import { RULES_V3 } from '@domain/rules-v3';
import { RULES_V4 } from '@domain/rules-v4';
import type { Rules } from '@domain/types';
import { RotationsPanel } from '../../src/features/schedule/RotationsPanel';
import { bookedTrip } from '../../src/features/schedule/booked-afternoon';
import { ownerFixture } from '../fixtures/domain';

// 2.0.6 Task 23, fix round 1: Day plans lock a booked future slot under rules v4 only. A browser case cannot show the older rules (below v4 the
// Schedule has no Day plans tab to open), so the card is rendered directly. A party afternoon is booked, the usual plan is Training.
const SLOT = 400_001, NOW = SLOT * 4_800_000 - 40 * 60_000;
const training = { kind: 'training' } as never;
const slot = (index: number, phase: RotationSlot['phase'], over: Partial<RotationSlot> = {}): RotationSlot =>
  ({ slotIndex: index, phase, choice: training, baseChoice: training, dayChoice: null, source: 'daily', status: 'future', ...over });
const day = SLOT - (SLOT % 3);
const read: ScheduleRotationsRead = { available: true, unlocked: true, version: 1, dayIndex: day / 3, nextMorningSlot: day + 3, active: null, pending: null, saved: null,
  days: [{ dayIndex: day / 3, rotationDay: null, slots: [slot(day, 'morning'),
    slot(day + 1, 'afternoon', { choice: { kind: 'dungeon', dungeonId: 'siltgate-cistern', dungeonMode: 'standard' }, source: 'party' }), slot(day + 2, 'evening')] }] };
const trip = bookedTrip({ slotIndex: day + 1, ownId: ownerFixture.gladiatorId, level: 25, party: null, raidBooking: null, deep: { depth: 15, slotIndex: day + 1, version: 1, status: 'planned' } as never });

function render(rules: Rules) {
  return renderToStaticMarkup(createElement(RotationsPanel, { read, refreshCalendar: async () => null, refreshOwner: async () => undefined, owner: ownerFixture,
    gateway: {} as never, rules, clock: '12' as never, nowMs: NOW, slot: day - 1, costs: null, deepRequest: 0, hardMode: null, tab: 'days', onTab: () => undefined,
    navigation: createRef() as never, strip: null, calendarTrip: trip ? { trip, when: 'next afternoon', view: () => undefined, leave: () => undefined } : undefined,
    children: null }));
}

describe('Day plans: the locked look of a booked slot', () => {
  it('has the lock, the badge and the usual-plan line under rules v4', () => {
    const html = render(RULES_V4);
    expect(html).toContain('data-locked-slot');
    expect(html).toContain('Back after this trip.');
  });
  it('keeps the plain card before rules v4: no lock, no badge, no usual-plan line, the old Replaces line', () => {
    const html = render(RULES_V3);
    expect(html).not.toContain('data-locked-slot');
    expect(html).not.toContain('<svg');
    expect(html).not.toContain('data-card-picture');
    expect(html).not.toContain('Cancel delve');
    expect(html).not.toContain('Back after this trip.');
    expect(html).not.toContain('Your usual');
    expect(html).toContain('Replaces ');
    expect(html).toContain('Booked for this afternoon.');
  });
});
