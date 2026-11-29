export const stageMinutes = { ironwake: [16, 40, 64, 104, 144], aerie: [16, 32, 48, 64] } as const;
export type RaidBossPolicy = keyof typeof stageMinutes;
export type SoloKeeperTuning = Readonly<{ maxHp: number; normalStrike: number }>;

export function soloKeeperStats<T extends { maxHp: number }>(base: T, tuning?: SoloKeeperTuning): {
  monster: T;
  normalStrike?: number;
} {
  if (tuning === undefined) return { monster: base };
  if (!Number.isSafeInteger(tuning.maxHp) || tuning.maxHp <= 0
    || !Number.isSafeInteger(tuning.normalStrike) || tuning.normalStrike <= 0) throw new RangeError('Invalid solo Keeper tuning');
  return { monster: { ...base, maxHp: tuning.maxHp }, normalStrike: tuning.normalStrike };
}

type ScriptedAction =
  | { kind: 'strike'; closesGuard?: true }
  | { kind: 'warning' }
  | { kind: 'sweep'; factor: number; emberBasisPoints?: number; opensGuard?: true };

export function encounterSeed(runSeed: string, ordinal: number, scope: 'fight' | 'encounter' = 'fight'): string {
  return `${runSeed}:${scope}:${ordinal}`;
}

export function bossAction(policy: RaidBossPolicy, turn: number, secondPhase: boolean): ScriptedAction {
  if (policy === 'ironwake') return turn % 4 === 0 ? { kind: 'sweep', factor: .6 } : { kind: 'strike' };
  const action = (turn - 1) % 6 + 1;
  if (action === 3 || (action === 1 && secondPhase)) return { kind: 'warning' };
  if (action === 4) return { kind: 'sweep', factor: .6, emberBasisPoints: 3500, opensGuard: true };
  if (action === 2 && secondPhase) return { kind: 'sweep', factor: .55 };
  return action === 6 ? { kind: 'strike', closesGuard: true } : { kind: 'strike' };
}

export function gateFailures(measure: { clearRate: number; timeouts: number; maxBossHit: number },
  band?: readonly [number, number]): string[] {
  const failures: string[] = [];
  if (band && (measure.clearRate < band[0] || measure.clearRate > band[1])) failures.push('clear-rate');
  if (measure.timeouts > 0) failures.push('timeout');
  if (measure.maxBossHit > .3) failures.push('boss-hit');
  return failures;
}
