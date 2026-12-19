import { cells } from '../../scripts/balance/raids-sim.ts';
import type { RaidSegmentInput } from '../../supabase/functions/_shared/domain/raids.ts';

/** A balance cell's seats (`scripts/balance/raids-sim.ts`). */
export const raidRoster = (code: string) => cells.find(cell => cell.code === code)!.seats;
/** An afternoon slot: raids start there. */
export const RAID_START_SLOT = 301;
/**
 * The afternoon segment of a raid: the Ironwake solo entry seat for Solo, otherwise the Aerie's standard entry pair. Shared by
 * the raid planner's tests and the schedule cards' pinned raid tables (2.0.4 part 3).
 */
export const firstRaidSegment = (content: RaidSegmentInput['content'], mode: RaidSegmentInput['mode'], seed: string): RaidSegmentInput => ({
  kind: 'raid-segment', recipeVersion: 1, rulesVersion: 'v4', runId: 'raid-run', startSlotIndex: RAID_START_SLOT, slotIndex: RAID_START_SLOT,
  segment: 1, content, mode, seed, seats: raidRoster(mode === 'solo' ? 'ironwake-solo-entry' : 'aerie-standard-entry'),
});
