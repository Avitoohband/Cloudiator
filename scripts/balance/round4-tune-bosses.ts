import { writeFileSync } from 'node:fs';
import { CATALOG_V1 } from '../../supabase/functions/_shared/domain/catalog-v1.ts';
import { PROPOSED, dungeonParty, measureDungeon } from './proposal.ts';
import { bossForParty } from './round-three.ts';
import { bossForPhysicalParty, dungeonScenarios } from './round-four-dungeons.ts';

const fights = Number(process.argv[2] ?? 2000);
const mode = process.argv[3] ?? 'after';
const rows = [];
if (mode === 'medianprobe' || mode === 'medianrefine') {
  const score = (party: ReturnType<typeof dungeonParty>, exponent: number) => {
    const dps = party.reduce((sum, u) => sum + u.snapshot.baseDamage * u.snapshot.efficiency * 1000 / u.snapshot.attackIntervalMs, 0);
    const health = party.map(u => u.snapshot.maxHealth / (1 - Math.min(0.7, 0.02 * u.snapshot.armor))).sort((a,b) => a-b);
    return dps * health[1] ** exponent;
  };
  const oldScore = (party: ReturnType<typeof dungeonParty>) => party.reduce((sum,u) => sum + u.snapshot.maxHealth / (1 - Math.min(0.7, 0.02 * u.snapshot.armor)) * u.snapshot.baseDamage * u.snapshot.efficiency * 1000 / u.snapshot.attackIntervalMs, 0);
  for (const dungeon of Object.values(CATALOG_V1.dungeons)) {
    const ref = dungeonParty(dungeon, PROPOSED, ['berserker','guardian','duelist']);
    for (const scenario of dungeonScenarios().filter(row => row.kit !== 'mixed')) {
      const humans = scenario.classes.length;
      if (mode === 'medianrefine' && humans !== 1) continue;
      const setup = { level: dungeon.requiredLevel, humans, filler: 'hireling' as const, stances: scenario.stances, armor: scenario.armor };
      const party = dungeonParty(dungeon, PROPOSED, scenario.classes, 'sword', setup);
      const base = bossForPhysicalParty(dungeon, party);
      for (const exponent of (mode === 'medianprobe' ? [1, 1.25, 1.5] : [1, 1.25])) for (const hpScale of (mode === 'medianrefine' ? [0.925, 0.95, 0.975, 1.025, 1.05, 1.075] : humans === 1 ? [0.7, 0.8, 0.9, 1, 1.1] : humans === 2 ? [0.8, 0.9, 1, 1.1, 1.2] : [0.975, 1, 1.025])) {
        const ratio = (score(party, exponent) / oldScore(party)) / (score(ref, exponent) / oldScore(ref));
        const boss = { ...base, maxHp: Math.max(5, 5 * Math.round(base.maxHp * ratio * hpScale / 5)) };
        rows.push({ ...scenario, exponent, hpScale, ...measureDungeon(dungeon, PROPOSED, boss, fights,
          `r4-medianprobe-${scenario.classes.join('-')}-${scenario.stances.join('-')}-${scenario.kit}`, scenario.classes, 'sword', setup) });
      }
    }
  }
  writeFileSync(`.superpowers/balance-round4-boss-${mode}-${fights}.json`, JSON.stringify({ fights, mode, rows }));
  process.exit(0);
}
if (mode === 'tankgrid' || mode === 'tankgrid2') {
  const score = (party: ReturnType<typeof dungeonParty>, mix: number) => {
    const dps = party.reduce((sum, u) => sum + u.snapshot.baseDamage * u.snapshot.efficiency * 1000 / u.snapshot.attackIntervalMs, 0);
    const health = party.map(u => u.snapshot.maxHealth / (1 - Math.min(0.7, 0.02 * u.snapshot.armor)));
    return dps * ((1 - mix) * health.reduce((a,b) => a+b, 0) / health.length + mix * Math.max(...health));
  };
  const oldScore = (party: ReturnType<typeof dungeonParty>) => party.reduce((sum,u) => sum + u.snapshot.maxHealth / (1 - Math.min(0.7, 0.02 * u.snapshot.armor)) * u.snapshot.baseDamage * u.snapshot.efficiency * 1000 / u.snapshot.attackIntervalMs, 0);
  for (const dungeon of Object.values(CATALOG_V1.dungeons)) {
    const ref = dungeonParty(dungeon, PROPOSED, ['berserker','guardian','duelist']);
    for (const scenario of dungeonScenarios().filter(row => row.kit !== 'mixed')) {
      const humans = scenario.classes.length;
      const setup = { level: dungeon.requiredLevel, humans, filler: 'hireling' as const, stances: scenario.stances, armor: scenario.armor };
      const party = dungeonParty(dungeon, PROPOSED, scenario.classes, 'sword', setup);
      const base = bossForPhysicalParty(dungeon, party);
      for (const mix of (mode === 'tankgrid' ? [0, 1] : [1])) for (const hpScale of (mode === 'tankgrid' ? [0.9, 1, 1.1] : humans === 1 ? [0.65, 0.7, 0.75, 0.8, 0.85, 0.9] : humans === 2 ? [0.7, 0.8, 0.9, 1, 1.1] : [1])) {
        const ratio = (score(party, mix) / oldScore(party)) / (score(ref, mix) / oldScore(ref));
        const boss = { ...base, maxHp: Math.max(5, 5 * Math.round(base.maxHp * ratio * hpScale / 5)) };
        rows.push({ ...scenario, damageScale: mix, hpScale, ...measureDungeon(dungeon, PROPOSED, boss, fights,
          `r4-tankgrid-${scenario.classes.join('-')}-${scenario.stances.join('-')}-${scenario.kit}`, scenario.classes, 'sword', setup) });
      }
    }
  }
  writeFileSync(`.superpowers/balance-round4-boss-${mode}-${fights}.json`, JSON.stringify({ fights, mode, rows }));
  process.exit(0);
}
if (mode === 'weightgrid') {
  const score = (party: ReturnType<typeof dungeonParty>, weight: number) => party.reduce((sum, unit) => {
    const f = unit.snapshot;
    return sum + (unit.role === 'gladiator' ? weight : 1) * f.maxHealth / (1 - Math.min(0.7, 0.02 * f.armor)) * f.baseDamage * f.efficiency * 1000 / f.attackIntervalMs;
  }, 0);
  for (const dungeon of Object.values(CATALOG_V1.dungeons)) for (const weight of [2, 4]) {
    const ratios: Record<number, number> = {};
    for (const humans of [1, 2, 3]) {
      const reference = dungeonScenarios().filter(row => row.kit === 'light' && row.classes.length === humans);
      const values = reference.map(row => { const p = dungeonParty(dungeon, PROPOSED, row.classes, 'sword', { humans, stances: row.stances, armor: row.armor }); return score(p, weight) / score(p, 1); });
      ratios[humans] = values.reduce((a,b) => a+b, 0) / values.length;
    }
    for (const scenario of dungeonScenarios().filter(row => row.kit !== 'mixed')) {
      const humans = scenario.classes.length;
      const setup = { level: dungeon.requiredLevel, humans, filler: 'hireling' as const, stances: scenario.stances, armor: scenario.armor };
      const party = dungeonParty(dungeon, PROPOSED, scenario.classes, 'sword', setup);
      const base = bossForPhysicalParty(dungeon, party);
      const boss = { ...base, maxHp: 5 * Math.round(base.maxHp * score(party, weight) / score(party, 1) / ratios[humans] / 5) };
      rows.push({ ...scenario, weight, ...measureDungeon(dungeon, PROPOSED, boss, fights,
        `r4-weightgrid-${scenario.classes.join('-')}-${scenario.stances.join('-')}-${scenario.kit}`, scenario.classes, 'sword', setup) });
    }
  }
  writeFileSync(`.superpowers/balance-round4-boss-${mode}-${fights}.json`, JSON.stringify({ fights, mode, rows }));
  process.exit(0);
}
if (mode === 'physgrid' || mode === 'physgrid2') {
  for (const dungeon of Object.values(CATALOG_V1.dungeons)) for (const scenario of dungeonScenarios().filter(row => row.kit !== 'mixed')) {
    const setup = { level: dungeon.requiredLevel, humans: scenario.classes.length, filler: 'hireling' as const, stances: scenario.stances, armor: scenario.armor };
    const party = dungeonParty(dungeon, PROPOSED, scenario.classes, 'sword', setup);
    const base = bossForPhysicalParty(dungeon, party);
    for (const hpScale of (mode === 'physgrid' ? [0.9, 1, 1.1, 1.2, 1.3, 1.4, 1.5] : scenario.classes.length === 1 ? [1.2, 1.225, 1.25, 1.275, 1.3] : scenario.classes.length === 2 ? [0.9, 1, 1.1, 1.2, 1.3] : [1, 1.025, 1.05, 1.075, 1.1])) {
      const boss = { ...base, maxHp: Math.max(5, 5 * Math.round(base.maxHp * hpScale / 5)) };
      rows.push({ ...scenario, hpScale, damageScale: 1, ...measureDungeon(dungeon, PROPOSED, boss, fights,
        `r4-physgrid-${scenario.classes.join('-')}-${scenario.stances.join('-')}-${scenario.kit}`, scenario.classes, 'sword', setup) });
    }
  }
  writeFileSync(`.superpowers/balance-round4-boss-${mode}-${fights}.json`, JSON.stringify({ fights, mode, rows }));
  process.exit(0);
}
if (mode === 'damage' || mode === 'damage2') {
  for (const dungeon of Object.values(CATALOG_V1.dungeons)) for (const scenario of dungeonScenarios().filter(row => row.kit !== 'mixed'
    && (row.classes.join() === 'berserker' || row.classes.join() === 'berserker,duelist' || row.classes.length === 3))) {
    const setup = { level: dungeon.requiredLevel, humans: scenario.classes.length, filler: 'hireling' as const, stances: scenario.stances, armor: scenario.armor };
    const party = dungeonParty(dungeon, PROPOSED, scenario.classes, 'sword', setup);
    const base = bossForPhysicalParty(dungeon, party);
    for (const damageScale of [0.6, 1, 1.4]) for (const hpScale of (mode === 'damage' ? [0.7, 1, 1.3] : damageScale === 0.6 ? [1.4, 1.6, 1.8, 2] : damageScale === 1 ? [1] : [0.7, 0.74, 0.78, 0.82])) {
      const boss = { maxHp: Math.max(5, 5 * Math.round(base.maxHp * hpScale / 5)), damage: Math.max(1, Math.round(base.damage * damageScale)) };
      rows.push({ ...scenario, hpScale, damageScale, ...measureDungeon(dungeon, PROPOSED, boss, fights,
        `r4-damage-${scenario.classes.join('-')}-${scenario.stances.join('-')}-${scenario.kit}`, scenario.classes, 'sword', setup) });
    }
  }
  writeFileSync(`.superpowers/balance-round4-boss-${mode}-${fights}.json`, JSON.stringify({ fights, mode, rows }));
  process.exit(0);
}
if (mode === 'calibration') {
  for (const dungeon of Object.values(CATALOG_V1.dungeons)) for (const humans of [1, 3]) for (const kit of ['light', 'medium', 'heavy'] as const) {
    const scenario = dungeonScenarios().find(row => row.classes.length === humans && row.stances.every(stance => stance === 'balanced') && row.kit === kit)!;
    const setup = { level: dungeon.requiredLevel, humans, filler: 'hireling' as const, stances: scenario.stances, armor: scenario.armor };
    const party = dungeonParty(dungeon, PROPOSED, scenario.classes, 'sword', setup);
    const base = bossForPhysicalParty(dungeon, party);
    for (const delta of [-600, -400, -200, 0, 200, 400, 600, 800, 1000]) {
      const boss = { ...base, maxHp: Math.max(5, base.maxHp + delta) };
      rows.push({ ...scenario, ...measureDungeon(dungeon, PROPOSED, boss, fights, `r4-calibration-h${humans}-${kit}`, scenario.classes, 'sword', setup) });
    }
  }
  writeFileSync(`.superpowers/balance-round4-boss-${mode}-${fights}.json`, JSON.stringify({ fights, mode, rows }));
  process.exit(0);
}
for (const dungeon of Object.values(CATALOG_V1.dungeons)) for (const scenario of dungeonScenarios()) {
  if (mode === 'raider-solo' && (dungeon.id !== 'raider-stronghold' || scenario.classes.length !== 1)) continue;
  const setup = { level: dungeon.requiredLevel, humans: scenario.classes.length, filler: 'hireling' as const, stances: scenario.stances, armor: scenario.armor };
  const party = dungeonParty(dungeon, PROPOSED, scenario.classes, 'sword', setup);
  const boss = mode === 'before' ? bossForParty(dungeon, party, PROPOSED).boss : bossForPhysicalParty(dungeon, party);
  const seed = `r4-${scenario.classes.join('-')}-${scenario.stances.join('-')}-${scenario.kit}`;
  rows.push({ ...scenario, ...measureDungeon(dungeon, PROPOSED, boss, fights, seed, scenario.classes, 'sword', setup) });
}
writeFileSync(`.superpowers/balance-round4-boss-${mode}-${fights}.json`, JSON.stringify({ fights, mode, rows }));













