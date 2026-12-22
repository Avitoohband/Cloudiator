import { describe, expect, it } from 'vitest';
import type { OwnerState } from '@contracts/reads';
import { findTarget, type FindContext } from '../../src/features/character/find-gladiator';

// 2.0.4 part 3 (design Decision 3, panel 2): Overview's Find my gladiator finds the gladiator in the camp, or opens the live view of where it is.
const now = 1_000_000;
const away: FindContext = { inCamp: false, cameraReason: null, raidActivityId: null, place: null };
const activity = (kind: NonNullable<OwnerState['currentActivity']>['kind'], startsAtMs = now - 60_000, endsAtMs = now + 60_000): OwnerState['currentActivity'] =>
  ({ id: `${kind}-1`, kind, status: 'active', startsAtMs, endsAtMs, label: kind });
const target = (context: Partial<FindContext>, current: OwnerState['currentActivity'] = null, resting = false) =>
  findTarget({ ...away, ...context, activity: current, nowMs: now, resting });

describe('findTarget', () => {
  it('finds the gladiator in the camp, even with a running expedition', () => {
    expect(target({ inCamp: true })).toEqual({ kind: 'find' });
    expect(target({ inCamp: true, place: 'Woodland Path' }, activity('expedition'))).toEqual({ kind: 'find' });
    // An Arena bout is fought in the camp.
    expect(target({ inCamp: true }, activity('arena'))).toEqual({ kind: 'find' });
  });

  it('watches a running expedition, dungeon run or The Deep, labelled by its place', () => {
    expect(target({ place: 'Woodland Path' }, activity('expedition')))
      .toEqual({ kind: 'watch', label: 'Watch: Woodland Path', view: { kind: 'expedition', activityId: 'expedition-1' } });
    expect(target({ place: 'Wolf Den' }, activity('dungeon')))
      .toEqual({ kind: 'watch', label: 'Watch: Wolf Den', view: { kind: 'dungeon', activityId: 'dungeon-1' } });
    expect(target({ place: 'The Deep' }, activity('deep')))
      .toEqual({ kind: 'watch', label: 'Watch: The Deep', view: { kind: 'deep', activityId: 'deep-1' } });
  });

  it('watches a live raid', () => {
    expect(target({ raidActivityId: 'raid-7', place: 'Ironwake Redoubt' }, activity('raid')))
      .toEqual({ kind: 'watch', label: 'Watch: Ironwake Redoubt', view: { kind: 'raid', activityId: 'raid-7' } });
  });

  it('says Watch live for a running trip with no known place', () => {
    expect(target({}, activity('expedition'))).toEqual({ kind: 'watch', label: 'Watch live', view: { kind: 'expedition', activityId: 'expedition-1' } });
    expect(target({ raidActivityId: 'raid-7' })).toEqual({ kind: 'watch', label: 'Watch live', view: { kind: 'raid', activityId: 'raid-7' } });
  });

  it('says why when there is nothing to find or watch', () => {
    expect(target({ cameraReason: 'The camp view is still opening.' })).toEqual({ kind: 'none', reason: 'The camp view is still opening.' });
    expect(target({}, null, true)).toEqual({ kind: 'none', reason: 'Resting at home.' });
    // Away after the activity's end, before its result.
    expect(target({ place: 'Wolf Den' }, activity('dungeon', now - 120_000, now - 1_000))).toEqual({ kind: 'none', reason: 'On the way back. Try again in a minute.' });
    expect(target({}, activity('dungeon', now - 120_000, now))).toEqual({ kind: 'none', reason: 'On the way back. Try again in a minute.' });
  });

  it('does not find the gladiator in a camp that cannot show, but still watches a live trip or raid', () => {
    const reason = 'The camp view is unavailable, so gladiators cannot be shown on the map.';
    expect(target({ inCamp: true, cameraReason: reason })).toEqual({ kind: 'none', reason });
    expect(target({ inCamp: true, cameraReason: reason }, null, true)).toEqual({ kind: 'none', reason });
    expect(target({ inCamp: true, cameraReason: reason, place: 'Woodland Path' }, activity('expedition')))
      .toEqual({ kind: 'watch', label: 'Watch: Woodland Path', view: { kind: 'expedition', activityId: 'expedition-1' } });
    expect(target({ inCamp: true, cameraReason: reason, raidActivityId: 'raid-7' }, activity('raid')))
      .toEqual({ kind: 'watch', label: 'Watch live', view: { kind: 'raid', activityId: 'raid-7' } });
  });
});
