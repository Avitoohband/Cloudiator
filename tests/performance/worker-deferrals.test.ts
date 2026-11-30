import { expect, it } from 'vitest';
import { summarizeWorkerDeferrals } from './worker-deferrals.ts';

const report = { claimed: 0, completed: 0, replayed: 0, failed: 0, conflicts: 0, unrecorded: 0 };

it('treats deferrals as coordinator contention when every lease has a recorded outcome', () => {
  expect(summarizeWorkerDeferrals([
    { ...report, claimed: 7, completed: 3, replayed: 1, failed: 1, conflicts: 1, unrecorded: 1, deferred: 1 },
    { ...report, claimed: 2, completed: 2 },
  ])).toEqual({ coordinatorBusy: 1, unprocessedJobs: 0 });
});

it('separates skipped leases from coordinator contention in the same tick', () => {
  expect(summarizeWorkerDeferrals([
    { ...report, claimed: 3, completed: 2, deferred: 2 },
    { ...report, claimed: 2, completed: 1, deferred: 1 },
  ])).toEqual({ coordinatorBusy: 1, unprocessedJobs: 2 });
});

it('rejects inconsistent counters per invocation even when their totals balance', () => {
  expect(() => summarizeWorkerDeferrals([
    { ...report, claimed: 2, completed: 1 },
    { ...report, claimed: 1, completed: 1, deferred: 1 },
  ])).toThrow('Inconsistent worker deferral counters');
});
