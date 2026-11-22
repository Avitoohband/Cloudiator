import { expect, it } from 'vitest';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { TITLES_V1 } from '@domain/titles';
import { CATALOG_V1 } from '@domain/catalog-v1';
import { ShowoffCard } from '../../src/features/showoff/ShowoffCard';
import type { ProfileRead, PublicGear } from '../../src/lib/api/reads';
import { worldFixture } from '../fixtures/domain';

const gear = (catalogId: string): PublicGear => {
  const entry = CATALOG_V1.items[catalogId];
  return { catalogId, catalogVersion: 'v1', tier: entry.tier, rarity: entry.rarity, stats: structuredClone(entry.stats) };
};
const PROFILE: ProfileRead = {
  actor: { ...worldFixture.actors[0], name: 'Atticus', classId: 'duelist', league: 'silver', level: 2, title: 'pathfinder' },
  combatStrength: 999, rating: 1001, prestige: [], banner: true, titlesEarned: 6, joinedAtMs: null, arenaRecord: null,
  titles: ['wanderer', 'pathfinder', 'bloodied', 'crowd-pleaser', 'finalist', 'collector'],
  achievements: { arenaWins: 31, bestTournament: 2, dungeonClears: 2, expeditionsWon: 58 },
  build: { stance: 'balanced', allocations: { strength: 2, agility: 2, vitality: 2, endurance: 2, precision: 2 },
    equipment: { weapon: { ...gear('sword:1:common'), upgrade: 2 }, offHand: gear('round-shield:1:common'), head: gear('iron-helmet:1:common'), body: gear('heavy-armor:1:common'), feet: null } },
};
const render = (profile = PROFILE, banner: 'arena' | null = 'arena') => renderToStaticMarkup(createElement(ShowoffCard, { profile, looks: { banner, pet: null }, onClose() {} })).replaceAll('<!-- -->', '');
const text = (html: string) => html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');

it("draws Atticus's card: Silver league, Pathfinder first with ★, six titles, 31 / 2nd / 2 / 58, five gear slots (showoff)", () => {
  const html = render(), words = text(html);
  expect(html).toContain('aria-label="Atticus, showoff card"');
  expect(html).toContain('aria-label="Close"');
  for (const value of ['Showoff card · Silver league', 'Atticus', 'Pathfinder', 'Duelist', 'Level 2', 'Silver league', 'Worn gear', 'Sword +2', 'Weapon', 'Off hand', 'Head', 'Body', 'Feet', 'None', `Titles · 6 of ${TITLES_V1.length}`, '★ Pathfinder', 'Arena evenings won', '31', 'Best tournament', '2nd', 'Dungeon clears', 'Expeditions won', '58']) expect(words).toContain(value);
  expect(words.indexOf('★ Pathfinder')).toBeLessThan(words.indexOf('Wanderer'));
  expect(html.match(/data-showoff-slot=/g)).toHaveLength(5);
});
it('shows no gold, renown, rating, schedule or stamina (showoff)', () => {
  expect(text(render())).not.toMatch(/gold|renown|rating|schedule|stamina|999|1001/i);
});
it('writes the looks line only with a banner (showoff)', () => {
  expect(text(render())).toContain('Looks: Arena banner. Skins and dyes will show here too.');
  expect(text(render(PROFILE, null))).not.toContain('Looks:');
  expect(render(PROFILE, null)).not.toContain('data-showoff-banner');
});
it('shows no titles yet and unavailable achievements without inventing counts (showoff)', () => {
  const html = render({ ...PROFILE, titles: [], achievements: null });
  expect(text(html)).toContain('No titles yet.');
  expect(text(html)).toContain(`Titles · 0 of ${TITLES_V1.length}`);
  expect(html.match(/<dd>—<\/dd>/g)).toHaveLength(4);
});
it('draws a Platinum or Diamond (2.0) card without a league badge until their art lands (showoff)', () => {
  for (const league of ['platinum', 'diamond'] as const) {
    const words = text(render({ ...PROFILE, actor: { ...PROFILE.actor, league } }));
    expect(words).toContain(`${league[0].toUpperCase()}${league.slice(1)} league`);
  }
});
