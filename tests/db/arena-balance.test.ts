import { afterAll, expect, it } from 'vitest';
import { sql } from '../fixtures/db.ts';
import { makeFighter, simulateBattle } from '../../supabase/functions/_shared/domain/combat.ts';
import { RULES_V4 } from '../../supabase/functions/_shared/domain/rules-v4.ts';
import type { FighterSnapshot } from '../../supabase/functions/_shared/domain/types.ts';
import { build, CLASSES, LEVELS } from '../fixtures/arena-balance.ts';

// Patch 2.0.3 Arena class balance (docs/superpowers/specs/2026-12-11-arena-class-balance-design.md): new v4 Arena fighters
// (halved armor in cents, 175 + 5.25 health, the Duelist's raised damage) produce logs the database accepts unchanged.
// private.safe_battle_log is the validator accept_arena_result applies to every Arena log; no migration is needed.
afterAll(async () => { await sql.end(); });

it('accepts v4 Arena logs from rebalanced fighters for every class pair at levels 10, 20 and 30', async () => {
  const accepted = async (battleId: string, left: FighterSnapshot, right: FighterSnapshot) => {
    const log = simulateBattle({ battleId, rulesVersion: 'v4', rules: RULES_V4, fighters: [
      { id: 'left', name: 'Left', gladiatorId: null, snapshot: left },
      { id: 'right', name: 'Right', gladiatorId: null, snapshot: right },
    ] }, battleId);
    const [row] = await sql`select private.safe_battle_log(${sql.json(log as never)}::jsonb) as log`;
    expect(row.log).toEqual(log);
  };
  for (const level of LEVELS) for (const [i, a] of CLASSES.entries()) for (const b of CLASSES.slice(i)) {
    await accepted(`balance-${level}-${a}-${b}`, makeFighter(build(a, level), 'arena', RULES_V4),
      makeFighter(build(b, level), 'arena', RULES_V4));
  }
  // These kits halve to quarter steps (35.5 -> 17.75); a quarter-step armor such as 13.25 halves to 6.63 in cents.
  const guardian = makeFighter(build('guardian', 20), 'arena', RULES_V4);
  await accepted('balance-cents', { ...guardian, armor: Math.round(13.25 * 0.5 * 100) / 100 }, makeFighter(build('duelist', 20), 'arena', RULES_V4));
});
