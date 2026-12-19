import { describe, expect, it } from 'vitest';
import { RULES_V4 } from '@domain/rules-v4';
import { cardByKey, type CardKey } from '@/features/schedule/cards/activity-cards';
import { cardAction, type ActionInput } from '@/features/schedule/cards/card-action';

// 2.0.4 part 3 (spec Decisions 6 and 7): the big card's action bar. One status line, first match wins: the level lock, the Deep's
// used attempt, the Deep check failing, a booking elsewhere, an unconfirmed change, a warning, a raid notice, otherwise the slot.
const SLOT = 'Afternoon · 4:20 AM · Regular schedule';
const BASE: Omit<ActionInput, 'card'> = { plan: 'regular', level: 22, lockedLevel: null, nextAfternoon: false, deepWeek: null, bookedHere: false,
  bookedOther: null, retry: false, warning: null, raidNotice: null, slot: SLOT, questOpen: false, clearLabel: null };
const action = (key: CardKey, change: Partial<ActionInput> = {}) => cardAction({ ...BASE, card: cardByKey(RULES_V4, key), ...change });
const extras = (key: CardKey, change: Partial<ActionInput> = {}) => action(key, change).extras.map(extra => extra.label);

describe('the action bar', () => {
  it('locked_big_card', () => {
    expect(action('siltgate-cistern', { level: 15, lockedLevel: 17 })).toEqual({ status: 'Level 17 needed. You’re level 15.',
      primary: { kind: 'locked', label: 'Locked', disabled: true }, extras: [] });
    // The lock wins over every later line.
    expect(action('siltgate-cistern', { level: 15, lockedLevel: 17, retry: true, warning: 'Low stamina', nextAfternoon: true }))
      .toMatchObject({ status: 'Level 17 needed. You’re level 15.', primary: { kind: 'locked' }, extras: [] });
    expect(action('ironwake-redoubt', { lockedLevel: 27, bookedOther: 'The Deep' }).status).toBe('Level 27 needed. You’re level 22.');
  });

  it('says what the weekly Deep read found', () => {
    expect(action('deep', { deepWeek: { attemptUsed: true } })).toEqual({ status: 'Attempt used. Next attempt Monday at 00:00 UTC.',
      primary: { kind: 'attempt-used', label: 'Attempt used', disabled: true }, extras: [] });
    expect(action('deep', { deepWeek: 'failed' })).toMatchObject({ status: 'Couldn’t check your weekly attempt. Try again.',
      primary: { kind: 'recheck', label: 'Try again', disabled: false } });
    expect(action('deep', { deepWeek: 'pending' })).toMatchObject({ status: SLOT, primary: { kind: 'plan-deep', label: 'Plan The Deep', disabled: false } });
    expect(action('deep', { deepWeek: { attemptUsed: false } })).toMatchObject({ status: SLOT, primary: { kind: 'plan-deep', label: 'Plan The Deep' } });
    // The weekly attempt is the Deep's alone.
    expect(action('siltgate-cistern', { deepWeek: { attemptUsed: true } }).status).toBe(SLOT);
    expect(action('deep', { deepWeek: { attemptUsed: true }, bookedOther: 'Ironwake Redoubt', retry: true }).status)
      .toBe('Attempt used. Next attempt Monday at 00:00 UTC.');
  });

  it('follows the first-match order', () => {
    expect(action('deep', { bookedOther: 'Ironwake Redoubt' })).toMatchObject({ status: 'Already booked · Ironwake Redoubt',
      primary: { kind: 'plan-deep', label: 'Plan The Deep', disabled: false } });
    expect(action('deep', { deepWeek: 'failed', bookedOther: 'Ironwake Redoubt' }).status).toBe('Couldn’t check your weekly attempt. Try again.');
    expect(action('ironwake-redoubt', { bookedHere: true })).toEqual({ status: SLOT, primary: { kind: 'view-booking', label: 'View booking', disabled: false },
      extras: [] });
    expect(action('cinder-aerie', { bookedHere: true, questOpen: true }).extras).toEqual([{ kind: 'save-tavin', label: 'Save Prince Tavin' }]);
    expect(action('woodland', { plan: 'day', retry: true })).toMatchObject({ status: 'Couldn’t confirm this change. Try again.',
      primary: { kind: 'retry', label: 'Try again', disabled: false } });
    expect(action('woodland', { plan: 'day', retry: true, bookedOther: 'The Deep' }).status).toBe('Already booked · The Deep');
    expect(action('training', { warning: 'Training limit' })).toMatchObject({ status: 'Training limit',
      primary: { kind: 'use', label: 'Use activity', disabled: false } });
    expect(action('woodland', { warning: 'Low stamina', retry: true, plan: 'day' }).status).toBe('Couldn’t confirm this change. Try again.');
    expect(action('ironwake-redoubt', { raidNotice: 'Cleared this week' })).toMatchObject({ status: 'Cleared this week',
      primary: { kind: 'choose-solo', label: 'Choose solo', disabled: false } });
    expect(action('ironwake-redoubt', { raidNotice: 'Cleared this week', warning: 'Low stamina' }).status).toBe('Low stamina');
    expect(action('woodland').status).toBe(SLOT);
  });

  it('gives each card and plan its own buttons', () => {
    const primary = (key: CardKey, change: Partial<ActionInput> = {}) => action(key, change).primary;
    expect(primary('woodland')).toEqual({ kind: 'use', label: 'Use activity', disabled: false });
    expect(primary('siltgate-cistern', { plan: 'rotation' })).toEqual({ kind: 'use', label: 'Use activity', disabled: false });
    expect(primary('arena', { plan: 'day' })).toEqual({ kind: 'save-change', label: 'Save this change', disabled: false });
    expect(primary('deep')).toEqual({ kind: 'plan-deep', label: 'Plan The Deep', disabled: false });
    expect(primary('cinder-aerie')).toEqual({ kind: 'choose-party', label: 'Choose party', disabled: false });
    expect(primary('ironwake-redoubt', { plan: 'day' })).toEqual({ kind: 'choose-solo', label: 'Choose solo', disabled: false });

    expect(extras('woodland')).toEqual([]);
    expect(extras('cinder-aerie')).toEqual([]);
    expect(action('cinder-aerie', { questOpen: true }).extras).toEqual([{ kind: 'save-tavin', label: 'Save Prince Tavin' }]);
    expect(action('ironwake-redoubt').extras).toEqual([{ kind: 'choose-party', label: 'Choose party' }]);
    expect(action('siltgate-cistern', { nextAfternoon: true }).extras).toEqual([{ kind: 'choose-party', label: 'Choose party' }]);
    expect(extras('siltgate-cistern')).toEqual([]);
    expect(extras('woodland', { nextAfternoon: true })).toEqual([]);
    expect(action('wolf-den', { plan: 'day', nextAfternoon: true, clearLabel: 'Use Training' }).extras)
      .toEqual([{ kind: 'choose-party', label: 'Choose party' }, { kind: 'clear-change', label: 'Use Training' }]);
    expect(action('woodland', { plan: 'day', clearLabel: 'Use Rest' }).extras).toEqual([{ kind: 'clear-change', label: 'Use Rest' }]);
    // Clear change belongs to Day plans only.
    expect(extras('woodland', { clearLabel: 'Use Rest' })).toEqual([]);
    // A warning never disables the button.
    expect(primary('siltgate-cistern', { warning: 'Low stamina' }).disabled).toBe(false);
  });
});
