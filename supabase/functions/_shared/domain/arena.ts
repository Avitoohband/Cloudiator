import type { LeagueId } from '../contracts/commands.ts';
import type { BattleLog, CreditedRewards } from '../contracts/events.ts';
import type { DeepReadonly, FighterSnapshot, FrozenHealthPotion, Rules, RulesV3, Seed } from './types.ts';
import { freezeDomain } from './types.ts';
import { attackHitProbability, criticalMultiplier, criticalProbability, decimal, type Fraction, fractionValue,
  hitProbability, multiply, validFighter } from './combat.ts';
import { RULES_V1 } from './rules-v1.ts';
import { hasV2Economy, isRulesV3, isRulesV4, RETAINED_RULES } from './rules.ts';
import { seededRandom } from './random.ts';
import { participantPotion } from './potions.ts';
import { leaguesFor } from './leagues.ts';
import { maximumBasePoints, maximumProgressionLevel } from './economy.ts';
export { LEAGUES, leaguesFor } from './leagues.ts';

/** Retained rules by version (rules.ts; also the tournament's registry). A fighter frozen under an unknown version fails closed. */
export { RETAINED_RULES } from './rules.ts';

function rulesFor(fighter: FighterSnapshot): Rules {
  const version = fighter?.rulesVersion;
  const rules = typeof version === 'string' && Object.hasOwn(RETAINED_RULES, version) ? RETAINED_RULES[version] : null;
  let valid = false;
  try { valid = rules !== null && validFighter(fighter, rules); } catch { valid = false; }
  if (!valid) throw new RangeError('Invalid arena fighter snapshot');
  return rules!;
}

/** The one retained rules version shared by a non-empty set of fighters, each validated against it. Mixed versions fail. */
function sharedRules(fighters: readonly FighterSnapshot[]): Rules {
  if (new Set(fighters.map(fighter => fighter?.rulesVersion)).size !== 1) throw new RangeError('Arena fighters must share one rules version');
  return fighters.map(rulesFor)[0];
}

/**
 * Spec §8.1 placement: `2 × level + floor(earned points / 5) + floor(historical gear / 10)`, then the thresholds
 * (v1: below 25 Bronze, 25–59 Silver, 60–119 Gold, 120 and above Champion). `earnedPoints` is every allocatable point the
 * character ever earned, including the starting 10 and banked (unallocated) points; `gearHistory` is the monotonic
 * Task 8 `historicalGearScore`. None of the inputs ever decreases, so placement never drops through equipment removal,
 * sale, discard or respec. The current loadout is deliberately not an input. `rules` is the character's retained
 * rules version (default v1); weights, thresholds and input limits all come from it.
 */
export function leagueFor(level: number, earnedPoints: number, gearHistory: number, rules: Rules = RULES_V1): LeagueId {
  const { attributes, leagues } = rules;
  if (!Number.isSafeInteger(level) || level < 1 || level > maximumProgressionLevel(rules)
    || !Number.isSafeInteger(earnedPoints) || earnedPoints < attributes.creationPoints || earnedPoints > maximumBasePoints(rules)
    || !Number.isFinite(gearHistory) || gearHistory < 0) throw new RangeError('Invalid league progression input');
  const index = leagues.levelWeight * level + Math.floor(earnedPoints / leagues.earnedPointsDivisor)
    + Math.floor(gearHistory / leagues.historicalGearDivisor);
  if (index >= leagues.champion) return 'champion';
  if (isRulesV3(rules)) {
    if (index >= rules.leagues.diamond) return 'diamond';
    if (index >= rules.leagues.platinum) return 'platinum';
  }
  return index >= leagues.gold ? 'gold' : index >= leagues.silver ? 'silver' : 'bronze';
}

/** Nominal Elo changes for one human bout: the winner gains `winner`, the loser receives `loser` (its negative). */
export type RatingDelta = { winner: number; loser: number };
/** Ratings after applying a human bout, clamped at the rules minimum (v1: 0), and the change actually applied to each. */
export type RatingUpdate = { winner: number; loser: number; applied: RatingDelta };

function validRating(rating: number, rules: Rules): void {
  if (!Number.isSafeInteger(rating) || rating < rules.rating.minimum) throw new RangeError('Invalid arena rating');
}

/**
 * Spec §8.1 Elo (v1: K = 24, scale 400): the winner's expectation is `1 / (1 + 10^((loser − winner) / 400))` and its
 * gain is `round(24 × (1 − expectation))`; the loser receives the negative. Only human bouts call this; NPC bouts never
 * change a rating. `ratingDelta(1000, 1000)` is `{ winner: 12, loser: -12 }`. `rules` defaults to v1.
 */
export function ratingDelta(winnerRating: number, loserRating: number, rules: Rules = RULES_V1): RatingDelta {
  validRating(winnerRating, rules);
  validRating(loserRating, rules);
  const { k, expectationScale } = rules.rating;
  const expected = 1 / (1 + 10 ** ((loserRating - winnerRating) / expectationScale));
  const gain = Math.round(k * (1 - expected));
  // `0 - gain` keeps a zero loss as positive zero in JSON-equal and Object.is comparisons.
  return { winner: gain, loser: 0 - gain };
}

/**
 * Applies `ratingDelta`, then clamps each rating at the rules minimum (v1: zero). `applied` is the change each rating
 * actually received. `rules` defaults to v1.
 */
export function applyRatingDelta(winnerRating: number, loserRating: number, rules: Rules = RULES_V1): RatingUpdate {
  const delta = ratingDelta(winnerRating, loserRating, rules);
  const minimum = rules.rating.minimum;
  const winner = Math.max(minimum, winnerRating + delta.winner);
  const loser = Math.max(minimum, loserRating + delta.loser);
  if (!Number.isSafeInteger(winner) || !Number.isSafeInteger(loser)) throw new RangeError('Arena rating exceeds the safe integer range');
  return { winner, loser, applied: { winner: winner - winnerRating, loser: loser - loserRating } };
}

/**
 * Significant digits that recover the exact decimal of an engine probability. The v1 coefficients have at most three
 * decimals and effective attributes at most hundredths, so an exact probability has at most five decimals, while the
 * engine's floating-point sum can be off by about 1e-16 (Precision 17: .7699999999999999 for the exact .77).
 */
const PROBABILITY_DIGITS = 12;
/** The engine's own probability formula, normalised to the exact decimal its rule arithmetic defines. */
const exactProbability = (probability: number): Fraction => decimal(Number(probability.toPrecision(PROBABILITY_DIGITS)));

/**
 * Spec §8.1 strength estimate: `max health × expected outgoing damage per second` for a frozen **arena** fighter (its base
 * damage already carries the bound arena weapon modifier). Expected damage per attack is base damage × efficiency ×
 * outgoing stance × the engine's hit probability against the reference Agility 5 × the expected critical multiplier
 * `1 + (1.5 − 1) × critical probability`, against a reference target with armor 0 and incoming stance 1, so the
 * fighter's own armor never matters; the frozen attack interval already includes efficiency. The hit and critical
 * probabilities come from the engine's formulas, normalised to 12 significant digits to remove their floating-point
 * error; every factor is then an exact decimal, and the product is rounded once, half-up, to hundredths.
 * Under rules v4 (Patch 2.0.3) the product is also divided by the share of a reference attacker's damage that reaches
 * the fighter: `(1 − armor reduction, capped as the engine caps it) × incoming stance × the hit probability of Precision 5
 * against the fighter's Agility ÷ the same against the reference Agility 5`, so armor, the defensive stance and dodging
 * count too and an armored fighter meets truly equal opponents. Dungeon grouping (`estimateArenaStrengthCents`) keeps
 * the outgoing-only estimate.
 * The estimate orders opponents only; the seeded combat engine still decides bouts with its own probabilities.
 */
export function estimateArenaStrength(fighter: FighterSnapshot): number {
  return strengthOf(fighter, rulesFor(fighter));
}

function strengthOf(fighter: FighterSnapshot, rules: Rules): number {
  return strengthCentsOf(fighter, rules, isRulesV4(rules)) / 100;
}

/** Exact strength cents for a grouping boundary, before conversion to the display value. */
export function estimateArenaStrengthCents(fighter: FighterSnapshot): number {
  return strengthCentsOf(fighter, rulesFor(fighter));
}

/** v4 Arena pairing: the share of a reference attacker's damage that reaches this fighter (see the estimate above). */
function damageTaken(fighter: FighterSnapshot, rules: Rules): Fraction {
  const armor = multiply(decimal(rules.combat.armorReductionPerPoint), decimal(fighter.armor));
  const cap = decimal(rules.combat.maximumArmorReduction);
  const reduction = armor.numerator * cap.denominator < cap.numerator * armor.denominator ? armor : cap;
  const reference = rules.leagues.referenceAgility;
  const dodge = exactProbability(hitProbability(reference, fighter.attributes.agility, rules));
  const usual = exactProbability(hitProbability(reference, reference, rules));
  return [{ numerator: reduction.denominator - reduction.numerator, denominator: reduction.denominator },
    decimal(rules.stances[fighter.stance].incoming), dodge, { numerator: usual.denominator, denominator: usual.numerator }].reduce(multiply);
}

function strengthCentsOf(fighter: FighterSnapshot, rules: Rules, countTaken = false): number {
  const precision = fighter.attributes.precision;
  const criticalBonus = decimal(rules.combat.criticalDamage);
  const extra = multiply({ numerator: criticalBonus.numerator - criticalBonus.denominator, denominator: criticalBonus.denominator },
    exactProbability(criticalProbability(precision, rules)));
  const expectedCritical: Fraction = isRulesV3(rules)
    ? exactProbability(1 + (criticalMultiplier(precision, rules) - 1) * criticalProbability(precision, rules))
    : { numerator: extra.denominator + extra.numerator, denominator: extra.denominator };
  const perSecond: Fraction = { numerator: 1000n, denominator: BigInt(fighter.attackIntervalMs) };
  const hit = exactProbability(isRulesV3(rules)
    ? attackHitProbability(fighter, { ...fighter, attributes: { ...fighter.attributes, agility: rules.leagues.referenceAgility } }, rules)
    : hitProbability(precision, rules.leagues.referenceAgility, rules));
  const outgoing = [fighter.maxHealth, fighter.baseDamage, fighter.efficiency, rules.stances[fighter.stance].outgoing].map(decimal)
    .reduce(multiply, multiply(multiply(expectedCritical, perSecond), hit));
  const taken = countTaken ? damageTaken(fighter, rules) : undefined;
  const total = taken ? multiply(outgoing, { numerator: taken.denominator, denominator: taken.numerator }) : outgoing;
  const cents = (200n * total.numerator + total.denominator) / (2n * total.denominator);
  if (cents > BigInt(Number.MAX_SAFE_INTEGER)) throw new RangeError('Arena strength exceeds the safe integer range');
  return Number(cents);
}

/**
 * Spec §7 NPC fallback template, generated from the entrant's frozen arena fighter: the same effective attributes,
 * (arena) armor, attack interval, efficiency and visible equipment; Balanced stance; no class; maximum health
 * (floored, at least 1) and pre-stance base damage at 85% of the player's. The interval already contains efficiency and
 * base damage does not, so the engine applies overload efficiency exactly once to each; nothing re-applies class,
 * arena-damage or overload modifiers. The template carries no rewards; callers retain it with the activity.
 */
export function makeFallback(fighter: FighterSnapshot): FighterSnapshot {
  return fallbackOf(fighter, rulesFor(fighter));
}

/** `makeFallback` for a fighter already validated against `rules`. */
function fallbackOf(fighter: FighterSnapshot, rules: Rules): FighterSnapshot {
  const factor = decimal(rules.arena.npcHealthDamageMultiplier);
  const health = multiply(decimal(fighter.maxHealth), factor);
  const a = fighter.attributes;
  return freezeDomain({ rulesVersion: fighter.rulesVersion, classId: null, stance: 'balanced',
    attributes: { strength: a.strength, agility: a.agility, vitality: a.vitality, endurance: a.endurance, precision: a.precision },
    maxHealth: Math.max(1, Number(health.numerator / health.denominator)), armor: fighter.armor, weaponDamage: fighter.weaponDamage,
    baseDamage: fractionValue(multiply(decimal(fighter.baseDamage), factor)), attackIntervalMs: fighter.attackIntervalMs,
    efficiency: fighter.efficiency, equipmentSilhouettes: [...fighter.equipmentSilhouettes],
    ...(Object.hasOwn(fighter, 'arenaHitBonus') ? { arenaHitBonus: fighter.arenaHitBonus } : {}) });
}

const NPC_NAMES: Readonly<Record<LeagueId, string>> = Object.freeze({
  bronze: 'Bronze Sentinel', silver: 'Silver Sentinel', gold: 'Gold Sentinel',
  platinum: 'Platinum Sentinel', diamond: 'Diamond Sentinel', champion: 'Champion Sentinel' });
/**
 * The server-controlled display name of a league's NPC fallback opponent in its battle log. Presentation only: views
 * identify the NPC by its null `gladiatorId`, never by this name or by parsing its participant id.
 */
export function arenaNpcName(league: LeagueId): string {
  if (!Object.hasOwn(NPC_NAMES, league)) throw new RangeError('Unknown arena league');
  return NPC_NAMES[league];
}

/** One regular-Arena entrant, frozen at the slot cutoff before pairing (spec §4.1 step 7). */
export type ArenaEntrant = DeepReadonly<{
  gladiatorId: string;
  /** The entrant's activity; its private snapshot holds the frozen build that `fighter` was derived from. */
  activityId: string;
  seasonId: string; league: LeagueId; slotIndex: number;
  /** The entrant's rating for this league and season before the bout. */
  rating: number;
  /** `makeFighter(snapshot.build, 'arena', rules)` of the frozen activity build. */
  fighter: FighterSnapshot;
  healthPotion?: FrozenHealthPotion;
}>;
/** One earlier human regular-Arena bout between two characters (any league or season), identified by its slot. */
export type PairingHistory = DeepReadonly<{ slotIndex: number; gladiatorIds: [string, string] }>;
/** One entrant's side of an assignment. In the bout's battle log a human side's participant id is its `gladiatorId`. */
export type ArenaSide = DeepReadonly<{ gladiatorId: string; activityId: string; rating: number; strength: number;
  fighter: FighterSnapshot; healthPotion?: FrozenHealthPotion }>;
export type ArenaRound = 1 | 2 | 3;
type AssignmentScope = { battleId: string; seasonId: string; league: LeagueId; slotIndex: number; round?: ArenaRound };
/**
 * One regular bout for one season, league and slot, referencing each entrant's activity and frozen arena fighter.
 * Both sides of a human bout share its `battleId`. An NPC bout's opponent is the entrant's fallback template, generated
 * once here; its battle participant id is `opponent.id` (`npc:<entrant gladiatorId>`) with a null `gladiatorId`.
 */
export type ArenaPairingAssignment = DeepReadonly<
  | (AssignmentScope & { kind: 'human'; sides: [ArenaSide, ArenaSide] })
  | (AssignmentScope & { kind: 'npc'; sides: [ArenaSide]; opponent: { id: string; snapshot: FighterSnapshot } })>;
/** Only SQL can substitute a frozen bot for a validated NPC fallback. The bot is never a settlement side. */
export type ArenaAssignment = ArenaPairingAssignment | DeepReadonly<AssignmentScope & {
  kind: 'bot'; sides: [ArenaSide]; opponent: { id: string; name: string; snapshot: FighterSnapshot };
}>;

/** A non-empty string identifier. */
export const nonEmpty = (value: unknown): value is string => typeof value === 'string' && value.length > 0;
const compareIds = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);
const pairKey = (a: string, b: string) => JSON.stringify(a < b ? [a, b] : [b, a]);
/** A whitelisted, unfrozen field-by-field copy of a fighter snapshot. It does not validate; callers validate first. */
export function copyFighter(f: FighterSnapshot): FighterSnapshot {
  const a = f.attributes;
  return { rulesVersion: f.rulesVersion, classId: f.classId, stance: f.stance,
    attributes: { strength: a.strength, agility: a.agility, vitality: a.vitality, endurance: a.endurance, precision: a.precision },
    maxHealth: f.maxHealth, armor: f.armor, weaponDamage: f.weaponDamage, baseDamage: f.baseDamage,
    attackIntervalMs: f.attackIntervalMs, efficiency: f.efficiency, equipmentSilhouettes: [...f.equipmentSilhouettes],
    ...(Object.hasOwn(f, 'arenaHitBonus') ? { arenaHitBonus: f.arenaHitBonus } : {}) };
}

/**
 * Spec §8.1 regular pairing, league by league (never across leagues). Entrants are ordered by current strength
 * estimate, then rating (both highest first), then a seeded per-entrant tie-break. The first unpaired entrant takes the
 * eligible opponent with the nearest strength, then the fewest pairings in the preceding 18 slots, then the nearest
 * rating, then the seeded tie-break; both are removed and pairing continues. A pair is ineligible when its larger
 * estimate exceeds twice the smaller (exactly twice is allowed). Any entrant left without an opponent gets an NPC bout.
 * All entrants share one season and slot. Deterministic for the same inputs and seed, independent of input order.
 */
export function matchArena(entrants: readonly ArenaEntrant[], recent: readonly PairingHistory[], seed: Seed): ArenaPairingAssignment[] {
  if (!Array.isArray(entrants) || !Array.isArray(recent) || !nonEmpty(seed)) throw new RangeError('Invalid arena pairing input');
  // One retained rules version for the whole pairing: window, cap, ratings and strengths all come from it (with no
  // entrants nothing is paired and the window is never read).
  const rules = entrants.length > 0 ? sharedRules(entrants.map(entrant => entrant?.fighter)) : RULES_V1;
  const slot = entrants[0]?.slotIndex, season = entrants[0]?.seasonId;
  const ids = new Set<string>(), activities = new Set<string>();
  const pool = entrants.map(entrant => {
    if (!entrant || !nonEmpty(entrant.gladiatorId) || !nonEmpty(entrant.activityId) || !nonEmpty(entrant.seasonId)
      || !leaguesFor(rules).includes(entrant.league) || !Number.isSafeInteger(entrant.slotIndex) || entrant.slotIndex < 0
      || entrant.slotIndex !== slot || entrant.seasonId !== season || ids.has(entrant.gladiatorId) || activities.has(entrant.activityId)) {
      throw new RangeError('Invalid arena entrant');
    }
    validRating(entrant.rating, rules);
    ids.add(entrant.gladiatorId);
    activities.add(entrant.activityId);
    const strength = strengthOf(entrant.fighter, rules);
    return { entrant, strength, cents: Math.round(strength * 100), tie: seededRandom(`${seed}:arena:${entrant.gladiatorId}`)() };
  });
  const recentPairings = new Map<string, number>();
  for (const pairing of recent) {
    const pair = pairing?.gladiatorIds;
    if (!Array.isArray(pair) || pair.length !== 2 || !nonEmpty(pair[0]) || !nonEmpty(pair[1]) || pair[0] === pair[1]
      || !Number.isSafeInteger(pairing.slotIndex) || pairing.slotIndex < 0 || (slot !== undefined && pairing.slotIndex >= slot)) {
      throw new RangeError('Invalid arena pairing history');
    }
    // Only the preceding window counts: slots S − 18 … S − 1.
    if (slot !== undefined && pairing.slotIndex >= slot - rules.matchmaking.recentPairingSlots) {
      const key = pairKey(pair[0], pair[1]);
      recentPairings.set(key, (recentPairings.get(key) ?? 0) + 1);
    }
  }
  type Candidate = (typeof pool)[number];
  const pairings = (a: Candidate, b: Candidate) => recentPairings.get(pairKey(a.entrant.gladiatorId, b.entrant.gladiatorId)) ?? 0;
  const seeded = (a: Candidate, b: Candidate) => a.tie - b.tie || compareIds(a.entrant.gladiatorId, b.entrant.gladiatorId);
  const order = (a: Candidate, b: Candidate) => b.cents - a.cents || b.entrant.rating - a.entrant.rating || seeded(a, b);
  const nearer = (first: Candidate, a: Candidate, b: Candidate) => Math.abs(first.cents - a.cents) - Math.abs(first.cents - b.cents)
    || pairings(first, a) - pairings(first, b)
    || Math.abs(first.entrant.rating - a.entrant.rating) - Math.abs(first.entrant.rating - b.entrant.rating) || seeded(a, b);
  const eligible = (a: Candidate, b: Candidate) =>
    Math.max(a.cents, b.cents) <= rules.matchmaking.maximumStrengthRatio * Math.min(a.cents, b.cents);
  const side = (c: Candidate): ArenaSide => ({ gladiatorId: c.entrant.gladiatorId, activityId: c.entrant.activityId,
    rating: c.entrant.rating, strength: c.strength, fighter: copyFighter(c.entrant.fighter) });
  const assignments: ArenaPairingAssignment[] = [];
  for (const league of leaguesFor(rules)) {
    const open = pool.filter(c => c.entrant.league === league).sort(order);
    const scope = { seasonId: season!, league, slotIndex: slot! };
    while (open.length > 0) {
      const first = open.shift()!;
      let best = -1;
      open.forEach((other, i) => { if (eligible(first, other) && (best < 0 || nearer(first, other, open[best]) < 0)) best = i; });
      const id = first.entrant.gladiatorId;
      if (best < 0) {
        assignments.push(freezeDomain({ kind: 'npc' as const, battleId: `arena:${slot}:${id}:npc`, ...scope, sides: [side(first)] as [ArenaSide],
          opponent: { id: `npc:${id}`, snapshot: fallbackOf(first.entrant.fighter, rules) } }));
      } else {
        const [opponent] = open.splice(best, 1);
        assignments.push(freezeDomain({ kind: 'human' as const, battleId: `arena:${slot}:${id}:${opponent.entrant.gladiatorId}`, ...scope,
          sides: [side(first), side(opponent)] as [ArenaSide, ArenaSide] }));
      }
    }
  }
  return assignments;
}

/** Deterministic maximum-cardinality matching. Blossom contraction handles odd cycles in the eligibility graph.
 * Ordered neighbors preserve the bout preferences unless an augmenting path avoids an unnecessary sentinel.
 */
function maximumMatching(neighbors: readonly (readonly number[])[]): number[] {
  const n = neighbors.length, match = Array<number>(n).fill(-1);
  let parent: number[] = [], base: number[] = [], used: boolean[] = [], blossom: boolean[] = [];
  const ancestor = (a: number, b: number) => {
    const path = Array<boolean>(n).fill(false);
    for (;;) { a = base[a]; path[a] = true; if (match[a] === -1) break; a = parent[match[a]]; }
    for (;;) { b = base[b]; if (path[b]) return b; b = parent[match[b]]; }
  };
  const mark = (v: number, root: number, child: number) => {
    while (base[v] !== root) {
      blossom[base[v]] = blossom[base[match[v]]] = true;
      parent[v] = child;
      child = match[v];
      v = parent[match[v]];
    }
  };
  const augment = (root: number): number => {
    parent = Array<number>(n).fill(-1); base = Array.from({ length: n }, (_, i) => i); used = Array<boolean>(n).fill(false);
    const queue = [root]; used[root] = true;
    for (let cursor = 0; cursor < queue.length; cursor++) {
      const v = queue[cursor];
      for (const other of neighbors[v]) {
        if (base[v] === base[other] || match[v] === other) continue;
        if (other === root || match[other] !== -1 && parent[match[other]] !== -1) {
          const common = ancestor(v, other); blossom = Array<boolean>(n).fill(false);
          mark(v, common, other); mark(other, common, v);
          for (let i = 0; i < n; i++) if (blossom[base[i]]) {
            base[i] = common;
            if (!used[i]) { used[i] = true; queue.push(i); }
          }
        } else if (parent[other] === -1) {
          parent[other] = v;
          if (match[other] === -1) return other;
          const next = match[other]; used[next] = true; queue.push(next);
        }
      }
    }
    return -1;
  };
  for (let root = 0; root < n; root++) if (match[root] === -1) {
    let end = augment(root);
    while (end !== -1) {
      const previous = parent[end], next = previous === -1 ? -1 : match[previous];
      match[end] = previous;
      if (previous !== -1) match[previous] = end;
      end = next;
    }
  }
  return match;
}

/** v3: three rounds, no repeated human opponent, history before strength, and fallback sentinels for unmatched seats. */
export function matchArenaEvening(entrants: readonly ArenaEntrant[], recent: readonly PairingHistory[], seed: Seed): ArenaPairingAssignment[] {
  if (!Array.isArray(entrants) || !Array.isArray(recent) || !nonEmpty(seed)) throw new RangeError('Invalid arena pairing input');
  if (entrants.length === 0) { matchArena(entrants, recent, seed); return []; }
  const rules = sharedRules(entrants.map(e => e?.fighter));
  if (!isRulesV3(rules)) throw new RangeError('Arena evenings require v3');
  const slot = entrants[0].slotIndex, season = entrants[0].seasonId;
  const ids = new Set<string>(), activities = new Set<string>();
  const pool = entrants.map(entrant => {
    if (!entrant || !nonEmpty(entrant.gladiatorId) || !nonEmpty(entrant.activityId) || !nonEmpty(entrant.seasonId)
      || !leaguesFor(rules).includes(entrant.league) || !Number.isSafeInteger(entrant.slotIndex) || entrant.slotIndex < 0
      || entrant.slotIndex !== slot || entrant.seasonId !== season || ids.has(entrant.gladiatorId) || activities.has(entrant.activityId)) {
      throw new RangeError('Invalid arena entrant');
    }
    validRating(entrant.rating, rules);
    participantPotion(entrant.fighter, entrant.healthPotion, 0, rules); // validate without reserving or drinking
    ids.add(entrant.gladiatorId); activities.add(entrant.activityId);
    const strength = strengthOf(entrant.fighter, rules);
    return { entrant, strength, cents: Math.round(strength * 100), tie: seededRandom(`${seed}:arena:${entrant.gladiatorId}`)() };
  });
  const counts = new Map<string, number>(), met = new Set<string>();
  for (const h of recent) {
    const pair = h?.gladiatorIds;
    if (!Array.isArray(pair) || pair.length !== 2 || !nonEmpty(pair[0]) || !nonEmpty(pair[1]) || pair[0] === pair[1]
      || !Number.isSafeInteger(h.slotIndex) || h.slotIndex < 0 || h.slotIndex >= slot) throw new RangeError('Invalid arena pairing history');
    if (h.slotIndex >= slot - rules.matchmaking.recentPairingSlots) {
      const key = pairKey(pair[0], pair[1]); counts.set(key, (counts.get(key) ?? 0) + 1);
    }
  }
  type Candidate = typeof pool[number];
  const seeded = (a: Candidate, b: Candidate) => a.tie - b.tie || compareIds(a.entrant.gladiatorId, b.entrant.gladiatorId);
  const order = (a: Candidate, b: Candidate) => b.cents - a.cents || b.entrant.rating - a.entrant.rating || seeded(a, b);
  const key = (a: Candidate, b: Candidate) => pairKey(a.entrant.gladiatorId, b.entrant.gladiatorId);
  const prefer = (first: Candidate, a: Candidate, b: Candidate) => (counts.get(key(first, a)) ?? 0) - (counts.get(key(first, b)) ?? 0)
    || Math.abs(first.cents - a.cents) - Math.abs(first.cents - b.cents)
    || Math.abs(first.entrant.rating - a.entrant.rating) - Math.abs(first.entrant.rating - b.entrant.rating) || seeded(a, b);
  const side = (c: Candidate): ArenaSide => ({ gladiatorId: c.entrant.gladiatorId, activityId: c.entrant.activityId,
    rating: c.entrant.rating, strength: c.strength, fighter: copyFighter(c.entrant.fighter),
    ...(c.entrant.healthPotion === undefined ? {} : { healthPotion: { belowPercent: c.entrant.healthPotion.belowPercent, count: c.entrant.healthPotion.count } }) });
  const assignments: ArenaPairingAssignment[] = [];
  for (const round of [1, 2, 3] as const) for (const league of leaguesFor(rules)) {
    const open = pool.filter(c => c.entrant.league === league).sort(order);
    const neighbors = open.map((first, i) => open.map((other, j) => j).filter(j => j !== i && !met.has(key(first, open[j]))
      && Math.max(first.cents, open[j].cents) <= rules.matchmaking.maximumStrengthRatio * Math.min(first.cents, open[j].cents))
      .sort((a, b) => prefer(first, open[a], open[b])));
    const matching = maximumMatching(neighbors);
    for (let i = 0; i < open.length; i++) {
      const j = matching[i];
      if (j >= 0 && j < i) continue;
      const first = open[i], id = first.entrant.gladiatorId, scope = { seasonId: season, league, slotIndex: slot, round };
      if (j < 0) assignments.push(freezeDomain({ kind: 'npc' as const, battleId: `arena:${slot}:r${round}:${id}:npc`, ...scope,
        sides: [side(first)] as [ArenaSide], opponent: { id: `npc:${id}`, snapshot: fallbackOf(first.entrant.fighter, rules) } }));
      else {
        const other = open[j], pair = key(first, other);
        assignments.push(freezeDomain({ kind: 'human' as const, battleId: `arena:${slot}:r${round}:${id}:${other.entrant.gladiatorId}`, ...scope,
          sides: [side(first), side(other)] as [ArenaSide, ArenaSide] }));
        met.add(pair); counts.set(pair, (counts.get(pair) ?? 0) + 1);
      }
    }
  }
  return assignments;
}

/** Nominal frozen-rating changes add across an evening; apply the floor once at settlement. */
export function eveningRating(before: number, deltas: readonly number[], rules: RulesV3): number {
  validRating(before, rules);
  if (!Array.isArray(deltas) || !deltas.every(Number.isSafeInteger)) throw new RangeError('Invalid evening rating deltas');
  let result = BigInt(before);
  for (const delta of deltas) result += BigInt(delta);
  if (result > BigInt(Number.MAX_SAFE_INTEGER)) throw new RangeError('Arena rating exceeds the safe integer range');
  return Number(result < BigInt(rules.rating.minimum) ? BigInt(rules.rating.minimum) : result);
}

/** One entrant's regular-Arena result: renown only (no XP, money, points or items); Elo for human bouts only. */
export type ArenaOutcome = DeepReadonly<{
  gladiatorId: string; activityId: string; result: 'victory' | 'defeat'; success: boolean; rewards: CreditedRewards;
  ratingBefore: number; ratingAfter: number; ratingDelta: number;
}>;

/**
 * Pure regular-Arena rewards for an assignment's revealed bout, one outcome per side in assignment order. The winner is
 * the log's `winnerId`, including a seeded simultaneous-defeat winner at zero health. Human bouts credit 10 renown for a
 * win and 2 for a loss and apply clamped Elo from the frozen side ratings; NPC bouts credit 3 or 0 renown and never
 * change rating. A v2 bot bout credits one human side with a fifth of the usual human renown, rounded down, and zero
 * rating change. All these bouts award zero XP and money. Both frozen fighters and their logged identities must match
 * the assignment's rules and participants.
 */
export function arenaOutcomes(assignment: ArenaAssignment, log: BattleLog, rewardSeed?: Seed): ArenaOutcome[] {
  const sides = assignment?.sides;
  const npc = assignment?.kind === 'npc' && sides?.length === 1 ? assignment.opponent : null;
  const bot = assignment?.kind === 'bot' && sides?.length === 1 ? assignment.opponent : null;
  // Each participant's battle-log identity, as `[participant id, logged gladiatorId]`.
  const expected: readonly (readonly [string, string | null])[] | null = assignment?.kind === 'human' && sides?.length === 2
    ? [[sides[0].gladiatorId, sides[0].gladiatorId], [sides[1].gladiatorId, sides[1].gladiatorId]]
    : bot ? [[sides[0].gladiatorId, sides[0].gladiatorId], [bot.id, bot.id]]
    : npc ? [[sides[0].gladiatorId, sides[0].gladiatorId], [npc.id, null]] : null;
  const ids = expected?.map(([id]) => id) ?? [];
  const logged = Array.isArray(log?.participants) ? log.participants : [];
  if (!expected || !ids.every(nonEmpty) || ids[0] === ids[1] || !nonEmpty(assignment.battleId)
    || log.battleId !== assignment.battleId || logged.length !== 2
    || !expected.every(([id, gladiatorId]) => logged.some(p => p?.id === id && p.gladiatorId === gladiatorId))
    || (bot && (!nonEmpty(bot.name) || !logged.some(p => p.id === bot.id && p.name === bot.name)))
    || !ids.includes(log.winnerId)) throw new RangeError('Battle log does not belong to the arena assignment');
  const opponent = bot ?? npc;
  const rules = sharedRules([...sides.map(side => side.fighter), ...(opponent ? [opponent.snapshot] : [])]);
  if (log.rulesVersion !== rules.version || (bot && !hasV2Economy(rules))) throw new RangeError('Battle log does not belong to the arena assignment');
  sides.forEach(side => validRating(side.rating, rules));
  const { humanWinRenown, humanLossRenown, npcWinRenown, npcLossRenown } = rules.arena;
  const outcome = (side: ArenaSide, won: boolean, renown: number, ratingAfter: number, nominalDelta = ratingAfter - side.rating): ArenaOutcome => freezeDomain({
    gladiatorId: side.gladiatorId, activityId: side.activityId, result: won ? 'victory' as const : 'defeat' as const, success: won,
    rewards: { money: 0, renown, xp: 0, attributePoints: 0, items: [], overflowMoney: 0 },
    ratingBefore: side.rating, ratingAfter, ratingDelta: nominalDelta });
  if (isRulesV3(rules)) {
    if (!Number.isSafeInteger(assignment.round) || assignment.round! < 1 || assignment.round! > rules.arenaEvening.bouts) {
      throw new RangeError('Invalid evening round');
    }
    const r = rules.arenaEvening;
    if (assignment.kind !== 'human') {
      const won = log.winnerId === sides[0].gladiatorId;
      let renown: number;
      if (assignment.kind === 'bot') renown = won ? r.botWinRenown : r.botLossRenown;
      else {
        if (!nonEmpty(rewardSeed)) throw new RangeError('An evening NPC reward requires its frozen seed');
        const whole = Math.floor(r.npcWinRenown);
        renown = won ? whole + Number(seededRandom(`${rewardSeed}:renown-rounding`)() < r.npcWinRenown - whole) : r.npcLossRenown;
      }
      return [outcome(sides[0], won, renown, sides[0].rating)];
    }
    const [first, second] = assignment.sides;
    const [winner, loser] = log.winnerId === first.gladiatorId ? [first, second] : [second, first];
    const expectation = 1 / (1 + 10 ** ((loser.rating - winner.rating) / rules.rating.expectationScale));
    const gain = Math.round(r.ratingK * (1 - expectation));
    return assignment.sides.map(side => {
      const won = side === winner, delta = won ? gain : 0 - gain;
      return outcome(side, won, won ? r.humanWinRenown : r.humanLossRenown, eveningRating(side.rating, [delta], rules), delta);
    });
  }
  if (assignment.kind !== 'human') {
    const won = log.winnerId === sides[0].gladiatorId;
    const renown = assignment.kind === 'bot' ? Math.floor((won ? humanWinRenown : humanLossRenown) / 5) : won ? npcWinRenown : npcLossRenown;
    return [outcome(sides[0], won, renown, sides[0].rating)];
  }
  const [first, second] = assignment.sides;
  const [winner, loser] = log.winnerId === first.gladiatorId ? [first, second] : [second, first];
  const update = applyRatingDelta(winner.rating, loser.rating, rules);
  return assignment.sides.map(side => side === winner
    ? outcome(side, true, humanWinRenown, update.winner) : outcome(side, false, humanLossRenown, update.loser));
}
