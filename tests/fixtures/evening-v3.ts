// 2.0 balance Task 16: what the fixture preview shows under rules v3 (`?mode=fixture&rules=v3`), beside the v1/v2 samples it keeps: Aster's
// last Arena evening of three bouts (the approved mockup's evening: Varro won, Cassia lost, an NPC won), its public bouts for Everyone's
// results, a Platinum league page, and Aster wearing the bag's rare Spear (the mockup's stats). The bouts reuse the committed Arena logs of
// Aster's credited samples (no combat runs in the browser): each bout is its own stage, `<activity id>:<round>`, labelled
// "Bout r of 3: victory|defeat" and revealed at minute 60 with the others, as SQL35 section 4 writes them; the results stage is ordinal 4.
// This module imports no JSON, so browser specs can use it with the logs they read.
import type { ActivitySummary, BattleLog, RevealedStage, RevealedTimeline } from '../../supabase/functions/_shared/contracts/events.ts';
import type { ItemInstance, OwnerState, ResultRow, StandingRow } from '../../supabase/functions/_shared/contracts/reads.ts';
import { CATALOG_V1 } from '../../supabase/functions/_shared/domain/catalog-v1.ts';
import { worldFixture } from './domain.ts';
import { ARENA_GLADIATORS, fixtureUuid } from './arena-ids.ts';

const MIN = 60_000, SLOT_MS = 4_800_000, REPLAY_KEPT_MS = 604_800_000;
const NOW = worldFixture.serverNowMs, SLOT_START = NOW - (NOW % SLOT_MS);

/** The evening's activity: the slot before the fixture's current one (it settled at the current slot's start). */
export const V3_EVENING_ID = fixtureUuid('v3-evening-aster');
/** Its three bouts as the owner's summary carries them: renown 5 / 1 against players, 1 or 2 against an NPC; K-12 changes against players. */
export const V3_EVENING_BOUTS: NonNullable<ActivitySummary['bouts']> = [
  { round: 1, kind: 'human', result: 'victory', renown: 5, ratingDelta: 6 },
  { round: 2, kind: 'human', result: 'defeat', renown: 1, ratingDelta: -5 },
  { round: 3, kind: 'npc', result: 'victory', renown: 2, ratingDelta: 0 },
];

/**
 * The evening's timeline (owner summary included), from three Aster logs: a win against a player, a loss against a player and a win
 * against an NPC, in that order.
 */
export function v3EveningTimeline(logs: { win: BattleLog; loss: BattleLog; npc: BattleLog }): RevealedTimeline {
  const start = SLOT_START - SLOT_MS, reveal = start + 60 * MIN, settledAtMs = start + 80 * MIN;
  const stage = (ordinal: number, kind: RevealedStage['kind'], startedAtMs: number, endsAtMs: number, label: string, battleLog?: BattleLog): RevealedStage =>
    ({ id: `${V3_EVENING_ID}:${ordinal}`, kind, revealedAtMs: startedAtMs, startedAtMs, endsAtMs, label, ...(battleLog ? { battleLog } : {}) });
  const bouts = [logs.win, logs.loss, logs.npc].map((log, i) => stage(i + 1, 'bout', reveal, reveal + log.durationMs,
    `Bout ${i + 1} of 3: ${V3_EVENING_BOUTS[i].result}`, log));
  const summary: ActivitySummary = {
    activityId: V3_EVENING_ID, resolvedKind: 'arena', result: 'victory', success: true,
    rewards: { money: 0, renown: 8, xp: 0, attributePoints: 0, items: [], overflowMoney: 0 },
    receiptId: fixtureUuid('v3-evening-receipt'), settledAtMs, replayExpiry: { state: 'available', expiresAtMs: settledAtMs + REPLAY_KEPT_MS },
    // Fix round 1: Aster's rating before the evening (the mockup's 1015 → 1016).
    ratingDelta: 1, ratingBefore: 1015, bouts: structuredClone(V3_EVENING_BOUTS),
  };
  return { activityId: V3_EVENING_ID, serverNowMs: NOW, visibleThroughMs: NOW,
    stages: [stage(0, 'staging', start, reveal, 'Warming up'), ...bouts, stage(4, 'return', settledAtMs, settledAtMs, 'Results credited')], summary };
}

/** The evening in Everyone's results: Aster's public result (its majority) and, for `resultBouts`, each bout's result. */
export function v3EveningResult(timeline: RevealedTimeline): ResultRow {
  const s = timeline.summary!;
  return { gladiatorId: ARENA_GLADIATORS.aster.id, name: ARENA_GLADIATORS.aster.name,
    summary: { activityId: s.activityId, resolvedKind: 'arena', result: s.result, success: s.success, settledAtMs: s.settledAtMs, replayExpiry: structuredClone(s.replayExpiry) } };
}
export const V3_EVENING_PUBLIC_BOUTS = V3_EVENING_BOUTS.map(({ round, result }) => ({ round, result }));

/** A Platinum league page of the current season (the new league between Gold and Champion). */
export const PLATINUM_STANDINGS: StandingRow[] = [
  ['Galen', 1086, 14, 6], ['Octavia', 1052, 9, 7], ['Rufus', 1011, 4, 5],
].map(([name, rating, humanWins, humanLosses], i) => ({ rank: i + 1, gladiatorId: fixtureUuid(`v3-platinum-${name}`), name: name as string, rating: rating as number,
  humanWins: humanWins as number, humanLosses: humanLosses as number, promoted: i === 0, inactive: false, rewardEligible: true, awardPlace: null }));

/** Aster wearing the bag's rare Spear (level 1), as the mockup's stats are drawn: the spear joins her bag, reserved by her equipment. */
export function withRareSpear(owner: OwnerState): OwnerState {
  const entry = CATALOG_V1.items['spear:1:rare'];
  const spear: ItemInstance = { id: fixtureUuid('v3-rare-spear'), ownerId: owner.inventory[0]?.ownerId ?? 'aster', catalogId: entry.id, catalogVersion: CATALOG_V1.version,
    tier: entry.tier, rarity: entry.rarity, stats: structuredClone(entry.stats), quantity: 1, origin: 'shop', binding: entry.binding,
    reservation: { kind: 'equipment', referenceId: owner.gladiatorId } };
  return { ...owner, inventory: [...owner.inventory, spear], currentBuild: { ...owner.currentBuild, equipment: { ...owner.currentBuild.equipment, weapon: spear.id } } };
}
