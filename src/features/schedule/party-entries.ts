// The party panel's entries the Schedule opens (`ScheduleParties.open`): the roster of a scheduled party or departure, and the party
// picker for a dungeon choice with its modes. Shared by the afternoon card's party rows and the Parties section (2.0.4 part 3).
import type { ActivityChoice } from '@contracts/commands';
import type { DungeonParty, DungeonPartyDeparture } from '@contracts/parties';
import type { PartyEntry } from '../dungeon/DungeonPartyPanel';
import { raidSite } from '../raids/raid-state';

/** The roster of a scheduled party (or its departure), with its Party challenge and, for a dungeon, its Hard. */
export function rosterEntry(scheduled: DungeonParty | DungeonPartyDeparture): PartyEntry {
  return { kind: 'roster', slotIndex: scheduled.slotIndex,
    ...(scheduled.dungeonMode === 'challenge' ? { dungeonMode: 'challenge' } : {}),
    ...(raidSite(scheduled.dungeonId) ? { dungeonId: scheduled.dungeonId }
      : { dungeonId: scheduled.dungeonId, ...(scheduled.difficulty === 'hard' ? { difficulty: 'hard' as const } : {}) }) };
}

/** The party picker for a dungeon choice in `slotIndex`, with the choice's Party challenge and Hard. */
export function pickEntry(choice: Extract<ActivityChoice, { kind: 'dungeon' }>, slotIndex: number): PartyEntry {
  return { kind: 'pick', dungeonId: choice.dungeonId, slotIndex,
    ...(choice.dungeonMode === 'challenge' ? { dungeonMode: 'challenge' } : {}), ...(choice.difficulty === 'hard' ? { difficulty: 'hard' } : {}) };
}
