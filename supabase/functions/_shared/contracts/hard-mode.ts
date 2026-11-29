import type { ApiErrorCode, DeepDepth, DungeonSiteId } from './commands.ts';

export type HardModeState = {
  unlockedDepths: DeepDepth[];
  unlockedDungeons: DungeonSiteId[];
  dungeonBonusWeekStartMs: number | null;
};
export type HardModeReadResult = { ok: true; value: HardModeState }
  | { ok: false; code: ApiErrorCode; retryAfterMs?: number };
