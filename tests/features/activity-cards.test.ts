import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import type { ActivityChoice } from '@contracts/commands';
import { CATALOG_V1 } from '@domain/catalog-v1';
import { CATALOG_V2, PVE_TEMPLATES } from '@domain/catalog-v2';
import { dungeonReward, expeditionReward } from '@domain/economy';
import { RULES_V4 } from '@domain/rules-v4';
import { activityCards, cardByKey, cardChoice, cardFoes, cardRewards, cardTeam, choiceCard, deepTileDepth, pictureKey,
  type CardKey, type CardMode } from '@/features/schedule/cards/activity-cards';
import { CARD_PREPARATION, CARD_TEXT, preparationText, REQUIREMENTS } from '@/features/schedule/cards/card-text';
import { choicesFor, PHASES } from '@/features/schedule/schedule-text';
import { trainingRoom } from '@/features/schedule/training-cap';

// 2.0.4 part 3, the schedule's picture cards (spec Decisions 6, 8 and 9): one card per activity, its facts, words, foes and rewards.
const card = (key: CardKey) => cardByKey(RULES_V4, key);
const NORMAL: CardMode = { hard: false, challenge: false, depth: 15 };
const rewards = (key: CardKey, level: number, mode: Partial<CardMode> = {}, extra: { earnedAttributePoints?: number; restMaximum?: number | null } = {}) =>
  cardRewards(card(key), { mode: { ...NORMAL, ...mode }, level, earnedAttributePoints: extra.earnedAttributePoints ?? 0, restMaximum: extra.restMaximum ?? null }, RULES_V4);

// The approved mockup (docs/superpowers/specs/references/2026-12-18-2-0-4-ui/schedule.js), read by line as the brief cites it.
const MOCKUP = readFileSync('docs/superpowers/specs/references/2026-12-18-2-0-4-ui/schedule.js', 'utf8').split(/\r?\n/);
const lines = (from: number, to: number) => MOCKUP.slice(from - 1, to);
const MOCKUP_ID: Record<string, CardKey> = { training: 'training', rest: 'rest', arena: 'arena', aerie: 'cinder-aerie', raid: 'ironwake-redoubt', deep: 'deep' };
/** The mockup's Preparation lines (419 to 424) by its ids, as written there. */
const HELP: Record<string, string> = Object.fromEntries(lines(419, 424).map(line => /^\s*(\w+):(['`])(.*)\2,?$/.exec(line)!).map(([, id, , text]) => [id, text]));

describe('the activity cards', () => {
  it('nineteen_cards_in_order', () => {
    const cards = activityCards(RULES_V4);
    expect(cards.map(card => card.key)).toEqual(['training', 'rest', 'arena', 'deep', 'cinder-aerie', 'ironwake-redoubt', 'woodland', 'outpost',
      'mountain', 'slatewater-ford', 'cinderstep-pass', 'stormglass-ridge', 'sunbreak-summit', 'wolf-den', 'raider-stronghold', 'troll-hall',
      'siltgate-cistern', 'ashvault-foundry', 'skychain-bastion']);
    expect(cards.map(card => card.group)).toEqual([...Array(3).fill('camp'), ...Array(3).fill('special'), ...Array(7).fill('trip'), ...Array(6).fill('dungeon')]);
    expect(cards.map(card => card.text)).toEqual(cards.map(card => CARD_TEXT[card.key]));
  });

  it('facts_per_kind', () => {
    const facts = (key: CardKey) => { const { name, kind, level, stamina, team } = card(key); return [name, kind, level, stamina, team]; };
    expect(facts('training')).toEqual(['Training', 'Practice yard', 1, 20, 'Solo']);
    expect(facts('rest')).toEqual(['Rest', 'Camp', 1, 0, 'Solo']);
    expect(facts('arena')).toEqual(['Arena', 'Arena', 1, 25, 'Solo']);
    expect(facts('deep')).toEqual(['The Deep', 'Solo delve', 15, 45, 'Solo']);
    expect(facts('cinder-aerie')).toEqual(['The Cinder Aerie', 'Party only', 30, 40, 'Party of 2–3']);
    expect(facts('ironwake-redoubt')).toEqual(['Ironwake Redoubt', 'Raids', 27, 60, 'Solo or party']);
    expect(facts('woodland')).toEqual(['Woodland Path', 'Expedition', 1, 30, 'Solo']);
    expect(facts('siltgate-cistern')).toEqual(['Siltgate Cistern', 'Dungeon', 17, 40, 'Party · Auto-fill']);
    expect(cardTeam(card('siltgate-cistern'), { challenge: true })).toBe('Party · 2+ players');
    expect(cardTeam(card('siltgate-cistern'), { challenge: false })).toBe('Party · Auto-fill');
    // The level 3 to 12 dungeons have no Party challenge.
    expect(cardTeam(card('wolf-den'), { challenge: true })).toBe('Party · Auto-fill');
  });

  it('text_is_the_mockups', () => {
    expect(CARD_TEXT['siltgate-cistern']).toBe('Clear three rooms, then fight the boss. Form a party or let the game fill open seats.');
    expect(CARD_TEXT['troll-hall'].endsWith(' Bring medium or heavy armor.')).toBe(true);
    expect(CARD_TEXT.woodland).toBe('Track a wolf pack through the trees. Win all three fights for loot. Health carries over between fights.');
    expect(CARD_TEXT.deep).toBe('Survive four fights alone. Keep rewards from fights you win, even if you fall before the end.');
    // "What happens" (lines 251 to 256): the camp cards, the two raids and the Deep, verbatim.
    const about = lines(251, 256).map(line => /case '(\w+)':return '([^']*)'/.exec(line)!);
    expect(about).toHaveLength(6);
    for (const [, id, text] of about) expect(CARD_TEXT[MOCKUP_ID[id]], id).toBe(text);
    // The seven trip stories, then the shared line (line 258); every dungeon line (line 259).
    const stories = MOCKUP.flatMap(line => /^\s*expedition\('([a-z-]+)',.*,'([^']*)'\)$/.exec(line) ?? []).filter((_, i) => i % 3 !== 0);
    expect(stories).toHaveLength(14);
    for (let i = 0; i < stories.length; i += 2) {
      expect(CARD_TEXT[stories[i] as CardKey], stories[i]).toBe(`${stories[i + 1]} Win all three fights for loot. Health carries over between fights.`);
    }
    for (const id of Object.keys(CATALOG_V2.dungeons) as CardKey[]) {
      expect(CARD_TEXT[id], id).toBe(`Clear three rooms, then fight the boss. Form a party or let the game fill open seats.${id === 'troll-hall' ? ' Bring medium or heavy armor.' : ''}`);
    }
    // Preparation (lines 419 to 424), verbatim. Three values `preparationText` fills in: Training's level cap ({cap}), the
    // tournament's time ({time}) and the raid's end ({end}); the mockup's sample times are not the player's
    // (a time of day is written by the one clock formatter in the device's format: tests/domain/one-clock.test.ts).
    expect(CARD_PREPARATION).toEqual({
      training: HELP.training.replace('${getCap()}', '{cap}'), rest: HELP.rest, arena: HELP.arena.replace('18:40 UTC', '{time}'),
      'cinder-aerie': HELP.aerie, 'ironwake-redoubt': HELP.raid.replace('7:00 AM', '{end}'),
    });
    expect(CARD_PREPARATION['cinder-aerie']).toContain('Veyr’s breath');
    // Requirements (lines 579 to 582): the heading and its three lines.
    expect(lines(579, 579)[0]).toContain(`<h3>${REQUIREMENTS.heading}</h3>`);
    expect(REQUIREMENTS.heading).toBe('Before departure');
    expect(REQUIREMENTS.lines).toEqual(lines(580, 582).map(line => /<p>(.*)<\/p>/.exec(line)![1]));
    expect(REQUIREMENTS.lines[1]).toContain('If you’re short at departure');
  });

  it('no_clock_time_in_card_words', () => {
    const words = [...Object.values(CARD_TEXT), ...Object.values(CARD_PREPARATION), REQUIREMENTS.heading, ...REQUIREMENTS.lines];
    expect(words.length).toBeGreaterThan(25);
    expect(words.filter(text => /\b\d{1,2}:\d{2}\b/.test(text!))).toEqual([]);
  });

  it('preparation_text_fills_every_placeholder', () => {
    const cap = trainingRoom({ level: 15, earnedAttributePoints: 0 }, RULES_V4)!.cap;
    const filled = { cap, time: '18:40 UTC', end: '7:00 AM' };
    const empty = { cap: null, time: null, end: null };
    for (const { key } of activityCards(RULES_V4)) {
      for (const input of [filled, empty, { cap: 1400, time: '6:40 PM UTC', end: null }, { cap: null, time: null, end: '19:00' }]) {
        const text = preparationText(key, input);
        expect(text === null, key).toBe(CARD_PREPARATION[key] === undefined);
        expect(text ?? '', `${key} ${JSON.stringify(input)}`).not.toMatch(/[{}]/);
      }
    }
    // With every value, the mockup's words with the player's values.
    expect(preparationText('training', filled)).toBe(HELP.training.replace('${getCap()}', String(cap)));
    expect(preparationText('arena', filled)).toBe(HELP.arena);
    expect(preparationText('ironwake-redoubt', filled)).toBe(HELP.raid);
    expect(preparationText('training', { ...empty, cap: 1400 })).toContain('level cap of 1,400.');
    // Without one, its clause goes (Training, Arena) or its sentence goes (Ironwake), and the rest stays.
    expect(preparationText('training', empty)).toBe('Gain a point below the level cap. Training at the cap still spends stamina and counts toward the daily limit.');
    expect(preparationText('arena', empty)).toBe(HELP.arena.replace(' at 18:40 UTC', ''));
    expect(preparationText('ironwake-redoubt', empty)).toBe('Bring tier 25 gear. Two starts a week across Solo and Party, with one chest for a clear.');
    expect(preparationText('rest', empty)).toBe(HELP.rest);
    expect(preparationText('cinder-aerie', filled)).toBe(HELP.aerie);
    for (const key of ['deep', 'woodland', 'siltgate-cistern'] as const) expect(preparationText(key, filled), key).toBeNull();
    // A value is text, never a replacement pattern.
    expect(preparationText('arena', { ...empty, time: '$& UTC' })).toContain('Saturday at $& UTC, opt in');
  });

  it('foes_in_order_boss_last', () => {
    const names = (key: CardKey) => card(key).foes.map(foe => foe.name);
    const keys = (key: CardKey) => card(key).foes.map(foe => foe.key);
    const bosses = (key: CardKey) => card(key).foes.map(foe => foe.boss);

    expect(names('siltgate-cistern')).toEqual(['Silt Runner', 'Gate Guard', 'Watercaller', 'The Sluicekeeper']);
    expect(keys('siltgate-cistern')).toEqual(['silt-runner', 'gate-guard', 'watercaller', 'the-sluicekeeper']);
    expect(bosses('siltgate-cistern')).toEqual([false, false, false, true]);

    expect(names('wolf-den')).toEqual(['Timber wolf', 'Dire wolf', 'Stalker', 'Alpha of the Den']);
    expect(keys('wolf-den')).toEqual(['timber-wolf', 'dire-wolf', 'timber-wolf', 'dire-wolf']);
    expect(names('raider-stronghold')).toEqual(['Raider', 'Raider brute', 'Raider archer', 'Raider Warlord']);

    expect(names('woodland')).toEqual(['Dire wolf', 'Timber wolf', 'Dire wolf']);
    expect(keys('woodland')).toEqual(['dire-wolf', 'timber-wolf', 'dire-wolf']);
    expect(bosses('woodland')).toEqual([false, false, false]);
    expect(keys('slatewater-ford')).toEqual(['reed-crawler', 'ford-scavenger', 'slateback']);
    expect(bosses('slatewater-ford')).toEqual([false, false, true]);

    expect(cardFoes(card('deep'), 20).map(foe => foe.name)).toEqual(['Cinder landing', 'Kiln Warden', 'Ember gallery', 'The Coal Crown']);
    expect(cardFoes(card('deep'), 20).map(foe => foe.boss)).toEqual([false, false, false, true]);
    expect(card('deep').foes).toEqual(cardFoes(card('deep'), 15));
    expect(cardFoes(card('siltgate-cistern'), 30)).toBe(card('siltgate-cistern').foes);

    expect(keys('cinder-aerie')).toEqual(['cinder-runner', 'hatch-guard', 'ashcaller', 'veyr']);
    expect(card('cinder-aerie').foes.at(-1)).toEqual({ key: 'veyr', name: 'Veyr, the Ashwing', boss: true });
    expect(keys('ironwake-redoubt')).toEqual(['gate-sentry', 'winch-runner', 'floodwall-sentry', 'yard-runner', 'ironwake-keeper']);
    expect(card('ironwake-redoubt').partyFoes.map(foe => foe.key)).toEqual(['winch-guard', 'wall-archer', 'ironwake-captain', 'yard-archer']);
    expect(card('cinder-aerie').partyFoes).toEqual([]);
    expect(card('siltgate-cistern').partyFoes).toEqual([]);
    for (const key of ['training', 'rest', 'arena'] as const) expect(card(key).foes).toEqual([]);
  });

  describe('rewards', () => {
    it('pays a dungeon for three rooms and the boss, cut over level', () => {
      expect(rewards('siltgate-cistern', 17)).toMatchObject({ terms: 'Full clear', gold: 120, xp: 1195, salvage: 18,
        gear: { chance: 0.65, tier: 17, bound: true, boss: true }, reducedAbove: 21, reduced: false, noGearAbove: null, xpCapped: false });
      const examples = rewards('siltgate-cistern', 17).examples;
      expect(examples).toEqual(PVE_TEMPLATES[17].slice(0, 2).map(slug => `${slug}:17:common`));
      for (const id of examples) expect(CATALOG_V2.items[id], id).toBeDefined();

      const r = dungeonReward(RULES_V4, 'siltgate-cistern', 'challenge');
      const challenge = rewards('siltgate-cistern', 17, { challenge: true });
      expect(challenge.xp).toBe(3 * r.room.xp + r.major.xp);
      expect(challenge.gold).toBe(3 * r.room.money + r.major.money);
      expect(challenge.salvage).toBe(r.chest.salvageQuantity);
      expect(challenge.gear?.chance).toBe(1);

      expect(rewards('siltgate-cistern', 22)).toMatchObject({ reduced: true, xp: 597, gold: 60, gear: { chance: 0.325 } });
      expect(rewards('wolf-den', 9)).toMatchObject({ gear: null, noGearAbove: 8, reduced: true, examples: [] });
      expect(rewards('wolf-den', 8)).toMatchObject({ gold: 24, xp: 142, salvage: 5, gear: { chance: 1, tier: 1, bound: false, boss: true }, reduced: false });
      expect(rewards('troll-hall', 30)).toMatchObject({ reduced: false, reducedAbove: null, noGearAbove: null });
    });

    it('pays the Deep, the raids and the trips', () => {
      expect(rewards('deep', 15, { depth: 15 })).toMatchObject({ terms: 'Full clear', gold: 34, xp: 625, salvage: 6,
        gear: { chance: 0.8, tier: 15, bound: true, boss: true } });
      expect(rewards('deep', 30, { depth: 30 }).gear?.tier).toBe(30);
      expect(rewards('ironwake-redoubt', 27)).toMatchObject({ terms: 'Weekly chest', gold: 75, xp: 1250, salvage: 8,
        gear: { chance: 0.6, tier: 27, bound: true, boss: true } });
      expect(rewards('cinder-aerie', 30)).toMatchObject({ gold: 60, xp: 0, salvage: 8, gear: { chance: 0.4, tier: 30 } });
      expect(rewards('cinder-aerie', 30, { challenge: true }).gear?.chance).toBe(0.55);
      expect(rewards('slatewater-ford', 15)).toMatchObject({ terms: 'On victory', gold: 20, xp: 300, salvage: 3,
        gear: { chance: 0.4, tier: 15, bound: true, boss: false } });
      const woodland = rewards('woodland', 1);
      expect(woodland.gear?.bound).toBe(false);
      expect(woodland.gear?.tier).toBe(expeditionReward(RULES_V4, 'woodland').gearTier);
      expect(woodland.examples).toHaveLength(2);
      for (const id of woodland.examples) expect(CATALOG_V1.items[id], id).toBeDefined();
    });

    it('caps XP at the top level for any card that pays XP', () => {
      for (const { key } of activityCards(RULES_V4)) {
        const top = rewards(key, 30, { depth: 30 });
        expect(top.xpCapped, key).toBe(top.xp > 0);
        expect(rewards(key, 29, { depth: 25 }).xpCapped, key).toBe(false);
      }
      expect(rewards('siltgate-cistern', 30).xpCapped).toBe(true);
    });

    it('gives Training, Rest and Arena their own outcome lines', () => {
      const cap = trainingRoom({ level: 15, earnedAttributePoints: 0 }, RULES_V4)!.cap;
      expect(rewards('training', 15).outcome).toEqual([`+1 attribute point · Limit ${cap} at level 15`, 'No items, gold or XP.']);
      // The approved mockup shows "No items, gold or XP." under all three camp cards (controller ruling, review round 1).
      expect(rewards('rest', 15, {}, { restMaximum: 104 }).outcome).toEqual(['Full stamina · 104 / 104', 'No items, gold or XP.']);
      expect(rewards('rest', 15).outcome).toEqual(['Full stamina', 'No items, gold or XP.']);
      expect(rewards('arena', 15).outcome).toEqual(['5 renown per win · 1 per loss vs. players', 'No items, gold or XP.']);
      for (const key of ['training', 'rest', 'arena'] as const) {
        expect(rewards(key, 15)).toMatchObject({ gold: 0, xp: 0, salvage: 0, gear: null, examples: [] });
      }
      expect(rewards('siltgate-cistern', 17).outcome).toEqual([]);
    });
  });

  it('pictures_and_deep_depth', () => {
    expect(pictureKey(card('deep'), 25)).toBe('deep-25');
    expect(pictureKey(card('siltgate-cistern'), 15)).toBe('siltgate-cistern');
    expect(deepTileDepth(17, null)).toBe(15);
    expect(deepTileDepth(25, null)).toBe(25);
    expect(deepTileDepth(30, 20)).toBe(20);
    expect(deepTileDepth(14, null)).toBe(15);
  });

  it('choices_round_trip', () => {
    expect(cardChoice(card('siltgate-cistern'), { hard: true, challenge: true, depth: 15 }))
      .toEqual({ kind: 'dungeon', dungeonId: 'siltgate-cistern', dungeonMode: 'challenge', difficulty: 'hard' });
    expect(cardChoice(card('wolf-den'), { hard: false, challenge: true, depth: 15 })).toEqual({ kind: 'dungeon', dungeonId: 'wolf-den' });
    expect(cardChoice(card('wolf-den'), { hard: true, challenge: true, depth: 15 })).toEqual({ kind: 'dungeon', dungeonId: 'wolf-den', difficulty: 'hard' });
    expect(cardChoice(card('woodland'), { hard: true, challenge: true, depth: 15 })).toEqual({ kind: 'expedition', expeditionId: 'woodland' });
    for (const key of ['deep', 'cinder-aerie', 'ironwake-redoubt'] as const) expect(cardChoice(card(key), NORMAL), key).toBeNull();

    const offered: ActivityChoice[] = [...new Map(PHASES.flatMap(phase => choicesFor(phase, 30, RULES_V4)).map(choice => [JSON.stringify(choice), choice])).values()];
    expect(offered.map(choiceCard)).toEqual(expect.arrayContaining(['training', 'rest', 'arena', 'woodland', 'siltgate-cistern']));
    for (const choice of choicesFor('afternoon', 30, RULES_V4)) expect(cardChoice(card(choiceCard(choice)), NORMAL)).toEqual(choice);
    for (const choice of offered) expect(cardChoice(card(choiceCard(choice)), NORMAL)).toEqual(choice);
    expect(choiceCard({ kind: 'raid', content: 'ironwake-redoubt', mode: 'party', segment: 2 })).toBe('ironwake-redoubt');
    expect(choiceCard({ kind: 'raid', content: 'cinder-aerie', mode: 'challenge', segment: 1 })).toBe('cinder-aerie');
    expect(choiceCard({ kind: 'deep', depth: 25, difficulty: 'hard' })).toBe('deep');
    expect(choiceCard({ kind: 'dungeon', dungeonId: 'siltgate-cistern', dungeonMode: 'challenge', difficulty: 'hard' })).toBe('siltgate-cistern');
  });
});
