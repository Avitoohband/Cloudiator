// What a Rest gives back (Patch A item 6). The rule is the server's: a Rest refills stamina to the maximum when its slot ends, and an
// activity is paid when the boundary into its slot is processed (`private.boundary_start`: the debit, "active" and `processedSlotIndex`, in one
// transaction, one to two and a half minutes after the slot's cutoff). So a Rest's gain is the maximum minus the
// stamina it finds, which the Schedule projects from the owner's stamina and the draft day, and My gladiator reads from the stamina now.
// Pure, so the panels only lay the words out. The costs come from the rules given (`RULES_V1` by default; the active rules' since Patch
// 1.6) and the current build's overload through `activityCost`, as the server's boundary (`prepareActivity`) works them out; nothing here
// restates a number.
import type { ActivityChoice, Phase, Schedule } from '@contracts/commands';
import type { OwnerState } from '@contracts/reads';
import type { RotationSlot, RotationSlotChoice, ScheduleRotationsRead } from '@contracts/rotations';
import { validateBuild } from '@domain/build';
import { CATALOG_V2 } from '@domain/catalog-v2';
import { nextPhaseStart, slotAt } from '@domain/clock';
import { trainingDailyLimit } from '@domain/economy';
import { RULES_V1 } from '@domain/rules-v1';
import { choiceAllowedInPhase } from '@domain/schedule-choice';
import { STAMINA_POTION } from '@domain/potions';
import { activityCost, deriveStats } from '@domain/stats';
import { isTournamentSlot } from '@domain/tournament-slot';
import type { ActivityCosts as RuleActivityCosts, Rules } from '@domain/types';
import { raidCost, raidLevel } from '../raids/raid-state';

/** The stamina each activity supported by the active rules costs a build, as the server's boundary freezes it. */
export type ActivityCosts = RuleActivityCosts & { ironwakeRaid?: number; aerieRaid?: number };

/**
 * What a Rest gives: the stamina it finds (`before`) and refills to (`maximum`). Null where no number can be told truthfully: a
 * pending build takes effect at or before the Rest (its maximum and its costs are not this build's), or the costs are not known.
 */
export type RestGain = { before: number; maximum: number } | null;

type Stamina = Pick<OwnerState, 'stamina'>;
const SLOT_MS = RULES_V1.clock.slotMs;
const PHASES = RULES_V1.clock.phases;
const usable = (value: number) => Number.isFinite(value) && value >= 0;
/** Whether the owner's stamina holds numbers a gain can be told from. */
const known = ({ stamina }: Stamina) => usable(stamina.current) && usable(stamina.maximum);

/**
 * The stamina every kind of activity costs the owner's CURRENT build under `rules`: the build as the boundary validates it
 * (`validateBuild` against the owner's items, points and level), its overload from `deriveStats`, and `activityCost` of each base cost
 * and that overload (v2 prices dungeons and keeps tournament entry free, even overloaded). Null when the build does not validate (a piece that is gone, on sale
 * or too high a tier) or the rules cannot derive it: the boundary would then refuse to prepare it, so no cost, and no rest number built
 * on one, is made up. Never throws.
 */
export function activityCosts(owner: Pick<OwnerState, 'currentBuild' | 'inventory' | 'progression'>, rules: Rules = RULES_V1): ActivityCosts | null {
  try {
    const build = owner.currentBuild;
    const valid = validateBuild({ classId: build.classId, stance: build.stance, allocation: build.allocations, equipment: build.equipment },
      owner.inventory, owner.progression.earnedAttributePoints, owner.progression.level, rules);
    if (!valid.ok) return null;
    const { overload } = deriveStats(valid.snapshot, rules);
    const costs = Object.fromEntries(Object.entries(rules.activityStamina).map(([kind, cost]) => [kind, activityCost(cost, overload)])) as ActivityCosts;
    if (rules.version === 'v4') {
      costs.ironwakeRaid = activityCost(raidCost('ironwake-redoubt'), overload);
      costs.aerieRaid = activityCost(raidCost('cinder-aerie'), overload);
    }
    return costs;
  } catch { return null; }
}

/**
 * One way the walk may have gone so far: the stamina left and the actual Trainings of the game day being walked (counted up to the limit);
 * 2.0.3, the stamina potions still held and those drunk this game day (both stay 0 with the switch off).
 */
type Walk = { stamina: number; trainings: number; potions: number; drunk: number };
/**
 * 2.0.3 Potions place: the automatic stamina potion switch as the walk needs it: on or off, the unreserved stamina potions held, and how
 * many were drunk this game day (`staminaPotions.drunkToday`). Absent: off.
 */
export type AutoPotions = { auto: boolean; units: number; drunkToday: number };
/**
 * The switch as the walk needs it, from the owner read: undefined (off) with the switch off or without the day's count (an older server).
 * The units are the stamina potions the cutoff may drink: not set aside (listed) and not in a pending build, as the server counts them.
 */
export function autoPotionsOf(owner: Pick<OwnerState, 'inventory' | 'pendingBuild' | 'staminaPotions' | 'autoStaminaPotions'>): AutoPotions | undefined {
  if (owner.autoStaminaPotions !== true || !owner.staminaPotions) return undefined;
  const reserved = new Set(owner.pendingBuild?.reservedItemIds ?? []);
  const units = owner.inventory.filter(item => item.catalogId === 'stamina-potion' && item.reservation === null && !reserved.has(item.id))
    .reduce((sum, item) => sum + item.quantity, 0);
  return { auto: true, units, drunkToday: owner.staminaPotions.drunkToday };
}
/** Why the switch drinks none for a part that rests for stamina: none held, or the game day's two already drunk (only when true). */
export type NoPotionReason = 'no-potion' | 'daily-limit';

/**
 * The actual Trainings of the running slot's game day up to and including the running slot, as the ways they may have gone (Patch 1.6:
 * only v2's daily limit needs them). The running slot's own is the paid activity's (`currentActivity`, the resolved kind, when it is the
 * running slot's). The owner's activities read supplies the earlier settled count for this slot. When it is unavailable, each earlier
 * slot may or may not have been a Training. A walk that starts a new game day needs none.
 */
function trainingsSoFar(running: number, owner: Pick<OwnerState, 'currentActivity' | 'settledTrainings'>, limit: number): number[] {
  if ((running + 1) % PHASES.length === 0) return [0];
  const activity = owner.currentActivity;
  let own: number | null = null;
  try { if (activity && slotAt(Math.floor(activity.startsAtMs)).index === running) own = activity.kind === 'training' ? 1 : 0; } catch { own = null; }
  const earlier = running % PHASES.length;
  const history = owner.settledTrainings;
  const settled = history?.beforeSlotIndex === running && Number.isSafeInteger(history.count) && history.count >= 0 && history.count <= earlier ? history.count : null;
  const low = (own ?? 0) + (settled ?? 0), high = (own ?? 1) + (settled ?? earlier);
  return Array.from({ length: Math.min(high, limit) - Math.min(low, limit) + 1 }, (_, i) => Math.min(low, limit) + i);
}

/**
 * What one part does on one way of the walk (Patch 1.9 Task 29): it runs (a Rest included), it becomes a Rest for lack of stamina (its
 * cost `needs` is more than the `has` left), or a v2 Training request past the day's limit becomes a Rest (`limit`).
 */
export type PartOutcome = { kind: 'runs' } | { kind: 'stamina'; needs: number; has: number; reason?: NoPotionReason } | { kind: 'limit' }
  | { kind: 'potion'; needs: number; has: number; potions: 1 | 2 };
type Step = { walk: Walk; outcome: PartOutcome };

/**
 * 2.0.3 Potions place, the server's rule (SQL68 `private.boundary_stamina_drink`): for a part costing more than the stamina left (but no
 * more than the maximum), the fewest potions, 1 else 2, that raise it (capped at the maximum) to the cost, within the game day's two and
 * the potions held. `n` 0 drinks none; `reason` is said only when it is the whole truth.
 */
function drinkFor(walk: Walk, cost: number, maximum: number): { n: 0 | 1 | 2; reason?: NoPotionReason } {
  if (cost <= walk.stamina || cost > maximum) return { n: 0 };
  const gain = STAMINA_POTION.restore;
  const needed = Math.min(maximum, walk.stamina + gain) >= cost ? 1 : Math.min(maximum, walk.stamina + 2 * gain) >= cost ? 2 : 0;
  if (needed === 0) return { n: 0 };
  if (needed <= STAMINA_POTION.perGameDay - walk.drunk && needed <= walk.potions) return { n: needed };
  return walk.drunk >= STAMINA_POTION.perGameDay ? { n: 0, reason: 'daily-limit' } : walk.potions === 0 ? { n: 0, reason: 'no-potion' } : { n: 0 };
}

/**
 * The ways one part may go from `walk`, as the boundary resolves it under `rules` (whose daily Training `limit` is null in v1), each with
 * what the part did on it:
 * - Rest refills to the maximum; so does a v2 Training request past the day's limit (an ordinary Rest, which costs no Training stamina
 *   and is not counted), and any part whose cost is more than what is left ("Resting (not enough stamina)", not counted either).
 * - A Training that runs costs its stamina and counts, at the point cap too (the cap only changes the points it gives).
 * - On a tournament evening an Arena that is not opted out (`optIn` false) may be a formed bracket, which costs `costs.tournament`
 *   (v2's free entry; v1's equals Arena's, so both ways agree), or regular Arena at its cost: the walk keeps both.
 */
function step(walk: Walk, choice: RotationSlotChoice, slot: number, input: { costs: ActivityCosts; maximum: number; limit: number | null; rules: Rules; optIn: boolean | undefined; auto: boolean }): Step[] {
  const { costs, maximum, limit, rules, optIn, auto } = input;
  const rest = { ...walk, stamina: maximum };
  // 2.0.3: with the switch on, the cutoff first drinks what lets the part run (`drinkFor`, on the part's own cost); the part then pays from
  // the stamina after the drink.
  const drink = (cost: number) => (auto ? drinkFor(walk, cost, maximum) : { n: 0 as const });
  const drunkWalk = (n: number): Walk => (n === 0 ? walk
    : { ...walk, stamina: Math.min(maximum, walk.stamina + STAMINA_POTION.restore * n), potions: walk.potions - n, drunk: walk.drunk + n });
  const pay = (from: Walk, cost: number, counts: boolean, n: 0 | 1 | 2): Step => ({ walk: { ...from, stamina: from.stamina - cost, trainings: from.trainings + (counts ? 1 : 0) },
    outcome: n === 0 ? { kind: 'runs' } : { kind: 'potion', needs: cost, has: walk.stamina, potions: n } });
  const paid = (cost: number, counts = false): Step => {
    if (cost <= walk.stamina) return pay(walk, cost, counts, 0);
    const { n, reason } = drink(cost);
    if (n > 0) return pay(drunkWalk(n), cost, counts, n);
    return { walk: rest, outcome: { kind: 'stamina', needs: cost, has: walk.stamina, ...(reason ? { reason } : {}) } };
  };
  switch (choice.kind) {
    case 'rest': return [{ walk: rest, outcome: { kind: 'runs' } }];
    case 'training': return [limit !== null && walk.trainings >= limit ? { walk: rest, outcome: { kind: 'limit' } } : paid(costs.training, true)];
    case 'expedition': return [paid(costs.expedition)];
    case 'dungeon': return costs.dungeon === undefined ? [] : [paid(costs.dungeon)];
    case 'deep': return costs.deep === undefined ? [] : [paid(costs.deep)];
    case 'raid': {
      const cost = choice.segment === 2 ? 0 : choice.content === 'ironwake-redoubt' ? costs.ironwakeRaid : costs.aerieRaid;
      return cost === undefined ? [] : [paid(cost)];
    }
    case 'arena': {
      const regular = paid(costs.arena);
      if (optIn === false || !isTournamentSlot(slotAt(slot * SLOT_MS), rules)) return [regular];
      // The drink is decided on the Arena's cost before the bracket forms (the cutoff's snapshot), so the bracket way pays from after it.
      const n = walk.stamina < costs.arena ? drink(costs.arena).n : 0, from = drunkWalk(n);
      return [regular, costs.tournament > from.stamina ? regular : pay(from, costs.tournament, false, n)];
    }
  }
}

type ForecastInput = {
  nowMs: number; owner: Pick<OwnerState, 'stamina' | 'currentActivity' | 'pendingBuild' | 'processedSlotIndex' | 'settledTrainings'> & Partial<Pick<OwnerState, 'restingUntilSlot'>>;
  costs: ActivityCosts | null; rules?: Rules; tournamentOptIn?: boolean; potions?: AutoPotions;
};
type WalkInput = ForecastInput & { day: Schedule };
type Started = { running: number; walks: Walk[]; costs: ActivityCosts; maximum: number; limit: number | null };

/**
 * Where every walk starts (`projectRest` and `partVerdicts`): the slot the clock is in, whose activity is already paid, and the ways the day
 * may have gone so far. Null where nothing can be told truthfully (see `projectRest`): no costs, a time or stamina that is not a usable
 * number, the slot the clock is in not processed yet or the clock behind the processed slot, or the gladiator resting at home.
 */
function walkStart(input: ForecastInput): Started | null {
  const { nowMs, owner, costs, rules = RULES_V1 } = input;
  if (!costs || !known(owner) || !usable(nowMs)) return null;
  let running: number;
  try { running = slotAt(Math.floor(nowMs)).index; } catch { return null; }
  // The clock moves into a slot at its cutoff, but the server debits that slot's activity (and refills a Rest) only when it processes the
  // boundary, one to two and a half minutes later, setting `processedSlotIndex` in the same transaction. Until the owner read says so, its
  // stamina is not the running part's paid stamina, and no exact number can be told (`activityStatus`'s `behind` test).
  if (owner.processedSlotIndex < running) return null;
  // A clock behind the server's processed slot (held, or not yet synced): the stamina read already holds the debit of a slot the walk
  // would charge again (Patch 1.6, spec "Rest projections").
  if (owner.processedSlotIndex > running) return null;
  // Resting at home (the idle rest, Task 23.8): no activity runs, and the slots until it is back are not the draft's.
  if (owner.currentActivity === null || (owner.restingUntilSlot ?? null) !== null) return null;
  const { maximum } = owner.stamina;
  const limit = trainingDailyLimit(rules);
  const start = owner.currentActivity.kind === 'rest' ? maximum : owner.stamina.current;
  const held = input.potions?.auto ? input.potions : null;
  const walks = (limit === null ? [0] : trainingsSoFar(running, owner, limit))
    .map(trainings => ({ stamina: start, trainings, potions: held ? Math.max(0, held.units) : 0, drunk: held ? held.drunkToday : 0 }));
  return { running, walks, costs, maximum, limit };
}

/** One step of every way at once (slot `index`), the ways that end alike merged; `outcomes` is what the part did on each way. */
function advance(walks: Walk[], index: number, choice: RotationSlotChoice, input: ForecastInput, started: Started): { walks: Walk[]; outcomes: PartOutcome[] } {
  const { rules = RULES_V1, tournamentOptIn } = input;
  const { costs, maximum, limit } = started;
  // A new game day (its morning) starts the day's count again: its Trainings and the stamina potions drunk.
  const from = index % PHASES.length === 0 ? walks.map(walk => ({ ...walk, trainings: 0, drunk: 0 })) : walks;
  const steps = from.flatMap(walk => step(walk, choice, index, { costs, maximum, limit, rules, optIn: tournamentOptIn, auto: input.potions?.auto === true }));
  return { walks: [...new Map(steps.map(({ walk }) => [`${walk.stamina}:${walk.trainings}:${walk.potions}:${walk.drunk}`, walk] as const)).values()],
    outcomes: steps.map(({ outcome }) => outcome) };
}

/**
 * The stamina the Rest of part `phase` (its next occurrence after the slot `nowMs` is in) will find and refill, by walking the parts
 * between: from the slot the clock is in, whose activity is already paid, strictly up to that Rest, each part of the draft `day` in
 * time order, as the boundary resolves them under `rules` (`RULES_V1` by default; the active rules' since Patch 1.6).
 * - Start from `owner.stamina.current`, or from the maximum when the running activity is a Rest (it refills when its slot ends).
 * - A Rest sets the maximum; any other part subtracts its cost (`costs[kind]`), or, when that is more than what is left, becomes a Rest
 *   (the boundary's "Resting (not enough stamina)") and refills to the maximum (`step`).
 * - Patch 1.6, v2: a Training request past the day's two actual Trainings is an ordinary Rest; a tournament evening's opted-in Arena
 *   (`tournamentOptIn` true, or not given: unknown) may be a free bracket or a paid Arena. Earlier Trainings come from completed owner
 *   activities of this game day. With unavailable history, every possible count is walked and a number is told only when they all agree.
 *   The draft's parts already played never stand for settled Training.
 * - Null when `costs` is null, a time or stamina is not a usable number, the owner's pending build takes effect at or before the
 *   Rest's slot (the walk would cost the new build's parts, and the Rest would refill its maximum), the slot the clock is in is not
 *   processed yet (`owner.processedSlotIndex` is before it: the stamina read does not include its debit or refill) or the clock is behind
 *   the processed slot (the walk would charge a part the server has already paid, Patch 1.6), the gladiator rests at home (an idle rest:
 *   no current activity, or `restingUntilSlot` set; its slots are not the draft's), or the ways the walk may go disagree.
 */
export function projectRest(input: WalkInput & { phase: Phase }): RestGain {
  const started = walkStart(input);
  if (!started) return null;
  let target: number;
  try { target = nextPhaseStart(input.phase, Math.floor(input.nowMs)) / SLOT_MS; } catch { return null; }
  const { owner } = input;
  if (owner.pendingBuild && owner.pendingBuild.effectiveSlotIndex <= target) return null;
  let walks = started.walks;
  for (let index = started.running + 1; index < target; index++) {
    walks = advance(walks, index, input.day[PHASES[index % PHASES.length]], input, started).walks;
  }
  const found = new Set(walks.map(walk => walk.stamina));
  return found.size === 1 ? { before: walks[0].stamina, maximum: started.maximum } : null;
}

/**
 * Patch 1.9 Task 29: whether each part's next occurrence will run, from the same walk as `projectRest` (the draft `day` from the slot the
 * clock is in, as the boundary resolves it under `rules`):
 * - `runs`, with the stamina `after` it (a Rest's is the maximum);
 * - `stamina`: it becomes a Rest because its cost (`needs`) is more than the stamina it will find (`has`);
 * - `limit`: a v2 Training past the day's two actual Trainings becomes a Rest;
 * - null (unknown) wherever `projectRest` gives no number: no costs, the slot not processed yet or the clock behind it, resting at home,
 *   a pending build that takes effect at or before the part (its costs are the new build's), a dungeon whose cost is not known, and
 *   wherever the ways the walk may go disagree on what the part does (or on the stamina after it).
 * Pure: never throws.
 */
export type PartVerdict = { kind: 'runs'; after: number } | { kind: 'stamina'; needs: number; has: number; reason?: NoPotionReason } | { kind: 'limit' }
  | { kind: 'potion'; needs: number; has: number; potions: 1 | 2; after: number } | null;

function verdictOf({ walks, outcomes }: ReturnType<typeof advance>): PartVerdict {
  if (outcomes.length === 0 || new Set(outcomes.map(outcome => JSON.stringify(outcome))).size !== 1) return null;
  const outcome = outcomes[0];
  if (outcome.kind !== 'runs' && outcome.kind !== 'potion') return outcome;
  if (new Set(walks.map(walk => walk.stamina)).size !== 1) return null;
  return outcome.kind === 'runs' ? { kind: 'runs', after: walks[0].stamina } : { ...outcome, after: walks[0].stamina };
}

export function partVerdicts(input: WalkInput): Record<Phase, PartVerdict> {
  const verdicts: Record<Phase, PartVerdict> = { morning: null, afternoon: null, evening: null };
  const started = walkStart(input);
  if (!started) return verdicts;
  const { owner } = input;
  let walks = started.walks;
  for (let index = started.running + 1; index <= started.running + PHASES.length; index++) {
    const phase = PHASES[index % PHASES.length];
    const next = advance(walks, index, input.day[phase], input, started);
    walks = next.walks;
    if (owner.pendingBuild && owner.pendingBuild.effectiveSlotIndex <= index) continue;
    verdicts[phase] = verdictOf(next);
  }
  return verdicts;
}

/** Walk the bounded effective calendar. A gap or a queued build makes later costs and recovery uncertain. */
export function calendarVerdicts(input: ForecastInput & {
  choices: readonly { slotIndex: number; choice: RotationSlotChoice | null }[];
}): ReadonlyMap<number, PartVerdict> {
  const verdicts = new Map<number, PartVerdict>();
  const started = walkStart(input);
  if (!started) return verdicts;
  let walks = started.walks, index = started.running + 1;
  for (const slot of input.choices) {
    if (slot.slotIndex < index) continue;
    if (slot.slotIndex !== index || !slot.choice || (input.owner.pendingBuild && input.owner.pendingBuild.effectiveSlotIndex <= index)) break;
    const next = advance(walks, index, slot.choice, input, started);
    walks = next.walks;
    verdicts.set(index++, verdictOf(next));
    if (!walks.length) break;
    // A raid that fails to enter releases its continuation. The hidden evening choice then determines the later costs.
    if (slot.choice.kind === 'raid' && slot.choice.content === 'ironwake-redoubt' && slot.choice.segment === 1
      && next.outcomes.some(outcome => outcome.kind !== 'runs')) break;
  }
  return verdicts;
}

export function calendarChoiceAvailable(slot: RotationSlot, level: number, rules: Rules): boolean {
  const choice = slot.choice;
  if (!choice || slot.restReason) return false;
  if (choice.kind === 'deep') return level >= choice.depth;
  if (choice.kind === 'raid') return rules.version === 'v4' && level >= raidLevel(choice.content);
  const levelNeeded = choice.kind === 'dungeon' ? CATALOG_V2.dungeons[choice.dungeonId].requiredLevel
    : choice.kind === 'expedition' ? CATALOG_V2.expeditions[choice.expeditionId].requiredLevel : 1;
  return choiceAllowedInPhase(slot.phase, choice, rules) && level >= levelNeeded;
}

/** An unavailable future choice refills stamina as Rest while its card still names what was planned. */
export function forecastCalendar(read: ScheduleRotationsRead, owner: OwnerState, costs: ActivityCosts | null, nowMs: number, rules: Rules) {
  const choices = read.days.flatMap(day => day.slots.map(slot => ({ slotIndex: slot.slotIndex, choice: slot.status !== 'future' ? null
    : calendarChoiceAvailable(slot, owner.progression.level, rules) ? slot.choice
      : slot.choice?.kind === 'raid' ? null : { kind: 'rest' } as const })));
  return calendarVerdicts({ choices, owner, costs, nowMs, rules, tournamentOptIn: owner.tournamentOptIn, potions: autoPotionsOf(owner) });
}

/**
 * What the Rest running now will give when its slot ends: from the stamina now (a Rest costs nothing, and refills at its end) to the
 * maximum. Null for an activity that is not a Rest, and when a pending build takes effect when the Rest ends or before.
 */
export function restingGain(owner: Pick<OwnerState, 'stamina' | 'currentActivity' | 'pendingBuild'>): RestGain {
  const activity = owner.currentActivity;
  if (activity?.kind !== 'rest' || !known(owner) || !Number.isFinite(activity.endsAtMs)) return null;
  if (owner.pendingBuild && owner.pendingBuild.effectiveSlotIndex * SLOT_MS <= activity.endsAtMs) return null;
  return { before: owner.stamina.current, maximum: owner.stamina.maximum };
}

/** The Schedule's line under a Rest's select. A Rest already at the maximum says it adds nothing, never "+0". */
export function restHint(gain: RestGain): string {
  if (!gain) return 'Refills stamina to full. Costs nothing.';
  if (gain.before >= gain.maximum) return `Stamina will already be full (${gain.maximum}): this rest adds nothing. Costs nothing.`;
  return `Refills stamina to full: +${gain.maximum - gain.before} (${gain.before} → ${gain.maximum}). Costs nothing.`;
}

/** My gladiator's line while a Rest runs. */
export function restingGainText(gain: RestGain): string {
  if (!gain) return 'Stamina refills to full when it ends.';
  if (gain.before >= gain.maximum) return `Stamina is already full (${gain.maximum}): this rest adds nothing`;
  return `Stamina refills to ${gain.maximum} when it ends: +${gain.maximum - gain.before}`;
}
