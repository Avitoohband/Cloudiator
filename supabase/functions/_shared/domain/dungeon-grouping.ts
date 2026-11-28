import type { DungeonId, DungeonMode, HardDifficulty, DungeonSiteId } from '../contracts/commands.ts';
import { estimateArenaStrengthCents, nonEmpty } from './arena.ts';
import { CATALOG_V1 } from './catalog-v1.ts';
import { isNewDungeonId, PVE_DUNGEONS } from './catalog-v2.ts';
import { maximumProgressionLevel } from './economy.ts';
import { frozenDungeonHumanFighter, hiredRolesFor, validDungeonBot, type DungeonBot, type DungeonSeat } from './dungeon.ts';
import { seededRandom } from './random.ts';
import { hasV2Economy, isRulesV3, isRulesV4, requireRetained } from './rules.ts';
import { isTargetPriority, type TargetPriority } from './strategy.ts';
import { freezeDomain, type BuildSnapshot, type DeepReadonly, type Rules, type Seed } from './types.ts';

export type DungeonEntrant = DeepReadonly<{
  gladiatorId: string; activityId: string; name: string; level: number; build: BuildSnapshot; targetPriority?: TargetPriority;
}>;
export type DungeonGroupingInput = DeepReadonly<{
  kind: 'dungeon-grouping'; slotIndex: number; dungeonId: DungeonSiteId; dungeonMode?: DungeonMode; difficulty?: HardDifficulty; rulesVersion: string; entrants: DungeonEntrant[]; bots?: DungeonBot[];
  dungeonTargetingVersion?: 1;
  /** Frozen eligible members only. Older jobs omit this entirely. */
  pinnedParties?: { version: 1; groups: { activityIds: string[]; leaderActivityId: string | null }[] };
}>;
export type DungeonRunAssignment = DeepReadonly<{ runId: string; seats: DungeonSeat[]; dungeonMode?: DungeonMode; difficulty?: HardDifficulty;
  challengeFallback?: true; dungeonTargetingVersion?: 1 }>;
export type DungeonGroupingResult = { runs: DungeonRunAssignment[] };

const SEATS = [0, 1, 2] as const;
const compareIds = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

/** Split consecutive strength bands into balanced parties without moving anyone across a band boundary. */
export function partitionByStrength(cents: readonly number[], ratio: number): number[][] {
  if (!Number.isFinite(ratio) || ratio < 1) throw new RangeError('Invalid dungeon strength ratio');
  const groups: number[][] = [];
  for (let start = 0; start < cents.length;) {
    let end = start + 1;
    while (end < cents.length && cents[start] <= ratio * cents[end]) end++;
    const size = end - start;
    const count = Math.ceil(size / SEATS.length);
    const base = Math.floor(size / count);
    const extra = size % count;
    for (let i = 0; i < count; i++) {
      const length = base + (i < extra ? 1 : 0);
      groups.push(Array.from({ length }, (_, offset) => start + offset));
      start += length;
    }
  }
  return groups;
}

function takePinnedGroups(pinned: DungeonGroupingInput['pinnedParties'], unpinned: Map<string, DungeonEntrant>): DungeonEntrant[][] {
  if (pinned === undefined) return [];
  if (!pinned || pinned.version !== 1 || !Array.isArray(pinned.groups)) {
    throw new RangeError('Invalid pinned dungeon roster version');
  }
  const groups = Array.from(pinned.groups, group => {
    if (!group || !Array.isArray(group.activityIds) || group.activityIds.length < 2 || group.activityIds.length > SEATS.length
      || !group.activityIds.every(nonEmpty)
      || (group.leaderActivityId !== null && !group.activityIds.includes(group.leaderActivityId))) {
      throw new RangeError('Invalid pinned dungeon roster');
    }
    const activityIds = [...group.activityIds].sort(compareIds);
    const key = activityIds[0];
    if (group.leaderActivityId !== null) {
      activityIds.splice(activityIds.indexOf(group.leaderActivityId), 1);
      activityIds.unshift(group.leaderActivityId);
    }
    const humans = activityIds.map(activityId => {
      const entrant = unpinned.get(activityId);
      if (!entrant) throw new RangeError('Unmatched or repeated pinned dungeon activity');
      unpinned.delete(activityId);
      return entrant;
    });
    return { key, humans };
  });
  return groups.sort((a, b) => compareIds(a.key, b.key)).map(group => group.humans);
}

/** Group one frozen slot and dungeon. SQL derives each run's seed when accepting its assignment. */
export function groupDungeon(input: DungeonGroupingInput, seed: Seed, rules: Rules): DungeonGroupingResult {
  const retained = requireRetained(rules);
  if (!hasV2Economy(retained)) throw new RangeError('Dungeons require retained v2 rules');
  if (!input || typeof input !== 'object' || Array.isArray(input) || input.kind !== 'dungeon-grouping'
    || input.rulesVersion !== retained.version || !nonEmpty(seed)
    || !Number.isSafeInteger(input.slotIndex) || input.slotIndex < 0
    || !Number.isSafeInteger((input.slotIndex + 1) * retained.clock.slotMs)
    || !nonEmpty(input.dungeonId) || !Array.isArray(input.entrants)
    || (input.dungeonTargetingVersion !== undefined && (input.dungeonTargetingVersion !== 1 || !isRulesV3(retained)))) {
    throw new RangeError('Invalid dungeon grouping input');
  }
  const { slotIndex, dungeonId, dungeonTargetingVersion } = input;
  const mode = input.dungeonMode ?? 'standard';
  const { difficulty } = input;
  if (difficulty !== undefined && (difficulty !== 'hard' || !isRulesV4(retained))) throw new RangeError('Invalid dungeon difficulty');
  const modern = isRulesV4(retained) && isNewDungeonId(dungeonId) ? PVE_DUNGEONS[dungeonId] : undefined;
  const dungeon = modern ?? (Object.hasOwn(CATALOG_V1.dungeons, dungeonId) ? CATALOG_V1.dungeons[dungeonId as DungeonId] : undefined);
  if (!dungeon || (mode !== 'standard' && (mode !== 'challenge' || !modern))) throw new RangeError('Invalid dungeon grouping mode');
  const { requiredLevel } = dungeon;
  const ids = new Set<string>(), activities = new Set<string>();
  const ranked = Array.from(input.entrants, entrant => {
    if (!entrant || typeof entrant !== 'object' || Array.isArray(entrant)
      || !nonEmpty(entrant.gladiatorId) || !nonEmpty(entrant.activityId) || !nonEmpty(entrant.name)
      || !Number.isSafeInteger(entrant.level) || entrant.level < requiredLevel
      || ids.has(entrant.gladiatorId) || activities.has(entrant.activityId)
      || (dungeonTargetingVersion === 1 ? !isTargetPriority(entrant.targetPriority) : entrant.targetPriority !== undefined)) {
      throw new RangeError('Invalid dungeon entrant');
    }
    ids.add(entrant.gladiatorId);
    activities.add(entrant.activityId);
    const fighter = frozenDungeonHumanFighter(entrant.build, entrant.level, retained);
    return { entrant, cents: estimateArenaStrengthCents(fighter), tie: seededRandom(`${seed}:dungeon:${entrant.gladiatorId}`)() };
  }).sort((a, b) => b.cents - a.cents || a.tie - b.tie || compareIds(a.entrant.gladiatorId, b.entrant.gladiatorId));

  const bots = input.bots === undefined ? [] : input.bots;
  const cap = SEATS.length * Math.ceil(ranked.length / SEATS.length) - ranked.length;
  if (!Array.isArray(bots) || bots.length > cap || (mode === 'challenge' && bots.length !== 0)) throw new RangeError('Invalid dungeon bot pool');
  for (const bot of bots) {
    if (!validDungeonBot(bot, requiredLevel, maximumProgressionLevel(retained))
      || ids.has(bot.gladiatorId) || activities.has(bot.activityId)) throw new RangeError('Invalid dungeon bot pool');
    ids.add(bot.gladiatorId);
    activities.add(bot.activityId);
  }

  const unpinned = new Map(ranked.map(({ entrant }) => [entrant.activityId, entrant]));
  const pinned = takePinnedGroups(input.pinnedParties, unpinned);
  const automatic = ranked.filter(({ entrant }) => unpinned.has(entrant.activityId));
  const autoBands = partitionByStrength(automatic.map(candidate => candidate.cents), mode === 'challenge' ? Number.MAX_VALUE : retained.matchmaking.maximumStrengthRatio);
  const groups = [...pinned, ...autoBands.map(band => band.map(position => automatic[position].entrant))];
  let nextBot = 0;
  return { runs: groups.map((humans, index) => {
    const seats: DungeonSeat[] = humans.map(({ gladiatorId, activityId, name, level, build, targetPriority }, seat) => ({
      seat: SEATS[seat], kind: 'human', gladiatorId, activityId, name, level, build: structuredClone(build),
      ...(targetPriority === undefined ? {} : { targetPriority }),
    }));
    for (const role of hiredRolesFor(humans.map(human => human.build.stance))) {
      const seat = SEATS[seats.length];
      if (index >= pinned.length && nextBot < bots.length) {
        const { gladiatorId, activityId, name, level, role: botRole } = bots[nextBot++];
        seats.push({ seat, kind: 'bot', gladiatorId, activityId, name, level, role: botRole });
      } else seats.push({ seat, kind: 'hireling', role });
    }
    const prefix = `dungeon:${slotIndex}:${dungeonId}${difficulty === 'hard' ? ':hard' : ''}`;
    const options = { ...(dungeonTargetingVersion === undefined ? {} : { dungeonTargetingVersion }), ...(difficulty ? { difficulty } : {}) };
    if (mode === 'challenge') {
      if (humans.length < 2) return freezeDomain({ runId: `${prefix}${difficulty === 'hard' ? '' : ':challenge-fallback'}:${index + 1}`, seats,
        dungeonMode: 'standard' as const, challengeFallback: true as const, ...options });
      return freezeDomain({ runId: `${prefix}:challenge:${index + 1}`, seats, dungeonMode: 'challenge' as const, ...options });
    }
    return freezeDomain({ runId: `${prefix}:${index + 1}`, seats, ...options });
  }) };
}
