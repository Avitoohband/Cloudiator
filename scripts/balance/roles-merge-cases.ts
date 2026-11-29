import type { DeepDepth, DungeonMode, NewDungeonId, NewExpeditionId } from '../../supabase/functions/_shared/contracts/commands.ts';
import { CATALOG_V2, PVE_DUNGEONS, PVE_EXPEDITIONS, PVE_ORIGINAL_WEAPON_DAMAGE, PVE_TEMPLATES } from '../../supabase/functions/_shared/domain/catalog-v2.ts';
import { helperAllocations, hiredRolesFor, type DungeonSeat } from '../../supabase/functions/_shared/domain/dungeon.ts';
import type { PveRole } from '../../supabase/functions/_shared/domain/pve-profile.ts';
import { RULES_V4 } from '../../supabase/functions/_shared/domain/rules-v4.ts';
import { activityCost, deriveStats } from '../../supabase/functions/_shared/domain/stats.ts';
import type { ActivitySnapshot, Attributes, BuildSnapshot, EquipmentSlot, ItemInstance } from '../../supabase/functions/_shared/domain/types.ts';
import { buildAt } from './verify-v3.ts';
import type { DungeonCase, ExpeditionCase } from './roles-matrix.ts';

type Tier = keyof typeof PVE_TEMPLATES;
export type PvEReferenceGear = 'historical' | 'refreshed';
type Human = Extract<DungeonSeat, { kind: 'human' }>;
const profiles = [
  { classId: 'guardian', stance: 'defensive' },
  { classId: 'berserker', stance: 'offensive' },
  { classId: 'duelist', stance: 'balanced' },
] as const;
const groupRoles = [
  { id: 'tank', level: 1, ability: 'stand-firm' },
  { id: 'buffer', level: 3, ability: 'ward' },
  { id: 'ranger', level: 3, ability: 'split-shot' },
] as const satisfies readonly PveRole[];
const newRouteRoles = [
  { id: 'tank', level: 3, ability: 'shield-line' },
  { id: 'summoner', level: 3, ability: 'call-frost-spirit' },
  { id: 'buffer', level: 3, ability: 'ward' },
  { id: 'ranger', level: 3, ability: 'longshot' },
] as const satisfies readonly PveRole[];

function newBuild(level: number, tier: Tier, profile: number, uncommon: readonly EquipmentSlot[] = [],
  gear: PvEReferenceGear = 'refreshed'): BuildSnapshot {
  const ownerId = profiles[profile].classId;
  const templates = PVE_TEMPLATES[tier];
  const at = (template: number, slot: EquipmentSlot): ItemInstance => {
    const rarity = uncommon.includes(slot) ? 'uncommon' : 'common';
    const catalogId = `${templates[template]}:${tier}:${rarity}`;
    const { stats, binding } = CATALOG_V2.items[catalogId];
    const rolledDamage = gear === 'historical' ? PVE_ORIGINAL_WEAPON_DAMAGE[catalogId] : undefined;
    return { id: `${ownerId}-${slot}`, ownerId, catalogId, catalogVersion: 'v2', tier, rarity,
      stats: rolledDamage === undefined ? stats : { ...stats, damage: rolledDamage },
      binding, origin: 'expedition', quantity: 1, reservation: null };
  };
  const twoHanded = profile === 2;
  return { rulesVersion: 'v4', ...profiles[profile], allocations: helperAllocations(level),
    equipment: { weapon: at(twoHanded ? 1 : 0, 'weapon'), offHand: twoHanded ? null : at(2, 'offHand'),
      head: at(3, 'head'), body: at(4, 'body'), feet: at(5, 'feet') } };
}

const priorDungeonTier: Record<NewDungeonId, Tier> = { 'siltgate-cistern': 15, 'ashvault-foundry': 20, 'skychain-bastion': 25 };
const standardBands = [[.08, .18], [.18, .35], [.25, .45]] as const;
const challengeBand = [.10, .25] as const;

export function upperDungeons(gear: PvEReferenceGear = 'refreshed'): DungeonCase[] {
  return (Object.keys(PVE_DUNGEONS) as NewDungeonId[]).flatMap(dungeonId => {
    const { requiredLevel } = PVE_DUNGEONS[dungeonId];
    const size = (mode: DungeonMode, humans: number, mixed: boolean): DungeonCase => {
      const seats = profiles.slice(0, humans).map((profile, seat): Human => ({
        kind: 'human', seat: seat as Human['seat'], gladiatorId: profile.classId, name: profile.classId,
        activityId: `activity-${profile.classId}`, level: requiredLevel,
        build: newBuild(requiredLevel, priorDungeonTier[dungeonId], seat, [], gear),
      }));
      const hirelings: DungeonSeat[] = hiredRolesFor(seats.map(seat => seat.build.stance))
        .map((role, i) => ({ seat: (seats.length + i) as Human['seat'], kind: 'hireling', role }));
      const legacy = { kind: 'dungeon' as const, runId: `merge-${dungeonId}-${mode}`, dungeonId, dungeonMode: mode,
        rulesVersion: 'v4', slotIndex: 1, startsAtMs: RULES_V4.clock.slotMs, seats: [...seats, ...hirelings] };
      const label = `${dungeonId}-${mode}-${humans}-${mixed ? 'roles' : 'none'}`;
      const hasReplacement = mode === 'standard' ? humans > 1 : humans > 2;
      return { kind: 'dungeon', label, legacy, filler: 'hireling',
        enabled: { ...legacy, pveVersion: 'pve-v1', dungeonTargetingVersion: 1,
          seats: [...seats.map((seat, i) => ({ ...seat, targetPriority: 'lowest-health' as const,
            pve: { version: 'pve-v1' as const, role: mixed ? groupRoles[i] : null } })), ...hirelings] },
        ...(mixed ? { compareRoleWith: `${dungeonId}-${mode}-${humans}-none` }
          : { reference: true, winningBossRangeMs: [25_000, 65_000] as const,
            band: mode === 'standard' ? standardBands[humans - 1] : challengeBand,
            ...(hasReplacement ? { replacementOf: `${dungeonId}-${mode}-${humans - 1}-none` } : {}) }),
      };
    };
    return ([false, true] as const).flatMap(mixed => [
      ...[1, 2, 3].map(humans => size('standard', humans, mixed)),
      ...[2, 3].map(humans => size('challenge', humans, mixed)),
    ]);
  });
}

function soloCase(label: string, choice: ActivitySnapshot['choice'], build: BuildSnapshot, level: number,
  selected: PveRole | null, band?: readonly [number, number], potionCount = 0): ExpeditionCase {
  const derived = deriveStats(build, RULES_V4);
  const legacy: ActivitySnapshot = { activityId: `merge-${label}`, gladiatorId: 'roles-merge-solo', slotIndex: 1, cutoffMs: 0, rulesVersion: 'v4',
    choice, scheduleVersion: 1, build, derived, trainingPoints: 0, trainingAllowed: true,
    costs: { training: 0, arena: 0, tournament: 0, rest: 0, expedition: activityCost(RULES_V4.activityStamina.expedition, derived.overload),
      deep: activityCost(RULES_V4.activityStamina.deep, derived.overload) },
    starting: { stamina: { current: derived.maxStamina, maximum: derived.maxStamina }, level, xp: 0,
      earnedPoints: 10 + 4 * level, unspentPoints: 0, league: 'bronze', rating: 1000, peakStrength: 0, tournamentOptIn: false },
    ...(potionCount ? { healthPotion: { belowPercent: 40, count: potionCount } } : {}),
  };
  return { kind: 'expedition', label, legacy, enabled: { ...legacy, pve: { version: 'pve-v1', role: selected } },
    ...(band ? { band } : {}) };
}

const priorExpeditionTier: Record<NewExpeditionId, 10 | Tier> = {
  'slatewater-ford': 10, 'cinderstep-pass': 17, 'stormglass-ridge': 22, 'sunbreak-summit': 27,
};
const slatewaterBerserker: Attributes = { strength: 35, agility: 7, vitality: 14, endurance: 7, precision: 7 };

export function upperExpeditions(): ExpeditionCase[] {
  return (Object.keys(PVE_EXPEDITIONS) as NewExpeditionId[]).flatMap(expeditionId => {
    const { requiredLevel } = PVE_EXPEDITIONS[expeditionId];
    const tier = priorExpeditionTier[expeditionId];
    const choice = { kind: 'expedition' as const, expeditionId };
    const builds = [0, 1].map(profile => {
      if (tier !== 10) return newBuild(requiredLevel, tier, profile);
      const { classId } = profiles[profile];
      const base = buildAt(requiredLevel, classId, profile ? 'axe' : 'sword', 'heavy');
      return { ...base, rulesVersion: 'v4', stance: profile ? 'balanced' : 'defensive',
        allocations: profile ? slatewaterBerserker : helperAllocations(requiredLevel) } as const;
    });
    return [
      ...builds.map(build => soloCase(`${expeditionId}-${build.classId}-none`, choice, build, requiredLevel, null, [.65, .85])),
      ...newRouteRoles.map((role, i) => soloCase(`${expeditionId}-${role.id}`, choice,
        newBuild(requiredLevel, requiredLevel, [0, 1, 0, 2][i]), requiredLevel, role)),
    ];
  });
}

export function deepCases(): ExpeditionCase[] {
  const depths = [
    { depth: 15, potions: 3, mixed: ['weapon', 'head'] },
    { depth: 20, potions: 1, mixed: ['head', 'feet'] },
    { depth: 25, potions: 1, mixed: ['body'] },
    { depth: 30, potions: 2, mixed: ['head', 'feet'] },
  ] as const satisfies readonly { depth: DeepDepth; potions: number; mixed: readonly EquipmentSlot[] }[];
  return depths.flatMap(({ depth, potions, mixed }) => {
    const choice = { kind: 'deep' as const, depth };
    return [
      soloCase(`deep-${depth}-common-none`, choice, newBuild(depth, depth, 2), depth, null, [.25, .45], potions),
      soloCase(`deep-${depth}-mixed-none`, choice, newBuild(depth, depth, 2, mixed), depth, null, [.50, .75], potions),
      ...newRouteRoles.map((role, i) => soloCase(`deep-${depth}-${role.id}`, choice,
        newBuild(depth, depth, [0, 1, 0, 2][i]), depth, role, undefined, potions)),
    ];
  });
}
