import type { ActivityId, Attributes, ClassId, DeepDepth, DungeonMode, HardDifficulty, DungeonSiteId, GladiatorId, Stance } from './commands.ts';
import type { TargetReason } from '../domain/strategy.ts';
import type { ElementProfile, PveAbilityId, PveElementId, PveRole, PVE_VERSION } from '../domain/pve-profile.ts';
import type { PveRoleXp } from './roles.ts';

export type ItemRarity = 'common' | 'uncommon' | 'rare';
export type ItemStats = { damage: number; armor: number; weight: number; intervalMs: number; attributes: Attributes };
export type ItemTier = 1 | 5 | 10 | 15 | 17 | 20 | 22 | 25 | 27 | 30;
export type ItemReward = { catalogId: string; catalogVersion: string; tier: ItemTier; rarity: ItemRarity; quantity: number };
/** Owner-only conversion details. Never included in public expedition stages or spectator projections. */
export type CreditedOverflow = { catalogId: string; catalogVersion: string; quantity: number; unitValue: number; money: number };
export type BoundDropConversion = { catalogId: string; catalogVersion: string; salvage: number };
export type CreditedRewards = { money: number; renown: number; xp: number; attributePoints: number; items: ItemReward[]; overflowMoney: number;
  overflow?: CreditedOverflow[]; overflowSalvage?: number; boundOverflow?: BoundDropConversion[] };
export type ActivitySummary = {
  activityId: ActivityId;
  resolvedKind: 'training' | 'rest' | 'expedition' | 'arena' | 'tournament' | 'dungeon' | 'deep';
  result: 'completed' | 'victory' | 'defeat';
  success: boolean;
  rewards: CreditedRewards;
  receiptId: string;
  settledAtMs: number;
  replayExpiry: { state: 'available'; expiresAtMs: number } | { state: 'expired' };
  ratingDelta?: number;
  arenaMode?: 'unranked';
  /** The party's terminal fight, independent of this member's result. Retained after the replay expires. */
  dungeon?: { id: DungeonSiteId; dungeonMode?: DungeonMode; difficulty?: HardDifficulty; challengeFallback?: boolean; terminalFight: 1 | 2 | 3 | 4; partyWon: boolean };
  deep?: { depth: DeepDepth; difficulty?: HardDifficulty };
  /**
   * A v3 Arena evening's bouts in round order (2.0, SQL35 section 4); absent for a v1 or v2 bout and any other kind. The evening's
   * `result` is a victory when most of its bouts were won, its renown their sum and its `ratingDelta` the change applied once at
   * settlement (the bouts' nominal changes added, the rating floored at 0).
   */
  bouts?: EveningBoutSummary[];
  /** A rated v3 evening's rating before it (the frozen pre-evening rating; 2.0, SQL35 section 4, Task 16 fix round 1). Owner-only, as bouts. */
  ratingBefore?: number;
  /** Settlement progress is visible only to the owner. */
  roleXp?: PveRoleXp;
  roleXpTooEasy?: true;
  pveGearFallback?: true;
};

/** One bout of a v3 Arena evening in the owner's summary: its renown and nominal K-12 rating change (0 for a sentinel or bot bout). */
export type EveningBoutSummary = { round: 1 | 2 | 3; kind: 'human' | 'npc' | 'bot'; result: 'victory' | 'defeat'; renown: number; ratingDelta: number };

/** Safe completed result for spectators. Reward and receipt details remain owner-only. */
export type PublicActivitySummary = Pick<ActivitySummary, 'activityId' | 'resolvedKind' | 'result' | 'success' | 'settledAtMs' | 'replayExpiry' | 'dungeon' | 'deep' | 'arenaMode'>;

/** These snapshots appear only inside an already-revealed battle log. */
export type RevealedCombatant = {
  id: string;
  gladiatorId: GladiatorId | null;
  name: string;
  botTeam?: 'ludus-nimbus';
  classId: ClassId | null;
  stance: Stance;
  attributes: Readonly<Attributes>;
  maxHealth: number;
  initialHealth: number;
  armor: number;
  weaponDamage: number;
  /** Present only in v3 battle and party logs. */
  arenaHitBonus?: number;
  attackIntervalMs: number;
  efficiencyBasisPoints: number;
  equipmentSilhouettes: readonly string[];
  pveRole?: PveRole;
  elements?: ElementProfile;
};
export type BattleAbility = {
  kind: 'ability'; sequence: number; elapsedMs: number; casterId: string; ability: PveAbilityId; targetId?: string;
};
export type BattleAction = {
  kind: 'attack'; sequence: number; elapsedMs: number; attackerId: string; defenderId: string;
  /** defend means a landed attack received Defensive stance mitigation; evade means a miss. */
  hit: boolean; critical: boolean; defend: boolean; evade: boolean;
  damage: number; healthBefore: number; healthAfter: number;
  elemental?: { element: PveElementId; damage: number };
  pveAbility?: { ability: PveAbilityId; sourceId: string };
  protection?: { ability: PveAbilityId; sourceId: string; prevented: number };
};
export type BattleVictory = {
  kind: 'victory'; sequence: number; elapsedMs: number; winnerId: string; loserId: string;
  reason: 'defeat' | 'health-fraction' | 'tie-break';
};
export type BattlePotion = {
  kind: 'potion'; sequence: number; elapsedMs: number; drinkerId: string; belowPercent: 25 | 40 | 60;
  healthBefore: number; healthAfter: number;
};
export type BattleLog = {
  battleId: string; rulesVersion: string;
  pveVersion?: typeof PVE_VERSION;
  participants: readonly [Readonly<RevealedCombatant>, Readonly<RevealedCombatant>];
  events: readonly (Readonly<BattleAction> | Readonly<BattlePotion> | Readonly<BattleVictory> | Readonly<BattleAbility>)[];
  durationMs: number; winnerId: string;
  victoryReason: BattleVictory['reason'];
  /** Health values use the same order as participants. */
  finalHp: readonly [number, number];
  tieBreakReason: 'simultaneous-defeat' | 'equal-health-fraction' | null;
};
export type PartyRole = 'gladiator' | 'bot' | 'hireling' | 'monster' | 'major';
export type PartyCombatant = RevealedCombatant & { side: 0 | 1; role: PartyRole; seat: number | null };
export type PartyAttack = BattleAction & { sweep: boolean; targetReason?: TargetReason };
export type PartyVictory = {
  kind: 'victory'; sequence: number; elapsedMs: number; winnerSide: 0 | 1; reason: BattleVictory['reason'];
};
export type PartyBattleLog = {
  battleId: string; rulesVersion: string; participants: readonly PartyCombatant[];
  pveVersion?: typeof PVE_VERSION;
  events: readonly (PartyAttack | BattlePotion | PartyVictory | BattleAbility)[]; durationMs: number;
  winnerSide: 0 | 1; victoryReason: BattleVictory['reason']; finalHp: readonly number[];
  tieBreakReason: BattleLog['tieBreakReason'];
};
export type RevealedStage = {
  id: string; kind: 'depart' | 'travel' | 'exploration' | 'encounter' | 'return' | 'settlement' | 'staging' | 'bout' | 'room' | 'major';
  revealedAtMs: number; startedAtMs: number; endsAtMs: number; label: string;
  battleLog?: BattleLog;
  arenaMode?: 'unranked';
  fight?: { runId: string; ordinal: 1 | 2 | 3 | 4 };
};
export type RevealedTimeline = {
  activityId: ActivityId; serverNowMs: number; visibleThroughMs: number;
  stages: RevealedStage[]; summary?: ActivitySummary; completion?: PublicActivitySummary;
};
