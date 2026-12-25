// 2.0.9 part 1 Task 7: the one stat tooltip on My gladiator and the profile card. It words what Task 6's breakdown holds, so the figure in
// its heading is the figure the card shows beside the name.
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import type { EquipmentSlot } from '@contracts/commands';
import { CATALOG_V1 } from '@domain/catalog-v1';
import { CATALOG_V2 } from '@domain/catalog-v2';
import { RULES_V4 } from '@domain/rules-v4';
import type { PublicBuild, PublicGear } from '../../src/lib/api/reads';
import { cardStats, statRows } from '../../src/features/character/profile-card';
import { statTips, type StatTip as Tip } from '../../src/features/character/stat-breakdown';
import { StatTip, tipFigure } from '../../src/features/character/stat-tip';

const gear = (id: string, upgrade?: number): PublicGear => {
  const entry = CATALOG_V2.items[id];
  return { catalogId: id, catalogVersion: Object.hasOwn(CATALOG_V1.items, id) ? 'v1' : 'v2', tier: entry.tier, rarity: entry.rarity,
    stats: structuredClone(entry.stats) as PublicGear['stats'], ...(upgrade ? { upgrade } : {}) };
};
/** The approved mockup's gladiator (level 18 Berserker). */
const MOCKUP: PublicBuild = { stance: 'offensive', allocations: { strength: 28, agility: 12, vitality: 20, endurance: 10, precision: 8 },
  equipment: { weapon: gear('sword:10:rare', 2), offHand: gear('round-shield:10:common'), head: gear('iron-helmet:10:common'),
    body: gear('heavy-armor:10:uncommon'), feet: gear('light-boots:10:common') } as Record<EquipmentSlot, PublicGear | null> };
const tips = (build = MOCKUP) => statTips({ classId: 'berserker', build, rules: RULES_V4, own: true }).tips;
/** The markup as a reader hears it: the tags gone, the spaces single. */
const text = (tip: Tip) => renderToStaticMarkup(createElement(StatTip, { tip })).replace(/<[^>]*>/g, '').replaceAll('&#x27;', '’').replace(/\s+/g, ' ').trim();

describe('the stat tooltip', () => {
  it('the tip shows heading, line, groups, total and notes', () => {
    const damage = tips().damage;
    const words = text(damage);
    expect(words.startsWith('Damage 46 · Arena 47 A normal hit, before the target’s armor. How it adds up Sword (rare) 15.6')).toBe(true);
    expect(words).toContain('Offensive stance × 1.15 Total 46 (45.71) Arena and tournaments Sword at Arena strength (rare) 16.9');
    expect(words.endsWith('Total 47 (47.21) Titles and potions don’t change Damage.')).toBe(true);
    const markup = renderToStaticMarkup(createElement(StatTip, { tip: damage }));
    expect(markup.match(/data-tip-group=/g)).toHaveLength(2);
    expect(markup.match(/data-tip-total=/g)).toHaveLength(2);
    // Spans only: the tooltip sits inside labels, a dt and a paragraph.
    expect(markup).not.toMatch(/<(div|p|table|ul|dl)\b/);
  });

  it('the heading figure is the card’s, and an attribute’s says it is the effective value', () => {
    const all = tips();
    expect([all.health, all.interval, all.armor, all.aim, all.critical, all.criticalDamage, all.stamina, all.load].map(tipFigure)).toEqual([
      '300 · Arena 306', 'every 0.86 s', '27.8 · blocks 56% · Arena 18.8 · blocks 38%', '76.5% before the target', '4%', '+63%', '120', '24 / 40']);
    expect(tipFigure(all.strength)).toBe('36.3 effective');
    expect(all.strength.groups[0].total).toEqual({ label: 'Effective value (class × 1.1)', value: '36.3' });
    expect(all.strength.groups[0].rows).toContainEqual({ label: 'Your points', value: '+28' });
    expect(all.agility.groups[0].total!.label).toBe('Effective value');
  });

  it('no Arena group when the Arena does not differ or is hidden', () => {
    const interval = tips().interval;
    expect(text(interval)).not.toContain('Arena and tournaments');
    expect(tipFigure(interval)).not.toContain('Arena');
    // A v1 id published as v2: the Arena projection refuses the build, the trip does not.
    const broken: PublicBuild = { ...MOCKUP, equipment: { ...MOCKUP.equipment, body: { ...gear('heavy-armor:10:uncommon'), catalogVersion: 'v2' } } };
    for (const tip of Object.values(tips(broken))) {
      expect(text(tip), tip.key).not.toContain('Arena and tournaments');
      expect(tipFigure(tip), tip.key).not.toContain('Arena');
    }
  });

  it('Aim’s Arena group shows the card’s own Arena figure in the weapon’s row, and names its larger total', () => {
    for (const id of ['spear:10:rare', 'spear:10:renown']) {
      const entry = CATALOG_V1.items[id];
      const weapon: PublicGear = { catalogId: id, catalogVersion: 'v1', tier: entry.tier, rarity: entry.rarity, stats: structuredClone(entry.stats) as PublicGear['stats'] };
      const build: PublicBuild = { ...MOCKUP, equipment: { ...MOCKUP.equipment, weapon, offHand: null } };
      const stats = cardStats('berserker', build, RULES_V4)!;
      const line = statRows(stats).find(([label]) => label === 'Aim')![2]!;
      const share = /^Arena (\+[\d.]+%) to hit$/.exec(line)![1];
      const arena = tips(build).aim.groups.find(group => group.title === 'Arena and tournaments')!;
      expect(arena.rows.filter(row => row.value === share), `${id} ${share}`).toHaveLength(1);
      expect(arena.total!.label).toBe('Your whole hit chance');
      expect(arena.total!.value).toMatch(/% before the target$/);
    }
  });

  it('Aim keeps its Arena group at the hit cap, with the card’s figure in the weapon’s row', () => {
    const entry = CATALOG_V1.items['spear:10:rare'];
    const weapon: PublicGear = { catalogId: entry.id, catalogVersion: 'v1', tier: entry.tier, rarity: entry.rarity, stats: structuredClone(entry.stats) as PublicGear['stats'] };
    const build: PublicBuild = { ...MOCKUP, allocations: { ...MOCKUP.allocations, precision: 120 }, equipment: { ...MOCKUP.equipment, weapon, offHand: null } };
    const line = statRows(cardStats('berserker', build, RULES_V4)!).find(([label]) => label === 'Aim')![2]!;
    const share = /^Arena (\+[\d.]+%) to hit$/.exec(line)![1];
    const aim = tips(build).aim;
    // Both totals read the cap, and the card still names the weapon's bonus.
    expect(aim.groups[0].total!.value).toBe('95% before the target');
    const arena = aim.groups.find(group => group.title === 'Arena and tournaments');
    expect(arena?.rows.filter(row => row.value === share)).toHaveLength(1);
    expect(arena!.total).toEqual({ label: 'Your whole hit chance', value: '95% before the target' });
  });
});
