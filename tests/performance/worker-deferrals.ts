import type { WorkerReport } from '../../supabase/functions/_shared/domain/types.ts';

type Counters = Pick<WorkerReport, 'claimed' | 'completed' | 'replayed' | 'failed' | 'conflicts' | 'unrecorded' | 'deferred'>;

export function summarizeWorkerDeferrals(reports: readonly Counters[]) {
  let coordinatorBusy = 0, unprocessedJobs = 0;
  for (const report of reports) {
    // Each claimed lease is counted once, including a replay or a failed attempt. Only the compute guard leaves it without an outcome.
    const outcomes = report.completed + report.replayed + report.failed + report.conflicts + report.unrecorded;
    const skipped = report.claimed - outcomes;
    const deferred = report.deferred ?? 0;
    if (!Number.isSafeInteger(skipped) || !Number.isSafeInteger(deferred) || skipped < 0 || skipped > deferred) {
      throw new Error('Inconsistent worker deferral counters');
    }
    unprocessedJobs += skipped;
    // The worker's other deferral path is a busy coordinator after all retries. It holds no job leases of its own.
    coordinatorBusy += deferred - skipped;
  }
  return { coordinatorBusy, unprocessedJobs };
}
