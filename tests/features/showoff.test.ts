import { expect, it } from 'vitest';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { CATALOG_V1 } from '@domain/catalog-v1';
import { ShowoffCard, showoffLooksOf, type ShowoffLooks } from '../../src/features/showoff/ShowoffCard';
import { looksText } from '../../src/features/showoff/showoff-text';
import pets from '../../public/assets/actors/pets.json';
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

// The total counts every title but the release, event, Deep and Season pass ones a card's owner does not hold: 40 since 2.0.8's Camp
// Advisor (SQL75), a hand-given title counted like the Game Master's.
it("draws Atticus's card: Silver league, Pathfinder first with ★, six titles, 31 / 2nd / 2 / 58, five gear slots (showoff)", () => {
  const html = render(), words = text(html);
  expect(html).toContain('aria-label="Atticus, showoff card"');
  expect(html).toContain('aria-label="Close"');
  for (const value of ['Showoff card · Silver league', 'Atticus', 'Pathfinder', 'Duelist', 'Level 2', 'Silver league', 'Worn gear', 'Sword +2', 'Weapon', 'Off hand', 'Head', 'Body', 'Feet', 'None', 'Titles · 6 of 40', '★ Pathfinder', 'Arena evenings won', '31', 'Best tournament', '2nd', 'Dungeon clears', 'Expeditions won', '58']) expect(words).toContain(value);
  expect(words.indexOf('★ Pathfinder')).toBeLessThan(words.indexOf('Wanderer'));
  expect(html.match(/data-showoff-slot=/g)).toHaveLength(5);
});
it('counts Pioneer only on a holder’s card and stars it only when worn', () => {
  const holder = { ...PROFILE, titles: [...PROFILE.titles, 'pioneer'], titlesEarned: 7 };
  const unworn = text(render(holder));
  expect(unworn).toContain('Titles · 7 of 41');
  expect(unworn).toContain('Pioneer');
  expect(unworn).not.toContain('★ Pioneer');
  expect(unworn).toContain('★ Pathfinder');

  const worn = text(render({ ...holder, actor: { ...holder.actor, title: 'pioneer' } }));
  expect(worn).toContain('Atticus Pioneer');
  expect(worn).toContain('Titles · 7 of 41 ★ Pioneer');
  expect(text(render())).not.toContain('Pioneer');
});
it('shows no gold, renown, rating, schedule or stamina (showoff)', () => {
  expect(text(render())).not.toMatch(/gold|renown|rating|schedule|stamina|999|1001/i);
});
it('writes the looks line only with a banner (showoff)', () => {
  expect(text(render())).toContain('Looks: Arena banner.');
  expect(text(render(PROFILE, null))).not.toContain('Looks:');
  expect(render(PROFILE, null)).not.toContain('data-showoff-banner');
});
it('shows no titles yet and unavailable achievements without inventing counts (showoff)', () => {
  const html = render({ ...PROFILE, titles: [], achievements: null });
  expect(text(html)).toContain('No titles yet.');
  expect(text(html)).toContain('Titles · 0 of 40');
  expect(html.match(/<dd>—<\/dd>/g)).toHaveLength(4);
});
it('draws a Platinum or Diamond (2.0) card without a league badge until their art lands (showoff)', () => {
  for (const league of ['platinum', 'diamond'] as const) {
    const words = text(render({ ...PROFILE, actor: { ...PROFILE.actor, league } }));
    expect(words).toContain(`${league[0].toUpperCase()}${league.slice(1)} league`);
  }
});

it.each([
  ['supporter over an earned Arena banner', { banner: 'supporter', pet: null }, true, { banner: 'supporter-banner', pet: null }],
  ['explicit None over an earned Arena banner', { banner: null, pet: null }, true, { banner: null, pet: null }],
  ['chosen and earned Arena banner', { banner: 'arena', pet: null }, true, { banner: 'arena', pet: null }],
  ['chosen Arena banner before a confirming profile read', { banner: 'arena', pet: null }, false, { banner: 'arena', pet: null }],
  ['a chosen camp dog without a banner', { banner: null, pet: 'camp-dog' }, true, { banner: null, pet: 'camp-dog' }],
  ['legacy earned Arena banner', undefined, true, { banner: 'arena', pet: null }],
  ['legacy without a banner', undefined, false, { banner: null, pet: null }],
] as const)('derives public Showoff Looks for %s, identically for owner and visitor', (_name, looks, earned, expected) => {
  expect(showoffLooksOf(looks, earned)).toEqual(expected);
});

it.each([
  [{ banner: 'supporter-banner', pet: null }, 'Looks: Supporter Banner.'],
  [{ banner: null, pet: 'camp-dog' }, 'Looks: Camp dog.'],
  [{ banner: 'supporter-banner', pet: 'camp-dog' }, 'Looks: Supporter Banner, Camp dog.'],
  [{ banner: 'arena', pet: 'camp-dog' }, 'Looks: Arena banner, Camp dog.'],
  [{ banner: 'arena', pet: null }, 'Looks: Arena banner.'],
  [{ banner: 'supporter-banner', pet: 'camp-dog', skin: 'bellgrove-guardian' }, 'Looks: Supporter Banner, Camp dog, Bellgrove Guardian.'],
  [{ banner: null, pet: null }, null],
] as const)('describes only the equipped public Looks: %j', (looks, expected) => {
  expect(looksText(looks)).toBe(expected);
});

it('shows the skin on the Looks line and the gear toggle when the visitor sees a worn skin', () => {
  const profile = { ...PROFILE, actor: { ...PROFILE.actor, looks: { banner: null, pet: null, skin: 'bellgrove-guardian' as const } } };
  const html = renderToStaticMarkup(createElement(ShowoffCard, { profile, onClose() {} }));
  expect(html).toContain('Looks: Bellgrove Guardian.');
  expect(html).toContain('Show gear');
  expect(html).toContain('data-showoff-slot="weapon"');
  expect(html).not.toContain('Skins and dyes will show here too.');
});

it('draws Supporter Banner atlas art instead of Arena art and the sitting camp dog beside the portrait', () => {
  const looks: ShowoffLooks = { banner: 'supporter-banner', pet: 'camp-dog' };
  const html = renderToStaticMarkup(createElement(ShowoffCard, { profile: PROFILE, looks, onClose() {} }));
  expect(html).toContain('data-showoff-banner="supporter-banner"');
  expect(html).toContain('data-item-icon="supporter-banner"');
  expect(html).not.toContain('data-item-icon="banner"');
  expect(html).toContain('data-showoff-pet="camp-dog"');
  expect(html).toContain(`pets.${pets.meta.image.split('.')[1]}.png`);
  expect(html).toContain('data-pet-frame="pet-camp-dog/sit/se/0"');
});

it('derives card art from the public actor when no explicit Looks prop is supplied', () => {
  const profile = { ...PROFILE, actor: { ...PROFILE.actor, looks: { banner: null, pet: 'camp-dog' as const } } };
  const html = renderToStaticMarkup(createElement(ShowoffCard, { profile, onClose() {} }));
  expect(html).not.toContain('data-showoff-banner');
  expect(html).toContain('data-showoff-pet="camp-dog"');
});

it.each([['oak-banner', 'Oak banner'], ['pine-banner', 'Pine banner'], ['ember-banner', 'Ember banner']] as const)(
  'draws the equipped %s and seated Ember hound from public actor data', (banner, name) => {
    const profile = { ...PROFILE, actor: { ...PROFILE.actor, looks: { banner, pet: 'ember-hound' as const } } };
    const html = renderToStaticMarkup(createElement(ShowoffCard, { profile, onClose() {} }));
    expect(html).toContain(`data-showoff-banner="${banner}"`);
    expect(html).toMatch(/\/assets\/ui\/looks\.[a-f0-9]{10}\.png/);
    expect(html).toContain('data-showoff-pet="ember-hound"');
    expect(html).toContain('data-pet-frame="pet-ember-hound/sit/se/0"');
    expect(text(html)).toContain(`Looks: ${name}, Ember hound.`);
  },
);

it('keeps the season banner and seated pet visible alongside the worn skin and toggle', () => {
  const profile = { ...PROFILE, actor: { ...PROFILE.actor, looks: { banner: 'ember-banner', pet: 'ember-hound', skin: 'threadstep-ninja' } as const } };
  const html = renderToStaticMarkup(createElement(ShowoffCard, { profile, onClose() {} }));
  expect(html).toContain('data-showoff-banner="ember-banner"');
  expect(html).toContain('data-showoff-pet="ember-hound"');
  expect(text(html)).toContain('Looks: Ember banner, Ember hound, Threadstep Ninja.');
  expect(html).toContain('aria-pressed="false">Show gear');
});
