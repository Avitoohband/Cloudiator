import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { arenaWeaponProfile } from '@domain/arena-weapons.ts';
import { estimateArenaStrength } from '@domain/arena.ts';
import { makeFighter, simulateBattle } from '@domain/combat.ts';
import { deriveStats } from '@domain/stats.ts';
import { CATALOG_V1 } from '@domain/catalog-v1.ts';
import { RULES_V3 } from '@domain/rules-v3.ts';
import { slotAt } from '@domain/clock.ts';
import { BOT_CATALOG, botBuild, type BotKey } from '@domain/bots.ts';
import { validateBuild } from '@domain/build.ts';
import { buildBracket, readyBouts, runBout } from '@domain/tournament.ts';
import type { BuildSnapshot, ClassId, FighterSnapshot, Rules } from '@domain/types.ts';
import { simItem, simulationBuild, type Weapon } from '../../scripts/balance/proposal.ts';

const proposal = JSON.parse(readFileSync('docs/balance/2026-11-16-2.0-proposal.json', 'utf8'));
const tiers = [1, 5, 10] as const;
const weapons = ['sword', 'axe', 'spear', 'bow'] as const;
const build = (level: number, weapon: Weapon = 'sword', renown = false, classId: ClassId = 'duelist'): BuildSnapshot =>
  ({ ...simulationBuild(level, weapon, renown, classId), rulesVersion: 'v3' });

describe('v3 Arena weapon profiles', () => {
  it('matches the proposal weapon table for every template and tier', () => {
    const armor = { sword: [12, 15.5, 21.5], axe: [12, 15.5, 23.5], spear: [16, 12, 21.5], bow: [12, 12, 21.5] };
    for (const weapon of weapons) tiers.forEach((tier, index) => {
      const b = build(tier, weapon), item = b.equipment.weapon!;
      expect(arenaWeaponProfile(item, RULES_V3)).toEqual(RULES_V3.arenaWeapons[weapon][tier]);
      const f = makeFighter(b, 'arena', RULES_V3), base = RULES_V3.arenaWeapons[weapon][tier];
      expect(f.weaponDamage).toBe(base.damage);
      expect(f.armor).toBe(armor[weapon][index]);
      expect(f.arenaHitBonus).toBe(base.hitBonus);
      expect(f.attackIntervalMs).toBe(Math.round(base.intervalMs / ((1 + .01 * f.attributes.agility) * f.efficiency)));
    });
  });

  it('scales rarity and keeps rolled instance ratios', () => {
    for (const weapon of weapons) for (const tier of tiers) {
      const base = RULES_V3.arenaWeapons[weapon][tier];
      for (const rarity of ['uncommon', 'rare'] as const) {
        const item = simItem(`${weapon}:${tier}:${rarity}`), profile = arenaWeaponProfile(item, RULES_V3);
        const multiplier = RULES_V3.rarities[rarity].stats;
        expect(profile.damage).toBe(Math.round(base.damage * multiplier * 100) / 100);
        expect(profile.armor).toBe(Math.round(base.armor * multiplier * 100) / 100);
        expect(profile.hitBonus).toBe(base.hitBonus);
      }
      expect(arenaWeaponProfile(simItem(`${weapon}:${tier}:renown`), RULES_V3).armor).toBe(base.armor);
    }
    const item = simItem('sword:1:common');
    expect(arenaWeaponProfile({ ...item, stats: { ...item.stats, damage: 7.5, intervalMs: 1101 } }, RULES_V3))
      .toEqual({ damage: 7.5, intervalMs: 1125, armor: 5, hitBonus: 0 });
    expect(arenaWeaponProfile({ ...item, catalogId: 'future-weapon' }, RULES_V3))
      .toEqual({ damage: item.stats.damage, intervalMs: item.stats.intervalMs, armor: 0, hitBonus: 0 });
  });

  it('uses the Arena health formula in the Arena only and retains PvE weapon stats', () => {
    const b = build(1);
    const vitality = makeFighter(b, 'arena', RULES_V3).attributes.vitality;
    expect(vitality).toBe(8);
    const adjusted = { ...b, allocations: { ...b.allocations, vitality: 2 } };
    expect(makeFighter(adjusted, 'arena', RULES_V3).maxHealth).toBe(145); // effective Vitality 7
    const pve = makeFighter(adjusted, 'expedition', RULES_V3);
    expect(pve.maxHealth).toBe(120);
    expect(pve.weaponDamage).toBe(b.equipment.weapon!.stats.damage);
    expect(pve.armor).toBe(deriveStats(adjusted, RULES_V3).armor);
    expect(pve.arenaHitBonus).toBe(0);
    const unarmed = { ...b, equipment: { ...b.equipment, weapon: null, offHand: null } };
    expect(makeFighter(unarmed, 'arena', RULES_V3)).toMatchObject({ weaponDamage: 0, arenaHitBonus: 0,
      armor: deriveStats(unarmed, RULES_V3).arenaArmor });
  });

  it('uses renown aim and leaves the flat guard unchanged while renown armor keeps x1.10', () => {
    const b = build(5, 'axe', true);
    const body = simItem('light-armor:5:renown');
    const equipped = { ...b, equipment: { ...b.equipment, body } };
    const f = makeFighter(equipped, 'arena', RULES_V3);
    expect(f.weaponDamage).toBe(16);
    expect(f.arenaHitBonus).toBe(.02 + .0125);
    expect(f.armor).toBe(deriveStats(equipped, RULES_V3).arenaArmor + 5);
    expect(deriveStats(equipped, RULES_V3).arenaArmor).toBe(deriveStats(b, RULES_V3).arenaArmor + body.stats.armor * .1);
    expect(deriveStats(b, RULES_V3).arenaWeaponMultiplier).toBe(1);
  });

  it('estimates strength as the proposal at all 12 reference levels, common and renown', () => {
    // The proposal's league reference is classless. Give only this test a neutral class, then freeze a null-class fighter.
    // Live classes are covered by exact production-engine matchups below.
    const neutralRules = { ...RULES_V3, classes: { ...RULES_V3.classes,
      neutral: { strength: 1, agility: 1, vitality: 1, endurance: 1, precision: 1 } } } as Rules;
    for (const row of proposal.leagueProfiles) for (const renown of [false, true]) {
      const b = { ...build(row.level, 'sword', renown), classId: 'neutral' } as unknown as BuildSnapshot;
      const f = { ...makeFighter(b, 'arena', neutralRules), classId: null };
      expect(estimateArenaStrength(f), `L${row.level} ${renown ? 'renown' : 'common'}`)
        .toBe(renown ? row.proposedRenownMatchStrength : row.proposedMatchStrength);
    }
  });

  it('fights exactly as the proposal: first 200 outcomes, alternating side order and original seeds', () => {
    const rows = [
      proposal.arenaMatrix.find((r: Row) => r.candidate === 'proposed' && r.id === 'spear-duelist-vs-sword-duelist-L5-balanced'),
      proposal.axeSword.find((r: Row) => r.candidate === 'proposed' && r.id === 'axe-duelist-vs-sword-duelist-L5-balanced'),
      proposal.renownClasses.find((r: Row) => r.id === 'renown-bow-duelist-L5'),
    ] as Row[];
    for (const row of rows) {
      expect(row).toBeDefined();
      const renown = row.id.startsWith('renown');
      const a = makeFighter(build(5, row.weapon, renown), 'arena', RULES_V3);
      const b = makeFighter(build(5, renown ? row.weapon : 'sword'), 'arena', RULES_V3);
      const expectedSnapshot = (f: FighterSnapshot) => ({ ...f, rulesVersion: 'v3', arenaHitBonus: f.arenaHitBonus ?? 0 });
      expect(a, row.id).toEqual(expectedSnapshot(row.subject));
      expect(b, row.id).toEqual(expectedSnapshot(row.opponent));
      let outcomes = '';
      for (let n = 0; n < 200; n++) {
        const subject = { id: 'subject', name: 'Subject', gladiatorId: null, snapshot: a };
        const opponent = { id: 'opponent', name: 'Opponent', gladiatorId: null, snapshot: b };
        const log = simulateBattle({ battleId: 'sim', rulesVersion: 'v3', rules: RULES_V3,
          fighters: n % 2 ? [opponent, subject] : [subject, opponent] }, row.firstSeed.replace(/0$/, String(n)));
        outcomes += log.winnerId === 'subject' ? '1' : '0';
      }
      expect(outcomes, row.id).toBe(row.outcomes.slice(0, 200));
    }
  });

  it('uses v3 profiles in bot preparation and frozen tournament bouts', () => {
    const key = Object.keys(BOT_CATALOG)[0] as BotKey, bot = BOT_CATALOG[key];
    const { draft, inventory } = botBuild(key);
    const validation = validateBuild(draft, inventory, bot.earnedPoints, bot.level, RULES_V3);
    expect(validation.ok).toBe(true);
    if (!validation.ok) throw new Error('Invalid fixed bot kit');
    const f = makeFighter(validation.snapshot, 'arena', RULES_V3);
    const profile = arenaWeaponProfile(validation.snapshot.equipment.weapon!, RULES_V3);
    expect(f.weaponDamage).toBe(profile.damage);
    expect(f.arenaHitBonus).toBe(profile.hitBonus);
    const slotIndex = slotAt(Date.parse('2026-11-18T18:40:00Z')).index;
    const entries = ['a', 'b'].map(gladiatorId => ({ gladiatorId, activityId: `activity-${gladiatorId}`, fighter: f, rating: 1000,
      league: 'gold' as const, seasonId: 'v3-season', slotIndex }));
    const bracket = buildBracket(entries, 'v3-bracket');
    const job = readyBouts(bracket)[0];
    const log = runBout(job, 'v3-bout');
    expect(log.rulesVersion).toBe('v3');
    for (const p of log.participants) expect(p).toMatchObject({ weaponDamage: f.weaponDamage, maxHealth: f.maxHealth,
      armor: f.armor, arenaHitBonus: f.arenaHitBonus });
  });
});

type Row = { id: string; candidate: string; weapon: Weapon; firstSeed: string; outcomes: string;
  subject: FighterSnapshot; opponent: FighterSnapshot };
