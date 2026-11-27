import type { DungeonMode, NewDungeonId } from '../../supabase/functions/_shared/contracts/commands.ts';
import { PVE_DUNGEONS } from '../../supabase/functions/_shared/domain/catalog-v2.ts';
import { hiredRolesFor, planDungeonRun, type DungeonRunInput, type DungeonSeat } from '../../supabase/functions/_shared/domain/dungeon.ts';
import { PVE_VERSION, type PveRole, type PveRoleId } from '../../supabase/functions/_shared/domain/pve-profile.ts';
import { RULES_V4 } from '../../supabase/functions/_shared/domain/rules-v4.ts';
import type { BuildSnapshot, ClassId } from '../../supabase/functions/_shared/domain/types.ts';
import { upperDungeons, type PvEReferenceGear } from './roles-merge-cases.ts';

type Human = Extract<DungeonSeat, { kind: 'human' }>;
type HumanCount = 1 | 2 | 3;

export type CoveragePartyCase = {
  kind: 'dungeon';
  id: string;
  dungeonId: NewDungeonId;
  mode: DungeonMode;
  humans: HumanCount;
  level: number;
  classId: ClassId | null;
  roleId: PveRoleId | null;
  band: readonly [number, number];
  input: DungeonRunInput;
  reference: boolean;
};

type DungeonBuild = { worn: BuildSnapshot; effective: BuildSnapshot; role: PveRole | null };
type BuildFactory = (classId: ClassId, roleId: PveRoleId | null, level: number, gladiatorId: string) => DungeonBuild;

export const DUNGEON_TEAMMATE_ROLES = {
  guardian: { id: 'tank', level: 3, ability: 'stand-firm' },
  berserker: { id: 'buffer', level: 3, ability: 'ward' },
  duelist: { id: 'ranger', level: 3, ability: 'split-shot' },
} as const satisfies Record<ClassId, PveRole>;

const classes = ['guardian', 'berserker', 'duelist'] as const;
const roles = [null, 'tank', 'summoner', 'buffer', 'ranger'] as const;

/** No-role controls preserve the roles-merge build, hire, and encounter fixture. */
export function upperDungeonReferences(gear: PvEReferenceGear = 'refreshed'): CoveragePartyCase[] {
  return upperDungeons(gear).filter(cell => cell.reference && cell.band).map(cell => {
    const input = cell.enabled;
    const dungeonId = input.dungeonId as NewDungeonId;
    const humans = input.seats.filter(seat => seat.kind === 'human').length as HumanCount;
    return { kind: 'dungeon', id: `dungeon-reference-${cell.label}`, dungeonId, mode: input.dungeonMode!,
      humans, level: PVE_DUNGEONS[dungeonId].requiredLevel, classId: null, roleId: null, band: cell.band!,
      input, reference: true };
  });
}

/** Keep the focus in the opening seat so the same class uses the same seat across five roles. */
export function upperDungeonCases(makeBuild: BuildFactory): CoveragePartyCase[] {
  return upperDungeonReferences().flatMap(reference =>
    classes.flatMap(classId => roles.map(roleId => {
      const id = `dungeon-${reference.dungeonId}-${reference.mode}-${reference.humans}-${classId}-${roleId ?? 'none'}`;
      const teammates = classes.filter(candidate => candidate !== classId).slice(0, reference.humans - 1);
      const lineup = [{ classId, roleId }, ...teammates.map(teammate => ({
        classId: teammate, roleId: DUNGEON_TEAMMATE_ROLES[teammate].id,
      }))];
      const humans: Human[] = lineup.map((member, index) => {
        const gladiatorId = index === 0 ? 'focus' : member.classId;
        const build = makeBuild(member.classId, member.roleId, reference.level, gladiatorId);
        const focalRole = build.role?.id === 'tank' ? { ...build.role, ability: 'shield-line' as const } : build.role;
        const role = index === 0 ? focalRole : DUNGEON_TEAMMATE_ROLES[member.classId];
        return {
          kind: 'human', seat: index as Human['seat'], gladiatorId, activityId: `activity-${gladiatorId}`,
          name: member.classId, level: reference.level, build: build.worn, targetPriority: 'lowest-health',
          pve: { version: PVE_VERSION, role, ...(role === null ? {} : { build: build.effective }) },
        };
      });
      // Grouping uses shared worn stances. The role preset applies when combat starts.
      const hires: DungeonSeat[] = hiredRolesFor(humans.map(seat => seat.build.stance))
        .map((role, index) => ({ kind: 'hireling', seat: (humans.length + index) as Human['seat'], role }));
      const input = { ...reference.input, runId: id, seats: [...humans, ...hires] };
      return { ...reference, id, classId, roleId, input, reference: false };
    })));
}

export function runDungeonTrial(input: DungeonRunInput, seed: string) {
  const plan = planDungeonRun(input, seed, RULES_V4);
  const focus = plan.outcomes[0];
  const boss = plan.fights.find(fight => fight.ordinal === 4);
  const last = plan.fights.at(-1)!.log;
  const focalIndex = last.participants.findIndex(member => member.id === focus.gladiatorId);
  const startingMaxHealth = plan.fights[0].log.participants
    .reduce((total, member) => total + (member.side === 0 ? member.maxHealth : 0), 0);
  const bossEntryPartyHealth = boss ? boss.log.participants
    .reduce((total, member) => total + (member.side === 0 ? member.initialHealth : 0), 0) / startingMaxHealth : null;
  const abilityCasts: Record<string, number> = {};
  let maxBossHit = 0, timeouts = 0, focalDamage = 0, focalElementalDamage = 0, focalDamageTaken = 0;
  for (const { kind, log } of plan.fights) {
    if (log.durationMs === RULES_V4.combat.maximumDurationMs) timeouts++;
    const majorId = kind === 'major' ? log.participants.find(member => member.role === 'major')?.id : undefined;
    for (const event of log.events) {
      if (event.kind === 'ability') {
        abilityCasts[event.ability] = (abilityCasts[event.ability] ?? 0) + 1;
      }
      if (event.kind !== 'attack' || !event.hit) continue;
      if (event.attackerId === focus.gladiatorId) {
        focalDamage += event.damage;
        focalElementalDamage += event.elemental?.damage ?? 0;
      }
      if (event.defenderId === focus.gladiatorId) focalDamageTaken += event.damage;
      if (event.attackerId === majorId) {
        const target = log.participants.find(member => member.id === event.defenderId)!;
        maxBossHit = Math.max(maxBossHit, event.damage / target.maxHealth);
      }
    }
  }
  return {
    clear: boss?.won ?? false,
    reachedBoss: boss !== undefined,
    winningBossMs: boss?.won ? boss.log.durationMs : null,
    timeouts, maxBossHit,
    focalClear: focus.success,
    focalReachedBoss: focus.entered.includes(4),
    focalSurvived: focalIndex >= 0 && last.finalHp[focalIndex] > 0,
    bossEntryPartyHealth,
    bossMaxHealth: boss ? plan.boss!.maxHp : null,
    roomsWon: plan.fights.filter(fight => fight.kind === 'room' && fight.won).length,
    abilityCasts, focalDamage, focalElementalDamage, focalDamageTaken,
  };
}
