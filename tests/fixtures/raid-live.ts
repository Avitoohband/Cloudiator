import type { RaidLiveFight, RaidRunRead } from '../../supabase/functions/_shared/contracts/raids';

const SLOT_MS = 4_800_000;

/**
 * What the server answers to `read-raid-run` at `nowMs` (its own time) for a raid whose whole history is `run`, cut as
 * `public.raid_run_read` (supabase/sql/50-raids.sql) cuts it: a fight not reached is absent; a fight still going has only the blows and
 * cues so far, a length of 120 000 ms, no result and none of the winner fields; until the raid's end the run is active.
 */
export function raidReadAt(run: RaidRunRead, nowMs: number): RaidRunRead {
  const stages = run.stages.flatMap((stage): RaidLiveFight[] => {
    const inFightMs = nowMs - run.startSlotIndex * SLOT_MS - stage.offsetMs;
    if (inFightMs < 0) return [];
    if (inFightMs >= stage.log.durationMs) return [stage];
    const log: Record<string, unknown> = { ...stage.log, durationMs: 120_000, events: stage.log.events.filter(event => event.elapsedMs <= inFightMs) };
    for (const key of ['winnerSide', 'victoryReason', 'tieBreakReason', 'finalHp']) delete log[key];
    return [{ ...stage, won: null, cues: stage.cues.filter(cue => cue.elapsedMs <= inFightMs), log: log as unknown as Exclude<RaidLiveFight, { won: boolean }>['log'] }];
  });
  return { ...run, stage: nowMs >= run.endAtMs ? run.stage : 'active', stages };
}
