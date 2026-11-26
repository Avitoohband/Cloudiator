import type { PublicActivitySummary, RevealedTimeline } from '@contracts/events';
import { CATALOG_V2, isNewDungeonId, PVE_DUNGEONS } from '@domain/catalog-v2';
import type { Rules } from '@domain/types';
import { dungeonAdvice } from '../schedule/schedule-text';
import type { ClockMode } from '../../lib/clock-setting';
import { timeOfDay } from '../../lib/time-format';
import { DUNGEON_FIGHT_INTERVAL_MS, type DungeonSceneState } from '../../game/dungeon-stage';
import type { TripMark } from '../character/trip-text';

export function dungeonOutcome(summary: PublicActivitySummary, member: string): string | null {
  const result = summary.dungeon;
  if (!result) return null;
  const dungeon = CATALOG_V2.dungeons[result.id];
  if (!dungeon) return null;
  if (isNewDungeonId(dungeon.id)) return result.partyWon && result.terminalFight === 4 ? 'Boss defeated' : 'Party defeated';

  if (result.partyWon) {
    if (result.terminalFight < 4) return `${dungeon.name}: the party won Room ${result.terminalFight} with no fighters left to continue`;
    return summary.success ? `${dungeon.name} cleared: the ${dungeon.major.name} fell`
      : `${dungeon.name}: ${member} fell before the party cleared the dungeon`;
  }
  if (result.terminalFight < 4) return `${dungeon.name}: the party lost in Room ${result.terminalFight}`;
  const opponent = dungeon.id === 'wolf-den' ? 'Alpha' : dungeon.major.name;
  return `${dungeon.name}: the party lost to the ${opponent}`;
}

/** The advice at the top of a dungeon run under the active rules (2.0, v3): Troll Hall's "bring medium or heavy armor", else null. */
export const runAdvice = (dungeonId: string, rules?: Rules): string | null => dungeonAdvice({ kind: 'dungeon', dungeonId }, rules);

export function dungeonFrom(timeline: RevealedTimeline) {
  const id = timeline.completion?.dungeon?.id ?? timeline.summary?.dungeon?.id;
  if (id && Object.hasOwn(CATALOG_V2.dungeons, id)) return CATALOG_V2.dungeons[id];
  const departure = timeline.stages.find(stage => stage.kind === 'depart');
  return Object.values(CATALOG_V2.dungeons).find(dungeon => departure?.label.startsWith(`Enter ${dungeon.name} with `)) ?? null;
}

export function dungeonRoomName(id: string, ordinal: number): string {
  return isNewDungeonId(id) ? PVE_DUNGEONS[id].roomNames[ordinal - 1] ?? `Room ${ordinal}` : `Room ${ordinal}`;
}

export function dungeonTripMarks(state: DungeonSceneState, major: string, clock: ClockMode, id?: string): TripMark[] {
  if (!state.progress) return [];
  const { startMs, endMs } = state.progress;
  const named = (label: string, ms: number) => [label, timeOfDay(ms, clock)].filter(Boolean).join(' · ');
  return [
    { id: 'leaving', fight: null, replay: false, text: named('Left camp', startMs) },
    ...([1, 2, 3, 4] as const).map(fight => ({
      id: `fight-${fight}`, fight, replay: state.stages.some(stage => stage.ordinal === fight && stage.replay),
      text: named(fight === 4 ? major : id ? dungeonRoomName(id, fight) : `Room ${fight}`, startMs + fight * DUNGEON_FIGHT_INTERVAL_MS),
    })),
    { id: 'back', fight: null, replay: false, text: named('Back in camp', endMs) },
  ];
}
