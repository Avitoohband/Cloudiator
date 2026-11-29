import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { RULES_V4 } from '../../supabase/functions/_shared/domain/rules-v4.ts';

const modes = ['normal', 'alternating', 'intensive'];
const horizons = [7, 28];
const rarityLifts = [.05, .10];
const upperDepth = { 'siltgate-cistern': 15, 'ashvault-foundry': 20, 'skychain-bastion': 25 };
const totals = ['money', 'xp', 'cash', 'gearCount', 'rares'];
const gate = .10;
const schedule = (deep, one, two, three) => [deep, one, null, two, null, three, null];

/** Exact expected rewards from per-attempt means and independent day seeds. */
export function projectCalendar(weeks, slots, mode, bonusShare) {
  assert.equal(slots.length, 7);
  assert(slots.filter(slot => slot?.kind === 'deep').length <= 1);
  assert(modes.includes(mode));
  assert(bonusShare >= 0 && bonusShare <= 1);
  const total = { money: 0, xp: 0, cash: 0, gearCount: 0, rares: 0, bonusCash: 0, bonusRares: 0,
    attempts: 0, hardSlots: 0, stamina: 0, dungeonClaims: 0, unchangedSlots: 0 };
  for (let week = 0; week < weeks; week++) {
    let unclaimed = 1;
    for (const slot of slots) {
      if (slot === null) {
        total.unchangedSlots++;
        continue;
      }
      const hard = mode === 'intensive' || (mode === 'alternating' && total.attempts % 2 === 0);
      const value = hard ? slot.hard : slot.normal;
      total.attempts++;
      total.hardSlots += Number(hard);
      total.stamina += slot.stamina;
      for (const key of totals) total[key] += value[key];
      if (!hard) continue;
      const available = slot.kind === 'dungeon' ? unclaimed : 1;
      const cash = available * value.bonusCash * bonusShare;
      const rare = available * value.bonusRares * bonusShare;
      total.cash += cash;
      total.rares += rare;
      total.bonusCash += cash;
      total.bonusRares += rare;
      if (slot.kind === 'dungeon') {
        total.dungeonClaims += available * value.eligible;
        unclaimed *= 1 - value.eligible;
      }
    }
  }
  return total;
}

function expectedSlot(row, sampleCount, candidate, kind) {
  const toAverage = result => {
    assert(result?.economy, `Missing payout sample for ${row.id}`);
    const average = Object.fromEntries(Object.entries(result.economy).map(([key, value]) => [key, value / sampleCount]));
    assert.equal(Object.keys(average).length, 8);
    assert(Object.values(average).every(Number.isFinite));
    assert(average.eligible >= 0 && average.eligible <= 1);
    assert(average.bonusCash >= 0 && average.bonusRares >= 0);
    return average;
  };
  return { kind, stamina: RULES_V4.activityStamina[kind], id: row.id,
    normal: toAverage(row.normal), hard: toAverage(row.hard[candidate]) };
}

function referenceCases(references, selected, samples) {
  assert(Array.isArray(references) && references.length > 0);
  const deep = [];
  const dungeons = [];
  for (const row of references) {
    const kind = row.group.startsWith('deep-') ? 'deep' : 'dungeon';
    const slot = expectedSlot(row, samples, selected[row.group], kind);
    if (kind === 'deep') deep.push(slot);
    else dungeons.push({ group: row.group, slot });
  }
  const depth25 = deep.find(slot => slot.id === 'prepared-deep-25-guardian');
  assert(depth25, 'Missing the registered Deep 25 Guardian reference');
  const oneSite = dungeons.map(({ slot }) => ({ id: slot.id, slots: schedule(null, slot, slot, slot) }));
  const allSites = dungeons.filter(({ group }) => group.startsWith('skychain-bastion:')).map(({ group, slot }) => {
    const [, mode, size] = group.split(':');
    const [siltgate, ashvault] = ['siltgate-cistern', 'ashvault-foundry'].map(site =>
      dungeons.find(reference => reference.group === `${site}:${mode}:${size}`)?.slot);
    assert(siltgate && ashvault, `Incomplete three-site reference for ${slot.id}`);
    return { id: `${depth25.id}+${slot.id}-three-sites`, slots: schedule(depth25, siltgate, ashvault, slot) };
  });
  return [...oneSite, ...allSites, ...deep.map(slot => ({ id: slot.id, slots: schedule(slot, null, null, null) }))];
}

function casesFor({ rows, references, selected, samples }) {
  assert(Number.isSafeInteger(samples) && samples > 0);
  if (references !== undefined) return referenceCases(references, selected, samples);
  const deepById = new Map(rows.filter(row => row.group.startsWith('deep-')).map(row => [
    row.id, expectedSlot(row, samples, selected[row.group], 'deep'),
  ]));
  const dungeons = rows.filter(row => !deepById.has(row.id)).map(row => {
    const match = /^(?:dungeon-)?(.+?)-(standard|challenge)-([123])-(guardian|berserker|duelist)-(.+)$/.exec(row.id);
    assert(match, `Unrecognized dungeon row ${row.id}`);
    const [, site, mode, size, classId, role] = match;
    return { site, mode, size, classId, role, slot: expectedSlot(row, samples, selected[row.group], 'dungeon') };
  });
  const fixtureDeep = (depth, gear, d) => {
    const id = `deep-${depth}-${gear}-${d.classId}-${d.role}`;
    const slot = deepById.get(id);
    assert(slot, `Missing Deep row ${id}`);
    return slot;
  };
  const rowsWithOneSite = dungeons.flatMap(d => {
    const depth = upperDepth[d.site];
    if (depth === undefined) return [{ id: d.slot.id, slots: schedule(null, d.slot, d.slot, d.slot) }];
    const depths = depth === 25 ? [25, 30] : [depth];
    return depths.flatMap(tier => ['common', 'mixed'].map(gear => {
      const deep = fixtureDeep(tier, gear, d);
      return { id: `${deep.id}+${d.slot.id}`, slots: schedule(deep, d.slot, d.slot, d.slot) };
    }));
  });
  const bySiteAndFixture = new Map(dungeons.map(d => [[d.site, d.mode, d.size, d.classId, d.role].join(':'), d.slot]));
  const rowsWithThreeSites = dungeons.filter(d => d.site === 'skychain-bastion').flatMap(d => ['common', 'mixed'].map(gear => {
    const deep = fixtureDeep(25, gear, d);
    const [siltgate, ashvault, skychain] = Object.keys(upperDepth).map(site =>
      bySiteAndFixture.get([site, d.mode, d.size, d.classId, d.role].join(':')));
    assert(siltgate && ashvault && skychain, `Incomplete mixed-route fixtures for ${d.slot.id}`);
    return { id: `${deep.id}+${d.slot.id}-three-sites`, slots: schedule(deep, siltgate, ashvault, skychain) };
  }));
  const rowsWithDeep = [...deepById.values()].map(slot => ({ id: slot.id, slots: Array.from({ length: 7 }, (_, day) => day === 0 ? slot : null) }));
  return [...rowsWithOneSite, ...rowsWithThreeSites, ...rowsWithDeep];
}

function compare(normal, variant) {
  assert.equal(normal.attempts, variant.attempts);
  assert.equal(normal.stamina, variant.stamina);
  assert.equal(normal.unchangedSlots, variant.unchangedSlots);
  const change = (before, after) => before > 0 ? after / before - 1 : null;
  const cash = change(normal.cash, variant.cash);
  return { cash, xp: change(normal.xp, variant.xp),
    cashPerStamina: change(normal.cash / normal.stamina, variant.cash / variant.stamina),
    pass: cash === null ? variant.cash <= normal.cash : cash <= gate };
}

export function project(report) {
  const fixtures = casesFor(report);
  const calendars = fixtures.flatMap(({ id, slots }) => horizons.flatMap(days => {
    const normal = projectCalendar(days / 7, slots, 'normal', 1);
    return modes.slice(1).flatMap(mode => rarityLifts.map(lift => {
      const variant = projectCalendar(days / 7, slots, mode, lift / .10);
      return { id, days, mode, lift, normal, variant, change: compare(normal, variant) };
    }));
  }));
  const readBack = horizons.flatMap(days => modes.slice(1).flatMap(mode => rarityLifts.map(lift => {
    const matching = calendars.filter(row => row.days === days && row.mode === mode && row.lift === lift);
    const ranked = matching.filter(row => row.change.cash !== null).sort((a, b) => b.change.cash - a.change.cash);
    const xpChanges = matching.map(row => row.change.xp).filter(change => change !== null);
    return {
      days, mode, lift, fixtures: matching.length,
      misses: matching.filter(row => !row.change.pass).length,
      maxCashIncrease: ranked[0] && { id: ranked[0].id, rate: ranked[0].change.cash, baseline: ranked[0].normal.cash },
      maxCashDecrease: ranked.at(-1) && { id: ranked.at(-1).id, rate: ranked.at(-1).change.cash },
      xpChangeRange: [Math.min(...xpChanges), Math.max(...xpChanges)],
      maxBonusCash: Math.max(...matching.map(row => row.variant.bonusCash)),
      maxBonusRares: Math.max(...matching.map(row => row.variant.bonusRares)),
      maxExpectedDungeonClaims: Math.max(...matching.map(row => row.variant.dungeonClaims)),
    };
  })));
  return { fixtureCount: fixtures.length, cashIncreaseLimit: gate, readBack, calendars };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [, , evidence, output] = process.argv;
  assert(evidence && output, 'Usage: hard-mode-economy.mjs MATCHED_FIGHT_RESULTS OUTPUT');
  const bytes = readFileSync(evidence);
  const report = JSON.parse(bytes);
  const results = project(report);
  const registration = {
    evidence, sourceSha256: createHash('sha256').update(bytes).digest('hex'), seed: report.seed, samples: report.samples,
    hardAffects: 'One Deep attempt where the fixture permits it, and up to three dungeon runs per week, sharing one owner claim.',
    unchangedActivities: report.references
      ? 'Other afternoons are held constant in both schedules. Their payouts and costs are omitted.'
      : 'Three afternoons per dungeon week are allocated to the same other activity in both schedules. Its payouts and costs are omitted. The other activity is not simulated.',
    levels: 'Entry kits in the registered fight samples. Each slot uses its own fixed depth or site fixture. These schedules are fixed-fixture expectations across the affected content and do not model leveling or switching gear.',
    currency: 'Potions spent and full-bag liquidation valuation from matched combat samples. Stamina uses unchanged base costs. An overload surcharge is also identical within a matched fixture.',
    lift: 'Five points uses half the measured ten-point marginal reward in expectation. This is not a second set of direct rarity-roll counts.',
    eligibility: 'Troll Hall, Wolf Den and Raider Stronghold use at-level fixtures here. The above-level exclusion is checked in settlement and domain tests, outside this calendar.',
    annualBonusCap: { weeklyBonusOpportunities: 2, weeks: 52, expectedRareLiftAtFivePointsAtMost: 5.2, expectedRareLiftAtTenPointsAtMost: 10.4 },
  };
  writeFileSync(output, JSON.stringify({ registration, ...results }, null, 2) + '\n');
  console.log(JSON.stringify(results.readBack));
}
