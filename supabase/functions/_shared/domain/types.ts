import type { ActivityChoice, Attributes, ClassId, DungeonId, DungeonSiteId, EquipmentSlot, GameCommand, LeagueId, Phase, Stance } from '../contracts/commands.ts';
import type { BuildView, ItemInstance } from '../contracts/reads.ts';
import type { ItemRarity, ItemStats, ItemTier } from '../contracts/events.ts';
import type { RULES_V1 } from './rules-v1.ts';
import type { RULES_V2 } from './rules-v2.ts';
import type { RULES_V3 } from './rules-v3.ts';
import type { RULES_V4 } from './rules-v4.ts';
import type { CATALOG_V1 } from './catalog-v1.ts';
import type { CATALOG_V2 } from './catalog-v2.ts';
import type { PotionId } from './potions.ts';
import type { TargetPriority } from './strategy.ts';

export type { Attributes, ClassId, EquipmentSlot, Phase, Stance, ItemInstance };
export type DeepReadonly<T> = T extends object ? { readonly [K in keyof T]: DeepReadonly<T[K]> } : T;
/** Every retained rules version (rules.ts). The versions' economies differ: read those keys through economy.ts. */
export type RulesV4 = typeof RULES_V4;
export type RulesV3 = typeof RULES_V3 | RulesV4;
export type Rules = typeof RULES_V1 | typeof RULES_V2 | RulesV3;
/** Typed versioned catalog: equipment variants, expeditions, dungeons, salvage and potions. */
export type Catalog = typeof CATALOG_V1 | typeof CATALOG_V2;
/** Private domain inputs reuse the canonical queue command's fields. */
export type BuildInput = Pick<Extract<GameCommand, { kind: 'queue-build' }>, 'classId' | 'stance' | 'allocation' | 'equipment'>;
export type BuildSnapshot = DeepReadonly<{
  rulesVersion: string; classId: ClassId; stance: Stance; allocations: Attributes;
  equipment: Record<EquipmentSlot, ItemInstance | null>;
  targetPriority?: TargetPriority;
}>;
export type BuildValidation = { ok: true; snapshot: BuildSnapshot; unspentPoints: number } | {
  ok: false; reason: 'invalid-input' | 'points' | 'item' | 'level' | 'slot' | 'reserved' | 'two-handed';
};
export type SlotWindow = { index: number; phase: Phase; startMs: number; endMs: number };
export type DerivedStats = {
  attributes: Attributes; maxHp: number; maxStamina: number; loadCapacity: number; load: number;
  overload: number; efficiency: number; armor: number; weaponDamage: number; weaponIntervalMs: number;
  arenaWeaponMultiplier: number; arenaArmor: number;
};
/** Private backend inputs. Neither seeds nor these authoritative snapshots are read DTOs. */
export type Seed = string;
/** Resolved activity kinds; tournament is assigned by the Task 19 pairing hook, never requested directly. */
export type ActivityKind = 'training' | 'rest' | 'expedition' | 'arena' | 'tournament' | 'dungeon' | 'deep';
/** Older preparations and activity snapshots freeze only the original five keys. */
export type ActivityCosts = Record<Exclude<ActivityKind, 'dungeon' | 'deep'>, number> & { dungeon?: number; deep?: number };
/** Durable job categories: boundary preparation, per-league Arena pairing, private simulation, timed reveal and terminal
 * settlement. A `pair` job belongs to one slot and league, not to one gladiator, and is claimed as simple work. */
export type JobKind = 'prepare' | 'pair' | 'simulation' | 'reveal' | 'settlement';
/** Frozen cutoff inputs for the boundary recompute phase; written by SQL, read only by a trusted worker. */
export type PreparationInput = DeepReadonly<{
  gladiatorId: string; slotIndex: number; rulesVersion: string;
  build: BuildView; items: ItemInstance[]; level: number; earnedPoints: number;
  /** Historical legal gear-loadout maximum; optional only for jobs frozen before Task 8. */
  peakStrength?: number;
  /** Actual Training settlements earlier in this target game day; mandatory for v2 at runtime, omitted by historical v1 jobs. */
  trainingActivitiesEarlierInDay?: number;
}>;
/** Canonical TypeScript derivation stored by `complete_job`; SQL never re-implements the stats engine. */
export type PreparationResult = {
  rulesVersion: string; snapshot: BuildSnapshot; derived: DerivedStats;
  staminaMaximum: number; costs: ActivityCosts; trainingPoints: number;
  /** Daily activity allowance, independent of trainingPoints; mandatory for v2 at runtime, omitted by historical v1 results. */
  trainingAllowed?: boolean;
  /** Task 16: league placement from level, every earned point (banked too) and historical gear, never the current loadout. */
  league: LeagueId;
  /** Task 16: the frozen `makeFighter(snapshot, 'arena', rules)`, its `makeFallback` NPC template and its visible strength. */
  arenaFighter: FighterSnapshot; npcTemplate: FighterSnapshot; arenaStrength: number;
};
/** Private, frozen at one historical boundary; never an owner/public read DTO. Executors (Tasks 9/16/19) consume it. */
export type ActivitySnapshot = DeepReadonly<{
  activityId: string; gladiatorId: string; slotIndex: number; rulesVersion: string; cutoffMs: number;
  choice: ActivityChoice; scheduleVersion: number;
  build: BuildSnapshot; derived: DerivedStats; costs: ActivityCosts; trainingPoints: number;
  healthPotion?: FrozenHealthPotion;
  pve?: import('./pve-profile.ts').PveSnapshot;
  /** Accepted preparation allowance; mandatory for v2 at runtime, omittable for historical v1 snapshots. */
  trainingAllowed?: boolean;
  starting: {
    stamina: { current: number; maximum: number }; level: number; xp: number; earnedPoints: number; unspentPoints: number;
    league: LeagueId; rating: number; peakStrength: number; tournamentOptIn: boolean;
  };
}>;
export type SettlementInput = DeepReadonly<{ activityId: string; gladiatorId: string; slotIndex: number; resolvedKind: ActivityKind; endsAtMs: number }>;
export type JobInput = PreparationInput | SettlementInput | ActivitySnapshot | DeepReadonly<Record<string, unknown>>;
/** A claimed fenced lease. `snapshot` is the job's immutable input; seed and rules version never change across retries.
 * Only a per-league `pair` job has no gladiator. */
export type JobLease<Input = JobInput> = DeepReadonly<{
  id: string; token: string; expiresAtMs: number; kind: JobKind;
  activityId: string | null; gladiatorId: string | null; slotIndex: number;
  snapshot: Input; seed: Seed; rulesVersion: string; attempt: number;
}>;
/** Coordinator results returned by `advance_boundary`/`coordinate_work`; no seeds, snapshots or tokens.
 * A boundary isolated by `coordinate_work` after an exception reports `{ok:false, code:'boundary-failed', slotIndex, sqlstate}`. */
export type BoundaryReport = {
  ok: boolean; code?: string; slotIndex?: number; phase?: number;
  status?: 'complete' | 'waiting';
  /** `pairing`: an Arena pairing job of the slot is unfinished. `epoch`: no season epoch covers the slot (Task 16). */
  wait?: 'settlement' | 'extension' | 'preparation' | 'pairing' | 'epoch' | 'integration' | 'operator' | 'straggler'; replayed?: boolean;
  sqlstate?: string;
};
/** `code:'coordinator-unavailable'` is the worker's own report when the coordination RPC itself could not be reached. */
export type CoordinatorReport = { ok: boolean; code?: string; busy?: boolean; publishedSlot: number | null; currentSlot?: number; boundaries?: BoundaryReport[] };
export type WorkerReport = {
  claimed: number; completed: number; replayed: number; failed: number; conflicts: number;
  /**
   * Claimed but not executed once the invocation compute budget was spent (their leases remain reclaimable), plus each
   * coordination still busy after its retries (Task 23.2: the next scheduled tick coordinates).
   */
  deferred?: number;
  /** Failures the worker could not record because the fail RPC was unreachable; their leases expire and are reclaimed. */
  unrecorded: number;
  byKind: Record<JobKind, number>; coordination: CoordinatorReport | null;
};
export type FighterSnapshot = DeepReadonly<{
  rulesVersion: string; classId: ClassId | null; stance: Stance; attributes: Attributes;
  maxHealth: number; armor: number; weaponDamage: number;
  /** Arena-adjusted item damage plus Strength, before efficiency/critical/stances/armor.
   * NPC templates may override baseDamage/maxHealth without re-applying efficiency. */
  baseDamage: number;
  attackIntervalMs: number; efficiency: number; equipmentSilhouettes: string[];
  /** Required in v3 (zero in PvE), forbidden in retained v1/v2 snapshots. */
  arenaHitBonus?: number;
}>;
export type ParticipantPotion = DeepReadonly<{ belowPercent: 25 | 40 | 60; heal: number }>;
/** Frozen held units and battle-plan share; each executor supplies its activity/bout allowance. */
export type FrozenHealthPotion = DeepReadonly<{ belowPercent: 25 | 40 | 60; count: number }>;
export type BattleParticipant = DeepReadonly<{
  id: string; gladiatorId: string | null; name: string; snapshot: FighterSnapshot;
  /** Omit for full-health arena/tournament bouts; expeditions carry encounter health. */
  startingHealth?: number;
  /** Private frozen fight input beside the fighter snapshot; absent for legacy fights. */
  potion?: ParticipantPotion;
}>;
export type BattleInput = DeepReadonly<{
  battleId: string; rulesVersion: string; rules: Rules;
  fighters: [BattleParticipant, BattleParticipant];
}>;
export type CatalogItem = DeepReadonly<{
  id: string; templateId: string; name: string; slot: EquipmentSlot; hands: 0 | 1 | 2;
  tier: ItemTier; rarity: ItemRarity; stats: ItemStats; binding: ItemInstance['binding'];
  moneyPrice: number | null; renownPrice: number | null; npcSellValue: number | null; arenaTemplate?: string;
}>;
export type SalvageEntry = DeepReadonly<{
  id: 'salvage'; name: string; tier: 1; rarity: 'common'; binding: 'tradable'; stats: ItemStats;
  stackLimit: number; npcSellValue: number;
}>;
export type PotionEntry = DeepReadonly<{
  id: PotionId; name: string; tier: 1; rarity: 'common'; binding: 'tradable'; stats: ItemStats;
  stackLimit: number; moneyPrice: number; npcSellValue: number;
}>;
export type Expedition = DeepReadonly<{
  id: string; name: string; requiredLevel: ItemTier; encounters: number;
  rewards: { xp: number; money: number; salvageQuantity: number; gearChance: number; gearTier: ItemTier };
  enemy: { name: string; maxHp: number; damage: number; intervalMs: number; attributes: Attributes; stance: Stance; armor: number };
}>;
export type HiredRole = 'guard' | 'striker' | 'skirmisher';
export type DungeonMonster = DeepReadonly<{
  name: string; creature: string;
  maxHp: number; damage: number; intervalMs: number; armor: number; stance: 'balanced'; attributes: Attributes;
}>;
export type HiredBuild = DeepReadonly<{
  classId: ClassId; stance: Stance; allocations: Attributes; equipment: Record<EquipmentSlot, string | null>;
}>;
export type Dungeon<Id extends DungeonSiteId = DungeonId> = DeepReadonly<{
  id: Id; name: string; requiredLevel: 3 | 7 | 12 | 17 | 22 | 27; fullRewardsMaxLevel: 8 | 12 | 21 | 26 | 30 | null;
  map: 'woodland' | 'outpost' | 'mountain' | Exclude<DungeonSiteId, DungeonId>; rooms: [DungeonMonster[], DungeonMonster[], DungeonMonster[]];
  major: DungeonMonster; hired: Record<HiredRole, HiredBuild>;
}>;

/** Freeze owned versioned data/snapshots, never the caller's live DTO. */
export function freezeDomain<T>(value: T): DeepReadonly<T> {
  if (value && typeof value === 'object') {
    for (const child of Object.values(value)) freezeDomain(child);
    Object.freeze(value);
  }
  return value as DeepReadonly<T>;
}
