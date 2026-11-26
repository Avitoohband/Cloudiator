export const TARGET_PRIORITIES = ['lowest-health', 'hardest-hitter', 'fastest-attacker'] as const;
export type TargetPriority = typeof TARGET_PRIORITIES[number];
export type TargetReason = Exclude<TargetPriority, 'lowest-health'>;

export function isTargetPriority(value: unknown): value is TargetPriority {
  return TARGET_PRIORITIES.some(priority => priority === value);
}
