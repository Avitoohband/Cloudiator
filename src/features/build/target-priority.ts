import { isTargetPriority, type TargetPriority } from '@domain/strategy';

/** Older build reads have no priority. A pending build without one inherits the current build's. */
export function targetPriorityOf(build: { targetPriority?: TargetPriority }, fallback: TargetPriority = 'lowest-health'): TargetPriority {
  return isTargetPriority(build.targetPriority) ? build.targetPriority : fallback;
}
