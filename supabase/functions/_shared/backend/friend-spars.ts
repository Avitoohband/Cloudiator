import type { BattleLog } from '../contracts/events.ts';
import { validAppearance } from '../domain/appearance.ts';
import { validateBuild } from '../domain/build.ts';
import { makeFighter, simulateBattle } from '../domain/combat.ts';
import { retainedRules } from '../domain/rules.ts';
import type { BuildInput, ItemInstance } from '../domain/types.ts';

export type FriendSparWorkerDatabase = {
  claimFriendSpars(limit: number): Promise<unknown>;
  completeFriendSpar(sparId: string, leaseToken: string, log: BattleLog): Promise<{ ok: boolean }>;
};

const BATCH_SIZE = 5;
const record = (value: unknown): value is Record<string, unknown> => value !== null && typeof value === 'object' && !Array.isArray(value);
const uuid = (value: unknown): value is string => typeof value === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value);

/** Resolve the acceptance snapshot under its retained Arena rules, with no Arena assignment or outcome settlement. */
export function simulateFriendSpar(claim: unknown): BattleLog {
  if (!record(claim) || !uuid(claim.id) || (claim.rulesVersion !== 'v1' && claim.rulesVersion !== 'v3' && claim.rulesVersion !== 'v4')
    || typeof claim.seed !== 'string' || !/^[a-f0-9]{16,64}$/i.test(claim.seed)
    || !Array.isArray(claim.sides) || claim.sides.length !== 2) throw new RangeError('Invalid spar recipe');
  const rules = retainedRules(claim.rulesVersion);
  const fighter = (side: unknown) => {
    if (!record(side) || !uuid(side.gladiatorId) || typeof side.name !== 'string' || !/^[A-Za-z0-9 _-]{3,20}$/.test(side.name)
      || (side.appearance !== null && !validAppearance(side.appearance)) || !record(side.build)
      || !Array.isArray(side.items) || side.items.length > 5 || typeof side.level !== 'number' || typeof side.earnedPoints !== 'number') {
      throw new RangeError('Invalid spar participant');
    }
    const { allocations, ...build } = side.build;
    const input = { ...build, allocation: allocations } as BuildInput;
    const validation = validateBuild(input, side.items as ItemInstance[], side.earnedPoints, side.level, rules);
    if (!validation.ok) throw new RangeError('Invalid spar build');
    return { id: side.gladiatorId, gladiatorId: side.gladiatorId, name: side.name, snapshot: makeFighter(validation.snapshot, 'arena', rules) };
  };
  return simulateBattle({ battleId: claim.id, rulesVersion: rules.version, rules, fighters: [fighter(claim.sides[0]), fighter(claim.sides[1])] }, claim.seed);
}

/** Run one bounded batch on the existing worker tick. Unrecorded jobs remain subject to the SQL retry fence. */
export async function runFriendSpars(database: FriendSparWorkerDatabase) {
  const report = { claimed: 0, completed: 0, unrecorded: 0 };
  let claims: unknown;
  try { claims = await database.claimFriendSpars(BATCH_SIZE); }
  catch { return { ...report, unrecorded: 1 }; }
  if (!Array.isArray(claims) || claims.length > BATCH_SIZE) return { ...report, unrecorded: 1 };
  report.claimed = claims.length;
  for (const claim of claims as unknown[]) {
    try {
      if (!record(claim) || !uuid(claim.id) || !uuid(claim.leaseToken)) throw new RangeError('Invalid spar lease');
      const log = simulateFriendSpar(claim);
      const result = await database.completeFriendSpar(claim.id, claim.leaseToken, log);
      if (result.ok) report.completed++;
      else report.unrecorded++;
    } catch { report.unrecorded++; }
  }
  return report;
}
