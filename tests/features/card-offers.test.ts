import { describe, expect, it } from 'vitest';
import type { Phase } from '@contracts/commands';
import { RULES_V4 } from '@domain/rules-v4';
import { cardByKey, type CardGroup } from '@/features/schedule/cards/activity-cards';
import { FILTER_LABELS, filterCounts, filterOffers, phaseOffers, tileMark, tileName, tileWarning, type Offer, type PickerPlan }
  from '@/features/schedule/cards/card-offers';
import { CARD_PREFS_KEY, parseCardPrefs } from '@/features/schedule/cards/card-prefs';
import { choiceKey, choicesFor, lockedChoices, PHASES } from '@/features/schedule/schedule-text';
import { MENU_PREFS_KEY } from '@/features/shell/menu-prefs';

// 2.0.4 part 3 (spec Decision 5): what the activity picker offers in a part of the day, its filters and the words on a tile.
const offers = (phase: Phase, level: number, plan: PickerPlan = 'regular', nextAfternoon = false, bookings = { deep: true, raids: true }) =>
  phaseOffers({ phase, level, rules: RULES_V4, plan, nextAfternoon, bookings });
const keys = (list: readonly Offer[]) => list.map(offer => offer.card.key);
const BOOKINGS = ['deep', 'cinder-aerie', 'ironwake-redoubt'];

describe('the offers of a part of the day', () => {
  it('offers_follow_today_rules', () => {
    for (const phase of PHASES) for (const level of [1, 15, 22, 30]) {
      const label = `${phase} at level ${level}`;
      const list = offers(phase, level);
      const plain = list.filter(offer => offer.choice !== null);
      expect(plain, label).toHaveLength(list.length);
      const locked = lockedChoices(phase, level, RULES_V4).map(choiceKey);
      const expected = [...choicesFor(phase, level, RULES_V4).map(choiceKey), ...locked];
      expect(plain.map(offer => choiceKey(offer.choice!)).sort(), label).toEqual([...expected].sort());
      for (const offer of plain) {
        expect(offer.lockedLevel, `${label}: ${offer.card.key}`).toBe(locked.includes(choiceKey(offer.choice!)) ? offer.card.level : null);
      }
      expect(keys(list).includes('arena'), label).toBe(phase === 'evening');
      expect(list.some(offer => offer.card.group === 'dungeon'), label).toBe(phase === 'afternoon');
    }
    expect(offers('afternoon', 15).find(offer => offer.card.key === 'siltgate-cistern')).toMatchObject({ lockedLevel: 17,
      choice: { kind: 'dungeon', dungeonId: 'siltgate-cistern' } });
  });

  it('bookings_only_for_the_next_afternoon', () => {
    const list = offers('afternoon', 22, 'regular', true);
    const booked = list.filter(offer => offer.card.group === 'special');
    expect(booked.map(offer => [offer.card.key, offer.lockedLevel, offer.choice])).toEqual([
      ['deep', null, null], ['cinder-aerie', 30, null], ['ironwake-redoubt', 27, null]]);
    expect(offers('afternoon', 22, 'day', true).filter(offer => offer.card.group === 'special')).toHaveLength(3);
    const none = (list: readonly Offer[]) => expect(keys(list).filter(key => BOOKINGS.includes(key))).toEqual([]);
    none(offers('afternoon', 22, 'rotation', true));
    none(offers('afternoon', 22, 'regular', false));
    none(offers('evening', 22, 'regular', true));
    none(offers('morning', 22, 'day', true));
    none(offers('afternoon', 14, 'regular', true));
    // Only what the reads offer: no raids read, no raid cards.
    expect(keys(offers('afternoon', 30, 'regular', true, { deep: true, raids: false })).filter(key => BOOKINGS.includes(key))).toEqual(['deep']);
  });

  it('order_and_filters', () => {
    const order: CardGroup[] = ['camp', 'special', 'trip', 'dungeon'];
    const list = offers('afternoon', 22, 'regular', true);
    const groups = list.map(offer => offer.card.group);
    expect([...new Set(groups)]).toEqual(order);
    expect(groups).toEqual([...groups].sort((a, b) => order.indexOf(a) - order.indexOf(b)));
    expect(keys(list).slice(0, 2)).toEqual(['training', 'rest']);
    expect(keys(filterOffers(list, 'trip'))).toEqual(['woodland', 'outpost', 'mountain', 'slatewater-ford', 'cinderstep-pass', 'stormglass-ridge', 'sunbreak-summit']);

    expect(FILTER_LABELS).toEqual({ all: 'All', camp: 'Camp', special: 'Bookings', trip: 'Expeditions', dungeon: 'Dungeons' });
    expect(filterCounts(list)).toEqual([
      { filter: 'all', label: 'All', count: list.length },
      { filter: 'camp', label: 'Camp', count: 2 },
      { filter: 'trip', label: 'Expeditions', count: 7 },
      { filter: 'dungeon', label: 'Dungeons', count: 6 },
      { filter: 'special', label: 'Bookings', count: 3 },
    ]);
    const morning = offers('morning', 22);
    expect(filterCounts(morning).map(entry => entry.filter)).toEqual(['all', 'camp', 'trip']);
    expect(filterOffers(morning, 'all')).toEqual(morning);
    expect(filterOffers(morning, 'dungeon')).toEqual([]);
  });

  it('tile_words', () => {
    expect(tileName(cardByKey(RULES_V4, 'siltgate-cistern'))).toBe('Siltgate Cistern, Dungeon, level 17, 40 base stamina. View details');
    expect(tileMark({ current: true, booked: false, lockedLevel: null, level: 17 })).toBe('✓ Current');
    expect(tileMark({ current: false, booked: true, lockedLevel: null, level: 17 })).toBe('✓ Booked');
    expect(tileMark({ current: false, booked: false, lockedLevel: 17, level: 17 })).toBe('🔒 Level 17 needed');
    expect(tileMark({ current: false, booked: false, lockedLevel: null, level: 17 })).toBe('Lv. 17');
    expect(tileWarning({ kind: 'limit' })).toBe('Training limit');
    expect(tileWarning({ kind: 'stamina', needs: 40, has: 12 })).toBe('Low stamina');
    expect(tileWarning({ kind: 'runs', after: 50 })).toBeNull();
    expect(tileWarning({ kind: 'potion', needs: 40, has: 12, potions: 1, after: 20 })).toBeNull();
    expect(tileWarning(null)).toBeNull();
  });
});

it('card_size_preference', () => {
  expect(CARD_PREFS_KEY).toBe('cloudiator.schedule-cards.v1');
  expect(parseCardPrefs(null)).toEqual({ size: 'tiles' });
  expect(parseCardPrefs('nope')).toEqual({ size: 'tiles' });
  expect(parseCardPrefs('{"size":"huge"}')).toEqual({ size: 'tiles' });
  expect(parseCardPrefs('["big"]')).toEqual({ size: 'tiles' });
  expect(parseCardPrefs('{"size":"big"}')).toEqual({ size: 'big' });
  expect(parseCardPrefs('{"size":"tiles"}')).toEqual({ size: 'tiles' });
  expect(MENU_PREFS_KEY).toBe('cloudiator.menu.v1');
});
