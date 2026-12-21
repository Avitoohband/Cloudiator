import { afterEach, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { parse } from 'postcss';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import type { Phase } from '@contracts/commands';
import { RULES_V4 } from '@domain/rules-v4';
import { cardByKey, cardChoice, deepTileDepth, type CardKey, type CardMode } from '@/features/schedule/cards/activity-cards';
import { cardAction } from '@/features/schedule/cards/card-action';
import { phaseOffers, tileName, type Offer } from '@/features/schedule/cards/card-offers';
import { preparationText } from '@/features/schedule/cards/card-text';
import { cardSheet } from '@/features/schedule/cards/card-sheet';
import { ActivityPicture, FoePortrait } from '@/features/schedule/cards/ActivityPicture';
import { ActivityPicker, PhaseSwitch, type ActivityPickerProps } from '@/features/schedule/cards/ActivityPicker';
import {
  applyFor, arrowBrowses, gridColumns, initialPicker, isSwipe, pageSize, pickerReducer, tilePage, type PickerContext, type PickerEvent, type PickerState,
} from '@/features/schedule/cards/picker-state';
import { hasModes } from '@/features/schedule/cards/BigCard';
import { HARD_DUNGEON_LOCK } from '@/features/schedule/HardDifficulty';
import { trainingRoom } from '@/features/schedule/training-cap';

// 2.0.4 part 3, Task 4: the activity picker's pure state, the pictures' missing-frame backdrop and the tiles and big card as markup.
// Components render on the server (no effects); the phone layout and the Pages list style are switched by mocking their two hooks.
const env = vi.hoisted(() => ({ compact: false, lists: 'scroll' as 'scroll' | 'pages' }));
vi.mock('@/features/paging/useCompactLayout', async original => ({ ...await original<object>(), useCompactLayout: () => env.compact }));
vi.mock('@/features/shell/menu-prefs', async original => {
  const real = await original<typeof import('@/features/shell/menu-prefs')>();
  return { ...real, useMenuPrefs: () => [{ ...real.DEFAULT_MENU_PREFS, lists: env.lists }, () => {}] };
});
afterEach(() => { env.compact = false; env.lists = 'scroll'; });

const NORMAL: CardMode = { hard: false, challenge: false, depth: 15 };
const offersAt = (phase: Phase, level: number, nextAfternoon = false) =>
  phaseOffers({ phase, level, rules: RULES_V4, plan: 'regular', nextAfternoon, bookings: { deep: true, raids: true } });
const context = (level: number, current: PickerContext['current'] = null): PickerContext => ({ level, current });
/** Runs events in order; a 'leave' stops the run. */
function run(state: PickerState, offers: readonly Offer[], ...events: PickerEvent[]): PickerState | 'leave' {
  let at: PickerState | 'leave' = state;
  for (const event of events) {
    if (at === 'leave') return at;
    at = pickerReducer(at, event, offers);
  }
  return at;
}
const state = (value: PickerState | 'leave') => {
  if (value === 'leave') throw new Error('left the picker');
  return value;
};
const tiles = (offers: readonly Offer[], ctx: PickerContext) => initialPicker({ start: { key: null, big: false }, size: 'tiles', offers, context: ctx });

it('grid_and_pages', () => {
  expect([1100, 1010, 1009, 850, 849, 665, 664, 490, 489].map(gridColumns)).toEqual([6, 6, 5, 5, 4, 4, 3, 3, 2]);
  expect([6, 5, 4, 3, 2].map(pageSize)).toEqual([12, 12, 8, 6, 6]);
  // The page shown follows the focused tile until a page is chosen.
  const offers = offersAt('afternoon', 22);
  const opened = state(run(tiles(offers, context(22)), offers, { type: 'open-big', key: 'skychain-bastion', context: context(22) }, { type: 'escape' }));
  expect(tilePage(opened, offers, 6)).toEqual({ page: 2, pages: 3 });
  const paged = state(run(opened, offers, { type: 'page', page: 1, perPage: 6 }));
  expect(tilePage(paged, offers, 6)).toEqual({ page: 1, pages: 3 });
  expect(paged.focusTile).toBe(offers[6].card.key);
});

it('swipe_rule', () => {
  expect(isSwipe(46, 31)).toBe(true);
  expect(isSwipe(46, 32)).toBe(false);
  expect(isSwipe(45, 0)).toBe(false);
  expect(isSwipe(-60, 10)).toBe(true);
});

it('arrows_browse_only_from_the_card', () => {
  const target = (matches: readonly string[], radios = false) => ({
    closest: (selector: string) => {
      if (selector === 'fieldset') return radios ? { querySelector: (inner: string) => (inner === 'input[type="radio"]' ? {} : null) } : null;
      return selector.split(',').map(part => part.trim()).some(part => matches.includes(part)) ? {} : null;
    },
  });
  expect(arrowBrowses(target([]))).toBe(true);
  expect(arrowBrowses(target(['select']))).toBe(false);
  expect(arrowBrowses(target(['input[type="checkbox"]']))).toBe(false);
  expect(arrowBrowses(target(['input[type="radio"]']))).toBe(false);
  expect(arrowBrowses(target(['[role="radiogroup"]']))).toBe(false);
  expect(arrowBrowses(target([], true))).toBe(false);
});

it('browse_and_escape', () => {
  const offers = offersAt('afternoon', 22, true);
  const ctx = context(22, { key: 'rest', mode: NORMAL });
  const start = tiles(offers, ctx);
  expect(start).toMatchObject({ view: 'tiles', filter: 'all', shown: 'rest', focusTile: 'rest' });
  const big = state(run(start, offers, { type: 'open-big', key: 'siltgate-cistern', context: ctx }));
  expect(big).toMatchObject({ view: 'big', shown: 'siltgate-cistern' });
  // next and prev move through the filtered set and stop at its ends
  const keys = offers.map(offer => offer.card.key);
  expect(state(run(big, offers, { type: 'next', context: ctx })).shown).toBe('ashvault-foundry');
  const last = state(run(big, offers, { type: 'next', context: ctx }, { type: 'next', context: ctx }));
  expect(last.shown).toBe(keys.at(-1));
  expect(state(run(last, offers, { type: 'next', context: ctx }))).toBe(last);
  const first = state(run(big, offers, { type: 'open-big', key: keys[0], context: ctx }));
  expect(state(run(first, offers, { type: 'prev', context: ctx }))).toBe(first);
  expect(state(run(big, offers, { type: 'prev', context: ctx })).shown).toBe('troll-hall');
  // Escape: big to tiles with the shown tile to focus, then tiles to leave
  const back = state(run(big, offers, { type: 'escape' }));
  expect(back).toMatchObject({ view: 'tiles', focusTile: 'siltgate-cistern' });
  expect(run(back, offers, { type: 'escape' })).toBe('leave');
  // A filter keeps a shown dungeon; a shown trip goes back to the tiles
  expect(state(run(big, offers, { type: 'filter', filter: 'dungeon' }))).toMatchObject({ view: 'big', shown: 'siltgate-cistern', filter: 'dungeon' });
  const trip = state(run(big, offers, { type: 'open-big', key: 'cinderstep-pass', context: ctx }, { type: 'filter', filter: 'dungeon' }));
  expect(trip).toMatchObject({ view: 'tiles', filter: 'dungeon' });
  expect(state(run(trip, offers, { type: 'big', context: ctx })).shown).toBe('wolf-den');
  // Browsing stays inside the filter
  const dungeons = state(run(big, offers, { type: 'filter', filter: 'dungeon' }, { type: 'prev', context: ctx }, { type: 'prev', context: ctx },
    { type: 'prev', context: ctx }, { type: 'prev', context: ctx }));
  expect(dungeons.shown).toBe('wolf-den');
  // Opening a card outside the filter shows it with the filter back on All, so the card drawn is the card in the state.
  const outside = state(run(dungeons, offers, { type: 'open-big', key: 'woodland', context: ctx }));
  expect(outside).toMatchObject({ view: 'big', shown: 'woodland', filter: 'all' });
  expect(applyFor(outside, offers)?.card.key).toBe('woodland');
  // A phase switch shows the tiles with the new phase's current choice
  const morning = offersAt('morning', 22);
  const switched = state(run(big, morning, { type: 'phase', context: context(22, { key: 'woodland', mode: NORMAL }) }));
  expect(switched).toMatchObject({ view: 'tiles', filter: 'all', focusTile: 'woodland', shown: 'woodland' });
});

it('refresh_keeps_the_shown_card', () => {
  const offers = offersAt('afternoon', 22, true);
  const ctx = context(22);
  const big = state(run(tiles(offers, ctx), offers, { type: 'open-big', key: 'siltgate-cistern', context: ctx }, { type: 'mode', mode: { challenge: true } }));
  const reordered = [...offers].reverse();
  const refreshed = state(run(big, reordered, { type: 'refresh' }));
  expect(refreshed).toMatchObject({ view: 'big', shown: 'siltgate-cistern', mode: { challenge: true } });
  // A level-up while open unlocks the shown card in place.
  const at15 = offersAt('afternoon', 15, true);
  const locked = state(run(tiles(at15, context(15)), at15, { type: 'open-big', key: 'siltgate-cistern', context: context(15) }));
  expect(at15.find(offer => offer.card.key === 'siltgate-cistern')?.lockedLevel).toBe(17);
  const at17 = offersAt('afternoon', 17, true);
  const levelled = state(run(locked, at17, { type: 'refresh' }));
  expect(levelled).toMatchObject({ view: 'big', shown: 'siltgate-cistern' });
  expect(at17.find(offer => offer.card.key === levelled.shown)?.lockedLevel).toBeNull();
  // The shown card is no longer offered (bookings gone): back to the tiles with nothing shown.
  const deep = state(run(big, offers, { type: 'open-big', key: 'deep', context: ctx }));
  const gone = state(run(deep, offersAt('afternoon', 22, false), { type: 'refresh' }));
  expect(gone).toMatchObject({ view: 'tiles', shown: null });
  expect(applyFor(gone, offersAt('afternoon', 22, false))).toBeNull();
});

it('refresh_with_the_same_offers_changes_nothing', () => {
  // The owner may pass a new offers array with the same content on any render: the picker's state must not move.
  const offers = offersAt('afternoon', 22, true);
  const ctx = context(22, { key: 'rest', mode: NORMAL });
  const none = context(22);
  const start = tiles(offers, ctx);
  const big = state(run(start, offers, { type: 'open-big', key: 'siltgate-cistern', context: ctx }, { type: 'mode', mode: { hard: true } }));
  const opened = state(run(tiles(offers, none), offers, { type: 'open-big', key: 'skychain-bastion', context: none }, { type: 'escape' }));
  const states: Record<string, PickerState> = {
    start, big, opened,
    pagedShown: state(run(opened, offers, { type: 'page', page: 1, perPage: 6 })),
    pagedNone: state(run(tiles(offers, none), offers, { type: 'page', page: 2, perPage: 6 })),
    filtered: state(run(big, offers, { type: 'filter', filter: 'dungeon' }, { type: 'prev', context: ctx })),
    filteredTiles: state(run(big, offers, { type: 'open-big', key: 'cinderstep-pass', context: ctx }, { type: 'filter', filter: 'dungeon' })),
  };
  expect(states.pagedNone.shown).toBeNull();
  for (const [name, before] of Object.entries(states)) {
    expect(state(run(before, [...offers], { type: 'refresh' })), name).toBe(before);
  }
});

it('apply_is_the_card_on_screen', () => {
  const offers = offersAt('afternoon', 22, true);
  const ctx = context(22);
  const reordered = [...offers].reverse();
  const shown = state(run(tiles(offers, ctx), offers, { type: 'open-big', key: 'siltgate-cistern', context: ctx }, { type: 'next', context: ctx },
    { type: 'mode', mode: { hard: true } }, { type: 'filter', filter: 'dungeon' }));
  const refreshed = state(run(shown, reordered, { type: 'refresh' }));
  const ashvault = cardByKey(RULES_V4, 'ashvault-foundry');
  const apply = applyFor(refreshed, reordered);
  expect(apply?.card).toBe(ashvault);
  expect(apply?.mode).toEqual({ hard: true, challenge: false, depth: deepTileDepth(22, null) });
  expect(apply?.choice).toEqual(cardChoice(ashvault, apply!.mode));
  expect(apply?.choice).toEqual({ kind: 'dungeon', dungeonId: 'ashvault-foundry', difficulty: 'hard' });
  // Showing another card resets the mode to that card's: Normal, no challenge, the Deep's tile depth...
  const other = state(run(refreshed, reordered, { type: 'next', context: ctx }));
  expect(other.mode).toEqual({ hard: false, challenge: false, depth: deepTileDepth(22, null) });
  // ...or the current choice's modes when it is the current choice.
  const current = context(22, { key: 'siltgate-cistern', mode: { hard: false, challenge: true, depth: 15 } });
  const back = state(run(refreshed, reordered, { type: 'open-big', key: 'siltgate-cistern', context: current }));
  expect(back.mode).toEqual({ hard: false, challenge: true, depth: 15 });
  expect(applyFor(back, reordered)?.choice).toEqual({ kind: 'dungeon', dungeonId: 'siltgate-cistern', dungeonMode: 'challenge' });
  // A booking applies with its modes and no schedule choice.
  const deep = state(run(back, offers, { type: 'filter', filter: 'all' }, { type: 'open-big', key: 'deep', context: ctx }, { type: 'mode', mode: { depth: 15 } }));
  expect(applyFor(deep, offers)).toMatchObject({ card: cardByKey(RULES_V4, 'deep'), mode: { depth: 15 }, choice: null });
  // Nothing applies from the tiles.
  expect(applyFor(state(run(deep, offers, { type: 'escape' })), offers)).toBeNull();
});

it('opening_follows_start_and_saved_size', () => {
  const offers = offersAt('afternoon', 22, true);
  const ctx = context(22, { key: 'rest', mode: NORMAL });
  expect(initialPicker({ start: { key: 'deep', big: true }, size: 'tiles', offers, context: ctx })).toMatchObject({ view: 'big', shown: 'deep', mode: { depth: 20 } });
  expect(initialPicker({ start: { key: null, big: false }, size: 'big', offers, context: ctx })).toMatchObject({ view: 'big', shown: 'rest' });
  expect(initialPicker({ start: { key: null, big: false }, size: 'big', offers, context: context(22) })).toMatchObject({ view: 'big', shown: 'training' });
  expect(initialPicker({ start: { key: null, big: false }, size: 'tiles', offers, context: context(22) })).toMatchObject({ view: 'tiles', shown: null, focusTile: null });
});

it('picture_uses_the_sheet', () => {
  const sheet = cardSheet();
  expect(sheet?.url).toMatch(/^\/assets\/ui\/schedule-cards\.[0-9a-f]+\.png$/);
  const picture = renderToStaticMarkup(createElement(ActivityPicture, { pictureKey: 'siltgate-cistern', locked: false, size: 'tile' }));
  expect(picture).toContain(`background-image:url(&quot;${sheet!.url}&quot;)`);
  expect(picture).not.toContain('data-missing');
  const foe = renderToStaticMarkup(createElement(FoePortrait, { foe: { key: 'the-sluicekeeper', name: 'The Sluicekeeper', boss: true } }));
  expect(foe).toContain(sheet!.url);
});

it('missing_frame_backdrop', () => {
  // A key the sheet lacks keeps the plain backdrop, as when there is no sheet at all.
  const picture = renderToStaticMarkup(createElement(ActivityPicture, { pictureKey: 'no-such-card', locked: false, size: 'tile' }));
  expect(picture).toContain('data-card-picture="no-such-card"');
  expect(picture).toContain('data-missing=""');
  expect(picture).not.toContain('background-image');
  expect(picture).not.toContain('data-locked');
  const foe = renderToStaticMarkup(createElement(FoePortrait, { foe: { key: 'no-such-foe', name: 'No Such Foe', boss: true } }));
  expect(foe).toContain('data-foe-portrait="no-such-foe"');
  expect(foe).toContain('data-missing=""');
  expect(foe).not.toContain('background-image');
  const locked = renderToStaticMarkup(createElement(ActivityPicture, { pictureKey: 'deep-25', locked: true, size: 'big' }));
  expect(locked).toContain('data-card-picture="deep-25"');
  expect(locked).toContain('data-locked=""');
});

type Options = { phase?: Phase; level: number; nextAfternoon?: boolean; start: ActivityPickerProps['start']; current?: ActivityPickerProps['current'];
  hardMode?: ActivityPickerProps['hardMode']; tileWarnings?: ActivityPickerProps['tileWarnings']; preparationTimes?: ActivityPickerProps['preparationTimes'] };
function props({ phase = 'afternoon', level, nextAfternoon = false, start, current = null, hardMode = { unlocked: [], depths: [], bonusUsed: false },
  tileWarnings = new Map(), preparationTimes = { time: null, end: null } }: Options): ActivityPickerProps {
  const offers = offersAt(phase, level, nextAfternoon);
  return {
    plan: 'regular', source: 'Regular', phase,
    phases: [{ phase: 'morning', disabled: null }, { phase: 'afternoon', disabled: null }, { phase: 'evening', disabled: null }], onPhase() {},
    offers, current, booked: null, level, stamina: { current: 80, maximum: 104 }, earnedAttributePoints: 0, restMaximum: 104, rules: RULES_V4,
    tileWarnings, hardMode, nextAfternoon, preparationTimes,
    action: (card, mode) => cardAction({ card, plan: 'regular', level, lockedLevel: offers.find(offer => offer.card.key === card.key)?.lockedLevel ?? null,
      nextAfternoon, deepWeek: null, bookedHere: false, bookedOther: null, retry: false, warning: null, raidNotice: null,
      slot: `Afternoon · 4:20 AM · Regular schedule · ${mode.hard ? 'Hard' : 'Normal'}`, questOpen: false, clearLabel: null }),
    preparation: card => createElement('p', { 'data-owner-preparation': card.key }, 'Owner preparation'),
    start, onApply() {}, onLeave() {},
  };
}
const render = (options: Options) => renderToStaticMarkup(createElement(ActivityPicker, props(options)));
const text = (html: string) => html.replace(/<[^>]+>/g, '');
const tile = (html: string, key: CardKey) => html.match(new RegExp(`<button[^>]*data-card-key="${key}"[^>]*>(.*?)</button>`))?.[0] ?? '';

describe('markup', () => {
  it('tile_markup', () => {
    const html = render({ level: 22, start: { key: null, big: false }, current: { key: 'siltgate-cistern', mode: NORMAL },
      tileWarnings: new Map([['training', 'Training limit']]) });
    const offers = offersAt('afternoon', 22);
    expect(offers).toHaveLength(15);
    const buttons = html.match(/<button[^>]*data-card-key="[^"]*"[^>]*>/g) ?? [];
    expect(buttons).toHaveLength(15);
    for (const offer of offers) expect(tile(html, offer.card.key)).toContain(`aria-label="${tileName(offer.card)}"`);
    expect(text(tile(html, 'siltgate-cistern'))).toContain('✓ Current');
    expect(tile(html, 'siltgate-cistern')).toContain('aria-current="true"');
    expect(text(tile(html, 'skychain-bastion'))).toContain('🔒 Level 27 needed');
    expect(text(tile(html, 'woodland'))).toContain('Lv. 1');
    expect(text(tile(html, 'woodland'))).toContain('Expedition');
    expect(text(tile(html, 'siltgate-cistern'))).toContain('Dungeon');
    expect(text(tile(html, 'training'))).toContain('Training limit');
    expect(text(tile(html, 'training'))).not.toContain('Practice yard');
    expect(text(tile(html, 'rest'))).toContain('Free');
    expect(text(tile(html, 'siltgate-cistern'))).toContain('40');
    expect(tile(html, 'skychain-bastion')).toContain('data-locked=""');
    const filters = html.match(/<div[^>]*role="group"[^>]*aria-label="Activity type"[^>]*>(.*?)<\/div>/)?.[1] ?? '';
    expect((filters.match(/<button[^>]*>.*?<\/button>/g) ?? []).map(text)).toEqual(['All 15', 'Camp 2', 'Expeditions 7', 'Dungeons 6']);
    expect(filters).toMatch(/<button[^>]*aria-pressed="true"[^>]*>All/);
    expect(html).toMatch(/role="group"[^>]*aria-label="Card size"/);
    expect(html).toMatch(/<button[^>]*aria-pressed="true"[^>]*>Tiles<\/button>/);
    expect(html).toMatch(/<button[^>]*aria-pressed="false"[^>]*>Big cards<\/button>/);
    expect(html).not.toContain('<select');
    expect(html).not.toContain('Page 1');
  });

  it('phone_filter_select_and_pages', () => {
    env.compact = true;
    const phone = render({ level: 22, start: { key: null, big: false } });
    expect(phone).toMatch(/<select[^>]*aria-label="Activity type"/);
    expect([...phone.matchAll(/<option[^>]*>(.*?)<\/option>/g)].map(match => text(match[1])))
      .toEqual(['All (15)', 'Camp (2)', 'Expeditions (7)', 'Dungeons (6)']);
    expect(phone).not.toMatch(/role="group"[^>]*aria-label="Activity type"/);
    env.compact = false;
    env.lists = 'pages';
    const pages = render({ level: 22, start: { key: null, big: false } });
    expect(pages.match(/<button[^>]*data-card-key="[^"]*"[^>]*>/g)).toHaveLength(12);
    expect(text(pages)).toContain('‹ Previous');
    expect(text(pages)).toContain('Page 1 / 2');
    expect(text(pages)).toContain('Next ›');
  });

  it('big_card_markup', () => {
    const html = render({ level: 15, start: { key: 'siltgate-cistern', big: true } });
    expect(html).toMatch(/<h2[^>]*>Siltgate Cistern<\/h2>/);
    const shown = text(html);
    for (const fact of ['Level 17', '40 base stamina', 'Party · Auto-fill']) expect(shown).toContain(fact);
    const foes = [...html.matchAll(/<li[^>]*data-card-foe="([^"]+)"[^>]*>(.*?)<\/li>/g)];
    expect(foes.map(match => match[1])).toEqual(['silt-runner', 'gate-guard', 'watercaller', 'the-sluicekeeper']);
    expect(html.match(/data-foe-portrait=/g)).toHaveLength(4);
    expect(text(foes[3][2])).toContain('Boss');
    expect(foes.slice(0, 3).some(match => text(match[2]).includes('Boss'))).toBe(false);
    expect(shown).toContain('Full clear · Reduced above level 21');
    for (const pay of ['120 gold', '1,195 XP', '18 Salvage']) expect(shown).toContain(pay);
    expect(shown).toContain('Boss gear · 65% chance · Tier 17 · Bound');
    const examples = html.match(/<div[^>]*data-card-examples=""[^>]*>(.*?)<\/div>/)?.[1] ?? '';
    expect(text(examples)).toContain('Examples');
    expect(examples.match(/data-item-icon=/g)).toHaveLength(2);
    expect(shown).toContain('Level 17 needed. You’re level 15.');
    expect(html).toMatch(/<button[^>]*aria-disabled="true"[^>]*>Locked<\/button>/);
    expect(html).toContain('data-owner-preparation="siltgate-cistern"');
    expect(html).toMatch(/<input type="checkbox"[^>]*\/>Party challenge/);
    expect(shown).toContain('Dungeon');
    expect(shown).not.toContain('Next afternoon');

    const ironwake = render({ level: 22, nextAfternoon: true, start: { key: 'ironwake-redoubt', big: true } });
    expect(ironwake).toContain('<summary>Party foes</summary>');
    expect(text(ironwake)).toContain('Raids · Next afternoon');

    const deep = render({ level: 22, nextAfternoon: true, start: { key: 'deep', big: true } });
    const radios = [...deep.matchAll(/<input type="radio"[^>]*value="(\d+)"[^>]*\/>/g)];
    expect(radios.map(match => [Number(match[1]), match[0].includes('disabled=""')])).toEqual([[15, false], [20, false], [25, true], [30, true]]);
    expect(radios.filter(match => match[0].includes('checked=""')).map(match => Number(match[1]))).toEqual([20]);
    expect(deep).toContain('data-card-picture="deep-20"');

    const aerie = render({ level: 22, nextAfternoon: true, start: { key: 'cinder-aerie', big: true } });
    expect(aerie).toMatch(/<input type="radio"[^>]*\/>Standard/);
    expect(aerie).toMatch(/<input type="radio"[^>]*\/>Party challenge/);
    expect(aerie).not.toContain('type="checkbox"');

    const wolf = render({ level: 22, start: { key: 'wolf-den', big: true } });
    expect(wolf).not.toContain('type="checkbox"');
    expect(wolf).not.toContain('Party challenge');
    expect(wolf).not.toContain('>Standard');
    expect(text(wolf)).toContain('No gear above level 8');

    const failed = render({ level: 22, start: { key: 'siltgate-cistern', big: true }, hardMode: 'failed' });
    expect(failed).toContain(HARD_DUNGEON_LOCK);
    expect(failed).toMatch(/<input type="radio"[^>]*disabled=""[^>]*\/>Hard/);
    expect(failed).toMatch(/<input type="radio"(?![^>]*disabled)[^>]*\/>Normal/);

    const reduced = text(render({ level: 22, start: { key: 'siltgate-cistern', big: true } }));
    expect(reduced).toContain('Boss gear · 32.5% chance · Tier 17 · Bound');
    expect(reduced).toContain('Use activity');
  });

  it('big_card_states_and_preparation', () => {
    // Current, unlocked Hard with its details, the size switch and the browse count.
    const html = render({ level: 22, start: { key: 'siltgate-cistern', big: true }, current: { key: 'siltgate-cistern', mode: { hard: true, challenge: false, depth: 15 } },
      hardMode: { unlocked: ['siltgate-cistern'], depths: [], bonusUsed: false } });
    expect(text(html)).toContain('✓ Current');
    expect(html).toMatch(/<input type="radio"[^>]*checked=""[^>]*\/>Hard/);
    expect(text(html)).toContain('The Sluicekeeper sweeps more often.');
    expect(html).toMatch(/<button[^>]*aria-pressed="true"[^>]*>Big cards<\/button>/);
    const offers = offersAt('afternoon', 22);
    const at = offers.findIndex(offer => offer.card.key === 'siltgate-cistern') + 1;
    expect(text(html)).toContain(`${at} / ${offers.length}`);
    expect(html).toMatch(/aria-label="Previous activity"/);
    expect(html).toMatch(/aria-label="Next activity"/);
    expect(text(html)).toContain('Afternoon · 4:20 AM · Regular schedule · Hard');
    // Camp cards: their outcome lines and their own Preparation, with the values filled in and no placeholder left.
    const training = render({ phase: 'morning', level: 15, start: { key: 'training', big: true } });
    const cap = trainingRoom({ level: 15, earnedAttributePoints: 0 }, RULES_V4)?.cap ?? null;
    expect(text(training)).toContain(preparationText('training', { cap, time: null, end: null })!);
    expect(training).toContain('<summary>Preparation</summary>');
    expect(text(training)).toContain('No items, gold or XP.');
    expect(training).not.toMatch(/[{}]/);
    expect(training).not.toContain('data-owner-preparation');
    const arena = text(render({ phase: 'evening', level: 15, start: { key: 'arena', big: true }, preparationTimes: { time: '6:40 PM', end: null } }));
    expect(arena).toContain('Wednesday and Saturday at 6:40 PM, opt in');
    expect(arena).toContain('Evening bouts');
    const ironwake = text(render({ level: 27, nextAfternoon: true, start: { key: 'ironwake-redoubt', big: true }, preparationTimes: { time: null, end: '7:00 AM' } }));
    expect(ironwake).toContain('Start in the afternoon and finish at 7:00 AM.');
    // A dungeon offered for the next afternoon says so, and offers the outlined Choose party.
    const next = render({ level: 22, nextAfternoon: true, start: { key: 'siltgate-cistern', big: true } });
    expect(text(next)).toContain('Dungeon · Next afternoon');
    expect(next).toMatch(/<button[^>]*class="outline-button"[^>]*>Choose party<\/button>/);
    // Phones get the jump to the modes.
    env.compact = true;
    expect(text(render({ level: 22, start: { key: 'siltgate-cistern', big: true } }))).toContain('Normal ↓');
  });

  it('phone_mode_link_only_with_modes', () => {
    const wolf = cardByKey(RULES_V4, 'wolf-den'), silt = cardByKey(RULES_V4, 'siltgate-cistern');
    const hard: CardMode = { ...NORMAL, hard: true };
    const read = { unlocked: [], depths: [], bonusUsed: false };
    // An older dungeon has only Normal or Hard, shown once the hard-mode read answers or the card is a current Hard.
    expect(hasModes(wolf, { hardMode: null, mode: NORMAL, currentMode: null })).toBe(false);
    expect(hasModes(wolf, { hardMode: read, mode: NORMAL, currentMode: null })).toBe(true);
    expect(hasModes(wolf, { hardMode: 'failed', mode: NORMAL, currentMode: null })).toBe(true);
    expect(hasModes(wolf, { hardMode: null, mode: NORMAL, currentMode: hard })).toBe(true);
    expect(hasModes(wolf, { hardMode: null, mode: hard, currentMode: null })).toBe(true);
    // The new dungeons (Party challenge), the Deep (Depth) and the Aerie (Standard or Party challenge) always have modes.
    for (const key of ['siltgate-cistern', 'deep', 'cinder-aerie'] as const) {
      expect(hasModes(cardByKey(RULES_V4, key), { hardMode: null, mode: NORMAL, currentMode: null }), key).toBe(true);
    }
    for (const key of ['training', 'rest', 'arena', 'woodland', 'ironwake-redoubt'] as const) {
      expect(hasModes(cardByKey(RULES_V4, key), { hardMode: read, mode: NORMAL, currentMode: null }), key).toBe(false);
    }
    expect(hasModes(silt, { hardMode: null, mode: NORMAL, currentMode: null })).toBe(true);
    env.compact = true;
    const link = (html: string) => html.match(/<button[^>]*>[^<]*↓<\/button>/)?.[0] ?? null;
    // No modes on screen: no link that would scroll to and focus nothing.
    const pending = render({ level: 22, start: { key: 'wolf-den', big: true }, hardMode: null });
    expect(pending).not.toContain('data-card-modes');
    expect(link(pending)).toBeNull();
    const answered = render({ level: 22, start: { key: 'wolf-den', big: true } });
    expect(answered).toContain('data-card-modes');
    expect(link(answered)).toContain('>Normal ↓</button>');
    expect(link(answered)).not.toContain('disabled');
    // A locked card shows its modes for preview only, every input disabled: the link is disabled too.
    expect(link(render({ level: 15, start: { key: 'siltgate-cistern', big: true } }))).toMatch(/disabled=""[^>]*>Normal ↓<\/button>/);
  });

  it('phase_switch_markup', () => {
    const html = renderToStaticMarkup(createElement(PhaseSwitch, { phase: 'afternoon', onPhase() {},
      phases: [{ phase: 'morning', disabled: 'This slot has started or has a booking' }, { phase: 'afternoon', disabled: null }, { phase: 'evening', disabled: null }] }));
    expect(html).toMatch(/role="group"[^>]*aria-label="Time of day"/);
    expect(html).toMatch(/<button[^>]*aria-pressed="false"[^>]*aria-disabled="true"[^>]*title="This slot has started or has a booking"[^>]*>Morning<\/button>/);
    expect(html).toMatch(/<button[^>]*aria-pressed="true"[^>]*>Afternoon<\/button>/);
    expect(html).toMatch(/<button[^>]*aria-pressed="false"[^>]*>Evening<\/button>/);
  });
});

it('touch_targets_44px_on_phones', () => {
  // The Card size and phase switches and the filter buttons are 36 px on a desktop and 44 px on touch screens and phones. A media
  // query, not the picker's container query: the phase switch renders in the shell header, outside the picker container.
  const css = parse(readFileSync(new URL('../../src/features/schedule/cards/ActivityPicker.module.css', import.meta.url), 'utf8'));
  const touch: Record<string, string> = {};
  css.walkAtRules('media', media => {
    if (media.params !== '(hover: none), (max-width: 700px)') return;
    media.walkRules(rule => rule.walkDecls('min-height', decl => {
      for (const selector of rule.selectors) touch[selector] = decl.value;
    }));
  });
  expect(touch).toMatchObject({ '.segments button': '44px', '.filters button': '44px' });
});
