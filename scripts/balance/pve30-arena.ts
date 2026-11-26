/** Offline paired Arena and tournament sample for the level-30 candidate. No game state is changed. */
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { CATALOG_V1 } from '../../supabase/functions/_shared/domain/catalog-v1.ts';
import { attackHitProbability, criticalProbability, makeFighter, roundedDamage, simulateBattle } from '../../supabase/functions/_shared/domain/combat.ts';
import { RULES_V3 } from '../../supabase/functions/_shared/domain/rules-v3.ts';
import { participantPotion } from '../../supabase/functions/_shared/domain/potions.ts';
import { buildBracket, readyBouts, recordBout, runBout } from '../../supabase/functions/_shared/domain/tournament.ts';
import type { ArenaEntrant } from '../../supabase/functions/_shared/domain/arena.ts';
import type { Attributes, ClassId, ItemInstance, Stance } from '../../supabase/functions/_shared/domain/types.ts';
import { prepareDuel } from './proposal-combat.ts';
import { ARENA_UNPRORATED_POINTS, prorateArenaAllocation } from './pve30-arena-projection.ts';
import { wilson } from './sims.ts';

const attributes = ['strength', 'agility', 'vitality', 'endurance', 'precision'] as const;
const classes = ['berserker', 'guardian', 'duelist'] as const;
const weapons = ['sword', 'axe', 'spear', 'bow'] as const;
const stances = ['balanced', 'offensive', 'defensive'] as const;
const armorKits = ['light', 'medium', 'heavy'] as const;
type Weapon = typeof weapons[number];
type ArmorKit = typeof armorKits[number];
type Variant = 'common' | 'uncommon' | 'rare' | 'renown';
type Config = { classId: ClassId; weapon: Weapon; stance: Stance; armor: ArmorKit; variant: Variant;
  spread: 'balanced' | 'suggested' | typeof attributes[number]; points: number; forge?: 3; potion?: true; drops?: true;
  explicitAllocation?: Attributes; useLegacyFloor?: true };
type Cell = { id: string; group: 'weapon' | 'class' | 'stance' | 'mirror' | 'diagnostic' | 'parity';
  baseline: readonly [Config, Config]; candidate: readonly [Config, Config]; band?: readonly [number, number] };

const normalBudget = ARENA_UNPRORATED_POINTS;
const cappedBudget = 140;
const samples = 2_000;
const extendedSamples = 8_000;
const bracketSamples = 2_000;
const bracketSlot = Date.UTC(2026, 10, 25, 18, 40) / RULES_V3.clock.slotMs;
const classShares = { berserker: [5, 1, 2, 1, 1], guardian: [2, 0, 5, 2, 1], duelist: [2, 4, 0, 0, 4] } as const;
// Pair intervals retained from b77cf78:scripts/balance/caps-arena.ts.
const pairs = [
  ['spear', 'sword', .45, .68], ['bow', 'sword', .45, .68], ['axe', 'spear', .40, .60],
  ['axe', 'bow', .40, .60], ['axe', 'sword', .45, .55], ['spear', 'bow', .45, .55],
] as const;
const config = (patch: Partial<Config> = {}): Config => ({ classId: 'duelist', weapon: 'sword', stance: 'balanced',
  armor: 'light', variant: 'common', spread: 'balanced', points: normalBudget, ...patch });

function allocation(kit: Config, candidate: boolean): Attributes {
  if (kit.explicitAllocation) return candidate ? prorateArenaAllocation(kit.explicitAllocation) : kit.explicitAllocation;
  const weights = kit.spread === 'balanced' ? attributes.map(() => 2) : kit.spread === 'suggested'
    ? classShares[kit.classId] : attributes.map(attribute => attribute === kit.spread ? 10 : 0);
  const exact = weights.map(weight => weight * kit.points / 10);
  const base = exact.map(Math.floor);
  const order = attributes.map((_, index) => index).sort((a, b) => (exact[b] - base[b]) - (exact[a] - base[a]) || a - b);
  const remaining = kit.points - base.reduce((sum, value) => sum + value, 0);
  for (const position of order.slice(0, remaining)) base[position]++;
  const result = Object.fromEntries(attributes.map((attribute, index) => [attribute, base[index]])) as Attributes;
  if (!candidate || kit.points <= normalBudget) return result;
  if (!kit.useLegacyFloor) return prorateArenaAllocation(result);
  for (const attribute of ['strength', 'precision', 'vitality'] as const) {
    result[attribute] = Math.floor(result[attribute] * normalBudget / kit.points);
  }
  return result;
}

function equipped(family: string, kit: Config, upgrade?: 3): ItemInstance {
  // The approved normalization derives a drop's Arena stats from this explicit tier-10 counterpart.
  const id = `${family}:10:${kit.variant}`;
  const item = CATALOG_V1.items[id];
  if (!item || (kit.drops && kit.variant === 'renown')) throw new Error(`Unsupported Arena kit ${id}`);
  return { id, catalogId: id, catalogVersion: CATALOG_V1.version, ownerId: 'pve30-sim', quantity: 1, reservation: null,
    tier: item.tier, rarity: item.rarity, stats: item.stats, binding: item.binding,
    origin: item.renownPrice === null ? 'expedition' : 'renown', ...(upgrade === undefined ? {} : { upgrade }) };
}

function participant(id: string, kit: Config, candidate: boolean) {
  const weapon = equipped(kit.weapon, kit, kit.forge);
  const snapshot = makeFighter({ rulesVersion: 'v3', classId: kit.classId, stance: kit.stance, allocations: allocation(kit, candidate),
    equipment: { weapon, offHand: CATALOG_V1.items[weapon.catalogId].hands === 1 ? equipped('round-shield', kit) : null,
      head: equipped(kit.armor === 'light' ? 'leather-hood' : 'iron-helmet', kit),
      body: equipped(kit.armor === 'heavy' ? 'heavy-armor' : 'light-armor', kit),
      feet: equipped(kit.armor === 'heavy' ? 'heavy-boots' : 'light-boots', kit) },
  }, 'arena', RULES_V3);
  const potion = kit.potion ? participantPotion(snapshot, { count: 1, belowPercent: 40 }, 1, RULES_V3) : undefined;
  return { id, gladiatorId: id, name: id, snapshot, ...(potion ? { potion } : {}) };
}

function matrix(): Cell[] {
  const rows: Cell[] = [];
  const add = (group: Cell['group'], id: string, left: Config, right: Config, band?: Cell['band'],
    candidate: Cell['candidate'] = [{ ...left, points: cappedBudget }, { ...right, points: cappedBudget }]) => {
    rows.push({ id: `${group}:${id}`, group, baseline: [left, right], candidate, ...(band ? { band } : {}) });
  };
  for (const stance of stances) {
    for (const [left, right, low, high] of pairs) {
      for (const classId of classes) for (const armor of armorKits) {
        add('weapon', `${stance}:${classId}:${armor}:${left}:${right}`, config({ classId, stance, armor, weapon: left }),
          config({ classId, stance, armor, weapon: right }), [low, high]);
      }
      for (const classId of classes) for (const peer of classes.filter(value => value !== classId)) {
        add('weapon', `${stance}:${classId}:${peer}:light:${left}:${right}`, config({ classId, stance, weapon: left }),
          config({ classId: peer, stance, weapon: right }), [low, high]);
      }
    }
    for (const classId of classes) for (const weapon of weapons) {
      const left = config({ classId, weapon, stance });
      add('mirror', `${classId}:${weapon}:${stance}`, left, left);
      for (const peer of classes.slice(classes.indexOf(classId) + 1)) {
        add('class', `${classId}:${peer}:${weapon}:${stance}`, left, { ...left, classId: peer });
      }
      for (const peer of stances.slice(stances.indexOf(stance) + 1)) {
        add('stance', `${classId}:${weapon}:${stance}:${peer}`, left, { ...left, stance: peer });
      }
    }
  }
  for (const level of [12, 19]) for (const [a, b] of pairs) for (const stance of stances) {
    const left = config({ weapon: a, stance, points: 10 + 4 * level });
    const right = { ...left, weapon: b };
    add('parity', `${level}:${stance}:${a}:${b}`, left, right, undefined, [left, right]);
  }
  for (const classId of classes) {
    const balanced = config({ classId });
    for (const spread of ['suggested', ...attributes] as const) {
      add('diagnostic', `${classId}:${spread}`, { ...balanced, spread }, balanced);
    }
    for (const weapon of weapons) {
      const left = config({ classId, weapon });
      for (const variant of ['common', 'uncommon', 'rare', 'renown'] as const) {
        const item = { ...left, variant };
        const drops = variant !== 'renown' ? true : undefined;
        if (drops) add('diagnostic', `${classId}:${weapon}:${variant}:content-only`, item, left, undefined, [{ ...item, drops }, left]);
        for (const points of [129, 130, 131, 140]) {
          const baseline = { ...item, points: Math.min(points, normalBudget), forge: 3 as const };
          add('diagnostic', `${classId}:${weapon}:${variant}:${points}:forge`, baseline, left, undefined,
            [{ ...baseline, points, ...(drops ? { drops } : {}) }, { ...left, points: cappedBudget }]);
        }
      }
      add('diagnostic', `${classId}:${weapon}:potion`, { ...left, potion: true }, left);
    }
  }
  return rows;
}

function cliffMatrix(): Cell[] {
  const spear = config({ classId: 'guardian', weapon: 'spear' });
  const forged = { ...spear, forge: 3 as const };
  const at131 = { ...forged, points: 131, drops: true as const };
  const old131 = { ...at131, useLegacyFloor: true as const };
  const opponent140 = { ...spear, points: 140, useLegacyFloor: true as const };
  const fixed = allocation(forged, false);
  function cell(id: string, left: Config, right: Config, baselineLeft: Config = forged): Cell {
    return { id: `cliff:${id}`, group: 'diagnostic', baseline: [baselineLeft, spear], candidate: [left, right] };
  }
  return [
    cell('legacy-both', old131, opponent140),
    cell('legacy-subject-only', old131, spear),
    cell('opponent-only', forged, opponent140),
    cell('vitality-only', { ...forged, explicitAllocation: { ...fixed, vitality: fixed.vitality - 1 } }, spear),
    cell('precision-only', { ...forged, explicitAllocation: { ...fixed, precision: fixed.precision - 1 } }, spear),
    cell('joint-both', at131, opponent140),
    cell('unforged-legacy-subject-only', { ...old131, forge: undefined }, spear, spear),
    ...attributes.filter(attribute => attribute !== 'strength').map(attribute =>
      cell(`joint-spend-one-${attribute}`, { ...forged, points: 131,
        explicitAllocation: { ...fixed, [attribute]: fixed[attribute] + 1 } }, spear)),
    ...[129, 130, 131, 132, 133, 134, 135, 136, 137, 138, 139, 140].map(points =>
      cell(`joint-fixed-opponent-${points}`, { ...forged, points }, spear)),
  ];
}

const inBand = (band: readonly [number, number], value: number) => band[0] <= value && value <= band[1];
const overlap = (a: readonly [number, number], b: readonly [number, number]) => a[0] <= b[1] && b[0] <= a[1];
const within = (outer: readonly [number, number], inner: readonly [number, number]) => inner.every(value => inBand(outer, value));
const mean = (values: number[]) => values.reduce((sum, value) => sum + value, 0) / values.length;
function median(values: number[]) {
  const sorted = values.slice().sort((a, b) => a - b);
  return (sorted[Math.floor((sorted.length - 1) / 2)] + sorted[Math.floor(sorted.length / 2)]) / 2;
}

const counts = (row: string) => Array.from(row).reduce((sum, value) => sum + Number(value === '1'), 0);
function paired(before: string, after: string) {
  let gain = 0, loss = 0;
  for (let index = 0; index < before.length; index++) {
    gain += Number(before[index] === '0' && after[index] === '1');
    loss += Number(before[index] === '1' && after[index] === '0');
  }
  const [gainLow, gainHigh] = wilson(gain, before.length, 2.241403);
  const [lossLow, lossHigh] = wilson(loss, before.length, 2.241403);
  return { gain, loss, unchanged: before.length - gain - loss, effect: (gain - loss) / before.length,
    interval95: [gainLow - lossHigh, gainHigh - lossLow] as const };
}

function summarizeOutcomes(outcomes: string) {
  const wins = counts(outcomes);
  return { wins, winRate: wins / outcomes.length, interval95: wilson(wins, outcomes.length) };
}

function runCell(cell: Cell, engineOnly: boolean, firstSeedNamespace: string, sampleSize = samples) {
  const phases = [cell.baseline, cell.candidate].map((side, phase) => {
    const fighters = [participant('left', side[0], phase === 1), participant('right', side[1], phase === 1)] as const;
    const snapshots = [fighters[0].snapshot, fighters[1].snapshot] as const;
    // The adapter sets the critical base before calling roundedDamage. Pass through 1.5 so v3 adds Precision only once.
    const quick = prepareDuel(snapshots, { rules: RULES_V3, criticalDamagePerPrecision: 0,
      maximumCriticalDamage: RULES_V3.combat.criticalDamage });
    return { fighters, quick, outcomes: '', timeouts: 0, duration: [] as number[], nativeRechecks: 0 };
  });
  const thresholds = RULES_V3.combat.maximumDurationMs;
  function sample(start: number, size: number) {
    for (let index = start; index < size; index++) for (const phase of phases) {
      const swap = index % 2 === 1;
      const seed = `${firstSeedNamespace}:${index}`;
      const fighters = swap ? [phase.fighters[1], phase.fighters[0]] as const : phase.fighters;
      const potions = fighters.some(fighter => fighter.potion !== undefined);
      const fast = !engineOnly && !potions ? phase.quick(seed, swap) : undefined;
      const native = !fast || index % 251 < 2
        ? simulateBattle({ battleId: cell.id, rulesVersion: 'v3', rules: RULES_V3, fighters }, seed) : undefined;
      if (fast && native) {
        phase.nativeRechecks++;
        const nativeHp = swap ? [...native.finalHp].reverse() : native.finalHp;
        if ((fast.winner === 0) !== (native.winnerId === 'left') || fast.durationMs !== native.durationMs
          || fast.victoryReason !== native.victoryReason || fast.tieBreakReason !== native.tieBreakReason
          || fast.finalHp.some((hp, side) => hp !== nativeHp[side])) {
          throw new Error(`Native v3 duel mismatch at ${seed}`);
        }
      }
      const win = fast ? fast.winner === 0 : native!.winnerId === 'left';
      const duration = fast?.durationMs ?? native!.durationMs;
      phase.outcomes += win ? '1' : '0';
      phase.timeouts += Number(duration === thresholds);
      phase.duration.push(duration);
    }
  }
  sample(0, sampleSize);
  const initial = phases.map(phase => summarizeOutcomes(phase.outcomes));
  const initialDifference = paired(phases[0].outcomes, phases[1].outcomes);
  const straddlesBand = cell.band && inBand(cell.band, initial[0].winRate) && !inBand(cell.band, initial[1].winRate)
    && (overlap(cell.band, initial[1].interval95) || !within(cell.band, initial[0].interval95));
  const straddlesShift = ['weapon', 'class', 'stance'].includes(cell.group)
    && [-.10, .10].some(edge => inBand(initialDifference.interval95, edge));
  const uncertainMirror = cell.group === 'mirror' && initial.some(result => !inBand(result.interval95, .5));
  if (straddlesBand || straddlesShift || uncertainMirror) sample(sampleSize, extendedSamples);
  const result = phases.map(phase => ({ ...summarizeOutcomes(phase.outcomes), outcomes: phase.outcomes, timeouts: phase.timeouts,
    meanDurationMs: mean(phase.duration), maximumDurationMs: Math.max(...phase.duration), nativeRechecks: phase.nativeRechecks }));
  const [baseline, candidate] = result;
  const n = baseline.outcomes.length;
  const pointCrossing = !!cell.band && inBand(cell.band, baseline.winRate) && !inBand(cell.band, candidate.winRate);
  const crossing = pointCrossing && !overlap(cell.band!, candidate.interval95);
  const strongCrossing = crossing && within(cell.band!, baseline.interval95);
  const requiresParity = cell.group === 'parity' || cell.id.endsWith(':content-only')
    || ['cliff:joint-fixed-opponent-130', 'cliff:joint-fixed-opponent-131'].includes(cell.id);
  const parity = !requiresParity || (baseline.outcomes === candidate.outcomes
    && phases[0].duration.every((duration, index) => duration === phases[1].duration[index]));
  const mirrorFailure = cell.group === 'mirror' && result.some(entry => !inBand(wilson(entry.wins, n, 4), .5));
  const snapshots = cell.id.startsWith('cliff:') ? phases.map(({ fighters }, phase) => fighters.map((fighter, side) => {
    const own = fighter.snapshot;
    const peer = fighters[1 - side].snapshot;
    const kit = (phase === 0 ? cell.baseline : cell.candidate)[side];
    return { assigned: allocation(kit, false), projected: allocation(kit, phase === 1), attributes: own.attributes,
      maxHealth: own.maxHealth, attackIntervalMs: own.attackIntervalMs, weaponDamage: own.weaponDamage,
      normalHit: roundedDamage(own, peer, RULES_V3, false), criticalHit: roundedDamage(own, peer, RULES_V3, true),
      hitRate: attackHitProbability(own, peer, RULES_V3), criticalRate: criticalProbability(own.attributes.precision, RULES_V3) };
  })) : undefined;
  return { ...cell, firstSeed: `${firstSeedNamespace}:0`, lastSeed: `${firstSeedNamespace}:${n - 1}`, n, initialSamples: sampleSize, initial, snapshots,
    baselineResult: baseline, candidateResult: candidate, pointCrossing, crossing, strongCrossing, parity, mirrorFailure,
    difference: paired(baseline.outcomes, candidate.outcomes) };
}

const bracketRoster = [
  config({ classId: 'berserker', weapon: 'axe', spread: 'suggested' }), config({ classId: 'berserker', weapon: 'spear' }),
  config({ classId: 'guardian', armor: 'heavy', spread: 'suggested' }), config({ classId: 'guardian', weapon: 'bow', armor: 'medium' }),
  config({ weapon: 'bow', spread: 'suggested' }), config({ weapon: 'spear', armor: 'heavy', stance: 'defensive' }),
  config({ weapon: 'axe', stance: 'offensive' }), config(),
];
function tournament(candidate: boolean, tournamentPrefix: string) {
  const entrants: ArenaEntrant[] = bracketRoster.map((kit, index) => ({
    gladiatorId: `fighter-${index}`, activityId: `activity-${index}`, league: 'gold', seasonId: 'pve30-sim',
    rating: 1000, slotIndex: bracketSlot,
    fighter: participant(`fighter-${index}`, { ...kit, points: candidate ? cappedBudget : normalBudget }, candidate).snapshot,
  }));
  const winners: string[] = [];
  let fights = 0, timeouts = 0;
  for (let index = 0; index < bracketSamples; index++) {
    const seed = `${tournamentPrefix}:${index}`;
    let graph = buildBracket(entrants, seed);
    for (let ready = readyBouts(graph); ready.length; ready = readyBouts(graph)) for (const bout of ready) {
      const result = runBout(bout, `${seed}:${bout.round}:${bout.position}`);
      fights++;
      timeouts += Number(result.durationMs === RULES_V3.combat.maximumDurationMs);
      graph = recordBout(graph, bout.boutId, result);
    }
    const winner = graph.bouts.at(-1)?.result?.winnerId;
    if (!winner) throw new Error(`Missing bracket final ${seed}`);
    winners.push(winner);
  }
  return { winners, fights, timeouts };
}

type Result = ReturnType<typeof runCell>;

function aggregateWeaponMedians(rows: Result[]) {
  return stances.flatMap(stance => {
    const weaponRows = rows.filter(row => row.group === 'weapon' && row.baseline[0].stance === stance && row.baseline[0].armor === 'light');
    const twoHanded = weaponRows.filter(row => ['spear', 'bow'].includes(row.baseline[0].weapon) && row.baseline[1].weapon === 'sword');
    const groups = [
      { group: 'two-handed-vs-sword', band: [.55, .60] as const, rows: twoHanded },
      { group: 'spear-vs-bow', band: [.45, .55] as const, rows: weaponRows.filter(row => row.baseline[0].weapon === 'spear' && row.baseline[1].weapon === 'bow') },
      { group: 'bow-vs-sword', band: stance === 'balanced' ? [.52, .62] as const : undefined,
        rows: twoHanded.filter(row => row.baseline[0].weapon === 'bow') },
    ];
    return groups.filter(group => group.rows.length > 0).map(group => {
      const baseline = median(group.rows.map(row => row.baselineResult.winRate));
      const candidate = median(group.rows.map(row => row.candidateResult.winRate));
      return { stance, group: group.group, band: group.band, cells: group.rows.length, baseline, candidate,
        pairedMedian: median(group.rows.map(row => row.difference.effect)),
        crossing: !!group.band && inBand(group.band, baseline) && !inBand(group.band, candidate) };
    });
  });
}

function summarize(rows: Result[]) {
  const kits = new Map<string, number[]>();
  const core = rows.filter(row => ['weapon', 'class', 'stance'].includes(row.group));
  for (const row of core) {
    for (const [index, kit] of row.baseline.entries()) {
      const key = `${kit.classId}/${kit.weapon}/${kit.armor}/${kit.stance}`;
      const list = kits.get(key) ?? [];
      list.push((index === 0 ? 1 : -1) * row.difference.effect);
      kits.set(key, list);
    }
  }
  const medians = [...kits].map(([kit, effects]) => ({ kit, cells: effects.length, pairedMedian: median(effects) }))
    .sort((a, b) => Math.abs(b.pairedMedian) - Math.abs(a.pairedMedian) || a.kit.localeCompare(b.kit));
  const crossing = rows.filter(row => row.crossing).map(row => ({ id: row.id, band: row.band, initial: row.initial,
    v3: row.baselineResult.winRate, candidate: row.candidateResult.winRate, candidate95: row.candidateResult.interval95,
    baseline95: row.baselineResult.interval95, strong: row.strongCrossing, n: row.n, difference: row.difference }));
  const aggregate = aggregateWeaponMedians(rows);
  const largestCoreShift = core.sort((a, b) => Math.abs(b.difference.effect) - Math.abs(a.difference.effect)).slice(0, 1)
    .map(row => ({ id: row.id, n: row.n, v3: row.baselineResult.winRate, candidate: row.candidateResult.winRate, difference: row.difference }));
  return {
    cells: rows.length, pairedDuels: rows.reduce((sum, row) => sum + row.n, 0),
    nativeRechecks: rows.reduce((sum, row) => sum + row.baselineResult.nativeRechecks + row.candidateResult.nativeRechecks, 0),
    baselineTimeouts: rows.reduce((sum, row) => sum + row.baselineResult.timeouts, 0),
    candidateTimeouts: rows.reduce((sum, row) => sum + row.candidateResult.timeouts, 0),
    parityFailures: rows.filter(row => !row.parity).map(row => row.id),
    mirrorFailures: rows.filter(row => row.mirrorFailure).map(row => row.id),
    baselineBandMisses: rows.filter(row => row.band && !inBand(row.band, row.baselineResult.winRate)).length,
    pointCrossings: rows.filter(row => row.pointCrossing).map(row => row.id), crossing, medians,
    aggregate, largestCoreShift,
    sampleExtensions: rows.filter(row => row.n > row.initialSamples).length,
    kitMedianGate: medians.every(kit => Math.abs(kit.pairedMedian) <= .10),
    weaponBandGate: crossing.length === 0 && aggregate.every(row => !row.crossing),
  };
}

const [output, commit, ...options] = process.argv.slice(2);
if (!output || !/^[0-9a-f]{7,40}$/.test(commit ?? '')) {
  throw new Error('Usage: node scripts/balance/pve30-arena.ts <new-output-directory> <commit> [--seed=<namespace>] [--cliff] [native:<exact-cell-id> ...]');
}
const cliffOnly = options.includes('--cliff');
const seedOverride = options.find(option => option.startsWith('--seed='))?.slice(7);
if (seedOverride !== undefined && !/^[a-z0-9-]+$/.test(seedOverride)) throw new Error('Invalid seed namespace');
if (options.some(option => option !== '--cliff' && !option.startsWith('--seed=') && !option.startsWith('native:'))) {
  throw new Error('Unexpected Arena sample option');
}
const duelPrefix = seedOverride ? `${seedOverride}-duel` : 'pve30-arena-v1';
const tournamentPrefix = seedOverride ? `${seedOverride}-tournament` : 'pve30-tournament-v1';
const allCells = cliffOnly ? cliffMatrix() : matrix();
const selectors = options.filter(option => option.startsWith('native:')).map(selector => selector.slice(7));
const cells = selectors.length ? allCells.filter(cell => selectors.includes(cell.id)) : allCells;
if (selectors.length !== 0 && cells.length !== selectors.length) throw new Error('Unexpected native recheck cells');
mkdirSync(output, { recursive: true });
const dependencies = ['scripts/balance/pve30-arena.ts', 'scripts/balance/pve30-arena-projection.ts', 'scripts/balance/sims.ts', 'scripts/balance/proposal-combat.ts',
  'docs/superpowers/specs/2026-11-26-pve30-design.md', ...['arena','arena-weapons','catalog-v1','combat','combat-math','forge',
    'potions','random','rules','rules-v1','rules-v2','rules-v3','stats','tournament','types'].map(file => `supabase/functions/_shared/domain/${file}.ts`)];
const seedNamespace = (cell: Cell) => `${duelPrefix}:${cliffOnly ? 'guardian-spear' : cell.id}`;
const includeBracket = !cliffOnly && selectors.length === 0;
const setup = { commit, node: process.version, registeredAt: new Date().toISOString(), hashes: Object.fromEntries(dependencies.map(path => [path,
  createHash('sha256').update(readFileSync(path)).digest('hex')])), cells,
  samples: cliffOnly ? extendedSamples : samples, extendedSamples, bracketSamples, duelPrefix, tournamentPrefix, bracketRoster,
  seedRanges: { duels: cells.map(cell => ({ id: cell.id, first: `${seedNamespace(cell)}:0`,
    initialLast: `${seedNamespace(cell)}:${(cliffOnly ? extendedSamples : samples) - 1}`,
    extendedLast: `${seedNamespace(cell)}:${extendedSamples - 1}` })),
  tournaments: includeBracket ? { first: `${tournamentPrefix}:0`, last: `${tournamentPrefix}:${bracketSamples - 1}`,
    bout: '${tournamentPrefix}:${index}:${round}:${position}' } : null },
  scope: 'Existing v3 combat. Drops are modeled through approved tier-10 counterparts of identical rarity and forge level.',
  interval: 'Wilson 95% on each phase and Wilson component intervals at 97.5% each on matched gains and losses.',
  confirmation: 'A new published cell crossing has a v3 point inside the band and a candidate interval wholly outside. Strong crossings also have v3 interval wholly inside.',
  fastValidation: 'Every non-potion cell checks both phases against retained v3 on indices congruent to 0 or 1 mod 251. Potion rows use the retained engine for all fights.',
  extensions: 'Uncertain mirrored, paired ten-point or pair-band findings extend to 8000 seeds.',
  exclusions: 'Season and matchmaking evidence is separate. Item projection is a model until the new catalog and snapshots are implemented.',
};
const setupJson = JSON.stringify(setup, null, 2);
writeFileSync(join(output, 'arena-setup.json'), setupJson, { flag: 'wx' });
writeFileSync(join(output, 'arena-setup.sha256'), `${createHash('sha256').update(setupJson).digest('hex')}\n`, { flag: 'wx' });
const results = cells.map(cell => runCell(cell, cliffOnly || selectors.length !== 0, seedNamespace(cell), cliffOnly ? extendedSamples : samples));
const summary = summarize(results);
const baselineBracket = includeBracket ? tournament(false, tournamentPrefix) : null;
const candidateBracket = includeBracket ? tournament(true, tournamentPrefix) : null;
const bracket = baselineBracket && candidateBracket ? { baseline: baselineBracket, candidate: candidateBracket,
  entrantEffects: bracketRoster.map((_, index) => {
    const id = `fighter-${index}`;
    const b = baselineBracket.winners.map(winner => winner === id ? '1' : '0').join('');
    const c = candidateBracket.winners.map(winner => winner === id ? '1' : '0').join('');
    return { id, baseline: summarizeOutcomes(b), candidate: summarizeOutcomes(c), difference: paired(b, c) };
  }) } : null;
writeFileSync(join(output, 'arena-result.json'), JSON.stringify({ setup, summary, results, bracket }), { flag: 'wx' });
console.log(JSON.stringify({ ...summary, medians: summary.medians.slice(0, 5),
  bracket: bracket && { baselineFights: bracket.baseline.fights, candidateFights: bracket.candidate.fights,
    baselineTimeouts: bracket.baseline.timeouts, candidateTimeouts: bracket.candidate.timeouts,
    entrantEffects: bracket.entrantEffects.map(row => [row.id, row.baseline.winRate, row.candidate.winRate]) } }, null, 2));
if (!summary.kitMedianGate || !summary.weaponBandGate || summary.parityFailures.length || summary.mirrorFailures.length
  || summary.baselineTimeouts || summary.candidateTimeouts || baselineBracket?.timeouts || candidateBracket?.timeouts) {
  process.exitCode = 1;
}
